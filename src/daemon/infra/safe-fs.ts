// 两级安全文件系统边界、分块流式不可变 CAS 与可组合单步句柄置换层（SafeWorkspaceFs）
// 严格遵循 game-harness-spec.md §2.4.3 & §2.6.4：
// 1. 第一级（candidateRoot）：禁止任何符号链接/重解析点与 nlink > 1 硬链接（node_modules 内部软链不得越出 node_modules）；
// 2. 第二级（mainWorkspace）：Windows 走预编译 meowa-safe-swap.exe 单句柄连续排他置换（synced_quiescent），POSIX 走显式目录对象身份 (dev, ino) 链核验与具名备份保留（synced_observed）。

import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { constants, createReadStream, createWriteStream, existsSync, realpathSync } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { pipeline } from "node:stream/promises";
import type { MainSyncState } from "../../shared/harness-contracts.js";
import { toPosixRelativePath } from "../../shared/project-layout.js";

/** 不可变内容寻址存储（支持 >32MiB 分块流式落盘与带外并发修改留证库 out_of_band_capture） */
export class ImmutableCasStore {
  readonly #blobsDir: string;
  readonly #oobDir: string;
  readonly #stagingDir: string;
  #reflinkSupported: boolean | null = null;

  constructor(
    dataDirectory: string,
    options?: {
      /** 可选直接指定独立 CAS 根目录（例如用户自定义迁移后的个人素材库目录） */
      readonly rootDir?: string;
      /** 可选相对于 dataDirectory 的子目录名（默认 "harness-cas"） */
      readonly subDirName?: string;
    },
  ) {
    const baseRoot = options?.rootDir
      ? path.resolve(options.rootDir)
      : path.join(dataDirectory, options?.subDirName ?? "harness-cas");
    this.#blobsDir = path.join(baseRoot, "blobs");
    this.#oobDir = path.join(baseRoot, "out_of_band_capture");
    this.#stagingDir = path.join(baseRoot, "_staging");
  }

