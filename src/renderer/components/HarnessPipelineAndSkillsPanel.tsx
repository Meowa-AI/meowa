// 精简版「技能管家」面板：专注检测、一键安装、更新与卸载官方 Meowa-AI/meowa-skills
// 直接对接 Codex / Claude Code / Antigravity 原生渐进加载目录，彻底替代繁琐的手写 YAML 审计流
import React, { useCallback, useEffect, useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { ProjectState } from "../../shared/contracts.js";
import {
  MEOWA_SKILLS_REPO_URL,
  type MeowaInstalledSkillItem,
  type MeowaSkillsInstallScope,
  type MeowaSkillsStatusResponse,
} from "../../shared/meowa-skills.js";
import { studioApi } from "../api.js";
import { useStudioPreferences } from "../i18n.js";
import { openExternalLink } from "./HelpButton.js";

export interface HarnessPipelineAndSkillsPanelProps {
  /** 可选当前打开项目；为空时仅展示全局技能安装与标准目录状态 */
  readonly project?: ProjectState | null;
  readonly activeConversationId?: string;
  readonly workspaceRevision?: number;
  readonly onWorkspaceChanged?: () => void;
}

export function HarnessPipelineAndSkillsPanel(
  props: HarnessPipelineAndSkillsPanelProps,
): React.ReactElement {
  const { project = null, workspaceRevision = 0, onWorkspaceChanged } = props;
  const { dict } = useStudioPreferences();
  const s = dict.meowaSkills;

  const [status, setStatus] = useState<MeowaSkillsStatusResponse | null>(null);
  const [checking, setChecking] = useState(false);
  const [syncingScope, setSyncingScope] = useState<MeowaSkillsInstallScope | null>(null);
  const [banner, setBanner] = useState<{ kind: "error" | "success"; text: string } | null>(null);

  const loadStatus = useCallback(
    async (checkRemote = false) => {
      setChecking(true);
      if (checkRemote) setBanner(null);
      try {
        const res = await studioApi.getMeowaSkillsStatus(project?.id, checkRemote);
        setStatus(res);
        if (checkRemote && res.installed && !res.updateAvailable && res.remoteCommit) {
          setBanner({ kind: "success", text: `${s.upToDateNotice} (${res.remoteCommit})` });
        }
      } catch (err) {
        setBanner({ kind: "error", text: err instanceof Error ? err.message : String(err) });
      } finally {
        setChecking(false);
      }
    },
    [project?.id, s.upToDateNotice],
  );

  useEffect(() => {
    void loadStatus(false);
  }, [loadStatus, workspaceRevision]);

  const handleSync = async (scope: MeowaSkillsInstallScope) => {
    if (syncingScope) return;
    if (scope === "project" && !project) return;
    setSyncingScope(scope);
    setBanner(null);
    try {
      const res = await studioApi.syncMeowaSkills(scope, project?.id);
      setStatus(res.status);
      setBanner({
        kind: "success",
        text: s.syncSuccessNotice.replace("{skills}", res.syncedSkills.join(", ")),
      });
      if (scope === "project") {
        onWorkspaceChanged?.();
      }
    } catch (err) {
      setBanner({ kind: "error", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSyncingScope(null);
    }
  };

  const handleUninstall = async (scope: MeowaSkillsInstallScope) => {
    if (syncingScope) return;
    if (scope === "project" && !project) return;
    setSyncingScope(scope);
    setBanner(null);
    try {
      const res = await studioApi.uninstallMeowaSkills(scope, project?.id);
      setStatus(res.status);
      setBanner({ kind: "success", text: s.uninstallSuccessNotice });
      if (scope === "project") {
        onWorkspaceChanged?.();
      }
    } catch (err) {
      setBanner({ kind: "error", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSyncingScope(null);
    }
  };

  // 去重汇总已发现的官方技能说明（如 game-assets）
  const uniqueSkills: MeowaInstalledSkillItem[] = [];
  const seenSlugs = new Set<string>();
  for (const target of status?.targets ?? []) {
    for (const sk of target.installedSkills) {
      if (!seenSlugs.has(sk.slug)) {
        seenSlugs.add(sk.slug);
        uniqueSkills.push(sk);
      }
    }
  }

  return (
    <div className="flex h-full flex-col overflow-hidden text-xs">
      {/* 顶栏：官方技能仓库标题、GitHub 入口与检查更新 */}
      <header
        className="flex items-center justify-between gap-2 border-b px-4 py-2.5"
        style={{ backgroundColor: "var(--ui-bg-muted)", borderColor: "var(--ui-border)" }}
      >
        <div className="flex items-center gap-2 font-semibold" style={{ color: "var(--ui-text-primary)" }}>
          <BookOpen className="h-4 w-4" style={{ color: "var(--ui-accent)" }} />
          <span>{s.title}</span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => openExternalLink(status?.repoUrl ?? MEOWA_SKILLS_REPO_URL)}
            className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 hover:bg-[var(--ui-bg-hover)]"
            style={{ borderColor: "var(--ui-border-strong)", color: "var(--ui-text-secondary)" }}
          >
            <ExternalLink className="h-3 w-3" />
            <span>{s.openRepoBtn}</span>
          </button>
          <button
            type="button"
            disabled={checking || syncingScope !== null}
            onClick={() => void loadStatus(true)}
            className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 hover:bg-[var(--ui-bg-hover)] disabled:opacity-50"
            style={{ borderColor: "var(--ui-border-strong)", color: "var(--ui-text-primary)" }}
          >
            <RefreshCw className={`h-3 w-3 ${checking ? "animate-spin" : ""}`} />
            <span>{checking ? s.checkingBtn : s.checkUpdateBtn}</span>
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {banner ? (
          <div
            className="rounded-lg border px-3 py-2 text-[12px]"
            style={{
              borderColor: banner.kind === "error" ? "var(--ui-danger)" : "var(--ui-success)",
              color: banner.kind === "error" ? "var(--ui-danger)" : "var(--ui-success)",
              backgroundColor: "var(--ui-bg-elevated)",
            }}
          >
            {banner.text}
          </div>
        ) : null}

        {/* 官方 Meowa Skills 状态与一键安装/更新主卡片 */}
        <section
          className="space-y-3 rounded-xl border p-4"
          style={{ backgroundColor: "var(--ui-bg-elevated)", borderColor: "var(--ui-border)" }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4" style={{ color: "var(--ui-accent)" }} />
              <span className="font-mono text-[13px] font-semibold">Meowa-AI/meowa-skills</span>
              {status ? (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
                  style={{
                    backgroundColor: status.updateAvailable
                      ? "rgba(245, 158, 11, 0.16)"
                      : status.installed
                        ? "rgba(34, 197, 94, 0.16)"
                        : "var(--ui-bg-surface)",
                    color: status.updateAvailable
                      ? "var(--ui-warning)"
                      : status.installed
                        ? "var(--ui-success)"
                        : "var(--ui-text-muted)",
                  }}
                >
                  {status.installed ? <CheckCircle2 className="h-3 w-3" /> : null}
                  <span>
                    {status.updateAvailable
                      ? s.statusUpdateAvailable
                      : status.installed
                        ? s.statusInstalled
                        : s.statusNotInstalled}
                  </span>
                </span>
              ) : null}
            </div>

            {status?.localCommit || status?.remoteCommit ? (
              <div className="flex items-center gap-3 font-mono text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                {status.localCommit ? (
                  <span>
                    {s.localCommitLabel} {status.localCommit}
                  </span>
                ) : null}
                {status.remoteCommit ? (
                  <span>
                    {s.remoteCommitLabel} {status.remoteCommit}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>

          <p className="text-[12px] leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
            {s.subtitle}
          </p>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={syncingScope !== null}
              onClick={() => void handleSync("global")}
              className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[12px] font-semibold disabled:opacity-50"
              style={{ backgroundColor: "var(--ui-accent)", color: "var(--ui-accent-fg)" }}
            >
              {syncingScope === "global" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>
                {syncingScope === "global"
                  ? s.syncingBtn
                  : status?.installedGlobal
                    ? s.updateGlobalBtn
                    : s.installGlobalBtn}
              </span>
            </button>

            {project ? (
              <button
                type="button"
                disabled={syncingScope !== null}
                onClick={() => void handleSync("project")}
                className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[12px] font-medium hover:bg-[var(--ui-bg-hover)] disabled:opacity-50"
                style={{
                  borderColor: "var(--ui-border-strong)",
                  backgroundColor: "var(--ui-bg-surface)",
                  color: "var(--ui-text-primary)",
                }}
              >
                {syncingScope === "project" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span>
                  {status?.installedProject ? s.updateProjectBtn : s.installProjectBtn}
                </span>
              </button>
            ) : null}

            {status?.installedGlobal ? (
              <button
                type="button"
                disabled={syncingScope !== null}
                onClick={() => void handleUninstall("global")}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-[11.5px] hover:bg-[var(--ui-bg-hover)] disabled:opacity-40"
                style={{ color: "var(--ui-text-muted)" }}
              >
                <Trash2 className="h-3 w-3" />
                <span>{s.uninstallGlobalBtn}</span>
              </button>
            ) : null}

            {project && status?.installedProject ? (
              <button
                type="button"
                disabled={syncingScope !== null}
                onClick={() => void handleUninstall("project")}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-[11.5px] hover:bg-[var(--ui-bg-hover)] disabled:opacity-40"
                style={{ color: "var(--ui-text-muted)" }}
              >
                <Trash2 className="h-3 w-3" />
                <span>{s.uninstallProjectBtn}</span>
              </button>
            ) : null}
          </div>
        </section>

        {/* 已检测到的官方技能清单 */}
        {uniqueSkills.length > 0 ? (
          <section className="space-y-2">
            <div className="font-semibold" style={{ color: "var(--ui-text-secondary)" }}>
              {s.detectedSkillsTitle}
            </div>
            <div className="space-y-1.5">
              {uniqueSkills.map((sk) => (
                <div
                  key={sk.slug}
                  className="rounded-lg border p-3"
                  style={{ backgroundColor: "var(--ui-bg-surface)", borderColor: "var(--ui-border)" }}
                >
                  <div className="font-mono text-[12px] font-semibold" style={{ color: "var(--ui-text-primary)" }}>
                    {sk.name}
                  </div>
                  {sk.description ? (
                    <div className="mt-1 text-[11.5px] leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
                      {sk.description}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {/* 标准跨 Agent 技能目录检测表 */}
        {status ? (
          <section className="space-y-2">
            <div className="font-semibold" style={{ color: "var(--ui-text-secondary)" }}>
              {s.targetsTitle}
            </div>
            <div
              className="divide-y rounded-lg border"
              style={{ backgroundColor: "var(--ui-bg-surface)", borderColor: "var(--ui-border)" }}
            >
              {status.targets.map((target) => {
                const ready = target.installedSkills.length > 0;
                return (
                  <div
                    key={target.targetId}
                    className="flex items-center justify-between gap-3 px-3 py-2.5"
                    style={{ borderColor: "var(--ui-border)" }}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{
                            backgroundColor: ready ? "var(--ui-success)" : "var(--ui-text-muted)",
                            opacity: ready ? 1 : 0.35,
                          }}
                        />
                        <span className="font-medium" style={{ color: "var(--ui-text-primary)" }}>
                          {target.label}
                        </span>
                        <span
                          className="rounded px-1.5 py-px text-[10.5px]"
                          style={{
                            backgroundColor: "var(--ui-bg-elevated)",
                            color: ready ? "var(--ui-success)" : "var(--ui-text-muted)",
                          }}
                        >
                          {ready
                            ? target.installedSkills.map((k) => k.slug).join(", ")
                            : s.targetMissingBadge}
                        </span>
                      </div>
                      <div
                        className="mt-0.5 truncate pl-4 font-mono text-[10.5px]"
                        style={{ color: "var(--ui-text-muted)" }}
                        title={target.rootDir}
                      >
                        {target.rootDir}
                      </div>
                    </div>

                    {window.meowaDesktop?.openExternalPath ? (
                      <button
                        type="button"
                        onClick={() => void window.meowaDesktop?.openExternalPath(target.rootDir)}
                        title={s.openDirBtn}
                        className="inline-grid h-7 w-7 shrink-0 place-items-center rounded hover:bg-[var(--ui-bg-hover)]"
                        style={{ color: "var(--ui-text-secondary)" }}
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
