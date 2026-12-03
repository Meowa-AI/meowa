// 内容寻址工作区快照与三方脏状态协商安全回滚存储（WorkspaceCheckpointStore）
// 修复三方评审 P0-4 / P1-2 / P1-4：
// 1. 严格遵循 project-layout.ts：全局排除任意深度的 .godot，保留 .meowa/canvas 与 .meowa/sources，强制排除 .meowa/local 与 .meowa/raw；
// 2. 基于 SHA-256 内容寻址去重，相同图层 PNG / 代码文件跨多轮对话仅存一份物理字节；
// 3. Undo 前强制执行「磁盘冲突 + 画布/工坊未保存草稿 + 外部 Godot 未保存场景」三方脏状态协商，拒绝静默覆盖。

import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import ignore, { type Ignore } from "ignore";
import type {
  TurnFileChangeSummary,
  UndoDirtyHazard,
  UndoTurnRequest,
  UndoTurnResponse,
} from "../../shared/contracts.js";
import {
  isForceKeptInSnapshot,
  isSnapshotExcludedPath,
  MAX_SNAPSHOT_FILE_BYTES,
  SNAPSHOT_EXCLUDED_ANYWHERE,
  toPosixRelativePath,
} from "../../shared/project-layout.js";
import {
  assertRealPathInsideWorkspace,
  computeSha256Hex,
  type WorkspaceWriteCoordinator,
} from "./write-coordinator.js";

/** 快照提交清单：记录该时间点工作区内所有受保护文件的相对路径、SHA-256 与字节大小 */
export interface SnapshotCommitManifest {
  readonly commitId: string;
  readonly createdAt: number;
  readonly files: Readonly<
    Record<
      string,
      {
        readonly sha256: string;
        readonly size: number;
      }
    >
  >;
}

/**
 * 外部编辑器脏状态检查探针接口：
 * 画布未保存草稿、子工坊未保存修改、以及外部 Godot 编辑器未保存的 .tscn 场景均通过注册此探针参与 Undo 安全协商。
 */
export type DirtyStateInspector = (
  projectId: string,
  affectedPaths: readonly string[],
) => Promise<readonly UndoDirtyHazard[]>;

export class WorkspaceCheckpointStore {
  readonly #dirtyInspectors = new Set<DirtyStateInspector>();

  constructor(private readonly coordinator: WorkspaceWriteCoordinator) {}

  /** 注册外部脏状态检查探针，返回注销函数 */
  registerDirtyInspector(inspector: DirtyStateInspector): () => void {
    this.#dirtyInspectors.add(inspector);
    return () => {
      this.#dirtyInspectors.delete(inspector);
    };
  }

  /** 为项目当前磁盘状态创建一份去重内容寻址快照，返回 commitId */
  async createSnapshot(projectStorageDir: string, workspaceRoot: string): Promise<string> {
    return this.coordinator.runExclusive(workspaceRoot, async () => {
      const blobsDir = path.join(projectStorageDir, "checkpoints", "blobs");
      const commitsDir = path.join(projectStorageDir, "checkpoints", "commits");
      await mkdir(blobsDir, { recursive: true });
      await mkdir(commitsDir, { recursive: true });

      const gitignoreMatcher = await loadRootGitignore(workspaceRoot);
      const filesMap: Record<string, { sha256: string; size: number }> = {};

      await this.#walkAndStore(workspaceRoot, "", gitignoreMatcher, blobsDir, filesMap);

      const commitId = `${Date.now().toString(36)}-${randomUUID().slice(0, 12)}`;
      const manifest: SnapshotCommitManifest = {
        commitId,
        createdAt: Date.now(),
        files: filesMap,
      };
      const commitPath = path.join(commitsDir, `${commitId}.json`);
      const tempPath = `${commitPath}.tmp`;
      await writeFile(tempPath, JSON.stringify(manifest), "utf8");
      await rename(tempPath, commitPath);
      return commitId;
    });
  }

