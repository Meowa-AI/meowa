// 四大本地 BYOS CLI 协议流式驱动（Claude Code / Codex / Antigravity ACP v1 / OpenCode）
// 统一支持：
// 1. 每回合隔离令牌的本地 MCP 工具桥注入（HTTP 直连或纯 Node stdio-http-relay 回退）；
// 2. Plan 只读规划模式权限切换；
// 3. 跨轮次原生会话 ID 续接（Session Resume）；
// 4. 实时流式文本/思考/工具调用增量回调与 AbortSignal 安全中断。

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import type { AgentRuntimeId } from "../../shared/agent-runtimes.js";
import { APP_DISPLAY_NAME, APP_SLUG, ENV_KEYS, MCP_BRIDGE_SERVER_NAME } from "../../shared/brand.js";
import type { ProjectState, PromptMode } from "../../shared/contracts.js";
import { PROJECT_PATHS } from "../../shared/project-layout.js";
import { registerProjectProcess, terminateProjectProcess } from "../process-lifecycle.js";
import type { DiscoveredExecutable } from "./discovery.js";

export interface CliTurnExecutionInput {
  readonly runtimeId: AgentRuntimeId;
  readonly executable: DiscoveredExecutable;
  readonly project: ProjectState;
  readonly cwdOverride?: string;
  readonly envOverrides?: Readonly<Record<string, string>>;
  readonly prompt: string;
  readonly mode: PromptMode;
  readonly modelId: string;
  readonly resumeSessionId?: string;
  readonly mcpHttpEndpoint: string;
  readonly mcpSessionToken: string;
  readonly signal: AbortSignal;
  readonly onTextDelta: (delta: string) => void;
  readonly onThinkingDelta: (delta: string) => void;
  readonly onToolStart: (toolCallId: string, toolName: string, summary: string) => void;
  readonly onToolEnd: (toolCallId: string, isError: boolean, preview?: string) => void;
}

export interface CliTurnExecutionResult {
  readonly externalSessionId?: string;
}

/** 解析编译后或开发态下的 stdio-http-relay 脚本绝对路径 */
function resolveRelayScriptPath(): { readonly runtimeArgs: readonly string[] } {
  const currentFile = fileURLToPath(import.meta.url);
  const isTsSource = currentFile.endsWith(".ts");
  const relayFile = path.resolve(
    path.dirname(currentFile),
    "../mcp",
    isTsSource ? "stdio-http-relay.ts" : "stdio-http-relay.js",
  );
  return {
    runtimeArgs: isTsSource ? ["--import", "tsx", relayFile] : [relayFile],
  };
}

/** 构造剔除守护进程主令牌的干净环境变量 */
function buildCleanCliEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
  delete env[ENV_KEYS.daemonToken];
  delete env[ENV_KEYS.daemonTokenStdin];
  if (extra?.ELECTRON_RUN_AS_NODE === undefined && process.versions.electron) {
    // 若使用 Node 执行 JS 垫片时才需要 ELECTRON_RUN_AS_NODE，原生二进制不强设
    delete env.ELECTRON_RUN_AS_NODE;
  }
  return env;
}

export async function runNativeCliTurn(
  input: CliTurnExecutionInput,
): Promise<CliTurnExecutionResult> {
  switch (input.runtimeId) {
    case "claude-code-cli":
      return runClaudeCodeTurn(input);
    case "codex-cli":
      return runCodexTurn(input);
    case "antigravity-cli":
      return runAntigravityAcpTurn(input);
    case "opencode-cli":
      return runOpenCodeTurn(input);
  }
}

/**
 * 1. Claude Code CLI 驱动：
 * - 设置 CLAUDE_CODE_ENTRYPOINT=meowa 避免 sdk-cli 双倍配额损耗；
 * - 在 .meowa/local 下生成瞬态 MCP 配置文件挂载 stdio-http-relay，回合结束立即销毁；
 * - Plan 模式强制切换 --permission-mode plan。
 */
