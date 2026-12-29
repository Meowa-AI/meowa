// Meowa 双端同源无限画布正交契约（M0 冻结契约）
// 100% 遵循 D:/develop/meowart-server/standards/canvas_component_classification.md 权威分类公理：
// 1. 完整保留网页端既有 13 种顶层节点合同，确保老用户云端项目 (/api/projects) 零转换直接加载；
// 2. 按规范 §12 准入规则正式扩展游戏研发专属顶层合同：document（GDD 策划案）、table（数值配表）与 scene-entry（场景/路由入口）；
// 3. 坚持唯一内容源（Single Source of Truth）：document 与 table 在桌面端仅保存稳定 ID、布局与 workspaceBinding，权威正文唯一存磁盘。

/** 网页端既有的 16 种标准顶层节点类型（已同步对齐 nano-banana-webapp 与 meowart-server 最新规范） */
export const WEB_CANONICAL_NODE_TYPES = [
  "image",
  "audio",
  "video",
  "spine",
  "map",
  "animation-node",
  "image-expansion-node",
  "seedance-frame-node",
  "parallax",
  "ui",
  "local-animation-node",
  "layered-image-node",
  "workflow-node",
  "character-reskin-node",
  "paperdoll-node",
  "group",
] as const;

/** 游戏创作工作台按 §12 规范正式登记的扩展顶层节点类型 */
export const STUDIO_EXTENDED_NODE_TYPES = [
  "document",
  "table",
  "scene-entry",
] as const;

export type WebCanonicalNodeType = (typeof WEB_CANONICAL_NODE_TYPES)[number];
export type StudioExtendedNodeType = (typeof STUDIO_EXTENDED_NODE_TYPES)[number];
export type CanonicalCanvasNodeType = WebCanonicalNodeType | StudioExtendedNodeType;

/** 图片当前媒体形态（与规范 §3.1 严格互斥） */
export type ImageMediaKind = "static-image" | "animated-image";

/** 画布表现层采样模式（像素资产使用 nearest 保持硬边缘，与来源血缘正交分离） */
export type CanvasSamplingMode = "nearest" | "linear";

/**
 * 正交的工作区本地文件双向绑定事实：
 * 用于将画布节点与本地游戏工程内的真实文件（如 design/gdd.md、data/monsters.table.json、res://assets/hero.png）关联。
 */
export interface WorkspaceFileBinding {
  readonly schemaVersion: 1;
  /** 相对于游戏工程根目录的 POSIX 路径 */
  readonly relativePath: string;
  /** 最近一次同步时的文件内容 SHA-256，用于乐观锁并发冲突检测 */
  readonly syncedSha256?: string;
}

/** 精灵帧表固有媒体事实（遵循规范 §3.4：用明确行列数据表达，不造伪枚举） */
export interface SpriteFrameGridFact {
  readonly rows: number;
  readonly columns: number;
  readonly frameCount: number;
  readonly fps?: number;
}

/** 所有顶层画布节点共享的图层与几何布局基础字段 */
export interface CanvasNodeBase {
  readonly id: string;
  readonly type: CanonicalCanvasNodeType;
  readonly title?: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly zIndex?: number;
  readonly hidden?: boolean;
  readonly locked?: boolean;
  readonly parentGroupId?: string;
  readonly workspaceBinding?: WorkspaceFileBinding;
  /** Local-First 本地内容寻址资产池 SHA-256（命中时 0ms 本机直读，无需任何云端下载） */
  readonly localCasSha256?: string;
  /** 网页端原始规范媒体路径或资产 URL（用于后台异步预热 CAS 与云同步回写） */
  readonly cloudMediaUrl?: string;
  /** 网页端缩略图路径或资产 URL */
  readonly cloudThumbUrl?: string;
  /** 原始生成提示词或语义摘要（供跨项目资产库检索与 Agent 语义理解） */
  readonly promptExcerpt?: string;
}

/** 第 14 种顶层合同：GDD 策划案文档节点（正文唯一权威源为本地 design/*.md，云端同步仅携带只读快照预览） */
export interface CanvasDocumentNode extends CanvasNodeBase {
  readonly type: "document";
  readonly document: {
    readonly schemaVersion: 1;
    /** 云端浏览或文件缺失时的只读摘要快照（桌面端保存与编辑一律读写 workspaceBinding.relativePath） */
    readonly readonlyPreviewExcerpt?: string;
    readonly wordCount?: number;
  };
  readonly workspaceBinding: WorkspaceFileBinding;
}