  /** 读取两次快照之间的文件增删改与行数差异摘要 */
  async diffSnapshots(
    projectStorageDir: string,
    beforeCommitId: string,
    afterCommitId: string,
  ): Promise<readonly TurnFileChangeSummary[]> {
    const before = await this.readCommit(projectStorageDir, beforeCommitId);
    const after = await this.readCommit(projectStorageDir, afterCommitId);
    const allPaths = [...new Set([...Object.keys(before.files), ...Object.keys(after.files)])].sort();
    const changes: TurnFileChangeSummary[] = [];

    for (const relPath of allPaths) {
      const b = before.files[relPath];
      const a = after.files[relPath];
      if (!b && a) {
        const text = await this.#readTextBlobSafe(projectStorageDir, a.sha256, a.size);
        changes.push({
          path: relPath,
          kind: "added",
          additions: text !== null ? countLines(text) : 0,
          deletions: 0,
        });
      } else if (b && !a) {
        const text = await this.#readTextBlobSafe(projectStorageDir, b.sha256, b.size);
        changes.push({
          path: relPath,
          kind: "removed",
          additions: 0,
          deletions: text !== null ? countLines(text) : 0,
        });
      } else if (b && a && b.sha256 !== a.sha256) {
        const beforeText = await this.#readTextBlobSafe(projectStorageDir, b.sha256, b.size);
        const afterText = await this.#readTextBlobSafe(projectStorageDir, a.sha256, a.size);
        const { additions, deletions } =
          beforeText !== null && afterText !== null
            ? estimateLineDelta(beforeText, afterText)
            : { additions: 0, deletions: 0 };
        changes.push({
          path: relPath,
          kind: "modified",
          additions,
          deletions,
        });
      }
    }
    return changes;
  }

  /**
   * 安全回滚指定回合的文件修改：
   * 1. 比对当前磁盘状态与 afterCommit，若用户在 AI 回合结束后又手动改了同一文件，标记为 disk-conflict；
   * 2. 调用所有已注册的画布/工坊/外部 Godot 脏状态探针，汇总未保存内存草稿风险；
   * 3. 若存在任何风险且未显式传 forceOverwrite: true，零破坏返回 requires-confirmation。
   */
  async undoTurnSafely(
    projectId: string,
    projectStorageDir: string,
    workspaceRoot: string,
    request: UndoTurnRequest,
  ): Promise<UndoTurnResponse> {
    const before = await this.readCommit(projectStorageDir, request.beforeCommitId);
    const after = await this.readCommit(projectStorageDir, request.afterCommitId);

    // 计算该回合涉及变更的所有相对路径
    const candidatePaths = [
      ...new Set([...Object.keys(before.files), ...Object.keys(after.files)]),
    ]
      .filter((p) => before.files[p]?.sha256 !== after.files[p]?.sha256)
      .sort();

    if (candidatePaths.length === 0) {
      return { status: "applied", changedPaths: [], hazards: [] };
    }

    return this.coordinator.runExclusive(workspaceRoot, async () => {
      const hazards: UndoDirtyHazard[] = [];

      // 1. 检测磁盘后续人工修改冲突
      for (const relPath of candidatePaths) {
        const expectedAfter = after.files[relPath];
        const { targetFullPath } = await assertRealPathInsideWorkspace(workspaceRoot, relPath);
        const currentBytes = await readFile(targetFullPath).catch((err) => {
          if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
          throw err;
        });
        const currentSha = currentBytes ? computeSha256Hex(currentBytes) : null;
        const afterSha = expectedAfter?.sha256 ?? null;

        // 若磁盘当前状态既不等于 after（说明后续被改过），也不等于 before（尚未手动还原）
        if (currentSha !== afterSha && currentSha !== (before.files[relPath]?.sha256 ?? null)) {
          hazards.push({
            source: "disk-conflict",
            targetPath: relPath,
            description: `文件在 AI 修改后又发生了新的磁盘变更 (${relPath})`,
          });
        }
      }

      // 2. 询问所有外部编辑器与画布/工坊探针是否存在未保存脏状态
      for (const inspector of this.#dirtyInspectors) {
        const reported = await inspector(projectId, candidatePaths);
        hazards.push(...reported);
      }

      if (hazards.length > 0 && !request.forceOverwrite) {
        return {
          status: "requires-confirmation",
          changedPaths: [],
          hazards,
        };
      }

      // 3. 正式执行回滚：还原修改/被删文件，删除本轮新增文件
      const changedPaths: string[] = [];
      for (const relPath of candidatePaths) {
        const targetEntry = before.files[relPath];
        const { targetFullPath } = await assertRealPathInsideWorkspace(workspaceRoot, relPath);

        if (!targetEntry) {
          // 该文件是该轮新增的，安全移除
          await rm(targetFullPath, { force: true });
          changedPaths.push(relPath);
        } else {
          const blobBytes = await this.#readBlob(projectStorageDir, targetEntry.sha256);
          await mkdir(path.dirname(targetFullPath), { recursive: true });
          const tempPath = `${targetFullPath}.${randomUUID()}.undo-tmp`;
          await writeFile(tempPath, blobBytes);
          await rename(tempPath, targetFullPath);
          changedPaths.push(relPath);
        }
      }

      return {
        status: "applied",
        changedPaths,
        hazards,
      };
    });
  }

