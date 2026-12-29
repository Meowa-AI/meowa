// Meowa 视频核心数据契约（v2.0）：零外部依赖纯 TypeScript
// 涵盖整数帧统一时基、导演分镜 ShotPlan、游戏演出语义 PerformanceSpec、资产槽位状态机、
// 不可变 VideoRevision / RenderManifest、语义多语种覆盖包与四态分层质检报告。

/** 支持的视频主时基帧率（避免浮点数毫秒误差，内部作者时间轴一律用整数帧） */
export type VideoFps = 30 | 60;

/** 左闭右开整数帧区间 [startFrame, endFrameExclusive) */
export interface FrameSpan {
  /** 起始帧（包含，>= 0 的整数） */
  readonly startFrame: number;
  /** 结束帧（不包含，> startFrame 的整数） */
  readonly endFrameExclusive: number;
  /** 源素材起始帧偏移（默认 0） */
  readonly sourceStartFrame?: number;
}

/** 支持的画质档位（默认草稿 720p，正式 1080p，高画质 1440p 可选） */
export type VideoQualityPreset = "720p" | "1080p" | "1440p";

/** 视频工程资产与画面来源诚实标识（严禁把网页或模拟演出冒充桌面真机） */
export type VideoSourceProvenance =
  | "desktop-live"
  | "web-fixture"
  | "showcase"
  | "godot-movie"
  | "user-import"
  | "hybrid";

/** 渲染采样模式（像素风资产强制 nearest 整数倍锐利缩放） */
export type VideoSamplingMode = "nearest" | "linear";

/** 首版 6 个参数化内置 Clip 类型（首版严禁项目级自定义 TSX / command 执行） */
export type BuiltinClipType =
  | "media"
  | "capture-stage"
  | "game-stage-2d"
  | "paperdoll-showcase"
  | "caption"
  | "mosaic-logo-outro";

/** 转场类型（异源切换推荐 crossfade 并严格按整数帧重叠对齐） */
export type ClipTransitionType = "cut" | "crossfade" | "slide-left" | "slide-up";

export interface ClipTransitionSpec {
  readonly type: ClipTransitionType;
  /** 过渡持续帧数（必须为 >= 0 的整数） */
  readonly durationFrames: number;
}

/** 逻辑轨道分类 */
export type VideoTrackKind = "video" | "overlay" | "caption" | "audio";

/** 5 轨音频总线（48kHz 统一时基） */
export type AudioBusKind = "voice" | "music" | "game_audio" | "sfx" | "ambience";

/** 音频混合配置 */
export interface VideoAudioMixConfig {
  readonly sampleRateHz: 48000;
  /** 目标综合响度（含人声推荐 -14 LUFS，纯配乐推荐 -16 LUFS） */
  readonly targetLufs: number;
  /** 真峰值上限（默认 -1.5 dBTP） */
  readonly maxTruePeakDbtp: number;
  /** 背景音乐默认增益（0..1） */
  readonly musicVolume: number;
  /** 配音存在时是否启用侧链闪避 */
  readonly duckMusicOnVoice: boolean;
}

/** 单个动作事件（驱动视觉特效、顿帧、震屏、闪白与音效同步联动） */
export interface ActorActionEvent {
  /** 在该动作循环内的相对帧下标（0-indexed） */
  readonly frame: number;
  readonly type: "impact" | "cast" | "footstep" | "flash" | "knockback";
  /** 可选挂点名称（如 weapon_tip / center / feet） */
  readonly socket?: string;
  /** 命中顿帧帧数（仅 impact 生效，建议 2~5 帧） */
  readonly hitStopFrames?: number;
  /** 镜头冲击震屏像素强度 */
  readonly shakePx?: number;
  /** 同步触发的音效 URI（canvas:// / workspace:// / slot://） */
  readonly sfxUri?: string;
  /** 同步触发的技能特效 assetId */
  readonly fxAssetId?: string;
}

/** 角色动作片段定义 */
export interface ActorActionSpec {
  /** 精灵表中的帧索引数组（0-indexed，按行列扫描顺序） */
  readonly frames: readonly number[];
  /** 该动作自身播放帧率 */
  readonly fps: number;
  readonly loop: boolean;
  /** 每个跑步循环前进的逻辑像素距离（用于防滑步速度耦合） */
  readonly stridePxPerCycle?: number;
  /** 脚掌着地帧列表（用于同步脚步音效与扬尘） */
  readonly footContacts?: readonly number[];
  /** 动作内的关键事件列表 */
  readonly events?: readonly ActorActionEvent[];
}

