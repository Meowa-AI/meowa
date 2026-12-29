// 网页版 1:1 对齐 Quiet Horizon 无限画布视口核心（InfiniteCanvas）：
// 1. 独立画布主题作用域（data-canvas-theme: dark/light/eye-care 全浮层联动）+ 0.8px 细点阵 + 可调间距像素网格吸附 + 5%..1500% 缩放；
// 2. 1:1 极简 L0 居中空白画布启动台 + 52px 纯图标 L1 左侧轨（含 🔍 全部功能搜索与 L3 级联）+ 可调宽左侧 LayersPanel 联动避让；
// 3. 左下角 6 键统一 36×36px Quiet Horizon HUD（含可改键双栏快捷键面板）+ 右下角流光玻璃「✨ 与 AI 对话」胶囊 + 右上角总积分与云同步状态；
// 4. 单图/多选 Priority+ 浮动工具条（含 6 向对齐/分布/网格排列、悬停级联更多工具、下载拆分按钮 TGA/序列帧 ZIP/Godot 4 资源包）；
// 5. 纯前端零依赖就地图像加工（交互裁切、任意角度旋转、水平/垂直翻转、透明背景填色、Alpha 杂边修复、拼合精灵表、合并图层）与跨板剪贴板（Ctrl+C/X/V）；
// 6. 严格保留桌面端核心习惯：双击画布节点直接打开工坊/编辑器、默认滚轮平移（Ctrl/⌘+滚轮缩放）、实例级撤销/重做栈与 AABB 视口裁剪。
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bone,
  CheckCircle2,
  CloudUpload,
  FileText,
  Film,
  FolderKanban,
  Grid,
  GripHorizontal,
  Image as ImageIcon,
  Layers,
  LayoutTemplate,
  Lock,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  Table2,
  UserCheck,
  Volume2,
  Zap,
} from "lucide-react";
import { useCanvasWorkbench } from "../context/CanvasWorkbenchContext.js";
import {
  alignCanvasElements,
  arrangeCanvasElements,
  distributeCanvasElements,
  type CanvasAlignment,
  type CanvasDistribution,
} from "../core/canvasArrange.js";
import {
  materializeClipboardElements,
  readCanvasSelectionClipboard,
  writeCanvasSelectionClipboard,
} from "../core/canvasClipboard.js";
import type {
  CanvasCreationModeId,
  CanvasFeatureAction,
  LocalFxWorkshopTab,
} from "../core/canvasFeatureCatalog.js";
import { CanvasHistoryManager } from "../core/canvasHistory.js";
import {
  buildGodotSpriteBundleZip,
  buildStoreZipBytes,
  cropImageLocal,
  encodeRgbaToTgaBytes,
  fetchImagePixelsAndPngBytes,
  fillImageBackgroundLocal,
  flipImageLocal,
  mergeCanvasImagesLocal,
  packImagesToSpritesheetLocal,
  repairImageAlphaLocal,
  rotateImageLocal,
  sliceSpriteSheetFramesToZip,
  triggerBytesDownload,
  type NormalizedCropRect,
  type ZipFileEntry,
} from "../core/canvasImageOps.js";
import {
  findNonOverlappingPlacement,
  type CanvasPendingPlace,
  type CanvasWorldRect,
} from "../core/canvasLayout.js";
import {
  hasVisibleModalOverlay,
  loadCanvasViewportPreferences,
  matchesCanvasKeyBinding,
  resolveCanvasWheelAction,
  saveCanvasViewportPreferences,
  type CanvasThemeId,
  type CanvasViewportPreferences,
} from "../core/canvasShortcuts.js";
import type { MenuAimRect } from "../core/canvasToolbarPriority.js";
import {
  DRAG_CANVAS_IMAGE_MIME,
  type CanonicalCanvasBoard,
  type CanonicalCanvasElement,
  type CanvasDocumentNode,
  type CanvasImageNode,
  type CanvasTableNode,
} from "../types.js";
import { CanvasAllFeaturesModal } from "./CanvasAllFeaturesModal.js";
import { CanvasBottomHud } from "./CanvasBottomHud.js";
import { CanvasContextMenu, type CanvasContextMenuState } from "./CanvasContextMenu.js";
import { CanvasEmptyLaunchpad } from "./CanvasEmptyLaunchpad.js";
import {
  CanvasInlineTransformDock,
  CanvasInPlaceCropOverlay,
  ChatFloatingPillGlyph,
} from "./CanvasInlineImageOverlays.js";
import { CanvasLeftFeatureRail } from "./CanvasLeftFeatureRail.js";
import { CanvasPendingPlaces } from "./CanvasPendingPlaces.js";
import {
  CanvasSelectionToolbar,
  type CanvasLayerDirection,
} from "./CanvasSelectionToolbar.js";
import {
  LAYERS_PANEL_DEFAULT_WIDTH,
  LayersPanel,
} from "./LayersPanel.js";

const MIN_CANVAS_ZOOM = 0.05;
const MAX_CANVAS_ZOOM = 15;
const DOT_GRID_MIN_VISIBLE_ZOOM = 0.5;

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
  readonly initialTab?: LocalFxWorkshopTab;
}

export interface InfiniteCanvasProps {
  readonly board: CanonicalCanvasBoard;
  readonly boards: readonly CanonicalCanvasBoard[];
  readonly onSelectBoard: (boardId: string) => void;
  readonly onChangeBoard: (nextBoard: CanonicalCanvasBoard) => void;
  /** 当外部动作（如拖拽投放素材、导入本地图音）已在服务端原子保存画布时直接同步内存态，避免重复触发防抖写盘 */
  readonly onExternalBoardReplaced?: (nextBoard: CanonicalCanvasBoard) => void;
  readonly onOpenWorkshop: (req: OpenWorkshopRequest) => void;
  readonly onOpenCloudImport: () => void;
  readonly onSyncToCloud?: () => Promise<void>;
  readonly onPullFromCloud?: () => Promise<void>;
  /** 请求视口平滑聚焦并选中指定节点 */
  readonly focusElementRequest?: { readonly id: string; readonly nonce: number } | null;
  /** 当前画布标签页内嵌创作面板是否处于展开状态 */
  readonly xiaomeiOpen?: boolean;
  /** 当前画布标签页创作任务是否处于生成运行中 */
  readonly xiaomeiRunning?: boolean;
  /** 当前右侧创作面板激活的创作模式 */
  readonly activeCreationMode?: CanvasCreationModeId;
  /** 当前创作模式/模板在 L0 启动台左侧显示的精简标签（如 64px · 像素模板） */
  readonly activeCreationModeLabel?: string;
  /** 云账号当前总积分余额（传入数字时在画布右上角极简显示 ⚡ 总积分胶囊） */
  readonly cloudCredits?: number | null;
  /** 点击右上角总积分胶囊时的回调（如打开云账号/积分设置） */
  readonly onClickCloudCredits?: () => void;
  /** 画布上在途的可拖拽 AI 生成占位卡列表 */
  readonly pendingPlaces?: readonly CanvasPendingPlace[];
  readonly onMovePendingPlace?: (
    id: string,
    nextPos: { readonly x: number; readonly y: number },
  ) => void;
  readonly onDismissPendingPlace?: (id: string) => void;
  /** 悬浮内嵌在画布左上角的自定义插槽（对齐网页版内嵌画布多标签胶囊，随左侧图层面板自动平滑右移） */
  readonly topLeftOverlay?: React.ReactNode;
  /** 悬浮内嵌在画布右上角（总积分胶囊右侧）的附加控制胶囊插槽 */
  readonly topRightExtra?: React.ReactNode;
  /** 画布独立主题（dark / light / eye-care）初始化或切换时同步通知外层右侧创作面板 */
  readonly onCanvasThemeChange?: (theme: CanvasThemeId) => void;
  /** 外部（如右侧创作面板底部「全部功能」按钮）请求打开全部功能弹窗的递增序号 */
  readonly openAllFeaturesRequest?: number | null;
}

type ResizeCorner = "nw" | "ne" | "sw" | "se";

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

/** 将浏览器 File 读取为 Base64 并探测图片自然宽高（供拖拽/粘贴/上传本地图片直上画布） */
async function readMediaFileForCanvas(file: File): Promise<{
  readonly filename: string;
  readonly mimeType: string;
  readonly base64Data: string;
  readonly width?: number;
  readonly height?: number;
}> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  const base64Data = btoa(binary);
  const mimeType =
    file.type || (file.name.toLowerCase().endsWith(".wav") ? "audio/wav" : "image/png");

  if (mimeType.startsWith("image/") && typeof Image !== "undefined") {
    const objectUrl = URL.createObjectURL(file);
    try {
      const dims = await new Promise<{ width: number; height: number } | null>((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
        img.onerror = () => resolve(null);
        img.src = objectUrl;
      });
      if (dims && dims.width > 0 && dims.height > 0) {
        return {
          filename: file.name || "pasted.png",
          mimeType,
          base64Data,
          width: dims.width,
          height: dims.height,
        };
      }
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }
  return {
    filename: file.name || (mimeType.startsWith("audio/") ? "audio.wav" : "image.png"),
    mimeType,
    base64Data,
  };
}

function sanitizeDownloadBaseName(raw: string | undefined, fallback: string): string {
  const cleaned = (raw || fallback).replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5]+/gu, "_").replace(/^_+|_+$/gu, "");
  return cleaned || fallback;
}

