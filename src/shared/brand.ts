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
  /** Electron 主进程注入的短效项目删除票据 HMAC 密钥（Daemon 启动读取后立即从 process.env 删除） */
  deleteTicketSecret: "MEOWA_DELETE_TICKET_SECRET",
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
  /** 在系统外部终端（Windows Terminal / PowerShell / Terminal.app）中打开指定目录 */
  openExternalTerminal: "meowa:open-external-terminal",
  /** 在已安装的外部代码编辑器（VS Code / Cursor / Antigravity）中打开项目目录或文件 */
  openInExternalEditor: "meowa:open-in-external-editor",
  /** 在系统文件管理器中打开本地桌面与守护进程滚动日志目录 */
  openLogsFolder: "meowa:open-logs-folder",
  saveSecret: "meowa:save-secret",
  readSecret: "meowa:read-secret",
  deleteSecret: "meowa:delete-secret",
  setGameKeyboardLock: "meowa:set-game-keyboard-lock",
  godotAttach: "meowa:godot-attach",
  godotLayout: "meowa:godot-layout",
  godotDetach: "meowa:godot-detach",
  godotFocusChild: "meowa:godot-focus-child",
  godotFocusHost: "meowa:godot-focus-host",
  /** 自绘标签栏的窗口控制（最小化 / 最大化 / 关闭 / 重新加载 / 开发者工具 / 缩放 / 撤销重做） */
  windowControl: "meowa:window-control",
  /** 读取当前窗口最大化 / 焦点状态 */
  getWindowState: "meowa:get-window-state",
  /** 主窗口最大化状态变化推送（用于切换「最大化 / 还原」图标） */
  windowStateChanged: "meowa:window-state-changed",
  /** 弹出 Meowa 网页账号登录窗口，登录成功后返回为本机签发的 API Key */
  meowaAccountSignIn: "meowa:meowa-account-sign-in",
  /** 弹出系统原生项目删除确认对话框并由主进程签发一次性删除授权票据 */
  confirmProjectDeletion: "meowa:confirm-project-deletion",
  /** 主进程推送发现新版本更新提示 */
  updateAvailable: "meowa:update-available",
} as const;

/** 自绘标签栏可请求主进程执行的窗口动作白名单 */
export const DESKTOP_WINDOW_ACTIONS = [
  "minimize",
  "toggleMaximize",
  "close",
  "reload",
  "toggleDevTools",
  "zoomIn",
  "zoomOut",
  "zoomReset",
  "undo",
  "redo",
] as const;
export type DesktopWindowAction = (typeof DESKTOP_WINDOW_ACTIONS)[number];

/** 主窗口状态快照 */
export interface DesktopWindowState {
  readonly maximized: boolean;
  readonly focused: boolean;
}

/** 官方社群入口（与网页版侧栏一致；QQ 1 群已满，默认指向 2 群） */
export const MEOWA_COMMUNITY_CHANNELS = {
  discord: "https://discord.gg/bW6UY3qA2Z",
  qqGroup: "https://qm.qq.com/q/3ZvtmVnWgw",
} as const;

/** 官网与帮助菜单外链（仅保留线上已就绪页面与真实官方社群通道，杜绝未上线路由回跳首页） */
export const MEOWA_WEBSITE_URL = "https://meowa.ai";
export const MEOWA_HELP_LINKS = {
  feedback: MEOWA_COMMUNITY_CHANNELS.discord,
  tutorials: `${MEOWA_WEBSITE_URL}/tutorial`,
  community: MEOWA_COMMUNITY_CHANNELS.discord,
  privacy: `${MEOWA_WEBSITE_URL}/privacy`,
  terms: `${MEOWA_WEBSITE_URL}/terms`,
} as const;

/** 按界面语言返回真实的官方反馈/社群直达链接（中文走官方 QQ 群，英文走官方 Discord） */
export function resolveCommunitySupportUrl(locale: string): string {
  return locale.toLowerCase().startsWith("zh")
    ? MEOWA_COMMUNITY_CHANNELS.qqGroup
    : MEOWA_COMMUNITY_CHANNELS.discord;
}

/** 项目内图标栏跳转的官网页面（与网页版侧栏路由保持一致，经系统浏览器打开） */
export const MEOWA_WEB_PAGES = {
  workflows: `${MEOWA_WEBSITE_URL}/workflows`,
  tutorials: `${MEOWA_WEBSITE_URL}/tutorial`,
  inviteRewards: `${MEOWA_WEBSITE_URL}/?homeDialog=share`,
  latestEvents: `${MEOWA_WEBSITE_URL}/?homeDialog=activity`,
} as const;
