// 本地守护进程全链路鉴权守卫（覆盖 HTTP、SSE、MCP 与 WebSocket Upgrade 握手）
// 修复三方评审 P0-3 / P1-1：强制要求启动凭证、校验回环 Host 防 DNS Rebinding、校验 Origin 防跨域探测

import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Readable } from "node:stream";
import { ENV_KEYS, LOCAL_DEV_FALLBACK_TOKEN } from "../shared/brand.js";

const MAX_TOKEN_LENGTH = 4096;
const MIN_PRODUCTION_TOKEN_LENGTH = 24;

export interface DaemonAuthPolicy {
  readonly accessToken: string;
  readonly development: boolean;
  readonly allowedOrigins: ReadonlySet<string>;
}

/**
 * 从标准输入流或环境变量提取一次性守护进程主访问令牌，并立即从 process.env 中彻底抹除，
 * 确保后续守护进程拉起的任何 CLI Agent 或构建子进程均无法从环境变量窃取主令牌。
 */
export async function consumeStartupAccessToken(
  env: NodeJS.ProcessEnv,
  stdin: Readable,
  development: boolean,
): Promise<string> {
  const fromEnv = env[ENV_KEYS.daemonToken]?.trim();
  const useStdin = env[ENV_KEYS.daemonTokenStdin] === "1";
  delete env[ENV_KEYS.daemonToken];
  delete env[ENV_KEYS.daemonTokenStdin];

  if (useStdin) {
    let buffer = "";
    for await (const chunk of stdin.setEncoding("utf8")) {
      buffer += chunk;
      if (buffer.length > MAX_TOKEN_LENGTH) {
        throw new Error("守护进程启动访问令牌超出最大允许长度");
      }
    }
    const trimmed = buffer.trim();
    if (!trimmed) {
      throw new Error("主进程声明通过 stdin 传递访问令牌，但未收到有效内容");
    }
    assertTokenStrength(trimmed, development);
    return trimmed;
  }

  if (fromEnv) {
    assertTokenStrength(fromEnv, development);
    return fromEnv;
  }

  if (development) {
    return LOCAL_DEV_FALLBACK_TOKEN;
  }

  throw new Error("生产安全阻断：本地守护进程缺少强制访问令牌，拒绝无鉴权启动");
}

function assertTokenStrength(token: string, development: boolean): void {
  if (!development && token.length < MIN_PRODUCTION_TOKEN_LENGTH) {
    throw new Error("生产安全阻断：守护进程访问令牌熵长度不足（至少需要 24 字符）");
  }
}

/** 常量时间比对令牌，防止计时侧信道攻击 */
export function constantTimeTokenEquals(candidate: string | undefined, expected: string): boolean {
  if (!candidate) return false;
  const actualBuf = Buffer.from(candidate, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (actualBuf.byteLength !== expectedBuf.byteLength) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}

/** 从 Authorization Bearer 头解析令牌 */
export function extractBearerToken(authorizationHeader: string | undefined): string | undefined {
  if (!authorizationHeader) return undefined;
  const match = authorizationHeader.match(/^Bearer\s+(\S+)$/iu);
  return match?.[1];
}

/**
 * 校验 Host 请求头是否为合法的本机回环地址，阻断外部恶意域名的 DNS Rebinding 攻击。
 */
export function isAllowedLoopbackHost(hostHeader: string | undefined, development: boolean): boolean {
  if (!hostHeader) return false;
  const trimmed = hostHeader.trim().toLowerCase();
  // 解析 IPv6 [::1]:port 或 IPv4 127.0.0.1:port
  let hostname = trimmed;
  if (trimmed.startsWith("[")) {
    const closeIdx = trimmed.indexOf("]");
    if (closeIdx < 0) return false;
    hostname = trimmed.slice(0, closeIdx + 1);
  } else {
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx >= 0) {
      // 若包含多个冒号却未加方括号则视为非法 Host
      if (trimmed.indexOf(":", colonIdx + 1) >= 0) return false;
      hostname = trimmed.slice(0, colonIdx);
    }
  }
  if (hostname === "127.0.0.1" || hostname === "[::1]") {
    return true;
  }
  if (development && hostname === "localhost") {
    return true;
  }
  return false;
}

