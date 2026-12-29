// 无限画布右键上下文菜单（对齐 nano-banana-webapp Quiet Horizon CanvasImageContextMenu）
// 支持单节点、多选节点与空白画布三态，严格遵循 --qh-* 独立画布主题令牌。
import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDownToLine,
  ArrowUpToLine,
  AtSign,
  BookmarkPlus,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Crop,
  Download,
  Eraser,
  EyeOff,
  FlipHorizontal2,
  FlipVertical2,
  Grid3x3,
  Group,
  Layers,
  LayoutGrid,
  Lock,
  Maximize,
  Pencil,
  Redo2,
  Scissors,
  Sparkles,
  Trash2,
  Undo2,
  Ungroup,
  Unlock,
  Upload,
  Wand2,
} from "lucide-react";
import type { CanvasThemeId } from "../core/canvasShortcuts.js";
import type { CanonicalCanvasElement, CanvasImageNode } from "../types.js";
import type { CanvasLayerDirection } from "./CanvasSelectionToolbar.js";

export interface CanvasContextMenuState {
  readonly x: number;
  readonly y: number;
  readonly targetElement: CanonicalCanvasElement | null;
}

export interface CanvasContextMenuProps {
  readonly locale: "zh-CN" | "en";
  readonly canvasTheme: CanvasThemeId;
  readonly state: CanvasContextMenuState | null;
  readonly selectedCount: number;
  readonly selectedImageElements: readonly CanvasImageNode[];
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly canPasteClipboard: boolean;
  readonly gridVisible: boolean;
  readonly canUpload: boolean;
  readonly canSendToCreation: boolean;
  readonly canMentionInChat: boolean;
  readonly canSaveLibrary: boolean;
  readonly onClose: () => void;
  readonly onOpenWorkshop: (el: CanonicalCanvasElement) => void;
  readonly onOpenAllFeatures: () => void;
  readonly onSendToCreation: (ids: readonly string[]) => void;
  readonly onRunImageTool: (
    tool: "image-edit" | "remove-background",
    el: CanonicalCanvasElement,
  ) => void;
  readonly onStartCrop: (el: CanvasImageNode) => void;
  readonly onFlipImages: (
    elements: readonly CanvasImageNode[],
    direction: "horizontal" | "vertical",
  ) => void;
  readonly onPackSpritesheet: (elements: readonly CanvasImageNode[]) => void;
  readonly onMergeImages: (elements: readonly CanvasImageNode[]) => void;
  readonly onDownloadElement?: (el: CanonicalCanvasElement) => void;
  readonly onSaveToLibrary?: (el: CanonicalCanvasElement) => void;
  readonly onMentionInChat?: () => void;
  readonly onCopySelected: () => void;
  readonly onCutSelected: () => void;
  readonly onPasteClipboard: () => void;
  readonly onDuplicate: () => void;
  readonly onMoveLayer: (id: string, dir: CanvasLayerDirection) => void;
  readonly onGroup: () => void;
  readonly onUngroup: (id: string) => void;
  readonly onToggleLock: (ids: readonly string[]) => void;
  readonly onHide: (ids: readonly string[]) => void;
  readonly onDelete: () => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onFitView: () => void;
  readonly onToggleGrid: () => void;
  readonly onTriggerUpload: () => void;
}

