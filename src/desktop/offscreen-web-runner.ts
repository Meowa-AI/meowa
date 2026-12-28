// 桌面主进程沙箱化离屏 Chromium 试玩与截图执行器（Electron Offscreen BrowserWindow）
// 严格遵循安全边界：
// - show: false, offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false；
// - 每次运行使用独立无持久化内存分区 partition: "nopersist:meowa-verify-<id>"，防止跨项目 Cookie/Storage 串染；
// - 关闭后台节流 setBackgroundThrottling(false)，并通过 capturePage() 获取真实 GPU/光栅帧像素。

import { randomUUID } from "node:crypto";
import { BrowserWindow, type Session } from "electron";
import type { BridgePlaytestReply } from "../daemon/web-preview/preview-proxy.js";
import type { WebPlaytestStep } from "../shared/web-preview.js";

const OFFSCREEN_LOAD_TIMEOUT_MS = 20_000;
const OFFSCREEN_EVAL_TIMEOUT_MS = 15_000;
const OFFSCREEN_CAPTURE_TIMEOUT_MS = 10_000;

/** 带超时的异步包装，防止离屏页面挂死导致隐藏 BrowserWindow 永久泄漏 */
async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`离屏试玩操作超时 (${timeoutMs}ms): ${label}`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function runElectronOffscreenWebPlaytest(params: {
  readonly proxyUrl: string;
  readonly steps: readonly WebPlaytestStep[];
  readonly width?: number;
  readonly height?: number;
  /** 试玩结束销毁离屏窗口前回调，供主进程及时将一次性 Session 移出托管集合防内存泄漏 */
  readonly onSessionDisposed?: (sess: Session) => void;
}): Promise<BridgePlaytestReply> {
  // 安全校验：离屏试玩器仅允许访问本机回环预览代理地址，拒绝任意公网或 file:// URL
  let parsedProxy: URL;
  try {
    parsedProxy = new URL(params.proxyUrl);
  } catch {
    throw new Error("安全阻断：离屏试玩目标地址格式无效");
  }
  if (
    parsedProxy.protocol !== "http:" ||
    (parsedProxy.hostname !== "127.0.0.1" && parsedProxy.hostname !== "[::1]")
  ) {
    throw new Error("安全阻断：离屏试玩仅允许加载本机回环预览代理地址");
  }
  const allowedOrigin = parsedProxy.origin;

  const width = params.width ?? 1280;
  const height = params.height ?? 720;
  const partition = `nopersist:meowa-verify-${randomUUID()}`;

  const win = new BrowserWindow({
    width,
    height,
    show: false,
    webPreferences: {
      offscreen: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      partition,
    },
  });
  const ephemeralSession = win.webContents.session;

  try {
    win.webContents.setBackgroundThrottling(false);
    win.webContents.setAudioMuted(true);
    // 禁止离屏沙箱页面弹窗、越域跳转或申请设备权限
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event, targetUrl) => {
      try {
        if (new URL(targetUrl).origin !== allowedOrigin) {
          event.preventDefault();
        }
      } catch {
        event.preventDefault();
      }
    });
    ephemeralSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));

    await withTimeout(
      win.loadURL(parsedProxy.toString()),
      OFFSCREEN_LOAD_TIMEOUT_MS,
      "loadURL",
    );

    let executed = 0;
    let evaluationResult: unknown;

    for (const step of params.steps) {
      if (step.kind === "wait") {
        await new Promise((r) => setTimeout(r, Math.max(0, Math.min(10_000, step.durationMs))));
      } else if (step.kind === "click") {
        let x = Math.round(step.x ?? width / 2);
        let y = Math.round(step.y ?? height / 2);
        // 若指定了 CSS 选择器，滚动元素入视口并解析其中心坐标
        if (step.selector) {
          const rect = (await withTimeout(
            win.webContents.executeJavaScript(
              `(() => {
                const el = document.querySelector(${JSON.stringify(step.selector)});
                if (!el) return null;
                if (typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "center", inline: "center" });
                const r = el.getBoundingClientRect();
                return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
              })()`,
              true,
            ),
            OFFSCREEN_EVAL_TIMEOUT_MS,
            `click.selector(${step.selector})`,
          )) as { x: number; y: number } | null;
          if (rect && Number.isFinite(rect.x) && Number.isFinite(rect.y)) {
            x = Math.round(rect.x);
            y = Math.round(rect.y);
          }
        }
        win.webContents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
        win.webContents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
      } else if (step.kind === "key") {
        win.webContents.sendInputEvent({ type: "keyDown", keyCode: step.key });
        const holdMs = step.durationMs ?? 0;
        if (holdMs > 0) {
          await new Promise((r) => setTimeout(r, Math.max(0, Math.min(5_000, holdMs))));
        }
        win.webContents.sendInputEvent({ type: "keyUp", keyCode: step.key });
      } else if (step.kind === "type") {
        // 若指定了输入目标选择器，先聚焦该元素再逐字符派发输入事件
        if (step.selector) {
          await withTimeout(
            win.webContents.executeJavaScript(
              `(() => {
                const el = document.querySelector(${JSON.stringify(step.selector)});
                if (el && typeof el.focus === "function") el.focus();
              })()`,
              true,
            ),
            OFFSCREEN_EVAL_TIMEOUT_MS,
            `type.selector(${step.selector})`,
          );
        }
        for (const ch of step.text) {
          win.webContents.sendInputEvent({ type: "char", keyCode: ch });
        }
      } else if (step.kind === "evaluate") {
        evaluationResult = await withTimeout(
          win.webContents.executeJavaScript(step.expression, true),
          OFFSCREEN_EVAL_TIMEOUT_MS,
          "evaluate",
        );
      }
      executed += 1;
    }

    const [nativeImg, domInfo] = await Promise.all([
      withTimeout(win.webContents.capturePage(), OFFSCREEN_CAPTURE_TIMEOUT_MS, "capturePage"),
      withTimeout(
        win.webContents.executeJavaScript(
          `({
            title: document.title || "",
            canvasCount: document.querySelectorAll("canvas").length,
            viewportWidth: window.innerWidth || 0,
            viewportHeight: window.innerHeight || 0,
            textExcerpt: (document.body && document.body.innerText ? document.body.innerText : "").slice(0, 600)
          })`,
          true,
        ) as Promise<{
          title: string;
          canvasCount: number;
          viewportWidth: number;
          viewportHeight: number;
          textExcerpt: string;
        }>,
        OFFSCREEN_EVAL_TIMEOUT_MS,
        "domSummary",
      ),
    ]);

    const pngBuf = nativeImg.toPNG();
    return {
      title: domInfo.title,
      stepsExecuted: executed,
      ...(evaluationResult !== undefined ? { evaluationResult } : {}),
      screenshotPngBase64: pngBuf.length > 0 ? pngBuf.toString("base64") : null,
      domSummary: {
        canvasCount: domInfo.canvasCount,
        viewportWidth: domInfo.viewportWidth || width,
        viewportHeight: domInfo.viewportHeight || height,
        textExcerpt: domInfo.textExcerpt,
      },
    };
  } finally {
    params.onSessionDisposed?.(ephemeralSession);
    if (!win.isDestroyed()) {
      win.destroy();
    }
  }
}
