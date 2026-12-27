// 首页与「全部项目」页：新建 / 导入大卡 + 创意输入栏 + 本地游戏工程 & 网页版云项目（画布 / 策划立项 / 置顶）统一治理网格
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Castle,
  ClipboardList,
  Cloud,
  Eye,
  EyeOff,
  Gamepad2,
  Lock,
  LogIn,
  MoreHorizontal,
  PanelsTopLeft,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Skull,
  Swords,
  Trash2,
} from "lucide-react";
import type { CloudCanvasProjectSummary } from "../../shared/cloud-v2-contract.js";
import {
  isProjectTrustedToRun,
  resolveProjectCloudId,
  type ProjectState,
} from "../../shared/contracts.js";
import { buildCloudMediaProxyUrl, buildLocalCasMediaUrl } from "../api.js";
import { useStudioPreferences } from "../i18n.js";

/** 首页最近项目最多展示数量，超出后提供「查看全部项目」入口 */
const RECENT_PROJECT_LIMIT = 8;

export type HomeProjectSourceFilter = "all" | "local" | "cloud" | "planner" | "pinned";

export interface HomeViewProps {
  /** home：完整首页；all：仅项目网格（侧栏「项目」页） */
  readonly mode: "home" | "all";
  readonly projects: readonly ProjectState[];
  /** 已同步缓存或实时拉取的网页版历史云项目清单 */
  readonly cloudProjects?: readonly CloudCanvasProjectSummary[];
  readonly cloudConnected?: boolean;
  readonly cloudSigningIn?: boolean;
  readonly cloudLoading?: boolean;
  /** 正在创建或打开项目（禁用重复提交） */
  readonly busy: boolean;
  readonly error: string | null;
  readonly onNewProject: () => void;
  readonly onImportProject: () => void;
  readonly onOpenProject: (project: ProjectState) => void;
  /** 直接在客户端打开网页版云项目（画布项目直达画布，纯策划项目直达策划立项） */
  readonly onOpenCloudProject?: (cloudProject: CloudCanvasProjectSummary) => void;
  /** 基于某个网页版历史画布项目一键新建 Godot 游戏工程 */
  readonly onCreateGameFromCloudProject?: (cloudProject: CloudCanvasProjectSummary) => void;
  readonly onTogglePinProject?: (project: ProjectState) => Promise<void> | void;
  readonly onTogglePinCloudProject?: (cloudProject: CloudCanvasProjectSummary) => Promise<void> | void;
  readonly onRenameProject?: (
    project: ProjectState,
    nextName: string,
    forceTitleOverwrite?: boolean,
  ) => Promise<void>;
  readonly onRenameCloudProject?: (
    cloudProject: CloudCanvasProjectSummary,
    nextTitle: string,
  ) => Promise<void>;
  readonly onDeleteProject?: (project: ProjectState) => void;
  readonly onDeleteCloudProject?: (cloudProject: CloudCanvasProjectSummary) => void;
  readonly onRequestCloudSignIn?: () => void;
  readonly onRefreshCloudProjects?: () => void;
  /** 以一句创意新建项目并把它作为第一条消息发给 Agent */
  readonly onSubmitIdea: (idea: string) => void;
  readonly onViewAllProjects: () => void;
  /** 导入路径手动输入栏（浏览器调试模式无系统选目录对话框时使用） */
  readonly importSlot?: React.ReactNode;
}

type RenameTarget =
  | { readonly kind: "local"; readonly project: ProjectState }
  | { readonly kind: "cloud"; readonly cloudProject: CloudCanvasProjectSummary };

/** 判断是否为尚未产生任何画布与策划对话的纯空白未置顶云端草稿（默认折叠防淹没） */
export function isPureEmptyCloudDraft(item: CloudCanvasProjectSummary): boolean {
  return (
    item.previewKind === "empty" &&
    item.canvasRevision === 0 &&
    !item.hasGameDesignerThread &&
    !item.pinnedAt
  );
}