export function InfiniteCanvas(props: InfiniteCanvasProps): React.ReactElement {
  const {
    board,
    onChangeBoard,
    onExternalBoardReplaced,
    onOpenWorkshop,
    onOpenCloudImport,
    onSyncToCloud,
    onPullFromCloud,
    focusElementRequest,
    activeCreationMode,
    activeCreationModeLabel,
    cloudCredits = null,
    onClickCloudCredits,
    pendingPlaces = [],
    onMovePendingPlace,
    onDismissPendingPlace,
  } = props;
  const { adapter, copy, locale } = useCanvasWorkbench();
  const isZh = locale === "zh-CN";

  const [cloudSyncBusy, setCloudSyncBusy] = useState(false);
  const [savingLibraryNodeId, setSavingLibraryNodeId] = useState<string | null>(null);
  const [savedLibraryNodeId, setSavedLibraryNodeId] = useState<string | null>(null);
  const [dragOverlayKind, setDragOverlayKind] = useState<"library" | "file" | null>(null);
  const [toolMode, setToolMode] = useState<"select" | "pan">("select");
  const [spacePressed, setSpacePressed] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const [layersWidth, setLayersWidth] = useState(LAYERS_PANEL_DEFAULT_WIDTH);
  const [allFeaturesOpen, setAllFeaturesOpen] = useState(false);
  const [playbackPaused, setPlaybackPaused] = useState(false);
  const [pausedAnimIds, setPausedAnimIds] = useState<ReadonlySet<string>>(() => new Set());
  const [isInteracting, setIsInteracting] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [transformBusy, setTransformBusy] = useState(false);
  const [contextMenu, setContextMenu] = useState<CanvasContextMenuState | null>(null);
  const [prefs, setPrefs] = useState<CanvasViewportPreferences>(() =>
    loadCanvasViewportPreferences(),
  );
  const [hasClipboard, setHasClipboard] = useState(() =>
    Boolean(readCanvasSelectionClipboard()),
  );
  const pasteCounterRef = useRef(0);

  // 就地图像裁切 / 旋转 / Alpha 修复状态
  const [cropSession, setCropSession] = useState<{
    readonly elementId: string;
    readonly rect: NormalizedCropRect;
  } | null>(null);
  const [inlineTransform, setInlineTransform] = useState<{
    readonly mode: "rotate" | "alpha";
    readonly elementId: string;
    readonly value: number;
  } | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [viewSize, setViewSize] = useState({ width: 1200, height: 800 });
  const [viewportRect, setViewportRect] = useState<MenuAimRect>({
    left: 0,
    top: 0,
    right: 1200,
    bottom: 800,
  });
  const [pan, setPan] = useState({ x: 80, y: 64 });
  const [zoom, setZoom] = useState(1);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());

  // 实例级撤销/重做栈（按画布板隔离，严禁模块级单例）
  const historyRef = useRef<CanvasHistoryManager>(new CanvasHistoryManager(80));
  const [historyVersion, setHistoryVersion] = useState(0);
  const latestBoardRef = useRef(board);
  latestBoardRef.current = board;

  const lastBoardIdRef = useRef(board.id);
  useEffect(() => {
    if (lastBoardIdRef.current !== board.id) {
      lastBoardIdRef.current = board.id;
      historyRef.current.clear();
      setHistoryVersion((v) => v + 1);
      setSelectedIds(new Set());
      setContextMenu(null);
      setCropSession(null);
      setInlineTransform(null);
    }
  }, [board.id]);

  // 触发带历史栈记录的离散画布编辑
  const commitBoardMutation = useCallback(
    (nextElements: readonly CanonicalCanvasElement[], label?: string) => {
      const current = latestBoardRef.current;
      if (historyRef.current.record(current.elements, nextElements, label)) {
        setHistoryVersion((v) => v + 1);
      }
      onChangeBoard({ ...current, elements: nextElements });
    },
    [onChangeBoard],
  );

  const handleUndo = useCallback(() => {
    const current = latestBoardRef.current;
    const prevElements = historyRef.current.undo(current.elements);
    if (!prevElements) return;
    setHistoryVersion((v) => v + 1);
    onChangeBoard({ ...current, elements: prevElements });
  }, [onChangeBoard]);

  const handleRedo = useCallback(() => {
    const current = latestBoardRef.current;
    const nextElements = historyRef.current.redo(current.elements);
    if (!nextElements) return;
    setHistoryVersion((v) => v + 1);
    onChangeBoard({ ...current, elements: nextElements });
  }, [onChangeBoard]);

  const historyState = useMemo(() => {
    void historyVersion;
    return historyRef.current.getState();
  }, [historyVersion]);

  const updatePrefs = useCallback((patch: Partial<CanvasViewportPreferences>) => {
    setPrefs((prev) => {
      const next: CanvasViewportPreferences = { ...prev, ...patch };
      saveCanvasViewportPreferences(next);
      return next;
    });
  }, []);

  const effectivePanMode = toolMode === "pan" || spacePressed;
  // 开启像素网格时按用户设定的网格间距吸附；隐藏网格时按 1px 自由精确定位
  const snapWorldCoord = useCallback(
    (value: number) => {
      if (prefs.gridVisible && prefs.gridSpacingPx >= 4) {
        return Math.round(value / prefs.gridSpacingPx) * prefs.gridSpacingPx;
      }
      return Math.round(value);
    },
    [prefs.gridSpacingPx, prefs.gridVisible],
  );

  // 拖拽/缩放/框选状态机
  const interactionRef = useRef<
    | {
        readonly mode: "pan";
        readonly startClientX: number;
        readonly startClientY: number;
        readonly origPanX: number;
        readonly origPanY: number;
      }
    | {
        readonly mode: "drag-nodes";
        readonly startClientX: number;
        readonly startClientY: number;
        readonly initialPositions: ReadonlyMap<string, { x: number; y: number }>;
        readonly beforeElements: readonly CanonicalCanvasElement[];
        readonly pointerId: number;
        dragging: boolean;
      }
    | {
        readonly mode: "resize-node";
        readonly elementId: string;
        readonly corner: ResizeCorner;
        readonly startClientX: number;
        readonly startClientY: number;
        readonly origX: number;
        readonly origY: number;
        readonly origWidth: number;
        readonly origHeight: number;
        readonly aspectRatio: number | null;
        readonly beforeElements: readonly CanonicalCanvasElement[];
        moved: boolean;
      }
    | {
        readonly mode: "marquee";
        readonly startWorldX: number;
        readonly startWorldY: number;
        readonly additive: boolean;
        readonly initialSelection: ReadonlySet<string>;
      }
    | null
  >(null);

  const [marqueeWorldRect, setMarqueeWorldRect] = useState<{
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  } | null>(null);

  const syncViewportBounds = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setViewSize({ width: rect.width, height: rect.height });
      setViewportRect({
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
      });
    }
  }, []);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    syncViewportBounds();
    const observer = new ResizeObserver(syncViewportBounds);
    observer.observe(el);
    window.addEventListener("resize", syncViewportBounds);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", syncViewportBounds);
    };
  }, [syncViewportBounds]);

  useEffect(() => {
    adapter.onInteractionBusyChange?.(isInteracting);
  }, [adapter, isInteracting]);

  const focusElementById = useCallback(
    (elementId: string) => {
      const target = latestBoardRef.current.elements.find((e) => e.id === elementId);
      if (!target) return;
      setSelectedIds(new Set([target.id]));
      const nextZoom = Math.max(0.5, Math.min(2, zoom));
      setZoom(nextZoom);
      setPan({
        x: Math.round(viewSize.width / 2 - (target.x + target.width / 2) * nextZoom),
        y: Math.round(viewSize.height / 2 - (target.y + target.height / 2) * nextZoom),
      });
    },
    [viewSize.height, viewSize.width, zoom],
  );

  const lastFocusNonceRef = useRef(-1);
  useEffect(() => {
    if (!focusElementRequest || focusElementRequest.nonce === lastFocusNonceRef.current) return;
    lastFocusNonceRef.current = focusElementRequest.nonce;
    focusElementById(focusElementRequest.id);
  }, [focusElementById, focusElementRequest]);

  // 世界坐标 AABB 视口裁剪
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

  const getViewportCenterWorld = useCallback(() => {
    const rect = viewportRef.current?.getBoundingClientRect();
    return screenToWorld(
      (rect?.left ?? 0) + viewSize.width * 0.5,
      (rect?.top ?? 0) + viewSize.height * 0.48,
    );
  }, [screenToWorld, viewSize.height, viewSize.width]);

  const computeNextNonOverlappingAnchor = useCallback(
    (width = 240, height = 240, preferredNear?: { readonly x: number; readonly y: number }) => {
      const occupied: CanvasWorldRect[] = [
        ...latestBoardRef.current.elements.map((e) => ({
          x: e.x,
          y: e.y,
          width: e.width,
          height: e.height,
        })),
        ...pendingPlaces.map((p) => p.rect),
      ];
      const anchor = preferredNear ?? getViewportCenterWorld();
      const placed = findNonOverlappingPlacement({
        existingRects: occupied,
        width,
        height,
        preferredAnchor: { x: anchor.x - width / 2, y: anchor.y - height / 2 },
      });
      return { x: placed.x, y: placed.y };
    },
    [getViewportCenterWorld, pendingPlaces],
  );

  const fitView = useCallback(() => {
    const activeEls = latestBoardRef.current.elements.filter((e) => !e.hidden);
    if (activeEls.length === 0) {
      setPan({ x: 80, y: 64 });
      setZoom(1);
      return;
    }
    const minX = Math.min(...activeEls.map((e) => e.x));
    const minY = Math.min(...activeEls.map((e) => e.y));
    const maxX = Math.max(...activeEls.map((e) => e.x + e.width));
    const maxY = Math.max(...activeEls.map((e) => e.y + e.height));
    const contentW = Math.max(200, maxX - minX + 160);
    const contentH = Math.max(200, maxY - minY + 160);
    const nextZoom = Math.max(
      0.15,
      Math.min(1.5, Math.min(viewSize.width / contentW, viewSize.height / contentH)),
    );
    setZoom(nextZoom);
    setPan({
      x: Math.round((viewSize.width - (maxX - minX) * nextZoom) / 2 - minX * nextZoom),
      y: Math.round((viewSize.height - (maxY - minY) * nextZoom) / 2 - minY * nextZoom),
    });
  }, [viewSize.height, viewSize.width]);

  const zoomToTarget = useCallback(
    (targetZoom: number) => {
      const nextZoom = Math.max(
        MIN_CANVAS_ZOOM,
        Math.min(MAX_CANVAS_ZOOM, Number(targetZoom.toFixed(3))),
      );
      const cx = viewSize.width / 2;
      const cy = viewSize.height / 2;
      const wx = (cx - pan.x) / zoom;
      const wy = (cy - pan.y) / zoom;
      setZoom(nextZoom);
      setPan({ x: cx - wx * nextZoom, y: cy - wy * nextZoom });
    },
    [pan.x, pan.y, viewSize.height, viewSize.width, zoom],
  );

  // ── 剪贴板复制 / 剪切 / 跨画布粘贴 ──
  const handleCopySelected = useCallback(() => {
    const current = latestBoardRef.current;
    const picked = current.elements.filter((el) => selectedIds.has(el.id) && !el.hidden);
    const written = writeCanvasSelectionClipboard(current.id, picked);
    if (written) {
      pasteCounterRef.current = 0;
      setHasClipboard(true);
    }
  }, [selectedIds]);

  const handleDeleteIds = useCallback(
    (ids: readonly string[]) => {
      if (ids.length === 0) return;
      const delSet = new Set(ids);
      const current = latestBoardRef.current;
      const nextElements = current.elements.filter((el) => !delSet.has(el.id));
      commitBoardMutation(nextElements, "delete");
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
      void adapter.onElementsDeleted?.(current.id, ids);
    },
    [adapter, commitBoardMutation],
  );

  const handleDeleteSelected = useCallback(() => {
    if (selectedIds.size === 0) return;
    handleDeleteIds([...selectedIds]);
  }, [handleDeleteIds, selectedIds]);

  const handleCutSelected = useCallback(() => {
    const current = latestBoardRef.current;
    const picked = current.elements.filter(
      (el) => selectedIds.has(el.id) && !el.hidden && !el.locked,
    );
    if (picked.length === 0) return;
    const written = writeCanvasSelectionClipboard(current.id, picked);
    if (written) {
      pasteCounterRef.current = 0;
      setHasClipboard(true);
      handleDeleteIds(picked.map((p) => p.id));
    }
  }, [handleDeleteIds, selectedIds]);

  const handlePasteFromCanvasClipboard = useCallback(() => {
    const payload = readCanvasSelectionClipboard();
    if (!payload) return false;
    pasteCounterRef.current += 1;
    const current = latestBoardRef.current;
    const clones = materializeClipboardElements({
      payload,
      targetBoardId: current.id,
      existingElements: current.elements,
      targetCenterWorld: getViewportCenterWorld(),
      pasteCountOffset: pasteCounterRef.current,
    });
    if (clones.length === 0) return false;
    commitBoardMutation([...current.elements, ...clones], "paste");
    setSelectedIds(new Set(clones.map((c) => c.id)));
    return true;
  }, [commitBoardMutation, getViewportCenterWorld]);

  // ── 编组 / 副本 / 图层 / 多选排版 ──
  const handleGroupSelected = useCallback(() => {
    const current = latestBoardRef.current;
    const picked = current.elements.filter((el) => selectedIds.has(el.id) && el.type !== "group");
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
      ...current.elements.map((el) =>
        selectedIds.has(el.id) && el.type !== "group" ? { ...el, parentGroupId: groupId } : el,
      ),
    ];
    commitBoardMutation(nextElements, "group");
    setSelectedIds(new Set([groupId]));
  }, [commitBoardMutation, selectedIds]);

  const handleUngroup = useCallback(
    (groupId: string) => {
      const current = latestBoardRef.current;
      const childIds: string[] = [];
      const nextElements = current.elements
        .filter((el) => el.id !== groupId)
        .map((el) => {
          if (el.parentGroupId !== groupId) return el;
          childIds.push(el.id);
          const { parentGroupId: _removed, ...rest } = el;
          return rest as CanonicalCanvasElement;
        });
      commitBoardMutation(nextElements, "ungroup");
      setSelectedIds(new Set(childIds));
    },
    [commitBoardMutation],
  );

  const handleDuplicateSelected = useCallback(() => {
    const current = latestBoardRef.current;
    const picked = current.elements.filter((el) => selectedIds.has(el.id) && el.type !== "group");
    if (picked.length === 0) return;
    const stamp = Date.now().toString(36).slice(-4);
    const maxZ = current.elements.reduce((m, e) => Math.max(m, e.zIndex ?? 0), 0);
    const clones = picked.map((el, idx) => ({
      ...el,
      id: `${el.id}_dup_${stamp}_${idx}`,
      x: el.x + 32,
      y: el.y + 32,
      zIndex: maxZ + idx + 1,
    }));
    commitBoardMutation([...current.elements, ...clones], "duplicate");
    setSelectedIds(new Set(clones.map((c) => c.id)));
  }, [commitBoardMutation, selectedIds]);

  const handleAlignSelected = useCallback(
    (alignment: CanvasAlignment) => {
      const current = latestBoardRef.current;
      const next = alignCanvasElements(current.elements, selectedIds, alignment);
      commitBoardMutation(next, `align-${alignment}`);
    },
    [commitBoardMutation, selectedIds],
  );

  const handleDistributeSelected = useCallback(
    (distribution: CanvasDistribution) => {
      const current = latestBoardRef.current;
      const next = distributeCanvasElements(current.elements, selectedIds, distribution);
      commitBoardMutation(next, `distribute-${distribution}`);
    },
    [commitBoardMutation, selectedIds],
  );

  const handleArrangeSelected = useCallback(
    (opts?: { readonly columns?: number; readonly rows?: number }) => {
      const current = latestBoardRef.current;
      const next = arrangeCanvasElements(current.elements, selectedIds, opts);
      commitBoardMutation(next, "arrange");
    },
    [commitBoardMutation, selectedIds],
  );

  const handleMoveLayer = useCallback(
    (elementId: string, dir: CanvasLayerDirection) => {
      const current = latestBoardRef.current;
      const ordered = [...current.elements].sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0));
      const idx = ordered.findIndex((e) => e.id === elementId);
      if (idx < 0) return;
      const [item] = ordered.splice(idx, 1);
      if (!item) return;
      if (dir === "front") ordered.push(item);
      else if (dir === "back") ordered.unshift(item);
      else if (dir === "forward") ordered.splice(Math.min(ordered.length, idx + 1), 0, item);
      else ordered.splice(Math.max(0, idx - 1), 0, item);

      const zById = new Map<string, number>();
      ordered.forEach((el, i) => zById.set(el.id, i));
      const nextElements = current.elements.map((el) => ({
        ...el,
        zIndex: zById.get(el.id) ?? el.zIndex ?? 0,
      }));
      commitBoardMutation(nextElements, "reorder-layer");
    },
    [commitBoardMutation],
  );

  const handleReorderFromLayersPanel = useCallback(
    (orderedTopToBottomIds: readonly string[]) => {
      const current = latestBoardRef.current;
      const total = orderedTopToBottomIds.length;
      const zById = new Map<string, number>();
      orderedTopToBottomIds.forEach((id, idx) => zById.set(id, total - idx));
      const nextElements = current.elements.map((el) => ({
        ...el,
        zIndex: zById.get(el.id) ?? el.zIndex ?? 0,
      }));
      commitBoardMutation(nextElements, "reorder-layers");
    },
    [commitBoardMutation],
  );

  const handleToggleLock = useCallback(
    (ids: readonly string[]) => {
      const idSet = new Set(ids);
      const current = latestBoardRef.current;
      const allLocked = current.elements
        .filter((e) => idSet.has(e.id))
        .every((e) => Boolean(e.locked));
      const nextElements = current.elements.map((el) =>
        idSet.has(el.id) ? { ...el, locked: !allLocked } : el,
      );
      commitBoardMutation(nextElements, "toggle-lock");
    },
    [commitBoardMutation],
  );

  const handleToggleVisibility = useCallback(
    (ids: readonly string[]) => {
      const idSet = new Set(ids);
      const current = latestBoardRef.current;
      const nextElements = current.elements.map((el) =>
        idSet.has(el.id) ? { ...el, hidden: !el.hidden } : el,
      );
      commitBoardMutation(nextElements, "toggle-visibility");
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const el of nextElements) {
          if (el.hidden) next.delete(el.id);
        }
        return next;
      });
    },
    [commitBoardMutation],
  );

  const handleRenameElement = useCallback(
    (id: string, title: string) => {
      const current = latestBoardRef.current;
      const nextElements = current.elements.map((el) =>
        el.id === id ? { ...el, title } : el,
      );
      commitBoardMutation(nextElements, "rename");
    },
    [commitBoardMutation],
  );

  const handleImportMediaFiles = useCallback(
    async (files: readonly File[], worldAnchor?: { readonly x: number; readonly y: number }) => {
      if (!adapter.importDroppedMedia || files.length === 0) return;
      const accepted = files.filter(
        (f) => f.type.startsWith("image/") || f.type.startsWith("audio/"),
      );
      if (accepted.length === 0) return;
      const base = worldAnchor ?? computeNextNonOverlappingAnchor(240, 240);
      let latestBoard = latestBoardRef.current;
      const addedIds: string[] = [];
      for (let i = 0; i < accepted.length; i += 1) {
        const parsed = await readMediaFileForCanvas(accepted[i]!);
        const res = await adapter.importDroppedMedia({
          boardId: latestBoard.id,
          filename: parsed.filename,
          mimeType: parsed.mimeType,
          base64Data: parsed.base64Data,
          worldX: base.x + i * 40,
          worldY: base.y + i * 32,
          ...(parsed.width ? { width: parsed.width } : {}),
          ...(parsed.height ? { height: parsed.height } : {}),
        });
        latestBoard = res.board;
        if (res.addedElement) addedIds.push(res.addedElement.id);
      }
      if (onExternalBoardReplaced) onExternalBoardReplaced(latestBoard);
      else onChangeBoard(latestBoard);
      if (addedIds.length > 0) setSelectedIds(new Set(addedIds));
    },
    [adapter, computeNextNonOverlappingAnchor, onChangeBoard, onExternalBoardReplaced],
  );

  // 解析节点最佳本地/云端图像地址
  const resolveBestVisualUrl = useCallback(
    (element: CanonicalCanvasElement): string | null => {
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
      if (element.cloudThumbUrl) return adapter.resolveCloudMediaUrl(element.cloudThumbUrl);
      if (element.cloudMediaUrl && element.type !== "audio" && element.type !== "spine") {
        return adapter.resolveCloudMediaUrl(element.cloudMediaUrl);
      }
      if (element.type === "image" && element.media.cloudAssetId) {
        return adapter.resolveCloudMediaUrl(element.media.cloudAssetId);
      }
      return null;
    },
    [adapter],
  );

  /** 将纯前端变形产出的 PNG 落盘为新画布节点（若原图可替换则置于原图右侧并自动选中） */
  const materializeTransformedPng = useCallback(
    async (params: {
      readonly filename: string;
      readonly base64Png: string;
      readonly width: number;
      readonly height: number;
      readonly worldX: number;
      readonly worldY: number;
      readonly frameGrid?: {
        readonly rows: number;
        readonly columns: number;
        readonly frameCount: number;
        readonly fps?: number;
      };
    }) => {
      if (!adapter.importDroppedMedia) return;
      const res = await adapter.importDroppedMedia({
        boardId: latestBoardRef.current.id,
        filename: params.filename,
        mimeType: "image/png",
        base64Data: params.base64Png,
        worldX: params.worldX,
        worldY: params.worldY,
        width: params.width,
        height: params.height,
      });
      let nextBoard = res.board;
      if (params.frameGrid && res.addedElement) {
        nextBoard = {
          ...res.board,
          elements: res.board.elements.map((el) =>
            el.id === res.addedElement!.id && el.type === "image"
              ? {
                  ...el,
                  media: {
                    ...el.media,
                    kind: "animated-image",
                    frameGrid: params.frameGrid,
                  },
                }
              : el,
          ),
        };
        onChangeBoard(nextBoard);
      } else if (onExternalBoardReplaced) {
        onExternalBoardReplaced(nextBoard);
      } else {
        onChangeBoard(nextBoard);
      }
      if (res.addedElement) {
        setSelectedIds(new Set([res.addedElement.id]));
      }
    },
    [adapter, onChangeBoard, onExternalBoardReplaced],
  );

  // ── 纯前端零依赖就地图像变形操作 ──
  const handleFlipImages = useCallback(
    async (elements: readonly CanvasImageNode[], direction: "horizontal" | "vertical") => {
      if (transformBusy || elements.length === 0) return;
      setTransformBusy(true);
      try {
        for (const el of elements) {
          const url = resolveBestVisualUrl(el);
          if (!url) continue;
          const out = await flipImageLocal(url, direction, el.presentation.sampling);
          const pos = computeNextNonOverlappingAnchor(el.width, el.height, {
            x: el.x + el.width + 24,
            y: el.y,
          });
          await materializeTransformedPng({
            filename: `${sanitizeDownloadBaseName(el.title, el.id)}_flip_${direction[0]}.png`,
            base64Png: out.base64Png,
            width: out.width,
            height: out.height,
            worldX: pos.x,
            worldY: pos.y,
          });
        }
      } finally {
        setTransformBusy(false);
      }
    },
    [computeNextNonOverlappingAnchor, materializeTransformedPng, resolveBestVisualUrl, transformBusy],
  );

  const handleFillBackground = useCallback(
    async (el: CanvasImageNode, hexColor: string) => {
      if (transformBusy) return;
      const url = resolveBestVisualUrl(el);
      if (!url) return;
      setTransformBusy(true);
      try {
        const out = await fillImageBackgroundLocal(url, hexColor);
        const pos = computeNextNonOverlappingAnchor(el.width, el.height, {
          x: el.x + el.width + 24,
          y: el.y,
        });
        await materializeTransformedPng({
          filename: `${sanitizeDownloadBaseName(el.title, el.id)}_bg.png`,
          base64Png: out.base64Png,
          width: out.width,
          height: out.height,
          worldX: pos.x,
          worldY: pos.y,
        });
      } finally {
        setTransformBusy(false);
      }
    },
    [computeNextNonOverlappingAnchor, materializeTransformedPng, resolveBestVisualUrl, transformBusy],
  );

  const handleApplyCrop = useCallback(async () => {
    if (!cropSession || transformBusy) return;
    const target = latestBoardRef.current.elements.find(
      (e): e is CanvasImageNode => e.id === cropSession.elementId && e.type === "image",
    );
    if (!target) {
      setCropSession(null);
      return;
    }
    const url = resolveBestVisualUrl(target);
    if (!url) {
      setCropSession(null);
      return;
    }
    setTransformBusy(true);
    try {
      const out = await cropImageLocal(url, cropSession.rect);
      const pos = computeNextNonOverlappingAnchor(
        Math.round(target.width * cropSession.rect.width),
        Math.round(target.height * cropSession.rect.height),
        { x: target.x + target.width + 24, y: target.y },
      );
      await materializeTransformedPng({
        filename: `${sanitizeDownloadBaseName(target.title, target.id)}_crop.png`,
        base64Png: out.base64Png,
        width: out.width,
        height: out.height,
        worldX: pos.x,
        worldY: pos.y,
      });
      setCropSession(null);
    } finally {
      setTransformBusy(false);
    }
  }, [
    computeNextNonOverlappingAnchor,
    cropSession,
    materializeTransformedPng,
    resolveBestVisualUrl,
    transformBusy,
  ]);

  const handleApplyInlineTransform = useCallback(async () => {
    if (!inlineTransform || transformBusy) return;
    const target = latestBoardRef.current.elements.find(
      (e): e is CanvasImageNode => e.id === inlineTransform.elementId && e.type === "image",
    );
    if (!target) {
      setInlineTransform(null);
      return;
    }
    const url = resolveBestVisualUrl(target);
    if (!url) {
      setInlineTransform(null);
      return;
    }
    setTransformBusy(true);
    try {
      const out =
        inlineTransform.mode === "rotate"
          ? await rotateImageLocal(url, inlineTransform.value, target.presentation.sampling)
          : await repairImageAlphaLocal(url, inlineTransform.value);
      const pos = computeNextNonOverlappingAnchor(target.width, target.height, {
        x: target.x + target.width + 24,
        y: target.y,
      });
      await materializeTransformedPng({
        filename: `${sanitizeDownloadBaseName(target.title, target.id)}_${inlineTransform.mode}.png`,
        base64Png: out.base64Png,
        width: out.width,
        height: out.height,
        worldX: pos.x,
        worldY: pos.y,
      });
      setInlineTransform(null);
    } finally {
      setTransformBusy(false);
    }
  }, [
    computeNextNonOverlappingAnchor,
    inlineTransform,
    materializeTransformedPng,
    resolveBestVisualUrl,
    transformBusy,
  ]);

  const handlePackSpritesheet = useCallback(
    async (elements: readonly CanvasImageNode[]) => {
      if (transformBusy || elements.length < 2) return;
      // 按阅读序（上到下、左到右）拼合精灵表
      const sorted = [...elements].sort((a, b) =>
        Math.abs(a.y - b.y) > 40 ? a.y - b.y : a.x - b.x,
      );
      const urls = sorted
        .map((e) => resolveBestVisualUrl(e))
        .filter((u): u is string => Boolean(u));
      if (urls.length < 2) return;
      setTransformBusy(true);
      try {
        const packed = await packImagesToSpritesheetLocal({
          urls,
          sampling: sorted[0]?.presentation.sampling ?? "nearest",
        });
        const maxRight = Math.max(...sorted.map((e) => e.x + e.width));
        const minTop = Math.min(...sorted.map((e) => e.y));
        const pos = computeNextNonOverlappingAnchor(260, 260, { x: maxRight + 32, y: minTop });
        await materializeTransformedPng({
          filename: `spritesheet_${Date.now().toString(36).slice(-4)}.png`,
          base64Png: packed.base64Png,
          width: packed.width,
          height: packed.height,
          worldX: pos.x,
          worldY: pos.y,
          frameGrid: {
            columns: packed.columns,
            rows: packed.rows,
            frameCount: packed.frameCount,
            fps: 10,
          },
        });
      } finally {
        setTransformBusy(false);
      }
    },
    [computeNextNonOverlappingAnchor, materializeTransformedPng, resolveBestVisualUrl, transformBusy],
  );

  const handleMergeImages = useCallback(
    async (elements: readonly CanvasImageNode[]) => {
      if (transformBusy || elements.length < 2) return;
      const ordered = [...elements].sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0));
      const payload = ordered
        .map((el) => {
          const url = resolveBestVisualUrl(el);
          return url
            ? {
                url,
                x: el.x,
                y: el.y,
                width: el.width,
                height: el.height,
                sampling: el.presentation.sampling,
              }
            : null;
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
      if (payload.length < 2) return;
      setTransformBusy(true);
      try {
        const merged = await mergeCanvasImagesLocal(payload);
        const maxRight = Math.max(...ordered.map((e) => e.x + e.width));
        const minTop = Math.min(...ordered.map((e) => e.y));
        const pos = computeNextNonOverlappingAnchor(260, 260, { x: maxRight + 32, y: minTop });
        await materializeTransformedPng({
          filename: `merged_${Date.now().toString(36).slice(-4)}.png`,
          base64Png: merged.base64Png,
          width: merged.width,
          height: merged.height,
          worldX: pos.x,
          worldY: pos.y,
        });
      } finally {
        setTransformBusy(false);
      }
    },
    [computeNextNonOverlappingAnchor, materializeTransformedPng, resolveBestVisualUrl, transformBusy],
  );

  // ── 多格式导出（原图 PNG / TGA / 序列帧 ZIP / Godot 4 资源包 / 多选批量打包 ZIP） ──
  const handleDownloadElement = useCallback(
    (el: CanonicalCanvasElement) => {
      const url = resolveBestVisualUrl(el);
      if (!url) return;
      const link = document.createElement("a");
      link.href = url;
      link.download = `${sanitizeDownloadBaseName(el.title, el.id)}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
    },
    [resolveBestVisualUrl],
  );

  const handleExportTga = useCallback(
    async (el: CanvasImageNode) => {
      if (exportBusy) return;
      const url = resolveBestVisualUrl(el);
      if (!url) return;
      setExportBusy(true);
      try {
        const { rgba, width, height } = await fetchImagePixelsAndPngBytes(url);
        const tgaBytes = encodeRgbaToTgaBytes(rgba, width, height);
        triggerBytesDownload(tgaBytes, `${sanitizeDownloadBaseName(el.title, el.id)}.tga`);
      } finally {
        setExportBusy(false);
      }
    },
    [exportBusy, resolveBestVisualUrl],
  );

  const handleExportFrameSequenceZip = useCallback(
    async (el: CanvasImageNode) => {
      if (exportBusy || !el.media.frameGrid) return;
      const url = resolveBestVisualUrl(el);
      if (!url) return;
      setExportBusy(true);
      try {
        const zip = await sliceSpriteSheetFramesToZip({
          url,
          baseName: sanitizeDownloadBaseName(el.title, el.id),
          rows: el.media.frameGrid.rows,
          columns: el.media.frameGrid.columns,
          frameCount: el.media.frameGrid.frameCount,
        });
        triggerBytesDownload(
          zip,
          `${sanitizeDownloadBaseName(el.title, el.id)}_frames.zip`,
          "application/zip",
        );
      } finally {
        setExportBusy(false);
      }
    },
    [exportBusy, resolveBestVisualUrl],
  );

  const handleExportGodotBundle = useCallback(
    async (elements: readonly CanvasImageNode[]) => {
      if (exportBusy || elements.length === 0) return;
      setExportBusy(true);
      try {
        if (elements.length === 1) {
          const el = elements[0]!;
          const url = resolveBestVisualUrl(el);
          if (!url) return;
          const { pngBytes, width, height } = await fetchImagePixelsAndPngBytes(url);
          const baseName = sanitizeDownloadBaseName(el.title, el.id);
          const zip = buildGodotSpriteBundleZip({
            baseName,
            pngBytes,
            width,
            height,
            sampling: el.presentation.sampling,
            frameGrid: el.media.frameGrid,
          });
          triggerBytesDownload(zip, `${baseName}_godot4.zip`, "application/zip");
          return;
        }
        // 多选批量导出为统一 Godot 4 ZIP 包
        const entries: ZipFileEntry[] = [];
        for (let i = 0; i < elements.length; i += 1) {
          const el = elements[i]!;
          const url = resolveBestVisualUrl(el);
          if (!url) continue;
          const { pngBytes, width, height } = await fetchImagePixelsAndPngBytes(url);
          const baseName = `${sanitizeDownloadBaseName(el.title, el.id)}_${i + 1}`;
          entries.push({ name: `${baseName}/${baseName}.png`, bytes: pngBytes });
          const encoder = new TextEncoder();
          entries.push({
            name: `${baseName}/${baseName}.png.import`,
            bytes: encoder.encode(
              `[remap]\nimporter="texture"\ntype="CompressedTexture2D"\n\n[params]\ncompress/mode=0\nmipmaps/generate=false\nprocess/fix_alpha_border=${
                el.presentation.sampling === "nearest" ? "false" : "true"
              }\n# ${width}x${height}\n`,
            ),
          });
        }
        if (entries.length > 0) {
          triggerBytesDownload(
            buildStoreZipBytes(entries),
            `meowa_godot4_batch_${elements.length}.zip`,
            "application/zip",
          );
        }
      } finally {
        setExportBusy(false);
      }
    },
    [exportBusy, resolveBestVisualUrl],
  );

  const handleDownloadBatchZip = useCallback(
    async (elements: readonly CanvasImageNode[]) => {
      if (exportBusy || elements.length === 0) return;
      setExportBusy(true);
      try {
        const entries: ZipFileEntry[] = [];
        for (let i = 0; i < elements.length; i += 1) {
          const el = elements[i]!;
          const url = resolveBestVisualUrl(el);
          if (!url) continue;
          const { pngBytes } = await fetchImagePixelsAndPngBytes(url);
          entries.push({
            name: `${sanitizeDownloadBaseName(el.title, el.id)}_${String(i + 1).padStart(2, "0")}.png`,
            bytes: pngBytes,
          });
        }
        if (entries.length > 0) {
          triggerBytesDownload(
            buildStoreZipBytes(entries),
            `meowa_assets_${elements.length}.zip`,
            "application/zip",
          );
        }
      } finally {
        setExportBusy(false);
      }
    },
    [exportBusy, resolveBestVisualUrl],
  );

  // ── 全局快捷键（撤销/重做、跨板复制/剪切/粘贴、Ctrl+K 全部功能、网格/适配/缩放） ──
  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      const tag = el?.tagName;
      return (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        Boolean(el?.isContentEditable)
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || hasVisibleModalOverlay()) return;
      if (e.code === "Space" && !e.repeat) {
        setSpacePressed(true);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setAllFeaturesOpen((v) => !v);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
        if (selectedIds.size > 0) {
          e.preventDefault();
          handleCopySelected();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "x") {
        if (selectedIds.size > 0) {
          e.preventDefault();
          handleCutSelected();
        }
        return;
      }

      if (matchesCanvasKeyBinding(e, prefs.bindings.toggle_grid)) {
        e.preventDefault();
        updatePrefs({ gridVisible: !prefs.gridVisible });
        return;
      }
      if (matchesCanvasKeyBinding(e, prefs.bindings.fit_canvas)) {
        e.preventDefault();
        fitView();
        return;
      }
      if (matchesCanvasKeyBinding(e, prefs.bindings.zoom_in)) {
        e.preventDefault();
        zoomToTarget(zoom * 1.2);
        return;
      }
      if (matchesCanvasKeyBinding(e, prefs.bindings.zoom_out)) {
        e.preventDefault();
        zoomToTarget(zoom * 0.82);
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === "/") {
          e.preventDefault();
          setAllFeaturesOpen(true);
          return;
        }
        if (e.key.toLowerCase() === "v") {
          setToolMode("select");
          return;
        }
        if (e.key.toLowerCase() === "h") {
          setToolMode("pan");
          return;
        }
        if (e.key === "Escape") {
          if (cropSession) {
            setCropSession(null);
            return;
          }
          if (inlineTransform) {
            setInlineTransform(null);
            return;
          }
          setSelectedIds(new Set());
          setContextMenu(null);
          return;
        }
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "g") {
        e.preventDefault();
        handleGroupSelected();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
        e.preventDefault();
        handleDuplicateSelected();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelectedIds(
          new Set(latestBoardRef.current.elements.filter((el) => !el.hidden).map((el) => el.id)),
        );
      } else if ((e.ctrlKey || e.metaKey) && e.key === "0") {
        e.preventDefault();
        fitView();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedIds.size > 0 && !cropSession) {
          e.preventDefault();
          handleDeleteSelected();
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePressed(false);
    };

    const onPaste = (e: ClipboardEvent) => {
      if (isTypingTarget(e.target) || hasVisibleModalOverlay()) return;
      const items = Array.from(e.clipboardData?.items ?? []);
      const mediaFiles = items
        .filter(
          (it) =>
            it.kind === "file" &&
            (it.type.startsWith("image/") || it.type.startsWith("audio/")),
        )
        .map((it) => it.getAsFile())
        .filter((f): f is File => Boolean(f));
      if (mediaFiles.length > 0 && adapter.importDroppedMedia) {
        e.preventDefault();
        void handleImportMediaFiles(mediaFiles);
        return;
      }
      if (handlePasteFromCanvasClipboard()) {
        e.preventDefault();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("paste", onPaste);
    };
  }, [
    adapter.importDroppedMedia,
    cropSession,
    fitView,
    handleCopySelected,
    handleCutSelected,
    handleDeleteSelected,
    handleDuplicateSelected,
    handleGroupSelected,
    handleImportMediaFiles,
    handlePasteFromCanvasClipboard,
    handleRedo,
    handleUndo,
    inlineTransform,
    prefs.bindings.fit_canvas,
    prefs.bindings.toggle_grid,
    prefs.bindings.zoom_in,
    prefs.bindings.zoom_out,
    prefs.gridVisible,
    selectedIds.size,
    updatePrefs,
    zoom,
    zoomToTarget,
  ]);

  const addNodeNonOverlapping = useCallback(
    (
      width: number,
      height: number,
      factory: (wx: number, wy: number, suffix: string) => CanonicalCanvasElement,
    ) => {
      const suffix = Date.now().toString(36).slice(-5);
      const pos = computeNextNonOverlappingAnchor(width, height);
      const current = latestBoardRef.current;
      const maxZ = current.elements.reduce((m, e) => Math.max(m, e.zIndex ?? 0), 0);
      const created = {
        ...factory(pos.x, pos.y, suffix),
        zIndex: maxZ + 1,
      };
      commitBoardMutation([...current.elements, created], "add-node");
      setSelectedIds(new Set([created.id]));
      return created;
    },
    [commitBoardMutation, computeNextNonOverlappingAnchor],
  );

  const createQuickLocalNode = useCallback(
    (
      kind: "pixel" | "anim" | "document" | "table" | "audio" | "ui" | "map" | "spine",
      initialTab?: LocalFxWorkshopTab,
    ) => {
      if (kind === "pixel") {
        const node = addNodeNonOverlapping(
          200,
          200,
          (wx, wy, s): CanvasImageNode => ({
            id: `spr_${s}`,
            type: "image",
            title: `Pixel Sprite ${s}`,
            x: wx,
            y: wy,
            width: 200,
            height: 200,
            media: { kind: "static-image", revision: 1, naturalWidth: 32, naturalHeight: 32 },
            presentation: { sampling: "nearest" },
            workspaceBinding: { schemaVersion: 1, relativePath: `assets/sprites/spr_${s}/spr_${s}.png` },
          }),
        );
        onOpenWorkshop({ kind: initialTab ? "local-fx" : "pixel", node, initialTab });
      } else if (kind === "anim") {
        const node = addNodeNonOverlapping(
          210,
          210,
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
      } else if (kind === "document") {
        const node = addNodeNonOverlapping(
          320,
          220,
          (wx, wy, s): CanvasDocumentNode => ({
            id: `doc_${s}`,
            type: "document",
            title: `Design Note ${s}`,
            x: wx,
            y: wy,
            width: 320,
            height: 220,
            document: { schemaVersion: 1, readonlyPreviewExcerpt: "# New Design Section\n" },
            workspaceBinding: { schemaVersion: 1, relativePath: `design/note_${s}.md` },
          }),
        );
        onOpenWorkshop({ kind: "document", node });
      } else if (kind === "table") {
        const node = addNodeNonOverlapping(
          360,
          220,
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
            workspaceBinding: { schemaVersion: 1, relativePath: `data/table_${s}.table.json` },
          }),
        );
        onOpenWorkshop({ kind: "table", node });
      } else if (kind === "audio") {
        const node = addNodeNonOverlapping(220, 120, (wx, wy, s) => ({
          id: `sfx_${s}`,
          type: "audio",
          title: `8-bit SFX ${s}`,
          x: wx,
          y: wy,
          width: 220,
          height: 120,
          payload: { preset: "jump" },
          workspaceBinding: { schemaVersion: 1, relativePath: `meowa/audio/sfx_${s}/sfx_${s}.wav` },
        }));
        onOpenWorkshop({ kind: "audio", node });
      } else if (kind === "ui") {
        const node = addNodeNonOverlapping(250, 170, (wx, wy, s) => ({
          id: `hud_${s}`,
          type: "ui",
          title: `Game HUD ${s}`,
          x: wx,
          y: wy,
          width: 250,
          height: 170,
          payload: { widgetCount: 3 },
          workspaceBinding: { schemaVersion: 1, relativePath: `meowa/ui/hud_${s}/hud_${s}.tscn` },
        }));
        onOpenWorkshop({ kind: "ui", node });
      } else if (kind === "map") {
        const node = addNodeNonOverlapping(250, 180, (wx, wy, s) => ({
          id: `map_${s}`,
          type: "map",
          title: `Dual-Grid Map ${s}`,
          x: wx,
          y: wy,
          width: 250,
          height: 180,
          payload: { cols: 12, rows: 8 },
          workspaceBinding: { schemaVersion: 1, relativePath: `assets/sprites/map_${s}/map_${s}.png` },
        }));
        onOpenWorkshop({ kind: "map", node });
      } else {
        const node = addNodeNonOverlapping(220, 200, (wx, wy, s) => ({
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
      }
    },
    [addNodeNonOverlapping, onOpenWorkshop],
  );

  const selectedElements = useMemo(
    () => board.elements.filter((el) => selectedIds.has(el.id) && !el.hidden),
    [board.elements, selectedIds],
  );
  const selectedImageElements = useMemo(
    () => selectedElements.filter((el): el is CanvasImageNode => el.type === "image"),
    [selectedElements],
  );

  // 统一路由 L0 启动台、L1 左侧轨与「全部功能」弹窗动作
  const handleFeatureAction = useCallback(
    (action: CanvasFeatureAction) => {
      const anchor = computeNextNonOverlappingAnchor(240, 240);
      switch (action.kind) {
        case "trigger-upload":
          fileInputRef.current?.click();
          return;
        case "open-cloud-import":
          onOpenCloudImport();
          return;
        case "create-local-node":
          createQuickLocalNode(action.nodeKind);
          return;
        case "open-local-workshop": {
          const pickedImg = selectedImageElements[0];
          if (action.workshop === "local-fx") {
            if (pickedImg) {
              onOpenWorkshop({
                kind: "local-fx",
                node: pickedImg,
                initialTab: action.initialTab,
              });
            } else {
              const firstImg = latestBoardRef.current.elements.find(
                (e): e is CanvasImageNode => e.type === "image",
              );
              if (firstImg) {
                onOpenWorkshop({
                  kind: "local-fx",
                  node: firstImg,
                  initialTab: action.initialTab,
                });
              } else {
                createQuickLocalNode("pixel", action.initialTab);
              }
            }
            return;
          }
          if (action.workshop === "pixel" && pickedImg) {
            onOpenWorkshop({ kind: "pixel", node: pickedImg });
            return;
          }
          if (action.workshop === "anim" && pickedImg) {
            onOpenWorkshop({ kind: "anim", node: pickedImg });
            return;
          }
          createQuickLocalNode(action.workshop);
          return;
        }
        case "run-image-tool": {
          const targetImg =
            selectedImageElements[0] ??
            latestBoardRef.current.elements.find(
              (e): e is CanvasImageNode => e.type === "image",
            );
          if (targetImg && adapter.onRunImageTool) {
            adapter.onRunImageTool({
              boardId: board.id,
              tool: action.tool,
              element: targetImg,
              worldAnchor: { x: targetImg.x + targetImg.width + 32, y: targetImg.y },
            });
            return;
          }
          adapter.onLaunchCreationMode?.({
            boardId: board.id,
            mode: action.tool === "image-edit" ? "image-edit" : "general",
            workflow: action.tool,
            openSettings: true,
            worldAnchor: anchor,
          });
          return;
        }
        case "open-creation-mode": {
          if (adapter.onLaunchCreationMode) {
            adapter.onLaunchCreationMode({
              boardId: board.id,
              mode: action.mode,
              ...(action.workflow ? { workflow: action.workflow } : {}),
              ...(action.openSettings ? { openSettings: true } : {}),
              ...(selectedImageElements.length > 0
                ? { referenceElementIds: selectedImageElements.map((e) => e.id) }
                : {}),
              ...(isZh && action.prefillPromptZh
                ? { prefillPrompt: action.prefillPromptZh }
                : !isZh && action.prefillPromptEn
                  ? { prefillPrompt: action.prefillPromptEn }
                  : {}),
              worldAnchor: anchor,
            });
            return;
          }
          adapter.onOpenXiaomeiAgent?.({
            boardId: board.id,
            ...(selectedImageElements.length > 0
              ? { referenceElementIds: selectedImageElements.map((e) => e.id) }
              : {}),
          });
        }
      }
    },
    [
      adapter,
      board.id,
      computeNextNonOverlappingAnchor,
      createQuickLocalNode,
      isZh,
      onOpenCloudImport,
      onOpenWorkshop,
      selectedImageElements,
    ],
  );

  const handleMentionSelected = useCallback(() => {
    if (!adapter.onInsertChatMention || selectedIds.size === 0) return;
    const mentions = latestBoardRef.current.elements
      .filter((el) => selectedIds.has(el.id))
      .map((el) => {
        const refTarget = el.workspaceBinding?.relativePath ?? el.type;
        return `@canvas:${el.id}(${el.title ?? el.id} -> ${refTarget})`;
      });
    if (mentions.length > 0) {
      adapter.onInsertChatMention(mentions.join(" "));
    }
  }, [adapter, selectedIds]);

  const handleSendSelectedToVideoAgent = useCallback(() => {
    if (!adapter.onInsertChatMention || selectedIds.size === 0) return;
    const activeBoardId = latestBoardRef.current.id;
    const uris = latestBoardRef.current.elements
      .filter((el) => selectedIds.has(el.id))
      .map((el) => `canvas://${activeBoardId}/${el.id}`);
    if (uris.length === 0) return;
    const promptToken = isZh
      ? `请使用这些画布资产（${uris.join(" ")}）为我制作一个 30 秒中英双语游戏宣传片（先出 720p 草稿与抽帧质检）。`
      : `Create a 30s bilingual (zh-CN + en) game trailer using these canvas assets (${uris.join(" ")}) — start with a 720p draft and audit report.`;
    adapter.onInsertChatMention(promptToken);
  }, [adapter, isZh, selectedIds]);

  // 严格保留双击打开对应工坊/编辑器
  const activateNodePrimaryAction = useCallback(
    (el: CanonicalCanvasElement) => {
      if (el.type === "document") onOpenWorkshop({ kind: "document", node: el });
      else if (el.type === "table") onOpenWorkshop({ kind: "table", node: el });
      else if (el.type === "image") {
        onOpenWorkshop({
          kind: el.media.kind === "animated-image" || el.media.frameGrid ? "anim" : "pixel",
          node: el,
        });
      } else if (el.type === "spine") onOpenWorkshop({ kind: "spine", node: el });
      else if (el.type === "audio") onOpenWorkshop({ kind: "audio", node: el });
      else if (el.type === "ui") onOpenWorkshop({ kind: "ui", node: el });
      else if (el.type === "map") onOpenWorkshop({ kind: "map", node: el });
      else if (el.type === "scene-entry") {
        adapter.onJumpToSceneEntry?.(el.sceneEntry.engine, el.sceneEntry.targetPath);
      } else if (el.type !== "group") {
        onOpenWorkshop({ kind: "web-node", node: el });
      }
    },
    [adapter, onOpenWorkshop],
  );

  const handleSaveElementToLibrary = useCallback(
    (el: CanonicalCanvasElement) => {
      if (!adapter.saveElementToPersonalLibrary) return;
      setSavingLibraryNodeId(el.id);
      void adapter
        .saveElementToPersonalLibrary(board.id, el.id)
        .then(() => {
          setSavedLibraryNodeId(el.id);
          window.setTimeout(() => {
            setSavedLibraryNodeId((cur) => (cur === el.id ? null : cur));
          }, 2200);
        })
        .catch(() => undefined)
        .finally(() => setSavingLibraryNodeId(null));
    },
    [adapter, board.id],
  );

  const selectionScreenRect = useMemo<MenuAimRect | null>(() => {
    if (selectedElements.length === 0) return null;
    const minX = Math.min(...selectedElements.map((e) => e.x));
    const minY = Math.min(...selectedElements.map((e) => e.y));
    const maxX = Math.max(...selectedElements.map((e) => e.x + e.width));
    const maxY = Math.max(...selectedElements.map((e) => e.y + e.height));
    return {
      left: viewportRect.left + pan.x + minX * zoom,
      top: viewportRect.top + pan.y + minY * zoom,
      right: viewportRect.left + pan.x + maxX * zoom,
      bottom: viewportRect.top + pan.y + maxY * zoom,
    };
  }, [pan.x, pan.y, selectedElements, viewportRect.left, viewportRect.top, zoom]);

  const isCreationPanelOpen = Boolean(props.xiaomeiOpen ?? adapter.xiaomeiOpen);
  const isCreationPanelBusy =
    Boolean(props.xiaomeiRunning ?? adapter.xiaomeiRunning) || pendingPlaces.length > 0;
  const gridStepScreen = Math.max(8, prefs.gridSpacingPx * zoom);
  const leftOverlayOffsetPx = layersOpen ? layersWidth + 12 : 0;
  const safeLeftOverlayPx = leftOverlayOffsetPx + 76;
  const showDotGrid = !prefs.gridVisible && zoom >= DOT_GRID_MIN_VISIBLE_ZOOM;

  // 将当前画布主题同步给宿主右侧创作面板（保持画布与 RightChatPanel 100% 同色系）
  const onCanvasThemeChangeRef = useRef(props.onCanvasThemeChange);
  onCanvasThemeChangeRef.current = props.onCanvasThemeChange;
  useEffect(() => {
    onCanvasThemeChangeRef.current?.(prefs.canvasTheme);
  }, [prefs.canvasTheme]);

  // 响应外部（如右侧创作面板「全部功能」按钮）打开全部功能弹窗请求
  const lastAllFeaturesReqRef = useRef<number | null>(null);
  useEffect(() => {
    if (
      typeof props.openAllFeaturesRequest === "number" &&
      props.openAllFeaturesRequest > 0 &&
      props.openAllFeaturesRequest !== lastAllFeaturesReqRef.current
    ) {
      lastAllFeaturesReqRef.current = props.openAllFeaturesRequest;
      setAllFeaturesOpen(true);
    }
  }, [props.openAllFeaturesRequest]);

  return (
    <div
      data-canvas-theme={prefs.canvasTheme}
      className="relative flex h-full w-full flex-col overflow-hidden select-none"
    >
      {/* 隐藏的本地图片/音频导入 input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/png,image/webp,image/gif,image/jpeg,audio/wav,audio/ogg,audio/mpeg"
        className="hidden"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (picked.length > 0) void handleImportMediaFiles(picked);
        }}
      />

      {/* 全出血无限画布视口主舞台 */}
      <div
        ref={viewportRef}
        data-canvas-stage="true"
        data-canvas-theme={prefs.canvasTheme}
        onContextMenu={(e) => {
          e.preventDefault();
          setContextMenu({ x: e.clientX, y: e.clientY, targetElement: null });
        }}
        onWheel={(e) => {
          e.preventDefault();
          const wheelAction = resolveCanvasWheelAction(e.nativeEvent, prefs.wheelMode);
          if (wheelAction === "zoom") {
            const rect = e.currentTarget.getBoundingClientRect();
            const mx = e.clientX - rect.left;
            const my = e.clientY - rect.top;
            const deltaFactor = e.deltaY < 0 ? 1.12 : 0.89;
            const nextZoom = Math.max(
              MIN_CANVAS_ZOOM,
              Math.min(MAX_CANVAS_ZOOM, Number((zoom * deltaFactor).toFixed(3))),
            );
            const wx = (mx - pan.x) / zoom;
            const wy = (my - pan.y) / zoom;
            setZoom(nextZoom);
            setPan({ x: mx - wx * nextZoom, y: my - wy * nextZoom });
          } else if (wheelAction === "horizontal-pan") {
            const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
            setPan((prev) => ({ x: prev.x - delta, y: prev.y }));
          } else {
            setPan((prev) => ({ x: prev.x - e.deltaX, y: prev.y - e.deltaY }));
          }
        }}
        onPointerDown={(e) => {
          setContextMenu(null);
          if (e.button === 1 || effectivePanMode) {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            setIsInteracting(true);
            interactionRef.current = {
              mode: "pan",
              startClientX: e.clientX,
              startClientY: e.clientY,
              origPanX: pan.x,
              origPanY: pan.y,
            };
            return;
          }
          if (e.button !== 0 || e.target !== e.currentTarget) return;
          // 空白左键拖拽直接拉框多选
          e.currentTarget.setPointerCapture(e.pointerId);
          setIsInteracting(true);
          setCropSession(null);
          setInlineTransform(null);
          const w = screenToWorld(e.clientX, e.clientY);
          const additive = e.shiftKey;
          if (!additive) {
            setSelectedIds(new Set());
          }
          interactionRef.current = {
            mode: "marquee",
            startWorldX: w.x,
            startWorldY: w.y,
            additive,
            initialSelection: additive ? new Set(selectedIds) : new Set(),
          };
          setMarqueeWorldRect({ x: w.x, y: w.y, width: 0, height: 0 });
        }}
        onPointerMove={(e) => {
          const act = interactionRef.current;
          if (!act) return;
          if (act.mode === "pan") {
            setPan({
              x: act.origPanX + (e.clientX - act.startClientX),
              y: act.origPanY + (e.clientY - act.startClientY),
            });
          } else if (act.mode === "resize-node") {
            const dxWorld = (e.clientX - act.startClientX) / zoom;
            const dyWorld = (e.clientY - act.startClientY) / zoom;
            const snapDim = (v: number, min: number) => Math.max(min, snapWorldCoord(v));
            let nextX = act.origX;
            let nextY = act.origY;
            let nextW = act.origWidth;
            let nextH = act.origHeight;

            if (act.corner === "se") {
              nextW = snapDim(act.origWidth + dxWorld, 32);
              nextH =
                act.aspectRatio && !e.shiftKey
                  ? Math.max(32, Math.round(nextW / act.aspectRatio))
                  : snapDim(act.origHeight + dyWorld, 32);
            } else if (act.corner === "sw") {
              nextW = snapDim(act.origWidth - dxWorld, 32);
              nextX = act.origX + (act.origWidth - nextW);
              nextH =
                act.aspectRatio && !e.shiftKey
                  ? Math.max(32, Math.round(nextW / act.aspectRatio))
                  : snapDim(act.origHeight + dyWorld, 32);
            } else if (act.corner === "ne") {
              nextW = snapDim(act.origWidth + dxWorld, 32);
              nextH =
                act.aspectRatio && !e.shiftKey
                  ? Math.max(32, Math.round(nextW / act.aspectRatio))
                  : snapDim(act.origHeight - dyWorld, 32);
              nextY = act.origY + (act.origHeight - nextH);
            } else {
              nextW = snapDim(act.origWidth - dxWorld, 32);
              nextH =
                act.aspectRatio && !e.shiftKey
                  ? Math.max(32, Math.round(nextW / act.aspectRatio))
                  : snapDim(act.origHeight - dyWorld, 32);
              nextX = act.origX + (act.origWidth - nextW);
              nextY = act.origY + (act.origHeight - nextH);
            }
            act.moved = true;
            onChangeBoard({
              ...latestBoardRef.current,
              elements: latestBoardRef.current.elements.map((el) =>
                el.id === act.elementId && !el.locked
                  ? { ...el, x: nextX, y: nextY, width: nextW, height: nextH }
                  : el,
              ),
            });
          } else if (act.mode === "drag-nodes") {
            if (!act.dragging) {
              const dist = Math.hypot(e.clientX - act.startClientX, e.clientY - act.startClientY);
              if (dist < 4) return;
              act.dragging = true;
              setIsInteracting(true);
              try {
                viewportRef.current?.setPointerCapture(act.pointerId);
              } catch {
                // 指针已释放时忽略
              }
            }
            const dxWorld = (e.clientX - act.startClientX) / zoom;
            const dyWorld = (e.clientY - act.startClientY) / zoom;
            onChangeBoard({
              ...latestBoardRef.current,
              elements: latestBoardRef.current.elements.map((el) => {
                const init = act.initialPositions.get(el.id);
                if (!init || el.locked) return el;
                return {
                  ...el,
                  x: snapWorldCoord(init.x + dxWorld),
                  y: snapWorldCoord(init.y + dyWorld),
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
            if (rw > 3 || rh > 3) {
              const hit = new Set<string>(act.initialSelection);
              for (const el of latestBoardRef.current.elements) {
                if (el.hidden) continue;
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
          }
        }}
        onPointerUp={() => {
          const act = interactionRef.current;
          if (act?.mode === "drag-nodes" && act.dragging) {
            if (
              historyRef.current.record(act.beforeElements, latestBoardRef.current.elements, "move")
            ) {
              setHistoryVersion((v) => v + 1);
            }
          } else if (act?.mode === "resize-node" && act.moved) {
            if (
              historyRef.current.record(
                act.beforeElements,
                latestBoardRef.current.elements,
                "resize",
              )
            ) {
              setHistoryVersion((v) => v + 1);
            }
          }
          interactionRef.current = null;
          setMarqueeWorldRect(null);
          setIsInteracting(false);
        }}
        onDragOver={(e) => {
          const types = Array.from(e.dataTransfer.types);
          if (
            adapter.dropPersonalLibraryItem &&
            types.includes("application/x-meowa-library-item")
          ) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            if (dragOverlayKind !== "library") setDragOverlayKind("library");
            return;
          }
          if (adapter.importDroppedMedia && types.includes("Files")) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            if (dragOverlayKind !== "file") setDragOverlayKind("file");
          }
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          setDragOverlayKind(null);
        }}
        onDrop={(e) => {
          setDragOverlayKind(null);
          const world = screenToWorld(e.clientX, e.clientY);
          const rawLib = e.dataTransfer.getData("application/x-meowa-library-item");
          if (rawLib && adapter.dropPersonalLibraryItem) {
            e.preventDefault();
            try {
              const parsed = JSON.parse(rawLib) as { itemId?: string };
              if (!parsed?.itemId) return;
              void adapter
                .dropPersonalLibraryItem({
                  itemId: parsed.itemId,
                  boardId: board.id,
                  worldX: world.x,
                  worldY: world.y,
                })
                .then((res) => {
                  if (onExternalBoardReplaced) onExternalBoardReplaced(res.board);
                  else onChangeBoard(res.board);
                  if (res.addedElementId) setSelectedIds(new Set([res.addedElementId]));
                })
                .catch(() => undefined);
            } catch {
              // 忽略非法拖拽载荷
            }
            return;
          }
          const files = Array.from(e.dataTransfer.files ?? []);
          if (files.length > 0 && adapter.importDroppedMedia) {
            e.preventDefault();
            void handleImportMediaFiles(files, world);
          }
        }}
        className={`relative flex-1 overflow-hidden ${effectivePanMode ? "cursor-grab active:cursor-grabbing" : ""}`}
        style={{
          backgroundColor: "var(--qh-canvas-bg)",
          backgroundImage: prefs.gridVisible
            ? "linear-gradient(to right, var(--qh-canvas-grid) 1px, transparent 1px), linear-gradient(to bottom, var(--qh-canvas-grid) 1px, transparent 1px)"
            : showDotGrid
              ? "radial-gradient(circle, var(--qh-canvas-dot) 0.85px, transparent 0.85px)"
              : "none",
          backgroundSize: prefs.gridVisible
            ? `${gridStepScreen}px ${gridStepScreen}px`
            : `${Math.max(12, Math.round(20 * zoom))}px ${Math.max(12, Math.round(20 * zoom))}px`,
          backgroundPosition: `${pan.x}px ${pan.y}px`,
        }}
      >
        {/* 世界坐标变换层 */}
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
            const isMediaSurface = el.type === "image";
            const isSingleSelected = selected && selectedElements.length === 1;
            const isCroppingThis = cropSession?.elementId === el.id && el.type === "image";
            const invScale = 1 / Math.max(0.05, zoom);
            const handleScale = `scale(${invScale.toFixed(4)})`;
            const corners: ReadonlyArray<{
              readonly id: ResizeCorner;
              readonly posClass: string;
              readonly cursorClass: string;
            }> = [
              { id: "nw", posClass: "-top-1.5 -left-1.5", cursorClass: "cursor-nwse-resize" },
              { id: "ne", posClass: "-top-1.5 -right-1.5", cursorClass: "cursor-nesw-resize" },
              { id: "sw", posClass: "-bottom-1.5 -left-1.5", cursorClass: "cursor-nesw-resize" },
              { id: "se", posClass: "-bottom-1.5 -right-1.5", cursorClass: "cursor-nwse-resize" },
            ];

            return (
              <div
                key={el.id}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (!selectedIds.has(el.id)) {
                    setSelectedIds(new Set([el.id]));
                  }
                  setContextMenu({ x: e.clientX, y: e.clientY, targetElement: el });
                }}
                onPointerDown={(e) => {
                  if (effectivePanMode || e.button === 1 || e.button !== 0 || isCroppingThis) return;
                  e.stopPropagation();
                  setContextMenu(null);
                  if (
                    (e.target as HTMLElement | null)?.closest(
                      "button, input, textarea, select, a, [data-resize-handle], [data-drag-to-chat]",
                    )
                  ) {
                    return;
                  }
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
                  for (const item of latestBoardRef.current.elements) {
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
                    beforeElements: latestBoardRef.current.elements,
                    pointerId: e.pointerId,
                    dragging: false,
                  };
                }}
                onDoubleClick={(e) => {
                  if (effectivePanMode || isCroppingThis) return;
                  e.stopPropagation();
                  activateNodePrimaryAction(el);
                }}
                title={!isGroup ? copy.doubleClickToOpenHint : undefined}
                style={{
                  position: "absolute",
                  left: `${el.x}px`,
                  top: `${el.y}px`,
                  width: `${el.width}px`,
                  height: `${el.height}px`,
                }}
                className={`group pointer-events-auto ${
                  !isGroup && !effectivePanMode ? "cursor-pointer" : ""
                }`}
              >
                {/* 卡片内容主体：屏幕恒定细描边（高倍率缩放查看像素时不发粗遮挡） */}
                <div
                  style={{
                    borderColor: isGroup
                      ? "rgba(59, 130, 246, 0.55)"
                      : isMediaSurface
                        ? "var(--qh-line)"
                        : "var(--qh-line-strong)",
                    borderWidth: `${(1 * invScale).toFixed(3)}px`,
                    borderRadius: isMediaSurface ? `${(4 * invScale).toFixed(2)}px` : "12px",
                    backgroundColor: isGroup
                      ? "rgba(59, 130, 246, 0.05)"
                      : isMediaSurface
                        ? "transparent"
                        : "var(--qh-surface)",
                    borderStyle: isGroup ? "dashed" : "solid",
                  }}
                  className="relative flex h-full w-full flex-col overflow-hidden"
                >
                  <CanvasNodeCardBody
                    element={el}
                    playbackPaused={playbackPaused || pausedAnimIds.has(el.id)}
                    individuallyPaused={pausedAnimIds.has(el.id)}
                    invScale={invScale}
                    onToggleIndividualPlayback={() => {
                      setPausedAnimIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(el.id)) next.delete(el.id);
                        else next.add(el.id);
                        return next;
                      });
                    }}
                    onAction={() => activateNodePrimaryAction(el)}
                  />

                  {/* 锁定角标 */}
                  {el.locked ? (
                    <span
                      className="pointer-events-none absolute top-1.5 left-1.5 inline-grid h-5 w-5 place-items-center rounded-md bg-black/60 text-amber-300"
                      style={{ transform: handleScale, transformOrigin: "top left" }}
                      title={isZh ? "已锁定" : "Locked"}
                    >
                      <Lock size={11} />
                    </span>
                  ) : null}

                  {/* 拖拽到右侧创作面板作参考图句柄 */}
                  {el.type === "image" && !isCroppingThis ? (
                    <div
                      data-drag-to-chat="true"
                      draggable
                      onPointerDown={(e) => e.stopPropagation()}
                      onDragStart={(e) => {
                        e.stopPropagation();
                        e.dataTransfer.effectAllowed = "copy";
                        e.dataTransfer.setData(
                          DRAG_CANVAS_IMAGE_MIME,
                          JSON.stringify({ elementId: el.id, title: el.title ?? el.id }),
                        );
                      }}
                      title={isZh ? "拖拽到右侧创作面板作为参考图" : "Drag to creation panel as reference"}
                      style={{ transform: handleScale, transformOrigin: "top right" }}
                      className="absolute top-1.5 right-1.5 z-10 inline-flex cursor-grab items-center gap-1 rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-white opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100 active:cursor-grabbing"
                    >
                      <GripHorizontal size={12} />
                      <span>{isZh ? "拖入参考" : "Ref"}</span>
                    </div>
                  ) : null}
                </div>

                {/* 屏幕恒定 2px 选中框 + 四角缩放手柄 + 底部纯文字尺寸标注（对齐 CanvasImageSelectionFrame） */}
                {selected && !isCroppingThis ? (
                  <>
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 border-blue-500"
                      style={{
                        borderStyle: "solid",
                        borderWidth: `${(2 * invScale).toFixed(3)}px`,
                      }}
                    />

                    {!el.locked
                      ? corners.map((corner) => (
                          <div
                            key={corner.id}
                            data-resize-handle={corner.id}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              viewportRef.current?.setPointerCapture(e.pointerId);
                              setIsInteracting(true);
                              interactionRef.current = {
                                mode: "resize-node",
                                elementId: el.id,
                                corner: corner.id,
                                startClientX: e.clientX,
                                startClientY: e.clientY,
                                origX: el.x,
                                origY: el.y,
                                origWidth: el.width,
                                origHeight: el.height,
                                aspectRatio:
                                  el.type === "image" && el.height > 0 ? el.width / el.height : null,
                                beforeElements: latestBoardRef.current.elements,
                                moved: false,
                              };
                            }}
                            style={{
                              transform: handleScale,
                              borderColor: "#3b82f6",
                              backgroundColor: "#ffffff",
                            }}
                            className={`absolute z-20 h-3 w-3 rounded-[3px] border-2 shadow-sm ${corner.posClass} ${corner.cursorClass}`}
                          />
                        ))
                      : null}

                    {isSingleSelected ? (
                      <div
                        className="pointer-events-none absolute left-1/2 z-20 whitespace-nowrap"
                        style={{
                          top: `calc(100% + ${(10 * invScale).toFixed(2)}px)`,
                          transform: `translateX(-50%) ${handleScale}`,
                          transformOrigin: "center top",
                        }}
                      >
                        <span
                          className="font-mono text-[12px] font-medium tabular-nums"
                          style={{ color: "var(--qh-muted)" }}
                        >
                          {el.type === "image"
                            ? `${el.media.naturalWidth} × ${el.media.naturalHeight}`
                            : `${Math.round(el.width)} × ${Math.round(el.height)}`}
                        </span>
                      </div>
                    ) : null}
                  </>
                ) : null}

                {/* 就地画布裁切交互框 */}
                {isCroppingThis ? (
                  <CanvasInPlaceCropOverlay
                    element={el}
                    rect={cropSession.rect}
                    zoom={zoom}
                    locale={locale}
                    busy={transformBusy}
                    onChangeRect={(nextRect) =>
                      setCropSession((cur) => (cur ? { ...cur, rect: nextRect } : null))
                    }
                    onApply={() => void handleApplyCrop()}
                    onCancel={() => setCropSession(null)}
                  />
                ) : null}
              </div>
            );
          })}

          {/* 画布上实时可拖拽的 AI 生成占位卡（Quiet Horizon 磨砂玻璃 + 波纹点阵） */}
          <CanvasPendingPlaces
            places={pendingPlaces}
            zoom={zoom}
            locale={locale}
            onMovePlace={(id, nextPos) => onMovePendingPlace?.(id, nextPos)}
            onDismissPlace={onDismissPendingPlace}
          />

          {/* 拉框多选视觉矩形 */}
          {marqueeWorldRect ? (
            <div
              style={{
                position: "absolute",
                left: `${marqueeWorldRect.x}px`,
                top: `${marqueeWorldRect.y}px`,
                width: `${marqueeWorldRect.width}px`,
                height: `${marqueeWorldRect.height}px`,
                borderColor: "rgba(14, 165, 233, 0.85)",
                borderWidth: `${(1 / Math.max(0.05, zoom)).toFixed(3)}px`,
                backgroundColor: "rgba(56, 189, 248, 0.12)",
              }}
              className="pointer-events-none border"
            />
          ) : null}
        </div>

        {/* L1 左侧 52px 极简单色纯图标领域创作轨 */}
        <CanvasLeftFeatureRail
          locale={locale}
          canvasTheme={prefs.canvasTheme}
          activeMode={activeCreationMode}
          isInteracting={isInteracting}
          canUpload={Boolean(adapter.importDroppedMedia)}
          leftOffsetPx={leftOverlayOffsetPx}
          resolveCloudMediaUrl={adapter.resolveCloudMediaUrl}
          onOpenAllFeatures={() => setAllFeaturesOpen(true)}
          onSelectAction={handleFeatureAction}
        />

        {/* 可折叠可调宽左侧图层面板 */}
        <LayersPanel
          locale={locale}
          open={layersOpen}
          width={layersWidth}
          elements={board.elements}
          selectedIds={selectedIds}
          resolveImageThumbUrl={resolveBestVisualUrl}
          onChangeWidth={setLayersWidth}
          onSelectIds={setSelectedIds}
          onLocateElement={focusElementById}
          onRenameElement={handleRenameElement}
          onToggleVisibility={(id) => handleToggleVisibility([id])}
          onToggleLock={(id) => handleToggleLock([id])}
          onReorderElements={handleReorderFromLayersPanel}
          onDeleteElements={handleDeleteIds}
          onClose={() => setLayersOpen(false)}
        />

        {/* 元素锚定 Priority+ 浮动选中工具条（单图主工具条 + 多选对齐/分布/排列 + 下载拆分） */}
        {selectedElements.length > 0 &&
        selectionScreenRect &&
        !isInteracting &&
        !cropSession ? (
          <CanvasSelectionToolbar
            locale={locale}
            canvasTheme={prefs.canvasTheme}
            selectedElements={selectedElements}
            selectionScreenRect={selectionScreenRect}
            viewportScreenRect={viewportRect}
            safeLeftPx={safeLeftOverlayPx}
            savingLibraryNodeId={savingLibraryNodeId}
            savedLibraryNodeId={savedLibraryNodeId}
            exportBusy={exportBusy}
            transformBusy={transformBusy}
            canSendToCreation={Boolean(adapter.onLaunchCreationMode || adapter.onOpenXiaomeiAgent)}
            canSaveLibrary={Boolean(adapter.saveElementToPersonalLibrary)}
            canMentionInChat={Boolean(adapter.onInsertChatMention)}
            onOpenWorkshop={(kind, el, initialTab) => {
              if (kind === "primary") activateNodePrimaryAction(el);
              else onOpenWorkshop({ kind, node: el, initialTab });
            }}
            onSendToCreation={(ids) => {
              if (adapter.onLaunchCreationMode) {
                adapter.onLaunchCreationMode({
                  boardId: board.id,
                  mode: activeCreationMode ?? "general",
                  referenceElementIds: ids,
                });
              } else {
                adapter.onOpenXiaomeiAgent?.({ boardId: board.id, referenceElementIds: ids });
              }
            }}
            onLaunchAnimateForElement={(imgEl) => {
              adapter.onLaunchCreationMode?.({
                boardId: board.id,
                mode: "animate",
                workflow: "animate-v1",
                referenceElementIds: [imgEl.id],
                openSettings: true,
                worldAnchor: { x: imgEl.x + imgEl.width + 32, y: imgEl.y },
              });
            }}
            onRunImageTool={(tool, el) => {
              if (adapter.onRunImageTool) {
                adapter.onRunImageTool({
                  boardId: board.id,
                  tool,
                  element: el,
                  worldAnchor: { x: el.x + el.width + 32, y: el.y },
                });
              } else {
                adapter.onLaunchCreationMode?.({
                  boardId: board.id,
                  mode: tool === "image-edit" ? "image-edit" : "general",
                  workflow: tool,
                  referenceElementIds: [el.id],
                  openSettings: true,
                });
              }
            }}
            onStartCrop={(imgEl) => {
              setInlineTransform(null);
              setCropSession({
                elementId: imgEl.id,
                rect: { x: 0.08, y: 0.08, width: 0.84, height: 0.84 },
              });
            }}
            onStartRotate={(imgEl) => {
              setCropSession(null);
              setInlineTransform({ mode: "rotate", elementId: imgEl.id, value: 90 });
            }}
            onStartAlphaRepair={(imgEl) => {
              setCropSession(null);
              setInlineTransform({ mode: "alpha", elementId: imgEl.id, value: 128 });
            }}
            onFlipImages={(els, dir) => void handleFlipImages(els, dir)}
            onFillBackground={(imgEl, hex) => void handleFillBackground(imgEl, hex)}
            onAlignSelected={handleAlignSelected}
            onDistributeSelected={handleDistributeSelected}
            onArrangeSelected={handleArrangeSelected}
            onPackSpritesheet={(els) => void handlePackSpritesheet(els)}
            onMergeImages={(els) => void handleMergeImages(els)}
            onDownloadOriginal={handleDownloadElement}
            onExportTga={(imgEl) => void handleExportTga(imgEl)}
            onExportFrameSequenceZip={(imgEl) => void handleExportFrameSequenceZip(imgEl)}
            onExportGodotBundle={(els) => void handleExportGodotBundle(els)}
            onDownloadBatchZip={(els) => void handleDownloadBatchZip(els)}
            onCopySelected={handleCopySelected}
            onCutSelected={handleCutSelected}
            onPasteClipboard={() => void handlePasteFromCanvasClipboard()}
            onSaveToLibrary={handleSaveElementToLibrary}
            onMentionInChat={handleMentionSelected}
            onSendToVideoAgent={handleSendSelectedToVideoAgent}
            onDuplicate={handleDuplicateSelected}
            onGroup={handleGroupSelected}
            onUngroup={handleUngroup}
            onMoveLayer={handleMoveLayer}
            onToggleLock={handleToggleLock}
            onHide={handleToggleVisibility}
            onDelete={handleDeleteSelected}
          />
        ) : null}

        {/* 就地旋转 / Alpha 修复参数浮条 */}
        {inlineTransform ? (
          <CanvasInlineTransformDock
            mode={inlineTransform.mode}
            locale={locale}
            value={inlineTransform.value}
            busy={transformBusy}
            onChangeValue={(value) =>
              setInlineTransform((cur) => (cur ? { ...cur, value } : null))
            }
            onApply={() => void handleApplyInlineTransform()}
            onCancel={() => setInlineTransform(null)}
          />
        ) : null}

        {/* 左上角内嵌悬浮插槽：画布与工作台多标签胶囊（1:1 对齐网页版内嵌画布顶栏，随图层面板平滑右移） */}
        {props.topLeftOverlay ? (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            style={{
              left: `${leftOverlayOffsetPx + 12}px`,
              transition: "left 200ms cubic-bezier(0.22, 1, 0.36, 1)",
            }}
            className="absolute top-[12px] z-30 max-w-[calc(100%-320px)]"
          >
            {props.topLeftOverlay}
          </div>
        ) : null}

        {/* 右上角内嵌悬浮浮标：云同步状态 + ⚡ 总积分余额胶囊 + 工作台快捷胶囊（单行平齐内嵌于画布右上角） */}
        {(board.cloudProjectId && (onSyncToCloud || onPullFromCloud)) ||
        typeof cloudCredits === "number" ||
        Boolean(props.topRightExtra) ? (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            className="absolute top-[12px] right-[12px] z-30 flex items-center gap-2"
          >
            {board.cloudProjectId && (onSyncToCloud || onPullFromCloud) ? (
              <div
                className="inline-flex h-9 items-center gap-1.5 rounded-[12px] border px-2.5 text-[12px] backdrop-blur-md"
                style={{
                  backgroundColor: "var(--qh-surface)",
                  borderColor: "var(--qh-line)",
                  color: "var(--qh-text)",
                  boxShadow: "var(--qh-elevation-bar)",
                }}
              >
                <CheckCircle2
                  size={13}
                  style={{
                    color:
                      board.cloudSyncState === "dirty"
                        ? "#f59e0b"
                        : "#22c55e",
                  }}
                />
                <span className="font-mono text-[11px]" style={{ color: "var(--qh-muted)" }}>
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
                    title={isZh ? "从网页云画布拉取最新" : "Pull latest from Web Canvas"}
                    className="rounded p-1 hover:bg-[var(--qh-raised)] disabled:opacity-40"
                    style={{ color: "var(--qh-muted)" }}
                  >
                    <RefreshCw size={12} className={cloudSyncBusy ? "animate-spin" : undefined} />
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
                    title={isZh ? "推送本地修改到云端" : "Push changes to Web Canvas"}
                    className="rounded p-1 hover:bg-[var(--qh-raised)] disabled:opacity-40"
                    style={{ color: "var(--qh-text)" }}
                  >
                    <CloudUpload size={13} />
                  </button>
                ) : null}
              </div>
            ) : null}

            {typeof cloudCredits === "number" ? (
              <button
                type="button"
                onClick={onClickCloudCredits}
                title={isZh ? "查看 Meowa 云账号与积分明细" : "View Meowa Cloud account & credits"}
                className="inline-flex h-9 items-center gap-1.5 rounded-[12px] border px-3 text-[12.5px] font-medium tabular-nums backdrop-blur-md transition-colors hover:border-[var(--qh-line-strong)] hover:bg-[var(--qh-raised)]"
                style={{
                  backgroundColor: "var(--qh-surface)",
                  borderColor: "var(--qh-line)",
                  color: "var(--qh-text)",
                  boxShadow: "var(--qh-elevation-bar)",
                }}
              >
                <Zap size={13} className="text-amber-400" fill="currentColor" />
                <span>
                  {isZh
                    ? `总积分: ${cloudCredits.toLocaleString()}`
                    : `Credits: ${cloudCredits.toLocaleString()}`}
                </span>
              </button>
            ) : null}

            {props.topRightExtra}
          </div>
        ) : null}

        {/* 右下角「✨ 与 AI 对话」流光磨砂玻璃胶囊（1:1 对齐 nano-banana-webapp 右下角收起态入口） */}
        {!isCreationPanelOpen && (adapter.onLaunchCreationMode || adapter.onOpenXiaomeiAgent) ? (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute right-[18px] bottom-[18px] z-20"
          >
            <button
              type="button"
              onClick={() => {
                if (adapter.onLaunchCreationMode) {
                  adapter.onLaunchCreationMode({
                    boardId: board.id,
                    mode: activeCreationMode ?? "perfect-pixel",
                  });
                } else {
                  adapter.onOpenXiaomeiAgent?.({ boardId: board.id, toggleIfNoRefs: true });
                }
              }}
              className="qh-ai-floating-pill"
              aria-label={isZh ? "与 AI 对话" : "Chat with AI"}
            >
              <ChatFloatingPillGlyph busy={isCreationPanelBusy} />
              <span>{isZh ? "与 AI 对话" : "Chat with AI"}</span>
            </button>
          </div>
        ) : null}

        {/* L0 空白画布居中启动台（1:1 极简版，桌面研发节点统一收进全部功能与左轨更多） */}
        {board.elements.length === 0 && pendingPlaces.length === 0 ? (
          <CanvasEmptyLaunchpad
            locale={locale}
            activeModeLabel={
              activeCreationModeLabel || (isZh ? "64px · 像素模板" : "64px · Pixel Template")
            }
            isSubmitting={isCreationPanelBusy}
            canUpload={Boolean(adapter.importDroppedMedia)}
            leftOffsetPx={leftOverlayOffsetPx}
            onSubmitPrompt={(promptText) => {
              const anchor = computeNextNonOverlappingAnchor(256, 256);
              if (adapter.onSubmitLaunchpadPrompt) {
                adapter.onSubmitLaunchpadPrompt({
                  boardId: board.id,
                  prompt: promptText,
                  worldAnchor: anchor,
                });
              } else if (adapter.onLaunchCreationMode) {
                adapter.onLaunchCreationMode({
                  boardId: board.id,
                  mode: activeCreationMode ?? "perfect-pixel",
                  prefillPrompt: promptText,
                  worldAnchor: anchor,
                });
              }
            }}
            onOpenModeSettings={() =>
              handleFeatureAction({
                kind: "open-creation-mode",
                mode: activeCreationMode ?? "perfect-pixel",
                openSettings: true,
              })
            }
            onOpenAllFeatures={() => setAllFeaturesOpen(true)}
            onSelectAction={handleFeatureAction}
          />
        ) : null}

        {/* 拖拽素材悬停视觉引导层 */}
        {dragOverlayKind ? (
          <div
            className="pointer-events-none absolute inset-3 z-30 flex items-start justify-center rounded-xl border-2 border-dashed pt-4"
            style={{
              borderColor: "var(--qh-line-strong)",
              backgroundColor: "color-mix(in srgb, var(--qh-surface) 35%, transparent)",
            }}
          >
            <span
              className="rounded-full px-3.5 py-1 text-xs font-semibold shadow"
              style={{
                backgroundColor: "var(--qh-primary-bg)",
                color: "var(--qh-primary-fg)",
              }}
            >
              {dragOverlayKind === "file" ? copy.dropFileHint : copy.dropLibraryHint}
            </span>
          </div>
        ) : null}

        {/* 左下角 6 键统一 Quiet Horizon HUD */}
        <CanvasBottomHud
          locale={locale}
          zoom={zoom}
          totalCount={board.elements.length}
          layersOpen={layersOpen}
          playbackPaused={playbackPaused}
          prefs={prefs}
          leftOffsetPx={leftOverlayOffsetPx}
          onToggleLayers={() => setLayersOpen((v) => !v)}
          onZoomStep={(dir) => zoomToTarget(dir === "in" ? zoom * 1.2 : zoom * 0.82)}
          onZoomPreset={zoomToTarget}
          onFitView={fitView}
          onTogglePlayback={() => setPlaybackPaused((p) => !p)}
          onChangePrefs={updatePrefs}
        />

        {/* 右键上下文菜单 */}
        <CanvasContextMenu
          locale={locale}
          canvasTheme={prefs.canvasTheme}
          state={contextMenu}
          selectedCount={selectedIds.size}
          selectedImageElements={selectedImageElements}
          canUndo={historyState.canUndo}
          canRedo={historyState.canRedo}
          canPasteClipboard={hasClipboard}
          gridVisible={prefs.gridVisible}
          canUpload={Boolean(adapter.importDroppedMedia)}
          canSendToCreation={Boolean(adapter.onLaunchCreationMode || adapter.onOpenXiaomeiAgent)}
          canMentionInChat={Boolean(adapter.onInsertChatMention)}
          canSaveLibrary={Boolean(adapter.saveElementToPersonalLibrary)}
          onClose={() => setContextMenu(null)}
          onOpenWorkshop={activateNodePrimaryAction}
          onOpenAllFeatures={() => setAllFeaturesOpen(true)}
          onSendToCreation={(ids) => {
            if (adapter.onLaunchCreationMode) {
              adapter.onLaunchCreationMode({
                boardId: board.id,
                mode: activeCreationMode ?? "general",
                referenceElementIds: ids,
              });
            } else {
              adapter.onOpenXiaomeiAgent?.({ boardId: board.id, referenceElementIds: ids });
            }
          }}
          onRunImageTool={(tool, el) => {
            if (adapter.onRunImageTool) {
              adapter.onRunImageTool({
                boardId: board.id,
                tool,
                element: el,
                worldAnchor: { x: el.x + el.width + 32, y: el.y },
              });
            }
          }}
          onStartCrop={(imgEl) => {
            setInlineTransform(null);
            setCropSession({
              elementId: imgEl.id,
              rect: { x: 0.08, y: 0.08, width: 0.84, height: 0.84 },
            });
          }}
          onFlipImages={(els, dir) => void handleFlipImages(els, dir)}
          onPackSpritesheet={(els) => void handlePackSpritesheet(els)}
          onMergeImages={(els) => void handleMergeImages(els)}
          onDownloadElement={handleDownloadElement}
          onSaveToLibrary={handleSaveElementToLibrary}
          onMentionInChat={handleMentionSelected}
          onCopySelected={handleCopySelected}
          onCutSelected={handleCutSelected}
          onPasteClipboard={() => void handlePasteFromCanvasClipboard()}
          onDuplicate={handleDuplicateSelected}
          onMoveLayer={handleMoveLayer}
          onGroup={handleGroupSelected}
          onUngroup={handleUngroup}
          onToggleLock={handleToggleLock}
          onHide={handleToggleVisibility}
          onDelete={handleDeleteSelected}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onFitView={fitView}
          onToggleGrid={() => updatePrefs({ gridVisible: !prefs.gridVisible })}
          onTriggerUpload={() => fileInputRef.current?.click()}
        />

        {/* 「全部功能」全局搜索与分类导航弹窗（含桌面研发节点） */}
        <CanvasAllFeaturesModal
          open={allFeaturesOpen}
          locale={locale}
          canvasTheme={prefs.canvasTheme}
          canUpload={Boolean(adapter.importDroppedMedia)}
          resolveCloudMediaUrl={adapter.resolveCloudMediaUrl}
          onClose={() => setAllFeaturesOpen(false)}
          onSelectAction={handleFeatureAction}
        />
      </div>
    </div>
  );
}

