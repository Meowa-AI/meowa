// 官方 Meowa-AI/meowa-skills 检测与一键安装/更新共享契约

/** 官方 Agent Skill 仓库地址 */
export const MEOWA_SKILLS_REPO_URL = "https://github.com/Meowa-AI/meowa-skills";
export const MEOWA_SKILLS_BRANCH = "main";

/** 安装作用域：全局用户目录（Codex/Claude/Antigravity 通用）或当前项目目录 */
export type MeowaSkillsInstallScope = "global" | "project";

/** 标准 Agent 技能目录标识 */
export type MeowaSkillTargetId =
  | "agents"
  | "claude"
  | "codex"
  | "project-agents"
  | "project-claude";

/** 单个已检测到的官方 Skill 元数据 */
export interface MeowaInstalledSkillItem {
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly skillDir: string;
  readonly updatedAt: string;
}

/** 单个标准技能目录的安装状态 */
export interface MeowaSkillTargetStatus {
  readonly targetId: MeowaSkillTargetId;
  readonly scope: MeowaSkillsInstallScope;
  readonly label: string;
  readonly rootDir: string;
  readonly installedSkills: readonly MeowaInstalledSkillItem[];
}

/** 官方 Meowa Skills 检测与版本状态响应 */
export interface MeowaSkillsStatusResponse {
  readonly repoUrl: string;
  readonly branch: string;
  readonly installed: boolean;
  readonly installedGlobal: boolean;
  readonly installedProject: boolean;
  /** 本地镜像最近同步到的提交短哈希（如 a1b2c3d） */
  readonly localCommit: string | null;
  /** 远端 GitHub main 最新提交短哈希（仅 checkRemote=1 时返回） */
  readonly remoteCommit: string | null;
  readonly updateAvailable: boolean;
  readonly lastSyncedAt: string | null;
  readonly targets: readonly MeowaSkillTargetStatus[];
}

/** 一键安装/更新结果 */
export interface MeowaSkillsSyncResult {
  readonly ok: boolean;
  readonly scope: MeowaSkillsInstallScope;
  readonly syncedSkills: readonly string[];
  readonly targetDirs: readonly string[];
  readonly commit: string | null;
  readonly status: MeowaSkillsStatusResponse;
}