/** 精灵帧网格描述 */
export interface SpriteGridSpec {
  readonly rows: number;
  readonly columns: number;
  readonly frameCount: number;
  readonly fps?: number;
}

/** 演出语义：角色档案（存在视频工程侧，不污染 Canonical CanvasElement） */
export interface ActorProfile {
  readonly kind: "actor";
  readonly assetId: string;
  readonly label: string;
  readonly sourceUri: string;
  readonly pinnedSha256?: string;
  readonly sampling: VideoSamplingMode;
  readonly frameGrid?: SpriteGridSpec;
  /** 归一化脚底锚点 [x, y]（默认 [0.5, 0.92] 落地） */
  readonly pivot: readonly [number, number];
  /** 素材默认朝向 */
  readonly facing: "left" | "right";
  /** 逻辑参考缩放比例（像素画建议整数倍） */
  readonly scale?: number;
  readonly actions: Readonly<Record<string, ActorActionSpec>>;
  /** 推断置信度（低置信度时在审片前提示用户确认） */
  readonly confidence?: number;
}

/** 演出语义：舞台与视差地图档案 */
export interface StageProfile {
  readonly kind: "stage";
  readonly assetId: string;
  readonly label: string;
  /** 逻辑地面高度（0..1 归一化纵坐标，默认 0.78） */
  readonly groundY: number;
  readonly layers: ReadonlyArray<{
    readonly sourceUri: string;
    readonly pinnedSha256?: string;
    readonly depth: number;
    readonly loopable: boolean;
    readonly sampling: VideoSamplingMode;
  }>;
  readonly safeArea?: {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
  };
}

/** 演出语义：技能特效档案 */
export interface FxProfile {
  readonly kind: "fx";
  readonly assetId: string;
  readonly label: string;
  readonly sourceUri: string;
  readonly pinnedSha256?: string;
  readonly sampling: VideoSamplingMode;
  readonly frameGrid?: SpriteGridSpec;
  readonly blend: "normal" | "screen" | "lighter";
  readonly anchor: readonly [number, number];
  readonly contactFrame: number;
  readonly fps: number;
  readonly direction?: "left" | "right" | "radial";
}

export type PerformanceProfile = ActorProfile | StageProfile | FxProfile;

/** 演出语义文档（performance.json） */
export interface PerformanceSpecDocument {
  readonly schemaVersion: 1;
  readonly profiles: Readonly<Record<string, PerformanceProfile>>;
}

/** 合法刻意闪光区间（向质检声明技能爆光/受击闪白区间，防止 0 闪烁检测误报） */
export interface IntentionalFlashSpan {
  readonly startFrame: number;
  readonly endFrameExclusive: number;
  readonly reason: string;
}

/** 导演分镜计划单镜头条目 */
export interface ShotPlanItem {
  readonly shotId: string;
  readonly title: string;
  /** 创作目的（如：黄金开场钩子 / 空间建立 / 核心战斗高潮 / 品牌定格） */
  readonly purpose: string;
  readonly subject: string;
  readonly action: string;
  readonly cameraIntent: string;
  readonly targetDurationFrames: number;
  readonly clipIds: readonly string[];
  readonly assetDeps: readonly string[];
  readonly audioCues?: readonly string[];
  readonly successCriteria?: string;
}

/** 导演分镜计划（shot-plan.json） */
export interface ShotPlanDocument {
  readonly schemaVersion: 1;
  readonly title: string;
  readonly targetTotalFrames: number;
  readonly bpm?: number;
  readonly beatFrames?: readonly number[];
  readonly capabilityTier: MediaCapabilityTier;
  readonly shots: readonly ShotPlanItem[];
}

/** 槽位状态机（占位仅可进入草稿，默认阻断正式交付） */
export type SlotLifecycleState =
  | "empty"
  | "placeholder"
  | "generating"
  | "generated"
  | "validating"
  | "ready"
  | "failed"
  | "needs-review";

