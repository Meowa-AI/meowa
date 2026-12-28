// Electron 预加载隔离桥：仅向主窗口顶层 frame 暴露受控桌面宿主接口与 Godot 原生子窗口挂载桥
import { contextBridge, ipcRenderer } from "electron";
import {
  DESKTOP_IPC_CHANNELS,
  type DesktopWindowAction,
  type DesktopWindowState,
} from "../shared/brand.js";
import type { DesktopGodotWindowBridge, GodotNativeWindowLayout } from "../shared/godot.js";
import type { SupervisedDaemonState } from "./daemon-supervisor.js";
import type { DesktopUpdateNotice } from "./update-checker.js";

export interface MeowaDesktopBridge {
  readonly platform: NodeJS.Platform;
  readonly runtime: {
    readonly daemonUrl: string;
    readonly token: string;
  };
  readonly godotWindow: DesktopGodotWindowBridge;
  getRuntimeState(): Promise<SupervisedDaemonState>;
  restartRuntime(): Promise<SupervisedDaemonState>;
  onRuntimeStateChanged(listener: (state: SupervisedDaemonState) => void): () => void;
  onUpdateAvailable(listener: (notice: DesktopUpdateNotice) => void): () => void;
  pickDirectory(): Promise<string | null>;
  pickExecutable(): Promise<string | null>;
  openExternalPath(targetPath: string): Promise<void>;
  openExternalUrl(url: string): Promise<void>;
  /** 在系统外部终端中打开指定目录 */
  openExternalTerminal(dirPath: string): Promise<{ readonly launched: boolean; readonly error?: string }>;
  /** 在本机外部 IDE（VS Code / Cursor / Antigravity）中打开目录或文件 */
  openInExternalEditor(
    targetPath: string,
    preferred?: "auto" | "vscode" | "cursor" | "antigravity",
  ): Promise<{ readonly launched: boolean; readonly editorName?: string; readonly error?: string }>;
  /** 在系统文件管理器中打开本地日志目录（desktop.log / daemon.log） */
  openLogsFolder(): Promise<void>;
  setGameKeyboardLock(locked: boolean): Promise<void>;
  /** 弹出 Meowa 网页账号登录窗口；登录成功返回本机专属 API Key，用户关闭窗口返回 null */
  signInMeowaAccount(options: {
    readonly cloudBaseUrl: string;
    readonly locale?: string;
  }): Promise<{ readonly apiKey: string; readonly email?: string } | null>;
  /** 弹出系统原生项目删除确认框并签发绑定项目与选项的短效一次性授权票据 */
  confirmProjectDeletion(options: {
    readonly projectId: string;
    readonly projectName: string;
    readonly deleteCloud: boolean;
    readonly moveLocalToTrash: boolean;
    readonly title?: string;
    readonly message?: string;
    readonly detail?: string;
    readonly confirmLabel?: string;
    readonly cancelLabel?: string;
  }): Promise<{ readonly confirmed: boolean; readonly electronTicket?: string }>;
  /** 自绘标签栏窗口控制 */
  readonly windowControls: {
    perform(action: DesktopWindowAction): Promise<void>;
    getState(): Promise<DesktopWindowState>;
    onStateChanged(listener: (state: DesktopWindowState) => void): () => void;
  };
  vault: {
    saveSecret(key: string, secret: string): Promise<void>;
    readSecret(key: string): Promise<string | null>;
    deleteSecret(key: string): Promise<void>;
  };
}

