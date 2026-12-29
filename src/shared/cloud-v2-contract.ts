// Meowa 云端 V2 异步管线、桌面 PKCE 授权、多源底图路由与社区独立沙箱域名协议契约
// 对齐 meowart-server 真实 /api/v2/* 路由，强制执行 Content-Type 下载白名单与可注册域名隔离

/** 默认 Meowa 云端 API 服务地址（可通过环境变量 MEOWA_CLOUD_BASE_URL 或设置中心覆盖为本地开发 meowart-server） */
export const DEFAULT_MEOWA_CLOUD_BASE_URL = "https://api.meowa.ai";

/** 桌面端向 meowart-server 申请的最小权限受限凭证范围（含独立显式的 projects:delete，严禁调用 /api/auth/api-keys 派生新 Key） */
export const DESKTOP_TOKEN_SCOPES = [
  "account:credits:read",
  "projects:read",
  "projects:sync",
  "projects:delete",
  "v2:assets:write",
  "v2:jobs:run",
  "v2:media:read",
  "game-designer:run",
] as const;

export const DESKTOP_DELETE_PROJECT_SCOPE = "projects:delete" as const;

export type DesktopTokenScope = (typeof DESKTOP_TOKEN_SCOPES)[number];

/** RFC 8252 本地回环 + PKCE (S256) 桌面登录握手参数 */
export interface DesktopPkceAuthorizeParams {
  readonly loopbackRedirectUri: string;
  readonly state: string;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: "S256";
  readonly deviceName: string;
  readonly scopes: readonly DesktopTokenScope[];
}

/** POST /api/auth/desktop/token 授权码兑换响应 */
export interface DesktopTokenExchangeResponse {
  readonly accessToken: string;
  readonly keyPrefix: string;
  readonly userId: number;
  readonly email: string;
  readonly scopes: readonly DesktopTokenScope[];
  readonly expiresAt: string | null;
}

/** 桌面端 Meowa 云账号与积分连接状态摘要 */
export interface MeowaCloudAccountStatus {
  readonly connected: boolean;
  readonly authMode: "pkce" | "api-key" | null;
  readonly cloudBaseUrl: string;
  readonly userId?: number;
  readonly email?: string;
  readonly keyPrefix?: string;
  readonly credits?: number;
  readonly scopes?: readonly DesktopTokenScope[];
  readonly pendingPkceAuthorizeUrl?: string;
  readonly lastCheckedAt?: string;
  readonly lastError?: string;
}

/** 多源底图生成渠道标识（遵循供应商名称对外隐藏规范：仅暴露 Meowa Cloud / Gemini Nano Banana / GPT Image2 / Codex 订阅） */
export type BaseImageSourceKind =
  | "auto"
  | "meowa-cloud"
  | "byok-gemini"
  | "byok-openai"
  | "codex-subscription"
  | "antigravity-cli";

/** V2 资产加工与专业创作任务工序枚举（全面对齐 meowart-server /api/v2/* 线上已放行端点） */
export type MeowaV2WorkflowKind =
  | "image-generate"
  | "pixel-template"
  | "pixel-general"
  | "pixel-asset-pack"
  | "pixelate"
  | "pixel-exact-generate"
  | "hd-template"
  | "image-edit"
  | "image-layer-split"
  | "character-multi-view"
  | "asset-clone"
  | "remove-background"
  | "normal-map"
  | "seamless-loop"
  | "ui-generate"
  | "map-tileset"
  | "map-texture"
  | "map-isometric"
  | "map-hd-isometric"
  | "image-expand"
  | "animate-v1"
  | "spine-template"
  | "spine-reskin"
  | "sfx-generate"
  | "music-generate"
  | "tts-generate";

/** 云端 V2 模板目录项（供像素 / 高清 / Spine 模板选择器展示与快捷应用） */
export interface V2TemplateCatalogItem {
  readonly id: string;
  readonly name: string;
  readonly category?: string;
  readonly labels?: readonly string[];
  readonly workflowId?: string;
  readonly outputSize?: string;
  readonly previewUrl?: string;
  readonly stagePreviewUrl?: string;
  readonly directionImageUrls?: Readonly<Record<string, string>>;
  readonly directions?: readonly string[];
  readonly defaultDirection?: string;
  readonly bodyProportion?: "two_head" | "four_head";
  readonly description?: string;
  readonly renderingMode?: "pixelated" | "smooth";
  readonly width?: number;
  readonly height?: number;
  readonly defaultCredits?: number;
}

