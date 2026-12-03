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
        this.#projects = new Map(parsed.projects.map((p) => [p.id, p]));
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
  }): Promise<ProjectState> {
    const id = randomUUID();
    const isFreshManagedWorkspace = !input.workspacePath;
    const targetWorkspace = input.workspacePath
      ? path.resolve(input.workspacePath)
      : path.join(this.#defaultWorkspacesDir, id);

    await mkdir(targetWorkspace, { recursive: true });
    const realWorkspace = await realpath(targetWorkspace);

    // 若该目录已注册过，直接返回已有项目记录
    const existing = [...this.#projects.values()].find(
      (item) => path.resolve(item.workspacePath) === realWorkspace,
    );
    if (existing) {
      return existing;
    }

    await initializeMeowaProjectMeta(realWorkspace);
    const detectedEngine = input.engineKind ?? (await detectProjectEngine(realWorkspace));
    const now = new Date().toISOString();
    const storagePath = path.join(this.#projectsRootDir, id);
    await mkdir(storagePath, { recursive: true });

    const origin: ProjectOrigin = input.origin ?? (isFreshManagedWorkspace ? "created" : "opened");
    const project: ProjectState = {
      id,
      name: input.name?.trim() || path.basename(realWorkspace) || "Untitled Game",
      workspacePath: realWorkspace,
      storagePath,
      engineKind: detectedEngine,
      origin,
      ...(origin === "created" ? { engagedAt: now } : {}),
      ...(input.templateId ? { templateId: input.templateId } : {}),
      createdAt: now,
      updatedAt: now,
    };

    this.#projects.set(id, project);
    await this.#persist();
    return project;
  }

  /** 当用户首次主动在外部/导入工程中发送对话或点击运行时，标记该工程已获执行信任 */
  async markEngaged(projectId: string): Promise<ProjectState> {
    const existing = this.require(projectId);
    if (existing.engagedAt) return existing;
    const now = new Date().toISOString();
    const updated: ProjectState = {
      ...existing,
      engagedAt: now,
      updatedAt: now,
    };
    this.#projects.set(projectId, updated);
    await this.#persist();
    return updated;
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
