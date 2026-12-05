// M6 本地 ZIP 导出与独立沙箱域名社区发布弹窗
import React, { useState } from "react";
import { AlertTriangle, CheckCircle2, Globe, Package, UploadCloud, X } from "lucide-react";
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
  const { open, project, onClose, onPublished } = props;
  const { dict } = useStudioPreferences();

  const [target, setTarget] = useState<ExportTargetKind>(
    project.engineKind === "godot" ? "godot-web" : "web-zip",
  );
  const [title, setTitle] = useState(project.name);
  const [summary, setSummary] = useState("");
  const [remixAllowed, setRemixAllowed] = useState(true);
  const [busyMode, setBusyMode] = useState<"export" | "publish" | null>(null);
  const [exportResult, setExportResult] = useState<ExportPackageResult | null>(null);
  const [publishedListing, setPublishedListing] = useState<CommunityGameListing | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const handleExportOnly = async () => {
    setBusyMode("export");
    setErrorMsg(null);
    try {
      const res = await studioApi.exportProjectPackage(project.id, target);
      setExportResult(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMode(null);
    }
  };

  const handlePublish = async () => {
    setBusyMode("publish");
    setErrorMsg(null);
    try {
      const res = await studioApi.publishProject(project.id, {
        title: title.trim() || project.name,
        summary: summary.trim() || undefined,
        remixAllowed,
      });
      setExportResult(res.exportResult);
      setPublishedListing(res.listing);
      onPublished?.(res.listing);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMode(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(31,28,24,0.32)] backdrop-blur-[2px] p-6">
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
                disabled={busyMode !== null}
                onClick={() => void handleExportOnly()}
                className="inline-flex items-center gap-1.5 rounded border px-3.5 py-1.5 font-medium"
                style={{ borderColor: "var(--ui-border-strong)" }}
              >
                <Package className="h-3.5 w-3.5" />
                <span>
                  {busyMode === "export"
                    ? dict.publishModal.exportingBtn
                    : dict.publishModal.exportLocalBtn}
                </span>
              </button>
            </div>
          </div>

          {/* 社区沙箱一键发布区域 */}
          <div
            className="space-y-3 rounded-lg border p-3.5"
            style={{
              borderColor: "var(--ui-border)",
              backgroundColor: "var(--ui-bg-muted)",
            }}
          >
            <div className="flex items-center gap-1.5 font-semibold">
              <Globe className="h-3.5 w-3.5" style={{ color: "var(--ui-accent)" }} />
              <span>{dict.publishModal.publishSectionTitle}</span>
            </div>

            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={dict.publishModal.gameTitlePlaceholder}
              className="w-full rounded border px-2.5 py-1.5 outline-none"
              style={{
                backgroundColor: "var(--ui-bg-surface)",
                borderColor: "var(--ui-border)",
              }}
            />

            <textarea
              rows={2}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder={dict.publishModal.gameSummaryPlaceholder}
              className="w-full resize-none rounded border px-2.5 py-1.5 outline-none"
              style={{
                backgroundColor: "var(--ui-bg-surface)",
                borderColor: "var(--ui-border)",
              }}
            />

            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={remixAllowed}
                onChange={(e) => setRemixAllowed(e.target.checked)}
              />
              <span>{dict.publishModal.allowRemixLabel}</span>
            </label>

            <button
              type="button"
              disabled={busyMode !== null}
              onClick={() => void handlePublish()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded py-2 font-semibold"
              style={{
                backgroundColor: "var(--ui-accent)",
                color: "var(--ui-accent-fg)",
              }}
            >
              <UploadCloud className="h-4 w-4" />
              <span>
                {busyMode === "publish"
                  ? dict.publishModal.publishingBtn
                  : dict.publishModal.publishBtn}
              </span>
            </button>
          </div>

          {/* 审计报告与成功回执 */}
          {exportResult ? (
            <div
              className="space-y-1.5 rounded border p-3 font-mono text-[11px]"
              style={{
                borderColor: "var(--ui-border)",
                backgroundColor: "var(--ui-bg-elevated)",
              }}
            >
              <div className="flex items-center gap-1.5" style={{ color: "var(--ui-success)" }}>
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span className="truncate">
                  {dict.publishModal.archiveSavedPrefix} {exportResult.archivePath}
                </span>
              </div>
              <div>
                buildHash32: {exportResult.buildHash32} ({exportResult.fileCount} files)
              </div>
              {exportResult.warnings.map((w, idx) => (
                <div
                  key={idx}
                  className="flex items-start gap-1.5 pt-1"
                  style={{ color: "var(--ui-warning)" }}
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{w.message}</span>
                </div>
              ))}
            </div>
          ) : null}

          {publishedListing ? (
            <div
              className="rounded border p-3 font-mono text-[11px]"
              style={{
                borderColor: "var(--ui-success)",
                color: "var(--ui-success)",
              }}
            >
              {dict.publishModal.sandboxUrlPrefix} {publishedListing.sandboxPlayUrl}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
