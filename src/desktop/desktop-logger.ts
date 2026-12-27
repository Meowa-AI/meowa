// 桌面端轻量纯标准库滚动日志文件器（自动脱敏敏感凭据，超过上限轮转保留 .1 备份）
import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import { redactSecrets } from "../daemon/infra/redact.js";

const DEFAULT_MAX_LOG_BYTES = 2 * 1024 * 1024;

export class DesktopRollingLogger {
  readonly #filePath: string;
  readonly #maxBytes: number;
  #dirReady = false;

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
      this.#rotateIfNeeded();
      const safeMsg = redactSecrets(message).replace(/\r?\n$/u, "");
      const line = `[${new Date().toISOString()}] [${level}] ${safeMsg}\n`;
      appendFileSync(this.#filePath, line, "utf8");
    } catch {
      // 日志落盘失败绝不可影响桌面主进程稳定运行
    }
  }

  /** 记录来自子进程流（stdout/stderr）的原始文本块（逐行脱敏落盘） */
  writeRawChunk(level: "INFO" | "ERROR", chunk: string): void {
    const lines = chunk.split(/\r?\n/u).filter((l) => l.trim().length > 0);
    for (const line of lines) {
      this.write(level, line);
    }
  }

  #rotateIfNeeded(): void {
    try {
      const info = statSync(this.#filePath);
      if (info.size < this.#maxBytes) return;
      renameSync(this.#filePath, `${this.#filePath}.1`);
    } catch {
      // 文件尚未创建或已被并发轮转时忽略
    }
  }
}
