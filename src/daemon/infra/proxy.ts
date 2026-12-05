// 守护进程与子进程网络代理解析、脱敏、Undici 全局调度器与大小写环境变量统一同步模块
// 强制导入安装包内的 undici/index.js，避免 Bun 内置 shim 缺少 Dispatcher.destroy 生命周期方法
import { Agent, EnvHttpProxyAgent, setGlobalDispatcher, type Dispatcher } from "undici/index.js";
import type { EffectiveNetworkProxy, NetworkSettings } from "../../shared/network-settings.js";

/** 统一清理和同步的标准代理环境变量集合（同时覆盖大写与小写以兼容 Rust Codex / Node / Go / curl 等全部运行时） */
const PROXY_VARIABLES = [
  "HTTP_PROXY",
  "http_proxy",
  "HTTPS_PROXY",
  "https_proxy",
  "ALL_PROXY",
  "all_proxy",
  "NO_PROXY",
  "no_proxy",
] as const;

let activeGlobalDispatcher: Dispatcher | undefined;

/** 构造规范化的 NO_PROXY 绕过列表，始终强制豁免全部本机回环地址，防止拦截本地守护进程与预览代理 */
export function networkBypassList(input: string): string {
  const entries = input
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  // Undici 仅在列表整体为 "*" 时识别全主机通配符
  if (entries.includes("*")) return "*";
  return [...new Set([...entries, "127.0.0.1", "localhost", ".localhost", "::1", "[::1]"])].join(
    ",",
  );
}

/** 校验并规范化 HTTP/HTTPS 代理 URL，拒绝非法路径、查询串与未授权内嵌凭据 */
export function normalizeProxyUrl(input: string, allowCredentials = false): string {
  const trimmed = input.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    try {
      url = new URL(`http://${trimmed}`);
    } catch {
      throw new Error("请输入有效的 HTTP 或 HTTPS 代理地址");
    }
  }
  if (
    !/^https?:$/u.test(url.protocol) ||
    !url.hostname ||
    (!allowCredentials && (url.username || url.password)) ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error("仅支持不含路径、查询参数及手填账号密码的 HTTP/HTTPS 代理地址");
  }
  return url.toString().replace(/\/$/u, "");
}

/** 从进程环境变量中读取已显式配置的 HTTP/HTTPS 代理（兼容大小写，优先匹配精确协议变量） */
export function proxyUrlsFromEnvironment(
  env: NodeJS.ProcessEnv,
): { readonly httpProxy: string; readonly httpsProxy: string } | undefined {
  const httpProxy =
    trimmedNonEmpty(env.HTTP_PROXY) ??
    trimmedNonEmpty(env.http_proxy) ??
    trimmedNonEmpty(env.HTTPS_PROXY) ??
    trimmedNonEmpty(env.https_proxy);
  const httpsProxy = trimmedNonEmpty(env.HTTPS_PROXY) ?? trimmedNonEmpty(env.https_proxy) ?? httpProxy;
  if (!httpProxy || !httpsProxy) return undefined;
  return { httpProxy, httpsProxy };
}

/**
 * 按模式与优先级解析最终生效的网络代理路由：
 * - direct：强制直连；
 * - manual：使用用户手动指定的 HTTP/HTTPS 代理；
 * - auto：优先环境变量继承代理 -> 其次操作系统代理（Electron PAC / Windows 注册表） -> 无代理时自动直连。
 */
export function resolveNetworkProxy(
  settings: NetworkSettings,
  env: NodeJS.ProcessEnv,
  systemProxy?: string,
): EffectiveNetworkProxy {
  const inheritedNoProxy = trimmedNonEmpty(env.NO_PROXY) ?? trimmedNonEmpty(env.no_proxy) ?? "";
  const noProxy = networkBypassList(
    settings.mode === "auto" ? `${inheritedNoProxy},${settings.noProxy}` : settings.noProxy,
  );

  if (settings.mode === "direct") {
    return { source: "direct", noProxy };
  }

  if (settings.mode === "manual") {
    const proxyUrl = normalizeProxyUrl(settings.proxyUrl);
    return { source: "manual", httpProxy: proxyUrl, httpsProxy: proxyUrl, noProxy };
  }

  const inherited = proxyUrlsFromEnvironment(env);
  if (inherited) {
    try {
      return {
        source: "environment",
        httpProxy: normalizeProxyUrl(inherited.httpProxy, true),
        httpsProxy: normalizeProxyUrl(inherited.httpsProxy, true),
        noProxy,
      };
    } catch {
      return {
        source: "direct",
        noProxy,
        warning:
          "检测到环境变量中的 HTTP_PROXY / HTTPS_PROXY 格式不受支持，已回退直连；请检查环境变量或切换为手动代理。",
      };
    }
  }

  const proxyUrl = systemProxy ? proxyUrlFromElectronDirective(systemProxy) : undefined;
  if (proxyUrl) {
    return { source: "system", httpProxy: proxyUrl, httpsProxy: proxyUrl, noProxy };
  }

  return {
    source: "direct",
    noProxy,
    ...(systemProxy === "UNAVAILABLE"
      ? { warning: "未能检测到系统代理，如需走代理请切换为「手动代理」并填写 HTTP/Mixed 端口。" }
      : systemProxy && /SOCKS/iu.test(systemProxy) && !/^\s*DIRECT\b/iu.test(systemProxy)
        ? {
            warning:
              "当前系统代理仅暴露了 SOCKS 协议；请在「手动代理」中填写代理工具的 HTTP / Mixed 混合端口，或开启系统 TUN 模式。",
          }
        : env.ALL_PROXY || env.all_proxy
          ? {
              warning:
                "暂不直接透传 ALL_PROXY；请配置 HTTP_PROXY / HTTPS_PROXY，或在设置中改用「手动代理」。",
            }
          : {}),
  };
}

