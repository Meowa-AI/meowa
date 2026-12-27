// 四大本地 BYOS CLI 协议流式驱动（Claude Code / Codex App Server / Antigravity ACP v1 / OpenCode）
// 统一支持：
// 1. Codex 原生 `codex app-server` JSON-RPC 2.0 双向流式管道 + `dynamicTools` 宿主内存工具直连（毫秒级逐字流式、支持多模态截图回传与会话续接）；
// 2. Claude Code / ACP / OpenCode 每回合隔离令牌的本地 MCP 工具桥注入；
// 3. Plan 只读规划模式强权限隔离；
// 4. 干净白名单环境变量（保留用户 ~/.codex 与 ~/.claude 登录态，严禁泄露守护进程主令牌）。

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import type { AgentRuntimeId } from "../../shared/agent-runtimes.js";
import {
  APP_DISPLAY_NAME,
  APP_SLUG,
  MCP_BRIDGE_SERVER_NAME,
} from "../../shared/brand.js";
import type { AgentReasoningLevel, ProjectState, PromptMode } from "../../shared/contracts.js";
import { PROJECT_PATHS } from "../../shared/project-layout.js";
import { redactSecrets } from "../infra/redact.js";
import { extractMediaAndTruncateOutput } from "../mcp/output-media-extractor.js";
import { registerProjectProcess, terminateProjectProcess } from "../process-lifecycle.js";
import { buildAgentProcessEnv, type DiscoveredExecutable } from "./discovery.js";

/** 先扫描完整输出提取工程内真实生成的媒体相对路径，再做脱敏与预览截断，避免长输出截掉尾部产物 */
export function formatToolPreviewWithMedia(
  workspacePath: string,
  rawText: string | undefined,
  maxChars = 240,
): string | undefined {
  if (!rawText) return undefined;
  const { mediaPaths, truncatedOutput } = extractMediaAndTruncateOutput(
    workspacePath,
    rawText,
    maxChars,
  );
  const redacted = redactSecrets(truncatedOutput);
  return mediaPaths.length > 0 ? `${redacted}\n[media: ${mediaPaths.join(", ")}]` : redacted;
}

export type CliBridgedToolPart =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image"; readonly data: string; readonly mimeType: string };

export interface CliDynamicToolBridgeItem {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly readOnlySafe: boolean;
  readonly execute: (
    callId: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ) => Promise<{
    readonly isError: boolean;
    readonly content: readonly CliBridgedToolPart[];
  }>;
}

export interface CliTurnExecutionInput {
  readonly runtimeId: AgentRuntimeId;
  readonly executable: DiscoveredExecutable;
  readonly project: ProjectState;
  readonly cwdOverride?: string;
  readonly envOverrides?: Readonly<Record<string, string>>;
  readonly prompt: string;
  readonly developerInstructions?: string;
  readonly reasoningLevel?: AgentReasoningLevel;
  readonly mode: PromptMode;
  readonly modelId: string;
  readonly resumeSessionId?: string;
  readonly mcpHttpEndpoint: string;
  readonly mcpSessionToken: string;
  /** 供支持原生动态工具回调的运行时（如 Codex App Server）直接内存调用，零额外子进程开销 */
  readonly dynamicTools?: readonly CliDynamicToolBridgeItem[];
  readonly signal: AbortSignal;
  readonly onTextDelta: (delta: string) => void;
  readonly onThinkingDelta: (delta: string) => void;
  readonly onToolStart: (toolCallId: string, toolName: string, summary: string) => void;
  readonly onToolEnd: (toolCallId: string, isError: boolean, preview?: string) => void;
}

export interface CliTurnExecutionResult {
  readonly externalSessionId?: string;
  readonly usage?: {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cacheReadTokens: number;
    readonly cacheWriteTokens: number;
  };
}

/** 解析编译后或开发态下的 stdio-http-relay 脚本绝对路径 */
function resolveRelayScriptPath(): { readonly runtimeArgs: readonly string[] } {
  const currentFile = fileURLToPath(import.meta.url);
  const isTsSource = currentFile.endsWith(".ts");
  const rawRelayFile = path.resolve(
    path.dirname(currentFile),
    "../mcp",
    isTsSource ? "stdio-http-relay.ts" : "stdio-http-relay.js",
  );
  // 外部 CLI（如 Claude Code / Codex 自带的 node）无法读取 app.asar 内部，自动导向 app.asar.unpacked 真实磁盘文件
  const relayFile = rawRelayFile.replace(/([\\/])app\.asar([\\/])/u, "$1app.asar.unpacked$2");
  return {
    runtimeArgs: isTsSource ? ["--import", "tsx", relayFile] : [relayFile],
  };
}

