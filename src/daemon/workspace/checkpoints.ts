// 分块流式内容寻址工作区快照与三方脏状态协商安全回滚存储（WorkspaceCheckpointStore）
// 核心保证：
// 1. 遵循单一排除规则（全局排除 .godot / node_modules，强制排除 .meowa/local 与 .meowa/raw，保留 .meowa/canvas 与 .meowa/sources）；
// 2. 分块流式 SHA-256 哈希与流式 CAS 落盘（含文件 fsync 持久校验），彻底支持 >32MiB 大体积游戏资产且不撑爆内存；
// 3. 显式三态快照语义（absent | present | legacy_uncaptured），仅确证 absent 才允许在 Undo 时删除文件，根除大资产缩体后被误删的 P0 隐患；
// 4. Undo 前强制执行「磁盘冲突 + 画布/工坊未保存草稿 + 外部 Godot 未保存场景」三方脏状态协商，先全量暂存校验再统一置换。

import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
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
  SNAPSHOT_EXCLUDED_ANYWHERE,
  toPosixRelativePath,
} from "../../shared/project-layout.js";
import {
  assertRealPathInsideWorkspace,
  type WorkspaceWriteCoordinator,
} from "./write-coordinator.js";

/** 快照条目三态枚举：仅确证 absent 允许在回滚时移除路径 */
export type SnapshotEntryState =
  | { readonly kind: "absent" }
  | { readonly kind: "present"; readonly sha256: string; readonly size: number; readonly mode?: number }
  | { readonly kind: "legacy_uncaptured"; readonly observedSize: number };

/** 快照提交清单：记录该时间点工作区内所有受保护文件的相对路径、SHA-256 与字节大小 */
export interface SnapshotCommitManifest {
  /** 清单结构版本：v2 表示已开启无体积上限的分块流式全量捕获 */
  readonly schemaVersion?: 2;
  readonly commitId: string;
  readonly createdAt: number;
  readonly files: Readonly<
    Record<
      string,
      {
        readonly sha256: string;
        readonly size: number;
        readonly mode?: number;
      }
    >
  >;
  /** 显式登记因历史策略或特殊权限未能入库的大文件墓碑，回滚时严禁按 absent 误删 */
  readonly legacyUncaptured?: Readonly<Record<string, { readonly observedSize: number }>>;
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

  /** 为项目当前磁盘状态创建一份分块流式去重内容寻址快照，返回 commitId */
  async createSnapshot(projectStorageDir: string, workspaceRoot: string): Promise<string> {
    return this.coordinator.runExclusive(workspaceRoot, async () => {
      const blobsDir = path.join(projectStorageDir, "checkpoints", "blobs");
      const commitsDir = path.join(projectStorageDir, "checkpoints", "commits");
      await mkdir(blobsDir, { recursive: true });
      await mkdir(commitsDir, { recursive: true });

      const gitignoreMatcher = await loadRootGitignore(workspaceRoot);
      const filesMap: Record<string, { sha256: string; size: number; mode?: number }> = {};

      await this.#walkAndStore(workspaceRoot, "", gitignoreMatcher, blobsDir, filesMap);

      const commitId = `${Date.now().toString(36)}-${randomUUID().slice(0, 12)}`;
      const manifest: SnapshotCommitManifest = {
        schemaVersion: 2,
        commitId,
        createdAt: Date.now(),
        files: filesMap,
      };
      const commitPath = path.join(commitsDir, `${commitId}.json`);
      const tempPath = `${commitPath}.${randomUUID()}.tmp`;
      await writeTextFileDurable(tempPath, JSON.stringify(manifest));
      await rename(tempPath, commitPath);
      return commitId;
    });
  }