/** 对外脱敏展示代理路由：隐藏从环境变量继承的代理用户名与密码，严禁泄露至前端或日志 */
export function publicNetworkProxy(proxy: EffectiveNetworkProxy): EffectiveNetworkProxy {
  const redact = (raw: string | undefined): string | undefined => {
    if (!raw) return undefined;
    try {
      const url = new URL(raw);
      url.username = "";
      url.password = "";
      return url.toString().replace(/\/$/u, "");
    } catch {
      return undefined;
    }
  };
  const httpProxy = redact(proxy.httpProxy);
  const httpsProxy = redact(proxy.httpsProxy);
  return {
    ...proxy,
    ...(httpProxy ? { httpProxy } : {}),
    ...(httpsProxy ? { httpsProxy } : {}),
  };
}

/** 构造与有效代理配置一致的 Undici Dispatcher（用于守护进程全局 fetch 与连通性测试） */
export function createNetworkDispatcher(proxy: EffectiveNetworkProxy): Dispatcher {
  return proxy.httpProxy && proxy.httpsProxy
    ? new EnvHttpProxyAgent({
        httpProxy: proxy.httpProxy,
        httpsProxy: proxy.httpsProxy,
        noProxy: proxy.noProxy,
      })
    : new Agent();
}

/** 将生效代理同步写入大小写一致的环境变量，确保 Codex / Claude / OpenCode / Antigravity 等全部 CLI 子进程一致遵循代理规则 */
export function applyNetworkProxyEnvironment(
  environment: NodeJS.ProcessEnv,
  proxy: EffectiveNetworkProxy,
): void {
  for (const key of PROXY_VARIABLES) {
    delete environment[key];
  }
  environment.NO_PROXY = proxy.noProxy;
  environment.no_proxy = proxy.noProxy;
  if (proxy.httpProxy) {
    environment.HTTP_PROXY = proxy.httpProxy;
    environment.http_proxy = proxy.httpProxy;
  }
  if (proxy.httpsProxy) {
    environment.HTTPS_PROXY = proxy.httpsProxy;
    environment.https_proxy = proxy.httpsProxy;
  }
}

/** 立即激活守护进程全局 Undici Dispatcher 并同步进程环境变量（旧 Dispatcher 优雅关闭防连接泄漏） */
export function activateNetworkProxy(
  proxy: EffectiveNetworkProxy,
  environment: NodeJS.ProcessEnv = process.env,
): Dispatcher {
  const previous = activeGlobalDispatcher;
  const dispatcher = createNetworkDispatcher(proxy);
  setGlobalDispatcher(dispatcher);
  activeGlobalDispatcher = dispatcher;
  applyNetworkProxyEnvironment(environment, proxy);
  if (previous && previous !== dispatcher) {
    void previous.close().catch(() => undefined);
  }
  return dispatcher;
}

/** 解析 Chromium / Electron `session.resolveProxy()` 返回的 PAC 指令串（如 "PROXY 127.0.0.1:7897; DIRECT"） */
export function proxyUrlFromElectronDirective(input: string): string | undefined {
  for (const entry of input.split(";")) {
    const [type, address] = entry.trim().split(/\s+/u, 2);
    const proxyType = type?.toUpperCase();
    if (proxyType === "DIRECT") return undefined;
    const protocol =
      proxyType === "PROXY" || proxyType === "HTTP"
        ? "http"
        : proxyType === "HTTPS"
          ? "https"
          : undefined;
    if (!protocol || !address) continue;
    try {
      return normalizeProxyUrl(`${protocol}://${address}`);
    } catch {
      // 跳过系统代理列表中格式不受支持的条目
    }
  }
  return undefined;
}

function trimmedNonEmpty(input: string | undefined): string | undefined {
  const normalized = input?.trim();
  return normalized || undefined;
}
