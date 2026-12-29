// @meowa/canvas-workbench 核心画布契约、运行期适配器接口与中英双语文案类型定义
// 严格遵循实例级依赖注入与 Canonical 16 种正交节点契约，绝不使用模块级可变单例

import type {
  MeowaSplitSourceManifest,
  PixelArtCheckReport,
} from "@meowa/godot-exporters";
import type { CanvasCreationModeId, CanvasFeatureAction } from "./core/canvasFeatureCatalog.js";

/** 从画布或图层面板拖拽图片到右侧创作面板输入框时的自定义 DataTransfer MIME 类型 */
export const DRAG_CANVAS_IMAGE_MIME = "application/x-meowa-canvas-image";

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

export const STUDIO_EXTENDED_NODE_TYPES = [
  "document",
  "table",
  "scene-entry",
] as const;

export type WebCanonicalNodeType = (typeof WEB_CANONICAL_NODE_TYPES)[number];
export type StudioExtendedNodeType = (typeof STUDIO_EXTENDED_NODE_TYPES)[number];
export type CanonicalCanvasNodeType = WebCanonicalNodeType | StudioExtendedNodeType;

export type ImageMediaKind = "static-image" | "animated-image";
export type CanvasSamplingMode = "nearest" | "linear";

export interface WorkspaceFileBinding {
  readonly schemaVersion: 1;
  readonly relativePath: string;
  readonly syncedSha256?: string;
}

export interface SpriteFrameGridFact {
  readonly rows: number;
  readonly columns: number;
  readonly frameCount: number;
  readonly fps?: number;
}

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
  /** Local-First 本地 CAS SHA-256 指纹（0ms 本机零延迟读取） */
  readonly localCasSha256?: string;
  /** 云端规范媒体地址 */
  readonly cloudMediaUrl?: string;
  /** 云端缩略图地址 */
  readonly cloudThumbUrl?: string;
  /** 生成提示词或资产描述摘要 */
  readonly promptExcerpt?: string;
}

export interface CanvasDocumentNode extends CanvasNodeBase {
  readonly type: "document";
  readonly document: {
    readonly schemaVersion: 1;
    readonly readonlyPreviewExcerpt?: string;
    readonly wordCount?: number;
  };
  readonly workspaceBinding: WorkspaceFileBinding;
}

export interface GameDataTableColumn {
  readonly id: string;
  readonly name: string;
  readonly valueType: "text" | "number" | "boolean";
  readonly width?: number;
}

export interface GameDataTableRow {
  readonly id: string;
  readonly cells: Readonly<Record<string, string | number | boolean | null>>;
}

export interface GameDataTableDocument {
  readonly format: "meowa-game-table";
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly title: string;
  readonly columns: readonly GameDataTableColumn[];
  readonly rows: readonly GameDataTableRow[];
}

export interface CanvasTableNode extends CanvasNodeBase {
  readonly type: "table";
  readonly table: {
    readonly schemaVersion: 1;
    readonly columnCount: number;
    readonly rowCount: number;
    readonly derivedCsvPath?: string;
  };
  readonly workspaceBinding: WorkspaceFileBinding;
}

export interface CanvasSceneEntryNode extends CanvasNodeBase {
  readonly type: "scene-entry";
  readonly sceneEntry: {
    readonly schemaVersion: 1;
    readonly engine: "godot" | "web";
    readonly targetPath: string;
  };
}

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

export interface CanvasStandardWebNode extends CanvasNodeBase {
  readonly type: Exclude<WebCanonicalNodeType, "image">;
  readonly payload: Readonly<Record<string, unknown>>;
}

export type CanonicalCanvasElement =
  | CanvasImageNode
  | CanvasDocumentNode
  | CanvasTableNode
  | CanvasSceneEntryNode
  | CanvasStandardWebNode;

export interface CanonicalCanvasBoard {
  readonly format: "meowa-canonical-canvas";
  readonly schemaVersion: 1;
  readonly id: string;
  readonly title: string;
  readonly revision: number;
  readonly cloudProjectId?: string;
  readonly cloudGameId?: string;
  readonly sortOrder?: number;
  readonly cloudRevision?: number;
  readonly cloudSyncState?: "local-only" | "synced" | "dirty" | "syncing" | "conflict";
  readonly elements: readonly CanonicalCanvasElement[];
}

