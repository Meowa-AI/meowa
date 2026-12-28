// 官方 Meowa-AI/meowa-skills 检测、一键安装、更新与卸载服务（100% 纯 JS/TS，无交互式 CLI 卡死）
// 设计原则：
// 1. 唯一真相源为官方 https://github.com/Meowa-AI/meowa-skills (skills/<slug>/SKILL.md)；
// 2. 自动检测并同步至跨 Agent 标准技能目录（~/.agents/skills、~/.claude/skills、~/.codex/skills 及项目 .agents/skills）；
// 3. 优先通过 git --depth 1 极速克隆/拉取（自动继承全局代理），无 git 时自动降级纯 JS ZIP 下载解包；
// 4. 绝不碰用户自建或其他第三方的非 Meowa 技能目录。

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { isProjectTrustedToRun, type ProjectState } from "../../shared/contracts.js";
import {
  MEOWA_SKILLS_BRANCH,
  MEOWA_SKILLS_REPO_URL,
  type MeowaInstalledSkillItem,
  type MeowaSkillsInstallScope,
  type MeowaSkillsStatusResponse,
  type MeowaSkillsSyncResult,
  type MeowaSkillTargetId,
  type MeowaSkillTargetStatus,
} from "../../shared/meowa-skills.js";
import { extractZipArchiveBytes } from "../publish/zip-writer.js";

const execFileAsync = promisify(execFile);

const GIT_REMOTE_URL = `${MEOWA_SKILLS_REPO_URL}.git`;
const GITHUB_ZIP_URL = `https://codeload.github.com/Meowa-AI/meowa-skills/zip/refs/heads/${MEOWA_SKILLS_BRANCH}`;
const GITHUB_COMMIT_API_URL = `https://api.github.com/repos/Meowa-AI/meowa-skills/commits/${MEOWA_SKILLS_BRANCH}`;
const SYNC_META_FILENAME = ".meowa-skills-sync.json";
const DEFAULT_KNOWN_MEOWA_SLUGS = new Set(["game-assets"]);

interface PersistedSyncMeta {
  readonly commit: string | null;
  readonly syncedAt: string;
  readonly slugs: readonly string[];
}

export interface MeowaSkillsServiceOptions {
  /** 可选覆盖用户主目录（用于离线单元测试隔离，不污染本机真实 ~/.agents 目录） */
  readonly homeDirOverride?: string;
  /** 可选注入远端源同步回调（用于单元测试模拟官方仓库，零外网依赖） */
  readonly syncSourceOverride?: (mirrorDir: string) => Promise<{ readonly commit: string | null }>;
  /** 可选注入远端最新提交哈希探测回调（用于单测验证更新提示） */
  readonly probeRemoteCommitOverride?: () => Promise<string | null>;
}