async function runClaudeCodeTurn(
  input: CliTurnExecutionInput,
): Promise<CliTurnExecutionResult> {
  const effectiveCwd = input.cwdOverride ?? input.project.workspacePath;
  const localDir = path.join(effectiveCwd, PROJECT_PATHS.localTransientDir);
  await mkdir(localDir, { recursive: true });
  const mcpConfigFile = path.join(localDir, `claude-mcp-${randomUUID()}.json`);
  const relay = resolveRelayScriptPath();

  const mcpConfig = {
    mcpServers: {
      [MCP_BRIDGE_SERVER_NAME]: {
        command: process.execPath,
        args: [...relay.runtimeArgs, input.mcpHttpEndpoint],
        env: {
          ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
          MEOWA_MCP_SESSION_TOKEN: input.mcpSessionToken,
        },
      },
    },
  };
  await writeFile(mcpConfigFile, JSON.stringify(mcpConfig), { encoding: "utf8", mode: 0o600 });

  try {
    const cliArgs: string[] = [
      ...input.executable.prefixArgs,
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--mcp-config",
      mcpConfigFile,
      "--permission-mode",
      input.mode === "plan" ? "plan" : "acceptEdits",
    ];

    if (input.modelId && input.modelId !== "default") {
      cliArgs.push("--model", input.modelId);
    }
    if (input.resumeSessionId) {
      cliArgs.push("--resume", input.resumeSessionId);
    }

    const env = buildCleanCliEnv({
      ...(input.envOverrides ?? {}),
      ...(input.executable.prefixArgs.length > 0 && process.versions.electron
        ? { ELECTRON_RUN_AS_NODE: "1" }
        : {}),
      CLAUDE_CODE_ENTRYPOINT: APP_SLUG,
      CLAUDE_CODE_DISABLE_ARTIFACT: "1",
      CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
    });

    let externalSessionId = input.resumeSessionId;
    let finalResultError: string | undefined;

    await spawnJsonLinesProcess({
      command: input.executable.command,
      args: cliArgs,
      cwd: effectiveCwd,
      env,
      stdinText: input.prompt,
      signal: input.signal,
      onJsonLine: (msg) => {
        if (typeof msg.session_id === "string") {
          externalSessionId = msg.session_id;
        }
        if (msg.type === "assistant" && msg.message && typeof msg.message === "object") {
          const content = (msg.message as { content?: unknown }).content;
          if (Array.isArray(content)) {
            for (const block of content) {
              if (!block || typeof block !== "object") continue;
              const b = block as Record<string, unknown>;
              if (b.type === "text" && typeof b.text === "string") {
                input.onTextDelta(b.text);
              } else if (b.type === "thinking" && typeof b.thinking === "string") {
                input.onThinkingDelta(b.thinking);
              } else if (b.type === "tool_use" && typeof b.id === "string") {
                input.onToolStart(
                  b.id,
                  String(b.name ?? "tool"),
                  JSON.stringify(b.input ?? {}).slice(0, 80),
                );
              }
            }
          }
        } else if (msg.type === "result" && msg.is_error === true) {
          finalResultError = typeof msg.result === "string" ? msg.result : "Claude CLI turn failed";
        }
      },
    });

    if (finalResultError) {
      throw new Error(finalResultError);
    }

    return { externalSessionId };
  } finally {
    await rm(mcpConfigFile, { force: true }).catch(() => undefined);
  }
}

/**
 * 2. OpenAI Codex CLI 驱动：
 * - Plan 模式强制 -s read-only，常规模式 -s workspace-write；
 * - 动态通过 -c 注入 mcp_servers.meowa 本地桥配置。
 */
