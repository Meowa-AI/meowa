// Electron 主进程入口：管理主窗口生命周期、顶层 Frame 权限校验、加密凭证库与本地守护进程监督
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, screen, shell, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import {
  APP_DISPLAY_NAME,
  DEFAULT_RENDERER_PORT,
  DESKTOP_IPC_CHANNELS,
} from "../shared/brand.js";
import { DaemonSupervisor } from "./daemon-supervisor.js";
import { DesktopSafeCredentialVault } from "./safe-credentials.js";

const desktopDir = path.dirname(fileURLToPath(import.meta.url));
const repoOrAppRoot = path.resolve(desktopDir, "../..");
const useBuiltRenderer = app.isPackaged || process.argv.includes("--built-renderer");
const devRendererOrigin = `http://127.0.0.1:${DEFAULT_RENDERER_PORT}`;

let mainWindow: BrowserWindow | null = null;
let supervisor: DaemonSupervisor | null = null;
let vault: DesktopSafeCredentialVault | null = null;

/** 严格校验 IPC 消息发送方必须为主窗口的顶层主 Frame，拒绝任何内嵌子 Frame 调用特权接口 */
function assertTrustedMainFrame(event: IpcMainEvent | IpcMainInvokeEvent): void {
  if (!mainWindow || event.sender !== mainWindow.webContents) {
    throw new Error("安全拒绝：非主窗口来源的 IPC 请求");
  }
  if (event.senderFrame !== mainWindow.webContents.mainFrame) {
    throw new Error("安全拒绝：非顶层 Frame 禁止访问桌面宿主特权桥");
  }
}

function registerIpcHandlers(): void {
  ipcMain.on(DESKTOP_IPC_CHANNELS.getRuntimeSync, (event) => {
    try {
      assertTrustedMainFrame(event);
      const state = supervisor?.getState();
      event.returnValue = state ? { url: state.url, token: state.token } : null;
    } catch {
      event.returnValue = null;
    }
  });

  ipcMain.handle(DESKTOP_IPC_CHANNELS.getRuntimeState, (event) => {
    assertTrustedMainFrame(event);
    return supervisor?.getState();
  });

  ipcMain.handle(DESKTOP_IPC_CHANNELS.restartRuntime, async (event) => {
    assertTrustedMainFrame(event);
    if (!supervisor) throw new Error("守护进程监督器尚未初始化");
    return supervisor.start();
  });

  ipcMain.handle(DESKTOP_IPC_CHANNELS.pickDirectory, async (event) => {
    assertTrustedMainFrame(event);
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ["openDirectory", "createDirectory"],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0] ?? null;
  });

  ipcMain.handle(DESKTOP_IPC_CHANNELS.openExternalPath, async (event, targetPath: string) => {
    assertTrustedMainFrame(event);
    if (typeof targetPath === "string" && targetPath.trim()) {
      await shell.openPath(path.resolve(targetPath));
    }
  });

  ipcMain.handle(DESKTOP_IPC_CHANNELS.saveSecret, async (event, key: string, secret: string) => {
    assertTrustedMainFrame(event);
    if (!vault) throw new Error("安全保险箱尚未初始化");
    await vault.saveSecret(key, secret);
  });

  ipcMain.handle(DESKTOP_IPC_CHANNELS.readSecret, async (event, key: string) => {
    assertTrustedMainFrame(event);
    if (!vault) throw new Error("安全保险箱尚未初始化");
    return vault.readSecret(key);
  });

  ipcMain.handle(DESKTOP_IPC_CHANNELS.deleteSecret, async (event, key: string) => {
    assertTrustedMainFrame(event);
    if (!vault) throw new Error("安全保险箱尚未初始化");
    await vault.deleteSecret(key);
  });
}

async function createStudioWindow(): Promise<BrowserWindow> {
  const primaryDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const workArea = primaryDisplay.workAreaSize;
  const width = Math.min(1360, Math.round(workArea.width * 0.9));
  const height = Math.min(860, Math.round(workArea.height * 0.88));

  const win = new BrowserWindow({
    title: APP_DISPLAY_NAME,
    width,
    height,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: "#0f172a",
    webPreferences: {
      preload: path.join(desktopDir, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // 拦截意外的外部链接跳转，交由系统默认浏览器安全打开
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow = win;

  if (useBuiltRenderer) {
    await win.loadFile(path.join(repoOrAppRoot, "dist", "renderer", "index.html"));
  } else {
    await win.loadURL(devRendererOrigin);
  }

  win.on("closed", () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  return win;
}

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on("window-all-closed", () => {
  app.quit();
});

app.on("before-quit", (event) => {
  if (supervisor && supervisor.getState().status === "ready") {
    event.preventDefault();
    const currentSupervisor = supervisor;
    supervisor = null;
    void currentSupervisor.stop().finally(() => {
      app.exit(0);
    });
  }
});

void app.whenReady().then(async () => {
  const userDataDir = app.getPath("userData");
  vault = new DesktopSafeCredentialVault(userDataDir);
  supervisor = new DaemonSupervisor({
    daemonEntryJs: path.join(desktopDir, "..", "daemon", "server.js"),
    dataDirectory: path.join(userDataDir, "studio-data"),
    allowedOrigins: useBuiltRenderer ? ["file://", "null"] : [devRendererOrigin],
  });

  supervisor.onStateChanged((state) => {
    mainWindow?.webContents.send(DESKTOP_IPC_CHANNELS.runtimeStateChanged, state);
  });

  registerIpcHandlers();
  await supervisor.start();
  await createStudioWindow();
});
