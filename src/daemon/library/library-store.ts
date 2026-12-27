// 个人素材库本地持久化索引、独立内容寻址存储（CAS）、魔数强校验、软删除与跨盘安全迁移存储层
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import {
  ALLOWED_LIBRARY_P1_AUDIO_MIMES,
  ALLOWED_LIBRARY_P1_IMAGE_MIMES,
  ALLOWED_LIBRARY_P1_MIMES,
  LIBRARY_TRASH_RETENTION_MS,
  MAX_LIBRARY_ITEM_TOTAL_BYTES,
  MAX_LIBRARY_SINGLE_FILE_BYTES,
  P1_LIBRARY_ITEM_KINDS,
  type AllowedLibraryP1Mime,
  type LibraryFileRole,
  type LibraryFolder,
  type LibraryItem,
  type LibraryItemFile,
  type LibraryItemKind,
  type LibraryItemMeta,
  type LibraryItemProvenance,
  type LibraryStorageStatus,
  type PatchLibraryItemRequest,
} from "../../shared/library-contract.js";
import { ImmutableCasStore } from "../infra/safe-fs.js";
import {
  readStoredAsync,
  refuseUnreadable,
  writeStoredAsync,
  type Stored,
} from "../infra/stored.js";

/** 素材库输入校验或配额拦截错误（由 HTTP 路由映射为 400） */
export class LibraryValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LibraryValidationError";
  }
}

/** 素材库条目不存在错误（由 HTTP 路由映射为 404） */
export class LibraryNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LibraryNotFoundError";
  }
}

interface StoredLibrarySettings {
  readonly version: 1;
  readonly customLibraryDir?: string;
}

interface StoredLibraryIndex {
  readonly version: 1;
  readonly items: readonly LibraryItem[];
  readonly folders: readonly LibraryFolder[];
}

export interface ValidatedMediaBufferInfo {
  readonly mimeType: AllowedLibraryP1Mime;
  readonly category: "image" | "audio";
  readonly ext: string;
  readonly width?: number;
  readonly height?: number;
  readonly durationSeconds?: number;
}

const MIME_DEFAULT_EXT: Readonly<Record<AllowedLibraryP1Mime, string>> = {
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/jpeg": ".jpg",
  "audio/wav": ".wav",
  "audio/ogg": ".ogg",
  "audio/mpeg": ".mp3",
};

/**
 * 严格基于二进制魔数（Magic Bytes）鉴别并提取 P1 媒体元数据：
 * 杜绝可执行脚本、SVG/HTML XSS 载体或 `.gdextension`/`.dll` 伪装扩展名混入个人素材库。
 */