async function runCodexTurn(input: CliTurnExecutionInput): Promise<CliTurnExecutionResult> {
  const effectiveCwd = input.cwdOverride ?? input.project.workspacePath;
  const relay = resolveRelayScriptPath();
  const relayArgsToml = JSON.stringify([...relay.runtimeArgs, input.mcpHttpEndpoint]);

  const cliArgs: string[] = [
    ...input.executable.prefixArgs,
    "exec",
    "--json",
    "--skip-git-repo-check",
    "-C",
    effectiveCwd,
    "-s",
    input.mode === "plan" ? "read-only" : "workspace-write",
    "-c",
    `mcp_servers.${MCP_BRIDGE_SERVER_NAME}.command=${JSON.stringify(process.execPath)}`,
    "-c",
    `mcp_servers.${MCP_BRIDGE_SERVER_NAME}.args=${relayArgsToml}`,
  ];

  if (input.modelId && input.modelId !== "default") {
    cliArgs.push("-m", input.modelId);
  }

  if (input.resumeSessionId) {
    cliArgs.push("resume", input.resumeSessionId, "-");
  } else {
    cliArgs.push("-");
  }

  const env = buildCleanCliEnv({
    ...(input.envOverrides ?? {}),
    ...(input.executable.prefixArgs.length > 0 && process.versions.electron
      ? { ELECTRON_RUN_AS_NODE: "1" }
      : {}),
    MEOWA_MCP_SESSION_TOKEN: input.mcpSessionToken,
  });

  let threadId = input.resumeSessionId;

  await spawnJsonLinesProcess({
    command: input.executable.command,
    args: cliArgs,
    cwd: effectiveCwd,
    env,
    stdinText: input.prompt,
    signal: input.signal,
    onJsonLine: (msg) => {
      if (msg.type === "thread.started" && typeof msg.thread_id === "string") {
        threadId = msg.thread_id;
      } else if (msg.type === "item.completed" && msg.item && typeof msg.item === "object") {
        const item = msg.item as Record<string, unknown>;
        if (item.type === "agent_message" && typeof item.text === "string") {
          input.onTextDelta(item.text);
        } else if (item.type === "reasoning" && typeof item.text === "string") {
          input.onThinkingDelta(item.text);
        } else if (item.type === "command_execution" && typeof item.id === "string") {
          input.onToolStart(item.id, "shell", String(item.command ?? "").slice(0, 80));
          input.onToolEnd(item.id, item.exit_code !== 0);
        }
      }
    },
  });

  return { externalSessionId: threadId };
}

/**
 * 3. Antigravity CLI 原生 ACP v1 协议驱动（agy acp）：
 * - 修复评审 P1-1 / P1-3：一级内置支持，当 Agent 未声明 mcpCapabilities.http 时自动回退至 stdio-http-relay 注入 MCP 工具！
 */
