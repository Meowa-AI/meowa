// Electron 桌面宿主网络代理适配层：将统一代理契约映射为 Chromium Session 代理规则与启动预探测
import type { Session } from "electron";
import { isIP } from "node:net";
import { NetworkSettingsStore } from "../daemon/infra/network-settings.js";
import {
  proxyUrlsFromEnvironment,
  publicNetworkProxy,
  resolveNetworkProxy,
} from "../daemon/infra/proxy.js";
import { ENV_KEYS } from "../shared/brand.js";
import {
  SYSTEM_PROXY_TARGET,
  type EffectiveNetworkProxy,
} from "../shared/network-settings.js";

/** 将守护进程统一解析出的 EffectiveNetworkProxy 转换为 Electron Session.setProxy 配置 */
export function electronProxyConfig(
  proxy: EffectiveNetworkProxy,
): Parameters<Session["setProxy"]>[0] {
  if (!proxy.httpProxy || !proxy.httpsProxy) {
    return { mode: "direct" };
  }

  const bypass = proxy.noProxy.split(",").flatMap((rawHost) => {
    const host = rawHost.trim();
    if (!host || host === "::1") return [];
    const withPort = /^(.+):(\d+)$/u.exec(host);
    const hostname = (withPort?.[1] ?? host).replace(/^\*?\./u, "");
    const port = withPort?.[2] ? `:${withPort[2]}` : "";
    if (hostname === "*" || isIP(hostname.replace(/^\[|\]$/gu, ""))) {
      return [host];
    }
    // 与 Undici 语义保持一致：裸域名同时绕过自身及其所有子域名
    return [`${hostname}${port}`, `*.${hostname}${port}`];
  });

  const publicProxy = publicNetworkProxy(proxy);
  return {
    mode: "fixed_servers",
    proxyRules: `http=${publicProxy.httpProxy};https=${publicProxy.httpsProxy}`,
    proxyBypassRules: [...new Set(bypass)].join(";"),
  };
}

/** 从环境变量继承代理中安全匹配目标代理主机的鉴权凭据（供 Electron app.on("login") 响应 407） */
export function proxyCredentials(
  proxy: EffectiveNetworkProxy,
  host: string,
  port: number,
): { readonly username: string; readonly password: string } | undefined {
  for (const candidate of [proxy.httpProxy, proxy.httpsProxy]) {
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      const urlPort = Number(url.port || (url.protocol === "https:" ? 443 : 80));
      if ((url.username || url.password) && url.hostname === host && urlPort === port) {
        return {
          username: decodeURIComponent(url.username),
          password: decodeURIComponent(url.password),
        };
      }
    } catch {
      // 忽略无效 URL
    }
  }
  return undefined;
}

/** 在拉起本地守护进程前读取持久化网络设置，并通过独立系统代理 Session 预探测操作系统代理 */
export async function prepareDesktopNetwork(options: {
  readonly dataDirectory: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly resolveProxy: (url: string) => Promise<string>;
}): Promise<{
  readonly extraEnv: Readonly<Record<string, string>>;
  readonly active: EffectiveNetworkProxy;
}> {
  const store = new NetworkSettingsStore(options.dataDirectory);
  await store.load();
  const settings = store.get();

  let systemProxy = "DIRECT";
  if (settings.mode === "auto" && !proxyUrlsFromEnvironment(options.environment)) {
    try {
      systemProxy = await options.resolveProxy(SYSTEM_PROXY_TARGET);
    } catch {
      systemProxy = "UNAVAILABLE";
    }
  }

  const active = resolveNetworkProxy(settings, options.environment, systemProxy);
  return {
    extraEnv: {
      [ENV_KEYS.systemProxy]: systemProxy,
    },
    active,
  };
}
