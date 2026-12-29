// 聊天流内嵌视频成片审阅卡片（VideoDeliverableCard）
// 实时订阅 video.job.updated SSE 进度，展示双语成片播放器、四态诚实质检报告、抽帧审校图、
// 过期提醒、一键升级 1080p 正式版、一键回写画布与针对镜头提局部修改意见。

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Film,
  Grid2x2,
  Layers,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  XCircle,
} from "lucide-react";
import type { AuditVerdict, VideoJobRecord } from "@meowa/video-core";
import { buildVideoMediaUrl, studioApi } from "../api.js";
import { useStudioPreferences } from "../i18n.js";

export interface VideoDeliverableCardProps {
  readonly projectId: string;
  readonly jobId: string;
  readonly onInsertChatPrompt?: (prompt: string) => void;
}

function fileBasename(relPath: string): string {
  const clean = relPath.replace(/\\/gu, "/");
  const idx = clean.lastIndexOf("/");
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

function verdictTone(verdict: AuditVerdict | undefined): {
  readonly color: string;
  readonly labelKey: "verdictPass" | "verdictWarn" | "verdictFail" | "verdictNotChecked";
} {
  if (verdict === "PASS") return { color: "var(--ui-success)", labelKey: "verdictPass" };
  if (verdict === "WARN") return { color: "var(--ui-warning)", labelKey: "verdictWarn" };
  if (verdict === "FAIL") return { color: "var(--ui-danger)", labelKey: "verdictFail" };
  return { color: "var(--ui-text-muted)", labelKey: "verdictNotChecked" };
}

export const VideoDeliverableCard: React.FC<VideoDeliverableCardProps> = ({
  projectId,
  jobId,
  onInsertChatPrompt,
}) => {
  const { dict } = useStudioPreferences();
  const v = dict.videoAgent;
  const [job, setJob] = useState<VideoJobRecord | null>(null);
  const [activeLocale, setActiveLocale] = useState<string>("");
  const [showGrid, setShowGrid] = useState(false);
  const [showAuditDetails, setShowAuditDetails] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [attachedNote, setAttachedNote] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isStale, setIsStale] = useState(false);

  const fetchJob = useCallback(async () => {
    try {
      const res = await studioApi.getVideoJob(projectId, jobId);
      setJob(res.job);
      if (res.job.outputs.length > 0) {
        setActiveLocale((prev) =>
          res.job.outputs.some((o) => o.locale === prev) ? prev : res.job.outputs[0]!.locale,
        );
      }
      // 核对当前工程修订号，若用户执行了 Undo 或修改了画布资产则标注「成片已过期」
      const detail = await studioApi.getVideoProject(projectId, res.job.videoSlug).catch(() => null);
      if (detail) {
        setIsStale(
          detail.project.revision !== res.job.baseRevision || detail.staleAssets.length > 0,
        );
      }
    } catch {
      // 忽略已清理的历史任务
    }
  }, [jobId, projectId]);

  useEffect(() => {
    void fetchJob();
    const unsub = studioApi.subscribeEvents((evt) => {
      if (evt.type === "video.job.updated" && evt.jobId === jobId) {
        void fetchJob();
      }
    });
    return unsub;
  }, [fetchJob, jobId]);

  if (!job) return null;

  const activeOutput =
    job.outputs.find((o) => o.locale === activeLocale) ?? job.outputs[0] ?? null;
  const audit = activeOutput?.auditReport;
  const tone = verdictTone(audit?.overallVerdict);

  const handleAttachToCanvas = async () => {
    if (!activeOutput) return;
    setAttaching(true);
    setActionError(null);
    try {
      await studioApi.attachVideoToCanvas(projectId, job.videoSlug, {
        locale: activeOutput.locale,
        revisionId: activeOutput.revisionId,
      });
      setAttachedNote(v.attachedToCanvasDone);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setAttaching(false);
    }
  };

  const handleRenderFinal1080p = async () => {
    setActionError(null);
    try {
      await studioApi.startVideoJob(projectId, job.videoSlug, {
        kind: "render",
        quality: "1080p",
        audit: true,
      });
      onInsertChatPrompt?.(
        v.upgradeRenderPrompt.replace("{slug}", job.videoSlug),
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const videoUrl = activeOutput
    ? buildVideoMediaUrl(
        projectId,
        job.videoSlug,
        activeOutput.revisionId,
        fileBasename(activeOutput.videoRelativePath),
      )
    : null;
  const gridUrl =
    activeOutput?.proofGridRelativePath
      ? buildVideoMediaUrl(
          projectId,
          job.videoSlug,
          activeOutput.revisionId,
          fileBasename(activeOutput.proofGridRelativePath),
        )
      : null;

  return (
    <div
      className="overflow-hidden rounded-xl border text-[13px]"
      style={{
        backgroundColor: "var(--ui-bg-surface)",
        borderColor: "var(--ui-border)",
        color: "var(--ui-text-primary)",
      }}
    >
      {/* 顶栏：工程名、画质、状态与诚实质检徽章 */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2.5"
        style={{ borderColor: "var(--ui-border)" }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <Film className="h-4 w-4 shrink-0" style={{ color: "var(--ui-accent)" }} />
          <span className="truncate font-semibold">{job.videoSlug}</span>
          <span
            className="rounded px-1.5 py-0.5 text-[11px] font-medium"
            style={{ backgroundColor: "var(--ui-bg-elevated)", color: "var(--ui-text-secondary)" }}
          >
            {job.quality}
          </span>
          {isStale ? (
            <span
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px]"
              style={{ backgroundColor: "rgba(245,158,11,0.14)", color: "var(--ui-warning)" }}
            >
              <AlertTriangle className="h-3 w-3" />
              {v.staleBadge}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          {job.state === "running" || job.state === "queued" ? (
            <span
              className="inline-flex items-center gap-1.5 text-[12px]"
              style={{ color: "var(--ui-accent)" }}
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {job.phase} · {job.progress}%
            </span>
          ) : job.state === "failed" ? (
            <span
              className="inline-flex items-center gap-1 text-[12px]"
              style={{ color: "var(--ui-danger)" }}
            >
              <XCircle className="h-3.5 w-3.5" />
              {v.jobFailed}
            </span>
          ) : audit ? (
            <button
              type="button"
              onClick={() => setShowAuditDetails((s) => !s)}
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
              style={{ backgroundColor: "var(--ui-bg-elevated)", color: tone.color }}
            >
              {audit.overallVerdict === "PASS" ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <ShieldAlert className="h-3.5 w-3.5" />
              )}
              <span>
                {v[tone.labelKey]} · {audit.totalFramesScanned}f
              </span>
            </button>
          ) : null}
        </div>
      </div>

      {/* 进行中进度条 */}
      {job.state === "running" || job.state === "queued" ? (
        <div className="px-3.5 py-3">
          <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: "var(--ui-bg-elevated)" }}>
            <div
              className="h-full rounded-full transition-all"
              style={{ width: `${Math.max(4, job.progress)}%`, backgroundColor: "var(--ui-accent)" }}
            />
          </div>
        </div>
      ) : null}

      {/* 失败详情 */}
      {job.error ? (
        <div className="px-3.5 py-2.5 text-[12px]" style={{ color: "var(--ui-danger)" }}>
          {job.error}
        </div>
      ) : null}

      {/* 双语切换与成片播放区 */}
      {job.outputs.length > 0 && activeOutput ? (
        <div className="space-y-2.5 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {job.outputs.map((out) => (
                <button
                  key={out.locale}
                  type="button"
                  onClick={() => setActiveLocale(out.locale)}
                  className="rounded-md px-2.5 py-1 text-[12px] font-medium"
                  style={{
                    backgroundColor:
                      out.locale === activeOutput.locale
                        ? "var(--ui-accent)"
                        : "var(--ui-bg-elevated)",
                    color:
                      out.locale === activeOutput.locale ? "#fff" : "var(--ui-text-secondary)",
                  }}
                >
                  {out.locale}
                </button>
              ))}
            </div>
            {gridUrl ? (
              <button
                type="button"
                onClick={() => setShowGrid((s) => !s)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] hover:opacity-90"
                style={{ backgroundColor: "var(--ui-bg-elevated)", color: "var(--ui-text-secondary)" }}
              >
                <Grid2x2 className="h-3.5 w-3.5" />
                <span>{showGrid ? v.hideGridBtn : v.showGridBtn}</span>
              </button>
            ) : null}
          </div>

          {showGrid && gridUrl ? (
            <img
              src={gridUrl}
              alt={`${job.videoSlug} ${activeOutput.locale} contact sheet`}
              className="w-full rounded-lg border"
              style={{ borderColor: "var(--ui-border)" }}
            />
          ) : videoUrl ? (
            <video
              key={videoUrl}
              src={videoUrl}
              controls
              playsInline
              className="max-h-[340px] w-full rounded-lg bg-black"
            />
          ) : null}

          {/* 可展开的四态质检细目 */}
          {showAuditDetails && audit ? (
            <div
              className="space-y-1.5 rounded-lg border p-2.5 text-[12px]"
              style={{ backgroundColor: "var(--ui-bg-elevated)", borderColor: "var(--ui-border)" }}
            >
              {audit.checks.map((chk) => (
                <div key={chk.name} className="flex items-start justify-between gap-2">
                  <span className="font-mono text-[11px]" style={{ color: "var(--ui-text-secondary)" }}>
                    {chk.name}
                  </span>
                  <span className="text-right text-[11px]" style={{ color: verdictTone(chk.verdict).color }}>
                    [{chk.verdict}] {chk.detail}
                  </span>
                </div>
              ))}
              {audit.issues.length > 0 ? (
                <div className="border-t pt-1.5" style={{ borderColor: "var(--ui-border)" }}>
                  {audit.issues.slice(0, 6).map((iss, idx) => (
                    <div key={`${iss.code}_${idx}`} className="text-[11px]" style={{ color: "var(--ui-warning)" }}>
                      • {iss.message}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 快捷操作条：局部修改、升级 1080p、一键回写画布 */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {onInsertChatPrompt ? (
              <button
                type="button"
                onClick={() =>
                  onInsertChatPrompt(
                    v.requestEditPrompt
                      .replace("{slug}", job.videoSlug)
                      .replace("{locale}", activeOutput.locale),
                  )
                }
                className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[12px]"
                style={{ backgroundColor: "var(--ui-bg-elevated)", color: "var(--ui-text-primary)" }}
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                <span>{v.editLocallyBtn}</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => void handleAttachToCanvas()}
              disabled={attaching}
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[12px]"
              style={{ backgroundColor: "var(--ui-bg-elevated)", color: "var(--ui-text-primary)" }}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>{attaching ? v.attachingBtn : attachedNote ?? v.attachToCanvasBtn}</span>
            </button>

            {job.quality === "720p" ? (
              <button
                type="button"
                onClick={() => void handleRenderFinal1080p()}
                className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[12px] font-medium"
                style={{ backgroundColor: "var(--ui-accent)", color: "#fff" }}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>{v.render1080pBtn}</span>
              </button>
            ) : isStale ? (
              <button
                type="button"
                onClick={() =>
                  void studioApi.startVideoJob(projectId, job.videoSlug, {
                    kind: "render",
                    quality: job.quality,
                    audit: true,
                  })
                }
                className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[12px]"
                style={{ backgroundColor: "var(--ui-accent)", color: "#fff" }}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{v.rerenderBtn}</span>
              </button>
            ) : null}
          </div>

          {actionError ? (
            <div className="text-[11px]" style={{ color: "var(--ui-danger)" }}>
              {actionError}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
