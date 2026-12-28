// 原生 Git 状态与统一 Diff 审阅共享契约

/** 单条 Git 文件变更状态分类 */
export type GitChangeKind = "modified" | "added" | "deleted" | "renamed" | "copied" | "untracked" | "conflicted";

/** 单个变更文件条目 */
export interface GitFileEntry {
  readonly path: string;
  readonly previousPath?: string;
  readonly kind: GitChangeKind;
  readonly indexCode: string;
  readonly worktreeCode: string;
}

/** 工程 Git 工作区状态快照 */
export interface GitStatusSnapshot {
  readonly gitAvailable: boolean;
  readonly isGitRepo: boolean;
  readonly branch: string | null;
  readonly upstream: string | null;
  readonly ahead: number;
  readonly behind: number;
  readonly staged: readonly GitFileEntry[];
  readonly unstaged: readonly GitFileEntry[];
  readonly untracked: readonly GitFileEntry[];
  readonly conflicted: readonly GitFileEntry[];
  readonly totalChanges: number;
}

/** 单个文件的统一 Diff 审阅载荷 */
export interface GitFileDiffResponse {
  readonly path: string;
  readonly staged: boolean;
  readonly isUntracked: boolean;
  readonly isBinary: boolean;
  readonly truncated: boolean;
  readonly additions: number;
  readonly deletions: number;
  readonly diff: string;
}

/** Git 提交结果 */
export interface GitCommitResult {
  readonly ok: boolean;
  readonly commitHash: string;
  readonly summary: string;
}
