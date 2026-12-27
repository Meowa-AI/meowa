// 桌面主进程沙箱化离屏 Chromium 试玩与截图执行器（Electron Offscreen BrowserWindow）
// 严格遵循安全边界：
// - show: false, offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false；
// - 每次运行使用独立无持久化内存分区 partition: "nopersist:meowa-verify-<id>"，防止跨项目 Cookie/Storage 串染；
// - 关闭后台节流 setBackgroundThrottling(false)，并通过 capturePage() 获取真实 GPU/光栅帧像素。

import { randomUUID } from "node:crypto";
import { BrowserWindow } from "electron";
import type { BridgePlaytestReply } from "../daemon/web-preview/preview-proxy.js";
import type { WebPlaytestStep } from "../shared/web-preview.js";

export async function runElectronOffscreenWebPlaytest(params: {
  readonly proxyUrl: string;
  readonly steps: readonly WebPlaytestStep[];
  readonly width?: number;
  readonly height?: number;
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
    win.webContents.session.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));

    await win.loadURL(parsedProxy.toString());

    let executed = 0;
    let evaluationResult: unknown;

    for (const step of params.steps) {
      if (step.kind === "wait") {
        await new Promise((r) => setTimeout(r, Math.max(0, Math.min(10_000, step.durationMs))));
      } else if (step.kind === "click") {
        const x = Math.round(step.x ?? width / 2);
        const y = Math.round(step.y ?? height / 2);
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
        for (const ch of step.text) {
          win.webContents.sendInputEvent({ type: "char", keyCode: ch });
        }
      } else if (step.kind === "evaluate") {
        evaluationResult = await win.webContents.executeJavaScript(step.expression, true);
      }
      executed += 1;
    }

    const [nativeImg, domInfo] = await Promise.all([
      win.webContents.capturePage(),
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
    if (!win.isDestroyed()) {
      win.destroy();
    }
  }
}
