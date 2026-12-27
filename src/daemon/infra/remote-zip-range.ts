// 基于 HTTP Range (RFC 9110 206 Partial Content) 的远程 ZIP / ZIP64 中央目录按需切片提取器
// 核心价值：针对 Godot 官方 ~980MB 全平台 export_templates.tpz，无需下载整包，
// 仅通过 2~3 次 Range 请求读取末尾 EOCD / ZIP64 EOCD 与 Central Directory，精准下载所需的 ~20MB Web 模板片段（省 ~97% 流量）。
import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createInflateRaw } from "node:zlib";
import {
  parseCentralDirectory,
  updateCrc32,
  type UnzipLimits,
  type ZipCentralEntry,
} from "./stream-zip.js";

const MAX_EOCD_TAIL_BYTES = 22 + 0xffff;
const MAX_CENTRAL_DIR_BYTES = 128 * 1024 * 1024;
const LOCAL_EXTRA_SLACK_BYTES = 1024;

export interface RemoteZipRangeExtractOptions {
  readonly url: string;
  readonly targetDir: string;
  readonly limits: UnzipLimits;
  readonly mapEntryPath: (normalizedEntryPath: string) => string | false;
  readonly signal?: AbortSignal;
  readonly fetchImpl?: typeof fetch;
  readonly onProgress?: (receivedBytes: number, totalPackedBytes: number) => void;
}

export type RemoteZipRangeResult =
  | {
      readonly supported: true;
      readonly fileCount: number;
      readonly downloadedBytes: number;
      readonly extractedBytes: number;
    }
  | {
      readonly supported: false;
      readonly reason: string;
    };

/** 仅允许在 HTTPS 安全传输源（或本机回环/单测域名）上启用 Range 切片，确保源站身份经 TLS 认证 */
function isTrustedOriginForRangeSlicing(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "https:") return true;
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "localhost" ||
        parsed.hostname.endsWith(".test"))
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function fetchByteRange(
  fetchImpl: typeof fetch,
  url: string,
  start: number,
  endInclusive: number,
  signal?: AbortSignal,
): Promise<{ readonly buffer: Buffer; readonly totalSize: number } | null> {
  const resp = await fetchImpl(url, {
    method: "GET",
    headers: { Range: `bytes=${String(start)}-${String(endInclusive)}` },
    signal,
  });
  if (resp.status !== 206) {
    // 服务端不支持 Range（如直接返回 200 整包），立即销毁响应流并通知调用方回退整包流式下载
    await resp.body?.cancel().catch(() => undefined);
    return null;
  }
  const contentRange = resp.headers.get("content-range") ?? "";
  const match = /bytes\s+\d+-\d+\/(\d+)/iu.exec(contentRange);
  const totalSize = match?.[1] ? Number(match[1]) : 0;
  const buf = Buffer.from(await resp.arrayBuffer());
  const expectedLen = endInclusive - start + 1;
  if (!Number.isFinite(totalSize) || totalSize <= 0 || buf.length !== expectedLen) {
    return null;
  }
  return { buffer: buf, totalSize };
}

function toSafeInt(val: bigint, label: string): number {
  if (val < 0n || val > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(`远程归档 ${label} 超出安全整数范围`);
  }
  return Number(val);
}

/**
 * 尝试通过 HTTP Range 从远程大体积 ZIP / ZIP64 中仅拉取匹配的条目并流式解包校验 CRC32。
 * 若源站不支持 `206 Partial Content`，返回 `{ supported: false }` 供上层平滑回退整包下载。
 */
