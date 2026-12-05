// 守护进程侧 Electron 主进程 safeStorage 凭据代理客户端（基于受控父子 Node IPC 通道）
import { randomUUID } from "node:crypto";
import {
  InMemoryCredentialVault,
  type CredentialVaultProvider,
  type DaemonVaultIpcRequest,
  type DaemonVaultIpcResponse,
} from "../../shared/credential-vault.js";

/**
 * 通过父子进程内置 Node IPC 通道请求 Electron 主进程 DesktopSafeCredentialVault 执行加解密：
 * 解决 ELECTRON_RUN_AS_NODE=1 模式下守护进程无法直接访问 electron.safeStorage 的限制。
 */
export class NodeIpcCredentialVaultClient implements CredentialVaultProvider {
  readonly isPersistent = true;
  readonly #pending = new Map<
    string,
    {
      readonly resolve: (value: string | null) => void;
      readonly reject: (err: Error) => void;
      readonly timer: NodeJS.Timeout;
    }
  >();

  constructor(private readonly timeoutMs = 10_000) {
    process.on("message", (raw: unknown) => {
      if (!raw || typeof raw !== "object") return;
      const msg = raw as Partial<DaemonVaultIpcResponse>;
      if (msg.channel !== "meowa:vault-reply" || typeof msg.requestId !== "string") {
        return;
      }
      const waiter = this.#pending.get(msg.requestId);
      if (!waiter) return;
      this.#pending.delete(msg.requestId);
      clearTimeout(waiter.timer);

      if (msg.ok) {
        waiter.resolve(msg.value ?? null);
      } else {
        waiter.reject(new Error(msg.error ?? "主进程凭据保险箱操作失败"));
      }
    });

    process.on("disconnect", () => {
      for (const waiter of this.#pending.values()) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error("与桌面宿主主进程的凭据 IPC 通道已断开"));
      }
      this.#pending.clear();
    });
  }

  async saveSecret(key: string, plainSecret: string): Promise<void> {
    await this.#request({
      channel: "meowa:vault-op",
      requestId: randomUUID(),
      op: "save",
      key,
      secret: plainSecret,
    });
  }

  async readSecret(key: string): Promise<string | null> {
    return this.#request({
      channel: "meowa:vault-op",
      requestId: randomUUID(),
      op: "read",
      key,
    });
  }

  async deleteSecret(key: string): Promise<void> {
    await this.#request({
      channel: "meowa:vault-op",
      requestId: randomUUID(),
      op: "delete",
      key,
    });
  }

  #request(payload: DaemonVaultIpcRequest): Promise<string | null> {
    if (!process.connected || typeof process.send !== "function") {
      return Promise.reject(new Error("当前守护进程未连接桌面主进程 IPC 凭据代理通道"));
    }

    return new Promise<string | null>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(payload.requestId);
        reject(new Error(`主进程凭据保险箱响应超时 (${String(this.timeoutMs)}ms)`));
      }, this.timeoutMs);
      timer.unref?.();

      this.#pending.set(payload.requestId, { resolve, reject, timer });
      process.send!(payload, (err?: Error | null) => {
        if (err) {
          clearTimeout(timer);
          this.#pending.delete(payload.requestId);
          reject(err);
        }
      });
    });
  }
}

/** 根据当前进程是否显式挂载了 Electron 主进程 safeStorage IPC 凭据通道，自动选择系统级加密代理或纯内存零落盘保险箱 */
export function resolveDefaultDaemonCredentialVault(): CredentialVaultProvider {
  if (
    process.env.MEOWA_VAULT_IPC === "1" &&
    process.connected &&
    typeof process.send === "function"
  ) {
    return new NodeIpcCredentialVaultClient();
  }
  return new InMemoryCredentialVault();
}