/** 数值策划表列定义（稳定列 ID + 严格标量类型） */
export interface GameDataTableColumn {
  readonly id: string;
  readonly name: string;
  readonly valueType: "text" | "number" | "boolean";
  readonly width?: number;
}

/** 数值策划表单行结构（存盘于 data/*.table.json 的唯一权威格式） */
export interface GameDataTableRow {
  readonly id: string;
  readonly cells: Readonly<Record<string, string | number | boolean | null>>;
}

/** 磁盘 data/*.table.json 的完整文件 Schema */
export interface GameDataTableDocument {
  readonly format: "meowa-game-table";
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly title: string;
  readonly columns: readonly GameDataTableColumn[];
  readonly rows: readonly GameDataTableRow[];
}

/** 第 15 种顶层合同：结构化数值策划表节点 */
export interface CanvasTableNode extends CanvasNodeBase {
  readonly type: "table";
  readonly table: {
    readonly schemaVersion: 1;
    readonly columnCount: number;
    readonly rowCount: number;
    /** 可选的单向派生 CSV 导出目标路径（供 Godot / Web 运行时读取） */
    readonly derivedCsvPath?: string;
  };
  readonly workspaceBinding: WorkspaceFileBinding;
}

/** 第 16 种顶层合同：游戏场景或 Web 预览入口导航卡片 */
export interface CanvasSceneEntryNode extends CanvasNodeBase {
  readonly type: "scene-entry";
  readonly sceneEntry: {
    readonly schemaVersion: 1;
    readonly engine: "godot" | "web";
    /** Godot 场景路径（如 "res://scenes/level_1.tscn"）或 Web 路由路径（如 "/battle"） */
    readonly targetPath: string;
  };
}

/** 图片媒体顶层节点（100% 兼容网页端 Canonical Image 节点） */
export interface CanvasImageNode extends CanvasNodeBase {
  readonly type: "image";
  readonly media: {
    readonly kind: ImageMediaKind;
    readonly cloudAssetId?: string;
    readonly revision: number;
    readonly naturalWidth: number;
    readonly naturalHeight: number;
    readonly frameGrid?: SpriteFrameGridFact;
  };
  readonly presentation: {
    readonly sampling: CanvasSamplingMode;
  };
}

/** 其余网页端标准顶层节点的保真透传容器（在 M4/M5 按节点注册表挂载专用渲染器，遇未知版本 fail-closed 只读保护） */
export interface CanvasStandardWebNode extends CanvasNodeBase {
  readonly type: Exclude<WebCanonicalNodeType, "image">;
  readonly payload: Readonly<Record<string, unknown>>;
}

/** 判别联合顶层画布节点 */
export type CanonicalCanvasElement =
  | CanvasImageNode
  | CanvasDocumentNode
  | CanvasTableNode
  | CanvasSceneEntryNode
  | CanvasStandardWebNode;

/** 存储在 .meowa/canvas/boards/<boardId>.json 的画布文档结构 */
export interface CanonicalCanvasBoard {
  readonly format: "meowa-canonical-canvas";
  readonly schemaVersion: 1;
  readonly id: string;
  readonly title: string;
  readonly revision: number;
  /** 若该画布与 meowart-server 云端画布关联，记录其专属远端 Project.id（每个画布独立，不与其它画布碰撞） */
  readonly cloudProjectId?: string;
  /** 所属的 meowart-server 单项目多画布容器 Game.id（非 main 子画布仅在持有此字段且 cloudProjectId 独立时才启用云同步） */
  readonly cloudGameId?: string;
  /** 多画布标签页排序序号（与云端 Project.canvas_sort_order 双向对齐） */
  readonly sortOrder?: number;
  /** 最近一次与云端 ProjectCanvas 同步对齐的远端版本号（用于乐观锁 baseRevision） */
  readonly cloudRevision?: number;
  /** Local-First 后台异步云同步状态 */
  readonly cloudSyncState?: "local-only" | "synced" | "dirty" | "syncing" | "conflict";
  readonly elements: readonly CanonicalCanvasElement[];
}

const ALL_REGISTERED_NODE_TYPES = new Set<string>([
  ...WEB_CANONICAL_NODE_TYPES,
  ...STUDIO_EXTENDED_NODE_TYPES,
]);

/**
 * 严格遵循规范 §3.2 Fail-Closed 校验：拒绝未知顶层节点类型，绝不静默猜测降级。
 */
export function isRegisteredCanvasNodeType(value: unknown): value is CanonicalCanvasNodeType {
  return typeof value === "string" && ALL_REGISTERED_NODE_TYPES.has(value);
}
