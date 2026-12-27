// 对话会话生命周期、Pi Coding Agent 15 分钟热会话驻留 + 四大本地 BYOS CLI 统一驱动、
// 字节稳定 Prompt Cache 表面、双入口 Plan 强拦截、流式复读熔断与跨运行时无损交接服务

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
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
  isProjectTrustedToRun,
  type AgentModelRef,
  type AgentReasoningLevel,
  type ConversationDetail,
  type ConversationSummary,
  type ProjectState,
  type PromptMode,
  type ThreadItem,
  type TurnCacheTelemetry,
} from "../../shared/contracts.js";
import type { RuntimeEventBus } from "../../shared/events.js";
import { formatToolPreviewWithMedia, runNativeCliTurn } from "../agent-runtimes/drivers.js";
import { writeStoredAsync } from "../infra/stored.js";
import type { AgentRuntimeManager } from "../agent-runtimes/runtime-service.js";
import type {
  ActiveCandidateTurnHandle,
  GameTurnOrchestrator,
} from "../harness/game-turn-orchestrator.js";
import type { GodotPreviewManager } from "../godot/godot-service.js";
import {
  analyzePngBlankFrame,
  buildDeterministicConversationHandoff,
  buildGameDesignUserMessageIndex,
  DEGENERATE_STREAM_PLACEHOLDER,
  HysteresisImageOffloader,
  RepeatToolLoopBreaker,
  RunawayStreamWatch,
  ToolOutputSpillManager,
  wrapUserPromptWithTurnEnvelope,
} from "../harness/multimodal-context-engine.js";
import type { MeowaMcpHub } from "../mcp/mcp-hub.js";
import { resolveBundledResourcePath } from "../infra/resource-paths.js";
import type { WorkspaceCheckpointStore } from "../workspace/checkpoints.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import type { ModelCatalogService } from "./model-service.js";

/** 内置 Pi 热会话默认空闲保留时长：15 分钟无活动自动释放内存 */
const WARM_PI_SESSION_IDLE_TTL_MS = 15 * 60 * 1000;

const STATIC_COLLAB_DISCIPLINE = [
  "Users and visual workbenches may edit files between turns; always base edits on current disk files and never revert user changes.",
  "Passing a static build does not equal runtime playability; verify interactive game behavior before concluding code changes.",
].join("\n");

