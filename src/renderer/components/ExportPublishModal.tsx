// 本地游戏工程 ZIP 导出弹窗（Beta 版仅保留真实可用的本地导出，隐藏未接云端的社区发布入口，并透明标注产物类型）
import React, { useState } from "react";
import { AlertTriangle, CheckCircle2, FolderOpen, Package, X } from "lucide-react";
import type { ProjectState } from "../../shared/contracts.js";
import type {
  CommunityGameListing,
  ExportPackageResult,
  ExportTargetKind,
} from "../../shared/publish-contract.js";
import { studioApi } from "../api.js";
import { useStudioPreferences } from "../i18n.js";

export interface ExportPublishModalProps {
  readonly open: boolean;
  readonly project: ProjectState;
  readonly onClose: () => void;
  readonly onPublished?: (listing: CommunityGameListing) => void;
}

export function ExportPublishModal(props: ExportPublishModalProps): React.ReactElement | null {
  const { open, project, onClose } = props;
  const { dict } = useStudioPreferences();

  const [target, setTarget] = useState<ExportTargetKind>(
    project.engineKind === "godot" ? "godot-web" : "web-zip",
  );
  const [exporting, setExporting] = useState(false);
  const [exportResult, setExportResult] = useState<ExportPackageResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const handleExportOnly = async () => {
    setExporting(true);
    setErrorMsg(null);
    try {
      const res = await studioApi.exportProjectPackage(project.id, target);
      setExportResult(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  const openReleaseFolder = () => {
    if (!exportResult || !window.meowaDesktop?.openExternalPath) return;
    // 打开归档文件所在的 release 目录（避免直接执行文件）
    const slashIdx = Math.max(
      exportResult.archivePath.lastIndexOf("\\"),
      exportResult.archivePath.lastIndexOf("/"),
    );
    const parentDir = slashIdx > 0 ? exportResult.archivePath.slice(0, slashIdx) : project.workspacePath;
    void window.meowaDesktop.openExternalPath(parentDir);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={dict.publishModal.title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(31,28,24,0.32)] p-6 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="flex w-full max-w-xl flex-col overflow-hidden rounded-xl border shadow-2xl"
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
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Package className="h-4 w-4" style={{ color: "var(--ui-accent)" }} />
            <span>{dict.publishModal.title}</span>
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 hover:opacity-80">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="space-y-4 p-5 text-xs">
          {errorMsg ? (
            <div
              className="rounded border p-2.5"
              style={{ borderColor: "var(--ui-danger)", color: "var(--ui-danger)" }}
            >
              {errorMsg}
            </div>
          ) : null}

          {/* 本地打包区域 */}
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <select
                value={target}
                onChange={(e) => setTarget(e.target.value as ExportTargetKind)}
                className="flex-1 rounded border px-2.5 py-1.5 outline-none"
                style={{
                  backgroundColor: "var(--ui-bg-elevated)",
                  borderColor: "var(--ui-border)",
                }}
              >
                <option value="web-zip">{dict.publishModal.targetWebZip}</option>
                <option value="godot-web">{dict.publishModal.targetGodotWeb}</option>
                <option value="godot-desktop">{dict.publishModal.targetGodotDesktop}</option>
              </select>

              <button
                type="button"
                disabled={exporting}
                onClick={() => void handleExportOnly()}
                className="inline-flex items-center gap-1.5 rounded px-3.5 py-1.5 font-semibold disabled:opacity-60"
                style={{
                  backgroundColor: "var(--ui-accent)",
                  color: "var(--ui-accent-fg)",
                }}
              >
                <Package className="h-3.5 w-3.5" />
                <span>
                  {exporting
                    ? dict.publishModal.exportingBtn
                    : dict.publishModal.exportLocalBtn}
                </span>
              </button>
            </div>
          </div>

          {/* 审计报告与产物类型透明提示 */}
          {exportResult ? (
            <div
              className="space-y-2 rounded border p-3 font-mono text-[11px]"
              style={{
                borderColor: "var(--ui-border)",
                backgroundColor: "var(--ui-bg-elevated)",
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5" style={{ color: "var(--ui-success)" }}>
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">
                    {dict.publishModal.archiveSavedPrefix} {exportResult.archivePath}
                  </span>
                </div>
                {window.meowaDesktop?.openExternalPath ? (
                  <button
                    type="button"
                    onClick={openReleaseFolder}
                    className="inline-flex shrink-0 items-center gap-1 rounded border px-2 py-0.5 font-sans text-[11px]"
                    style={{ borderColor: "var(--ui-border-strong)" }}
                  >
                    <FolderOpen className="h-3 w-3" />
                    <span>{dict.publishModal.openFolderBtn}</span>
                  </button>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="rounded px-1.5 py-0.5 font-sans text-[11px] font-medium"
                  style={{
                    backgroundColor: "var(--ui-bg-surface)",
                    color:
                      exportResult.exportMode === "release_build"
                        ? "var(--ui-success)"
                        : "var(--ui-warning)",
                  }}
                >
                  {exportResult.exportMode === "release_build"
                    ? dict.publishModal.modeReleaseBadge
                    : dict.publishModal.modeSourceBadge}
                </span>
                <span className="opacity-80">
                  buildHash32: {exportResult.buildHash32} ({exportResult.fileCount})
                </span>
              </div>

              {exportResult.exportMode === "source_archive" ? (
                <div
                  className="flex items-start gap-1.5 rounded border p-2 font-sans text-[11px] leading-relaxed"
                  style={{
                    borderColor: "var(--ui-warning)",
                    color: "var(--ui-warning)",
                    backgroundColor: "var(--ui-bg-surface)",
                  }}
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{dict.publishModal.modeSourceHint}</span>
                </div>
              ) : null}

              {exportResult.warnings.map((w, idx) => (
                <div
                  key={idx}
                  className="flex items-start gap-1.5 pt-1 font-sans"
                  style={{ color: "var(--ui-warning)" }}
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{w.message}</span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
