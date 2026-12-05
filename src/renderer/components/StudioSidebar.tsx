// Meowa Studio 全局侧边栏（Version B「暖调创作工作室」）：品牌栏 + 新对话 + 全局导航 + 项目/对话树 + 底部偏好
import React from "react";
import {
  ChevronRight,
  Compass,
  Folder,
  FolderOpen,
  Gamepad2,
  Languages,
  LayoutTemplate,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  Sun,
  SunDim,
} from "lucide-react";
import type { ConversationSummary, ProjectState, UiThemeMode } from "../../shared/contracts.js";
import { useStudioPreferences } from "../i18n.js";

export type StudioNavSection = "projects" | "templates" | "community";

export interface StudioSidebarProps {
  readonly collapsed: boolean;
  readonly onToggleCollapsed: () => void;
  readonly navSection: StudioNavSection;
  readonly onNavigate: (section: StudioNavSection) => void;
  readonly projects: readonly ProjectState[];
  readonly activeProjectId: string | null;
  readonly conversations: readonly ConversationSummary[];
  readonly activeConversationId: string | null;
  readonly onOpenProject: (project: ProjectState) => void;
  readonly onSelectConversation: (conversation: ConversationSummary) => void;
  readonly onNewConversation: () => void;
  readonly settingsOpen: boolean;
  readonly onOpenSettings: () => void;
  readonly onCycleTheme: () => void;
}

/** 猫爪品牌标识（珊瑚色，纯 SVG，无外部资源） */
export function MeowaPawMark(props: { readonly size?: number }): React.ReactElement {
  const size = props.size ?? 22;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      style={{ color: "var(--ui-paw)", flex: "none" }}
    >
      <ellipse cx="12" cy="16" rx="5.2" ry="4.4" fill="currentColor" />
      <ellipse cx="5.2" cy="10.2" rx="2.1" ry="2.6" fill="currentColor" />
      <ellipse cx="9.3" cy="5.8" rx="2.1" ry="2.7" fill="currentColor" />
      <ellipse cx="14.7" cy="5.8" rx="2.1" ry="2.7" fill="currentColor" />
      <ellipse cx="18.8" cy="10.2" rx="2.1" ry="2.6" fill="currentColor" />
    </svg>
  );
}

