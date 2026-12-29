// 四大本地 BYOS CLI 协议流式驱动（Claude Code / Codex App Server / Antigravity ACP v1 / OpenCode）
// 统一支持：
// 1. Codex 原生 `codex app-server` JSON-RPC 2.0 双向流式管道 + `dynamicTools` 宿主内存工具直连（毫秒级逐字流式、支持多模态截图回传与会话续接）；
// 2. Claude Code / ACP / OpenCode 每回合隔离令牌的本地 MCP 工具桥注入；
// 3. Plan 只读规划模式强权限隔离；
// 4. 干净白名单环境变量（保留用户 ~/.codex 与 ~/.claude 登录态，严禁泄露守护进程主令牌）。

import { spawn, type ChildProcess } from "node:child_process";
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
import type {
  AgentApprovalDecision,
  AgentReasoningLevel,
  ProjectState,
  PromptMode,
  UserPromptAttachment,
} from "../../shared/contracts.js";
import { PROJECT_PATHS } from "../../shared/project-layout.js";
import {
  classifyApprovalKindByToolName,
  formatApprovalDetailFromArgs,
  type TurnApprovalHandler,
} from "../agent/approval-broker.js";
import {
  formatAttachedFilesPromptBlock,
  materializePromptAttachments,
} from "../agent/attachment-materializer.js";
import { redactSecrets } from "../infra/redact.js";
import { findMutatingToolTargetForBridge } from "../mcp/mcp-hub.js";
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
  /** 会话 ID：传入时允许 Codex App Server 在同一会话内常驻复用（15 分钟热驻留，避免每轮冷启） */
  readonly conversationId?: string;
  readonly cwdOverride?: string;
  readonly envOverrides?: Readonly<Record<string, string>>;
  readonly prompt: string;
  /** 用户随本轮指令附带的图片与通用文件附件 */
  readonly attachments?: readonly UserPromptAttachment[];
  /** 是否已由上层 ConversationService 完成附件落盘与 <attached-files> 提示词注入 */
  readonly attachmentsMaterialized?: boolean;
  /** 附件 ID 到已落盘绝对路径的映射（供 Codex localImage 直接复用，避免重复写盘） */
  readonly materializedAttachmentPaths?: ReadonlyMap<string, string>;
  /** 当外部 CLI 历史线程过期重建时注入的上下文交接摘要，防止静默失忆 */
  readonly expiredResumeHandoff?: string;
  readonly developerInstructions?: string;
  readonly reasoningLevel?: AgentReasoningLevel;
  readonly mode: PromptMode;
  readonly modelId: string;
  readonly resumeSessionId?: string;
  readonly mcpHttpEndpoint: string;
  readonly mcpSessionToken: string;
  /** 供支持原生动态工具回调的运行时（如 Codex App Server）直接内存调用，零额外子进程开销 */
  readonly dynamicTools?: readonly CliDynamicToolBridgeItem[];
  /** 请求审查模式下，遇到需要人工确认的命令/文件变更/工具调用时触发的审批回调 */
  readonly requestApproval?: TurnApprovalHandler;
  /** 当 CLI 宿主控制协议刚放行某个 MCP 工具时通知租约层防双重弹窗 */
  readonly markCliPreApprovedTool?: (toolName: string) => void;
  readonly signal: AbortSignal;
  readonly onTextDelta: (delta: string) => void;
  readonly onThinkingDelta: (delta: string) => void;
  readonly onToolStart: (toolCallId: string, toolName: string, summary: string) => void;
  readonly onToolOutputDelta?: (toolCallId: string, delta: string) => void;
  readonly onToolEnd: (toolCallId: string, isError: boolean, preview?: string) => void;
  /** 将 CLI 子进程 stderr 实时镜像给守护进程日志系统，便于卡死与报错排障 */
  readonly onStderrLine?: (runtimeId: AgentRuntimeId, line: string) => void;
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

/** 将统一思考强度映射为 Claude Code CLI `--effort` 参数值（low / medium / high / xhigh / max） */
export function mapClaudeEffortFlag(level?: AgentReasoningLevel): string | undefined {
  if (!level || level === "off") return undefined;
  if (level === "minimal") return "low";
  if (level === "ultra" || level === "persistent") return "max";
  return level;
}

/** 将统一思考强度映射为 Codex App Server `effort` / `reasoning_effort` 参数值 */
export function mapCodexEffortValue(level?: AgentReasoningLevel): string | undefined {
  if (!level || level === "off") return undefined;
  if (level === "minimal") return "low";
  return level;
}

const ACP_THOUGHT_LADDER = ["low", "medium", "high", "xhigh", "max"] as const;

/**
 * 将统一思考强度映射为 ACP `thought_level` 配置值（low / medium / high / xhigh）：
 * 若 ACP 服务端声明了当前模型支持的 `allowedValues`，在目标档位不受支持时自动向下钳位至最近可用档位，避免切换模型时触发无效参数报错。
 */
export function mapAcpThoughtLevelValue(
  level?: AgentReasoningLevel,
  allowedValues?: readonly string[],
): string | undefined {
  if (!level || level === "off") return undefined;
  let mapped: string;
  if (level === "minimal") {
    mapped = "low";
  } else if (level === "max" || level === "ultra" || level === "persistent") {
    mapped = "xhigh";
  } else {
    mapped = level;
  }

  if (!allowedValues || allowedValues.length === 0) {
    return mapped;
  }

  const allowedMap = new Map<string, string>();
  for (const raw of allowedValues) {
    const trimmed = raw.trim();
    if (trimmed) {
      allowedMap.set(trimmed.toLowerCase(), trimmed);
    }
  }
  const exact = allowedMap.get(mapped);
  if (exact) return exact;

  const targetIdx = ACP_THOUGHT_LADDER.indexOf(
    mapped as (typeof ACP_THOUGHT_LADDER)[number],
  );
  if (targetIdx >= 0) {
    for (let i = targetIdx - 1; i >= 0; i--) {
      const candidate = allowedMap.get(ACP_THOUGHT_LADDER[i]!);
      if (candidate) return candidate;
    }
    for (let i = targetIdx + 1; i < ACP_THOUGHT_LADDER.length; i++) {
      const candidate = allowedMap.get(ACP_THOUGHT_LADDER[i]!);
      if (candidate) return candidate;
    }
  }
  return undefined;
}

interface AcpSelectConfigOption {
  readonly id: string;
  readonly category?: string;
  readonly currentValue?: string;
  readonly optionValues: readonly string[];
}

function parseAcpConfigOptions(raw: unknown): AcpSelectConfigOption[] {
  if (!Array.isArray(raw)) return [];
  const out: AcpSelectConfigOption[] = [];
  for (const item of raw) {
    const rec = asRecord(item);
    const id = typeof rec?.id === "string" ? rec.id.trim() : "";
    if (!id) continue;
    const rawOpts = Array.isArray(rec?.options) ? rec.options : [];
    const optionValues: string[] = [];
    for (const opt of rawOpts) {
      const optRec = asRecord(opt);
      const val = typeof optRec?.value === "string" ? optRec.value.trim() : "";
      if (val && !optionValues.includes(val)) {
        optionValues.push(val);
      }
    }
    out.push({
      id,
      ...(typeof rec?.category === "string" ? { category: rec.category.trim() } : {}),
      ...(typeof rec?.currentValue === "string"
        ? { currentValue: rec.currentValue.trim() }
        : {}),
      optionValues,
    });
  }
  return out;
}

function findAcpConfigOption(
  options: readonly AcpSelectConfigOption[],
  target: "model" | "thought_level",
): AcpSelectConfigOption | undefined {
  return options.find((opt) => opt.category === target || opt.id === target);
}

function isAcpMethodNotFoundError(err: unknown): boolean {
  const code = (err as { rpcCode?: unknown })?.rpcCode;
  return code === -32601 || /method not found/iu.test(String(err));
}

/**
 * 在 ACP 会话建立或恢复后下发目标模型与思考强度：
 * 1. 优先采用 ACP 标准 `session/set_config_option`（分别配置 `model` 与 `thought_level`），并利用返回值刷新最新可选思考档位；
 * 2. 若仅声明旧版 `models.availableModels` 或遇到历史组合 ID（如 `gemini-4-neon-xhigh`），自动兼容回退至 `session/set_model`。
 */
