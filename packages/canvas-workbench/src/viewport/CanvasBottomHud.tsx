// 左下角无限画布 Quiet Horizon 视口控制 HUD（1:1 对齐 nano-banana-webapp 6 键统一 36×36px 圆角玻璃条）
// 排列顺序：[图层] [画布主题] [100% 缩放菜单] [全局动画暂停/播放] [像素参考网格 G + 间距] [快捷键与改键 ?]
// 当左侧图层面板展开时，通过 leftOffsetPx 平滑右移避让。
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Grid3x3,
  HelpCircle,
  Keyboard,
  Layers,
  Leaf,
  Maximize,
  Moon,
  Pause,
  Play,
  RotateCcw,
  Sun,
  X,
} from "lucide-react";
import {
  CANVAS_SHORTCUT_ACTIONS,
  canvasBindingFromEvent,
  DEFAULT_CANVAS_BINDINGS,
  formatBindingKeys,
  getPrimaryModifierLabel,
  hasCanvasBindingConflict,
  type CanvasShortcutAction,
  type CanvasThemeId,
  type CanvasViewportPreferences,
  type CanvasWheelMode,
} from "../core/canvasShortcuts.js";

const ZOOM_PRESETS = [0.25, 0.5, 1, 1.5, 2, 4, 8] as const;

export interface CanvasBottomHudProps {
  readonly locale: "zh-CN" | "en";
  readonly zoom: number;
  readonly totalCount: number;
  readonly layersOpen: boolean;
  readonly playbackPaused: boolean;
  readonly prefs: CanvasViewportPreferences;
  /** 当左侧图层面板展开时同步右移避让（px） */
  readonly leftOffsetPx?: number;
  readonly onToggleLayers: () => void;
  readonly onZoomStep: (direction: "in" | "out") => void;
  readonly onZoomPreset: (zoom: number) => void;
  readonly onFitView: () => void;
  readonly onTogglePlayback: () => void;
  readonly onChangePrefs: (patch: Partial<CanvasViewportPreferences>) => void;
}

