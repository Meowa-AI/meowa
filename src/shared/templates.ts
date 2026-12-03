// M5 官方游戏类型起步模板声明契约（支持内置精选模板与 SHA-256 强校验双源远程模板包）
import type { ProjectEngineKind, ProjectState } from "./contracts.js";

export type StarterTemplateGenre =
  | "survivor-roguelike"
  | "action-platformer"
  | "deckbuilder-roguelike"
  | "3d-arena";

export interface LocalizedText {
  readonly "zh-CN": string;
  readonly en: string;
}

export interface RemoteTemplateArchiveMirror {
  /** 海外 GCS 主源地址 */
  readonly gcsUrl: string;
  /** 国内阿里云 OSS 镜像源地址 */
  readonly ossUrl: string;
  /** 压缩包预期 SHA-256 十六进制摘要（不一致时立即阻断解压） */
  readonly sha256: string;
}

export interface StarterTemplateDescriptor {
  readonly id: string;
  readonly engineKind: ProjectEngineKind;
  readonly genre: StarterTemplateGenre;
  readonly title: LocalizedText;
  readonly summary: LocalizedText;
  readonly highlights: ReadonlyArray<LocalizedText>;
  readonly recommendedSkills: readonly string[];
  readonly previewAccentHex: string;
  readonly bundledDirName?: string;
  readonly remoteMirror?: RemoteTemplateArchiveMirror;
}

export interface CreateFromTemplateRequest {
  readonly projectName?: string;
  readonly targetWorkspacePath?: string;
}

export interface CreateFromTemplateResponse {
  readonly project: ProjectState;
  readonly template: StarterTemplateDescriptor;
  readonly installedSkills: readonly string[];
}
