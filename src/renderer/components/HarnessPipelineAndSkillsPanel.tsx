// 右侧工作台「研发管线」面板：集成有界五工种自治流水线（交接卡片 + 单工种局部回滚 + 断点续跑）与 SkillsGuard 自进化技能管家
import React, { useCallback, useEffect, useState } from "react";
import {
  Archive,
  BookOpen,
  CheckCircle2,
  Pin,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Workflow,
} from "lucide-react";
import type { ProjectState } from "../../shared/contracts.js";
import type {
  GamePipelineRoleId,
  LearnedSkillView,
  PipelineRunView,
  SkillSecurityScanView,
} from "../../shared/harness-contracts.js";
import { studioApi } from "../api.js";
import { useStudioPreferences } from "../i18n.js";

export interface HarnessPipelineAndSkillsPanelProps {
  readonly project: ProjectState;
  readonly activeConversationId: string;
  readonly workspaceRevision: number;
  readonly onWorkspaceChanged: () => void;
}

const DEFAULT_SKILL_TEMPLATE = [
  "---",
  "name: jump-buffer-tuning",
  "description: Coyote time and jump buffer feel pattern.",
  "---",
  "",
  "## When to Use",
  "Use when tuning platformer jump responsiveness.",
  "",
  "## Procedure",
  "1. Expose coyote_ms (90ms) and jump_buffer_ms (110ms) in tuning.json.",
].join("\n");

