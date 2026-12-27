// 网络代理设置持久化、自动实时刷新与外网连通性测试服务
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
// 显式导入安装包内 undici/index.js，确保 Bun 与 Node 均支持 Dispatcher.destroy
import { fetch as networkFetch, type Dispatcher } from "undici/index.js";
import {
  DEFAULT_NETWORK_SETTINGS,
  NETWORK_TEST_URL,
  type EffectiveNetworkProxy,
  type NetworkConnectionTest,
  type NetworkSettings,
  type NetworkSettingsState,
} from "../../shared/network-settings.js";
import {
  activateNetworkProxy,
  createNetworkDispatcher,
  normalizeProxyUrl,
  proxyUrlsFromEnvironment,
  publicNetworkProxy,
  resolveNetworkProxy,
} from "./proxy.js";

/** 自动模式下触发实时重新探测系统代理的最小节流间隔（毫秒） */
const AUTO_PROXY_REFRESH_COOLDOWN_MS = 3_000;

/** 严格校验并标准化用户提交的网络代理设置 */
export function normalizeNetworkSettings(input: unknown): NetworkSettings {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("无效的网络代理配置");
  }
  const value = input as Partial<NetworkSettings>;
  if (
    !["auto", "manual", "direct"].includes(value.mode ?? "") ||
    typeof value.proxyUrl !== "string" ||
    typeof value.noProxy !== "string"
  ) {
    throw new Error("无效的网络代理配置");
  }
  if (value.proxyUrl.length > 2_000 || value.noProxy.length > 4_000) {
    throw new Error("网络代理配置字段超出长度限制");
  }

  let proxyUrl = "";
  if (value.proxyUrl.trim()) {
    if (value.mode === "manual") {
      proxyUrl = normalizeProxyUrl(value.proxyUrl);
    } else {
      try {
        proxyUrl = normalizeProxyUrl(value.proxyUrl);
      } catch {
        // 非手动模式下丢弃无效草稿，避免阻断模式切换
      }
    }
  }
  if (value.mode === "manual" && !proxyUrl) {
    throw new Error("手动代理模式必须填写有效的 HTTP 或 HTTPS 代理地址");
  }

  const noProxy = [
    ...new Set(
      value.noProxy
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean),
    ),
  ].join(",");
  if (/[\r\n;]/u.test(noProxy)) {
    throw new Error("绕过列表请使用英文逗号分隔主机名");
  }

  return {
    mode: value.mode as NetworkSettings["mode"],
    proxyUrl,
    noProxy,
  };
}

/** 将用户网络代理配置原子持久化到 `<dataDirectory>/network-settings.json` */
export class NetworkSettingsStore {
  readonly filePath: string;
  #settings: NetworkSettings = { ...DEFAULT_NETWORK_SETTINGS };

  constructor(dataDirectory: string) {
    this.filePath = path.join(dataDirectory, "network-settings.json");
  }

  async load(): Promise<void> {
    try {
      const stored = JSON.parse(await readFile(this.filePath, "utf8")) as { version?: unknown };
      if (stored.version !== 1) {
        throw new Error("不支持的网络代理配置文件版本");
      }
      this.#settings = normalizeNetworkSettings(stored);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      this.#settings = { ...DEFAULT_NETWORK_SETTINGS };
    }
  }

  get(): NetworkSettings {
    return { ...this.#settings };
  }

  async update(input: unknown): Promise<NetworkSettings> {
    const settings = normalizeNetworkSettings(input);
    await mkdir(path.dirname(this.filePath), { recursive: true });
    const temporary = `${this.filePath}.${randomUUID()}.tmp`;
    try {
      await writeFile(
        temporary,
        `${JSON.stringify({ version: 1, ...settings }, null, 2)}\n`,
        { mode: 0o600, flag: "wx" },
      );
      await rename(temporary, this.filePath);
      this.#settings = settings;
    } finally {
      await rm(temporary, { force: true });
    }
    return this.get();
  }
}

export interface NetworkSettingsServiceOptions {
  /** 进程启动时的原始环境快照（用于在自动模式判断是否存在外部显式代理环境变量） */
  readonly environment?: NodeJS.ProcessEnv;
  /** Electron 预注入的初始系统代理 PAC 字符串 */
  readonly initialSystemProxy?: string;
  /** 动态探测操作系统代理的回调（桌面态为 Electron IPC，独立 Windows 进程为注册表回退） */
  readonly resolveSystemProxy?: () => Promise<string>;
  /** 是否在加载、保存与自动刷新时实时激活至全局 Undici Dispatcher 及 liveEnv（测试中默认关闭以防污染全局状态） */
  readonly activateLive?: boolean;
  /** 实时写入代理环境变量的目标对象（默认 process.env） */
  readonly liveEnv?: NodeJS.ProcessEnv;
  /** 当生效代理发生热切换时的外部回调（用于同步通知 Electron 主进程更新窗口 Session 代理） */
  readonly onLiveProxyApplied?: (proxy: EffectiveNetworkProxy) => void;
  /** 连通性测试请求执行器（供单测注入模拟响应） */
  readonly request?: (url: string, dispatcher: Dispatcher) => Promise<{ status: number }>;
  /** 自动刷新最小冷却时间（毫秒，默认 3000ms） */
  readonly refreshCooldownMs?: number;
}

/**
 * 守护进程网络代理统一管理服务：
 * 1. 管理 `auto` / `manual` / `direct` 持久化配置；
 * 2. 支持启动激活及运行期热切换（动态更新 Undici 全局 Dispatcher 与大小写代理环境变量）；
 * 3. 支持在每次启动外部 CLI（如 Codex / Claude）前自动探测 Windows 系统代理变化并热同步，避免中途开关代理导致断连。
 */
export class NetworkSettingsService {
  readonly store: NetworkSettingsStore;
  readonly #environment: NodeJS.ProcessEnv;
  readonly #refreshCooldownMs: number;
  #systemProxy: string | undefined;
  #active: EffectiveNetworkProxy | undefined;
  #loading: Promise<void> | undefined;
  #lastRefreshAt = 0;

