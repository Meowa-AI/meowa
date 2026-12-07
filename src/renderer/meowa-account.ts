// 渲染层 Meowa 账号登录入口：图标栏账号按钮与设置弹窗共用
// 桌面端弹出网页登录窗口（与 meowa.ai 网页端同一账号），登录成功后把签发的 API Key 交给本地守护进程加密保存
import type { MeowaCloudAccountStatus } from "../shared/cloud-v2-contract.js";
import { studioApi } from "./api.js";

/** 是否运行在提供网页账号登录能力的桌面宿主中 */
export function canSignInWithMeowaAccount(): boolean {
  return typeof window !== "undefined" && typeof window.meowaDesktop?.signInMeowaAccount === "function";
}

/**
 * 使用 Meowa 网页账号登录。
 * 返回登录后的云账号状态；用户关闭登录窗口时返回 null。
 */
export async function signInWithMeowaAccount(locale: string): Promise<MeowaCloudAccountStatus | null> {
  const bridge = window.meowaDesktop;
  if (!bridge?.signInMeowaAccount) {
    throw new Error("Meowa account sign-in requires the desktop app");
  }
  const current = await studioApi.getCloudAccount(false);
  const result = await bridge.signInMeowaAccount({ cloudBaseUrl: current.cloudBaseUrl, locale });
  if (!result) return null;
  return studioApi.connectCloudApiKey(result.apiKey, current.cloudBaseUrl, result.email);
}