export const CanvasBottomHud = React.memo(function CanvasBottomHud(
  props: CanvasBottomHudProps,
): React.ReactElement {
  const {
    locale,
    zoom,
    totalCount,
    layersOpen,
    playbackPaused,
    prefs,
    leftOffsetPx = 0,
    onToggleLayers,
    onZoomStep,
    onZoomPreset,
    onFitView,
    onTogglePlayback,
    onChangePrefs,
  } = props;

  const isZh = locale === "zh-CN";
  const modKey = getPrimaryModifierLabel();
  const [openMenu, setOpenMenu] = useState<"theme" | "zoom" | "help" | null>(null);
  const [gridDraft, setGridDraft] = useState(String(prefs.gridSpacingPx));
  const [recordingAction, setRecordingAction] = useState<CanvasShortcutAction | null>(null);
  const [bindingError, setBindingError] = useState<string | null>(null);
  const [helpAnchorPos, setHelpAnchorPos] = useState<{
    readonly left: number;
    readonly bottom: number;
    readonly width: number;
  } | null>(null);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const helpBtnRef = useRef<HTMLButtonElement | null>(null);
  const helpPopoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setGridDraft(String(prefs.gridSpacingPx));
  }, [prefs.gridSpacingPx]);

  // 打开快捷键面板时计算防越界位置
  useEffect(() => {
    if (openMenu !== "help" || !helpBtnRef.current) return;
    const syncPos = () => {
      const rect = helpBtnRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(580, window.innerWidth - 24);
      const left = Math.min(
        Math.max(12, rect.left - 180),
        Math.max(12, window.innerWidth - width - 12),
      );
      const bottom = Math.max(12, window.innerHeight - rect.top + 12);
      setHelpAnchorPos({ left: Math.round(left), bottom: Math.round(bottom), width });
    };
    syncPos();
    window.addEventListener("resize", syncPos);
    return () => window.removeEventListener("resize", syncPos);
  }, [openMenu]);

  // 点击外部或按 Escape 关闭弹层
  useEffect(() => {
    if (!openMenu) {
      setRecordingAction(null);
      setBindingError(null);
      return;
    }
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (rootRef.current?.contains(target) || helpPopoverRef.current?.contains(target)) return;
      setOpenMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (recordingAction) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === "Escape") {
          setRecordingAction(null);
          setBindingError(null);
          return;
        }
        const captured = canvasBindingFromEvent(e);
        if (!captured) {
          setBindingError(
            isZh
              ? "请按字母、数字键（可组合 Shift）或 Ctrl/⌘ + / −"
              : "Press a letter/digit (optional Shift) or Ctrl/⌘ + / −",
          );
          return;
        }
        const nextBindings = { ...prefs.bindings, [recordingAction]: captured };
        if (hasCanvasBindingConflict(nextBindings)) {
          setBindingError(
            isZh ? "该快捷键与其它操作冲突，请换一个按键" : "This shortcut conflicts with another action",
          );
          return;
        }
        onChangePrefs({ bindings: nextBindings });
        setRecordingAction(null);
        setBindingError(null);
        return;
      }
      if (e.key === "Escape") setOpenMenu(null);
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [isZh, onChangePrefs, openMenu, prefs.bindings, recordingAction]);

  const commitGridSpacing = () => {
    const num = Number(gridDraft);
    if (Number.isFinite(num) && num >= 4 && num <= 4096) {
      onChangePrefs({ gridSpacingPx: Math.round(num) });
    } else {
      setGridDraft(String(prefs.gridSpacingPx));
    }
  };

  const themeOptions: ReadonlyArray<{
    readonly id: CanvasThemeId;
    readonly label: string;
    readonly swatch: string;
  }> = [
    { id: "light", label: isZh ? "浅色画布" : "Light", swatch: "#f6f6f7" },
    { id: "dark", label: isZh ? "深色画布" : "Dark", swatch: "#111113" },
    { id: "eye-care", label: isZh ? "护眼米色" : "Eye-Care", swatch: "#efeae0" },
  ];

  const rebindableLabels: Readonly<Record<CanvasShortcutAction, string>> = {
    toggle_grid: isZh ? "显示 / 隐藏网格" : "Toggle Grid",
    fit_canvas: isZh ? "适配全部元素" : "Fit All Elements",
    zoom_in: isZh ? "放大画布" : "Zoom In",
    zoom_out: isZh ? "缩小画布" : "Zoom Out",
  };

  const iconBtnStyle = (active: boolean): React.CSSProperties => ({
    backgroundColor: active ? "var(--qh-control)" : "var(--qh-surface)",
    borderColor: active ? "var(--qh-line-strong)" : "var(--qh-line)",
    color: active ? "var(--qh-text)" : "var(--qh-muted)",
    boxShadow: "var(--qh-elevation-bar)",
  });

  const baseIconBtnClass =
    "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] border backdrop-blur-md transition-colors hover:border-[var(--qh-line-strong)] hover:bg-[var(--qh-raised)] hover:text-[var(--qh-text)]";

  return (
    <>
      <div
        ref={rootRef}
        onPointerDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
        className="absolute bottom-[18px] left-[18px] z-20 flex items-center gap-2 transition-transform duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] select-none"
        style={{
          transform: leftOffsetPx > 0 ? `translateX(${leftOffsetPx}px)` : undefined,
        }}
      >
        {/* 1. 图层面板切换 */}
        <button
          type="button"
          onClick={onToggleLayers}
          aria-expanded={layersOpen}
          aria-label={isZh ? "图层面板" : "Layers Panel"}
          title={isZh ? `图层面板 (${totalCount})` : `Layers (${totalCount})`}
          className={baseIconBtnClass}
          style={iconBtnStyle(layersOpen)}
        >
          <Layers size={16} strokeWidth={1.75} />
        </button>

        {/* 2. 独立画布主题切换（浅色 / 深色 / 护眼） */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setOpenMenu((m) => (m === "theme" ? null : "theme"))}
            aria-expanded={openMenu === "theme"}
            aria-haspopup="menu"
            aria-label={isZh ? "切换画布主题" : "Canvas Theme"}
            title={isZh ? "切换画布背景主题" : "Canvas Background Theme"}
            className={baseIconBtnClass}
            style={iconBtnStyle(openMenu === "theme")}
          >
            {prefs.canvasTheme === "light" ? (
              <Sun size={16} strokeWidth={1.75} />
            ) : prefs.canvasTheme === "eye-care" ? (
              <Leaf size={16} strokeWidth={1.75} />
            ) : (
              <Moon size={16} strokeWidth={1.75} />
            )}
          </button>

          {openMenu === "theme" ? (
            <div
              role="menu"
              className="absolute bottom-[46px] left-0 grid w-[156px] gap-0.5 rounded-[12px] border p-1 text-[13px] backdrop-blur-xl"
              style={{
                backgroundColor: "var(--qh-surface)",
                borderColor: "var(--qh-line)",
                color: "var(--qh-text)",
                boxShadow: "var(--qh-elevation-floating)",
              }}
            >
              {themeOptions.map((opt) => {
                const selected = prefs.canvasTheme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    onClick={() => {
                      onChangePrefs({ canvasTheme: opt.id });
                      setOpenMenu(null);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-left font-medium transition-colors hover:bg-[var(--qh-raised)]"
                    style={{
                      backgroundColor: selected ? "var(--qh-control)" : undefined,
                      color: "var(--qh-text)",
                    }}
                  >
                    <span
                      className="h-4 w-4 shrink-0 rounded-full border"
                      style={{
                        backgroundColor: opt.swatch,
                        borderColor: "var(--qh-line-strong)",
                        boxShadow: selected
                          ? "0 0 0 2px var(--qh-control), 0 0 0 3.5px var(--qh-text)"
                          : undefined,
                      }}
                    />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        {/* 3. 缩放比例下拉按钮（100%） */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setOpenMenu((m) => (m === "zoom" ? null : "zoom"))}
            aria-expanded={openMenu === "zoom"}
            aria-haspopup="menu"
            title={isZh ? "缩放比例与全览适配" : "Zoom & Fit View"}
            className="inline-flex h-9 min-w-[58px] shrink-0 items-center justify-center rounded-[11px] border px-2.5 text-[12px] font-medium tabular-nums backdrop-blur-md transition-colors hover:border-[var(--qh-line-strong)] hover:bg-[var(--qh-raised)]"
            style={{
              backgroundColor: openMenu === "zoom" ? "var(--qh-control)" : "var(--qh-surface)",
              borderColor: openMenu === "zoom" ? "var(--qh-line-strong)" : "var(--qh-line)",
              color: "var(--qh-text)",
              boxShadow: "var(--qh-elevation-bar)",
            }}
          >
            {Math.round(zoom * 100)}%
          </button>

          {openMenu === "zoom" ? (
            <div
              role="menu"
              className="absolute bottom-[46px] left-0 w-[212px] rounded-[12px] border p-1.5 text-[13px] backdrop-blur-xl"
              style={{
                backgroundColor: "var(--qh-surface)",
                borderColor: "var(--qh-line)",
                color: "var(--qh-text)",
                boxShadow: "var(--qh-elevation-floating)",
              }}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onZoomStep("in");
                  setOpenMenu(null);
                }}
                className="flex w-full items-center justify-between rounded-[8px] px-2.5 py-1.5 hover:bg-[var(--qh-raised)]"
              >
                <span>{isZh ? "放大" : "Zoom In"}</span>
                <span className="text-[11px] tabular-nums" style={{ color: "var(--qh-subtle)" }}>
                  {formatBindingKeys(prefs.bindings.zoom_in, modKey).join(" + ")}
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onZoomStep("out");
                  setOpenMenu(null);
                }}
                className="flex w-full items-center justify-between rounded-[8px] px-2.5 py-1.5 hover:bg-[var(--qh-raised)]"
              >
                <span>{isZh ? "缩小" : "Zoom Out"}</span>
                <span className="text-[11px] tabular-nums" style={{ color: "var(--qh-subtle)" }}>
                  {formatBindingKeys(prefs.bindings.zoom_out, modKey).join(" + ")}
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={totalCount === 0}
                onClick={() => {
                  onFitView();
                  setOpenMenu(null);
                }}
                className="flex w-full items-center justify-between rounded-[8px] px-2.5 py-1.5 hover:bg-[var(--qh-raised)] disabled:opacity-40"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Maximize size={13} />
                  <span>{isZh ? "显示全部元素" : "Fit All"}</span>
                </span>
                <span className="text-[11px] tabular-nums" style={{ color: "var(--qh-subtle)" }}>
                  {formatBindingKeys(prefs.bindings.fit_canvas, modKey).join(" + ")}
                </span>
              </button>
              <div className="my-1 h-px" style={{ backgroundColor: "var(--qh-line)" }} />
              {ZOOM_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onZoomPreset(preset);
                    setOpenMenu(null);
                  }}
                  className="flex w-full items-center justify-between rounded-[8px] px-2.5 py-1.5 text-left tabular-nums hover:bg-[var(--qh-raised)]"
                >
                  <span>{isZh ? `缩放至 ${preset * 100}%` : `Zoom to ${preset * 100}%`}</span>
                  {Math.abs(zoom - preset) < 0.02 ? (
                    <span className="text-[10px]" style={{ color: "var(--qh-text)" }}>
                      ●
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {/* 4. 全局动画暂停 / 播放 */}
        <button
          type="button"
          onClick={onTogglePlayback}
          aria-pressed={playbackPaused}
          title={
            playbackPaused
              ? isZh
                ? "恢复全部画布动画"
                : "Resume Canvas Animations"
              : isZh
                ? "暂停全部画布动画"
                : "Pause All Canvas Animations"
          }
          className={baseIconBtnClass}
          style={iconBtnStyle(playbackPaused)}
        >
          {playbackPaused ? (
            <Play size={15} strokeWidth={1.85} />
          ) : (
            <Pause size={15} strokeWidth={1.85} />
          )}
        </button>

        {/* 5. 像素参考网格开关 (G) + 展开后的网格间距输入胶囊 */}
        <button
          type="button"
          aria-pressed={prefs.gridVisible}
          onClick={() => onChangePrefs({ gridVisible: !prefs.gridVisible })}
          title={`${isZh ? (prefs.gridVisible ? "隐藏像素网格" : "显示像素网格") : "Toggle Pixel Grid"} (${formatBindingKeys(prefs.bindings.toggle_grid, modKey).join(" + ")})`}
          className={baseIconBtnClass}
          style={iconBtnStyle(prefs.gridVisible)}
        >
          <Grid3x3 size={16} strokeWidth={1.7} />
        </button>

        {prefs.gridVisible ? (
          <label
            className="inline-flex h-9 shrink-0 items-center gap-1 rounded-[11px] border px-2.5 text-[12px] font-medium backdrop-blur-md"
            style={{
              backgroundColor: "var(--qh-surface)",
              borderColor: "var(--qh-line)",
              color: "var(--qh-muted)",
              boxShadow: "var(--qh-elevation-bar)",
            }}
          >
            <span>{isZh ? "间距" : "Grid"}</span>
            <input
              type="number"
              min={4}
              max={4096}
              step={4}
              value={gridDraft}
              onChange={(e) => setGridDraft(e.target.value)}
              onBlur={commitGridSpacing}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              aria-label={isZh ? "网格像素间距" : "Grid spacing"}
              className="w-11 border-0 bg-transparent text-right font-mono text-[12px] font-semibold outline-none"
              style={{ color: "var(--qh-text)", boxShadow: "none" }}
            />
            <span className="font-mono text-[11px]" style={{ color: "var(--qh-subtle)" }}>
              px
            </span>
          </label>
        ) : null}

        {/* 6. 快捷键帮助与滚轮/改键设置 (?) */}
        <button
          ref={helpBtnRef}
          type="button"
          onClick={() => setOpenMenu((m) => (m === "help" ? null : "help"))}
          aria-expanded={openMenu === "help"}
          title={isZh ? "画布快捷键、滚轮偏好与自定义改键" : "Shortcuts, Wheel Mode & Rebinding"}
          className={baseIconBtnClass}
          style={iconBtnStyle(openMenu === "help")}
        >
          <HelpCircle size={16} strokeWidth={1.75} />
        </button>
      </div>

      {/* Portal 级双栏专业快捷键与改键弹窗（对齐 nano-banana-webapp CanvasShortcutHelp） */}
      {openMenu === "help" && helpAnchorPos && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={helpPopoverRef}
              data-canvas-theme={prefs.canvasTheme}
              role="dialog"
              aria-modal="false"
              aria-label={isZh ? "画布快捷键与手势设置" : "Canvas Shortcuts & Gestures"}
              onPointerDown={(e) => e.stopPropagation()}
              onWheel={(e) => e.stopPropagation()}
              className="fixed z-[130] flex max-h-[78vh] flex-col overflow-hidden rounded-[22px] border backdrop-blur-xl select-none"
              style={{
                left: `${helpAnchorPos.left}px`,
                bottom: `${helpAnchorPos.bottom}px`,
                width: `${helpAnchorPos.width}px`,
                backgroundColor: "var(--qh-surface)",
                borderColor: "var(--qh-line-strong)",
                color: "var(--qh-text)",
                boxShadow: "var(--qh-elevation-floating)",
              }}
            >
              {/* 顶部标题栏 */}
              <header
                className="flex shrink-0 items-center gap-3 border-b px-4 py-3.5"
                style={{ borderColor: "var(--qh-line)" }}
              >
                <span
                  className="inline-grid h-9 w-9 shrink-0 place-items-center rounded-[12px] border"
                  style={{
                    backgroundColor: "var(--qh-raised)",
                    borderColor: "var(--qh-line-strong)",
                    color: "var(--qh-text)",
                  }}
                >
                  <Keyboard size={18} />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="m-0 text-[15px] font-bold">
                    {isZh ? "画布快捷键与手势设置" : "Canvas Shortcuts & Controls"}
                  </h2>
                  <p className="mt-0.5 text-[11.5px]" style={{ color: "var(--qh-subtle)" }}>
                    {isZh
                      ? "支持切换滚轮默认行为，并点击下方导航按键即时改绑"
                      : "Switch default wheel behavior or click a navigation binding to rebind"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setOpenMenu(null)}
                  className="inline-grid h-8 w-8 place-items-center rounded-[10px] hover:bg-[var(--qh-raised)]"
                  style={{ color: "var(--qh-muted)" }}
                >
                  <X size={16} />
                </button>
              </header>

              {/* 滚轮默认模式切换条 */}
              <div
                className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5 text-[12px]"
                style={{ borderColor: "var(--qh-line)", backgroundColor: "var(--qh-raised)" }}
              >
                <span className="font-medium" style={{ color: "var(--qh-muted)" }}>
                  {isZh ? "鼠标滚轮 / 触控板默认行为" : "Default Wheel / Trackpad Mode"}
                </span>
                <div
                  className="inline-flex rounded-[10px] border p-0.5"
                  style={{
                    backgroundColor: "var(--qh-surface)",
                    borderColor: "var(--qh-line)",
                  }}
                >
                  {(
                    [
                      { id: "pan", label: isZh ? "滚轮平移 (默认)" : "Pan (Default)" },
                      { id: "zoom", label: isZh ? "滚轮缩放" : "Zoom" },
                    ] as ReadonlyArray<{ readonly id: CanvasWheelMode; readonly label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangePrefs({ wheelMode: opt.id })}
                      className="rounded-[8px] px-2.5 py-1 text-[11.5px] font-semibold transition-colors"
                      style={
                        prefs.wheelMode === opt.id
                          ? {
                              backgroundColor: "var(--qh-primary-bg)",
                              color: "var(--qh-primary-fg)",
                            }
                          : { color: "var(--qh-muted)" }
                      }
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 双栏快捷键分组 */}
              <div className="grid flex-1 grid-cols-1 gap-3 overflow-y-auto p-3.5 sm:grid-cols-2">
                {/* 左栏：编辑 + 选择 */}
                <div className="flex flex-col gap-3">
                  <ShortcutCard title={isZh ? "编辑与剪贴板" : "Edit & Clipboard"}>
                    <ShortcutRow label={isZh ? "撤销" : "Undo"} keys={`${modKey} + Z`} />
                    <ShortcutRow
                      label={isZh ? "重做" : "Redo"}
                      keys={`${modKey} + Shift + Z / ${modKey} + Y`}
                    />
                    <ShortcutRow label={isZh ? "复制画布元素" : "Copy Selection"} keys={`${modKey} + C`} />
                    <ShortcutRow label={isZh ? "剪切画布元素" : "Cut Selection"} keys={`${modKey} + X`} />
                    <ShortcutRow label={isZh ? "粘贴元素 / 外部图片" : "Paste / Image"} keys={`${modKey} + V`} />
                    <ShortcutRow label={isZh ? "快速副本 / 编组" : "Duplicate / Group"} keys={`${modKey} + D / G`} />
                    <ShortcutRow label={isZh ? "删除选中" : "Delete"} keys="Delete / Backspace" />
                    <ShortcutRow label={isZh ? "全部功能搜索" : "All Features"} keys={`${modKey} + K`} />
                  </ShortcutCard>

                  <ShortcutCard title={isZh ? "选择与工坊" : "Selection & Workshop"}>
                    <ShortcutRow
                      label={isZh ? "空白左键拖拽" : "Left-drag empty"}
                      keys={isZh ? "拉框多选" : "Marquee Select"}
                    />
                    <ShortcutRow
                      label={isZh ? "加选 / 减选元素" : "Toggle multi-select"}
                      keys={isZh ? "Shift + 点击" : "Shift + Click"}
                    />
                    <ShortcutRow
                      label={isZh ? "双击画布卡片" : "Double-click card"}
                      keys={isZh ? "打开对应工坊" : "Open Workshop"}
                    />
                  </ShortcutCard>
                </div>

                {/* 右栏：视口导航 + 自定义按键绑定 */}
                <div className="flex flex-col gap-3">
                  <ShortcutCard title={isZh ? "视口手势" : "Viewport Navigation"}>
                    <ShortcutRow
                      label={isZh ? "缩放画布" : "Zoom Canvas"}
                      keys={
                        prefs.wheelMode === "zoom"
                          ? isZh
                            ? "滚轮 / 捏合"
                            : "Wheel / Pinch"
                          : `${modKey} + ${isZh ? "滚轮" : "Wheel"}`
                      }
                    />
                    <ShortcutRow
                      label={isZh ? "自由平移画布" : "Pan Canvas"}
                      keys={
                        prefs.wheelMode === "pan"
                          ? isZh
                            ? "滚轮 / 空格拖拽 / 中键"
                            : "Wheel / Space / Middle"
                          : isZh
                            ? "Shift+滚轮 / 空格 / 中键"
                            : "Shift+Wheel / Space"
                      }
                    />
                    <ShortcutRow
                      label={isZh ? "水平平移" : "Horizontal Pan"}
                      keys={`Alt + ${isZh ? "滚轮" : "Wheel"}`}
                    />
                  </ShortcutCard>

                  <ShortcutCard
                    title={isZh ? "可自定义导航快捷键" : "Custom Bindings"}
                    headerAction={
                      <button
                        type="button"
                        onClick={() => {
                          setRecordingAction(null);
                          setBindingError(null);
                          onChangePrefs({ bindings: { ...DEFAULT_CANVAS_BINDINGS } });
                        }}
                        title={isZh ? "恢复默认快捷键" : "Reset defaults"}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium hover:bg-[var(--qh-control)]"
                        style={{ color: "var(--qh-muted)" }}
                      >
                        <RotateCcw size={11} />
                        <span>{isZh ? "重置" : "Reset"}</span>
                      </button>
                    }
                  >
                    {CANVAS_SHORTCUT_ACTIONS.map((action) => {
                      const isRecording = recordingAction === action;
                      const formatted = formatBindingKeys(prefs.bindings[action], modKey).join(" + ");
                      return (
                        <div
                          key={action}
                          className="flex min-h-[34px] items-center justify-between gap-2 border-t text-[12px] first:border-t-0"
                          style={{ borderColor: "var(--qh-line)" }}
                        >
                          <span style={{ color: "var(--qh-muted)" }}>
                            {rebindableLabels[action]}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setBindingError(null);
                              setRecordingAction((cur) => (cur === action ? null : action));
                            }}
                            className="rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium transition-colors"
                            style={
                              isRecording
                                ? {
                                    backgroundColor: "var(--qh-primary-bg)",
                                    borderColor: "transparent",
                                    color: "var(--qh-primary-fg)",
                                  }
                                : {
                                    backgroundColor: "var(--qh-raised)",
                                    borderColor: "var(--qh-line-strong)",
                                    color: "var(--qh-text)",
                                  }
                            }
                          >
                            {isRecording ? (isZh ? "请按键..." : "Press key...") : formatted}
                          </button>
                        </div>
                      );
                    })}
                    {bindingError ? (
                      <div
                        className="mt-1 rounded-md px-2 py-1 text-[11px]"
                        style={{
                          backgroundColor: "var(--qh-danger-bg)",
                          color: "var(--qh-danger-text)",
                        }}
                      >
                        {bindingError}
                      </div>
                    ) : null}
                  </ShortcutCard>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
});

function ShortcutCard(props: {
  readonly title: string;
  readonly headerAction?: React.ReactNode;
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <section
      className="overflow-hidden rounded-[14px] border"
      style={{
        backgroundColor: "var(--qh-surface)",
        borderColor: "var(--qh-line)",
      }}
    >
      <div
        className="flex items-center justify-between gap-2 px-3 py-2"
        style={{ backgroundColor: "var(--qh-raised)" }}
      >
        <h3
          className="m-0 text-[11px] font-bold tracking-wider uppercase"
          style={{ color: "var(--qh-text)" }}
        >
          {props.title}
        </h3>
        {props.headerAction}
      </div>
      <div className="px-3 py-1">{props.children}</div>
    </section>
  );
}

function ShortcutRow(props: { readonly label: string; readonly keys: string }): React.ReactElement {
  return (
    <div
      className="flex min-h-[32px] items-center justify-between gap-2 border-t text-[11.5px] first:border-t-0"
      style={{ borderColor: "var(--qh-line)" }}
    >
      <span style={{ color: "var(--qh-muted)" }}>{props.label}</span>
      <span
        className="shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-[10.5px]"
        style={{
          backgroundColor: "var(--qh-raised)",
          borderColor: "var(--qh-line)",
          color: "var(--qh-text)",
        }}
      >
        {props.keys}
      </span>
    </div>
  );
}