  constructor(
    dataDirectory: string,
    private readonly options: NetworkSettingsServiceOptions = {},
  ) {
    this.store = new NetworkSettingsStore(dataDirectory);
    this.#environment = { ...(options.environment ?? {}) };
    this.#systemProxy = options.initialSystemProxy;
    this.#refreshCooldownMs = options.refreshCooldownMs ?? AUTO_PROXY_REFRESH_COOLDOWN_MS;
  }

  /** 加载配置并解析初始代理（若处于 auto 模式且尚未获得初始系统代理，则立即尝试探测一次） */
  load(): Promise<void> {
    return (this.#loading ??= (async () => {
      await this.store.load();
      const settings = this.store.get();
      if (
        settings.mode === "auto" &&
        this.#systemProxy === undefined &&
        !proxyUrlsFromEnvironment(this.#environment) &&
        this.options.resolveSystemProxy
      ) {
        try {
          this.#systemProxy = await this.options.resolveSystemProxy();
          this.#lastRefreshAt = Date.now();
        } catch {
          this.#systemProxy = "UNAVAILABLE";
        }
      }
      this.#active = resolveNetworkProxy(settings, this.#environment, this.#systemProxy);
      if (this.options.activateLive) {
        this.#applyLive(this.#active);
      }
    })());
  }