  async readCommit(projectStorageDir: string, commitId: string): Promise<SnapshotCommitManifest> {
    if (!/^[a-z0-9-]+$/iu.test(commitId)) {
      throw new Error(`无效的快照提交 ID: ${commitId}`);
    }
    const commitPath = path.join(projectStorageDir, "checkpoints", "commits", `${commitId}.json`);
    const raw = await readFile(commitPath, "utf8");
    return JSON.parse(raw) as SnapshotCommitManifest;
  }

  async #walkAndStore(
    workspaceRoot: string,
    currentRelDir: string,
    gitignoreMatcher: Ignore | null,
    blobsDir: string,
    outFiles: Record<string, { sha256: string; size: number }>,
  ): Promise<void> {
    const dirFullPath = currentRelDir ? path.join(workspaceRoot, currentRelDir) : workspaceRoot;
    const entries = await readdir(dirFullPath, { withFileTypes: true });

    for (const entry of entries) {
      if (SNAPSHOT_EXCLUDED_ANYWHERE.has(entry.name)) {
        continue;
      }
      // 跳过符号链接，防止循环引用或捕获工作区外部敏感文件
      if (entry.isSymbolicLink()) {
        continue;
      }

      const relPosix = currentRelDir
        ? `${toPosixRelativePath(currentRelDir)}/${entry.name}`
        : entry.name;

      if (isSnapshotExcludedPath(relPosix)) {
        continue;
      }

      if (gitignoreMatcher) {
        const checkTarget = entry.isDirectory() ? `${relPosix}/` : relPosix;
        if (
          gitignoreMatcher.ignores(checkTarget) &&
          !isForceKeptInSnapshot(relPosix, entry.isDirectory())
        ) {
          continue;
        }
      }

      if (entry.isDirectory()) {
        await this.#walkAndStore(workspaceRoot, relPosix, gitignoreMatcher, blobsDir, outFiles);
      } else if (entry.isFile()) {
        const fullPath = path.join(workspaceRoot, relPosix);
        const fileStat = await stat(fullPath);
        if (fileStat.size > MAX_SNAPSHOT_FILE_BYTES) {
          continue;
        }
        const bytes = await readFile(fullPath);
        const sha256 = computeSha256Hex(bytes);
        const bucketDir = path.join(blobsDir, sha256.slice(0, 2));
        const blobPath = path.join(bucketDir, sha256);
        const exists = await stat(blobPath).catch(() => null);
        if (!exists) {
          await mkdir(bucketDir, { recursive: true });
          const tempBlob = `${blobPath}.${randomUUID()}.tmp`;
          await writeFile(tempBlob, bytes);
          await rename(tempBlob, blobPath).catch(async () => {
            await rm(tempBlob, { force: true }).catch(() => undefined);
          });
        }
        outFiles[relPosix] = { sha256, size: bytes.byteLength };
      }
    }
  }

  async #readBlob(projectStorageDir: string, sha256: string): Promise<Buffer> {
    const blobPath = path.join(
      projectStorageDir,
      "checkpoints",
      "blobs",
      sha256.slice(0, 2),
      sha256,
    );
    return readFile(blobPath);
  }

  async #readTextBlobSafe(
    projectStorageDir: string,
    sha256: string,
    size: number,
  ): Promise<string | null> {
    // 超过 512 KiB 或包含 NUL 字节的二进制文件不做文本行数对比
    if (size > 512 * 1024) return null;
    const buf = await this.#readBlob(projectStorageDir, sha256);
    if (buf.includes(0)) return null;
    return buf.toString("utf8");
  }
}

async function loadRootGitignore(workspaceRoot: string): Promise<Ignore | null> {
  try {
    const raw = await readFile(path.join(workspaceRoot, ".gitignore"), "utf8");
    return ignore().add(raw);
  } catch {
    return null;
  }
}

function countLines(text: string): number {
  if (!text) return 0;
  return text.split(/\r?\n/u).length;
}

function estimateLineDelta(
  beforeText: string,
  afterText: string,
): { additions: number; deletions: number } {
  const beforeLines = beforeText.split(/\r?\n/u);
  const afterLines = afterText.split(/\r?\n/u);
  const beforeCounts = new Map<string, number>();
  for (const line of beforeLines) {
    beforeCounts.set(line, (beforeCounts.get(line) ?? 0) + 1);
  }
  let shared = 0;
  for (const line of afterLines) {
    const count = beforeCounts.get(line) ?? 0;
    if (count > 0) {
      shared++;
      beforeCounts.set(line, count - 1);
    }
  }
  return {
    additions: Math.max(0, afterLines.length - shared),
    deletions: Math.max(0, beforeLines.length - shared),
  };
}
