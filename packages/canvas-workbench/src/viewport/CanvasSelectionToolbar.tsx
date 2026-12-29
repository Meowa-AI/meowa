// 元素锚定 Priority+ 浮动选中工具条 + 「更多工具」悬停级联菜单 + 多选对齐/分布/网格排列 + 下载拆分按钮
// 1:1 对齐 nano-banana-webapp Quiet Horizon CanvasImageToolbar + CanvasToolbarMoreMenu + Multi-Selection Toolbar，
// 同时完整保留桌面端本地工坊、@到开发对话、做成视频与个人素材库收藏能力。
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  AtSign,
  BookmarkCheck,
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  ClipboardPaste,
  Compass,
  Copy,
  CopyPlus,
  Crop,
  Eraser,
  EyeOff,
  Film,
  Flame,
  FlipHorizontal2,
  FlipVertical2,
  Grid3x3,
  Group,
  Layers,
  LayoutGrid,
  Lock,
  Palette,
  Pencil,
  Repeat,
  RotateCw,
  Scissors,
  Sparkles,
  Trash2,
  Ungroup,
  Unlock,
  Wand2,
} from "lucide-react";
import {
  getDefaultArrangeGrid,
  type CanvasAlignment,
  type CanvasDistribution,
} from "../core/canvasArrange.js";
import type {
  CanvasFeatureAction,
  LocalFxWorkshopTab,
} from "../core/canvasFeatureCatalog.js";
import type { CanvasThemeId } from "../core/canvasShortcuts.js";
import {
  computeDropdownPosition,
  computeToolbarPriorityLayout,
  estimateToolbarButtonWidth,
  isPointInMenuAimTriangle,
  TOOLBAR_MORE_MENU_HOVER_CLOSE_DELAY_MS,
  TOOLBAR_MORE_MENU_HOVER_OPEN_DELAY_MS,
  type MenuAimPoint,
  type MenuAimRect,
} from "../core/canvasToolbarPriority.js";
import type { CanonicalCanvasElement, CanvasImageNode } from "../types.js";
import {
  CanvasDownloadSplitButton,
  type CanvasDownloadSplitOption,
} from "./CanvasDownloadSplitButton.js";

export type CanvasLayerDirection = "front" | "forward" | "backward" | "back";

export interface CanvasSelectionToolbarProps {
  readonly locale: "zh-CN" | "en";
  readonly canvasTheme: CanvasThemeId;
  readonly selectedElements: readonly CanonicalCanvasElement[];
  readonly selectionScreenRect: MenuAimRect;
  readonly viewportScreenRect: MenuAimRect;
  readonly safeLeftPx: number;
  readonly savingLibraryNodeId: string | null;
  readonly savedLibraryNodeId: string | null;
  readonly exportBusy?: boolean;
  readonly transformBusy?: boolean;
  readonly canSendToCreation: boolean;
  readonly canSaveLibrary: boolean;
  readonly canMentionInChat: boolean;
  readonly onOpenWorkshop: (
    kind: "primary" | "local-fx" | "pixel" | "anim",
    el: CanonicalCanvasElement,
    initialTab?: LocalFxWorkshopTab,
  ) => void;
  readonly onSendToCreation: (elementIds: readonly string[]) => void;
  readonly onLaunchAnimateForElement: (el: CanvasImageNode) => void;
  readonly onRunImageTool: (
    tool: Extract<CanvasFeatureAction, { kind: "run-image-tool" }>["tool"],
    el: CanonicalCanvasElement,
  ) => void;
  // 本地就地变形与修饰
  readonly onStartCrop: (el: CanvasImageNode) => void;
  readonly onStartRotate: (el: CanvasImageNode) => void;
  readonly onStartAlphaRepair: (el: CanvasImageNode) => void;
  readonly onFlipImages: (
    elements: readonly CanvasImageNode[],
    direction: "horizontal" | "vertical",
  ) => void;
  readonly onFillBackground: (el: CanvasImageNode, hexColor: string) => void;
  // 多选排版与合成
  readonly onAlignSelected: (alignment: CanvasAlignment) => void;
  readonly onDistributeSelected: (distribution: CanvasDistribution) => void;
  readonly onArrangeSelected: (opts?: { readonly columns?: number; readonly rows?: number }) => void;
  readonly onPackSpritesheet: (elements: readonly CanvasImageNode[]) => void;
  readonly onMergeImages: (elements: readonly CanvasImageNode[]) => void;
  // 下载拆分
  readonly onDownloadOriginal: (el: CanonicalCanvasElement) => void;
  readonly onExportTga: (el: CanvasImageNode) => void;
  readonly onExportFrameSequenceZip: (el: CanvasImageNode) => void;
  readonly onExportGodotBundle: (elements: readonly CanvasImageNode[]) => void;
  readonly onDownloadBatchZip: (elements: readonly CanvasImageNode[]) => void;
  // 剪贴板、收藏与图层
  readonly onCopySelected: () => void;
  readonly onCutSelected: () => void;
  readonly onPasteClipboard: () => void;
  readonly onSaveToLibrary?: (el: CanonicalCanvasElement) => void;
  readonly onMentionInChat?: () => void;
  readonly onSendToVideoAgent?: () => void;
  readonly onDuplicate: () => void;
  readonly onGroup: () => void;
  readonly onUngroup: (groupId: string) => void;
  readonly onMoveLayer: (elementId: string, dir: CanvasLayerDirection) => void;
  readonly onToggleLock: (elementIds: readonly string[]) => void;
  readonly onHide: (elementIds: readonly string[]) => void;
  readonly onDelete: () => void;
}

interface MoreSubItem {
  readonly id: string;
  readonly label: string;
  readonly icon: React.ReactNode;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
}

interface MoreMenuItem {
  readonly id: string;
  readonly label: string;
  readonly icon: React.ReactNode;
  readonly danger?: boolean;
  readonly disabled?: boolean;
  readonly trailingControl?: React.ReactNode;
  readonly onSelect?: () => void;
  readonly children?: readonly MoreSubItem[];
}

interface MoreMenuSection {
  readonly id: string;
  readonly title: string;
  readonly items: readonly MoreMenuItem[];
}

