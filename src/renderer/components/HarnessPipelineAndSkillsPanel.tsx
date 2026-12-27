// 右侧工作台「技能管家」面板：提供 SkillsGuard 自进化技能审计、置顶与归档管理
// （注：五工种自治流水线将在接入真实多 Agent 调度后开放，Beta 版本不展示硬编码脚手架）
import React, { useCallback, useEffect, useState } from "react";
import {
  Archive,
  BookOpen,
  CheckCircle2,
  Pin,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import type { ProjectState } from "../../shared/contracts.js";
import type {
  LearnedSkillView,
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
  const { project, workspaceRevision } = props;
  const { dict } = useStudioPreferences();

  const [banner, setBanner] = useState<{ kind: "error" | "success"; text: string } | null>(null);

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
      const skillRes = await studioApi.listLearnedSkills(project.id, showArchived);
      setSkills(skillRes.skills);
    } catch {
      // 忽略瞬时网络波动
    }
  }, [project.id, showArchived]);

  useEffect(() => {
    void reloadData();
  }, [reloadData, workspaceRevision]);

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
      {/* 顶部子页签栏（Beta 版仅开放真实可用的自进化技能管家） */}
      <div
        className="flex items-center justify-between border-b px-3 py-2"
        style={{
          backgroundColor: "var(--ui-bg-muted)",
          borderColor: "var(--ui-border)",
        }}
      >
        <div className="inline-flex items-center gap-1.5 font-medium" style={{ color: "var(--ui-text-primary)" }}>
          <BookOpen className="h-3.5 w-3.5" style={{ color: "var(--ui-accent)" }} />
          <span>{dict.harnessPanel.subTabSkills}</span>
        </div>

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

      {/* 自进化技能管家 (SkillsGuard) 视图 */}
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
    </div>
  );
}