/** 实例级画布宿主运行期适配器（通过 React Context 注入，支持桌面本地守护进程与测试环境） */
export interface CanvasRuntimeAdapter {
  listBoards(): Promise<readonly CanonicalCanvasBoard[]>;
  getBoard(boardId: string): Promise<CanonicalCanvasBoard>;
  saveBoard(
    board: CanonicalCanvasBoard,
    expectedSha256?: string,
  ): Promise<{ readonly board: CanonicalCanvasBoard; readonly sha256: string }>;
  readBoundDocument(
    relativePath: string,
  ): Promise<{ readonly content: string; readonly sha256: string; readonly exists: boolean }>;
  writeBoundDocument(params: {
    readonly relativePath: string;
    readonly content: string;
    readonly expectedSha256?: string;
    readonly boardId?: string;
  }): Promise<{ readonly sha256: string; readonly wordCount: number }>;
  readBoundTable(
    relativePath: string,
  ): Promise<{ readonly table: GameDataTableDocument; readonly sha256: string }>;
  writeBoundTable(params: {
    readonly relativePath: string;
    readonly table: GameDataTableDocument;
    readonly derivedCsvPath?: string;
    readonly expectedSha256?: string;
    readonly boardId?: string;
  }): Promise<{ readonly sha256: string; readonly csvWrittenPath?: string }>;
  readSplitSource(assetId: string): Promise<{
    readonly manifest: MeowaSplitSourceManifest;
    readonly companionFilesBase64: Record<string, string>;
  } | null>;
  /** 仅保存分层源工程（.meowa/sources/<assetId>/），不生成或修改 Godot 烘焙资源 */
  saveSplitSource(params: {
    readonly assetId: string;
    readonly manifest: MeowaSplitSourceManifest;
    readonly companionFilesBase64?: Readonly<Record<string, string>>;
  }): Promise<{
    readonly assetId: string;
    readonly sourceDir: string;
    readonly savedFiles: readonly string[];
    readonly primaryCasSha256?: string;
  }>;
  saveSplitSourceAndCompile(params: {
    readonly assetId: string;
    readonly manifest: MeowaSplitSourceManifest;
    readonly companionFilesBase64?: Readonly<Record<string, string>>;
  }): Promise<{
    readonly assetId: string;
    readonly compiledFiles: readonly string[];
    readonly primaryCasSha256?: string;
  }>;
  checkOrFixPixelArt(params: {
    readonly relativePath: string;
    readonly applyFix?: boolean;
  }): Promise<{
    readonly report: PixelArtCheckReport;
    readonly fixedRelativePath?: string;
  }>;
  listCloudProjects(): Promise<readonly Record<string, unknown>[]>;
  importCloudProject(cloudProjectId: string): Promise<CanonicalCanvasBoard>;
  syncBoardToCloud?(boardId: string): Promise<CanonicalCanvasBoard>;
  pullBoardFromCloud?(boardId: string): Promise<CanonicalCanvasBoard>;
  resolveCloudMediaUrl(cloudAssetIdOrUrl: string): string;
  resolveLocalCasMediaUrl?(sha256: string): string;
  resolveWorkspaceFileUrl?(relativePath: string): string;
  hydrateCloudNodeSource?(boardId: string, elementId: string): Promise<{ readonly hydrated: boolean }>;
  /** 将当前画布上的图像/序列帧/音频节点一键收藏至本地个人素材库 */
  saveElementToPersonalLibrary?(boardId: string, elementId: string): Promise<void>;
  /** 将拖拽到画布视口世界坐标的个人素材库条目物化落盘并放置到画布 */
  dropPersonalLibraryItem?(params: {
    readonly itemId: string;
    readonly boardId: string;
    readonly worldX: number;
    readonly worldY: number;
  }): Promise<{ readonly board: CanonicalCanvasBoard; readonly addedElementId?: string }>;
  setDraftStatus(
    draftId: string,
    active: boolean,
    meta?: {
      readonly kind?: "canvas-draft" | "workshop-draft";
      readonly targetPath?: string;
      readonly description?: string;
    },
  ): Promise<void>;
  onInsertChatMention?(mentionToken: string): void;
  onJumpToSceneEntry?(engine: "godot" | "web", targetPath: string): void;
  /** 当用户在画布上删除节点时回调（用于标记在途 V2 生成占位或目标节点已被删除，防终态复活） */
  onElementsDeleted?(boardId: string, elementIds: readonly string[]): Promise<void> | void;
  /** 打开云端 V2 AI 生图/加工面板（main 主画布自动写云端对话记录，子画布走本地隔离） */
  onOpenCloudGenerate?(params: {
    readonly boardId: string;
    readonly isMainBoard: boolean;
    readonly selectedNode?: CanonicalCanvasElement;
    readonly worldX: number;
    readonly worldY: number;
  }): void;
  /** 拖拽或粘贴本地图片/音频到画布视口，落盘并直接创建节点 */
  importDroppedMedia?(params: {
    readonly boardId: string;
    readonly filename: string;
    readonly mimeType: string;
    readonly base64Data: string;
    readonly worldX: number;
    readonly worldY: number;
    readonly width?: number;
    readonly height?: number;
  }): Promise<{ readonly board: CanonicalCanvasBoard; readonly addedElement?: CanonicalCanvasElement }>;
  /** 打开或切换画布内嵌「小美 Agent」侧边对话抽屉，并可选附带画布选中节点作为参考图 */
  onOpenXiaomeiAgent?(params: {
    readonly boardId: string;
    readonly referenceElementIds?: readonly string[];
    readonly toggleIfNoRefs?: boolean;
  }): void;
  /** 统一打开/切换右侧创作面板并路由到指定 V2 专业模式或小美模式（对齐 nano-banana-webapp） */
  onLaunchCreationMode?(params: {
    readonly boardId: string;
    readonly mode: CanvasCreationModeId;
    readonly workflow?: string;
    readonly openSettings?: boolean;
    readonly referenceElementIds?: readonly string[];
    readonly prefillPrompt?: string;
    readonly worldAnchor?: { readonly x: number; readonly y: number };
  }): void;
  /** 从 L0 空白画布启动台直接提交生成提示词 */
  onSubmitLaunchpadPrompt?(params: {
    readonly boardId: string;
    readonly prompt: string;
    readonly worldAnchor: { readonly x: number; readonly y: number };
  }): void;
  /** 从元素浮动工具条 / 左轨 / 右键菜单触发单图 AI 加工工具 */
  onRunImageTool?(params: {
    readonly boardId: string;
    readonly tool: Extract<CanvasFeatureAction, { kind: "run-image-tool" }>["tool"];
    readonly element: CanonicalCanvasElement;
    readonly worldAnchor: { readonly x: number; readonly y: number };
  }): void;
  /** 通知宿主画布交互忙碌状态（拖拽/缩放期间暂缓远端重绘，对齐 useCanvasSync.isUserBusy） */
  onInteractionBusyChange?(busy: boolean): void;
  /** 小美 Agent 抽屉当前是否展开（用于高亮画布右上角小美按钮） */
  readonly xiaomeiOpen?: boolean;
  /** 小美 Agent 当前是否有在途生成任务（用于按钮脉动提示） */
  readonly xiaomeiRunning?: boolean;
}

