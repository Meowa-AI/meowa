// 同源 InfiniteCanvas 视口核心（支持 0.15x-4x 平移缩放、世界坐标 AABB 视口裁剪零离屏开销、框选多选、Ctrl+G 编组与 @对话引用）
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AtSign,
  Bone,
  CloudDownload,
  ExternalLink,
  FileText,
  Film,
  FolderKanban,
  Grid,
  Image as ImageIcon,
  LayoutTemplate,
  Maximize,
  Sparkles,
  Table2,
  Trash2,
  Volume2,
} from "lucide-react";
import { useCanvasWorkbench } from "../context/CanvasWorkbenchContext.js";
import type {
  CanonicalCanvasBoard,
  CanonicalCanvasElement,
  CanvasDocumentNode,
  CanvasImageNode,
  CanvasTableNode,
} from "../types.js";

export interface OpenWorkshopRequest {
  readonly kind:
    | "document"
    | "table"
    | "pixel"
    | "anim"
    | "spine"
    | "audio"
    | "ui"
    | "map"
    | "web-node";
  readonly node: CanonicalCanvasElement;
}

export interface InfiniteCanvasProps {
  readonly board: CanonicalCanvasBoard;
  readonly boards: readonly CanonicalCanvasBoard[];
  readonly onSelectBoard: (boardId: string) => void;
  readonly onChangeBoard: (nextBoard: CanonicalCanvasBoard) => void;
  readonly onOpenWorkshop: (req: OpenWorkshopRequest) => void;
  readonly onOpenCloudImport: () => void;
}

/** 纯函数计算节点是否落在当前可见世界视口包络盒内（供视口裁剪与单元测试共用） */
export function isElementInViewportAabb(
  el: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  viewport: {
    readonly panX: number;
    readonly panY: number;
    readonly zoom: number;
    readonly viewWidth: number;
    readonly viewHeight: number;
    readonly marginWorld?: number;
  },
): boolean {
  const z = Math.max(0.05, viewport.zoom);
  const margin = viewport.marginWorld ?? 160;
  const worldLeft = -viewport.panX / z - margin;
  const worldTop = -viewport.panY / z - margin;
  const worldRight = (viewport.viewWidth - viewport.panX) / z + margin;
  const worldBottom = (viewport.viewHeight - viewport.panY) / z + margin;

  return !(
    el.x + el.width < worldLeft ||
    el.x > worldRight ||
    el.y + el.height < worldTop ||
    el.y > worldBottom
  );
}

