// 纯 Node 标准库流式 PKZIP 归档器与安全流式解包器（零第三方依赖、零内存整包缓冲）
// 1. 写入侧：固定确定性时间戳、流式 createDeflateRaw + 原生 C 加速 zlib.crc32、已压缩扩展名直通存储、并发安全随机临时名、支持 AbortSignal；
// 2. 解包侧：完整支持标准 ZIP 与 ZIP64（如 Godot 官方 >2GB export_templates.tpz），支持按前缀/过滤器跳过无需解包的条目，
//    逐文件 CRC32 与字节长度强校验，拦截路径穿越、符号链接、重名碰撞、Windows 保留设备名与 Zip Bomb。
import { randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { type FileHandle, mkdir, open, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { crc32 as nativeCrc32, createDeflateRaw, createInflateRaw } from "node:zlib";
import { nameProblem } from "./relative.js";

const MAX_EOCD_BYTES = 22 + 0xffff;
const MAX_CENTRAL_DIR_BYTES = 128 * 1024 * 1024;
const DEFAULT_CHUNK_BYTES = 64 * 1024;
const MAX_STANDARD_ZIP_ENTRIES = 0xfffe;
const MAX_STANDARD_ZIP_BYTES = 0xfffffffe;
// 固定 DOS 时间戳（1980-01-01 00:00:00），确保相同内容产出完全一致的 ZIP 摘要
const FIXED_DOS_TIME = 0;
const FIXED_DOS_DATE = (1 << 5) | 1;

/** 已经高度压缩的扩展名走 STORE（直通存储），避免无谓消耗 CPU 与内存 */
const ALREADY_COMPRESSED_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".mp3",
  ".ogg",
  ".mp4",
  ".webm",
  ".mov",
  ".zip",
  ".gz",
  ".tgz",
  ".7z",
  ".wasm",
  ".br",
]);

/** 使用 Node 原生 C 加速的 zlib.crc32 计算流式增量 CRC-32 */
export function updateCrc32(data: Uint8Array, previousCrc = 0): number {
  return nativeCrc32(data, previousCrc) >>> 0;
}

/** 计算完整字节缓冲的 CRC-32 */
export function crc32Bytes(data: Uint8Array): number {
  return nativeCrc32(data, 0) >>> 0;
}

/** 流式写入输入条目 */
export type StreamZipSource =
  | { readonly relativePath: string; readonly filePath: string }
  | { readonly relativePath: string; readonly content: Uint8Array };

/** 流式写入配置 */
export interface WriteZipFileOptions {
  readonly signal?: AbortSignal;
}

/** 流式解包安全配额限制 */
export interface UnzipLimits {
  readonly maxFiles: number;
  readonly maxBytes: number;
}

/** 流式解包可选控制项 */
export interface UnzipFileOptions {
  readonly signal?: AbortSignal;
  /**
   * 可选条目过滤器（在读取 Central Directory 阶段执行）：
   * 返回 false 时直接跳过该条目（不计入解压配额，也不进行磁盘写入，适合从全平台大包中仅按需提取 Web 模板）。
   * 若返回字符串，则重映射解包后的目标相对路径。
   */
  readonly mapEntryPath?: (normalizedEntryPath: string) => string | false;
}

/** 解包条目元数据（供本地流式解包与远程 HTTP Range 按需切片共用） */
export type ZipCentralEntry =
  | { readonly name: string; readonly directory: true }
  | {
      readonly name: string;
      readonly directory: false;
      readonly method: 0 | 8;
      readonly crc: number;
      readonly packedSize: number;
      readonly rawSize: number;
      readonly localOffset: number;
    };

function failArchive(reason: string): Error {
  return new Error(`归档文件无法安全处理：${reason}`);
}

function normalizeArchiveEntryPath(rawName: string): { readonly name: string; readonly isDir: boolean } {
  const slashFixed = rawName.replace(/\\/gu, "/");
  if (!slashFixed || slashFixed.startsWith("/") || /^[a-zA-Z]:/u.test(slashFixed)) {
    throw failArchive(`禁止绝对路径或盘符路径 (${rawName})`);
  }
  const isDir = slashFixed.endsWith("/");
  const trimmed = isDir ? slashFixed.replace(/\/+$/u, "") : slashFixed;
  if (!trimmed) {
    return { name: "", isDir: true };
  }
  const segments = trimmed.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") {
      throw failArchive(`禁止路径穿越段 (${rawName})`);
    }
    const problem = nameProblem(seg);
    if (problem) {
      throw failArchive(`非法文件名 "${seg}" (${problem})`);
    }
  }
  return { name: segments.join("/"), isDir };
}

