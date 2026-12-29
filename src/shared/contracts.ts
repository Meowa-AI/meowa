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

/** 本地工程与云端 Project 同步生命周期状态 */
export type ProjectCloudSyncState = "active" | "paused" | "deleting" | "unavailable";

/** 项目打开时的用户视图偏好 */
export type ProjectPreferredView = "workbench" | "planner" | "canvas";

/** 本地项目与云端 Project 的精简持久化绑定锚点（权限、只读与活跃线程从服务端实时刷新） */
export interface ProjectCloudBinding {
  /** 绑定的云端 API Origin（如 "https://api.meowa.ai"） */
  readonly cloudOrigin: string;
  /** 绑定时的云端账号标识（如 "uid:12345" 或归一化邮箱，账号切换不匹配时自动暂停同步） */
  readonly accountId: string;
  /** 绑定的 meowart-server 主画布 Project.id */
  readonly cloudProjectId: string;
  /** 绑定的 meowart-server 单项目多画布容器 Game.id（由 GET /api/games/by-canvas/:id 自动解析并回填） */
  readonly cloudGameId?: string;
  /** 当前同步状态：active 正常 | paused 暂停/切号 | deleting 删除进行中 | unavailable 远端 404 或无权限 */
  readonly syncState: ProjectCloudSyncState;
  /** 最近一次与云端确认一致的项目标题基准（防离线旧标题覆盖网页端新改标题） */
  readonly lastSyncedTitle?: string;
}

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
  /** 结构化云项目绑定信息（含站点、账号归属与同步生命周期状态） */
  readonly cloudBinding?: ProjectCloudBinding;
  /** 历史兼容字段：若该本地工作区关联了网页版云画布项目，记录对应的远端项目 ID */
  readonly boundCloudProjectId?: string;
  /** 置顶时间戳（毫秒；与网页端 Project.pinnedAt 对齐，null/undefined 表示未置顶） */
  readonly pinnedAt?: number | null;
  /** 封面渲染采样模式（像素风项目强制使用 pixelated 邻近采样防发糊） */
  readonly coverRenderingMode?: "pixelated" | "smooth";
  /** 用户上次在该项目内主动选择的视图偏好（覆盖默认智能打开路由） */
  readonly preferredView?: ProjectPreferredView;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** 统一解析本地工程当前关联的云端 Project ID（优先读取 cloudBinding，向下兼容历史 boundCloudProjectId） */
export function resolveProjectCloudId(
  project: Pick<ProjectState, "cloudBinding" | "boundCloudProjectId"> | null | undefined,
): string | undefined {
  if (!project) return undefined;
  const fromBinding = project.cloudBinding?.cloudProjectId?.trim();
  if (fromBinding) return fromBinding;
  const legacy = project.boundCloudProjectId?.trim();
  return legacy || undefined;
}

/** 删除项目前的脏状态或阻塞风险项 */
export interface ProjectDeleteHazard {
  readonly kind:
    | "canvas-draft"
    | "workshop-draft"
    | "active-agent-turn"
    | "active-planner-run"
    | "external-godot-dirty"
    | "git-uncommitted";
  readonly detail: string;
}

/** POST /projects/:projectId/delete-check 预检与单次确认票据响应 */
export interface ProjectDeleteCheckResponse {
  readonly projectId: string;
  readonly projectName: string;
  readonly origin: ProjectOrigin;
  /** 是否为位于受管 workspaces/ 目录内的受管工作区（仅为 true 时才允许移入系统回收站） */
  readonly isManagedWorkspace: boolean;
  readonly workspacePath: string;
  readonly cloudProjectId?: string;
  /** 当前登录账号是否有权一并删除云端项目（须为该云项目的 owner） */
  readonly canDeleteCloud: boolean;
  /** 当前桌面凭证是否缺少 projects:delete Scope（勾选删云项目时需先触发 PKCE 升级授权） */
  readonly requiresDeleteScopeUpgrade: boolean;
  readonly hazards: readonly ProjectDeleteHazard[];
  /** 绑定当前项目与代次的短效一次性删除确认令牌（不暴露给任何 MCP / Agent 工具） */
  readonly confirmationToken: string;
}