/** 剥离 CLI 子进程 stderr 中的 ANSI 终端颜色控制序列，保证桌面端报错清晰可读 */
function stripAnsiCodes(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/gu, "");
}

function asRecord(val: unknown): Record<string, unknown> | undefined {
  return val && typeof val === "object" && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : undefined;
}

export async function runNativeCliTurn(
  input: CliTurnExecutionInput,
): Promise<CliTurnExecutionResult> {
  switch (input.runtimeId) {
    case "claude-code-cli":
      return runClaudeCodeTurn(input);
    case "codex-cli":
      return runCodexAppServerTurn(input);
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

    const env = buildAgentProcessEnv("claude-code-cli", input.executable.displayPath, {
      ...(input.envOverrides ?? {}),
      ...(input.executable.prefixArgs.length > 0 && process.versions.electron
        ? { ELECTRON_RUN_AS_NODE: "1" }
        : {}),
      CLAUDE_CODE_ENTRYPOINT: APP_SLUG,
      CLAUDE_CODE_DISABLE_ARTIFACT: "1",
      CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
    });

    const fullPrompt =
      input.developerInstructions && !input.resumeSessionId
        ? `${input.developerInstructions}\n\n---\n\n${input.prompt}`
        : input.prompt;

    let externalSessionId = input.resumeSessionId;
    let finalResultError: string | undefined;

    await spawnJsonLinesProcess({
      command: input.executable.command,
      args: cliArgs,
      cwd: effectiveCwd,
      env,
      stdinText: fullPrompt,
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
 * 2. OpenAI Codex 原生 `codex app-server` JSON-RPC 2.0 流式驱动：
 * - 通过同一条 stdio JSON-RPC 管道完成实时增量推送（item/agentMessage/delta）与宿主动态工具（dynamicTools -> item/tool/call）调用；
 * - Plan 模式强制 `:read-only` 权限，常规模式在受信任隔离候选区启用 `:danger-full-access`；
 * - 支持跨轮次 thread/resume 会话续接（若历史线程已失效则自动无感重建新线程）及真实 Token 缓存命中遥测。
 */
async function runCodexAppServerTurn(
  input: CliTurnExecutionInput,
): Promise<CliTurnExecutionResult> {
  const effectiveCwd = input.cwdOverride ?? input.project.workspacePath;
  const toolPrefix = `${MCP_BRIDGE_SERVER_NAME}_`;
  const toolMap = new Map<string, CliDynamicToolBridgeItem>();
  for (const item of input.dynamicTools ?? []) {
    toolMap.set(item.name, item);
    toolMap.set(`${toolPrefix}${item.name}`, item);
  }

  const env = buildAgentProcessEnv("codex-cli", input.executable.displayPath, {
    ...(input.envOverrides ?? {}),
    ...(input.executable.prefixArgs.length > 0 && process.versions.electron
      ? { ELECTRON_RUN_AS_NODE: "1" }
      : {}),
  });

  const child = spawn(
    input.executable.command,
    [...input.executable.prefixArgs, "app-server"],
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
    stderrTail = `${stderrTail}${chunk.toString("utf8")}`.slice(-3000);
  });

  let nextRpcId = 1;
  let activeThreadId: string | undefined = input.resumeSessionId;
  let activeTurnId: string | undefined;
  let turnError: string | undefined;
  let latestUsage: CliTurnExecutionResult["usage"];

  const streamedTextItemIds = new Set<string>();
  const streamedThinkingItemIds = new Set<string>();
  const startedToolCallIds = new Set<string>();
  const bufferedBeforeTurnId: Array<{ method: string; params: Record<string, unknown> }> = [];
  let turnCompletedResolver: ((outcome: { status: string; error?: string }) => void) | null = null;

  const pendingRpc = new Map<
    number,
    {
      readonly resolve: (val: Record<string, unknown>) => void;
      readonly reject: (err: Error) => void;
      readonly timer?: NodeJS.Timeout;
    }
  >();

  const writeJsonRpc = (payload: Record<string, unknown>) => {
    if (child.stdin.writable) {
      child.stdin.write(`${JSON.stringify(payload)}\n`, "utf8");
    }
  };

  const failAllPending = (err: Error) => {
    for (const waiter of pendingRpc.values()) {
      if (waiter.timer) clearTimeout(waiter.timer);
      waiter.reject(err);
    }
    pendingRpc.clear();
    if (turnCompletedResolver) {
      const resolveTurn = turnCompletedResolver;
      turnCompletedResolver = null;
      resolveTurn({
        status: input.signal.aborted ? "interrupted" : "failed",
        error: err.message,
      });
    }
  };

  child.once("error", (err) => failAllPending(err));
  child.once("exit", (code) => {
    const cleaned = stripAnsiCodes(stderrTail).trim();
    const detail = cleaned ? `: ${cleaned.slice(-400)}` : "";
    failAllPending(
      new Error(`Codex app-server exited (code=${String(code)})${detail}`),
    );
  });

  const markToolStartOnce = (id: string, name: string, summary: string) => {
    if (startedToolCallIds.has(id)) return;
    startedToolCallIds.add(id);
    input.onToolStart(id, name, summary);
  };

  const handleServerRequest = async (
    requestId: string | number,
    method: string,
    params: Record<string, unknown>,
  ): Promise<unknown> => {
    if (method === "item/tool/call") {
      const callId = typeof params.callId === "string" && params.callId ? params.callId : `codex_call_${randomUUID()}`;
      const rawToolName = String(params.tool ?? "");
      const cleanName = rawToolName.startsWith(toolPrefix)
        ? rawToolName.slice(toolPrefix.length)
        : rawToolName;
      const targetTool = toolMap.get(rawToolName) ?? toolMap.get(cleanName);

      if (!targetTool) {
        return {
          contentItems: [{ type: "inputText", text: `Unknown tool: ${cleanName}` }],
          success: false,
        };
      }
      if (input.mode === "plan" && !targetTool.readOnlySafe) {
        return {
          contentItems: [
            {
              type: "inputText",
              text: `PLAN_MODE_READ_ONLY: Tool "${cleanName}" is blocked while conversation is in Plan mode.`,
            },
          ],
          success: false,
        };
      }

      const rawArgs = asRecord(params.arguments) ?? {};
      markToolStartOnce(callId, cleanName, JSON.stringify(rawArgs).slice(0, 80));
      try {
        const out = await targetTool.execute(callId, rawArgs, input.signal);
        const firstText = out.content.find(
          (part): part is { type: "text"; text: string } => part.type === "text",
        )?.text;
        input.onToolEnd(
          callId,
          out.isError,
          formatToolPreviewWithMedia(input.project.workspacePath, firstText, 240),
        );
        return {
          contentItems: out.content.map((part) =>
            part.type === "text"
              ? { type: "inputText", text: part.text }
              : {
                  type: "inputImage",
                  imageUrl: `data:${part.mimeType};base64,${part.data}`,
                },
          ),
          success: !out.isError,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        input.onToolEnd(callId, true, redactSecrets(msg).slice(0, 240));
        return {
          contentItems: [{ type: "inputText", text: msg }],
          success: false,
        };
      }
    }

    // 处理命令、补丁与权限审批请求：只读 Plan 模式一律拒绝，受信任常规执行模式自动放行
    if (
      method === "item/commandExecution/requestApproval" ||
      method === "item/fileChange/requestApproval"
    ) {
      return { decision: input.mode === "plan" ? "decline" : "accept" };
    }
    if (method === "execCommandApproval" || method === "applyPatchApproval") {
      return input.mode === "plan"
        ? { decision: { denied: { rejection: "Blocked in Plan mode." } } }
        : { decision: "approved" };
    }
    if (method === "item/permissions/requestApproval") {
      return input.mode === "plan"
        ? { permissions: {}, scope: "turn" }
        : { permissions: asRecord(params.permissions) ?? {}, scope: "turn" };
    }
    if (method === "item/tool/requestUserInput") {
      void requestId;
      return { answers: {} };
    }
    if (method === "mcpServer/elicitation/request") {
      return { action: "decline", content: null };
    }

    throw Object.assign(new Error(`Unsupported request: ${method}`), { rpcCode: -32601 });
  };

  const processNotification = (method: string, params: Record<string, unknown>) => {
    if (activeThreadId && typeof params.threadId === "string" && params.threadId !== activeThreadId) {
      return;
    }

    // 若 turn/start 响应尚未返回 turnId，暂存事件以免漏掉极早期流式片段
    if (!activeTurnId && turnCompletedResolver) {
      const nestedId = asRecord(params.turn)?.id;
      if (method === "turn/started" && typeof nestedId === "string") {
        activeTurnId = nestedId;
      } else {
        bufferedBeforeTurnId.push({ method, params });
        return;
      }
    }

    const evtTurnId =
      typeof params.turnId === "string" ? params.turnId : (asRecord(params.turn)?.id as string | undefined);
    if (activeTurnId && evtTurnId && evtTurnId !== activeTurnId) {
      return;
    }

    switch (method) {
      case "item/agentMessage/delta": {
        if (typeof params.itemId === "string" && typeof params.delta === "string" && params.delta) {
          streamedTextItemIds.add(params.itemId);
          input.onTextDelta(params.delta);
        }
        break;
      }
      case "item/reasoning/summaryTextDelta":
      case "item/reasoning/textDelta": {
        if (typeof params.itemId === "string" && typeof params.delta === "string" && params.delta) {
          streamedThinkingItemIds.add(params.itemId);
          input.onThinkingDelta(params.delta);
        }
        break;
      }
      case "item/started": {
        const item = asRecord(params.item);
        const itemId = typeof item?.id === "string" ? item.id : undefined;
        if (!item || !itemId) break;
        if (item.type === "commandExecution") {
          const cmdText = Array.isArray(item.command)
            ? item.command.map(String).join(" ")
            : String(item.command ?? "");
          markToolStartOnce(itemId, "bash", cmdText.slice(0, 80));
        } else if (item.type === "fileChange") {
          const changes = Array.isArray(item.changes)
            ? (item.changes as Array<Record<string, unknown>>)
            : [];
          const firstPath = typeof changes[0]?.path === "string" ? changes[0].path : "";
          markToolStartOnce(itemId, "edit", firstPath);
        } else if (item.type === "mcpToolCall") {
          markToolStartOnce(
            itemId,
            `${String(item.server ?? "mcp")}:${String(item.tool ?? "tool")}`,
            JSON.stringify(item.arguments ?? {}).slice(0, 80),
          );
        } else if (item.type === "webSearch") {
          markToolStartOnce(itemId, "web_search", String(item.query ?? "").slice(0, 80));
        }
        break;
      }
      case "item/completed": {
        const item = asRecord(params.item);
        const itemId = typeof item?.id === "string" ? item.id : undefined;
        if (!item || !itemId) break;
        if (item.type === "agentMessage") {
          if (!streamedTextItemIds.has(itemId) && typeof item.text === "string" && item.text) {
            input.onTextDelta(item.text);
          }
        } else if (item.type === "plan") {
          if (typeof item.text === "string" && item.text.trim()) {
            input.onTextDelta(`\n\n${item.text.trim()}`);
          }
        } else if (item.type === "reasoning") {
          if (!streamedThinkingItemIds.has(itemId) && Array.isArray(item.summary)) {
            const summaryText = item.summary
              .filter((s): s is string => typeof s === "string")
              .join("\n\n");
            if (summaryText) input.onThinkingDelta(summaryText);
          }
        } else if (item.type === "commandExecution") {
          const cmdText = Array.isArray(item.command)
            ? item.command.map(String).join(" ")
            : String(item.command ?? "");
          markToolStartOnce(itemId, "bash", cmdText.slice(0, 80));
          const isErr =
            item.status === "failed" ||
            item.status === "declined" ||
            (typeof item.exitCode === "number" && item.exitCode !== 0);
          const outPreview =
            typeof item.aggregatedOutput === "string"
              ? formatToolPreviewWithMedia(
                  input.project.workspacePath,
                  item.aggregatedOutput,
                  240,
                )
              : undefined;
          input.onToolEnd(itemId, isErr, outPreview);
        } else if (item.type === "fileChange") {
          const changes = Array.isArray(item.changes)
            ? (item.changes as Array<Record<string, unknown>>)
            : [];
          const summaryPaths = changes
            .map((c) => String(c.path ?? ""))
            .filter(Boolean)
            .join(", ");
          markToolStartOnce(itemId, "edit", summaryPaths.slice(0, 80));
          input.onToolEnd(
            itemId,
            item.status === "failed" || item.status === "declined",
            summaryPaths.slice(0, 240),
          );
        } else if (item.type === "mcpToolCall") {
          input.onToolEnd(itemId, Boolean(item.error) || item.status === "failed");
        } else if (item.type === "webSearch") {
          input.onToolEnd(itemId, false);
        }
        break;
      }
      case "thread/tokenUsage/updated": {
        const usageObj = asRecord(params.tokenUsage);
        const last = asRecord(usageObj?.last);
        if (last) {
          const totalInput = Number(last.inputTokens ?? 0) || 0;
          const cached = Math.max(0, Math.min(Number(last.cachedInputTokens ?? 0) || 0, totalInput));
          latestUsage = {
            inputTokens: Math.max(0, totalInput - cached),
            outputTokens: Math.max(0, Number(last.outputTokens ?? 0) || 0),
            cacheReadTokens: cached,
            cacheWriteTokens: Math.max(0, Number(last.cacheWriteInputTokens ?? 0) || 0),
          };
        }
        break;
      }
      case "error": {
        const errRec = asRecord(params.error);
        const rawErrMsg = extractCodexErrorMessage(errRec?.message) || "Codex request failed";
        if (params.willRetry !== true) {
          turnError = rawErrMsg;
        }
        break;
      }
      case "turn/completed": {
        const turnObj = asRecord(params.turn) ?? {};
        const status = typeof turnObj.status === "string" ? turnObj.status : "completed";
        const completedErr =
          extractCodexErrorMessage(asRecord(turnObj.error)?.message) || turnError;
        if (turnCompletedResolver) {
          const done = turnCompletedResolver;
          turnCompletedResolver = null;
          done({ status, ...(completedErr ? { error: completedErr } : {}) });
        }
        break;
      }
      default:
        break;
    }
  };

  const rl = readline.createInterface({ input: child.stdout });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }

    if (typeof msg.method === "string") {
      const params = asRecord(msg.params) ?? {};
      if (msg.id === undefined || msg.id === null) {
        processNotification(msg.method, params);
        return;
      }
      const reqId = msg.id as string | number;
      void handleServerRequest(reqId, msg.method, params).then(
        (result) => writeJsonRpc({ jsonrpc: "2.0", id: reqId, result }),
        (err) => {
          const code =
            typeof (err as { rpcCode?: unknown })?.rpcCode === "number"
              ? (err as { rpcCode: number }).rpcCode
              : -32000;
          writeJsonRpc({
            jsonrpc: "2.0",
            id: reqId,
            error: {
              code,
              message: err instanceof Error ? err.message : String(err),
            },
          });
        },
      );
      return;
    }

    if (typeof msg.id === "number") {
      const waiter = pendingRpc.get(msg.id);
      if (!waiter) return;
      pendingRpc.delete(msg.id);
      if (waiter.timer) clearTimeout(waiter.timer);
      const errObj = asRecord(msg.error);
      if (errObj) {
        waiter.reject(new Error(String(errObj.message ?? "Codex RPC failed")));
      } else {
        waiter.resolve(asRecord(msg.result) ?? {});
      }
    }
  });

  const rpcRequest = (
    method: string,
    params: Record<string, unknown>,
    timeoutMs = 60_000,
  ): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      if (child.exitCode !== null) {
        reject(new Error(`Codex app-server already exited (${String(child.exitCode)})`));
        return;
      }
      const id = nextRpcId++;
      const timer = Number.isFinite(timeoutMs)
        ? setTimeout(() => {
            pendingRpc.delete(id);
            reject(new Error(`Codex RPC "${method}" timed out after ${String(timeoutMs)}ms`));
          }, timeoutMs)
        : undefined;
      timer?.unref?.();
      pendingRpc.set(id, { resolve, reject, timer });
      writeJsonRpc({ jsonrpc: "2.0", id, method, params });
    });

  const onAbort = () => {
    if (activeThreadId && activeTurnId && child.stdin.writable) {
      void rpcRequest(
        "turn/interrupt",
        { threadId: activeThreadId, turnId: activeTurnId },
        3_000,
      ).catch(() => undefined);
    }
    setTimeout(() => {
      void terminateProjectProcess(child).catch(() => undefined);
    }, 600).unref?.();
  };
  input.signal.addEventListener("abort", onAbort, { once: true });

  try {
    await rpcRequest("initialize", {
      clientInfo: { name: APP_SLUG, title: APP_DISPLAY_NAME, version: "0.1.0" },
      capabilities: { experimentalApi: true },
    });
    writeJsonRpc({ jsonrpc: "2.0", method: "initialized" });

    // 读取用户配置，若有同名外部 MCP 则在内部会话中关闭防递归自连；若调用方未传 dynamicTools 则挂载 HTTP/Relay MCP 兜底
    const configOverrides: Record<string, unknown> = {};
    const existingCfg = await rpcRequest("config/read", { cwd: effectiveCwd }, 10_000).catch(
      (): Record<string, unknown> => ({}),
    );
    const cfgMcpServers = asRecord(asRecord(existingCfg.config)?.mcp_servers);
    if (cfgMcpServers && MCP_BRIDGE_SERVER_NAME in cfgMcpServers) {
      configOverrides[`mcp_servers.${MCP_BRIDGE_SERVER_NAME}.enabled`] = false;
    }

    if (!input.dynamicTools || input.dynamicTools.length === 0) {
      const relay = resolveRelayScriptPath();
      configOverrides[`mcp_servers.${MCP_BRIDGE_SERVER_NAME}.command`] = process.execPath;
      configOverrides[`mcp_servers.${MCP_BRIDGE_SERVER_NAME}.args`] = [
        ...relay.runtimeArgs,
        input.mcpHttpEndpoint,
      ];
      configOverrides[`mcp_servers.${MCP_BRIDGE_SERVER_NAME}.env.MEOWA_MCP_SESSION_TOKEN`] =
        input.mcpSessionToken;
      if (process.versions.electron) {
        configOverrides[`mcp_servers.${MCP_BRIDGE_SERVER_NAME}.env.ELECTRON_RUN_AS_NODE`] = "1";
      }
    }

    const permissionProfile = input.mode === "plan" ? ":read-only" : ":danger-full-access";
    const selectedModel =
      input.modelId && input.modelId !== "default" ? input.modelId : undefined;
    const effort =
      input.reasoningLevel && input.reasoningLevel !== "off" && input.reasoningLevel !== "minimal"
        ? input.reasoningLevel === "xhigh"
          ? "high"
          : input.reasoningLevel
        : undefined;

    const baseThreadParams: Record<string, unknown> = {
      cwd: effectiveCwd,
      approvalPolicy: "never",
      permissions: permissionProfile,
      ...(selectedModel ? { model: selectedModel } : {}),
      ...(input.developerInstructions
        ? { developerInstructions: input.developerInstructions }
        : {}),
      config: configOverrides,
    };

    const dynamicToolDefs = (input.dynamicTools ?? []).map((t) => ({
      type: "function",
      name: `${toolPrefix}${t.name}`,
      description: t.description,
      inputSchema: t.inputSchema,
    }));

    if (activeThreadId) {
      try {
        const resumed = await rpcRequest("thread/resume", {
          threadId: activeThreadId,
          ...baseThreadParams,
        });
        const resumedProfile = asRecord(resumed.activePermissionProfile)?.id;
        if (resumedProfile === ":read-only" && permissionProfile !== ":read-only") {
          await rpcRequest("thread/settings/update", {
            threadId: activeThreadId,
            permissions: permissionProfile,
          });
        }
        const resolvedId = asRecord(resumed.thread)?.id;
        if (typeof resolvedId === "string" && resolvedId) {
          activeThreadId = resolvedId;
        }
      } catch (resumeErr) {
        // 若旧会话滚存已清理或不存在，自动无感开启新线程并保留上下文交接
        if (isExpiredCodexThreadError(resumeErr)) {
          activeThreadId = undefined;
        } else {
          throw resumeErr;
        }
      }
    }

    if (!activeThreadId) {
      const started = await rpcRequest("thread/start", {
        ...baseThreadParams,
        ...(dynamicToolDefs.length > 0 ? { dynamicTools: dynamicToolDefs } : {}),
      });
      const startedId = asRecord(started.thread)?.id;
      if (typeof startedId !== "string" || !startedId) {
        throw new Error("Codex app-server did not return a thread id");
      }
      activeThreadId = startedId;
    }

    const turnOutcomePromise = new Promise<{ status: string; error?: string }>((resolve) => {
      turnCompletedResolver = resolve;
    });

    const turnStartRes = await rpcRequest("turn/start", {
      threadId: activeThreadId,
      input: [{ type: "text", text: input.prompt, text_elements: [] }],
      ...(selectedModel ? { model: selectedModel } : {}),
      ...(effort ? { effort } : {}),
      collaborationMode: {
        mode: input.mode === "plan" ? "plan" : "default",
        settings: {
          model: selectedModel ?? null,
          reasoning_effort: effort ?? null,
          developer_instructions: null,
        },
      },
      permissions: permissionProfile,
    });

    const returnedTurnId = asRecord(turnStartRes.turn)?.id;
    if (typeof returnedTurnId === "string" && returnedTurnId) {
      activeTurnId = returnedTurnId;
    }
    const queued = bufferedBeforeTurnId.splice(0, bufferedBeforeTurnId.length);
    for (const evt of queued) {
      processNotification(evt.method, evt.params);
    }

    const finalTurnOutcome = await turnOutcomePromise;
    if (!input.signal.aborted && finalTurnOutcome.status === "failed") {
      throw new Error(finalTurnOutcome.error || turnError || "Codex turn failed");
    }

    return {
      externalSessionId: activeThreadId,
      ...(latestUsage ? { usage: latestUsage } : {}),
    };
  } finally {
    input.signal.removeEventListener("abort", onAbort);
    turnCompletedResolver = null;
    for (const waiter of pendingRpc.values()) {
      if (waiter.timer) clearTimeout(waiter.timer);
    }
    pendingRpc.clear();
    rl.close();
    await terminateProjectProcess(child).catch(() => undefined);
  }
}