/** 画布与子工坊完整双语文案结构 */
export interface CanvasWorkbenchCopy {
  readonly addGddBtn: string;
  readonly addTableBtn: string;
  readonly addPixelBtn: string;
  readonly addAnimBtn: string;
  readonly addSpineBtn: string;
  readonly addAudioBtn: string;
  readonly addUiBtn: string;
  readonly addMapBtn: string;
  readonly groupBtn: string;
  readonly deleteBtn: string;
  readonly mentionInChatBtn: string;
  readonly importCloudBtn: string;
  readonly fitViewBtn: string;
  readonly saveBtn: string;
  readonly savingBtn: string;
  readonly closeBtn: string;
  readonly doubleClickToOpenHint: string;
  readonly culledStatsPrefix: string;
  readonly unsavedBadge: string;
  readonly syncedBadge: string;
  readonly gddModalTitle: string;
  readonly gddPreviewTab: string;
  readonly gddSplitHint: string;
  readonly tableModalTitle: string;
  readonly addRowBtn: string;
  readonly addColBtn: string;
  readonly pasteTsvPlaceholder: string;
  readonly applyTsvBtn: string;
  readonly derivedCsvLabel: string;
  readonly pixelModalTitle: string;
  readonly animModalTitle: string;
  readonly spineModalTitle: string;
  readonly audioModalTitle: string;
  readonly uiModalTitle: string;
  readonly mapModalTitle: string;
  readonly compileGodotBtn: string;
  readonly bakingGodotBtn: string;
  readonly savedSourceNoticePrefix: string;
  readonly compiledNoticePrefix: string;
  readonly pixelCheckClean: string;
  readonly pixelCheckIssues: string;
  readonly pixelAutoFixBtn: string;
  readonly addLayerBtn: string;
  readonly addFrameBtn: string;
  readonly duplicateFrameBtn: string;
  readonly playBtn: string;
  readonly pauseBtn: string;
  readonly spineRuntimeStock: string;
  readonly spineRuntimeExtension: string;
  readonly cloudImportTitle: string;
  readonly cloudImportEmpty: string;
  readonly cloudImportAction: string;
  readonly readOnlyFallbackNotice: string;
  readonly uiTextLabel: string;
  readonly uiValueLabel: string;
  readonly uiColorLabel: string;
  readonly mapWaterLabel: string;
  readonly mapGrassLabel: string;
  readonly mapPathLabel: string;
  readonly mapWallLabel: string;
  readonly mapFillModeLabel: string;
  readonly advMotionTagLabel: string;
  readonly advTargetFpsLabel: string;
  readonly advOutpaintMarginLabel: string;
  readonly advWorkflowDagLabel: string;
  readonly saveToLibraryBtn: string;
  readonly savedToLibraryBtn: string;
  readonly dropLibraryHint: string;
  readonly cloudGenerateBtn: string;
  readonly emptyCanvasTitle: string;
  readonly quickCardGdd: string;
  readonly quickCardTable: string;
  readonly quickCardPixel: string;
  readonly quickCardAi: string;
  readonly quickCardAudio: string;
  readonly xiaomeiBtn: string;
  readonly xiaomeiSendRefBtn: string;
  readonly quickCardXiaomei: string;
  readonly quickCardUpload: string;
  readonly toolSelectLabel: string;
  readonly toolPanLabel: string;
  readonly toolAddLabel: string;
  readonly toolUploadLabel: string;
  readonly duplicateBtn: string;
  readonly openWorkshopBtn: string;
  readonly dropFileHint: string;
}