async function runAntigravityAcpTurn(
  input: CliTurnExecutionInput,
): Promise<CliTurnExecutionResult> {
  const effectiveCwd = input.cwdOverride ?? input.project.workspacePath;
  const relay = resolveRelayScriptPath();
  const env = buildCleanCliEnv({
    ...(input.envOverrides ?? {}),
    ...(input.executable.prefixArgs.length > 0 && process.versions.electron
      ? { ELECTRON_RUN_AS_NODE: "1" }
      : {}),
  });

  const child = spawn(
    input.executable.command,
    [...input.executable.prefixArgs, "acp"],
    {
      cwd: effectiveCwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  registerProjectProcess(child);

  let stderrTail = "";
  child.stderr.on("data", (chunk: Buffer) => {
    stderrTail = `${stderrTail}${chunk.toString("utf8")}`.slice(-2000);
  });

  let nextRpcId = 1;
  const pending = new Map<
    number,
    {
      readonly resolve: (val: Record<string, unknown>) => void;
      readonly reject: (err: Error) => void;
      readonly timer: NodeJS.Timeout;
    }
  >();

  const rejectAllPending = (reason: Error) => {
    for (const waiter of pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(reason);
    }
    pending.clear();
  };

  child.once("error", (err) => {
    rejectAllPending(err);
  });

  child.once("exit", (code) => {
    const suffix = stderrTail.trim() ? `: ${stderrTail.trim().slice(-300)}` : "";
    rejectAllPending(
      new Error(`ACP agent exited unexpectedly (code=${String(code)})${suffix}`),
    );
  });

  const rl = readline.createInterface({ input: child.stdout });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) return;
    try {
      const msg = JSON.parse(trimmed) as {
        id?: number;
        method?: string;
        params?: Record<string, unknown>;
        result?: Record<string, unknown>;
        error?: { message?: string };
      };

      // 处理来自 ACP Agent 的反向请求（如 session/request_permission）
      if (typeof msg.id === "number" && typeof msg.method === "string") {
        if (msg.method === "session/request_permission") {
          const allow = input.mode !== "plan";
          child.stdin.write(
            `${JSON.stringify({
              jsonrpc: "2.0",
              id: msg.id,
              result: {
                outcome: allow
                  ? { outcome: "selected", optionId: "allow" }
                  : { outcome: "cancelled" },
              },
            })}\n`,
          );
        } else {
          child.stdin.write(
            `${JSON.stringify({
              jsonrpc: "2.0",
              id: msg.id,
              error: { code: -32601, message: "Method not supported by host" },
            })}\n`,
          );
        }
        return;
      }

      // 处理流式通知 session/update
      if (msg.method === "session/update" && msg.params) {
        const update = (msg.params.update ?? {}) as Record<string, unknown>;
        const updateKind = update.sessionUpdate;
        const content = (update.content ?? {}) as Record<string, unknown>;
        if (updateKind === "agent_message_chunk" && typeof content.text === "string") {
          input.onTextDelta(content.text);
        } else if (updateKind === "agent_thought_chunk" && typeof content.text === "string") {
          input.onThinkingDelta(content.text);
        } else if (updateKind === "tool_call" && typeof update.toolCallId === "string") {
          input.onToolStart(
            update.toolCallId,
            String(update.title ?? "acp_tool"),
            "",
          );
        } else if (updateKind === "tool_call_update" && typeof update.toolCallId === "string") {
          if (update.status === "completed" || update.status === "failed") {
            input.onToolEnd(update.toolCallId, update.status === "failed");
          }
        }
        return;
      }

      if (typeof msg.id === "number") {
        const waiter = pending.get(msg.id);
        if (!waiter) return;
        pending.delete(msg.id);
        clearTimeout(waiter.timer);
        if (msg.error) {
          waiter.reject(new Error(msg.error.message ?? "ACP RPC error"));
        } else {
          waiter.resolve(msg.result ?? {});
        }
      }
    } catch {
      // 忽略非 JSON 日志
    }
  });

  const rpcCall = (method: string, params: Record<string, unknown>, timeoutMs = 120_000) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      if (child.exitCode !== null) {
        reject(new Error(`ACP process already exited (${String(child.exitCode)})`));
        return;
      }
      const id = nextRpcId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`ACP RPC "${method}" timed out after ${String(timeoutMs)}ms`));
      }, timeoutMs);
      timer.unref?.();
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });

  const onAbort = () => {
    void terminateProjectProcess(child).catch(() => {});
  };
  input.signal.addEventListener("abort", onAbort, { once: true });

  try {
    const initRes = await rpcCall("initialize", {
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
      clientInfo: { name: APP_SLUG, title: APP_DISPLAY_NAME, version: "0.1.0" },
    });

    const agentCaps = (initRes.agentCapabilities ?? {}) as Record<string, unknown>;
    const mcpCaps = (agentCaps.mcpCapabilities ?? {}) as Record<string, unknown>;

    // 自动适配 HTTP MCP 直连或 stdio-http-relay 无缝回退
    const mcpServers =
      mcpCaps.http === true
        ? [
            {
              type: "http",
              name: MCP_BRIDGE_SERVER_NAME,
              url: input.mcpHttpEndpoint,
              headers: [{ name: "Authorization", value: `Bearer ${input.mcpSessionToken}` }],
            },
          ]
        : [
            {
              name: MCP_BRIDGE_SERVER_NAME,
              command: process.execPath,
              args: [...relay.runtimeArgs, input.mcpHttpEndpoint],
              env: [
                ...(process.versions.electron
                  ? [{ name: "ELECTRON_RUN_AS_NODE", value: "1" }]
                  : []),
                { name: "MEOWA_MCP_SESSION_TOKEN", value: input.mcpSessionToken },
              ],
            },
          ];

    let sessionId = input.resumeSessionId;
    if (sessionId && agentCaps.loadSession === true) {
      await rpcCall("session/load", {
        sessionId,
        cwd: effectiveCwd,
        mcpServers,
      });
    } else {
      const created = await rpcCall("session/new", {
        cwd: effectiveCwd,
        mcpServers,
      });
      if (typeof created.sessionId === "string") {
        sessionId = created.sessionId;
      }
    }

    const promptText =
      input.mode === "plan"
        ? `[PLAN MODE - READ ONLY]\nDo not edit files or run mutating commands.\n\n${input.prompt}`
        : input.prompt;

    await rpcCall("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: promptText }],
    });

    return { externalSessionId: sessionId };
  } finally {
    input.signal.removeEventListener("abort", onAbort);
    rejectAllPending(new Error("ACP session closed."));
    rl.close();
    await terminateProjectProcess(child).catch(() => {});
  }
}

