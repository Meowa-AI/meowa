// Meowa 全局单一品牌、端口、IPC 通道与环境变量常量定义
// 集中收敛所有命名标识，严禁在各模块散落硬编码字符串

/** 产品展示名称 */
export const APP_DISPLAY_NAME = "Meowa Studio";

/** 应用内部短标识符（用于协议头、MCP 桥接名、窗口类名与配置目录） */
export const APP_SLUG = "meowa";

/** 本地 MCP 工具桥服务器标识（CLI Agent 看到的工具前缀为 mcp__meowa__*） */
export const MCP_BRIDGE_SERVER_NAME = "meowa";

/** 开发态默认端口约定（桌面生产态动态分配空闲回环端口） */
export const DEFAULT_DAEMON_HOST = "127.0.0.1";
export const DEFAULT_DAEMON_PORT = 43210;
export const DEFAULT_RENDERER_PORT = 43220;

/** 显式本地开发调试模式下的固定调试令牌（生产态强制要求高熵随机令牌，禁用此常量） */
export const LOCAL_DEV_FALLBACK_TOKEN = "meowa-local-dev-token";

/** 守护进程启动环境变量键名（读取后立即从 process.env 删除，防泄漏给子进程） */
export const ENV_KEYS = {
  daemonHost: "MEOWA_DAEMON_HOST",
  daemonPort: "MEOWA_DAEMON_PORT",
  daemonToken: "MEOWA_DAEMON_TOKEN",
  daemonTokenStdin: "MEOWA_DAEMON_TOKEN_STDIN",
  dataDir: "MEOWA_DATA_DIR",
  piAgentDir: "PI_CODING_AGENT_DIR",
  allowedOrigins: "MEOWA_ALLOWED_ORIGINS",
  cloudBaseUrl: "MEOWA_CLOUD_BASE_URL",
  /** Electron 启动阶段预探测到的系统代理 PAC 字符串（由主进程注入，守护进程据此初始化自动代理） */
  systemProxy: "MEOWA_SYSTEM_PROXY",
  /** 显式声明父进程已挂载系统代理动态探测 IPC 通道（避免与测试框架内部 process.send 冲突） */
  systemProxyIpc: "MEOWA_SYSTEM_PROXY_IPC",
} as const;

/** Electron 主进程与预加载脚本之间的最小权限 IPC 通道名 */
export const DESKTOP_IPC_CHANNELS = {
  getRuntimeSync: "meowa:get-runtime-sync",
  getRuntimeState: "meowa:get-runtime-state",
  restartRuntime: "meowa:restart-runtime",
  runtimeStateChanged: "meowa:runtime-state-changed",
  pickDirectory: "meowa:pick-directory",
  pickExecutable: "meowa:pick-executable",
  openExternalPath: "meowa:open-external-path",
  openExternalUrl: "meowa:open-external-url",
  saveSecret: "meowa:save-secret",
  readSecret: "meowa:read-secret",
  deleteSecret: "meowa:delete-secret",
  setGameKeyboardLock: "meowa:set-game-keyboard-lock",
  godotAttach: "meowa:godot-attach",
  godotLayout: "meowa:godot-layout",
  godotDetach: "meowa:godot-detach",
  godotFocusChild: "meowa:godot-focus-child",
  godotFocusHost: "meowa:godot-focus-host",
} as const;