function isExpiredCodexThreadError(err: unknown): boolean {
  return /thread (?:not found|.*does not exist)|no rollout found|failed to (?:load|find).*rollout|not found.*thread/iu.test(
    String(err),
  );
}

function extractCodexErrorMessage(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return "";
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: unknown } };
    if (typeof parsed.error?.message === "string") {
      return parsed.error.message;
    }
  } catch {
    // 保持原始纯文本
  }
  return raw;
}

/**
 * 3. Antigravity CLI 原生 ACP v1 协议驱动（agy acp）：
 * - 当 Agent 未声明 mcpCapabilities.http 时自动回退至 stdio-http-relay 注入 MCP 工具。
 */
async function runAntigravityAcpTurn(
  input: CliTurnExecutionInput,
): Promise<CliTurnExecutionResult> {
  const effectiveCwd = input.cwdOverride ?? input.project.workspacePath;
  const relay = resolveRelayScriptPath();
  const env = buildAgentProcessEnv("antigravity-cli", input.executable.displayPath, {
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

    const basePrompt =
      input.developerInstructions && !input.resumeSessionId
        ? `${input.developerInstructions}\n\n---\n\n${input.prompt}`
        : input.prompt;
    const promptText =
      input.mode === "plan"
        ? `[PLAN MODE - READ ONLY]\nDo not edit files or run mutating commands.\n\n${basePrompt}`
        : basePrompt;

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
 * - 通过 OPENCODE_CONFIG_CONTENT 动态挂载本地隔离 MCP 桥。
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

  const basePrompt =
    input.developerInstructions && !input.resumeSessionId
      ? `${input.developerInstructions}\n\n---\n\n${input.prompt}`
      : input.prompt;
  const promptText =
    input.mode === "plan"
      ? `[PLAN MODE - READ ONLY] Explore only, do not write files.\n\n${basePrompt}`
      : basePrompt;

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

  const env = buildAgentProcessEnv("opencode-cli", input.executable.displayPath, {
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
        const cleanedStderr = stripAnsiCodes(stderrTail).trim();
        reject(
          new Error(
            cleanedStderr || `CLI 进程非正常退出 (exitCode=${String(code)})`,
          ),
        );
        return;
      }
      resolve();
    });
  });
}