export function HomeView(props: HomeViewProps): React.ReactElement {
  const { dict } = useStudioPreferences();
  const [idea, setIdea] = useState("");
  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<HomeProjectSourceFilter>("all");
  const [showEmptyCloudDrafts, setShowEmptyCloudDrafts] = useState(false);
  const [renameTarget, setRenameTarget] = useState<RenameTarget | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [conflictRemoteTitle, setConflictRemoteTitle] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const cloudList = props.cloudProjects ?? [];

  const cloudById = useMemo(() => {
    const map = new Map<string, CloudCanvasProjectSummary>();
    for (const c of cloudList) map.set(c.id, c);
    return map;
  }, [cloudList]);

  // 已绑定到本地工程的云项目 ID 集合，在综合视图下避免同一项目重复渲染两张卡片
  const boundCloudIdsInLocal = useMemo(() => {
    const s = new Set<string>();
    for (const p of props.projects) {
      const cid = resolveProjectCloudId(p);
      if (cid) s.add(cid);
    }
    return s;
  }, [props.projects]);

  // 本地工程排序：置顶优先（pinnedAt 降序），其次按最近更新时间降序
  const sortedLocalProjects = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return [...props.projects]
      .sort((a, b) => {
        const pinA = typeof a.pinnedAt === "number" ? a.pinnedAt : 0;
        const pinB = typeof b.pinnedAt === "number" ? b.pinnedAt : 0;
        if (pinA !== pinB) return pinB - pinA;
        return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
      })
      .filter((p) => {
        if (sourceFilter === "cloud") return false;
        if (sourceFilter === "pinned" && !p.pinnedAt) return false;
        if (sourceFilter === "planner") {
          const cid = resolveProjectCloudId(p);
          const linkedCloud = cid ? cloudById.get(cid) : undefined;
          if (p.preferredView !== "planner" && !linkedCloud?.hasGameDesignerThread) {
            return false;
          }
        }
        return (
          !keyword ||
          p.name.toLowerCase().includes(keyword) ||
          p.workspacePath.toLowerCase().includes(keyword)
        );
      });
  }, [cloudById, props.projects, query, sourceFilter]);

  const foldedEmptyDraftCount = useMemo(() => {
    return cloudList.filter(
      (c) =>
        !(sourceFilter === "all" && boundCloudIdsInLocal.has(c.id)) &&
        isPureEmptyCloudDraft(c),
    ).length;
  }, [boundCloudIdsInLocal, cloudList, sourceFilter]);

  // 网页版云项目排序：置顶优先（pinnedAt 降序），其次按最后修改时间降序
  const sortedCloudProjects = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return [...cloudList]
      .sort((a, b) => {
        const pinA = typeof a.pinnedAt === "number" ? a.pinnedAt : 0;
        const pinB = typeof b.pinnedAt === "number" ? b.pinnedAt : 0;
        if (pinA !== pinB) return pinB - pinA;
        return b.lastModified - a.lastModified;
      })
      .filter((c) => {
        if (sourceFilter === "local") return false;
        if (
          (sourceFilter === "all" || sourceFilter === "pinned" || sourceFilter === "planner") &&
          boundCloudIdsInLocal.has(c.id)
        ) {
          return false;
        }
        if (sourceFilter === "pinned" && !c.pinnedAt) return false;
        if (sourceFilter === "planner" && !c.hasGameDesignerThread) return false;
        if (!showEmptyCloudDrafts && !keyword && isPureEmptyCloudDraft(c)) {
          return false;
        }
        return (
          !keyword ||
          c.title.toLowerCase().includes(keyword) ||
          c.id.toLowerCase().includes(keyword)
        );
      });
  }, [boundCloudIdsInLocal, cloudList, query, showEmptyCloudDrafts, sourceFilter]);

  const visibleLocal =
    props.mode === "home" && !query.trim() && sourceFilter === "all"
      ? sortedLocalProjects.slice(0, RECENT_PROJECT_LIMIT)
      : sortedLocalProjects;

  const visibleCloud =
    props.mode === "home" && !query.trim() && sourceFilter === "all"
      ? sortedCloudProjects.slice(0, RECENT_PROJECT_LIMIT)
      : sortedCloudProjects;

  const hasMore =
    props.mode === "home" &&
    !query.trim() &&
    sourceFilter === "all" &&
    (sortedLocalProjects.length > RECENT_PROJECT_LIMIT ||
      sortedCloudProjects.length > RECENT_PROJECT_LIMIT);

  const openRenameDialog = (target: RenameTarget) => {
    setRenameTarget(target);
    setRenameValue(target.kind === "local" ? target.project.name : target.cloudProject.title);
    setRenameError(null);
    setConflictRemoteTitle(null);
  };

  const handleRenameSubmit = async (forceOverwrite = false) => {
    if (!renameTarget || renameBusy) return;
    const clean = renameValue.trim();
    if (!clean) return;
    setRenameBusy(true);
    setRenameError(null);
    try {
      if (renameTarget.kind === "local") {
        await props.onRenameProject?.(renameTarget.project, clean, forceOverwrite);
      } else {
        await props.onRenameCloudProject?.(renameTarget.cloudProject, clean);
      }
      setRenameTarget(null);
      setConflictRemoteTitle(null);
    } catch (err) {
      const typed = err as Error & { code?: string; remoteTitle?: string };
      if (
        (typed.code === "REMOTE_TITLE_CONFLICT" ||
          typed.code === "TITLE_CONFLICT_WITH_CLOUD") &&
        typed.remoteTitle
      ) {
        setConflictRemoteTitle(typed.remoteTitle);
      }
      setRenameError(typed.message || String(err));
    } finally {
      setRenameBusy(false);
    }
  };

  const submitIdea = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || props.busy) return;
    props.onSubmitIdea(trimmed);
  };

  const ideas: readonly { readonly label: string; readonly icon: React.ReactNode }[] = [
    { label: dict.homeView.ideaSurvivor, icon: <Skull className="h-[15px] w-[15px]" strokeWidth={1.7} /> },
    { label: dict.homeView.ideaRoguelite, icon: <Swords className="h-[15px] w-[15px]" strokeWidth={1.7} /> },
    { label: dict.homeView.ideaMetroidvania, icon: <Castle className="h-[15px] w-[15px]" strokeWidth={1.7} /> },
    { label: dict.homeView.ideaPlatformer, icon: <Gamepad2 className="h-[15px] w-[15px]" strokeWidth={1.7} /> },
  ];

  const totalVisibleCards = visibleLocal.length + visibleCloud.length;
  const nonEmptyCloudCount = cloudList.filter((c) => !isPureEmptyCloudDraft(c)).length;

  return (
    <div className="mx-auto w-full max-w-[1152px] px-6 pb-20 pt-6">
      {props.mode === "home" ? (
        <>
          {/* 新建 / 导入两张大卡 */}
          <div className="grid grid-cols-[1fr_280px] gap-3">
            <button
              type="button"
              onClick={props.onNewProject}
              disabled={props.busy}
              className="ui-hero-card group flex h-40 flex-col items-center justify-center gap-3.5 rounded-[16px] border text-[16px] font-semibold disabled:opacity-60"
              style={{ borderColor: "var(--ui-border)" }}
            >
              <span
                className="inline-grid h-12 w-[86px] place-items-center rounded-[12px] transition-transform group-hover:scale-[1.04]"
                style={{
                  backgroundColor: "var(--ui-send)",
                  color: "var(--ui-send-fg)",
                  boxShadow: "0 6px 18px -6px rgba(0,0,0,.35)",
                }}
              >
                <Plus className="h-6 w-6" strokeWidth={2} />
              </span>
              <span>{props.busy ? dict.homeView.creating : dict.homeView.newProject}</span>
            </button>
            <button
              type="button"
              onClick={props.onImportProject}
              className="ui-hero-card group flex h-40 flex-col items-center justify-center gap-3.5 rounded-[16px] border text-[16px] font-semibold"
              style={{ borderColor: "var(--ui-border)" }}
            >
              <FolderGraphic />
              <span>{dict.homeView.importProject}</span>
            </button>
          </div>

          {props.importSlot}

          {/* 创意输入栏 + 快捷创意按钮 */}
          <div
            className="mt-4 flex flex-col items-center gap-4 rounded-[16px] border px-6 pb-[22px] pt-6"
            style={{ backgroundColor: "var(--ui-bg-surface)", borderColor: "var(--ui-border)" }}
          >
            <form
              className="ui-pill-input flex h-12 w-full max-w-[720px] items-center gap-2.5 rounded-full pl-[18px] pr-2"
              style={{ backgroundColor: "var(--ui-bg-elevated)" }}
              onSubmit={(e) => {
                e.preventDefault();
                submitIdea(idea);
              }}
              onClick={() => inputRef.current?.focus()}
            >
              <Plus className="h-4 w-4 shrink-0" strokeWidth={1.7} style={{ color: "var(--ui-text-muted)" }} />
              <input
                ref={inputRef}
                value={idea}
                onChange={(e) => setIdea(e.target.value)}
                placeholder={dict.homeView.promptPlaceholder}
                className="min-w-0 flex-1 border-0 bg-transparent text-[14px] outline-none"
                style={{ color: "var(--ui-text-primary)" }}
              />
              <button
                type="submit"
                title={dict.homeView.promptSend}
                disabled={!idea.trim() || props.busy}
                className="inline-grid h-8 w-8 shrink-0 place-items-center rounded-full disabled:opacity-40"
                style={
                  idea.trim()
                    ? { backgroundColor: "var(--ui-send)", color: "var(--ui-send-fg)" }
                    : { backgroundColor: "var(--ui-bg-hover)", color: "var(--ui-text-muted)" }
                }
              >
                <ArrowUp className="h-4 w-4" strokeWidth={2} />
              </button>
            </form>

            <div className="flex flex-wrap justify-center gap-2">
              {ideas.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  disabled={props.busy}
                  onClick={() => {
                    setIdea(item.label);
                    submitIdea(item.label);
                  }}
                  className="inline-flex h-[34px] items-center gap-2 rounded-full border px-3.5 text-[13px] font-medium hover:bg-[var(--ui-bg-hover)] disabled:opacity-50"
                  style={{
                    backgroundColor: "var(--ui-bg-elevated)",
                    borderColor: "var(--ui-bg-elevated)",
                    color: "var(--ui-text-primary)",
                  }}
                >
                  <span style={{ color: "var(--ui-text-secondary)" }}>{item.icon}</span>
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : null}

      {props.error ? (
        <div
          className="mt-4 rounded-[12px] border px-3.5 py-2 text-[12px]"
          style={{
            backgroundColor: "var(--ui-bg-surface)",
            borderColor: "var(--ui-danger)",
            color: "var(--ui-danger)",
          }}
        >
          {props.error}
        </div>
      ) : null}

      {/* 未登录时的网页版云画布打通横幅 */}
      {!props.cloudConnected && props.onRequestCloudSignIn ? (
        <div
          className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-[14px] border px-5 py-3.5"
          style={{
            backgroundColor: "var(--ui-bg-surface)",
            borderColor: "var(--ui-border)",
          }}
        >
          <div className="flex items-center gap-3">
            <span
              className="inline-grid h-9 w-9 shrink-0 place-items-center rounded-xl"
              style={{ backgroundColor: "var(--ui-bg-elevated)", color: "var(--ui-accent)" }}
            >
              <Cloud className="h-5 w-5" />
            </span>
            <div>
              <div className="text-[13px] font-semibold">{dict.cloudCanvas.signInCardTitle}</div>
              <div className="text-[12px]" style={{ color: "var(--ui-text-muted)" }}>
                {dict.cloudCanvas.signInCardDesc}
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={props.cloudSigningIn}
            onClick={props.onRequestCloudSignIn}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-4 text-xs font-semibold disabled:opacity-60"
            style={{
              backgroundColor: "var(--ui-accent)",
              color: "var(--ui-accent-fg)",
            }}
          >
            <LogIn className="h-3.5 w-3.5" />
            <span>
              {props.cloudSigningIn ? dict.cloudCanvas.signingInBtn : dict.cloudCanvas.signInBtn}
            </span>
          </button>
        </div>
      ) : null}

      {/* 项目网格顶栏：标题 + 五维分段筛选 + 空白草稿折叠切换 + 搜索 */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 px-2"
        style={{ margin: props.mode === "home" ? "26px 0 14px" : "4px 0 14px" }}
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="text-[16px] font-semibold">
            {props.mode === "home" ? dict.homeView.recentProjects : dict.homeView.allProjects}
          </h2>

          <div
            className="flex flex-wrap items-center gap-0.5 rounded-[10px] p-[3px] text-xs"
            style={{ backgroundColor: "var(--ui-bg-elevated)" }}
          >
            {(
              [
                { id: "all", label: dict.cloudCanvas.filterAll },
                { id: "local", label: dict.cloudCanvas.filterLocal },
                {
                  id: "cloud",
                  label: `${dict.cloudCanvas.filterWebCanvas}${nonEmptyCloudCount > 0 ? ` (${nonEmptyCloudCount})` : ""}`,
                },
                { id: "planner", label: dict.cloudCanvas.filterPlanner },
                { id: "pinned", label: dict.cloudCanvas.filterPinned },
              ] as const
            ).map((tab) => {
              const active = sourceFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSourceFilter(tab.id)}
                  className="rounded-[7px] px-2.5 py-1 font-medium transition-colors"
                  style={{
                    backgroundColor: active ? "var(--ui-bg-surface)" : "transparent",
                    color: active ? "var(--ui-text-primary)" : "var(--ui-text-muted)",
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {props.cloudConnected && foldedEmptyDraftCount > 0 && sourceFilter !== "local" ? (
            <button
              type="button"
              onClick={() => setShowEmptyCloudDrafts((v) => !v)}
              className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] hover:bg-[var(--ui-bg-hover)]"
              style={{
                borderColor: "var(--ui-border)",
                color: "var(--ui-text-muted)",
              }}
            >
              {showEmptyCloudDrafts ? (
                <EyeOff className="h-3 w-3" />
              ) : (
                <Eye className="h-3 w-3" />
              )}
              <span>
                {showEmptyCloudDrafts
                  ? dict.cloudCanvas.hideEmptyDrafts
                  : dict.cloudCanvas.showEmptyDrafts.replace(
                      "{count}",
                      String(foldedEmptyDraftCount),
                    )}
              </span>
            </button>
          ) : null}

          {props.cloudConnected && props.onRefreshCloudProjects ? (
            <button
              type="button"
              disabled={props.cloudLoading}
              onClick={props.onRefreshCloudProjects}
              title={dict.cloudCanvas.refreshBtn}
              className="inline-grid h-7 w-7 place-items-center rounded-md border hover:opacity-85 disabled:opacity-50"
              style={{
                borderColor: "var(--ui-border)",
                color: "var(--ui-text-secondary)",
              }}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${props.cloudLoading ? "animate-spin" : ""}`} />
            </button>
          ) : null}
        </div>

        <label
          className="ui-pill-input flex h-8 w-[220px] items-center gap-2 rounded-md border px-2.5"
          style={{ borderColor: "var(--ui-border)", color: "var(--ui-text-muted)" }}
        >
          <Search className="h-3.5 w-3.5 shrink-0" strokeWidth={1.7} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={dict.homeView.searchPlaceholder}
            className="min-w-0 flex-1 border-0 bg-transparent text-[13px] outline-none"
            style={{ color: "var(--ui-text-primary)" }}
          />
        </label>
      </div>

      {totalVisibleCards === 0 ? (
        <div
          className="rounded-[12px] border border-dashed p-10 text-center text-[13px]"
          style={{ borderColor: "var(--ui-border-strong)", color: "var(--ui-text-muted)" }}
        >
          {query.trim()
            ? dict.homeView.noSearchResult
            : sourceFilter === "cloud"
              ? dict.cloudCanvas.emptyWebProjects
              : sourceFilter !== "all"
                ? dict.cloudCanvas.emptyFilteredProjects
                : dict.homeView.emptyProjects}
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
          {visibleLocal.map((proj) => {
            const cid = resolveProjectCloudId(proj);
            const linkedCloud = cid ? cloudById.get(cid) : undefined;
            return (
              <ProjectCard
                key={proj.id}
                project={proj}
                linkedCloud={linkedCloud}
                onOpen={() => props.onOpenProject(proj)}
                onTogglePin={
                  props.onTogglePinProject
                    ? () => void props.onTogglePinProject!(proj)
                    : undefined
                }
                onRename={
                  props.onRenameProject
                    ? () => openRenameDialog({ kind: "local", project: proj })
                    : undefined
                }
                onDelete={
                  props.onDeleteProject ? () => props.onDeleteProject!(proj) : undefined
                }
              />
            );
          })}
          {visibleCloud.map((cProj) => (
            <CloudProjectCard
              key={`cloud_${cProj.id}`}
              project={cProj}
              busy={props.busy}
              onOpenPrimary={() => props.onOpenCloudProject?.(cProj)}
              onCreateGame={() => props.onCreateGameFromCloudProject?.(cProj)}
              onTogglePin={
                !cProj.readOnly && props.onTogglePinCloudProject
                  ? () => void props.onTogglePinCloudProject!(cProj)
                  : undefined
              }
              onRename={
                !cProj.readOnly && props.onRenameCloudProject
                  ? () => openRenameDialog({ kind: "cloud", cloudProject: cProj })
                  : undefined
              }
              onDelete={
                !cProj.readOnly && props.onDeleteCloudProject
                  ? () => props.onDeleteCloudProject!(cProj)
                  : undefined
              }
            />
          ))}
        </div>
      )}

      {hasMore ? (
        <div className="mt-6 flex justify-center">
          <button
            type="button"
            onClick={props.onViewAllProjects}
            className="h-9 rounded-full px-4 text-[13px] font-medium hover:bg-[var(--ui-bg-hover)]"
            style={{ backgroundColor: "var(--ui-bg-elevated)" }}
          >
            {dict.homeView.viewAllProjects}
          </button>
        </div>
      ) : null}

      {/* 项目重命名弹窗（带网页端并发改名冲突检测与确认覆盖） */}
      {renameTarget ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={dict.projectActions.renameModalTitle}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
          onClick={() => {
            if (!renameBusy) setRenameTarget(null);
          }}
        >
          <div
            className="w-full max-w-[420px] rounded-2xl border p-5 shadow-2xl"
            style={{
              backgroundColor: "var(--ui-bg-surface)",
              borderColor: "var(--ui-border-strong)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[15px] font-semibold">{dict.projectActions.renameModalTitle}</h3>
            <form
              className="mt-3 space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void handleRenameSubmit(false);
              }}
            >
              <input
                type="text"
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                placeholder={dict.projectActions.renameInputPlaceholder}
                autoFocus
                maxLength={200}
                className="w-full rounded-lg border px-3 py-2 text-[13.5px] outline-none"
                style={{
                  backgroundColor: "var(--ui-bg-elevated)",
                  borderColor: "var(--ui-border-strong)",
                  color: "var(--ui-text-primary)",
                }}
              />

              {conflictRemoteTitle ? (
                <div
                  className="space-y-2 rounded-lg border px-3 py-2 text-[12px]"
                  style={{
                    borderColor: "var(--ui-warning)",
                    color: "var(--ui-warning)",
                    backgroundColor: "var(--ui-bg-elevated)",
                  }}
                >
                  <div>
                    {dict.projectActions.titleConflictPrefix}{" "}
                    <strong className="font-semibold">{conflictRemoteTitle}</strong>
                  </div>
                  <button
                    type="button"
                    disabled={renameBusy || !renameValue.trim()}
                    onClick={() => void handleRenameSubmit(true)}
                    className="rounded-md px-2.5 py-1 text-[11.5px] font-semibold text-white disabled:opacity-40"
                    style={{ backgroundColor: "var(--ui-accent)" }}
                  >
                    {dict.projectActions.titleConflictOverwriteBtn}
                  </button>
                </div>
              ) : renameError ? (
                <div className="text-[12px]" style={{ color: "var(--ui-danger)" }}>
                  {renameError}
                </div>
              ) : null}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={renameBusy}
                  onClick={() => setRenameTarget(null)}
                  className="rounded-lg border px-3.5 py-1.5 text-[12.5px] font-medium"
                  style={{
                    borderColor: "var(--ui-border)",
                    color: "var(--ui-text-secondary)",
                  }}
                >
                  {dict.projectActions.renameCancelBtn}
                </button>
                <button
                  type="submit"
                  disabled={renameBusy || !renameValue.trim()}
                  className="rounded-lg px-4 py-1.5 text-[12.5px] font-semibold disabled:opacity-40"
                  style={{
                    backgroundColor: "var(--ui-accent)",
                    color: "var(--ui-accent-fg)",
                  }}
                >
                  {dict.projectActions.renameSaveBtn}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** 本地或已绑定工作区的项目卡片（支持置顶徽标、像素风邻近采样封面与三点操作菜单） */
function ProjectCard(props: {
  readonly project: ProjectState;
  readonly linkedCloud?: CloudCanvasProjectSummary;
  readonly onOpen: () => void;
  readonly onTogglePin?: () => void;
  readonly onRename?: () => void;
  readonly onDelete?: () => void;
}): React.ReactElement {
  const { dict } = useStudioPreferences();
  const proj = props.project;
  const linked = props.linkedCloud;
  const cloudId = resolveProjectCloudId(proj);
  const isPlanner =
    proj.preferredView === "planner" ||
    Boolean(linked?.hasGameDesignerThread && linked.previewKind === "game-designer");

  const engineLabel = isPlanner
    ? dict.cloudCanvas.badgePlanner
    : proj.engineKind === "godot"
      ? dict.homeView.engineGodot
      : proj.engineKind === "web"
        ? dict.homeView.engineWeb
        : cloudId
          ? dict.cloudCanvas.badgeWebCanvas
          : dict.homeView.engineHybrid;

  const coverUrl = linked?.localCoverCasSha256
    ? buildLocalCasMediaUrl(linked.localCoverCasSha256)
    : linked?.coverThumbUrl
      ? buildCloudMediaProxyUrl(linked.coverThumbUrl)
      : null;

  const pixelated =
    proj.coverRenderingMode === "pixelated" || linked?.coverRenderingMode === "pixelated";

  return (
    <div className="group relative flex flex-col text-left">
      <div
        role="button"
        tabIndex={0}
        onClick={props.onOpen}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            props.onOpen();
          }
        }}
        title={proj.workspacePath}
        className="relative grid aspect-[16/9.2] w-full cursor-pointer place-items-center overflow-hidden rounded-[12px] border transition-colors group-hover:border-[var(--ui-border-strong)]"
        style={{
          backgroundColor: "var(--ui-bg-elevated)",
          borderColor: "var(--ui-border)",
          color: "var(--ui-text-muted)",
        }}
      >
        {coverUrl ? (
          <img
            src={coverUrl}
            alt={proj.name}
            loading="lazy"
            className="h-full w-full object-cover transition-transform group-hover:scale-[1.03]"
            style={pixelated ? { imageRendering: "pixelated" } : undefined}
          />
        ) : isPlanner ? (
          <ClipboardList className="h-7 w-7 transition-transform group-hover:scale-110" strokeWidth={1.5} />
        ) : cloudId ? (
          <PanelsTopLeft className="h-7 w-7 transition-transform group-hover:scale-110" strokeWidth={1.5} />
        ) : (
          <Gamepad2 className="h-7 w-7 transition-transform group-hover:scale-110" strokeWidth={1.5} />
        )}

        <div className="absolute left-2 top-2 flex items-center gap-1">
          <span
            className="rounded-md px-[7px] py-0.5 text-[11px] font-medium"
            style={{ backgroundColor: "rgba(0,0,0,.6)", color: "#fff" }}
          >
            {engineLabel}
          </span>
          {proj.pinnedAt ? (
            <span
              className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-medium"
              style={{ backgroundColor: "rgba(245,158,11,0.88)", color: "#fff" }}
              title={dict.cloudCanvas.badgePinned}
            >
              <Pin className="h-2.5 w-2.5" />
            </span>
          ) : null}
          {linked?.readOnly ? (
            <span
              className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-medium"
              style={{ backgroundColor: "rgba(100,116,139,0.85)", color: "#fff" }}
            >
              <Lock className="h-2.5 w-2.5" />
              <span>{dict.cloudCanvas.badgeReadOnly}</span>
            </span>
          ) : null}
        </div>

        <CardActionMenu
          isPinned={Boolean(proj.pinnedAt)}
          onTogglePin={props.onTogglePin}
          onRename={props.onRename}
          onDelete={props.onDelete}
        />
      </div>

      <div className="px-2 pt-2.5">
        <div className="truncate text-[14px] font-semibold" title={proj.name}>
          {proj.name}
        </div>
        <div className="mt-1 flex items-center gap-2 text-[12px]" style={{ color: "var(--ui-text-muted)" }}>
          <span>{formatDate(proj.updatedAt)}</span>
          {!isProjectTrustedToRun(proj) ? (
            <span style={{ color: "var(--ui-warning)" }}>{dict.homeView.untrusted}</span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** 网页版历史云项目卡片：区分策划立项项目与网页画布项目，支持置顶、重命名、安全删除与像素封面保真 */
function CloudProjectCard(props: {
  readonly project: CloudCanvasProjectSummary;
  readonly busy: boolean;
  readonly onOpenPrimary: () => void;
  readonly onCreateGame: () => void;
  readonly onTogglePin?: () => void;
  readonly onRename?: () => void;
  readonly onDelete?: () => void;
}): React.ReactElement {
  const { dict } = useStudioPreferences();
  const text = dict.cloudCanvas;
  const item = props.project;
  const isPlannerOnly = item.hasGameDesignerThread && item.previewKind === "game-designer";

  const coverUrl = item.localCoverCasSha256
    ? buildLocalCasMediaUrl(item.localCoverCasSha256)
    : item.coverThumbUrl
      ? buildCloudMediaProxyUrl(item.coverThumbUrl)
      : null;

  const counts = item.elementCounts;
  const statsParts: string[] = [];
  if (counts) {
    if (counts.images > 0) statsParts.push(`${counts.images}${text.statsImages}`);
    if (counts.animations > 0) statsParts.push(`${counts.animations}${text.statsAnims}`);
    if (counts.audio > 0) statsParts.push(`${counts.audio}${text.statsAudio}`);
    if (counts.characters > 0) statsParts.push(`${counts.characters}${text.statsChars}`);
  }

  return (
    <div className="group relative flex flex-col text-left">
      <div
        onClick={() => {
          if (!props.busy) props.onOpenPrimary();
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && !props.busy) {
            e.preventDefault();
            props.onOpenPrimary();
          }
        }}
        className="relative grid aspect-[16/9.2] w-full cursor-pointer place-items-center overflow-hidden rounded-[12px] border transition-colors group-hover:border-[var(--ui-border-strong)]"
        style={{
          backgroundColor: "var(--ui-bg-elevated)",
          borderColor: "var(--ui-border)",
          color: "var(--ui-text-muted)",
        }}
      >
        {coverUrl ? (
          <img
            src={coverUrl}
            alt={item.title}
            loading="lazy"
            className="h-full w-full object-cover transition-transform group-hover:scale-[1.03]"
            style={
              item.coverRenderingMode === "pixelated"
                ? { imageRendering: "pixelated" }
                : undefined
            }
          />
        ) : isPlannerOnly ? (
          <ClipboardList className="h-7 w-7 transition-transform group-hover:scale-110" strokeWidth={1.5} />
        ) : (
          <PanelsTopLeft className="h-7 w-7 transition-transform group-hover:scale-110" strokeWidth={1.5} />
        )}

        <div className="absolute left-2 top-2 flex items-center gap-1">
          <span
            className="inline-flex items-center gap-1 rounded-md px-[7px] py-0.5 text-[11px] font-medium"
            style={{
              backgroundColor: isPlannerOnly
                ? "rgba(139,92,246,0.88)"
                : "rgba(14,165,233,0.85)",
              color: "#fff",
            }}
          >
            {isPlannerOnly ? (
              <ClipboardList className="h-3 w-3" />
            ) : (
              <Cloud className="h-3 w-3" />
            )}
            <span>{isPlannerOnly ? text.badgePlanner : text.badgeWebCanvas}</span>
          </span>

          {item.pinnedAt ? (
            <span
              className="inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-medium"
              style={{ backgroundColor: "rgba(245,158,11,0.88)", color: "#fff" }}
              title={text.badgePinned}
            >
              <Pin className="h-2.5 w-2.5" />
            </span>
          ) : null}

          {item.readOnly ? (
            <span
              className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-medium"
              style={{ backgroundColor: "rgba(100,116,139,0.85)", color: "#fff" }}
            >
              <Lock className="h-2.5 w-2.5" />
              <span>{text.badgeReadOnly}</span>
            </span>
          ) : null}
        </div>

        <CardActionMenu
          isPinned={Boolean(item.pinnedAt)}
          onTogglePin={props.onTogglePin}
          onRename={props.onRename}
          onDelete={props.onDelete}
        />

        {/* 悬停快捷操作浮层：纯策划项目直开策划立项，画布项目支持直开画布或以此建游戏 */}
        <div className="pointer-events-none absolute inset-x-2 bottom-2 flex items-center justify-end gap-1.5 opacity-0 transition-opacity group-hover:opacity-100">
          {!isPlannerOnly ? (
            <button
              type="button"
              disabled={props.busy}
              onClick={(e) => {
                e.stopPropagation();
                props.onCreateGame();
              }}
              className="pointer-events-auto rounded-md px-2 py-1 text-[11px] font-semibold shadow"
              style={{
                backgroundColor: "rgba(15,23,42,0.85)",
                color: "#f8fafc",
              }}
            >
              {text.createGameFromCanvasBtn}
            </button>
          ) : null}
          <button
            type="button"
            disabled={props.busy}
            onClick={(e) => {
              e.stopPropagation();
              props.onOpenPrimary();
            }}
            className="pointer-events-auto rounded-md px-2 py-1 text-[11px] font-semibold shadow"
            style={{
              backgroundColor: "var(--ui-accent)",
              color: "var(--ui-accent-fg)",
            }}
          >
            {isPlannerOnly ? text.openPlannerBtn : text.openCanvasBtn}
          </button>
        </div>
      </div>

      <div className="px-2 pt-2.5">
        <div className="truncate text-[14px] font-semibold" title={item.title}>
          {item.title}
        </div>
        <div className="mt-1 flex items-center justify-between gap-2 text-[12px]" style={{ color: "var(--ui-text-muted)" }}>
          <span>{formatDateFromMs(item.lastModified)}</span>
          {statsParts.length > 0 ? (
            <span className="truncate font-mono text-[11px]">{statsParts.join(" · ")}</span>
          ) : item.localCoverCasSha256 ? (
            <span className="text-[11px]" style={{ color: "var(--ui-success)" }}>
              {text.badgeCachedLocal}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** 卡片右上角三点快捷菜单（置顶 / 重命名 / 删除） */
function CardActionMenu(props: {
  readonly isPinned: boolean;
  readonly onTogglePin?: () => void;
  readonly onRename?: () => void;
  readonly onDelete?: () => void;
}): React.ReactElement | null {
  const { dict } = useStudioPreferences();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDocDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onDocDown);
    return () => window.removeEventListener("mousedown", onDocDown);
  }, [open]);

  if (!props.onTogglePin && !props.onRename && !props.onDelete) {
    return null;
  }

  return (
    <div
      ref={wrapRef}
      className="absolute right-2 top-2 z-20"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        aria-label={dict.projectActions.moreActions}
        title={dict.projectActions.moreActions}
        onClick={() => setOpen((v) => !v)}
        className={`inline-grid h-6 w-6 place-items-center rounded-md transition-opacity ${
          open ? "opacity-100" : "opacity-0 group-hover:opacity-100"
        }`}
        style={{
          backgroundColor: "rgba(15,23,42,0.75)",
          color: "#fff",
        }}
      >
        <MoreHorizontal className="h-3.5 w-3.5" />
      </button>

      {open ? (
        <div
          className="absolute right-0 top-7 w-40 overflow-hidden rounded-xl border py-1 text-left text-[12px] shadow-xl"
          style={{
            backgroundColor: "var(--ui-bg-surface)",
            borderColor: "var(--ui-border-strong)",
            color: "var(--ui-text-primary)",
          }}
        >
          {props.onTogglePin ? (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                props.onTogglePin?.();
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-[var(--ui-bg-hover)]"
            >
              {props.isPinned ? (
                <PinOff className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <Pin className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>{props.isPinned ? dict.projectActions.unpin : dict.projectActions.pin}</span>
            </button>
          ) : null}

          {props.onRename ? (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                props.onRename?.();
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-[var(--ui-bg-hover)]"
            >
              <Pencil className="h-3.5 w-3.5 shrink-0" />
              <span>{dict.projectActions.rename}</span>
            </button>
          ) : null}

          {props.onDelete ? (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                props.onDelete?.();
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-[var(--ui-bg-hover)]"
              style={{ color: "var(--ui-danger)" }}
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" />
              <span>{dict.projectActions.delete}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** 导入卡片上的立体文件夹图形（纯 CSS，深浅主题自动适配） */
function FolderGraphic(): React.ReactElement {
  return (
    <span className="relative block h-12 w-[60px] transition-transform group-hover:scale-[1.04]">
      <span
        className="absolute inset-x-0 bottom-1.5 top-0 rounded-[6px]"
        style={{
          backgroundColor: "var(--ui-folder-back)",
          clipPath: "polygon(0 0, 40% 0, 48% 16%, 100% 16%, 100% 100%, 0 100%)",
        }}
      />
      <span
        className="absolute inset-x-0 bottom-0 h-9 rounded-[6px]"
        style={{
          background: "linear-gradient(var(--ui-folder-front-top), var(--ui-folder-front-bottom))",
        }}
      />
    </span>
  );
}

/** ISO 时间 → YYYY-MM-DD（本地时区） */
function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 毫秒时间戳 → YYYY-MM-DD */
function formatDateFromMs(ms: number): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
