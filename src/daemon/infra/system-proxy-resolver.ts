// 系统代理实时探测器：桌面端通过父子私密 IPC 向 Electron 独立系统代理 Session 查询；独立 Windows 守护进程自动回退读取注册表
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { ENV_KEYS } from "../../shared/brand.js";
import type { EffectiveNetworkProxy } from "../../shared/network-settings.js";

/** 守护进程 -> Electron 主进程：请求实时刷新并解析操作系统代理规则 */
export interface DaemonSystemProxyIpcRequest {
  readonly channel: "meowa:system-proxy:resolve";
  readonly id: string;
}

/** Electron 主进程 -> 守护进程：回传 PAC 格式系统代理结果（如 "PROXY 127.0.0.1:7897" 或 "DIRECT"） */
export interface DaemonSystemProxyIpcResponse {
  readonly channel: "meowa:system-proxy:result";
  readonly id: string;
  readonly result?: string;
  readonly error?: string;
}

/** 守护进程 -> Electron 主进程：通知桌面端窗口 Session 热同步最新生效代理 */
export interface DaemonNetworkProxyApplyIpcNotice {
  readonly channel: "meowa:network-proxy:apply";
  readonly proxy: EffectiveNetworkProxy;
}

const WINDOWS_INTERNET_SETTINGS_KEY =
  "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";

/** 通过受控父子 Node IPC 向 Electron 主进程实时请求操作系统代理配置（支持 PAC 脚本与跨平台系统代理） */
export function requestElectronSystemProxy(timeoutMs = 10_000): Promise<string> {
  if (
    process.env[ENV_KEYS.systemProxyIpc] !== "1" ||
    !process.connected ||
    typeof process.send !== "function"
  ) {
    return Promise.reject(new Error("系统代理 IPC 通道需要桌面宿主主进程支持"));
  }

  const id = randomUUID();
  return new Promise((resolve, reject) => {
    const finish = (error?: Error, result?: string) => {
      clearTimeout(timeout);
      process.off("message", onMessage);
      process.off("disconnect", onDisconnect);
      if (error) reject(error);
      else resolve(result ?? "DIRECT");
    };

    const onMessage = (value: unknown) => {
      if (!value || typeof value !== "object") return;
      const message = value as Partial<DaemonSystemProxyIpcResponse>;
      if (message.channel !== "meowa:system-proxy:result" || message.id !== id) return;
      if (message.error) finish(new Error(message.error));
      else if (typeof message.result === "string") finish(undefined, message.result);
    };

    const onDisconnect = () => {
      finish(new Error("桌面宿主系统代理服务已断开连接"));
    };

    const timeout = setTimeout(() => {
      finish(new Error("系统代理探测超时"));
    }, timeoutMs);
    timeout.unref?.();

    process.on("message", onMessage);
    process.once("disconnect", onDisconnect);

    const payload: DaemonSystemProxyIpcRequest = {
      channel: "meowa:system-proxy:resolve",
      id,
    };
    process.send!(payload, (error?: Error | null) => {
      if (error) finish(error);
    });
  });
}

/** 在热更新网络代理后，向 Electron 主进程单向广播最新生效代理以便桌面窗口 Session 同步生效 */
export function notifyDesktopNetworkProxyApplied(proxy: EffectiveNetworkProxy): boolean {
  if (
    process.env[ENV_KEYS.systemProxyIpc] !== "1" ||
    !process.connected ||
    typeof process.send !== "function"
  ) {
    return false;
  }
  const notice: DaemonNetworkProxyApplyIpcNotice = {
    channel: "meowa:network-proxy:apply",
    proxy,
  };
  process.send(notice, () => {
    // 忽略关闭竞争态下的管道写入异常
  });
  return true;
}

/**
 * 将 Windows Internet Settings 的 `ProxyServer` 注册表值转换为标准 Electron PAC 指令串：
 * - 单地址混合端口（如 "127.0.0.1:7897" 或 "http://127.0.0.1:7897"）-> "PROXY 127.0.0.1:7897"
 * - 分协议映射（如 "http=127.0.0.1:10809;https=127.0.0.1:10809;socks=127.0.0.1:10808"）-> 优先选 https / http，回退 socks
 */