/** 解析 SKILL.md 顶部的 YAML frontmatter（提取 name 与 description） */
function parseSkillFrontmatter(markdown: string, fallbackSlug: string): {
  readonly name: string;
  readonly description: string;
} {
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(markdown);
  let name = fallbackSlug;
  let description = "";
  if (fmMatch?.[1]) {
    const nameM = /^name:\s*(.+)$/mu.exec(fmMatch[1]);
    const descM = /^description:\s*(.+)$/mu.exec(fmMatch[1]);
    if (nameM?.[1]) name = nameM[1].trim().replace(/^["']|["']$/gu, "");
    if (descM?.[1]) description = descM[1].trim().replace(/^["']|["']$/gu, "");
  }
  return { name, description };
}

/** 识别目录中已安装的官方 Meowa Skill（严禁误判用户自建或第三方技能） */
async function scanOfficialSkillsInRoot(
  rootDir: string,
  knownSlugs: ReadonlySet<string>,
): Promise<readonly MeowaInstalledSkillItem[]> {
  if (!existsSync(rootDir)) return [];
  const entries = await readdir(rootDir, { withFileTypes: true }).catch(() => []);
  const found: MeowaInstalledSkillItem[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const slug = entry.name;
    const skillDir = path.join(rootDir, slug);
    const skillMdPath = path.join(skillDir, "SKILL.md");
    if (!existsSync(skillMdPath)) continue;

    try {
      const [content, info] = await Promise.all([
        readFile(skillMdPath, "utf8"),
        stat(skillMdPath),
      ]);
      const isKnownSlug = knownSlugs.has(slug);
      const looksLikeMeowaSkill =
        isKnownSlug ||
        /\bmeowa(?:-skills|\.py|\.ai)\b/iu.test(content) ||
        /^name:\s*meowa-/imu.test(content);
      if (!looksLikeMeowaSkill) continue;

      const { name, description } = parseSkillFrontmatter(content, slug);
      found.push({
        slug,
        name,
        description,
        skillDir,
        updatedAt: info.mtime.toISOString(),
      });
    } catch {
      // 跳过不可读条目
    }
  }

  return found.sort((a, b) => a.slug.localeCompare(b.slug));
}

/** 从同步好的官方仓库镜像中提取所有 skills/<slug>/SKILL.md 技能目录 */
async function discoverSkillsInRepoMirror(
  mirrorDir: string,
): Promise<readonly { readonly slug: string; readonly sourceDir: string }[]> {
  const skillsParent = path.join(mirrorDir, "skills");
  const scanDir = existsSync(skillsParent) ? skillsParent : mirrorDir;
  const entries = await readdir(scanDir, { withFileTypes: true }).catch(() => []);
  const out: Array<{ readonly slug: string; readonly sourceDir: string }> = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const candidateDir = path.join(scanDir, entry.name);
    if (existsSync(path.join(candidateDir, "SKILL.md"))) {
      out.push({ slug: entry.name, sourceDir: candidateDir });
    }
  }
  return out.sort((a, b) => a.slug.localeCompare(b.slug));
}

export class MeowaSkillsService {
  readonly #mirrorDir: string;
  readonly #metaPath: string;
  readonly #homeDir: string;
  readonly #syncSourceOverride?: MeowaSkillsServiceOptions["syncSourceOverride"];
  readonly #probeRemoteCommitOverride?: MeowaSkillsServiceOptions["probeRemoteCommitOverride"];

  constructor(dataDirectory: string, options: MeowaSkillsServiceOptions = {}) {
    this.#mirrorDir = path.join(dataDirectory, "meowa-skills-mirror");
    this.#metaPath = path.join(dataDirectory, SYNC_META_FILENAME);
    this.#homeDir = options.homeDirOverride ? path.resolve(options.homeDirOverride) : os.homedir();
    this.#syncSourceOverride = options.syncSourceOverride;
    this.#probeRemoteCommitOverride = options.probeRemoteCommitOverride;
  }

  /** 读取已持久化的官方技能同步元信息 */
  async #readMeta(): Promise<PersistedSyncMeta | null> {
    try {
      const raw = JSON.parse(await readFile(this.#metaPath, "utf8")) as Partial<PersistedSyncMeta>;
      if (typeof raw.syncedAt !== "string") return null;
      return {
        commit: typeof raw.commit === "string" ? raw.commit : null,
        syncedAt: raw.syncedAt,
        slugs: Array.isArray(raw.slugs) ? raw.slugs.map(String) : [],
      };
    } catch {
      return null;
    }
  }

  async #writeMeta(meta: PersistedSyncMeta): Promise<void> {
    await mkdir(path.dirname(this.#metaPath), { recursive: true });
    await writeFile(this.#metaPath, `${JSON.stringify(meta, null, 2)}\n`, "utf8");
  }

  /** 解析标准全局与项目级 Agent 技能目录清单 */
  #buildTargetDescriptors(projectWorkspacePath?: string): readonly {
    readonly targetId: MeowaSkillTargetId;
    readonly scope: MeowaSkillsInstallScope;
    readonly label: string;
    readonly rootDir: string;
  }[] {
    const list: Array<{
      readonly targetId: MeowaSkillTargetId;
      readonly scope: MeowaSkillsInstallScope;
      readonly label: string;
      readonly rootDir: string;
    }> = [
      {
        targetId: "agents",
        scope: "global",
        label: "Universal (~/.agents/skills)",
        rootDir: path.join(this.#homeDir, ".agents", "skills"),
      },
      {
        targetId: "claude",
        scope: "global",
        label: "Claude Code (~/.claude/skills)",
        rootDir: path.join(this.#homeDir, ".claude", "skills"),
      },
      {
        targetId: "codex",
        scope: "global",
        label: "Codex CLI (~/.codex/skills)",
        rootDir: path.join(this.#homeDir, ".codex", "skills"),
      },
    ];

    if (projectWorkspacePath) {
      const ws = path.resolve(projectWorkspacePath);
      list.push(
        {
          targetId: "project-agents",
          scope: "project",
          label: "Project (.agents/skills)",
          rootDir: path.join(ws, ".agents", "skills"),
        },
        {
          targetId: "project-claude",
          scope: "project",
          label: "Project (.claude/skills)",
          rootDir: path.join(ws, ".claude", "skills"),
        },
      );
    }

    return list;
  }

  /** 检测官方 Meowa-AI/meowa-skills 安装状态，可选查询远端 main 最新提交判断是否有更新 */
  async getStatus(params?: {
    readonly projectWorkspacePath?: string;
    readonly checkRemote?: boolean;
  }): Promise<MeowaSkillsStatusResponse> {
    const meta = await this.#readMeta();
    const knownSlugs = new Set<string>([
      ...DEFAULT_KNOWN_MEOWA_SLUGS,
      ...(meta?.slugs ?? []),
    ]);

    const descriptors = this.#buildTargetDescriptors(params?.projectWorkspacePath);
    const targets: MeowaSkillTargetStatus[] = await Promise.all(
      descriptors.map(async (desc) => ({
        targetId: desc.targetId,
        scope: desc.scope,
        label: desc.label,
        rootDir: desc.rootDir,
        installedSkills: await scanOfficialSkillsInRoot(desc.rootDir, knownSlugs),
      })),
    );

    const installedGlobal = targets.some(
      (t) => t.scope === "global" && t.installedSkills.length > 0,
    );
    const installedProject = targets.some(
      (t) => t.scope === "project" && t.installedSkills.length > 0,
    );
    const installed = installedGlobal || installedProject;

    let remoteCommit: string | null = null;
    if (params?.checkRemote) {
      remoteCommit = await this.#probeRemoteLatestCommit().catch(() => null);
    }

    const localCommit = meta?.commit ?? null;
    const updateAvailable = Boolean(
      installed && remoteCommit && (!localCommit || localCommit !== remoteCommit),
    );

    return {
      repoUrl: MEOWA_SKILLS_REPO_URL,
      branch: MEOWA_SKILLS_BRANCH,
      installed,
      installedGlobal,
      installedProject,
      localCommit,
      remoteCommit,
      updateAvailable,
      lastSyncedAt: meta?.syncedAt ?? null,
      targets,
    };
  }

  /** 一键安装或更新官方 Meowa-AI/meowa-skills 至全局或当前项目标准目录 */
  async installOrUpdate(params: {
    readonly scope: MeowaSkillsInstallScope;
    readonly project?: ProjectState;
  }): Promise<MeowaSkillsSyncResult> {
    if (params.scope === "project") {
      if (!params.project) {
        throw Object.assign(new Error("项目级安装必须指定当前工程"), { statusCode: 400 });
      }
      if (!isProjectTrustedToRun(params.project)) {
        throw Object.assign(
          new Error("安全保护：外部导入工程尚未确认信任，请先信任后再写入项目级技能目录。"),
          { statusCode: 409 },
        );
      }
    }

    // 1. 拉取官方仓库最新快照至受管镜像目录
    const { commit } = this.#syncSourceOverride
      ? await this.#syncSourceOverride(this.#mirrorDir)
      : await this.#syncOfficialRepoToMirror();

    // 2. 枚举官方仓库中的所有标准技能目录（当前为 skills/game-assets）
    const discovered = await discoverSkillsInRepoMirror(this.#mirrorDir);
    if (discovered.length === 0) {
      throw new Error("官方 Meowa-AI/meowa-skills 仓库中未找到有效的 SKILL.md");
    }

    // 3. 确定同步目标根目录：全局同时覆盖 ~/.agents/skills、~/.claude/skills、~/.codex/skills
    const targetRoots: string[] =
      params.scope === "global"
        ? [
            path.join(this.#homeDir, ".agents", "skills"),
            path.join(this.#homeDir, ".claude", "skills"),
            path.join(this.#homeDir, ".codex", "skills"),
          ]
        : [path.join(path.resolve(params.project!.workspacePath), ".agents", "skills")];

    for (const root of targetRoots) {
      await mkdir(root, { recursive: true });
      for (const skill of discovered) {
        const destDir = path.join(root, skill.slug);
        await rm(destDir, { recursive: true, force: true });
        await cp(skill.sourceDir, destDir, {
          recursive: true,
          filter: (src) => path.basename(src) !== ".git",
        });
      }
    }

    const syncedSlugs = discovered.map((s) => s.slug);
    await this.#writeMeta({
      commit,
      syncedAt: new Date().toISOString(),
      slugs: syncedSlugs,
    });

    const status = await this.getStatus({
      projectWorkspacePath: params.project?.workspacePath,
      checkRemote: false,
    });

    return {
      ok: true,
      scope: params.scope,
      syncedSkills: syncedSlugs,
      targetDirs: targetRoots,
      commit,
      status,
    };
  }

  /** 安全卸载指定作用域中已安装的官方 Meowa 技能（绝不误删用户其他技能） */
  async uninstall(params: {
    readonly scope: MeowaSkillsInstallScope;
    readonly project?: ProjectState;
  }): Promise<MeowaSkillsStatusResponse> {
    if (params.scope === "project") {
      if (!params.project) {
        throw Object.assign(new Error("项目级卸载必须指定当前工程"), { statusCode: 400 });
      }
      if (!isProjectTrustedToRun(params.project)) {
        throw Object.assign(
          new Error("安全保护：外部导入工程尚未确认信任，禁止修改项目目录。"),
          { statusCode: 409 },
        );
      }
    }

    const current = await this.getStatus({
      projectWorkspacePath: params.project?.workspacePath,
      checkRemote: false,
    });
    const scopedTargets = current.targets.filter((t) => t.scope === params.scope);

    for (const target of scopedTargets) {
      for (const skill of target.installedSkills) {
        await rm(skill.skillDir, { recursive: true, force: true }).catch(() => undefined);
      }
    }

    return this.getStatus({
      projectWorkspacePath: params.project?.workspacePath,
      checkRemote: false,
    });
  }

  /** 探测远端 GitHub main 最新短提交哈希（优先 git ls-remote，无 git 时回退 GitHub REST API） */
  async #probeRemoteLatestCommit(): Promise<string | null> {
    if (this.#probeRemoteCommitOverride) {
      return this.#probeRemoteCommitOverride();
    }
    try {
      const { stdout } = await execFileAsync(
        "git",
        ["ls-remote", GIT_REMOTE_URL, `refs/heads/${MEOWA_SKILLS_BRANCH}`],
        { windowsHide: true, timeout: 10_000, encoding: "utf8" },
      );
      const sha = stdout.trim().split(/\s+/u)[0];
      if (sha && /^[0-9a-f]{7,40}$/iu.test(sha)) {
        return sha.slice(0, 7);
      }
    } catch {
      // 无 git 或网络受限时回退 GitHub API
    }

    try {
      const res = await fetch(GITHUB_COMMIT_API_URL, {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "meowa-desktop-studio",
        },
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) return null;
      const body = (await res.json()) as { sha?: string };
      return typeof body.sha === "string" && body.sha.length >= 7 ? body.sha.slice(0, 7) : null;
    } catch {
      return null;
    }
  }

  /** 将官方 Meowa-AI/meowa-skills 仓库同步至本地镜像目录（优先 git，无 git 自动回退纯 JS ZIP 解包） */
  async #syncOfficialRepoToMirror(): Promise<{ readonly commit: string | null }> {
    // 1. 优先使用本机 git 执行浅克隆或快速增量更新
    try {
      if (existsSync(path.join(this.#mirrorDir, ".git"))) {
        await execFileAsync(
          "git",
          ["fetch", "--depth", "1", "origin", MEOWA_SKILLS_BRANCH],
          { cwd: this.#mirrorDir, windowsHide: true, timeout: 45_000 },
        );
        await execFileAsync(
          "git",
          ["reset", "--hard", `origin/${MEOWA_SKILLS_BRANCH}`],
          { cwd: this.#mirrorDir, windowsHide: true, timeout: 15_000 },
        );
      } else {
        await rm(this.#mirrorDir, { recursive: true, force: true });
        await mkdir(path.dirname(this.#mirrorDir), { recursive: true });
        await execFileAsync(
          "git",
          [
            "clone",
            "--depth",
            "1",
            "--branch",
            MEOWA_SKILLS_BRANCH,
            GIT_REMOTE_URL,
            this.#mirrorDir,
          ],
          { windowsHide: true, timeout: 60_000 },
        );
      }
      const { stdout } = await execFileAsync("git", ["rev-parse", "--short", "HEAD"], {
        cwd: this.#mirrorDir,
        windowsHide: true,
        encoding: "utf8",
      });
      return { commit: stdout.trim() || null };
    } catch (gitErr) {
      // 仅当未安装 git 时静默回退 ZIP；若是网络失败也尝试 ZIP 兜底
      const isMissingGit = (gitErr as NodeJS.ErrnoException)?.code === "ENOENT";
      try {
        return await this.#downloadOfficialZipToMirror();
      } catch (zipErr) {
        const msg = isMissingGit
          ? zipErr instanceof Error
            ? zipErr.message
            : String(zipErr)
          : gitErr instanceof Error
            ? gitErr.message
            : String(gitErr);
        throw new Error(`同步官方 Meowa-AI/meowa-skills 失败：${msg}`);
      }
    }
  }

  /** 纯 JS/TS 兜底方案：下载官方 GitHub main ZIP 归档并安全解压到镜像目录 */
  async #downloadOfficialZipToMirror(): Promise<{ readonly commit: string | null }> {
    const res = await fetch(GITHUB_ZIP_URL, {
      headers: { "User-Agent": "meowa-desktop-studio" },
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${String(res.status)} 下载 meowa-skills 压缩包失败`);
    }
    const zipBytes = new Uint8Array(await res.arrayBuffer());
    const entries = extractZipArchiveBytes(zipBytes);

    await rm(this.#mirrorDir, { recursive: true, force: true });
    await mkdir(this.#mirrorDir, { recursive: true });

    const rootResolved = path.resolve(this.#mirrorDir);
    for (const entry of entries) {
      const normalized = entry.relativePath.replace(/\\/gu, "/").replace(/^\/+/u, "");
      const slashIdx = normalized.indexOf("/");
      // 剥离 GitHub ZIP 顶层包裹目录（如 meowa-skills-main/）
      const stripped = slashIdx >= 0 ? normalized.slice(slashIdx + 1) : normalized;
      if (!stripped || stripped.endsWith("/")) continue;

      const destPath = path.resolve(rootResolved, stripped);
      const relCheck = path.relative(rootResolved, destPath);
      if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
        continue;
      }
      await mkdir(path.dirname(destPath), { recursive: true });
      await writeFile(destPath, entry.content);
    }

    const remoteCommit = await this.#probeRemoteLatestCommit().catch(() => null);
    return { commit: remoteCommit };
  }
}
