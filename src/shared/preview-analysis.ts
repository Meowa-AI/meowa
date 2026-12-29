// 游戏预览自动分析跨进程契约：基于工作区真实文件结构识别 Web / Godot / WebGL 导出与自定义 URL 预览目标
import type { GodotProjectCandidate } from "./godot.js";

/** 游戏预览标签页支持的预览运行类型 */
export type GamePreviewTargetType = "web" | "godot" | "url";

/** 自动分析给出的推荐预览类型（none 表示工程内尚未检测到可自动识别的预览入口） */
export type RecommendedPreviewTargetType = "web" | "godot" | "none";

/** 工作区内 Web / HTML5 / WebGL 工程特征摘要 */
export interface WebPreviewAnalysisSummary {
  readonly detected: boolean;
  /** 识别出的前端构建器或游戏框架名称（如 "Vite · Phaser"、"Vite · React"、"Vite"），纯静态页为 null */
  readonly frameworkLabel: string | null;
  /** 是否存在可运行的 package.json dev / start 脚本 */
  readonly hasDevScript: boolean;
  readonly devScriptName: "dev" | "start" | null;
  readonly packageRunner: "bun" | "pnpm" | "yarn" | "npm" | null;
  /** 是否声明了 npm 依赖但尚未安装 node_modules */
  readonly missingNodeModules: boolean;
  /** 工作区内包含 index.html 的静态目录相对路径列表 */
  readonly staticDirectories: readonly string[];
  /** 是否探测到 Godot WebGL 导出目录（同时含 index.html 与 .pck / .wasm） */
  readonly hasGodotWebGlExport: boolean;
}

/** 工作区内 Godot 工程特征摘要 */
export interface GodotPreviewAnalysisSummary {
  readonly detected: boolean;
  readonly projects: readonly GodotProjectCandidate[];
}

/** GET /projects/:projectId/preview-analysis 返回的项目实时预览能力分析快照 */
export interface ProjectPreviewAnalysis {
  readonly projectId: string;
  /** 自动分析推荐的默认预览类型 */
  readonly recommendedType: RecommendedPreviewTargetType;
  /** 工程中实际探测到的全部可预览类型（按推荐优先级排序） */
  readonly detectedTypes: readonly ("web" | "godot")[];
  /** 面向界面展示的简短检测依据（如 "Vite · React"、"project.godot"、"index.html"） */
  readonly summaryLabel: string | null;
  readonly web: WebPreviewAnalysisSummary;
  readonly godot: GodotPreviewAnalysisSummary;
}
