// Electron 主进程入口：管理主窗口生命周期、meowa-app 安全协议托管、顶层 Frame 权限校验、加密凭证库、Godot 原生 HWND 宿主与本地守护进程监督
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  net,
  protocol,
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
import { DesktopRollingLogger } from "./desktop-logger.js";
import { GodotNativeWindowHost } from "./godot-window-host.js";
import { runMeowaAccountSignIn, type MeowaAccountSignInResult } from "./meowa-account-sign-in.js";
import { handleStudioWindowOpen, resolveStudioUrlOrigin } from "./meowa-game-sign-in.js";
import { electronProxyConfig, prepareDesktopNetwork, proxyCredentials } from "./network.js";
import { runElectronOffscreenWebPlaytest } from "./offscreen-web-runner.js";
import { DesktopSafeCredentialVault } from "./safe-credentials.js";
import { checkForDesktopUpdate } from "./update-checker.js";

const desktopDir = path.dirname(fileURLToPath(import.meta.url));
const repoOrAppRoot = path.resolve(desktopDir, "../..");
const builtRendererDir = path.join(repoOrAppRoot, "dist", "renderer");
const useBuiltRenderer = app.isPackaged || process.argv.includes("--built-renderer");
const devRendererOrigin = `http://127.0.0.1:${DEFAULT_RENDERER_PORT}`;
/** 打包态前端专用受控安全协议源（彻底取代 file://，避免放行 Origin: null 绕过本地 Daemon CORS/Origin 校验） */
const STUDIO_APP_SCHEME = "meowa-app";
const STUDIO_APP_ORIGIN = `${STUDIO_APP_SCHEME}://studio`;
const studioOrigin = useBuiltRenderer ? STUDIO_APP_ORIGIN : devRendererOrigin;
const allowDevToolsInCurrentBuild = !app.isPackaged || process.env.MEOWA_ALLOW_DEVTOOLS === "1";