export function parseWindowsProxyServerString(rawServer: string): string {
  const trimmed = rawServer.trim();
  if (!trimmed) return "DIRECT";

  if (!trimmed.includes("=")) {
    return formatSingleProxyEntry(trimmed);
  }

  const byScheme = new Map<string, string>();
  for (const part of trimmed.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const scheme = part.slice(0, eqIndex).trim().toLowerCase();
    const target = part.slice(eqIndex + 1).trim();
    if (scheme && target) {
      byScheme.set(scheme, target);
    }
  }

  const preferred = byScheme.get("https") ?? byScheme.get("http");
  if (preferred) {
    return formatSingleProxyEntry(preferred);
  }

  const socks = byScheme.get("socks") ?? byScheme.get("socks5") ?? byScheme.get("socks4");
  if (socks) {
    const cleaned = socks.replace(/^socks5?:\/\//iu, "").replace(/\/+$/u, "");
    return cleaned ? `SOCKS5 ${cleaned}` : "DIRECT";
  }

  return "DIRECT";
}

function formatSingleProxyEntry(entry: string): string {
  const cleaned = entry.trim().replace(/\/+$/u, "");
  if (!cleaned) return "DIRECT";
  if (/^https:\/\//iu.test(cleaned)) {
    return `HTTPS ${cleaned.slice("https://".length)}`;
  }
  if (/^http:\/\//iu.test(cleaned)) {
    return `PROXY ${cleaned.slice("http://".length)}`;
  }
  if (/^socks5?:\/\//iu.test(cleaned)) {
    return `SOCKS5 ${cleaned.replace(/^socks5?:\/\//iu, "")}`;
  }
  return `PROXY ${cleaned}`;
}

/**
 * 当守护进程以独立 Node 模式（如 `bun run dev`）运行在 Windows 上时，
 * 直接通过系统内置 `reg.exe` 查询当前用户 Internet Settings 代理开关与端口，零原生依赖。
 */
export async function readWindowsRegistrySystemProxy(): Promise<string> {
  if (process.platform !== "win32") return "DIRECT";
  const [enableVal, serverVal] = await Promise.all([
    queryWindowsRegValue(WINDOWS_INTERNET_SETTINGS_KEY, "ProxyEnable"),
    queryWindowsRegValue(WINDOWS_INTERNET_SETTINGS_KEY, "ProxyServer"),
  ]);

  // ProxyEnable 为 REG_DWORD（形如 0x1 或 1）时表示系统代理已开启
  const enabled = enableVal ? Number.parseInt(enableVal, 0) === 1 : false;
  if (!enabled || !serverVal) {
    return "DIRECT";
  }
  return parseWindowsProxyServerString(serverVal);
}

function queryWindowsRegValue(keyPath: string, valueName: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      "reg.exe",
      ["query", keyPath, "/v", valueName],
      { timeout: 4_000, encoding: "utf8", windowsHide: true },
      (err, stdout) => {
        if (err || !stdout) {
          resolve(null);
          return;
        }
        for (const rawLine of stdout.split(/\r?\n/u)) {
          const line = rawLine.trim();
          const match = /\bREG_(?:DWORD|SZ|EXPAND_SZ)\s+(.*)$/iu.exec(line);
          if (match?.[1]?.trim()) {
            resolve(match[1].trim());
            return;
          }
        }
        resolve(null);
      },
    );
  });
}

/** 自动选择当前运行环境可用的最优系统代理探测器：桌面宿主下走 Electron IPC，独立 Windows 进程回退注册表查询 */
export function resolveDefaultSystemProxyResolver(): (() => Promise<string>) | undefined {
  if (
    process.env[ENV_KEYS.systemProxyIpc] === "1" &&
    process.connected &&
    typeof process.send === "function"
  ) {
    return () => requestElectronSystemProxy();
  }
  if (process.platform === "win32") {
    return () => readWindowsRegistrySystemProxy();
  }
  return undefined;
}