/** POST /projects/:projectId/delete 分级安全删除请求体 */
export interface ProjectDeleteRequest {
  readonly confirmationToken: string;
  /** Electron 宿主主进程原生确认弹窗签发的一次性票据（桌面生产态必传） */
  readonly electronTicket?: string;
  /** 是否同时删除绑定的 Meowa 云端项目（默认 false） */
  readonly deleteCloud: boolean;
  /** 对受管工作区目录是否移入系统回收站（外部 opened 目录强制忽略此项，仅从列表移除） */
  readonly moveLocalToTrash: boolean;
  /** 是否仅删除云端项目但保留本地工程（解除绑定转为纯本地项目） */
  readonly keepLocalProject?: boolean;
  /** 用户已明确知悉未保存草稿/未提交 Git 改动并强制继续 */
  readonly forceDirty?: boolean;
}

/** POST /projects/:projectId/delete 删除结果响应 */
export interface ProjectDeleteResponse {
  readonly ok: boolean;
  readonly cloudDeleted: boolean;
  readonly localRemovedFromList: boolean;
  readonly localMovedToTrash: boolean;
}

/** 判断项目是否已获得执行外部构建脚本、引擎进程与本地 CLI 的显式用户信任 */
export function isProjectTrustedToRun(
  project: Pick<ProjectState, "origin" | "trustedAt">,
): boolean {
  return project.origin === "created" || Boolean(project.trustedAt);
}

/** 对话思考推理强度枚举（覆盖内置 Pi SDK、Claude Code --effort 与 Codex App Server 完整档位） */
export const AGENT_REASONING_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
  "persistent",
] as const;
export type AgentReasoningLevel = (typeof AGENT_REASONING_LEVELS)[number];

/** 判断未知值是否为合法的思考强度档位 */
export function isAgentReasoningLevel(value: unknown): value is AgentReasoningLevel {
  return (
    typeof value === "string" &&
    (AGENT_REASONING_LEVELS as readonly string[]).includes(value)
  );
}

/** 对话权限访问模式：请求审查（敏感操作前人工确认）vs 完全访问（免确认自动放行） */
export const AGENT_ACCESS_MODES = ["review", "full-access"] as const;
export type AgentAccessMode = (typeof AGENT_ACCESS_MODES)[number];

/** 判断未知值是否为合法的权限访问模式 */
export function isAgentAccessMode(value: unknown): value is AgentAccessMode {
  return value === "review" || value === "full-access";
}

/**
 * 对话提交模式：
 * - review：请求审查模式（写文件、执行命令与变更类工具前请求用户批准）
 * - full-access：完全访问模式（自动放行全部受信任工作区操作）
 * - default / plan：保留以向下兼容既有历史会话记录与底层只读安全门禁测试
 */
export type PromptMode = AgentAccessMode | "default" | "plan";

/** 将对话模式归一化为前端展示的两种权限访问模式（历史 default 视作完全访问） */
export function normalizeAccessMode(mode?: PromptMode): AgentAccessMode {
  return mode === "review" ? "review" : "full-access";
}

/** 权限审查请求类别 */
export type AgentApprovalKind = "command" | "file_change" | "tool" | "permissions";

/** 用户对权限审查请求的裁决结果 */
export type AgentApprovalDecision = "allow" | "allow_turn" | "deny";

/** 请求审查模式下挂起等待用户人工确认的操作描述 */
export interface PendingAgentApproval {
  readonly approvalId: string;
  readonly projectId: string;
  readonly conversationId: string;
  readonly kind: AgentApprovalKind;
  readonly title: string;
  readonly detail: string;
  readonly reason?: string;
  readonly toolName?: string;
  readonly createdAt: number;
}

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
  /** 模型推荐的默认思考强度（来自 CLI 动态目录或服务商默认策略） */
  readonly defaultReasoningLevel?: AgentReasoningLevel;
  /** 各思考强度档位的可选说明文本（如 Codex model/list 返回的英文说明） */
  readonly reasoningLevelDescriptions?: Readonly<Partial<Record<AgentReasoningLevel, string>>>;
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

/** 用户随消息附带的附件（支持图片与任意类型文件，可通过添加按钮、粘贴或拖放上传） */
export interface UserPromptAttachment {
  readonly id: string;
  readonly kind: "image" | "file";
  readonly name: string;
  readonly mimeType: string;
  /** 文件原始字节大小（可选，供前端展示体积与服务端校验） */
  readonly sizeBytes?: number;
  /** 纯 Base64 内容（不含 data: 前缀） */
  readonly base64Data: string;
}

