// Meowa 云端 V2 异步管线、桌面 PKCE 授权、多源底图路由与社区独立沙箱域名协议契约
// 对齐 meowart-server 真实 /api/v2/* 路由，强制执行 Content-Type 下载白名单与可注册域名隔离

/** 默认 Meowa 云端 API 服务地址（可通过环境变量 MEOWA_CLOUD_BASE_URL 或设置中心覆盖为本地开发 meowart-server） */
export const DEFAULT_MEOWA_CLOUD_BASE_URL = "https://api.meowa.ai";

/** 桌面端向 meowart-server 申请的受限凭证权限范围（禁止桌面凭证调用 /api/auth/api-keys 派生新全权限 Key） */
export const DESKTOP_TOKEN_SCOPES = [
  "account:credits:read",
  "projects:sync",
  "v2:assets:write",
  "v2:jobs:run",
  "v2:media:read",
  "games:publish",
] as const;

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
  | "codex-subscription";

/** V2 资产加工任务工序枚举 */
export type MeowaV2WorkflowKind =
  | "pixelate"
  | "pixel-exact-generate"
  | "remove-background"
  | "spine-template"
  | "spine-reskin"
  | "sfx-generate"
  | "music-generate"
  | "tts-generate";

/** meowart-server 真实 V2 公共 API 端点常量表（严禁拼写未登记路径以免触发后端 PROBE_SHIELD 404 封禁） */
export const MEOWA_V2_ENDPOINTS = {
  desktopAuthorize: "/api/auth/desktop/authorize",
  desktopTokenExchange: "/api/auth/desktop/token",
  accountMe: "/api/auth/me",
  accountCredits: "/api/v2/account/credits",
  projectsList: "/api/projects",
  projectDetail: (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}`,
  uploadInputAsset: "/api/v2/assets/upload",
  queryInputAsset: (assetId: string) => `/api/v2/assets/${encodeURIComponent(assetId)}`,
  pixelate: "/api/v2/pixel/pixelate",
  pixelExactSize: "/api/v2/pixel/exact-size-generate",
  removeBackground: "/api/v2/tools/remove-background",
  spineTemplateGenerate: "/api/v2/spine/template-generate",
  spineFullReskin: "/api/v2/spine/full-reskin",
  generateSfx: "/api/v2/sfx/generate",
  generateMusic: "/api/v2/music/generate",
  generateTts: "/api/v2/tts/generate",
  jobDetail: (jobId: string) => `/api/v2/jobs/${encodeURIComponent(jobId)}`,
  jobWait: (jobId: string) => `/api/v2/jobs/${encodeURIComponent(jobId)}/wait`,
  mediaAccessSign: "/api/v2/media/access",
} as const;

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

/** 连接云端 V2 资产与本地游戏工程文件的双向内容寻址记录 */
export interface AssetLinkRecord {
  readonly sha256: string;
  readonly cloudAssetId?: string;
  readonly workspaceRelativePath: string;
  readonly mimeType: string;
  readonly renderingMode: "pixelated" | "smooth";
  readonly jobId?: string;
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