export function InfiniteCanvas(props: InfiniteCanvasProps): React.ReactElement {
  const {
    board,
    boards,
    onSelectBoard,
    onChangeBoard,
    onOpenWorkshop,
    onOpenCloudImport,
  } = props;
  const { adapter, copy } = useCanvasWorkbench();

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [viewSize, setViewSize] = useState({ width: 1200, height: 800 });
  const [pan, setPan] = useState({ x: 40, y: 40 });
  const [zoom, setZoom] = useState(1);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());

  // 拖拽状态机（画布平移 / 节点批量拖动 / 矩形框选）
  const interactionRef = useRef<
    | { readonly mode: "pan"; readonly startClientX: number; readonly startClientY: number; readonly origPanX: number; readonly origPanY: number }
    | {
        readonly mode: "drag-nodes";
        readonly startClientX: number;
        readonly startClientY: number;
        readonly initialPositions: ReadonlyMap<string, { x: number; y: number }>;
        readonly pointerId: number;
        // 是否已越过拖拽阈值（越过后才捕获指针并真正移动节点，避免吞掉 click/dblclick）
        dragging: boolean;
      }
    | {
        readonly mode: "marquee";
        readonly startWorldX: number;
        readonly startWorldY: number;
      }
    | null
  >(null);

  const [marqueeWorldRect, setMarqueeWorldRect] = useState<{
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  } | null>(null);

  // 监听容器像素尺寸，驱动精确视口裁剪
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setViewSize({ width: rect.width, height: rect.height });
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // 世界坐标 AABB 视口裁剪：视口外的节点（含帧动画、骨骼与长文档）零 DOM 挂载、零离屏计算
  const visibleElements = useMemo(() => {
    return board.elements
      .filter((el) => !el.hidden)
      .filter((el) =>
        isElementInViewportAabb(el, {
          panX: pan.x,
          panY: pan.y,
          zoom,
          viewWidth: viewSize.width,
          viewHeight: viewSize.height,
        }),
      )
      .sort((a, b) => {
        if (a.type === "group" && b.type !== "group") return -1;
        if (a.type !== "group" && b.type === "group") return 1;
        return (a.zIndex ?? 0) - (b.zIndex ?? 0);
      });
  }, [board.elements, pan.x, pan.y, viewSize.height, viewSize.width, zoom]);

  const screenToWorld = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } => {
      const rect = viewportRef.current?.getBoundingClientRect();
      const lx = clientX - (rect?.left ?? 0);
      const ly = clientY - (rect?.top ?? 0);
      return {
        x: (lx - pan.x) / zoom,
        y: (ly - pan.y) / zoom,
      };
    },
    [pan.x, pan.y, zoom],
  );

  const handleGroupSelected = useCallback(() => {
    const picked = board.elements.filter((el) => selectedIds.has(el.id) && el.type !== "group");
    if (picked.length < 2) return;
    const minX = Math.min(...picked.map((e) => e.x)) - 20;
    const minY = Math.min(...picked.map((e) => e.y)) - 36;
    const maxX = Math.max(...picked.map((e) => e.x + e.width)) + 20;
    const maxY = Math.max(...picked.map((e) => e.y + e.height)) + 20;
    const groupId = `group_${Date.now().toString(36)}`;

    const groupNode: CanonicalCanvasElement = {
      id: groupId,
      type: "group",
      title: `Group (${picked.length})`,
      x: minX,
      y: minY,
      width: maxX - minX,
      height: maxY - minY,
      zIndex: -1,
      payload: { memberCount: picked.length },
    };

    const nextElements = [
      groupNode,
      ...board.elements.map((el) =>
        selectedIds.has(el.id) && el.type !== "group"
          ? { ...el, parentGroupId: groupId }
          : el,
      ),
    ];
    onChangeBoard({ ...board, elements: nextElements });
    setSelectedIds(new Set([groupId]));
  }, [board, onChangeBoard, selectedIds]);

  const handleDeleteSelected = useCallback(() => {
    if (selectedIds.size === 0) return;
    onChangeBoard({
      ...board,
      elements: board.elements.filter((el) => !selectedIds.has(el.id)),
    });
    setSelectedIds(new Set());
  }, [board, onChangeBoard, selectedIds]);

  // 快捷键：Ctrl+G 编组、Delete 删除选中
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "g") {
        e.preventDefault();
        handleGroupSelected();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedIds.size > 0) {
          e.preventDefault();
          handleDeleteSelected();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleDeleteSelected, handleGroupSelected, selectedIds.size]);

  const addNodeAtCenter = (factory: (wx: number, wy: number, suffix: string) => CanonicalCanvasElement) => {
    const suffix = Date.now().toString(36).slice(-5);
    const centerWorld = screenToWorld(
      (viewportRef.current?.getBoundingClientRect().left ?? 0) + viewSize.width * 0.45,
      (viewportRef.current?.getBoundingClientRect().top ?? 0) + viewSize.height * 0.42,
    );
    const created = factory(
      Math.round(centerWorld.x / 8) * 8,
      Math.round(centerWorld.y / 8) * 8,
      suffix,
    );
    onChangeBoard({
      ...board,
      elements: [...board.elements, created],
    });
    setSelectedIds(new Set([created.id]));
    return created;
  };

  const handleMentionSelected = () => {
    if (!adapter.onInsertChatMention || selectedIds.size === 0) return;
    const mentions = board.elements
      .filter((el) => selectedIds.has(el.id))
      .map((el) => {
        const refTarget = el.workspaceBinding?.relativePath ?? el.type;
        return `@canvas:${el.id}(${el.title ?? el.id} -> ${refTarget})`;
      });
    if (mentions.length > 0) {
      adapter.onInsertChatMention(mentions.join(" "));
    }
  };

  const fitView = () => {
    if (board.elements.length === 0) {
      setPan({ x: 40, y: 40 });
      setZoom(1);
      return;
    }
    const minX = Math.min(...board.elements.map((e) => e.x));
    const minY = Math.min(...board.elements.map((e) => e.y));
    const maxX = Math.max(...board.elements.map((e) => e.x + e.width));
    const maxY = Math.max(...board.elements.map((e) => e.y + e.height));
    const contentW = Math.max(200, maxX - minX + 120);
    const contentH = Math.max(200, maxY - minY + 120);
    const nextZoom = Math.max(
      0.25,
      Math.min(1.25, Math.min(viewSize.width / contentW, viewSize.height / contentH)),
    );
    setZoom(nextZoom);
    setPan({
      x: Math.round((viewSize.width - (maxX - minX) * nextZoom) / 2 - minX * nextZoom),
      y: Math.round((viewSize.height - (maxY - minY) * nextZoom) / 2 - minY * nextZoom),
    });
  };

  const activateNodePrimaryAction = (el: CanonicalCanvasElement) => {
    if (el.type === "document") {
      onOpenWorkshop({ kind: "document", node: el });
    } else if (el.type === "table") {
      onOpenWorkshop({ kind: "table", node: el });
    } else if (el.type === "image") {
      onOpenWorkshop({
        kind: el.media.kind === "animated-image" || el.media.frameGrid ? "anim" : "pixel",
        node: el,
      });
    } else if (el.type === "spine") {
      onOpenWorkshop({ kind: "spine", node: el });
    } else if (el.type === "audio") {
      onOpenWorkshop({ kind: "audio", node: el });
    } else if (el.type === "ui") {
      onOpenWorkshop({ kind: "ui", node: el });
    } else if (el.type === "map") {
      onOpenWorkshop({ kind: "map", node: el });
    } else if (el.type === "scene-entry") {
      adapter.onJumpToSceneEntry?.(el.sceneEntry.engine, el.sceneEntry.targetPath);
    } else if (el.type !== "group") {
      onOpenWorkshop({ kind: "web-node", node: el });
    }
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden select-none">
      {/* 顶部画布切换与节点创作工具栏 */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs"
        style={{
          backgroundColor: "var(--ui-bg-surface)",
          borderColor: "var(--ui-border)",
        }}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {boards.length > 1 ? (
            <select
              value={board.id}
              onChange={(e) => onSelectBoard(e.target.value)}
              className="rounded border px-2 py-1 text-xs font-medium outline-none"
              style={{
                backgroundColor: "var(--ui-bg-surface)",
                borderColor: "var(--ui-border-strong)",
                color: "var(--ui-text-primary)",
              }}
            >
              {boards.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title}
                </option>
              ))}
            </select>
          ) : null}

          <ToolbarBtn
            label={copy.addGddBtn}
            onClick={() => {
              const node = addNodeAtCenter(
                (wx, wy, s): CanvasDocumentNode => ({
                  id: `doc_${s}`,
                  type: "document",
                  title: `Design Note ${s}`,
                  x: wx,
                  y: wy,
                  width: 320,
                  height: 220,
                  document: { schemaVersion: 1, readonlyPreviewExcerpt: "# New Design Section\n" },
                  workspaceBinding: {
                    schemaVersion: 1,
                    relativePath: `design/note_${s}.md`,
                  },
                }),
              );
              onOpenWorkshop({ kind: "document", node });
            }}
          />

          <ToolbarBtn
            label={copy.addTableBtn}
            onClick={() => {
              const node = addNodeAtCenter(
                (wx, wy, s): CanvasTableNode => ({
                  id: `tbl_${s}`,
                  type: "table",
                  title: `Table ${s}`,
                  x: wx,
                  y: wy,
                  width: 360,
                  height: 220,
                  table: {
                    schemaVersion: 1,
                    columnCount: 3,
                    rowCount: 1,
                    derivedCsvPath: `data/table_${s}.csv`,
                  },
                  workspaceBinding: {
                    schemaVersion: 1,
                    relativePath: `data/table_${s}.table.json`,
                  },
                }),
              );
              onOpenWorkshop({ kind: "table", node });
            }}
          />

          <ToolbarBtn
            label={copy.addPixelBtn}
            onClick={() => {
              const node = addNodeAtCenter(
                (wx, wy, s): CanvasImageNode => ({
                  id: `spr_${s}`,
                  type: "image",
                  title: `Pixel Sprite ${s}`,
                  x: wx,
                  y: wy,
                  width: 200,
                  height: 210,
                  media: {
                    kind: "static-image",
                    revision: 1,
                    naturalWidth: 32,
                    naturalHeight: 32,
                  },
                  presentation: { sampling: "nearest" },
                  workspaceBinding: {
                    schemaVersion: 1,
                    relativePath: `assets/sprites/spr_${s}/spr_${s}.png`,
                  },
                }),
              );
              onOpenWorkshop({ kind: "pixel", node });
            }}
          />

          <ToolbarBtn
            label={copy.addAnimBtn}
            onClick={() => {
              const node = addNodeAtCenter(
                (wx, wy, s): CanvasImageNode => ({
                  id: `vfx_${s}`,
                  type: "image",
                  title: `Sprite Anim ${s}`,
                  x: wx,
                  y: wy,
                  width: 210,
                  height: 210,
                  media: {
                    kind: "animated-image",
                    revision: 1,
                    naturalWidth: 32,
                    naturalHeight: 32,
                    frameGrid: { rows: 2, columns: 2, frameCount: 4, fps: 10 },
                  },
                  presentation: { sampling: "nearest" },
                  workspaceBinding: {
                    schemaVersion: 1,
                    relativePath: `assets/sprites/vfx_${s}/vfx_${s}_frames.tres`,
                  },
                }),
              );
              onOpenWorkshop({ kind: "anim", node });
            }}
          />

          <ToolbarBtn
            label={copy.addSpineBtn}
            onClick={() => {
              const node = addNodeAtCenter((wx, wy, s) => ({
                id: `spine_${s}`,
                type: "spine",
                title: `Spine Rig ${s}`,
                x: wx,
                y: wy,
                width: 220,
                height: 200,
                payload: { targetRuntime: "stock-spriteframes" },
                workspaceBinding: {
                  schemaVersion: 1,
                  relativePath: `assets/spine/spine_${s}/spine_${s}.tscn`,
                },
              }));
              onOpenWorkshop({ kind: "spine", node });
            }}
          />

          <ToolbarBtn
            label={copy.addAudioBtn}
            onClick={() => {
              const node = addNodeAtCenter((wx, wy, s) => ({
                id: `sfx_${s}`,
                type: "audio",
                title: `8-bit SFX ${s}`,
                x: wx,
                y: wy,
                width: 220,
                height: 150,
                payload: { preset: "jump" },
                workspaceBinding: {
                  schemaVersion: 1,
                  relativePath: `meowa/audio/sfx_${s}/sfx_${s}.wav`,
                },
              }));
              onOpenWorkshop({ kind: "audio", node });
            }}
          />

          <ToolbarBtn
            label={copy.addUiBtn}
            onClick={() => {
              const node = addNodeAtCenter((wx, wy, s) => ({
                id: `hud_${s}`,
                type: "ui",
                title: `Game HUD ${s}`,
                x: wx,
                y: wy,
                width: 250,
                height: 170,
                payload: { widgetCount: 3 },
                workspaceBinding: {
                  schemaVersion: 1,
                  relativePath: `meowa/ui/hud_${s}/hud_${s}.tscn`,
                },
              }));
              onOpenWorkshop({ kind: "ui", node });
            }}
          />

          <ToolbarBtn
            label={copy.addMapBtn}
            onClick={() => {
              const node = addNodeAtCenter((wx, wy, s) => ({
                id: `map_${s}`,
                type: "map",
                title: `Dual-Grid Map ${s}`,
                x: wx,
                y: wy,
                width: 250,
                height: 180,
                payload: { cols: 12, rows: 8 },
                workspaceBinding: {
                  schemaVersion: 1,
                  relativePath: `assets/sprites/map_${s}/map_${s}.png`,
                },
              }));
              onOpenWorkshop({ kind: "map", node });
            }}
          />
        </div>

        <div className="flex items-center gap-1.5">
          {selectedIds.size >= 2 ? (
            <ToolbarBtn label={copy.groupBtn} onClick={handleGroupSelected} />
          ) : null}

          {selectedIds.size > 0 && adapter.onInsertChatMention ? (
            <button
              type="button"
              onClick={handleMentionSelected}
              className="inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium"
              style={{
                backgroundColor: "var(--ui-accent)",
                color: "var(--ui-accent-fg)",
              }}
            >
              <AtSign className="h-3 w-3" />
              <span>{copy.mentionInChatBtn}</span>
            </button>
          ) : null}

          {selectedIds.size > 0 ? (
            <button
              type="button"
              onClick={handleDeleteSelected}
              className="inline-flex items-center gap-1 rounded border px-2 py-1 text-xs"
              style={{ borderColor: "var(--ui-border)", color: "var(--ui-danger)" }}
              title={copy.deleteBtn}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          ) : null}

          <button
            type="button"
            onClick={onOpenCloudImport}
            className="inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs"
            style={{
              backgroundColor: "var(--ui-bg-surface)",
              borderColor: "var(--ui-border-strong)",
            }}
          >
            <CloudDownload className="h-3.5 w-3.5" />
            <span>{copy.importCloudBtn}</span>
          </button>

          <button
            type="button"
            onClick={fitView}
            className="inline-flex items-center gap-1 rounded border px-2 py-1 text-xs"
            style={{
              backgroundColor: "var(--ui-bg-surface)",
              borderColor: "var(--ui-border)",
            }}
            title={copy.fitViewBtn}
          >
            <Maximize className="h-3 w-3" />
            <span>{Math.round(zoom * 100)}%</span>
          </button>
        </div>
      </div>

      {/* 无限画布视口主舞台 */}
      <div
        ref={viewportRef}
        onWheel={(e) => {
          e.preventDefault();
          const rect = e.currentTarget.getBoundingClientRect();
          const mx = e.clientX - rect.left;
          const my = e.clientY - rect.top;
          const factor = e.deltaY < 0 ? 1.1 : 0.9;
          const nextZoom = Math.max(0.15, Math.min(4, Number((zoom * factor).toFixed(3))));
          const wx = (mx - pan.x) / zoom;
          const wy = (my - pan.y) / zoom;
          setZoom(nextZoom);
          setPan({
            x: mx - wx * nextZoom,
            y: my - wy * nextZoom,
          });
        }}
        onPointerDown={(e) => {
          if (e.target !== e.currentTarget) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          if (e.shiftKey) {
            const w = screenToWorld(e.clientX, e.clientY);
            interactionRef.current = {
              mode: "marquee",
              startWorldX: w.x,
              startWorldY: w.y,
            };
            setMarqueeWorldRect({ x: w.x, y: w.y, width: 0, height: 0 });
          } else {
            setSelectedIds(new Set());
            interactionRef.current = {
              mode: "pan",
              startClientX: e.clientX,
              startClientY: e.clientY,
              origPanX: pan.x,
              origPanY: pan.y,
            };
          }
        }}
        onPointerMove={(e) => {
          const act = interactionRef.current;
          if (!act) return;
          if (act.mode === "pan") {
            setPan({
              x: act.origPanX + (e.clientX - act.startClientX),
              y: act.origPanY + (e.clientY - act.startClientY),
            });
          } else if (act.mode === "drag-nodes") {
            if (!act.dragging) {
              // 移动未超过 4px 视为点击，不触发拖拽与落盘
              const dist = Math.hypot(e.clientX - act.startClientX, e.clientY - act.startClientY);
              if (dist < 4) return;
              act.dragging = true;
              // 确认是拖拽后再捕获指针，保证拖出视口时仍能持续跟随
              try {
                viewportRef.current?.setPointerCapture(act.pointerId);
              } catch {
                // 指针已释放时忽略
              }
            }
            const dxWorld = (e.clientX - act.startClientX) / zoom;
            const dyWorld = (e.clientY - act.startClientY) / zoom;
            onChangeBoard({
              ...board,
              elements: board.elements.map((el) => {
                const init = act.initialPositions.get(el.id);
                if (!init || el.locked) return el;
                return {
                  ...el,
                  x: Math.round((init.x + dxWorld) / 8) * 8,
                  y: Math.round((init.y + dyWorld) / 8) * 8,
                };
              }),
            });
          } else if (act.mode === "marquee") {
            const cur = screenToWorld(e.clientX, e.clientY);
            const rx = Math.min(act.startWorldX, cur.x);
            const ry = Math.min(act.startWorldY, cur.y);
            const rw = Math.abs(cur.x - act.startWorldX);
            const rh = Math.abs(cur.y - act.startWorldY);
            setMarqueeWorldRect({ x: rx, y: ry, width: rw, height: rh });
            const hit = new Set<string>();
            for (const el of board.elements) {
              if (
                el.x + el.width >= rx &&
                el.x <= rx + rw &&
                el.y + el.height >= ry &&
                el.y <= ry + rh
              ) {
                hit.add(el.id);
              }
            }
            setSelectedIds(hit);
          }
        }}
        onPointerUp={() => {
          interactionRef.current = null;
          setMarqueeWorldRect(null);
        }}
        className="relative flex-1 overflow-hidden"
        style={{
          backgroundColor: "var(--ui-bg-canvas)",
          backgroundImage:
            "radial-gradient(circle, var(--ui-canvas-dot) 1px, transparent 1px)",
          backgroundSize: `${Math.max(12, Math.round(24 * zoom))}px ${Math.max(12, Math.round(24 * zoom))}px`,
          backgroundPosition: `${pan.x}px ${pan.y}px`,
        }}
      >
        {/* 世界坐标变换层（仅挂载视口 AABB 内可见节点） */}
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: "0 0",
          }}
          className="pointer-events-none absolute top-0 left-0"
        >
          {visibleElements.map((el) => {
            const selected = selectedIds.has(el.id);
            const isGroup = el.type === "group";
            return (
              <div
                key={el.id}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  // 卡片内的按钮等交互控件不触发拖拽，保证其 click 能正常派发
                  if ((e.target as HTMLElement | null)?.closest("button, input, textarea, select, a")) {
                    return;
                  }
                  // 注意：此处不能立即 setPointerCapture，否则后续 click/dblclick 会被重定向到视口，
                  // 导致「打开工坊」按钮与双击无响应；改为在 onPointerMove 超过拖拽阈值后再延迟捕获
                  let nextSel = selectedIds;
                  if (e.shiftKey) {
                    const copySet = new Set(selectedIds);
                    if (copySet.has(el.id)) copySet.delete(el.id);
                    else copySet.add(el.id);
                    nextSel = copySet;
                    setSelectedIds(copySet);
                  } else if (!selectedIds.has(el.id)) {
                    nextSel = new Set([el.id]);
                    setSelectedIds(nextSel);
                  }

                  const initialPositions = new Map<string, { x: number; y: number }>();
                  for (const item of board.elements) {
                    if (
                      nextSel.has(item.id) ||
                      (item.parentGroupId && nextSel.has(item.parentGroupId))
                    ) {
                      initialPositions.set(item.id, { x: item.x, y: item.y });
                    }
                  }
                  interactionRef.current = {
                    mode: "drag-nodes",
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    initialPositions,
                    pointerId: e.pointerId,
                    dragging: false,
                  };
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  activateNodePrimaryAction(el);
                }}
                style={{
                  position: "absolute",
                  left: `${el.x}px`,
                  top: `${el.y}px`,
                  width: `${el.width}px`,
                  height: `${el.height}px`,
                  borderColor: selected ? "var(--ui-accent)" : "var(--ui-border-strong)",
                  backgroundColor: isGroup
                    ? "rgba(65, 166, 246, 0.06)"
                    : "var(--ui-bg-surface)",
                  borderStyle: isGroup ? "dashed" : "solid",
                }}
                className="pointer-events-auto flex flex-col overflow-hidden rounded-lg border-2 shadow-md transition-shadow"
              >
                <CanvasNodeCardBody
                  element={el}
                  onAction={() => activateNodePrimaryAction(el)}
                />
              </div>
            );
          })}

          {marqueeWorldRect ? (
            <div
              style={{
                position: "absolute",
                left: `${marqueeWorldRect.x}px`,
                top: `${marqueeWorldRect.y}px`,
                width: `${marqueeWorldRect.width}px`,
                height: `${marqueeWorldRect.height}px`,
                borderColor: "var(--ui-accent)",
                backgroundColor: "rgba(65, 166, 246, 0.14)",
              }}
              className="pointer-events-none border"
            />
          ) : null}
        </div>

        {/* 右下角视口裁剪实时指标角标 */}
        <div
          className="pointer-events-none absolute right-3 bottom-3 rounded border px-2.5 py-1 font-mono text-[11px] opacity-85"
          style={{
            backgroundColor: "var(--ui-bg-surface)",
            borderColor: "var(--ui-border)",
            color: "var(--ui-text-secondary)",
          }}
        >
          {copy.culledStatsPrefix}: {visibleElements.length} / {board.elements.length}
        </div>
      </div>
    </div>
  );
}