export function HarnessPipelineAndSkillsPanel(
  props: HarnessPipelineAndSkillsPanelProps,
): React.ReactElement {
  const { project, activeConversationId, workspaceRevision, onWorkspaceChanged } = props;
  const { dict } = useStudioPreferences();

  const [subTab, setSubTab] = useState<"pipeline" | "skills">("pipeline");
  const [banner, setBanner] = useState<{ kind: "error" | "success"; text: string } | null>(null);

  // 五工种流水线状态
  const [pipelines, setPipelines] = useState<readonly PipelineRunView[]>([]);
  const [goal, setGoal] = useState("");
  const [maxTokens, setMaxTokens] = useState(200_000);
  const [maxCredits, setMaxCredits] = useState(25);
  const [runningPipeline, setRunningPipeline] = useState(false);

  // 自进化技能管家状态
  const [skills, setSkills] = useState<readonly LearnedSkillView[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [skillSlug, setSkillSlug] = useState("jump-buffer-tuning");
  const [skillContent, setSkillContent] = useState(DEFAULT_SKILL_TEMPLATE);
  const [scanResult, setScanResult] = useState<{
    readonly scan: SkillSecurityScanView;
    readonly formatError?: string;
  } | null>(null);
  const [userApprovedDiff, setUserApprovedDiff] = useState(false);
  const [savingSkill, setSavingSkill] = useState(false);

  const reloadData = useCallback(async () => {
    try {
      const [pipeRes, skillRes] = await Promise.all([
        studioApi.listPipelines(project.id),
        studioApi.listLearnedSkills(project.id, showArchived),
      ]);
      setPipelines(pipeRes.pipelines);
      setSkills(skillRes.skills);
    } catch {
      // 忽略瞬时网络波动
    }
  }, [project.id, showArchived]);

  useEffect(() => {
    void reloadData();
  }, [reloadData, workspaceRevision]);

  const handleStartPipeline = async (existingPipelineRunId?: string, existingGoal?: string) => {
    const targetGoal = (existingGoal ?? goal).trim();
    if (!targetGoal) return;
    setRunningPipeline(true);
    setBanner(null);
    try {
      await studioApi.startPipeline(project.id, {
        conversationId: activeConversationId || "pipeline_ui",
        goal: targetGoal,
        existingPipelineRunId,
        budget: {
          maxTotalTokens: maxTokens,
          maxCloudCredits: maxCredits,
        },
      });
      if (!existingPipelineRunId) setGoal("");
      await reloadData();
      onWorkspaceChanged();
    } catch (err) {
      setBanner({ kind: "error", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setRunningPipeline(false);
    }
  };

  const handleRollbackFromRole = async (pipelineRunId: string, role: GamePipelineRoleId) => {
    setRunningPipeline(true);
    setBanner(null);
    try {
      await studioApi.rollbackPipeline(project.id, pipelineRunId, role);
      await reloadData();
      onWorkspaceChanged();
    } catch (err) {
      setBanner({ kind: "error", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setRunningPipeline(false);
    }
  };

  const handleScanSkill = async () => {
    setBanner(null);
    setUserApprovedDiff(false);
    try {
      const res = await studioApi.scanSkillMarkdown(project.id, skillContent);
      setScanResult({ scan: res.scan, formatError: res.formatError });
    } catch (err) {
      setBanner({ kind: "error", text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleSaveSkill = async () => {
    if (!scanResult || scanResult.scan.blocked || scanResult.formatError || !userApprovedDiff) {
      return;
    }
    setSavingSkill(true);
    setBanner(null);
    try {
      await studioApi.curateLearnedSkill(project.id, {
        slug: skillSlug.trim(),
        content: skillContent,
        origin: "user",
        pinned: false,
        approval: {
          userApprovedDiff: true,
          approvedContentSha256: scanResult.scan.contentSha256,
          approvedScannerVersion: scanResult.scan.scannerVersion,
        },
      });
      setScanResult(null);
      setUserApprovedDiff(false);
      await reloadData();
    } catch (err) {
      setBanner({ kind: "error", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSavingSkill(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden text-xs">
      {/* 顶部子页签栏 */}
      <div
        className="flex items-center justify-between border-b px-3 py-2"
        style={{
          backgroundColor: "var(--ui-bg-muted)",
          borderColor: "var(--ui-border)",
        }}
      >
        <div
          className="inline-flex rounded border p-0.5"
          style={{
            backgroundColor: "var(--ui-bg-surface)",
            borderColor: "var(--ui-border-strong)",
          }}
        >
          <button
            type="button"
            onClick={() => setSubTab("pipeline")}
            className="inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium"
            style={{
              backgroundColor: subTab === "pipeline" ? "var(--ui-accent)" : "transparent",
              color: subTab === "pipeline" ? "var(--ui-accent-fg)" : "var(--ui-text-secondary)",
            }}
          >
            <Workflow className="h-3.5 w-3.5" />
            <span>{dict.harnessPanel.subTabPipeline}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab("skills")}
            className="inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium"
            style={{
              backgroundColor: subTab === "skills" ? "var(--ui-accent)" : "transparent",
              color: subTab === "skills" ? "var(--ui-accent-fg)" : "var(--ui-text-secondary)",
            }}
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>{dict.harnessPanel.subTabSkills}</span>
          </button>
        </div>

        {subTab === "skills" ? (
          <div className="flex items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
              />
              <span style={{ color: "var(--ui-text-secondary)" }}>
                {dict.harnessPanel.showArchivedLabel}
              </span>
            </label>
            <button
              type="button"
              onClick={() => {
                void studioApi
                  .archiveStaleSkills(project.id)
                  .then(() => reloadData())
                  .catch((err) =>
                    setBanner({
                      kind: "error",
                      text: err instanceof Error ? err.message : String(err),
                    }),
                  );
              }}
              className="inline-flex items-center gap-1 rounded border px-2 py-1"
              style={{
                borderColor: "var(--ui-border-strong)",
                color: "var(--ui-text-primary)",
              }}
            >
              <Archive className="h-3 w-3" />
              <span>{dict.harnessPanel.archiveStaleBtn}</span>
            </button>
          </div>
        ) : null}
      </div>

      {banner ? (
        <div
          className="border-b px-3 py-1.5"
          style={{
            borderColor: "var(--ui-border)",
            color: banner.kind === "error" ? "var(--ui-danger)" : "var(--ui-success)",
            backgroundColor: "var(--ui-bg-elevated)",
          }}
        >
          {banner.text}
        </div>
      ) : null}

      {subTab === "pipeline" ? (
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {/* 启动五工种流水线控制卡 */}
          <div
            className="space-y-2.5 rounded-lg border p-3.5"
            style={{
              backgroundColor: "var(--ui-bg-elevated)",
              borderColor: "var(--ui-border)",
            }}
          >
            <input
              type="text"
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder={dict.harnessPanel.goalPlaceholder}
              className="w-full rounded border px-3 py-1.5 outline-none"
              style={{
                backgroundColor: "var(--ui-bg-surface)",
                borderColor: "var(--ui-border-strong)",
                color: "var(--ui-text-primary)",
              }}
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-1.5">
                  <span style={{ color: "var(--ui-text-secondary)" }}>
                    {dict.harnessPanel.maxTokensLabel}:
                  </span>
                  <input
                    type="number"
                    min={5000}
                    step={10000}
                    value={maxTokens}
                    onChange={(e) => setMaxTokens(Number(e.target.value) || 200_000)}
                    className="w-24 rounded border px-2 py-1 font-mono"
                    style={{
                      backgroundColor: "var(--ui-bg-surface)",
                      borderColor: "var(--ui-border)",
                    }}
                  />
                </label>

                <label className="inline-flex items-center gap-1.5">
                  <span style={{ color: "var(--ui-text-secondary)" }}>
                    {dict.harnessPanel.maxCreditsLabel}:
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={5}
                    value={maxCredits}
                    onChange={(e) => setMaxCredits(Number(e.target.value) || 0)}
                    className="w-16 rounded border px-2 py-1 font-mono"
                    style={{
                      backgroundColor: "var(--ui-bg-surface)",
                      borderColor: "var(--ui-border)",
                    }}
                  />
                </label>
              </div>

              <button
                type="button"
                disabled={runningPipeline || !goal.trim()}
                onClick={() => void handleStartPipeline()}
                className="inline-flex items-center gap-1.5 rounded px-3.5 py-1.5 font-medium disabled:opacity-50"
                style={{
                  backgroundColor: "var(--ui-accent)",
                  color: "var(--ui-accent-fg)",
                }}
              >
                <Play className="h-3.5 w-3.5" />
                <span>
                  {runningPipeline
                    ? dict.harnessPanel.runningPipelineBtn
                    : dict.harnessPanel.startPipelineBtn}
                </span>
              </button>
            </div>
          </div>

          {pipelines.length === 0 ? (
            <div
              className="rounded-lg border p-6 text-center"
              style={{
                borderColor: "var(--ui-border)",
                color: "var(--ui-text-muted)",
              }}
            >
              {dict.harnessPanel.emptyPipelines}
            </div>
          ) : (
            pipelines.map((pipe) => (
              <div
                key={pipe.pipelineRunId}
                className="space-y-3 rounded-lg border p-3.5"
                style={{
                  backgroundColor: "var(--ui-bg-surface)",
                  borderColor: "var(--ui-border)",
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold">{pipe.goal}</div>
                    <div className="mt-0.5 font-mono text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                      {pipe.pipelineRunId} · seq #{pipe.latestCommitSeq} · tokens {pipe.totalTokensSpent} · credits {pipe.totalCloudCreditsSpent}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className="rounded px-2 py-0.5 font-mono text-[11px] font-medium"
                      style={{
                        backgroundColor: "var(--ui-bg-elevated)",
                        color:
                          pipe.status === "completed"
                            ? "var(--ui-success)"
                            : pipe.status === "failed" || pipe.status === "circuit_broken"
                              ? "var(--ui-danger)"
                              : "var(--ui-warning)",
                      }}
                    >
                      {pipe.status}
                      {pipe.breakerReason ? ` (${pipe.breakerReason})` : ""}
                    </span>
                    {pipe.status === "rolled_back" ? (
                      <button
                        type="button"
                        disabled={runningPipeline}
                        onClick={() => void handleStartPipeline(pipe.pipelineRunId, pipe.goal)}
                        className="inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium"
                        style={{
                          backgroundColor: "var(--ui-accent)",
                          color: "var(--ui-accent-fg)",
                        }}
                      >
                        <Play className="h-3 w-3" />
                        <span>{dict.harnessPanel.resumePipelineBtn}</span>
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="space-y-2">
                  {pipe.stages.map((st) => (
                    <div
                      key={`${pipe.pipelineRunId}-${st.role}`}
                      className="rounded border p-2.5"
                      style={{
                        backgroundColor: "var(--ui-bg-muted)",
                        borderColor: "var(--ui-border)",
                      }}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2 font-mono font-semibold">
                          <span>{st.role}</span>
                          <span
                            className="text-[11px] font-normal"
                            style={{
                              color:
                                st.status === "completed"
                                  ? "var(--ui-success)"
                                  : st.status === "rolled_back"
                                    ? "var(--ui-warning)"
                                    : "var(--ui-danger)",
                            }}
                          >
                            [{st.status} · seq #{st.committedSeq}]
                          </span>
                        </div>
                        {st.status === "completed" ? (
                          <button
                            type="button"
                            disabled={runningPipeline}
                            onClick={() => void handleRollbackFromRole(pipe.pipelineRunId, st.role)}
                            className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px]"
                            style={{
                              borderColor: "var(--ui-border-strong)",
                              color: "var(--ui-text-primary)",
                            }}
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>{dict.harnessPanel.rollbackFromHereBtn}</span>
                          </button>
                        ) : null}
                      </div>

                      {st.handoffPacket ? (
                        <div className="mt-1.5 space-y-1 text-[11px]" style={{ color: "var(--ui-text-secondary)" }}>
                          <div>{st.handoffPacket.summary}</div>
                          {st.handoffPacket.acceptanceCriteria.length > 0 ? (
                            <div className="font-mono opacity-85">
                              {dict.harnessPanel.handoffTitle}{" "}
                              {st.handoffPacket.acceptanceCriteria.join(" | ")}
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      {st.error ? (
                        <div className="mt-1 font-mono text-[11px]" style={{ color: "var(--ui-danger)" }}>
                          {st.error}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        /* 自进化技能管家 (SkillsGuard) 视图 */
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          <div
            className="space-y-2.5 rounded-lg border p-3.5"
            style={{
              backgroundColor: "var(--ui-bg-elevated)",
              borderColor: "var(--ui-border)",
            }}
          >
            <div className="font-semibold">{dict.harnessPanel.skillNewTitle}</div>
            <input
              type="text"
              value={skillSlug}
              onChange={(e) => {
                setSkillSlug(e.target.value);
                setScanResult(null);
              }}
              placeholder={dict.harnessPanel.skillSlugPlaceholder}
              className="w-full rounded border px-2.5 py-1.5 font-mono"
              style={{
                backgroundColor: "var(--ui-bg-surface)",
                borderColor: "var(--ui-border)",
              }}
            />
            <textarea
              rows={6}
              value={skillContent}
              onChange={(e) => {
                setSkillContent(e.target.value);
                setScanResult(null);
                setUserApprovedDiff(false);
              }}
              placeholder={dict.harnessPanel.skillContentPlaceholder}
              className="w-full rounded border p-2.5 font-mono text-[11px]"
              style={{
                backgroundColor: "var(--ui-bg-surface)",
                borderColor: "var(--ui-border)",
              }}
            />

            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => void handleScanSkill()}
                className="inline-flex items-center gap-1.5 rounded border px-3 py-1.5 font-medium"
                style={{
                  borderColor: "var(--ui-border-strong)",
                  backgroundColor: "var(--ui-bg-surface)",
                  color: "var(--ui-text-primary)",
                }}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>{dict.harnessPanel.scanSkillBtn}</span>
              </button>

              {scanResult && !scanResult.scan.blocked && !scanResult.formatError ? (
                <button
                  type="button"
                  disabled={!userApprovedDiff || savingSkill || !skillSlug.trim()}
                  onClick={() => void handleSaveSkill()}
                  className="inline-flex items-center gap-1.5 rounded px-3.5 py-1.5 font-medium disabled:opacity-50"
                  style={{
                    backgroundColor: "var(--ui-accent)",
                    color: "var(--ui-accent-fg)",
                  }}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{dict.harnessPanel.saveSkillBtn}</span>
                </button>
              ) : null}
            </div>

            {scanResult ? (
              <div
                className="space-y-2 rounded border p-2.5"
                style={{
                  backgroundColor: "var(--ui-bg-surface)",
                  borderColor: scanResult.scan.blocked ? "var(--ui-danger)" : "var(--ui-border)",
                }}
              >
                <div className="flex items-center justify-between font-mono text-[11px]">
                  <span
                    style={{
                      color:
                        scanResult.scan.verdict === "safe"
                          ? "var(--ui-success)"
                          : scanResult.scan.verdict === "caution"
                            ? "var(--ui-warning)"
                            : "var(--ui-danger)",
                    }}
                  >
                    {scanResult.scan.verdict === "safe"
                      ? dict.harnessPanel.verdictSafe
                      : scanResult.scan.verdict === "caution"
                        ? dict.harnessPanel.verdictCaution
                        : dict.harnessPanel.verdictDangerous}
                  </span>
                  <span style={{ color: "var(--ui-text-muted)" }}>
                    sha256: {scanResult.scan.contentSha256.slice(0, 16)}…
                  </span>
                </div>

                {scanResult.formatError ? (
                  <div style={{ color: "var(--ui-danger)" }}>{scanResult.formatError}</div>
                ) : null}

                {scanResult.scan.findings.map((f) => (
                  <div
                    key={f.ruleId}
                    className="flex items-start gap-1.5 font-mono text-[11px]"
                    style={{
                      color: f.severity === "dangerous" ? "var(--ui-danger)" : "var(--ui-warning)",
                    }}
                  >
                    <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      [{f.ruleId}] {f.detail}
                    </span>
                  </div>
                ))}

                {!scanResult.scan.blocked && !scanResult.formatError ? (
                  <label className="mt-1 flex cursor-pointer items-center gap-2 pt-1">
                    <input
                      type="checkbox"
                      checked={userApprovedDiff}
                      onChange={(e) => setUserApprovedDiff(e.target.checked)}
                    />
                    <span>{dict.harnessPanel.approveDiffLabel}</span>
                  </label>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* 已固化项目技能列表 */}
          {skills.length === 0 ? (
            <div
              className="rounded-lg border p-6 text-center"
              style={{
                borderColor: "var(--ui-border)",
                color: "var(--ui-text-muted)",
              }}
            >
              {dict.harnessPanel.emptySkills}
            </div>
          ) : (
            <div className="space-y-2">
              {skills.map((sk) => (
                <div
                  key={sk.slug}
                  className="flex items-center justify-between rounded-lg border p-3"
                  style={{
                    backgroundColor: "var(--ui-bg-surface)",
                    borderColor: "var(--ui-border)",
                  }}
                >
                  <div className="min-w-0 flex-1 pr-3">
                    <div className="flex items-center gap-2 font-mono font-semibold">
                      <span>{sk.slug}</span>
                      <span className="text-[11px] font-normal opacity-75">
                        (hits: {sk.usageCount} · {sk.origin})
                      </span>
                    </div>
                    <div className="mt-0.5 truncate" style={{ color: "var(--ui-text-secondary)" }}>
                      {sk.description}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {sk.archivedAt ? (
                      <button
                        type="button"
                        onClick={() => {
                          void studioApi
                            .restoreLearnedSkill(project.id, sk.slug)
                            .then(() => reloadData());
                        }}
                        className="rounded border px-2.5 py-1 text-[11px]"
                        style={{
                          borderColor: "var(--ui-border-strong)",
                          color: "var(--ui-text-primary)",
                        }}
                      >
                        {dict.harnessPanel.restoreSkillBtn}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          void studioApi
                            .setLearnedSkillPinned(project.id, sk.slug, !sk.pinned)
                            .then(() => reloadData());
                        }}
                        className="inline-flex items-center gap-1 rounded border px-2.5 py-1 text-[11px]"
                        style={{
                          borderColor: sk.pinned ? "var(--ui-accent)" : "var(--ui-border-strong)",
                          color: sk.pinned ? "var(--ui-accent)" : "var(--ui-text-secondary)",
                        }}
                      >
                        <Pin className="h-3 w-3" />
                        <span>{sk.pinned ? dict.harnessPanel.unpinBtn : dict.harnessPanel.pinBtn}</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