async function applyAcpSessionModelAndThoughtLevel(params: {
  readonly sessionId: string;
  readonly sessionMeta: Record<string, unknown>;
  readonly wasLoadedSession: boolean;
  readonly modelId: string;
  readonly reasoningLevel?: AgentReasoningLevel;
  readonly rpcCall: (
    method: string,
    rpcParams: Record<string, unknown>,
    timeoutMs?: number,
  ) => Promise<Record<string, unknown>>;
}): Promise<void> {
  const { sessionId, sessionMeta, wasLoadedSession, reasoningLevel, rpcCall } = params;
  const desiredModelId =
    params.modelId && params.modelId !== "default" ? params.modelId.trim() : undefined;

  let configOptions = parseAcpConfigOptions(sessionMeta.configOptions);
  const modelsObj = asRecord(sessionMeta.models);
  const currentLegacyModelId =
    typeof modelsObj?.currentModelId === "string" ? modelsObj.currentModelId.trim() : undefined;
  const availableModelIds: string[] = [];
  if (Array.isArray(modelsObj?.availableModels)) {
    for (const item of modelsObj.availableModels) {
      const rec = asRecord(item);
      const mid = typeof rec?.modelId === "string" ? rec.modelId.trim() : "";
      if (mid && !availableModelIds.includes(mid)) {
        availableModelIds.push(mid);
      }
    }
  }

  let usedLegacySetModel = false;

  const resolveLegacyModelCandidate = (baseModelId: string): string => {
    if (availableModelIds.includes(baseModelId)) {
      return baseModelId;
    }
    const mappedThought = mapAcpThoughtLevelValue(reasoningLevel);
    if (mappedThought) {
      const combined = `${baseModelId}-${mappedThought}`;
      if (availableModelIds.includes(combined)) {
        return combined;
      }
    }
    const prefixMatch = availableModelIds.find((id) =>
      id.toLowerCase().startsWith(`${baseModelId.toLowerCase()}-`),
    );
    return prefixMatch ?? baseModelId;
  };

  if (desiredModelId) {
    const modelOpt = findAcpConfigOption(configOptions, "model");
    const isExactConfigOption =
      Boolean(modelOpt) &&
      (modelOpt!.optionValues.length === 0 || modelOpt!.optionValues.includes(desiredModelId));

    if (modelOpt && isExactConfigOption) {
      if (modelOpt.currentValue !== desiredModelId) {
        const res = await rpcCall("session/set_config_option", {
          sessionId,
          configId: modelOpt.id,
          value: desiredModelId,
        });
        const nextOpts = parseAcpConfigOptions(res.configOptions);
        if (nextOpts.length > 0) {
          configOptions = nextOpts;
        }
      }
    } else if (modelOpt && availableModelIds.includes(desiredModelId)) {
      // 兼容旧会话中保存的组合模型 ID（如 gemini-4-neon-xhigh）
      if (currentLegacyModelId !== desiredModelId) {
        await rpcCall("session/set_model", { sessionId, modelId: desiredModelId });
      }
      usedLegacySetModel = true;
    } else if (!modelOpt && availableModelIds.length > 0) {
      const candidate = resolveLegacyModelCandidate(desiredModelId);
      if (currentLegacyModelId !== candidate) {
        await rpcCall("session/set_model", { sessionId, modelId: candidate });
      }
      usedLegacySetModel = true;
    } else if (modelOpt || wasLoadedSession) {
      // session/load 可能未返回 configOptions，或服务端有新模型未出现在缓存中：先试 set_config_option，失败再兼容回退 set_model
      try {
        const res = await rpcCall("session/set_config_option", {
          sessionId,
          configId: modelOpt?.id ?? "model",
          value: desiredModelId,
        });
        const nextOpts = parseAcpConfigOptions(res.configOptions);
        if (nextOpts.length > 0) {
          configOptions = nextOpts;
        }
      } catch (cfgErr) {
        const candidate = resolveLegacyModelCandidate(desiredModelId);
        try {
          await rpcCall("session/set_model", { sessionId, modelId: candidate });
          usedLegacySetModel = true;
        } catch (modelErr) {
          if (!isAcpMethodNotFoundError(cfgErr) || !isAcpMethodNotFoundError(modelErr)) {
            throw cfgErr;
          }
        }
      }
    }
  }

  if (!usedLegacySetModel && reasoningLevel && reasoningLevel !== "off") {
    const thoughtOpt = findAcpConfigOption(configOptions, "thought_level");
    if (thoughtOpt) {
      const targetThought = mapAcpThoughtLevelValue(reasoningLevel, thoughtOpt.optionValues);
      if (targetThought && thoughtOpt.currentValue !== targetThought) {
        await rpcCall("session/set_config_option", {
          sessionId,
          configId: thoughtOpt.id,
          value: targetThought,
        });
      }
    } else if (wasLoadedSession && configOptions.length === 0) {
      const targetThought = mapAcpThoughtLevelValue(reasoningLevel);
      if (targetThought) {
        try {
          await rpcCall("session/set_config_option", {
            sessionId,
            configId: "thought_level",
            value: targetThought,
          });
        } catch {
          // 若恢复的会话模型不支持 thought_level（如 Orchestrator）或旧版服务端不支持，安全忽略
        }
      }
    }
  }
}