function ToolbarBtn(props: { readonly label: string; readonly onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className="rounded border px-2 py-1 text-xs font-medium transition-opacity hover:opacity-85"
      style={{
        backgroundColor: "var(--ui-bg-surface)",
        borderColor: "var(--ui-border)",
        color: "var(--ui-text-primary)",
      }}
    >
      {props.label}
    </button>
  );
}

function CanvasNodeCardBody(props: {
  readonly element: CanonicalCanvasElement;
  readonly onAction: () => void;
}): React.ReactElement {
  const { element, onAction } = props;
  const { adapter, copy } = useCanvasWorkbench();

  if (element.type === "group") {
    return (
      <div className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold opacity-80">
        <FolderKanban className="h-3.5 w-3.5" />
        <span>{element.title ?? element.id}</span>
      </div>
    );
  }

  return (
    <>
      <div
        className="flex items-center justify-between border-b px-2.5 py-1.5 text-xs"
        style={{
          backgroundColor: "var(--ui-bg-elevated)",
          borderColor: "var(--ui-border)",
        }}
      >
        <div className="flex items-center gap-1.5 truncate font-semibold">
          <NodeTypeIcon type={element.type} />
          <span className="truncate">{element.title ?? element.id}</span>
        </div>
        {element.type === "scene-entry" ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onAction();
            }}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium"
            style={{
              backgroundColor: "var(--ui-accent)",
              color: "var(--ui-accent-fg)",
            }}
          >
            <ExternalLink className="h-2.5 w-2.5" />
            <span>{copy.jumpPreviewBtn}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onAction();
            }}
            className="rounded border px-1.5 py-0.5 text-[10px]"
            style={{ borderColor: "var(--ui-border-strong)" }}
          >
            {copy.editBtn}
          </button>
        )}
      </div>

      <div className="flex flex-1 flex-col justify-between overflow-hidden p-2.5 text-xs">
        {element.type === "document" ? (
          <>
            <p
              className="line-clamp-6 whitespace-pre-wrap text-[11px] leading-relaxed"
              style={{ color: "var(--ui-text-secondary)" }}
            >
              {element.document.readonlyPreviewExcerpt || "Markdown GDD"}
            </p>
            <div className="mt-2 flex items-center justify-between font-mono text-[10px] opacity-70">
              <span className="truncate">{element.workspaceBinding.relativePath}</span>
              <span>{element.document.wordCount ?? 0}w</span>
            </div>
          </>
        ) : element.type === "table" ? (
          <>
            <div className="space-y-1.5">
              <div className="font-mono text-[11px]" style={{ color: "var(--ui-accent)" }}>
                {element.table.rowCount} rows × {element.table.columnCount} cols
              </div>
              {element.table.derivedCsvPath ? (
                <div className="font-mono text-[10px] opacity-75">
                  CSV → {element.table.derivedCsvPath}
                </div>
              ) : null}
            </div>
            <div className="truncate font-mono text-[10px] opacity-70">
              {element.workspaceBinding.relativePath}
            </div>
          </>
        ) : element.type === "scene-entry" ? (
          <div className="space-y-1">
            <span className="inline-block rounded border px-1.5 py-0.5 text-[10px] uppercase">
              {element.sceneEntry.engine}
            </span>
            <div className="truncate font-mono text-[11px]" style={{ color: "var(--ui-accent)" }}>
              {element.sceneEntry.targetPath}
            </div>
          </div>
        ) : element.type === "image" ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1.5">
            {element.media.cloudAssetId ? (
              <img
                src={adapter.resolveCloudMediaUrl(element.media.cloudAssetId)}
                alt={element.title ?? element.id}
                className="max-h-28 max-w-full object-contain"
                style={{
                  imageRendering:
                    element.presentation.sampling === "nearest" ? "pixelated" : "auto",
                }}
              />
            ) : (
              <div
                className="flex h-20 w-20 items-center justify-center rounded border"
                style={{
                  borderColor: "var(--ui-border)",
                  backgroundImage:
                    "repeating-conic-gradient(#2a2e39 0% 25%, #1f222b 0% 50%)",
                  backgroundSize: "12px 12px",
                }}
              >
                <Sparkles className="h-6 w-6" style={{ color: "var(--ui-accent)" }} />
              </div>
            )}
            <div className="w-full truncate text-center font-mono text-[10px] opacity-75">
              {element.media.naturalWidth}×{element.media.naturalHeight} ·{" "}
              {element.presentation.sampling}
              {element.media.frameGrid
                ? ` · ${element.media.frameGrid.frameCount}f@${element.media.frameGrid.fps ?? 10}fps`
                : ""}
            </div>
          </div>
        ) : (
          <div className="flex flex-1 flex-col justify-between">
            <div className="font-mono text-[11px] opacity-80">Canonical: {element.type}</div>
            {element.workspaceBinding ? (
              <div className="truncate font-mono text-[10px] opacity-70">
                {element.workspaceBinding.relativePath}
              </div>
            ) : (
              <div className="text-[10px] opacity-60">{copy.readOnlyFallbackNotice}</div>
            )}
          </div>
        )}
      </div>
    </>
  );
}

function NodeTypeIcon(props: { readonly type: CanonicalCanvasElement["type"] }) {
  switch (props.type) {
    case "document":
      return <FileText className="h-3.5 w-3.5 shrink-0" />;
    case "table":
      return <Table2 className="h-3.5 w-3.5 shrink-0" />;
    case "image":
      return <ImageIcon className="h-3.5 w-3.5 shrink-0" />;
    case "spine":
      return <Bone className="h-3.5 w-3.5 shrink-0" />;
    case "audio":
      return <Volume2 className="h-3.5 w-3.5 shrink-0" />;
    case "ui":
      return <LayoutTemplate className="h-3.5 w-3.5 shrink-0" />;
    case "map":
      return <Grid className="h-3.5 w-3.5 shrink-0" />;
    case "animation-node":
    case "local-animation-node":
      return <Film className="h-3.5 w-3.5 shrink-0" />;
    default:
      return <Sparkles className="h-3.5 w-3.5 shrink-0" />;
  }
}
