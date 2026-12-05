// 受控的 Web 游戏内嵌登录弹窗守卫（meowa-sign-in）
// 拦截来自回环预览游戏的登录弹窗请求，使用无特权沙箱窗口（无 preload、无 nodeIntegration、独立 session 分区）承载或转交系统浏览器
import { shell, type WindowOpenHandlerResponse } from "electron";

export const MEOWA_GAME_SIGN_IN_WINDOW_NAME = "meowa-sign-in";
export const MEOWA_WORKBENCH_POPOUT_WINDOW_NAME = "meowa-workbench-popout";

/** 处理来自主窗口及内嵌预览 iframe 的 window.open 请求 */
export function handleStudioWindowOpen(details: {
  readonly url: string;
  readonly frameName: string;
  readonly preloadPath?: string;
  readonly allowedStudioOrigin?: string;
}): WindowOpenHandlerResponse {
  const { url, frameName, preloadPath, allowedStudioOrigin } = details;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { action: "deny" };
  }

  // 允许同源工作台弹出独立副屏窗口（携带 ?popoutProject= 参数）；若声明该窗口名但跨源则直接静默拒绝，不转交系统浏览器
  if (frameName === MEOWA_WORKBENCH_POPOUT_WINDOW_NAME) {
    if (
      preloadPath &&
      (parsed.protocol === "file:" ||
        (allowedStudioOrigin && parsed.origin === allowedStudioOrigin)) &&
      parsed.searchParams.has("popoutProject")
    ) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 1200,
          height: 800,
          autoHideMenuBar: true,
          backgroundColor: "#0f172a",
          webPreferences: {
            preload: preloadPath,
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
          },
        },
      };
    }
    return { action: "deny" };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { action: "deny" };
  }

  // 当游戏 SDK 发起受控登录弹窗（window.open(authUrl, "meowa-sign-in")）时，允许以纯沙箱无特权子窗口打开
  if (frameName === MEOWA_GAME_SIGN_IN_WINDOW_NAME) {
    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        width: 480,
        height: 640,
        autoHideMenuBar: true,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          partition: "persist:meowa-game-player",
        },
      },
    };
  }

  if (shell && typeof shell.openExternal === "function") {
    void shell.openExternal(url);
  }
  return { action: "deny" };
}
