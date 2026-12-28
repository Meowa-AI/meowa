// 守护进程结构化日志输出工具：将脱敏后的关键运行事件、报错堆栈与 CLI stderr 输出至 stderr，由桌面宿主落盘至 daemon.log
import { redactSecrets } from "./redact.js";

function emitLog(level: "INFO" | "WARN" | "ERROR", tag: string, message: string): void {
  // 在自动化 Vitest 单测环境下避免刷屏，除非显式开启 MEOWA_DAEMON_LOG=1
  if (process.env.VITEST && process.env.MEOWA_DAEMON_LOG !== "1") {
    return;
  }
  const ts = new Date().toISOString();
  const safeMsg = redactSecrets(message);
  process.stderr.write(`[${ts}] [${level}] [${tag}] ${safeMsg}\n`);
}

/** 记录守护进程关键生命周期信息 */
export function logDaemonInfo(tag: string, message: string): void {
  emitLog("INFO", tag, message);
}

/** 记录守护进程告警信息 */
export function logDaemonWarn(tag: string, message: string): void {
  emitLog("WARN", tag, message);
}

/** 记录守护进程异常与脱敏堆栈 */
export function logDaemonError(tag: string, message: string, err?: unknown): void {
  const detail =
    err instanceof Error
      ? `${err.message}${err.stack ? `\n${err.stack}` : ""}`
      : err !== undefined
        ? String(err)
        : "";
  emitLog("ERROR", tag, detail ? `${message}: ${detail}` : message);
}
