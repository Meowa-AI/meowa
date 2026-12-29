// L1 左侧 52px 极简纯图标单色领域创作轨（1:1 对齐 nano-banana-webapp Quiet Horizon CanvasLeftFeatureRail）
// 核心交互特性：
// 1. 顶部 🔍 搜索/全部功能指南 + 分割线 + 7 领域纯图标槽位（带极细右侧 ▸ 三角与激活态左竖线）+ 矮屏溢出折叠 + 分割线 + 底部 ⬆ 上传；
// 2. 挂载防误触发守卫（350ms / 位移解锁）+ 悬停意图延迟 + 对角线 menu-aim + 卡片间隐形指针桥；
// 3. Portal 级三段式分离卡片（L2 分组菜单 + L3 级联子菜单 + 离线矢量主题自适应预览舞台），并随图层面板展开平滑右移避让。
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, MoreHorizontal, Search } from "lucide-react";
import {
  CANVAS_LEFT_RAIL_SLOTS,
  getCanvasFeaturePreviewUrlCandidates,
  resolveFeaturePreviewMedia,
  type CanvasCreationModeId,
  type CanvasFeatureAction,
  type CanvasFeaturePreviewKind,
  type CanvasRailMenuItem,
  type CanvasRailSlot,
  type CanvasRailSlotId,
  type CanvasRailSubItem,
} from "../core/canvasFeatureCatalog.js";
import {
  computeAdaptiveRailFlyoutFrame,
  computeAnchoredSubmenuOffsetPx,
  computeVisibleRailSlotCount,
  createRailMountPointerGuard,
  isMovingTowardFlyout,
  RAIL_CLOSE_DELAY_MS,
  RAIL_MENU_AIM_GRACE_MS,
  RAIL_OPEN_DELAY_MS,
  recordRailMountPointerMove,
} from "../core/canvasHoverIntent.js";
import type { CanvasThemeId } from "../core/canvasShortcuts.js";
import type { MenuAimPoint, MenuAimRect } from "../core/canvasToolbarPriority.js";
import { CanvasFeatureIcon } from "./CanvasFeatureIcons.js";

export interface CanvasLeftFeatureRailProps {
  readonly locale: "zh-CN" | "en";
  readonly canvasTheme: CanvasThemeId;
  readonly activeMode?: CanvasCreationModeId;
  readonly isInteracting?: boolean;
  readonly canUpload?: boolean;
  /** 当左侧图层面板展开时同步右移避让（px） */
  readonly leftOffsetPx?: number;
  /** 可选本地守护进程媒体代理地址构造器（优先走本地 CAS 缓存） */
  readonly resolveCloudMediaUrl?: (url: string) => string;
  readonly onOpenAllFeatures: () => void;
  readonly onSelectAction: (action: CanvasFeatureAction) => void;
}

type TooltipState = {
  readonly label: string;
  readonly left: number;
  readonly top: number;
};

