// 右侧工作台一等公民 Markdown 策划文档标签页（双向绑定磁盘文件，支持编辑/分栏/渲染预览、SHA-256 乐观锁与草稿保护）
import React, { useCallback, useEffect, useId, useState } from "react";
import {
  AtSign,
  Code2,
  Columns2,
  Eye,
  FileText,
  FolderOpen,
  Pencil,
  RefreshCw,
  Save,
} from "lucide-react";
import type { ProjectState } from "../../shared/contracts.js";
import { studioApi } from "../api.js";
import { useStudioPreferences } from "../i18n.js";
import { ChatMarkdown } from "./ChatMarkdown.js";

export interface WorkspaceDocumentTabProps {
  readonly project: ProjectState;
  readonly relativePath: string;
  /** 仅当该标签处于激活态时拦截 Ctrl+S 保存，避免多个文档标签同时触发 */
  readonly active: boolean;
  readonly workspaceRevision: number;
  readonly onSaved?: () => void;
  readonly onInsertChatMention?: (mentionToken: string) => void;
}

type DocViewMode = "edit" | "split" | "preview";

export function WorkspaceDocumentTab(props: WorkspaceDocumentTabProps): React.ReactElement {
  const { project, relativePath, active, workspaceRevision, onSaved, onInsertChatMention } = props;
  const { dict } = useStudioPreferences();
  const w = dict.workbench;
  const draftId = useId();

  const [content, setContent] = useState("");
  const [sha256, setSha256] = useState<string | undefined>(undefined);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [externalChanged, setExternalChanged] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<DocViewMode>("split");

  const loadFromDisk = useCallback(async () => {
    setErrorMsg(null);
    try {
      const res = await studioApi.readCanvasDocument(project.id, relativePath);
      setContent(res.content);
      setSha256(res.exists ? res.sha256 : undefined);
      setDirty(false);
      setExternalChanged(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [project.id, relativePath]);

  // 初次挂载加载文档正文，卸载时注销未保存草稿保护
  useEffect(() => {
    setLoading(true);
    void loadFromDisk();
    return () => {
      void studioApi.setCanvasDraftState(project.id, { draftId, active: false }).catch(() => undefined);
    };
  }, [draftId, loadFromDisk, project.id]);

  // 同步脏状态给守护进程，保障 Undo 回滚前不会静默覆盖未保存策划文档
  useEffect(() => {
    void studioApi
      .setCanvasDraftState(project.id, {
        draftId,
        active: dirty,
        kind: "canvas-draft",
        targetPath: relativePath,
        description: `Unsaved design document draft: ${relativePath}`,
      })
      .catch(() => undefined);
  }, [dirty, draftId, project.id, relativePath]);

  // 监听外部工作区变更：未修改时静默刷新，有未保存草稿时温和提示而非强行覆盖
  useEffect(() => {
    if (workspaceRevision === 0) return;
    let cancelled = false;
    void studioApi
      .readCanvasDocument(project.id, relativePath)
      .then((res) => {
        if (cancelled) return;
        const diskSha = res.exists ? res.sha256 : undefined;
        if (diskSha === sha256) return;
        if (!dirty) {
          setContent(res.content);
          setSha256(diskSha);
          setExternalChanged(false);
        } else {
          setExternalChanged(true);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [dirty, project.id, relativePath, sha256, workspaceRevision]);

  const handleSave = useCallback(async () => {
    if (saving) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await studioApi.writeCanvasDocument(project.id, {
        relativePath,
        content,
        expectedSha256: sha256,
      });
      setSha256(res.sha256);
      setDirty(false);
      setExternalChanged(false);
      onSaved?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }, [content, onSaved, project.id, relativePath, saving, sha256]);

  useEffect(() => {
    if (!active) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, handleSave]);

  const resolveFullPath = () => {
    const sep = project.workspacePath.includes("\\") ? "\\" : "/";
    return `${project.workspacePath.replace(/[\\/]+$/u, "")}${sep}${relativePath.replace(/\//gu, sep)}`;
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* 文档工具栏 */}
      <header
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2 text-xs"
        style={{
          backgroundColor: "var(--ui-bg-muted)",
          borderColor: "var(--ui-border)",
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <FileText className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--ui-accent)" }} />
          <span
            className="truncate rounded px-2 py-0.5 font-mono text-[11px]"
            style={{
              backgroundColor: "var(--ui-bg-elevated)",
              color: "var(--ui-text-secondary)",
            }}
            title={relativePath}
          >
            {relativePath}
          </span>
          <span
            className="shrink-0 rounded px-1.5 py-0.5 text-[10.5px] font-medium"
            style={{
              backgroundColor: "var(--ui-bg-surface)",
              color: dirty ? "var(--ui-warning)" : "var(--ui-success)",
            }}
          >
            {dirty ? w.docUnsavedBadge : w.docSyncedBadge}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {/* 视图切换：编辑 / 分栏 / 预览 */}
          <div
            className="inline-flex items-center rounded-md border p-0.5"
            style={{
              backgroundColor: "var(--ui-bg-surface)",
              borderColor: "var(--ui-border-strong)",
            }}
          >
            {(
              [
                { id: "edit", icon: Pencil, label: w.docModeEdit },
                { id: "split", icon: Columns2, label: w.docModeSplit },
                { id: "preview", icon: Eye, label: w.docModePreview },
              ] as const
            ).map((mode) => {
              const Icon = mode.icon;
              const isSelected = viewMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => setViewMode(mode.id)}
                  className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium"
                  style={{
                    backgroundColor: isSelected ? "var(--ui-accent)" : "transparent",
                    color: isSelected ? "var(--ui-accent-fg)" : "var(--ui-text-secondary)",
                  }}
                >
                  <Icon className="h-3 w-3" />
                  <span>{mode.label}</span>
                </button>
              );
            })}
          </div>

          {onInsertChatMention ? (
            <button
              type="button"
              onClick={() => onInsertChatMention(`@${relativePath}`)}
              title={w.insertMentionBtn}
              className="inline-grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)]"
              style={{ color: "var(--ui-text-secondary)" }}
            >
              <AtSign className="h-3.5 w-3.5" />
            </button>
          ) : null}

          {window.meowaDesktop?.openInExternalEditor ? (
            <button
              type="button"
              onClick={() => void window.meowaDesktop?.openInExternalEditor(resolveFullPath())}
              title={w.openInEditor}
              className="inline-grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)]"
              style={{ color: "var(--ui-text-secondary)" }}
            >
              <Code2 className="h-3.5 w-3.5" />
            </button>
          ) : null}

          {window.meowaDesktop?.openExternalPath ? (
            <button
              type="button"
              onClick={() => void window.meowaDesktop?.openExternalPath(resolveFullPath())}
              title={w.openInExplorer}
              className="inline-grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)]"
              style={{ color: "var(--ui-text-secondary)" }}
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </button>
          ) : null}

          <button
            type="button"
            disabled={saving || !dirty}
            onClick={() => void handleSave()}
            className="inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-xs font-medium disabled:opacity-45"
            style={{
              backgroundColor: "var(--ui-accent)",
              color: "var(--ui-accent-fg)",
            }}
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? w.docSavingBtn : w.docSaveBtn}</span>
          </button>
        </div>
      </header>

      {/* 外部更新提醒（绝不静默丢弃用户草稿） */}
      {externalChanged ? (
        <div
          className="flex items-center justify-between gap-2 border-b px-3.5 py-1.5 text-xs"
          style={{
            borderColor: "var(--ui-warning)",
            color: "var(--ui-warning)",
            backgroundColor: "var(--ui-bg-elevated)",
          }}
        >
          <span>{w.docExternalUpdatedNotice}</span>
          <button
            type="button"
            onClick={() => void loadFromDisk()}
            className="inline-flex shrink-0 items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium hover:bg-[var(--ui-bg-hover)]"
            style={{ borderColor: "var(--ui-border-strong)", color: "var(--ui-text-primary)" }}
          >
            <RefreshCw className="h-3 w-3" />
            <span>{w.docReloadLatestBtn}</span>
          </button>
        </div>
      ) : null}

      {errorMsg ? (
        <div
          className="border-b px-3.5 py-1.5 text-xs"
          style={{ borderColor: "var(--ui-danger)", color: "var(--ui-danger)" }}
        >
          {errorMsg}
        </div>
      ) : null}

      {/* 文档编辑与渲染主区 */}
      {loading ? (
        <div className="flex flex-1 items-center justify-center text-xs opacity-60">...</div>
      ) : (
        <div
          className={`grid min-h-0 flex-1 overflow-hidden ${
            viewMode === "split" ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1"
          }`}
        >
          {viewMode !== "preview" ? (
            <textarea
              value={content}
              onChange={(e) => {
                setContent(e.target.value);
                setDirty(true);
              }}
              placeholder={w.docPlaceholder}
              spellCheck={false}
              className="h-full w-full resize-none border-r p-4 font-mono text-[13px] leading-relaxed outline-none"
              style={{
                backgroundColor: "var(--ui-bg-muted)",
                borderColor: viewMode === "split" ? "var(--ui-border)" : "transparent",
                color: "var(--ui-text-primary)",
              }}
            />
          ) : null}

          {viewMode !== "edit" ? (
            <article className="h-full overflow-y-auto px-6 py-5 text-[14px] leading-[1.7]">
              {content.trim() ? (
                <ChatMarkdown text={content} />
              ) : (
                <p className="text-xs" style={{ color: "var(--ui-text-muted)" }}>
                  {dict.gameDesigner.docEmptyContent}
                </p>
              )}
            </article>
          ) : null}
        </div>
      )}
    </div>
  );
}