export async function runNativeCliTurn(
  input: CliTurnExecutionInput,
): Promise<CliTurnExecutionResult> {
  // 若回合在进入 CLI 启动前已被用户中止，直接短路返回，避免空拉子进程
  if (input.signal.aborted) {
    return { externalSessionId: input.resumeSessionId };
  }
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
 * - 支持 --effort 思考强度透传；
 * - review 模式启用双向 stream-json + --permission-prompt-tool stdio 实时拦截 can_use_tool 交由用户审查；
 * - full-access 模式启用 --permission-mode bypassPermissions 免确认执行；
 * - plan（历史只读兼容）强制 --permission-mode plan。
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
    const isReviewMode = input.mode === "review";
    const imageAttachments = (input.attachments ?? []).filter((att) => att.kind === "image");
    const fileAttachments = (input.attachments ?? []).filter((att) => att.kind === "file");
    const hasImageAttachments = imageAttachments.length > 0;
    const useBidirectionalStream = isReviewMode || hasImageAttachments;
    const claudeEffort = mapClaudeEffortFlag(input.reasoningLevel);
    const cliArgs: string[] = [
      ...input.executable.prefixArgs,
      "-p",
      "--output-format",
      "stream-json",
      "--include-partial-messages",
      "--verbose",
      "--mcp-config",
      mcpConfigFile,
    ];

    if (useBidirectionalStream) {
      // 请求审查模式或携带图片附件时启用双向 stream-json 输入协议
      cliArgs.push("--input-format", "stream-json");
    }
    if (isReviewMode) {
      // 请求审查模式：由宿主弹窗逐项裁决敏感工具调用
      cliArgs.push("--permission-prompt-tool", "stdio");
    } else if (input.mode === "plan") {
      cliArgs.push("--permission-mode", "plan");
    } else {
      // 完全访问（或历史 default）模式：在受信任工作区内免确认执行
      cliArgs.push("--permission-mode", "bypassPermissions");
    }

    if (claudeEffort) {
      cliArgs.push("--effort", claudeEffort);
    }
    if (input.modelId && input.modelId !== "default") {
      cliArgs.push("--model", input.modelId);
    }
    if (input.resumeSessionId) {
      cliArgs.push("--resume", input.resumeSessionId);
    }
    // 仅当调用方显式传入附加系统指令时通过原生 --append-system-prompt 注入，严禁污染用户消息正文
    if (input.developerInstructions && !input.resumeSessionId) {
      cliArgs.push("--append-system-prompt", input.developerInstructions);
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

    let fullPrompt = input.prompt;
    // 直接调用驱动（未经过 ConversationService 预落盘）时，将通用文件附件落盘并追加索引区块
    if (fileAttachments.length > 0 && !input.attachmentsMaterialized) {
      const materialized = await materializePromptAttachments({
        attachments: fileAttachments,
        workspacePath: effectiveCwd,
        storagePath: input.project.storagePath,
        conversationId: input.conversationId ?? "standalone",
        trusted: true,
      });
      const attachedBlock = formatAttachedFilesPromptBlock(materialized);
      if (attachedBlock) {
        fullPrompt = `${fullPrompt}\n\n${attachedBlock}`;
      }
    }

    let externalSessionId = input.resumeSessionId;
    let finalResultError: string | undefined;
    let claudeUsage: CliTurnExecutionResult["usage"];
    // 跟踪当前 assistant 消息是否已通过 stream_event 逐字推送过正文/思考，避免最终完整 assistant 块重复吐字
    let streamedTextInCurrentMsg = false;
    let streamedThinkingInCurrentMsg = false;

    const handleClaudeMessage = (
      msg: Record<string, unknown>,
      writeStdin?: (line: string) => void,
      endStdin?: () => void,
    ) => {
      if (typeof msg.session_id === "string") {
        externalSessionId = msg.session_id;
      }

      // 处理 --include-partial-messages 下发的逐字 token 流事件
      if (msg.type === "stream_event") {
        const evt = asRecord(msg.event);
        if (evt?.type === "message_start") {
          streamedTextInCurrentMsg = false;
          streamedThinkingInCurrentMsg = false;
        } else if (evt?.type === "content_block_delta") {
          const delta = asRecord(evt.delta);
          if (delta?.type === "text_delta" && typeof delta.text === "string" && delta.text) {
            streamedTextInCurrentMsg = true;
            input.onTextDelta(delta.text);
          } else if (
            delta?.type === "thinking_delta" &&
            typeof delta.thinking === "string" &&
            delta.thinking
          ) {
            streamedThinkingInCurrentMsg = true;
            input.onThinkingDelta(delta.thinking);
          }
        }
        return;
      }

      // 处理请求审查模式下的反向控制请求（can_use_tool）
      if (msg.type === "control_request" && writeStdin) {
        const reqObj = asRecord(msg.request) ?? {};
        const reqId =
          typeof msg.request_id === "string"
            ? msg.request_id
            : typeof reqObj.request_id === "string"
              ? reqObj.request_id
              : "";
        if (reqId && reqObj.subtype === "can_use_tool") {
          const toolName = String(reqObj.tool_name ?? "tool");
          const toolInput = asRecord(reqObj.input) ?? {};
          const detail = formatApprovalDetailFromArgs(toolName, toolInput);
          const decidePromise: Promise<AgentApprovalDecision> = input.requestApproval
            ? input.requestApproval({
                kind: classifyApprovalKindByToolName(toolName),
                title: toolName,
                detail,
                toolName,
              })
            : Promise.resolve("deny");

          void decidePromise.then((decision) => {
            if (decision === "allow" || decision === "allow_turn") {
              // 若批准的是 Meowa MCP 工具，预先登记一次免重复弹窗信用，消除 MCP 租约层二次弹窗
              input.markCliPreApprovedTool?.(toolName);
            }
            const responsePayload =
              decision === "allow" || decision === "allow_turn"
                ? {
                    type: "control_response",
                    response: {
                      subtype: "success",
                      request_id: reqId,
                      response: {
                        behavior: "allow",
                        updatedInput: toolInput,
                      },
                    },
                  }
                : {
                    type: "control_response",
                    response: {
                      subtype: "success",
                      request_id: reqId,
                      response: {
                        behavior: "deny",
                        message: "User declined this action in Request Review mode.",
                      },
                    },
                  };
            writeStdin(`${JSON.stringify(responsePayload)}\n`);
          });
        }
        return;
      }

      if (msg.type === "assistant" && msg.message && typeof msg.message === "object") {
        const content = (msg.message as { content?: unknown }).content;
        if (Array.isArray(content)) {
          for (const block of content) {
            if (!block || typeof block !== "object") continue;
            const b = block as Record<string, unknown>;
            if (b.type === "text" && typeof b.text === "string" && !streamedTextInCurrentMsg) {
              input.onTextDelta(b.text);
            } else if (
              b.type === "thinking" &&
              typeof b.thinking === "string" &&
              !streamedThinkingInCurrentMsg
            ) {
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
        streamedTextInCurrentMsg = false;
        streamedThinkingInCurrentMsg = false;
      } else if (msg.type === "user" && msg.message && typeof msg.message === "object") {
        const content = (msg.message as { content?: unknown }).content;
        if (Array.isArray(content)) {
          for (const block of content) {
            if (!block || typeof block !== "object") continue;
            const b = block as Record<string, unknown>;
            if (b.type === "tool_result" && typeof b.tool_use_id === "string") {
              const rawContent =
                typeof b.content === "string"
                  ? b.content
                  : Array.isArray(b.content)
                    ? b.content
                        .map((part) =>
                          part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
                            ? (part as { text: string }).text
                            : "",
                        )
                        .filter(Boolean)
                        .join("\n")
                    : undefined;
              input.onToolEnd(
                b.tool_use_id,
                b.is_error === true,
                formatToolPreviewWithMedia(input.project.workspacePath, rawContent, 4000),
              );
            }
          }
        }
      } else if (msg.type === "result") {
        const usageObj = asRecord(msg.usage);
        if (usageObj) {
          claudeUsage = {
            inputTokens: Math.max(0, Number(usageObj.input_tokens ?? 0) || 0),
            outputTokens: Math.max(0, Number(usageObj.output_tokens ?? 0) || 0),
            cacheReadTokens: Math.max(0, Number(usageObj.cache_read_input_tokens ?? 0) || 0),
            cacheWriteTokens: Math.max(0, Number(usageObj.cache_creation_input_tokens ?? 0) || 0),
          };
        }
        if (msg.is_error === true) {
          finalResultError = typeof msg.result === "string" ? msg.result : "Claude CLI turn failed";
        }
        // 双向 stream-json 模式下收到本轮 result 后关闭 stdin 触发进程优雅退出
        endStdin?.();
      }
    };

    if (useBidirectionalStream) {
      const contentPayload: unknown = hasImageAttachments
        ? [
            ...imageAttachments.map((att) => ({
              type: "image",
              source: {
                type: "base64",
                media_type: att.mimeType,
                data: att.base64Data,
              },
            })),
            { type: "text", text: fullPrompt },
          ]
        : fullPrompt;
      const userJsonLine = `${JSON.stringify({
        type: "user",
        message: { role: "user", content: contentPayload },
      })}\n`;
      await spawnInteractiveJsonLinesProcess({
        command: input.executable.command,
        args: cliArgs,
        cwd: effectiveCwd,
        env,
        initialStdinLine: userJsonLine,
        signal: input.signal,
        onJsonLine: handleClaudeMessage,
        onStderrLine: (line) => input.onStderrLine?.("claude-code-cli", line),
      });
    } else {
      await spawnJsonLinesProcess({
        command: input.executable.command,
        args: cliArgs,
        cwd: effectiveCwd,
        env,
        stdinText: fullPrompt,
        signal: input.signal,
        onJsonLine: (msg) => handleClaudeMessage(msg),
        onStderrLine: (line) => input.onStderrLine?.("claude-code-cli", line),
      });
    }

    if (finalResultError) {
      throw new Error(finalResultError);
    }

    return {
      externalSessionId,
      ...(claudeUsage ? { usage: claudeUsage } : {}),
    };
  } finally {
    await rm(mcpConfigFile, { force: true }).catch(() => undefined);
  }
}

/** Codex 常驻热连接池空闲回收时长（15 分钟无活动自动释放子进程） */
const WARM_CODEX_IDLE_TTL_MS = 15 * 60 * 1000;

interface ActiveCodexTurnHooks {
  readonly input: CliTurnExecutionInput;
  threadId?: string;
  turnId?: string;
  readonly onNotification: (method: string, params: Record<string, unknown>) => void;
  readonly onServerRequest: (
    requestId: string | number,
    method: string,
    params: Record<string, unknown>,
  ) => Promise<unknown>;
  readonly onProcessFatal: (err: Error) => void;
}

interface WarmCodexConnection {
  readonly key: string | null;
  readonly commandKey: string;
  readonly child: ChildProcess;
  readonly rl: readline.Interface;
  readonly loadedThreadIds: Set<string>;
  /** 记录常驻连接上各热线程最近一次同步的权限模式，同模式续聊跳过冗余 thread/settings/update */
  readonly threadModes: Map<string, PromptMode>;
  readonly pendingRpc: Map<
    number,
    {
      readonly resolve: (val: Record<string, unknown>) => void;
      readonly reject: (err: Error) => void;
      readonly timer?: NodeJS.Timeout;
    }
  >;
  nextRpcId: number;
  stderrTail: string;
  stderrRemainder: string;
  initialized: boolean;
  configMcpHasSelf: boolean;
  disposed: boolean;
  idleTimer: ReturnType<typeof setTimeout> | null;
  activeTurn: ActiveCodexTurnHooks | null;
  readonly writeJsonRpc: (payload: Record<string, unknown>) => void;
  readonly rpcRequest: (
    method: string,
    params: Record<string, unknown>,
    timeoutMs?: number,
  ) => Promise<Record<string, unknown>>;
  readonly dispose: () => Promise<void>;
}

const warmCodexConnections = new Map<string, WarmCodexConnection>();

/** 销毁指定会话的常驻 Codex App Server 子进程（用于 Undo、切换工程或模型重置） */
export async function disposeWarmCodexSession(conversationId: string): Promise<void> {
  const existing = warmCodexConnections.get(conversationId);
  if (!existing) return;
  warmCodexConnections.delete(conversationId);
  await existing.dispose();
}

/** 销毁全部常驻 Codex App Server 子进程（用于守护进程关闭清理） */
export async function disposeAllWarmCodexSessions(): Promise<void> {
  const list = [...warmCodexConnections.values()];
  warmCodexConnections.clear();
  await Promise.allSettled(list.map((conn) => conn.dispose()));
}

/**
 * 向正在运行中的常驻 Codex 回合直接注入中途纠偏指令（Codex 原生 `turn/steer` RPC）：
 * 成功返回 true，若当前无活跃回合或服务端不支持则安全返回 false 由上层转入待发队列。
 */
export async function steerActiveCodexTurn(
  conversationId: string,
  text: string,
): Promise<boolean> {
  const conn = warmCodexConnections.get(conversationId);
  if (!conn || conn.disposed || conn.child.exitCode !== null) return false;
  const active = conn.activeTurn;
  if (!active?.threadId || !active.turnId) return false;
  try {
    await conn.rpcRequest(
      "turn/steer",
      {
        threadId: active.threadId,
        expectedTurnId: active.turnId,
        input: [{ type: "text", text, text_elements: [] }],
      },
      5_000,
    );
    return true;
  } catch {
    return false;
  }
}

function createCodexConnection(params: {
  readonly key: string | null;
  readonly commandKey: string;
  readonly executable: DiscoveredExecutable;
  readonly effectiveCwd: string;
  readonly env: NodeJS.ProcessEnv;
}): WarmCodexConnection {
  const child = spawn(
    params.executable.command,
    [...params.executable.prefixArgs, "app-server"],
    {
      cwd: params.effectiveCwd,
      env: params.env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  registerProjectProcess(child);

  const pendingRpc = new Map<
    number,
    {
      readonly resolve: (val: Record<string, unknown>) => void;
      readonly reject: (err: Error) => void;
      readonly timer?: NodeJS.Timeout;
    }
  >();

  const rl = readline.createInterface({ input: child.stdout });

  const conn: WarmCodexConnection = {
    key: params.key,
    commandKey: params.commandKey,
    child,
    rl,
    loadedThreadIds: new Set<string>(),
    threadModes: new Map<string, PromptMode>(),
    pendingRpc,
    nextRpcId: 1,
    stderrTail: "",
    stderrRemainder: "",
    initialized: false,
    configMcpHasSelf: false,
    disposed: false,
    idleTimer: null,
    activeTurn: null,
    writeJsonRpc: (payload) => {
      if (child.stdin?.writable) {
        child.stdin.write(`${JSON.stringify(payload)}\n`, "utf8");
      }
    },
    rpcRequest: (method, rpcParams, timeoutMs = 60_000) =>
      new Promise((resolve, reject) => {
        if (conn.disposed || child.exitCode !== null) {
          reject(new Error(`Codex app-server already exited (${String(child.exitCode)})`));
          return;
        }
        const id = conn.nextRpcId++;
        const timer = Number.isFinite(timeoutMs)
          ? setTimeout(() => {
              pendingRpc.delete(id);
              reject(new Error(`Codex RPC "${method}" timed out after ${String(timeoutMs)}ms`));
            }, timeoutMs)
          : undefined;
        timer?.unref?.();
        pendingRpc.set(id, { resolve, reject, timer });
        conn.writeJsonRpc({ jsonrpc: "2.0", id, method, params: rpcParams });
      }),
    dispose: async () => {
      if (conn.disposed) return;
      conn.disposed = true;
      if (conn.idleTimer) {
        clearTimeout(conn.idleTimer);
        conn.idleTimer = null;
      }
      if (conn.key && warmCodexConnections.get(conn.key) === conn) {
        warmCodexConnections.delete(conn.key);
      }
      for (const waiter of pendingRpc.values()) {
        if (waiter.timer) clearTimeout(waiter.timer);
        waiter.reject(new Error("Codex app-server connection disposed"));
      }
      pendingRpc.clear();
      rl.close();
      await terminateProjectProcess(child).catch(() => undefined);
    },
  };

  child.stderr.on("data", (chunk: Buffer) => {
    const text = chunk.toString("utf8");
    conn.stderrTail = `${conn.stderrTail}${text}`.slice(-3000);
    const merged = `${conn.stderrRemainder}${text}`;
    const lines = merged.split(/\r?\n/u);
    conn.stderrRemainder = lines.pop() ?? "";
    const stderrHook = conn.activeTurn?.input.onStderrLine;
    if (stderrHook) {
      for (const line of lines) {
        const cleaned = stripAnsiCodes(line).trim();
        if (cleaned) stderrHook("codex-cli", cleaned);
      }
    }
  });

  const handleFatal = (err: Error) => {
    if (conn.key && warmCodexConnections.get(conn.key) === conn) {
      warmCodexConnections.delete(conn.key);
    }
    if (conn.idleTimer) {
      clearTimeout(conn.idleTimer);
      conn.idleTimer = null;
    }
    for (const waiter of pendingRpc.values()) {
      if (waiter.timer) clearTimeout(waiter.timer);
      waiter.reject(err);
    }
    pendingRpc.clear();
    conn.activeTurn?.onProcessFatal(err);
  };

  child.once("error", (err) => handleFatal(err));
  child.once("exit", (code) => {
    const cleaned = stripAnsiCodes(conn.stderrTail).trim();
    const detail = cleaned ? `: ${cleaned.slice(-400)}` : "";
    handleFatal(new Error(`Codex app-server exited (code=${String(code)})${detail}`));
  });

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
      const msgParams = asRecord(msg.params) ?? {};
      if (msg.id === undefined || msg.id === null) {
        conn.activeTurn?.onNotification(msg.method, msgParams);
        return;
      }
      const reqId = msg.id as string | number;
      const active = conn.activeTurn;
      if (!active) {
        conn.writeJsonRpc({
          jsonrpc: "2.0",
          id: reqId,
          error: { code: -32000, message: "No active turn to handle server request" },
        });
        return;
      }
      void active.onServerRequest(reqId, msg.method, msgParams).then(
        (result) => conn.writeJsonRpc({ jsonrpc: "2.0", id: reqId, result }),
        (err) => {
          const code =
            typeof (err as { rpcCode?: unknown })?.rpcCode === "number"
              ? (err as { rpcCode: number }).rpcCode
              : -32000;
          conn.writeJsonRpc({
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

  return conn;
}

/**
 * 2. OpenAI Codex 原生 `codex app-server` JSON-RPC 2.0 流式驱动：
 * - 同一会话默认常驻复用热 `codex app-server` 进程（15 分钟空闲自动回收），免除每轮冷启握手与 `dynamicTools` 续接丢失；
 * - 支持毫秒级逐字流式、命令/文件实时增量输出（`outputDelta`）、多模态图片附件、`turn/steer` 中途纠偏及 `tool_call` 审批穿透校验；
 * - 若冷启动恢复历史线程（`thread/resume`），自动挂载 HTTP/Relay MCP 兜底保证 Meowa 工具可用；历史线程过期时自动注入上下文交接摘要防失忆。
 */
async function runCodexAppServerTurn(
  input: CliTurnExecutionInput,
): Promise<CliTurnExecutionResult> {
  if (input.signal.aborted) {
    return { externalSessionId: input.resumeSessionId };
  }
  const effectiveCwd = input.cwdOverride ?? input.project.workspacePath;
  const toolPrefix = `${MCP_BRIDGE_SERVER_NAME}_`;
  const toolMap = new Map<string, CliDynamicToolBridgeItem>();
  const readOnlyToolNames = new Set<string>();
  for (const item of input.dynamicTools ?? []) {
    toolMap.set(item.name, item);
    toolMap.set(`${toolPrefix}${item.name}`, item);
    if (item.readOnlySafe) {
      readOnlyToolNames.add(item.name);
      readOnlyToolNames.add(`${toolPrefix}${item.name}`);
    }
  }

  const env = buildAgentProcessEnv("codex-cli", input.executable.displayPath, {
    ...(input.envOverrides ?? {}),
    ...(input.executable.prefixArgs.length > 0 && process.versions.electron
      ? { ELECTRON_RUN_AS_NODE: "1" }
      : {}),
  });

  const poolKey = input.conversationId?.trim() || null;
  const commandKey = `${input.executable.command}\0${input.executable.prefixArgs.join("\0")}\0${path.resolve(effectiveCwd).toLowerCase()}`;

  let conn: WarmCodexConnection | undefined;
  if (poolKey) {
    const candidate = warmCodexConnections.get(poolKey);
    if (
      candidate &&
      !candidate.disposed &&
      candidate.child.exitCode === null &&
      candidate.commandKey === commandKey &&
      !candidate.activeTurn
    ) {
      if (candidate.idleTimer) {
        clearTimeout(candidate.idleTimer);
        candidate.idleTimer = null;
      }
      conn = candidate;
    } else if (candidate) {
      warmCodexConnections.delete(poolKey);
      await candidate.dispose().catch(() => undefined);
    }
  }

  if (!conn) {
    conn = createCodexConnection({
      key: poolKey,
      commandKey,
      executable: input.executable,
      effectiveCwd,
      env,
    });
    if (poolKey) {
      warmCodexConnections.set(poolKey, conn);
    }
  }

  let activeThreadId: string | undefined = input.resumeSessionId;
  let activeTurnId: string | undefined;
  let turnError: string | undefined;
  let latestUsage: CliTurnExecutionResult["usage"];
  let forceEvictConnection = !poolKey;

  const streamedTextItemIds = new Set<string>();
  const streamedThinkingItemIds = new Set<string>();
  const startedToolCallIds = new Set<string>();
  const bufferedBeforeTurnId: Array<{ method: string; params: Record<string, unknown> }> = [];
  let turnCompletedResolver: ((outcome: { status: string; error?: string }) => void) | null = null;
  const tempAttachmentFiles: string[] = [];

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
      const callId =
        typeof params.callId === "string" && params.callId
          ? params.callId
          : `codex_call_${randomUUID()}`;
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

      const rawArgs = asRecord(params.arguments) ?? {};
      // 穿透渐进工具桥 tool_call 核验真实目标工具，彻底封堵 review / plan 审批绕过
      const mutatingTarget = findMutatingToolTargetForBridge(
        cleanName,
        rawArgs,
        readOnlyToolNames,
      );

      if (input.mode === "plan" && mutatingTarget) {
        return {
          contentItems: [
            {
              type: "inputText",
              text: `PLAN_MODE_READ_ONLY: Tool "${mutatingTarget}" is blocked while conversation is in Plan mode.`,
            },
          ],
          success: false,
        };
      }

      if (input.mode === "review" && mutatingTarget && input.requestApproval) {
        const decision = await input.requestApproval({
          kind: classifyApprovalKindByToolName(mutatingTarget),
          title: mutatingTarget,
          detail: formatApprovalDetailFromArgs(mutatingTarget, rawArgs),
          toolName: mutatingTarget,
        });
        if (decision === "deny") {
          return {
            contentItems: [
              {
                type: "inputText",
                text: `USER_REVIEW_DENIED: User declined tool "${mutatingTarget}" in Request Review mode.`,
              },
            ],
            success: false,
          };
        }
      }
      markToolStartOnce(callId, cleanName, JSON.stringify(rawArgs).slice(0, 80));
      try {
        const out = await targetTool.execute(callId, rawArgs, input.signal);
        const firstText = out.content.find(
          (part): part is { type: "text"; text: string } => part.type === "text",
        )?.text;
        input.onToolEnd(
          callId,
          out.isError,
          formatToolPreviewWithMedia(input.project.workspacePath, firstText, 4000),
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
        input.onToolEnd(callId, true, redactSecrets(msg).slice(0, 400));
        return {
          contentItems: [{ type: "inputText", text: msg }],
          success: false,
        };
      }
    }

    if (method === "item/commandExecution/requestApproval") {
      if (input.mode === "plan") return { decision: "decline" };
      if (input.mode === "review" && input.requestApproval) {
        const cmdText =
          typeof params.command === "string" && params.command.trim()
            ? params.command.trim()
            : JSON.stringify(params.commandActions ?? params).slice(0, 400);
        const reason =
          typeof params.reason === "string" && params.reason.trim()
            ? params.reason.trim()
            : undefined;
        const decision = await input.requestApproval({
          kind: "command",
          title: "Shell Command",
          detail: cmdText,
          ...(reason ? { reason } : {}),
          toolName: "bash",
        });
        return {
          decision:
            decision === "allow"
              ? "accept"
              : decision === "allow_turn"
                ? "acceptForSession"
                : "decline",
        };
      }
      return { decision: "accept" };
    }
    if (method === "item/fileChange/requestApproval") {
      if (input.mode === "plan") return { decision: "decline" };
      if (input.mode === "review" && input.requestApproval) {
        const reason =
          typeof params.reason === "string" && params.reason.trim()
            ? params.reason.trim()
            : undefined;
        const detail =
          typeof params.grantRoot === "string" && params.grantRoot.trim()
            ? params.grantRoot.trim()
            : effectiveCwd;
        const decision = await input.requestApproval({
          kind: "file_change",
          title: "Workspace File Change",
          detail,
          ...(reason ? { reason } : {}),
          toolName: "edit",
        });
        return {
          decision:
            decision === "allow"
              ? "accept"
              : decision === "allow_turn"
                ? "acceptForSession"
                : "decline",
        };
      }
      return { decision: "accept" };
    }
    if (method === "execCommandApproval" || method === "applyPatchApproval") {
      if (input.mode === "plan") {
        return { decision: { denied: { rejection: "Blocked in Plan mode." } } };
      }
      if (input.mode === "review" && input.requestApproval) {
        const isCmd = method === "execCommandApproval";
        const detail = formatApprovalDetailFromArgs(isCmd ? "bash" : "apply_patch", params);
        const decision = await input.requestApproval({
          kind: isCmd ? "command" : "file_change",
          title: isCmd ? "Shell Command" : "Apply Patch",
          detail,
          toolName: isCmd ? "bash" : "apply_patch",
        });
        return decision === "deny"
          ? { decision: { denied: { rejection: "User declined in Request Review mode." } } }
          : { decision: "approved" };
      }
      return { decision: "approved" };
    }
    if (method === "item/permissions/requestApproval") {
      if (input.mode === "plan") {
        return { permissions: {}, scope: "turn" };
      }
      if (input.mode === "review" && input.requestApproval) {
        const reason =
          typeof params.reason === "string" && params.reason.trim()
            ? params.reason.trim()
            : undefined;
        const decision = await input.requestApproval({
          kind: "permissions",
          title: "Additional Permissions",
          detail: formatApprovalDetailFromArgs("permissions", params.permissions ?? params),
          ...(reason ? { reason } : {}),
        });
        return decision === "deny"
          ? { permissions: {}, scope: "turn" }
          : { permissions: asRecord(params.permissions) ?? {}, scope: "turn" };
      }
      return { permissions: asRecord(params.permissions) ?? {}, scope: "turn" };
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

    if (!activeTurnId && turnCompletedResolver) {
      const nestedId = asRecord(params.turn)?.id;
      if (method === "turn/started" && typeof nestedId === "string") {
        activeTurnId = nestedId;
        if (conn.activeTurn) conn.activeTurn.turnId = nestedId;
      } else {
        bufferedBeforeTurnId.push({ method, params });
        return;
      }
    }

    const evtTurnId =
      typeof params.turnId === "string"
        ? params.turnId
        : (asRecord(params.turn)?.id as string | undefined);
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
      case "item/commandExecution/outputDelta":
      case "item/fileChange/outputDelta": {
        if (typeof params.itemId === "string" && typeof params.delta === "string" && params.delta) {
          input.onToolOutputDelta?.(params.itemId, redactSecrets(params.delta));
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
          markToolStartOnce(itemId, "bash", cmdText.slice(0, 120));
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
            JSON.stringify(item.arguments ?? {}).slice(0, 120),
          );
        } else if (item.type === "webSearch") {
          markToolStartOnce(itemId, "web_search", String(item.query ?? "").slice(0, 120));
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
          markToolStartOnce(itemId, "bash", cmdText.slice(0, 120));
          const isErr =
            item.status === "failed" ||
            item.status === "declined" ||
            (typeof item.exitCode === "number" && item.exitCode !== 0);
          const outPreview =
            typeof item.aggregatedOutput === "string"
              ? formatToolPreviewWithMedia(
                  input.project.workspacePath,
                  item.aggregatedOutput,
                  4000,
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
          const diffBody = changes
            .map((c) => {
              const p = String(c.path ?? "");
              const d = typeof c.diff === "string" ? c.diff : "";
              return d ? `--- ${p}\n${d}` : p;
            })
            .filter(Boolean)
            .join("\n\n");
          markToolStartOnce(itemId, "edit", summaryPaths.slice(0, 120));
          input.onToolEnd(
            itemId,
            item.status === "failed" || item.status === "declined",
            (diffBody || summaryPaths).slice(0, 4000),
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

  conn.activeTurn = {
    input,
    threadId: activeThreadId,
    turnId: undefined,
    onNotification: processNotification,
    onServerRequest: handleServerRequest,
    onProcessFatal: (err) => {
      forceEvictConnection = true;
      if (turnCompletedResolver) {
        const resolveTurn = turnCompletedResolver;
        turnCompletedResolver = null;
        resolveTurn({
          status: input.signal.aborted ? "interrupted" : "failed",
          error: err.message,
        });
      }
    },
  };

  let abortKillTimer: ReturnType<typeof setTimeout> | null = null;
  const onAbort = () => {
    if (activeThreadId && activeTurnId && conn.child.stdin?.writable) {
      // 优先发送原生 turn/interrupt，若 1.2s 内平稳结束则保留常驻热进程；超时仍未退则强杀驱逐
      void conn
        .rpcRequest("turn/interrupt", { threadId: activeThreadId, turnId: activeTurnId }, 3_000)
        .catch(() => undefined);
      abortKillTimer = setTimeout(() => {
        if (turnCompletedResolver) {
          forceEvictConnection = true;
          void conn.dispose().catch(() => undefined);
        }
      }, 1_200);
      abortKillTimer.unref?.();
    } else {
      forceEvictConnection = true;
      void conn.dispose().catch(() => undefined);
    }
  };
  input.signal.addEventListener("abort", onAbort, { once: true });
  if (input.signal.aborted) {
    onAbort();
    conn.activeTurn = null;
    if (forceEvictConnection) await conn.dispose().catch(() => undefined);
    return { externalSessionId: activeThreadId };
  }

  try {
    if (!conn.initialized) {
      await conn.rpcRequest("initialize", {
        clientInfo: { name: APP_SLUG, title: APP_DISPLAY_NAME, version: "0.1.0" },
        capabilities: { experimentalApi: true },
      });
      conn.writeJsonRpc({ jsonrpc: "2.0", method: "initialized" });
      const existingCfg = await conn.rpcRequest("config/read", { cwd: effectiveCwd }, 10_000).catch(
        (): Record<string, unknown> => ({}),
      );
      const cfgMcpServers = asRecord(asRecord(existingCfg.config)?.mcp_servers);
      conn.configMcpHasSelf = Boolean(cfgMcpServers && MCP_BRIDGE_SERVER_NAME in cfgMcpServers);
      conn.initialized = true;
    }

    const buildConfigOverrides = (mountRelayFallback: boolean): Record<string, unknown> => {
      const overrides: Record<string, unknown> = {};
      if (conn.configMcpHasSelf) {
        overrides[`mcp_servers.${MCP_BRIDGE_SERVER_NAME}.enabled`] = false;
      }
      if (mountRelayFallback) {
        const relay = resolveRelayScriptPath();
        overrides[`mcp_servers.${MCP_BRIDGE_SERVER_NAME}.enabled`] = true;
        overrides[`mcp_servers.${MCP_BRIDGE_SERVER_NAME}.command`] = process.execPath;
        overrides[`mcp_servers.${MCP_BRIDGE_SERVER_NAME}.args`] = [
          ...relay.runtimeArgs,
          input.mcpHttpEndpoint,
        ];
        overrides[`mcp_servers.${MCP_BRIDGE_SERVER_NAME}.env.MEOWA_MCP_SESSION_TOKEN`] =
          input.mcpSessionToken;
        if (process.versions.electron) {
          overrides[`mcp_servers.${MCP_BRIDGE_SERVER_NAME}.env.ELECTRON_RUN_AS_NODE`] = "1";
        }
      }
      return overrides;
    };

    const permissionProfile =
      input.mode === "plan"
        ? ":read-only"
        : input.mode === "review"
          ? ":workspace"
          : ":danger-full-access";
    const approvalPolicy = input.mode === "review" ? "untrusted" : "never";
    const approvalsReviewer = input.mode === "review" ? "user" : undefined;
    const selectedModel =
      input.modelId && input.modelId !== "default" ? input.modelId : undefined;
    const effort = mapCodexEffortValue(input.reasoningLevel);

    const dynamicToolDefs = (input.dynamicTools ?? []).map((t) => ({
      type: "function",
      name: `${toolPrefix}${t.name}`,
      description: t.description,
      inputSchema: t.inputSchema,
    }));

    let effectivePrompt = input.prompt;
    const needsSettingsSync = async (threadId: string) => {
      try {
        await conn.rpcRequest("thread/settings/update", {
          threadId,
          approvalPolicy,
          ...(approvalsReviewer ? { approvalsReviewer } : {}),
          permissions: permissionProfile,
        });
      } catch (err) {
        // 切入 review / plan 模式时若权限同步失败，绝不静默降级放行，直接 Fail-Closed
        if (input.mode === "review" || input.mode === "plan") {
          throw new Error(
            `Codex 权限档位同步失败 (${input.mode}): ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    };

    if (activeThreadId && conn.loadedThreadIds.has(activeThreadId)) {
      // 热连接命中同一会话线程：零 thread/resume，保留内存 dynamicTools，仅在权限模式变化时同步档位
      if (conn.activeTurn) conn.activeTurn.threadId = activeThreadId;
      if (conn.threadModes.get(activeThreadId) !== input.mode) {
        await needsSettingsSync(activeThreadId);
        conn.threadModes.set(activeThreadId, input.mode);
      }
    } else if (activeThreadId) {
      // 冷恢复已有线程：由于 Codex thread/resume 协议不接受 dynamicTools，自动挂载 HTTP/Relay MCP 兜底确保工具可用
      const resumeConfig = buildConfigOverrides(true);
      try {
        const resumed = await conn.rpcRequest("thread/resume", {
          threadId: activeThreadId,
          cwd: effectiveCwd,
          approvalPolicy,
          ...(approvalsReviewer ? { approvalsReviewer } : {}),
          permissions: permissionProfile,
          ...(selectedModel ? { model: selectedModel } : {}),
          ...(input.developerInstructions
            ? { developerInstructions: input.developerInstructions }
            : {}),
          config: resumeConfig,
        });
        const resolvedId = asRecord(resumed.thread)?.id;
        if (typeof resolvedId === "string" && resolvedId) {
          activeThreadId = resolvedId;
        }
        conn.loadedThreadIds.add(activeThreadId);
        if (conn.activeTurn) conn.activeTurn.threadId = activeThreadId;
        await needsSettingsSync(activeThreadId);
        conn.threadModes.set(activeThreadId, input.mode);
      } catch (resumeErr) {
        // 若旧会话滚存已清理或不存在，自动开启新线程并注入历史上下文交接摘要防静默失忆
        if (isExpiredCodexThreadError(resumeErr)) {
          activeThreadId = undefined;
          if (input.expiredResumeHandoff) {
            effectivePrompt = `${input.expiredResumeHandoff}\n\n${effectivePrompt}`;
          }
        } else {
          throw resumeErr;
        }
      }
    }

    if (!activeThreadId) {
      const startConfig = buildConfigOverrides(dynamicToolDefs.length === 0);
      const started = await conn.rpcRequest("thread/start", {
        cwd: effectiveCwd,
        approvalPolicy,
        ...(approvalsReviewer ? { approvalsReviewer } : {}),
        permissions: permissionProfile,
        ...(selectedModel ? { model: selectedModel } : {}),
        ...(input.developerInstructions
          ? { developerInstructions: input.developerInstructions }
          : {}),
        config: startConfig,
        ...(dynamicToolDefs.length > 0 ? { dynamicTools: dynamicToolDefs } : {}),
      });
      const startedId = asRecord(started.thread)?.id;
      if (typeof startedId !== "string" || !startedId) {
        throw new Error("Codex app-server did not return a thread id");
      }
      activeThreadId = startedId;
      conn.loadedThreadIds.add(activeThreadId);
      conn.threadModes.set(activeThreadId, input.mode);
      if (conn.activeTurn) conn.activeTurn.threadId = activeThreadId;
    }

    // 构造多模态与文件附件输入项：
    // - 通用文件（未预落盘时）落盘到 .meowa/local/attachments 并附加 <attached-files> 索引/内联正文；
    // - 视觉图片通过 Codex 原生 localImage 传入（优先复用上层已落盘路径，否则写临时文件并在回合结束清理）。
    const codexImageAttachments = (input.attachments ?? []).filter((att) => att.kind === "image");
    const codexFileAttachments = (input.attachments ?? []).filter((att) => att.kind === "file");
    if (codexFileAttachments.length > 0 && !input.attachmentsMaterialized) {
      const materialized = await materializePromptAttachments({
        attachments: codexFileAttachments,
        workspacePath: effectiveCwd,
        storagePath: input.project.storagePath,
        conversationId: input.conversationId ?? "standalone",
        trusted: true,
      });
      const attachedBlock = formatAttachedFilesPromptBlock(materialized);
      if (attachedBlock) {
        effectivePrompt = `${effectivePrompt}\n\n${attachedBlock}`;
      }
    }

    const turnInputItems: Array<Record<string, unknown>> = [
      { type: "text", text: effectivePrompt, text_elements: [] },
    ];
    if (codexImageAttachments.length > 0) {
      const localDir = path.join(effectiveCwd, PROJECT_PATHS.localTransientDir);
      let createdLocalDir = false;
      for (const att of codexImageAttachments) {
        const reusedPath = input.materializedAttachmentPaths?.get(att.id);
        if (reusedPath) {
          turnInputItems.push({ type: "localImage", path: reusedPath });
          continue;
        }
        if (!createdLocalDir) {
          await mkdir(localDir, { recursive: true });
          createdLocalDir = true;
        }
        const ext = att.mimeType.includes("jpeg") || att.mimeType.includes("jpg")
          ? "jpg"
          : att.mimeType.includes("webp")
            ? "webp"
            : att.mimeType.includes("gif")
              ? "gif"
              : "png";
        const filePath = path.join(localDir, `codex-att-${randomUUID()}.${ext}`);
        await writeFile(filePath, Buffer.from(att.base64Data, "base64"));
        tempAttachmentFiles.push(filePath);
        turnInputItems.push({ type: "localImage", path: filePath });
      }
    }

    const turnOutcomePromise = new Promise<{ status: string; error?: string }>((resolve) => {
      turnCompletedResolver = resolve;
    });

    const turnStartParams: Record<string, unknown> = {
      threadId: activeThreadId,
      input: turnInputItems,
      approvalPolicy,
      ...(approvalsReviewer ? { approvalsReviewer } : {}),
      ...(selectedModel ? { model: selectedModel } : {}),
      ...(effort ? { effort } : {}),
      permissions: permissionProfile,
    };
    if (input.mode === "plan" && selectedModel) {
      turnStartParams.collaborationMode = {
        mode: "plan",
        settings: {
          model: selectedModel,
          reasoning_effort: effort ?? null,
          developer_instructions: input.developerInstructions ?? null,
        },
      };
    }

    const turnStartRes = await conn.rpcRequest("turn/start", turnStartParams);

    const returnedTurnId = asRecord(turnStartRes.turn)?.id;
    if (typeof returnedTurnId === "string" && returnedTurnId) {
      activeTurnId = returnedTurnId;
      if (conn.activeTurn) conn.activeTurn.turnId = returnedTurnId;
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
  } catch (err) {
    forceEvictConnection = true;
    throw err;
  } finally {
    if (abortKillTimer) {
      clearTimeout(abortKillTimer);
      abortKillTimer = null;
    }
    input.signal.removeEventListener("abort", onAbort);
    turnCompletedResolver = null;
    conn.activeTurn = null;
    for (const f of tempAttachmentFiles) {
      await rm(f, { force: true }).catch(() => undefined);
    }
    if (forceEvictConnection || conn.disposed || conn.child.exitCode !== null) {
      await conn.dispose().catch(() => undefined);
    } else if (poolKey) {
      // 保持热连接驻留 15 分钟，下次对话免握手秒级响应
      conn.idleTimer = setTimeout(() => {
        void conn.dispose().catch(() => undefined);
      }, WARM_CODEX_IDLE_TTL_MS);
      conn.idleTimer.unref?.();
    }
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
  if (input.signal.aborted) {
    return { externalSessionId: input.resumeSessionId };
  }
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
  let acpStderrRem = "";
  child.stderr.on("data", (chunk: Buffer) => {
    const text = chunk.toString("utf8");
    stderrTail = `${stderrTail}${text}`.slice(-2000);
    if (input.onStderrLine) {
      const lines = `${acpStderrRem}${text}`.split(/\r?\n/u);
      acpStderrRem = lines.pop() ?? "";
      for (const l of lines) {
        const cleaned = stripAnsiCodes(l).trim();
        if (cleaned) input.onStderrLine("antigravity-cli", cleaned);
      }
    }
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
        error?: { code?: number; message?: string };
      };

      // 处理来自 ACP Agent 的反向请求（如 session/request_permission）
      if (typeof msg.id === "number" && typeof msg.method === "string") {
        const rpcId = msg.id;
        if (msg.method === "session/request_permission") {
          const options = Array.isArray(msg.params?.options)
            ? (msg.params?.options as Array<Record<string, unknown>>)
            : [];
          const allowOptionId =
            options.find(
              (o) =>
                typeof o.optionId === "string" &&
                (o.kind === "allow_once" || o.kind === "allow_always" || /allow/iu.test(o.optionId)),
            )?.optionId ?? "allow";

          const writeAcpOutcome = (allow: boolean) => {
            if (!child.stdin.writable) return;
            child.stdin.write(
              `${JSON.stringify({
                jsonrpc: "2.0",
                id: rpcId,
                result: {
                  outcome: allow
                    ? { outcome: "selected", optionId: String(allowOptionId) }
                    : { outcome: "cancelled" },
                },
              })}\n`,
            );
          };

          if (input.mode === "plan") {
            writeAcpOutcome(false);
          } else if (input.mode === "review" && input.requestApproval) {
            const toolCall = asRecord(msg.params?.toolCall) ?? {};
            const title = String(toolCall.title ?? "Agent Action");
            const detail = formatApprovalDetailFromArgs(title, toolCall.rawInput ?? msg.params);
            void input
              .requestApproval({
                kind: classifyApprovalKindByToolName(title),
                title,
                detail,
                toolName: title,
              })
              .then((decision) => {
                if (decision !== "deny") {
                  input.markCliPreApprovedTool?.(title);
                }
                writeAcpOutcome(decision !== "deny");
              });
          } else {
            writeAcpOutcome(true);
          }
        } else {
          child.stdin.write(
            `${JSON.stringify({
              jsonrpc: "2.0",
              id: rpcId,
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
          const rpcErr = new Error(msg.error.message ?? "ACP RPC error") as Error & {
            rpcCode?: number;
          };
          if (typeof msg.error.code === "number") {
            rpcErr.rpcCode = msg.error.code;
          }
          waiter.reject(rpcErr);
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
      const timer = Number.isFinite(timeoutMs)
        ? setTimeout(() => {
            pending.delete(id);
            reject(new Error(`ACP RPC "${method}" timed out after ${String(timeoutMs)}ms`));
          }, timeoutMs)
        : undefined;
      timer?.unref?.();
      pending.set(id, { resolve, reject, timer: timer as NodeJS.Timeout });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });

  const onAbort = () => {
    void terminateProjectProcess(child).catch(() => {});
  };
  input.signal.addEventListener("abort", onAbort, { once: true });
  if (input.signal.aborted) {
    onAbort();
    return { externalSessionId: input.resumeSessionId };
  }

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
    let sessionMeta: Record<string, unknown> = {};
    let wasLoadedSession = false;
    if (sessionId && agentCaps.loadSession === true) {
      sessionMeta = await rpcCall("session/load", {
        sessionId,
        cwd: effectiveCwd,
        mcpServers,
      });
      wasLoadedSession = true;
    } else {
      const created = await rpcCall("session/new", {
        cwd: effectiveCwd,
        mcpServers,
      });
      sessionMeta = created;
      if (typeof created.sessionId === "string") {
        sessionId = created.sessionId;
      }
    }

    if (sessionId) {
      await applyAcpSessionModelAndThoughtLevel({
        sessionId,
        sessionMeta,
        wasLoadedSession,
        modelId: input.modelId,
        reasoningLevel: input.reasoningLevel,
        rpcCall,
      });
    }

    let basePrompt =
      input.developerInstructions && !input.resumeSessionId
        ? `${input.developerInstructions}\n\n---\n\n${input.prompt}`
        : input.prompt;
    if (input.attachments && input.attachments.length > 0 && !input.attachmentsMaterialized) {
      const materialized = await materializePromptAttachments({
        attachments: input.attachments,
        workspacePath: effectiveCwd,
        storagePath: input.project.storagePath,
        conversationId: input.conversationId ?? "standalone",
        trusted: true,
      });
      const attachedBlock = formatAttachedFilesPromptBlock(materialized);
      if (attachedBlock) {
        basePrompt = `${basePrompt}\n\n${attachedBlock}`;
      }
    }
    const promptText =
      input.mode === "plan"
        ? `[PLAN MODE - READ ONLY]\nDo not edit files or run mutating commands.\n\n${basePrompt}`
        : basePrompt;

    const promptCaps = (agentCaps.promptCapabilities ?? {}) as Record<string, unknown>;
    const acpImages = (input.attachments ?? []).filter((att) => att.kind === "image");
    const acpPromptBlocks: Array<Record<string, unknown>> =
      promptCaps.image === true && acpImages.length > 0
        ? [
            ...acpImages.map((att) => ({
              type: "image",
              data: att.base64Data,
              mimeType: att.mimeType,
            })),
            { type: "text", text: promptText },
          ]
        : [{ type: "text", text: promptText }];

    await rpcCall(
      "session/prompt",
      {
        sessionId,
        prompt: acpPromptBlocks,
      },
      Number.POSITIVE_INFINITY,
    );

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

  let basePrompt =
    input.developerInstructions && !input.resumeSessionId
      ? `${input.developerInstructions}\n\n---\n\n${input.prompt}`
      : input.prompt;
  if (input.attachments && input.attachments.length > 0 && !input.attachmentsMaterialized) {
    const materialized = await materializePromptAttachments({
      attachments: input.attachments,
      workspacePath: effectiveCwd,
      storagePath: input.project.storagePath,
      conversationId: input.conversationId ?? "standalone",
      trusted: true,
    });
    const attachedBlock = formatAttachedFilesPromptBlock(materialized);
    if (attachedBlock) {
      basePrompt = `${basePrompt}\n\n${attachedBlock}`;
    }
  }
  const promptText =
    input.mode === "plan"
      ? `[PLAN MODE - READ ONLY] Explore only, do not write files.\n\n${basePrompt}`
      : input.mode === "review"
        ? `[REQUEST REVIEW MODE] Direct edit/write/bash tools are restricted in OpenCode CLI review mode; use read-only inspection or Meowa MCP tools that prompt for user approval.\n\n${basePrompt}`
        : basePrompt;

  const openCodeConfig = JSON.stringify({
    ...(input.mode === "plan" || input.mode === "review"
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
    onStderrLine: (line) => input.onStderrLine?.("opencode-cli", line),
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

/** 双向交互式 JSONL 子进程执行器：保持 stdin 打开以便回复 control_request，收到终态后关闭 stdin */
async function spawnInteractiveJsonLinesProcess(params: {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly initialStdinLine: string;
  readonly signal: AbortSignal;
  readonly onStderrLine?: (line: string) => void;
  readonly onJsonLine: (
    parsed: Record<string, unknown>,
    writeStdin: (line: string) => void,
    endStdin: () => void,
  ) => void;
}): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (params.signal.aborted) {
      resolve();
      return;
    }
    const child = spawn(params.command, [...params.args], {
      cwd: params.cwd,
      env: params.env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    registerProjectProcess(child);

    let stderrTail = "";
    let stderrRem = "";
    child.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      stderrTail = `${stderrTail}${text}`.slice(-2000);
      if (params.onStderrLine) {
        const lines = `${stderrRem}${text}`.split(/\r?\n/u);
        stderrRem = lines.pop() ?? "";
        for (const l of lines) {
          const cleaned = stripAnsiCodes(l).trim();
          if (cleaned) params.onStderrLine(cleaned);
        }
      }
    });

    const writeStdin = (line: string) => {
      if (child.stdin.writable) {
        child.stdin.write(line, "utf8");
      }
    };
    const endStdin = () => {
      if (child.stdin.writable) {
        child.stdin.end();
      }
    };

    const rl = readline.createInterface({ input: child.stdout });
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) return;
      try {
        const obj = JSON.parse(trimmed) as Record<string, unknown>;
        params.onJsonLine(obj, writeStdin, endStdin);
      } catch {
        // 忽略非 JSON 行
      }
    });

    const onAbort = () => {
      endStdin();
      void terminateProjectProcess(child).catch(() => {});
    };
    params.signal.addEventListener("abort", onAbort, { once: true });
    if (params.signal.aborted) {
      onAbort();
    }

    writeStdin(params.initialStdinLine);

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
          new Error(cleanedStderr || `CLI 进程非正常退出 (exitCode=${String(code)})`),
        );
        return;
      }
      resolve();
    });
  });
}

/** 通用 JSONL 子进程执行辅助器（支持 stdin 写入、逐行 JSON 解析与信号终止） */
async function spawnJsonLinesProcess(params: {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly stdinText?: string;
  readonly signal: AbortSignal;
  readonly onStderrLine?: (line: string) => void;
  readonly onJsonLine: (parsed: Record<string, unknown>) => void;
}): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (params.signal.aborted) {
      resolve();
      return;
    }
    const child = spawn(params.command, [...params.args], {
      cwd: params.cwd,
      env: params.env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    registerProjectProcess(child);

    let stderrTail = "";
    let stderrRem = "";
    child.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      stderrTail = `${stderrTail}${text}`.slice(-2000);
      if (params.onStderrLine) {
        const lines = `${stderrRem}${text}`.split(/\r?\n/u);
        stderrRem = lines.pop() ?? "";
        for (const l of lines) {
          const cleaned = stripAnsiCodes(l).trim();
          if (cleaned) params.onStderrLine(cleaned);
        }
      }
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
    if (params.signal.aborted) {
      onAbort();
    }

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
