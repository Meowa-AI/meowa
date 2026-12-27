// 策划 Agent（立项）桌面端 ↔ 守护进程共享契约
// 云端复用 meowart-server /api/v2/game-designer/* 异步管线：守护进程代理提交与事件轮询，渲染层只与本机 Daemon 通信

/** 策划 Agent 回复语言（云端 language 字段仅接受 zh / en） */
export type GameDesignerLanguage = "zh" | "en";

/** 选择题选项 */
export interface GameDesignerAskOption {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
}

/** 本地持久化的策划对话条目（由用户提交与云端事件流重建） */
export type GameDesignerMessage =
  | {
      readonly id: string;
      readonly role: "user";
      readonly text: string;
      readonly createdAt: number;
    }
  | {
      readonly id: string;
      readonly role: "assistant";
      readonly text: string;
      readonly createdAt: number;
    }
  | {
      readonly id: string;
      readonly role: "ask";
      readonly prompt: string;
      readonly options: readonly GameDesignerAskOption[];
      readonly allowFreeText: boolean;
      /** 云端投影聊天消息的 client_id（`<eventId>:projection`），回答时作为 source_message_id */
      readonly sourceMessageId: string;
      /** 是否已作答（已作答或已被新消息取代后不可再提交） */
      readonly answered: boolean;
      readonly createdAt: number;
    }
  | {
      readonly id: string;
      readonly role: "status";
      readonly kind: "finish" | "error" | "cancelled";
      readonly text: string;
      readonly createdAt: number;
    };

/** 云端设计文档摘要（立项文档树中的一项） */
export interface GameDesignerDocSummary {
  readonly path: string;
  readonly label: string;
  readonly role: "design" | "analysis";
  readonly phaseLabel?: string;
  readonly lineCount: number;
  readonly revision: number;
  /** 已镜像到本地工作区的相对路径（未同步时缺省） */
  readonly workspacePath?: string;
}

/** 云端策划会话线程摘要（支持同一项目下多策划续接线程切换） */
export interface GameDesignerThreadInfo {
  readonly id: string;
  readonly title: string;
  readonly lastMessageAt?: number | null;
}

/** 策划 Agent 当前状态快照 */
export interface GameDesignerState {
  /** 是否已绑定云端策划项目（首次提交或水合既有云策划项目后建立） */
  readonly bound: boolean;
  readonly cloudProjectId?: string;
  readonly threadId?: string;
  readonly threads?: readonly GameDesignerThreadInfo[];
  readonly running: boolean;
  /** 运行中时最近一次工具调用名称，用于展示进度 */
  readonly activity?: string;
  readonly messages: readonly GameDesignerMessage[];
  readonly docs: readonly GameDesignerDocSummary[];
  /** 因本地已被手动修改而跳过覆盖的工作区文件 */
  readonly syncConflicts: readonly string[];
}

/** 提交一轮策划对话：普通消息或回答选择题 */
export type GameDesignerSubmitRequest =
  | {
      readonly kind: "user_message";
      readonly prompt: string;
      readonly language: GameDesignerLanguage;
    }
  | {
      readonly kind: "ask_user_submission";
      /** 本地 ask 条目 id */
      readonly askMessageId: string;
      readonly selectedOptionIds: readonly string[];
      readonly freeText?: string;
      readonly language: GameDesignerLanguage;
    };

/** 读取单个云端设计文档的正文 */
export interface GameDesignerDocContent {
  readonly path: string;
  readonly label: string;
  readonly revision: number;
  readonly content: string;
}

/** 立项文档镜像到本地工作区的根目录（design/*.md 为文档唯一真相源） */
export const GAME_DESIGNER_WORKSPACE_DIR = "design/kickoff";

/** 守护进程返回给渲染层的稳定错误码（渲染层据此展示双语文案） */
export const GAME_DESIGNER_ERROR_CODES = {
  cloudNotConnected: "GAME_DESIGNER_CLOUD_NOT_CONNECTED",
  creditsExhausted: "GAME_DESIGNER_CREDITS_EXHAUSTED",
  alreadyRunning: "GAME_DESIGNER_ALREADY_RUNNING",
  askExpired: "GAME_DESIGNER_ASK_EXPIRED",
} as const;
