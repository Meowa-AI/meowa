// Meowa 云端 V2 异步管线、桌面 PKCE 授权与社区独立沙箱域名协议契约（M0 冻结契约）
// 修复三方评审 P0-1 / P0-2 / P0-3：对齐 meowart-server 真实 /api/v2/* 路由，废除全部虚构同步端点与不安全回跳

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

/** meowart-server 真实 V2 公共 API 端点常量表（严禁拼写未登记路径以免触发后端 PROBE_SHIELD 404 封禁） */
export const MEOWA_V2_ENDPOINTS = {
  desktopAuthorize: "/api/auth/desktop/authorize",
  desktopTokenExchange: "/api/auth/desktop/token",
  accountMe: "/api/auth/me",
  accountCredits: "/api/v2/account/credits",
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

/** 服务端经安全白名单脱敏后的单个最终产物投影项（不含任何内部中间产物） */
export interface MeowaV2JobOutputProjection {
  readonly outputKey: string;
  readonly role: "primary" | "spritesheet" | "archive" | "preview";
  readonly mediaType: "image" | "audio" | "video" | "spine" | "ui-package";
  readonly mimeType: string;
  /** 服务端权威判定的采样模式（像素资产返回 pixelated，高清返回 smooth） */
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

/** 下载远端签名产物时强制执行的响应 Content-Type 白名单前缀/精确值（严禁将错误 JSON 落盘进工程目录） */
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

/**
 * 校验游戏社区静态沙箱托管域名是否与受保护主站域名彻底隔离（遵循 publication.py 防全站账号接管铁律）。
 * 例如：受保护主站为 ["https://meowa.ai", "https://meowart.ai"] 时，
 * 沙箱域必须使用完全不同的可注册根域名（如 "https://a1b2c3d4.meowaplay.com"），拒绝任何同后缀域名。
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
