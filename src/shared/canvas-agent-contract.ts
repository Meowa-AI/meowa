// 画布内嵌「小美 Agent（asset_creator）」跨进程强类型契约
// 对齐 meowart-server /api/projects/{projectId}/threads/{threadId}/agent/* 协议与网页版小美体验

/** 小美 Agent 运行参数（与 meowart-server AgentRunSettingsRequest 一一对应） */
export interface CanvasAgentSettings {
  readonly qualityMode: "quick" | "standard" | "thorough";
  readonly budgetCapCredits: 50 | 100 | 200 | 500;
  readonly autoExecuteTools: boolean;
  readonly confirmPaidTools: boolean;
  readonly generationSpeed: "normal" | "fast";
  readonly responseLocale: "zh-CN" | "en";
}

export const DEFAULT_CANVAS_AGENT_SETTINGS: CanvasAgentSettings = {
  qualityMode: "standard",
  budgetCapCredits: 200,
  autoExecuteTools: true,
  confirmPaidTools: false,
  generationSpeed: "normal",
  responseLocale: "zh-CN",
};

/** 小美 Agent 产出的单个媒体结果（图片 / 音频 / 视频），支持 0ms 本地 CAS 预览与一键落画布 */
export interface CanvasAgentMediaPart {
  readonly kind: "image" | "audio" | "video";
  readonly assetId?: string;
  readonly url: string;
  readonly downloadUrl?: string;
  readonly mimeType: string;
  readonly renderingMode?: "pixelated" | "smooth";
  readonly label?: string;
  readonly durationSeconds?: number;
  /** 已预热固化到本地不可变 CAS 的 SHA-256 指纹 */
  readonly localCasSha256?: string;
  /** 已物化到当前游戏工作区的相对路径 */
  readonly workspaceRelativePath?: string;
  /** 自动或手动放置到当前画布后的节点 ID */
  readonly placedElementId?: string;
}

/** 小美 Agent 发起交互式澄清提问（agent_ask_user）的选项条目 */
export interface CanvasAgentAskOption {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
}

/** 小美 Agent 对话时间线消息项（涵盖用户提问、工具调用进度、交互式选择题与最终图文/音频产出） */
export type CanvasAgentMessage =
  | {
      readonly id: string;
      readonly role: "user";
      readonly text: string;
      readonly attachments?: ReadonlyArray<{
        readonly elementId?: string;
        readonly label: string;
        readonly previewUrl?: string;
        readonly localCasSha256?: string;
      }>;
      readonly createdAt: number;
    }
  | {
      readonly id: string;
      readonly role: "assistant";
      readonly text: string;
      readonly media?: readonly CanvasAgentMediaPart[];
      readonly jobId?: string;
      readonly createdAt: number;
    }
  | {
      readonly id: string;
      readonly role: "tool";
      readonly toolCallId: string;
      readonly toolName: string;
      readonly status: "running" | "completed" | "error";
      readonly summary?: string;
      readonly media?: readonly CanvasAgentMediaPart[];
      readonly createdAt: number;
    }
  | {
      readonly id: string;
      readonly role: "ask";
      /** 服务端持久化消息 ID，提交 ask_user_submission 时作为 sourceMessageId 回传 */
      readonly sourceMessageId: string;
      readonly prompt: string;
      readonly options: readonly CanvasAgentAskOption[];
      readonly multiSelect: boolean;
      readonly allowFreeText: boolean;
      readonly answered: boolean;
      readonly createdAt: number;
    }
  | {
      readonly id: string;
      readonly role: "status";
      readonly kind: "info" | "error" | "cancelled";
      readonly text: string;
      readonly createdAt: number;
    };

/** 画布上的小美 Agent 线程摘要 */
export interface CanvasAgentThreadInfo {
  readonly id: string;
  readonly title: string;
  readonly lastMessageAt: number | null;
}

/** 单个画布板绑定的小美 Agent 完整运行时快照 */
export interface CanvasAgentState {
  readonly boardId: string;
  readonly cloudProjectId: string | null;
  readonly threadId: string | null;
  readonly threads: readonly CanvasAgentThreadInfo[];
  readonly activeJobId: string | null;
  readonly running: boolean;
  readonly activity: string | null;
  readonly settings: CanvasAgentSettings;
  readonly messages: readonly CanvasAgentMessage[];
  /** 最近一次轮询自动放置到当前画布的新增节点 ID（供前端立即聚焦/刷新画布） */
  readonly lastPlacedElementIds: readonly string[];
}

/** 向画布小美 Agent 发送消息或回答选择题的请求体 */
export type CanvasAgentSubmitRequest =
  | {
      readonly kind: "user_message";
      readonly prompt: string;
      /** 当前画布上被选中/引用的节点 ID，将自动解析为视觉参考图传给小美 */
      readonly referenceElementIds?: readonly string[];
      readonly settings?: Partial<CanvasAgentSettings>;
      readonly language?: "zh-CN" | "en";
    }
  | {
      readonly kind: "ask_user_submission";
      readonly askMessageId: string;
      readonly selectedOptionIds: readonly string[];
      readonly freeText?: string;
      readonly settings?: Partial<CanvasAgentSettings>;
      readonly language?: "zh-CN" | "en";
    };

/** 小美 Agent 轮询或消息接口的统一返回结构 */
export interface CanvasAgentPollResponse {
  readonly state: CanvasAgentState;
  /** 若本次轮询有新生成资产已自动落到画布，附带最新画布快照以便零延迟刷新 */
  readonly updatedBoardRevision?: number;
  readonly newlyPlacedElementIds: readonly string[];
}
