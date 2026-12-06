// 首页与「全部项目」页：新建 / 导入大卡 + 创意输入栏 + 快捷创意按钮 + 项目封面网格
import React, { useMemo, useRef, useState } from "react";
import { ArrowUp, Castle, Gamepad2, Plus, Search, Skull, Swords } from "lucide-react";
import { isProjectTrustedToRun, type ProjectState } from "../../shared/contracts.js";
import { useStudioPreferences } from "../i18n.js";

/** 首页最近项目最多展示数量，超出后提供「查看全部项目」入口 */
const RECENT_PROJECT_LIMIT = 8;

export interface HomeViewProps {
  /** home：完整首页；all：仅项目网格（侧栏「项目」页） */
  readonly mode: "home" | "all";
  readonly projects: readonly ProjectState[];
  /** 正在创建项目（禁用重复提交） */
  readonly busy: boolean;
  readonly error: string | null;
  readonly onNewProject: () => void;
  readonly onImportProject: () => void;
  readonly onOpenProject: (project: ProjectState) => void;
  /** 以一句创意新建项目并把它作为第一条消息发给 Agent */
  readonly onSubmitIdea: (idea: string) => void;
  readonly onViewAllProjects: () => void;
  /** 导入路径手动输入栏（浏览器调试模式无系统选目录对话框时使用） */
  readonly importSlot?: React.ReactNode;
}

export function HomeView(props: HomeViewProps): React.ReactElement {
  const { dict } = useStudioPreferences();
  const [idea, setIdea] = useState("");
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  // 按最近更新时间倒序，并按名称 / 路径做不区分大小写的搜索过滤
  const sortedProjects = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return [...props.projects]
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .filter(
        (p) =>
          !keyword ||
          p.name.toLowerCase().includes(keyword) ||
          p.workspacePath.toLowerCase().includes(keyword),
      );
  }, [props.projects, query]);

  const visibleProjects =
    props.mode === "home" && !query.trim()
      ? sortedProjects.slice(0, RECENT_PROJECT_LIMIT)
      : sortedProjects;
  const hasMore = props.mode === "home" && !query.trim() && sortedProjects.length > RECENT_PROJECT_LIMIT;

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

      {/* 项目网格 */}
      <div
        className="flex items-center justify-between px-2"
        style={{ margin: props.mode === "home" ? "26px 0 14px" : "4px 0 14px" }}
      >
        <h2 className="text-[16px] font-semibold">
          {props.mode === "home" ? dict.homeView.recentProjects : dict.homeView.allProjects}
        </h2>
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

      {visibleProjects.length === 0 ? (
        <div
          className="rounded-[12px] border border-dashed p-10 text-center text-[13px]"
          style={{ borderColor: "var(--ui-border-strong)", color: "var(--ui-text-muted)" }}
        >
          {query.trim() ? dict.homeView.noSearchResult : dict.homeView.emptyProjects}
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
          {visibleProjects.map((proj) => (
            <ProjectCard key={proj.id} project={proj} onOpen={() => props.onOpenProject(proj)} />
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
    </div>
  );
}

/** 项目封面卡：暂无截图时显示引擎占位图标，左上角引擎徽标 */
function ProjectCard(props: {
  readonly project: ProjectState;
  readonly onOpen: () => void;
}): React.ReactElement {
  const { dict } = useStudioPreferences();
  const proj = props.project;
  const engineLabel =
    proj.engineKind === "godot"
      ? dict.homeView.engineGodot
      : proj.engineKind === "web"
        ? dict.homeView.engineWeb
        : dict.homeView.engineHybrid;

  return (
    <button
      type="button"
      onClick={props.onOpen}
      title={proj.workspacePath}
      className="group flex flex-col text-left"
    >
      <div
        className="relative grid aspect-[16/9.2] w-full place-items-center overflow-hidden rounded-[12px] border transition-colors group-hover:border-[var(--ui-border-strong)]"
        style={{
          backgroundColor: "var(--ui-bg-elevated)",
          borderColor: "var(--ui-border)",
          color: "var(--ui-text-muted)",
        }}
      >
        <Gamepad2 className="h-7 w-7 transition-transform group-hover:scale-110" strokeWidth={1.5} />
        <span
          className="absolute left-2 top-2 rounded-md px-[7px] py-0.5 text-[11px] font-medium"
          style={{ backgroundColor: "rgba(0,0,0,.55)", color: "#fff" }}
        >
          {engineLabel}
        </span>
      </div>
      <div className="px-2 pt-2.5">
        <div className="truncate text-[14px] font-semibold">{proj.name}</div>
        <div className="mt-1 flex items-center gap-2 text-[12px]" style={{ color: "var(--ui-text-muted)" }}>
          <span>{formatDate(proj.updatedAt)}</span>
          {!isProjectTrustedToRun(proj) ? (
            <span style={{ color: "var(--ui-warning)" }}>{dict.homeView.untrusted}</span>
          ) : null}
        </div>
      </div>
    </button>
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