  async initialize(): Promise<void> {
    await mkdir(this.#blobsDir, { recursive: true });
    await mkdir(this.#oobDir, { recursive: true });
    await mkdir(this.#stagingDir, { recursive: true });
  }

  /**
   * 将磁盘文件封存入不可变 CAS：
   * - <= 4 MiB 常规文件单遍读入内存计算 SHA-256，命中直接零写盘返回，未命中单次落盘，消除双遍读盘放大；
   * - > 4 MiB 大文件继续走流式分块哈希与流式拷贝，避免撑爆堆内存；
   * - 默认仅在 durable=true 时执行逐文件 fsync（避免批量扫描时在 Windows NTFS 上触发数千次同步刷盘阻塞）。
   */
  async storeFile(
    sourcePath: string,
    options?: { readonly outOfBand?: boolean; readonly durable?: boolean },
  ): Promise<{ readonly sha256: string; readonly size: number; readonly mode: number }> {
    await this.initialize();
    const lst = await lstat(sourcePath);
    if (!lst.isFile() || lst.isSymbolicLink()) {
      throw new Error(`CAS refuses non-regular or symlink file: ${sourcePath}`);
    }

    const rootDir = options?.outOfBand ? this.#oobDir : this.#blobsDir;
    const durable = options?.durable === true;

    // 常规中小型文件（<= 4 MiB）单次读取，消除读两遍的 I/O 放大
    if (lst.size <= 4 * 1024 * 1024) {
      const bytes = await readFile(sourcePath);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const targetBucket = path.join(rootDir, sha256.slice(0, 2));
      const targetFinal = path.join(targetBucket, sha256);

      const existingFast = await stat(targetFinal).catch(() => null);
      if (existingFast && existingFast.isFile() && existingFast.size === bytes.byteLength) {
        return { sha256, size: bytes.byteLength, mode: lst.mode };
      }

      const tempFile = path.join(this.#stagingDir, `${randomUUID()}.tmp`);
      try {
        const fh = await open(tempFile, "wx");
        try {
          await fh.writeFile(bytes);
          if (durable) await fh.sync();
        } finally {
          await fh.close();
        }
        await mkdir(targetBucket, { recursive: true });
        try {
          await rename(tempFile, targetFinal);
        } catch (err) {
          const raced = await stat(targetFinal).catch(() => null);
          if (!raced || !raced.isFile() || raced.size !== bytes.byteLength) {
            throw err;
          }
        }
        return { sha256, size: bytes.byteLength, mode: lst.mode };
      } finally {
        await rm(tempFile, { force: true }).catch(() => undefined);
      }
    }

    const preHash = createHash("sha256");
    let preSize = 0;
    await new Promise<void>((resolve, reject) => {
      const rs = createReadStream(sourcePath);
      rs.on("data", (chunk: Buffer | string) => {
        const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
        preHash.update(buf);
        preSize += buf.byteLength;
      });
      rs.once("error", reject);
      rs.once("end", () => resolve());
    });

    const preSha256 = preHash.digest("hex");
    const bucketDir = path.join(rootDir, preSha256.slice(0, 2));
    const finalPath = path.join(bucketDir, preSha256);

    const existingFast = await stat(finalPath).catch(() => null);
    if (existingFast && existingFast.isFile() && existingFast.size === preSize) {
      return { sha256: preSha256, size: preSize, mode: lst.mode };
    }

    const tempFile = path.join(this.#stagingDir, `${randomUUID()}.tmp`);
    const hash = createHash("sha256");
    let size = 0;

    const reader = createReadStream(sourcePath);
    const writer = createWriteStream(tempFile, { flags: "wx" });
    reader.on("data", (chunk: Buffer | string) => {
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      hash.update(buf);
      size += buf.byteLength;
    });

    try {
      await pipeline(reader, writer);
      if (durable) {
        await fsyncRegularFile(tempFile);
      }

      const sha256 = hash.digest("hex");
      const targetBucket = path.join(rootDir, sha256.slice(0, 2));
      const targetFinal = path.join(targetBucket, sha256);

      const existing = await stat(targetFinal).catch(() => null);
      if (existing && existing.isFile() && existing.size === size) {
        return { sha256, size, mode: lst.mode };
      }

      await mkdir(targetBucket, { recursive: true });
      try {
        await rename(tempFile, targetFinal);
      } catch (err) {
        const raced = await stat(targetFinal).catch(() => null);
        if (!raced || !raced.isFile() || raced.size !== size) {
          throw err;
        }
      }
      if (durable) {
        await fsyncDirectoryBestEffort(targetBucket);
      }
      return { sha256, size, mode: lst.mode };
    } finally {
      await rm(tempFile, { force: true }).catch(() => undefined);
    }
  }

  /** 将内存 JSON 清单封存入不可变 CAS，返回其 64 位 SHA-256 引用（配合 SQLite <=32KiB 列大小红线） */
  async storeJson(value: unknown): Promise<string> {
    await this.initialize();
    const serialized = JSON.stringify(value);
    const bytes = Buffer.from(serialized, "utf8");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const bucketDir = path.join(this.#blobsDir, sha256.slice(0, 2));
    const finalPath = path.join(bucketDir, sha256);

    const existing = await stat(finalPath).catch(() => null);
    if (existing && existing.isFile() && existing.size === bytes.byteLength) {
      return sha256;
    }

    await mkdir(bucketDir, { recursive: true });
    const tempFile = path.join(this.#stagingDir, `${randomUUID()}.json.tmp`);
    try {
      const fh = await open(tempFile, "wx");
      try {
        await fh.writeFile(bytes);
        await fh.sync();
      } finally {
        await fh.close();
      }
      try {
        await rename(tempFile, finalPath);
      } catch (err) {
        const raced = await stat(finalPath).catch(() => null);
        if (!raced || !raced.isFile()) throw err;
      }
      await fsyncDirectoryBestEffort(bucketDir);
      return sha256;
    } finally {
      await rm(tempFile, { force: true }).catch(() => undefined);
    }
  }

  async readJson<T = unknown>(sha256: string): Promise<T> {
    const raw = await readFile(this.resolveBlobPath(sha256), "utf8");
    return JSON.parse(raw) as T;
  }

  /** 检查指定 SHA-256 的 CAS 对象是否已在磁盘就绪 */
  hasBlob(sha256: string, outOfBand = false): boolean {
    if (!/^[a-f0-9]{64}$/u.test(sha256)) return false;
    return existsSync(this.resolveBlobPath(sha256, outOfBand));
  }

  /** 将内存二进制 Buffer（如历史试玩截图）封存入不可变 CAS 并返回其 SHA-256 */
  async storeBytes(bytes: Uint8Array): Promise<{ readonly sha256: string; readonly size: number }> {
    await this.initialize();
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const bucketDir = path.join(this.#blobsDir, sha256.slice(0, 2));
    const finalPath = path.join(bucketDir, sha256);

    const existing = await stat(finalPath).catch(() => null);
    if (existing && existing.isFile() && existing.size === bytes.byteLength) {
      return { sha256, size: bytes.byteLength };
    }

    await mkdir(bucketDir, { recursive: true });
    const tempFile = path.join(this.#stagingDir, `${randomUUID()}.bin.tmp`);
    try {
      const fh = await open(tempFile, "wx");
      try {
        await fh.writeFile(bytes);
        await fh.sync();
      } finally {
        await fh.close();
      }
      try {
        await rename(tempFile, finalPath);
      } catch (err) {
        const raced = await stat(finalPath).catch(() => null);
        if (!raced || !raced.isFile()) throw err;
      }
      await fsyncDirectoryBestEffort(bucketDir);
      return { sha256, size: bytes.byteLength };
    } finally {
      await rm(tempFile, { force: true }).catch(() => undefined);
    }
  }

  /** 读取不可变 CAS 二进制内容 */
  async readBytes(sha256: string): Promise<Buffer> {
    return readFile(this.resolveBlobPath(sha256));
  }

  resolveBlobPath(sha256: string, outOfBand = false): string {
    const rootDir = outOfBand ? this.#oobDir : this.#blobsDir;
    return path.join(rootDir, sha256.slice(0, 2), sha256);
  }

  /**
   * 将不可变 CAS 对象物化至目标路径（优先尝试内核 CoW 块克隆，不支持时独立字节拷贝）：
   * - 严禁使用 fs.link 硬链接或符号链接暴露 CAS 对象；
   * - 仅在 durable=true（主工作区置换暂存）时执行逐文件 fsync，临时候选区物化跳过冗余刷盘屏障。
   */
  async materializeBlobToFile(
    sha256: string,
    destFilePath: string,
    options?: { readonly durable?: boolean },
  ): Promise<{ readonly usedReflink: boolean }> {
    const srcPath = this.resolveBlobPath(sha256);
    await mkdir(path.dirname(destFilePath), { recursive: true });
    const cloned = await copyFilePreferReflink(srcPath, destFilePath, this.#reflinkSupported, (ok) => {
      this.#reflinkSupported = ok;
    });
    if (options?.durable === true) {
      await fsyncRegularFile(destFilePath);
    }
    const verifyStat = await lstat(destFilePath);
    if (verifyStat.isSymbolicLink() || verifyStat.nlink !== 1) {
      await rm(destFilePath, { force: true }).catch(() => undefined);
      throw new Error(`Materialized file violated nlink == 1 invariant: ${destFilePath}`);
    }
    return { usedReflink: cloned };
  }

  /** 清理上次异常中断残留在 _staging 目录中的半截临时文件 */
  async sweepStaging(): Promise<number> {
    if (!existsSync(this.#stagingDir)) return 0;
    const entries = await readdir(this.#stagingDir, { withFileTypes: true }).catch(() => []);
    let removed = 0;
    for (const entry of entries) {
      await rm(path.join(this.#stagingDir, entry.name), { recursive: true, force: true }).catch(
        () => undefined,
      );
      removed += 1;
    }
    return removed;
  }

  /** 列举当前 CAS blobs 根目录下的全部常规对象及其字节大小（供独立库容量统计与引用计数 GC 使用） */
  async listAllBlobs(): Promise<
    ReadonlyArray<{ readonly sha256: string; readonly sizeBytes: number }>
  > {
    if (!existsSync(this.#blobsDir)) return [];
    const results: Array<{ readonly sha256: string; readonly sizeBytes: number }> = [];
    const buckets = await readdir(this.#blobsDir, { withFileTypes: true }).catch(() => []);
    for (const bucket of buckets) {
      if (!bucket.isDirectory() || !/^[a-f0-9]{2}$/u.test(bucket.name)) continue;
      const bucketPath = path.join(this.#blobsDir, bucket.name);
      const entries = await readdir(bucketPath, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (!entry.isFile() || !/^[a-f0-9]{64}$/u.test(entry.name)) continue;
        const st = await stat(path.join(bucketPath, entry.name)).catch(() => null);
        if (st && st.isFile()) {
          results.push({ sha256: entry.name, sizeBytes: st.size });
        }
      }
    }
    return results;
  }

  /** 从当前 CAS 中移除未被任何活跃或回收站条目引用的孤儿对象 */
  async deleteBlob(sha256: string): Promise<boolean> {
    if (!/^[a-f0-9]{64}$/u.test(sha256)) return false;
    const blobPath = this.resolveBlobPath(sha256, false);
    if (!existsSync(blobPath)) return false;
    await rm(blobPath, { force: true });
    return true;
  }
}

/** 运行时探针尝试内核级块克隆（APFS clonefile / Linux FICLONE / ReFS），不支持时无感回退完整独立字节拷贝 */
export async function copyFilePreferReflink(
  srcPath: string,
  destPath: string,
  cachedSupport: boolean | null,
  onProbeResult?: (supported: boolean) => void,
): Promise<boolean> {
  if (cachedSupport !== false) {
    try {
      await copyFile(srcPath, destPath, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE_FORCE);
      onProbeResult?.(true);
      return true;
    } catch {
      onProbeResult?.(false);
    }
  }
  await copyFile(srcPath, destPath, constants.COPYFILE_EXCL);
  return false;
}

/**
 * 冻结前以不跟随链接方式（lstat）全量扫描 candidateRoot：
 * 拦截任何符号链接、重解析点、特殊设备文件或 nlink > 1 硬链接（node_modules 内部软链不得越出 node_modules）。
 */
export async function scanCandidateLinkViolations(candidateRoot: string): Promise<readonly string[]> {
  const violations: string[] = [];
  const realCandidateRoot = await realpath(candidateRoot);
  const nodeModulesRoot = path.join(realCandidateRoot, "node_modules");
  const realNodeModulesRoot = existsSync(nodeModulesRoot)
    ? await realpath(nodeModulesRoot).catch(() => nodeModulesRoot)
    : nodeModulesRoot;

  const walk = async (relDir: string): Promise<void> => {
    const fullDir = relDir ? path.join(realCandidateRoot, relDir) : realCandidateRoot;
    const entries = await readdir(fullDir, { withFileTypes: true });

    for (const entry of entries) {
      const relPosix = relDir ? `${toPosixRelativePath(relDir)}/${entry.name}` : entry.name;
      const fullPath = path.join(fullDir, entry.name);
      const st = await lstat(fullPath);
      const insideNodeModules =
        relPosix === "node_modules" || relPosix.startsWith("node_modules/");

      if (st.isSymbolicLink()) {
        if (!insideNodeModules) {
          violations.push(`Forbidden symlink outside node_modules: ${relPosix}`);
          continue;
        }
        const resolvedTarget = await realpath(fullPath).catch(() => null);
        if (!resolvedTarget) {
          violations.push(`Broken symlink inside node_modules: ${relPosix}`);
          continue;
        }
        const relToNm = path.relative(realNodeModulesRoot, resolvedTarget);
        if (relToNm.startsWith("..") || path.isAbsolute(relToNm)) {
          violations.push(`Symlink in node_modules escapes boundary: ${relPosix}`);
        }
        continue;
      }

      if (st.isDirectory()) {
        // 核验目录真实路径未通过 Junction / 挂载点跳出 candidateRoot
        const realDir = await realpath(fullPath);
        const relCheck = path.relative(realCandidateRoot, realDir);
        if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
          violations.push(`Directory junction/mount escapes candidateRoot: ${relPosix}`);
          continue;
        }
        await walk(relPosix);
        continue;
      }

      if (!st.isFile()) {
        violations.push(`Forbidden special file (FIFO/socket/device): ${relPosix}`);
        continue;
      }

      if (!insideNodeModules && st.nlink > 1) {
        violations.push(`Hardlink (nlink=${String(st.nlink)}) forbidden in candidateRoot: ${relPosix}`);
      }
    }
  };

  await walk("");
  return violations;
}

/** 单条主工作区置换操作规格 */
export type WorkspaceSwapOpSpec =
  | {
      readonly kind: "overwrite";
      readonly relPath: string;
      readonly expectedPreSha256: string;
      readonly stagedSourcePath: string;
      readonly expectedPostSha256: string;
      readonly backupPath: string;
    }
  | {
      readonly kind: "create";
      readonly relPath: string;
      readonly stagedSourcePath: string;
      readonly expectedPostSha256: string;
    }
  | {
      readonly kind: "delete";
      readonly relPath: string;
      readonly expectedPreSha256: string;
      readonly backupPath: string;
    };

/** 活跃置换句柄会话：在推进 SQLite 终态前支持 T_post 二次复核与回滚 */
export interface HeldWorkspaceSwapSession {
  readonly mainSyncState: MainSyncState;
  verifyHeldPostAndBackups(): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }>;
  rollback(): Promise<void>;
  release(): Promise<void>;
}

export type WorkspaceSwapAttemptResult =
  | {
      readonly status: "swapped_holding";
      readonly session: HeldWorkspaceSwapSession;
    }
  | {
      readonly status: "conflict";
      readonly reason: string;
      readonly conflictPath?: string;
      readonly observedOutOfBandFilePath?: string;
    };

/** 记录 POSIX 目录链 (dev, ino) 对象身份，用于 T_post 漂移核验 */
export interface PosixDirectoryIdentity {
  readonly relDir: string;
  readonly dev: bigint;
  readonly ino: bigint;
}

export async function capturePosixDirectoryChain(
  workspaceRoot: string,
  relPaths: readonly string[],
): Promise<readonly PosixDirectoryIdentity[]> {
  const dirSet = new Set<string>(["."]);
  for (const rel of relPaths) {
    let cur = path.posix.dirname(toPosixRelativePath(rel));
    while (cur && cur !== ".") {
      dirSet.add(cur);
      cur = path.posix.dirname(cur);
    }
  }
  const out: PosixDirectoryIdentity[] = [];
  for (const relDir of [...dirSet].sort()) {
    const full = relDir === "." ? workspaceRoot : path.join(workspaceRoot, relDir);
    if (!existsSync(full)) continue;
    const st = await lstat(full, { bigint: true });
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw new Error(`Invalid ancestor directory object at "${relDir}"`);
    }
    out.push({ relDir, dev: st.dev, ino: st.ino });
  }
  return out;
}

export async function verifyPosixDirectoryChain(
  workspaceRoot: string,
  expected: readonly PosixDirectoryIdentity[],
): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
  for (const item of expected) {
    const full = item.relDir === "." ? workspaceRoot : path.join(workspaceRoot, item.relDir);
    const st = await lstat(full, { bigint: true }).catch(() => null);
    if (!st || st.isSymbolicLink() || !st.isDirectory()) {
      return { ok: false, reason: `Directory "${item.relDir}" disappeared or turned into symlink.` };
    }
    if (st.dev !== item.dev || st.ino !== item.ino) {
      return {
        ok: false,
        reason: `Directory object identity drifted on "${item.relDir}" (dev/ino changed).`,
      };
    }
  }
  return { ok: true };
}

/**
 * 在主工作区执行可组合单步原子置换协议：
 * - Windows 优先调用预编译 meowa-safe-swap.exe 兑现单句柄零自锁排他置换（synced_quiescent）；
 * - POSIX 采用目录对象身份链核验 + 原子互换/移入备份 + 具名备份保留（synced_observed）。
 */
export async function executeComposableWorkspaceSwap(params: {
  readonly workspaceRoot: string;
  readonly repositoryRoot: string;
  readonly operations: readonly WorkspaceSwapOpSpec[];
}): Promise<WorkspaceSwapAttemptResult> {
  const realRoot = await realpath(params.workspaceRoot);

  // 确保所有新建/覆盖目标的父目录存在且非符号链接/Junction
  const ancestorDirs = new Set<string>([realRoot]);
  for (const op of params.operations) {
    const fullTarget = path.resolve(realRoot, op.relPath);
    const relCheck = path.relative(realRoot, fullTarget);
    if (!relCheck || relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
      return { status: "conflict", reason: `Target escapes workspace: ${op.relPath}`, conflictPath: op.relPath };
    }
    if (op.kind === "create" || op.kind === "overwrite") {
      await mkdir(path.dirname(fullTarget), { recursive: true });
    }
    let curDir = path.dirname(fullTarget);
    while (curDir.length >= realRoot.length) {
      if (existsSync(curDir)) {
        const dst = await lstat(curDir);
        if (dst.isSymbolicLink()) {
          return {
            status: "conflict",
            reason: `Ancestor directory is a symlink: ${curDir}`,
            conflictPath: op.relPath,
          };
        }
        ancestorDirs.add(curDir);
      }
      const parent = path.dirname(curDir);
      if (parent === curDir) break;
      curDir = parent;
    }
  }

  const electronResourcesPath = (process as NodeJS.Process & { resourcesPath?: string })
    .resourcesPath;
  const swapCandidateRoots = [
    process.env.MEOWA_RESOURCES_DIR,
    electronResourcesPath,
    path.join(params.repositoryRoot, "resources"),
  ].filter((item): item is string => Boolean(item && item.trim()));
  const winSwapExe = swapCandidateRoots
    .map((root) => path.join(root, "win32-host", "meowa-safe-swap.exe"))
    .find((candidate) => existsSync(candidate));

  if (process.platform === "win32" && params.operations.length > 0) {
    if (!winSwapExe) {
      return {
        status: "conflict",
        reason:
          "Win32 safe swap helper (meowa-safe-swap.exe) is missing; refusing non-quiescent two-step fallback.",
      };
    }
    return executeWindowsNativeHandleSwap(realRoot, winSwapExe, [...ancestorDirs], params.operations);
  }

  return executePosixObjectIdentitySwap(realRoot, params.operations);
}

async function executeWindowsNativeHandleSwap(
  realRoot: string,
  swapExePath: string,
  ancestorDirs: readonly string[],
  operations: readonly WorkspaceSwapOpSpec[],
): Promise<WorkspaceSwapAttemptResult> {
  const child = spawn(swapExePath, [], {
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });

  const rl = readline.createInterface({ input: child.stdout });
  const lineQueue: string[] = [];
  let lineWaiter: ((line: string | null) => void) | null = null;
  let exited = false;

  rl.on("line", (line) => {
    if (lineWaiter) {
      const w = lineWaiter;
      lineWaiter = null;
      w(line);
    } else {
      lineQueue.push(line);
    }
  });

  child.once("close", () => {
    exited = true;
    if (lineWaiter) {
      const w = lineWaiter;
      lineWaiter = null;
      w(null);
    }
  });

  const nextLine = (timeoutMs = 15_000): Promise<string | null> => {
    if (lineQueue.length > 0) {
      return Promise.resolve(lineQueue.shift()!);
    }
    if (exited) return Promise.resolve(null);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (lineWaiter) lineWaiter = null;
        resolve(null);
      }, timeoutMs);
      lineWaiter = (val) => {
        clearTimeout(timer);
        resolve(val);
      };
    });
  };

  for (const dir of ancestorDirs) {
    child.stdin.write(`ANCESTOR\t${dir}\n`);
  }
  for (const op of operations) {
    const fullTarget = path.join(realRoot, op.relPath);
    if (op.kind === "overwrite") {
      child.stdin.write(
        `OP\toverwrite\t${fullTarget}\t${op.expectedPreSha256}\t${op.backupPath}\t${op.stagedSourcePath}\t${op.expectedPostSha256}\n`,
      );
    } else if (op.kind === "create") {
      child.stdin.write(
        `OP\tcreate\t${fullTarget}\t${op.stagedSourcePath}\t${op.expectedPostSha256}\n`,
      );
    } else {
      child.stdin.write(
        `OP\tdelete\t${fullTarget}\t${op.expectedPreSha256}\t${op.backupPath}\n`,
      );
    }
  }
  child.stdin.write("END_BATCH\n");

  const firstReply = await nextLine();
  if (!firstReply || !firstReply.startsWith("SWAPPED_HOLDING")) {
    rl.close();
    child.kill();
    const parts = (firstReply ?? "ERROR\tHelper exited without reply").split("\t");
    const targetPath = parts[2];
    const relConflict = targetPath ? toPosixRelativePath(path.relative(realRoot, targetPath)) : undefined;
    return {
      status: "conflict",
      reason: firstReply ?? "Windows safe-swap helper failed",
      ...(relConflict ? { conflictPath: relConflict } : {}),
      ...(parts[1] === "PREIMAGE_MISMATCH" && targetPath && existsSync(targetPath)
        ? { observedOutOfBandFilePath: targetPath }
        : {}),
    };
  }

  let released = false;
  const session: HeldWorkspaceSwapSession = {
    mainSyncState: "synced_quiescent",
    async verifyHeldPostAndBackups() {
      if (released || exited) {
        return { ok: false, reason: "Windows held-handle swap session prematurely closed." };
      }
      child.stdin.write("REHASH_HELD\n");
      const reply = await nextLine();
      if (reply === "HELD_HASHES_OK") {
        return { ok: true };
      }
      return { ok: false, reason: reply ?? "Failed to rehash held handles during T_post" };
    },
    async rollback() {
      if (released) return;
      released = true;
      if (!exited) {
        child.stdin.write("ROLLBACK_AND_EXIT\n");
        await nextLine(5000);
      }
      rl.close();
      child.kill();
    },
    async release() {
      if (released) return;
      released = true;
      if (!exited) {
        child.stdin.write("RELEASE\n");
        await nextLine(5000);
      }
      rl.close();
      child.kill();
    },
  };

  return { status: "swapped_holding", session };
}

async function executePosixObjectIdentitySwap(
  realRoot: string,
  operations: readonly WorkspaceSwapOpSpec[],
): Promise<WorkspaceSwapAttemptResult> {
  const dirChain = await capturePosixDirectoryChain(
    realRoot,
    operations.map((o) => o.relPath),
  );

  // 1. 改盘前核验全部已有目标文件为普通单链接文件且前像精确匹配
  for (const op of operations) {
    const fullTarget = path.join(realRoot, op.relPath);
    if (op.kind === "create") {
      const st = await lstat(fullTarget).catch(() => null);
      if (st) {
        return {
          status: "conflict",
          reason: `Target already exists on create: ${op.relPath}`,
          conflictPath: op.relPath,
          ...(st.isFile() ? { observedOutOfBandFilePath: fullTarget } : {}),
        };
      }
    } else {
      const st = await lstat(fullTarget).catch(() => null);
      if (!st || st.isSymbolicLink() || !st.isFile() || st.nlink !== 1) {
        return {
          status: "conflict",
          reason: `Target missing, symlink, or hardlink on ${op.kind}: ${op.relPath}`,
          conflictPath: op.relPath,
        };
      }
      const actualPre = await computeFileSha256(fullTarget);
      if (actualPre !== op.expectedPreSha256) {
        return {
          status: "conflict",
          reason: `Pre-image SHA-256 mismatch on ${op.relPath}`,
          conflictPath: op.relPath,
          observedOutOfBandFilePath: fullTarget,
        };
      }
    }

    if (op.kind === "create" || op.kind === "overwrite") {
      const stStaged = await lstat(op.stagedSourcePath);
      if (stStaged.isSymbolicLink() || !stStaged.isFile() || stStaged.nlink !== 1) {
        return {
          status: "conflict",
          reason: `Staged file invalid on ${op.relPath}`,
          conflictPath: op.relPath,
        };
      }
      await fsyncRegularFile(op.stagedSourcePath);
    }
  }

  // 2. 执行备份移出与新文件置换（具名备份保留于 backupPath，绝不自动删除）
  const applied: WorkspaceSwapOpSpec[] = [];
  const touchedDirs = new Set<string>();

  try {
    for (const op of operations) {
      const fullTarget = path.join(realRoot, op.relPath);
      touchedDirs.add(path.dirname(fullTarget));

      if (op.kind === "delete") {
        await mkdir(path.dirname(op.backupPath), { recursive: true });
        await rename(fullTarget, op.backupPath);
        touchedDirs.add(path.dirname(op.backupPath));
        applied.push(op);
      } else if (op.kind === "create") {
        await copyFile(op.stagedSourcePath, fullTarget, constants.COPYFILE_EXCL);
        await rm(op.stagedSourcePath, { force: true }).catch(() => undefined);
        await fsyncRegularFile(fullTarget);
        applied.push(op);
      } else {
        await mkdir(path.dirname(op.backupPath), { recursive: true });
        // 先将旧目标完整复制并持久化为具名备份，再通过同卷 rename 单步原子替换目标目录项，消除目标路径瞬时 ENOENT 窗口！
        await copyFile(fullTarget, op.backupPath, constants.COPYFILE_EXCL);
        await fsyncRegularFile(op.backupPath);
        touchedDirs.add(path.dirname(op.backupPath));
        applied.push(op);
        await fsyncRegularFile(op.stagedSourcePath);
        await rename(op.stagedSourcePath, fullTarget);
      }
    }

    for (const dir of touchedDirs) {
      await fsyncDirectoryBestEffort(dir);
    }
  } catch (err) {
    // 中途冲突时安全逆序补偿恢复尚未被外部二次修改的路径
    for (let i = applied.length - 1; i >= 0; i -= 1) {
      const done = applied[i]!;
      const fullTarget = path.join(realRoot, done.relPath);
      if (done.kind === "create") {
        const curSha = await computeFileSha256(fullTarget).catch(() => null);
        if (curSha === done.expectedPostSha256) {
          await rm(fullTarget, { force: true }).catch(() => undefined);
        }
      } else if (done.kind === "delete") {
        if (!existsSync(fullTarget) && existsSync(done.backupPath)) {
          await rename(done.backupPath, fullTarget).catch(() => undefined);
        }
      } else if (done.kind === "overwrite") {
        if (!existsSync(fullTarget) && existsSync(done.backupPath)) {
          await rename(done.backupPath, fullTarget).catch(() => undefined);
        } else {
          const curSha = await computeFileSha256(fullTarget).catch(() => null);
          if (curSha === done.expectedPostSha256 && existsSync(done.backupPath)) {
            await rename(done.backupPath, fullTarget).catch(() => undefined);
          }
        }
      }
    }
    return {
      status: "conflict",
      reason: err instanceof Error ? err.message : String(err),
    };
  }

  const session: HeldWorkspaceSwapSession = {
    mainSyncState: "synced_observed",
    async verifyHeldPostAndBackups() {
      const chainCheck = await verifyPosixDirectoryChain(realRoot, dirChain);
      if (!chainCheck.ok) return chainCheck;

      for (const op of operations) {
        const fullTarget = path.join(realRoot, op.relPath);
        if (op.kind === "delete") {
          if (existsSync(fullTarget)) {
            return { ok: false, reason: `Deleted path reappeared before T_post: ${op.relPath}` };
          }
          const bSha = await computeFileSha256(op.backupPath).catch(() => null);
          if (bSha !== op.expectedPreSha256) {
            return { ok: false, reason: `Displaced backup mutated across swap on ${op.relPath}` };
          }
        } else {
          const st = await lstat(fullTarget).catch(() => null);
          if (!st || st.isSymbolicLink() || !st.isFile() || st.nlink !== 1) {
            return { ok: false, reason: `Placed file link/type invalid at T_post: ${op.relPath}` };
          }
          const pSha = await computeFileSha256(fullTarget).catch(() => null);
          if (pSha !== op.expectedPostSha256) {
            return {
              ok: false,
              reason: `Placed target post-image mutated before T_post: ${op.relPath}`,
            };
          }
          if (op.kind === "overwrite") {
            const bSha = await computeFileSha256(op.backupPath).catch(() => null);
            if (bSha !== op.expectedPreSha256) {
              return { ok: false, reason: `Displaced backup mutated across swap on ${op.relPath}` };
            }
          }
        }
      }
      return { ok: true };
    },
    async rollback() {
      for (let i = operations.length - 1; i >= 0; i -= 1) {
        const op = operations[i]!;
        const fullTarget = path.join(realRoot, op.relPath);
        if (op.kind === "create") {
          const curSha = await computeFileSha256(fullTarget).catch(() => null);
          if (curSha === op.expectedPostSha256) {
            await rm(fullTarget, { force: true }).catch(() => undefined);
          }
        } else if (op.kind === "delete") {
          if (!existsSync(fullTarget) && existsSync(op.backupPath)) {
            await rename(op.backupPath, fullTarget).catch(() => undefined);
          }
        } else {
          // 仅当目标尚未被外部二次改写时安全换回原备份，若已被二次改写则同时保留目标与备份双份绝不覆写！
          const curSha = await computeFileSha256(fullTarget).catch(() => null);
          if (curSha === op.expectedPostSha256 && existsSync(op.backupPath)) {
            await rename(op.backupPath, fullTarget).catch(() => undefined);
          }
        }
      }
    },
    async release() {
      // POSIX 保留具名备份以防迟到 MAP_SHARED 写入，不在此处删除 backupPath
    },
  };

  return { status: "swapped_holding", session };
}

export async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

export async function fsyncRegularFile(filePath: string): Promise<void> {
  const fh = await open(filePath, "r+");
  try {
    await fh.sync();
  } finally {
    await fh.close();
  }
}

export async function fsyncDirectoryBestEffort(dirPath: string): Promise<void> {
  if (process.platform === "win32") return;
  try {
    const fh = await open(dirPath, "r");
    try {
      await fh.sync();
    } finally {
      await fh.close();
    }
  } catch {
    // 某些文件系统不支持目录 fd fsync，安全忽略
  }
}