/**
 * 4. OpenCode CLI 驱动（opencode run --format json）：
 * - 通过 OPENCODE_CONFIG_CONTENT 动态挂载本地隔离 MCP 桥；
 * - 通过 stdin 传输提示词并使用 `--` 阻断以连字符开头的提示词被解析为命令行选项。
 */
async function runOpenCodeTurn(input: CliTurnExecutionInput): Promise<CliTurnExecutionResult> {
  const effectiveCwd = input.cwdOverride ?? input.project.workspacePath;
  const cliArgs: string[] = [
    ...input.executable.prefixArgs,
    "run",
    "--format",
    "json",
  ];

  if (input.modelId && input.modelId !== "default") {
    cliArgs.push("--model", input.modelId);
  }
  if (input.resumeSessionId) {
    cliArgs.push("--session", input.resumeSessionId);
  }

  const promptText =
    input.mode === "plan"
      ? `[PLAN MODE - READ ONLY] Explore only, do not write files.\n\n${input.prompt}`
      : input.prompt;

  const openCodeConfig = JSON.stringify({
    ...(input.mode === "plan"
      ? {
          permission: {
            edit: "deny",
            write: "deny",
            bash: "deny",
          },
        }
      : {}),
    mcp: {
      [MCP_BRIDGE_SERVER_NAME]: {
        type: "remote",
        url: input.mcpHttpEndpoint,
        headers: {
          Authorization: `Bearer ${input.mcpSessionToken}`,
        },
        enabled: true,
      },
    },
  });

  const env = buildCleanCliEnv({
    ...(input.envOverrides ?? {}),
    ...(input.executable.prefixArgs.length > 0 && process.versions.electron
      ? { ELECTRON_RUN_AS_NODE: "1" }
      : {}),
    OPENCODE_CONFIG_CONTENT: openCodeConfig,
  });

  let sessionId = input.resumeSessionId;
  await spawnJsonLinesProcess({
    command: input.executable.command,
    args: cliArgs,
    cwd: effectiveCwd,
    env,
    stdinText: promptText,
    signal: input.signal,
    onJsonLine: (msg) => {
      if (typeof msg.sessionID === "string") {
        sessionId = msg.sessionID;
      }
      if (msg.type === "text" && msg.part && typeof msg.part === "object") {
        const text = (msg.part as { text?: unknown }).text;
        if (typeof text === "string") input.onTextDelta(text);
      }
    },
  });

  return { externalSessionId: sessionId };
}

/** 通用 JSONL 子进程执行辅助器（支持 stdin 写入、逐行 JSON 解析与信号终止） */
async function spawnJsonLinesProcess(params: {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly stdinText?: string;
  readonly signal: AbortSignal;
  readonly onJsonLine: (parsed: Record<string, unknown>) => void;
}): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(params.command, [...params.args], {
      cwd: params.cwd,
      env: params.env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    registerProjectProcess(child);

    let stderrTail = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderrTail = `${stderrTail}${chunk.toString("utf8")}`.slice(-2000);
    });

    const rl = readline.createInterface({ input: child.stdout });
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) return;
      try {
        const obj = JSON.parse(trimmed) as Record<string, unknown>;
        params.onJsonLine(obj);
      } catch {
        // 忽略非 JSON 行
      }
    });

    const onAbort = () => {
      void terminateProjectProcess(child).catch(() => {});
    };
    params.signal.addEventListener("abort", onAbort, { once: true });

    if (params.stdinText !== undefined) {
      child.stdin.write(params.stdinText, "utf8");
    }
    child.stdin.end();

    child.once("error", (err) => {
      params.signal.removeEventListener("abort", onAbort);
      rl.close();
      reject(err);
    });

    child.once("close", (code) => {
      params.signal.removeEventListener("abort", onAbort);
      rl.close();
      if (params.signal.aborted) {
        resolve();
        return;
      }
      if (code !== 0) {
        reject(
          new Error(
            stderrTail.trim() || `CLI 进程非正常退出 (exitCode=${String(code)})`,
          ),
        );
        return;
      }
      resolve();
    });
  });
}
