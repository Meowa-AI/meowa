// 全局左侧图标栏（首页等导航页与项目内共用）：默认 60px 纯图标收起态，可展开为 200px 带文字；
// 分组与图标对齐网页版侧栏（项目 / 创作 / 社区），底部仅保留设置（含主题 / 语言菜单）与账号
import React, { useRef, useState } from "react";
import {
  BookOpen,
  FileText,
  Languages,
  Folder,
  Gift,
  Image,
  Images,
  LayoutDashboard,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelsTopLeft,
  Send,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  SunDim,
  Workflow,
} from "lucide-react";
import { MEOWA_HELP_LINKS } from "../../shared/brand.js";
import type { UiThemeMode } from "../../shared/contracts.js";
import { useStudioPreferences } from "../i18n.js";
import { openExternalLink } from "./HelpButton.js";
import { PopoverMenu, PopoverMenuItem, PopoverMenuSeparator } from "./PopoverMenu.js";

/** 图标栏条目标识（由宿主 app.tsx 决定具体行为：切换中栏 / 右侧开 Tab / 系统浏览器打开） */
export type ProjectRailItemId =
  | "project"
  | "assetLibrary"
  | "materialMarket"
  | "canvas"
  | "featureGuide"
  | "designer"
  | "skills"
  | "workflows"
  | "tutorials"
  | "gamePlaza"
  | "templates"
  | "inviteRewards"
  | "latestEvents"
  | "discord"
  | "qqGroup";


export interface ProjectRailProps {
  readonly expanded: boolean;
  readonly onToggleExpanded: () => void;
  /** 当前高亮的条目（由宿主按所在页面决定；null 表示无高亮，如停留在首页） */
  readonly activeItem: ProjectRailItemId | null;
  /** 当前项目是否有运行中的对话回合（在「项目」图标上显示呼吸圆点） */
  readonly projectRunning: boolean;
  readonly onSelect: (item: ProjectRailItemId) => void;
  readonly settingsOpen: boolean;
  readonly onOpenSettings: () => void;
  readonly onCycleTheme: () => void;
  /** 已登录账号的展示名（未登录为 null） */
  readonly accountName: string | null;
  /** 是否正在进行 Meowa 账号登录 */
  readonly signingIn: boolean;
  /** 点击账号按钮：未登录时发起登录，已登录时打开账号设置（由宿主决定） */
  readonly onAccountClick: () => void;
}

type RailIcon = React.ComponentType<{ className?: string; strokeWidth?: number }>;

interface RailEntry {
  readonly id: ProjectRailItemId;
  readonly icon: RailIcon;
  /** 跳转到外部浏览器的条目，在提示中追加「在浏览器中打开」 */
  readonly external?: boolean;
}

/** 图标栏分组（首组无标题；Beta 版仅保留已真实打通的入口，隐藏未完成占位页） */
const RAIL_GROUPS: readonly {
  readonly title: "groupCreate" | "groupCommunity" | null;
  readonly items: readonly RailEntry[];
}[] = [
  {
    title: null,
    items: [
      { id: "project", icon: Folder },
      { id: "assetLibrary", icon: Images },
    ],
  },
  {
    title: "groupCreate",
    items: [
      { id: "canvas", icon: PanelsTopLeft },
      { id: "designer", icon: Sparkles },
      { id: "skills", icon: Image },
      { id: "workflows", icon: Workflow, external: true },
      { id: "tutorials", icon: BookOpen, external: true },
    ],
  },
  {
    title: "groupCommunity",
    items: [
      { id: "templates", icon: LayoutDashboard },
      { id: "inviteRewards", icon: Gift, external: true },
      { id: "latestEvents", icon: Send, external: true },
    ],
  },
];

