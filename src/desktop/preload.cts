// Electron 预加载隔离桥：仅向主窗口顶层 frame 暴露受控桌面宿主接口，严禁嵌入子页面或外部预览获取令牌
import { contextBridge, ipcRenderer } from "electron";
import { DESKTOP_IPC_CHANNELS } from "../shared/brand.js";
import type { SupervisedDaemonState } from "./daemon-supervisor.js";

export interface MeowaDesktopBridge {
  readonly platform: NodeJS.Platform;
  readonly runtime: {
    readonly daemonUrl: string;
    readonly token: string;
  };
  getRuntimeState(): Promise<SupervisedDaemonState>;
  restartRuntime(): Promise<SupervisedDaemonState>;
  onRuntimeStateChanged(listener: (state: SupervisedDaemonState) => void): () => void;
  pickDirectory(): Promise<string | null>;
  openExternalPath(targetPath: string): Promise<void>;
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
  } | null;

  if (!initialRuntime?.url || !initialRuntime?.token) {
    throw new Error("无法从桌面主进程获取受保护的本地守护进程连接信息");
  }

  const bridge: MeowaDesktopBridge = Object.freeze({
    platform: process.platform,
    runtime: Object.freeze({
      daemonUrl: initialRuntime.url,
      token: initialRuntime.token,
    }),
    getRuntimeState: () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.getRuntimeState) as Promise<SupervisedDaemonState>,
    restartRuntime: () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.restartRuntime) as Promise<SupervisedDaemonState>,
    onRuntimeStateChanged: (listener: (state: SupervisedDaemonState) => void) => {
      const handler = (_evt: Electron.IpcRendererEvent, state: SupervisedDaemonState) =>
        listener(state);
      ipcRenderer.on(DESKTOP_IPC_CHANNELS.runtimeStateChanged, handler);
      return () => {
        ipcRenderer.removeListener(DESKTOP_IPC_CHANNELS.runtimeStateChanged, handler);
      };
    },
    pickDirectory: () =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.pickDirectory) as Promise<string | null>,
    openExternalPath: (targetPath: string) =>
      ipcRenderer.invoke(DESKTOP_IPC_CHANNELS.openExternalPath, targetPath) as Promise<void>,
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
