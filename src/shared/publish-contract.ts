// M6 本地导出打包器、独立无凭证沙箱域名游戏发布与双端社区广场共享契约
import type { ProjectEngineKind, ProjectState } from "./contracts.js";

/** 默认独立无凭证社区游戏托管沙箱根域名（绝不与 meowa.ai 共享可注册根域） */
export const DEFAULT_GAME_SANDBOX_DOMAIN = "meowaplay.com";

export type ExportTargetKind = "web-zip" | "godot-web" | "godot-desktop";

export interface ExportPackageWarning {
  readonly code: "dotnet-webgl-unsupported" | "godot-templates-fallback" | "large-asset";
  readonly message: string;
}

export interface ExportPackageResult {
  readonly ok: boolean;
  readonly target: ExportTargetKind;
  /** 显式区分已编译可独立运行的正式构建包（release_build）与仅含未编译工程源文件的归档包（source_archive） */
  readonly exportMode: "release_build" | "source_archive";
  readonly archivePath: string;
  readonly archiveSizeBytes: number;
  readonly buildHash32: string;
  readonly fileCount: number;
  readonly warnings: readonly ExportPackageWarning[];
}

export interface CommunityGameListing {
  readonly id: string;
  readonly title: string;
  readonly authorName: string;
  readonly summary: string;
  readonly engineKind: ProjectEngineKind;
  readonly buildHash32: string;
  /** 强制位于独立无凭证沙箱域（如 https://<buildHash32>.meowaplay.com/）的线上试玩 URL */
  readonly sandboxPlayUrl: string;
  /** 本地开发预览或内置精选试玩回环入口（若有） */
  readonly localPlayableHtml?: string;
  readonly remixAllowed: boolean;
  readonly playsCount: number;
  readonly publishedAt: string;
}

export interface PublishProjectRequest {
  readonly title?: string;
  readonly summary?: string;
  readonly authorName?: string;
  readonly remixAllowed?: boolean;
}

export interface PublishProjectResponse {
  readonly listing: CommunityGameListing;
  readonly exportResult: ExportPackageResult;
}

export interface RemixCommunityGameResponse {
  readonly project: ProjectState;
  readonly sourceListing: CommunityGameListing;
}
