// 全局网络代理设置与连通性诊断共享契约（Electron 主进程、本地守护进程与前端设置页共用）

/** 网络代理模式：auto 自动（环境变量 -> 系统代理 -> 直连）、manual 手动代理、direct 强制直连 */
export type NetworkProxyMode = "auto" | "manual" | "direct";

/** 持久化保存的用户网络代理配置 */
export interface NetworkSettings {
  readonly mode: NetworkProxyMode;
  readonly proxyUrl: string;
  readonly noProxy: string;
}

/** 解析后当前实际生效（或探测到）的网络代理路由 */
export interface EffectiveNetworkProxy {
  readonly source: "environment" | "system" | "manual" | "direct";
  readonly httpProxy?: string;
  readonly httpsProxy?: string;
  readonly noProxy: string;
  readonly warning?: string;
}

/** 前端展示所需的完整网络代理状态快照 */
export interface NetworkSettingsState {
  readonly settings: NetworkSettings;
  readonly active: EffectiveNetworkProxy;
  readonly detected: EffectiveNetworkProxy;
  readonly requiresRestart: boolean;
  readonly systemProxyAvailable: boolean;
}

/** 网络代理连通性探针结果 */
export interface NetworkConnectionTest {
  readonly reachable: boolean;
  readonly target: string;
  readonly route: EffectiveNetworkProxy;
  readonly statusCode?: number;
  readonly elapsedMs: number;
  readonly error?: string;
}

/** 系统代理探测与连通性验证的目标地址（覆盖 Codex / OpenAI Responses WebSocket 与通用外网出站） */
export const SYSTEM_PROXY_TARGET = "https://api.openai.com";
export const NETWORK_TEST_URL = `${SYSTEM_PROXY_TARGET}/v1/models`;

/** Meowa 默认启用自动模式：优先继承环境变量，其次自动读取操作系统代理（Windows / macOS / Linux），无代理则直连 */
export const DEFAULT_NETWORK_SETTINGS: NetworkSettings = {
  mode: "auto",
  proxyUrl: "",
  noProxy: "",
};