/** 单个资产槽位条目（支持占位先行、装配校验与热替换） */
export interface VideoAssetSlot {
  readonly id: string;
  readonly label: string;
  readonly kind: "image" | "sprite-sheet" | "audio" | "video" | "paperdoll-outfit";
  readonly state: SlotLifecycleState;
  readonly sourceUri: string | null;
  readonly placeholderUri?: string | null;
  readonly pinnedSha256?: string;
  readonly sampling: VideoSamplingMode;
  /** 期望画布尺寸 [width, height]（防占位图与正式图比例跳位） */
  readonly canvasSize?: readonly [number, number];
  /** 归一化锚点 [x, y] */
  readonly pivot?: readonly [number, number];
  readonly frameGrid?: SpriteGridSpec;
  readonly rigId?: string;
  readonly requiredParts?: readonly string[];
  readonly validation?: {
    readonly complete: boolean;
    readonly registrationPassed: boolean;
    readonly notes?: string;
  };
}

/** 槽位注册表文档（slots.json） */
export interface SlotRegistryDocument {
  readonly schemaVersion: 1;
  readonly slots: Readonly<Record<string, VideoAssetSlot>>;
}

/** 单条时间轴片段（严格使用稳定 clipId 与整数帧区间） */
export interface VideoClip extends FrameSpan {
  readonly id: string;
  readonly type: BuiltinClipType;
  readonly label?: string;
  readonly shotId?: string;
  /** 可选关联录制资产 ID */
  readonly assetRef?: string;
  readonly transitionIn?: ClipTransitionSpec;
  readonly transitionOut?: ClipTransitionSpec;
  /** 仅音频轨使用 */
  readonly audioBus?: AudioBusKind;
  readonly volume?: number;
  readonly fadeInFrames?: number;
  readonly fadeOutFrames?: number;
  /** 参数化组件配置（严禁包含可执行代码或命令） */
  readonly props: Readonly<Record<string, unknown>>;
}

/** 单条轨道 */
export interface VideoTrack {
  readonly id: string;
  readonly name: string;
  readonly kind: VideoTrackKind;
  readonly muted?: boolean;
  readonly hidden?: boolean;
  readonly locked?: boolean;
  readonly clips: readonly VideoClip[];
}

/** 语义节拍条目（用于按语种编译时间轴并支持配音时长驱动停留） */
export interface SemanticBeatItem {
  readonly id: string;
  readonly shotId: string;
  readonly clipId: string;
  readonly textKey: string;
  readonly anchorEvent?: string;
  /** 操作后最少稳定停留帧数（例如 30fps 下 42 帧 = 1.4s） */
  readonly minHoldFrames: number;
  readonly timingPolicy: "fixed-duration" | "fit-content";
  /** 可选：该语种实际配音长度（帧），存在时自动拉齐停留时长 */
  readonly audioDurationFrames?: number;
}

/** 质量与节奏约束策略 */
export interface VideoQaPolicy {
  readonly requiredLocales: readonly string[];
  /** 分语种独立语速上限（中文按字/秒，英文按词/秒，日文按假名汉字/秒） */
  readonly maxReadingRateByLocale: Readonly<Record<string, number>>;
  readonly minPostActionHoldFrames: number;
  /** UI 录屏严格检测闪烁，游戏 PV 允许声明 intentionalFlash 豁免 */
  readonly auditProfile: "ui-strict" | "game-pv";
  readonly autoAlignCrossfadeOverlap: boolean;
  /** 正式交付（1080p/1440p）禁止存在 placeholder 槽位 */
  readonly forbidPlaceholdersInFormalDelivery: boolean;
}

/** 品牌视觉配置 */
export interface VideoBrandConfig {
  readonly name: string;
  readonly accent: string;
  readonly logoUri?: string;
}