/**
 * 严格校验请求头中的 Host 精确匹配指定本机回环端口（127.0.0.1:<port> / localhost:<port> / [::1]:<port>），
 * 用于 preview-proxy 阻断将恶意域名重写转发给上游开发服务器的 DNS Rebinding 绕过。
 */
export function isExactLoopbackHostPort(
  hostHeader: string | undefined,
  expectedPort: number,
): boolean {
  if (!hostHeader || expectedPort <= 0) return false;
  const trimmed = hostHeader.trim().toLowerCase();
  const suffix = `:${String(expectedPort)}`;
  return (
    trimmed === `127.0.0.1${suffix}` ||
    trimmed === `localhost${suffix}` ||
    trimmed === `[::1]${suffix}`
  );
}

/**
 * 校验访问玩家票据、云存档与排行榜接口的浏览器 Origin（移除通配 ACAO: *）：
 * 仅放行本机回环预览页、白名单工作台 Origin，以及独立无凭证游戏沙箱子域（https://<hash32>.meowaplay.com/.cn）。
 */
export function isAllowedGameSdkCorsOrigin(
  originHeader: string | undefined,
  allowedOrigins?: ReadonlySet<string>,
): boolean {
  if (!originHeader) return false;
  const trimmed = originHeader.trim();
  if (allowedOrigins?.has(trimmed)) return true;
  if (/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+$/iu.test(trimmed)) {
    return true;
  }
  if (/^https:\/\/[a-f0-9]{32}\.meowaplay\.(?:com|cn)$/iu.test(trimmed)) {
    return true;
  }
  return false;
}

/**
 * 校验浏览器或渲染进程附带的 Origin 头，拦截任意外部网页或沙箱试玩页跨域探测。
 */
export function isAllowedOriginHeader(
  originHeader: string | undefined,
  policy: DaemonAuthPolicy,
): boolean {
  // 非浏览器客户端（如桌面主进程内部健康探测或受控本地 MCP 桥）不带 Origin 头
  if (!originHeader) return true;
  const normalized = originHeader.trim();
  if (normalized === "file://") {
    return true;
  }
  return policy.allowedOrigins.has(normalized);
}

export interface AuthVerificationResult {
  readonly ok: boolean;
  readonly statusCode: 200 | 401 | 403;
  readonly reason?: string;
}

/**
 * 对所有进入守护进程的 HTTP / SSE / WebSocket Upgrade 请求执行统一安全检查。
 */
export function verifyIncomingRequestAuth(
  req: Pick<IncomingMessage, "headers" | "url">,
  policy: DaemonAuthPolicy,
  options?: { readonly allowQueryToken?: boolean },
): AuthVerificationResult {
  const hostHeader = typeof req.headers.host === "string" ? req.headers.host : undefined;
  if (!isAllowedLoopbackHost(hostHeader, policy.development)) {
    return { ok: false, statusCode: 403, reason: "Invalid loopback Host header" };
  }

  const originHeader = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
  if (!isAllowedOriginHeader(originHeader, policy)) {
    return { ok: false, statusCode: 403, reason: "Disallowed request Origin" };
  }

  // 健康探针允许在合法回环 Host 下返回基础存活状态（不含任何敏感数据）
  const pathname = (req.url ?? "/").split("?")[0];
  if (pathname === "/health") {
    return { ok: true, statusCode: 200 };
  }

  const authHeader =
    typeof req.headers.authorization === "string" ? req.headers.authorization : undefined;
  let candidateToken = extractBearerToken(authHeader);

  // SSE EventSource 与原生 WebSocket 不支持自定义 Authorization 头，仅在显式允许的流式端点接受 URL token 参数
  if (!candidateToken && options?.allowQueryToken && req.url) {
    try {
      const parsedUrl = new URL(req.url, "http://127.0.0.1");
      candidateToken = parsedUrl.searchParams.get("token") ?? undefined;
    } catch {
      return { ok: false, statusCode: 401, reason: "Malformed request URL" };
    }
  }

  if (!constantTimeTokenEquals(candidateToken, policy.accessToken)) {
    return { ok: false, statusCode: 401, reason: "Missing or invalid daemon access token" };
  }

  return { ok: true, statusCode: 200 };
}