export function StudioSidebar(props: StudioSidebarProps): React.ReactElement {
  const { dict, theme, toggleLocale } = useStudioPreferences();
  const { collapsed } = props;

  // 将 ISO 时间格式化为侧栏右侧的紧凑相对时间（如 3时 / 2天）
  const formatRelative = (iso: string): string => {
    const diffMs = Date.now() - new Date(iso).getTime();
    if (!Number.isFinite(diffMs) || diffMs < 60_000) return dict.sidebar.justNow;
    const minutes = Math.floor(diffMs / 60_000);
    if (minutes < 60) return `${minutes}${dict.sidebar.minutesShort}`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}${dict.sidebar.hoursShort}`;
    return `${Math.floor(hours / 24)}${dict.sidebar.daysShort}`;
  };

  const themeIcon: Record<UiThemeMode, React.ReactNode> = {
    light: <Sun className="h-4 w-4" strokeWidth={1.5} />,
    dark: <Moon className="h-4 w-4" strokeWidth={1.5} />,
    eyecare: <SunDim className="h-4 w-4" strokeWidth={1.5} />,
  };

  return (
    <aside
      className="flex shrink-0 flex-col overflow-hidden border-r"
      style={{
        width: collapsed ? 56 : 240,
        backgroundColor: "var(--ui-bg-app)",
        borderColor: "var(--ui-border)",
        transition: "width 200ms var(--ui-ease)",
      }}
    >
      {/* 品牌栏：猫爪标识 + 字标 + 折叠按钮 */}
      <div
        className="flex h-11 shrink-0 items-center gap-2"
        style={{ padding: collapsed ? "0 0 0 17px" : "0 10px 0 14px" }}
      >
        <button
          type="button"
          onClick={() => (collapsed ? props.onToggleCollapsed() : props.onNavigate("projects"))}
          title={collapsed ? dict.sidebar.expand : dict.sidebar.home}
          className="flex items-center gap-2"
        >
          <MeowaPawMark />
          {!collapsed ? (
            <span className="whitespace-nowrap text-[14px] font-semibold tracking-tight">
              Meowa <span style={{ color: "var(--ui-text-muted)", fontWeight: 500 }}>Studio</span>
            </span>
          ) : null}
        </button>
        {!collapsed ? (
          <>
            <span className="flex-1" />
            <SidebarIconButton title={dict.sidebar.collapse} onClick={props.onToggleCollapsed}>
              <PanelLeftClose className="h-4 w-4" strokeWidth={1.5} />
            </SidebarIconButton>
          </>
        ) : null}
      </div>

      {/* 新对话：项目内新建会话，项目外回到工程首页 */}
      <div className="px-3 pb-1.5 pt-1">
        <button
          type="button"
          onClick={props.onNewConversation}
          title={dict.sidebar.newConversation}
          className="flex h-[34px] w-full items-center gap-2 rounded-md border px-2.5 text-[13px] font-medium"
          style={{
            backgroundColor: "var(--ui-bg-surface)",
            borderColor: "var(--ui-border)",
            boxShadow: "var(--ui-shadow-sm)",
            justifyContent: collapsed ? "center" : "flex-start",
            paddingLeft: collapsed ? 0 : undefined,
            paddingRight: collapsed ? 0 : undefined,
          }}
        >
          <Plus className="h-4 w-4 shrink-0" strokeWidth={1.5} />
          {!collapsed ? <span>{dict.sidebar.newConversation}</span> : null}
        </button>
      </div>

      {/* 全局导航 */}
      <nav className="space-y-0.5 px-3 pb-2">
        <SidebarNavItem
          collapsed={collapsed}
          active={props.navSection === "projects" && !props.activeProjectId}
          icon={<Gamepad2 className="h-4 w-4" strokeWidth={1.5} />}
          label={dict.sidebar.home}
          onClick={() => props.onNavigate("projects")}
        />
        <SidebarNavItem
          collapsed={collapsed}
          active={props.navSection === "templates"}
          icon={<LayoutTemplate className="h-4 w-4" strokeWidth={1.5} />}
          label={dict.nav.templates}
          onClick={() => props.onNavigate("templates")}
        />
        <SidebarNavItem
          collapsed={collapsed}
          active={props.navSection === "community"}
          icon={<Compass className="h-4 w-4" strokeWidth={1.5} />}
          label={dict.nav.community}
          onClick={() => props.onNavigate("community")}
        />
      </nav>

      {/* 项目 / 对话树（折叠态隐藏） */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {!collapsed ? (
          <>
            <div
              className="px-2 pb-1 pt-3 text-[12px] font-medium"
              style={{ color: "var(--ui-text-muted)" }}
            >
              {dict.sidebar.projectsSection}
            </div>
            {props.projects.map((proj) => {
              const isActive = proj.id === props.activeProjectId;
              return (
                <div key={proj.id}>
                  <button
                    type="button"
                    onClick={() => props.onOpenProject(proj)}
                    className="flex h-[30px] w-full items-center gap-1.5 rounded-md px-2 text-left text-[13px] hover:bg-[var(--ui-bg-elevated)]"
                    style={{
                      color: isActive ? "var(--ui-text-primary)" : "var(--ui-text-secondary)",
                      fontWeight: isActive ? 600 : 400,
                    }}
                    title={proj.workspacePath}
                  >
                    <ChevronRight
                      className="h-3 w-3 shrink-0"
                      strokeWidth={1.5}
                      style={{
                        transform: isActive ? "rotate(90deg)" : "none",
                        transition: "transform 140ms var(--ui-ease)",
                        color: "var(--ui-text-muted)",
                      }}
                    />
                    {isActive ? (
                      <FolderOpen className="h-4 w-4 shrink-0" strokeWidth={1.5} />
                    ) : (
                      <Folder className="h-4 w-4 shrink-0" strokeWidth={1.5} />
                    )}
                    <span className="truncate">{proj.name}</span>
                  </button>

                  {isActive ? (
                    <div className="mb-1 mt-0.5 space-y-0.5">
                      {props.conversations.length === 0 ? (
                        <div
                          className="py-1 pl-[38px] text-[12px]"
                          style={{ color: "var(--ui-text-muted)" }}
                        >
                          {dict.sidebar.noConversations}
                        </div>
                      ) : (
                        props.conversations.map((conv) => {
                          const isCurrent = conv.id === props.activeConversationId;
                          return (
                            <button
                              key={conv.id}
                              type="button"
                              onClick={() => props.onSelectConversation(conv)}
                              className="flex h-[30px] w-full items-center gap-2 rounded-md pl-[38px] pr-2 text-left text-[13px] hover:bg-[var(--ui-bg-elevated)]"
                              style={{
                                backgroundColor: isCurrent ? "var(--ui-bg-hover)" : undefined,
                                color: isCurrent
                                  ? "var(--ui-text-primary)"
                                  : "var(--ui-text-secondary)",
                              }}
                            >
                              {conv.status === "running" ? (
                                <span
                                  className="inline-block h-1.5 w-1.5 shrink-0 animate-pulse rounded-full"
                                  style={{ backgroundColor: "var(--ui-accent)" }}
                                />
                              ) : null}
                              <span className="flex-1 truncate">{conv.title}</span>
                              <span
                                className="shrink-0 text-[11px] tabular-nums"
                                style={{ color: "var(--ui-text-muted)" }}
                              >
                                {formatRelative(conv.updatedAt)}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </>
        ) : null}
      </div>

      {/* 底部：设置 + 主题 + 语言 */}
      <div
        className="flex shrink-0 items-center gap-1 border-t px-3 py-2"
        style={{
          borderColor: "var(--ui-border)",
          flexDirection: collapsed ? "column" : "row",
        }}
      >
        <button
          type="button"
          onClick={props.onOpenSettings}
          title={dict.nav.settings}
          className="flex h-8 items-center gap-2 rounded-md px-2 text-[13px] hover:bg-[var(--ui-bg-elevated)]"
          style={{
            flex: collapsed ? "none" : 1,
            color: props.settingsOpen ? "var(--ui-text-primary)" : "var(--ui-text-secondary)",
          }}
        >
          <Settings className="h-4 w-4 shrink-0" strokeWidth={1.5} />
          {!collapsed ? <span className="truncate">{dict.nav.settings}</span> : null}
        </button>
        <SidebarIconButton title={dict.theme[theme]} onClick={props.onCycleTheme}>
          {themeIcon[theme]}
        </SidebarIconButton>
        <SidebarIconButton title={dict.locale.switchLabel} onClick={toggleLocale}>
          <Languages className="h-4 w-4" strokeWidth={1.5} />
        </SidebarIconButton>
        {collapsed ? (
          <SidebarIconButton title={dict.sidebar.expand} onClick={props.onToggleCollapsed}>
            <PanelLeftOpen className="h-4 w-4" strokeWidth={1.5} />
          </SidebarIconButton>
        ) : null}
      </div>
    </aside>
  );
}

/** 侧栏导航项：选中态使用浅灰底，折叠态仅显示图标 */
function SidebarNavItem(props: {
  readonly collapsed: boolean;
  readonly active: boolean;
  readonly icon: React.ReactNode;
  readonly label: string;
  readonly onClick: () => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      onClick={props.onClick}
      title={props.label}
      className="flex h-[30px] w-full items-center gap-2 rounded-md px-2 text-[13px] hover:bg-[var(--ui-bg-elevated)]"
      style={{
        justifyContent: props.collapsed ? "center" : "flex-start",
        backgroundColor: props.active ? "var(--ui-bg-hover)" : undefined,
        color: props.active ? "var(--ui-text-primary)" : "var(--ui-text-secondary)",
        fontWeight: props.active ? 500 : 400,
      }}
    >
      <span className="shrink-0">{props.icon}</span>
      {!props.collapsed ? <span className="truncate">{props.label}</span> : null}
    </button>
  );
}

/** 侧栏 28px 方形图标按钮 */
function SidebarIconButton(props: {
  readonly title: string;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <button
      type="button"
      onClick={props.onClick}
      title={props.title}
      className="inline-grid h-7 w-7 shrink-0 place-items-center rounded-md hover:bg-[var(--ui-bg-elevated)]"
      style={{ color: "var(--ui-text-secondary)" }}
    >
      {props.children}
    </button>
  );
}
