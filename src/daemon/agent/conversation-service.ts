// 对话会话生命周期、Pi Coding Agent + 四大本地 BYOS CLI 统一驱动、Plan 只读模式与每轮 Checkpoint 自动快照服务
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
  type AgentSessionEvent,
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
} from "../../shared/contracts.js";
import type { RuntimeEventBus } from "../../shared/events.js";
import { runNativeCliTurn } from "../agent-runtimes/drivers.js";
import type { AgentRuntimeManager } from "../agent-runtimes/runtime-service.js";
import type {
  ActiveCandidateTurnHandle,
  GameTurnOrchestrator,
} from "../harness/game-turn-orchestrator.js";
import type { MeowaMcpHub } from "../mcp/mcp-hub.js";
import type { WorkspaceCheckpointStore } from "../workspace/checkpoints.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import type { ModelCatalogService } from "./model-service.js";

/** 只读规划模式（Plan Mode）注入给模型的轮次系统指令（遵循规范保持精炼英文） */
const PLAN_MODE_SYSTEM_DIRECTIVE = [
  "[PLAN MODE - READ ONLY]",
  "Explore the workspace using read-only tools and formulate a concrete, step-by-step implementation plan.",
  "Do NOT modify files or execute destructive commands in this turn.",
].join("\n");

interface StoredConversationRecord {
  readonly id: string;
  readonly projectId: string;
  title: string;
  model?: AgentModelRef;
  reasoningLevel: AgentReasoningLevel;
  /** 按 CLI 运行时记录的外部原生会话续接 ID（用于 Claude --resume / Codex resume / ACP session/load） */
  cliResumeIds?: Partial<Record<AgentRuntimeId, string>>;
  readonly createdAt: string;
  updatedAt: string;
  items: ThreadItem[];
}

export class ConversationService {
  readonly #piAgentDir: string;
  readonly #repositoryRoot: string | undefined;
  readonly #activeAbortControllers = new Map<string, AbortController>();
  readonly #conversationsByProject = new Map<string, Map<string, StoredConversationRecord>>();
  #daemonLoopbackOrigin = "http://127.0.0.1:43210";
  #turnOrchestrator: GameTurnOrchestrator | null = null;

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

  /** 在守护进程成功绑定监听端口后同步真实回环地址（供本地 BYOS CLI 回调 /mcp/session/:id） */
  setDaemonLoopbackOrigin(origin: string): void {
    this.#daemonLoopbackOrigin = origin.replace(/\/+$/u, "");
  }

  /** 挂载候选工作区事务回合编排器，使正式对话入口统一走工程外 candidateRoot 隔离与验证合回 */
  setTurnOrchestrator(orchestrator: GameTurnOrchestrator): void {
    this.#turnOrchestrator = orchestrator;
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
      createdAt: now,
      updatedAt: now,
      items: [],
    };

