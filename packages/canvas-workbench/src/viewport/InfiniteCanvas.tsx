// 同源 InfiniteCanvas 视口核心（支持 0.15x-4x 平移缩放、世界坐标 AABB 视口裁剪零离屏开销、框选多选、Ctrl+G 编组与 @对话引用）
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AtSign,
  Bone,
  BookmarkCheck,
  BookmarkPlus,
  CheckCircle2,
  CloudDownload,
  CloudUpload,
  ExternalLink,
  FileText,
  Film,
  FolderKanban,
  Grid,
  Image as ImageIcon,
  Layers,
  LayoutTemplate,
  Maximize,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  Table2,
  Trash2,
  UserCheck,
  Volume2,
  Wand2,
} from "lucide-react";
import { useCanvasWorkbench } from "../context/CanvasWorkbenchContext.js";
import type {
  CanonicalCanvasBoard,
  CanonicalCanvasElement,
  CanvasDocumentNode,
  CanvasImageNode,
  CanvasSceneEntryNode,
  CanvasTableNode,
} from "../types.js";

export interface OpenWorkshopRequest {
  readonly kind:
    | "document"
    | "table"
    | "pixel"
    | "anim"
    | "local-fx"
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
  /** 当外部动作（如拖拽投放个人素材）已在服务端原子保存画布时，直接同步内存画布而不重复触发防抖写盘 */
  readonly onExternalBoardReplaced?: (nextBoard: CanonicalCanvasBoard) => void;
  readonly onOpenWorkshop: (req: OpenWorkshopRequest) => void;
  readonly onOpenCloudImport: () => void;
  readonly onSyncToCloud?: () => Promise<void>;
  readonly onPullFromCloud?: () => Promise<void>;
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
    onExternalBoardReplaced,
    onOpenWorkshop,
    onOpenCloudImport,
    onSyncToCloud,
    onPullFromCloud,
  } = props;
  const { adapter, copy } = useCanvasWorkbench();
  const [cloudSyncBusy, setCloudSyncBusy] = useState(false);
  const [savingLibraryNodeId, setSavingLibraryNodeId] = useState<string | null>(null);
  const [savedLibraryNodeId, setSavedLibraryNodeId] = useState<string | null>(null);
  const [isLibraryDragOver, setIsLibraryDragOver] = useState(false);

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
    const deletedIds = [...selectedIds];
    onChangeBoard({
      ...board,
      elements: board.elements.filter((el) => !selectedIds.has(el.id)),
    });
    setSelectedIds(new Set());
    void adapter.onElementsDeleted?.(board.id, deletedIds);
  }, [adapter, board, onChangeBoard, selectedIds]);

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

          {selectedIds.size === 1
            ? (() => {
                const onlyId = [...selectedIds][0];
                const onlyEl = board.elements.find((e) => e.id === onlyId);
                if (!onlyEl) return null;
                const canSaveToLib =
                  Boolean(adapter.saveElementToPersonalLibrary) &&
                  (onlyEl.type === "image" || onlyEl.type === "audio");
                const isJustSaved = savedLibraryNodeId === onlyEl.id;
                return (
                  <>
                    {onlyEl.type === "image" ? (
                      <button
                        type="button"
                        onClick={() => onOpenWorkshop({ kind: "local-fx", node: onlyEl })}
                        className="inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-medium"
                        style={{
                          backgroundColor: "var(--ui-bg-elevated)",
                          borderColor: "var(--ui-accent)",
                          color: "var(--ui-accent)",
                        }}
                      >
                        <Wand2 className="h-3.5 w-3.5" />
                        <span>Local FX / Remove BG</span>
                      </button>
                    ) : null}
                    {canSaveToLib ? (
                      <button
                        type="button"
                        disabled={savingLibraryNodeId === onlyEl.id}
                        onClick={() => {
                          if (!adapter.saveElementToPersonalLibrary) return;
                          setSavingLibraryNodeId(onlyEl.id);
                          void adapter
                            .saveElementToPersonalLibrary(board.id, onlyEl.id)
                            .then(() => {
                              setSavedLibraryNodeId(onlyEl.id);
                              window.setTimeout(() => {
                                setSavedLibraryNodeId((cur) =>
                                  cur === onlyEl.id ? null : cur,
                                );
                              }, 2200);
                            })
                            .catch(() => undefined)
                            .finally(() => setSavingLibraryNodeId(null));
                        }}
                        className="inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-medium disabled:opacity-50"
                        style={{
                          backgroundColor: "var(--ui-bg-elevated)",
                          borderColor: isJustSaved
                            ? "var(--ui-success)"
                            : "var(--ui-border-strong)",
                          color: isJustSaved
                            ? "var(--ui-success)"
                            : "var(--ui-text-primary)",
                        }}
                      >
                        {isJustSaved ? (
                          <BookmarkCheck className="h-3.5 w-3.5" />
                        ) : (
                          <BookmarkPlus className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {isJustSaved ? copy.savedToLibraryBtn : copy.saveToLibraryBtn}
                        </span>
                      </button>
                    ) : null}
                  </>
                );
              })()
            : null}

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

          {adapter.onOpenCloudGenerate ? (
            <button
              type="button"
              onClick={() => {
                const centerWorld = screenToWorld(
                  (viewportRef.current?.getBoundingClientRect().left ?? 0) + viewSize.width * 0.45,
                  (viewportRef.current?.getBoundingClientRect().top ?? 0) + viewSize.height * 0.42,
                );
                const onlyId = selectedIds.size === 1 ? [...selectedIds][0] : undefined;
                const selectedNode = onlyId
                  ? board.elements.find((e) => e.id === onlyId)
                  : undefined;
                adapter.onOpenCloudGenerate?.({
                  boardId: board.id,
                  isMainBoard: board.id === "main",
                  ...(selectedNode ? { selectedNode } : {}),
                  worldX: Math.round(centerWorld.x / 8) * 8,
                  worldY: Math.round(centerWorld.y / 8) * 8,
                });
              }}
              className="inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-semibold"
              style={{
                backgroundColor: "var(--ui-accent)",
                color: "var(--ui-accent-fg)",
              }}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{copy.cloudGenerateBtn}</span>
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

          {board.id === "main" && board.cloudProjectId && (onSyncToCloud || onPullFromCloud) ? (
            <div className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px]" style={{ borderColor: "var(--ui-border-strong)" }}>
              <CheckCircle2
                className="h-3 w-3"
                style={{
                  color:
                    board.cloudSyncState === "dirty"
                      ? "var(--ui-warning)"
                      : "var(--ui-success)",
                }}
              />
              <span className="font-mono opacity-80">
                {board.cloudSyncState === "dirty"
                  ? "Local Dirty"
                  : `Cloud v${String(board.cloudRevision ?? 1)}`}
              </span>
              {onPullFromCloud ? (
                <button
                  type="button"
                  disabled={cloudSyncBusy}
                  onClick={() => {
                    setCloudSyncBusy(true);
                    void onPullFromCloud().finally(() => setCloudSyncBusy(false));
                  }}
                  title="Pull latest from Web Canvas"
                  className="rounded p-0.5 hover:opacity-80 disabled:opacity-40"
                >
                  <RefreshCw className={`h-3 w-3 ${cloudSyncBusy ? "animate-spin" : ""}`} />
                </button>
              ) : null}
              {onSyncToCloud ? (
                <button
                  type="button"
                  disabled={cloudSyncBusy}
                  onClick={() => {
                    setCloudSyncBusy(true);
                    void onSyncToCloud().finally(() => setCloudSyncBusy(false));
                  }}
                  title="Push changes to Web Canvas"
                  className="rounded p-0.5 hover:opacity-80 disabled:opacity-40"
                  style={{ color: "var(--ui-accent)" }}
                >
                  <CloudUpload className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          ) : null}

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
        onDragOver={(e) => {
          if (
            !adapter.dropPersonalLibraryItem ||
            !Array.from(e.dataTransfer.types).includes("application/x-meowa-library-item")
          ) {
            return;
          }
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          if (!isLibraryDragOver) {
            setIsLibraryDragOver(true);
          }
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          setIsLibraryDragOver(false);
        }}
        onDrop={(e) => {
          setIsLibraryDragOver(false);
          if (!adapter.dropPersonalLibraryItem) return;
          const raw = e.dataTransfer.getData("application/x-meowa-library-item");
          if (!raw) return;
          e.preventDefault();
          try {
            const parsed = JSON.parse(raw) as { itemId?: string };
            if (!parsed?.itemId) return;
            const world = screenToWorld(e.clientX, e.clientY);
            void adapter
              .dropPersonalLibraryItem({
                itemId: parsed.itemId,
                boardId: board.id,
                worldX: world.x,
                worldY: world.y,
              })
              .then((res) => {
                if (onExternalBoardReplaced) {
                  onExternalBoardReplaced(res.board);
                } else {
                  onChangeBoard(res.board);
                }
                if (res.addedElementId) {
                  setSelectedIds(new Set([res.addedElementId]));
                }
              })
              .catch(() => undefined);
          } catch {
            // 忽略非法拖拽载荷
          }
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

        {/* 拖拽个人素材库卡片悬停时的视觉落点引导层 */}
        {isLibraryDragOver ? (
          <div
            className="pointer-events-none absolute inset-3 flex items-start justify-center rounded-xl border-2 border-dashed pt-4"
            style={{
              borderColor: "var(--ui-accent)",
              backgroundColor: "rgba(65, 166, 246, 0.06)",
            }}
          >
            <span
              className="rounded-full px-3 py-1 text-xs font-semibold shadow"
              style={{
                backgroundColor: "var(--ui-accent)",
                color: "var(--ui-accent-fg)",
              }}
            >
              {copy.dropLibraryHint}
            </span>
          </div>
        ) : null}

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
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [animFrameIdx, setAnimFrameIdx] = useState(0);
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current = null;
      }
    };
  }, []);

  // 精灵表序列帧内联步进预览定时器
  const frameGrid = element.type === "image" ? element.media.frameGrid : undefined;
  useEffect(() => {
    if (!frameGrid || frameGrid.frameCount <= 1) return undefined;
    const intervalMs = Math.max(50, Math.round(1000 / Math.max(1, frameGrid.fps ?? 10)));
    const timer = window.setInterval(() => {
      setAnimFrameIdx((cur) => (cur + 1) % frameGrid.frameCount);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [frameGrid]);

  // 三级 Local-First 0ms 媒体 URL 优先级解析：本地 CAS -> 本地工作区烘焙产物 -> 本地云缓存代理
  const resolveBestVisualUrl = (): string | null => {
    if (element.localCasSha256 && adapter.resolveLocalCasMediaUrl) {
      return adapter.resolveLocalCasMediaUrl(element.localCasSha256);
    }
    if (
      element.workspaceBinding?.relativePath &&
      adapter.resolveWorkspaceFileUrl &&
      /\.(png|webp|gif|jpe?g)$/iu.test(element.workspaceBinding.relativePath)
    ) {
      return adapter.resolveWorkspaceFileUrl(element.workspaceBinding.relativePath);
    }
    if (element.cloudThumbUrl) {
      return adapter.resolveCloudMediaUrl(element.cloudThumbUrl);
    }
    if (element.cloudMediaUrl && element.type !== "audio" && element.type !== "spine") {
      return adapter.resolveCloudMediaUrl(element.cloudMediaUrl);
    }
    if (element.type === "image" && element.media.cloudAssetId) {
      return adapter.resolveCloudMediaUrl(element.media.cloudAssetId);
    }
    return null;
  };

  const resolveBestAudioUrl = (): string | null => {
    if (element.localCasSha256 && adapter.resolveLocalCasMediaUrl) {
      return adapter.resolveLocalCasMediaUrl(element.localCasSha256);
    }
    if (
      element.workspaceBinding?.relativePath &&
      adapter.resolveWorkspaceFileUrl &&
      /\.(wav|ogg|mp3)$/iu.test(element.workspaceBinding.relativePath)
    ) {
      return adapter.resolveWorkspaceFileUrl(element.workspaceBinding.relativePath);
    }
    const rawAudioUrl =
      element.cloudMediaUrl ??
      ("payload" in element && typeof element.payload.audioUrl === "string"
        ? element.payload.audioUrl
        : undefined);
    return rawAudioUrl ? adapter.resolveCloudMediaUrl(rawAudioUrl) : null;
  };

  if (element.type === "group") {
    return (
      <div className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold opacity-80">
        <FolderKanban className="h-3.5 w-3.5" />
        <span>{element.title ?? element.id}</span>
      </div>
    );
  }

  const visualUrl = resolveBestVisualUrl();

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
          <div className="flex flex-1 flex-col items-center justify-center gap-1.5 overflow-hidden">
            {visualUrl && frameGrid && frameGrid.columns > 1 ? (
              <div
                aria-label={element.title ?? element.id}
                className="h-24 w-24 shrink-0 rounded"
                style={{
                  backgroundImage: `url("${visualUrl}")`,
                  backgroundSize: `${frameGrid.columns * 100}% ${frameGrid.rows * 100}%`,
                  backgroundPosition: `${
                    frameGrid.columns > 1
                      ? ((animFrameIdx % frameGrid.columns) / (frameGrid.columns - 1)) * 100
                      : 0
                  }% ${
                    frameGrid.rows > 1
                      ? (Math.floor(animFrameIdx / frameGrid.columns) / (frameGrid.rows - 1)) * 100
                      : 0
                  }%`,
                  imageRendering:
                    element.presentation.sampling === "nearest" ? "pixelated" : "auto",
                }}
              />
            ) : visualUrl ? (
              <img
                src={visualUrl}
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
        ) : element.type === "audio" ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2">
            {(() => {
              const audioUrl = resolveBestAudioUrl();
              const dur =
                typeof element.payload.durationSeconds === "number"
                  ? `${element.payload.durationSeconds.toFixed(1)}s`
                  : typeof element.payload.preset === "string"
                    ? element.payload.preset
                    : "Audio";
              return (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (audioPlaying) {
                        audioElRef.current?.pause();
                        setAudioPlaying(false);
                        return;
                      }
                      if (!audioUrl) {
                        onAction();
                        return;
                      }
                      const player = new Audio(audioUrl);
                      audioElRef.current = player;
                      setAudioPlaying(true);
                      player.onended = () => setAudioPlaying(false);
                      player.onerror = () => setAudioPlaying(false);
                      void player.play().catch(() => setAudioPlaying(false));
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium"
                    style={{
                      backgroundColor: "var(--ui-accent)",
                      color: "var(--ui-accent-fg)",
                    }}
                  >
                    {audioPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                    <span>{audioPlaying ? copy.pauseBtn : copy.playBtn}</span>
                    <span className="font-mono opacity-85">{dur}</span>
                  </button>
                  {element.workspaceBinding ? (
                    <div className="w-full truncate text-center font-mono text-[10px] opacity-70">
                      {element.workspaceBinding.relativePath}
                    </div>
                  ) : null}
                </>
              );
            })()}
          </div>
        ) : (
          <div className="flex flex-1 flex-col justify-between overflow-hidden">
            {visualUrl ? (
              <div className="flex flex-1 items-center justify-center overflow-hidden pb-1">
                <img
                  src={visualUrl}
                  alt={element.title ?? element.id}
                  className="max-h-24 max-w-full rounded object-contain"
                />
              </div>
            ) : (
              <div className="font-mono text-[11px] opacity-80">
                {element.type === "seedance-frame-node" ? "video-frame-node" : element.type}
              </div>
            )}
            <div className="flex items-center justify-between gap-1 truncate font-mono text-[10px] opacity-75">
              <span className="truncate">
                {element.workspaceBinding?.relativePath ?? summarizeExtendedWebNode(element)}
              </span>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

/** 提取高阶网页复合节点（角色换皮工作区、纸娃娃衣橱、多层图层、UI、地图）的规格摘要 */
function summarizeExtendedWebNode(el: Exclude<CanonicalCanvasElement, CanvasImageNode | CanvasDocumentNode | CanvasTableNode | CanvasSceneEntryNode>): string {
  if (el.type === "character-reskin-node") {
    const cr = el.payload.characterReskin as { actions?: Record<string, unknown> } | undefined;
    const count = cr?.actions ? Object.keys(cr.actions).length : 0;
    return `Character Workspace · ${count} actions`;
  }
  if (el.type === "paperdoll-node") {
    const pd = el.payload.paperdoll as { items?: unknown[] } | undefined;
    return `Paperdoll Wardrobe · ${Array.isArray(pd?.items) ? pd.items.length : 0} clips`;
  }
  if (el.type === "layered-image-node") {
    const li = el.payload.layeredImage as { layers?: unknown[] } | undefined;
    return `Layered Image · ${Array.isArray(li?.layers) ? li.layers.length : 0} layers`;
  }
  return el.type;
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
    case "layered-image-node":
      return <Layers className="h-3.5 w-3.5 shrink-0" />;
    case "character-reskin-node":
    case "paperdoll-node":
      return <UserCheck className="h-3.5 w-3.5 shrink-0" />;
    default:
      return <Sparkles className="h-3.5 w-3.5 shrink-0" />;
  }
}
