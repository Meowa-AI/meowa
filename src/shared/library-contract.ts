// 跨项目个人素材库（Personal Asset Library）前后端与 MCP 共享契约
// 遵循本地优先（Local-First）、项目自包含（复制投放 + 来源追踪 + 显式更新）与零外部路径引用设计

import type { CanonicalCanvasBoard } from "./canvas-contract.js";
import type { AssetLinkRecord } from "./cloud-v2-contract.js";
import type { UndoDirtyHazard } from "./contracts.js";

/** P1 媒体素材库已启用支持的类型（后续 P2/P3 可平滑扩展复合与文档类型） */
export const P1_LIBRARY_ITEM_KINDS = ["image", "sprite-frames", "audio"] as const;
export type P1LibraryItemKind = (typeof P1_LIBRARY_ITEM_KINDS)[number];

/** 完整个人素材库条目类型枚举（含 P2/P3 预留扩展枚举位） */
export type LibraryItemKind =
  | P1LibraryItemKind
  | "spine"
  | "layered-source"
  | "document"
  | "table"
  | "godot-scene"
  | "snippet";

/** 条目内部单文件角色标识 */
export type LibraryFileRole =
  | "primary"
  | "frame"
  | "thumb"
  | "atlas"
  | "skeleton"
  | "layer"
  | "manifest";

/** 素材采样渲染偏好 */
export type LibrarySamplingMode = "nearest" | "linear";

/** 素材来源渠道 */
export type LibraryProvenanceOrigin = "generated" | "project" | "cloud" | "file-import";

/** 素材授权分类标签 */
export type LibraryLicenseKind = "own" | "cc0" | "cc-by" | "commercial" | "unknown";

/** P1 允许入库的媒体 MIME 白名单 */
export const ALLOWED_LIBRARY_P1_IMAGE_MIMES = [
  "image/png",
  "image/webp",
  "image/gif",
  "image/jpeg",
] as const;

export const ALLOWED_LIBRARY_P1_AUDIO_MIMES = [
  "audio/wav",
  "audio/ogg",
  "audio/mpeg",
] as const;

export const ALLOWED_LIBRARY_P1_MIMES = [
  ...ALLOWED_LIBRARY_P1_IMAGE_MIMES,
  ...ALLOWED_LIBRARY_P1_AUDIO_MIMES,
] as const;

export type AllowedLibraryP1Mime = (typeof ALLOWED_LIBRARY_P1_MIMES)[number];

/** 画布拖拽投放载荷 MIME 标识 */
export const LIBRARY_DRAG_DATA_MIME = "application/x-meowa-library-item";

/** 单文件最大字节上限（64 MiB）与单条目总大小上限（128 MiB） */
export const MAX_LIBRARY_SINGLE_FILE_BYTES = 64 * 1024 * 1024;
export const MAX_LIBRARY_ITEM_TOTAL_BYTES = 128 * 1024 * 1024;
/** 软删除默认保留时长（30 天） */
export const LIBRARY_TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** 个人素材库条目内的单个内容寻址文件记录 */
export interface LibraryItemFile {
  readonly role: LibraryFileRole;
  /** 条目内部相对路径（强制 POSIX 正斜杠，严禁 `..` 与绝对路径） */
  readonly relativePath: string;
  readonly sha256: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}

/** 媒体特征元数据 */
export interface LibraryItemMeta {
  readonly width?: number;
  readonly height?: number;
  readonly frameCount?: number;
  readonly frameColumns?: number;
  readonly frameRows?: number;
  readonly fps?: number;
  readonly durationSeconds?: number;
  readonly sampling?: LibrarySamplingMode;
}

/** 来源与合规授权溯源信息（严禁保存本机绝对路径以免随工程外泄） */
export interface LibraryItemProvenance {
  readonly origin: LibraryProvenanceOrigin;
  /** 仅保存来源项目显示名，不存磁盘绝对路径 */
  readonly sourceProjectName?: string;
  readonly cloudAssetId?: string;
  readonly cloudProjectId?: string;
  readonly promptExcerpt?: string;
  readonly license?: LibraryLicenseKind;
}

/** 个人素材库单条资产完整模型 */
export interface LibraryItem {
  readonly id: string;
  readonly kind: LibraryItemKind;
  readonly title: string;
  readonly tags: readonly string[];
  readonly folderId?: string;
  readonly files: readonly LibraryItemFile[];
  /** 可选前端缩放 WebP 缩略图 CAS SHA-256（缺省时图像类条目直接回退读取 primary sha256） */
  readonly thumbSha256?: string;
  readonly meta: LibraryItemMeta;
  readonly provenance: LibraryItemProvenance;
  /** 每次替换文件内容时单调递增（初始为 1） */
  readonly revision: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** 软删除时间戳（存在时处于回收站，30 天内可恢复且其关联 blob 受 GC 保护） */
  readonly deletedAt?: string;
}

/** 用户自建素材分组目录 */
export interface LibraryFolder {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
}

/** 个人素材库全局存储状态与容量统计 */
export interface LibraryStorageStatus {
  readonly libraryDir: string;
  readonly defaultLibraryDir: string;
  readonly isCustomDir: boolean;
  readonly unreadable: boolean;
  readonly activeItemCount: number;
  readonly trashedItemCount: number;
  readonly totalBlobBytes: number;
  readonly uniqueBlobCount: number;
  readonly folders: readonly LibraryFolder[];
}

