// Meowa 跨进程核心共享类型契约（涵盖项目、工程信任边界、多模型配置、对话流与安全快照回滚）

/** 界面支持的三套标准配色（严格对齐 Meowa 前端规范：深色默认 / 浅色 / 护眼米黄） */
export type UiThemeMode = "dark" | "light" | "eyecare";

/** 界面支持的双语区域标识 */
export type AppLocale = "zh-CN" | "en";

/** 项目引擎运行时特征标识 */
export type ProjectEngineKind = "godot" | "web" | "hybrid";

/**
 * 项目来源标记（安全执行信任边界）：
 * - created：在本机 Meowa 内新建或基于官方受信任模板创建（默认授予 trustedAt）
 * - opened：打开本机已有外部目录（默认处于受限只读模式，须用户显式授权后才记录 trustedAt）
 * - imported：从外部压缩包或社区广场 Remix 导入（默认处于受限只读模式，须用户显式授权后才记录 trustedAt）
 */
export type ProjectOrigin = "created" | "opened" | "imported";

/** 单个游戏工程的持久化元数据快照 */
export interface ProjectState {
  readonly id: string;
  readonly name: string;
  readonly workspacePath: string;
  readonly storagePath: string;
  readonly engineKind: ProjectEngineKind;
  readonly origin: ProjectOrigin;
  /** 用户显式确认信任该工程可执行代码（Godot @tool/GDExtension、CLI 钩子、构建脚本）的独立授权时间戳 */
  readonly trustedAt?: string;
  /** 历史兼容字段（不再作为代码执行信任依据，防止只读 Plan 对话误解锁信任门禁） */
  readonly engagedAt?: string;
  readonly templateId?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** 判断项目是否已获得执行外部构建脚本、引擎进程与本地 CLI 的显式用户信任 */
export function isProjectTrustedToRun(
  project: Pick<ProjectState, "origin" | "trustedAt">,
): boolean {
  return project.origin === "created" || Boolean(project.trustedAt);
}

/** 对话思考推理强度枚举 */
export const AGENT_REASONING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh"] as const;
export type AgentReasoningLevel = (typeof AGENT_REASONING_LEVELS)[number];

/** 对话提交模式：常规执行模式 vs 只读规划（Plan）模式 */
export type PromptMode = "default" | "plan";

/** 模型引用坐标（provider + modelId） */
export interface AgentModelRef {
  readonly provider: string;
  readonly id: string;
}

/** 面向前端模型选择器展示的统一模型目录项 */
export interface AgentModelSummary {
  readonly provider: string;
  readonly providerName: string;
  readonly id: string;
  readonly name: string;
  readonly contextWindow?: number;
  readonly maxTokens?: number;
  readonly supportsImages: boolean;
  readonly supportsReasoning: boolean;
  readonly reasoningLevels: readonly AgentReasoningLevel[];
  /** 若来自本地 BYOS CLI（如 claude-code-cli / codex-cli / antigravity-cli），标识其运行时 */
  readonly runtimeId?: string;
}

/** 模型服务商连接状态摘要 */
export interface ModelProviderSummary {
  readonly id: string;
  readonly name: string;
  readonly configured: boolean;
  readonly enabled: boolean;
  readonly isCustom: boolean;
  readonly baseUrl?: string;
  readonly modelCount: number;
  readonly authMethods: ReadonlyArray<{
    readonly type: "api_key" | "oauth";
    readonly label: string;
  }>;
}

/** 自定义 OpenAI / Anthropic / Gemini 兼容模型网关保存请求 */
export interface SaveCustomProviderRequest {
  readonly id?: string;
  readonly name: string;
  readonly baseUrl: string;
  readonly protocol: "openai-completions" | "openai-responses" | "anthropic-messages" | "google-generative-ai";
  readonly apiKey?: string;
  readonly modelIds: readonly string[];
}

/** 内置模型服务商（如 OpenAI ChatGPT / Codex OAuth、GitHub Copilot 等）授权流程状态快照 */
export interface ModelOAuthOperationStatus {
  readonly operationId: string;
  readonly providerId: string;
  readonly state: "pending" | "completed" | "cancelled" | "error";
  readonly authUrl?: string;
  readonly userCode?: string;
  readonly message?: string;
  readonly pendingPrompt?: {
    readonly promptId: string;
    readonly type: "text" | "secret" | "select" | "manual_code";
    readonly message: string;
    readonly placeholder?: string;
    readonly optional?: boolean;
    readonly options?: ReadonlyArray<{ readonly value: string; readonly label: string }>;
  };
  readonly error?: string;
}

/** 单轮对话文件变更统计摘要 */
export interface TurnFileChangeSummary {
  readonly path: string;
  readonly kind: "added" | "modified" | "removed";
  readonly additions: number;
  readonly deletions: number;
}

/** 挂载在每轮用户/助手回合上的 Checkpoint 快照与全局单调修订记录 */
export interface TurnCheckpointInfo {
  readonly beforeCommitId: string;
  readonly afterCommitId: string;
  readonly undone: boolean;
  readonly files: readonly TurnFileChangeSummary[];
  /** 对应 Phase 1 权威单调递增修订号（存在时前端优先走四步可恢复 /harness/undo） */
  readonly projectCommitSeq?: number;
}

/** 单轮大模型调用的 Token 与 Prompt Cache 命中遥测指标 */
export interface TurnCacheTelemetry {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  /** 缓存命中率：cacheReadTokens / (cacheReadTokens + inputTokens)，范围 [0, 1] */
  readonly cacheHitRate: number;
}

/** 对话线程中的单条可渲染时间线项 */
export type ThreadItem =
  | {
      readonly id: string;
      readonly type: "userMessage";
      readonly text: string;
      readonly mode: PromptMode;
      readonly timestamp: number;
    }
  | {
      readonly id: string;
      readonly type: "assistantMessage";
      readonly text: string;
      readonly thinking?: string;
      readonly modelLabel?: string;
      readonly status: "streaming" | "completed" | "error" | "cancelled";
      readonly errorMessage?: string;
      readonly timestamp: number;
      /** 回合结束（完成 / 失败 / 取消）时刻的毫秒时间戳，用于前端展示「已处理 X 分 Y 秒」 */
      readonly completedAt?: number;
      readonly checkpoint?: TurnCheckpointInfo;
      readonly usageTelemetry?: TurnCacheTelemetry;
    }
  | {
      readonly id: string;
      readonly type: "toolCall";
      readonly toolCallId: string;
      readonly toolName: string;
      readonly status: "running" | "completed" | "error";
      readonly inputSummary: string;
      readonly outputPreview?: string;
      readonly timestamp: number;
    };

/** 会话列表简要条目 */
export interface ConversationSummary {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly model?: AgentModelRef;
  readonly reasoningLevel: AgentReasoningLevel;
  readonly status: "idle" | "running";
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** 单个会话完整详情 */
export interface ConversationDetail extends ConversationSummary {
  readonly items: readonly ThreadItem[];
}

/**
 * 执行安全 Undo 前的三方脏状态（Dirty）检查阻塞项：
 * 涵盖磁盘后续人工修改、打开中的画布/工坊未保存草稿、以及外部 Godot 编辑器未保存场景。
 */
export interface UndoDirtyHazard {
  readonly source: "disk-conflict" | "canvas-draft" | "workshop-draft" | "external-godot-scene";
  readonly targetPath: string;
  readonly description: string;
}

/** 安全撤回（Undo）操作请求与响应 */
export interface UndoTurnRequest {
  readonly beforeCommitId: string;
  readonly afterCommitId: string;
  /** 当用户已在弹窗中明确知晓并选择强制覆盖冲突/未保存草稿时设为 true */
  readonly forceOverwrite?: boolean;
}

export interface UndoTurnResponse {
  readonly status: "applied" | "requires-confirmation";
  readonly changedPaths: readonly string[];
  readonly hazards: readonly UndoDirtyHazard[];
}

/** 工作区文件树节点 */
export interface WorkspaceFileNode {
  readonly name: string;
  readonly relativePath: string;
  readonly kind: "file" | "directory";
  readonly sizeBytes?: number;
  readonly children?: readonly WorkspaceFileNode[];
}

/** 守护进程通过 SSE 推送给前端的实时增量事件 */
export type RuntimeSseEvent =
  | {
      readonly type: "ready";
      readonly generation: number;
      readonly timestamp: number;
    }
  | {
      readonly type: "conversation.updated";
      readonly projectId: string;
      readonly conversationId: string;
      readonly status: "idle" | "running";
      readonly timestamp: number;
    }
  | {
      readonly type: "conversation.delta";
      readonly projectId: string;
      readonly conversationId: string;
      readonly itemId: string;
      readonly deltaKind: "text" | "thinking";
      readonly delta: string;
      readonly timestamp: number;
    }
  | {
      readonly type: "workspace.changed";
      readonly projectId: string;
      readonly reason: "agent-turn" | "undo" | "coordinator-write";
      readonly paths: readonly string[];
      readonly timestamp: number;
    };
