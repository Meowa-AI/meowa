// Electron 主进程入口：管理主窗口生命周期、顶层 Frame 权限校验、加密凭证库、Godot 原生 HWND 宿主与本地守护进程监督
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  screen,
  session,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type Session,
} from "electron";
import {
  APP_DISPLAY_NAME,
  DEFAULT_RENDERER_PORT,
  DESKTOP_IPC_CHANNELS,
  DESKTOP_WINDOW_ACTIONS,
  type DesktopWindowAction,
  type DesktopWindowState,
} from "../shared/brand.js";
import type { GodotNativeWindowLayout } from "../shared/godot.js";
import {
  SYSTEM_PROXY_TARGET,
  type EffectiveNetworkProxy,
} from "../shared/network-settings.js";
import { DaemonSupervisor } from "./daemon-supervisor.js";
import { GodotNativeWindowHost } from "./godot-window-host.js";
import { runMeowaAccountSignIn, type MeowaAccountSignInResult } from "./meowa-account-sign-in.js";
import { handleStudioWindowOpen } from "./meowa-game-sign-in.js";
import { electronProxyConfig, prepareDesktopNetwork, proxyCredentials } from "./network.js";
import { runElectronOffscreenWebPlaytest } from "./offscreen-web-runner.js";
import { DesktopSafeCredentialVault } from "./safe-credentials.js";

const desktopDir = path.dirname(fileURLToPath(import.meta.url));
const repoOrAppRoot = path.resolve(desktopDir, "../..");
const useBuiltRenderer = app.isPackaged || process.argv.includes("--built-renderer");
const devRendererOrigin = `http://127.0.0.1:${DEFAULT_RENDERER_PORT}`;

let mainWindow: BrowserWindow | null = null;
const trustedStudioChildWindows = new Set<BrowserWindow>();
let supervisor: DaemonSupervisor | null = null;
let vault: DesktopSafeCredentialVault | null = null;
let godotWindowHost: GodotNativeWindowHost | null = null;
let gameKeyboardLocked = false;
/** 进行中的网页账号登录（同一时间只允许一个登录窗口，重复点击复用同一流程） */
let pendingAccountSignIn: Promise<MeowaAccountSignInResult | null> | null = null;

/** 严格校验 IPC 消息发送方必须为主窗口或受信任弹出副屏窗口的顶层主 Frame，拒绝任何内嵌子 Frame 调用特权接口 */
function assertTrustedMainFrame(event: IpcMainEvent | IpcMainInvokeEvent): void {
  const isMain = Boolean(mainWindow && event.sender === mainWindow.webContents);
  const matchingChild = [...trustedStudioChildWindows].find(
    (w) => !w.isDestroyed() && w.webContents === event.sender,
  );
  if (!isMain && !matchingChild) {
    throw new Error("安全拒绝：非受信任工作台窗口来源的 IPC 请求");
  }
  const ownerContents = isMain ? mainWindow!.webContents : matchingChild!.webContents;
  if (event.senderFrame !== ownerContents.mainFrame) {
    throw new Error("安全拒绝：非顶层 Frame 禁止访问桌面宿主特权桥");
  }
}

