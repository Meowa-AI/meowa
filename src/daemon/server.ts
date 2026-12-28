// 本地守护进程独立启动入口（纯 Node.js 标准运行时，兼容 Electron 内置 Node 模式）
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_DAEMON_HOST, DEFAULT_DAEMON_PORT, ENV_KEYS } from "../shared/brand.js";
import { consumeStartupAccessToken } from "./access.js";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "./app.js";
import { logDaemonError, logDaemonInfo } from "./infra/daemon-log.js";
import { NetworkSettingsService } from "./infra/network-settings.js";
import {
  notifyDesktopNetworkProxyApplied,
  resolveDefaultSystemProxyResolver,
} from "./infra/system-proxy-resolver.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const development = process.argv.includes("--dev");

let daemonApp: MeowaDaemonApp | undefined;
let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    await daemonApp?.close();
    process.exit(0);
  } catch (err) {
    console.error(`[Meowa Daemon] 关闭异常 (${signal}):`, err);
    process.exit(1);
  }
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.on("uncaughtException", (err) => {
  logDaemonError("process", "uncaughtException", err);
});
process.on("unhandledRejection", (reason) => {
  logDaemonError("process", "unhandledRejection", reason);
});
process.on("message", (msg: unknown) => {
  if (msg && typeof msg === "object" && (msg as { channel?: string }).channel === "meowa:shutdown") {
    void shutdown("IPC");
  }
});

try {
  // 第一时间提取并从环境变量抹除主访问令牌与删除票据密钥（严防泄漏给任何第三方 CLI 子进程）
  const accessToken = await consumeStartupAccessToken(process.env, process.stdin, development);
  const electronDeleteTicketSecret = process.env[ENV_KEYS.deleteTicketSecret]?.trim() || undefined;
  delete process.env[ENV_KEYS.deleteTicketSecret];
  const host = process.env[ENV_KEYS.daemonHost] ?? DEFAULT_DAEMON_HOST;
  const port = Number(process.env[ENV_KEYS.daemonPort] ?? DEFAULT_DAEMON_PORT);
  const dataDirectory = process.env[ENV_KEYS.dataDir] ?? path.join(repoRoot, ".data");
  const piAgentDirectory =
    process.env[ENV_KEYS.piAgentDir] ?? path.join(dataDirectory, "pi-agent");
  process.env[ENV_KEYS.piAgentDir] = piAgentDirectory;

  const allowedOrigins = (process.env[ENV_KEYS.allowedOrigins] ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  // 启动第一时间加载网络代理设置、读取系统代理并激活 Undici 全局 Dispatcher 与大小写一致的代理环境变量
  const initialSystemProxy = process.env[ENV_KEYS.systemProxy];
  delete process.env[ENV_KEYS.systemProxy];
  const networkSettings = new NetworkSettingsService(dataDirectory, {
    environment: process.env,
    ...(initialSystemProxy !== undefined ? { initialSystemProxy } : {}),
    resolveSystemProxy: resolveDefaultSystemProxyResolver(),
    activateLive: true,
    liveEnv: process.env,
    onLiveProxyApplied: (proxy) => {
      notifyDesktopNetworkProxyApplied(proxy);
    },
  });
  await networkSettings.load();

  daemonApp = await createMeowaDaemonApp({
    dataDirectory,
    piAgentDirectory,
    accessToken,
    development,
    allowedOrigins,
    logger: development,
    networkSettings,
    ...(electronDeleteTicketSecret ? { electronDeleteTicketSecret } : {}),
  });

  const boundAddress = await daemonApp.listen({ host, port });
  logDaemonInfo("server", `daemon listening on ${boundAddress} (dev=${String(development)})`);
  // 若由 Electron 主进程通过 IPC 监督拉起，回传实际绑定的动态端口与就绪信号
  if (process.connected && process.send) {
    process.send({ channel: "meowa:daemon-listening", url: boundAddress });
  } else if (development) {
    console.info(`[Meowa Daemon] 已就绪: ${boundAddress}`);
  }
} catch (err) {
  console.error("[Meowa Daemon] 启动失败:", err);
  await daemonApp?.close().catch(() => undefined);
  process.exit(1);
}
