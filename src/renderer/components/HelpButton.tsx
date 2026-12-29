// 首页右下角「？」帮助浮动按钮：问题反馈 / 使用教程 / 快捷键 / 更新日志 / 社群 / 关于 + 版本号
import React, { useRef, useState } from "react";
import { BookOpen, FileText, FolderOpen, Info, Keyboard, MessageSquare, ShieldCheck, Users, X } from "lucide-react";
import {
  MEOWA_HELP_LINKS,
  MEOWA_WEBSITE_URL,
  resolveCommunitySupportUrl,
} from "../../shared/brand.js";
import { useStudioPreferences } from "../i18n.js";
import { PopoverMenu, PopoverMenuItem, PopoverMenuSeparator } from "./PopoverMenu.js";

/** 通过桌面宿主在系统浏览器打开外链；浏览器调试模式退回新窗口打开 */
export function openExternalLink(url: string): void {
  if (window.meowaDesktop?.openExternalUrl) {
    void window.meowaDesktop.openExternalUrl(url).catch(() => {});
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export function HelpButton(): React.ReactElement {
  const { dict, locale } = useStudioPreferences();
  const [open, setOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const iconCls = "h-[15px] w-[15px]";
  const supportUrl = resolveCommunitySupportUrl(locale);

  const go = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  return (
    <>
      <div ref={anchorRef} className="absolute bottom-5 right-5 z-20">
        <button
          type="button"
          title={dict.help.open}
          onClick={() => setOpen((v) => !v)}
          className="inline-grid h-10 w-10 place-items-center rounded-full border text-[16px] hover:bg-[var(--ui-bg-hover)]"
          style={{
            backgroundColor: "var(--ui-bg-surface)",
            borderColor: "var(--ui-border)",
            color: "var(--ui-text-secondary)",
            boxShadow: "var(--ui-shadow-pop)",
          }}
        >
          ?
        </button>
        {open ? (
          <PopoverMenu
            anchorRef={anchorRef}
            onClose={() => setOpen(false)}
            className="bottom-12 right-0 w-[188px]"
          >
            <PopoverMenuItem
              icon={<MessageSquare className={iconCls} strokeWidth={1.7} />}
              label={dict.help.feedback}
              onClick={go(() => openExternalLink(supportUrl))}
            />
            <PopoverMenuItem
              icon={<BookOpen className={iconCls} strokeWidth={1.7} />}
              label={dict.help.tutorials}
              onClick={go(() => openExternalLink(MEOWA_HELP_LINKS.tutorials))}
            />
            <PopoverMenuItem
              icon={<Keyboard className={iconCls} strokeWidth={1.7} />}
              label={dict.help.shortcuts}
              onClick={go(() => setShortcutsOpen(true))}
            />
            {window.meowaDesktop?.openLogsFolder ? (
              <PopoverMenuItem
                icon={<FolderOpen className={iconCls} strokeWidth={1.7} />}
                label={dict.chat.openLogsFolder}
                onClick={go(() => {
                  void window.meowaDesktop?.openLogsFolder().catch(() => undefined);
                })}
              />
            ) : null}
            <PopoverMenuSeparator />
            <PopoverMenuItem
              icon={<Users className={iconCls} strokeWidth={1.7} />}
              label={dict.help.community}
              onClick={go(() => openExternalLink(supportUrl))}
            />
            <PopoverMenuItem
              icon={<ShieldCheck className={iconCls} strokeWidth={1.7} />}
              label={dict.help.privacy}
              onClick={go(() => openExternalLink(MEOWA_HELP_LINKS.privacy))}
            />
            <PopoverMenuItem
              icon={<FileText className={iconCls} strokeWidth={1.7} />}
              label={dict.help.terms}
              onClick={go(() => openExternalLink(MEOWA_HELP_LINKS.terms))}
            />
            <PopoverMenuItem
              icon={<Info className={iconCls} strokeWidth={1.7} />}
              label={dict.help.about}
              onClick={go(() => openExternalLink(MEOWA_WEBSITE_URL))}
            />
            <div className="px-2.5 pb-1 pt-1.5 text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
              {dict.help.version} {__APP_VERSION__}
            </div>
          </PopoverMenu>
        ) : null}
      </div>

      {shortcutsOpen ? <ShortcutsDialog onClose={() => setShortcutsOpen(false)} /> : null}
    </>
  );
}

/** 快捷键一览弹窗 */
function ShortcutsDialog(props: { readonly onClose: () => void }): React.ReactElement {
  const { dict } = useStudioPreferences();
  const rows: readonly (readonly [string, string])[] = [
    [dict.help.shortcutNewProject, "Ctrl+N"],
    [dict.help.shortcutOpenProject, "Ctrl+O"],
    [dict.help.shortcutCloseTab, "Ctrl+W"],
    [dict.help.shortcutNextTab, "Ctrl+Tab"],
    [dict.help.shortcutPrevTab, "Ctrl+Shift+Tab"],
    [dict.help.shortcutSend, "Enter"],
    [dict.help.shortcutNewline, "Shift+Enter"],
    [dict.help.shortcutToggleWorkbench, "Ctrl+\\"],
    [dict.help.shortcutReload, "Ctrl+R"],
    [dict.help.shortcutDevTools, "Ctrl+Shift+I"],
  ];
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/40"
      onClick={props.onClose}
      onKeyDown={(e) => {
        if (e.key === "Escape") props.onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={dict.help.shortcutsTitle}
        onClick={(e) => e.stopPropagation()}
        className="w-[380px] rounded-[16px] border p-5"
        style={{
          backgroundColor: "var(--ui-bg-surface)",
          borderColor: "var(--ui-border)",
          boxShadow: "var(--ui-shadow-pop)",
        }}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold">{dict.help.shortcutsTitle}</h2>
          <button
            type="button"
            autoFocus
            title={dict.help.close}
            onClick={props.onClose}
            className="inline-grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)]"
            style={{ color: "var(--ui-text-secondary)" }}
          >
            <X className="h-4 w-4" strokeWidth={1.7} />
          </button>
        </div>
        <div className="space-y-0.5">
          {rows.map(([label, keys]) => (
            <div key={label} className="flex h-8 items-center justify-between text-[13px]">
              <span style={{ color: "var(--ui-text-secondary)" }}>{label}</span>
              <kbd
                className="rounded-md px-2 py-0.5 font-sans text-[12px]"
                style={{ backgroundColor: "var(--ui-bg-elevated)", color: "var(--ui-text-primary)" }}
              >
                {keys}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
