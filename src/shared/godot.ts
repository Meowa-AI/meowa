// Godot 4.6 实时预览、运行时探针试玩、引擎路径设置与双通道场景结构读写的跨进程共享契约

/** 工作区内扫描发现的单个 Godot 工程候选条目 */
export interface GodotProjectCandidate {
  readonly projectRoot: string;
  readonly relativePath: string;
  readonly name: string;
  readonly mainScene: string | null;
}

/** Godot 预览渲染承载模式：离屏视频流（跨平台默认）、Windows 原生 HWND 子窗口嵌入、或独立浮动窗口 */
export type GodotPreviewMode = "stream" | "native-hwnd" | "detached";

/** Godot 预览进程的生命周期状态枚举 */
export type GodotPreviewLifecycleState =
  | "stopped"
  | "importing"
  | "embedded-active"
  | "embedded-hwnd"
  | "detached-floating";

/** 采集自 Godot 标准输出、标准错误与守护进程的诊断日志项 */
export interface GodotDiagnosticEntry {
  readonly timestampIso: string;
  readonly stream: "stdout" | "stderr" | "daemon";
  readonly level: "info" | "warning" | "error";
  readonly message: string;
}

/** 视口物理像素尺寸描述，用于启动期或窗口缩放时同步离屏渲染分辨率 */
export interface GodotPreviewBounds {
  readonly width: number;
  readonly height: number;
}

/** 桌面端原生 HWND 子窗口嵌入的裁剪布局与视口比例描述 */
export interface GodotNativeWindowLayout {
  readonly bounds: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly visible: boolean;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
}

/** Electron 预加载层暴露给渲染进程的 Godot 原生子窗口嵌入桥接契约 */
export interface DesktopGodotWindowBridge {
  readonly supported: boolean;
  attach(
    projectId: string,
    attachment: string,
    target: { readonly pid: number; readonly windowHandle?: number | null },
    layout: GodotNativeWindowLayout,
  ): Promise<boolean>;
  layout(projectId: string, attachment: string, layout: GodotNativeWindowLayout): Promise<void>;
  detach(projectId: string, attachment: string): Promise<void>;
  focusChild?(projectId: string): Promise<void>;
  focusHost(): Promise<void>;
}

/** 单个项目当前的 Godot 实时预览与外部桥接状态快照 */
export interface GodotPreviewStatus {
  readonly lifecycleState: GodotPreviewLifecycleState;
  readonly previewMode: GodotPreviewMode;
  readonly runningPid: number | null;
  /** 原生窗口句柄（Windows HWND 整数），供桌面端 SetParent 精确零竞态挂载 */
  readonly windowHandle: number | null;
  readonly projectRoot: string | null;
  readonly scenePath: string | null;
  /** 相对于守护进程根路径的二进制帧流路径（含一次性会话鉴权口令） */
  readonly streamWsPath: string | null;
  /** 当守护进程监听在本地回环端口时可直接连接的 ws://127.0.0.1:<port>/... 完整地址 */
  readonly streamWsUrl: string | null;
  readonly godotBinaryAvailable: boolean;
  readonly godotBinaryPath: string | null;
  readonly configuredGodotPath: string | null;
  readonly externalEditorConnected: boolean;
  readonly externalOpenScenes: readonly string[];
  readonly externalDirtyScenes: readonly string[];
  readonly playtestBridgeConnected: boolean;
}

/** 全局 Godot 引擎路径设置与探测快照 */
export interface GodotEngineSettingsStatus {
  readonly configuredPath: string | null;
  readonly resolvedPath: string | null;
  readonly available: boolean;
}

/** 无头限帧冒烟检查（--headless --quit-after N）的结构化返回结果 */
export interface GodotHeadlessSmokeResult {
  readonly ok: boolean;
  readonly exitCode: number;
  readonly frames: number;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  readonly output: string;
}

/** 运行时探针采集的单个场景节点状态摘要 */
export interface GodotRuntimeNodeState {
  readonly path: string;
  readonly type: string;
  readonly visible?: boolean;
  readonly globalPosition?: { readonly x: number; readonly y: number };
  readonly velocity?: { readonly x: number; readonly y: number };
  readonly currentAnimation?: string;
  readonly properties?: Readonly<Record<string, string | number | boolean>>;
}

/** 运行时探针采集的完整场景帧快照 */
export interface GodotRuntimeSnapshot {
  readonly frame: number;
  readonly fps: number;
  readonly scenePath: string;
  readonly nodes: readonly GodotRuntimeNodeState[];
  readonly customSnapshot?: Readonly<Record<string, unknown>>;
}

/** AI 主动试玩剧本支持的单步输入动作联合类型 */
export type GodotPlaytestStep =
  | {
      readonly kind: "action";
      readonly action: string;
      readonly pressed?: boolean;
      readonly durationMs?: number;
    }
  | {
      readonly kind: "key";
      readonly keycode: string;
      readonly pressed?: boolean;
      readonly durationMs?: number;
    }
  | {
      readonly kind: "mouse_click";
      readonly x: number;
      readonly y: number;
      readonly button?: "left" | "right" | "middle";
      readonly durationMs?: number;
    }
  | {
      readonly kind: "wait";
      readonly durationMs: number;
    };

/** 试玩动作执行完毕后的场景节点属性断言定义 */
export interface GodotPlaytestAssertion {
  readonly nodePath: string;
  readonly property: string;
  readonly operator: "==" | "!=" | ">" | ">=" | "<" | "<=";
  readonly expected: number | string | boolean;
}

/** 单条试玩断言的评估明细 */
export interface GodotPlaytestAssertionResult {
  readonly assertion: GodotPlaytestAssertion;
  readonly passed: boolean;
  readonly actualValue: unknown;
  readonly detail: string;
}

/** 多步试玩动作与断言校验的完整执行结果 */
export interface GodotPlaytestResult {
  readonly ok: boolean;
  readonly stepsExecuted: number;
  readonly snapshot: GodotRuntimeSnapshot | null;
  readonly capturedFramePngBase64: string | null;
  readonly newErrors: readonly string[];
  readonly assertionResults: readonly GodotPlaytestAssertionResult[];
}

/** 解析自 .tscn 文本场景的单个节点结构信息 */
export interface TscnSceneNodeInfo {
  readonly name: string;
  readonly type: string;
  readonly parent: string | null;
  readonly path: string;
  readonly instanceExtId?: string;
  readonly scriptExtId?: string;
  readonly properties: Readonly<Record<string, string>>;
}

/** 解析自 .tscn 文本场景的完整资源与节点层级树 */
export interface ParsedTscnSceneTree {
  readonly format: number;
  readonly extResources: ReadonlyArray<{
    readonly id: string;
    readonly type: string;
    readonly path: string;
  }>;
  readonly nodes: readonly TscnSceneNodeInfo[];
}

/** 通道 A（外部编辑器内存 UndoRedo）与通道 B（离线磁盘原子写入）同构支持的节点修改指令 */
export type SceneNodeOperation =
  | {
      readonly op: "add_node";
      readonly parent_path?: string;
      readonly node_name: string;
      readonly node_type: string;
      readonly properties?: Readonly<Record<string, string | number | boolean>>;
    }
  | {
      readonly op: "remove_node";
      readonly node_path: string;
    }
  | {
      readonly op: "set_property";
      readonly node_path: string;
      readonly property: string;
      readonly value: string | number | boolean;
    }
  | {
      readonly op: "attach_script";
      readonly node_path: string;
      readonly script_path: string;
    };

/** 场景修改路由通道类型 */
export type SceneMutationRoute = "plugin-memory-undoredo" | "disk-tscn-direct";