export function inspectAndValidateP1MediaBytes(
  bytes: Uint8Array,
  label = "file",
): ValidatedMediaBufferInfo {
  if (bytes.byteLength === 0) {
    throw new LibraryValidationError(`素材文件为空: ${label}`);
  }
  if (bytes.byteLength > MAX_LIBRARY_SINGLE_FILE_BYTES) {
    throw new LibraryValidationError(
      `单文件体积超出上限 (${Math.round(MAX_LIBRARY_SINGLE_FILE_BYTES / (1024 * 1024))} MiB): ${label}`,
    );
  }

  // 1. PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR 宽高
  if (
    bytes.byteLength >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    return {
      mimeType: "image/png",
      category: "image",
      ext: ".png",
      ...(width > 0 && height > 0 ? { width, height } : {}),
    };
  }

  // 2. GIF: GIF87a / GIF89a
  if (
    bytes.byteLength >= 10 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint16(6, true);
    const height = view.getUint16(8, true);
    return {
      mimeType: "image/gif",
      category: "image",
      ext: ".gif",
      ...(width > 0 && height > 0 ? { width, height } : {}),
    };
  }

  // 3. JPEG: FF D8 FF + 扫描 SOF 段提取宽高
  if (bytes.byteLength >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    const dims = parseJpegDimensions(bytes);
    return {
      mimeType: "image/jpeg",
      category: "image",
      ext: ".jpg",
      ...(dims ? dims : {}),
    };
  }

  // 4. RIFF 容器：区分 WEBP 与 WAVE
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46
  ) {
    // WEBP: 57 45 42 50
    if (
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      const dims = parseWebpDimensions(bytes);
      return {
        mimeType: "image/webp",
        category: "image",
        ext: ".webp",
        ...(dims ? dims : {}),
      };
    }
    // WAVE: 57 41 56 45
    if (
      bytes[8] === 0x57 &&
      bytes[9] === 0x41 &&
      bytes[10] === 0x56 &&
      bytes[11] === 0x45
    ) {
      const durationSeconds = parseWavDurationSeconds(bytes);
      return {
        mimeType: "audio/wav",
        category: "audio",
        ext: ".wav",
        ...(durationSeconds !== undefined ? { durationSeconds } : {}),
      };
    }
  }

  // 5. OGG: 4F 67 67 53 ("OggS")
  if (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x4f &&
    bytes[1] === 0x67 &&
    bytes[2] === 0x67 &&
    bytes[3] === 0x53
  ) {
    return {
      mimeType: "audio/ogg",
      category: "audio",
      ext: ".ogg",
    };
  }

  // 6. MP3: "ID3" 标签头 或 MPEG Audio 帧同步字 (0xFFE0 掩码，Layer != 0)
  if (
    (bytes.byteLength >= 3 &&
      bytes[0] === 0x49 &&
      bytes[1] === 0x44 &&
      bytes[2] === 0x33) ||
    (bytes.byteLength >= 4 &&
      bytes[0] === 0xff &&
      (bytes[1]! & 0xe0) === 0xe0 &&
      (bytes[1]! & 0x18) !== 0x08 &&
      (bytes[1]! & 0x06) !== 0x00)
  ) {
    return {
      mimeType: "audio/mpeg",
      category: "audio",
      ext: ".mp3",
    };
  }

  throw new LibraryValidationError(
    `不受支持或文件头魔数校验未通过的素材格式 (${label})；首期仅允许 PNG/WebP/JPEG/GIF 图像与 WAV/OGG/MP3 音频`,
  );
}

/** 根据已验证的 MIME 获取标准安全后缀 */
export function getSafeExtensionForMime(mimeType: string): string {
  return (MIME_DEFAULT_EXT as Record<string, string>)[mimeType] ?? ".bin";
}

/** 校验并规范化条目内部相对路径（强制 POSIX、禁止 `..`、`.`、盘符与绝对路径） */
export function normalizeLibraryEntryRelativePath(rawPath: string): string {
  const clean = rawPath.trim().replace(/\\/gu, "/");
  if (!clean || clean.startsWith("/") || /^[a-zA-Z]:/u.test(clean)) {
    throw new LibraryValidationError(`非法的条目内部路径: ${rawPath}`);
  }
  const segments = clean.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === ".." || /[\0<>:"|?*]/u.test(seg)) {
      throw new LibraryValidationError(`条目内部路径包含禁止的路径段: ${rawPath}`);
    }
  }
  return segments.join("/");
}

function normalizeTags(tags?: readonly string[]): readonly string[] {
  if (!tags || tags.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const trimmed = raw.trim().slice(0, 40);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= 24) break;
  }
  return out;
}

function parseJpegDimensions(
  bytes: Uint8Array,
): { readonly width: number; readonly height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset + 8 < bytes.byteLength) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < bytes.byteLength && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.byteLength) break;
    const marker = bytes[offset]!;
    offset += 1;
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (offset + 2 > bytes.byteLength) break;
    const segLen = view.getUint16(offset, false);
    if (segLen < 2 || offset + segLen > bytes.byteLength) break;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && segLen >= 7) {
      const height = view.getUint16(offset + 3, false);
      const width = view.getUint16(offset + 5, false);
      if (width > 0 && height > 0) return { width, height };
    }
    offset += segLen;
  }
  return null;
}

function parseWebpDimensions(
  bytes: Uint8Array,
): { readonly width: number; readonly height: number } | null {
  if (bytes.byteLength < 30) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunkTag = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!);
  if (chunkTag === "VP8 " && bytes.byteLength >= 30) {
    if (bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      const width = view.getUint16(26, true) & 0x3fff;
      const height = view.getUint16(28, true) & 0x3fff;
      if (width > 0 && height > 0) return { width, height };
    }
  } else if (chunkTag === "VP8L" && bytes.byteLength >= 25 && bytes[20] === 0x2f) {
    const b0 = bytes[21]!;
    const b1 = bytes[22]!;
    const b2 = bytes[23]!;
    const b3 = bytes[24]!;
    const width = 1 + (((b1 & 0x3f) << 8) | b0);
    const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    if (width > 0 && height > 0) return { width, height };
  } else if (chunkTag === "VP8X" && bytes.byteLength >= 30) {
    const width = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
    const height = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
    if (width > 0 && height > 0) return { width, height };
  }
  return null;
}