export const CanvasContextMenu = React.memo(function CanvasContextMenu(
  props: CanvasContextMenuProps,
): React.ReactElement | null {
  const {
    locale,
    canvasTheme,
    state,
    selectedCount,
    selectedImageElements,
    canUndo,
    canRedo,
    canPasteClipboard,
    gridVisible,
    canUpload,
    canSendToCreation,
    canMentionInChat,
    canSaveLibrary,
    onClose,
    onOpenWorkshop,
    onOpenAllFeatures,
    onSendToCreation,
    onRunImageTool,
    onStartCrop,
    onFlipImages,
    onPackSpritesheet,
    onMergeImages,
    onDownloadElement,
    onSaveToLibrary,
    onMentionInChat,
    onCopySelected,
    onCutSelected,
    onPasteClipboard,
    onDuplicate,
    onMoveLayer,
    onGroup,
    onUngroup,
    onToggleLock,
    onHide,
    onDelete,
    onUndo,
    onRedo,
    onFitView,
    onToggleGrid,
    onTriggerUpload,
  } = props;

  const menuRef = useRef<HTMLDivElement | null>(null);
  const isZh = locale === "zh-CN";

  useEffect(() => {
    if (!state) return;
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose, state]);

  if (!state || typeof document === "undefined") return null;

  const el = state.targetElement;
  const menuW = 224;
  const estH = el ? 420 : 280;
  const left = Math.min(Math.max(10, state.x), Math.max(10, window.innerWidth - menuW - 10));
  const top = Math.min(Math.max(10, state.y), Math.max(10, window.innerHeight - estH - 10));

  const run = (fn: () => void) => () => {
    onClose();
    fn();
  };

  return createPortal(
    <div data-canvas-theme={canvasTheme}>
      <div
        ref={menuRef}
        role="menu"
        onPointerDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
        style={{
          left: `${Math.round(left)}px`,
          top: `${Math.round(top)}px`,
          width: `${menuW}px`,
          backgroundColor: "var(--qh-surface)",
          borderColor: "var(--qh-line)",
          color: "var(--qh-text)",
          boxShadow: "var(--qh-elevation-floating)",
        }}
        className="fixed z-[145] max-h-[calc(100vh-20px)] overflow-y-auto rounded-[14px] border p-1.5 text-[12.5px] backdrop-blur-xl select-none"
      >
        {el ? (
          <>
            <MenuRow
              icon={<Copy size={14} />}
              label={isZh ? "复制" : "Copy"}
              shortcut="Ctrl+C"
              onClick={run(onCopySelected)}
            />
            <MenuRow
              icon={<Scissors size={14} />}
              label={isZh ? "剪切" : "Cut"}
              shortcut="Ctrl+X"
              disabled={Boolean(el.locked)}
              onClick={run(onCutSelected)}
            />
            <MenuRow
              icon={<ClipboardPaste size={14} />}
              label={isZh ? "粘贴" : "Paste"}
              shortcut="Ctrl+V"
              disabled={!canPasteClipboard}
              onClick={run(onPasteClipboard)}
            />
            <MenuRow
              icon={<CopyPlus size={14} />}
              label={isZh ? "快速副本" : "Duplicate"}
              shortcut="Ctrl+D"
              onClick={run(onDuplicate)}
            />

            <MenuSep />

            {el.type !== "group" ? (
              <MenuRow
                icon={<Pencil size={14} />}
                label={isZh ? "打开工坊 / 编辑器" : "Open Workshop / Editor"}
                onClick={run(() => onOpenWorkshop(el))}
              />
            ) : null}

            {el.type === "image" && canSendToCreation ? (
              <MenuRow
                icon={<Sparkles size={14} />}
                label={isZh ? "引用到创作面板" : "Use in Creation Panel"}
                onClick={run(() => onSendToCreation([el.id]))}
              />
            ) : null}

            {el.type === "image" ? (
              <>
                <MenuRow
                  icon={<Wand2 size={14} />}
                  label={isZh ? "万能编辑" : "Universal Edit"}
                  onClick={run(() => onRunImageTool("image-edit", el))}
                />
                <MenuRow
                  icon={<Eraser size={14} />}
                  label={isZh ? "AI 去背景" : "AI Remove Background"}
                  onClick={run(() => onRunImageTool("remove-background", el))}
                />
                <MenuRow
                  icon={<Crop size={14} />}
                  label={isZh ? "画布裁切" : "Crop Image"}
                  onClick={run(() => onStartCrop(el))}
                />
                <MenuRow
                  icon={<FlipHorizontal2 size={14} />}
                  label={isZh ? "水平翻转" : "Flip Horizontal"}
                  onClick={run(() =>
                    onFlipImages(
                      selectedImageElements.length > 1 ? selectedImageElements : [el],
                      "horizontal",
                    ),
                  )}
                />
                <MenuRow
                  icon={<FlipVertical2 size={14} />}
                  label={isZh ? "垂直翻转" : "Flip Vertical"}
                  onClick={run(() =>
                    onFlipImages(
                      selectedImageElements.length > 1 ? selectedImageElements : [el],
                      "vertical",
                    ),
                  )}
                />
              </>
            ) : null}

            {selectedImageElements.length >= 2 ? (
              <>
                <MenuSep />
                <MenuRow
                  icon={<Grid3x3 size={14} />}
                  label={isZh ? "拼合为精灵表" : "Pack Spritesheet"}
                  onClick={run(() => onPackSpritesheet(selectedImageElements))}
                />
                <MenuRow
                  icon={<Layers size={14} />}
                  label={isZh ? "合并为单张图片" : "Merge Images"}
                  onClick={run(() => onMergeImages(selectedImageElements))}
                />
              </>
            ) : null}

            {canMentionInChat && onMentionInChat ? (
              <MenuRow
                icon={<AtSign size={14} />}
                label={isZh ? "@引用到编程对话" : "@Mention in Chat"}
                onClick={run(onMentionInChat)}
              />
            ) : null}

            <MenuSep />

            <MenuRow
              icon={<ArrowUpToLine size={14} />}
              label={isZh ? "置于顶层" : "Bring to Front"}
              onClick={run(() => onMoveLayer(el.id, "front"))}
            />
            <MenuRow
              icon={<ArrowDownToLine size={14} />}
              label={isZh ? "置于底层" : "Send to Back"}
              onClick={run(() => onMoveLayer(el.id, "back"))}
            />
            {selectedCount >= 2 ? (
              <MenuRow
                icon={<Group size={14} />}
                label={isZh ? "编组" : "Group"}
                shortcut="Ctrl+G"
                onClick={run(onGroup)}
              />
            ) : null}
            {el.type === "group" ? (
              <MenuRow
                icon={<Ungroup size={14} />}
                label={isZh ? "解散编组" : "Ungroup"}
                onClick={run(() => onUngroup(el.id))}
              />
            ) : null}
            <MenuRow
              icon={el.locked ? <Unlock size={14} /> : <Lock size={14} />}
              label={el.locked ? (isZh ? "解锁" : "Unlock") : isZh ? "锁定" : "Lock"}
              onClick={run(() => onToggleLock([el.id]))}
            />
            <MenuRow
              icon={<EyeOff size={14} />}
              label={isZh ? "隐藏图层" : "Hide Layer"}
              onClick={run(() => onHide([el.id]))}
            />

            {el.type === "image" && onDownloadElement ? (
              <MenuRow
                icon={<Download size={14} />}
                label={isZh ? "下载原图" : "Download Original"}
                onClick={run(() => onDownloadElement(el))}
              />
            ) : null}
            {(el.type === "image" || el.type === "audio") && canSaveLibrary && onSaveToLibrary ? (
              <MenuRow
                icon={<BookmarkPlus size={14} />}
                label={isZh ? "收藏到个人素材库" : "Save to Library"}
                onClick={run(() => onSaveToLibrary(el))}
              />
            ) : null}

            <MenuSep />

            <MenuRow
              danger
              icon={<Trash2 size={14} />}
              label={isZh ? "删除" : "Delete"}
              shortcut="Del"
              onClick={run(onDelete)}
            />
          </>
        ) : (
          <>
            <MenuRow
              icon={<ClipboardPaste size={14} />}
              label={isZh ? "粘贴到画布" : "Paste"}
              shortcut="Ctrl+V"
              disabled={!canPasteClipboard}
              onClick={run(onPasteClipboard)}
            />
            <MenuRow
              icon={<Undo2 size={14} />}
              label={isZh ? "撤销" : "Undo"}
              shortcut="Ctrl+Z"
              disabled={!canUndo}
              onClick={run(onUndo)}
            />
            <MenuRow
              icon={<Redo2 size={14} />}
              label={isZh ? "重做" : "Redo"}
              shortcut="Ctrl+Y"
              disabled={!canRedo}
              onClick={run(onRedo)}
            />

            <MenuSep />

            <MenuRow
              icon={<LayoutGrid size={14} />}
              label={isZh ? "全部功能与新建节点" : "All Features & New Nodes"}
              shortcut="Ctrl+K"
              onClick={run(onOpenAllFeatures)}
            />
            {canUpload ? (
              <MenuRow
                icon={<Upload size={14} />}
                label={isZh ? "上传本地图片 / 音频" : "Upload Local Media"}
                onClick={run(onTriggerUpload)}
              />
            ) : null}

            <MenuSep />

            <MenuRow
              icon={<Maximize size={14} />}
              label={isZh ? "显示全部画布元素" : "Fit All Elements"}
              shortcut="Shift+1"
              onClick={run(onFitView)}
            />
            <MenuRow
              icon={<Grid3x3 size={14} />}
              label={
                gridVisible
                  ? isZh
                    ? "隐藏像素网格"
                    : "Hide Pixel Grid"
                  : isZh
                    ? "显示像素网格"
                    : "Show Pixel Grid"
              }
              shortcut="G"
              onClick={run(onToggleGrid)}
            />
          </>
        )}
      </div>
    </div>,
    document.body,
  );
});

function MenuRow(props: {
  readonly icon: React.ReactNode;
  readonly label: string;
  readonly shortcut?: string;
  readonly danger?: boolean;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={props.disabled}
      onClick={props.onClick}
      className="flex w-full items-center justify-between gap-2 rounded-[9px] px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--qh-raised)] disabled:opacity-40"
      style={{ color: props.danger ? "var(--qh-danger-text)" : "var(--qh-text)" }}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span
          className="shrink-0"
          style={{ color: props.danger ? "var(--qh-danger-text)" : "var(--qh-muted)" }}
        >
          {props.icon}
        </span>
        <span className="truncate font-medium">{props.label}</span>
      </span>
      {props.shortcut ? (
        <span className="shrink-0 font-mono text-[10.5px]" style={{ color: "var(--qh-subtle)" }}>
          {props.shortcut}
        </span>
      ) : null}
    </button>
  );
}

function MenuSep(): React.ReactElement {
  return <div className="my-1 h-px" style={{ backgroundColor: "var(--qh-line)" }} />;
}