export const ZH_CN_CANVAS_COPY: CanvasWorkbenchCopy = {
  addGddBtn: "+ 策划案",
  addTableBtn: "+ 数值表",
  addPixelBtn: "+ 像素画",
  addAnimBtn: "+ 帧动画",
  addSpineBtn: "+ 骨骼",
  addAudioBtn: "+ 音效",
  addUiBtn: "+ UI 布局",
  addMapBtn: "+ 瓦片地图",
  groupBtn: "编组 (Ctrl+G)",
  deleteBtn: "删除选中",
  mentionInChatBtn: "@引用到对话",
  importCloudBtn: "导入云画布",
  fitViewBtn: "归中",
  saveBtn: "保存 (Ctrl+S)",
  savingBtn: "保存中...",
  closeBtn: "关闭",
  doubleClickToOpenHint: "双击打开编辑",
  culledStatsPrefix: "视口渲染节点",
  unsavedBadge: "未保存草稿",
  syncedBadge: "已同步磁盘",
  gddModalTitle: "GDD 策划案双向编辑器",
  gddPreviewTab: "实时预览",
  gddSplitHint: "直接读写本地工程 design/*.md，乐观锁防并发覆盖。",
  tableModalTitle: "结构化数值策划表编辑器",
  addRowBtn: "+ 新增行",
  addColBtn: "+ 新增列",
  pasteTsvPlaceholder: "在此粘贴 Excel / CSV / TSV 文本后一键导入...",
  applyTsvBtn: "导入文本表格",
  derivedCsvLabel: "单向派生 CSV 路径：",
  pixelModalTitle: "像素精修与分层绘制工坊",
  animModalTitle: "精灵序列帧与特效动画工坊",
  spineModalTitle: "Spine 2D 骨骼绑定与动作调优工坊",
  audioModalTitle: "8-bit 合成与游戏音效工坊",
  uiModalTitle: "游戏 UI 布局与 Godot Control 烘焙工坊",
  mapModalTitle: "Dual-Grid 双网格瓦片地图工坊",
  compileGodotBtn: "烘焙 Godot 资源",
  bakingGodotBtn: "烘焙中...",
  savedSourceNoticePrefix: "已保存源工程：",
  compiledNoticePrefix: "已烘焙 Godot 资源：",
  pixelCheckClean: "像素网格质检通过",
  pixelCheckIssues: "发现半透明杂边或噪点",
  pixelAutoFixBtn: "FFT 自动吸附净边",
  addLayerBtn: "+ 新图层",
  addFrameBtn: "+ 新帧",
  duplicateFrameBtn: "复制当前帧",
  playBtn: "播放",
  pauseBtn: "暂停",
  spineRuntimeStock: "标准 Godot 4.6 SpriteFrames (免插件默认)",
  spineRuntimeExtension: "godot-spine GDExtension 原生骨骼",
  cloudImportTitle: "从 Meowa 云端导入已有画布项目",
  cloudImportEmpty: "当前云账号下暂无云端画布项目，或尚未登录云账号。",
  cloudImportAction: "导入到本地工作区",
  readOnlyFallbackNotice: "受保护节点（只读透传）",
  uiTextLabel: "显示文本",
  uiValueLabel: "当前进度值",
  uiColorLabel: "底板色值",
  mapWaterLabel: "水域",
  mapGrassLabel: "草地",
  mapPathLabel: "道路",
  mapWallLabel: "石墙",
  mapFillModeLabel: "油漆桶区域填充",
  advMotionTagLabel: "关键帧 / 局部区域运动描述",
  advTargetFpsLabel: "目标帧率 (FPS)",
  advOutpaintMarginLabel: "智能扩图外延边距 (px)",
  advWorkflowDagLabel: "V2 异步资产管线 DAG 节点序列",
  saveToLibraryBtn: "收藏到我的素材",
  savedToLibraryBtn: "已入个人库",
  dropLibraryHint: "松开即可将素材复制到工程并放入画布",
  cloudGenerateBtn: "AI 云生图",
  emptyCanvasTitle: "点击下方快速创建画布节点",
  quickCardGdd: "新建策划案",
  quickCardTable: "新建数值表",
  quickCardPixel: "绘制像素精灵",
  quickCardAi: "AI 云生图",
  quickCardAudio: "生成 8-bit 音效",
  xiaomeiBtn: "小美 Agent",
  xiaomeiSendRefBtn: "发给小美",
  quickCardXiaomei: "问小美生成",
  quickCardUpload: "导入本地图片",
  toolSelectLabel: "选择工具 (V)",
  toolPanLabel: "抓手平移 (H / 空格)",
  toolAddLabel: "新建画布节点",
  toolUploadLabel: "导入本地图片/音频",
  duplicateBtn: "复制 (Ctrl+D)",
  openWorkshopBtn: "编辑",
  dropFileHint: "松开即可将本地图片/音频直接放到画布",
};

