// 无限画布元素工具条下载拆分按钮（1:1 对齐 nano-banana-webapp CanvasDownloadSplitButton）
// 支持悬停自动展开与点击固定、avoidRect 防遮挡定位、支持原图 / TGA / PNG 序列帧 ZIP / Godot 4 资源包与多选打包下载。
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Download, Loader2 } from "lucide-react";
import type { CanvasThemeId } from "../core/canvasShortcuts.js";
import {
  computeDropdownPosition,
  TOOLBAR_MORE_MENU_HOVER_CLOSE_DELAY_MS,
  TOOLBAR_MORE_MENU_HOVER_OPEN_DELAY_MS,
  type MenuAimRect,
} from "../core/canvasToolbarPriority.js";

export interface CanvasDownloadSplitOption {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly dividerBefore?: boolean;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
}

export interface CanvasDownloadSplitButtonProps {
  readonly contextKey: string;
  readonly canvasTheme: CanvasThemeId;
  readonly label: string;
  readonly tooltip: string;
  readonly compact?: boolean;
  readonly busy?: boolean;
  readonly avoidRect?: MenuAimRect | null;
  readonly viewportLeftBound?: number;
  readonly viewportRightBound?: number;
  readonly options: readonly CanvasDownloadSplitOption[];
  readonly onBeforeOpen?: () => void;
}

export const CanvasDownloadSplitButton = React.memo(function CanvasDownloadSplitButton(
  props: CanvasDownloadSplitButtonProps,
): React.ReactElement | null {
  const {
    contextKey,
    canvasTheme,
    label,
    tooltip,
    compact = false,
    busy = false,
    avoidRect = null,
    viewportLeftBound,
    viewportRightBound,
    options,
    onBeforeOpen,
  } = props;

  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const closeMenu = useCallback(() => {
    clearTimers();
    setOpen(false);
    setPinned(false);
  }, [clearTimers]);

  useEffect(() => {
    closeMenu();
  }, [closeMenu, contextKey]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      closeMenu();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMenu();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [closeMenu, open]);

  const placement = useMemo(() => {
    if (!open || !triggerRef.current || typeof window === "undefined") return null;
    const rect = triggerRef.current.getBoundingClientRect();
    return computeDropdownPosition({
      anchorRect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
      avoidRect,
      menuWidth: 210,
      menuHeight: Math.max(96, options.length * 36 + 16),
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      viewportLeftBound,
      viewportRightBound,
    });
  }, [avoidRect, open, options.length, viewportLeftBound, viewportRightBound]);

  if (options.length === 0) return null;

  const scheduleClose = () => {
    if (pinned) return;
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setOpen(false);
    }, TOOLBAR_MORE_MENU_HOVER_CLOSE_DELAY_MS);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={busy}
        title={tooltip}
        aria-label={tooltip}
        aria-haspopup="menu"
        aria-expanded={open}
        onPointerEnter={(e) => {
          if (e.pointerType !== "mouse" || busy) return;
          if (closeTimerRef.current !== null) {
            window.clearTimeout(closeTimerRef.current);
            closeTimerRef.current = null;
          }
          if (open) return;
          openTimerRef.current = window.setTimeout(() => {
            openTimerRef.current = null;
            onBeforeOpen?.();
            setOpen(true);
            setPinned(false);
          }, TOOLBAR_MORE_MENU_HOVER_OPEN_DELAY_MS);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType !== "mouse") return;
          if (openTimerRef.current !== null) {
            window.clearTimeout(openTimerRef.current);
            openTimerRef.current = null;
          }
          if (open) scheduleClose();
        }}
        onClick={(e) => {
          e.stopPropagation();
          clearTimers();
          if (open && pinned) {
            closeMenu();
          } else {
            onBeforeOpen?.();
            setOpen(true);
            setPinned(true);
          }
        }}
        className="inline-flex shrink-0 items-center gap-1 rounded-[10px] px-2.5 py-1.5 text-[13px] font-medium whitespace-nowrap transition-colors hover:bg-[var(--qh-control)] hover:text-[var(--qh-text)] disabled:opacity-50"
        style={{
          backgroundColor: open ? "var(--qh-control)" : undefined,
          color: open ? "var(--qh-text)" : "var(--qh-muted)",
        }}
      >
        {busy ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Download className="h-3.5 w-3.5" />
        )}
        {!compact ? <span>{label}</span> : null}
        <ChevronDown className="h-3 w-3 opacity-70" />
      </button>

      {open && placement && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={menuRef}
              data-canvas-theme={canvasTheme}
              role="menu"
              onPointerDown={(e) => e.stopPropagation()}
              onPointerEnter={() => {
                if (closeTimerRef.current !== null) {
                  window.clearTimeout(closeTimerRef.current);
                  closeTimerRef.current = null;
                }
              }}
              onPointerLeave={(e) => {
                if (e.pointerType === "mouse") scheduleClose();
              }}
              style={{
                left: `${placement.left}px`,
                top: `${placement.top}px`,
                maxHeight: `${placement.maxHeight}px`,
                backgroundColor: "var(--qh-surface)",
                borderColor: "var(--qh-line)",
                color: "var(--qh-text)",
                boxShadow: "var(--qh-elevation-floating)",
              }}
              className="fixed z-[140] w-[212px] overflow-y-auto rounded-[14px] border p-1.5 text-[12.5px] backdrop-blur-xl select-none"
            >
              {options.map((opt, idx) => (
                <React.Fragment key={opt.id}>
                  {opt.dividerBefore && idx > 0 ? (
                    <div
                      role="separator"
                      className="my-1 h-px"
                      style={{ backgroundColor: "var(--qh-line)" }}
                    />
                  ) : null}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={opt.disabled}
                    title={opt.description}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (opt.disabled) return;
                      closeMenu();
                      opt.onSelect();
                    }}
                    className="flex w-full items-center gap-2 rounded-[9px] px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--qh-raised)] disabled:opacity-45"
                    style={{ color: "var(--qh-text)" }}
                  >
                    <Download
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: "var(--qh-muted)" }}
                    />
                    <span className="truncate font-medium">{opt.label}</span>
                  </button>
                </React.Fragment>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
});
