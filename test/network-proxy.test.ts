// 全局网络代理、Windows 系统代理自动解析、大小写 CLI 环境同步、Electron Session 映射与守护进程路由测试
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildAgentProcessEnv } from "../src/daemon/agent-runtimes/discovery.js";
import { createMeowaDaemonApp } from "../src/daemon/app.js";
import { NetworkSettingsService } from "../src/daemon/infra/network-settings.js";
import {
  applyNetworkProxyEnvironment,
  networkBypassList,
  normalizeProxyUrl,
  proxyUrlFromElectronDirective,
  publicNetworkProxy,
  resolveNetworkProxy,
} from "../src/daemon/infra/proxy.js";
import { parseWindowsProxyServerString } from "../src/daemon/infra/system-proxy-resolver.js";
import { electronProxyConfig, prepareDesktopNetwork, proxyCredentials } from "../src/desktop/network.js";
import { ENV_KEYS } from "../src/shared/brand.js";
import { DEFAULT_NETWORK_SETTINGS } from "../src/shared/network-settings.js";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe("网络代理解析、Windows 注册表解析与环境变量同步", () => {
  it("规范化代理地址并拒绝非法路径、查询串与未授权凭据", () => {
    expect(normalizeProxyUrl("127.0.0.1:7897")).toBe("http://127.0.0.1:7897");
    expect(normalizeProxyUrl("https://proxy.example.com:8443/")).toBe(
      "https://proxy.example.com:8443",
    );
    expect(normalizeProxyUrl("http://user:pass@127.0.0.1:7897", true)).toBe(
      "http://user:pass@127.0.0.1:7897",
    );
    expect(() => normalizeProxyUrl("http://user:pass@127.0.0.1:7897", false)).toThrow();
    expect(() => normalizeProxyUrl("http://127.0.0.1:7897/path")).toThrow();
    expect(() => normalizeProxyUrl("socks5://127.0.0.1:10808")).toThrow();
  });

  it("自动保留全部回环绕过地址并兼容全主机通配符", () => {
    const list = networkBypassList("corp.internal, localhost");
    expect(list.split(",")).toEqual([
      "corp.internal",
      "localhost",
      "127.0.0.1",
      ".localhost",
      "::1",
      "[::1]",
    ]);
    expect(networkBypassList("corp.internal, *")).toBe("*");
  });

  it("正确解析 Electron PAC 指令串与 Windows 注册表 ProxyServer 格式", () => {
    expect(proxyUrlFromElectronDirective("PROXY 127.0.0.1:7897; DIRECT")).toBe(
      "http://127.0.0.1:7897",
    );
    expect(proxyUrlFromElectronDirective("HTTPS proxy.corp:8443")).toBe(
      "https://proxy.corp:8443",
    );
    expect(proxyUrlFromElectronDirective("DIRECT; PROXY 127.0.0.1:7897")).toBeUndefined();

    expect(parseWindowsProxyServerString("127.0.0.1:7897")).toBe("PROXY 127.0.0.1:7897");
    expect(
      parseWindowsProxyServerString("http=127.0.0.1:10809;https=127.0.0.1:10810;socks=127.0.0.1:10808"),
    ).toBe("PROXY 127.0.0.1:10810");
    expect(parseWindowsProxyServerString("socks=127.0.0.1:10808")).toBe(
      "SOCKS5 127.0.0.1:10808",
    );
    expect(parseWindowsProxyServerString("")).toBe("DIRECT");
  });

  it("自动模式下按 环境变量 > 系统代理 > 直连 顺序解析并对纯 SOCKS 给出诊断告警", () => {
    const fromEnv = resolveNetworkProxy(
      DEFAULT_NETWORK_SETTINGS,
      { https_proxy: "http://alice:secret@127.0.0.1:8080" },
      "PROXY 127.0.0.1:7897",
    );
    expect(fromEnv.source).toBe("environment");
    expect(fromEnv.httpsProxy).toBe("http://alice:secret@127.0.0.1:8080");
    expect(publicNetworkProxy(fromEnv).httpsProxy).toBe("http://127.0.0.1:8080");

    const fromSystem = resolveNetworkProxy(DEFAULT_NETWORK_SETTINGS, {}, "PROXY 127.0.0.1:7897");
    expect(fromSystem.source).toBe("system");
    expect(fromSystem.httpProxy).toBe("http://127.0.0.1:7897");
    expect(fromSystem.httpsProxy).toBe("http://127.0.0.1:7897");

    const socksOnly = resolveNetworkProxy(DEFAULT_NETWORK_SETTINGS, {}, "SOCKS5 127.0.0.1:10808");
    expect(socksOnly.source).toBe("direct");
    expect(socksOnly.warning).toContain("SOCKS");
  });

  it("统一写入大小写代理环境变量并完整透传给 Codex CLI 进程环境", () => {
    const liveEnv: NodeJS.ProcessEnv = {
      PATH: process.env.PATH ?? "",
      ALL_PROXY: "socks5://stale:1080",
    };
    const proxy = resolveNetworkProxy(DEFAULT_NETWORK_SETTINGS, {}, "PROXY 127.0.0.1:7897");
    applyNetworkProxyEnvironment(liveEnv, proxy);

    expect(liveEnv.HTTP_PROXY).toBe("http://127.0.0.1:7897");
    expect(liveEnv.http_proxy).toBe("http://127.0.0.1:7897");
    expect(liveEnv.HTTPS_PROXY).toBe("http://127.0.0.1:7897");
    expect(liveEnv.https_proxy).toBe("http://127.0.0.1:7897");
    expect(liveEnv.ALL_PROXY).toBeUndefined();
    expect(liveEnv.NO_PROXY).toContain("127.0.0.1");
    expect(liveEnv.no_proxy).toContain(".localhost");

    const codexEnv = buildAgentProcessEnv("codex-cli", "C:\\tools\\codex.exe", undefined, liveEnv);
    expect(codexEnv.HTTPS_PROXY).toBe("http://127.0.0.1:7897");
    expect(codexEnv.https_proxy).toBe("http://127.0.0.1:7897");
    expect(codexEnv.HTTP_PROXY).toBe("http://127.0.0.1:7897");
    expect(codexEnv.http_proxy).toBe("http://127.0.0.1:7897");
    expect(codexEnv.NO_PROXY).toContain("localhost");
  });
});