export function ProjectRail(props: ProjectRailProps): React.ReactElement {
  const { dict } = useStudioPreferences();
  const { expanded } = props;
  const text = dict.projectRail;

  return (
    <aside
      aria-label={text.label}
      className="flex shrink-0 flex-col overflow-hidden border-r"
      style={{
        width: expanded ? 200 : 60,
        backgroundColor: "var(--ui-bg-app)",
        borderColor: "var(--ui-border)",
        transition: "width 200ms var(--ui-ease)",
      }}
    >
      {/* 顶部：展开 / 收起切换（品牌 Logo 已在顶部标签栏展示，此处不再重复） */}
      <div className="flex shrink-0 px-3 pb-1 pt-3" style={{ justifyContent: expanded ? "flex-end" : "center" }}>
        <button
          type="button"
          onClick={props.onToggleExpanded}
          title={expanded ? text.collapse : text.expand}
          aria-label={expanded ? text.collapse : text.expand}
          aria-expanded={expanded}
          className="inline-grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)]"
          style={{ color: "var(--ui-text-muted)" }}
        >
          {expanded ? (
            <PanelLeftClose className="h-4 w-4" strokeWidth={1.7} />
          ) : (
            <PanelLeftOpen className="h-4 w-4" strokeWidth={1.7} />
          )}
        </button>
      </div>

      {/* 分组导航（窗口过矮时可滚动） */}
      <nav className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overflow-x-hidden px-3 pb-2"
        style={{ scrollbarWidth: "none" }}>
        {RAIL_GROUPS.map((group, index) => (
          <section key={group.title ?? "project"} className="flex flex-col gap-0.5">
            {index > 0 ? (
              <>
                <div className="mx-1.5 my-1 h-px" style={{ backgroundColor: "var(--ui-border)" }} />
                {group.title ? (
                  <div
                    className="mb-0.5 whitespace-nowrap text-[11px] font-medium"
                    style={{
                      color: "var(--ui-text-muted)",
                      textAlign: expanded ? "left" : "center",
                      paddingLeft: expanded ? 10 : 0,
                      fontSize: expanded ? 12 : 10,
                    }}
                  >
                    {text[group.title]}
                  </div>
                ) : null}
              </>
            ) : null}
            {group.items.map((entry) => {
              const label = text[entry.id];
              const Icon = entry.icon;
              const active = props.activeItem === entry.id;
              return (
                <RailButton
                  key={entry.id}
                  expanded={expanded}
                  active={active}
                  label={label}
                  title={entry.external ? `${label} · ${text.openInBrowserHint}` : label}
                  icon={<Icon className="h-[18px] w-[18px]" strokeWidth={1.6} />}
                  dot={entry.id === "project" && props.projectRunning}
                  onClick={() => props.onSelect(entry.id)}
                />
              );
            })}
            {group.title === "groupCommunity" ? (
              <JoinCommunityButton expanded={expanded} onSelect={props.onSelect} />
            ) : null}
          </section>
        ))}
      </nav>

      {/* 底部：设置 + 账号 */}
      <div className="flex shrink-0 flex-col gap-0.5 border-t px-3 pb-3 pt-2" style={{ borderColor: "var(--ui-border)" }}>
        <SettingsMenuButton
          expanded={expanded}
          settingsOpen={props.settingsOpen}
          onOpenSettings={props.onOpenSettings}
          onCycleTheme={props.onCycleTheme}
        />
        <RailButton
          expanded={expanded}
          active={false}
          label={props.accountName ?? (props.signingIn ? text.signingIn : text.signIn)}
          title={props.accountName ?? text.signInTitle}
          icon={
            <span
              className="inline-grid h-6 w-6 place-items-center rounded-md text-[11px] font-semibold"
              style={{ backgroundColor: "var(--ui-accent)", color: "var(--ui-accent-fg)" }}
            >
              {(props.accountName ?? "?").charAt(0).toUpperCase()}
            </span>
          }
          onClick={props.onAccountClick}
        />
      </div>
    </aside>
  );
}

/** 图标栏按钮：收起态仅显示图标并居中，展开态图标 + 文字；选中态左侧品牌色竖条 */
function RailButton(props: {
  readonly expanded: boolean;
  readonly active: boolean;
  readonly label: string;
  readonly title: string;
  readonly icon: React.ReactNode;
  readonly dot?: boolean;
  readonly onClick: () => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      onClick={props.onClick}
      title={props.title}
      aria-label={props.label}
      aria-current={props.active ? "page" : undefined}
      className="relative flex h-[34px] w-full shrink-0 items-center gap-3 rounded-md px-[9px] text-left text-[13px] hover:bg-[var(--ui-bg-hover)]"
      style={{
        backgroundColor: props.active ? "var(--ui-bg-hover)" : undefined,
        color: props.active ? "var(--ui-text-primary)" : "var(--ui-text-secondary)",
        fontWeight: props.active ? 600 : 500,
      }}
    >
      {props.active ? (
        <span
          className="absolute -left-3 bottom-2 top-2 w-[3px] rounded-r"
          style={{ backgroundColor: "var(--ui-accent)" }}
        />
      ) : null}
      <span className="relative shrink-0">
        {props.icon}
        {props.dot ? (
          <span
            className="absolute -right-1 -top-1 h-2 w-2 animate-pulse rounded-full"
            style={{ backgroundColor: "var(--ui-accent)", boxShadow: "0 0 0 2px var(--ui-bg-app)" }}
          />
        ) : null}
      </span>
      {props.expanded ? <span className="min-w-0 truncate">{props.label}</span> : null}
    </button>
  );
}