export const EN_US_CANVAS_COPY: CanvasWorkbenchCopy = {
  addGddBtn: "+ GDD Doc",
  addTableBtn: "+ Data Table",
  addPixelBtn: "+ Pixel Sprite",
  addAnimBtn: "+ Sprite Anim",
  addSpineBtn: "+ Spine Rig",
  addAudioBtn: "+ 8-bit SFX",
  addUiBtn: "+ UI Layout",
  addMapBtn: "+ Tilemap",
  groupBtn: "Group (Ctrl+G)",
  deleteBtn: "Delete",
  mentionInChatBtn: "@Mention in Chat",
  importCloudBtn: "Import Cloud Canvas",
  fitViewBtn: "Fit View",
  saveBtn: "Save (Ctrl+S)",
  savingBtn: "Saving...",
  closeBtn: "Close",
  doubleClickToOpenHint: "Double-click to open",
  culledStatsPrefix: "Visible nodes",
  unsavedBadge: "Unsaved Draft",
  syncedBadge: "Synced to Disk",
  gddModalTitle: "Game Design Document (GDD) Bidirectional Editor",
  gddPreviewTab: "Live Preview",
  gddSplitHint: "Directly bound to workspace design/*.md with SHA-256 optimistic concurrency.",
  tableModalTitle: "Game Balance Data Table Editor",
  addRowBtn: "+ Add Row",
  addColBtn: "+ Add Column",
  pasteTsvPlaceholder: "Paste TSV / CSV cells from spreadsheet here...",
  applyTsvBtn: "Import Delimited Text",
  derivedCsvLabel: "Derived CSV output path:",
  pixelModalTitle: "Layered Pixel Art & Grid Fixer Workshop",
  animModalTitle: "Sprite & VFX Frame Animation Workshop",
  spineModalTitle: "Spine 2D Bone Rig & Pose Workshop",
  audioModalTitle: "Retro 8-bit Synth & Game Audio Studio",
  uiModalTitle: "Game UI Layout & Godot Control Exporter",
  mapModalTitle: "Dual-Grid Autotile Map Workshop",
  compileGodotBtn: "Bake Godot Assets",
  bakingGodotBtn: "Baking...",
  savedSourceNoticePrefix: "Saved source:",
  compiledNoticePrefix: "Baked Godot assets:",
  pixelCheckClean: "Pixel Grid Clean",
  pixelCheckIssues: "Stray alpha or palette noise detected",
  pixelAutoFixBtn: "Auto-Snap & Clean Grid",
  addLayerBtn: "+ Layer",
  addFrameBtn: "+ Frame",
  duplicateFrameBtn: "Duplicate Frame",
  playBtn: "Play",
  pauseBtn: "Pause",
  spineRuntimeStock: "Stock Godot 4.6 SpriteFrames (Default, Zero Extension)",
  spineRuntimeExtension: "godot-spine GDExtension Native Skeleton",
  cloudImportTitle: "Import Existing Canvas Project from Meowa Cloud",
  cloudImportEmpty: "No cloud canvas projects found or cloud account is signed out.",
  cloudImportAction: "Import into Workspace",
  readOnlyFallbackNotice: "Protected Canonical Node (Read-only)",
  uiTextLabel: "Display Text",
  uiValueLabel: "Progress Value",
  uiColorLabel: "Panel Color",
  mapWaterLabel: "Water",
  mapGrassLabel: "Grass",
  mapPathLabel: "Path",
  mapWallLabel: "Wall",
  mapFillModeLabel: "Flood Fill Tool",
  advMotionTagLabel: "Keyframe / Region Motion Tag",
  advTargetFpsLabel: "Target FPS",
  advOutpaintMarginLabel: "Outpaint Margin (px)",
  advWorkflowDagLabel: "V2 Async Pipeline DAG Steps",
  saveToLibraryBtn: "Save to My Library",
  savedToLibraryBtn: "Saved to Library",
  dropLibraryHint: "Drop to copy asset into project and place on canvas",
  cloudGenerateBtn: "AI Generate",
  emptyCanvasTitle: "Create your first canvas node",
  quickCardGdd: "Design Doc",
  quickCardTable: "Balance Table",
  quickCardPixel: "Pixel Sprite",
  quickCardAi: "AI Generate",
  quickCardAudio: "8-bit SFX",
  xiaomeiBtn: "Xiaomei Agent",
  xiaomeiSendRefBtn: "Ask Xiaomei",
  quickCardXiaomei: "Ask Xiaomei",
  quickCardUpload: "Import Image",
  toolSelectLabel: "Select Tool (V)",
  toolPanLabel: "Hand / Pan (H / Space)",
  toolAddLabel: "Add Canvas Node",
  toolUploadLabel: "Import Image / Audio",
  duplicateBtn: "Duplicate (Ctrl+D)",
  openWorkshopBtn: "Edit",
  dropFileHint: "Drop local image or audio onto the canvas",
};
