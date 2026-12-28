// 纯 JS/TS 内嵌终端会话管理器（零原生 node-pty 依赖，基于 Node child_process 与单例 SSE 实时推流）
// 安全红线：
// 1. 外部未信任工程（!isProjectTrustedToRun）严禁拉起 Shell；
// 2. 自动剥离守护进程访问令牌、删除票据密钥、IPC 标记及 ELECTRON_RUN_AS_NODE，防凭据与运行态污染；
// 3. 所有子进程均纳入 registerProjectProcess 与 terminateProjectProcess 进程树回收。

import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { ENV_KEYS } from "../../shared/brand.js";
import { isProjectTrustedToRun, type ProjectState } from "../../shared/contracts.js";
import type { RuntimeEventBus } from "../../shared/events.js";
import type {
  CreateTerminalSessionRequest,
  SendTerminalInputRequest,
  TerminalOutputStream,
  TerminalSessionDetail,
  TerminalSessionStatus,
  TerminalSessionSummary,
} from "../../shared/terminal.js";
import { registerProjectProcess, terminateProjectProcess } from "../process-lifecycle.js";

/** 单项目允许并发保留的最大终端标签数 */
const MAX_SESSIONS_PER_PROJECT = 6;
/** 单会话内存滚动缓冲区上限（字符数，约 200 KiB） */
const MAX_SCROLLBACK_CHARS = 200_000;
/** SSE 输出合并刷新间隔（避免密集构建日志触发高频微包） */
const OUTPUT_FLUSH_INTERVAL_MS = 24;
/** 单次即时刷新阈值 */
const OUTPUT_IMMEDIATE_FLUSH_CHARS = 4096;

/** 剥离所有守护进程内部密钥与 Electron 降级变量，确保用户终端干净安全 */
function buildSanitizedTerminalEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const strippedKeys = [
    ENV_KEYS.daemonToken,
    ENV_KEYS.daemonTokenStdin,
    ENV_KEYS.deleteTicketSecret,
    ENV_KEYS.systemProxyIpc,
    "ELECTRON_RUN_AS_NODE",
    "MEOWA_VAULT_IPC",
    "MEOWA_OFFSCREEN_WEB_IPC",
    "MEOWA_TRASH_IPC",
    "MEOWA_PROJECT_PROCESS_IPC",
  ];
  for (const key of strippedKeys) {
    delete env[key];
  }
  env.TERM = env.TERM || "xterm-256color";
  env.FORCE_COLOR = "1";
  env.CLICOLOR = "1";
  return env;
}

/** 根据操作系统选择交互式常驻 Shell 与启动参数 */
function resolveShellLaunchSpec(): {
  readonly command: string;
  readonly args: readonly string[];
  readonly label: string;
  readonly initCommand?: string;
} {
  if (process.platform === "win32") {
    const systemRoot = process.env.SystemRoot || "C:\\Windows";
    const psExe = path.join(
      systemRoot,
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );
    const command = existsSync(psExe) ? psExe : "powershell.exe";
    return {
      command,
      // -Command - 使 PowerShell 从管道逐行持续执行命令并保留会话环境与工作目录
      args: ["-NoLogo", "-NoProfile", "-NoExit", "-Command", "-"],
      label: "PowerShell",
      // 强制统一 UTF-8 编解码，杜绝 Windows 中文/Emoji 输出乱码
      initCommand:
        "[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false); [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $OutputEncoding = [Console]::OutputEncoding; function prompt { '' }",
    };
  }

  const preferred = process.env.SHELL?.trim();
  const shellPath =
    preferred && existsSync(preferred)
      ? preferred
      : existsSync("/bin/bash")
        ? "/bin/bash"
        : "/bin/sh";
  const label = path.basename(shellPath);
  return {
    command: shellPath,
    args: [],
    label,
  };
}

/** 校验可选子目录参数严格落在项目工作区根目录之内 */
function resolveTerminalCwd(workspaceRoot: string, requestedRel?: string): string {
  const base = path.resolve(workspaceRoot);
  if (!requestedRel?.trim()) return base;
  const candidate = path.resolve(base, requestedRel.trim());
  const rel = path.relative(base, candidate);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error("安全拒绝：终端工作目录必须位于当前项目目录内");
  }
  if (!existsSync(candidate)) {
    throw new Error(`指定的终端目录不存在：${requestedRel}`);
  }
  return candidate;
}

