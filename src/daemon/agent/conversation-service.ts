// 对话会话生命周期、Pi Coding Agent 驱动、Plan 只读模式与每轮 Checkpoint 自动快照服务
import { randomUUID } from "node:crypto";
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
import { ENV_KEYS } from "../../shared/brand.js";
import type {
  AgentModelRef,
  AgentReasoningLevel,
  ConversationDetail,
  ConversationSummary,
  ProjectState,
  PromptMode,
  ThreadItem,
} from "../../shared/contracts.js";
import type { RuntimeEventBus } from "../../shared/events.js";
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
  readonly createdAt: string;
  updatedAt: string;
  items: ThreadItem[];
}

export class ConversationService {
  readonly #piAgentDir: string;
  readonly #activeAbortControllers = new Map<string, AbortController>();
  readonly #conversationsByProject = new Map<string, Map<string, StoredConversationRecord>>();

  constructor(
    private readonly projects: ProjectRegistry,
    private readonly models: ModelCatalogService,
    private readonly checkpoints: WorkspaceCheckpointStore,
    private readonly eventBus: RuntimeEventBus,
    piAgentDir: string,
  ) {
    this.#piAgentDir = piAgentDir;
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
   * 提交用户提示词并执行流式 Agent 回合：
   * 1. 用户主动发消息视为已授权信任该工程（更新 engagedAt）；
   * 2. 回合启动前创建 beforeCommitId 快照；
   * 3. 根据 mode ("default" | "plan") 注入完整编码工具或只读探索工具；
   * 4. 流式广播文本/思考增量，回合结束后创建 afterCommitId 快照并记录增删改文件明细。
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

    const project = await this.projects.markEngaged(input.projectId);
    const rec = await this.#requireRecord(input.projectId, input.conversationId);
    const mode: PromptMode = input.mode ?? "default";
    const selectedModelRef =
      input.modelOverride ?? rec.model ?? (await this.models.listAvailableModels()).defaultModel;

    if (!selectedModelRef) {
      throw new Error("尚未连接可用的模型，请先在「设置 -> 模型服务商」中配置 API Key 或自定义网关");
    }

    const modelRuntime = await this.models.getRuntime();
    const runtimeModel = modelRuntime.getModel(selectedModelRef.provider, selectedModelRef.id);
    if (!runtimeModel) {
      throw new Error(`未找到所选模型: ${selectedModelRef.provider}/${selectedModelRef.id}`);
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

    const abortController = new AbortController();
    this.#activeAbortControllers.set(rec.id, abortController);
    this.#publishStatus(project.id, rec.id, "running");

    // 异步在后台驱动流式回合，立即向前端返回更新后的初始时间线快照
    void this.#executeStreamingTurn({
      project,
      rec,
      assistantItemId,
      prompt: trimmedPrompt,
      mode,
      modelRuntime,
      runtimeModel,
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
    this.#publishStatus(projectId, conversationId, this.#isRunning(conversationId) ? "running" : "idle");
  }

  async #executeStreamingTurn(params: {
    readonly project: ProjectState;
    readonly rec: StoredConversationRecord;
    readonly assistantItemId: string;
    readonly prompt: string;
    readonly mode: PromptMode;
    readonly modelRuntime: Awaited<ReturnType<ModelCatalogService["getRuntime"]>>;
    readonly runtimeModel: NonNullable<ReturnType<Awaited<ReturnType<ModelCatalogService["getRuntime"]>>["getModel"]>>;
    readonly abortController: AbortController;
    readonly onTextDelta: (delta: string) => void;
    readonly onThinkingDelta: (delta: string) => void;
  }): Promise<void> {
    const { project, rec, assistantItemId, prompt, mode, modelRuntime, runtimeModel, abortController } = params;
    let beforeCommitId: string | undefined;
    let disposeSession: (() => void) | undefined;

    try {
      beforeCommitId = await this.checkpoints.createSnapshot(
        project.storagePath,
        project.workspacePath,
      );

      const sessionDir = path.join(project.storagePath, "pi-sessions", rec.id);
      await mkdir(sessionDir, { recursive: true });
      const piSessionFile = path.join(sessionDir, "session.jsonl");
      const sessionManager = SessionManager.open(piSessionFile);

      const persistedSettings = SettingsManager.create(project.workspacePath, this.#piAgentDir);
      const sessionSettings = SettingsManager.inMemory(persistedSettings.getGlobalSettings());

      const appendPrompts = [
        `You are working inside Meowa Studio on game project "${project.name}" at ${project.workspacePath}.`,
        ...(mode === "plan" ? [PLAN_MODE_SYSTEM_DIRECTIVE] : []),
      ];

      const resourceLoader = new DefaultResourceLoader({
        cwd: project.workspacePath,
        agentDir: this.#piAgentDir,
        settingsManager: sessionSettings,
        appendSystemPrompt: appendPrompts,
        // 严格只读取当前游戏工程自身的 AGENTS.md / CLAUDE.md，避免误加载祖先目录规则
        agentsFilesOverride: ({ agentsFiles }) => ({
          agentsFiles: agentsFiles.filter((file) => {
            const resolved = path.resolve(file.path);
            const wsRoot = path.resolve(project.workspacePath);
            return resolved === wsRoot || resolved.startsWith(`${wsRoot}${path.sep}`);
          }),
        }),
      });
      await resourceLoader.reload();

      const allowedToolNames =
        mode === "plan"
          ? ["read", "grep", "find", "ls"]
          : ["read", "write", "edit", "bash"];

      const customTools: ToolDefinition[] =
        mode === "plan"
          ? []
          : [
              createBashToolDefinition(project.workspacePath, {
                spawnHook: (ctx) => ({
                  ...ctx,
                  env: sanitizeChildProcessEnv(ctx.env),
                }),
              }) as ToolDefinition,
            ];

      const { session } = await createAgentSession({
        cwd: project.workspacePath,
        agentDir: this.#piAgentDir,
        tools: allowedToolNames,
        customTools,
        model: runtimeModel,
        modelRuntime,
        resourceLoader,
        sessionManager,
        settingsManager: sessionSettings,
      });

      disposeSession = () => session.dispose();
      abortController.signal.addEventListener(
        "abort",
        () => {
          void session.abort().catch(() => undefined);
        },
        { once: true },
      );

      const unsubscribe = session.subscribe((event: AgentSessionEvent) => {
        this.#handlePiEvent(rec, event, params.onTextDelta, params.onThinkingDelta);
      });

      try {
        await session.prompt(prompt);
      } finally {
        unsubscribe();
      }

      const afterCommitId = await this.checkpoints.createSnapshot(
        project.storagePath,
        project.workspacePath,
      );
      const changedFiles = await this.checkpoints.diffSnapshots(
        project.storagePath,
        beforeCommitId,
        afterCommitId,
      );

      this.#patchAssistantItem(rec, assistantItemId, {
        status: abortController.signal.aborted ? "cancelled" : "completed",
        ...(changedFiles.length > 0
          ? {
              checkpoint: {
                beforeCommitId,
                afterCommitId,
                undone: false,
                files: changedFiles,
              },
            }
          : {}),
      });

      if (changedFiles.length > 0) {
        this.eventBus.publish({
          type: "workspace.changed",
          projectId: project.id,
          reason: "agent-turn",
          paths: changedFiles.map((f) => f.path),
          timestamp: Date.now(),
        });
      }
    } catch (err) {
      const cancelled = abortController.signal.aborted;
      const message = err instanceof Error ? err.message : String(err);
      this.#patchAssistantItem(rec, assistantItemId, {
        status: cancelled ? "cancelled" : "error",
        ...(cancelled ? {} : { errorMessage: message }),
      });
    } finally {
      disposeSession?.();
      this.#activeAbortControllers.delete(rec.id);
      rec.updatedAt = new Date().toISOString();
      await this.#persistRecord(project.id, rec).catch(() => undefined);
      await this.projects.touch(project.id).catch(() => undefined);
      this.#publishStatus(project.id, rec.id, "idle");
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
        // 跳过损坏的单会话备份文件，避免阻塞整个项目打开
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
}

/** 清理传给工具子进程的敏感守护进程环境变量 */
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