if (process.isMainFrame) {
  const initialRuntime = ipcRenderer.sendSync(DESKTOP_IPC_CHANNELS.getRuntimeSync) as {
    url?: string;
    token?: string;
    godotHwndSupported?: boolean;
  } | null;

  if (!initialRuntime?.url || !initialRuntime?.token) {
    throw new Error("无法从桌面主进程获取受保护的本地守护进程连接信息");
  }

  // 维护最新有效的守护进程连接信息，Daemon 崩溃重启分配新端口/新令牌时自动同步更新
  const liveRuntime = {
    daemonUrl: initialRuntime.url,
    token: initialRuntime.token,
  };
  ipcRenderer.on(
    DESKTOP_IPC_CHANNELS.runtimeStateChanged,
    (_evt: Electron.IpcRendererEvent, state: SupervisedDaemonState) => {
      if (state?.status === "ready" && state.url && state.token) {
        liveRuntime.daemonUrl = state.url;
        liveRuntime.token = state.token;
      }
    },
  );

  const godotWindow: DesktopGodotWindowBridge = Object.freeze({
    supported: Boolean(initialRuntime.godotHwndSupported),
    attach: (
      projectId: string,
      attachment: string,
      target: { readonly pid: number; readonly windowHandle?: number | null },
      layout: GodotNativeWindowLayout,
    ) =>
      ipcRenderer.invoke(
        DESKTOP_IPC_CHANNELS.godotAttach,
        projectId,
        attachment,
        target,
        layout,
      ) as Promise<boolean>,
    layout: (projectId: string, attachment: string, layout: GodotNativeWindowLayout) =>
      ipcRenderer.invoke(
        DESKTOP_IPC_CHANNELS.godotLayout,
        projectId,
        attachment,
        layout,
      ) as Promise<void>,
    detach: (projectId: string, attachment: string) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.godotDetach, projectId, attachment) as Promise<void>,
    focusChild: (projectId: string) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.godotFocusChild, projectId) as Promise<void>,
    focusHost: () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.godotFocusHost) as Promise<void>,
  });

  const bridge: MeowaDesktopBridge = Object.freeze({
    platform: process.platform,
    runtime: Object.freeze({
      get daemonUrl() {
        return liveRuntime.daemonUrl;
      },
      get token() {
        return liveRuntime.token;
      },
    }),
    godotWindow,
    getRuntimeState: () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.getRuntimeState) as Promise<SupervisedDaemonState>,
    restartRuntime: async () => {
      const next = (await ipcRenderer.invoke(
        DESKTOP_IPC_CHANNELS.restartRuntime,
      )) as SupervisedDaemonState;
      if (next?.status === "ready" && next.url && next.token) {
        liveRuntime.daemonUrl = next.url;
        liveRuntime.token = next.token;
      }
      return next;
    },
    onRuntimeStateChanged: (listener: (state: SupervisedDaemonState) => void) => {
      const handler = (_evt: Electron.IpcRendererEvent, state: SupervisedDaemonState) =>
        listener(state);
      ipcRenderer.on(DESKTOP_IPC_CHANNELS.runtimeStateChanged, handler);
      return () => {
        ipcRenderer.removeListener(DESKTOP_IPC_CHANNELS.runtimeStateChanged, handler);
      };
    },
    onUpdateAvailable: (listener: (notice: DesktopUpdateNotice) => void) => {
      const handler = (_evt: Electron.IpcRendererEvent, notice: DesktopUpdateNotice) =>
        listener(notice);
      ipcRenderer.on(DESKTOP_IPC_CHANNELS.updateAvailable, handler);
      return () => {
        ipcRenderer.removeListener(DESKTOP_IPC_CHANNELS.updateAvailable, handler);
      };
    },
    pickDirectory: () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.pickDirectory) as Promise<string | null>,
    pickExecutable: () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.pickExecutable) as Promise<string | null>,
    openExternalPath: (targetPath: string) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.openExternalPath, targetPath) as Promise<void>,
    openExternalUrl: (url: string) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.openExternalUrl, url) as Promise<void>,
    openExternalTerminal: (dirPath: string) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.openExternalTerminal, dirPath) as Promise<{
        readonly launched: boolean;
        readonly error?: string;
      }>,
    openInExternalEditor: (
      targetPath: string,
      preferred?: "auto" | "vscode" | "cursor" | "antigravity",
    ) =>
      ipcRenderer.invoke(
        DESKTOP_IPC_CHANNELS.openInExternalEditor,
        targetPath,
        preferred,
      ) as Promise<{
        readonly launched: boolean;
        readonly editorName?: string;
        readonly error?: string;
      }>,
    openLogsFolder: () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.openLogsFolder) as Promise<void>,
    setGameKeyboardLock: (locked: boolean) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.setGameKeyboardLock, locked) as Promise<void>,
    signInMeowaAccount: (options: { readonly cloudBaseUrl: string; readonly locale?: string }) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.meowaAccountSignIn, options) as Promise<{
        readonly apiKey: string;
        readonly email?: string;
      } | null>,
    confirmProjectDeletion: (
      options: Parameters<MeowaDesktopBridge["confirmProjectDeletion"]>[0],
    ) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.confirmProjectDeletion, options) as Promise<{
        readonly confirmed: boolean;
        readonly electronTicket?: string;
      }>,
    windowControls: Object.freeze({
      perform: (action: DesktopWindowAction) =>
        ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.windowControl, action) as Promise<void>,
      getState: () =>
        ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.getWindowState) as Promise<DesktopWindowState>,
      onStateChanged: (listener: (state: DesktopWindowState) => void) => {
        const handler = (_evt: Electron.IpcRendererEvent, state: DesktopWindowState) =>
          listener(state);
        ipcRenderer.on(DESKTOP_IPC_CHANNELS.windowStateChanged, handler);
        return () => {
          ipcRenderer.removeListener(DESKTOP_IPC_CHANNELS.windowStateChanged, handler);
        };
      },
    }),
    vault: Object.freeze({
      saveSecret: (key: string, secret: string) =>
        ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.saveSecret, key, secret) as Promise<void>,
      readSecret: (key: string) =>
        ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.readSecret, key) as Promise<string | null>,
      deleteSecret: (key: string) =>
        ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.deleteSecret, key) as Promise<void>,
    }),
  });

  contextBridge.exposeInMainWorld("meowaDesktop", bridge);
}