/** 底部「设置」：弹出 模型与设置 / 主题切换 / 语言切换 菜单 */
function SettingsMenuButton(props: {
  readonly expanded: boolean;
  readonly settingsOpen: boolean;
  readonly onOpenSettings: () => void;
  readonly onCycleTheme: () => void;
}): React.ReactElement {
  const { dict, theme, toggleLocale } = useStudioPreferences();
  const text = dict.projectRail;
  const anchorRef = useRef<HTMLDivElement | null>(null);
  // 菜单向上弹出并 fixed 定位到按钮右侧，避免被图标栏裁剪
  const [menuPos, setMenuPos] = useState<{ left: number; bottom: number } | null>(null);
  const themeIcon: Record<UiThemeMode, React.ReactNode> = {
    light: <Sun className="h-4 w-4" strokeWidth={1.7} />,
    dark: <Moon className="h-4 w-4" strokeWidth={1.7} />,
    eyecare: <SunDim className="h-4 w-4" strokeWidth={1.7} />,
  };

  return (
    <div ref={anchorRef}>
      <RailButton
        expanded={props.expanded}
        active={props.settingsOpen || menuPos !== null}
        label={text.settings}
        title={text.settings}
        icon={<Settings className="h-[18px] w-[18px]" strokeWidth={1.6} />}
        onClick={() => {
          if (menuPos) {
            setMenuPos(null);
            return;
          }
          const rect = anchorRef.current?.getBoundingClientRect();
          if (rect) setMenuPos({ left: rect.right + 8, bottom: window.innerHeight - rect.bottom });
        }}
      />
      {menuPos ? (
        <div className="fixed z-50" style={{ left: menuPos.left, bottom: menuPos.bottom }}>
          <PopoverMenu anchorRef={anchorRef} onClose={() => setMenuPos(null)} className="bottom-0 left-0 w-[200px]">
            <PopoverMenuItem
              icon={<SlidersHorizontal className="h-4 w-4" strokeWidth={1.7} />}
              label={dict.nav.settings}
              onClick={() => {
                setMenuPos(null);
                props.onOpenSettings();
              }}
            />
            <PopoverMenuSeparator />
            {/* 主题与语言切换后保持菜单打开，便于连续切换 */}
            <PopoverMenuItem
              icon={themeIcon[theme]}
              label={`${text.theme} · ${dict.theme[theme]}`}
              onClick={props.onCycleTheme}
            />
            <PopoverMenuItem
              icon={<Languages className="h-4 w-4" strokeWidth={1.7} />}
              label={text.language}
              shortcut={dict.locale.switchLabel}
              onClick={toggleLocale}
            />
            <PopoverMenuSeparator />
            {/* 项目内也可随时访问隐私政策、用户协议与当前版本号 */}
            <PopoverMenuItem
              icon={<ShieldCheck className="h-4 w-4" strokeWidth={1.7} />}
              label={dict.help.privacy}
              onClick={() => {
                setMenuPos(null);
                openExternalLink(MEOWA_HELP_LINKS.privacy);
              }}
            />
            <PopoverMenuItem
              icon={<FileText className="h-4 w-4" strokeWidth={1.7} />}
              label={dict.help.terms}
              onClick={() => {
                setMenuPos(null);
                openExternalLink(MEOWA_HELP_LINKS.terms);
              }}
            />
            <div className="px-2.5 pb-1 pt-1.5 text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
              {dict.help.version} {__APP_VERSION__}
            </div>
          </PopoverMenu>
        </div>
      ) : null}
    </div>
  );
}