describe("NetworkSettingsService 运行期热刷新与 Electron 适配", () => {
  it("支持在应用运行中途开启或切换 Windows 系统代理后自动热刷新 liveEnv", async () => {
    const dataDir = await makeTempDir("meowa-net-svc-");
    let currentSystemProxy = "DIRECT";
    const liveEnv: NodeJS.ProcessEnv = {};
    const appliedHistory: string[] = [];

    const service = new NetworkSettingsService(dataDir, {
      environment: {},
      resolveSystemProxy: async () => currentSystemProxy,
      activateLive: true,
      liveEnv,
      refreshCooldownMs: 0,
      onLiveProxyApplied: (proxy) => {
        appliedHistory.push(`${proxy.source}:${proxy.httpsProxy ?? "none"}`);
      },
    });

    await service.load();
    expect(service.get().active.source).toBe("direct");
    expect(liveEnv.HTTPS_PROXY).toBeUndefined();

    // 模拟用户在应用启动后打开了系统代理（例如 Clash 7897）
    currentSystemProxy = "PROXY 127.0.0.1:7897";
    await service.refreshAutoProxy();
    expect(service.get().active.source).toBe("system");
    expect(service.get().active.httpsProxy).toBe("http://127.0.0.1:7897");
    expect(liveEnv.HTTPS_PROXY).toBe("http://127.0.0.1:7897");
    expect(liveEnv.https_proxy).toBe("http://127.0.0.1:7897");

    // 模拟用户关闭系统代理，自动清理环境变量恢复直连
    currentSystemProxy = "DIRECT";
    await service.refreshAutoProxy();
    expect(service.get().active.source).toBe("direct");
    expect(liveEnv.HTTPS_PROXY).toBeUndefined();
    expect(liveEnv.https_proxy).toBeUndefined();
    expect(appliedHistory).toEqual([
      "direct:none",
      "system:http://127.0.0.1:7897",
      "direct:none",
    ]);
  });

  it("prepareDesktopNetwork 与 electronProxyConfig / proxyCredentials 行为一致", async () => {
    const dataDir = await makeTempDir("meowa-desktop-net-");
    const prepared = await prepareDesktopNetwork({
      dataDirectory: dataDir,
      environment: {},
      resolveProxy: async () => "PROXY 127.0.0.1:7897",
    });

    expect(prepared.extraEnv[ENV_KEYS.systemProxy]).toBe("PROXY 127.0.0.1:7897");
    expect(prepared.active.source).toBe("system");
    expect(prepared.active.httpsProxy).toBe("http://127.0.0.1:7897");

    const cfg = electronProxyConfig(prepared.active);
    expect(cfg).toEqual({
      mode: "fixed_servers",
      proxyRules: "http=http://127.0.0.1:7897;https=http://127.0.0.1:7897",
      proxyBypassRules: "127.0.0.1;localhost;*.localhost;[::1]",
    });

    const creds = proxyCredentials(
      {
        source: "environment",
        httpProxy: "http://dev%40meowa:p%40ss@127.0.0.1:8888",
        httpsProxy: "http://dev%40meowa:p%40ss@127.0.0.1:8888",
        noProxy: "127.0.0.1",
      },
      "127.0.0.1",
      8888,
    );
    expect(creds).toEqual({ username: "dev@meowa", password: "p@ss" });
  });

  it("守护进程 /settings/network 路由支持查询、保存、重探与连通性测试", async () => {
    const dataDir = await makeTempDir("meowa-net-daemon-");
    const token = "a".repeat(32);
    let systemPac = "PROXY 127.0.0.1:7897";

    const networkSettings = new NetworkSettingsService(dataDir, {
      environment: {},
      initialSystemProxy: systemPac,
      resolveSystemProxy: async () => systemPac,
      request: async () => ({ status: 401 }),
    });

    const app = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: token,
      networkSettings,
    });

    try {
      const headers = {
        host: "127.0.0.1:43210",
        authorization: `Bearer ${token}`,
      };

      const getRes = await app.fastify.inject({ method: "GET", url: "/settings/network", headers });
      expect(getRes.statusCode).toBe(200);
      expect(getRes.json().active.source).toBe("system");
      expect(getRes.json().active.httpsProxy).toBe("http://127.0.0.1:7897");

      const putRes = await app.fastify.inject({
        method: "PUT",
        url: "/settings/network",
        headers,
        payload: { mode: "manual", proxyUrl: "127.0.0.1:10809", noProxy: "corp.local" },
      });
      expect(putRes.statusCode).toBe(200);
      expect(putRes.json().settings).toEqual({
        mode: "manual",
        proxyUrl: "http://127.0.0.1:10809",
        noProxy: "corp.local",
      });

      const testRes = await app.fastify.inject({
        method: "POST",
        url: "/settings/network/test",
        headers,
        payload: { mode: "manual", proxyUrl: "http://127.0.0.1:10809", noProxy: "" },
      });
      expect(testRes.statusCode).toBe(200);
      expect(testRes.json().reachable).toBe(true);
      expect(testRes.json().statusCode).toBe(401);
      expect(testRes.json().route.httpsProxy).toBe("http://127.0.0.1:10809");

      // 切回自动并触发重探
      await app.fastify.inject({
        method: "PUT",
        url: "/settings/network",
        headers,
        payload: { mode: "auto", proxyUrl: "", noProxy: "" },
      });
      systemPac = "PROXY 127.0.0.1:7890";
      const detectRes = await app.fastify.inject({
        method: "POST",
        url: "/settings/network/detect",
        headers,
        payload: {},
      });
      expect(detectRes.statusCode).toBe(200);
      expect(detectRes.json().detected.httpsProxy).toBe("http://127.0.0.1:7890");
    } finally {
      await app.close();
    }
  });
});