// 必须在 app.whenReady() 前将自定义协议注册为标准安全特权源，支持 fetch/ESModule/localStorage
protocol.registerSchemesAsPrivileged([
  {
    scheme: STUDIO_APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

/** 解析桌面窗口图标路径（兼容打包态 extraResources 与本地开发态） */
function resolveWindowIconPath(): string | undefined {
  const electronRes = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const iconNames = process.platform === "win32" ? ["icon.ico", "icon.png"] : ["icon.png", "icon.icns"];
  const roots = [electronRes, path.join(repoOrAppRoot, "resources")].filter(
    (p): p is string => Boolean(p),
  );
  for (const root of roots) {
    for (const name of iconNames) {
      const candidate = path.join(root, name);
      if (existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

/** 注册 meowa-app://studio 只读静态托管协议，严格限制仅读取 dist/renderer 内文件 */
function registerStudioAppProtocol(): void {
  protocol.handle(STUDIO_APP_SCHEME, async (request) => {
    let parsed: URL;
    try {
      parsed = new URL(request.url);
    } catch {
      return new Response("Bad Request", { status: 400 });
    }
    if (parsed.hostname !== "studio") {
      return new Response("Forbidden", { status: 403 });
    }
    const rawRel = decodeURIComponent(parsed.pathname).replace(/^\/+/u, "") || "index.html";
    const resolved = path.resolve(builtRendererDir, rawRel);
    const relCheck = path.relative(builtRendererDir, resolved);
    if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
      return new Response("Forbidden", { status: 403 });
    }
    return net.fetch(pathToFileURL(resolved).toString());
  });
}

let mainWindow: BrowserWindow | null = null;
const trustedStudioChildWindows = new Set<BrowserWindow>();
let supervisor: DaemonSupervisor | null = null;
let vault: DesktopSafeCredentialVault | null = null;
let godotWindowHost: GodotNativeWindowHost | null = null;
let desktopLogger: DesktopRollingLogger | null = null;
let logsDirectoryPath: string | null = null;
let gameKeyboardLocked = false;

/** 记录主进程致命错误日志，防止后台静默挂死 */
function recordFatalDesktopError(stage: string, err: unknown): void {
  const detail = err instanceof Error ? err.stack ?? err.message : String(err);
  desktopLogger?.write("ERROR", `[${stage}] ${detail}`);
  console.error(`[Meowa Desktop] ${stage}:`, err);
}

process.on("uncaughtException", (err) => {
  recordFatalDesktopError("uncaughtException", err);
});

process.on("unhandledRejection", (reason) => {
  recordFatalDesktopError("unhandledRejection", reason);
});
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
      const resolved = path.resolve(targetPath.trim());
      try {
        const info = statSync(resolved);
        // 目录用系统文件管理器打开；普通文件仅高亮定位而不直接执行（防止 Windows 意外启动 .exe/.bat）
        if (info.isDirectory()) {
          await shell.openPath(resolved);
        } else {
          shell.showItemInFolder(resolved);
        }
      } catch {
        // 路径不存在时静默忽略
      }
    }
  });

  ipcMain.handle(DESKTOP_IPC_CHANNELS.openExternalUrl, async (event, url: string) => {
    assertTrustedMainFrame(event);
    if (typeof url === "string" && /^https?:\/\//iu.test(url.trim())) {
      await shell.openExternal(url.trim());
    }
  });

  ipcMain.handle(DESKTOP_IPC_CHANNELS.openLogsFolder, async (event) => {
    assertTrustedMainFrame(event);
    const dir = logsDirectoryPath ?? path.join(app.getPath("userData"), "logs");
    try {
      mkdirSync(dir, { recursive: true });
      await shell.openPath(dir);
    } catch (err) {
      desktopLogger?.write(
        "WARN",
        `打开日志目录失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  });

  // 在操作系统外部终端中打开当前工程目录（严禁使用 shell: true，防止路径注入）
  ipcMain.handle(DESKTOP_IPC_CHANNELS.openExternalTerminal, async (event, dirPath: string) => {
    assertTrustedMainFrame(event);
    if (typeof dirPath !== "string" || !dirPath.trim()) {
      return { launched: false, error: "Invalid directory path" };
    }
    const resolved = path.resolve(dirPath.trim());
    try {
      const info = statSync(resolved);
      const targetDir = info.isDirectory() ? resolved : path.dirname(resolved);
      const cleanEnv = { ...process.env };
      delete cleanEnv.ELECTRON_RUN_AS_NODE;

      if (process.platform === "win32") {
        // 优先使用 Windows Terminal (wt.exe)，否则回退系统 PowerShell
        const localAppData = process.env.LOCALAPPDATA ?? "";
        const wtCandidate = localAppData
          ? path.join(localAppData, "Microsoft", "WindowsApps", "wt.exe")
          : "";
        if (wtCandidate && existsSync(wtCandidate)) {
          const child = spawn(wtCandidate, ["-d", targetDir], {
            detached: true,
            stdio: "ignore",
            env: cleanEnv,
          });
          child.unref();
          return { launched: true };
        }
        const psExe = path.join(
          process.env.SystemRoot || "C:\\Windows",
          "System32",
          "WindowsPowerShell",
          "v1.0",
          "powershell.exe",
        );
        const child = spawn(psExe, ["-NoExit"], {
          cwd: targetDir,
          detached: true,
          stdio: "ignore",
          env: cleanEnv,
        });
        child.unref();
        return { launched: true };
      }

      if (process.platform === "darwin") {
        const child = spawn("open", ["-a", "Terminal", targetDir], {
          detached: true,
          stdio: "ignore",
          env: cleanEnv,
        });
        child.unref();
        return { launched: true };
      }

      const linuxTerms: ReadonlyArray<readonly [string, readonly string[]]> = [
        ["x-terminal-emulator", ["--working-directory", targetDir]],
        ["gnome-terminal", ["--working-directory", targetDir]],
        ["konsole", ["--workdir", targetDir]],
      ];
      for (const [cmd, args] of linuxTerms) {
        const pathDirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
        const found = pathDirs.map((d) => path.join(d, cmd)).find((p) => existsSync(p));
        if (found) {
          const child = spawn(found, [...args], {
            cwd: targetDir,
            detached: true,
            stdio: "ignore",
            env: cleanEnv,
          });
          child.unref();
          return { launched: true };
        }
      }
      return { launched: false, error: "No supported external terminal found" };
    } catch (err) {
      return { launched: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  // 在本机已安装的外部 IDE（VS Code / Cursor / Antigravity）中打开工程目录或文件
  ipcMain.handle(
    DESKTOP_IPC_CHANNELS.openInExternalEditor,
    async (
      event,
      targetPath: string,
      preferred?: "auto" | "vscode" | "cursor" | "antigravity",
    ) => {
      assertTrustedMainFrame(event);
      if (typeof targetPath !== "string" || !targetPath.trim()) {
        return { launched: false, error: "Invalid path" };
      }
      const resolved = path.resolve(targetPath.trim());
      if (!existsSync(resolved)) {
        return { launched: false, error: "Path does not exist" };
      }

      const cleanEnv = { ...process.env };
      delete cleanEnv.ELECTRON_RUN_AS_NODE;

      const resolveEditorCandidates = (): ReadonlyArray<{
        readonly id: "cursor" | "vscode" | "antigravity";
        readonly name: string;
        readonly paths: readonly string[];
      }> => {
        const localAppData = process.env.LOCALAPPDATA ?? "";
        const programFiles = process.env.ProgramFiles ?? "C:\\Program Files";
        const pathDirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
        const findInPath = (names: readonly string[]): string[] =>
          pathDirs.flatMap((d) =>
            names.map((n) => path.join(d, n)).filter((p) => existsSync(p)),
          );

        if (process.platform === "win32") {
          return [
            {
              id: "cursor",
              name: "Cursor",
              paths: [
                ...(localAppData
                  ? [path.join(localAppData, "Programs", "cursor", "Cursor.exe")]
                  : []),
                ...findInPath(["Cursor.exe"]),
              ],
            },
            {
              id: "vscode",
              name: "VS Code",
              paths: [
                ...(localAppData
                  ? [path.join(localAppData, "Programs", "Microsoft VS Code", "Code.exe")]
                  : []),
                path.join(programFiles, "Microsoft VS Code", "Code.exe"),
                ...findInPath(["Code.exe"]),
              ],
            },
            {
              id: "antigravity",
              name: "Antigravity",
              paths: [
                ...(localAppData
                  ? [path.join(localAppData, "Programs", "Antigravity", "Antigravity.exe")]
                  : []),
                ...findInPath(["Antigravity.exe"]),
              ],
            },
          ];
        }

        if (process.platform === "darwin") {
          return [
            {
              id: "cursor",
              name: "Cursor",
              paths: ["/Applications/Cursor.app", ...findInPath(["cursor"])],
            },
            {
              id: "vscode",
              name: "VS Code",
              paths: ["/Applications/Visual Studio Code.app", ...findInPath(["code"])],
            },
            {
              id: "antigravity",
              name: "Antigravity",
              paths: ["/Applications/Antigravity.app", ...findInPath(["antigravity", "agy"])],
            },
          ];
        }

        return [
          { id: "cursor", name: "Cursor", paths: findInPath(["cursor"]) },
          { id: "vscode", name: "VS Code", paths: findInPath(["code"]) },
          { id: "antigravity", name: "Antigravity", paths: findInPath(["antigravity", "agy"]) },
        ];
      };

      const allCandidates = resolveEditorCandidates();
      const ordered =
        preferred && preferred !== "auto"
          ? allCandidates.filter((c) => c.id === preferred)
          : allCandidates;

      for (const candidate of ordered) {
        const bin = candidate.paths.find((p) => existsSync(p));
        if (!bin) continue;
        try {
          if (process.platform === "darwin" && bin.endsWith(".app")) {
            const child = spawn("open", ["-a", bin, resolved], {
              detached: true,
              stdio: "ignore",
              env: cleanEnv,
            });
            child.unref();
          } else {
            const child = spawn(bin, [resolved], {
              detached: true,
              stdio: "ignore",
              env: cleanEnv,
            });
            child.unref();
          }
          return { launched: true, editorName: candidate.name };
        } catch {
          // 尝试下一个可用编辑器
        }
      }

      return { launched: false, error: "未检测到已安装的 VS Code / Cursor / Antigravity" };
    },
  );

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

  // 系统原生项目删除二次确认弹窗：仅在用户点击确认后由主进程签发绑定参数的一次性票据
  ipcMain.handle(DESKTOP_IPC_CHANNELS.confirmProjectDeletion, async (event, rawOptions: unknown) => {
    assertTrustedMainFrame(event);
    if (!supervisor) throw new Error("守护进程监督器尚未初始化");
    const opts = (rawOptions ?? {}) as {
      projectId?: unknown;
      projectName?: unknown;
      deleteCloud?: unknown;
      moveLocalToTrash?: unknown;
      title?: unknown;
      message?: unknown;
      detail?: unknown;
      confirmLabel?: unknown;
      cancelLabel?: unknown;
    };
    const projectId = typeof opts.projectId === "string" ? opts.projectId.trim() : "";
    if (!projectId) {
      throw new Error("缺少有效的 projectId");
    }
    const deleteCloud = Boolean(opts.deleteCloud);
    const moveLocalToTrash = Boolean(opts.moveLocalToTrash);
    const ownerWin = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
    const cancelLabel = typeof opts.cancelLabel === "string" && opts.cancelLabel ? opts.cancelLabel : "Cancel";
    const confirmLabel = typeof opts.confirmLabel === "string" && opts.confirmLabel ? opts.confirmLabel : "Delete";
    const title = typeof opts.title === "string" && opts.title ? opts.title : APP_DISPLAY_NAME;
    const message =
      typeof opts.message === "string" && opts.message
        ? opts.message
        : `Delete project "${typeof opts.projectName === "string" ? opts.projectName : projectId}"?`;
    const detail = typeof opts.detail === "string" ? opts.detail : undefined;

    const result = ownerWin
      ? await dialog.showMessageBox(ownerWin, {
          type: "warning",
          buttons: [cancelLabel, confirmLabel],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
          title,
          message,
          ...(detail ? { detail } : {}),
        })
      : await dialog.showMessageBox({
          type: "warning",
          buttons: [cancelLabel, confirmLabel],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
          title,
          message,
          ...(detail ? { detail } : {}),
        });

    if (result.response !== 1) {
      return { confirmed: false as const };
    }
    return {
      confirmed: true as const,
      electronTicket: supervisor.mintProjectDeleteTicket({
        projectId,
        deleteCloud,
        moveLocalToTrash,
      }),
    };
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
      if (allowDevToolsInCurrentBuild) {
        contents.toggleDevTools();
      }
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
        ...(allowDevToolsInCurrentBuild
          ? ([{ role: "forceReload" }, { role: "toggleDevTools" }] as Electron.MenuItemConstructorOptions[])
          : []),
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

  const windowIconPath = resolveWindowIconPath();
  const win = new BrowserWindow({
    title: APP_DISPLAY_NAME,
    ...(windowIconPath ? { icon: windowIconPath } : {}),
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

  // 禁止主窗口导航跳出受控工作台源，防止外部页面获得主窗口上下文
  win.webContents.on("will-navigate", (event, targetUrl) => {
    try {
      if (resolveStudioUrlOrigin(new URL(targetUrl)) !== studioOrigin) {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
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
      allowedStudioOrigin: studioOrigin,
    }),
  );

  win.webContents.on("did-create-window", (childWin, details) => {
    if (details.frameName === "meowa-workbench-popout") {
      trustedStudioChildWindows.add(childWin);
      childWin.webContents.on("render-process-gone", (_e, goneDetails) => {
        desktopLogger?.write(
          "ERROR",
          `弹出副屏渲染进程异常退出: reason=${goneDetails.reason}, exitCode=${String(goneDetails.exitCode)}`,
        );
      });
      childWin.once("closed", () => {
        trustedStudioChildWindows.delete(childWin);
      });
    }
  });

  // 记录主窗口渲染进程崩溃或卡死事件，便于事后从 desktop.log 排障
  win.webContents.on("render-process-gone", (_e, details) => {
    desktopLogger?.write(
      "ERROR",
      `主窗口渲染进程异常退出: reason=${details.reason}, exitCode=${String(details.exitCode)}`,
    );
  });
  win.on("unresponsive", () => {
    desktopLogger?.write("WARN", "主窗口渲染进程暂时无响应 (unresponsive)");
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
    await win.loadURL(`${STUDIO_APP_ORIGIN}/index.html`);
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
  desktopLogger?.flushRaw();
  // 无论守护进程处于 ready、starting 还是 crashed，退出前均执行优雅停止与孙进程树回收
  if (supervisor && supervisor.getState().status !== "stopped") {
    event.preventDefault();
    const currentSupervisor = supervisor;
    supervisor = null;
    void currentSupervisor.stop().finally(() => {
      desktopLogger?.flushRaw();
      app.exit(0);
    });
  }
});

void app.whenReady().then(async () => {
  const userDataDir = app.getPath("userData");
  const studioDataDir = path.join(userDataDir, "studio-data");
  const logsDir = path.join(userDataDir, "logs");
  logsDirectoryPath = logsDir;
  desktopLogger = new DesktopRollingLogger(logsDir, "desktop.log");
  const daemonLogger = new DesktopRollingLogger(logsDir, "daemon.log");
  desktopLogger.write("INFO", `Meowa Desktop 启动 (packaged=${String(app.isPackaged)})`);

  // 默认拒绝工作台主 Session 下未经授权的硬件/媒体权限请求（摄像头/麦克风/定位/通知）
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => {
    callback(false);
  });
  if (useBuiltRenderer) {
    registerStudioAppProtocol();
  }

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
  // 首启复用本次探测结果避免连续探测两次系统代理；后续手动重启仍会重新探测最新代理
  let pendingInitialNetwork: typeof initialNetwork | null = initialNetwork;

  vault = new DesktopSafeCredentialVault(userDataDir);
  godotWindowHost = new GodotNativeWindowHost();
  supervisor = new DaemonSupervisor({
    daemonEntryJs: path.join(desktopDir, "..", "daemon", "server.js"),
    dataDirectory: studioDataDir,
    allowedOrigins: [studioOrigin],
    // 每次重启守护进程时重新探测操作系统代理，首启直接消费初始快照避免重复探测
    resolveExtraEnv: async () => {
      if (pendingInitialNetwork) {
        const reused = pendingInitialNetwork;
        pendingInitialNetwork = null;
        return reused.extraEnv;
      }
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
    offscreenPlaytestRunner: (params) =>
      runElectronOffscreenWebPlaytest({
        ...params,
        // 离屏试玩结束后立即移出一次性 Session 引用，防止 managedSessions 随试玩次数无限增长
        onSessionDisposed: (ephemeralSession) => {
          managedSessions.delete(ephemeralSession);
        },
      }),
    trashDirectory: async (realDirPath) => {
      const managedRoot = realpathSync(path.join(studioDataDir, "workspaces"));
      const targetReal = realpathSync(realDirPath);
      const rel = path.relative(managedRoot, targetReal);
      if (
        !rel ||
        rel.startsWith("..") ||
        path.isAbsolute(rel) ||
        rel.split(path.sep).filter(Boolean).length !== 1
      ) {
        throw new Error("安全拒绝：仅允许将受管 workspaces 根目录下的直接子目录移入系统回收站");
      }
      await shell.trashItem(targetReal);
    },
    logger: daemonLogger,
    mirrorConsole: !app.isPackaged,
  });

  supervisor.onStateChanged((state) => {
    if (state.status === "ready") {
      desktopLogger?.write("INFO", `本地守护进程就绪: ${state.url} (gen=${String(state.generation)})`);
    } else if (state.status === "crashed") {
      desktopLogger?.write("ERROR", `本地守护进程异常退出: ${state.error ?? "unknown"}`);
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(DESKTOP_IPC_CHANNELS.runtimeStateChanged, state);
    }
    // 同步广播给所有受信任的弹出副屏窗口，避免 Daemon 重启后副屏仍持有过期端口与令牌
    for (const childWin of trustedStudioChildWindows) {
      if (!childWin.isDestroyed()) {
        childWin.webContents.send(DESKTOP_IPC_CHANNELS.runtimeStateChanged, state);
      }
    }
  });

  registerIpcHandlers();
  installHiddenApplicationMenu();
  await supervisor.start();
  const studioWin = await createStudioWindow();

  // 打包态启动后延迟 8 秒静默检查远端 latest.yml 更新，不阻塞冷启动首帧
  if (app.isPackaged || process.env.MEOWA_UPDATE_FEED_URL) {
    const updateTimer = setTimeout(() => {
      void checkForDesktopUpdate({ currentVersion: app.getVersion() })
        .then((notice) => {
          if (notice && !studioWin.isDestroyed()) {
            desktopLogger?.write("INFO", `发现新版本: v${notice.latestVersion}`);
            studioWin.webContents.send(DESKTOP_IPC_CHANNELS.updateAvailable, notice);
          }
        })
        .catch(() => undefined);
    }, 8_000);
    updateTimer.unref?.();
  }
}).catch(async (err) => {
  recordFatalDesktopError("startup", err);
  // 启动阶段异常退出前先停止可能已拉起的守护进程，避免留下后台孤儿进程
  const currentSupervisor = supervisor;
  supervisor = null;
  if (currentSupervisor) {
    await currentSupervisor.stop().catch(() => undefined);
  }
  desktopLogger?.flushRaw();
  dialog.showErrorBox(
    `${APP_DISPLAY_NAME} 启动失败`,
    `本地工作台服务启动异常，请查看日志目录后重试：\n\n${err instanceof Error ? err.message : String(err)}`,
  );
  app.exit(1);
});