function CanvasNodeCardBody(props: {
  readonly element: CanonicalCanvasElement;
  readonly playbackPaused: boolean;
  readonly individuallyPaused: boolean;
  readonly invScale: number;
  readonly onToggleIndividualPlayback: () => void;
  readonly onAction: () => void;
}): React.ReactElement {
  const {
    element,
    playbackPaused,
    individuallyPaused,
    invScale,
    onToggleIndividualPlayback,
    onAction,
  } = props;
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

  const frameGrid = element.type === "image" ? element.media.frameGrid : undefined;
  const isMultiFrameAnim = Boolean(frameGrid && frameGrid.frameCount > 1);

  useEffect(() => {
    if (playbackPaused || !frameGrid || frameGrid.frameCount <= 1) return undefined;
    const intervalMs = Math.max(50, Math.round(1000 / Math.max(1, frameGrid.fps ?? 10)));
    const timer = window.setInterval(() => {
      setAnimFrameIdx((cur) => (cur + 1) % frameGrid.frameCount);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [frameGrid, playbackPaused]);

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
    if (element.cloudThumbUrl) return adapter.resolveCloudMediaUrl(element.cloudThumbUrl);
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
      <div
        className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold"
        style={{ color: "var(--qh-muted)" }}
      >
        <FolderKanban className="h-3.5 w-3.5" />
        <span>{element.title ?? element.id}</span>
      </div>
    );
  }

  const visualUrl = resolveBestVisualUrl();

  if (element.type === "image") {
    return (
      <div className="relative flex h-full w-full items-center justify-center overflow-hidden">
        {visualUrl && frameGrid && frameGrid.columns > 1 ? (
          <div
            aria-label={element.title ?? element.id}
            className="h-full w-full"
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
            draggable={false}
            className="h-full w-full object-contain"
            style={{
              imageRendering:
                element.presentation.sampling === "nearest" ? "pixelated" : "auto",
            }}
          />
        ) : (
          <div
            className="flex h-full w-full flex-col items-center justify-center gap-1.5"
            style={{
              backgroundImage:
                "repeating-conic-gradient(var(--qh-stage-well) 0% 25%, var(--qh-stage-bg) 0% 50%)",
              backgroundSize: "14px 14px",
              color: "var(--qh-muted)",
            }}
          >
            <Sparkles className="h-6 w-6" />
            <span className="font-mono text-[10px]">
              {element.media.naturalWidth}×{element.media.naturalHeight}
            </span>
          </div>
        )}

        {/* 单动图节点居中悬停播放/暂停控制钮（对齐网页版 CanvasPlayback） */}
        {isMultiFrameAnim ? (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onToggleIndividualPlayback();
            }}
            title={playbackPaused ? copy.playBtn : copy.pauseBtn}
            style={{
              transform: `translate(-50%, -50%) scale(${invScale.toFixed(4)})`,
              backgroundColor: "var(--qh-surface)",
              borderColor: "var(--qh-line-strong)",
              color: "var(--qh-text)",
              boxShadow: "var(--qh-elevation-bar)",
            }}
            className={`absolute top-1/2 left-1/2 z-10 inline-flex h-9 w-9 items-center justify-center rounded-full border transition-opacity ${
              individuallyPaused ? "opacity-95" : "opacity-0 group-hover:opacity-95"
            }`}
          >
            {playbackPaused ? <Play size={15} /> : <Pause size={15} />}
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <>
      <div
        className="flex items-center border-b px-2.5 py-1.5 text-xs"
        style={{
          backgroundColor: "var(--qh-raised)",
          borderColor: "var(--qh-line)",
          color: "var(--qh-text)",
        }}
      >
        <div className="flex items-center gap-1.5 truncate font-semibold">
          <NodeTypeIcon type={element.type} />
          <span className="truncate">{element.title ?? element.id}</span>
        </div>
      </div>

      <div
        className="flex flex-1 flex-col justify-between overflow-hidden p-2.5 text-xs"
        style={{ color: "var(--qh-text)" }}
      >
        {element.type === "document" ? (
          <>
            <p
              className="line-clamp-6 whitespace-pre-wrap text-[11px] leading-relaxed"
              style={{ color: "var(--qh-muted)" }}
            >
              {element.document.readonlyPreviewExcerpt || "Markdown GDD"}
            </p>
            <div
              className="mt-2 flex items-center justify-between font-mono text-[10px]"
              style={{ color: "var(--qh-subtle)" }}
            >
              <span className="truncate">{element.workspaceBinding.relativePath}</span>
              <span>{element.document.wordCount ?? 0}w</span>
            </div>
          </>
        ) : element.type === "table" ? (
          <>
            <div className="space-y-1.5">
              <div className="font-mono text-[11px] font-medium" style={{ color: "var(--qh-text)" }}>
                {element.table.rowCount} rows × {element.table.columnCount} cols
              </div>
              {element.table.derivedCsvPath ? (
                <div className="font-mono text-[10px]" style={{ color: "var(--qh-muted)" }}>
                  CSV → {element.table.derivedCsvPath}
                </div>
              ) : null}
            </div>
            <div className="truncate font-mono text-[10px]" style={{ color: "var(--qh-subtle)" }}>
              {element.workspaceBinding.relativePath}
            </div>
          </>
        ) : element.type === "scene-entry" ? (
          <div className="space-y-1">
            <span
              className="inline-block rounded border px-1.5 py-0.5 text-[10px] uppercase"
              style={{ borderColor: "var(--qh-line-strong)", color: "var(--qh-muted)" }}
            >
              {element.sceneEntry.engine}
            </span>
            <div className="truncate font-mono text-[11px]" style={{ color: "var(--qh-text)" }}>
              {element.sceneEntry.targetPath}
            </div>
          </div>
        ) : element.type === "audio" ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1.5">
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
                    onDoubleClick={(e) => e.stopPropagation()}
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
                      backgroundColor: "var(--qh-primary-bg)",
                      color: "var(--qh-primary-fg)",
                    }}
                  >
                    {audioPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                    <span>{audioPlaying ? copy.pauseBtn : copy.playBtn}</span>
                    <span className="font-mono opacity-85">{dur}</span>
                  </button>
                  {element.workspaceBinding ? (
                    <div
                      className="w-full truncate text-center font-mono text-[10px]"
                      style={{ color: "var(--qh-subtle)" }}
                    >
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
              <div className="font-mono text-[11px]" style={{ color: "var(--qh-muted)" }}>
                {element.type === "seedance-frame-node" ? "video-frame-node" : element.type}
              </div>
            )}
            <div
              className="flex items-center justify-between gap-1 truncate font-mono text-[10px]"
              style={{ color: "var(--qh-subtle)" }}
            >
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
function summarizeExtendedWebNode(
  el: Exclude<
    CanonicalCanvasElement,
    | CanvasImageNode
    | CanvasDocumentNode
    | CanvasTableNode
    | Extract<CanonicalCanvasElement, { type: "scene-entry" }>
  >,
): string {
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