/** 将多个磁盘文件或内存缓冲以流式方式确定性打包到目标 ZIP 文件 */
export async function writeZipFile(
  outputPath: string,
  sources: readonly StreamZipSource[],
  options: WriteZipFileOptions = {},
): Promise<{ readonly entryCount: number; readonly archiveSize: number }> {
  if (sources.length > MAX_STANDARD_ZIP_ENTRIES) {
    throw failArchive(`打包文件数超出标准 ZIP 上限 (${String(MAX_STANDARD_ZIP_ENTRIES)})`);
  }

  await mkdir(path.dirname(outputPath), { recursive: true });
  // 使用高熵随机后缀避免同毫秒并发打包同一目标路径发生临时文件碰撞
  const tempPath = `${outputPath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  const handle = await open(tempPath, "w+");

  interface CentralRecord {
    readonly nameBuf: Buffer;
    readonly method: 0 | 8;
    readonly crc: number;
    readonly packedSize: number;
    readonly rawSize: number;
    readonly localOffset: number;
  }

  const records: CentralRecord[] = [];
  const seenFolded = new Set<string>();
  let offset = 0;

  try {
    for (const source of sources) {
      if (options.signal?.aborted) {
        throw options.signal.reason instanceof Error
          ? options.signal.reason
          : new Error("ZIP 打包已取消");
      }

      const posixName = source.relativePath.replace(/\\/gu, "/").replace(/^\/+/u, "");
      const { name } = normalizeArchiveEntryPath(posixName);
      if (!name) continue;
      const folded = name.toLowerCase();
      if (seenFolded.has(folded)) {
        throw failArchive(`存在重名或仅大小写不同的打包路径: ${name}`);
      }
      seenFolded.add(folded);

      const nameBuf = Buffer.from(name, "utf8");
      const ext = path.extname(name).toLowerCase();
      const useStore = ALREADY_COMPRESSED_EXTS.has(ext);
      const method: 0 | 8 = useStore ? 0 : 8;

      if (offset > MAX_STANDARD_ZIP_BYTES) {
        throw failArchive("归档总体积超出标准 32 位 ZIP 4GiB 上限");
      }

      const localOffset = offset;
      const localHeader = Buffer.alloc(30);
      localHeader.writeUInt32LE(0x04034b50, 0);
      localHeader.writeUInt16LE(20, 4);
      localHeader.writeUInt16LE(0x0800, 6);
      localHeader.writeUInt16LE(method, 8);
      localHeader.writeUInt16LE(FIXED_DOS_TIME, 10);
      localHeader.writeUInt16LE(FIXED_DOS_DATE, 12);
      localHeader.writeUInt16LE(nameBuf.length, 26);
      localHeader.writeUInt16LE(0, 28);
      await handle.write(localHeader, 0, localHeader.length, offset);
      offset += localHeader.length;
      await handle.write(nameBuf, 0, nameBuf.length, offset);
      offset += nameBuf.length;

      let crc = 0;
      let rawSize = 0;
      let packedSize = 0;

      const writeChunk = async (chunk: Buffer): Promise<void> => {
        if (chunk.length === 0) return;
        await handle.write(chunk, 0, chunk.length, offset);
        offset += chunk.length;
        packedSize += chunk.length;
      };

      if ("content" in source) {
        const buf = Buffer.from(source.content);
        rawSize = buf.length;
        if (rawSize > MAX_STANDARD_ZIP_BYTES) {
          throw failArchive(`单文件体积超出标准 32 位 ZIP 4GiB 上限: ${name}`);
        }
        crc = updateCrc32(buf, 0);
        if (method === 0) {
          await writeChunk(buf);
        } else {
          await new Promise<void>((resolve, reject) => {
            const deflater = createDeflateRaw();
            const sink = new Transform({
              transform(chunk: Buffer, _enc, cb) {
                writeChunk(chunk).then(() => cb(), cb);
              },
            });
            deflater.once("error", reject);
            sink.once("error", reject);
            sink.once("finish", () => resolve());
            deflater.pipe(sink);
            deflater.end(buf);
          });
        }
      } else {
        const info = await stat(source.filePath);
        if (!info.isFile()) {
          throw failArchive(`仅支持打包普通文件: ${source.filePath}`);
        }
        if (info.size > MAX_STANDARD_ZIP_BYTES) {
          throw failArchive(`单文件体积超出标准 32 位 ZIP 4GiB 上限: ${name}`);
        }
        const readStream = createReadStream(source.filePath, { highWaterMark: DEFAULT_CHUNK_BYTES });
        const meter = new Transform({
          transform(chunk: Buffer, _enc, cb) {
            rawSize += chunk.length;
            crc = updateCrc32(chunk, crc);
            cb(null, chunk);
          },
        });
        const sink = new Transform({
          transform(chunk: Buffer, _enc, cb) {
            writeChunk(chunk).then(() => cb(), cb);
          },
        });
        if (method === 0) {
          await pipeline(readStream, meter, sink, { signal: options.signal });
        } else {
          await pipeline(readStream, meter, createDeflateRaw(), sink, { signal: options.signal });
        }
      }

      if (packedSize > MAX_STANDARD_ZIP_BYTES || offset > MAX_STANDARD_ZIP_BYTES) {
        throw failArchive("打包后体积超出标准 32 位 ZIP 4GiB 上限");
      }

      // 回填本地头 CRC、compressedSize 与 uncompressedSize（偏移 14..26，共 12 字节）
      const patch = Buffer.alloc(12);
      patch.writeUInt32LE(crc >>> 0, 0);
      patch.writeUInt32LE(packedSize >>> 0, 4);
      patch.writeUInt32LE(rawSize >>> 0, 8);
      await handle.write(patch, 0, patch.length, localOffset + 14);

      records.push({ nameBuf, method, crc: crc >>> 0, packedSize, rawSize, localOffset });
    }

    const centralOffset = offset;
    for (const rec of records) {
      const central = Buffer.alloc(46);
      central.writeUInt32LE(0x02014b50, 0);
      central.writeUInt16LE(20, 4);
      central.writeUInt16LE(20, 6);
      central.writeUInt16LE(0x0800, 8);
      central.writeUInt16LE(rec.method, 10);
      central.writeUInt16LE(FIXED_DOS_TIME, 12);
      central.writeUInt16LE(FIXED_DOS_DATE, 14);
      central.writeUInt32LE(rec.crc, 16);
      central.writeUInt32LE(rec.packedSize, 20);
      central.writeUInt32LE(rec.rawSize, 24);
      central.writeUInt16LE(rec.nameBuf.length, 28);
      central.writeUInt32LE(rec.localOffset, 42);
      await handle.write(central, 0, central.length, offset);
      offset += central.length;
      await handle.write(rec.nameBuf, 0, rec.nameBuf.length, offset);
      offset += rec.nameBuf.length;
    }

    const centralSize = offset - centralOffset;
    if (centralSize > MAX_STANDARD_ZIP_BYTES || centralOffset > MAX_STANDARD_ZIP_BYTES) {
      throw failArchive("中央目录偏移超出标准 32 位 ZIP 4GiB 上限");
    }

    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(records.length, 8);
    eocd.writeUInt16LE(records.length, 10);
    eocd.writeUInt32LE(centralSize, 12);
    eocd.writeUInt32LE(centralOffset, 16);
    await handle.write(eocd, 0, eocd.length, offset);
    offset += eocd.length;
    await handle.close();

    const { replaceFileAsync } = await import("./stored.js");
    await replaceFileAsync(tempPath, outputPath);
    return { entryCount: records.length, archiveSize: offset };
  } catch (err) {
    await handle.close().catch(() => undefined);
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw err;
  }
}

async function readExact(handle: FileHandle, position: number, length: number): Promise<Buffer> {
  const buf = Buffer.allocUnsafe(length);
  let filled = 0;
  while (filled < length) {
    const { bytesRead } = await handle.read(buf, filled, length - filled, position + filled);
    if (bytesRead === 0) {
      throw failArchive("文件意外截断");
    }
    filled += bytesRead;
  }
  return buf;
}

function toSafeNumber(value: bigint, label: string): number {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw failArchive(`${label} 超出安全整数范围`);
  }
  return Number(value);
}

/** 解析标准 EOCD，并在遇到 0xffff/0xffffffff 哨兵时自动跟进解析 ZIP64 EOCD Locator 与 Record */
async function resolveEocdMetadata(
  handle: FileHandle,
  fileSize: number,
  tail: Buffer,
  tailStart: number,
  limits: UnzipLimits,
): Promise<{ readonly count: number; readonly cdOffset: number; readonly cdSize: number }> {
  let end = -1;
  for (let pos = tail.length - 22; pos >= 0; pos -= 1) {
    if (
      tail.readUInt32LE(pos) === 0x06054b50 &&
      pos + 22 + tail.readUInt16LE(pos + 20) === tail.length
    ) {
      end = pos;
      break;
    }
  }
  if (end < 0) throw failArchive("找不到 EOCD 中央目录结束标记");

  let disk = tail.readUInt16LE(end + 4);
  let cdDisk = tail.readUInt16LE(end + 6);
  let diskCount = tail.readUInt16LE(end + 8);
  let count = tail.readUInt16LE(end + 10);
  let cdSize = tail.readUInt32LE(end + 12);
  let cdOffset = tail.readUInt32LE(end + 16);

  const needsZip64 =
    count === 0xffff ||
    diskCount === 0xffff ||
    cdOffset === 0xffffffff ||
    cdSize === 0xffffffff ||
    disk === 0xffff ||
    cdDisk === 0xffff;

  if (needsZip64) {
    const eocdAbsPos = tailStart + end;
    if (eocdAbsPos < 20) {
      throw failArchive("ZIP64 EOCD Locator 缺失");
    }
    const locator = await readExact(handle, eocdAbsPos - 20, 20);
    if (locator.readUInt32LE(0) !== 0x07064b50) {
      throw failArchive("ZIP64 EOCD Locator 签名不匹配");
    }
    const locatorDisk = locator.readUInt32LE(4);
    const zip64EocdOffset = toSafeNumber(locator.readBigUInt64LE(8), "ZIP64 EOCD 偏移");
    const totalDisks = locator.readUInt32LE(16);
    if (locatorDisk !== 0 || totalDisks > 1) {
      throw failArchive("暂不支持分卷 ZIP64 归档");
    }
    if (zip64EocdOffset + 56 > fileSize) {
      throw failArchive("ZIP64 EOCD Record 越界");
    }
    const zip64Record = await readExact(handle, zip64EocdOffset, 56);
    if (zip64Record.readUInt32LE(0) !== 0x06064b50) {
      throw failArchive("ZIP64 EOCD Record 签名不匹配");
    }
    disk = zip64Record.readUInt32LE(16);
    cdDisk = zip64Record.readUInt32LE(20);
    diskCount = toSafeNumber(zip64Record.readBigUInt64LE(24), "ZIP64 分卷条目数");
    count = toSafeNumber(zip64Record.readBigUInt64LE(32), "ZIP64 总条目数");
    cdSize = toSafeNumber(zip64Record.readBigUInt64LE(40), "ZIP64 中央目录大小");
    cdOffset = toSafeNumber(zip64Record.readBigUInt64LE(48), "ZIP64 中央目录偏移");
  }

  if (disk !== 0 || cdDisk !== 0 || diskCount !== count) {
    throw failArchive("暂不支持分卷归档");
  }
  if (count > limits.maxFiles) {
    throw failArchive(`归档总条目数超过安全上限 (${String(limits.maxFiles)})`);
  }
  if (cdSize > MAX_CENTRAL_DIR_BYTES) {
    throw failArchive("中央目录体积异常");
  }
  return { count, cdOffset, cdSize };
}

/** 从条目 Extra Fields 中解析 0x0001 ZIP64 扩展尺寸与偏移 */
function parseZip64ExtraFields(
  extraBuf: Buffer,
  rawSize32: number,
  packedSize32: number,
  localOffset32: number,
): { readonly rawSize: number; readonly packedSize: number; readonly localOffset: number } {
  let rawSize = rawSize32;
  let packedSize = packedSize32;
  let localOffset = localOffset32;

  if (
    rawSize32 !== 0xffffffff &&
    packedSize32 !== 0xffffffff &&
    localOffset32 !== 0xffffffff
  ) {
    return { rawSize, packedSize, localOffset };
  }

  let offset = 0;
  while (offset + 4 <= extraBuf.length) {
    const headerId = extraBuf.readUInt16LE(offset);
    const dataSize = extraBuf.readUInt16LE(offset + 2);
    const fieldStart = offset + 4;
    const fieldEnd = fieldStart + dataSize;
    if (fieldEnd > extraBuf.length) break;

    if (headerId === 0x0001) {
      let cursor = fieldStart;
      if (rawSize32 === 0xffffffff) {
        if (cursor + 8 > fieldEnd) throw failArchive("ZIP64 rawSize 扩展字段截断");
        rawSize = toSafeNumber(extraBuf.readBigUInt64LE(cursor), "ZIP64 rawSize");
        cursor += 8;
      }
      if (packedSize32 === 0xffffffff) {
        if (cursor + 8 > fieldEnd) throw failArchive("ZIP64 packedSize 扩展字段截断");
        packedSize = toSafeNumber(extraBuf.readBigUInt64LE(cursor), "ZIP64 packedSize");
        cursor += 8;
      }
      if (localOffset32 === 0xffffffff) {
        if (cursor + 8 > fieldEnd) throw failArchive("ZIP64 localOffset 扩展字段截断");
        localOffset = toSafeNumber(extraBuf.readBigUInt64LE(cursor), "ZIP64 localOffset");
      }
      return { rawSize, packedSize, localOffset };
    }
    offset = fieldEnd;
  }

  throw failArchive("条目声明使用 ZIP64 但缺少 0x0001 扩展头");
}

export function parseCentralDirectory(
  cdBuf: Buffer,
  expectedCount: number,
  limits: UnzipLimits,
  mapEntryPath?: (normalizedEntryPath: string) => string | false,
): ZipCentralEntry[] {
  const entries: ZipCentralEntry[] = [];
  const seenFolded = new Set<string>();
  let pos = 0;
  let totalUnpacked = 0;

  for (let i = 0; i < expectedCount; i += 1) {
    if (pos + 46 > cdBuf.length || cdBuf.readUInt32LE(pos) !== 0x02014b50) {
      throw failArchive("中央目录条目损坏");
    }
    const flags = cdBuf.readUInt16LE(pos + 8);
    if ((flags & 0x01) !== 0) {
      throw failArchive("不支持加密归档条目");
    }
    const method = cdBuf.readUInt16LE(pos + 10);
    const crc = cdBuf.readUInt32LE(pos + 16);
    const packedSize32 = cdBuf.readUInt32LE(pos + 20);
    const rawSize32 = cdBuf.readUInt32LE(pos + 24);
    const nameLen = cdBuf.readUInt16LE(pos + 28);
    const extraLen = cdBuf.readUInt16LE(pos + 30);
    const commentLen = cdBuf.readUInt16LE(pos + 32);
    const externalAttrs = cdBuf.readUInt32LE(pos + 38);
    const localOffset32 = cdBuf.readUInt32LE(pos + 42);

    const nameEnd = pos + 46 + nameLen;
    const extraEnd = nameEnd + extraLen;
    if (extraEnd + commentLen > cdBuf.length) {
      throw failArchive("中央目录条目越界");
    }

    // 检查 Unix 文件类型位，严禁软链接条目 (S_IFLNK = 0o120000)
    const unixMode = (externalAttrs >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      throw failArchive("禁止包含符号链接的归档");
    }

    const rawName = cdBuf.subarray(pos + 46, nameEnd).toString("utf8");
    const extraBuf = cdBuf.subarray(nameEnd, extraEnd);
    const normalized = normalizeArchiveEntryPath(rawName);
    pos = extraEnd + commentLen;

    if (!normalized.name) continue;

    // 在进入解压配额统计前应用可选过滤/路径重映射（支持按需只解包大归档中的指定子集）
    let effectiveName = normalized.name;
    if (mapEntryPath) {
      const mapped = mapEntryPath(normalized.name);
      if (mapped === false) {
        continue;
      }
      const rechecked = normalizeArchiveEntryPath(normalized.isDir ? `${mapped}/` : mapped);
      if (!rechecked.name) continue;
      effectiveName = rechecked.name;
    }

    const folded = effectiveName.toLowerCase();
    if (seenFolded.has(folded)) {
      throw failArchive(`发现重名或仅大小写不同的条目: ${effectiveName}`);
    }
    seenFolded.add(folded);

    if (normalized.isDir) {
      entries.push({ name: effectiveName, directory: true });
      continue;
    }
    if (method !== 0 && method !== 8) {
      throw failArchive(`不支持的压缩方式 (${String(method)}): ${effectiveName}`);
    }

    const { rawSize, packedSize, localOffset } = parseZip64ExtraFields(
      extraBuf,
      rawSize32,
      packedSize32,
      localOffset32,
    );

    totalUnpacked += rawSize;
    if (totalUnpacked > limits.maxBytes) {
      throw failArchive(`解压总大小超过安全上限 (${String(limits.maxBytes)} 字节)`);
    }
    entries.push({
      name: effectiveName,
      directory: false,
      method,
      crc,
      packedSize,
      rawSize,
      localOffset,
    });
  }

  return entries;
}

/**
 * 安全流式解包 ZIP / ZIP64 文件到目标目录（零内存整包缓冲，逐文件 CRC32 与大小校验）。
 */
export async function unzipFile(
  archivePath: string,
  targetDir: string,
  limits: UnzipLimits,
  options: UnzipFileOptions = {},
): Promise<{ readonly fileCount: number; readonly extractedBytes: number }> {
  const handle = await open(archivePath, "r");
  let fileCount = 0;
  let extractedBytes = 0;

  try {
    const fileInfo = await handle.stat();
    const tailLen = Math.min(fileInfo.size, MAX_EOCD_BYTES);
    if (tailLen < 22) {
      throw failArchive("文件过小，不是有效 ZIP");
    }
    const tailStart = fileInfo.size - tailLen;
    const tail = await readExact(handle, tailStart, tailLen);
    const eocd = await resolveEocdMetadata(handle, fileInfo.size, tail, tailStart, limits);
    if (eocd.cdOffset + eocd.cdSize > fileInfo.size) {
      throw failArchive("中央目录偏移超出文件长度");
    }
    const cdBuf = await readExact(handle, eocd.cdOffset, eocd.cdSize);
    const entries = parseCentralDirectory(cdBuf, eocd.count, limits, options.mapEntryPath);

    await mkdir(targetDir, { recursive: true });

    for (const entry of entries) {
      if (options.signal?.aborted) {
        throw options.signal.reason instanceof Error
          ? options.signal.reason
          : new Error("ZIP 解包已取消");
      }

      const destPath = path.join(targetDir, ...entry.name.split("/"));
      if (entry.directory) {
        await mkdir(destPath, { recursive: true });
        continue;
      }

      const localHeader = await readExact(handle, entry.localOffset, 30);
      if (localHeader.readUInt32LE(0) !== 0x04034b50) {
        throw failArchive(`本地文件头损坏: ${entry.name}`);
      }
      const nameLen = localHeader.readUInt16LE(26);
      const extraLen = localHeader.readUInt16LE(28);
      const dataStart = entry.localOffset + 30 + nameLen + extraLen;
      if (dataStart + entry.packedSize > fileInfo.size) {
        throw failArchive(`条目数据超出文件长度: ${entry.name}`);
      }

      await mkdir(path.dirname(destPath), { recursive: true });
      const rawReader =
        entry.packedSize === 0
          ? null
          : createReadStream("", {
              fd: handle.fd,
              autoClose: false,
              start: dataStart,
              end: dataStart + entry.packedSize - 1,
              highWaterMark: DEFAULT_CHUNK_BYTES,
            });

      let actualCrc = 0;
      let actualSize = 0;

      const verifier = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          actualSize += chunk.length;
          if (actualSize > entry.rawSize || extractedBytes + actualSize > limits.maxBytes) {
            cb(failArchive(`条目解压后超出声明或安全上限: ${entry.name}`));
            return;
          }
          actualCrc = updateCrc32(chunk, actualCrc);
          cb(null, chunk);
        },
      });

      const writer = createWriteStream(destPath);
      if (rawReader === null) {
        writer.end();
        await new Promise<void>((resolve, reject) => {
          writer.once("finish", () => resolve());
          writer.once("error", reject);
        });
      } else if (entry.method === 0) {
        await pipeline(rawReader, verifier, writer, { signal: options.signal });
      } else {
        await pipeline(rawReader, createInflateRaw(), verifier, writer, {
          signal: options.signal,
        });
      }

      if (actualSize !== entry.rawSize || (actualCrc >>> 0) !== (entry.crc >>> 0)) {
        throw failArchive(`CRC32 或长度校验失败: ${entry.name}`);
      }

      fileCount += 1;
      extractedBytes += actualSize;
    }

    return { fileCount, extractedBytes };
  } finally {
    await handle.close().catch(() => undefined);
  }
}