interface StoredConversationRecord {
  readonly id: string;
  readonly projectId: string;
  title: string;
  model?: AgentModelRef;
  reasoningLevel: AgentReasoningLevel;
  /** 按 CLI 运行时记录的外部原生会话续接 ID（用于 Claude --resume / Codex resume / ACP session/load） */
  cliResumeIds?: Partial<Record<AgentRuntimeId, string>>;
  /** 上一轮实际执行的运行时标识（用于检测 Pi <-> CLI 切换并注入零 LLM 成本 <conversation-handoff>） */
  lastExecutedProvider?: string;
  /** 上一轮对话模式（用于仅在模式变化或进入 Plan 时追加 <mode_switch> 用户消息标签） */
  lastMode?: PromptMode;
  /** Undo 触发后待在下一轮用户消息单次注入的回滚版本号（提醒模型重读磁盘，不抹除对话上下文） */
  pendingRestoreNoticeCommitSeq?: number;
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

export class ConversationService {
  readonly #piAgentDir: string;
  readonly #repositoryRoot: string | undefined;
  readonly #activeAbortControllers = new Map<string, AbortController>();
  readonly #conversationsByProject = new Map<string, Map<string, StoredConversationRecord>>();
  readonly #warmPiSessions = new Map<string, WarmPiSessionEntry>();
  readonly #spillManager = new ToolOutputSpillManager();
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
    repositoryRoot?: string,
  ) {
    this.#piAgentDir = piAgentDir;
    this.#repositoryRoot = repositoryRoot;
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

  /** 立即销毁指定会话的内置 Pi 热驻留实例（用于 Undo、模型切换、信任变更或关闭服务） */
  disposeWarmPiSession(conversationId: string): void {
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

  /** 释放全部热驻留会话实例 */
  disposeAllWarmSessions(): void {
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
    const dynamicSkillPrompt = await this.#buildDynamicSkillGuidance(project);
    const systemAppendPrompts = [
      `You are working inside Meowa Studio on game project "${project.name}" at ${project.workspacePath}.`,
      STATIC_COLLAB_DISCIPLINE,
      ...(dynamicSkillPrompt ? [dynamicSkillPrompt] : []),
    ];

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

  /** 获取单个会话的完整消息与快照时间线 */
  async getConversation(projectId: string, conversationId: string): Promise<ConversationDetail> {
    const rec = await this.#requireRecord(projectId, conversationId);
    return {
      ...this.#toSummary(rec),
      items: rec.items,
    };
  }

  /** 在项目下创建新对话会话 */
  async createConversation(
    projectId: string,
    input?: { readonly title?: string; readonly model?: AgentModelRef },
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
      reasoningLevel: "medium",
      branchEpoch: 1,
      createdAt: now,
      updatedAt: now,
      items: [],
    };

    projectMap.set(id, record);
    await this.#persistRecord(projectId, record);
    return this.getConversation(projectId, id);
  }

  /** 更新会话绑定的模型或推理思考强度（若当前回合正在运行，禁止中途切换模型以免破坏上下文一致性） */
  async updateConversationSettings(
    projectId: string,
    conversationId: string,
    patch: { readonly model?: AgentModelRef; readonly reasoningLevel?: AgentReasoningLevel },
  ): Promise<ConversationDetail> {
    if (this.#isRunning(conversationId)) {
      throw new Error("当前会话正在运行中，禁止中途切换模型或会话配置");
    }
    const rec = await this.#requireRecord(projectId, conversationId);
    if (patch.model) {
      const prevKey = rec.model ? `${rec.model.provider}/${rec.model.id}` : "";
      const nextKey = `${patch.model.provider}/${patch.model.id}`;
      if (prevKey !== nextKey) {
        this.disposeWarmPiSession(conversationId);
      }
      rec.model = patch.model;
      await this.models.setDefaultModel(patch.model);
    }
    if (patch.reasoningLevel) {
      rec.reasoningLevel = patch.reasoningLevel;
    }
    rec.updatedAt = new Date().toISOString();
    await this.#persistRecord(projectId, rec);
    return this.getConversation(projectId, conversationId);
  }

  /** 中止正在运行中的会话回合 */
  cancelTurn(conversationId: string): boolean {
    const controller = this.#activeAbortControllers.get(conversationId);
    if (!controller) return false;
    controller.abort();
    return true;
  }

  /**
   * 提交用户提示词并执行流式 Agent 回合（自动路由至内置 Pi BYOK 或四大本地 BYOS CLI 驱动）
   */
  async submitPrompt(input: {
    readonly projectId: string;
    readonly conversationId: string;
    readonly prompt: string;
    readonly mode?: PromptMode;
    readonly modelOverride?: AgentModelRef;
  }): Promise<ConversationDetail> {
    const trimmedPrompt = input.prompt.trim();
    if (!trimmedPrompt) {
      throw new Error("提示词内容不能为空");
    }
    if (this.#activeAbortControllers.has(input.conversationId)) {
      throw new Error("当前会话已有正在运行的任务，禁止并发提交或中途切换模式");
    }

    // 首次异步 I/O 前同步登记活跃占位锁，消除并发请求穿透竞态
    const abortController = new AbortController();
    this.#activeAbortControllers.set(input.conversationId, abortController);

    try {
      const project = this.projects.require(input.projectId);
      const rec = await this.#requireRecord(input.projectId, input.conversationId);
      const mode: PromptMode = input.mode ?? "default";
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

      if (isAgentRuntimeId(selectedModelRef.provider)) {
        if (!trusted) {
          throw new Error(
            "安全保护：未确认信任的外部工程禁止启动本地 CLI Agent（防自动执行工程内 .claude / .codex 钩子配置）；请先确认信任该工程，或使用内置模型在只读 Plan 模式下审阅。",
          );
        }
        await this.runtimes.requireReadyExecutable(selectedModelRef.provider);
      } else {
        const modelRuntime = await this.models.getRuntime();
        if (!modelRuntime.getModel(selectedModelRef.provider, selectedModelRef.id)) {
          throw new Error(`未找到所选模型: ${selectedModelRef.provider}/${selectedModelRef.id}`);
        }
      }

      // 在压入本轮占位消息前提取历史条目，用于需要跨运行时切换时生成确定性 <conversation-handoff>
      const priorItemsSnapshot = [...rec.items];
      const previousProvider = rec.lastExecutedProvider;
      const previousMode = rec.lastMode;
      const restoreNoticeSeq = rec.pendingRestoreNoticeCommitSeq;
      rec.pendingRestoreNoticeCommitSeq = undefined;
      rec.lastMode = mode;
      rec.model = selectedModelRef;

      if (rec.items.length === 0 && rec.title === "New Conversation") {
        rec.title = trimmedPrompt.slice(0, 36);
      }

      const nowTs = Date.now();
      const userItem: ThreadItem = {
        id: randomUUID(),
        type: "userMessage",
        text: trimmedPrompt,
        mode,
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
        ...trimmedPrompt.matchAll(/@cloud-asset:([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_-]+)/gu),
      ];
      const promptWithCloudAssetHints =
        cloudAssetMentions.length > 0
          ? `${trimmedPrompt}\n\n<referenced-cloud-assets>\n${cloudAssetMentions
              .map(
                (m) =>
                  `- cloudProjectId="${m[1]}", elementId="${m[2]}" (call meowa_import_cloud_assets_to_game to materialize directly into workspace assets/)`,
              )
              .join("\n")}\n</referenced-cloud-assets>`
          : trimmedPrompt;

      void this.#executeUnifiedTurn({
        project,
        rec,
        assistantItemId,
        rawPrompt: promptWithCloudAssetHints,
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

      return this.getConversation(project.id, rec.id);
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

    const trusted = isProjectTrustedToRun(project);
    const shouldCaptureCheckpoint = trusted && mode !== "plan";
    let beforeCommitId: string | undefined;
    let candidateTurn: ActiveCandidateTurnHandle | undefined;
    let committedProjectSeq: number | undefined;
    let turnUsage: TurnCacheTelemetry | undefined;

    const finalizeCheckpointIfChanged = async () => {
      if (!beforeCommitId) return undefined;
      try {
        const afterCommitId = await this.checkpoints.createSnapshot(
          project.storagePath,
          project.workspacePath,
        );
        const changedFiles = await this.checkpoints.diffSnapshots(
          project.storagePath,
          beforeCommitId,
          afterCommitId,
        );
        if (changedFiles.length === 0 && committedProjectSeq === undefined) return undefined;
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
          ...(committedProjectSeq !== undefined ? { projectCommitSeq: committedProjectSeq } : {}),
        };
      } catch {
        return undefined;
      }
    };

    try {
      // 在任意外网模型/CLI 回合启动前按需刷新自动系统代理，确保子进程与全局 fetch 拿到最新系统代理配置
      if (this.#beforeNetworkTurn) {
        await this.#beforeNetworkTurn().catch(() => undefined);
      }
      if (shouldCaptureCheckpoint) {
        beforeCommitId = await this.checkpoints.createSnapshot(
          project.storagePath,
          project.workspacePath,
        );
      }

      // 已信任工程统一使用稳定会话槽位 conv_<conversationId>，确保内置 Pi 热会话跨轮次（含 Plan <-> Default 切换）cwd 100% 恒定！
      const useCandidateSlot = this.#turnOrchestrator !== null && trusted;
      if (useCandidateSlot && this.#turnOrchestrator) {
        candidateTurn = await this.#turnOrchestrator.beginCandidateTurn({
          project,
          conversationId: rec.id,
          stableSlotId: `conv_${rec.id}`,
          mode,
          driverKind: isAgentRuntimeId(selectedModelRef.provider)
            ? selectedModelRef.provider
            : "pi-builtin",
        });
        if (mode === "plan") {
          await this.#turnOrchestrator.setTurnCandidateReadOnly(candidateTurn.runId, true);
        }
      }

      const executionProject: ProjectState = candidateTurn
        ? { ...project, workspacePath: candidateTurn.candidate.candidateRoot }
        : project;

      const currentProviderId = isAgentRuntimeId(selectedModelRef.provider)
        ? selectedModelRef.provider
        : "pi-sdk";
      const switchedRuntime =
        Boolean(params.previousProvider) && params.previousProvider !== currentProviderId;
      const crossRuntimeHandoff = switchedRuntime
        ? buildDeterministicConversationHandoff(params.priorItemsSnapshot)
        : null;
      const gameDesignIndex = await buildGameDesignUserMessageIndex(project.workspacePath);

      const envelopedUserPrompt = wrapUserPromptWithTurnEnvelope({
        rawUserPrompt: params.rawPrompt,
        mode,
        previousMode: params.previousMode,
        restoreNoticeCommitSeq: params.restoreNoticeSeq,
        crossRuntimeHandoff,
        gameDesignIndex,
      });

      this.#deferredMainPreviewByProject.delete(project.id);

      if (isAgentRuntimeId(selectedModelRef.provider)) {
        turnUsage = await this.#runViaNativeCli({
          runtimeId: selectedModelRef.provider,
          modelId: selectedModelRef.id,
          project: executionProject,
          authProject: project,
          cwdOverride: executionProject.workspacePath,
          envOverrides: candidateTurn?.driverEnvOverrides,
          rec,
          prompt: envelopedUserPrompt,
          mode,
          abortController,
          onTextDelta: params.onTextDelta,
          onThinkingDelta: params.onThinkingDelta,
        });
      } else {
        turnUsage = await this.#runViaPiSdk({
          selectedModelRef,
          project: executionProject,
          mainProject: project,
          candidateRunId: candidateTurn?.runId,
          rec,
          prompt: envelopedUserPrompt,
          mode,
          abortController,
          onTextDelta: params.onTextDelta,
          onThinkingDelta: params.onThinkingDelta,
        });
      }

      rec.lastExecutedProvider = currentProviderId;
      const deferredPreviewReq = this.#deferredMainPreviewByProject.get(project.id);
      this.#deferredMainPreviewByProject.delete(project.id);

      if (candidateTurn && this.#turnOrchestrator) {
        if (mode === "plan" || abortController.signal.aborted || params.didDegenerate()) {
          await this.#turnOrchestrator.discardCandidateTurn(
            candidateTurn.runId,
            params.didDegenerate() ? "failed" : "cancelled",
          );
          candidateTurn = undefined;
        } else {
          const committed = await this.#turnOrchestrator.freezeVerifyAndCommitTurn({
            project,
            runId: candidateTurn.runId,
            cleanupCandidateAfter: !this.hasWarmPiSession(rec.id),
            reconcileDirectAgentWrites: true,
          });
          candidateTurn = undefined;
          if (committed.status === "conflict") {
            throw new Error(
              `候选回合合回冲突拦截 (${committed.stage}): ${committed.reason}`,
            );
          }
          committedProjectSeq = committed.commitOutcome.projectCommitSeq;

          // 若 AI 在本轮调用了 godot_run_preview，或右侧主预览正处于运行态且本轮更新了可执行游戏代码，合回后自动在主工作区启动/重启预览
          if (this.#godotPreviews && existsSync(path.join(project.workspacePath, "project.godot"))) {
            const currentGodotStatus = await this.#godotPreviews.getStatus(project.id).catch(() => null);
            const wasRunning =
              currentGodotStatus?.lifecycleState === "embedded-active" ||
              currentGodotStatus?.lifecycleState === "embedded-hwnd" ||
              currentGodotStatus?.lifecycleState === "detached-floating";
            const shouldStartOrRestart =
              Boolean(deferredPreviewReq) ||
              (wasRunning && committed.category === "executable_game_code");
            if (shouldStartOrRestart && currentGodotStatus?.godotBinaryAvailable) {
              await this.#godotPreviews
                .startPreview({
                  projectId: project.id,
                  workspaceRoot: project.workspacePath,
                  ...(deferredPreviewReq?.projectRoot
                    ? { projectRoot: deferredPreviewReq.projectRoot }
                    : {}),
                  ...(deferredPreviewReq?.scenePath
                    ? { scenePath: deferredPreviewReq.scenePath }
                    : {}),
                  ...(deferredPreviewReq?.detached !== undefined
                    ? { detached: deferredPreviewReq.detached }
                    : currentGodotStatus?.previewMode
                      ? { mode: currentGodotStatus.previewMode }
                      : {}),
                })
                .catch(() => undefined);
            }
          }
        }
      }

      const checkpoint = await finalizeCheckpointIfChanged();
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
      if (candidateTurn && this.#turnOrchestrator) {
        await this.#turnOrchestrator
          .discardCandidateTurn(
            candidateTurn.runId,
            abortController.signal.aborted && !params.didDegenerate() ? "cancelled" : "failed",
            err instanceof Error ? err.message : String(err),
          )
          .catch(() => undefined);
      }
      const checkpoint = await finalizeCheckpointIfChanged();
      const cancelled = abortController.signal.aborted && !params.didDegenerate();
      const message = err instanceof Error ? err.message : String(err);
      this.#patchAssistantItem(rec, assistantItemId, {
        ...(params.didDegenerate() ? { text: DEGENERATE_STREAM_PLACEHOLDER } : {}),
        status: cancelled ? "cancelled" : "error",
        completedAt: Date.now(),
        ...(cancelled ? {} : { errorMessage: message }),
        ...(checkpoint ? { checkpoint } : {}),
      });
    } finally {
      this.#activeAbortControllers.delete(rec.id);
      rec.updatedAt = new Date().toISOString();
      await this.#persistRecord(project.id, rec).catch(() => undefined);
      await this.projects.touch(project.id).catch(() => undefined);
      this.#publishStatus(project.id, rec.id, "idle");
    }
  }

  async #runViaNativeCli(params: {
    readonly runtimeId: AgentRuntimeId;
    readonly modelId: string;
    readonly project: ProjectState;
    readonly authProject: ProjectState;
    readonly cwdOverride?: string;
    readonly envOverrides?: Readonly<Record<string, string>>;
    readonly rec: StoredConversationRecord;
    readonly prompt: string;
    readonly mode: PromptMode;
    readonly abortController: AbortController;
    readonly onTextDelta: (delta: string) => void;
    readonly onThinkingDelta: (delta: string) => void;
  }): Promise<TurnCacheTelemetry | undefined> {
    const executable = await this.runtimes.requireReadyExecutable(params.runtimeId);
    const trusted = isProjectTrustedToRun(params.authProject);
    const dynamicTools =
      params.runtimeId === "codex-cli"
        ? await this.mcpHub.collectDynamicToolsForCli({
            project: params.project,
            trusted,
            mode: params.mode,
          })
        : undefined;

    const lease = this.mcpHub.openCliSessionLease({
      project: params.project,
      mode: params.mode,
      signal: params.abortController.signal,
      onToolStart: (callId, toolName, args) => {
        params.rec.items.push({
          id: `${callId}-mcp`,
          type: "toolCall",
          toolCallId: callId,
          toolName: `mcp:${toolName}`,
          status: "running",
          inputSummary: summarizeToolArgs(args),
          timestamp: Date.now(),
        });
        this.#publishStatus(params.authProject.id, params.rec.id, "running");
      },
      onToolEnd: (callId, _toolName, isError, preview) => {
        params.rec.items = params.rec.items.map((item) =>
          item.type === "toolCall" && item.toolCallId === callId
            ? {
                ...item,
                status: isError ? "error" : "completed",
                ...(preview ? { outputPreview: preview } : {}),
              }
            : item,
        );
        this.#publishStatus(params.authProject.id, params.rec.id, "running");
      },
    });

    try {
      const mcpEndpoint = `${this.#daemonLoopbackOrigin}/mcp/session/${encodeURIComponent(lease.sessionId)}`;
      const resumeId = params.rec.cliResumeIds?.[params.runtimeId];
      const dynamicSkillPrompt = await this.#buildDynamicSkillGuidance(params.authProject);
      const developerInstructions = [
        `You are working inside Meowa Studio on game project "${params.authProject.name}".`,
        STATIC_COLLAB_DISCIPLINE,
        ...(dynamicSkillPrompt ? [dynamicSkillPrompt] : []),
      ].join("\n\n");

      // 剔除会覆盖用户本机 ~/.codex 或 ~/.claude 登录凭证的隔离目录变量，仅保留安全的缓存/临时目录变量
      const safeEnvOverrides: Record<string, string> = {};
      for (const [k, v] of Object.entries(params.envOverrides ?? {})) {
        if (k === "CODEX_HOME" || k === "CLAUDE_CONFIG_DIR") continue;
        safeEnvOverrides[k] = v;
      }

      const result = await runNativeCliTurn({
        runtimeId: params.runtimeId,
        executable,
        project: params.project,
        cwdOverride: params.cwdOverride,
        envOverrides: safeEnvOverrides,
        prompt: params.prompt,
        developerInstructions,
        reasoningLevel: params.rec.reasoningLevel,
        mode: params.mode,
        modelId: params.modelId,
        resumeSessionId: resumeId,
        mcpHttpEndpoint: mcpEndpoint,
        mcpSessionToken: lease.token,
        ...(dynamicTools ? { dynamicTools } : {}),
        signal: params.abortController.signal,
        onTextDelta: params.onTextDelta,
        onThinkingDelta: params.onThinkingDelta,
        onToolStart: (toolCallId, toolName, summary) => {
          params.rec.items.push({
            id: `${toolCallId}-item`,
            type: "toolCall",
            toolCallId,
            toolName,
            status: "running",
            inputSummary: summary,
            timestamp: Date.now(),
          });
          this.#publishStatus(params.authProject.id, params.rec.id, "running");
        },
        onToolEnd: (toolCallId, isError, preview) => {
          params.rec.items = params.rec.items.map((item) =>
            item.type === "toolCall" && item.toolCallId === toolCallId
              ? {
                  ...item,
                  status: isError ? "error" : "completed",
                  ...(preview ? { outputPreview: preview } : {}),
                }
              : item,
          );
          this.#publishStatus(params.authProject.id, params.rec.id, "running");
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
  }): Promise<WarmPiSessionEntry> {
    const trusted = isProjectTrustedToRun(params.authProject);
    const modelKey = `${params.selectedModelRef.provider}/${params.selectedModelRef.id}`;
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
      existing.loopBreaker = new RepeatToolLoopBreaker();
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

    const dynamicSkillPrompt = await this.#buildDynamicSkillGuidance(params.authProject);
    // 系统提示词严格保持单会话字节恒定（不含动态 revision、不含动态模式提示、展示恒定主工程根路径）
    const appendPrompts = [
      `You are working inside Meowa Studio on game project "${params.authProject.name}" at ${params.authProject.workspacePath}.`,
      STATIC_COLLAB_DISCIPLINE,
      ...(dynamicSkillPrompt ? [dynamicSkillPrompt] : []),
    ];

    // 注册内置 Pi 扩展拦截器：双层阻断 Plan/未信任非只读调用、重复调用循环熔断、工具超长输出 Spill 与空白截图像素方差预检
    const harnessGuardExtension: ExtensionFactory = (pi) => {
      pi.on("tool_call", async (event) => {
        return this.evaluatePiToolCallGuard({
          mode: liveEntryRef?.currentMode ?? params.mode,
          trusted,
          toolName: event.toolName,
          args: event.input,
          readOnlyToolNames,
          loopBreaker: liveEntryRef?.loopBreaker,
        });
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
    readonly mode: PromptMode;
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
      await entry.session.prompt(params.prompt);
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
      this.#publishStatus(rec.projectId, rec.id, "running");
      return;
    }

    if (event.type === "tool_execution_end") {
      const proj = this.projects.get(rec.projectId);
      const preview = extractToolOutputPreview(event.result, proj?.workspacePath);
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
      this.#publishStatus(rec.projectId, rec.id, "running");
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
        const raw = await readFile(path.join(convDir, entry.name), "utf8");
        const parsed = JSON.parse(raw) as StoredConversationRecord;
        if (parsed.id && parsed.projectId === projectId) {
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

  /**
   * 为未预装 .meowa/skills 的导入或空白工程按引擎特征动态拼装内置游戏研发技能规范（纯内存追加，零污染用户工程根目录）
   */
  async #buildDynamicSkillGuidance(project: ProjectState): Promise<string | null> {
    if (!this.#repositoryRoot) return null;
    if (existsSync(path.join(project.workspacePath, ".meowa", "skills"))) {
      return null;
    }

    const skillsDir = resolveBundledResourcePath(this.#repositoryRoot, "skills");
    const skillIds = [
      ...(project.engineKind === "web" ? ["web-game"] : ["godot-game"]),
      ...(project.engineKind === "hybrid" ? ["web-game"] : []),
      "meowa-v2-assets",
      "game-sdk",
    ];

    const sections: string[] = [];
    for (const id of new Set(skillIds)) {
      const content = await readFile(path.join(skillsDir, id, "SKILL.md"), "utf8").catch(
        () => "",
      );
      const body = content.replace(/^---[\s\S]*?---\s*/u, "").trim();
      if (body) {
        sections.push(body);
      }
    }

    return sections.length > 0 ? sections.join("\n\n") : null;
  }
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

function summarizeToolArgs(args: unknown): string {
  if (!args || typeof args !== "object") return "";
  const obj = args as Record<string, unknown>;
  if (typeof obj.path === "string") return obj.path;
  if (typeof obj.command === "string") return obj.command.slice(0, 80);
  if (typeof obj.pattern === "string") return obj.pattern;
  return JSON.stringify(obj).slice(0, 80);
}

function extractToolOutputPreview(result: unknown, workspacePath?: string): string | undefined {
  if (!result || typeof result !== "object") return undefined;
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return undefined;
  const firstText = content.find(
    (part): part is { type: "text"; text: string } =>
      Boolean(part && typeof part === "object" && (part as { type?: unknown }).type === "text"),
  );
  if (!firstText?.text) return undefined;
  if (workspacePath) {
    return formatToolPreviewWithMedia(workspacePath, firstText.text, 300);
  }
  return firstText.text.slice(0, 300);
}