export async function tryExtractRemoteZipViaHttpRange(
  options: RemoteZipRangeExtractOptions,
): Promise<RemoteZipRangeResult> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (!isTrustedOriginForRangeSlicing(options.url)) {
    return { supported: false, reason: "非 HTTPS 源站禁用 Range 切片，回退整包强哈希下载" };
  }

  // 1. 发送 1 字节探测请求确认 206 支持并获取远程归档精确总字节数
  const probe = await fetchByteRange(fetchImpl, options.url, 0, 0, options.signal);
  if (!probe || probe.totalSize < 22) {
    return { supported: false, reason: "服务端未返回有效的 206 Content-Range" };
  }
  const totalSize = probe.totalSize;

  // 2. 拉取文件尾部解析 EOCD（及可选 ZIP64 EOCD）
  const tailLen = Math.min(totalSize, MAX_EOCD_TAIL_BYTES);
  const tailStart = totalSize - tailLen;
  const tailRes = await fetchByteRange(
    fetchImpl,
    options.url,
    tailStart,
    totalSize - 1,
    options.signal,
  );
  if (!tailRes) {
    return { supported: false, reason: "尾部 EOCD Range 请求失败" };
  }
  const tail = tailRes.buffer;

  let eocdPos = -1;
  for (let pos = tail.length - 22; pos >= 0; pos -= 1) {
    if (
      tail.readUInt32LE(pos) === 0x06054b50 &&
      pos + 22 + tail.readUInt16LE(pos + 20) === tail.length
    ) {
      eocdPos = pos;
      break;
    }
  }
  if (eocdPos < 0) {
    throw new Error("远程归档损坏：未找到 EOCD 中央目录签名");
  }

  let disk = tail.readUInt16LE(eocdPos + 4);
  let cdDisk = tail.readUInt16LE(eocdPos + 6);
  let diskCount = tail.readUInt16LE(eocdPos + 8);
  let count = tail.readUInt16LE(eocdPos + 10);
  let cdSize = tail.readUInt32LE(eocdPos + 12);
  let cdOffset = tail.readUInt32LE(eocdPos + 16);

  const needsZip64 =
    count === 0xffff ||
    diskCount === 0xffff ||
    cdOffset === 0xffffffff ||
    cdSize === 0xffffffff ||
    disk === 0xffff ||
    cdDisk === 0xffff;

  if (needsZip64) {
    const eocdAbsPos = tailStart + eocdPos;
    if (eocdAbsPos < 20) {
      throw new Error("远程归档损坏：缺少 ZIP64 EOCD Locator");
    }
    const locRes = await fetchByteRange(
      fetchImpl,
      options.url,
      eocdAbsPos - 20,
      eocdAbsPos - 1,
      options.signal,
    );
    if (!locRes || locRes.buffer.readUInt32LE(0) !== 0x07064b50) {
      return { supported: false, reason: "读取 ZIP64 Locator 失败" };
    }
    const zip64Offset = toSafeInt(locRes.buffer.readBigUInt64LE(8), "ZIP64 EOCD 偏移");
    const recRes = await fetchByteRange(
      fetchImpl,
      options.url,
      zip64Offset,
      zip64Offset + 55,
      options.signal,
    );
    if (!recRes || recRes.buffer.readUInt32LE(0) !== 0x06064b50) {
      return { supported: false, reason: "读取 ZIP64 Record 失败" };
    }
    disk = recRes.buffer.readUInt32LE(16);
    cdDisk = recRes.buffer.readUInt32LE(20);
    diskCount = toSafeInt(recRes.buffer.readBigUInt64LE(24), "ZIP64 分卷条目数");
    count = toSafeInt(recRes.buffer.readBigUInt64LE(32), "ZIP64 总条目数");
    cdSize = toSafeInt(recRes.buffer.readBigUInt64LE(40), "ZIP64 中央目录大小");
    cdOffset = toSafeInt(recRes.buffer.readBigUInt64LE(48), "ZIP64 中央目录偏移");
  }

  if (disk !== 0 || cdDisk !== 0 || diskCount !== count) {
    throw new Error("不支持分卷远程归档");
  }
  if (count > options.limits.maxFiles || cdSize > MAX_CENTRAL_DIR_BYTES || cdSize <= 0) {
    throw new Error("远程归档中央目录超出安全限制");
  }

  // 3. 仅拉取 Central Directory 并执行路径安全审计与目标条目过滤
  const cdRes = await fetchByteRange(
    fetchImpl,
    options.url,
    cdOffset,
    cdOffset + cdSize - 1,
    options.signal,
  );
  if (!cdRes) {
    return { supported: false, reason: "读取中央目录 Range 失败" };
  }

  const matchedEntries: ZipCentralEntry[] = parseCentralDirectory(
    cdRes.buffer,
    count,
    options.limits,
    options.mapEntryPath,
  );

  const fileEntries = matchedEntries.filter(
    (e): e is Exclude<ZipCentralEntry, { readonly directory: true }> => !e.directory,
  );
  const totalPackedToDownload = fileEntries.reduce((sum, e) => sum + e.packedSize, 0);

  await mkdir(options.targetDir, { recursive: true });
  let downloadedBytes = 2 + tailLen + cdSize;
  let progressedPackedBytes = 0;
  let extractedBytes = 0;
  let fileCount = 0;

  // 4. 逐个按需流式拉取匹配条目的数据区间并校验 CRC32
  for (const entry of matchedEntries) {
    options.signal?.throwIfAborted();
    const destPath = path.join(options.targetDir, ...entry.name.split("/"));
    if (entry.directory) {
      await mkdir(destPath, { recursive: true });
      continue;
    }

    const rangeStart = entry.localOffset;
    const rangeEnd = Math.min(
      totalSize - 1,
      entry.localOffset + 30 + LOCAL_EXTRA_SLACK_BYTES + entry.packedSize - 1,
    );
    const resp = await fetchImpl(options.url, {
      method: "GET",
      headers: { Range: `bytes=${String(rangeStart)}-${String(rangeEnd)}` },
      signal: options.signal,
    });
    if (resp.status !== 206 || !resp.body) {
      await resp.body?.cancel().catch(() => undefined);
      return { supported: false, reason: `条目 ${entry.name} Range 流被拒绝` };
    }

    await mkdir(path.dirname(destPath), { recursive: true });

    // 流式剥离 Local File Header (30 + nameLen + extraLen)，仅将精确的 packedSize 字节送入解压与 CRC32 校验管道
    const nodeStream = Readable.fromWeb(
      resp.body as unknown as import("node:stream/web").ReadableStream<Uint8Array>,
    );
    let headerBuffer = Buffer.alloc(0);
    let headerSkipTotal = -1;
    let headerSkipped = 0;
    let remainingPacked = entry.packedSize;

    const payloadSlicer = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        downloadedBytes += chunk.length;
        let view = chunk;

        if (headerSkipTotal < 0) {
          headerBuffer = Buffer.concat([headerBuffer, view]);
          if (headerBuffer.length < 30) {
            cb();
            return;
          }
          if (headerBuffer.readUInt32LE(0) !== 0x04034b50) {
            cb(new Error(`远程归档本地文件头损坏: ${entry.name}`));
            return;
          }
          const localNameLen = headerBuffer.readUInt16LE(26);
          const localExtraLen = headerBuffer.readUInt16LE(28);
          headerSkipTotal = 30 + localNameLen + localExtraLen;
          view = headerBuffer;
          headerBuffer = Buffer.alloc(0);
        }

        if (headerSkipped < headerSkipTotal) {
          const needSkip = headerSkipTotal - headerSkipped;
          if (view.length <= needSkip) {
            headerSkipped += view.length;
            cb();
            return;
          }
          view = view.subarray(needSkip);
          headerSkipped = headerSkipTotal;
        }

        if (remainingPacked <= 0 || view.length === 0) {
          cb();
          return;
        }
        const slice = view.length > remainingPacked ? view.subarray(0, remainingPacked) : view;
        remainingPacked -= slice.length;
        progressedPackedBytes += slice.length;
        options.onProgress?.(progressedPackedBytes, Math.max(1, totalPackedToDownload));
        this.push(slice);
        cb();
      },
    });

    let actualCrc = 0;
    let actualSize = 0;
    const verifier = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        actualSize += chunk.length;
        if (actualSize > entry.rawSize || extractedBytes + actualSize > options.limits.maxBytes) {
          cb(new Error(`远程条目解压后超出声明尺寸: ${entry.name}`));
          return;
        }
        actualCrc = updateCrc32(chunk, actualCrc);
        cb(null, chunk);
      },
    });

    const writer = createWriteStream(destPath);
    if (entry.packedSize === 0) {
      await resp.body.cancel().catch(() => undefined);
      writer.end();
      await new Promise<void>((resolve, reject) => {
        writer.once("finish", () => resolve());
        writer.once("error", reject);
      });
    } else if (entry.method === 0) {
      await pipeline(nodeStream, payloadSlicer, verifier, writer, { signal: options.signal });
    } else {
      await pipeline(nodeStream, payloadSlicer, createInflateRaw(), verifier, writer, {
        signal: options.signal,
      });
    }

    if (remainingPacked !== 0) {
      throw new Error(`远程条目流提前结束，缺少 ${String(remainingPacked)} 压缩字节: ${entry.name}`);
    }
    if (actualSize !== entry.rawSize || (actualCrc >>> 0) !== (entry.crc >>> 0)) {
      throw new Error(`远程切片 CRC32 或长度校验失败: ${entry.name}`);
    }

    fileCount += 1;
    extractedBytes += actualSize;
  }

  return {
    supported: true,
    fileCount,
    downloadedBytes,
    extractedBytes,
  };
}