function registerIpcHandlers(): void {
  ipcMain.on(DESKTOP_IPC_CHANNELS.getRuntimeSync, (event) => {
    try {
      assertTrustedMainFrame(event);
      const state = supervisor?.getState();
      event.returnValue = state
        ? {
            url: state.url,
            token: state.token,
            godotHwndSupported: Boolean(godotWindowHost?.supported),
          }
        : null;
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
    godotWindowHost?.disposeAllSlots();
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

  ipcMain.handle(DESKTOP_IPC_CHANNELS.pickExecutable, async (event) => {
    assertTrustedMainFrame(event);
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ["openFile"],
      ...(process.platform === "win32"
        ? { filters: [{ name: "Executable", extensions: ["exe", "cmd", "bat"] }] }
        : {}),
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

  ipcMain.handle(DESKTOP_IPC_CHANNELS.openExternalUrl, async (event, url: string) => {
    assertTrustedMainFrame(event);
    if (typeof url === "string" && /^https?:\/\//iu.test(url.trim())) {
      await shell.openExternal(url.trim());
    }
  });

  ipcMain.handle(DESKTOP_IPC_CHANNELS.setGameKeyboardLock, (event, locked: boolean) => {
    assertTrustedMainFrame(event);
    gameKeyboardLocked = Boolean(locked);
  });

  ipcMain.handle(
    DESKTOP_IPC_CHANNELS.godotAttach,
    async (
      event,
      projectId: string,
      attachment: string,
      target: { pid: number; windowHandle?: number | null },
      layout: GodotNativeWindowLayout,
    ) => {
      assertTrustedMainFrame(event);
      if (!mainWindow || !godotWindowHost) return false;
      return godotWindowHost.attach(projectId, attachment, mainWindow, target, layout);
    },
  );

  ipcMain.handle(
    DESKTOP_IPC_CHANNELS.godotLayout,
    async (event, projectId: string, attachment: string, layout: GodotNativeWindowLayout) => {
      assertTrustedMainFrame(event);
      await godotWindowHost?.layout(projectId, attachment, layout);
    },
  );

  ipcMain.handle(
    DESKTOP_IPC_CHANNELS.godotDetach,
    async (event, projectId: string, attachment: string) => {
      assertTrustedMainFrame(event);
      await godotWindowHost?.detach(projectId, attachment);
    },
  );

  ipcMain.handle(DESKTOP_IPC_CHANNELS.godotFocusChild, async (event, projectId: string) => {
    assertTrustedMainFrame(event);
    await godotWindowHost?.focusChild(projectId);
  });

  ipcMain.handle(DESKTOP_IPC_CHANNELS.godotFocusHost, async (event) => {
    assertTrustedMainFrame(event);
    if (mainWindow) {
      await godotWindowHost?.focusParent(mainWindow);
    }
  });

  // 自绘标签栏窗口控制：仅接受白名单动作，且只作用于发起请求的受信任窗口
  ipcMain.handle(DESKTOP_IPC_CHANNELS.windowControl, (event, action: unknown) => {
    assertTrustedMainFrame(event);
    if (!DESKTOP_WINDOW_ACTIONS.includes(action as DesktopWindowAction)) {
      throw new Error("安全拒绝：未知的窗口控制动作");
    }
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    applyWindowAction(win, action as DesktopWindowAction);
  });

  ipcMain.handle(DESKTOP_IPC_CHANNELS.getWindowState, (event): DesktopWindowState => {
    assertTrustedMainFrame(event);
    const win = BrowserWindow.fromWebContents(event.sender);
    return readWindowState(win);
  });

  // Meowa 网页账号登录：弹出网页登录窗口，登录成功后返回为本机签发的 API Key
  ipcMain.handle(DESKTOP_IPC_CHANNELS.meowaAccountSignIn, async (event, options: unknown) => {
    assertTrustedMainFrame(event);
    const raw = (options ?? {}) as { cloudBaseUrl?: unknown; locale?: unknown };
    if (typeof raw.cloudBaseUrl !== "string" || !/^https?:\/\//iu.test(raw.cloudBaseUrl.trim())) {
      throw new Error("安全拒绝：云服务地址必须为 http(s)");
    }
    if (!pendingAccountSignIn) {
      pendingAccountSignIn = runMeowaAccountSignIn(BrowserWindow.fromWebContents(event.sender), {
        cloudBaseUrl: raw.cloudBaseUrl.trim(),
        ...(typeof raw.locale === "string" ? { locale: raw.locale } : {}),
      }).finally(() => {
        pendingAccountSignIn = null;
      });
    }
    return pendingAccountSignIn;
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

/** 读取窗口最大化 / 焦点状态（窗口不存在时返回默认值） */
function readWindowState(win: BrowserWindow | null): DesktopWindowState {
  if (!win || win.isDestroyed()) return { maximized: false, focused: false };
  return { maximized: win.isMaximized(), focused: win.isFocused() };
}

/** 执行标签栏 / 应用菜单发起的窗口动作 */
function applyWindowAction(win: BrowserWindow, action: DesktopWindowAction): void {
  const contents = win.webContents;
  switch (action) {
    case "minimize":
      win.minimize();
      break;
    case "toggleMaximize":
      if (win.isMaximized()) win.unmaximize();
      else win.maximize();
      break;
    case "close":
      win.close();
      break;
    case "reload":
      contents.reload();
      break;
    case "toggleDevTools":
      contents.toggleDevTools();
      break;
    case "zoomIn":
      contents.setZoomLevel(Math.min(contents.getZoomLevel() + 0.5, 3));
      break;
    case "zoomOut":
      contents.setZoomLevel(Math.max(contents.getZoomLevel() - 0.5, -3));
      break;
    case "zoomReset":
      contents.setZoomLevel(0);
      break;
    case "undo":
      contents.undo();
      break;
    case "redo":
      contents.redo();
      break;
  }
}

/**
 * 隐藏的应用菜单：只保留编辑与视图快捷键（复制粘贴 / 重新加载 / 开发者工具 / 缩放），
 * 不再提供默认菜单的 Ctrl+W 关闭窗口——Ctrl+W 由渲染层用于关闭项目标签页。
 * 菜单栏本身不显示，入口统一收敛到自绘标签栏的 ⌄ 应用菜单。
 */
function installHiddenApplicationMenu(): void {
  const menu = Menu.buildFromTemplate([
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
  ]);
  Menu.setApplicationMenu(menu);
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
    backgroundColor: "#141414",
    // 隐藏系统标题栏，由渲染层自绘多项目标签栏与窗口控制按钮（保留系统缩放边框与贴靠）
    titleBarStyle: "hidden",
    ...(process.platform === "darwin" ? { trafficLightPosition: { x: 14, y: 16 } } : {}),
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(desktopDir, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // 游戏视口独占键盘期间拦截 Electron 默认菜单快捷键（如 Ctrl+R / Ctrl+W 误杀工作台）
  win.webContents.on("before-input-event", (event, input) => {
    if (!gameKeyboardLocked) return;
    const mod = input.control || input.meta;
    if (mod && (input.code === "KeyR" || input.code === "KeyW" || input.code === "F5")) {
      event.preventDefault();
    }
  });

  win.webContents.setWindowOpenHandler(({ url, frameName }) =>
    handleStudioWindowOpen({
      url,
      frameName,
      preloadPath: path.join(desktopDir, "preload.cjs"),
      allowedStudioOrigin: useBuiltRenderer ? undefined : devRendererOrigin,
    }),
  );

  win.webContents.on("did-create-window", (childWin, details) => {
    if (details.frameName === "meowa-workbench-popout") {
      trustedStudioChildWindows.add(childWin);
      childWin.once("closed", () => {
        trustedStudioChildWindows.delete(childWin);
      });
    }
  });

  // 菜单栏不显示（快捷键仍生效），且不会因按 Alt 弹出
  win.setMenuBarVisibility(false);

  // 最大化 / 焦点变化推送给标签栏，用于切换窗口按钮图标
  const pushWindowState = () => {
    if (!win.isDestroyed()) {
      win.webContents.send(DESKTOP_IPC_CHANNELS.windowStateChanged, readWindowState(win));
    }
  };
  win.on("maximize", pushWindowState);
  win.on("unmaximize", pushWindowState);
  win.on("enter-full-screen", pushWindowState);
  win.on("leave-full-screen", pushWindowState);
  win.on("focus", pushWindowState);
  win.on("blur", pushWindowState);

  const syncNativeWindow = () => {
    godotWindowHost?.synchronize();
  };
  win.on("move", syncNativeWindow);
  win.on("resize", syncNativeWindow);
  win.on("minimize", syncNativeWindow);
  win.on("restore", syncNativeWindow);
  win.on("show", syncNativeWindow);
  win.on("hide", syncNativeWindow);

  mainWindow = win;

  if (useBuiltRenderer) {
    await win.loadFile(path.join(repoOrAppRoot, "dist", "renderer", "index.html"));
  } else {
    await win.loadURL(devRendererOrigin);
  }

  win.on("closed", () => {
    godotWindowHost?.disposeAllSlots();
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
  godotWindowHost?.shutdown();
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
  const studioDataDir = path.join(userDataDir, "studio-data");

  // 使用独立的 system-proxy Session 探测操作系统代理，确保不受应用手动代理设置污染，且支持随时 forceReloadProxyConfig 刷新
  const systemProxySession = session.fromPartition("meowa-system-proxy", { cache: false });
  await systemProxySession.setProxy({ mode: "system" });

  const resolveSystemProxy = async (): Promise<string> => {
    await systemProxySession.forceReloadProxyConfig();
    return systemProxySession.resolveProxy(SYSTEM_PROXY_TARGET);
  };

  const managedSessions = new Set<Session>([session.defaultSession]);
  let activeDesktopProxy: EffectiveNetworkProxy = {
    source: "direct",
    noProxy: "127.0.0.1,localhost,.localhost,::1,[::1]",
  };
  let activeProxyConfig = electronProxyConfig(activeDesktopProxy);

  const applyDesktopProxy = async (next: EffectiveNetworkProxy): Promise<void> => {
    activeDesktopProxy = next;
    activeProxyConfig = electronProxyConfig(next);
    await Promise.all(
      [...managedSessions].map((targetSession) =>
        targetSession.setProxy(activeProxyConfig).catch(() => undefined),
      ),
    );
  };

  app.on("session-created", (createdSession) => {
    if (createdSession === systemProxySession) return;
    managedSessions.add(createdSession);
    void createdSession.setProxy(activeProxyConfig).catch(() => undefined);
  });

  app.on("login", (event, _webContents, _request, authInfo, callback) => {
    if (!authInfo.isProxy) return;
    const creds = proxyCredentials(activeDesktopProxy, authInfo.host, authInfo.port);
    if (!creds) return;
    event.preventDefault();
    callback(creds.username, creds.password);
  });

  const initialNetwork = await prepareDesktopNetwork({
    dataDirectory: studioDataDir,
    environment: process.env,
    resolveProxy: async (url) => {
      await systemProxySession.forceReloadProxyConfig();
      return systemProxySession.resolveProxy(url);
    },
  });
  await applyDesktopProxy(initialNetwork.active);

  vault = new DesktopSafeCredentialVault(userDataDir);
  godotWindowHost = new GodotNativeWindowHost();
  supervisor = new DaemonSupervisor({
    daemonEntryJs: path.join(desktopDir, "..", "daemon", "server.js"),
    dataDirectory: studioDataDir,
    allowedOrigins: useBuiltRenderer ? ["file://", "null"] : [devRendererOrigin],
    // 每次启动/重启守护进程时重新探测操作系统代理，避免用户开启代理后重启仍拿到旧快照
    resolveExtraEnv: async () => {
      const prepared = await prepareDesktopNetwork({
        dataDirectory: studioDataDir,
        environment: process.env,
        resolveProxy: async (url) => {
          await systemProxySession.forceReloadProxyConfig();
          return systemProxySession.resolveProxy(url);
        },
      });
      await applyDesktopProxy(prepared.active);
      return prepared.extraEnv;
    },
    resolveSystemProxy,
    onNetworkProxyApplied: applyDesktopProxy,
    vault,
    offscreenPlaytestRunner: (params) => runElectronOffscreenWebPlaytest(params),
  });

  supervisor.onStateChanged((state) => {
    mainWindow?.webContents.send(DESKTOP_IPC_CHANNELS.runtimeStateChanged, state);
  });

  registerIpcHandlers();
  installHiddenApplicationMenu();
  await supervisor.start();
  await createStudioWindow();
});
