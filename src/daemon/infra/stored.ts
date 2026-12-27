// 统一本地状态文件读写契约（兼容 BOM、不可读防覆盖、Windows EPERM/EBUSY 退避重试原子替换）
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

/** 受保护的持久化状态读取结果 */
export interface Stored<T> {
  /** 解析出的有效数据；当文件不存在或不可读时返回调用方提供的 empty 默认值 */
  readonly value: T;
  /** 当磁盘上确实存在内容、但无法解析或 schema 版本不兼容时置为 true（严禁回写覆盖） */
  readonly unreadable?: true;
}

/** 写入不可读状态文件时抛出的冲突异常 */
export class UnreadableStoreError extends Error {
  constructor(public readonly storeName: string) {
    super(`状态文件 ${storeName} 来自更高版本或已损坏，已保持原样并拒绝覆盖。`);
    this.name = "UnreadableStoreError";
  }
}

/** 解析可能带 UTF-8 BOM 的 JSON 文本（兼容 Windows PowerShell 5.1 与记事本保存结果） */
export function parseJsonWithBom(text: string): unknown {
  return JSON.parse(text.replace(/^\uFEFF/u, ""));
}

/**
 * 解析存储文本：
 * - `undefined`（文件不存在）视为正常空值；
 * - JSON 损坏、顶层非普通对象、或 `check` 返回 `undefined` 时返回 `{ value: empty, unreadable: true }`。
 */
export function parseStored<T>(
  text: string | undefined,
  empty: T,
  check: (value: Record<string, unknown>) => T | undefined,
): Stored<T> {
  if (text === undefined) {
    return { value: empty };
  }
  try {
    const parsed = parseJsonWithBom(text);
    const value =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? check(parsed as Record<string, unknown>)
        : undefined;
    return value === undefined ? { value: empty, unreadable: true } : { value };
  } catch {
    return { value: empty, unreadable: true };
  }
}

/** 同步读取文件文本，不存在时返回 undefined */
export function readTextSync(filePath: string): string | undefined {
  try {
    return readFileSync(filePath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw err;
  }
}

/** 异步读取文件文本，不存在时返回 undefined */
export async function readTextAsync(filePath: string): Promise<string | undefined> {
  try {
    return await readFile(filePath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw err;
  }
}

/** 同步读取并校验状态文件 */
export function readStoredSync<T>(
  filePath: string,
  empty: T,
  check: (value: Record<string, unknown>) => T | undefined,
): Stored<T> {
  return parseStored(readTextSync(filePath), empty, check);
}

/** 异步读取并校验状态文件 */
export async function readStoredAsync<T>(
  filePath: string,
  empty: T,
  check: (value: Record<string, unknown>) => T | undefined,
): Promise<Stored<T>> {
  return parseStored(await readTextAsync(filePath), empty, check);
}

/** 在修改前阻断对不可读或高版本状态文件的回写，防止静默丢数据 */
export function refuseUnreadable(stored: Stored<unknown>, storeName: string): void {
  if (stored.unreadable) {
    throw new UnreadableStoreError(storeName);
  }
}

/** 判断是否为 Windows 下杀软/索引器/编辑器短暂占锁导致的临时拒绝 */
function isWindowsTransientHold(err: unknown): boolean {
  if (process.platform !== "win32") return false;
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === "EPERM" || code === "EACCES" || code === "EBUSY";
}

/** 同步原子替换（Windows 下最多阻塞重试 500ms 应对短暂占锁） */
export function replaceFileSync(temporaryPath: string, targetPath: string): void {
  for (let attempt = 0; ; attempt += 1) {
    try {
      renameSync(temporaryPath, targetPath);
      return;
    } catch (err) {
      if (attempt >= 20 || !isWindowsTransientHold(err)) {
        throw err;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
}

/** 异步原子替换（Windows 下最多退避重试约 3 秒应对短暂占锁） */
export async function replaceFileAsync(temporaryPath: string, targetPath: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(temporaryPath, targetPath);
      return;
    } catch (err) {
      if (attempt >= 30 || !isWindowsTransientHold(err)) {
        throw err;
      }
      await delay(Math.min(200, 25 + attempt * 10));
    }
  }
}

/** 同步原子写入 JSON 状态文件（先写同目录临时文件，再 rename 替换） */
export function writeStoredSync(filePath: string, value: unknown, mode?: number): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tempPath, `${JSON.stringify(value, null, 2)}\n`, {
    encoding: "utf8",
    ...(mode !== undefined ? { mode } : {}),
  });
  try {
    replaceFileSync(tempPath, filePath);
  } catch (err) {
    rmSync(tempPath, { force: true });
    throw err;
  }
}

/** 异步原子写入 JSON 状态文件（并发安全随机临时名 + Windows 占锁重试） */
export async function writeStoredAsync(
  filePath: string,
  value: unknown,
  mode?: number,
): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await writeFile(tempPath, `${JSON.stringify(value, null, 2)}\n`, {
      encoding: "utf8",
      ...(mode !== undefined ? { mode } : {}),
    });
    await replaceFileAsync(tempPath, filePath);
  } finally {
    await rm(tempPath, { force: true }).catch(() => undefined);
  }
}