/** 上传二进制文件入库请求中的单文件载体（Base64 编码） */
export interface LibraryUploadFilePayload {
  readonly filename: string;
  readonly mimeType?: string;
  readonly bytesBase64: string;
  readonly role?: "primary" | "frame";
}

/** 通过本机文件选择或拖拽上传入库的请求体 */
export interface IngestUploadedFilesRequest {
  readonly files: readonly LibraryUploadFilePayload[];
  readonly kind?: P1LibraryItemKind;
  readonly title?: string;
  readonly tags?: readonly string[];
  readonly folderId?: string;
  readonly sampling?: LibrarySamplingMode;
  readonly fps?: number;
  readonly frameColumns?: number;
  readonly frameRows?: number;
  readonly durationSeconds?: number;
  readonly width?: number;
  readonly height?: number;
  readonly thumbWebpBase64?: string;
  readonly license?: LibraryLicenseKind;
  /** 若传入 replaceItemId，则作为该既有条目的新版本覆盖（revision + 1） */
  readonly replaceItemId?: string;
}

/** 从工程工作区相对路径只读收藏到个人素材库请求体 */
export interface IngestFromWorkspaceRequest {
  readonly projectId: string;
  readonly relativePaths: readonly string[];
  readonly kind?: P1LibraryItemKind;
  readonly title?: string;
  readonly tags?: readonly string[];
  readonly folderId?: string;
  readonly sampling?: LibrarySamplingMode;
  readonly fps?: number;
  readonly replaceItemId?: string;
}

/** 从项目无限画布节点收藏到个人素材库请求体 */
export interface IngestFromCanvasElementRequest {
  readonly projectId: string;
  readonly boardId?: string;
  readonly elementId: string;
  readonly title?: string;
  readonly tags?: readonly string[];
  readonly folderId?: string;
}

/** 从跨项目云端资产库条目收藏到本地个人素材库请求体 */
export interface IngestFromCloudItemRequest {
  readonly cloudProjectId: string;
  readonly elementId: string;
  readonly title?: string;
  readonly tags?: readonly string[];
  readonly folderId?: string;
}

/** 修改素材元数据请求体 */
export interface PatchLibraryItemRequest {
  readonly title?: string;
  readonly tags?: readonly string[];
  readonly folderId?: string | null;
  readonly sampling?: LibrarySamplingMode;
  readonly fps?: number;
  readonly license?: LibraryLicenseKind;
}

/** 将个人素材库条目物化投放到目标游戏工程的请求体 */
export interface MaterializeLibraryItemRequest {
  readonly itemId: string;
  /** 可选自定义投放子目录（默认图像/序列帧入 assets/sprites，音频入 assets/audio） */
  readonly targetSubdir?: string;
  /** 是否同时在目标画布板上创建对应节点 */
  readonly placeOnBoard?: boolean;
  readonly boardId?: string;
  readonly worldX?: number;
  readonly worldY?: number;
}

/** 物化投放结果 */
export interface MaterializeLibraryItemResponse {
  readonly ok: true;
  readonly item: LibraryItem;
  /** 主产物工程内相对路径（供画布节点绑定与 Agent 代码直接引用） */
  readonly primaryRelativePath: string;
  /** 本次实际写入或复用的全部相对路径（含序列帧目录或 Godot .tres） */
  readonly materializedPaths: readonly string[];
  /** 是否命中项目内既有同 SHA-256 文件而零拷贝复用 */
  readonly deduplicated: boolean;
  readonly linkRecords: readonly AssetLinkRecord[];
  readonly board?: CanonicalCanvasBoard;
  readonly addedElementId?: string;
}

/** 项目内已投放资产与个人素材库最新版本对比出的可更新项 */
export interface ProjectLibraryUpdateCandidate {
  readonly workspaceRelativePath: string;
  readonly libraryItemId: string;
  readonly itemTitle: string;
  readonly itemKind: LibraryItemKind;
  readonly linkedRevision: number;
  readonly latestRevision: number;
  readonly linkedSha256: string;
  readonly currentDiskSha256: string | null;
  readonly latestPrimarySha256: string;
  /** 当前磁盘文件是否已被用户或工坊在本地二次修改过 */
  readonly locallyModified: boolean;
}

/** 显式拉取个人素材库新版本覆盖工程文件的请求体 */
export interface ApplyProjectLibraryUpdateRequest {
  readonly workspaceRelativePath: string;
  readonly libraryItemId: string;
  /** 当目标文件存在本地修改或外部画布/Godot 脏草稿时，需用户显式二次确认才允许覆盖 */
  readonly forceOverwrite?: boolean;
}

/** 显式拉取更新响应（可能因脏状态协商返回确认拦截） */
export type ApplyProjectLibraryUpdateResponse =
  | {
      readonly status: "applied";
      readonly updatedPaths: readonly string[];
      readonly newRevision: number;
    }
  | {
      readonly status: "dirty_conflict";
      readonly locallyModified: boolean;
      readonly hazards: readonly UndoDirtyHazard[];
    };

/** 画布拖拽传递的轻量载荷 */
export interface LibraryCanvasDragPayload {
  readonly itemId: string;
  readonly kind: LibraryItemKind;
  readonly title: string;
}
