// Web / HTML5 / Godot WebGL 实时预览服务器、反向代理桥与自动化试玩（game_use）跨进程契约
import type { WorkspacePreviewScope } from "./harness-contracts.js";

/** Web 预览底层宿主类型：纯静态目录服务 vs 外部开发构建脚本（如 vite / bun dev） */
export type WebPreviewServerMode = "static" | "command";

/** Web 预览生命周期状态 */
export type WebPreviewLifecycleState = "stopped" | "starting" | "running" | "error";

/** 捕获自预览页面桥接器、反向代理或构建子进程的诊断消息 */
export interface WebPreviewDiagnostic {
  readonly id: string;
  readonly timestampIso: string;
  readonly kind: "console-error" | "runtime-error" | "network-error" | "build";
  readonly message: string;
  readonly sourceUrl?: string;
  readonly line?: number;
}

/** 单个项目的 Web / WebGL 实时预览状态快照 */
export interface WebPreviewStatus {
  readonly state: WebPreviewLifecycleState;
  readonly mode: WebPreviewServerMode | null;
  /** 注入了 __meowa_preview_bridge__.js 的回环代理地址（供工作台 iframe 或外部浏览器打开） */
  readonly proxyUrl: string | null;
  /** 上游静态或开发服务器原始回环地址 */
  readonly upstreamUrl: string | null;
  /** 静态服务根目录相对路径（如 "."、"dist"、"build/web"） */
  readonly servedDirectory: string | null;
  /** 是否已开启 COOP/COEP 跨源隔离头（供需要 SharedArrayBuffer 的多线程构建按需启用，默认 false） */
  readonly coopCoep: boolean;
  readonly diagnostics: readonly WebPreviewDiagnostic[];
  readonly lastError?: string;
}

/** 启动或重启 Web 预览请求参数 */
export interface StartWebPreviewRequest {
  /** 指定静态目录相对路径（例如 "build/web" 预览 Godot WebGL 导出产物） */
  readonly directory?: string;
  /** 强制选择静态服务或开发命令，省略时自动探测 */
  readonly preferMode?: WebPreviewServerMode;
  /** 是否开启 Cross-Origin-Opener-Policy: same-origin 与 Cross-Origin-Embedder-Policy: credentialless */
  readonly coopCoep?: boolean;
  /** 对于外部导入/Remix 工程，用户显式确认允许执行 package.json 脚本 */
  readonly trustUntrustedScripts?: boolean;
  /** 预览实例隔离作用域（默认 "main"，候选回合验证使用 "candidate:<runId>"，互不抢占端口与会话） */
  readonly workspaceScope?: WorkspacePreviewScope;
  /** 候选工作区预览时覆盖的磁盘根目录（省略时使用 project.workspacePath） */
  readonly workspaceRootOverride?: string;
}

/** game_use 自动化试玩支持的单步操作指令 */
export type WebPlaytestStep =
  | {
      readonly kind: "click";
      readonly selector?: string;
      readonly x?: number;
      readonly y?: number;
    }
  | {
      readonly kind: "key";
      readonly key: string;
      readonly durationMs?: number;
    }
  | {
      readonly kind: "type";
      readonly selector?: string;
      readonly text: string;
    }
  | {
      readonly kind: "wait";
      readonly durationMs: number;
    }
  | {
      readonly kind: "evaluate";
      readonly expression: string;
    };

/** game_use 自动化试玩与截图诊断返回结果 */
export interface WebPlaytestResult {
  readonly ok: boolean;
  readonly proxyUrl: string;
  readonly title: string;
  readonly stepsExecuted: number;
  readonly evaluationResult?: unknown;
  readonly newDiagnostics: readonly WebPreviewDiagnostic[];
  readonly screenshotPngBase64: string | null;
  readonly domSummary: {
    readonly canvasCount: number;
    readonly viewportWidth: number;
    readonly viewportHeight: number;
    readonly textExcerpt: string;
  };
}
