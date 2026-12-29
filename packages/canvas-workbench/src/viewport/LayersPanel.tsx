// 可折叠且支持右侧边缘拖拽调宽的左侧图层管理面板（1:1 对齐 nano-banana-webapp LayersPanel Quiet Horizon）
// 展开后固定于画布最左侧并驱动左侧轨、启动台与左下角 HUD 平滑右移避让，严格使用 --qh-* 令牌随独立画布主题联动。
import React, { useMemo, useRef, useState } from "react";
import {
  Bone,
  Crosshair,
  Eye,
  EyeOff,
  FileText,
  Film,
  FolderKanban,
  Grid,
  GripVertical,
  Image as ImageIcon,
  Layers,
  LayoutTemplate,
  Lock,
  LockOpen,
  Pencil,
  Table2,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import type { CanonicalCanvasElement } from "../types.js";

export const LAYERS_PANEL_MIN_WIDTH = 236;
export const LAYERS_PANEL_MAX_WIDTH = 420;
export const LAYERS_PANEL_DEFAULT_WIDTH = 280;

export interface LayersPanelProps {
  readonly locale: "zh-CN" | "en";
  readonly open: boolean;
  readonly width: number;
  readonly elements: readonly CanonicalCanvasElement[];
  readonly selectedIds: ReadonlySet<string>;
  readonly resolveImageThumbUrl?: (el: CanonicalCanvasElement) => string | null;
  readonly onChangeWidth: (nextWidth: number) => void;
  readonly onSelectIds: (ids: ReadonlySet<string>) => void;
  readonly onLocateElement: (id: string) => void;
  readonly onRenameElement: (id: string, title: string) => void;
  readonly onToggleVisibility: (id: string) => void;
  readonly onToggleLock: (id: string) => void;
  readonly onReorderElements: (orderedTopToBottomIds: readonly string[]) => void;
  readonly onDeleteElements: (ids: readonly string[]) => void;
  readonly onClose: () => void;
}

export const LayersPanel = React.memo(function LayersPanel(
  props: LayersPanelProps,
): React.ReactElement | null {
  const {
    locale,
    open,
    width,
    elements,
    selectedIds,
    resolveImageThumbUrl,
    onChangeWidth,
    onSelectIds,
    onLocateElement,
    onRenameElement,
    onToggleVisibility,
    onToggleLock,
    onReorderElements,
    onDeleteElements,
    onClose,
  } = props;

  const isZh = locale === "zh-CN";
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const resizeStartRef = useRef<{ readonly startX: number; readonly startW: number } | null>(null);

  // 图层树按视觉置顶顺序（高 zIndex 在最上方）排序
  const orderedLayers = useMemo(() => {
    return [...elements].sort((a, b) => (b.zIndex ?? 0) - (a.zIndex ?? 0));
  }, [elements]);

  if (!open) return null;

  const commitRename = () => {
    if (!editingId) return;
    const clean = draftTitle.trim();
    const targetId = editingId;
    setEditingId(null);
    if (clean) onRenameElement(targetId, clean);
  };

  const handleDropOn = (targetId: string) => {
    if (!draggedId || draggedId === targetId) {
      setDraggedId(null);
      setDropTargetId(null);
      return;
    }
    const ids = orderedLayers.map((e) => e.id);
    const fromIdx = ids.indexOf(draggedId);
    const toIdx = ids.indexOf(targetId);
    if (fromIdx >= 0 && toIdx >= 0) {
      ids.splice(fromIdx, 1);
      ids.splice(toIdx, 0, draggedId);
      onReorderElements(ids);
    }
    setDraggedId(null);
    setDropTargetId(null);
  };

  return (
    <aside
      aria-label={isZh ? "画布图层面板" : "Canvas Layers"}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      style={{
        width: `${width}px`,
        backgroundColor: "var(--qh-surface)",
        borderColor: "var(--qh-line)",
        color: "var(--qh-text)",
        boxShadow: "var(--qh-elevation-floating)",
      }}
      className="absolute top-3 bottom-3 left-3 z-30 flex flex-col overflow-hidden rounded-[16px] border select-none"
    >
      <header
        className="flex h-11 shrink-0 items-center justify-between border-b px-3.5 text-[13px] font-semibold"
        style={{ borderColor: "var(--qh-line)" }}
      >
        <div className="flex items-center gap-2">
          <Layers size={15} style={{ color: "var(--qh-muted)" }} />
          <span>{isZh ? "图层" : "Layers"}</span>
          <span
            className="rounded-full px-1.5 py-0.5 font-mono text-[10.5px]"
            style={{
              backgroundColor: "var(--qh-raised)",
              color: "var(--qh-muted)",
            }}
          >
            {elements.length}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          title={isZh ? "关闭图层面板" : "Close Layers"}
          className="inline-grid h-7 w-7 place-items-center rounded-[8px] transition-colors hover:bg-[var(--qh-raised)] hover:text-[var(--qh-text)]"
          style={{ color: "var(--qh-muted)" }}
        >
          <X size={14} />
        </button>
      </header>

      <div className="flex-1 space-y-0.5 overflow-y-auto p-1.5 text-xs">
        {orderedLayers.length === 0 ? (
          <div className="py-12 text-center text-[12px]" style={{ color: "var(--qh-subtle)" }}>
            {isZh ? "当前画布暂无图层" : "No layers on this board"}
          </div>
        ) : (
          orderedLayers.map((el) => {
            const isSelected = selectedIds.has(el.id);
            const isHidden = Boolean(el.hidden);
            const isLocked = Boolean(el.locked);
            const isChild = Boolean(el.parentGroupId);
            const thumb = el.type === "image" ? resolveImageThumbUrl?.(el) : null;
            const title = el.title || el.id;

            return (
              <div
                key={el.id}
                draggable={editingId !== el.id}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  setDraggedId(el.id);
                }}
                onDragOver={(e) => {
                  if (!draggedId || draggedId === el.id) return;
                  e.preventDefault();
                  setDropTargetId(el.id);
                }}
                onDragLeave={() => {
                  if (dropTargetId === el.id) setDropTargetId(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  handleDropOn(el.id);
                }}
                onDragEnd={() => {
                  setDraggedId(null);
                  setDropTargetId(null);
                }}
                onClick={(e) => {
                  if (e.shiftKey) {
                    const next = new Set(selectedIds);
                    if (next.has(el.id)) next.delete(el.id);
                    else next.add(el.id);
                    onSelectIds(next);
                  } else {
                    onSelectIds(new Set([el.id]));
                  }
                }}
                onDoubleClick={() => onLocateElement(el.id)}
                style={{
                  backgroundColor: isSelected ? "var(--qh-control)" : undefined,
                  borderColor: dropTargetId === el.id ? "var(--qh-line-strong)" : "transparent",
                }}
                className={`group flex cursor-pointer items-center gap-1.5 rounded-[10px] border px-2 py-1.5 transition-colors hover:bg-[var(--qh-raised)] ${
                  isChild ? "ml-3.5" : ""
                } ${isHidden ? "opacity-50" : ""}`}
              >
                <GripVertical
                  className="h-3.5 w-3.5 shrink-0 cursor-grab opacity-30 group-hover:opacity-75"
                  style={{ color: "var(--qh-muted)" }}
                />

                {/* 缩略图或类型图标 */}
                <span
                  className="inline-grid h-7 w-7 shrink-0 place-items-center overflow-hidden rounded-[7px] border"
                  style={{
                    backgroundColor: "var(--qh-raised)",
                    borderColor: "var(--qh-line)",
                    color: "var(--qh-muted)",
                  }}
                >
                  {thumb ? (
                    <img
                      src={thumb}
                      alt=""
                      className="h-full w-full object-contain"
                      style={{
                        imageRendering:
                          el.type === "image" && el.presentation.sampling === "nearest"
                            ? "pixelated"
                            : "auto",
                      }}
                    />
                  ) : (
                    <LayerTypeIcon element={el} />
                  )}
                </span>

                {/* 标题或行内重命名 */}
                <div className="min-w-0 flex-1">
                  {editingId === el.id ? (
                    <input
                      autoFocus
                      value={draftTitle}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      onBlur={commitRename}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) commitRename();
                        if (e.key === "Escape") setEditingId(null);
                      }}
                      className="w-full rounded border px-1.5 py-0.5 text-[12px] outline-none"
                      style={{
                        backgroundColor: "var(--qh-bg)",
                        borderColor: "var(--qh-line-strong)",
                        color: "var(--qh-text)",
                        boxShadow: "none",
                      }}
                    />
                  ) : (
                    <div
                      className="truncate text-[12.5px] font-medium"
                      style={{ color: "var(--qh-text)" }}
                    >
                      {title}
                    </div>
                  )}
                </div>

                {/* 快捷操作图标 */}
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingId(el.id);
                      setDraftTitle(title);
                    }}
                    title={isZh ? "重命名" : "Rename"}
                    className="hidden h-6 w-6 place-items-center rounded hover:bg-[var(--qh-control)] group-hover:inline-grid"
                    style={{ color: "var(--qh-muted)" }}
                  >
                    <Pencil size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onLocateElement(el.id);
                    }}
                    title={isZh ? "定位到视口中心" : "Locate on Canvas"}
                    className="hidden h-6 w-6 place-items-center rounded hover:bg-[var(--qh-control)] group-hover:inline-grid"
                    style={{ color: "var(--qh-muted)" }}
                  >
                    <Crosshair size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleLock(el.id);
                    }}
                    title={isLocked ? (isZh ? "解锁" : "Unlock") : isZh ? "锁定" : "Lock"}
                    className={`${isLocked ? "inline-grid" : "hidden group-hover:inline-grid"} h-6 w-6 place-items-center rounded hover:bg-[var(--qh-control)]`}
                    style={{ color: isLocked ? "var(--qh-text)" : "var(--qh-muted)" }}
                  >
                    {isLocked ? <Lock size={12} /> : <LockOpen size={12} />}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleVisibility(el.id);
                    }}
                    title={isHidden ? (isZh ? "显示" : "Show") : isZh ? "隐藏" : "Hide"}
                    className={`${isHidden ? "inline-grid" : "hidden group-hover:inline-grid"} h-6 w-6 place-items-center rounded hover:bg-[var(--qh-control)]`}
                    style={{ color: "var(--qh-muted)" }}
                  >
                    {isHidden ? <EyeOff size={12} /> : <Eye size={12} />}
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {selectedIds.size > 0 ? (
        <footer
          className="flex items-center justify-between border-t px-3.5 py-2 text-[12px]"
          style={{ borderColor: "var(--qh-line)", color: "var(--qh-muted)" }}
        >
          <span>{isZh ? `已选 ${selectedIds.size} 项` : `${selectedIds.size} selected`}</span>
          <button
            type="button"
            onClick={() => onDeleteElements([...selectedIds])}
            className="inline-flex items-center gap-1 rounded-[8px] px-2 py-1 font-medium transition-colors hover:bg-[var(--qh-danger-bg)]"
            style={{ color: "var(--qh-danger-text)" }}
          >
            <Trash2 size={12} />
            <span>{isZh ? "删除" : "Delete"}</span>
          </button>
        </footer>
      ) : null}

      {/* 右侧边缘拖拽调宽手柄 */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={isZh ? "调整图层面板宽度" : "Resize Layers Panel"}
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          resizeStartRef.current = { startX: e.clientX, startW: width };
        }}
        onPointerMove={(e) => {
          if (!resizeStartRef.current) return;
          const nextW = Math.min(
            LAYERS_PANEL_MAX_WIDTH,
            Math.max(
              LAYERS_PANEL_MIN_WIDTH,
              Math.round(resizeStartRef.current.startW + (e.clientX - resizeStartRef.current.startX)),
            ),
          );
          onChangeWidth(nextW);
        }}
        onPointerUp={() => {
          resizeStartRef.current = null;
        }}
        className="absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize hover:bg-[var(--qh-line-strong)]"
      />
    </aside>
  );
});

function LayerTypeIcon(props: { readonly element: CanonicalCanvasElement }): React.ReactElement {
  const { element } = props;
  switch (element.type) {
    case "image":
      return element.media.kind === "animated-image" ? (
        <Film size={14} />
      ) : (
        <ImageIcon size={14} />
      );
    case "document":
      return <FileText size={14} />;
    case "table":
      return <Table2 size={14} />;
    case "audio":
      return <Volume2 size={14} />;
    case "spine":
      return <Bone size={14} />;
    case "ui":
      return <LayoutTemplate size={14} />;
    case "map":
      return <Grid size={14} />;
    case "group":
      return <FolderKanban size={14} />;
    default:
      return <Layers size={14} />;
  }
}