/** 云端 V2 实时积分报价结果（对齐 POST /api/v2/pricing/estimate） */
export interface V2PricingEstimateResult {
  readonly operation: string;
  readonly estimatedCredits?: number;
  readonly minCredits?: number;
  readonly maxCredits?: number;
  readonly settlement?: string;
}

/** meowart-server 真实 V2 公共 API 端点常量表（严禁拼写未登记路径以免触发后端 PROBE_SHIELD 404 封禁） */
export const MEOWA_V2_ENDPOINTS = {
  desktopAuthorize: "/api/auth/desktop/authorize",
  desktopTokenExchange: "/api/auth/desktop/token",
  desktopRevoke: "/api/auth/desktop/revoke",
  /** 对齐后端 deps.py 对桌面凭证真实放行的身份探针路由（/api/auth/me 仅供网页 Cookie Session 使用） */
  accountMe: "/api/v2/account/me",
  accountCredits: "/api/v2/account/credits",
  pricingEstimate: "/api/v2/pricing/estimate",
  gameDesignerActiveRun: "/api/v2/game-designer/active-run",
  projectsList: "/api/projects",
  projectsSyncManifest: "/api/projects/sync-manifest",
  projectDetail: (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}`,
  projectCanvas: (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/canvas`,
  projectCanvasElements: (projectId: string) =>
    `/api/projects/${encodeURIComponent(projectId)}/canvas/elements`,
  projectCanvasOutputsMaterialize: (projectId: string) =>
    `/api/projects/${encodeURIComponent(projectId)}/canvas/outputs/materialize`,
  projectCanvasOutputsRestore: (projectId: string) =>
    `/api/projects/${encodeURIComponent(projectId)}/canvas/outputs/restore`,
  projectCanvasOps: (projectId: string) =>
    `/api/projects/${encodeURIComponent(projectId)}/canvas/ops`,
  projectCanvasChanges: (projectId: string) =>
    `/api/projects/${encodeURIComponent(projectId)}/canvas/changes`,
  projectCanvasStream: (projectId: string) =>
    `/api/projects/${encodeURIComponent(projectId)}/canvas/stream`,
  projectThreads: (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/threads`,
  projectThreadMessages: (projectId: string, threadId: string) =>
    `/api/projects/${encodeURIComponent(projectId)}/threads/${encodeURIComponent(threadId)}/messages`,
  /** 画布小美 Agent（asset_creator）消息、事件与取消端点 */
  projectThreadAgentMessages: (projectId: string, threadId: string) =>
    `/api/projects/${encodeURIComponent(projectId)}/threads/${encodeURIComponent(threadId)}/agent/messages`,
  projectThreadAgentEvents: (projectId: string, threadId: string) =>
    `/api/projects/${encodeURIComponent(projectId)}/threads/${encodeURIComponent(threadId)}/agent/events`,
  projectThreadAgentCancel: (projectId: string, threadId: string) =>
    `/api/projects/${encodeURIComponent(projectId)}/threads/${encodeURIComponent(threadId)}/agent/cancel`,
  projectThreadAgentStream: (projectId: string, threadId: string) =>
    `/api/projects/${encodeURIComponent(projectId)}/threads/${encodeURIComponent(threadId)}/agent/stream`,
  /** 单项目多画布（Game 1:N Project Canvas）端点 */
  gamesByCanvas: (canvasId: string) => `/api/games/by-canvas/${encodeURIComponent(canvasId)}`,
  gameCanvases: (gameId: string) => `/api/games/${encodeURIComponent(gameId)}/canvases`,
  gameCanvas: (gameId: string, canvasId: string) =>
    `/api/games/${encodeURIComponent(gameId)}/canvases/${encodeURIComponent(canvasId)}`,
  gameCanvasOrder: (gameId: string) => `/api/games/${encodeURIComponent(gameId)}/canvases/order`,
  v2Games: "/api/v2/games",
  v2GameDetail: (gameId: string) => `/api/v2/games/${encodeURIComponent(gameId)}`,
  v2GameCanvases: (gameId: string) => `/api/v2/games/${encodeURIComponent(gameId)}/canvases`,
  v2GameCanvas: (gameId: string, canvasId: string) =>
    `/api/v2/games/${encodeURIComponent(gameId)}/canvases/${encodeURIComponent(canvasId)}`,
  v2GameCanvasOrder: (gameId: string) =>
    `/api/v2/games/${encodeURIComponent(gameId)}/canvases/order`,
  projectTasks: (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/tasks`,
  projectAssets: (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/assets`,
  /** 现有永久保留画布媒体上传接口（落 ProjectMediaAsset，返回 asset_* 与 /download /thumbnail） */
  uploadProjectAsset: "/api/project-assets",
  /** 画布媒体按 (user_id, project_id, sha256) 批量秒传去重接口 */
  checkAssetSha256: "/api/project-assets/check-sha256",
  /** 现有 V2 非画布输入文件上传接口（落 ProjectFileAsset，返回 pfile_* 供 /api/v2/* 异步工作流直接使用） */
  uploadInputAsset: "/api/v2/assets",
  createAssetFromOutput: "/api/v2/assets/from-output",
  queryInputAsset: (assetId: string) => `/api/v2/assets/${encodeURIComponent(assetId)}`,
  generateImage: "/api/v2/general-image/generate",
  pixelTemplates: "/api/v2/pixel/templates",
  pixelTemplateGenerate: "/api/v2/pixel/template-generate",
  pixelGeneralGenerate: "/api/v2/pixel/general-generate",
  pixelAssetPack: "/api/v2/pixel/asset-pack",
  pixelate: "/api/v2/pixel/pixelate",
  pixelExactSize: "/api/v2/pixel/exact-size-generate",
  hdTemplates: "/api/v2/hd/templates",
  hdTemplateGenerate: "/api/v2/hd/template-generate",
  imageEdit: "/api/v2/tools/image-edit",
  imageLayerSplit: "/api/v2/tools/image-layer-split",
  characterMultiView: "/api/v2/tools/character-multi-view",
  assetClone: "/api/v2/tools/asset-clone",
  removeBackground: "/api/v2/tools/remove-background",
  normalMap: "/api/v2/tools/normal-map",
  seamlessLoop: "/api/v2/tools/image-seamless-loop",
  uiGenerate: "/api/v2/ui/generate",
  mapTileset: "/api/v2/maps/flat-tileset",
  mapTexture: "/api/v2/maps/flat-texture",
  mapPixelIsometric: "/api/v2/maps/pixel-isometric",
  mapHdIsometric: "/api/v2/maps/hd-isometric",
  imageExpand: "/api/v2/maps/image-expand",
  animateV1: "/api/v2/animations/v1/generate",
  spineTemplates: "/api/v2/spine/templates",
  spineTemplateGenerate: "/api/v2/spine/template-generate",
  spineFullReskin: "/api/v2/spine/full-reskin",
  generateSfx: "/api/v2/sfx/generate",
  generateMusic: "/api/v2/music/generate",
  generateTts: "/api/v2/tts/generate",
  jobDetail: (jobId: string) => `/api/v2/jobs/${encodeURIComponent(jobId)}`,
  jobWait: (jobId: string) => `/api/v2/jobs/${encodeURIComponent(jobId)}/wait`,
  mediaAccessSign: "/api/v2/media/access",
  mediaAccessBatch: "/api/v2/media/access/batch",
} as const;

/** 网页版云画布项目的本地优先索引摘要（供首页「网页版画布」专区与 Agent 列表工具共用） */
export interface CloudCanvasProjectSummary {
  readonly id: string;
  /** 所属单项目多画布 Game 容器 ID（sync-manifest 返回） */
  readonly gameId?: string | null;
  /** 该画布在多画布标签栏中的独立标题 */
  readonly canvasTitle?: string | null;
  /** 该画布在所属 Game 中的标签排序序号 */
  readonly canvasSortOrder?: number;
  readonly title: string;
  readonly canvasRevision: number;
  readonly lastModified: number;
  readonly lastCanvasModifiedAt?: number | null;
  readonly coverAssetId?: string | null;
  readonly coverThumbUrl?: string | null;
  /** 本地 CAS 已缓存的封面哈希（命中时 0ms 直读，无需网络请求） */
  readonly localCoverCasSha256?: string;
  readonly previewKind: "image" | "empty" | "game-designer" | "sound" | "error";
  readonly hasGameDesignerThread: boolean;
  readonly readOnly: boolean;
  /** 用户在云项目中的角色（对齐 sync-manifest 补齐字段） */
  readonly accessRole?: "owner" | "editor" | "viewer" | "developer";
  /** 项目标题来源（default / manual / ai） */
  readonly projectTitleSource?: "default" | "manual" | "ai";
  /** 云端置顶时间戳（毫秒） */
  readonly pinnedAt?: number | null;
  /** 云端当前活跃会话线程 ID */
  readonly activeThreadId?: string | null;
  /** 云端最后一条消息时间戳（毫秒） */
  readonly lastMessageAt?: number | null;
  /** 封面缩略图采样模式（pixelated 时前端强制使用邻近采样） */
  readonly coverRenderingMode?: "pixelated" | "smooth";
  /** 若该网页画布已在本地拥有关联工作区，记录本地 projectId 以支持秒开 */
  readonly boundLocalProjectId?: string;
  /** 本地缓存的节点分类计数摘要（已同步过一次画布后自动填充） */
  readonly elementCounts?: {
    readonly total: number;
    readonly images: number;
    readonly animations: number;
    readonly audio: number;
    readonly spine: number;
    readonly characters: number;
    readonly uiAndMaps: number;
  };
}

/** 云端单项目多画布中的单个画布摘要（对应 meowart-server GameCanvas） */
export interface CloudGameCanvasSummary {
  readonly id: string;
  readonly title: string | null;
  readonly lastModified: number;
}

/** 云端单项目多画布详情（对应 meowart-server GameDetail） */
export interface CloudGameDetail {
  readonly id: string;
  readonly title: string;
  readonly projectTitleSource?: "default" | "manual" | "ai";
  readonly accessRole: "owner" | "editor" | "viewer" | "developer";
  readonly readOnly: boolean;
  readonly canvases: readonly CloudGameCanvasSummary[];
}

/** 云项目创作会话线程轻量摘要（供双轨会话「云画布记录」只读展示） */
export interface CloudCreativeThreadSummary {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly kind: string;
  readonly archived: boolean;
  readonly lastMessageAt?: number | null;
}

/** 云项目创作记录消息中的单个媒体或文本片段 */
export interface CloudCreativeMessagePartView {
  readonly type: "text" | "image" | "audio" | "video" | "other";
  readonly text?: string;
  readonly mediaUrl?: string;
  readonly thumbUrl?: string;
  readonly assetId?: string;
  readonly jobId?: string;
  readonly jobOutputKey?: string;
  readonly localCasSha256?: string;
  readonly renderingMode?: "pixelated" | "smooth";
  readonly mimeType?: string;
}

/** 云项目单条创作对话消息只读视图 */
export interface CloudCreativeMessageView {
  readonly id: string;
  readonly threadId: string;
  readonly role: "user" | "model";
  readonly status: string;
  readonly serverSeq: number;
  readonly createdAt: number;
  readonly jobId?: string | null;
  readonly replyToMessageId?: string | null;
  readonly parts: readonly CloudCreativeMessagePartView[];
}

/** 主画布 V2 生图写云端聊天与闭合账本的七步可恢复状态机阶段 */
export type CanvasV2OperationStage =
  | "planned"
  | "inputs_ready"
  | "message_posted"
  | "submitted"
  | "terminal"
  | "cached"
  | "materialized"
  | "deleted"
  | "failed";

/** 持久化在本地以支持崩溃/强杀重启后断点续跑的主画布 V2 任务状态记录 */
export interface CanvasV2OperationRecord {
  readonly operationId: string;
  readonly localProjectId: string;
  readonly boardId: string;
  readonly cloudOrigin: string;
  readonly accountId: string;
  readonly cloudProjectId: string;
  readonly threadId: string;
  readonly workflow: MeowaV2WorkflowKind;
  readonly promptText: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly localInputPath?: string;
  /** 本次任务引用的画布图片节点 ID（按顺序解析并转为云端输入资产） */
  readonly referenceElementIds?: readonly string[];
  readonly inputAssetId?: string;
  readonly inputAssetIds?: readonly string[];
  readonly requestMessageId?: string;
  readonly jobId?: string;
  readonly targetElementId: string;
  readonly stage: CanvasV2OperationStage;
  readonly outputs?: ReadonlyArray<{
    readonly outputKey: string;
    readonly mediaType: MeowaV2JobOutputProjection["mediaType"];
    readonly mimeType: string;
    readonly renderingMode: "pixelated" | "smooth";
    readonly assetId?: string;
    readonly downloadPath: string;
    readonly localCasSha256?: string;
    readonly workspaceRelativePath?: string;
    readonly elementId: string;
  }>;
  readonly errorMessage?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** 跨项目云资产库单条资产聚合视图（供左侧栏「资产库」页面与 Agent 搜索共用） */
export interface CloudAssetLibraryItem {
  readonly id: string;
  readonly cloudProjectId: string;
  readonly cloudProjectTitle: string;
  readonly elementId: string;
  readonly category: "image" | "animation" | "audio" | "spine" | "character" | "ui-map";
  readonly nodeType: string;
  readonly title: string;
  readonly mimeType: string;
  readonly width?: number;
  readonly height?: number;
  readonly frameCount?: number;
  readonly durationSeconds?: number;
  readonly sampling?: "nearest" | "linear";
  readonly promptExcerpt?: string;
  readonly groupTitle?: string;
  readonly localCasSha256?: string;
  readonly cloudMediaUrl?: string;
  readonly cloudThumbUrl?: string;
  readonly updatedAtMs: number;
}

/** V2 异步任务状态枚举 */
export type MeowaV2JobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

/** 服务端经安全白名单脱敏后的单个最终产物投影项 */
export interface MeowaV2JobOutputProjection {
  readonly outputKey: string;
  readonly role: "primary" | "spritesheet" | "archive" | "preview";
  readonly mediaType: "image" | "audio" | "video" | "spine" | "ui-package";
  readonly mimeType: string;
  readonly renderingMode?: "pixelated" | "smooth";
  readonly assetId?: string;
  readonly downloadPath: string;
}

/** GET /api/v2/jobs/{id} 或 /wait 的标准响应载荷 */
export interface MeowaV2JobView {
  readonly jobId: string;
  readonly status: MeowaV2JobStatus;
  readonly progressPercent?: number;
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly outputs: readonly MeowaV2JobOutputProjection[];
}

/** 连接云端 V2 资产、个人素材库与本地游戏工程文件的双向内容寻址记录 */
export interface AssetLinkRecord {
  readonly sha256: string;
  readonly cloudAssetId?: string;
  readonly workspaceRelativePath: string;
  readonly mimeType: string;
  readonly renderingMode: "pixelated" | "smooth";
  readonly jobId?: string;
  /** 若由个人素材库投放，记录来源条目 ID 与投放时的版本号以支持去重和显式更新检测 */
  readonly libraryItemId?: string;
  readonly libraryRevision?: number;
}

/** 持久化在本地以支持重启后自动恢复轮询的 V2 异步任务记录 */
export interface TrackedV2JobRecord {
  readonly jobId: string;
  readonly projectId: string;
  readonly workspacePath: string;
  readonly workflow: MeowaV2WorkflowKind;
  readonly targetSubdir: string;
  readonly baseFilename: string;
  readonly status: MeowaV2JobStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly materializedFiles?: readonly AssetLinkRecord[];
  readonly errorMessage?: string;
}

/** 下载远端签名产物时强制执行的响应 Content-Type 白名单 */
export const ALLOWED_DOWNLOAD_MEDIA_TYPES = [
  "image/png",
  "image/webp",
  "image/gif",
  "image/jpeg",
  "image/avif",
  "image/svg+xml",
  "audio/ogg",
  "audio/wav",
  "audio/mpeg",
  "video/mp4",
  "video/webm",
  "application/zip",
] as const;

/** 判断下载响应的 Content-Type 是否在安全媒体白名单内 */
export function isAllowedDownloadContentType(contentTypeHeader: string | null | undefined): boolean {
  if (!contentTypeHeader) return false;
  const cleanMime = contentTypeHeader.split(";")[0]?.trim().toLowerCase() ?? "";
  return (ALLOWED_DOWNLOAD_MEDIA_TYPES as readonly string[]).includes(cleanMime);
}

/**
 * 校验游戏社区静态沙箱托管域名是否与受保护主站域名彻底隔离（遵循 publication.py 防全站账号接管铁律）。
 */
export function assertIsolatedGameSandboxOrigin(
  sandboxOrigin: string,
  protectedOrigins: readonly string[],
): URL {
  const parsedSandbox = new URL(sandboxOrigin);
  if (parsedSandbox.protocol !== "https:") {
    throw new Error("社区游戏沙箱托管域名必须强制启用 HTTPS");
  }
  const sandboxRegistrable = registrableTail(parsedSandbox.hostname);
  if (!sandboxRegistrable) {
    throw new Error(`无效的游戏沙箱托管主机名: ${parsedSandbox.hostname}`);
  }
  for (const rawProtected of protectedOrigins) {
    const parsedProtected = new URL(rawProtected);
    const protectedRegistrable = registrableTail(parsedProtected.hostname);
    if (protectedRegistrable && sandboxRegistrable === protectedRegistrable) {
      throw new Error(
        `安全阻断：游戏沙箱域 (${parsedSandbox.hostname}) 严禁与主站受保护域 (${parsedProtected.hostname}) 共享同一可注册根域名`,
      );
    }
  }
  return parsedSandbox;
}

function registrableTail(hostname: string): string {
  const parts = hostname.toLowerCase().split(".").filter(Boolean);
  if (parts.length < 2) return "";
  return parts.slice(-2).join(".");
}
