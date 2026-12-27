// 渲染层 Meowa 账号登录入口：图标栏账号按钮、首页云画布引导卡与设置弹窗共用
// 主路径：RFC 8252 系统默认浏览器 127.0.0.1 回环 + PKCE S256 一键授权（零密码复用用户已登录的 meowa.ai 会话，凭证直接进 safeStorage）
// 平滑回退：若远端服务尚未部署 /api/auth/desktop/authorize 端点，自动降级为桌面独立网页登录窗
import type { MeowaCloudAccountStatus } from "../shared/cloud-v2-contract.js";
import { studioApi } from "./api.js";

/** 是否支持一键发起 Meowa 账号登录（系统浏览器 PKCE 在桌面与浏览器开发态均可用） */
export function canSignInWithMeowaAccount(): boolean {
  return typeof window !== "undefined";
}

/**
 * 使用 Meowa 账号一键登录：
 * 1. 先探测云端是否支持 RFC 8252 系统浏览器 PKCE 端点；支持时直接拉起系统默认浏览器并监听授权完成；
 * 2. 若远端返回 404（旧版云节点尚未更新），无缝回落到桌面宿主内置沙箱网页登录窗。
 */
export async function signInWithMeowaAccount(
  locale: string,
  options?: { readonly timeoutMs?: number; readonly signal?: AbortSignal },
): Promise<MeowaCloudAccountStatus | null> {
  const current = await studioApi.getCloudAccount(false);
  const pkceSupported = await studioApi
    .probeDesktopPkceEndpoint()
    .then((r) => r.supported)
    .catch(() => false);

  if (pkceSupported) {
    const started = await studioApi.startCloudPkceSignIn();
    if (window.meowaDesktop?.openExternalUrl) {
      await window.meowaDesktop.openExternalUrl(started.authorizeUrl);
    } else {
      window.open(started.authorizeUrl, "_blank", "noopener,noreferrer");
    }

    const deadline = Date.now() + (options?.timeoutMs ?? 120_000);
    while (Date.now() < deadline) {
      if (options?.signal?.aborted) return null;
      await new Promise((r) => window.setTimeout(r, 1200));
      const next = await studioApi.getCloudAccount(false).catch(() => null);
      // 必须等待本次 PKCE 临时回环会话结束（pendingPkceAuthorizeUrl 清空），以支持已登录状态下升级 Scope 重授权
      if (!next || next.pendingPkceAuthorizeUrl) {
        continue;
      }
      if (next.lastError) {
        throw new Error(next.lastError);
      }
      return next.connected ? next : null;
    }
    return null;
  }

  // 回退路径：桌面端独立沙箱网页登录窗口
  const bridge = window.meowaDesktop;
  if (!bridge?.signInMeowaAccount) {
    throw new Error("当前云节点尚未启用浏览器 PKCE 端点，请在桌面客户端中登录或使用 API Key 绑定");
  }
  const result = await bridge.signInMeowaAccount({ cloudBaseUrl: current.cloudBaseUrl, locale });
  if (!result) return null;
  return studioApi.connectCloudApiKey(result.apiKey, current.cloudBaseUrl, result.email);
}
