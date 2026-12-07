// Meowa 网页账号登录窗口：与网页端（meowa.ai）共用同一套账号体系与登录页
// 流程：弹出无特权沙箱窗口加载网页登录页 → 用户以邮箱密码 / Google 等任意网页方式登录 →
// 在网页同源上下文中确认会话（/api/auth/me）→ 以该网页会话为本机签发一把专属 API Key →
// 交回渲染层转交本地守护进程存入 safeStorage。登录窗口使用内存分区，关闭即销毁网页会话 Cookie，不在磁盘留存。
import os from "node:os";
import { BrowserWindow, session, shell } from "electron";
import { MEOWA_WEBSITE_URL } from "../shared/brand.js";

/** 渲染层发起登录时传入的参数 */
export interface MeowaAccountSignInOptions {
  /** 云 API 根地址（如 https://api.meowa.ai），用于推导网页登录页所在站点 */
  readonly cloudBaseUrl: string;
  /** 登录页展示语言 */
  readonly locale?: string;
}

/** 登录成功结果：为本机签发的 API Key 与账号邮箱 */
export interface MeowaAccountSignInResult {
  readonly apiKey: string;
  readonly email?: string;
}

/** 登录窗口专用内存会话分区（不带 persist: 前缀，进程内存储，不落盘） */
const SIGN_IN_PARTITION = "meowa-account-sign-in";
/** 轮询网页登录态的间隔 */
const SESSION_POLL_INTERVAL_MS = 1500;

/** 由云 API 地址推导网页站点：api.xxx → xxx；无法推导时回落官网 */
export function resolveMeowaWebOrigin(cloudBaseUrl: string): string {
  try {
    const parsed = new URL(cloudBaseUrl);
    if (parsed.protocol === "https:" && parsed.hostname.startsWith("api.")) {
      return `https://${parsed.hostname.slice(4)}`;
    }
  } catch {
    // 地址非法时回落官网
  }
  return MEOWA_WEBSITE_URL;
}

/** 去掉 UA 中的 Electron / 应用名标识，避免 Google 等第三方登录把窗口判定为嵌入式浏览器而拒绝 */
function sanitizeUserAgent(userAgent: string): string {
  return userAgent
    .split(" ")
    .filter((token) => !/^(Electron|meowa[\w-]*|Meowa[\w-]*)\//u.test(token))
    .join(" ");
}

/** 生成在网页同源上下文执行的脚本：查询当前网页会话对应的账号 */
function buildSessionProbeScript(cloudBaseUrl: string): string {
  const url = JSON.stringify(`${cloudBaseUrl}/api/auth/me`);
  return `(async () => {
    try {
      const res = await fetch(${url}, { credentials: "include", cache: "no-store" });
      if (!res.ok) return { ok: false };
      const body = await res.json();
      return { ok: true, email: typeof body?.email === "string" ? body.email : undefined };
    } catch {
      return { ok: false };
    }
  })()`;
}

/** 生成在网页同源上下文执行的脚本：用网页会话为本机签发 API Key */
function buildCreateKeyScript(cloudBaseUrl: string, keyName: string): string {
  const url = JSON.stringify(`${cloudBaseUrl}/api/auth/api-keys`);
  const body = JSON.stringify(JSON.stringify({ name: keyName }));
  return `(async () => {
    try {
      const res = await fetch(${url}, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: ${body},
      });
      if (!res.ok) return { ok: false, status: res.status };
      const data = await res.json();
      return { ok: typeof data?.secret === "string", secret: data?.secret };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  })()`;
}

/**
 * 打开网页账号登录窗口，直到登录完成（返回 API Key）或用户关闭窗口（返回 null）。
 * 仅在页面处于网页站点同源时才注入探测脚本，绝不在 Google 等第三方登录页上执行任何脚本。
 */
export function runMeowaAccountSignIn(
  parent: BrowserWindow | null,
  options: MeowaAccountSignInOptions,
): Promise<MeowaAccountSignInResult | null> {
  const cloudBaseUrl = new URL(options.cloudBaseUrl).origin;
  const webOrigin = resolveMeowaWebOrigin(cloudBaseUrl);
  const locale = options.locale === "en" ? "en" : "zh-CN";
  const keyName = `Meowa Desktop (${os.hostname() || "PC"})`.slice(0, 120);

  const signInSession = session.fromPartition(SIGN_IN_PARTITION);
  signInSession.setUserAgent(sanitizeUserAgent(signInSession.getUserAgent()));
  // 登录窗口不需要任何设备权限（摄像头 / 通知等）
  signInSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));

  const win = new BrowserWindow({
    width: 480,
    height: 720,
    ...(parent && !parent.isDestroyed() ? { parent, modal: true } : {}),
    autoHideMenuBar: true,
    title: "Meowa",
    show: false,
    webPreferences: {
      session: signInSession,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  return new Promise<MeowaAccountSignInResult | null>((resolve) => {
    let settled = false;
    let checking = false;

    const finish = (result: MeowaAccountSignInResult | null) => {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      if (!win.isDestroyed()) win.destroy();
      // 清空内存分区中的网页会话，桌面端此后只使用自己的 API Key
      void signInSession.clearStorageData().catch(() => undefined);
      resolve(result);
    };

    /** 若当前页面位于网页站点且已登录，则签发 API Key 并结束流程 */
    const checkSignedIn = async () => {
      if (settled || checking || win.isDestroyed()) return;
      let currentOrigin = "";
      try {
        currentOrigin = new URL(win.webContents.getURL()).origin;
      } catch {
        return;
      }
      if (currentOrigin !== webOrigin || win.webContents.isLoading()) return;
      checking = true;
      try {
        const probe = (await win.webContents.executeJavaScript(
          buildSessionProbeScript(cloudBaseUrl),
        )) as { ok?: boolean; email?: string };
        if (!probe?.ok || settled) return;
        const created = (await win.webContents.executeJavaScript(
          buildCreateKeyScript(cloudBaseUrl, keyName),
        )) as { ok?: boolean; secret?: string };
        if (created?.ok && created.secret) {
          finish({ apiKey: created.secret, ...(probe.email ? { email: probe.email } : {}) });
        }
      } catch {
        // 页面跳转中执行脚本失败属正常，等待下一轮
      } finally {
        checking = false;
      }
    };

    const timer = setInterval(() => void checkSignedIn(), SESSION_POLL_INTERVAL_MS);
    win.webContents.on("did-finish-load", () => void checkSignedIn());
    win.webContents.on("did-navigate-in-page", () => void checkSignedIn());

    // 登录页内的新窗口请求（如条款链接）统一交给系统浏览器，不在本窗口派生子窗口
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//iu.test(url)) void shell.openExternal(url);
      return { action: "deny" };
    });
    // 只允许在 http(s) 页面间跳转（网页站点与 Google 等登录提供方）
    win.webContents.on("will-navigate", (event, url) => {
      if (!/^https?:\/\//iu.test(url)) event.preventDefault();
    });

    win.once("ready-to-show", () => win.show());
    win.on("closed", () => finish(null));

    const loginUrl = new URL("/login", webOrigin);
    loginUrl.searchParams.set("locale", locale);
    void win.loadURL(loginUrl.toString()).catch(() => {
      // 加载失败（如离线）时仍显示窗口，便于用户看到错误页并自行关闭
      if (!win.isDestroyed()) win.show();
    });
  });
}
