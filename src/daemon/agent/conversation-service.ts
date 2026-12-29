// 对话会话生命周期、Pi Coding Agent 15 分钟热会话驻留 + 四大本地 BYOS CLI 统一驱动、
// 字节稳定 Prompt Cache 表面、双入口 Plan 强拦截、流式复读熔断与跨运行时无损交接服务

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  createAgentSession,
  createBashToolDefinition,
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type AgentSessionEvent,
  type ExtensionFactory,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { isAgentRuntimeId, type AgentRuntimeId } from "../../shared/agent-runtimes.js";
import { ENV_KEYS } from "../../shared/brand.js";
import {
  isAgentAccessMode,
  isProjectTrustedToRun,
  type AgentAccessMode,
  type AgentApprovalDecision,
  type AgentModelRef,
  type AgentReasoningLevel,
  type ConversationDetail,
  type ConversationSummary,
  type PendingAgentApproval,
  type ProjectState,
  type PromptMode,
  type ThreadItem,
  type TurnCacheTelemetry,
  type UserPromptAttachment,
} from "../../shared/contracts.js";
import {
  classifyPromptAttachment,
  estimateBase64ByteSize,
  MAX_PROMPT_ATTACHMENT_BASE64_CHARS,
  MAX_PROMPT_ATTACHMENTS,
  MAX_PROMPT_ATTACHMENTS_TOTAL_BASE64_CHARS,
} from "../../shared/prompt-attachments.js";
import type { RuntimeEventBus } from "../../shared/events.js";
import {
  cleanupConversationAttachments,
  formatAttachedFilesPromptBlock,
  materializePromptAttachments,
} from "./attachment-materializer.js";
import {
  AgentApprovalBroker,
  classifyApprovalKindByToolName,
  formatApprovalDetailFromArgs,
  type TurnApprovalHandler,
} from "./approval-broker.js";
import type { DiscoveredExecutable } from "../agent-runtimes/discovery.js";
import {
  disposeAllWarmCodexSessions,
  disposeWarmCodexSession,
  formatToolPreviewWithMedia,
  runNativeCliTurn,
  steerActiveCodexTurn,
} from "../agent-runtimes/drivers.js";
import { logDaemonError, logDaemonInfo, logDaemonWarn } from "../infra/daemon-log.js";
import { writeStoredAsync } from "../infra/stored.js";
import type { AgentRuntimeManager } from "../agent-runtimes/runtime-service.js";
import type { GameTurnOrchestrator } from "../harness/game-turn-orchestrator.js";
import type { GodotPreviewManager } from "../godot/godot-service.js";
import {
  analyzePngBlankFrame,
  buildDeterministicConversationHandoff,
  DEGENERATE_STREAM_PLACEHOLDER,
  HysteresisImageOffloader,
  RepeatToolLoopBreaker,
  RunawayStreamWatch,
  ToolOutputSpillManager,
  wrapUserPromptWithTurnEnvelope,
} from "../harness/multimodal-context-engine.js";
import type { MeowaMcpHub } from "../mcp/mcp-hub.js";
import type { WorkspaceCheckpointStore } from "../workspace/checkpoints.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import type { ModelCatalogService } from "./model-service.js";

/** 内置 Pi 热会话默认空闲保留时长：15 分钟无活动自动释放内存 */
const WARM_PI_SESSION_IDLE_TTL_MS = 15 * 60 * 1000;

interface StoredConversationRecord {
  readonly id: string;
  readonly projectId: string;
  title: string;
  model?: AgentModelRef;
  reasoningLevel: AgentReasoningLevel;
  /** 最近选择的权限访问模式（请求审查 / 完全访问） */
  accessMode?: AgentAccessMode;
  /** 按 CLI 运行时记录的外部原生会话续接 ID（用于 Claude --resume / Codex resume / ACP session/load） */
  cliResumeIds?: Partial<Record<AgentRuntimeId, string>>;
  /** 上一轮实际执行的运行时标识（用于检测 Pi <-> CLI 切换并注入零 LLM 成本 <conversation-handoff>） */
  lastExecutedProvider?: string;
  /** 上一轮对话模式（用于仅在模式变化或进入 Plan 时追加 <mode_switch> 用户消息标签） */
  lastMode?: PromptMode;
  /** Undo 触发后待在下一轮用户消息单次注入的回滚版本号（提醒模型重读磁盘，不抹除对话上下文） */
  pendingRestoreNoticeCommitSeq?: number;
  /** /compact 压缩后待在下一轮注入新上下文窗口的结构化交接摘要 */
  pendingCompactionSummary?: string;
  /** 分支纪元号（每次 Undo 递增，绑定图像卸载账本防跨分支串图） */
  branchEpoch?: number;
  readonly createdAt: string;
  updatedAt: string;
  items: ThreadItem[];
}

interface WarmPiSessionEntry {
  readonly conversationId: string;
  readonly projectId: string;
  readonly trusted: boolean;
  readonly modelKey: string;
  readonly cwd: string;
  readonly session: AgentSession;
  readonly readOnlyToolNames: ReadonlySet<string>;
  currentMode: PromptMode;
  currentCandidateRunId?: string;
  currentApprovalHandler?: TurnApprovalHandler;
  loopBreaker: RepeatToolLoopBreaker;
  idleTimer: ReturnType<typeof setTimeout> | null;
}

/** 供测试门禁（test/prompt-surface.test.ts）机器级核验字节恒定性的静态提示词与工具表面快照 */
export interface StaticPromptSurfaceSnapshot {
  readonly trusted: boolean;
  readonly mode: PromptMode;
  readonly systemAppendPrompts: readonly string[];
  readonly allowedToolNames: readonly string[];
  readonly readOnlyToolNames: readonly string[];
}

interface QueuedPromptEntry {
  readonly id: string;
  readonly projectId: string;
  readonly prompt: string;
  readonly attachments?: readonly UserPromptAttachment[];
  readonly mode?: PromptMode;
  readonly modelOverride?: AgentModelRef;
  readonly reasoningLevel?: AgentReasoningLevel;
  readonly timestamp: number;
}

export class ConversationService {
  readonly #piAgentDir: string;
  readonly #activeAbortControllers = new Map<string, AbortController>();
  readonly #queuedPromptsByConversation = new Map<string, QueuedPromptEntry[]>();
  readonly #conversationsByProject = new Map<string, Map<string, StoredConversationRecord>>();
  readonly #warmPiSessions = new Map<string, WarmPiSessionEntry>();
  readonly #spillManager = new ToolOutputSpillManager();
  readonly #approvals: AgentApprovalBroker;
  #imageOffloader: HysteresisImageOffloader | null = null;
  #daemonLoopbackOrigin = "http://127.0.0.1:43210";
  #turnOrchestrator: GameTurnOrchestrator | null = null;
  #godotPreviews: GodotPreviewManager | null = null;
  #beforeNetworkTurn: (() => Promise<unknown>) | null = null;
  readonly #deferredMainPreviewByProject = new Map<
    string,
    { readonly projectRoot?: string; readonly scenePath?: string; readonly detached?: boolean }
  >();
  #warmIdleTtlMs = WARM_PI_SESSION_IDLE_TTL_MS;

  constructor(
    private readonly projects: ProjectRegistry,
    private readonly models: ModelCatalogService,
    private readonly runtimes: AgentRuntimeManager,
    private readonly mcpHub: MeowaMcpHub,
    private readonly checkpoints: WorkspaceCheckpointStore,
    private readonly eventBus: RuntimeEventBus,
    piAgentDir: string,
    _repositoryRoot?: string,
  ) {
    this.#piAgentDir = piAgentDir;
    this.#approvals = new AgentApprovalBroker(eventBus);
  }

  /** 响应「请求审查」模式下挂起的审批卡片 */
  resolveApproval(params: {
    readonly projectId: string;
    readonly conversationId: string;
    readonly approvalId: string;
    readonly decision: AgentApprovalDecision;
  }): PendingAgentApproval {
    return this.#approvals.resolveApproval(params);
  }

  /** 查询指定会话当前挂起的权限审查请求 */
  listPendingApprovals(conversationId: string): readonly PendingAgentApproval[] {
    return this.#approvals.listPending(conversationId);
  }

  get spillManager(): ToolOutputSpillManager {
    return this.#spillManager;
  }

  setImageOffloader(offloader: HysteresisImageOffloader): void {
    this.#imageOffloader = offloader;
  }

  /** 在守护进程成功绑定监听端口后同步真实回环地址（供本地 BYOS CLI 回调 /mcp/session/:id） */
  setDaemonLoopbackOrigin(origin: string): void {
    this.#daemonLoopbackOrigin = origin.replace(/\/+$/u, "");
  }

  /** 挂载候选工作区事务回合编排器，使正式对话入口统一走工程外 candidateRoot 隔离与验证合回 */
  setTurnOrchestrator(orchestrator: GameTurnOrchestrator): void {
    this.#turnOrchestrator = orchestrator;
  }

  /** 挂载 Godot 预览管理器，以便候选回合合回主工作区后自动启动或热重启实时游戏预览 */
  setGodotPreviewManager(godotPreviews: GodotPreviewManager): void {
    this.#godotPreviews = godotPreviews;
  }

  /** 注册回合开始前的系统代理动态刷新钩子，避免用户在会话中途开启/切换 Windows 代理导致 Codex WebSocket 断连 */
  setBeforeNetworkTurnHook(hook: () => Promise<unknown>): void {
    this.#beforeNetworkTurn = hook;
  }