/** 对话线程中的单条可渲染时间线项 */
export type ThreadItem =
  | {
      readonly id: string;
      readonly type: "userMessage";
      readonly text: string;
      readonly mode: PromptMode;
      readonly attachments?: ReadonlyArray<{
        readonly id: string;
        readonly kind: "image" | "file";
        readonly name: string;
        readonly mimeType: string;
        readonly sizeBytes?: number;
        readonly previewDataUrl?: string;
      }>;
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
  /** 会话最近使用的权限访问模式（请求审查 / 完全访问） */
  readonly accessMode?: AgentAccessMode;
  readonly status: "idle" | "running";
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** 单个会话完整详情 */
export interface ConversationDetail extends ConversationSummary {
  readonly items: readonly ThreadItem[];
  /** 当前会话处于「请求审查」模式时挂起等待用户确认的操作列表 */
  readonly pendingApprovals?: readonly PendingAgentApproval[];
  /** 运行中排队等待顺序执行的后续用户指令 */
  readonly queuedPrompts?: ReadonlyArray<{
    readonly id: string;
    readonly text: string;
    readonly timestamp: number;
  }>;
  /** 当前选用模型的上下文窗口上限（token），供前端展示上下文占用条 */
  readonly contextWindow?: number;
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
      readonly type: "conversation.tool";
      readonly projectId: string;
      readonly conversationId: string;
      readonly phase: "start" | "delta" | "end";
      readonly toolCallId: string;
      readonly toolName?: string;
      readonly inputSummary?: string;
      readonly outputDelta?: string;
      readonly outputPreview?: string;
      readonly isError?: boolean;
      readonly timestamp: number;
    }
  | {
      readonly type: "conversation.approval";
      readonly projectId: string;
      readonly conversationId: string;
      readonly action: "requested" | "resolved";
      readonly approval: PendingAgentApproval;
      readonly decision?: AgentApprovalDecision;
      readonly timestamp: number;
    }
  | {
      readonly type: "workspace.changed";
      readonly projectId: string;
      readonly reason: "agent-turn" | "undo" | "coordinator-write" | "external-watch";
      readonly paths: readonly string[];
      readonly timestamp: number;
    }
  | {
      readonly type: "terminal.output";
      readonly projectId: string;
      readonly sessionId: string;
      readonly stream: "stdout" | "stderr" | "system";
      readonly chunk: string;
      readonly timestamp: number;
    }
  | {
      readonly type: "terminal.status";
      readonly projectId: string;
      readonly sessionId: string;
      readonly status: "running" | "exited";
      readonly exitCode: number | null;
      readonly timestamp: number;
    }
  | {
      readonly type: "module.updated";
      readonly moduleId: string;
      readonly state: "not-installed" | "external" | "installing" | "installed" | "error";
      readonly progress: number;
      readonly phase: "idle" | "fetching-meta" | "downloading" | "verifying" | "extracting" | "ready" | "error";
      readonly error: string | null;
      readonly timestamp: number;
    }
  | {
      readonly type: "cloud.account.updated";
      readonly connected: boolean;
      readonly email?: string;
      readonly userId?: number;
      readonly credits?: number;
      readonly timestamp: number;
    }
  | {
      readonly type: "cloud.sync.updated";
      readonly cloudProjectId: string;
      readonly localProjectId?: string;
      readonly boardId?: string;
      readonly state:
        | "synced"
        | "dirty"
        | "syncing"
        | "conflict"
        | "error"
        | "read-only"
        | "paused"
        | "unavailable";
      readonly cloudRevision?: number;
      readonly pendingUploads: number;
      readonly error?: string;
      readonly timestamp: number;
    }
  | {
      readonly type: "video.job.updated";
      readonly projectId: string;
      readonly videoSlug: string;
      readonly jobId: string;
      readonly kind: "rehearse" | "capture" | "render" | "audit" | "mix_audio" | "export";
      readonly state: "queued" | "running" | "succeeded" | "failed" | "cancelled";
      readonly progress: number;
      readonly phase: string;
      readonly error?: string;
      readonly timestamp: number;
    };