/** 「加入社群」：点击弹出 Discord / QQ群 菜单，经系统浏览器打开 */
function JoinCommunityButton(props: {
  readonly expanded: boolean;
  readonly onSelect: (item: ProjectRailItemId) => void;
}): React.ReactElement {
  const { dict } = useStudioPreferences();
  const text = dict.projectRail;
  const anchorRef = useRef<HTMLDivElement | null>(null);
  // 菜单使用 fixed 定位到按钮右侧，避免被图标栏的 overflow 裁剪
  const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(null);

  const choose = (item: ProjectRailItemId) => {
    setMenuPos(null);
    props.onSelect(item);
  };

  return (
    <div ref={anchorRef}>
      <RailButton
        expanded={props.expanded}
        active={menuPos !== null}
        label={text.joinCommunity}
        title={`${text.joinCommunity} · ${text.openInBrowserHint}`}
        icon={
          <span
            className="inline-grid h-[18px] w-[18px] place-items-center rounded-[5px]"
            style={{ backgroundColor: "#5865f2", color: "#fff" }}
          >
            <DiscordGlyph />
          </span>
        }
        onClick={() => {
          if (menuPos) {
            setMenuPos(null);
            return;
          }
          const rect = anchorRef.current?.getBoundingClientRect();
          if (rect) setMenuPos({ left: rect.right + 8, top: rect.top });
        }}
      />
      {menuPos ? (
        <div className="fixed z-50" style={{ left: menuPos.left, top: menuPos.top }}>
          <PopoverMenu anchorRef={anchorRef} onClose={() => setMenuPos(null)} className="left-0 top-0 w-[168px]">
            <PopoverMenuItem
              icon={
                <span className="inline-grid h-4 w-4 place-items-center rounded" style={{ backgroundColor: "#5865f2", color: "#fff" }}>
                  <DiscordGlyph />
                </span>
              }
              label={text.discord}
              onClick={() => choose("discord")}
            />
            <PopoverMenuItem
              icon={
                <span className="inline-grid h-4 w-4 place-items-center rounded" style={{ backgroundColor: "#0e9edb", color: "#fff" }}>
                  <QqGlyph />
                </span>
              }
              label={text.qqGroup}
              onClick={() => choose("qqGroup")}
            />
          </PopoverMenu>
        </div>
      ) : null}
    </div>
  );
}

/** Discord 品牌字形（白色，置于品牌色方块内） */
function DiscordGlyph(): React.ReactElement {
  return (
    <svg viewBox="0 0 127.14 96.36" className="h-[11px] w-[11px]" aria-hidden="true">
      <path
        fill="currentColor"
        d="M107.7 8.07A105.15 105.15 0 0 0 81.47 0a72.06 72.06 0 0 0-3.36 6.83 97.68 97.68 0 0 0-29.11 0A72.37 72.37 0 0 0 45.64 0a105.89 105.89 0 0 0-26.25 8.09C2.79 32.65-1.71 56.6.54 80.21a105.73 105.73 0 0 0 32.17 16.15 77.7 77.7 0 0 0 6.89-11.11 68.42 68.42 0 0 1-10.85-5.18c.91-.66 1.8-1.34 2.66-2a75.57 75.57 0 0 0 64.32 0c.87.71 1.76 1.39 2.66 2a68.68 68.68 0 0 1-10.87 5.19 77 77 0 0 0 6.89 11.1 105.25 105.25 0 0 0 32.19-16.14c2.64-27.38-4.51-51.11-18.9-72.15ZM42.45 65.69C36.18 65.69 31 60 31 53s5-12.74 11.43-12.74S54 46 53.89 53s-5.05 12.69-11.44 12.69Zm42.24 0C78.41 65.69 73.25 60 73.25 53s5-12.74 11.44-12.74S96.23 46 96.12 53s-5.04 12.69-11.43 12.69Z"
      />
    </svg>
  );
}

/** QQ 企鹅字形（Simple Icons，CC0） */
function QqGlyph(): React.ReactElement {
  return (
    <svg viewBox="0 0 24 24" className="h-[11px] w-[11px]" aria-hidden="true">
      <path
        fill="currentColor"
        d="M21.395 15.035a40 40 0 0 0-.803-2.264l-1.079-2.695c.001-.032.014-.562.014-.836C19.526 4.632 17.351 0 12 0S4.474 4.632 4.474 9.241c0 .274.013.804.014.836l-1.08 2.695a39 39 0 0 0-.802 2.264c-1.021 3.283-.69 4.643-.438 4.673.54.065 2.103-2.472 2.103-2.472 0 1.469.756 3.387 2.394 4.771-.612.188-1.363.479-1.845.835-.434.32-.379.646-.301.778.343.578 5.883.369 7.482.189 1.6.18 7.14.389 7.483-.189.078-.132.132-.458-.301-.778-.483-.356-1.233-.646-1.846-.836 1.637-1.384 2.393-3.302 2.393-4.771 0 0 1.563 2.537 2.103 2.472.251-.03.581-1.39-.438-4.673"
      />
    </svg>
  );
}