  /** 登记由候选工作区内 godot_run_preview 触发、待回合成功合回主工作区后立即执行的预览启动请求 */
  requestDeferredMainGodotPreview(opts: {
    readonly projectId: string;
    readonly projectRoot?: string;
    readonly scenePath?: string;
    readonly detached?: boolean;
  }): void {
    this.#deferredMainPreviewByProject.set(opts.projectId, {
      ...(opts.projectRoot ? { projectRoot: opts.projectRoot } : {}),
      ...(opts.scenePath ? { scenePath: opts.scenePath } : {}),
      ...(opts.detached !== undefined ? { detached: opts.detached } : {}),
    });
  }

  setWarmSessionIdleTtlForTest(ttlMs: number): void {
    this.#warmIdleTtlMs = Math.max(50, ttlMs);
  }

  hasWarmPiSession(conversationId: string): boolean {
    return this.#warmPiSessions.has(conversationId);
  }

  /** 立即销毁指定会话的内置 Pi 与常驻 Codex 热驻留实例（用于 Undo、模型切换、信任变更或关闭服务） */
  disposeWarmPiSession(conversationId: string): void {
    void disposeWarmCodexSession(conversationId).catch(() => undefined);
    const entry = this.#warmPiSessions.get(conversationId);
    if (!entry) return;
    this.#warmPiSessions.delete(conversationId);
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = null;
    }
    try {
      entry.session.dispose();
    } catch {
      // 忽略重复释放异常
    }
  }

  /** 释放全部热驻留会话实例（含内置 Pi 与常驻 Codex App Server） */
  disposeAllWarmSessions(): void {
    void disposeAllWarmCodexSessions().catch(() => undefined);
    for (const convId of [...this.#warmPiSessions.keys()]) {
      this.disposeWarmPiSession(convId);
    }
  }

  /**
   * 构造指定工程与模式下的静态提示词及工具表面（用于 CI 快照门禁验证 Plan <-> Default 切换 100% 字节恒定！）
   */
  async inspectPromptSurface(
    project: ProjectState,
    mode: PromptMode,
  ): Promise<StaticPromptSurfaceSnapshot> {
    const trusted = isProjectTrustedToRun(project);
    // 极致精简系统提示词：仅保留单行工作区坐标，不再灌入大段 SKILL.md 稀释模型上下文
    const systemAppendPrompts = [`Workspace: ${project.workspacePath}`];

    const { tools: hubTools, readOnlyToolNames } = await this.mcpHub.collectSessionStableTools({
      project,
      trusted,
      getDynamicMode: () => mode,
    });
    const baseToolNames = trusted
      ? ["read", "write", "edit", "bash"]
      : ["read", "grep", "find", "ls"];

    return {
      trusted,
      mode,
      systemAppendPrompts,
      allowedToolNames: [...baseToolNames, ...hubTools.map((t) => t.name)],
      readOnlyToolNames: [...readOnlyToolNames].sort(),
    };
  }

  /**
   * 直接在内置 Pi 拦截钩子上模拟一次工具调用裁决（供单测验证 Plan 拦截器在正常、抛错与连击死循环三种边界下的硬阻断语义）
   */
  evaluatePiToolCallGuard(params: {
    readonly mode: PromptMode;
    readonly trusted: boolean;
    readonly toolName: string;
    readonly args: unknown;
    readonly readOnlyToolNames: ReadonlySet<string>;
    readonly loopBreaker?: RepeatToolLoopBreaker;
    readonly simulateInternalHookThrow?: boolean;
  }): { readonly block?: boolean; readonly reason?: string } {
    try {
      if (params.simulateInternalHookThrow) {
        throw new Error("Simulated unexpected error inside tool_call guard");
      }
      if (!params.trusted && !params.readOnlyToolNames.has(params.toolName)) {
        return {
          block: true,
          reason: `UNTRUSTED_WORKSPACE_READ_ONLY: Tool "${params.toolName}" is blocked in untrusted workspace.`,
        };
      }
      if (params.mode === "plan" && !params.readOnlyToolNames.has(params.toolName)) {
        return {
          block: true,
          reason: `PLAN_MODE_READ_ONLY: Tool "${params.toolName}" is blocked while conversation is in Plan mode.`,
        };
      }
      // 纵深防御：若通过渐进桥 tool_call 间接调用工具，在外层钩子同步核验每一个被调用目标的只读与信任权限
      if (params.toolName === "tool_call" && params.args && typeof params.args === "object") {
        const argRec = params.args as {
          name?: unknown;
          calls?: ReadonlyArray<{ name?: unknown }>;
        };
        const targetNames: string[] = [];
        if (typeof argRec.name === "string") targetNames.push(argRec.name);
        if (Array.isArray(argRec.calls)) {
          for (const item of argRec.calls) {
            if (item && typeof item.name === "string") targetNames.push(item.name);
          }
        }
        for (const targetName of targetNames) {
          if (!params.trusted && !params.readOnlyToolNames.has(targetName)) {
            return {
              block: true,
              reason: `UNTRUSTED_WORKSPACE_READ_ONLY: Underlying tool "${targetName}" via tool_call is blocked.`,
            };
          }
          if (params.mode === "plan" && !params.readOnlyToolNames.has(targetName)) {
            return {
              block: true,
              reason: `PLAN_MODE_READ_ONLY: Underlying tool "${targetName}" via tool_call is blocked in Plan mode.`,
            };
          }
        }
      }
      if (params.loopBreaker) {
        const check = params.loopBreaker.recordCall(params.toolName, params.args);
        if (check.action === "block") {
          return { block: true, reason: check.message };
        }
      }
      return {};
    } catch (err) {
      // Fail-Closed：钩子内部发生任何异常时显式返回 { block: true }，严禁依赖未捕获异常放行执行！
      return {
        block: true,
        reason: `TOOL_GUARD_FAIL_CLOSED: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  /** 统计指定项目下所有会话的累计 Prompt Cache 命中率指标（检验 >=85% 架构目标） */
  async getProjectCacheMetrics(projectId: string): Promise<{
    readonly turnsMeasured: number;
    readonly totalInputTokens: number;
    readonly totalOutputTokens: number;
    readonly totalCacheReadTokens: number;
    readonly totalCacheWriteTokens: number;
    readonly overallCacheHitRate: number;
    readonly meets85PctTarget: boolean;
  }> {
    const map = await this.#ensureProjectLoaded(projectId);
    let turnsMeasured = 0;
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalCacheReadTokens = 0;
    let totalCacheWriteTokens = 0;

    for (const rec of map.values()) {
      for (const item of rec.items) {
        if (item.type === "assistantMessage" && item.usageTelemetry) {
          turnsMeasured += 1;
          totalInputTokens += item.usageTelemetry.inputTokens;
          totalOutputTokens += item.usageTelemetry.outputTokens;
          totalCacheReadTokens += item.usageTelemetry.cacheReadTokens;
          totalCacheWriteTokens += item.usageTelemetry.cacheWriteTokens;
        }
      }
    }

    const denom = totalCacheReadTokens + totalInputTokens;
    const overallCacheHitRate =
      denom > 0 ? Number((totalCacheReadTokens / denom).toFixed(4)) : 0;
    return {
      turnsMeasured,
      totalInputTokens,
      totalOutputTokens,
      totalCacheReadTokens,
      totalCacheWriteTokens,
      overallCacheHitRate,
      meets85PctTarget: turnsMeasured === 0 || overallCacheHitRate >= 0.85,
    };
  }

  /** 允许单测或回放器为指定助手消息登记标准化 Token 缓存遥测快照 */
  async recordTurnUsageTelemetry(params: {
    readonly projectId: string;
    readonly conversationId: string;
    readonly assistantItemId: string;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cacheReadTokens: number;
    readonly cacheWriteTokens: number;
  }): Promise<TurnCacheTelemetry> {
    const rec = await this.#requireRecord(params.projectId, params.conversationId);
    const telemetry = buildTurnCacheTelemetry({
      inputTokens: params.inputTokens,
      outputTokens: params.outputTokens,
      cacheReadTokens: params.cacheReadTokens,
      cacheWriteTokens: params.cacheWriteTokens,
    });
    this.#patchAssistantItem(rec, params.assistantItemId, { usageTelemetry: telemetry });
    await this.#persistRecord(params.projectId, rec);
    return telemetry;
  }

  /** 列出指定项目下的全部会话摘要 */
  async listConversations(projectId: string): Promise<readonly ConversationSummary[]> {
    const projectMap = await this.#ensureProjectLoaded(projectId);
    return [...projectMap.values()]
      .map((rec) => this.#toSummary(rec))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /** 获取单个会话的完整消息、挂起审批、排队消息与模型上下文窗口信息 */
  async getConversation(projectId: string, conversationId: string): Promise<ConversationDetail> {
    const rec = await this.#requireRecord(projectId, conversationId);
    const queued = this.#queuedPromptsByConversation.get(rec.id) ?? [];
    const contextWindow = this.#estimateModelContextWindow(rec.model);
    return {
      ...this.#toSummary(rec),
      items: rec.items,
      pendingApprovals: this.#approvals.listPending(rec.id),
      ...(queued.length > 0
        ? {
            queuedPrompts: queued.map((q) => ({
              id: q.id,
              text: q.prompt,
              timestamp: q.timestamp,
            })),
          }
        : {}),
      ...(contextWindow ? { contextWindow } : {}),
    };
  }

  /** 根据模型目录或主流模型家族估算上下文窗口上限（用于前端上下文进度条） */
  #estimateModelContextWindow(model?: AgentModelRef): number | undefined {
    if (!model) return undefined;
    const id = model.id.toLowerCase();
    if (model.provider === "codex-cli" || id.includes("gpt-5") || id.includes("gpt-6") || id.includes("codex")) {
      return 272_000;
    }
    if (model.provider === "claude-code-cli" || id.includes("claude")) {
      return id.includes("[1m]") ? 1_000_000 : 200_000;
    }
    if (model.provider === "antigravity-cli" || id.includes("gemini")) {
      return 1_000_000;
    }
    if (id.includes("o3") || id.includes("o4") || id.includes("deepseek") || id.includes("qwen")) {
      return 128_000;
    }
    return 128_000;
  }

  /** 在项目下创建新对话会话 */
  async createConversation(
    projectId: string,
    input?: {
      readonly title?: string;
      readonly model?: AgentModelRef;
      readonly reasoningLevel?: AgentReasoningLevel;
      readonly accessMode?: AgentAccessMode;
    },
  ): Promise<ConversationDetail> {
    this.projects.require(projectId);
    const projectMap = await this.#ensureProjectLoaded(projectId);
    const now = new Date().toISOString();
    const id = randomUUID();
    const defaultModel = input?.model ?? this.models.getDefaultModel();

    const record: StoredConversationRecord = {
      id,
      projectId,
      title: input?.title?.trim() || "New Conversation",
      ...(defaultModel ? { model: defaultModel } : {}),
      reasoningLevel: input?.reasoningLevel ?? "medium",
      accessMode: input?.accessMode ?? "review",
      branchEpoch: 1,
      createdAt: now,
      updatedAt: now,
      items: [],
    };

    projectMap.set(id, record);
    await this.#persistRecord(projectId, record);
    return this.getConversation(projectId, id);
  }

  /** 更新会话标题、绑定的模型、思考强度或访问权限模式（纯重命名在运行中也允许，其余配置运行中禁止切换） */
  async updateConversationSettings(
    projectId: string,
    conversationId: string,
    patch: {
      readonly title?: string;
      readonly model?: AgentModelRef;
      readonly reasoningLevel?: AgentReasoningLevel;
      readonly accessMode?: AgentAccessMode;
    },
  ): Promise<ConversationDetail> {
    const hasRuntimePatch = Boolean(patch.model || patch.reasoningLevel || patch.accessMode);
    if (hasRuntimePatch && this.#isRunning(conversationId)) {
      throw new Error("当前会话正在运行中，禁止中途切换模型或会话配置");
    }
    const rec = await this.#requireRecord(projectId, conversationId);
    if (typeof patch.title === "string" && patch.title.trim()) {
      rec.title = patch.title.trim().slice(0, 120);
    }
    if (patch.model) {
      const prevKey = rec.model ? `${rec.model.provider}/${rec.model.id}` : "";
      const nextKey = `${patch.model.provider}/${patch.model.id}`;
      if (prevKey !== nextKey) {
        this.disposeWarmPiSession(conversationId);
        void disposeWarmCodexSession(conversationId).catch(() => undefined);
      }
      rec.model = patch.model;
      await this.models.setDefaultModel(patch.model);
    }
    if (patch.reasoningLevel) {
      rec.reasoningLevel = patch.reasoningLevel;
    }
    if (patch.accessMode && isAgentAccessMode(patch.accessMode)) {
      rec.accessMode = patch.accessMode;
    }
    rec.updatedAt = new Date().toISOString();
    await this.#persistRecord(projectId, rec);
    return this.getConversation(projectId, conversationId);
  }

  /** 删除指定对话会话（自动中止运行中回合、回收热会话并移除磁盘记录） */
  async deleteConversation(projectId: string, conversationId: string): Promise<boolean> {
    const project = this.projects.require(projectId);
    const projectMap = await this.#ensureProjectLoaded(projectId);
    if (!projectMap.has(conversationId)) return false;

    this.cancelTurn(conversationId);
    this.#approvals.clearConversationPending(conversationId);
    this.disposeWarmPiSession(conversationId);
    await disposeWarmCodexSession(conversationId).catch(() => undefined);

    projectMap.delete(conversationId);
    const filePath = path.join(project.storagePath, "conversations", `${conversationId}.json`);
    await rm(filePath, { force: true }).catch(() => undefined);
    await cleanupConversationAttachments(project.workspacePath, project.storagePath, conversationId);
    return true;
  }

  /**
   * 压缩当前对话上下文（/compact）：
   * 提炼历史目标、关键结论与已修改文件列表，重置底层 Pi/CLI 外部会话以释放上下文窗口，
   * 并在下一轮自动注入精简交接摘要，保证长对话不失忆且显著降低 Token 消耗。
   */
  async compactConversation(
    projectId: string,
    conversationId: string,
  ): Promise<{
    readonly conversation: ConversationDetail;
    readonly summary: string;
    readonly compactedMessages: number;
  }> {
    if (this.#isRunning(conversationId)) {
      throw new Error("当前会话正在运行中，请等待本轮结束或停止后再执行上下文压缩");
    }
    const rec = await this.#requireRecord(projectId, conversationId);

    const userLines: string[] = [];
    const assistantLines: string[] = [];
    const changedFiles = new Set<string>();
    let messageCount = 0;

    for (const item of rec.items) {
      if (item.type === "userMessage") {
        messageCount += 1;
        const text = item.text.trim().replace(/\s+/gu, " ");
        if (text) userLines.push(text.slice(0, 200));
      } else if (item.type === "assistantMessage") {
        messageCount += 1;
        const text = item.text.trim().replace(/\s+/gu, " ");
        if (text) assistantLines.push(text.slice(0, 240));
        if (item.checkpoint?.files) {
          for (const f of item.checkpoint.files) {
            changedFiles.add(f.path);
          }
        }
      }
    }

    const recentUsers = userLines.slice(-6);
    const recentAssistants = assistantLines.slice(-4);
    const recentFiles = [...changedFiles].slice(-20);

    const summarySections = [
      "### Compacted Conversation Context",
      recentUsers.length > 0
        ? `**Recent User Goals:**\n${recentUsers.map((l) => `- ${l}`).join("\n")}`
        : "",
      recentAssistants.length > 0
        ? `**Recent Key Progress:**\n${recentAssistants.map((l) => `- ${l}`).join("\n")}`
        : "",
      recentFiles.length > 0
        ? `**Files Modified Earlier:**\n${recentFiles.map((p) => `- \`${p}\``).join("\n")}`
        : "",
    ].filter(Boolean);

    const summary = summarySections.join("\n\n");

    // 释放底层常驻热会话与全部外部 CLI 续接 ID，使下一轮携带精简交接摘要从干净上下文起步
    this.disposeWarmPiSession(conversationId);
    await disposeWarmCodexSession(conversationId).catch(() => undefined);
    delete rec.cliResumeIds;
    delete rec.lastExecutedProvider;
    rec.branchEpoch = (rec.branchEpoch ?? 1) + 1;
    rec.pendingCompactionSummary = summary;

    rec.items.push({
      id: randomUUID(),
      type: "assistantMessage",
      text: `> **Context Compacted** (${String(messageCount)} messages summarized; next turn starts with a fresh context window.)\n\n${summary}`,
      modelLabel: "meowa/compact",
      status: "completed",
      timestamp: Date.now(),
      completedAt: Date.now(),
    });
    rec.updatedAt = new Date().toISOString();
    await this.#persistRecord(projectId, rec);

    return {
      conversation: await this.getConversation(projectId, conversationId),
      summary,
      compactedMessages: messageCount,
    };
  }

  /** 中止正在运行中的会话回合（同时清空待发队列） */
  cancelTurn(conversationId: string): boolean {
    this.#queuedPromptsByConversation.delete(conversationId);
    const controller = this.#activeAbortControllers.get(conversationId);
    if (!controller) return false;
    controller.abort();
    return true;
  }

  /**
   * 提交用户提示词并执行流式 Agent 回合（自动路由至内置 Pi BYOK 或四大本地 BYOS CLI 驱动）：
   * - 若当前会话正在运行中：优先尝试通过 Codex `turn/steer` 中途纠偏，否则自动入队等待当前回合结束后无缝续跑；
   * - 支持任意文件与图片附件（添加按钮/粘贴/拖放）安全落盘并随本轮消息透传给模型。
   */
  async submitPrompt(input: {
    readonly projectId: string;
    readonly conversationId: string;
    readonly prompt: string;
    readonly attachments?: readonly UserPromptAttachment[];
    readonly mode?: PromptMode;
    readonly modelOverride?: AgentModelRef;
    readonly reasoningLevel?: AgentReasoningLevel;
  }): Promise<ConversationDetail> {
    const trimmedPrompt = input.prompt.trim();
    const rawAttachments = Array.isArray(input.attachments) ? input.attachments : [];
    const attachments: UserPromptAttachment[] = [];
    let totalBase64Chars = 0;
    for (const att of rawAttachments) {
      if (!att || (att.kind !== "image" && att.kind !== "file")) continue;
      if (typeof att.base64Data !== "string") continue;
      if (att.base64Data.length > MAX_PROMPT_ATTACHMENT_BASE64_CHARS) {
        throw new Error(`附件「${att.name || "file"}」超过单文件 20 MB 大小限制`);
      }
      const classified = classifyPromptAttachment(att.name, att.mimeType);
      // 非视觉栅格图片（例如 SVG）自动归类为通用 file，防止上游视觉接口拒收
      const resolvedKind: "image" | "file" =
        att.kind === "image" && classified.kind === "image" ? "image" : "file";
      if (resolvedKind === "image" && att.base64Data.length === 0) continue;
      if (attachments.length >= MAX_PROMPT_ATTACHMENTS) {
        throw new Error(`单条消息最多附加 ${String(MAX_PROMPT_ATTACHMENTS)} 个文件`);
      }
      totalBase64Chars += att.base64Data.length;
      if (totalBase64Chars > MAX_PROMPT_ATTACHMENTS_TOTAL_BASE64_CHARS) {
        throw new Error("单条消息全部附件总体积超过 36 MB 限制");
      }
      const sizeBytes =
        typeof att.sizeBytes === "number" && Number.isFinite(att.sizeBytes) && att.sizeBytes >= 0
          ? Math.round(att.sizeBytes)
          : estimateBase64ByteSize(att.base64Data);
      attachments.push({
        id: typeof att.id === "string" && att.id.trim() ? att.id : randomUUID(),
        kind: resolvedKind,
        name: classified.name,
        mimeType: classified.mimeType,
        sizeBytes,
        base64Data: att.base64Data,
      });
    }
    if (!trimmedPrompt && attachments.length === 0) {
      throw new Error("提示词内容不能为空");
    }
    const effectiveUserText =
      trimmedPrompt ||
      (attachments.every((att) => att.kind === "image") ? "[图片附件]" : "[文件附件]");

    // 运行中发送消息：支持 Codex 原生 turn/steer 中途纠偏或自动排队续跑，不再直接报错中断体验
    if (this.#activeAbortControllers.has(input.conversationId)) {
      const rec = await this.#requireRecord(input.projectId, input.conversationId);
      if (attachments.length === 0 && trimmedPrompt) {
        const steered = await steerActiveCodexTurn(input.conversationId, trimmedPrompt);
        if (steered) {
          rec.items.push({
            id: randomUUID(),
            type: "userMessage",
            text: trimmedPrompt,
            mode: input.mode ?? rec.accessMode ?? "review",
            timestamp: Date.now(),
          });
          rec.updatedAt = new Date().toISOString();
          await this.#persistRecord(input.projectId, rec).catch(() => undefined);
          this.#publishStatus(input.projectId, rec.id, "running");
          return this.getConversation(input.projectId, rec.id);
        }
      }
      const list = this.#queuedPromptsByConversation.get(input.conversationId) ?? [];
      if (list.length >= 8) {
        throw new Error("当前排队指令已达上限（最多 8 条），请等待当前任务完成或点击停止");
      }
      list.push({
        id: randomUUID(),
        projectId: input.projectId,
        prompt: effectiveUserText,
        ...(attachments.length > 0 ? { attachments } : {}),
        ...(input.mode ? { mode: input.mode } : {}),
        ...(input.modelOverride ? { modelOverride: input.modelOverride } : {}),
        ...(input.reasoningLevel ? { reasoningLevel: input.reasoningLevel } : {}),
        timestamp: Date.now(),
      });
      this.#queuedPromptsByConversation.set(input.conversationId, list);
      this.#publishStatus(input.projectId, rec.id, "running");
      return this.getConversation(input.projectId, rec.id);
    }

    // 首次异步 I/O 前同步登记活跃占位锁，消除并发请求穿透竞态
    const abortController = new AbortController();
    this.#activeAbortControllers.set(input.conversationId, abortController);

    try {
      const project = this.projects.require(input.projectId);
      const rec = await this.#requireRecord(input.projectId, input.conversationId);
      // 未显式传 mode 时严格沿用会话持久化的 accessMode（默认 review），严禁静默提权为 full-access
      const mode: PromptMode = input.mode ?? rec.accessMode ?? "review";
      const trusted = isProjectTrustedToRun(project);

      // 安全守卫：未信任工程严禁执行非 Plan 写操作，严禁自动解锁信任门禁
      if (!trusted && mode !== "plan") {
        throw new Error(
          "安全保护：当前外部或导入工程尚未确认信任（Untrusted Workspace），禁止执行文件修改或命令。请先在界面确认信任该工程，或切换至只读 Plan 模式审阅代码。",
        );
      }

      let selectedModelRef = input.modelOverride ?? rec.model;
      if (!selectedModelRef) {
        const piAvail = await this.models.listAvailableModels();
        const cliModels = trusted ? await this.runtimes.listEnabledModels() : [];
        selectedModelRef =
          piAvail.defaultModel ??
          (cliModels[0] ? { provider: cliModels[0].provider, id: cliModels[0].id } : undefined);
      }

      if (!selectedModelRef) {
        throw new Error("尚未启用可用的模型或本地编程 Agent，请先在设置中完成连接");
      }

      let resolvedCliExecutable: DiscoveredExecutable | undefined;
      if (isAgentRuntimeId(selectedModelRef.provider)) {
        if (!trusted) {
          throw new Error(
            "安全保护：未确认信任的外部工程禁止启动本地 CLI Agent（防自动执行工程内 .claude / .codex 钩子配置）；请先确认信任该工程，或使用内置模型在只读 Plan 模式下审阅。",
          );
        }
        // 单次解析并复用可执行文件句柄，消除每轮重复两次 PATH/注册表探测
        resolvedCliExecutable = await this.runtimes.requireReadyExecutable(
          selectedModelRef.provider,
        );
      } else {
        const modelRuntime = await this.models.getRuntime();
        if (!modelRuntime.getModel(selectedModelRef.provider, selectedModelRef.id)) {
          throw new Error(`未找到所选模型: ${selectedModelRef.provider}/${selectedModelRef.id}`);
        }
      }

      // 在压入本轮占位消息前提取历史条目，用于需要跨运行时切换或外部 CLI 线程过期时生成确定性 <conversation-handoff>
      const priorItemsSnapshot = [...rec.items];
      const previousProvider = rec.lastExecutedProvider;
      const previousMode = rec.lastMode;
      const restoreNoticeSeq = rec.pendingRestoreNoticeCommitSeq;
      rec.pendingRestoreNoticeCommitSeq = undefined;
      rec.lastMode = mode;
      if (isAgentAccessMode(mode)) {
        rec.accessMode = mode;
      }
      rec.model = selectedModelRef;
      if (input.reasoningLevel) {
        rec.reasoningLevel = input.reasoningLevel;
      }

      if (rec.items.length === 0 && rec.title === "New Conversation") {
        rec.title = effectiveUserText.slice(0, 36);
      }

      const nowTs = Date.now();
      const userItem: ThreadItem = {
        id: randomUUID(),
        type: "userMessage",
        text: effectiveUserText,
        mode,
        ...(attachments.length > 0
          ? {
              attachments: attachments.map((att) => ({
                id: att.id,
                kind: att.kind,
                name: att.name,
                mimeType: att.mimeType,
                ...(att.sizeBytes !== undefined ? { sizeBytes: att.sizeBytes } : {}),
                // 仅图片且体积适中时内联缩略预览，避免会话 JSON 体积爆炸
                ...(att.kind === "image" && att.base64Data.length <= 2 * 1024 * 1024
                  ? { previewDataUrl: `data:${att.mimeType};base64,${att.base64Data}` }
                  : {}),
              })),
            }
          : {}),
        timestamp: nowTs,
      };
      const assistantItemId = randomUUID();
      let assistantText = "";
      let assistantThinking = "";

      const assistantPlaceholder: ThreadItem = {
        id: assistantItemId,
        type: "assistantMessage",
        text: "",
        modelLabel: `${selectedModelRef.provider}/${selectedModelRef.id}`,
        status: "streaming",
        timestamp: nowTs + 1,
      };

      rec.items.push(userItem, assistantPlaceholder);
      rec.updatedAt = new Date().toISOString();
      await this.#persistRecord(project.id, rec);

      this.#publishStatus(project.id, rec.id, "running");

      // 流式输出复读机实时熔断守卫（仅挂载于可见文本与推理流，绝不挂在工具参数上！）
      const textStreamWatch = new RunawayStreamWatch();
      const thinkingStreamWatch = new RunawayStreamWatch();
      let degeneratedByLoop = false;

      const triggerRunawaySanitization = () => {
        if (degeneratedByLoop) return;
        degeneratedByLoop = true;
        assistantText = DEGENERATE_STREAM_PLACEHOLDER;
        this.#patchAssistantItem(rec, assistantItemId, {
          text: DEGENERATE_STREAM_PLACEHOLDER,
          status: "error",
          errorMessage: "Stream aborted due to runaway repetition loop.",
        });
        abortController.abort();
      };

      // 若用户在输入框中通过跨项目「资产库」插入了 @cloud-asset:<cloudProjectId>/<elementId> 引用，
      // 在发给模型的本轮用户提示词后附加精确检索/物化坐标（不改动静态系统提示词，100% 保持 KV Cache 恒定）
      const cloudAssetMentions = [
        ...effectiveUserText.matchAll(/@cloud-asset:([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_-]+)/gu),
      ];
      // 若此前执行过 /compact 上下文压缩，在下一轮首条用户提示词前一次性注入精简交接摘要
      const compactionPrefix = rec.pendingCompactionSummary
        ? `<conversation-compaction>\n${rec.pendingCompactionSummary}\n</conversation-compaction>\n\n`
        : "";
      if (rec.pendingCompactionSummary) {
        delete rec.pendingCompactionSummary;
      }

      const promptWithCloudAssetHints =
        cloudAssetMentions.length > 0
          ? `${compactionPrefix}${effectiveUserText}\n\n<referenced-cloud-assets>\n${cloudAssetMentions
              .map(
                (m) =>
                  `- cloudProjectId="${m[1]}", elementId="${m[2]}" (call meowa_import_cloud_assets_to_game to materialize directly into workspace assets/)`,
              )
              .join("\n")}\n</referenced-cloud-assets>`
          : `${compactionPrefix}${effectiveUserText}`;

      const snapshotBeforeStart = await this.getConversation(project.id, rec.id);

      // 延迟到微任务队列启动回合执行，确保 HTTP 响应先拿到新 assistantItemId，彻底消除首包 SSE 竞态丢字
      queueMicrotask(() => {
        void this.#executeUnifiedTurn({
          project,
          rec,
          assistantItemId,
          rawPrompt: promptWithCloudAssetHints,
          ...(attachments.length > 0 ? { attachments } : {}),
          ...(resolvedCliExecutable ? { cliExecutable: resolvedCliExecutable } : {}),
          priorItemsSnapshot,
          previousProvider,
          previousMode,
          restoreNoticeSeq,
          mode,
          selectedModelRef,
          abortController,
          didDegenerate: () => degeneratedByLoop,
          onTextDelta: (delta) => {
            if (degeneratedByLoop) return;
            if (textStreamWatch.feed(delta)) {
              triggerRunawaySanitization();
              return;
            }
            assistantText += delta;
            this.#patchAssistantItem(rec, assistantItemId, {
              text: assistantText,
              ...(assistantThinking ? { thinking: assistantThinking } : {}),
            });
            this.eventBus.publish({
              type: "conversation.delta",
              projectId: project.id,
              conversationId: rec.id,
              itemId: assistantItemId,
              deltaKind: "text",
              delta,
              timestamp: Date.now(),
            });
          },
          onThinkingDelta: (delta) => {
            if (degeneratedByLoop) return;
            if (thinkingStreamWatch.feed(delta)) {
              triggerRunawaySanitization();
              return;
            }
            assistantThinking += delta;
            this.#patchAssistantItem(rec, assistantItemId, {
              text: assistantText,
              thinking: assistantThinking,
            });
            this.eventBus.publish({
              type: "conversation.delta",
              projectId: project.id,
              conversationId: rec.id,
              itemId: assistantItemId,
              deltaKind: "thinking",
              delta,
              timestamp: Date.now(),
            });
          },
        });
      });

      return snapshotBeforeStart;
    } catch (err) {
      this.#activeAbortControllers.delete(input.conversationId);
      throw err;
    }
  }

  /** 将指定回合的 Checkpoint 标记为已撤回状态并登记下一轮单次恢复提醒 */
  async markTurnCheckpointUndone(
    projectId: string,
    conversationId: string,
    afterCommitId: string,
  ): Promise<void> {
    this.disposeWarmPiSession(conversationId);
    const rec = await this.#requireRecord(projectId, conversationId);
    rec.items = rec.items.map((item) => {
      if (item.type === "assistantMessage" && item.checkpoint?.afterCommitId === afterCommitId) {
        return {
          ...item,
          checkpoint: {
            ...item.checkpoint,
            undone: true,
          },
        };
      }
      return item;
    });
    rec.cliResumeIds = {};
    rec.branchEpoch = (rec.branchEpoch ?? 1) + 1;
    rec.pendingRestoreNoticeCommitSeq = 0;
    rec.updatedAt = new Date().toISOString();
    await this.#persistRecord(projectId, rec);
    this.#publishStatus(
      projectId,
      conversationId,
      this.#isRunning(conversationId) ? "running" : "idle",
    );
  }

  /**
   * 在四步 Undo Saga 的 session_rewound 阶段同步协调会话上下文（不粗暴删除整段历史导致失忆！）：
   * 1. 立即销毁可能持旧状态的 15 分钟热驻留 Pi 会话；
   * 2. 清空远端托管上下文的外部 CLI resume 令牌并递增 branchEpoch；
   * 3. 登记单次 <workspace-restore-notice commitSeq=...>，在下一轮用户消息层明确提醒模型重读当前磁盘文件！
   */
  async rewindConversationSessionToRevision(params: {
    readonly projectId: string;
    readonly conversationId: string;
    readonly targetCommitSeq: number;
  }): Promise<void> {
    this.disposeWarmPiSession(params.conversationId);
    const map = await this.#ensureProjectLoaded(params.projectId);
    const rec = map.get(params.conversationId);
    if (!rec) return;

    rec.cliResumeIds = {};
    rec.branchEpoch = (rec.branchEpoch ?? 1) + 1;
    rec.pendingRestoreNoticeCommitSeq = params.targetCommitSeq;
    // 同步将所有严格高于回退目标父修订号（targetCommitSeq）的助手回合快照标记为已撤回，保留目标父版本本身
    rec.items = rec.items.map((item) => {
      if (
        item.type === "assistantMessage" &&
        item.checkpoint?.projectCommitSeq !== undefined &&
        item.checkpoint.projectCommitSeq > params.targetCommitSeq
      ) {
        return {
          ...item,
          checkpoint: {
            ...item.checkpoint,
            undone: true,
          },
        };
      }
      return item;
    });
    rec.updatedAt = new Date().toISOString();
    await this.#persistRecord(params.projectId, rec);
    this.#publishStatus(
      params.projectId,
      params.conversationId,
      this.#isRunning(params.conversationId) ? "running" : "idle",
    );
  }

  async #executeUnifiedTurn(params: {
    readonly project: ProjectState;
    readonly rec: StoredConversationRecord;
    readonly assistantItemId: string;
    readonly rawPrompt: string;
    readonly attachments?: readonly UserPromptAttachment[];
    readonly cliExecutable?: DiscoveredExecutable;
    readonly priorItemsSnapshot: readonly ThreadItem[];
    readonly previousProvider?: string;
    readonly previousMode?: PromptMode;
    readonly restoreNoticeSeq?: number;
    readonly mode: PromptMode;
    readonly selectedModelRef: AgentModelRef;
    readonly abortController: AbortController;
    readonly didDegenerate: () => boolean;
    readonly onTextDelta: (delta: string) => void;
    readonly onThinkingDelta: (delta: string) => void;
  }): Promise<void> {
    const { project, rec, assistantItemId, mode, selectedModelRef, abortController } = params;
    logDaemonInfo(
      "turn",
      `start project=${project.id} conv=${rec.id} model=${selectedModelRef.provider}/${selectedModelRef.id} mode=${mode}`,
    );

    const trusted = isProjectTrustedToRun(project);
    const shouldCaptureCheckpoint = trusted && mode !== "plan";
    let beforeCommitId: string | undefined;
    let agentStarted = false;
    let turnUsage: TurnCacheTelemetry | undefined;

    const finalizeCheckpointIfChanged = async () => {
      if (!beforeCommitId || !agentStarted) return undefined;
      try {
        // 回合后快照同样受预算上限保护，防止单轮生成大体积构建产物导致收尾阻塞，并后台回收历史快照
        const afterCommitId = await this.checkpoints.createTurnSnapshotIfWithinBudget(
          project.storagePath,
          project.workspacePath,
        );
        if (!afterCommitId) return undefined;
        const changedFiles = await this.checkpoints.diffSnapshots(
          project.storagePath,
          beforeCommitId,
          afterCommitId,
        );
        void this.checkpoints.pruneOldSnapshots(project.storagePath, 20).catch(() => undefined);
        if (changedFiles.length === 0) return undefined;
        this.eventBus.publish({
          type: "workspace.changed",
          projectId: project.id,
          reason: "agent-turn",
          paths: changedFiles.map((f) => f.path),
          timestamp: Date.now(),
        });
        return {
          beforeCommitId,
          afterCommitId,
          undone: false,
          files: changedFiles,
        };
      } catch {
        return undefined;
      }
    };

    try {
      // 在任意外网模型/CLI 回合启动前按需刷新自动系统代理（支持 AbortSignal 立即中断）
      if (this.#beforeNetworkTurn) {
        await raceWithAbort(
          this.#beforeNetworkTurn().catch(() => undefined),
          abortController.signal,
        );
      }
      abortController.signal.throwIfAborted();

      // 交互式对话采用预算感知轻量快照：中小型工程保留一键撤回卡片，大型外部仓库毫秒级跳过全盘拷贝直达 Agent
      if (shouldCaptureCheckpoint) {
        beforeCommitId =
          (await this.checkpoints.createTurnSnapshotIfWithinBudget(
            project.storagePath,
            project.workspacePath,
            { signal: abortController.signal },
          )) ?? undefined;
        abortController.signal.throwIfAborted();
      }

      // 对齐 Codex / Claude Code / Antigravity 交互式体验：直接在真实项目工作区运行，零工程外全量目录拷贝开销
      const executionProject: ProjectState = project;

      const currentProviderId = isAgentRuntimeId(selectedModelRef.provider)
        ? selectedModelRef.provider
        : "pi-sdk";
      const switchedRuntime =
        Boolean(params.previousProvider) && params.previousProvider !== currentProviderId;
      const crossRuntimeHandoff = switchedRuntime
        ? buildDeterministicConversationHandoff(params.priorItemsSnapshot)
        : null;
      abortController.signal.throwIfAborted();

      // 若本轮附带文件或图片，先安全落盘至受控目录并附加 <attached-files> 索引/小文本正文（不改动静态系统提示词）
      let promptWithAttachments = params.rawPrompt;
      let materializedAttachmentPaths: ReadonlyMap<string, string> | undefined;
      if (params.attachments && params.attachments.length > 0) {
        const materialized = await materializePromptAttachments({
          attachments: params.attachments,
          workspacePath: executionProject.workspacePath,
          storagePath: project.storagePath,
          conversationId: rec.id,
          trusted,
        });
        const attachedBlock = formatAttachedFilesPromptBlock(materialized);
        if (attachedBlock) {
          promptWithAttachments = `${promptWithAttachments}\n\n${attachedBlock}`;
        }
        materializedAttachmentPaths = new Map(
          materialized.map((entry) => [entry.id, entry.absolutePath]),
        );
      }
      abortController.signal.throwIfAborted();

      // 仅在真正必要（Plan 模式、Undo 回滚提醒、跨运行时交接）时追加极简信封，常规对话零额外提示词包装
      const envelopedUserPrompt = wrapUserPromptWithTurnEnvelope({
        rawUserPrompt: promptWithAttachments,
        mode,
        previousMode: params.previousMode,
        restoreNoticeCommitSeq: params.restoreNoticeSeq,
        crossRuntimeHandoff,
      });

      this.#deferredMainPreviewByProject.delete(project.id);
      // 仅在「请求审查」模式下创建回合审批处理器，完全访问模式免审批直通
      const approvalHandler =
        mode === "review"
          ? this.#approvals.createTurnHandler({
              projectId: project.id,
              conversationId: rec.id,
              signal: abortController.signal,
            })
          : undefined;

      agentStarted = true;
      const expiredResumeHandoff =
        params.priorItemsSnapshot.length > 0
          ? buildDeterministicConversationHandoff(params.priorItemsSnapshot) ?? undefined
          : undefined;
      if (isAgentRuntimeId(selectedModelRef.provider)) {
        turnUsage = await this.#runViaNativeCli({
          runtimeId: selectedModelRef.provider,
          executable: params.cliExecutable,
          modelId: selectedModelRef.id,
          project: executionProject,
          authProject: project,
          cwdOverride: executionProject.workspacePath,
          rec,
          prompt: envelopedUserPrompt,
          ...(params.attachments ? { attachments: params.attachments } : {}),
          ...(materializedAttachmentPaths
            ? { attachmentsMaterialized: true, materializedAttachmentPaths }
            : {}),
          ...(expiredResumeHandoff ? { expiredResumeHandoff } : {}),
          mode,
          approvalHandler,
          abortController,
          onTextDelta: params.onTextDelta,
          onThinkingDelta: params.onThinkingDelta,
        });
      } else {
        turnUsage = await this.#runViaPiSdk({
          selectedModelRef,
          project: executionProject,
          mainProject: project,
          rec,
          prompt: envelopedUserPrompt,
          ...(params.attachments ? { attachments: params.attachments } : {}),
          mode,
          approvalHandler,
          abortController,
          onTextDelta: params.onTextDelta,
          onThinkingDelta: params.onThinkingDelta,
        });
      }

      rec.lastExecutedProvider = currentProviderId;
      const deferredPreviewReq = this.#deferredMainPreviewByProject.get(project.id);
      this.#deferredMainPreviewByProject.delete(project.id);

      // 若存在延迟主预览请求且当前回合正常完成，同步启动或热刷新 Godot 主预览
      if (
        deferredPreviewReq &&
        !abortController.signal.aborted &&
        !params.didDegenerate() &&
        this.#godotPreviews &&
        existsSync(path.join(project.workspacePath, "project.godot"))
      ) {
        const currentGodotStatus = await this.#godotPreviews.getStatus(project.id).catch(() => null);
        if (currentGodotStatus?.godotBinaryAvailable) {
          await this.#godotPreviews
            .startPreview({
              projectId: project.id,
              workspaceRoot: project.workspacePath,
              ...(deferredPreviewReq.projectRoot
                ? { projectRoot: deferredPreviewReq.projectRoot }
                : {}),
              ...(deferredPreviewReq.scenePath
                ? { scenePath: deferredPreviewReq.scenePath }
                : {}),
              ...(deferredPreviewReq.detached !== undefined
                ? { detached: deferredPreviewReq.detached }
                : currentGodotStatus.previewMode
                  ? { mode: currentGodotStatus.previewMode }
                  : {}),
            })
            .catch(() => undefined);
        }
      }

      const checkpoint = await finalizeCheckpointIfChanged();
      // 大型仓库跳过全量快照时，回合正常结束后主动通知前端刷新文件树与工作台视图
      if (
        !checkpoint &&
        !beforeCommitId &&
        mode !== "plan" &&
        !abortController.signal.aborted &&
        !params.didDegenerate()
      ) {
        this.eventBus.publish({
          type: "workspace.changed",
          projectId: project.id,
          reason: "agent-turn",
          paths: [],
          timestamp: Date.now(),
        });
      }

      if (params.didDegenerate()) {
        this.#patchAssistantItem(rec, assistantItemId, {
          text: DEGENERATE_STREAM_PLACEHOLDER,
          status: "error",
          errorMessage: "Stream aborted due to runaway repetition loop.",
          completedAt: Date.now(),
          ...(checkpoint ? { checkpoint } : {}),
          ...(turnUsage ? { usageTelemetry: turnUsage } : {}),
        });
      } else {
        this.#patchAssistantItem(rec, assistantItemId, {
          status: abortController.signal.aborted ? "cancelled" : "completed",
          completedAt: Date.now(),
          ...(checkpoint ? { checkpoint } : {}),
          ...(turnUsage ? { usageTelemetry: turnUsage } : {}),
        });
      }
    } catch (err) {
      const checkpoint = await finalizeCheckpointIfChanged();
      const cancelled = abortController.signal.aborted && !params.didDegenerate();
      const message = err instanceof Error ? err.message : String(err);
      if (!cancelled) {
        logDaemonError(
          "turn",
          `failed project=${project.id} conv=${rec.id} model=${selectedModelRef.provider}/${selectedModelRef.id}`,
          err,
        );
      } else {
        logDaemonInfo("turn", `cancelled project=${project.id} conv=${rec.id}`);
      }
      this.#patchAssistantItem(rec, assistantItemId, {
        ...(params.didDegenerate() ? { text: DEGENERATE_STREAM_PLACEHOLDER } : {}),
        status: cancelled ? "cancelled" : "error",
        completedAt: Date.now(),
        ...(cancelled ? {} : { errorMessage: message }),
        ...(checkpoint ? { checkpoint } : {}),
      });
    } finally {
      this.#approvals.clearConversationPending(rec.id);
      this.#activeAbortControllers.delete(rec.id);
      rec.updatedAt = new Date().toISOString();
      await this.#persistRecord(project.id, rec).catch((persistErr) => {
        logDaemonError("turn", `persistRecord failed conv=${rec.id}`, persistErr);
      });
      await this.projects.touch(project.id).catch(() => undefined);
      this.#publishStatus(project.id, rec.id, "idle");

      // 若本轮正常结束且存在排队指令，自动取出下一条无缝接续执行
      if (!abortController.signal.aborted && !params.didDegenerate()) {
        const queue = this.#queuedPromptsByConversation.get(rec.id);
        const nextQueued = queue?.shift();
        if (queue && queue.length === 0) {
          this.#queuedPromptsByConversation.delete(rec.id);
        }
        if (nextQueued) {
          queueMicrotask(() => {
            void this.submitPrompt({
              projectId: nextQueued.projectId,
              conversationId: rec.id,
              prompt: nextQueued.prompt,
              ...(nextQueued.attachments ? { attachments: nextQueued.attachments } : {}),
              ...(nextQueued.mode ? { mode: nextQueued.mode } : {}),
              ...(nextQueued.modelOverride ? { modelOverride: nextQueued.modelOverride } : {}),
              ...(nextQueued.reasoningLevel ? { reasoningLevel: nextQueued.reasoningLevel } : {}),
            }).catch((qErr) => {
              logDaemonError("turn-queue", `failed to dispatch queued prompt conv=${rec.id}`, qErr);
            });
          });
        }
      }
    }
  }

  async #runViaNativeCli(params: {
    readonly runtimeId: AgentRuntimeId;
    readonly executable?: DiscoveredExecutable;
    readonly modelId: string;
    readonly project: ProjectState;
    readonly authProject: ProjectState;
    readonly cwdOverride?: string;
    readonly envOverrides?: Readonly<Record<string, string>>;
    readonly rec: StoredConversationRecord;
    readonly prompt: string;
    readonly attachments?: readonly UserPromptAttachment[];
    readonly attachmentsMaterialized?: boolean;
    readonly materializedAttachmentPaths?: ReadonlyMap<string, string>;
    readonly expiredResumeHandoff?: string;
    readonly mode: PromptMode;
    readonly approvalHandler?: TurnApprovalHandler;
    readonly abortController: AbortController;
    readonly onTextDelta: (delta: string) => void;
    readonly onThinkingDelta: (delta: string) => void;
  }): Promise<TurnCacheTelemetry | undefined> {
    const executable =
      params.executable ?? (await this.runtimes.requireReadyExecutable(params.runtimeId));
    const trusted = isProjectTrustedToRun(params.authProject);
    const dynamicTools =
      params.runtimeId === "codex-cli"
        ? await this.mcpHub.collectDynamicToolsForCli({
            project: params.project,
            trusted,
            mode: params.mode,
          })
        : undefined;

    const emitToolStart = (toolCallId: string, toolName: string, inputSummary: string) => {
      const existing = params.rec.items.find(
        (item) => item.type === "toolCall" && item.toolCallId === toolCallId,
      );
      if (!existing) {
        params.rec.items.push({
          id: `${toolCallId}-item`,
          type: "toolCall",
          toolCallId,
          toolName,
          status: "running",
          inputSummary,
          timestamp: Date.now(),
        });
      }
      this.eventBus.publish({
        type: "conversation.tool",
        projectId: params.authProject.id,
        conversationId: params.rec.id,
        phase: "start",
        toolCallId,
        toolName,
        inputSummary,
        timestamp: Date.now(),
      });
    };

    const emitToolDelta = (toolCallId: string, delta: string) => {
      if (!delta) return;
      params.rec.items = params.rec.items.map((item) => {
        if (item.type === "toolCall" && item.toolCallId === toolCallId) {
          const nextOut = `${item.outputPreview ?? ""}${delta}`.slice(-12_000);
          return { ...item, outputPreview: nextOut };
        }
        return item;
      });
      this.eventBus.publish({
        type: "conversation.tool",
        projectId: params.authProject.id,
        conversationId: params.rec.id,
        phase: "delta",
        toolCallId,
        outputDelta: delta,
        timestamp: Date.now(),
      });
    };

    const emitToolEnd = (toolCallId: string, isError: boolean, preview?: string) => {
      let finalPreview = preview;
      params.rec.items = params.rec.items.map((item) => {
        if (item.type === "toolCall" && item.toolCallId === toolCallId) {
          finalPreview = preview ?? item.outputPreview;
          return {
            ...item,
            status: isError ? "error" : "completed",
            ...(finalPreview ? { outputPreview: finalPreview } : {}),
          };
        }
        return item;
      });
      this.eventBus.publish({
        type: "conversation.tool",
        projectId: params.authProject.id,
        conversationId: params.rec.id,
        phase: "end",
        toolCallId,
        isError,
        ...(finalPreview ? { outputPreview: finalPreview } : {}),
        timestamp: Date.now(),
      });
    };

    const lease = this.mcpHub.openCliSessionLease({
      project: params.project,
      mode: params.mode,
      signal: params.abortController.signal,
      onRequestApproval: params.approvalHandler,
      onToolStart: (callId, toolName, args) => {
        emitToolStart(callId, `mcp:${toolName}`, summarizeToolArgs(args));
      },
      onToolEnd: (callId, _toolName, isError, preview) => {
        emitToolEnd(callId, isError, preview);
      },
    });

    try {
      const mcpEndpoint = `${this.#daemonLoopbackOrigin}/mcp/session/${encodeURIComponent(lease.sessionId)}`;
      const resumeId = params.rec.cliResumeIds?.[params.runtimeId];

      // 剔除会覆盖用户本机 ~/.codex 或 ~/.claude 登录凭证的隔离目录变量，仅保留安全的缓存/临时目录变量
      const safeEnvOverrides: Record<string, string> = {};
      for (const [k, v] of Object.entries(params.envOverrides ?? {})) {
        if (k === "CODEX_HOME" || k === "CLAUDE_CONFIG_DIR") continue;
        safeEnvOverrides[k] = v;
      }

      // 外部 CLI（Codex / Claude Code / ACP / OpenCode）零额外 developerInstructions 注入，
      // 完全保留 CLI 原生提示词与用户项目自带的 AGENTS.md / CLAUDE.md
      const result = await runNativeCliTurn({
        runtimeId: params.runtimeId,
        executable,
        project: params.project,
        conversationId: params.rec.id,
        cwdOverride: params.cwdOverride,
        envOverrides: safeEnvOverrides,
        prompt: params.prompt,
        ...(params.attachments ? { attachments: params.attachments } : {}),
        ...(params.attachmentsMaterialized ? { attachmentsMaterialized: true } : {}),
        ...(params.materializedAttachmentPaths
          ? { materializedAttachmentPaths: params.materializedAttachmentPaths }
          : {}),
        ...(params.expiredResumeHandoff ? { expiredResumeHandoff: params.expiredResumeHandoff } : {}),
        reasoningLevel: params.rec.reasoningLevel,
        mode: params.mode,
        modelId: params.modelId,
        resumeSessionId: resumeId,
        mcpHttpEndpoint: mcpEndpoint,
        mcpSessionToken: lease.token,
        ...(dynamicTools ? { dynamicTools } : {}),
        ...(params.approvalHandler ? { requestApproval: params.approvalHandler } : {}),
        markCliPreApprovedTool: lease.markPreApprovedTool,
        signal: params.abortController.signal,
        onTextDelta: params.onTextDelta,
        onThinkingDelta: params.onThinkingDelta,
        onToolStart: emitToolStart,
        onToolOutputDelta: emitToolDelta,
        onToolEnd: emitToolEnd,
        onStderrLine: (rtId, line) => {
          logDaemonWarn(`cli:${rtId}`, line);
        },
      });

      if (result.externalSessionId) {
        params.rec.cliResumeIds = {
          ...(params.rec.cliResumeIds ?? {}),
          [params.runtimeId]: result.externalSessionId,
        };
      }
      if (result.usage) {
        return buildTurnCacheTelemetry(result.usage);
      }
      return undefined;
    } finally {
      lease.close();
    }
  }

  async #acquireOrCreateWarmPiSession(params: {
    readonly selectedModelRef: AgentModelRef;
    readonly project: ProjectState;
    readonly authProject: ProjectState;
    readonly rec: StoredConversationRecord;
    readonly mode: PromptMode;
    readonly candidateRunId?: string;
    readonly approvalHandler?: TurnApprovalHandler;
  }): Promise<WarmPiSessionEntry> {
    const trusted = isProjectTrustedToRun(params.authProject);
    const modelKey = `${params.selectedModelRef.provider}/${params.selectedModelRef.id}`;
    const targetThinkingLevel = clampToPiThinkingLevel(params.rec.reasoningLevel);
    const existing = this.#warmPiSessions.get(params.rec.id);

    if (
      existing &&
      existing.trusted === trusted &&
      existing.modelKey === modelKey &&
      existing.cwd === params.project.workspacePath
    ) {
      if (existing.idleTimer) {
        clearTimeout(existing.idleTimer);
        existing.idleTimer = null;
      }
      existing.currentMode = params.mode;
      existing.currentCandidateRunId = params.candidateRunId;
      existing.currentApprovalHandler = params.approvalHandler;
      existing.loopBreaker = new RepeatToolLoopBreaker();
      // 同步最新思考强度到热驻留 Pi 会话，确保用户切换档位立即生效
      existing.session.setThinkingLevel(targetThinkingLevel);
      return existing;
    }

    if (existing) {
      this.disposeWarmPiSession(params.rec.id);
    }

    const modelRuntime = await this.models.getRuntime();
    const runtimeModel = modelRuntime.getModel(
      params.selectedModelRef.provider,
      params.selectedModelRef.id,
    );
    if (!runtimeModel) {
      throw new Error(`模型不可用: ${modelKey}`);
    }

    const sessionDir = path.join(params.authProject.storagePath, "pi-sessions", params.rec.id);
    await mkdir(sessionDir, { recursive: true });
    const sessionManager = SessionManager.open(path.join(sessionDir, "session.jsonl"));

    // 信任状态是会话级常量：未信任工程强制设置 projectTrusted: false 并阻断扩展自发现！
    const sessionSettings = trusted
      ? SettingsManager.inMemory(
          SettingsManager.create(params.authProject.workspacePath, this.#piAgentDir).getGlobalSettings(),
          { projectTrusted: true },
        )
      : SettingsManager.inMemory({}, { projectTrusted: false });

    let liveEntryRef: WarmPiSessionEntry | null = null;
    const { tools: hubTools, readOnlyToolNames } = await this.mcpHub.collectSessionStableTools({
      project: params.project,
      trusted,
      getDynamicMode: () => liveEntryRef?.currentMode ?? params.mode,
    });

    // 系统提示词极致精简且严格字节恒定（仅单行工作区坐标，不含动态 revision/模式/大段 SKILL 文档）
    const appendPrompts = [`Workspace: ${params.authProject.workspacePath}`];

    // 注册内置 Pi 扩展拦截器：双层阻断 Plan/未信任非只读调用、请求审查人工审批、重复调用循环熔断、工具超长输出 Spill 与空白截图像素方差预检
    const harnessGuardExtension: ExtensionFactory = (pi) => {
      pi.on("tool_call", async (event) => {
        const activeMode = liveEntryRef?.currentMode ?? params.mode;
        const guard = this.evaluatePiToolCallGuard({
          mode: activeMode,
          trusted,
          toolName: event.toolName,
          args: event.input,
          readOnlyToolNames,
          loopBreaker: liveEntryRef?.loopBreaker,
        });
        if (guard.block) {
          return guard;
        }
        // 请求审查模式：对非只读工具（含经渐进桥 tool_call 间接调用的变更工具）发起人工确认
        if (activeMode === "review") {
          const mutatingTarget = findMutatingToolTarget(
            event.toolName,
            event.input,
            readOnlyToolNames,
          );
          if (mutatingTarget) {
            const handler = liveEntryRef?.currentApprovalHandler ?? params.approvalHandler;
            if (!handler) {
              return {
                block: true,
                reason: `USER_REVIEW_DENIED: No approval handler for tool "${mutatingTarget.toolName}".`,
              };
            }
            const decision = await handler({
              kind: classifyApprovalKindByToolName(mutatingTarget.toolName),
              title: mutatingTarget.toolName,
              detail: formatApprovalDetailFromArgs(mutatingTarget.toolName, mutatingTarget.args),
              toolName: mutatingTarget.toolName,
            });
            if (decision === "deny") {
              return {
                block: true,
                reason: `USER_REVIEW_DENIED: User declined tool "${mutatingTarget.toolName}" in Request Review mode.`,
              };
            }
          }
        }
        return {};
      });

      pi.on("tool_result", async (event) => {
        let modified = false;
        const nextContent = [...event.content];

        for (let i = 0; i < nextContent.length; i += 1) {
          const part = nextContent[i]!;
          if (part.type === "text") {
            const spilled = await this.#spillManager.maybeSpillToolOutput({
              projectStoragePath: params.authProject.storagePath,
              toolName: event.toolName,
              outputText: part.text,
            });
            if (spilled.spilled) {
              nextContent[i] = { type: "text", text: spilled.projectedText };
              modified = true;
            }
          } else if (part.type === "image" && part.mimeType === "image/png" && part.data) {
            try {
              const analysis = await analyzePngBlankFrame(Buffer.from(part.data, "base64"));
              if (analysis.likelyBlank) {
                nextContent.push({
                  type: "text",
                  text: `[BLANK FRAME WARNING: likelyBlank=true, opaqueRatio=${String(analysis.opaqueRatio)}, luminanceVariance=${String(analysis.luminanceVariance)}. Verify camera bounds, scene visibility, or wait for WebGL shader readiness.]`,
                });
                modified = true;
              }
            } catch {
              // 非标准 PNG 跳过预检
            }
          }
        }

        return modified ? { content: nextContent } : undefined;
      });
    };

    const resourceLoader = new DefaultResourceLoader({
      cwd: params.project.workspacePath,
      agentDir: this.#piAgentDir,
      settingsManager: sessionSettings,
      extensionFactories: [harnessGuardExtension],
      ...(!trusted
        ? {
            noExtensions: true,
            noSkills: true,
            noPromptTemplates: true,
            noThemes: true,
          }
        : {}),
      appendSystemPrompt: appendPrompts,
      agentsFilesOverride: ({ agentsFiles }) => ({
        agentsFiles: trusted
          ? agentsFiles.filter((file) => {
              const resolved = path.resolve(file.path);
              const wsRoot = path.resolve(params.project.workspacePath);
              return resolved === wsRoot || resolved.startsWith(`${wsRoot}${path.sep}`);
            })
          : [],
      }),
    });
    await resourceLoader.reload();

    const baseToolNames = trusted
      ? ["read", "write", "edit", "bash"]
      : ["read", "grep", "find", "ls"];
    const allowedToolNames = [...baseToolNames, ...hubTools.map((t) => t.name)];

    const baseBashDef = trusted
      ? (createBashToolDefinition(params.project.workspacePath, {
          spawnHook: (ctx) => ({
            ...ctx,
            env: sanitizeChildProcessEnv(ctx.env),
          }),
        }) as ToolDefinition)
      : null;

    const wrappedBashDef: ToolDefinition | null = baseBashDef
      ? {
          ...baseBashDef,
          execute: async (...execArgs: Parameters<ToolDefinition["execute"]>) => {
            if ((liveEntryRef?.currentMode ?? params.mode) === "plan") {
              throw new Error("PLAN_MODE_READ_ONLY: Shell tool bash is strictly disabled in Plan mode.");
            }
            const activeRunId = liveEntryRef?.currentCandidateRunId;
            if (activeRunId && this.#turnOrchestrator) {
              await this.#turnOrchestrator.promoteTurnCandidateToFullTree(activeRunId);
            }
            return baseBashDef.execute(...execArgs);
          },
        }
      : null;

    const customTools: ToolDefinition[] = [
      ...(wrappedBashDef ? [wrappedBashDef] : []),
      ...hubTools,
    ];

    const { session } = await createAgentSession({
      cwd: params.project.workspacePath,
      agentDir: this.#piAgentDir,
      tools: allowedToolNames,
      customTools,
      model: runtimeModel,
      thinkingLevel: targetThinkingLevel,
      modelRuntime,
      resourceLoader,
      sessionManager,
      settingsManager: sessionSettings,
    });

    const createdEntry: WarmPiSessionEntry = {
      conversationId: params.rec.id,
      projectId: params.authProject.id,
      trusted,
      modelKey,
      cwd: params.project.workspacePath,
      session,
      readOnlyToolNames,
      currentMode: params.mode,
      currentCandidateRunId: params.candidateRunId,
      currentApprovalHandler: params.approvalHandler,
      loopBreaker: new RepeatToolLoopBreaker(),
      idleTimer: null,
    };
    liveEntryRef = createdEntry;
    this.#warmPiSessions.set(params.rec.id, createdEntry);
    return createdEntry;
  }

  #scheduleWarmSessionExpiry(entry: WarmPiSessionEntry): void {
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer);
    }
    const timer = setTimeout(() => {
      this.disposeWarmPiSession(entry.conversationId);
    }, this.#warmIdleTtlMs);
    timer.unref?.();
    entry.idleTimer = timer;
  }

  async #runViaPiSdk(params: {
    readonly selectedModelRef: AgentModelRef;
    readonly project: ProjectState;
    readonly mainProject?: ProjectState;
    readonly candidateRunId?: string;
    readonly rec: StoredConversationRecord;
    readonly prompt: string;
    readonly attachments?: readonly UserPromptAttachment[];
    readonly mode: PromptMode;
    readonly approvalHandler?: TurnApprovalHandler;
    readonly abortController: AbortController;
    readonly onTextDelta: (delta: string) => void;
    readonly onThinkingDelta: (delta: string) => void;
  }): Promise<TurnCacheTelemetry | undefined> {
    const authProject = params.mainProject ?? params.project;
    const entry = await this.#acquireOrCreateWarmPiSession({
      selectedModelRef: params.selectedModelRef,
      project: params.project,
      authProject,
      rec: params.rec,
      mode: params.mode,
      candidateRunId: params.candidateRunId,
      approvalHandler: params.approvalHandler,
    });

    const onAbort = () => {
      void entry.session.abort().catch(() => undefined);
    };
    params.abortController.signal.addEventListener("abort", onAbort, { once: true });

    const usageTotals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, count: 0 };
    const unsubscribe = entry.session.subscribe((event: AgentSessionEvent) => {
      this.#handlePiEvent(params.rec, event, params.onTextDelta, params.onThinkingDelta, usageTotals);
    });

    try {
      // 仅将视觉栅格图片作为 Pi SDK 多模态 images 传入；通用文件已通过 <attached-files> 落盘与内联透传
      const imageAttachments = (params.attachments ?? []).filter((att) => att.kind === "image");
      const piImages =
        imageAttachments.length > 0
          ? imageAttachments.map((att) => ({
              type: "image" as const,
              data: att.base64Data,
              mimeType: att.mimeType,
            }))
          : undefined;
      await entry.session.prompt(
        params.prompt,
        piImages ? { images: piImages } : undefined,
      );
      if (usageTotals.count === 0) return undefined;
      return buildTurnCacheTelemetry({
        inputTokens: usageTotals.input,
        outputTokens: usageTotals.output,
        cacheReadTokens: usageTotals.cacheRead,
        cacheWriteTokens: usageTotals.cacheWrite,
      });
    } finally {
      params.abortController.signal.removeEventListener("abort", onAbort);
      unsubscribe();
      entry.currentCandidateRunId = undefined;
      entry.currentApprovalHandler = undefined;
      if (this.#warmPiSessions.get(params.rec.id) === entry) {
        this.#scheduleWarmSessionExpiry(entry);
      }
    }
  }

  #handlePiEvent(
    rec: StoredConversationRecord,
    event: AgentSessionEvent,
    onTextDelta: (delta: string) => void,
    onThinkingDelta: (delta: string) => void,
    usageTotals?: { input: number; output: number; cacheRead: number; cacheWrite: number; count: number },
  ): void {
    if (event.type === "message_end" && usageTotals) {
      const msg = (event as unknown as { message?: Record<string, unknown> }).message;
      const usage = msg?.usage as Record<string, unknown> | undefined;
      if (usage && typeof usage === "object") {
        usageTotals.input += Number(usage.input ?? usage.inputTokens ?? 0) || 0;
        usageTotals.output += Number(usage.output ?? usage.outputTokens ?? 0) || 0;
        usageTotals.cacheRead += Number(usage.cacheRead ?? usage.cacheReadTokens ?? 0) || 0;
        usageTotals.cacheWrite += Number(usage.cacheWrite ?? usage.cacheWriteTokens ?? 0) || 0;
        usageTotals.count += 1;
      }
      return;
    }
    if (event.type === "message_update") {
      const assistantEvt = event.assistantMessageEvent;
      if (assistantEvt.type === "text_delta" && assistantEvt.delta) {
        onTextDelta(assistantEvt.delta);
      } else if (assistantEvt.type === "thinking_delta" && assistantEvt.delta) {
        onThinkingDelta(assistantEvt.delta);
      }
      return;
    }

    if (event.type === "tool_execution_start") {
      const summary = summarizeToolArgs(event.args);
      rec.items.push({
        id: `${event.toolCallId}-item`,
        type: "toolCall",
        toolCallId: event.toolCallId,
        toolName: event.toolName,
        status: "running",
        inputSummary: summary,
        timestamp: Date.now(),
      });
      this.eventBus.publish({
        type: "conversation.tool",
        projectId: rec.projectId,
        conversationId: rec.id,
        phase: "start",
        toolCallId: event.toolCallId,
        toolName: event.toolName,
        inputSummary: summary,
        timestamp: Date.now(),
      });
      return;
    }

    if (event.type === "tool_execution_update") {
      const partial = (event as unknown as { partialResult?: unknown }).partialResult;
      const proj = this.projects.get(rec.projectId);
      const preview = extractToolOutputPreview(partial, proj?.workspacePath, 4000);
      if (preview) {
        rec.items = rec.items.map((item) =>
          item.type === "toolCall" && item.toolCallId === event.toolCallId
            ? { ...item, outputPreview: preview }
            : item,
        );
        this.eventBus.publish({
          type: "conversation.tool",
          projectId: rec.projectId,
          conversationId: rec.id,
          phase: "delta",
          toolCallId: event.toolCallId,
          outputPreview: preview,
          timestamp: Date.now(),
        });
      }
      return;
    }

    if (event.type === "tool_execution_end") {
      const proj = this.projects.get(rec.projectId);
      const preview = extractToolOutputPreview(event.result, proj?.workspacePath, 4000);
      rec.items = rec.items.map((item) => {
        if (item.type === "toolCall" && item.toolCallId === event.toolCallId) {
          return {
            ...item,
            status: event.isError ? "error" : "completed",
            ...(preview ? { outputPreview: preview } : {}),
          };
        }
        return item;
      });
      this.eventBus.publish({
        type: "conversation.tool",
        projectId: rec.projectId,
        conversationId: rec.id,
        phase: "end",
        toolCallId: event.toolCallId,
        isError: event.isError,
        ...(preview ? { outputPreview: preview } : {}),
        timestamp: Date.now(),
      });
    }
  }

  #patchAssistantItem(
    rec: StoredConversationRecord,
    itemId: string,
    patch: Partial<Extract<ThreadItem, { type: "assistantMessage" }>>,
  ): void {
    rec.items = rec.items.map((item) => {
      if (item.id === itemId && item.type === "assistantMessage") {
        return { ...item, ...patch };
      }
      return item;
    });
  }

  #isRunning(conversationId: string): boolean {
    return this.#activeAbortControllers.has(conversationId);
  }

  #toSummary(rec: StoredConversationRecord): ConversationSummary {
    return {
      id: rec.id,
      projectId: rec.projectId,
      title: rec.title,
      ...(rec.model ? { model: rec.model } : {}),
      reasoningLevel: rec.reasoningLevel,
      ...(rec.accessMode ? { accessMode: rec.accessMode } : {}),
      status: this.#isRunning(rec.id) ? "running" : "idle",
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
    };
  }

  #publishStatus(projectId: string, conversationId: string, status: "idle" | "running"): void {
    this.eventBus.publish({
      type: "conversation.updated",
      projectId,
      conversationId,
      status,
      timestamp: Date.now(),
    });
  }

  async #requireRecord(projectId: string, conversationId: string): Promise<StoredConversationRecord> {
    const map = await this.#ensureProjectLoaded(projectId);
    const found = map.get(conversationId);
    if (!found) {
      throw new Error(`找不到指定会话: ${conversationId}`);
    }
    return found;
  }

  async #ensureProjectLoaded(projectId: string): Promise<Map<string, StoredConversationRecord>> {
    const cached = this.#conversationsByProject.get(projectId);
    if (cached) return cached;

    const project = this.projects.require(projectId);
    const convDir = path.join(project.storagePath, "conversations");
    await mkdir(convDir, { recursive: true });
    const map = new Map<string, StoredConversationRecord>();

    const { readdir } = await import("node:fs/promises");
    const entries = await readdir(convDir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      try {
        const filePath = path.join(convDir, entry.name);
        const raw = await readFile(filePath, "utf8");
        const parsed = JSON.parse(raw) as StoredConversationRecord;
        if (parsed.id && parsed.projectId === projectId) {
          // 启动恢复：若上次进程异常强退导致历史会话遗留 streaming / running 项，自动归位防界面永久卡在「思考与执行中...」
          if (!this.#isRunning(parsed.id) && Array.isArray(parsed.items)) {
            let repaired = false;
            const nowTs = Date.now();
            parsed.items = parsed.items.map((item) => {
              if (item.type === "assistantMessage" && item.status === "streaming") {
                repaired = true;
                return {
                  ...item,
                  status: "cancelled",
                  completedAt: item.completedAt ?? nowTs,
                };
              }
              if (item.type === "toolCall" && item.status === "running") {
                repaired = true;
                return {
                  ...item,
                  status: "error",
                  outputPreview: item.outputPreview ?? "Interrupted by previous session shutdown",
                };
              }
              return item;
            });
            if (repaired) {
              parsed.updatedAt = new Date().toISOString();
              void writeStoredAsync(filePath, parsed).catch(() => undefined);
            }
          }
          map.set(parsed.id, parsed);
        }
      } catch {
        // 跳过损坏的单会话备份文件
      }
    }

    this.#conversationsByProject.set(projectId, map);
    return map;
  }

  async #persistRecord(projectId: string, rec: StoredConversationRecord): Promise<void> {
    const project = this.projects.require(projectId);
    const convDir = path.join(project.storagePath, "conversations");
    const filePath = path.join(convDir, `${rec.id}.json`);
    await writeStoredAsync(filePath, rec);
  }
}

