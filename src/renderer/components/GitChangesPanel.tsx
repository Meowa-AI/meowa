// 原生 Git 变更列表与彩色 Unified Diff 审阅面板（对标 Codex Desktop，无代码编辑器负担）
import React, { useCallback, useEffect, useState } from "react";
import {
  AtSign,
  Check,
  Code2,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import type { ProjectState } from "../../shared/contracts.js";
import type {
  GitChangeKind,
  GitFileDiffResponse,
  GitFileEntry,
  GitStatusSnapshot,
} from "../../shared/git.js";
import { studioApi } from "../api.js";
import { useStudioPreferences } from "../i18n.js";

function statusBadgeStyle(kind: GitChangeKind): { readonly letter: string; readonly color: string } {
  switch (kind) {
    case "added":
      return { letter: "A", color: "var(--ui-success)" };
    case "deleted":
      return { letter: "D", color: "var(--ui-danger)" };
    case "renamed":
      return { letter: "R", color: "var(--ui-accent)" };
    case "untracked":
      return { letter: "U", color: "var(--ui-success)" };
    case "conflicted":
      return { letter: "!", color: "var(--ui-danger)" };
    default:
      return { letter: "M", color: "var(--ui-warning)" };
  }
}

export interface GitChangesPanelProps {
  readonly project: ProjectState;
  readonly workspaceRevision: number;
  /** 外部（例如点击聊天时间线中的变更文件）请求定位的相对路径 */
  readonly focusFilePath?: { readonly path: string; readonly nonce: number } | null;
  readonly onWorkspaceChanged?: () => void;
  readonly onInsertChatMention?: (mentionToken: string) => void;
}

export function GitChangesPanel(props: GitChangesPanelProps): React.ReactElement {
  const { project, workspaceRevision, focusFilePath, onWorkspaceChanged, onInsertChatMention } =
    props;
  const { dict } = useStudioPreferences();

  const [status, setStatus] = useState<GitStatusSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<{
    readonly path: string;
    readonly staged: boolean;
  } | null>(null);
  const [diffData, setDiffData] = useState<GitFileDiffResponse | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [commitMsg, setCommitMsg] = useState("");
  const [committing, setCommitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const snap = await studioApi.getGitStatus(project.id);
      setStatus(snap);
      return snap;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setLoading(false);
    }
  }, [project.id]);

  const loadDiff = useCallback(
    async (relPath: string, staged: boolean) => {
      setSelected({ path: relPath, staged });
      setDiffLoading(true);
      setErrorMsg(null);
      try {
        const res = await studioApi.getGitDiff(project.id, relPath, staged);
        setDiffData(res);
      } catch (err) {
        setDiffData(null);
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setDiffLoading(false);
      }
    },
    [project.id],
  );

  // 工作区变更或切换工程时自动刷新 Git 状态，并保持当前选中文件 Diff 同步
  useEffect(() => {
    let alive = true;
    void loadStatus().then((snap) => {
      if (!alive || !snap?.isGitRepo) return;
      if (selected) {
        void loadDiff(selected.path, selected.staged);
      } else {
        const first =
          snap.unstaged[0] ?? snap.untracked[0] ?? snap.staged[0] ?? snap.conflicted[0];
        if (first) {
          const isStagedOnly =
            !snap.unstaged.some((f) => f.path === first.path) &&
            !snap.untracked.some((f) => f.path === first.path) &&
            snap.staged.some((f) => f.path === first.path);
          void loadDiff(first.path, isStagedOnly);
        } else {
          setDiffData(null);
        }
      }
    });
    return () => {
      alive = false;
    };
  }, [project.id, workspaceRevision]);

  // 响应聊天面板点击某个变更文件直接定位 Diff
  useEffect(() => {
    if (!focusFilePath?.path) return;
    void loadDiff(focusFilePath.path, false);
  }, [focusFilePath, loadDiff]);

  const handleStage = async (paths: readonly string[] | "all") => {
    setErrorMsg(null);
    try {
      const next = await studioApi.stageGitFiles(project.id, paths);
      setStatus(next);
      if (selected) {
        void loadDiff(selected.path, true);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUnstage = async (paths: readonly string[] | "all") => {
    setErrorMsg(null);
    try {
      const next = await studioApi.unstageGitFiles(project.id, paths);
      setStatus(next);
      if (selected) {
        void loadDiff(selected.path, false);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDiscard = async (entry: GitFileEntry) => {
    const promptText = dict.git.discardConfirm.replace("{path}", entry.path);
    if (!window.confirm(promptText)) return;
    setErrorMsg(null);
    try {
      const next = await studioApi.discardGitFile(
        project.id,
        entry.path,
        entry.kind === "untracked",
      );
      setStatus(next);
      if (selected?.path === entry.path) {
        setSelected(null);
        setDiffData(null);
      }
      onWorkspaceChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCommit = async () => {
    if (!commitMsg.trim() || committing) return;
    setCommitting(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await studioApi.commitGitChanges(project.id, commitMsg);
      setStatus(res.status);
      setCommitMsg("");
      setSelected(null);
      setDiffData(null);
      setNotice(dict.git.committedNotice.replace("{hash}", res.commitHash || "ok"));
      window.setTimeout(() => setNotice(null), 3500);
      onWorkspaceChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setCommitting(false);
    }
  };

  const handleInitRepo = async () => {
    setErrorMsg(null);
    try {
      const snap = await studioApi.initGitRepo(project.id);
      setStatus(snap);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const openFileExternally = (relPath: string, mode: "explorer" | "editor") => {
    const sep = project.workspacePath.includes("\\") ? "\\" : "/";
    const fullPath = `${project.workspacePath.replace(/[\\/]+$/u, "")}${sep}${relPath.replace(/\//gu, sep)}`;
    if (mode === "explorer") {
      void window.meowaDesktop?.openExternalPath(fullPath);
    } else {
      void window.meowaDesktop?.openInExternalEditor?.(fullPath);
    }
  };

  if (status && !status.gitAvailable) {
    return (
      <div
        className="flex h-full items-center justify-center p-6 text-center text-xs"
        style={{ color: "var(--ui-text-muted)" }}
      >
        {dict.git.gitMissing}
      </div>
    );
  }

  if (status && !status.isGitRepo) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-xs">
        <GitBranch className="h-7 w-7" style={{ color: "var(--ui-text-muted)" }} />
        <div className="font-semibold" style={{ color: "var(--ui-text-primary)" }}>
          {dict.git.notRepoTitle}
        </div>
        <p className="max-w-sm leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
          {dict.git.notRepoDesc}
        </p>
        {errorMsg ? <p style={{ color: "var(--ui-danger)" }}>{errorMsg}</p> : null}
        <button
          type="button"
          onClick={() => void handleInitRepo()}
          className="rounded-md px-3.5 py-1.5 text-xs font-medium"
          style={{ backgroundColor: "var(--ui-accent)", color: "var(--ui-accent-fg)" }}
        >
          {dict.git.initRepoBtn}
        </button>
      </div>
    );
  }

  return (
    <div className="flex h-full overflow-hidden text-xs">
      {/* 左侧：分支状态、提交区与分组变更文件列表 */}
      <aside
        className="flex w-64 shrink-0 flex-col overflow-hidden border-r"
        style={{ backgroundColor: "var(--ui-bg-muted)", borderColor: "var(--ui-border)" }}
      >
        {/* 分支与批量暂存操作栏 */}
        <div
          className="flex items-center justify-between gap-1.5 border-b px-2.5 py-2"
          style={{ borderColor: "var(--ui-border)" }}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <GitBranch className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--ui-accent)" }} />
            <span className="truncate font-mono text-[11.5px] font-semibold">
              {status?.branch ?? "HEAD"}
            </span>
            {status && (status.ahead > 0 || status.behind > 0) ? (
              <span className="shrink-0 font-mono text-[10px]" style={{ color: "var(--ui-text-muted)" }}>
                {status.ahead > 0 ? `↑${status.ahead}` : ""}
                {status.behind > 0 ? `↓${status.behind}` : ""}
              </span>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {status && (status.unstaged.length > 0 || status.untracked.length > 0) ? (
              <button
                type="button"
                onClick={() => void handleStage("all")}
                title={dict.git.stageAllBtn}
                className="inline-grid h-6 w-6 place-items-center rounded hover:bg-[var(--ui-bg-hover)]"
                style={{ color: "var(--ui-text-secondary)" }}
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            ) : null}
            {status && status.staged.length > 0 ? (
              <button
                type="button"
                onClick={() => void handleUnstage("all")}
                title={dict.git.unstageAllBtn}
                className="inline-grid h-6 w-6 place-items-center rounded hover:bg-[var(--ui-bg-hover)]"
                style={{ color: "var(--ui-text-secondary)" }}
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void loadStatus()}
              title={dict.git.refreshBtn}
              className="inline-grid h-6 w-6 place-items-center rounded hover:bg-[var(--ui-bg-hover)]"
              style={{ color: "var(--ui-text-secondary)" }}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {/* 快捷提交区 */}
        <div className="space-y-1.5 border-b p-2" style={{ borderColor: "var(--ui-border)" }}>
          <textarea
            rows={2}
            value={commitMsg}
            onChange={(e) => setCommitMsg(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void handleCommit();
              }
            }}
            placeholder={dict.git.commitPlaceholder}
            className="w-full resize-none rounded border px-2 py-1.5 text-[11.5px] outline-none"
            style={{
              backgroundColor: "var(--ui-bg-surface)",
              borderColor: "var(--ui-border-strong)",
              color: "var(--ui-text-primary)",
            }}
          />
          <button
            type="button"
            disabled={committing || !commitMsg.trim() || !status || status.staged.length === 0}
            onClick={() => void handleCommit()}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded px-2.5 py-1 text-[11.5px] font-medium disabled:opacity-40"
            style={{ backgroundColor: "var(--ui-accent)", color: "var(--ui-accent-fg)" }}
          >
            {committing ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <GitCommitHorizontal className="h-3.5 w-3.5" />
            )}
            <span>
              {committing
                ? dict.git.committingBtn
                : `${dict.git.commitBtn}${status && status.staged.length > 0 ? ` (${status.staged.length})` : ""}`}
            </span>
          </button>
          {notice ? (
            <div className="flex items-center gap-1 text-[11px]" style={{ color: "var(--ui-success)" }}>
              <Check className="h-3 w-3" />
              <span>{notice}</span>
            </div>
          ) : null}
          {errorMsg ? (
            <div className="text-[11px] leading-snug" style={{ color: "var(--ui-danger)" }}>
              {errorMsg}
            </div>
          ) : null}
        </div>

        {/* 分组变更清单 */}
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2">
          {!status || status.totalChanges === 0 ? (
            <div className="px-2 py-6 text-center text-[11.5px]" style={{ color: "var(--ui-text-muted)" }}>
              {dict.git.cleanState}
            </div>
          ) : (
            <>
              {status.conflicted.length > 0 ? (
                <ChangeSection
                  title={dict.git.conflictedTitle}
                  entries={status.conflicted}
                  staged={false}
                  selected={selected}
                  onSelect={(p) => void loadDiff(p, false)}
                />
              ) : null}
              {status.staged.length > 0 ? (
                <ChangeSection
                  title={dict.git.stagedTitle}
                  entries={status.staged}
                  staged={true}
                  selected={selected}
                  onSelect={(p) => void loadDiff(p, true)}
                  onPrimaryAction={(e) => void handleUnstage([e.path])}
                  primaryTitle={dict.git.unstageOne}
                  primaryIcon={<Minus className="h-3 w-3" />}
                />
              ) : null}
              {status.unstaged.length > 0 ? (
                <ChangeSection
                  title={dict.git.unstagedTitle}
                  entries={status.unstaged}
                  staged={false}
                  selected={selected}
                  onSelect={(p) => void loadDiff(p, false)}
                  onPrimaryAction={(e) => void handleStage([e.path])}
                  primaryTitle={dict.git.stageOne}
                  primaryIcon={<Plus className="h-3 w-3" />}
                  onDiscard={(e) => void handleDiscard(e)}
                  discardTitle={dict.git.discardOne}
                />
              ) : null}
              {status.untracked.length > 0 ? (
                <ChangeSection
                  title={dict.git.untrackedTitle}
                  entries={status.untracked}
                  staged={false}
                  selected={selected}
                  onSelect={(p) => void loadDiff(p, false)}
                  onPrimaryAction={(e) => void handleStage([e.path])}
                  primaryTitle={dict.git.stageOne}
                  primaryIcon={<Plus className="h-3 w-3" />}
                  onDiscard={(e) => void handleDiscard(e)}
                  discardTitle={dict.git.discardOne}
                />
              ) : null}
            </>
          )}
        </div>
      </aside>

      {/* 右侧：彩色 Unified Diff 审阅视图 */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {selected ? (
          <>
            <header
              className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5"
              style={{ borderColor: "var(--ui-border)", backgroundColor: "var(--ui-bg-surface)" }}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate font-mono text-[12px] font-medium">{selected.path}</span>
                <span
                  className="shrink-0 rounded px-1.5 py-0.5 text-[10px]"
                  style={{
                    backgroundColor: "var(--ui-bg-elevated)",
                    color: "var(--ui-text-secondary)",
                  }}
                >
                  {diffData?.isUntracked
                    ? dict.git.untrackedBadge
                    : selected.staged
                      ? dict.git.stagedBadge
                      : dict.git.workingBadge}
                </span>
                {diffData && !diffData.isBinary ? (
                  <span className="shrink-0 font-mono text-[11px]">
                    <span style={{ color: "var(--ui-success)" }}>+{diffData.additions}</span>{" "}
                    <span style={{ color: "var(--ui-danger)" }}>−{diffData.deletions}</span>
                  </span>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {onInsertChatMention ? (
                  <button
                    type="button"
                    onClick={() => onInsertChatMention(`@${selected.path}`)}
                    title={dict.workbench.insertMentionBtn}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] hover:bg-[var(--ui-bg-hover)]"
                    style={{ color: "var(--ui-text-secondary)" }}
                  >
                    <AtSign className="h-3 w-3" />
                  </button>
                ) : null}
                {window.meowaDesktop?.openInExternalEditor ? (
                  <button
                    type="button"
                    onClick={() => openFileExternally(selected.path, "editor")}
                    title={dict.workbench.openInEditor}
                    className="inline-grid h-6 w-6 place-items-center rounded hover:bg-[var(--ui-bg-hover)]"
                    style={{ color: "var(--ui-text-secondary)" }}
                  >
                    <Code2 className="h-3.5 w-3.5" />
                  </button>
                ) : null}
                {window.meowaDesktop?.openExternalPath ? (
                  <button
                    type="button"
                    onClick={() => openFileExternally(selected.path, "explorer")}
                    title={dict.workbench.openInExplorer}
                    className="inline-grid h-6 w-6 place-items-center rounded hover:bg-[var(--ui-bg-hover)]"
                    style={{ color: "var(--ui-text-secondary)" }}
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
            </header>

            <div className="min-h-0 flex-1 overflow-auto p-3 font-mono text-[12px] leading-[1.6]">
              {diffLoading ? (
                <div className="flex items-center gap-2 text-xs" style={{ color: "var(--ui-text-muted)" }}>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                </div>
              ) : !diffData || !diffData.diff.trim() ? (
                <div style={{ color: "var(--ui-text-muted)" }}>{dict.git.emptyDiffHint}</div>
              ) : diffData.isBinary ? (
                <div style={{ color: "var(--ui-text-muted)" }}>{dict.git.binaryFileHint}</div>
              ) : (
                <UnifiedDiffBlock diff={diffData.diff} />
              )}
            </div>
          </>
        ) : (
          <div
            className="flex h-full items-center justify-center p-6 text-center text-xs"
            style={{ color: "var(--ui-text-muted)" }}
          >
            {dict.git.selectFileHint}
          </div>
        )}
      </div>
    </div>
  );
}

/** 单个变更分组列表 */
function ChangeSection(props: {
  readonly title: string;
  readonly entries: readonly GitFileEntry[];
  readonly staged: boolean;
  readonly selected: { readonly path: string; readonly staged: boolean } | null;
  readonly onSelect: (path: string) => void;
  readonly onPrimaryAction?: (entry: GitFileEntry) => void;
  readonly primaryTitle?: string;
  readonly primaryIcon?: React.ReactNode;
  readonly onDiscard?: (entry: GitFileEntry) => void;
  readonly discardTitle?: string;
}): React.ReactElement {
  return (
    <div>
      <div
        className="mb-1 flex items-center justify-between px-1 text-[10.5px] font-semibold uppercase tracking-wide"
        style={{ color: "var(--ui-text-muted)" }}
      >
        <span>{props.title}</span>
        <span>{props.entries.length}</span>
      </div>
      <div className="space-y-0.5">
        {props.entries.map((entry) => {
          const isSelected =
            props.selected?.path === entry.path && props.selected?.staged === props.staged;
          const badge = statusBadgeStyle(entry.kind);
          const parts = entry.path.split("/");
          const baseName = parts[parts.length - 1] ?? entry.path;
          const dirName = parts.length > 1 ? parts.slice(0, -1).join("/") : "";

          return (
            <div
              key={`${props.staged ? "S" : "W"}:${entry.path}`}
              className="group flex items-center gap-1 rounded px-1.5 py-1 hover:bg-[var(--ui-bg-hover)]"
              style={{
                backgroundColor: isSelected ? "var(--ui-accent-soft)" : undefined,
              }}
            >
              <button
                type="button"
                onClick={() => props.onSelect(entry.path)}
                title={entry.path}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              >
                <span
                  className="w-3 shrink-0 text-center font-mono text-[11px] font-bold"
                  style={{ color: badge.color }}
                >
                  {badge.letter}
                </span>
                <span className="truncate font-medium" style={{ color: "var(--ui-text-primary)" }}>
                  {baseName}
                </span>
                {dirName ? (
                  <span className="truncate text-[10.5px]" style={{ color: "var(--ui-text-muted)" }}>
                    {dirName}
                  </span>
                ) : null}
              </button>

              <div className="flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100">
                {props.onDiscard ? (
                  <button
                    type="button"
                    onClick={() => props.onDiscard?.(entry)}
                    title={props.discardTitle}
                    className="inline-grid h-5 w-5 place-items-center rounded hover:bg-[var(--ui-bg-elevated)]"
                    style={{ color: "var(--ui-danger)" }}
                  >
                    <RotateCcw className="h-3 w-3" />
                  </button>
                ) : null}
                {props.onPrimaryAction ? (
                  <button
                    type="button"
                    onClick={() => props.onPrimaryAction?.(entry)}
                    title={props.primaryTitle}
                    className="inline-grid h-5 w-5 place-items-center rounded hover:bg-[var(--ui-bg-elevated)]"
                    style={{ color: "var(--ui-text-primary)" }}
                  >
                    {props.primaryIcon}
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** 彩色 Unified Diff 逐行渲染器（带新增/删除背景着色与 Hunk 定位头） */
function UnifiedDiffBlock(props: { readonly diff: string }): React.ReactElement {
  const lines = props.diff.split(/\r?\n/u);
  return (
    <div className="overflow-x-auto rounded border" style={{ borderColor: "var(--ui-border)" }}>
      {lines.map((line, idx) => {
        const isAdd = line.startsWith("+") && !line.startsWith("+++");
        const isDel = line.startsWith("-") && !line.startsWith("---");
        const isHunk = line.startsWith("@@");
        const isMeta =
          line.startsWith("diff --git") ||
          line.startsWith("index ") ||
          line.startsWith("--- ") ||
          line.startsWith("+++ ") ||
          line.startsWith("new file");

        const bg = isAdd
          ? "rgba(34, 197, 94, 0.13)"
          : isDel
            ? "rgba(239, 68, 68, 0.14)"
            : isHunk
              ? "rgba(99, 102, 241, 0.12)"
              : undefined;
        const color = isAdd
          ? "var(--ui-success)"
          : isDel
            ? "var(--ui-danger)"
            : isHunk
              ? "var(--ui-accent)"
              : isMeta
                ? "var(--ui-text-muted)"
                : "var(--ui-text-primary)";

        return (
          <div
            key={idx}
            className="flex whitespace-pre px-2.5"
            style={{ backgroundColor: bg, color }}
          >
            <span
              className="mr-3 inline-block w-8 shrink-0 select-none text-right opacity-40"
            >
              {idx + 1}
            </span>
            <span className="min-w-0 flex-1">{line || " "}</span>
          </div>
        );
      })}
    </div>
  );
}
