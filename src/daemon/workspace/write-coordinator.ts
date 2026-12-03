// 工作区原子写入协调器（WorkspaceWriteCoordinator）
// 修复三方评审 P0-4 / P1-2：
// 1. 按项目维度串行化写入，杜绝多工坊与 AI 并发写坏文件；
// 2. 通过 fs.realpath 严格校验真实物理路径，防御符号链接与 Windows Junction 越界逃逸；
// 3. 支持基于内容 SHA-256 的乐观锁校验，并通过同目录临时文件原子 rename 提交。

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveSafeWorkspaceSubpath, toPosixRelativePath } from "../../shared/project-layout.js";

/** 乐观并发冲突异常：当磁盘文件已被外部工具或另一会话修改时拒绝覆盖 */
export class OptimisticConcurrencyError extends Error {
  constructor(
    public readonly relativePath: string,
    public readonly expectedSha256: string,
    public readonly actualSha256: string | null,
  ) {
    super(`文件并发版本冲突 (${relativePath}): 期望哈希 ${expectedSha256}，实际为 ${actualSha256 ?? "不存在"}`);
    this.name = "OptimisticConcurrencyError";
  }
}

export interface AtomicFileWriteSpec {
  readonly relativePath: string;
  readonly content: string | Uint8Array;
  /** 可选乐观锁：仅当当前磁盘文件 SHA-256 与此值一致时才允许提交（传 null 表示要求文件尚不存在） */
  readonly expectedSha256?: string | null;
}

export interface AtomicBatchWriteResult {
  readonly writtenPaths: readonly string[];
  readonly sha256ByPath: Readonly<Record<string, string>>;
}

/** 计算缓冲区或 UTF-8 字符串的 SHA-256 十六进制摘要 */
export function computeSha256Hex(data: string | Uint8Array): string {
  const hash = createHash("sha256");
  if (typeof data === "string") {
    hash.update(data, "utf8");
  } else {
    hash.update(data);
  }
  return hash.digest("hex");
}

/**
 * 解析目标文件的真实物理父目录，确保未通过软链接或 Windows Junction 跳出工作区真实根目录。
 */
export async function assertRealPathInsideWorkspace(
  workspaceRoot: string,
  targetRelativePath: string,
): Promise<{ readonly realWorkspaceRoot: string; readonly targetFullPath: string }> {
  const realWorkspaceRoot = await realpath(workspaceRoot);
  const candidatePath = resolveSafeWorkspaceSubpath(realWorkspaceRoot, targetRelativePath);

  // 向上寻找第一个已存在的祖先目录并校验其 realpath
  let probe = candidatePath;
  for (;;) {
    try {
      const realProbe = await realpath(probe);
      const rel = path.relative(realWorkspaceRoot, realProbe);
      if (rel.startsWith("..") || path.isAbsolute(rel)) {
        throw new Error(`安全拦截：检测到符号链接越界指向工作区外部 (${targetRelativePath})`);
      }
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        throw err;
      }
      const parent = path.dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
  }

  return { realWorkspaceRoot, targetFullPath: candidatePath };
}

export class WorkspaceWriteCoordinator {
  /** 按工作区真实根路径维护串行互斥队列 */
  readonly #queues = new Map<string, Promise<unknown>>();

  /** 在指定工作区的互斥锁内串行执行任意文件变更事务 */
  async runExclusive<T>(workspaceRoot: string, task: () => Promise<T>): Promise<T> {
    const key = path.resolve(workspaceRoot);
    const previous = this.#queues.get(key) ?? Promise.resolve();
    const current = previous.then(task);
    const settled = current.then(
      () => undefined,
      () => undefined,
    );
    const tracked = settled.then(() => {
      if (this.#queues.get(key) === tracked) {
        this.#queues.delete(key);
      }
    });
    this.#queues.set(key, tracked);
    return current;
  }

  /**
   * 原子批量写入一组工作区文件（如同时提交 .meowa/sources/<id>/manifest.json、图层 PNG 与编译后的 res:// 产物）。
   * 第一阶段校验全部路径边界与乐观锁哈希并写入临时暂存文件，第二阶段统一原子替换。
   */
  async writeBatchAtomically(
    workspaceRoot: string,
    writes: readonly AtomicFileWriteSpec[],
  ): Promise<AtomicBatchWriteResult> {
    return this.runExclusive(workspaceRoot, async () => {
      const staged: Array<{
        readonly normalizedRelPath: string;
        readonly targetFullPath: string;
        readonly tempFullPath: string;
        readonly newSha256: string;
      }> = [];

      try {
        for (const item of writes) {
          const normalizedRelPath = toPosixRelativePath(item.relativePath);
          const { targetFullPath } = await assertRealPathInsideWorkspace(
            workspaceRoot,
            normalizedRelPath,
          );

          // 若指定了 expectedSha256，校验当前磁盘版本
          if (item.expectedSha256 !== undefined) {
            const currentBytes = await readFile(targetFullPath).catch((err) => {
              if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
              throw err;
            });
            const actualSha = currentBytes ? computeSha256Hex(currentBytes) : null;
            if (actualSha !== item.expectedSha256) {
              throw new OptimisticConcurrencyError(
                normalizedRelPath,
                String(item.expectedSha256),
                actualSha,
              );
            }
          }

          await mkdir(path.dirname(targetFullPath), { recursive: true });
          // 再次确认创建后的父目录未越界
          await assertRealPathInsideWorkspace(workspaceRoot, normalizedRelPath);

          const tempFullPath = `${targetFullPath}.${randomUUID()}.meowa-tmp`;
          await writeFile(tempFullPath, item.content);
          staged.push({
            normalizedRelPath,
            targetFullPath,
            tempFullPath,
            newSha256: computeSha256Hex(item.content),
          });
        }

        // 全部暂存校验通过后统一执行原子重命名切换
        const sha256ByPath: Record<string, string> = {};
        const writtenPaths: string[] = [];
        for (const entry of staged) {
          await rename(entry.tempFullPath, entry.targetFullPath);
          writtenPaths.push(entry.normalizedRelPath);
          sha256ByPath[entry.normalizedRelPath] = entry.newSha256;
        }

        return { writtenPaths, sha256ByPath };
      } finally {
        // 清理任何异常中断遗留的暂存文件
        await Promise.all(
          staged.map(async (entry) => {
            const exists = await stat(entry.tempFullPath).catch(() => null);
            if (exists) {
              await rm(entry.tempFullPath, { force: true }).catch(() => undefined);
            }
          }),
        );
      }
    });
  }
}