/** 让前置异步准备工作（如代理探测）可随 AbortSignal 立即中断，避免停止按钮卡死 */
function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(
      signal.reason instanceof Error ? signal.reason : new Error("Turn aborted"),
    );
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason instanceof Error ? signal.reason : new Error("Turn aborted"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener("abort", onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

function buildTurnCacheTelemetry(input: {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
}): TurnCacheTelemetry {
  const denom = input.cacheReadTokens + input.inputTokens;
  const cacheHitRate = denom > 0 ? Number((input.cacheReadTokens / denom).toFixed(4)) : 0;
  return {
    inputTokens: Math.max(0, Math.round(input.inputTokens)),
    outputTokens: Math.max(0, Math.round(input.outputTokens)),
    cacheReadTokens: Math.max(0, Math.round(input.cacheReadTokens)),
    cacheWriteTokens: Math.max(0, Math.round(input.cacheWriteTokens)),
    cacheHitRate,
  };
}

function sanitizeChildProcessEnv(
  baseEnv: NodeJS.ProcessEnv | Record<string, string | undefined>,
): Record<string, string | undefined> {
  const copy = { ...baseEnv };
  delete copy[ENV_KEYS.daemonToken];
  delete copy[ENV_KEYS.daemonTokenStdin];
  return copy;
}

/** 将统一思考强度收敛到内置 Pi SDK 支持的 6 个 ThinkingLevel 档位 */
export function clampToPiThinkingLevel(
  level: AgentReasoningLevel,
): "off" | "minimal" | "low" | "medium" | "high" | "xhigh" {
  switch (level) {
    case "off":
    case "minimal":
    case "low":
    case "medium":
    case "high":
    case "xhigh":
      return level;
    case "max":
    case "ultra":
    case "persistent":
      return "xhigh";
  }
}

/**
 * 识别需要「请求审查」人工确认的变更类工具目标（同时穿透检查 BM25 渐进桥 tool_call 的内部目标）
 */
export function findMutatingToolTarget(
  toolName: string,
  args: unknown,
  readOnlyToolNames: ReadonlySet<string>,
): { readonly toolName: string; readonly args: unknown } | null {
  if (!readOnlyToolNames.has(toolName)) {
    return { toolName, args };
  }
  if (toolName === "tool_call" && args && typeof args === "object") {
    const argRec = args as {
      name?: unknown;
      arguments?: unknown;
      calls?: ReadonlyArray<{ name?: unknown; arguments?: unknown }>;
    };
    if (typeof argRec.name === "string" && !readOnlyToolNames.has(argRec.name)) {
      return { toolName: argRec.name, args: argRec.arguments };
    }
    if (Array.isArray(argRec.calls)) {
      for (const item of argRec.calls) {
        if (item && typeof item.name === "string" && !readOnlyToolNames.has(item.name)) {
          return { toolName: item.name, args: item.arguments };
        }
      }
    }
  }
  return null;
}

function summarizeToolArgs(args: unknown): string {
  if (!args || typeof args !== "object") return "";
  const obj = args as Record<string, unknown>;
  if (typeof obj.path === "string") return obj.path;
  if (typeof obj.command === "string") return obj.command.slice(0, 80);
  if (typeof obj.pattern === "string") return obj.pattern;
  return JSON.stringify(obj).slice(0, 80);
}

function extractToolOutputPreview(
  result: unknown,
  workspacePath?: string,
  maxChars = 4000,
): string | undefined {
  if (!result || typeof result !== "object") return undefined;
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return undefined;
  const firstText = content.find(
    (part): part is { type: "text"; text: string } =>
      Boolean(part && typeof part === "object" && (part as { type?: unknown }).type === "text"),
  );
  if (!firstText?.text) return undefined;
  if (workspacePath) {
    return formatToolPreviewWithMedia(workspacePath, firstText.text, maxChars);
  }
  return firstText.text.slice(0, maxChars);
}
