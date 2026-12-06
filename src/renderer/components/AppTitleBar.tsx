// 自绘多项目标签栏：品牌 Logo + 首页按钮 + 项目标签页 + 新建按钮 + 应用菜单 + 问题反馈 + 窗口控制
// 整条标签栏为窗口拖动区（.ui-titlebar），所有可点击控件必须加 .ui-no-drag
import React, { useEffect, useRef, useState } from "react";
import { ChevronDown, Gamepad2, House, Minus, Plus, Square, X } from "lucide-react";
import type { DesktopWindowAction } from "../../shared/brand.js";
import meowaLogoUrl from "../assets/meowa-logo.png";
import { useStudioPreferences } from "../i18n.js";
import { PopoverMenu, PopoverMenuItem, PopoverMenuSeparator } from "./PopoverMenu.js";

export interface AppTitleBarTab {
  readonly id: string;
  readonly name: string;
  /** 该项目当前是否有正在运行的 Agent 回合（标签上显示呼吸圆点） */
  readonly running?: boolean;
}

export interface AppTitleBarProps {
  readonly tabs: readonly AppTitleBarTab[];
  /** 当前激活的项目标签；null 表示停留在首页 / 导航页 */
  readonly activeTabId: string | null;
  readonly onSelectHome: () => void;
  readonly onSelectTab: (id: string) => void;
  readonly onCloseTab: (id: string) => void;
  readonly onNewProject: () => void;
  readonly onOpenProject: () => void;
  readonly onFeedback: () => void;
}

/** 窗口控制按钮仅在 Electron 宿主内可用；macOS 使用系统红绿灯 */
function useDesktopWindow(): {
  readonly available: boolean;
  readonly isMac: boolean;
  readonly maximized: boolean;
  readonly perform: (action: DesktopWindowAction) => void;
} {
  const desktop = typeof window !== "undefined" ? window.meowaDesktop : undefined;
  const controls = desktop?.windowControls;
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!controls) return undefined;
    void controls.getState().then((state) => setMaximized(state.maximized)).catch(() => {});
    return controls.onStateChanged((state) => setMaximized(state.maximized));
  }, [controls]);

  return {
    available: Boolean(controls),
    isMac: desktop?.platform === "darwin",
    maximized,
    perform: (action) => {
      if (controls) {
        void controls.perform(action).catch(() => {});
        return;
      }
      // 浏览器开发调试模式：仅支持重新加载
      if (action === "reload") window.location.reload();
    },
  };
}