interface ActiveTerminalSession {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly shell: string;
  readonly cwd: string;
  status: TerminalSessionStatus;
  exitCode: number | null;
  readonly createdAt: string;
  updatedAt: string;
  buffer: string;
  child: ChildProcess | null;
  generation: number;
  pendingChunks: Array<{ readonly stream: TerminalOutputStream; readonly text: string }>;
  flushTimer: ReturnType<typeof setTimeout> | null;
}

export class TerminalSessionManager {
  readonly #sessions = new Map<string, ActiveTerminalSession>();
  readonly #projectSessionCounters = new Map<string, number>();

  constructor(private readonly events: RuntimeEventBus) {}

  /** 列出指定项目的全部终端会话摘要 */
  listSessions(projectId: string): readonly TerminalSessionSummary[] {
    const list: TerminalSessionSummary[] = [];
    for (const s of this.#sessions.values()) {
      if (s.projectId === projectId) {
        list.push(this.#toSummary(s));
      }
    }
    return list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /** 读取单个终端会话详情（含滚动缓冲区） */
  getSession(projectId: string, sessionId: string): TerminalSessionDetail | null {
    const s = this.#sessions.get(sessionId);
    if (!s || s.projectId !== projectId) return null;
    this.#flushPendingOutput(s);
    return {
      ...this.#toSummary(s),
      buffer: s.buffer,
    };
  }

  /** 为受信任项目创建并启动一个新的交互式终端会话 */
  createSession(
    project: ProjectState,
    request: CreateTerminalSessionRequest = {},
  ): TerminalSessionDetail {
    if (!isProjectTrustedToRun(project)) {
      throw Object.assign(
        new Error(
          "安全保护：当前外部导入工程尚未确认信任，请先点击信任工程后再打开内嵌终端。",
        ),
        { statusCode: 409 },
      );
    }

    const existingCount = this.listSessions(project.id).length;
    if (existingCount >= MAX_SESSIONS_PER_PROJECT) {
      throw Object.assign(
        new Error(`单项目最多同时开启 ${String(MAX_SESSIONS_PER_PROJECT)} 个内嵌终端标签页`),
        { statusCode: 400 },
      );
    }

    const cwd = resolveTerminalCwd(project.workspacePath, request.cwd);
    const launch = resolveShellLaunchSpec();
    const seq = (this.#projectSessionCounters.get(project.id) ?? 0) + 1;
    this.#projectSessionCounters.set(project.id, seq);

    const now = new Date().toISOString();
    const session: ActiveTerminalSession = {
      id: `term_${randomUUID().slice(0, 10)}`,
      projectId: project.id,
      title: request.title?.trim() || `${launch.label} ${String(seq)}`,
      shell: launch.label,
      cwd,
      status: "running",
      exitCode: null,
      createdAt: now,
      updatedAt: now,
      buffer: "",
      child: null,
      generation: 0,
      pendingChunks: [],
      flushTimer: null,
    };

    this.#sessions.set(session.id, session);
    this.#spawnShellIntoSession(session, launch);
    this.#appendOutput(
      session,
      "system",
      `\x1b[90m[${launch.label}] ${cwd}\x1b[0m\n`,
    );
    this.#flushPendingOutput(session);
    return {
      ...this.#toSummary(session),
      buffer: session.buffer,
    };
  }

  /** 向终端发送命令行、原始标准输入或 Ctrl+C 中断信号 */
  async sendInput(
    project: ProjectState,
    sessionId: string,
    request: SendTerminalInputRequest,
  ): Promise<TerminalSessionSummary> {
    if (!isProjectTrustedToRun(project)) {
      throw Object.assign(
        new Error("安全保护：未信任工程禁止向终端发送命令"),
        { statusCode: 409 },
      );
    }
    const session = this.#requireSession(project.id, sessionId);

    if (request.interrupt) {
      await this.#interruptSession(session);
      return this.#toSummary(session);
    }

    // 若原 Shell 已退出且用户继续输入命令，自动无缝重建 Shell 进程
    if (!session.child || session.status !== "running" || !session.child.stdin?.writable) {
      this.#spawnShellIntoSession(session, resolveShellLaunchSpec());
      this.#appendOutput(session, "system", `\x1b[90m[shell restarted]\x1b[0m\n`);
    }

    if (typeof request.command === "string") {
      const cmdLine = request.command.replace(/\r?\n$/u, "");
      if (cmdLine.length > 0) {
        this.#appendOutput(
          session,
          "system",
          `\x1b[36m❯\x1b[0m \x1b[1m${cmdLine}\x1b[0m\n`,
        );
      } else {
        this.#appendOutput(session, "system", "\n");
      }
      session.child?.stdin?.write(`${cmdLine}\n`, "utf8");
      session.updatedAt = new Date().toISOString();
      this.#flushPendingOutput(session);
      return this.#toSummary(session);
    }

    if (typeof request.data === "string" && request.data.length > 0) {
      session.child?.stdin?.write(request.data, "utf8");
      session.updatedAt = new Date().toISOString();
      return this.#toSummary(session);
    }

    return this.#toSummary(session);
  }

  /** 清空指定终端的滚动缓冲区 */
  clearSession(projectId: string, sessionId: string): TerminalSessionSummary {
    const session = this.#requireSession(projectId, sessionId);
    this.#clearFlushTimer(session);
    session.pendingChunks = [];
    session.buffer = "";
    session.updatedAt = new Date().toISOString();
    return this.#toSummary(session);
  }

  /** 重启指定终端底层 Shell 进程（保留标签与上下文目录） */
  async restartSession(
    project: ProjectState,
    sessionId: string,
  ): Promise<TerminalSessionSummary> {
    if (!isProjectTrustedToRun(project)) {
      throw Object.assign(
        new Error("安全保护：未信任工程禁止重启终端"),
        { statusCode: 409 },
      );
    }
    const session = this.#requireSession(project.id, sessionId);
    const prevChild = session.child;
    session.generation += 1;
    session.child = null;
    if (prevChild) {
      await terminateProjectProcess(prevChild).catch(() => undefined);
    }
    const launch = resolveShellLaunchSpec();
    this.#spawnShellIntoSession(session, launch);
    this.#appendOutput(
      session,
      "system",
      `\x1b[90m[${launch.label} restarted] ${session.cwd}\x1b[0m\n`,
    );
    this.#flushPendingOutput(session);
    return this.#toSummary(session);
  }

