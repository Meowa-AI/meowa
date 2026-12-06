// Meowa Studio 全局侧边栏：全局导航（首页 / 项目 / 官方模板 / 社区）+ 当前项目对话列表 + 底部偏好
// 品牌 Logo 已移至顶部自绘标签栏；项目切换由标签页承担，侧栏只展示当前项目标签的对话
import React from "react";
import {
  Compass,
  Folder,
  House,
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

export type StudioNavSection = "home" | "projects" | "templates" | "community";

export interface StudioSidebarProps {
  readonly collapsed: boolean;
  readonly onToggleCollapsed: () => void;
  /** 当前导航页；null 表示正在查看某个项目标签（导航项均不高亮） */
  readonly activeNav: StudioNavSection | null;
  readonly onNavigate: (section: StudioNavSection) => void;
  /** 当前激活的项目标签（为 null 时不展示对话分组） */
  readonly activeProject: ProjectState | null;
  readonly conversations: readonly ConversationSummary[];
  readonly activeConversationId: string | null;
  readonly onSelectConversation: (conversation: ConversationSummary) => void;
  readonly onNewConversation: () => void;
  readonly settingsOpen: boolean;
  readonly onOpenSettings: () => void;
  readonly onCycleTheme: () => void;
}

export function StudioSidebar(props: StudioSidebarProps): React.ReactElement {
  const { dict, theme, toggleLocale } = useStudioPreferences();
  const { collapsed } = props;
  const iconCls = "h-[17px] w-[17px]";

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
    light: <Sun className="h-4 w-4" strokeWidth={1.7} />,
    dark: <Moon className="h-4 w-4" strokeWidth={1.7} />,
    eyecare: <SunDim className="h-4 w-4" strokeWidth={1.7} />,
  };

  return (
    <aside
      className="flex shrink-0 flex-col overflow-hidden border-r"
      style={{
        width: collapsed ? 60 : 240,
        backgroundColor: "var(--ui-bg-app)",
        borderColor: "var(--ui-border)",
        transition: "width 200ms var(--ui-ease)",
      }}
    >
      {/* 全局导航 */}
      <nav className="space-y-1 px-3 pt-4" style={{ paddingLeft: collapsed ? 10 : 16, paddingRight: collapsed ? 10 : 16 }}>
        <SidebarNavItem
          collapsed={collapsed}
          active={props.activeNav === "home"}
          icon={<House className={iconCls} strokeWidth={1.7} />}
          label={dict.sidebar.home}
          onClick={() => props.onNavigate("home")}
        />
        <SidebarNavItem
          collapsed={collapsed}
          active={props.activeNav === "projects"}
          icon={<Folder className={iconCls} strokeWidth={1.7} />}
          label={dict.sidebar.projects}
          onClick={() => props.onNavigate("projects")}
        />
        <SidebarNavItem
          collapsed={collapsed}
          active={props.activeNav === "templates"}
          icon={<LayoutTemplate className={iconCls} strokeWidth={1.7} />}
          label={dict.nav.templates}
          onClick={() => props.onNavigate("templates")}
        />
        {!collapsed ? (
          <div className="px-2.5 pb-2 pt-5 text-[12px]" style={{ color: "var(--ui-text-muted)" }}>
            {dict.homeView.community}
          </div>
        ) : (
          <div className="mx-2 my-3 h-px" style={{ backgroundColor: "var(--ui-border)" }} />
        )}
        <SidebarNavItem
          collapsed={collapsed}
          active={props.activeNav === "community"}
          icon={<Compass className={iconCls} strokeWidth={1.7} />}
          label={dict.nav.community}
          onClick={() => props.onNavigate("community")}
        />
      </nav>

      {/* 当前项目标签的对话列表（折叠态隐藏） */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-3">
        {props.activeProject && !collapsed ? (
          <>
            <div className="flex items-center justify-between pb-1.5 pl-2.5 pr-1 pt-5">
              <span
                className="min-w-0 truncate text-[12px]"
                style={{ color: "var(--ui-text-muted)" }}
                title={props.activeProject.name}
              >
                {dict.sidebar.conversationsSection}
              </span>
              <SidebarIconButton title={dict.sidebar.newConversation} onClick={props.onNewConversation}>
                <Plus className="h-4 w-4" strokeWidth={1.7} />
              </SidebarIconButton>
            </div>
            {props.conversations.length === 0 ? (
              <div className="px-2.5 py-1 text-[12px]" style={{ color: "var(--ui-text-muted)" }}>
                {dict.sidebar.noConversations}
              </div>
            ) : (
              <div className="space-y-0.5">
                {props.conversations.map((conv) => {
                  const isCurrent = conv.id === props.activeConversationId;
                  return (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() => props.onSelectConversation(conv)}
                      className="flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[13px] hover:bg-[var(--ui-bg-hover)]"
                      style={{
                        backgroundColor: isCurrent ? "var(--ui-bg-hover)" : undefined,
                        color: isCurrent ? "var(--ui-text-primary)" : "var(--ui-text-secondary)",
                        fontWeight: isCurrent ? 500 : 400,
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
                })}
              </div>
            )}
          </>
        ) : null}
      </div>

      {/* 底部：设置 + 主题 + 语言 + 折叠 */}
      <div
        className="flex shrink-0 items-center gap-1 px-4 pb-3 pt-2"
        style={{
          flexDirection: collapsed ? "column" : "row",
          paddingLeft: collapsed ? 10 : 16,
          paddingRight: collapsed ? 10 : 16,
        }}
      >
        <button
          type="button"
          onClick={props.onOpenSettings}
          title={dict.nav.settings}
          className="flex h-9 items-center gap-2.5 rounded-md px-2.5 text-[14px] font-medium hover:bg-[var(--ui-bg-hover)]"
          style={{
            flex: collapsed ? "none" : 1,
            color: "var(--ui-text-primary)",
            backgroundColor: props.settingsOpen ? "var(--ui-bg-hover)" : undefined,
          }}
        >
          <Settings className={`${iconCls} shrink-0`} strokeWidth={1.7} />
          {!collapsed ? <span className="truncate">{dict.nav.settings}</span> : null}
        </button>
        <SidebarIconButton title={dict.theme[theme]} onClick={props.onCycleTheme}>
          {themeIcon[theme]}
        </SidebarIconButton>
        <SidebarIconButton title={dict.locale.switchLabel} onClick={toggleLocale}>
          <Languages className="h-4 w-4" strokeWidth={1.7} />
        </SidebarIconButton>
        <SidebarIconButton
          title={collapsed ? dict.sidebar.expand : dict.sidebar.collapse}
          onClick={props.onToggleCollapsed}
        >
          {collapsed ? (
            <PanelLeftOpen className="h-4 w-4" strokeWidth={1.7} />
          ) : (
            <PanelLeftClose className="h-4 w-4" strokeWidth={1.7} />
          )}
        </SidebarIconButton>
      </div>
    </aside>
  );
}

/** 侧栏导航项：36px 高、14px 字号，选中态使用浅灰底；折叠态仅显示图标 */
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
      className="flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-[14px] hover:bg-[var(--ui-bg-hover)]"
      style={{
        justifyContent: props.collapsed ? "center" : "flex-start",
        backgroundColor: props.active ? "var(--ui-bg-hover)" : undefined,
        color: "var(--ui-text-primary)",
        fontWeight: props.active ? 600 : 500,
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
      className="inline-grid h-7 w-7 shrink-0 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)]"
      style={{ color: "var(--ui-text-muted)" }}
    >
      {props.children}
    </button>
  );
}
