// 受控的 Web 游戏内嵌登录弹窗守卫（meowa-sign-in）
// 拦截来自回环预览游戏的登录弹窗请求，使用无特权沙箱窗口（无 preload、无 nodeIntegration、独立 session 分区）承载或转交系统浏览器
import { shell, type WindowOpenHandlerResponse } from "electron";

export const MEOWA_GAME_SIGN_IN_WINDOW_NAME = "meowa-sign-in";
export const MEOWA_WORKBENCH_POPOUT_WINDOW_NAME = "meowa-workbench-popout";

/**
 * 归一化 URL 的源标识：
 * Node.js WHATWG URL 对非内置自定义协议（如 meowa-app://studio）会将 .origin 返回 "null"，
 * 而 Electron 已通过 registerSchemesAsPrivileged({ standard: true }) 将其注册为标准安全源，
 * 因此需显式提取 `${protocol}//${hostname}` 以确保与浏览器侧 Origin 精确对齐。
 */
export function resolveStudioUrlOrigin(parsed: URL): string {
  if (parsed.origin && parsed.origin !== "null") {
    return parsed.origin;
  }
  if (parsed.protocol === "meowa-app:" && parsed.hostname) {
    return `${parsed.protocol}//${parsed.hostname.toLowerCase()}`;
  }
  return "null";
}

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

  // 允许同源工作台弹出独立副屏窗口（必须精确匹配受控工作台 Origin 及入口路径，严禁任意 file:// 路径获取特权 preload）
  if (frameName === MEOWA_WORKBENCH_POPOUT_WINDOW_NAME) {
    const isEntryPath = parsed.pathname === "/" || parsed.pathname === "/index.html";
    if (
      preloadPath &&
      allowedStudioOrigin &&
      resolveStudioUrlOrigin(parsed) === allowedStudioOrigin &&
      isEntryPath &&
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