export const CanvasLeftFeatureRail = React.memo(function CanvasLeftFeatureRail(
  props: CanvasLeftFeatureRailProps,
): React.ReactElement {
  const {
    locale,
    canvasTheme,
    activeMode,
    isInteracting = false,
    canUpload = true,
    leftOffsetPx = 0,
    resolveCloudMediaUrl,
    onOpenAllFeatures,
    onSelectAction,
  } = props;
  const isZh = locale === "zh-CN";

  const [viewportSize, setViewportSize] = useState(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 1440,
    height: typeof window !== "undefined" ? window.innerHeight : 900,
  }));
  const [openSlotId, setOpenSlotId] = useState<CanvasRailSlotId | null>(null);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [hoveredItemId, setHoveredItemId] = useState<string | null>(null);
  const [hoveredSubItemId, setHoveredSubItemId] = useState<string | null>(null);
  const [submenuOffsetPx, setSubmenuOffsetPx] = useState(0);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const [flyoutCoords, setFlyoutCoords] = useState<{
    readonly left: number;
    readonly top: number;
    readonly maxHeight: number;
  } | null>(null);
  const [overflowCoords, setOverflowCoords] = useState<{
    readonly left: number;
    readonly top: number;
  } | null>(null);

  const railRef = useRef<HTMLElement | null>(null);
  const slotBtnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const flyoutRef = useRef<HTMLDivElement | null>(null);
  const submenuRef = useRef<HTMLDivElement | null>(null);
  const overflowRef = useRef<HTMLDivElement | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const aimTimerRef = useRef<number | null>(null);
  const lastPointerRef = useRef<MenuAimPoint | null>(null);
  const mountGuardRef = useRef(createRailMountPointerGuard());

  useEffect(() => {
    const onResize = () => {
      setViewportSize({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const domainSlots = useMemo(
    () => CANVAS_LEFT_RAIL_SLOTS.filter((s) => s.id !== "upload"),
    [],
  );
  const uploadSlot = useMemo(
    () => CANVAS_LEFT_RAIL_SLOTS.find((s) => s.id === "upload") ?? null,
    [],
  );

  const visibleCount = useMemo(
    () => computeVisibleRailSlotCount(viewportSize.height, domainSlots.length),
    [domainSlots.length, viewportSize.height],
  );
  const visibleDomainSlots = useMemo(
    () => domainSlots.slice(0, visibleCount),
    [domainSlots, visibleCount],
  );
  const collapsedDomainSlots = useMemo(
    () => domainSlots.slice(visibleCount),
    [domainSlots, visibleCount],
  );

  const clearTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (aimTimerRef.current !== null) {
      window.clearTimeout(aimTimerRef.current);
      aimTimerRef.current = null;
    }
  }, []);

  const closeAll = useCallback(() => {
    clearTimers();
    setOpenSlotId(null);
    setOverflowOpen(false);
    setPinned(false);
    setHoveredItemId(null);
    setHoveredSubItemId(null);
    setTooltip(null);
  }, [clearTimers]);

  // 画布拖拽/缩放/框选期间立即收起浮层，杜绝遮挡
  useEffect(() => {
    if (isInteracting && (openSlotId || overflowOpen)) {
      closeAll();
    }
  }, [closeAll, isInteracting, openSlotId, overflowOpen]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  // 点击面板外部或按 Esc 关闭浮层
  useEffect(() => {
    if (!openSlotId && !overflowOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        railRef.current?.contains(target) ||
        flyoutRef.current?.contains(target) ||
        overflowRef.current?.contains(target)
      ) {
        return;
      }
      closeAll();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeAll();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [closeAll, openSlotId, overflowOpen]);

  const openSlot: CanvasRailSlot | null = useMemo(
    () => CANVAS_LEFT_RAIL_SLOTS.find((s) => s.id === openSlotId) ?? null,
    [openSlotId],
  );

  const hoveredItem: CanvasRailMenuItem | null = useMemo(() => {
    if (!openSlot?.groups?.length) return null;
    for (const grp of openSlot.groups) {
      for (const item of grp.items) {
        if (item.id === hoveredItemId) return item;
      }
    }
    return openSlot.groups[0]?.items[0] ?? null;
  }, [hoveredItemId, openSlot]);

  const hoveredSubItem: CanvasRailSubItem | null = useMemo(() => {
    if (!hoveredItem?.children?.length) return null;
    return hoveredItem.children.find((sub) => sub.id === hoveredSubItemId) ?? null;
  }, [hoveredItem, hoveredSubItemId]);

  const previewTarget = hoveredSubItem ?? hoveredItem;

  const computeSlotFrame = useCallback(
    (slotId: CanvasRailSlotId, fromOverflow = false) => {
      const slot = CANVAS_LEFT_RAIL_SLOTS.find((s) => s.id === slotId);
      const railRect = railRef.current?.getBoundingClientRect();
      const btn = slotBtnRefs.current.get(slotId) ?? slotBtnRefs.current.get("overflow");
      if (!slot || !railRect) return null;
      const anchorRect = btn?.getBoundingClientRect() ?? railRect;
      const itemCount = (slot.groups ?? []).reduce((acc, g) => acc + g.items.length, 0);
      const estHeight = 52 + (slot.groups?.length ?? 1) * 22 + itemCount * 32;
      const frame = computeAdaptiveRailFlyoutFrame({
        viewportHeight: window.innerHeight,
        estimatedHeight: estHeight,
        anchorCenterY: anchorRect.top + anchorRect.height / 2,
      });
      const baseLeft = fromOverflow && overflowRef.current
        ? overflowRef.current.getBoundingClientRect().right + 8
        : railRect.right + 10;
      return {
        left: Math.round(baseLeft),
        top: frame.top,
        maxHeight: frame.maxHeight,
      };
    },
    [],
  );

  const openForSlot = useCallback(
    (slotId: CanvasRailSlotId, pin: boolean, fromOverflow = false) => {
      clearTimers();
      setTooltip(null);
      if (!fromOverflow) setOverflowOpen(false);
      const coords = computeSlotFrame(slotId, fromOverflow);
      if (coords) setFlyoutCoords(coords);
      setOpenSlotId(slotId);
      setPinned(pin);
      const slot = CANVAS_LEFT_RAIL_SLOTS.find((s) => s.id === slotId);
      const firstItem = slot?.groups?.[0]?.items[0] ?? null;
      setHoveredItemId(firstItem?.id ?? null);
      setHoveredSubItemId(null);
      setSubmenuOffsetPx(0);
    },
    [clearTimers, computeSlotFrame],
  );

  const scheduleHoverClose = useCallback(
    (clientX?: number, clientY?: number) => {
      if (pinned) return;
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
      const flyRect = flyoutRef.current?.getBoundingClientRect();
      const aimRect: MenuAimRect | null = flyRect
        ? {
            left: flyRect.left,
            top: flyRect.top,
            right: flyRect.right,
            bottom: flyRect.bottom,
          }
        : null;
      const movingToFlyout =
        typeof clientX === "number" && typeof clientY === "number"
          ? isMovingTowardFlyout({ x: clientX, y: clientY }, lastPointerRef.current, aimRect)
          : false;
      closeTimerRef.current = window.setTimeout(
        () => {
          closeTimerRef.current = null;
          setOpenSlotId(null);
          setOverflowOpen(false);
          setHoveredItemId(null);
          setHoveredSubItemId(null);
        },
        movingToFlyout ? RAIL_CLOSE_DELAY_MS + 140 : RAIL_CLOSE_DELAY_MS,
      );
    },
    [pinned],
  );

  const showSimpleTooltip = useCallback((el: HTMLElement | null, label: string) => {
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setTooltip({
      label,
      left: Math.round(rect.right + 10),
      top: Math.round(rect.top + rect.height / 2),
    });
  }, []);

  const hasSubmenu = Boolean(hoveredItem?.children?.length);
  const showPreview = Boolean(previewTarget) && viewportSize.width >= 960;

  return (
    <>
      {/* Quiet Horizon 52px 极简单色纯图标左侧轨 */}
      <div
        className="pointer-events-none absolute top-[64px] bottom-[64px] left-[14px] z-20 flex w-[52px] items-center justify-center transition-transform duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{
          transform: leftOffsetPx > 0 ? `translateX(${leftOffsetPx}px)` : undefined,
        }}
      >
        <nav
          ref={railRef}
          aria-label={isZh ? "创作领域功能栏" : "Canvas Creation Rail"}
          onPointerDown={(e) => e.stopPropagation()}
          onPointerMove={(e) => {
            lastPointerRef.current = { x: e.clientX, y: e.clientY };
            recordRailMountPointerMove(mountGuardRef.current, { x: e.clientX, y: e.clientY });
          }}
          onPointerEnter={() => {
            if (closeTimerRef.current !== null) {
              window.clearTimeout(closeTimerRef.current);
              closeTimerRef.current = null;
            }
          }}
          onPointerLeave={(e) => {
            setTooltip(null);
            scheduleHoverClose(e.clientX, e.clientY);
          }}
          className="pointer-events-auto flex w-[52px] flex-col items-center gap-[2px] rounded-[14px] border p-[6px] select-none"
          style={{
            backgroundColor: "var(--qh-surface)",
            borderColor: "var(--qh-line)",
            boxShadow: "var(--qh-elevation-bar)",
            color: "var(--qh-text)",
          }}
        >
          {/* 顶部 🔍 搜索与全部功能指南入口 */}
          <button
            ref={(el) => {
              if (el) slotBtnRefs.current.set("search", el);
              else slotBtnRefs.current.delete("search");
            }}
            type="button"
            aria-label={isZh ? "搜索与全部功能" : "Search & All Features"}
            onPointerEnter={(e) => {
              if (!openSlotId && !overflowOpen) {
                showSimpleTooltip(
                  e.currentTarget,
                  isZh ? "全部功能 (Ctrl+K)" : "All Features (Ctrl+K)",
                );
              }
            }}
            onPointerLeave={() => setTooltip(null)}
            onClick={() => {
              mountGuardRef.current.unlocked = true;
              closeAll();
              onOpenAllFeatures();
            }}
            className="relative inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[10px] border border-transparent transition-colors hover:bg-[var(--qh-raised)] hover:text-[var(--qh-text)]"
            style={{ color: "var(--qh-muted)" }}
          >
            <Search size={18} strokeWidth={1.65} aria-hidden="true" />
          </button>

          <div
            role="separator"
            className="my-1 h-px w-6 shrink-0"
            style={{ backgroundColor: "var(--qh-line)" }}
          />

          {/* 7 领域纯图标槽位 */}
          {visibleDomainSlots.map((slot) => {
            const isOpen = openSlotId === slot.id;
            const isMatched = Boolean(activeMode && slot.matchedModes?.includes(activeMode));
            const label = isZh ? slot.labelZh : slot.labelEn;

            return (
              <button
                key={slot.id}
                ref={(el) => {
                  if (el) slotBtnRefs.current.set(slot.id, el);
                  else slotBtnRefs.current.delete(slot.id);
                }}
                type="button"
                aria-label={label}
                aria-haspopup="menu"
                aria-expanded={isOpen}
                onPointerEnter={(e) => {
                  setTooltip(null);
                  if (isInteracting) return;
                  if (
                    !mountGuardRef.current.unlocked &&
                    !recordRailMountPointerMove(mountGuardRef.current, {
                      x: e.clientX,
                      y: e.clientY,
                    })
                  ) {
                    return;
                  }
                  if (closeTimerRef.current !== null) {
                    window.clearTimeout(closeTimerRef.current);
                    closeTimerRef.current = null;
                  }
                  if (openSlotId === slot.id) return;
                  if (openTimerRef.current !== null) window.clearTimeout(openTimerRef.current);
                  openTimerRef.current = window.setTimeout(
                    () => openForSlot(slot.id, false),
                    openSlotId ? 35 : RAIL_OPEN_DELAY_MS,
                  );
                }}
                onClick={() => {
                  mountGuardRef.current.unlocked = true;
                  if (isOpen && pinned) {
                    closeAll();
                  } else {
                    openForSlot(slot.id, true);
                  }
                }}
                className="group relative inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[10px] border transition-colors hover:bg-[var(--qh-raised)] hover:text-[var(--qh-text)]"
                style={{
                  backgroundColor: isOpen
                    ? "var(--qh-control)"
                    : isMatched
                      ? "var(--qh-raised)"
                      : "transparent",
                  borderColor: isOpen ? "var(--qh-line-strong)" : "transparent",
                  color: isOpen || isMatched ? "var(--qh-text)" : "var(--qh-muted)",
                }}
              >
                {/* 激活模式左侧细竖线指示条 */}
                {isMatched && !isOpen ? (
                  <span
                    aria-hidden="true"
                    className="absolute top-1/2 -left-[3px] h-[14px] w-[2.5px] -translate-y-1/2 rounded-full"
                    style={{ backgroundColor: "var(--qh-primary-bg)" }}
                  />
                ) : null}

                <CanvasFeatureIcon icon={slot.icon} size={18} />

                {/* 极细右侧可展开三角指示 */}
                <svg
                  width="4"
                  height="6"
                  viewBox="0 0 4 6"
                  fill="none"
                  aria-hidden="true"
                  className={`pointer-events-none absolute top-1/2 right-[3px] -translate-y-1/2 transition-opacity ${
                    isOpen ? "opacity-85" : "opacity-35 group-hover:opacity-85"
                  }`}
                >
                  <path d="M0.5 0.5L3.5 3L0.5 5.5V0.5Z" fill="currentColor" />
                </svg>
              </button>
            );
          })}

          {/* 矮屏溢出折叠槽位 */}
          {collapsedDomainSlots.length > 0 ? (
            <button
              ref={(el) => {
                if (el) slotBtnRefs.current.set("overflow", el);
                else slotBtnRefs.current.delete("overflow");
              }}
              type="button"
              aria-label={isZh ? "更多领域" : "More Domains"}
              aria-haspopup="menu"
              aria-expanded={overflowOpen}
              onClick={(e) => {
                mountGuardRef.current.unlocked = true;
                const rect = e.currentTarget.getBoundingClientRect();
                setOverflowCoords({
                  left: Math.round(rect.right + 10),
                  top: Math.max(16, Math.round(rect.top - 40)),
                });
                setOverflowOpen((v) => !v);
                setOpenSlotId(null);
                setPinned(true);
              }}
              className="group relative inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[10px] border transition-colors hover:bg-[var(--qh-raised)] hover:text-[var(--qh-text)]"
              style={{
                backgroundColor: overflowOpen ? "var(--qh-control)" : "transparent",
                borderColor: overflowOpen ? "var(--qh-line-strong)" : "transparent",
                color: overflowOpen ? "var(--qh-text)" : "var(--qh-muted)",
              }}
            >
              <MoreHorizontal size={18} strokeWidth={1.65} aria-hidden="true" />
            </button>
          ) : null}

          {/* 底部直接上传槽位 */}
          {uploadSlot && canUpload ? (
            <>
              <div
                role="separator"
                className="my-1 h-px w-6 shrink-0"
                style={{ backgroundColor: "var(--qh-line)" }}
              />
              <button
                ref={(el) => {
                  if (el) slotBtnRefs.current.set("upload", el);
                  else slotBtnRefs.current.delete("upload");
                }}
                type="button"
                aria-label={isZh ? "上传素材" : "Upload Asset"}
                onPointerEnter={(e) => {
                  if (!openSlotId && !overflowOpen) {
                    showSimpleTooltip(e.currentTarget, isZh ? "上传素材" : "Upload Asset");
                  }
                }}
                onPointerLeave={() => setTooltip(null)}
                onClick={() => {
                  closeAll();
                  if (uploadSlot.directAction) onSelectAction(uploadSlot.directAction);
                }}
                className="inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[10px] border border-transparent transition-colors hover:bg-[var(--qh-raised)] hover:text-[var(--qh-text)]"
                style={{ color: "var(--qh-muted)" }}
              >
                <CanvasFeatureIcon icon="upload" size={18} />
              </button>
            </>
          ) : null}
        </nav>
      </div>

      {/* Portal 渲染单行 Tooltip + 溢出菜单 + L2/L3/预览三段式分离卡片 */}
      {typeof document !== "undefined" && (tooltip || overflowOpen || (openSlot && flyoutCoords))
        ? createPortal(
            <div data-canvas-theme={canvasTheme}>
              {tooltip ? (
                <div
                  role="tooltip"
                  className="pointer-events-none fixed z-[145] -translate-y-1/2 rounded-[9px] border px-2.5 py-1.5 text-[12px] font-medium whitespace-nowrap backdrop-blur-lg"
                  style={{
                    left: `${tooltip.left}px`,
                    top: `${tooltip.top}px`,
                    backgroundColor: "var(--qh-surface)",
                    borderColor: "var(--qh-line)",
                    color: "var(--qh-text)",
                    boxShadow: "var(--qh-elevation-floating)",
                  }}
                >
                  {tooltip.label}
                </div>
              ) : null}

              {overflowOpen && collapsedDomainSlots.length > 0 && overflowCoords ? (
                <div
                  ref={overflowRef}
                  role="menu"
                  onPointerDown={(e) => e.stopPropagation()}
                  onPointerEnter={() => {
                    if (closeTimerRef.current !== null) {
                      window.clearTimeout(closeTimerRef.current);
                      closeTimerRef.current = null;
                    }
                  }}
                  onPointerLeave={(e) => scheduleHoverClose(e.clientX, e.clientY)}
                  className="fixed z-[140] flex w-[184px] flex-col gap-0.5 rounded-[14px] border p-2"
                  style={{
                    left: `${overflowCoords.left}px`,
                    top: `${overflowCoords.top}px`,
                    backgroundColor: "var(--qh-surface)",
                    borderColor: "var(--qh-line)",
                    color: "var(--qh-text)",
                    boxShadow: "var(--qh-elevation-floating)",
                  }}
                >
                  {collapsedDomainSlots.map((slot) => (
                    <button
                      key={slot.id}
                      type="button"
                      role="menuitem"
                      onPointerEnter={() => openForSlot(slot.id, pinned, true)}
                      onClick={() => openForSlot(slot.id, true, true)}
                      className="flex w-full items-center justify-between gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[13px] transition-colors hover:bg-[var(--qh-raised)]"
                      style={{
                        backgroundColor:
                          openSlotId === slot.id ? "var(--qh-control)" : undefined,
                      }}
                    >
                      <span className="flex items-center gap-2">
                        <span style={{ color: "var(--qh-muted)" }}>
                          <CanvasFeatureIcon icon={slot.icon} size={15} />
                        </span>
                        <span>{isZh ? slot.labelZh : slot.labelEn}</span>
                      </span>
                      <ChevronRight size={13} style={{ color: "var(--qh-subtle)" }} />
                    </button>
                  ))}
                </div>
              ) : null}

              {openSlot?.groups && flyoutCoords ? (
                <div
                  ref={flyoutRef}
                  onPointerDown={(e) => e.stopPropagation()}
                  onPointerMove={(e) => {
                    lastPointerRef.current = { x: e.clientX, y: e.clientY };
                  }}
                  onPointerEnter={() => {
                    if (closeTimerRef.current !== null) {
                      window.clearTimeout(closeTimerRef.current);
                      closeTimerRef.current = null;
                    }
                  }}
                  onPointerLeave={(e) => scheduleHoverClose(e.clientX, e.clientY)}
                  className="pointer-events-none fixed z-[140] inline-flex items-start gap-2 select-none"
                  style={{
                    left: `${Math.min(
                      flyoutCoords.left,
                      Math.max(
                        12,
                        viewportSize.width -
                          16 -
                          224 -
                          (hasSubmenu ? 212 : 0) -
                          (showPreview ? 264 : 0),
                      ),
                    )}px`,
                    top: `${flyoutCoords.top}px`,
                  }}
                >
                  {/* 卡片 1：L2 分组主菜单（224px） */}
                  <div
                    className={`qh-rail-card-wrap is-primary${hasSubmenu || showPreview ? " has-right-neighbor" : ""}`}
                  >
                    <div
                      role="menu"
                      aria-label={isZh ? openSlot.labelZh : openSlot.labelEn}
                      className="flex w-[224px] flex-col overflow-hidden rounded-[14px] border"
                      style={{
                        maxHeight: `${flyoutCoords.maxHeight}px`,
                        backgroundColor: "var(--qh-surface)",
                        borderColor: "var(--qh-line)",
                        color: "var(--qh-text)",
                        boxShadow: "var(--qh-elevation-bar)",
                      }}
                    >
                      <div
                        className="shrink-0 border-b px-4 py-2 text-[14px] font-semibold"
                        style={{ borderColor: "var(--qh-line)" }}
                      >
                        {isZh ? openSlot.labelZh : openSlot.labelEn}
                      </div>

                      <div className="flex-1 space-y-1.5 overflow-y-auto p-1.5">
                        {openSlot.groups.map((grp, grpIdx) => (
                          <div
                            key={grp.id}
                            className={grpIdx > 0 ? "border-t pt-1.5" : undefined}
                            style={grpIdx > 0 ? { borderColor: "var(--qh-line)" } : undefined}
                          >
                            <div
                              className="px-2.5 py-0.5 text-[11px] font-semibold"
                              style={{ color: "var(--qh-muted)" }}
                            >
                              {isZh ? grp.titleZh : grp.titleEn}
                            </div>
                            {grp.items.map((item) => {
                              const isActive = hoveredItem?.id === item.id;
                              const badge = isZh ? item.badgeZh : item.badgeEn;
                              const hasChildren = Boolean(item.children?.length);
                              return (
                                <button
                                  key={item.id}
                                  type="button"
                                  role="menuitem"
                                  aria-haspopup={hasChildren ? "menu" : undefined}
                                  aria-expanded={hasChildren ? isActive : undefined}
                                  onPointerEnter={(e) => {
                                    const rowRect = e.currentTarget.getBoundingClientRect();
                                    const switchTo = () => {
                                      setHoveredItemId(item.id);
                                      setHoveredSubItemId(null);
                                      if (hasChildren) {
                                        const subH = 38 + (item.children?.length ?? 2) * 32;
                                        setSubmenuOffsetPx(
                                          computeAnchoredSubmenuOffsetPx({
                                            rowTop: rowRect.top,
                                            flyoutTop: flyoutCoords.top,
                                            submenuHeight: subH,
                                            viewportHeight: window.innerHeight,
                                          }),
                                        );
                                      } else {
                                        setSubmenuOffsetPx(0);
                                      }
                                    };
                                    // 若当前展开着 L3 子菜单且鼠标正斜向移动过去，施加 menu-aim 延迟保护
                                    const subRect = submenuRef.current?.getBoundingClientRect();
                                    if (
                                      hasSubmenu &&
                                      hoveredItem?.id !== item.id &&
                                      subRect &&
                                      isMovingTowardFlyout(
                                        { x: e.clientX, y: e.clientY },
                                        lastPointerRef.current,
                                        {
                                          left: subRect.left,
                                          top: subRect.top,
                                          right: subRect.right,
                                          bottom: subRect.bottom,
                                        },
                                      )
                                    ) {
                                      if (aimTimerRef.current !== null) {
                                        window.clearTimeout(aimTimerRef.current);
                                      }
                                      aimTimerRef.current = window.setTimeout(
                                        switchTo,
                                        RAIL_MENU_AIM_GRACE_MS,
                                      );
                                      return;
                                    }
                                    if (aimTimerRef.current !== null) {
                                      window.clearTimeout(aimTimerRef.current);
                                      aimTimerRef.current = null;
                                    }
                                    switchTo();
                                  }}
                                  onClick={() => {
                                    if (item.action) {
                                      closeAll();
                                      onSelectAction(item.action);
                                    } else if (hasChildren) {
                                      setHoveredItemId(item.id);
                                      setPinned(true);
                                    }
                                  }}
                                  className="flex min-h-[30px] w-full items-center gap-2 rounded-[8px] px-2.5 py-1 text-left text-[13px] transition-colors"
                                  style={{
                                    backgroundColor: isActive ? "var(--qh-raised)" : "transparent",
                                    color: "var(--qh-text)",
                                  }}
                                >
                                  <span
                                    className="shrink-0"
                                    style={{
                                      color: isActive ? "var(--qh-text)" : "var(--qh-muted)",
                                    }}
                                  >
                                    <CanvasFeatureIcon icon={item.icon} size={15} />
                                  </span>
                                  <span className="min-w-0 flex-1 truncate">
                                    {isZh ? item.labelZh : item.labelEn}
                                  </span>
                                  {badge ? (
                                    <span
                                      className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                                      style={{
                                        backgroundColor: "var(--qh-control)",
                                        color: "var(--qh-muted)",
                                      }}
                                    >
                                      {badge}
                                    </span>
                                  ) : null}
                                  {hasChildren ? (
                                    <ChevronRight
                                      size={13}
                                      className="shrink-0"
                                      style={{ color: "var(--qh-subtle)" }}
                                    />
                                  ) : null}
                                </button>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* 卡片 2：L3 级联子菜单（204px，对齐触发行） */}
                  {hasSubmenu && hoveredItem?.children ? (
                    <div
                      className={`qh-rail-card-wrap is-submenu${showPreview ? " has-right-neighbor" : ""}`}
                      style={{ marginTop: `${submenuOffsetPx}px` }}
                    >
                      <div
                        ref={submenuRef}
                        role="menu"
                        className="flex w-[204px] flex-col gap-0.5 rounded-[14px] border p-2"
                        style={{
                          maxHeight: `${flyoutCoords.maxHeight}px`,
                          backgroundColor: "var(--qh-surface)",
                          borderColor: "var(--qh-line)",
                          color: "var(--qh-text)",
                          boxShadow: "var(--qh-elevation-bar)",
                        }}
                      >
                        <div
                          className="px-2 py-1 text-[11px] font-semibold"
                          style={{ color: "var(--qh-muted)" }}
                        >
                          {isZh ? hoveredItem.labelZh : hoveredItem.labelEn}
                        </div>
                        {hoveredItem.children.map((sub) => {
                          const subActive = hoveredSubItem?.id === sub.id;
                          const badge = isZh ? sub.badgeZh : sub.badgeEn;
                          return (
                            <button
                              key={sub.id}
                              type="button"
                              role="menuitem"
                              onPointerEnter={() => setHoveredSubItemId(sub.id)}
                              onClick={() => {
                                closeAll();
                                onSelectAction(sub.action);
                              }}
                              className="flex min-h-[30px] w-full items-center gap-2 rounded-[8px] px-2.5 py-1 text-left text-[12.5px] transition-colors"
                              style={{
                                backgroundColor: subActive ? "var(--qh-raised)" : "transparent",
                                color: "var(--qh-text)",
                              }}
                            >
                              <span
                                className="shrink-0"
                                style={{
                                  color: subActive ? "var(--qh-text)" : "var(--qh-muted)",
                                }}
                              >
                                <CanvasFeatureIcon icon={sub.icon} size={14} />
                              </span>
                              <span className="min-w-0 flex-1 truncate">
                                {isZh ? sub.labelZh : sub.labelEn}
                              </span>
                              {badge ? (
                                <span
                                  className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                                  style={{
                                    backgroundColor: "var(--qh-control)",
                                    color: "var(--qh-muted)",
                                  }}
                                >
                                  {badge}
                                </span>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {/* 卡片 3：独立视觉预览卡（256px，离线矢量舞台自适应 3 套画布主题） */}
                  {showPreview && previewTarget ? (
                    <div
                      className="qh-rail-card-wrap"
                      style={{ marginTop: hasSubmenu ? `${submenuOffsetPx}px` : undefined }}
                    >
                      <aside
                        aria-label={isZh ? "功能效果预览" : "Feature Preview"}
                        className="flex w-[256px] flex-col overflow-hidden rounded-[14px] border"
                        style={{
                          backgroundColor: "var(--qh-surface)",
                          borderColor: "var(--qh-line)",
                          color: "var(--qh-text)",
                          boxShadow: "var(--qh-elevation-floating)",
                        }}
                      >
                        <div
                          className="relative flex aspect-[16/10] w-full items-center justify-center overflow-hidden border-b"
                          style={{
                            backgroundColor: "var(--qh-stage-bg)",
                            borderColor: "var(--qh-line)",
                          }}
                        >
                          <CanvasFeaturePreviewStage
                            itemId={previewTarget.id}
                            kind={previewTarget.previewKind ?? "pixel-sprite"}
                            icon={previewTarget.icon}
                            resolveCloudMediaUrl={resolveCloudMediaUrl}
                          />
                        </div>
                        <div className="flex flex-col gap-1 px-3.5 py-3">
                          <div className="flex items-center justify-between gap-2 text-[13.5px] font-semibold">
                            <span className="truncate">
                              {isZh ? previewTarget.labelZh : previewTarget.labelEn}
                            </span>
                            {previewTarget.badgeZh ? (
                              <span
                                className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                                style={{
                                  backgroundColor: "var(--qh-control)",
                                  color: "var(--qh-muted)",
                                }}
                              >
                                {isZh ? previewTarget.badgeZh : previewTarget.badgeEn}
                              </span>
                            ) : null}
                          </div>
                          <p
                            className="line-clamp-2 text-[12px] leading-[1.48]"
                            style={{ color: "var(--qh-muted)" }}
                          >
                            {isZh ? previewTarget.descZh : previewTarget.descEn}
                          </p>
                        </div>
                      </aside>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </>
  );
});

/** 本地 CAS 代理 + 双源公共 CDN 自动切换图片组件（全部源不可达时通知外层平滑回落到离线矢量舞台） */
function DualOriginPreviewImage(props: {
  readonly file: string;
  readonly renderingMode: "pixelated" | "smooth";
  readonly fit: "contain" | "cover";
  readonly resolveCloudMediaUrl?: (url: string) => string;
  readonly onAllFailed: () => void;
}): React.ReactElement | null {
  const { file, renderingMode, fit, resolveCloudMediaUrl, onAllFailed } = props;
  const urls = useMemo(
    () => getCanvasFeaturePreviewUrlCandidates(file, resolveCloudMediaUrl),
    [file, resolveCloudMediaUrl],
  );
  // 以候选列表指纹绑定重试索引，避免挂载后 useEffect 晚于同步/瞬时 onError 将 idx 误重置回 0
  const urlsKey = urls.join("\n");
  const [attemptState, setAttemptState] = useState<{
    readonly key: string;
    readonly idx: number;
  }>(() => ({ key: urlsKey, idx: 0 }));
  const idx = attemptState.key === urlsKey ? attemptState.idx : 0;

  const src = urls[idx];
  if (!src) return null;

  return (
    <img
      key={src}
      src={src}
      alt=""
      loading="eager"
      decoding="async"
      draggable={false}
      onError={() => {
        const nextIdx = idx + 1;
        if (nextIdx < urls.length) {
          setAttemptState({ key: urlsKey, idx: nextIdx });
        } else {
          onAllFailed();
        }
      }}
      className={`h-full w-full ${fit === "contain" ? "object-contain p-2" : "object-cover"}`}
      style={{
        imageRendering: renderingMode === "pixelated" ? "pixelated" : "auto",
      }}
    />
  );
}

/**
 * 网页端同源功能视觉预览舞台（供左侧领域轨悬停预览卡与「全部功能」卡片共用）：
 * - 优先通过本地 CAS 代理与双源 CDN 加载经过验证的真实游戏美术预览图（支持单图展示与 before/after 左右分屏对比）；
 * - 音频类、桌面研发节点或离线断网环境自动回落到精细矢量预览舞台。
 */
export function CanvasFeaturePreviewStage(props: {
  readonly itemId: string;
  readonly kind: CanvasFeaturePreviewKind;
  readonly icon: CanvasRailMenuItem["icon"];
  readonly resolveCloudMediaUrl?: (url: string) => string;
}): React.ReactElement {
  const { itemId, kind, icon, resolveCloudMediaUrl } = props;
  const mediaSpec = useMemo(() => resolveFeaturePreviewMedia(itemId), [itemId]);
  // 按 itemId 记录失败状态，避免切换或首帧瞬时 onError 被延迟运行的 useEffect 覆盖
  const [failedItemId, setFailedItemId] = useState<string | null>(null);
  const mediaFailed = failedItemId === itemId;

  if (mediaSpec && !mediaFailed) {
    if (mediaSpec.beforeFile) {
      return (
        <div className="grid h-full w-full grid-cols-2 gap-px overflow-hidden bg-[var(--qh-line)]">
          <div
            className="relative flex h-full w-full items-center justify-center overflow-hidden"
            style={{ backgroundColor: "var(--qh-stage-well)" }}
          >
            <DualOriginPreviewImage
              key={`${itemId}:before:${mediaSpec.beforeFile}`}
              file={mediaSpec.beforeFile}
              renderingMode={mediaSpec.renderingMode}
              fit={mediaSpec.fit ?? "cover"}
              resolveCloudMediaUrl={resolveCloudMediaUrl}
              onAllFailed={() => setFailedItemId(itemId)}
            />
          </div>
          <div
            className="relative flex h-full w-full items-center justify-center overflow-hidden"
            style={{
              backgroundImage:
                "repeating-conic-gradient(var(--qh-stage-well) 0% 25%, var(--qh-stage-bg) 0% 50%)",
              backgroundSize: "12px 12px",
            }}
          >
            <DualOriginPreviewImage
              key={`${itemId}:after:${mediaSpec.file}`}
              file={mediaSpec.file}
              renderingMode={mediaSpec.renderingMode}
              fit={mediaSpec.fit ?? "cover"}
              resolveCloudMediaUrl={resolveCloudMediaUrl}
              onAllFailed={() => setFailedItemId(itemId)}
            />
          </div>
        </div>
      );
    }

    return (
      <div
        className="relative flex h-full w-full items-center justify-center overflow-hidden"
        style={
          mediaSpec.fit === "contain"
            ? {
                backgroundImage:
                  "radial-gradient(circle, var(--qh-line-strong) 0.9px, transparent 0.9px)",
                backgroundSize: "12px 12px",
              }
            : undefined
        }
      >
        <DualOriginPreviewImage
          key={`${itemId}:${mediaSpec.file}`}
          file={mediaSpec.file}
          renderingMode={mediaSpec.renderingMode}
          fit={mediaSpec.fit ?? "cover"}
          resolveCloudMediaUrl={resolveCloudMediaUrl}
          onAllFailed={() => setFailedItemId(itemId)}
        />
      </div>
    );
  }

  return <OfflinePreviewStage kind={kind} icon={icon} />;
}

/** 零外链纯矢量主题自适应预览舞台（对齐网页版 CanvasPreviewStage 构图语言，离线毫秒级渲染） */
function OfflinePreviewStage(props: {
  readonly kind: CanvasFeaturePreviewKind;
  readonly icon: CanvasRailMenuItem["icon"];
}): React.ReactElement {
  const { kind, icon } = props;

  if (kind === "audio-wave") {
    const bars = [26, 48, 34, 72, 90, 56, 40, 82, 64, 30, 52, 74, 36, 22];
    return (
      <div className="flex h-full w-full items-center justify-center gap-1.5 px-6">
        {bars.map((h, i) => (
          <span
            key={i}
            className="w-1.5 rounded-full"
            style={{
              height: `${Math.round(h * 0.65)}%`,
              backgroundColor: i % 3 === 1 ? "var(--qh-text)" : "var(--qh-muted)",
              opacity: i % 3 === 1 ? 0.78 : 0.36,
            }}
          />
        ))}
      </div>
    );
  }

  if (kind === "before-after") {
    return (
      <div className="relative flex h-full w-full items-center justify-center gap-3 px-4">
        <div
          className="flex h-[74%] flex-1 items-center justify-center rounded-lg border"
          style={{
            backgroundColor: "var(--qh-stage-well)",
            borderColor: "var(--qh-line)",
            color: "var(--qh-muted)",
          }}
        >
          <CanvasFeatureIcon icon={icon} size={24} />
        </div>
        <span className="text-xs font-semibold" style={{ color: "var(--qh-subtle)" }}>
          →
        </span>
        <div
          className="flex h-[74%] flex-1 items-center justify-center rounded-lg border"
          style={{
            backgroundImage:
              "repeating-conic-gradient(var(--qh-stage-well) 0% 25%, var(--qh-stage-bg) 0% 50%)",
            backgroundSize: "12px 12px",
            borderColor: "var(--qh-line-strong)",
            color: "var(--qh-text)",
          }}
        >
          <CanvasFeatureIcon icon={icon} size={26} />
        </div>
      </div>
    );
  }

  if (kind === "motion-frames") {
    return (
      <div className="flex h-full w-full flex-col justify-center gap-2.5 px-5">
        <div className="grid grid-cols-4 gap-1.5">
          {[0.38, 0.58, 0.85, 0.55].map((op, i) => (
            <div
              key={i}
              className="flex aspect-square items-center justify-center rounded-lg border"
              style={{
                backgroundColor: "var(--qh-stage-well)",
                borderColor: i === 2 ? "var(--qh-line-strong)" : "var(--qh-line)",
                color: "var(--qh-text)",
                opacity: op,
              }}
            >
              <CanvasFeatureIcon icon={icon} size={18} />
            </div>
          ))}
        </div>
        <div
          className="flex items-center gap-1.5 rounded-full px-2 py-1"
          style={{ backgroundColor: "var(--qh-stage-well)" }}
        >
          <span
            className="h-1.5 flex-1 rounded-full"
            style={{ backgroundColor: "var(--qh-line-strong)" }}
          />
          <span
            className="h-2.5 w-2.5 rounded-full"
            style={{ backgroundColor: "var(--qh-text)" }}
          />
          <span
            className="h-1.5 flex-1 rounded-full"
            style={{ backgroundColor: "var(--qh-line)" }}
          />
        </div>
      </div>
    );
  }

  if (kind === "ui-layout") {
    return (
      <div className="flex h-[78%] w-[82%] flex-col gap-2 rounded-lg border p-2.5"
        style={{
          backgroundColor: "var(--qh-stage-well)",
          borderColor: "var(--qh-line-strong)",
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="h-2.5 w-16 rounded-full" style={{ backgroundColor: "var(--qh-text)", opacity: 0.7 }} />
          <span className="h-2.5 w-8 rounded-full" style={{ backgroundColor: "var(--qh-muted)", opacity: 0.4 }} />
        </div>
        <div className="grid flex-1 grid-cols-3 gap-1.5">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="rounded border"
              style={{
                backgroundColor: "var(--qh-stage-bg)",
                borderColor: "var(--qh-line)",
              }}
            />
          ))}
        </div>
        <div className="h-3.5 w-2/3 self-center rounded-md" style={{ backgroundColor: "var(--qh-text)", opacity: 0.2 }} />
      </div>
    );
  }

  if (kind === "tilemap") {
    return (
      <div className="grid h-[76%] w-[78%] grid-cols-4 grid-rows-3 gap-1">
        {Array.from({ length: 12 }).map((_, i) => (
          <div
            key={i}
            className="rounded-[4px] border"
            style={{
              backgroundColor: i % 3 === 0 ? "var(--qh-control)" : "var(--qh-stage-well)",
              borderColor: "var(--qh-line)",
            }}
          />
        ))}
      </div>
    );
  }

  if (kind === "node-flow") {
    return (
      <div className="flex h-full w-full items-center justify-center gap-2.5 px-5">
        {[0, 1, 2].map((idx) => (
          <React.Fragment key={idx}>
            {idx > 0 ? (
              <span className="h-px w-4" style={{ backgroundColor: "var(--qh-line-strong)" }} />
            ) : null}
            <div
              className="flex h-12 w-12 items-center justify-center rounded-xl border"
              style={{
                backgroundColor: idx === 1 ? "var(--qh-surface)" : "var(--qh-stage-well)",
                borderColor: idx === 1 ? "var(--qh-line-strong)" : "var(--qh-line)",
                color: idx === 1 ? "var(--qh-text)" : "var(--qh-muted)",
              }}
            >
              <CanvasFeatureIcon icon={icon} size={idx === 1 ? 20 : 16} />
            </div>
          </React.Fragment>
        ))}
      </div>
    );
  }

  // pixel-sprite / hd-portrait 默认精细点阵展示台
  return (
    <div
      className="flex h-full w-full items-center justify-center"
      style={{
        backgroundImage: "radial-gradient(circle, var(--qh-line-strong) 1px, transparent 1px)",
        backgroundSize: "12px 12px",
      }}
    >
      <div
        className="flex h-16 w-16 items-center justify-center rounded-2xl border shadow-sm"
        style={{
          backgroundColor: "var(--qh-surface)",
          borderColor: "var(--qh-line-strong)",
          color: "var(--qh-text)",
        }}
      >
        <CanvasFeatureIcon icon={icon} size={28} />
      </div>
    </div>
  );
}