  /** 关闭单个终端会话并回收整棵子进程树 */
  async closeSession(projectId: string, sessionId: string): Promise<boolean> {
    const session = this.#sessions.get(sessionId);
    if (!session || session.projectId !== projectId) return false;
    this.#sessions.delete(sessionId);
    this.#clearFlushTimer(session);
    session.generation += 1;
    const child = session.child;
    session.child = null;
    if (child) {
      await terminateProjectProcess(child).catch(() => undefined);
    }
    return true;
  }

  /** 关闭某个项目下的全部终端（删除或卸载项目时调用） */
  async closeProjectSessions(projectId: string): Promise<void> {
    const targets = [...this.#sessions.values()].filter((s) => s.projectId === projectId);
    await Promise.allSettled(targets.map((s) => this.closeSession(projectId, s.id)));
  }

  /** 守护进程退出时回收所有活跃终端子进程树 */
  async dispose(): Promise<void> {
    const all = [...this.#sessions.values()];
    this.#sessions.clear();
    await Promise.allSettled(
      all.map(async (s) => {
        this.#clearFlushTimer(s);
        s.generation += 1;
        const child = s.child;
        s.child = null;
        if (child) {
          await terminateProjectProcess(child).catch(() => undefined);
        }
      }),
    );
  }

  #requireSession(projectId: string, sessionId: string): ActiveTerminalSession {
    const session = this.#sessions.get(sessionId);
    if (!session || session.projectId !== projectId) {
      throw Object.assign(new Error("终端会话不存在或已关闭"), { statusCode: 404 });
    }
    return session;
  }

  #spawnShellIntoSession(
    session: ActiveTerminalSession,
    launch: ReturnType<typeof resolveShellLaunchSpec>,
  ): void {
    const gen = ++session.generation;
    const child = spawn(launch.command, [...launch.args], {
      cwd: session.cwd,
      env: buildSanitizedTerminalEnv(),
      stdio: ["pipe", "pipe", "pipe"],
      detached: process.platform !== "win32",
      windowsHide: true,
    });
    registerProjectProcess(child);
    session.child = child;
    session.status = "running";
    session.exitCode = null;
    session.updatedAt = new Date().toISOString();

    // 初始化 UTF-8 编码与精简提示符
    if (launch.initCommand && child.stdin?.writable) {
      child.stdin.write(`${launch.initCommand}\n`, "utf8");
    }

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      if (session.generation !== gen) return;
      this.#appendOutput(session, "stdout", chunk);
    });

    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      if (session.generation !== gen) return;
      this.#appendOutput(session, "stderr", chunk);
    });

    child.once("error", (err) => {
      if (session.generation !== gen) return;
      this.#appendOutput(session, "stderr", `Shell error: ${err.message}\n`);
      session.status = "exited";
      session.exitCode = 1;
      session.child = null;
      this.#flushPendingOutput(session);
      this.#emitStatus(session);
    });

    child.once("close", (code) => {
      if (session.generation !== gen) return;
      session.status = "exited";
      session.exitCode = code ?? 0;
      session.child = null;
      session.updatedAt = new Date().toISOString();
      this.#appendOutput(
        session,
        "system",
        `\x1b[90m[process exited with code ${String(code ?? 0)}]\x1b[0m\n`,
      );
      this.#flushPendingOutput(session);
      this.#emitStatus(session);
    });

    this.#emitStatus(session);
  }

  /**
   * 纯 JS/TS 跨平台中断（Ctrl+C）：
   * - POSIX 向进程组发送 SIGINT，中断前台任务同时保留 Shell；
   * - Windows 管道模式无真实控制台 Ctrl+C 信号，直接回收子进程树并在原目录秒级重建干净 Shell。
   */
  async #interruptSession(session: ActiveTerminalSession): Promise<void> {
    const child = session.child;
    if (!child || child.exitCode !== null) {
      return;
    }

    if (process.platform !== "win32" && child.pid) {
      try {
        process.kill(-child.pid, "SIGINT");
        this.#appendOutput(session, "system", "\x1b[33m^C\x1b[0m\n");
        this.#flushPendingOutput(session);
        return;
      } catch {
        // 回退到整树回收并重建
      }
    }

    session.generation += 1;
    session.child = null;
    await terminateProjectProcess(child).catch(() => undefined);
    this.#appendOutput(session, "system", "\x1b[33m^C (已中断，终端已恢复就绪)\x1b[0m\n");
    this.#spawnShellIntoSession(session, resolveShellLaunchSpec());
    this.#flushPendingOutput(session);
  }

  #appendOutput(
    session: ActiveTerminalSession,
    stream: TerminalOutputStream,
    rawText: string,
  ): void {
    if (!rawText) return;
    const normalized = rawText.replace(/\r\n/gu, "\n");
    session.buffer += normalized;
    if (session.buffer.length > MAX_SCROLLBACK_CHARS) {
      session.buffer = session.buffer.slice(-MAX_SCROLLBACK_CHARS);
    }
    session.updatedAt = new Date().toISOString();

    const last = session.pendingChunks[session.pendingChunks.length - 1];
    if (last && last.stream === stream) {
      session.pendingChunks[session.pendingChunks.length - 1] = {
        stream,
        text: `${last.text}${normalized}`,
      };
    } else {
      session.pendingChunks.push({ stream, text: normalized });
    }

    const totalPending = session.pendingChunks.reduce((acc, item) => acc + item.text.length, 0);
    if (totalPending >= OUTPUT_IMMEDIATE_FLUSH_CHARS) {
      this.#flushPendingOutput(session);
      return;
    }
    if (!session.flushTimer) {
      session.flushTimer = setTimeout(() => {
        session.flushTimer = null;
        this.#flushPendingOutput(session);
      }, OUTPUT_FLUSH_INTERVAL_MS);
      session.flushTimer.unref?.();
    }
  }

  #flushPendingOutput(session: ActiveTerminalSession): void {
    this.#clearFlushTimer(session);
    if (session.pendingChunks.length === 0) return;
    const batch = session.pendingChunks.splice(0, session.pendingChunks.length);
    const now = Date.now();
    for (const part of batch) {
      this.events.publish({
        type: "terminal.output",
        projectId: session.projectId,
        sessionId: session.id,
        stream: part.stream,
        chunk: part.text,
        timestamp: now,
      });
    }
  }

  #emitStatus(session: ActiveTerminalSession): void {
    this.events.publish({
      type: "terminal.status",
      projectId: session.projectId,
      sessionId: session.id,
      status: session.status,
      exitCode: session.exitCode,
      timestamp: Date.now(),
    });
  }

  #clearFlushTimer(session: ActiveTerminalSession): void {
    if (session.flushTimer) {
      clearTimeout(session.flushTimer);
      session.flushTimer = null;
    }
  }

  #toSummary(session: ActiveTerminalSession): TerminalSessionSummary {
    return {
      id: session.id,
      projectId: session.projectId,
      title: session.title,
      shell: session.shell,
      cwd: session.cwd,
      status: session.status,
      exitCode: session.exitCode,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    };
  }
}