export const CanvasSelectionToolbar = React.memo(function CanvasSelectionToolbar(
  props: CanvasSelectionToolbarProps,
): React.ReactElement | null {
  const {
    locale,
    canvasTheme,
    selectedElements,
    selectionScreenRect,
    viewportScreenRect,
    safeLeftPx,
    savingLibraryNodeId,
    savedLibraryNodeId,
    exportBusy = false,
    transformBusy = false,
    canSendToCreation,
    canSaveLibrary,
    canMentionInChat,
    onOpenWorkshop,
    onSendToCreation,
    onLaunchAnimateForElement,
    onRunImageTool,
    onStartCrop,
    onStartRotate,
    onStartAlphaRepair,
    onFlipImages,
    onFillBackground,
    onAlignSelected,
    onDistributeSelected,
    onArrangeSelected,
    onPackSpritesheet,
    onMergeImages,
    onDownloadOriginal,
    onExportTga,
    onExportFrameSequenceZip,
    onExportGodotBundle,
    onDownloadBatchZip,
    onCopySelected,
    onCutSelected,
    onPasteClipboard,
    onSaveToLibrary,
    onMentionInChat,
    onSendToVideoAgent,
    onDuplicate,
    onGroup,
    onUngroup,
    onMoveLayer,
    onToggleLock,
    onHide,
    onDelete,
  } = props;

  const isZh = locale === "zh-CN";
  const [moreOpen, setMoreOpen] = useState(false);
  const [morePinned, setMorePinned] = useState(false);
  const [activeSubmenuId, setActiveSubmenuId] = useState<string | null>(null);
  const [multiPopover, setMultiPopover] = useState<"align" | "distribute" | "arrange" | null>(
    null,
  );
  const [bgFillColor, setBgFillColor] = useState("#ffffff");
  const [arrangeCols, setArrangeCols] = useState("3");
  const [arrangeRows, setArrangeRows] = useState("2");

  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const moreTriggerRef = useRef<HTMLButtonElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const submenuRef = useRef<HTMLDivElement | null>(null);
  const lastPtrRef = useRef<MenuAimPoint | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const aimTimerRef = useRef<number | null>(null);

  const selectionKey = selectedElements.map((e) => e.id).join(",");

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

  const closeMore = useCallback(() => {
    clearTimers();
    setMoreOpen(false);
    setMorePinned(false);
    setActiveSubmenuId(null);
  }, [clearTimers]);

  useEffect(() => {
    closeMore();
    setMultiPopover(null);
    const grid = getDefaultArrangeGrid(selectedElements.length);
    setArrangeCols(String(grid.columns));
    setArrangeRows(String(grid.rows));
  }, [closeMore, selectedElements.length, selectionKey]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  useEffect(() => {
    if (!moreOpen && !multiPopover) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        toolbarRef.current?.contains(target) ||
        moreMenuRef.current?.contains(target) ||
        submenuRef.current?.contains(target)
      ) {
        return;
      }
      closeMore();
      setMultiPopover(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeMore();
        setMultiPopover(null);
      }
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [closeMore, moreOpen, multiPopover]);

  if (selectedElements.length === 0) return null;

  const single = selectedElements.length === 1 ? selectedElements[0]! : null;
  const selectedIds = selectedElements.map((e) => e.id);
  const selectedImages = selectedElements.filter(
    (e): e is CanvasImageNode => e.type === "image",
  );
  const selectedImageIds = selectedImages.map((e) => e.id);
  const movableCount = selectedElements.filter((e) => !e.locked && e.type !== "group").length;
  const isAllLocked = selectedElements.every((e) => Boolean(e.locked));

  // 计算锚定位置（优先贴在选框上方，顶边不足则贴在下方）
  const viewportWidth = Math.max(320, viewportScreenRect.right - viewportScreenRect.left);
  const availableWidth = Math.max(260, viewportWidth - safeLeftPx - 28);
  const anchorCenterX = (selectionScreenRect.left + selectionScreenRect.right) / 2;
  const relCenterX = anchorCenterX - viewportScreenRect.left;
  const relTopAbove = selectionScreenRect.top - viewportScreenRect.top - 56;
  const relTopBelow = selectionScreenRect.bottom - viewportScreenRect.top + 16;
  const toolbarTop =
    relTopAbove >= 10
      ? relTopAbove
      : Math.min(relTopBelow, viewportScreenRect.bottom - viewportScreenRect.top - 58);
  const clampedCenterX = Math.min(
    Math.max(safeLeftPx + 150, relCenterX),
    viewportWidth - 150,
  );

  // 单图主按钮集合（1:1 对齐 nano-banana-webapp 线上顺序：去背景 -> 素材克隆 -> 角色8向图 -> 生成动画🔥 -> 万能编辑 -> 智能拆层 -> 本地工坊）
  const collapsibleEntries = useMemo(() => {
    if (!single) return [];

    if (single.type === "image") {
      const entries: Array<{
        readonly id: string;
        readonly label: string;
        readonly width: number;
        readonly icon: React.ReactNode;
        readonly hot?: boolean;
        readonly onClick: () => void;
      }> = [];

      const rmBgLabel = isZh ? "去背景" : "Remove BG";
      entries.push({
        id: "img-rmbg",
        label: rmBgLabel,
        width: estimateToolbarButtonWidth(rmBgLabel, { horizontalPadding: 20, iconWidth: 16 }),
        icon: <Eraser size={15} />,
        onClick: () => onRunImageTool("remove-background", single),
      });

      const cloneLabel = isZh ? "素材克隆" : "Clone";
      entries.push({
        id: "img-clone",
        label: cloneLabel,
        width: estimateToolbarButtonWidth(cloneLabel, { horizontalPadding: 20, iconWidth: 16 }),
        icon: <Layers size={15} />,
        onClick: () => onRunImageTool("asset-clone", single),
      });

      const multiViewLabel = isZh ? "角色8向图" : "Multi-View";
      entries.push({
        id: "img-multiview",
        label: multiViewLabel,
        width: estimateToolbarButtonWidth(multiViewLabel, { horizontalPadding: 20, iconWidth: 16 }),
        icon: <Compass size={15} />,
        onClick: () => onRunImageTool("character-multi-view", single),
      });

      const animLabel = isZh ? "生成动画" : "Animate";
      entries.push({
        id: "img-animate",
        label: animLabel,
        width: estimateToolbarButtonWidth(animLabel, {
          horizontalPadding: 20,
          iconWidth: 16,
          trailingWidth: 16,
        }),
        icon: <Clapperboard size={15} />,
        hot: true,
        onClick: () => onLaunchAnimateForElement(single),
      });

      const editLabel = isZh ? "万能编辑" : "Edit";
      entries.push({
        id: "img-edit",
        label: editLabel,
        width: estimateToolbarButtonWidth(editLabel, { horizontalPadding: 20, iconWidth: 16 }),
        icon: <Wand2 size={15} />,
        onClick: () => onRunImageTool("image-edit", single),
      });

      const splitLabel = isZh ? "智能拆层" : "Split";
      entries.push({
        id: "img-split",
        label: splitLabel,
        width: estimateToolbarButtonWidth(splitLabel, { horizontalPadding: 20, iconWidth: 16 }),
        icon: <Scissors size={15} />,
        onClick: () => onRunImageTool("image-layer-split", single),
      });

      const wsLabel = isZh ? "像素工坊" : "Studio";
      entries.push({
        id: "img-workshop",
        label: wsLabel,
        width: estimateToolbarButtonWidth(wsLabel, { horizontalPadding: 20, iconWidth: 16 }),
        icon: <Pencil size={15} />,
        onClick: () => onOpenWorkshop("primary", single),
      });

      return entries;
    }

    // 非图像单节点（策划案 / 数值表 / 音频 / Spine / UI / 地图 / 编组）
    const nonImg: Array<{
      readonly id: string;
      readonly label: string;
      readonly width: number;
      readonly icon: React.ReactNode;
      readonly hot?: boolean;
      readonly onClick: () => void;
    }> = [];
    if (single.type === "group") {
      const ungroupLabel = isZh ? "解组" : "Ungroup";
      nonImg.push({
        id: "group-ungroup",
        label: ungroupLabel,
        width: estimateToolbarButtonWidth(ungroupLabel),
        icon: <Ungroup size={15} />,
        onClick: () => onUngroup(single.id),
      });
    } else {
      const openLabel =
        single.type === "document" || single.type === "table"
          ? isZh
            ? "打开编辑"
            : "Open Editor"
          : isZh
            ? "打开工坊"
            : "Open Studio";
      nonImg.push({
        id: "node-open",
        label: openLabel,
        width: estimateToolbarButtonWidth(openLabel),
        icon: <Pencil size={15} />,
        onClick: () => onOpenWorkshop("primary", single),
      });
    }
    if (canMentionInChat && onMentionInChat) {
      const mentionLabel = isZh ? "@开发对话" : "@Chat";
      nonImg.push({
        id: "node-mention",
        label: mentionLabel,
        width: estimateToolbarButtonWidth(mentionLabel),
        icon: <AtSign size={15} />,
        onClick: onMentionInChat,
      });
    }
    return nonImg;
  }, [
    canMentionInChat,
    isZh,
    onLaunchAnimateForElement,
    onMentionInChat,
    onOpenWorkshop,
    onRunImageTool,
    onUngroup,
    single,
  ]);

  const priority = computeToolbarPriorityLayout({
    availableWidth: Math.min(availableWidth, 880),
    pinnedLeftWidth: 0,
    pinnedRightWidth: single?.type === "image" ? 210 : 140,
    compactDownloadPinnedRightWidth: single?.type === "image" ? 172 : 140,
    collapsibleItems: collapsibleEntries.map((e) => ({ id: e.id, width: e.width })),
  });
  const visibleSet = new Set(priority.visibleIds);
  const overflowEntries = collapsibleEntries.filter((e) => !visibleSet.has(e.id));

  // 构建「更多工具」分级菜单（单选与多选统一 Quiet Horizon 信息架构）
  const moreSections = useMemo<readonly MoreMenuSection[]>(() => {
    const sections: MoreMenuSection[] = [];

    if (overflowEntries.length > 0) {
      sections.push({
        id: "frequent",
        title: isZh ? "常用操作" : "Frequent",
        items: overflowEntries.map((entry) => ({
          id: `ov_${entry.id}`,
          label: entry.label,
          icon: entry.icon,
          onSelect: () => {
            closeMore();
            entry.onClick();
          },
        })),
      });
    }

    if (single?.type === "image") {
      sections.push({
        id: "workshops",
        title: isZh ? "本地零延迟工坊" : "Offline Workshops",
        items: [
          {
            id: "ws-pixel",
            label: isZh ? "像素画编辑器" : "Pixel Art Editor",
            icon: <Grid3x3 size={14} />,
            onSelect: () => {
              closeMore();
              onOpenWorkshop("pixel", single);
            },
          },
          {
            id: "ws-vfx",
            label: isZh ? "免费特效库 (VFX)" : "Free VFX Library",
            icon: <Flame size={14} />,
            onSelect: () => {
              closeMore();
              onOpenWorkshop("local-fx", single, "vfx");
            },
          },
          {
            id: "ws-rmbg",
            label: isZh ? "免费去背景（端侧秒抠）" : "Free Remove BG",
            icon: <Scissors size={14} />,
            onSelect: () => {
              closeMore();
              onOpenWorkshop("local-fx", single, "remove-bg");
            },
          },
          {
            id: "ws-anim",
            label: isZh ? "本地序列帧工坊" : "Sprite Animation Studio",
            icon: <Film size={14} />,
            onSelect: () => {
              closeMore();
              onOpenWorkshop("anim", single);
            },
          },
        ],
      });

      sections.push({
        id: "tools",
        title: isZh ? "工具与进阶" : "Tools & Transform",
        items: [
          {
            id: "sub-ai",
            label: isZh ? "AI 进阶加工" : "AI Advanced",
            icon: <Sparkles size={14} />,
            children: [
              {
                id: "ai-expand",
                label: isZh ? "智能画幅扩图" : "Image Expand",
                icon: <Wand2 size={14} />,
                onSelect: () => {
                  closeMore();
                  onRunImageTool("image-expand", single);
                },
              },
              {
                id: "ai-pixelate",
                label: isZh ? "完美像素化" : "Perfect Pixelate",
                icon: <Grid3x3 size={14} />,
                onSelect: () => {
                  closeMore();
                  onRunImageTool("pixelate", single);
                },
              },
              {
                id: "ai-normal",
                label: isZh ? "2D 法线贴图" : "2D Normal Map",
                icon: <Layers size={14} />,
                onSelect: () => {
                  closeMore();
                  onRunImageTool("normal-map", single);
                },
              },
              {
                id: "ai-loop",
                label: isZh ? "无缝循环化" : "Seamless Loop",
                icon: <Repeat size={14} />,
                onSelect: () => {
                  closeMore();
                  onRunImageTool("seamless-loop", single);
                },
              },
            ],
          },
          {
            id: "sub-transform",
            label: isZh ? "变形与修饰" : "Transform & Touch-up",
            icon: <Crop size={14} />,
            children: [
              {
                id: "tr-crop",
                label: isZh ? "画布裁切" : "Crop Image",
                icon: <Crop size={14} />,
                disabled: transformBusy,
                onSelect: () => {
                  closeMore();
                  onStartCrop(single);
                },
              },
              {
                id: "tr-rotate",
                label: isZh ? "旋转图像" : "Rotate Image",
                icon: <RotateCw size={14} />,
                disabled: transformBusy,
                onSelect: () => {
                  closeMore();
                  onStartRotate(single);
                },
              },
              {
                id: "tr-flip-h",
                label: isZh ? "水平翻转" : "Flip Horizontal",
                icon: <FlipHorizontal2 size={14} />,
                disabled: transformBusy,
                onSelect: () => {
                  closeMore();
                  onFlipImages([single], "horizontal");
                },
              },
              {
                id: "tr-flip-v",
                label: isZh ? "垂直翻转" : "Flip Vertical",
                icon: <FlipVertical2 size={14} />,
                disabled: transformBusy,
                onSelect: () => {
                  closeMore();
                  onFlipImages([single], "vertical");
                },
              },
              {
                id: "tr-alpha",
                label: isZh ? "Alpha 半透明杂边修复" : "Alpha Edge Repair",
                icon: <Sparkles size={14} />,
                disabled: transformBusy,
                onSelect: () => {
                  closeMore();
                  onStartAlphaRepair(single);
                },
              },
            ],
          },
          {
            id: "tr-fill-bg",
            label: isZh ? "填充透明背景" : "Fill Background",
            icon: <Palette size={14} />,
            disabled: transformBusy,
            onSelect: () => {
              closeMore();
              onFillBackground(single, bgFillColor);
            },
            trailingControl: (
              <label
                className="relative h-5 w-5 shrink-0 cursor-pointer overflow-hidden rounded-full border shadow-sm"
                style={{
                  backgroundColor: bgFillColor,
                  borderColor: "var(--qh-line-strong)",
                }}
                title={isZh ? "选择填充背景色" : "Pick background fill color"}
                onClick={(e) => e.stopPropagation()}
              >
                <input
                  type="color"
                  value={bgFillColor}
                  onChange={(e) => setBgFillColor(e.target.value)}
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  aria-label={isZh ? "填充背景色" : "Background fill color"}
                />
              </label>
            ),
          },
        ],
      });
    }

    // 多选时的组合与批量变形项
    if (!single) {
      const combineItems: MoreMenuItem[] = [];
      if (selectedImages.length >= 2) {
        combineItems.push(
          {
            id: "multi-pack",
            label: isZh ? "拼合为精灵表 (SpriteSheet)" : "Pack Spritesheet",
            icon: <Grid3x3 size={14} />,
            disabled: transformBusy,
            onSelect: () => {
              closeMore();
              onPackSpritesheet(selectedImages);
            },
          },
          {
            id: "multi-merge",
            label: isZh ? "合并为单张图片" : "Merge Images",
            icon: <Layers size={14} />,
            disabled: transformBusy,
            onSelect: () => {
              closeMore();
              onMergeImages(selectedImages);
            },
          },
        );
      }
      combineItems.push({
        id: "multi-group",
        label: isZh ? "编组 (Ctrl+G)" : "Group (Ctrl+G)",
        icon: <Group size={14} />,
        onSelect: () => {
          closeMore();
          onGroup();
        },
      });
      sections.push({
        id: "multi-combine",
        title: isZh ? "组合与打包" : "Combine",
        items: combineItems,
      });

      if (selectedImages.length >= 1) {
        sections.push({
          id: "multi-transform",
          title: isZh ? "批量变形" : "Batch Transform",
          items: [
            {
              id: "multi-flip-h",
              label: isZh ? "批量水平翻转" : "Flip All Horizontal",
              icon: <FlipHorizontal2 size={14} />,
              disabled: transformBusy,
              onSelect: () => {
                closeMore();
                onFlipImages(selectedImages, "horizontal");
              },
            },
            {
              id: "multi-flip-v",
              label: isZh ? "批量垂直翻转" : "Flip All Vertical",
              icon: <FlipVertical2 size={14} />,
              disabled: transformBusy,
              onSelect: () => {
                closeMore();
                onFlipImages(selectedImages, "vertical");
              },
            },
          ],
        });
      }
    }

    // 通用：创作联动 + 剪贴板 + 图层顺序
    const layerItems: MoreMenuItem[] = [];
    if (canSendToCreation && selectedImageIds.length > 0) {
      layerItems.push({
        id: "act-send-creation",
        label: isZh ? "引用到右侧创作面板" : "Send to Creation Panel",
        icon: <Sparkles size={14} />,
        onSelect: () => {
          closeMore();
          onSendToCreation(selectedImageIds);
        },
      });
    }
    if (canMentionInChat && onMentionInChat) {
      layerItems.push({
        id: "act-mention",
        label: isZh ? "@引用到编程对话" : "@Mention in Coding Chat",
        icon: <AtSign size={14} />,
        onSelect: () => {
          closeMore();
          onMentionInChat();
        },
      });
    }
    if (canMentionInChat && onSendToVideoAgent) {
      layerItems.push({
        id: "act-video",
        label: isZh ? "发给视频 Agent 做宣传片" : "Create Trailer Video",
        icon: <Film size={14} />,
        onSelect: () => {
          closeMore();
          onSendToVideoAgent();
        },
      });
    }
    if (
      single &&
      canSaveLibrary &&
      onSaveToLibrary &&
      (single.type === "image" || single.type === "audio")
    ) {
      const isSaved = savedLibraryNodeId === single.id;
      const isSaving = savingLibraryNodeId === single.id;
      layerItems.push({
        id: "act-library",
        label: isSaved
          ? isZh
            ? "已收藏到素材库"
            : "Saved to Library"
          : isSaving
            ? isZh
              ? "收藏中..."
              : "Saving..."
            : isZh
              ? "收藏到个人素材库"
              : "Save to Library",
        icon: isSaved ? <BookmarkCheck size={14} /> : <BookmarkPlus size={14} />,
        onSelect: () => {
          closeMore();
          onSaveToLibrary(single);
        },
      });
    }
    layerItems.push(
      {
        id: "act-copy",
        label: isZh ? "复制 (Ctrl+C)" : "Copy (Ctrl+C)",
        icon: <Copy size={14} />,
        onSelect: () => {
          closeMore();
          onCopySelected();
        },
      },
      {
        id: "act-cut",
        label: isZh ? "剪切 (Ctrl+X)" : "Cut (Ctrl+X)",
        icon: <Scissors size={14} />,
        disabled: isAllLocked,
        onSelect: () => {
          closeMore();
          onCutSelected();
        },
      },
      {
        id: "act-paste",
        label: isZh ? "粘贴 (Ctrl+V)" : "Paste (Ctrl+V)",
        icon: <ClipboardPaste size={14} />,
        onSelect: () => {
          closeMore();
          onPasteClipboard();
        },
      },
      {
        id: "act-dup",
        label: isZh ? "快速副本 (Ctrl+D)" : "Duplicate (Ctrl+D)",
        icon: <CopyPlus size={14} />,
        onSelect: () => {
          closeMore();
          onDuplicate();
        },
      },
    );

    if (single) {
      layerItems.push({
        id: "sub-layer-order",
        label: isZh ? "图层顺序与状态" : "Layer Order",
        icon: <Layers size={14} />,
        children: [
          {
            id: "layer-front",
            label: isZh ? "置于顶层" : "Bring to Front",
            icon: <ArrowUpToLine size={14} />,
            onSelect: () => {
              closeMore();
              onMoveLayer(single.id, "front");
            },
          },
          {
            id: "layer-forward",
            label: isZh ? "上移一层" : "Bring Forward",
            icon: <ArrowUp size={14} />,
            onSelect: () => {
              closeMore();
              onMoveLayer(single.id, "forward");
            },
          },
          {
            id: "layer-backward",
            label: isZh ? "下移一层" : "Send Backward",
            icon: <ArrowDown size={14} />,
            onSelect: () => {
              closeMore();
              onMoveLayer(single.id, "backward");
            },
          },
          {
            id: "layer-back",
            label: isZh ? "置于底层" : "Send to Back",
            icon: <ArrowDownToLine size={14} />,
            onSelect: () => {
              closeMore();
              onMoveLayer(single.id, "back");
            },
          },
          {
            id: "layer-lock",
            label: isAllLocked ? (isZh ? "解锁" : "Unlock") : isZh ? "锁定" : "Lock",
            icon: isAllLocked ? <Unlock size={14} /> : <Lock size={14} />,
            onSelect: () => {
              closeMore();
              onToggleLock(selectedIds);
            },
          },
          {
            id: "layer-hide",
            label: isZh ? "隐藏图层" : "Hide Layer",
            icon: <EyeOff size={14} />,
            onSelect: () => {
              closeMore();
              onHide(selectedIds);
            },
          },
        ],
      });
    } else {
      layerItems.push(
        {
          id: "multi-lock",
          label: isAllLocked ? (isZh ? "批量解锁" : "Unlock All") : isZh ? "批量锁定" : "Lock All",
          icon: isAllLocked ? <Unlock size={14} /> : <Lock size={14} />,
          onSelect: () => {
            closeMore();
            onToggleLock(selectedIds);
          },
        },
        {
          id: "multi-hide",
          label: isZh ? "隐藏所选图层" : "Hide Selected",
          icon: <EyeOff size={14} />,
          onSelect: () => {
            closeMore();
            onHide(selectedIds);
          },
        },
      );
    }

    sections.push({
      id: "layers-and-actions",
      title: isZh ? "图层与操作" : "Layers & Actions",
      items: layerItems,
    });

    return sections;
  }, [
    bgFillColor,
    canMentionInChat,
    canSaveLibrary,
    canSendToCreation,
    closeMore,
    isAllLocked,
    isZh,
    onCopySelected,
    onCutSelected,
    onDuplicate,
    onFillBackground,
    onFlipImages,
    onGroup,
    onHide,
    onMentionInChat,
    onMergeImages,
    onMoveLayer,
    onOpenWorkshop,
    onPackSpritesheet,
    onPasteClipboard,
    onRunImageTool,
    onSaveToLibrary,
    onSendToCreation,
    onSendToVideoAgent,
    onStartAlphaRepair,
    onStartCrop,
    onStartRotate,
    onToggleLock,
    overflowEntries,
    savedLibraryNodeId,
    savingLibraryNodeId,
    selectedIds,
    selectedImageIds,
    selectedImages,
    single,
    transformBusy,
  ]);

  // 构建下载拆分按钮菜单项（原图 / TGA / PNG 序列帧 ZIP / Godot 4 资源包 / 多选批量打包）
  const downloadSplitOptions = useMemo<readonly CanvasDownloadSplitOption[]>(() => {
    if (single?.type === "image") {
      const opts: CanvasDownloadSplitOption[] = [
        {
          id: "dl-original",
          label: isZh ? "下载原图 (PNG)" : "Download Original (PNG)",
          onSelect: () => onDownloadOriginal(single),
        },
        {
          id: "dl-tga",
          label: isZh ? "导出 TGA (.tga)" : "Export TGA (.tga)",
          description: isZh ? "32 位无压缩 BGRA 引擎纹理格式" : "32-bit uncompressed BGRA texture",
          onSelect: () => onExportTga(single),
        },
      ];
      if (single.media.frameGrid && single.media.frameGrid.frameCount > 1) {
        opts.push({
          id: "dl-frames-zip",
          label: isZh
            ? `导出 PNG 序列帧 (${single.media.frameGrid.frameCount} 帧 ZIP)`
            : `Export PNG Frames (${single.media.frameGrid.frameCount} ZIP)`,
          onSelect: () => onExportFrameSequenceZip(single),
        });
      }
      opts.push({
        id: "dl-godot",
        label: isZh ? "导出 Godot 4 资源包 (.zip)" : "Export Godot 4 Bundle (.zip)",
        description: isZh
          ? "包含 PNG、.import 像素采样配置与 SpriteFrames .tres"
          : "Includes PNG, .import preset & SpriteFrames .tres",
        dividerBefore: true,
        onSelect: () => onExportGodotBundle([single]),
      });
      return opts;
    }

    if (!single && selectedImages.length > 0) {
      return [
        {
          id: "multi-dl-zip",
          label: isZh
            ? `打包下载全部 (${selectedImages.length} 张 ZIP)`
            : `Download All (${selectedImages.length} ZIP)`,
          onSelect: () => onDownloadBatchZip(selectedImages),
        },
        {
          id: "multi-dl-godot",
          label: isZh ? "批量导出 Godot 4 资源包 (.zip)" : "Batch Export Godot 4 (.zip)",
          dividerBefore: true,
          onSelect: () => onExportGodotBundle(selectedImages),
        },
      ];
    }
    return [];
  }, [
    isZh,
    onDownloadBatchZip,
    onDownloadOriginal,
    onExportFrameSequenceZip,
    onExportGodotBundle,
    onExportTga,
    selectedImages,
    single,
  ]);

  const activeSubmenuItem = useMemo(() => {
    if (!activeSubmenuId) return null;
    for (const sec of moreSections) {
      for (const item of sec.items) {
        if (item.id === activeSubmenuId && item.children?.length) return item;
      }
    }
    return null;
  }, [activeSubmenuId, moreSections]);

  const moreMenuPlacement = useMemo(() => {
    if (!moreOpen || !moreTriggerRef.current || typeof window === "undefined") return null;
    const rect = moreTriggerRef.current.getBoundingClientRect();
    return computeDropdownPosition({
      anchorRect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
      avoidRect: selectionScreenRect,
      menuWidth: 214,
      menuHeight: 360,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      viewportLeftBound: viewportScreenRect.left + safeLeftPx,
      viewportRightBound: viewportScreenRect.right - 12,
    });
  }, [
    moreOpen,
    safeLeftPx,
    selectionScreenRect,
    viewportScreenRect.left,
    viewportScreenRect.right,
  ]);

  const scheduleMoreHoverClose = () => {
    if (morePinned) return;
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setMoreOpen(false);
      setActiveSubmenuId(null);
    }, TOOLBAR_MORE_MENU_HOVER_CLOSE_DELAY_MS);
  };

  const alignmentOptions: ReadonlyArray<{
    readonly id: CanvasAlignment;
    readonly label: string;
    readonly icon: React.ReactNode;
  }> = [
    { id: "left", label: isZh ? "左对齐" : "Align Left", icon: <AlignStartVertical size={14} /> },
    { id: "center-x", label: isZh ? "水平居中" : "Center H", icon: <AlignCenterVertical size={14} /> },
    { id: "right", label: isZh ? "右对齐" : "Align Right", icon: <AlignEndVertical size={14} /> },
    { id: "top", label: isZh ? "顶对齐" : "Align Top", icon: <AlignStartHorizontal size={14} /> },
    { id: "center-y", label: isZh ? "垂直居中" : "Center V", icon: <AlignCenterHorizontal size={14} /> },
    { id: "bottom", label: isZh ? "底对齐" : "Align Bottom", icon: <AlignEndHorizontal size={14} /> },
  ];

  const toolbarBtnClass =
    "inline-flex shrink-0 items-center gap-1.5 rounded-[10px] px-2.5 py-1.5 text-[13px] font-medium whitespace-nowrap transition-colors hover:bg-[var(--qh-control)] hover:text-[var(--qh-text)] disabled:opacity-40";

  return (
    <>
      <div
        ref={toolbarRef}
        role="toolbar"
        aria-label={isZh ? "节点快捷操作栏" : "Selection Actions"}
        onPointerDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
        style={{
          left: `${Math.round(clampedCenterX)}px`,
          top: `${Math.round(toolbarTop)}px`,
          transform: "translateX(-50%)",
          backgroundColor: "var(--qh-surface)",
          borderColor: "var(--qh-line)",
          color: "var(--qh-text)",
          boxShadow: "var(--qh-elevation-floating)",
        }}
        className="absolute z-30 flex flex-nowrap items-center gap-1 rounded-[18px] border p-1.5 backdrop-blur-md select-none"
      >
        {/* 模式 A：单选主按钮区 */}
        {single
          ? collapsibleEntries
              .filter((entry) => visibleSet.has(entry.id))
              .map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={entry.onClick}
                  className={toolbarBtnClass}
                  style={{ color: "var(--qh-muted)" }}
                >
                  {entry.icon}
                  <span>{entry.label}</span>
                  {entry.hot ? (
                    <Flame size={13} className="shrink-0 text-[#f4511e]" aria-hidden="true" />
                  ) : null}
                </button>
              ))
          : (
            /* 模式 B：多选专业排版与批量操作区（对齐 / 分布 / 网格排列） */
            <>
              {canSendToCreation && selectedImageIds.length > 0 ? (
                <button
                  type="button"
                  onClick={() => onSendToCreation(selectedImageIds)}
                  className={toolbarBtnClass}
                  style={{ color: "var(--qh-muted)" }}
                >
                  <Sparkles size={15} />
                  <span>
                    {isZh
                      ? `引用到创作 (${selectedImageIds.length})`
                      : `Use in Create (${selectedImageIds.length})`}
                  </span>
                </button>
              ) : null}

              {/* 对齐下拉 */}
              <div className="relative">
                <button
                  type="button"
                  disabled={movableCount < 2}
                  onClick={() => {
                    closeMore();
                    setMultiPopover((p) => (p === "align" ? null : "align"));
                  }}
                  className={toolbarBtnClass}
                  style={{
                    backgroundColor: multiPopover === "align" ? "var(--qh-control)" : undefined,
                    color: multiPopover === "align" ? "var(--qh-text)" : "var(--qh-muted)",
                  }}
                >
                  <AlignStartVertical size={15} />
                  <span>{isZh ? "对齐" : "Align"}</span>
                  <ChevronDown size={12} className="opacity-70" />
                </button>
                {multiPopover === "align" ? (
                  <div
                    role="menu"
                    className="absolute top-full left-1/2 z-50 mt-2 grid w-[224px] -translate-x-1/2 grid-cols-2 gap-1 rounded-[14px] border p-1.5 backdrop-blur-xl"
                    style={{
                      backgroundColor: "var(--qh-surface)",
                      borderColor: "var(--qh-line)",
                      boxShadow: "var(--qh-elevation-floating)",
                    }}
                  >
                    {alignmentOptions.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMultiPopover(null);
                          onAlignSelected(opt.id);
                        }}
                        className="flex items-center gap-1.5 rounded-[9px] px-2.5 py-2 text-left text-[12px] font-medium transition-colors hover:bg-[var(--qh-raised)]"
                        style={{ color: "var(--qh-text)" }}
                      >
                        <span style={{ color: "var(--qh-muted)" }}>{opt.icon}</span>
                        <span>{opt.label}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              {/* 分布下拉（≥3 个可移动元素启用） */}
              <div className="relative">
                <button
                  type="button"
                  disabled={movableCount < 3}
                  onClick={() => {
                    closeMore();
                    setMultiPopover((p) => (p === "distribute" ? null : "distribute"));
                  }}
                  className={toolbarBtnClass}
                  style={{
                    backgroundColor:
                      multiPopover === "distribute" ? "var(--qh-control)" : undefined,
                    color: multiPopover === "distribute" ? "var(--qh-text)" : "var(--qh-muted)",
                  }}
                >
                  <span>{isZh ? "分布" : "Distribute"}</span>
                  <ChevronDown size={12} className="opacity-70" />
                </button>
                {multiPopover === "distribute" ? (
                  <div
                    role="menu"
                    className="absolute top-full left-1/2 z-50 mt-2 grid w-[176px] -translate-x-1/2 gap-1 rounded-[14px] border p-1.5 backdrop-blur-xl"
                    style={{
                      backgroundColor: "var(--qh-surface)",
                      borderColor: "var(--qh-line)",
                      boxShadow: "var(--qh-elevation-floating)",
                    }}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMultiPopover(null);
                        onDistributeSelected("horizontal");
                      }}
                      className="flex items-center gap-2 rounded-[9px] px-2.5 py-2 text-left text-[12px] font-medium hover:bg-[var(--qh-raised)]"
                      style={{ color: "var(--qh-text)" }}
                    >
                      <AlignHorizontalDistributeCenter size={14} style={{ color: "var(--qh-muted)" }} />
                      <span>{isZh ? "水平均匀分布" : "Distribute H"}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMultiPopover(null);
                        onDistributeSelected("vertical");
                      }}
                      className="flex items-center gap-2 rounded-[9px] px-2.5 py-2 text-left text-[12px] font-medium hover:bg-[var(--qh-raised)]"
                      style={{ color: "var(--qh-text)" }}
                    >
                      <AlignVerticalDistributeCenter size={14} style={{ color: "var(--qh-muted)" }} />
                      <span>{isZh ? "垂直均匀分布" : "Distribute V"}</span>
                    </button>
                  </div>
                ) : null}
              </div>

              {/* 网格自动排列 + 自定义列×行设置 */}
              <div className="relative flex items-center">
                <button
                  type="button"
                  disabled={movableCount < 2}
                  onClick={() => {
                    setMultiPopover(null);
                    onArrangeSelected();
                  }}
                  title={isZh ? "一键自动网格整齐排列" : "Auto-arrange in grid"}
                  className="inline-flex items-center gap-1.5 rounded-l-[10px] py-1.5 pr-1 pl-2.5 text-[13px] font-medium whitespace-nowrap transition-colors hover:bg-[var(--qh-control)] hover:text-[var(--qh-text)] disabled:opacity-40"
                  style={{ color: "var(--qh-muted)" }}
                >
                  <Grid3x3 size={15} />
                  <span>{isZh ? "排列" : "Arrange"}</span>
                </button>
                <button
                  type="button"
                  disabled={movableCount < 2}
                  aria-label={isZh ? "排列行列设置" : "Grid settings"}
                  onClick={() => {
                    closeMore();
                    setMultiPopover((p) => (p === "arrange" ? null : "arrange"));
                  }}
                  className="inline-flex items-center rounded-r-[10px] py-1.5 pr-2 pl-1 transition-colors hover:bg-[var(--qh-control)] hover:text-[var(--qh-text)] disabled:opacity-40"
                  style={{
                    backgroundColor: multiPopover === "arrange" ? "var(--qh-control)" : undefined,
                    color: multiPopover === "arrange" ? "var(--qh-text)" : "var(--qh-muted)",
                  }}
                >
                  <ChevronDown size={12} />
                </button>

                {multiPopover === "arrange" ? (
                  <div
                    className="absolute top-full right-0 z-50 mt-2 w-[236px] rounded-[14px] border p-3 backdrop-blur-xl"
                    style={{
                      backgroundColor: "var(--qh-surface)",
                      borderColor: "var(--qh-line)",
                      color: "var(--qh-text)",
                      boxShadow: "var(--qh-elevation-floating)",
                    }}
                  >
                    <div className="grid grid-cols-2 gap-2.5 text-[11.5px]">
                      <label className="space-y-1">
                        <span style={{ color: "var(--qh-muted)" }}>{isZh ? "列数" : "Columns"}</span>
                        <input
                          type="number"
                          min={1}
                          max={32}
                          value={arrangeCols}
                          onChange={(e) => setArrangeCols(e.target.value)}
                          className="w-full rounded-[9px] border px-2 py-1.5 font-mono text-[12.5px] font-semibold outline-none"
                          style={{
                            backgroundColor: "var(--qh-raised)",
                            borderColor: "var(--qh-line-strong)",
                            color: "var(--qh-text)",
                            boxShadow: "none",
                          }}
                        />
                      </label>
                      <label className="space-y-1">
                        <span style={{ color: "var(--qh-muted)" }}>{isZh ? "行数" : "Rows"}</span>
                        <input
                          type="number"
                          min={1}
                          max={32}
                          value={arrangeRows}
                          onChange={(e) => setArrangeRows(e.target.value)}
                          className="w-full rounded-[9px] border px-2 py-1.5 font-mono text-[12.5px] font-semibold outline-none"
                          style={{
                            backgroundColor: "var(--qh-raised)",
                            borderColor: "var(--qh-line-strong)",
                            color: "var(--qh-text)",
                            boxShadow: "none",
                          }}
                        />
                      </label>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const cols = Math.max(1, Number(arrangeCols) || 1);
                        const rows = Math.max(1, Number(arrangeRows) || 1);
                        setMultiPopover(null);
                        onArrangeSelected({ columns: cols, rows });
                      }}
                      className="mt-2.5 w-full rounded-[10px] py-1.5 text-[12px] font-semibold transition-opacity hover:opacity-90"
                      style={{
                        backgroundColor: "var(--qh-primary-bg)",
                        color: "var(--qh-primary-fg)",
                      }}
                    >
                      {isZh ? "应用网格排列" : "Apply Grid"}
                    </button>
                  </div>
                ) : null}
              </div>
            </>
          )}

        <div className="mx-0.5 h-4 w-px shrink-0" style={{ backgroundColor: "var(--qh-line)" }} />

        {/* 更多工具（支持悬停自动展开 + 点击固定 + menu-aim 级联子菜单） */}
        <button
          ref={moreTriggerRef}
          type="button"
          aria-haspopup="menu"
          aria-expanded={moreOpen}
          onPointerEnter={(e) => {
            if (e.pointerType !== "mouse") return;
            if (closeTimerRef.current !== null) {
              window.clearTimeout(closeTimerRef.current);
              closeTimerRef.current = null;
            }
            if (moreOpen) return;
            openTimerRef.current = window.setTimeout(() => {
              openTimerRef.current = null;
              setMultiPopover(null);
              setMoreOpen(true);
              setMorePinned(false);
            }, TOOLBAR_MORE_MENU_HOVER_OPEN_DELAY_MS);
          }}
          onPointerLeave={(e) => {
            if (e.pointerType !== "mouse") return;
            if (openTimerRef.current !== null) {
              window.clearTimeout(openTimerRef.current);
              openTimerRef.current = null;
            }
            if (moreOpen) scheduleMoreHoverClose();
          }}
          onClick={(e) => {
            e.stopPropagation();
            clearTimers();
            setMultiPopover(null);
            if (moreOpen && morePinned) {
              closeMore();
            } else {
              setMoreOpen(true);
              setMorePinned(true);
            }
          }}
          className={toolbarBtnClass}
          style={{
            backgroundColor: moreOpen ? "var(--qh-control)" : undefined,
            color: moreOpen ? "var(--qh-text)" : "var(--qh-muted)",
          }}
          title={isZh ? "更多工具与图层操作" : "More Tools & Layers"}
        >
          <LayoutGrid size={14} />
          {!priority.compactRight ? <span>{isZh ? "更多工具" : "More"}</span> : null}
          <ChevronDown size={12} className="opacity-70" />
        </button>

        {/* 下载拆分按钮（原图 / TGA / 序列帧 ZIP / Godot 4 / 批量打包） */}
        {downloadSplitOptions.length > 0 ? (
          <>
            <div
              className="mx-0.5 h-4 w-px shrink-0"
              style={{ backgroundColor: "var(--qh-line)" }}
            />
            <CanvasDownloadSplitButton
              contextKey={selectionKey}
              canvasTheme={canvasTheme}
              label={isZh ? "下载" : "Export"}
              tooltip={isZh ? "下载或导出多种游戏格式" : "Download or export game formats"}
              compact={priority.compactDownload}
              busy={exportBusy}
              avoidRect={selectionScreenRect}
              viewportLeftBound={viewportScreenRect.left + safeLeftPx}
              viewportRightBound={viewportScreenRect.right - 12}
              options={downloadSplitOptions}
              onBeforeOpen={() => {
                closeMore();
                setMultiPopover(null);
              }}
            />
          </>
        ) : null}

        {/* 删除按钮 */}
        <button
          type="button"
          onClick={onDelete}
          title={isZh ? "删除 (Delete)" : "Delete"}
          className="ml-0.5 inline-grid h-8 w-8 shrink-0 place-items-center rounded-[10px] transition-colors hover:bg-[var(--qh-danger-bg)] hover:text-[var(--qh-danger-text)]"
          style={{ color: "var(--qh-muted)" }}
        >
          <Trash2 size={15} />
        </button>
      </div>

      {/* Portal 级「更多工具」主菜单 + 级联二级子菜单 */}
      {moreOpen && moreMenuPlacement && typeof document !== "undefined"
        ? createPortal(
            <div data-canvas-theme={canvasTheme}>
              <div
                ref={moreMenuRef}
                role="menu"
                onPointerDown={(e) => e.stopPropagation()}
                onPointerMove={(e) => {
                  lastPtrRef.current = { x: e.clientX, y: e.clientY };
                }}
                onPointerEnter={() => {
                  if (closeTimerRef.current !== null) {
                    window.clearTimeout(closeTimerRef.current);
                    closeTimerRef.current = null;
                  }
                }}
                onPointerLeave={(e) => {
                  if (e.pointerType === "mouse") scheduleMoreHoverClose();
                }}
                style={{
                  left: `${moreMenuPlacement.left}px`,
                  top: `${moreMenuPlacement.top}px`,
                  maxHeight: `${moreMenuPlacement.maxHeight}px`,
                  backgroundColor: "var(--qh-surface)",
                  borderColor: "var(--qh-line)",
                  color: "var(--qh-text)",
                  boxShadow: "var(--qh-elevation-floating)",
                }}
                className="fixed z-[140] w-[216px] overflow-y-auto rounded-[14px] border p-1.5 text-[12.5px] backdrop-blur-xl select-none"
              >
                {moreSections.map((sec, secIdx) => (
                  <div
                    key={sec.id}
                    className={secIdx > 0 ? "mt-1.5 border-t pt-1.5" : undefined}
                    style={secIdx > 0 ? { borderColor: "var(--qh-line)" } : undefined}
                  >
                    <div
                      className="px-2.5 py-0.5 text-[10.5px] font-semibold"
                      style={{ color: "var(--qh-subtle)" }}
                    >
                      {sec.title}
                    </div>
                    {sec.items.map((item) => {
                      const hasSub = Boolean(item.children?.length);
                      const isSubOpen = hasSub && activeSubmenuId === item.id;
                      return (
                        <div
                          key={item.id}
                          onPointerEnter={(e) => {
                            if (e.pointerType !== "mouse") return;
                            const nextSubId = hasSub && !item.disabled ? item.id : null;
                            if (nextSubId === activeSubmenuId) return;
                            const subRect = submenuRef.current?.getBoundingClientRect();
                            if (
                              activeSubmenuId &&
                              subRect &&
                              lastPtrRef.current &&
                              isPointInMenuAimTriangle(
                                { x: e.clientX, y: e.clientY },
                                lastPtrRef.current,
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
                              aimTimerRef.current = window.setTimeout(() => {
                                aimTimerRef.current = null;
                                setActiveSubmenuId(nextSubId);
                              }, 220);
                              return;
                            }
                            if (aimTimerRef.current !== null) {
                              window.clearTimeout(aimTimerRef.current);
                              aimTimerRef.current = null;
                            }
                            setActiveSubmenuId(nextSubId);
                          }}
                          className="flex items-center gap-1"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            disabled={item.disabled}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (item.disabled) return;
                              if (hasSub) {
                                setActiveSubmenuId((cur) => (cur === item.id ? null : item.id));
                                setMorePinned(true);
                              } else {
                                item.onSelect?.();
                              }
                            }}
                            className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-[9px] px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--qh-raised)] disabled:opacity-45"
                            style={{
                              backgroundColor: isSubOpen ? "var(--qh-raised)" : undefined,
                              color: item.danger ? "var(--qh-danger-text)" : "var(--qh-text)",
                            }}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <span className="shrink-0" style={{ color: "var(--qh-muted)" }}>
                                {item.icon}
                              </span>
                              <span className="truncate font-medium">{item.label}</span>
                            </span>
                            {hasSub ? (
                              <ChevronRight size={13} style={{ color: "var(--qh-subtle)" }} />
                            ) : null}
                          </button>
                          {item.trailingControl ? (
                            <div className="pr-1.5">{item.trailingControl}</div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>

              {activeSubmenuItem?.children ? (
                <div
                  ref={submenuRef}
                  role="menu"
                  onPointerDown={(e) => e.stopPropagation()}
                  onPointerEnter={() => {
                    if (closeTimerRef.current !== null) {
                      window.clearTimeout(closeTimerRef.current);
                      closeTimerRef.current = null;
                    }
                    if (aimTimerRef.current !== null) {
                      window.clearTimeout(aimTimerRef.current);
                      aimTimerRef.current = null;
                    }
                  }}
                  onPointerLeave={(e) => {
                    if (e.pointerType === "mouse") scheduleMoreHoverClose();
                  }}
                  style={{
                    left: `${
                      moreMenuPlacement.preferredSubmenuSide === "right"
                        ? Math.min(window.innerWidth - 208, moreMenuPlacement.left + 222)
                        : Math.max(12, moreMenuPlacement.left - 204)
                    }px`,
                    top: `${moreMenuPlacement.top}px`,
                    backgroundColor: "var(--qh-surface)",
                    borderColor: "var(--qh-line)",
                    color: "var(--qh-text)",
                    boxShadow: "var(--qh-elevation-floating)",
                  }}
                  className="fixed z-[141] w-[198px] rounded-[14px] border p-1.5 text-[12.5px] backdrop-blur-xl select-none"
                >
                  <div
                    className="px-2.5 py-1 text-[10.5px] font-semibold"
                    style={{ color: "var(--qh-subtle)" }}
                  >
                    {activeSubmenuItem.label}
                  </div>
                  {activeSubmenuItem.children.map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      role="menuitem"
                      disabled={sub.disabled}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!sub.disabled) sub.onSelect();
                      }}
                      className="flex w-full items-center gap-2 rounded-[9px] px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--qh-raised)] disabled:opacity-45"
                      style={{ color: "var(--qh-text)" }}
                    >
                      <span className="shrink-0" style={{ color: "var(--qh-muted)" }}>
                        {sub.icon}
                      </span>
                      <span className="truncate font-medium">{sub.label}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </>
  );
});
