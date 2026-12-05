// 本地游戏工程注册表、目录结构初始化与安全文件树读取服务
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, realpath, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  ProjectEngineKind,
  ProjectOrigin,
  ProjectState,
  WorkspaceFileNode,
} from "../../shared/contracts.js";
import {
  PROJECT_PATHS,
  SNAPSHOT_EXCLUDED_ANYWHERE,
  toPosixRelativePath,
} from "../../shared/project-layout.js";
import { assertRealPathInsideWorkspace } from "./write-coordinator.js";

/** 导入外部工程路径校验失败错误（由路由层映射为 HTTP 400） */
export class WorkspacePathValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkspacePathValidationError";
  }
}

interface StoredProjectsRegistry {
  readonly version: 1;
  readonly projects: readonly ProjectState[];
}

export class ProjectRegistry {
  readonly #registryFile: string;
  readonly #projectsRootDir: string;
  readonly #defaultWorkspacesDir: string;
  #projects = new Map<string, ProjectState>();

  constructor(dataDirectory: string) {
    this.#registryFile = path.join(dataDirectory, "projects.json");
    this.#projectsRootDir = path.join(dataDirectory, "project-storage");
    this.#defaultWorkspacesDir = path.join(dataDirectory, "workspaces");
  }

  async load(): Promise<void> {
    await mkdir(this.#projectsRootDir, { recursive: true });
    await mkdir(this.#defaultWorkspacesDir, { recursive: true });
    try {
      const raw = await readFile(this.#registryFile, "utf8");
      const parsed = JSON.parse(raw) as StoredProjectsRegistry;
      if (parsed.version === 1 && Array.isArray(parsed.projects)) {
        // 安全升级迁移：仅 origin="created" 自动补齐 trustedAt；外部打开或导入的旧工程若仅有历史 engagedAt 而无独立 trustedAt，一律迁回未信任受限态
        const migrated = parsed.projects.map((p): ProjectState => {
          if (p.origin === "created" && !p.trustedAt) {
            return { ...p, trustedAt: p.createdAt };
          }
          if (p.origin !== "created" && !p.trustedAt && p.engagedAt) {
            const { engagedAt: _legacyEngaged, ...rest } = p;
            return rest;
          }
          return p;
        });
        this.#projects = new Map(migrated.map((p) => [p.id, p]));
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        throw err;
      }
    }
  }

  list(): readonly ProjectState[] {
    return [...this.#projects.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  get(projectId: string): ProjectState | undefined {
    return this.#projects.get(projectId);
  }

  require(projectId: string): ProjectState {
    const found = this.#projects.get(projectId);
    if (!found) {
      throw new Error(`找不到指定项目: ${projectId}`);
    }
    return found;
  }

  /**
   * 新建受信任项目或导入/打开本机已有工程目录：
   * 自动创建 .meowa/.gdignore 与 .meowa/.gitignore（隔离 local/ 与 raw/），并探测 Godot / Web 引擎特征。
   */
  async createOrOpenProject(input: {
    readonly name?: string;
    readonly workspacePath?: string;
    readonly engineKind?: ProjectEngineKind;
    readonly origin?: ProjectOrigin;
    readonly templateId?: string;
    readonly mustExist?: boolean;
  }): Promise<ProjectState> {
    const id = randomUUID();
    const trimmedWorkspacePath = input.workspacePath?.trim();
    const isFreshManagedWorkspace = !trimmedWorkspacePath;
    if (input.mustExist && !trimmedWorkspacePath) {
      throw new WorkspacePathValidationError("导入已有工程时必须提供有效的本地目录路径");
    }
    const targetWorkspace = trimmedWorkspacePath
      ? path.resolve(trimmedWorkspacePath)
      : path.join(this.#defaultWorkspacesDir, id);

    if (input.mustExist) {
      // 导入已有工程时严格校验目标路径必须为已存在的文件夹，避免拼写错误静默新建空目录
      const targetStat = await stat(targetWorkspace).catch(() => null);
      if (!targetStat || !targetStat.isDirectory()) {
        throw new WorkspacePathValidationError(`指定的本地工程目录不存在或不是文件夹: ${targetWorkspace}`);
      }
    } else {
      await mkdir(targetWorkspace, { recursive: true });
    }
    const realWorkspace = await realpath(targetWorkspace);

    // 若该目录已注册过，直接返回已有项目记录
    const existing = [...this.#projects.values()].find(
      (item) => path.resolve(item.workspacePath) === realWorkspace,
    );
    if (existing) {
      return existing;
    }

    const existingEntries = trimmedWorkspacePath
      ? await readdir(realWorkspace).catch(() => [] as string[])
      : [];
    const isEffectivelyFreshEmptyDir =
      !input.origin &&
      !input.mustExist &&
      (isFreshManagedWorkspace || existingEntries.length === 0);
    const origin: ProjectOrigin =
      input.origin ?? (isEffectivelyFreshEmptyDir ? "created" : "opened");
    // 仅本机新建的受信任工作区在注册时直接写入 .meowa 辅助目录；外部打开的未信任目录保持零写盘只读，直至用户显式信任或保存
    if (origin === "created") {
      await initializeMeowaProjectMeta(realWorkspace);
    }
    const detectedEngine = input.engineKind ?? (await detectProjectEngine(realWorkspace));
    const now = new Date().toISOString();
    const storagePath = path.join(this.#projectsRootDir, id);
    await mkdir(storagePath, { recursive: true });

    const project: ProjectState = {
      id,
      name: input.name?.trim() || path.basename(realWorkspace) || "Untitled Game",
      workspacePath: realWorkspace,
      storagePath,
      engineKind: detectedEngine,
      origin,
      ...(origin === "created" ? { trustedAt: now, engagedAt: now } : {}),
      ...(input.templateId ? { templateId: input.templateId } : {}),
      createdAt: now,
      updatedAt: now,
    };

    this.#projects.set(id, project);
    await this.#persist();
    return project;
  }

  /**
   * 显式授予外部打开或社区 Remix 工程完整代码执行信任（写入独立 trustedAt 并初始化 .meowa 隔离目录）
   */
  async grantWorkspaceTrust(projectId: string): Promise<ProjectState> {
    const existing = this.require(projectId);
    await initializeMeowaProjectMeta(existing.workspacePath);
    if (existing.trustedAt) return existing;
    const now = new Date().toISOString();
    const updated: ProjectState = {
      ...existing,
      trustedAt: now,
      engagedAt: existing.engagedAt ?? now,
      updatedAt: now,
    };
    this.#projects.set(projectId, updated);
    await this.#persist();
    return updated;
  }

  /**
   * 预扫描未信任外部工程中的潜在可执行高危面（供信任授权前向用户透明高亮提示）：
   * 涵盖 *.gdextension 原生动态库、@tool 编辑器脚本、仓库级 CLI 配置钩子与 package.json 生命周期脚本。
   */
  async scanWorkspaceTrustHazards(projectId: string): Promise<readonly string[]> {
    const project = this.require(projectId);
    const hazards: string[] = [];
    await collectTrustHazardsRecursive(project.workspacePath, "", 0, hazards);
    return hazards;
  }

  /** 兼容历史调用入口：仅在显式信任动作时委托至 grantWorkspaceTrust */
  async markEngaged(projectId: string): Promise<ProjectState> {
    return this.grantWorkspaceTrust(projectId);
  }

  async touch(projectId: string): Promise<void> {
    const existing = this.#projects.get(projectId);
    if (!existing) return;
    this.#projects.set(projectId, {
      ...existing,
      updatedAt: new Date().toISOString(),
    });
    await this.#persist();
  }

  /** 读取工作区安全文件目录树（供右侧「代码与文件树」面板展示） */
  async readWorkspaceTree(projectId: string, maxDepth = 4): Promise<readonly WorkspaceFileNode[]> {
    const project = this.require(projectId);
    return scanDirectoryTree(project.workspacePath, "", 0, maxDepth);
  }

  /** 安全读取工作区内单个文本文件内容（用于右侧只读代码预览） */
  async readWorkspaceTextFile(
    projectId: string,
    relativePath: string,
  ): Promise<{ readonly content: string; readonly truncated: boolean }> {
    const project = this.require(projectId);
    const { targetFullPath } = await assertRealPathInsideWorkspace(
      project.workspacePath,
      relativePath,
    );
    const bytes = await readFile(targetFullPath);
    if (bytes.includes(0)) {
      throw new Error("当前文件为二进制资产，无法以纯文本展示");
    }
    const maxPreviewBytes = 256 * 1024;
    const truncated = bytes.byteLength > maxPreviewBytes;
    const content = bytes.subarray(0, maxPreviewBytes).toString("utf8");
    return { content, truncated };
  }

  async #persist(): Promise<void> {
    const payload: StoredProjectsRegistry = {
      version: 1,
      projects: this.list(),
    };
    const tempFile = `${this.#registryFile}.${randomUUID()}.tmp`;
    await writeFile(tempFile, JSON.stringify(payload, null, 2), "utf8");
    await rename(tempFile, this.#registryFile);
  }
}

/** 初始化项目内 .meowa 目录隔离守卫（.gdignore 防 Godot 误扫，.gitignore 排除瞬态票据与候选原图） */
export async function initializeMeowaProjectMeta(workspaceRoot: string): Promise<void> {
  const metaDir = path.join(workspaceRoot, PROJECT_PATHS.metaRoot);
  await mkdir(path.join(workspaceRoot, PROJECT_PATHS.canvasDir), { recursive: true });
  await mkdir(path.join(workspaceRoot, PROJECT_PATHS.sourcesDir), { recursive: true });
  await mkdir(path.join(workspaceRoot, PROJECT_PATHS.localTransientDir), { recursive: true });

  const gdignorePath = path.join(workspaceRoot, PROJECT_PATHS.gdignore);
  const gdExists = await stat(gdignorePath).catch(() => null);
  if (!gdExists) {
    await writeFile(gdignorePath, "", "utf8");
  }

  const metaGitignorePath = path.join(metaDir, ".gitignore");
  const gitignoreExists = await stat(metaGitignorePath).catch(() => null);
  if (!gitignoreExists) {
    await writeFile(
      metaGitignorePath,
      "# 忽略本机瞬态运行票据与未采用的多源生图原图缓存\nlocal/\nraw/\n",
      "utf8",
    );
  }
}

async function detectProjectEngine(workspaceRoot: string): Promise<ProjectEngineKind> {
  const hasGodot = Boolean(await stat(path.join(workspaceRoot, "project.godot")).catch(() => null));
  const hasWeb =
    Boolean(await stat(path.join(workspaceRoot, "package.json")).catch(() => null)) ||
    Boolean(await stat(path.join(workspaceRoot, "index.html")).catch(() => null));
  if (hasGodot && hasWeb) return "hybrid";
  if (hasGodot) return "godot";
  if (hasWeb) return "web";
  // 默认以 Godot + Web 双支持模式初始化新工作区
  return "godot";
}

async function scanDirectoryTree(
  workspaceRoot: string,
  relDir: string,
  depth: number,
  maxDepth: number,
): Promise<readonly WorkspaceFileNode[]> {
  if (depth >= maxDepth) return [];
  const fullDir = relDir ? path.join(workspaceRoot, relDir) : workspaceRoot;
  const entries = await readdir(fullDir, { withFileTypes: true }).catch(() => []);
  const nodes: WorkspaceFileNode[] = [];

  const sorted = [...entries].sort((a, b) => {
    if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  for (const entry of sorted) {
    if (SNAPSHOT_EXCLUDED_ANYWHERE.has(entry.name) || entry.isSymbolicLink()) {
      continue;
    }
    const childRel = relDir ? `${toPosixRelativePath(relDir)}/${entry.name}` : entry.name;
    if (childRel === PROJECT_PATHS.localTransientDir) {
      continue;
    }
    if (entry.isDirectory()) {
      const children = await scanDirectoryTree(workspaceRoot, childRel, depth + 1, maxDepth);
      nodes.push({
        name: entry.name,
        relativePath: childRel,
        kind: "directory",
        children,
      });
    } else if (entry.isFile()) {
      const fileStat = await stat(path.join(workspaceRoot, childRel)).catch(() => null);
      nodes.push({
        name: entry.name,
        relativePath: childRel,
        kind: "file",
        ...(fileStat ? { sizeBytes: fileStat.size } : {}),
      });
    }
  }
  return nodes;
}

/** 递归只读扫描工作区内的高风险可执行文件与钩子配置（零写盘） */
async function collectTrustHazardsRecursive(
  workspaceRoot: string,
  relDir: string,
  depth: number,
  outHazards: string[],
): Promise<void> {
  if (depth > 5 || outHazards.length >= 50) return;
  const fullDir = relDir ? path.join(workspaceRoot, relDir) : workspaceRoot;
  const entries = await readdir(fullDir, { withFileTypes: true }).catch(() => []);

  for (const entry of entries) {
    if (entry.isSymbolicLink() || entry.name === "node_modules" || entry.name === ".godot") {
      continue;
    }
    const rel = relDir ? `${relDir}/${entry.name}` : entry.name;

    if (entry.isDirectory()) {
      if (entry.name === ".claude" || entry.name === ".codex" || rel === ".git/hooks") {
        outHazards.push(`Repo-local agent/git config directory: ${rel}/`);
        continue;
      }
      if (entry.name === ".git") {
        const hooksEntries = await readdir(path.join(fullDir, ".git", "hooks")).catch(() => []);
        const activeHooks = hooksEntries.filter((h) => !h.endsWith(".sample"));
        if (activeHooks.length > 0) {
          outHazards.push(`Active Git hooks (${String(activeHooks.length)}): .git/hooks/`);
        }
        continue;
      }
      await collectTrustHazardsRecursive(workspaceRoot, rel, depth + 1, outHazards);
      continue;
    }

    if (!entry.isFile()) continue;
    const lower = entry.name.toLowerCase();
    if (lower.endsWith(".gdextension") || lower.endsWith(".dll") || lower.endsWith(".so") || lower.endsWith(".dylib")) {
      outHazards.push(`Native extension binary/manifest: ${rel}`);
    } else if (lower.endsWith(".gd")) {
      const head = await readFile(path.join(workspaceRoot, rel), "utf8").catch(() => "");
      if (/^\s*@tool\b/mu.test(head.slice(0, 2048))) {
        outHazards.push(`Godot @tool editor script: ${rel}`);
      }
    } else if (lower === "package.json") {
      try {
        const pkg = JSON.parse(await readFile(path.join(workspaceRoot, rel), "utf8")) as {
          scripts?: Record<string, string>;
        };
        const scriptKeys = Object.keys(pkg.scripts ?? {});
        if (scriptKeys.length > 0) {
          outHazards.push(`NPM scripts (${scriptKeys.join(", ")}): ${rel}`);
        }
      } catch {
        // 忽略损坏 JSON
      }
    }
  }
}