function parseWavDurationSeconds(bytes: Uint8Array): number | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let byteRate = 0;
  let dataBytes = 0;
  while (offset + 8 <= bytes.byteLength) {
    const id = String.fromCharCode(
      bytes[offset]!,
      bytes[offset + 1]!,
      bytes[offset + 2]!,
      bytes[offset + 3]!,
    );
    const chunkSize = view.getUint32(offset + 4, true);
    const bodyStart = offset + 8;
    if (id === "fmt " && chunkSize >= 16 && bodyStart + 16 <= bytes.byteLength) {
      byteRate = view.getUint32(bodyStart + 8, true);
    } else if (id === "data") {
      dataBytes = Math.min(chunkSize, bytes.byteLength - bodyStart);
    }
    offset = bodyStart + chunkSize + (chunkSize % 2);
  }
  if (byteRate > 0 && dataBytes > 0) {
    return Number((dataBytes / byteRate).toFixed(2));
  }
  return undefined;
}

export interface CreateOrReplaceLibraryItemInput {
  readonly replaceItemId?: string;
  readonly kind: LibraryItemKind;
  readonly title: string;
  readonly tags?: readonly string[];
  readonly folderId?: string;
  readonly files: ReadonlyArray<{
    readonly role: LibraryFileRole;
    readonly relativePath: string;
    readonly bytes: Uint8Array;
    readonly mimeType: string;
  }>;
  readonly thumbWebpBytes?: Uint8Array;
  readonly meta: LibraryItemMeta;
  readonly provenance: LibraryItemProvenance;
}

