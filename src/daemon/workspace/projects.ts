// 本地游戏工程注册表、目录结构初始化与安全文件树读取服务
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import ignore, { type Ignore } from "ignore";
import {
  resolveProjectCloudId,
  type ProjectCloudBinding,
  type ProjectEngineKind,
  type ProjectOrigin,
  type ProjectPreferredView,
  type ProjectState,
  type WorkspaceFileNode,
} from "../../shared/contracts.js";
import {
  isForceKeptInSnapshot,
  isSnapshotExcludedPath,
  PROJECT_PATHS,
  SNAPSHOT_EXCLUDED_ANYWHERE,
  toPosixRelativePath,
} from "../../shared/project-layout.js";
import {
  readStoredAsync,
  refuseUnreadable,
  writeStoredAsync,
  type Stored,
} from "../infra/stored.js";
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
  #storedRegistry: Stored<StoredProjectsRegistry> = { value: { version: 1, projects: [] } };

  constructor(dataDirectory: string) {
    this.#registryFile = path.join(dataDirectory, "projects.json");
    this.#projectsRootDir = path.join(dataDirectory, "project-storage");
    this.#defaultWorkspacesDir = path.join(dataDirectory, "workspaces");
  }

  async load(): Promise<void> {
    await mkdir(this.#projectsRootDir, { recursive: true });
    await mkdir(this.#defaultWorkspacesDir, { recursive: true });
    // 通过统一 stored.ts 读取：兼容 BOM，遇损坏或更高版本 schema 时标记 unreadable 且拒绝回写覆盖
    const stored = await readStoredAsync<StoredProjectsRegistry>(
      this.#registryFile,
      { version: 1, projects: [] },
      (value) =>
        value.version === 1 && Array.isArray(value.projects)
          ? { version: 1, projects: value.projects as ProjectState[] }
          : undefined,
    );
    this.#storedRegistry = stored;
    if (stored.unreadable) {
      this.#projects = new Map();
      return;
    }
    // 安全升级迁移：仅 origin="created" 自动补齐 trustedAt；外部打开或导入的旧工程若仅有历史 engagedAt 而无独立 trustedAt，一律迁回未信任受限态
    const migrated = stored.value.projects.map((p): ProjectState => {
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

  list(): readonly ProjectState[] {
    return [...this.#projects.values()].sort((a, b) => {
      const pinA = typeof a.pinnedAt === "number" ? a.pinnedAt : 0;
      const pinB = typeof b.pinnedAt === "number" ? b.pinnedAt : 0;
      if (pinA !== pinB) return pinB - pinA;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }

  /** 当前 projects.json 是否因损坏或来自更高版本而处于不可读只读保护态 */
  isRegistryUnreadable(): boolean {
    return Boolean(this.#storedRegistry.unreadable);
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

  /** 查找已绑定指定网页版云画布 ID 的本地工作区（可选校验云端 Origin 一致性） */
  findByBoundCloudProjectId(cloudProjectId: string, cloudOrigin?: string): ProjectState | undefined {
    const clean = cloudProjectId.trim();
    if (!clean) return undefined;
    const normOrigin = cloudOrigin?.trim().replace(/\/+$/u, "");
    return [...this.#projects.values()].find((p) => {
      const pid = resolveProjectCloudId(p);
      if (pid !== clean) return false;
      if (normOrigin && p.cloudBinding?.cloudOrigin) {
        return p.cloudBinding.cloudOrigin.replace(/\/+$/u, "") === normOrigin;
      }
      return true;
    });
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
    readonly cloudBinding?: ProjectCloudBinding;
    readonly boundCloudProjectId?: string;
    readonly pinnedAt?: number | null;
    readonly coverRenderingMode?: "pixelated" | "smooth";
    readonly preferredView?: ProjectPreferredView;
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

    const resolvedCloudId = input.cloudBinding?.cloudProjectId ?? input.boundCloudProjectId;
    const project: ProjectState = {
      id,
      name: input.name?.trim() || path.basename(realWorkspace) || "Untitled Game",
      workspacePath: realWorkspace,
      storagePath,
      engineKind: detectedEngine,
      origin,
      ...(origin === "created" ? { trustedAt: now, engagedAt: now } : {}),
      ...(input.templateId ? { templateId: input.templateId } : {}),
      ...(input.cloudBinding ? { cloudBinding: input.cloudBinding } : {}),
      ...(resolvedCloudId ? { boundCloudProjectId: resolvedCloudId } : {}),
      ...(input.pinnedAt !== undefined ? { pinnedAt: input.pinnedAt } : {}),
      ...(input.coverRenderingMode ? { coverRenderingMode: input.coverRenderingMode } : {}),
      ...(input.preferredView ? { preferredView: input.preferredView } : {}),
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

  /**
   * 原子更新项目元数据（名称、置顶、云绑定状态、引擎类型、封面采样模式与用户视图偏好）
   */
  async updateProject(
    projectId: string,
    patch: {
      readonly name?: string;
      readonly pinnedAt?: number | null;
      readonly cloudBinding?: ProjectCloudBinding | null;
      readonly coverRenderingMode?: "pixelated" | "smooth";
      readonly preferredView?: ProjectPreferredView;
      readonly engineKind?: ProjectEngineKind;
      /** 后台静默同步云端状态（如 unavailable/pinnedAt）时不推进本地 updatedAt 排序 */
      readonly silentTimestamp?: boolean;
    },
  ): Promise<ProjectState> {
    const existing = this.require(projectId);
    const nextName = patch.name !== undefined ? patch.name.trim() || existing.name : existing.name;
    let nextCloudBinding = existing.cloudBinding;
    let nextBoundCloudId = existing.boundCloudProjectId;
    if (patch.cloudBinding === null) {
      nextCloudBinding = undefined;
      nextBoundCloudId = undefined;
    } else if (patch.cloudBinding !== undefined) {
      nextCloudBinding = patch.cloudBinding;
      nextBoundCloudId = patch.cloudBinding.cloudProjectId;
    }

    const {
      cloudBinding: _oldBinding,
      boundCloudProjectId: _oldBoundId,
      pinnedAt: _oldPinned,
      coverRenderingMode: _oldCoverMode,
      preferredView: _oldPrefView,
      ...rest
    } = existing;

    const nextPinned =
      patch.pinnedAt !== undefined ? patch.pinnedAt : existing.pinnedAt;
    const nextCoverMode =
      patch.coverRenderingMode ?? existing.coverRenderingMode;
    const nextPrefView =
      patch.preferredView ?? existing.preferredView;

    const updated: ProjectState = {
      ...rest,
      name: nextName,
      engineKind: patch.engineKind ?? existing.engineKind,
      ...(nextCloudBinding ? { cloudBinding: nextCloudBinding } : {}),
      ...(nextBoundCloudId ? { boundCloudProjectId: nextBoundCloudId } : {}),
      ...(nextPinned !== undefined ? { pinnedAt: nextPinned } : {}),
      ...(nextCoverMode ? { coverRenderingMode: nextCoverMode } : {}),
      ...(nextPrefView ? { preferredView: nextPrefView } : {}),
      updatedAt: patch.silentTimestamp ? existing.updatedAt : new Date().toISOString(),
    };
    this.#projects.set(projectId, updated);
    await this.#persist();
    return updated;
  }

  /** 云项目确认删除后，解除本机所有指向该云项目的本地工程绑定 */
  async unbindCloudProjectFromAll(cloudProjectId: string, cloudOrigin?: string): Promise<void> {
    const clean = cloudProjectId.trim();
    if (!clean) return;
    const normOrigin = cloudOrigin?.trim().replace(/\/+$/u, "");
    let changed = false;
    for (const [id, proj] of this.#projects.entries()) {
      const boundId = resolveProjectCloudId(proj);
      if (boundId !== clean) continue;
      if (
        normOrigin &&
        proj.cloudBinding?.cloudOrigin &&
        proj.cloudBinding.cloudOrigin.replace(/\/+$/u, "") !== normOrigin
      ) {
        continue;
      }
      const { cloudBinding: _b, boundCloudProjectId: _legacy, ...rest } = proj;
      this.#projects.set(id, rest);
      changed = true;
    }
    if (changed) {
      await this.#persist();
    }
  }

  /** 从注册表移除本地项目条目（不删除磁盘工作区文件） */
  async removeProjectRecord(projectId: string): Promise<ProjectState | undefined> {
    const existing = this.#projects.get(projectId);
    if (!existing) return undefined;
    this.#projects.delete(projectId);
    await this.#persist();
    return existing;
  }

  /**
   * 严格使用 realpath 校验目标工作区目录是否为 Daemon 受管 workspaces/ 根目录下的直接子目录：
   * 防止软链接/目录联接（Junction）越界，确保外部导入目录（origin="opened"）绝不会被移入回收站。
   */
  async isManagedWorkspacePath(workspacePath: string): Promise<boolean> {
    try {
      const [managedRootReal, targetReal] = await Promise.all([
        realpath(this.#defaultWorkspacesDir),
        realpath(workspacePath),
      ]);
      if (targetReal === managedRootReal) return false;
      const rel = path.relative(managedRootReal, targetReal);
      if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
        return false;
      }
      const segments = rel.split(path.sep).filter(Boolean);
      return segments.length === 1;
    } catch {
      return false;
    }
  }

  /** 检测工作区内是否已包含实际初始化的 Godot 或 Web 游戏引擎入口文件（用于三优先级智能打开路由） */
  async hasInitializedEngineFiles(projectId: string): Promise<boolean> {
    const project = this.#projects.get(projectId);
    if (!project) return false;
    const markers = ["project.godot", "index.html", "package.json"];
    const checks = await Promise.all(
      markers.map((name) => stat(path.join(project.workspacePath, name)).catch(() => null)),
    );
    return checks.some((s) => Boolean(s?.isFile()));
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
    refuseUnreadable(this.#storedRegistry, "projects.json");
    const payload: StoredProjectsRegistry = {
      version: 1,
      projects: this.list(),
    };
    await writeStoredAsync(this.#registryFile, payload);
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

async function loadProjectRootGitignore(workspaceRoot: string): Promise<Ignore | null> {
  try {
    const raw = await readFile(path.join(workspaceRoot, ".gitignore"), "utf8");
    return ignore().add(raw);
  } catch {
    return null;
  }
}

async function scanDirectoryTree(
  workspaceRoot: string,
  relDir: string,
  depth: number,
  maxDepth: number,
  gitignoreMatcher?: Ignore | null,
): Promise<readonly WorkspaceFileNode[]> {
  if (depth >= maxDepth) return [];
  const matcher =
    gitignoreMatcher === undefined
      ? await loadProjectRootGitignore(workspaceRoot)
      : gitignoreMatcher;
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
    // 跳过构建产物、临时/原图目录及 .gitignore 忽略的大型本地目录（保留 .meowa/canvas 与 .meowa/sources）
    if (isSnapshotExcludedPath(childRel)) {
      continue;
    }
    if (matcher) {
      const checkTarget = entry.isDirectory() ? `${childRel}/` : childRel;
      if (matcher.ignores(checkTarget) && !isForceKeptInSnapshot(childRel, entry.isDirectory())) {
        continue;
      }
    }
    if (entry.isDirectory()) {
      const children = await scanDirectoryTree(
        workspaceRoot,
        childRel,
        depth + 1,
        maxDepth,
        matcher,
      );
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