/** 主视频工程文档（.meowa/videos/<slug>/project.json，v2） */
export interface VideoProjectDocument {
  readonly version: 2;
  readonly slug: string;
  readonly title: string;
  /** 工程修订号（每次成功写入单调递增，供 video_project_patch 乐观锁校验） */
  readonly revision: number;
  readonly defaultLocale: string;
  readonly locales: readonly string[];
  readonly provenance: VideoSourceProvenance;
  readonly video: {
    readonly width: number;
    readonly height: number;
    readonly fps: VideoFps;
    readonly background: string;
  };
  readonly audioMix: VideoAudioMixConfig;
  readonly brand: VideoBrandConfig;
  readonly qaPolicy: VideoQaPolicy;
  readonly intentionalFlashSpans: readonly IntentionalFlashSpan[];
  readonly semanticBeats: readonly SemanticBeatItem[];
  readonly tracks: readonly VideoTrack[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** 单条译文覆盖（携带原文哈希 sourceHash，原文修改后自动标过期） */
export interface LocaleClipOverride {
  readonly startFrame?: number;
  readonly endFrameExclusive?: number;
  readonly sourceStartFrame?: number;
  readonly assetRef?: string;
  readonly sourceHash?: string;
  readonly audioDurationFrames?: number;
  readonly props?: Readonly<Record<string, unknown>>;
}

/** 语言维度拆分后的极薄覆盖包（locales/<lang>.json） */
export interface LocaleOverlayDocument {
  readonly schemaVersion: 1;
  readonly locale: string;
  readonly title?: string;
  /** 语言维度明确拆分，严禁缺目标语种录屏时静默回退中文画面 */
  readonly localeChannels: {
    readonly uiLocale: string;
    readonly captureLocale: string;
    readonly captionLocale: string;
    readonly voiceLocale?: string;
    readonly allowOriginalUiNotice?: boolean;
  };
  readonly timingMode: "fixed-duration" | "fit-content";
  readonly allowlistTerms?: readonly string[];
  readonly assetOverrides: Readonly<Record<string, string>>;
  readonly clipOverrides: Readonly<Record<string, LocaleClipOverride>>;
}

/** 不可变渲染输入素材条目 */
export interface FrozenRenderAsset {
  readonly key: string;
  readonly sourceUri: string;
  readonly sha256: string;
  /** 相对于 RenderManifest 根目录的只读素材路径（Worker 仅读此包，不接触 Daemon） */
  readonly bundleRelativePath: string;
  readonly mimeType: string;
  readonly sampling: VideoSamplingMode;
  readonly width?: number;
  readonly height?: number;
  readonly frameGrid?: SpriteGridSpec;
}

/** 不可变单次渲染清单（冻结后绝不再解析任何动态引用） */
export interface RenderManifest {
  readonly schemaVersion: 1;
  readonly manifestId: string;
  readonly manifestSha256: string;
  readonly projectSlug: string;
  readonly revisionId: string;
  readonly projectRevision: number;
  readonly baseProjectCommitSeq: number;
  readonly templateVersion: string;
  readonly runtimeVersion: string;
  readonly seed: number;
  readonly locale: string;
  readonly quality: VideoQualityPreset;
  readonly width: number;
  readonly height: number;
  readonly fps: VideoFps;
  readonly durationFrames: number;
  readonly showCaptions: boolean;
  readonly background: string;
  readonly provenance: VideoSourceProvenance;
  readonly brand: VideoBrandConfig;
  readonly audioMix: VideoAudioMixConfig;
  readonly timelineHash: string;
  readonly scriptHash: string;
  readonly assetHashes: Readonly<Record<string, string>>;
  readonly intentionalFlashSpans: readonly IntentionalFlashSpan[];
  readonly performance: PerformanceSpecDocument;
  readonly tracks: readonly VideoTrack[];
  readonly assets: Readonly<Record<string, FrozenRenderAsset>>;
  readonly createdAt: string;
}

/** 质检四态诚实分级 */
export type AuditVerdict = "PASS" | "WARN" | "FAIL" | "NOT_CHECKED";

export interface VideoAuditIssue {
  readonly code: string;
  readonly severity: "error" | "warning" | "info";
  readonly category:
    | "static"
    | "capture"
    | "flicker"
    | "pacing"
    | "locale"
    | "audio"
    | "slots";
  readonly message: string;
  readonly frame?: number;
  readonly endFrame?: number;
  readonly clipId?: string;
  readonly locale?: string;
}

export interface VideoAuditCheckSummary {
  readonly name: string;
  readonly verdict: AuditVerdict;
  readonly scannedFrames?: number;
  readonly detail: string;
}

/** 结构化质检报告（audit-report.json） */
export interface VideoAuditReport {
  readonly schemaVersion: 1;
  readonly overallVerdict: AuditVerdict;
  readonly locale: string;
  readonly auditProfile: "ui-strict" | "game-pv";
  readonly revisionId: string;
  readonly manifestSha256: string;
  readonly videoSha256?: string;
  readonly totalFramesScanned: number;
  readonly checks: readonly VideoAuditCheckSummary[];
  readonly issues: readonly VideoAuditIssue[];
  readonly proofGridPath?: string;
  readonly shotStripPaths?: readonly string[];
  readonly auditedAt: string;
}

/** 素材演出能力评估等级 */
export type MediaCapabilityTier = "L0" | "L1" | "L2" | "L3";

export interface DiscoveredMediaItem {
  readonly uri: string;
  readonly kind:
    | "character-sheet"
    | "static-image"
    | "vfx-sheet"
    | "map-or-parallax"
    | "paperdoll"
    | "ui"
    | "audio"
    | "video"
    | "gdd-doc"
    | "data-table"
    | "scene-entry";
  readonly title: string;
  readonly boardId?: string;
  readonly elementId?: string;
  readonly relativePath?: string;
  readonly sha256?: string;
  readonly sampling: VideoSamplingMode;
  readonly width?: number;
  readonly height?: number;
  readonly frameGrid?: SpriteGridSpec;
  readonly estimatedPivot?: readonly [number, number];
  readonly promptExcerpt?: string;
}

/** 分页盘点结果（保护 Prompt Cache，严禁一次性把上百画布节点全文灌入上下文） */
export interface VideoMediaDiscoveryResult {
  readonly capabilityTier: MediaCapabilityTier;
  readonly recommendedFormat: string;
  readonly gaps: readonly string[];
  readonly totalCount: number;
  readonly page: number;
  readonly pageSize: number;
  readonly hasMore: boolean;
  readonly items: readonly DiscoveredMediaItem[];
  readonly summary: {
    readonly characters: number;
    readonly maps: number;
    readonly vfx: number;
    readonly audio: number;
    readonly videos: number;
    readonly gddDocs: number;
    readonly dataTables: number;
    readonly scenes: number;
  };
}

/** 异步持久化视频任务状态 */
export type VideoJobKind = "rehearse" | "capture" | "render" | "audit" | "mix_audio" | "export";

export type VideoJobState =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled";

export interface VideoLocaleDeliveryOutput {
  readonly locale: string;
  readonly quality: VideoQualityPreset;
  readonly revisionId: string;
  readonly manifestSha256: string;
  readonly scriptHash: string;
  readonly videoRelativePath: string;
  readonly cleanVideoRelativePath?: string;
  readonly srtRelativePath: string;
  readonly proofGridRelativePath?: string;
  readonly durationFrames: number;
  readonly fps: VideoFps;
  readonly auditReport?: VideoAuditReport;
  readonly generatedAt: string;
}

export interface VideoJobRecord {
  readonly jobId: string;
  readonly projectId: string;
  readonly videoSlug: string;
  readonly kind: VideoJobKind;
  readonly state: VideoJobState;
  readonly progress: number;
  readonly phase: string;
  readonly locales: readonly string[];
  readonly quality: VideoQualityPreset;
  readonly baseRevision: number;
  readonly baseProjectCommitSeq: number;
  readonly outputs: readonly VideoLocaleDeliveryOutput[];
  readonly error?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly finishedAt?: string;
}

/** 声明式 Patch 操作（严禁按数组下标改片段，强制使用稳定 clipId / shotId / slotId） */
export type VideoProjectPatchOp =
  | { readonly op: "set-meta"; readonly title?: string; readonly provenance?: VideoSourceProvenance; readonly locales?: readonly string[] }
  | { readonly op: "upsert-clip"; readonly trackId: string; readonly clip: VideoClip }
  | { readonly op: "update-clip"; readonly clipId: string; readonly patch: Partial<Omit<VideoClip, "id">> }
  | { readonly op: "delete-clip"; readonly clipId: string }
  | { readonly op: "split-clip"; readonly clipId: string; readonly splitFrame: number; readonly rightClipId: string }
  | { readonly op: "upsert-shot"; readonly shot: ShotPlanItem }
  | { readonly op: "delete-shot"; readonly shotId: string }
  | { readonly op: "upsert-performance"; readonly profile: PerformanceProfile }
  | { readonly op: "upsert-slot"; readonly slot: VideoAssetSlot }
  | { readonly op: "upsert-locale-overlay"; readonly overlay: LocaleOverlayDocument }
  | { readonly op: "set-intentional-flashes"; readonly spans: readonly IntentionalFlashSpan[] }
  | { readonly op: "set-semantic-beats"; readonly beats: readonly SemanticBeatItem[] };