  /** 解析指定路径在某个快照清单中的三态（absent | present | legacy_uncaptured） */
  resolveEntryState(manifest: SnapshotCommitManifest, relPath: string): SnapshotEntryState {
    const present = manifest.files[relPath];
    if (present) {
      return {
        kind: "present",
        sha256: present.sha256,
        size: present.size,
        ...(present.mode !== undefined ? { mode: present.mode } : {}),
      };
    }
    const uncaptured = manifest.legacyUncaptured?.[relPath];
    if (uncaptured) {
      return { kind: "legacy_uncaptured", observedSize: uncaptured.observedSize };
    }
    // 升级前的旧版 v1 清单未标记 schemaVersion=2，缺失记录不能等价证明 >32MiB 大文件不存在
    if (manifest.schemaVersion !== 2) {
      return { kind: "legacy_uncaptured", observedSize: -1 };
    }
    return { kind: "absent" };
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
   * 1. 流式比对当前磁盘状态与 afterCommit，若用户在 AI 回合结束后又手动改了同一文件，标记为 disk-conflict；
   * 2. 对 legacy_uncaptured 条目绝不执行静默删除；
   * 3. 调用所有已注册的画布/工坊/外部 Godot 脏状态探针，汇总未保存内存草稿风险；
   * 4. 先将全部待恢复文件流式写出并 fsync 至同目录暂存文件，校验无误后再统一执行替换与移除。
   */
  async undoTurnSafely(
    projectId: string,
    projectStorageDir: string,
    workspaceRoot: string,
    request: UndoTurnRequest,
  ): Promise<UndoTurnResponse> {
    const before = await this.readCommit(projectStorageDir, request.beforeCommitId);
    const after = await this.readCommit(projectStorageDir, request.afterCommitId);

    const candidatePaths = [
      ...new Set([
        ...Object.keys(before.files),
        ...Object.keys(before.legacyUncaptured ?? {}),
        ...Object.keys(after.files),
      ]),
    ]
      .filter((p) => before.files[p]?.sha256 !== after.files[p]?.sha256)
      .sort();

    if (candidatePaths.length === 0) {
      return { status: "applied", changedPaths: [], hazards: [] };
    }

    return this.coordinator.runExclusive(workspaceRoot, async () => {
      const hazards: UndoDirtyHazard[] = [];

      // 1. 检测磁盘后续人工修改冲突与历史未捕获大文件风险
      for (const relPath of candidatePaths) {
        const beforeState = this.resolveEntryState(before, relPath);
        const expectedAfter = after.files[relPath];
        const { targetFullPath } = await assertRealPathInsideWorkspace(workspaceRoot, relPath);
        const currentSha = await computeFileSha256StreamOrNull(targetFullPath);
        const afterSha = expectedAfter?.sha256 ?? null;

        if (beforeState.kind === "legacy_uncaptured") {
          hazards.push({
            source: "disk-conflict",
            targetPath: relPath,
            description: `文件在旧版快照中未捕获完整前像 (${relPath})，禁止自动删除以保护原始大资产`,
          });
          continue;
        }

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

      // 3. 预暂存阶段：先将全部 present 目标从 CAS 流式拷贝并 fsync 至临时文件，杜绝中途读失败留下半残工程
      const stagedRestores: Array<{
        readonly relPath: string;
        readonly targetFullPath: string;
        readonly tempPath: string;
      }> = [];
      const verifiedRemovals: Array<{
        readonly relPath: string;
        readonly targetFullPath: string;
      }> = [];

      try {
        for (const relPath of candidatePaths) {
          const beforeState = this.resolveEntryState(before, relPath);
          const { targetFullPath } = await assertRealPathInsideWorkspace(workspaceRoot, relPath);

          if (beforeState.kind === "absent") {
            verifiedRemovals.push({ relPath, targetFullPath });
          } else if (beforeState.kind === "present") {
            const blobPath = this.#resolveBlobPath(projectStorageDir, beforeState.sha256);
            const blobStat = await stat(blobPath).catch(() => null);
            if (!blobStat || !blobStat.isFile()) {
              throw new Error(`快照 CAS 对象缺失，已中止回滚以保护现场: ${relPath}`);
            }
            await mkdir(path.dirname(targetFullPath), { recursive: true });
            await assertRealPathInsideWorkspace(workspaceRoot, relPath);
            const tempPath = `${targetFullPath}.${randomUUID()}.undo-tmp`;
            await copyStreamDurable(blobPath, tempPath);
            stagedRestores.push({ relPath, targetFullPath, tempPath });
          }
          // legacy_uncaptured 即使在 forceOverwrite=true 下也绝不执行 rm 删除，保留磁盘现有资产
        }

        // 4. 提交阶段：统一执行原子重命名还原与确证新增文件清理
        const changedPaths: string[] = [];
        for (const item of stagedRestores) {
          await rename(item.tempPath, item.targetFullPath);
          changedPaths.push(item.relPath);
        }
        for (const item of verifiedRemovals) {
          await rm(item.targetFullPath, { force: true });
          changedPaths.push(item.relPath);
        }
        changedPaths.sort();

        return {
          status: "applied",
          changedPaths,
          hazards,
        };
      } finally {
        await Promise.all(
          stagedRestores.map(async (item) => {
            await rm(item.tempPath, { force: true }).catch(() => undefined);
          }),
        );
      }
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
    outFiles: Record<string, { sha256: string; size: number; mode?: number }>,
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
        const stored = await storeFileIntoCasStream(fullPath, blobsDir);
        outFiles[relPosix] = stored;
      }
    }
  }

  #resolveBlobPath(projectStorageDir: string, sha256: string): string {
    return path.join(projectStorageDir, "checkpoints", "blobs", sha256.slice(0, 2), sha256);
  }

  async #readTextBlobSafe(
    projectStorageDir: string,
    sha256: string,
    size: number,
  ): Promise<string | null> {
    // 超过 512 KiB 或包含 NUL 字节的二进制文件不做文本行数对比，避免大文件占满内存
    if (size > 512 * 1024) return null;
    const buf = await readFile(this.#resolveBlobPath(projectStorageDir, sha256));
    if (buf.includes(0)) return null;
    return buf.toString("utf8");
  }
}

/**
 * 分块流式计算文件 SHA-256 并同步写入不可变 CAS 存储桶（无 32MiB 上限，禁止静默吞掉落盘失败异常）
 */
async function storeFileIntoCasStream(
  sourceFullPath: string,
  blobsDir: string,
): Promise<{ readonly sha256: string; readonly size: number; readonly mode: number }> {
  const fileStat = await stat(sourceFullPath);
  const stagingDir = path.join(blobsDir, "_staging");
  await mkdir(stagingDir, { recursive: true });
  const tempBlob = path.join(stagingDir, `${randomUUID()}.tmp`);

  const hash = createHash("sha256");
  let byteCount = 0;

  const reader = createReadStream(sourceFullPath);
  const writer = createWriteStream(tempBlob, { flags: "wx" });

  reader.on("data", (chunk: Buffer | string) => {
    const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    hash.update(buf);
    byteCount += buf.byteLength;
  });

  try {
    await pipeline(reader, writer);
    await fsyncFilePath(tempBlob);

    const sha256 = hash.digest("hex");
    const bucketDir = path.join(blobsDir, sha256.slice(0, 2));
    const blobPath = path.join(bucketDir, sha256);

    const existing = await stat(blobPath).catch(() => null);
    if (existing && existing.isFile() && existing.size === byteCount) {
      await rm(tempBlob, { force: true }).catch(() => undefined);
      return { sha256, size: byteCount, mode: fileStat.mode };
    }

    await mkdir(bucketDir, { recursive: true });
    try {
      await rename(tempBlob, blobPath);
    } catch (renameErr) {
      // 仅当并发流恰好已完成同一内容寻址对象的原子落盘且字节长度一致时视为幂等成功，否则原样抛出错误绝不吞异常
      const raced = await stat(blobPath).catch(() => null);
      if (!raced || !raced.isFile() || raced.size !== byteCount) {
        throw renameErr;
      }
    }
    return { sha256, size: byteCount, mode: fileStat.mode };
  } finally {
    await rm(tempBlob, { force: true }).catch(() => undefined);
  }
}

/** 流式计算单个磁盘文件的 SHA-256，文件不存在时返回 null */
async function computeFileSha256StreamOrNull(filePath: string): Promise<string | null> {
  try {
    const st = await stat(filePath);
    if (!st.isFile()) return null;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }

  return new Promise<string>((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

/** 流式拷贝文件并执行落盘 fsync 持久屏障 */
async function copyStreamDurable(srcPath: string, dstTempPath: string): Promise<void> {
  await pipeline(createReadStream(srcPath), createWriteStream(dstTempPath, { flags: "wx" }));
  await fsyncFilePath(dstTempPath);
}

/** 写入小体积 JSON 清单并执行文件 fsync */
async function writeTextFileDurable(targetPath: string, content: string): Promise<void> {
  const fh = await open(targetPath, "w");
  try {
    await fh.writeFile(content, "utf8");
    await fh.sync();
  } finally {
    await fh.close();
  }
}

async function fsyncFilePath(filePath: string): Promise<void> {
  const fh = await open(filePath, "r+");
  try {
    await fh.sync();
  } finally {
    await fh.close();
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