  /** 获取面向前端设置页展示的脱敏网络代理状态快照 */
  get(): NetworkSettingsState {
    if (!this.#active) {
      throw new Error("网络代理服务尚未完成加载");
    }
    const settings = this.store.get();
    const detected = resolveNetworkProxy(settings, this.#environment, this.#systemProxy);
    return {
      settings,
      active: publicNetworkProxy(this.#active),
      detected: publicNetworkProxy(detected),
      requiresRestart: !sameProxyRoute(detected, this.#active),
      systemProxyAvailable: Boolean(this.options.resolveSystemProxy),
    };
  }

  /** 返回当前生效的完整代理路由（仅供宿主进程内部使用，含环境变量凭据） */
  runtime(): EffectiveNetworkProxy {
    if (!this.#active) {
      throw new Error("网络代理服务尚未完成加载");
    }
    return { ...this.#active };
  }

  /** 显式激活当前代理路由至守护进程全局 Undici Dispatcher 与环境变量 */
  activateCurrent(): EffectiveNetworkProxy {
    const current = this.runtime();
    this.#applyLive(current);
    return current;
  }

  /**
   * 在自动模式下按冷却时间轻量重探系统代理：
   * 若用户启动应用后才打开/关闭/切换了 Windows 代理（如 Clash / v2rayN），自动热同步环境变量与全局 fetch 调度器，
   * 确保下一轮 Codex Responses WebSocket / Claude / 内置模型请求立即可用。
   */
  async refreshAutoProxy(force = false): Promise<EffectiveNetworkProxy> {
    await this.load();
    const settings = this.store.get();
    if (
      settings.mode !== "auto" ||
      proxyUrlsFromEnvironment(this.#environment) ||
      !this.options.resolveSystemProxy
    ) {
      return this.runtime();
    }

    const now = Date.now();
    if (!force && this.#lastRefreshAt > 0 && now - this.#lastRefreshAt < this.#refreshCooldownMs) {
      return this.runtime();
    }
    this.#lastRefreshAt = now;

    try {
      this.#systemProxy = await this.options.resolveSystemProxy();
    } catch {
      // 探测偶发失败时保留上次状态，不破坏当前可用链路
      return this.runtime();
    }

    const next = resolveNetworkProxy(settings, this.#environment, this.#systemProxy);
    if (!this.#active || !sameProxyRoute(next, this.#active)) {
      this.#active = next;
      if (this.options.activateLive) {
        this.#applyLive(next);
      }
    }
    return this.runtime();
  }

  /** 保存用户更新的网络代理设置，并在热更新模式下立即生效 */
  async update(input: unknown): Promise<NetworkSettingsState> {
    await this.load();
    const settings = normalizeNetworkSettings(input);
    if (
      settings.mode === "auto" &&
      !proxyUrlsFromEnvironment(this.#environment) &&
      this.options.resolveSystemProxy
    ) {
      try {
        this.#systemProxy = await this.options.resolveSystemProxy();
        this.#lastRefreshAt = Date.now();
      } catch {
        this.#systemProxy = "UNAVAILABLE";
      }
    }

    const next = resolveNetworkProxy(settings, this.#environment, this.#systemProxy);
    await this.store.update(settings);
    if (this.options.activateLive) {
      this.#active = next;
      this.#applyLive(next);
    }
    return this.get();
  }

  /** 手动重新检测操作系统代理，若处于自动模式则立即热同步生效 */
  async detect(): Promise<NetworkSettingsState> {
    await this.load();
    if (
      this.store.get().mode === "auto" &&
      !proxyUrlsFromEnvironment(this.#environment) &&
      this.options.resolveSystemProxy
    ) {
      this.#systemProxy = await this.options.resolveSystemProxy();
      this.#lastRefreshAt = Date.now();
      if (this.options.activateLive) {
        const next = resolveNetworkProxy(this.store.get(), this.#environment, this.#systemProxy);
        this.#active = next;
        this.#applyLive(next);
      }
    }
    return this.get();
  }

  /** 使用指定草稿配置对 `https://api.openai.com/v1/models` 执行临时隔离连通性测试 */
  async test(input: unknown): Promise<NetworkConnectionTest> {
    await this.load();
    const settings = normalizeNetworkSettings(input);
    const systemProxy =
      settings.mode === "auto" &&
      !proxyUrlsFromEnvironment(this.#environment) &&
      this.options.resolveSystemProxy
        ? await this.options.resolveSystemProxy()
        : this.#systemProxy;
    const route = resolveNetworkProxy(settings, this.#environment, systemProxy);
    const dispatcher = createNetworkDispatcher(route);
    const started = Date.now();
    try {
      const response = await (
        this.options.request ??
        (async (url, connection) => {
          // 线上 FastAPI /health 仅注册 GET，改用 GET 避免 405 Method Not Allowed 噪声
          const res = await networkFetch(url, {
            method: "GET",
            dispatcher: connection,
            signal: AbortSignal.timeout(10_000),
            redirect: "manual",
          });
          await res.body?.cancel();
          return res;
        })
      )(NETWORK_TEST_URL, dispatcher);
      return {
        reachable: true,
        target: NETWORK_TEST_URL,
        route: publicNetworkProxy(route),
        statusCode: response.status,
        elapsedMs: Date.now() - started,
      };
    } catch (error) {
      return {
        reachable: false,
        target: NETWORK_TEST_URL,
        route: publicNetworkProxy(route),
        elapsedMs: Date.now() - started,
        error: describeConnectionError(error),
      };
    } finally {
      await dispatcher.destroy();
    }
  }

  #applyLive(proxy: EffectiveNetworkProxy): void {
    activateNetworkProxy(proxy, this.options.liveEnv ?? process.env);
    this.options.onLiveProxyApplied?.(proxy);
  }
}

function sameProxyRoute(a: EffectiveNetworkProxy, b: EffectiveNetworkProxy): boolean {
  return (
    a.source === b.source &&
    a.httpProxy === b.httpProxy &&
    a.httpsProxy === b.httpsProxy &&
    a.noProxy === b.noProxy
  );
}

function describeConnectionError(error: unknown): string {
  const cause = error as {
    name?: string;
    code?: string;
    cause?: { code?: string };
  };
  const code = cause?.cause?.code ?? cause?.code;
  if (cause?.name === "TimeoutError" || code?.includes("TIMEOUT")) {
    return "连接超时，请检查代理服务是否正常工作及分流规则。";
  }
  if (code === "ECONNREFUSED") {
    return "代理或目标服务器拒绝连接，请确认代理客户端已启动且端口填写正确。";
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return "域名解析失败，请检查 DNS 设置与代理地址。";
  }
  if (code?.includes("CERT") || code?.includes("TLS")) {
    return "TLS 握手或证书校验失败，请检查代理证书配置。";
  }
  return "无法连通 api.openai.com，请检查系统代理或网络分流规则。";
}