export function AppTitleBar(props: AppTitleBarProps): React.ReactElement {
  const { dict } = useStudioPreferences();
  const win = useDesktopWindow();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuAnchorRef = useRef<HTMLDivElement | null>(null);
  const homeActive = props.activeTabId === null;

  const runMenu = (fn: () => void) => () => {
    setMenuOpen(false);
    fn();
  };

  return (
    <header
      className="ui-titlebar relative flex h-12 shrink-0 items-center border-b"
      style={{
        backgroundColor: "var(--ui-bg-titlebar)",
        borderColor: "var(--ui-border)",
        // macOS 为系统红绿灯预留左侧空间
        paddingLeft: win.isMac ? 80 : 14,
      }}
      onDoubleClick={(e) => {
        // 双击空白拖动区切换最大化（与系统标题栏行为一致）
        if (e.target === e.currentTarget && win.available) win.perform("toggleMaximize");
      }}
    >
      {/* 品牌 Logo（图标 + 字标） */}
      <img
        src={meowaLogoUrl}
        alt="Meowa"
        draggable={false}
        className="mr-3 block h-[22px] w-auto shrink-0 select-none"
      />

      {/* 首页按钮：始终固定在标签最左侧 */}
      <button
        type="button"
        onClick={props.onSelectHome}
        title={dict.titlebar.home}
        className="ui-no-drag mr-1.5 inline-grid h-8 w-8 shrink-0 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)]"
        style={{
          backgroundColor: homeActive ? "var(--ui-bg-hover)" : undefined,
          color: homeActive ? "var(--ui-text-primary)" : "var(--ui-text-secondary)",
        }}
      >
        <House className="h-4 w-4" strokeWidth={1.7} />
      </button>

      {/* 项目标签页：最大 220px，空间不足时等比压缩 */}
      <div className="flex min-w-0 items-center">
        {props.tabs.map((tab, index) => {
          const active = tab.id === props.activeTabId;
          const prevActive = index > 0 && props.tabs[index - 1]?.id === props.activeTabId;
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={active}
              tabIndex={0}
              title={tab.name}
              onClick={() => props.onSelectTab(tab.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") props.onSelectTab(tab.id);
              }}
              onAuxClick={(e) => {
                // 鼠标中键关闭标签
                if (e.button === 1) props.onCloseTab(tab.id);
              }}
              className="ui-no-drag group relative flex h-8 min-w-[96px] max-w-[220px] flex-1 cursor-default items-center gap-2 rounded-md pl-3 pr-1.5 text-[13px]"
              style={{
                width: 220,
                backgroundColor: active ? "var(--ui-bg-surface)" : undefined,
                color: active ? "var(--ui-text-primary)" : "var(--ui-text-secondary)",
                boxShadow: active ? "var(--ui-shadow-sm)" : undefined,
              }}
            >
              {/* 标签之间的竖向分隔线（与激活标签相邻时隐藏） */}
              {index > 0 && !active && !prevActive ? (
                <span
                  className="absolute -left-px top-[9px] h-3.5 w-px"
                  style={{ backgroundColor: "var(--ui-border-strong)" }}
                />
              ) : null}
              <Gamepad2
                className="h-3.5 w-3.5 shrink-0"
                strokeWidth={1.7}
                style={{ color: "var(--ui-text-muted)" }}
              />
              <span className="min-w-0 flex-1 truncate">{tab.name}</span>
              {tab.running ? (
                <span
                  className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full group-hover:hidden"
                  style={{ backgroundColor: "var(--ui-accent)" }}
                />
              ) : null}
              <button
                type="button"
                title={dict.titlebar.closeTab}
                onClick={(e) => {
                  e.stopPropagation();
                  props.onCloseTab(tab.id);
                }}
                className="inline-grid h-5 w-5 shrink-0 place-items-center rounded hover:bg-[var(--ui-bg-hover)] group-hover:opacity-100"
                style={{ opacity: active ? 0.8 : 0 }}
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.7} />
              </button>
            </div>
          );
        })}
      </div>

      {/* 新建项目：直接创建空白项目并在新标签页打开 */}
      <button
        type="button"
        onClick={props.onNewProject}
        title={dict.titlebar.newProjectTab}
        className="ui-no-drag ml-1 inline-grid h-8 w-8 shrink-0 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)]"
        style={{ color: "var(--ui-text-secondary)" }}
      >
        <Plus className="h-4 w-4" strokeWidth={1.7} />
      </button>

      {/* 中间留白作为拖动区 */}
      <div
        className="h-full min-w-6 flex-1"
        onDoubleClick={() => {
          if (win.available) win.perform("toggleMaximize");
        }}
      />

      {/* 右侧：应用菜单 + 问题反馈 + 窗口控制 */}
      <div className="flex h-full shrink-0 items-center" style={{ color: "var(--ui-text-secondary)" }}>
        <div ref={menuAnchorRef} className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            title={dict.titlebar.appMenu}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            className="ui-no-drag inline-grid h-8 w-8 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)]"
            style={{ backgroundColor: menuOpen ? "var(--ui-bg-hover)" : undefined }}
          >
            <ChevronDown className="h-4 w-4" strokeWidth={1.7} />
          </button>
          {menuOpen ? (
            <PopoverMenu
              anchorRef={menuAnchorRef}
              onClose={() => setMenuOpen(false)}
              className="right-0 top-10 w-[220px]"
            >
              <PopoverMenuItem
                label={dict.titlebar.menuNewProject}
                shortcut="Ctrl+N"
                onClick={runMenu(props.onNewProject)}
              />
              <PopoverMenuItem
                label={dict.titlebar.menuOpenProject}
                shortcut="Ctrl+O"
                onClick={runMenu(props.onOpenProject)}
              />
              <PopoverMenuItem
                label={dict.titlebar.menuCloseTab}
                shortcut="Ctrl+W"
                disabled={props.activeTabId === null}
                onClick={runMenu(() => {
                  if (props.activeTabId) props.onCloseTab(props.activeTabId);
                })}
              />
              {win.available ? (
                <>
                  <PopoverMenuSeparator />
                  <PopoverMenuItem
                    label={dict.titlebar.menuUndo}
                    shortcut="Ctrl+Z"
                    onClick={runMenu(() => win.perform("undo"))}
                  />
                  <PopoverMenuItem
                    label={dict.titlebar.menuRedo}
                    shortcut="Ctrl+Y"
                    onClick={runMenu(() => win.perform("redo"))}
                  />
                  <PopoverMenuSeparator />
                  <PopoverMenuItem
                    label={dict.titlebar.menuZoomIn}
                    shortcut="Ctrl++"
                    onClick={runMenu(() => win.perform("zoomIn"))}
                  />
                  <PopoverMenuItem
                    label={dict.titlebar.menuZoomOut}
                    shortcut="Ctrl+-"
                    onClick={runMenu(() => win.perform("zoomOut"))}
                  />
                  <PopoverMenuItem
                    label={dict.titlebar.menuZoomReset}
                    shortcut="Ctrl+0"
                    onClick={runMenu(() => win.perform("zoomReset"))}
                  />
                </>
              ) : null}
              <PopoverMenuSeparator />
              <PopoverMenuItem
                label={dict.titlebar.menuReload}
                shortcut="Ctrl+R"
                onClick={runMenu(() => win.perform("reload"))}
              />
              {win.available ? (
                <PopoverMenuItem
                  label={dict.titlebar.menuDevTools}
                  shortcut="Ctrl+Shift+I"
                  onClick={runMenu(() => win.perform("toggleDevTools"))}
                />
              ) : null}
            </PopoverMenu>
          ) : null}
        </div>

        <button
          type="button"
          onClick={props.onFeedback}
          className="ui-no-drag mx-1 h-8 rounded-md px-3 text-[13px] hover:bg-[var(--ui-bg-hover)]"
        >
          {dict.titlebar.feedback}
        </button>

        {win.available && !win.isMac ? (
          <>
            <WindowControlButton title={dict.titlebar.minimize} onClick={() => win.perform("minimize")}>
              <Minus className="h-4 w-4" strokeWidth={1.4} />
            </WindowControlButton>
            <WindowControlButton
              title={win.maximized ? dict.titlebar.restore : dict.titlebar.maximize}
              onClick={() => win.perform("toggleMaximize")}
            >
              {win.maximized ? <RestoreIcon /> : <Square className="h-3.5 w-3.5" strokeWidth={1.4} />}
            </WindowControlButton>
            <WindowControlButton title={dict.titlebar.close} danger onClick={() => win.perform("close")}>
              <X className="h-4 w-4" strokeWidth={1.4} />
            </WindowControlButton>
          </>
        ) : (
          <span className="w-2" />
        )}
      </div>
    </header>
  );
}

/** Windows 风格窗口控制按钮（46px 宽，关闭按钮悬停为红底） */
function WindowControlButton(props: {
  readonly title: string;
  readonly danger?: boolean;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <button
      type="button"
      title={props.title}
      onClick={props.onClick}
      className={
        "ui-no-drag inline-grid h-full w-[46px] place-items-center " +
        (props.danger
          ? "hover:bg-[#e81123] hover:text-white"
          : "hover:bg-[var(--ui-bg-hover)]")
      }
    >
      {props.children}
    </button>
  );
}

/** 「向下还原」图标：两个错位叠放的方框 */
function RestoreIcon(): React.ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.1">
      <rect x="1.5" y="3.5" width="9" height="9" rx="1" />
      <path d="M4 3.5V2.5a1 1 0 0 1 1-1h6.5a1 1 0 0 1 1 1V9a1 1 0 0 1-1 1h-1" />
    </svg>
  );
}
