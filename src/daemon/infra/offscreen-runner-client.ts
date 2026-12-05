// 守护进程侧 Electron 主进程离屏 Chromium 试玩 IPC 客户端（MEOWA_OFFSCREEN_WEB_IPC=1 时自动激活）
import { randomUUID } from "node:crypto";
import type { WebPlaytestStep } from "../../shared/web-preview.js";
import type { BridgePlaytestReply } from "../web-preview/preview-proxy.js";
import type { HeadlessBrowserPlaytestRunner } from "../web-preview/web-preview-service.js";

export interface DaemonOffscreenPlaytestIpcRequest {
  readonly channel: "meowa:offscreen-playtest";
  readonly requestId: string;
  readonly proxyUrl: string;
  readonly steps: readonly WebPlaytestStep[];
}

export interface DaemonOffscreenPlaytestIpcResponse {
  readonly channel: "meowa:offscreen-playtest-reply";
  readonly requestId: string;
  readonly ok: boolean;
  readonly reply?: BridgePlaytestReply;
  readonly error?: string;
}

/** 创建基于受控父子 Node IPC 的离屏 Chromium 试玩执行器客户端 */
export function resolveDefaultOffscreenWebRunner(
  timeoutMs = 25_000,
): HeadlessBrowserPlaytestRunner | undefined {
  if (
    process.env.MEOWA_OFFSCREEN_WEB_IPC !== "1" ||
    !process.connected ||
    typeof process.send !== "function"
  ) {
    return undefined;
  }

  const pending = new Map<
    string,
    {
      readonly resolve: (reply: BridgePlaytestReply) => void;
      readonly reject: (err: Error) => void;
      readonly timer: NodeJS.Timeout;
    }
  >();

  process.on("message", (raw: unknown) => {
    if (!raw || typeof raw !== "object") return;
    const msg = raw as Partial<DaemonOffscreenPlaytestIpcResponse>;
    if (msg.channel !== "meowa:offscreen-playtest-reply" || typeof msg.requestId !== "string") {
      return;
    }
    const waiter = pending.get(msg.requestId);
    if (!waiter) return;
    pending.delete(msg.requestId);
    clearTimeout(waiter.timer);
    if (msg.ok && msg.reply) {
      waiter.resolve(msg.reply);
    } else {
      waiter.reject(new Error(msg.error ?? "桌面主进程离屏 Chromium 试玩执行失败"));
    }
  });

  process.on("disconnect", () => {
    for (const waiter of pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error("与桌面宿主主进程的离屏试玩 IPC 通道已断开"));
    }
    pending.clear();
  });

  return ({ proxyUrl, steps }) =>
    new Promise<BridgePlaytestReply>((resolve, reject) => {
      if (!process.connected || typeof process.send !== "function") {
        reject(new Error("当前守护进程未连接桌面主进程离屏试玩 IPC 通道"));
        return;
      }
      const requestId = randomUUID();
      const timer = setTimeout(() => {
        pending.delete(requestId);
        reject(new Error(`桌面主进程离屏试玩响应超时 (${String(timeoutMs)}ms)`));
      }, timeoutMs);
      timer.unref?.();

      pending.set(requestId, { resolve, reject, timer });
      const payload: DaemonOffscreenPlaytestIpcRequest = {
        channel: "meowa:offscreen-playtest",
        requestId,
        proxyUrl,
        steps,
      };
      process.send(payload, (err?: Error | null) => {
        if (err) {
          clearTimeout(timer);
          pending.delete(requestId);
          reject(err);
        }
      });
    });
}
