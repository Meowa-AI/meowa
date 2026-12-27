// 双向工作区绑定的 Markdown GDD 策划案编辑器（直接读写 design/*.md，支持 SHA-256 乐观锁与草稿保护）
import React, { useCallback, useEffect, useId, useState } from "react";
import { FileText, Save, X } from "lucide-react";
import { useCanvasWorkbench } from "../context/CanvasWorkbenchContext.js";
import type { CanvasDocumentNode } from "../types.js";

export interface DocumentEditorModalProps {
  readonly boardId: string;
  readonly node: CanvasDocumentNode;
  readonly onSaved: () => void;
  readonly onClose: () => void;
}

export function DocumentEditorModal(props: DocumentEditorModalProps): React.ReactElement {
  const { boardId, node, onSaved, onClose } = props;
  const { adapter, copy } = useCanvasWorkbench();
  const draftId = useId();
  const relativePath = node.workspaceBinding.relativePath;

  const [content, setContent] = useState("");
  const [sha256, setSha256] = useState<string | undefined>(undefined);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void adapter
      .readBoundDocument(relativePath)
      .then((res) => {
        if (cancelled) return;
        setContent(res.content);
        setSha256(res.exists ? res.sha256 : undefined);
        setDirty(false);
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      cancelled = true;
      void adapter.setDraftStatus(draftId, false);
    };
  }, [adapter, draftId, relativePath]);

  useEffect(() => {
    void adapter.setDraftStatus(draftId, dirty, {
      kind: "canvas-draft",
      targetPath: relativePath,
      description: `Unsaved GDD draft: ${relativePath}`,
    });
  }, [adapter, dirty, draftId, relativePath]);

  const handleSave = useCallback(async () => {
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await adapter.writeBoundDocument({
        relativePath,
        content,
        expectedSha256: sha256,
        boardId,
      });
      setSha256(res.sha256);
      setDirty(false);
      onSaved();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }, [adapter, boardId, content, onSaved, relativePath, sha256]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={copy.gddModalTitle}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(31,28,24,0.32)] backdrop-blur-[2px] p-6"
    >
      <div
        className="flex h-[82vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border shadow-2xl"
        style={{
          backgroundColor: "var(--ui-bg-surface)",
          borderColor: "var(--ui-border-strong)",
          color: "var(--ui-text-primary)",
        }}
      >
        <header
          className="flex items-center justify-between border-b px-4 py-3"
          style={{ borderColor: "var(--ui-border)" }}
        >
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4" style={{ color: "var(--ui-accent)" }} />
            <span className="text-sm font-semibold">{copy.gddModalTitle}</span>
            <span
              className="rounded px-2 py-0.5 font-mono text-[11px]"
              style={{
                backgroundColor: "var(--ui-bg-elevated)",
                color: "var(--ui-text-secondary)",
              }}
            >
              {relativePath}
            </span>
            <span
              className="rounded px-2 py-0.5 text-[11px]"
              style={{
                backgroundColor: "var(--ui-bg-muted)",
                color: dirty ? "var(--ui-warning)" : "var(--ui-success)",
              }}
            >
              {dirty ? copy.unsavedBadge : copy.syncedBadge}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium disabled:opacity-50"
              style={{
                backgroundColor: "var(--ui-accent)",
                color: "var(--ui-accent-fg)",
              }}
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? copy.savingBtn : copy.saveBtn}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1.5 hover:opacity-80"
              title={copy.closeBtn}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {errorMsg ? (
          <div
            className="border-b px-4 py-2 text-xs"
            style={{
              borderColor: "var(--ui-danger)",
              color: "var(--ui-danger)",
            }}
          >
            {errorMsg}
          </div>
        ) : null}

        <div className="grid flex-1 grid-cols-1 overflow-hidden md:grid-cols-2">
          {/* 左侧 Markdown 源码编辑区 */}
          <textarea
            value={content}
            onChange={(e) => {
              setContent(e.target.value);
              setDirty(true);
            }}
            spellCheck={false}
            className="h-full w-full resize-none border-r p-4 font-mono text-xs leading-relaxed outline-none"
            style={{
              backgroundColor: "var(--ui-bg-muted)",
              borderColor: "var(--ui-border)",
              color: "var(--ui-text-primary)",
            }}
          />

          {/* 右侧轻量实时排版预览区 */}
          <div className="flex h-full flex-col overflow-y-auto p-5">
            <div
              className="mb-3 flex items-center justify-between text-[11px]"
              style={{ color: "var(--ui-text-muted)" }}
            >
              <span className="font-semibold uppercase">{copy.gddPreviewTab}</span>
              <span>{copy.gddSplitHint}</span>
            </div>
            <div className="space-y-2 text-xs leading-relaxed">
              {content.split("\n").map((line, idx) => {
                if (line.startsWith("# ")) {
                  return (
                    <h1 key={idx} className="pt-2 text-lg font-bold">
                      {line.slice(2)}
                    </h1>
                  );
                }
                if (line.startsWith("## ")) {
                  return (
                    <h2 key={idx} className="pt-2 text-sm font-semibold">
                      {line.slice(3)}
                    </h2>
                  );
                }
                if (line.startsWith("- ")) {
                  return (
                    <div key={idx} className="pl-3">
                      • {line.slice(2)}
                    </div>
                  );
                }
                return (
                  <p key={idx} className="min-h-[1rem] whitespace-pre-wrap">
                    {line}
                  </p>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