export class PersonalLibraryStore {
  readonly #defaultLibraryDir: string;
  readonly #settingsFile: string;
  #activeLibraryDir: string;
  #cas: ImmutableCasStore;
  #storedSettings: Stored<StoredLibrarySettings> = { value: { version: 1 } };
  #storedIndex: Stored<StoredLibraryIndex> = {
    value: { version: 1, items: [], folders: [] },
  };
  #items = new Map<string, LibraryItem>();
  #folders = new Map<string, LibraryFolder>();
  /** 串行化全部写入、软删、GC 与跨盘迁移操作，根除并发写与孤儿回收竞态 */
  #writeQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly dataDirectory: string) {
    this.#defaultLibraryDir = path.join(dataDirectory, "library");
    this.#settingsFile = path.join(dataDirectory, "library-settings.json");
    this.#activeLibraryDir = this.#defaultLibraryDir;
    this.#cas = new ImmutableCasStore(dataDirectory, { rootDir: this.#activeLibraryDir });
  }

  get activeLibraryDir(): string {
    return this.#activeLibraryDir;
  }

  get defaultLibraryDir(): string {
    return this.#defaultLibraryDir;
  }

  isUnreadable(): boolean {
    return Boolean(this.#storedIndex.unreadable || this.#storedSettings.unreadable);
  }

  async load(): Promise<void> {
    this.#storedSettings = await readStoredAsync<StoredLibrarySettings>(
      this.#settingsFile,
      { version: 1 },
      (val) => {
        if (val.version !== 1) return undefined;
        const custom =
          typeof val.customLibraryDir === "string" && val.customLibraryDir.trim()
            ? path.resolve(val.customLibraryDir.trim())
            : undefined;
        return {
          version: 1,
          ...(custom ? { customLibraryDir: custom } : {}),
        };
      },
    );

    this.#activeLibraryDir =
      this.#storedSettings.value.customLibraryDir ?? this.#defaultLibraryDir;
    this.#cas = new ImmutableCasStore(this.dataDirectory, {
      rootDir: this.#activeLibraryDir,
    });
    await mkdir(this.#activeLibraryDir, { recursive: true });
    await this.#cas.initialize();
    await this.#reloadIndexFromActiveDir();
  }

  async #reloadIndexFromActiveDir(): Promise<void> {
    const indexPath = path.join(this.#activeLibraryDir, "library.json");
    const stored = await readStoredAsync<StoredLibraryIndex>(
      indexPath,
      { version: 1, items: [], folders: [] },
      (val) => {
        if (val.version !== 1 || !Array.isArray(val.items)) return undefined;
        const folders = Array.isArray(val.folders) ? (val.folders as LibraryFolder[]) : [];
        return {
          version: 1,
          items: val.items as LibraryItem[],
          folders,
        };
      },
    );
    this.#storedIndex = stored;
    if (stored.unreadable) {
      this.#items = new Map();
      this.#folders = new Map();
      return;
    }
    this.#items = new Map(stored.value.items.map((item) => [item.id, item]));
    this.#folders = new Map(stored.value.folders.map((f) => [f.id, f]));
  }

  #runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const next = this.#writeQueue.then(task);
    this.#writeQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  #assertWritable(): void {
    refuseUnreadable(this.#storedSettings, "library-settings.json");
    refuseUnreadable(this.#storedIndex, "library.json");
  }

  async #persistIndexUnlocked(): Promise<void> {
    this.#assertWritable();
    const indexPath = path.join(this.#activeLibraryDir, "library.json");
    const nextData: StoredLibraryIndex = {
      version: 1,
      items: [...this.#items.values()].sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      ),
      folders: [...this.#folders.values()].sort((a, b) =>
        a.name.localeCompare(b.name),
      ),
    };
    await writeStoredAsync(indexPath, nextData);
    this.#storedIndex = { value: nextData };
  }

  /** 查询个人素材库条目（支持分类、关键词、标签、分组与回收站视图过滤） */
  listItems(filter?: {
    readonly kind?: LibraryItemKind | "all";
    readonly query?: string;
    readonly tag?: string;
    readonly folderId?: string;
    readonly includeDeleted?: boolean;
    readonly onlyDeleted?: boolean;
  }): readonly LibraryItem[] {
    const kw = filter?.query?.trim().toLowerCase() ?? "";
    const tagKw = filter?.tag?.trim().toLowerCase() ?? "";

    return [...this.#items.values()]
      .filter((item) => {
        if (filter?.onlyDeleted) {
          if (!item.deletedAt) return false;
        } else if (!filter?.includeDeleted && item.deletedAt) {
          return false;
        }
        if (filter?.kind && filter.kind !== "all" && item.kind !== filter.kind) {
          return false;
        }
        if (filter?.folderId && item.folderId !== filter.folderId) {
          return false;
        }
        if (tagKw && !item.tags.some((t) => t.toLowerCase() === tagKw)) {
          return false;
        }
        if (kw) {
          const hitTitle = item.title.toLowerCase().includes(kw);
          const hitTag = item.tags.some((t) => t.toLowerCase().includes(kw));
          const hitProject =
            item.provenance.sourceProjectName?.toLowerCase().includes(kw) ?? false;
          const hitPrompt =
            item.provenance.promptExcerpt?.toLowerCase().includes(kw) ?? false;
          if (!hitTitle && !hitTag && !hitProject && !hitPrompt) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getItem(itemId: string, options?: { readonly allowDeleted?: boolean }): LibraryItem | undefined {
    const found = this.#items.get(itemId);
    if (!found) return undefined;
    if (found.deletedAt && !options?.allowDeleted) return undefined;
    return found;
  }

  requireActiveItem(itemId: string): LibraryItem {
    const item = this.getItem(itemId);
    if (!item) {
      throw new LibraryNotFoundError(`个人素材库条目不存在或已移入回收站: ${itemId}`);
    }
    return item;
  }

  listFolders(): readonly LibraryFolder[] {
    return [...this.#folders.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  async createFolder(name: string): Promise<LibraryFolder> {
    return this.#runExclusive(async () => {
      this.#assertWritable();
      const cleanName = name.trim().slice(0, 48);
      if (!cleanName) {
        throw new LibraryValidationError("分组名称不能为空");
      }
      const existing = [...this.#folders.values()].find(
        (f) => f.name.toLowerCase() === cleanName.toLowerCase(),
      );
      if (existing) return existing;

      const folder: LibraryFolder = {
        id: `fld_${randomUUID().slice(0, 12)}`,
        name: cleanName,
        createdAt: new Date().toISOString(),
      };
      this.#folders.set(folder.id, folder);
      await this.#persistIndexUnlocked();
      return folder;
    });
  }

  async deleteFolder(folderId: string): Promise<void> {
    return this.#runExclusive(async () => {
      this.#assertWritable();
      this.#folders.delete(folderId);
      for (const [id, item] of this.#items.entries()) {
        if (item.folderId === folderId) {
          const { folderId: _removed, ...rest } = item;
          this.#items.set(id, rest);
        }
      }
      await this.#persistIndexUnlocked();
    });
  }

  /**
   * 原子入库或覆盖更新某条个人素材：
   * 1) 强校验 P1 kind、条目内部路径、单文件与总大小上限、以及二进制文件头魔数；
   * 2) 全部二进制内容写入独立 CAS 去重落盘；
   * 3) 更新 `library.json`（若为 `replaceItemId` 覆盖更新则 `revision + 1`）。
   */
  async createOrReplaceItem(input: CreateOrReplaceLibraryItemInput): Promise<LibraryItem> {
    return this.#runExclusive(async () => {
      this.#assertWritable();

      if (!(P1_LIBRARY_ITEM_KINDS as readonly string[]).includes(input.kind)) {
        throw new LibraryValidationError(`当前阶段暂不支持该素材类型入库: ${input.kind}`);
      }
      if (input.files.length === 0) {
        throw new LibraryValidationError("入库条目至少需要包含一个有效文件");
      }

      let totalBytes = 0;
      const seenRelPaths = new Set<string>();
      for (const f of input.files) {
        if (f.bytes.byteLength === 0 || f.bytes.byteLength > MAX_LIBRARY_SINGLE_FILE_BYTES) {
          throw new LibraryValidationError(`文件体积不合法: ${f.relativePath}`);
        }
        totalBytes += f.bytes.byteLength;
        if (totalBytes > MAX_LIBRARY_ITEM_TOTAL_BYTES) {
          throw new LibraryValidationError(
            `单条素材总大小超出上限 (${Math.round(MAX_LIBRARY_ITEM_TOTAL_BYTES / (1024 * 1024))} MiB)`,
          );
        }
        const normRel = normalizeLibraryEntryRelativePath(f.relativePath);
        if (seenRelPaths.has(normRel)) {
          throw new LibraryValidationError(`条目内存在重复的相对路径: ${normRel}`);
        }
        seenRelPaths.add(normRel);

        const magic = inspectAndValidateP1MediaBytes(f.bytes, normRel);
        if (!(ALLOWED_LIBRARY_P1_MIMES as readonly string[]).includes(magic.mimeType)) {
          throw new LibraryValidationError(`不允许的媒体 MIME: ${magic.mimeType}`);
        }
        if (
          input.kind === "audio" &&
          !(ALLOWED_LIBRARY_P1_AUDIO_MIMES as readonly string[]).includes(magic.mimeType)
        ) {
          throw new LibraryValidationError(`音频素材条目不接受非音频文件: ${normRel}`);
        }
        if (
          (input.kind === "image" || input.kind === "sprite-frames") &&
          !(ALLOWED_LIBRARY_P1_IMAGE_MIMES as readonly string[]).includes(magic.mimeType)
        ) {
          throw new LibraryValidationError(`图像/序列帧条目不接受非图像文件: ${normRel}`);
        }
      }

      const previous = input.replaceItemId
        ? this.#items.get(input.replaceItemId)
        : undefined;
      if (input.replaceItemId && !previous) {
        throw new LibraryNotFoundError(`待更新的素材条目不存在: ${input.replaceItemId}`);
      }

      const storedFiles: LibraryItemFile[] = [];
      for (const f of input.files) {
        const normRel = normalizeLibraryEntryRelativePath(f.relativePath);
        const magic = inspectAndValidateP1MediaBytes(f.bytes, normRel);
        const stored = await this.#cas.storeBytes(f.bytes);
        storedFiles.push({
          role: f.role,
          relativePath: normRel,
          sha256: stored.sha256,
          mimeType: magic.mimeType,
          sizeBytes: stored.size,
        });
      }

      let thumbSha256: string | undefined;
      if (input.thumbWebpBytes && input.thumbWebpBytes.byteLength > 0) {
        const thumbMagic = inspectAndValidateP1MediaBytes(input.thumbWebpBytes, "thumbnail");
        if (thumbMagic.mimeType !== "image/webp" && thumbMagic.mimeType !== "image/png") {
          throw new LibraryValidationError("缩略图仅允许 WebP 或 PNG 格式");
        }
        const storedThumb = await this.#cas.storeBytes(input.thumbWebpBytes);
        thumbSha256 = storedThumb.sha256;
      }

      const now = new Date().toISOString();
      const cleanTitle = input.title.trim().slice(0, 120) || previous?.title || "Untitled Asset";
      const nextTags =
        input.tags !== undefined ? normalizeTags(input.tags) : (previous?.tags ?? []);
      const nextFolderId =
        input.folderId !== undefined ? input.folderId : previous?.folderId;

      const item: LibraryItem = {
        id: previous?.id ?? randomUUID(),
        kind: input.kind,
        title: cleanTitle,
        tags: nextTags,
        ...(nextFolderId && this.#folders.has(nextFolderId) ? { folderId: nextFolderId } : {}),
        files: storedFiles,
        ...(thumbSha256 ? { thumbSha256 } : {}),
        meta: input.meta,
        provenance: input.provenance,
        revision: previous ? previous.revision + 1 : 1,
        createdAt: previous?.createdAt ?? now,
        updatedAt: now,
      };

      this.#items.set(item.id, item);
      await this.#persistIndexUnlocked();
      return item;
    });
  }

  /** 修改条目标题、标签、分组、采样模式、帧率或授权标记 */
  async patchItemMetadata(itemId: string, patch: PatchLibraryItemRequest): Promise<LibraryItem> {
    return this.#runExclusive(async () => {
      this.#assertWritable();
      const current = this.requireActiveItem(itemId);

      let nextFolderId = current.folderId;
      if (patch.folderId === null || patch.folderId === "") {
        nextFolderId = undefined;
      } else if (typeof patch.folderId === "string" && this.#folders.has(patch.folderId)) {
        nextFolderId = patch.folderId;
      }

      const { folderId: _oldFolder, ...restCurrent } = current;
      const updated: LibraryItem = {
        ...restCurrent,
        title:
          patch.title !== undefined
            ? patch.title.trim().slice(0, 120) || current.title
            : current.title,
        tags: patch.tags !== undefined ? normalizeTags(patch.tags) : current.tags,
        ...(nextFolderId ? { folderId: nextFolderId } : {}),
        meta: {
          ...current.meta,
          ...(patch.sampling !== undefined ? { sampling: patch.sampling } : {}),
          ...(patch.fps !== undefined && patch.fps > 0
            ? { fps: Math.min(60, Math.max(1, Math.round(patch.fps))) }
            : {}),
        },
        provenance: {
          ...current.provenance,
          ...(patch.license !== undefined ? { license: patch.license } : {}),
        },
        updatedAt: new Date().toISOString(),
      };
      this.#items.set(itemId, updated);
      await this.#persistIndexUnlocked();
      return updated;
    });
  }

  /** 保存前端 `<canvas>` 异步生成的缩放 WebP 缩略图缓存 */
  async saveItemThumbnail(itemId: string, thumbBytes: Uint8Array): Promise<LibraryItem> {
    return this.#runExclusive(async () => {
      this.#assertWritable();
      const current = this.requireActiveItem(itemId);
      if (thumbBytes.byteLength > 2 * 1024 * 1024) {
        throw new LibraryValidationError("缩略图大小不得超过 2 MiB");
      }
      const magic = inspectAndValidateP1MediaBytes(thumbBytes, "thumbnail");
      if (magic.mimeType !== "image/webp" && magic.mimeType !== "image/png") {
        throw new LibraryValidationError("缩略图仅支持 WebP 或 PNG");
      }
      const stored = await this.#cas.storeBytes(thumbBytes);
      const updated: LibraryItem = {
        ...current,
        thumbSha256: stored.sha256,
      };
      this.#items.set(itemId, updated);
      await this.#persistIndexUnlocked();
      return updated;
    });
  }

  /** 软删除条目（移入回收站保留 30 天）或彻底移除 */
  async deleteItem(itemId: string, options?: { readonly permanent?: boolean }): Promise<void> {
    return this.#runExclusive(async () => {
      this.#assertWritable();
      const found = this.#items.get(itemId);
      if (!found) {
        throw new LibraryNotFoundError(`找不到素材条目: ${itemId}`);
      }
      if (options?.permanent) {
        this.#items.delete(itemId);
      } else if (!found.deletedAt) {
        this.#items.set(itemId, {
          ...found,
          deletedAt: new Date().toISOString(),
        });
      }
      await this.#persistIndexUnlocked();
    });
  }

  /** 从回收站恢复软删除条目 */
  async restoreItem(itemId: string): Promise<LibraryItem> {
    return this.#runExclusive(async () => {
      this.#assertWritable();
      const found = this.#items.get(itemId);
      if (!found) {
        throw new LibraryNotFoundError(`找不到待恢复的素材条目: ${itemId}`);
      }
      const { deletedAt: _removed, ...restored } = found;
      const nextItem: LibraryItem = {
        ...restored,
        updatedAt: new Date().toISOString(),
      };
      this.#items.set(itemId, nextItem);
      await this.#persistIndexUnlocked();
      return nextItem;
    });
  }

  /**
   * 按 SHA-256 读取受保护的素材库 CAS 对象并附带精确 MIME：
   * 仅当该 SHA-256 被当前库中至少一条（含回收站内）条目或缩略图引用时才允许读取。
   */
  async readReferencedBlob(
    sha256: string,
  ): Promise<{ readonly bytes: Buffer; readonly mimeType: string }> {
    if (!/^[a-f0-9]{64}$/u.test(sha256)) {
      throw new LibraryNotFoundError("无效的素材哈希标识");
    }
    let matchedMime: string | undefined;
    for (const item of this.#items.values()) {
      if (item.thumbSha256 === sha256) {
        matchedMime = "image/webp";
      }
      for (const f of item.files) {
        if (f.sha256 === sha256) {
          matchedMime = f.mimeType;
          break;
        }
      }
      if (matchedMime) break;
    }
    if (!matchedMime || !this.#cas.hasBlob(sha256)) {
      throw new LibraryNotFoundError(`素材二进制对象不存在或已清理: ${sha256}`);
    }
    const bytes = await this.#cas.readBytes(sha256);
    if (!matchedMime || matchedMime === "image/webp") {
      // 对缩略图再通过魔数确认真实 MIME（兼容 PNG 回退）
      try {
        matchedMime = inspectAndValidateP1MediaBytes(bytes, "blob").mimeType;
      } catch {
        // 保持已记录的 MIME
      }
    }
    return { bytes, mimeType: matchedMime };
  }

  /**
   * 引用计数垃圾回收（与写入互斥执行）：
   * 1) 清理超过保留期（默认 30 天）的过期软删除条目；
   * 2) 收集全部活跃条目 + 未过期回收站条目的文件与缩略图 SHA-256，仅移除零引用孤儿 blob！
   */
  async runGarbageCollection(options?: {
    readonly nowMs?: number;
    readonly retentionMs?: number;
  }): Promise<{
    readonly purgedTrashItems: number;
    readonly deletedOrphanBlobs: number;
    readonly reclaimedBytes: number;
  }> {
    return this.#runExclusive(async () => {
      this.#assertWritable();
      const nowMs = options?.nowMs ?? Date.now();
      const retentionMs = options?.retentionMs ?? LIBRARY_TRASH_RETENTION_MS;

      let purgedTrashItems = 0;
      for (const [id, item] of this.#items.entries()) {
        if (!item.deletedAt) continue;
        const deletedMs = Date.parse(item.deletedAt);
        if (Number.isFinite(deletedMs) && nowMs - deletedMs >= retentionMs) {
          this.#items.delete(id);
          purgedTrashItems += 1;
        }
      }
      if (purgedTrashItems > 0) {
        await this.#persistIndexUnlocked();
      }

      // 关键防误删红线：所有活跃条目与仍在保留期内的软删除条目都必须计入引用集合
      const referenced = new Set<string>();
      for (const item of this.#items.values()) {
        if (item.thumbSha256) referenced.add(item.thumbSha256);
        for (const f of item.files) {
          referenced.add(f.sha256);
        }
      }

      const allBlobs = await this.#cas.listAllBlobs();
      let deletedOrphanBlobs = 0;
      let reclaimedBytes = 0;
      for (const blob of allBlobs) {
        if (!referenced.has(blob.sha256)) {
          const removed = await this.#cas.deleteBlob(blob.sha256);
          if (removed) {
            deletedOrphanBlobs += 1;
            reclaimedBytes += blob.sizeBytes;
          }
        }
      }

      return { purgedTrashItems, deletedOrphanBlobs, reclaimedBytes };
    });
  }

  /** 获取当前存储目录、只读保护状态与去重后磁盘占用统计 */
  async getStorageStatus(): Promise<LibraryStorageStatus> {
    const allBlobs = await this.#cas.listAllBlobs();
    let totalBlobBytes = 0;
    for (const b of allBlobs) {
      totalBlobBytes += b.sizeBytes;
    }
    let activeItemCount = 0;
    let trashedItemCount = 0;
    for (const item of this.#items.values()) {
      if (item.deletedAt) trashedItemCount += 1;
      else activeItemCount += 1;
    }
    return {
      libraryDir: this.#activeLibraryDir,
      defaultLibraryDir: this.#defaultLibraryDir,
      isCustomDir:
        path.resolve(this.#activeLibraryDir) !== path.resolve(this.#defaultLibraryDir),
      unreadable: this.isUnreadable(),
      activeItemCount,
      trashedItemCount,
      totalBlobBytes,
      uniqueBlobCount: allBlobs.length,
      folders: this.listFolders(),
    };
  }

  /**
   * 跨盘安全迁移个人素材库根目录（传 null 或空字符串可迁回默认 `<dataDir>/library`）：
   * 采用「写锁冻结 -> 目标初始化与全量 CAS 对象拷贝校验 -> 索引落盘 -> 原子切换配置指针 -> 清理旧目录」事务，
   * 彻底规避 Windows 跨盘符 `fs.rename` 触发 `EXDEV` 失败或半截迁移丢数据隐患。
   */
  async relocateLibraryDir(targetDirInput: string | null): Promise<LibraryStorageStatus> {
    return this.#runExclusive(async () => {
      this.#assertWritable();
      const trimmed = targetDirInput?.trim() ?? "";
      const nextDir = trimmed ? path.resolve(trimmed) : this.#defaultLibraryDir;
      const oldDir = path.resolve(this.#activeLibraryDir);

      if (nextDir === oldDir) {
        return this.getStorageStatus();
      }
      if (
        nextDir.startsWith(`${oldDir}${path.sep}`) ||
        oldDir.startsWith(`${nextDir}${path.sep}`)
      ) {
        throw new LibraryValidationError("新旧素材库目录不能互为父子嵌套目录");
      }

      if (existsSync(nextDir)) {
        const entries = await readdir(nextDir);
        const nonEmptyUnexpected = entries.some(
          (name) => name !== "library.json" && name !== "blobs" && name !== "_staging",
        );
        if (nonEmptyUnexpected) {
          throw new LibraryValidationError(
            "目标文件夹包含其他无关文件，请选择一个空文件夹专门存放个人素材库",
          );
        }
      }

      await mkdir(nextDir, { recursive: true });
      const nextCas = new ImmutableCasStore(this.dataDirectory, { rootDir: nextDir });
      await nextCas.initialize();

      // 1. 将当前 CAS 中所有对象完整复制到新目录 CAS（自动按 SHA-256 校验落盘）
      const allBlobs = await this.#cas.listAllBlobs();
      for (const b of allBlobs) {
        const bytes = await this.#cas.readBytes(b.sha256);
        const copied = await nextCas.storeBytes(bytes);
        if (copied.sha256 !== b.sha256) {
          throw new Error(`迁移校验失败：对象哈希不一致 (${b.sha256})`);
        }
      }

      // 2. 在新目录写入完整索引
      const nextIndexData: StoredLibraryIndex = {
        version: 1,
        items: [...this.#items.values()],
        folders: [...this.#folders.values()],
      };
      await writeStoredAsync(path.join(nextDir, "library.json"), nextIndexData);

      // 3. 原子更新 settings 指针并切换内存活跃实例
      const isDefault = path.resolve(nextDir) === path.resolve(this.#defaultLibraryDir);
      const nextSettings: StoredLibrarySettings = {
        version: 1,
        ...(!isDefault ? { customLibraryDir: nextDir } : {}),
      };
      await writeStoredAsync(this.#settingsFile, nextSettings);
      this.#storedSettings = { value: nextSettings };
      this.#activeLibraryDir = nextDir;
      this.#cas = nextCas;
      await this.#reloadIndexFromActiveDir();

      // 4. 最佳努力清理旧目录（不影响新目录已生效的数据）
      await rm(oldDir, { recursive: true, force: true }).catch(() => undefined);

      return this.getStorageStatus();
    });
  }
}