    projectMap.set(id, record);
    await this.#persistRecord(projectId, record);
    return this.getConversation(projectId, id);
  }

  /** 更新会话绑定的模型或推理思考强度 */
  async updateConversationSettings(
    projectId: string,
    conversationId: string,
    patch: { readonly model?: AgentModelRef; readonly reasoningLevel?: AgentReasoningLevel },
  ): Promise<ConversationDetail> {
    const rec = await this.#requireRecord(projectId, conversationId);
    if (patch.model) {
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
   * 提交用户提示词并执行流式 Agent 回合（自动路由至内置 Pi BYOK 或四大本地 BYOS CLI 驱动）：
   * 无论使用哪种底层模型/CLI，统一自动挂载 MeowaMcpHub 工具集并创建前后 Checkpoint 快照！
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
      throw new Error("当前会话已有正在运行的任务，请等待完成或先取消");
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
        // 提前同步验证 CLI 已启用且可执行文件存在
        await this.runtimes.requireReadyExecutable(selectedModelRef.provider);
      } else {
        const modelRuntime = await this.models.getRuntime();
        if (!modelRuntime.getModel(selectedModelRef.provider, selectedModelRef.id)) {
          throw new Error(`未找到所选模型: ${selectedModelRef.provider}/${selectedModelRef.id}`);
        }
      }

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

      void this.#executeUnifiedTurn({
        project,
        rec,
        assistantItemId,
        prompt: trimmedPrompt,
        mode,
        selectedModelRef,
        abortController,
        onTextDelta: (delta) => {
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

  /** 将指定回合的 Checkpoint 标记为已撤回状态并持久化 */
  async markTurnCheckpointUndone(
    projectId: string,
    conversationId: string,
    afterCommitId: string,
  ): Promise<void> {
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
    rec.updatedAt = new Date().toISOString();
    await this.#persistRecord(projectId, rec);
    this.#publishStatus(
      projectId,
      conversationId,
      this.#isRunning(conversationId) ? "running" : "idle",
    );
  }

  /**
   * 在四步 Undo Saga 的 session_rewound 阶段同步回拨对话记忆状态：
   * 1. 清空外部 CLI 会话续接 ID（归档旧分支，杜绝 Claude/Codex resume 残留已回滚的文件记忆分裂）；
   * 2. 对内置 Pi session.jsonl 追加归档回滚锚点（将旧 session.jsonl 移至回退备份，避免模型误以为已撤回代码仍在磁盘）。
   */
  async rewindConversationSessionToRevision(params: {
    readonly projectId: string;
    readonly conversationId: string;
    readonly targetCommitSeq: number;
  }): Promise<void> {
    const map = await this.#ensureProjectLoaded(params.projectId);
    const rec = map.get(params.conversationId);
    if (!rec) return;

    // 清除外部 CLI 续接令牌，下一轮从当前真实磁盘状态干净启动
    rec.cliResumeIds = {};
    rec.updatedAt = new Date().toISOString();
    await this.#persistRecord(params.projectId, rec);

    // 归档内置 Pi 会话分支日志，确保后续模型对话与回滚后的磁盘严格一致
    const project = this.projects.require(params.projectId);
    const sessionFile = path.join(
      project.storagePath,
      "pi-sessions",
      params.conversationId,
      "session.jsonl",
    );
    if (existsSync(sessionFile)) {
      const archiveFile = path.join(
        project.storagePath,
        "pi-sessions",
        params.conversationId,
        `session.rewound-to-${String(params.targetCommitSeq)}-${Date.now()}.jsonl`,
      );
      await rename(sessionFile, archiveFile).catch(() => undefined);
    }
  }

  async #executeUnifiedTurn(params: {
    readonly project: ProjectState;
    readonly rec: StoredConversationRecord;
    readonly assistantItemId: string;
    readonly prompt: string;
    readonly mode: PromptMode;
    readonly selectedModelRef: AgentModelRef;
    readonly abortController: AbortController;
    readonly onTextDelta: (delta: string) => void;
    readonly onThinkingDelta: (delta: string) => void;
  }): Promise<void> {
    const { project, rec, assistantItemId, prompt, mode, selectedModelRef, abortController } =
      params;

    const trusted = isProjectTrustedToRun(project);
    const shouldCaptureCheckpoint = trusted && mode !== "plan";
    let beforeCommitId: string | undefined;
    let candidateTurn: ActiveCandidateTurnHandle | undefined;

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
      if (shouldCaptureCheckpoint) {
        beforeCommitId = await this.checkpoints.createSnapshot(
          project.storagePath,
          project.workspacePath,
        );
      }

      const needsCandidateSandbox =
        this.#turnOrchestrator !== null &&
        trusted &&
        (mode !== "plan" || isAgentRuntimeId(selectedModelRef.provider));

      if (needsCandidateSandbox && this.#turnOrchestrator) {
        candidateTurn = await this.#turnOrchestrator.beginCandidateTurn({
          project,
          conversationId: rec.id,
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

      if (isAgentRuntimeId(selectedModelRef.provider)) {
        await this.#runViaNativeCli({
          runtimeId: selectedModelRef.provider,
          modelId: selectedModelRef.id,
          project: executionProject,
          cwdOverride: executionProject.workspacePath,
          envOverrides: candidateTurn?.driverEnvOverrides,
          rec,
          prompt,
          mode,
          abortController,
          onTextDelta: params.onTextDelta,
          onThinkingDelta: params.onThinkingDelta,
        });
      } else {
        await this.#runViaPiSdk({
          selectedModelRef,
          project: executionProject,
          mainProject: project,
          candidateRunId: candidateTurn?.runId,
          rec,
          prompt,
          mode,
          abortController,
          onTextDelta: params.onTextDelta,
          onThinkingDelta: params.onThinkingDelta,
        });
      }

      if (candidateTurn && this.#turnOrchestrator) {
        if (mode === "plan" || abortController.signal.aborted) {
          await this.#turnOrchestrator.discardCandidateTurn(candidateTurn.runId, "cancelled");
          candidateTurn = undefined;
        } else {
          const committed = await this.#turnOrchestrator.freezeVerifyAndCommitTurn({
            project,
            runId: candidateTurn.runId,
          });
          candidateTurn = undefined;
          if (committed.status === "conflict") {
            throw new Error(
              `候选回合合回冲突拦截 (${committed.stage}): ${committed.reason}`,
            );
          }
        }
      }

      const checkpoint = await finalizeCheckpointIfChanged();
      this.#patchAssistantItem(rec, assistantItemId, {
        status: abortController.signal.aborted ? "cancelled" : "completed",
        ...(checkpoint ? { checkpoint } : {}),
      });
    } catch (err) {
      if (candidateTurn && this.#turnOrchestrator) {
        await this.#turnOrchestrator
          .discardCandidateTurn(
            candidateTurn.runId,
            abortController.signal.aborted ? "cancelled" : "failed",
            err instanceof Error ? err.message : String(err),
          )
          .catch(() => undefined);
      }
      // 即使回合中途报错或被用户取消，只要已产生磁盘变更，依然补拍 after 快照以便用户一键 Undo 回退半成品
      const checkpoint = await finalizeCheckpointIfChanged();
      const cancelled = abortController.signal.aborted;
      const message = err instanceof Error ? err.message : String(err);
      this.#patchAssistantItem(rec, assistantItemId, {
        status: cancelled ? "cancelled" : "error",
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
    readonly cwdOverride?: string;
    readonly envOverrides?: Readonly<Record<string, string>>;
    readonly rec: StoredConversationRecord;
    readonly prompt: string;
    readonly mode: PromptMode;
    readonly abortController: AbortController;
    readonly onTextDelta: (delta: string) => void;
    readonly onThinkingDelta: (delta: string) => void;
  }): Promise<void> {
    const executable = await this.runtimes.requireReadyExecutable(params.runtimeId);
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
        this.#publishStatus(params.project.id, params.rec.id, "running");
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
        this.#publishStatus(params.project.id, params.rec.id, "running");
      },
    });

    try {
      const mcpEndpoint = `${this.#daemonLoopbackOrigin}/mcp/session/${encodeURIComponent(lease.sessionId)}`;
      const dynamicSkillPrompt = await this.#buildDynamicSkillGuidance(params.project);
      const effectivePrompt = dynamicSkillPrompt
        ? `${dynamicSkillPrompt}\n\n---\n\n${params.prompt}`
        : params.prompt;

      const result = await runNativeCliTurn({
        runtimeId: params.runtimeId,
        executable,
        project: params.project,
        cwdOverride: params.cwdOverride,
        envOverrides: params.envOverrides,
        prompt: effectivePrompt,
        mode: params.mode,
        modelId: params.modelId,
        resumeSessionId: params.rec.cliResumeIds?.[params.runtimeId],
        mcpHttpEndpoint: mcpEndpoint,
        mcpSessionToken: lease.token,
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
          this.#publishStatus(params.project.id, params.rec.id, "running");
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
          this.#publishStatus(params.project.id, params.rec.id, "running");
        },
      });

      if (result.externalSessionId) {
        params.rec.cliResumeIds = {
          ...(params.rec.cliResumeIds ?? {}),
          [params.runtimeId]: result.externalSessionId,
        };
      }
    } finally {
      lease.close();
    }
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
  }): Promise<void> {
    const modelRuntime = await this.models.getRuntime();
    const runtimeModel = modelRuntime.getModel(
      params.selectedModelRef.provider,
      params.selectedModelRef.id,
    );
    if (!runtimeModel) {
      throw new Error(
        `模型不可用: ${params.selectedModelRef.provider}/${params.selectedModelRef.id}`,
      );
    }

    const sessionDir = path.join(params.project.storagePath, "pi-sessions", params.rec.id);
    await mkdir(sessionDir, { recursive: true });
    const sessionManager = SessionManager.open(path.join(sessionDir, "session.jsonl"));

    const authProject = params.mainProject ?? params.project;
    const trusted = isProjectTrustedToRun(authProject);
    // 安全红线：未信任工程必须显式设置 projectTrusted: false 并关闭扩展/技能/模板发现，阻断加载前代码执行！
    const sessionSettings = trusted
      ? SettingsManager.inMemory(
          SettingsManager.create(authProject.workspacePath, this.#piAgentDir).getGlobalSettings(),
          { projectTrusted: true },
        )
      : SettingsManager.inMemory({}, { projectTrusted: false });

    const dynamicSkillPrompt = await this.#buildDynamicSkillGuidance(authProject);
    const appendPrompts = [
      `You are working inside Meowa Studio on game project "${params.project.name}" at ${params.project.workspacePath}.`,
      ...(dynamicSkillPrompt ? [dynamicSkillPrompt] : []),
      ...(params.mode === "plan" ? [PLAN_MODE_SYSTEM_DIRECTIVE] : []),
    ];

    const resourceLoader = new DefaultResourceLoader({
      cwd: params.project.workspacePath,
      agentDir: this.#piAgentDir,
      settingsManager: sessionSettings,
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

    const hubTools = await this.mcpHub.collectProjectTools(params.project, params.mode);
    const baseToolNames =
      params.mode === "plan"
        ? ["read", "grep", "find", "ls"]
        : ["read", "write", "edit", "bash"];

    const allowedToolNames = [...baseToolNames, ...hubTools.map((t) => t.name)];
    const baseBashDef =
      params.mode === "plan"
        ? null
        : (createBashToolDefinition(params.project.workspacePath, {
            spawnHook: (ctx) => ({
              ...ctx,
              env: sanitizeChildProcessEnv(ctx.env),
            }),
          }) as ToolDefinition);

    // 若候选回合处于 lazy_overlay 模式，首次执行任意 bash 命令前自动将延迟大素材补齐为完整独立物理树
    const wrappedBashDef: ToolDefinition | null =
      baseBashDef && params.candidateRunId && this.#turnOrchestrator
        ? {
            ...baseBashDef,
            execute: async (...execArgs: Parameters<ToolDefinition["execute"]>) => {
              await this.#turnOrchestrator!.promoteTurnCandidateToFullTree(
                params.candidateRunId!,
              );
              return baseBashDef.execute(...execArgs);
            },
          }
        : baseBashDef;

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

    params.abortController.signal.addEventListener(
      "abort",
      () => {
        void session.abort().catch(() => undefined);
      },
      { once: true },
    );

    const unsubscribe = session.subscribe((event: AgentSessionEvent) => {
      this.#handlePiEvent(params.rec, event, params.onTextDelta, params.onThinkingDelta);
    });

    try {
      await session.prompt(params.prompt);
    } finally {
      unsubscribe();
      session.dispose();
    }
  }

  #handlePiEvent(
    rec: StoredConversationRecord,
    event: AgentSessionEvent,
    onTextDelta: (delta: string) => void,
    onThinkingDelta: (delta: string) => void,
  ): void {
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
      const preview = extractToolOutputPreview(event.result);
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
    await mkdir(convDir, { recursive: true });
    const filePath = path.join(convDir, `${rec.id}.json`);
    const tempPath = `${filePath}.${randomUUID()}.tmp`;
    await writeFile(tempPath, JSON.stringify(rec, null, 2), "utf8");
    await rename(tempPath, filePath);
  }

  /**
   * 为未预装 .meowa/skills 的导入或空白工程按引擎特征动态拼装内置游戏研发技能规范（纯内存追加，零污染用户工程根目录）
   */
  async #buildDynamicSkillGuidance(project: ProjectState): Promise<string | null> {
    if (!this.#repositoryRoot) return null;
    if (existsSync(path.join(project.workspacePath, ".meowa", "skills"))) {
      return null;
    }

    const skillsDir = path.join(this.#repositoryRoot, "resources", "skills");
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

function extractToolOutputPreview(result: unknown): string | undefined {
  if (!result || typeof result !== "object") return undefined;
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return undefined;
  const firstText = content.find(
    (part): part is { type: "text"; text: string } =>
      Boolean(part && typeof part === "object" && (part as { type?: unknown }).type === "text"),
  );
  return firstText?.text?.slice(0, 300);
}
