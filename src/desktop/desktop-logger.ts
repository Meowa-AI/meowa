// 桌面端轻量纯标准库滚动日志文件器（自动脱敏敏感凭据、行缓冲防拆行、超过上限轮转保留 .1 备份）
import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import { redactSecrets } from "../daemon/infra/redact.js";

const DEFAULT_MAX_LOG_BYTES = 2 * 1024 * 1024;
/** 避免每写一行都执行一次 statSync，累计写入达到此步长才检查轮转 */
const ROTATE_CHECK_STRIDE_BYTES = 32 * 1024;

export class DesktopRollingLogger {
  readonly #filePath: string;
  readonly #maxBytes: number;
  #dirReady = false;
  #bytesSinceRotateCheck = ROTATE_CHECK_STRIDE_BYTES;
  readonly #rawRemainders: Record<"INFO" | "ERROR", string> = { INFO: "", ERROR: "" };

  constructor(logDir: string, fileName: string, maxBytes = DEFAULT_MAX_LOG_BYTES) {
    this.#filePath = path.join(logDir, fileName);
    this.#maxBytes = Math.max(64 * 1024, maxBytes);
  }

  get filePath(): string {
    return this.#filePath;
  }

  /** 写入一条带时间戳与级别标记的脱敏日志，写入异常时静默降级不阻断主流程 */
  write(level: "INFO" | "WARN" | "ERROR", message: string): void {
    try {
      if (!this.#dirReady) {
        mkdirSync(path.dirname(this.#filePath), { recursive: true });
        this.#dirReady = true;
      }
      if (this.#bytesSinceRotateCheck >= ROTATE_CHECK_STRIDE_BYTES) {
        this.#rotateIfNeeded();
        this.#bytesSinceRotateCheck = 0;
      }
      const safeMsg = redactSecrets(message).replace(/\r?\n$/u, "");
      const line = `[${new Date().toISOString()}] [${level}] ${safeMsg}\n`;
      appendFileSync(this.#filePath, line, "utf8");
      this.#bytesSinceRotateCheck += Buffer.byteLength(line, "utf8");
    } catch {
      // 日志落盘失败绝不可影响桌面主进程稳定运行
    }
  }

  /** 记录来自子进程流（stdout/stderr）的原始文本块：按行缓冲拼接跨 chunk 碎片后脱敏落盘 */
  writeRawChunk(level: "INFO" | "ERROR", chunk: string): void {
    const merged = `${this.#rawRemainders[level]}${chunk}`;
    const lines = merged.split(/\r?\n/u);
    this.#rawRemainders[level] = lines.pop() ?? "";
    for (const line of lines) {
      if (line.trim().length > 0) {
        this.write(level, line);
      }
    }
    // 防止单行无换行超长输出无限积压缓冲
    if (this.#rawRemainders[level].length > 8192) {
      this.write(level, this.#rawRemainders[level]);
      this.#rawRemainders[level] = "";
    }
  }

  /** 刷新尚未遇到换行符的末尾残留行 */
  flushRaw(level?: "INFO" | "ERROR"): void {
    const targets: readonly ("INFO" | "ERROR")[] = level ? [level] : ["INFO", "ERROR"];
    for (const key of targets) {
      const rem = this.#rawRemainders[key].trim();
      this.#rawRemainders[key] = "";
      if (rem) this.write(key, rem);
    }
  }

  #rotateIfNeeded(): void {
    try {
      const info = statSync(this.#filePath);
      if (info.size < this.#maxBytes) return;
      renameSync(this.#filePath, `${this.#filePath}.1`);
    } catch {
      // 文件尚未创建或 Windows 下被查看器占用无法重命名时静默跳过
    }
  }
}
