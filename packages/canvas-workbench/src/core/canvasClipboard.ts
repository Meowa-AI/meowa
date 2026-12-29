// 无限画布跨画布板选择剪贴板（支持 Ctrl+C 复制、Ctrl+X 剪切、Ctrl+V 同板或跨画布粘贴）
// 严格遵循实例级与持久化序列化原则，不使用跨会话不可控的可变单例状态

import type { CanonicalCanvasElement } from "../types.js";

const CLIPBOARD_STORAGE_KEY = "meowa:canvas:selection-clipboard:v1";

export interface CanvasSelectionClipboardPayload {
  readonly format: "meowa-canvas-clipboard";
  readonly schemaVersion: 1;
  readonly sourceBoardId: string;
  readonly copiedAt: number;
  readonly elements: readonly CanonicalCanvasElement[];
}

/** 序列化选中画布元素并写入持久化剪贴板（跨画布标签页可直接粘贴） */
export function writeCanvasSelectionClipboard(
  sourceBoardId: string,
  elements: readonly CanonicalCanvasElement[],
): CanvasSelectionClipboardPayload | null {
  const copyable = elements.filter((el) => el.type !== "group" && !el.hidden);
  if (copyable.length === 0) return null;
  const payload: CanvasSelectionClipboardPayload = {
    format: "meowa-canvas-clipboard",
    schemaVersion: 1,
    sourceBoardId,
    copiedAt: Date.now(),
    elements: copyable.map((el) => {
      const { parentGroupId: _dropGroup, ...rest } = el;
      return rest as CanonicalCanvasElement;
    }),
  };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(CLIPBOARD_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // 忽略存储配额限制
    }
  }
  return payload;
}

/** 读取最近一次站内画布剪贴板载荷 */
export function readCanvasSelectionClipboard(): CanvasSelectionClipboardPayload | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CLIPBOARD_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CanvasSelectionClipboardPayload>;
    if (
      parsed.format !== "meowa-canvas-clipboard" ||
      parsed.schemaVersion !== 1 ||
      !Array.isArray(parsed.elements) ||
      parsed.elements.length === 0
    ) {
      return null;
    }
    return parsed as CanvasSelectionClipboardPayload;
  } catch {
    return null;
  }
}

/** 将剪贴板内的元素物化为新 ID 节点并按目标中心点或同板偏移落位 */
export function materializeClipboardElements(params: {
  readonly payload: CanvasSelectionClipboardPayload;
  readonly targetBoardId: string;
  readonly existingElements: readonly CanonicalCanvasElement[];
  readonly targetCenterWorld?: { readonly x: number; readonly y: number };
  readonly pasteCountOffset?: number;
}): readonly CanonicalCanvasElement[] {
  const { payload, targetBoardId, existingElements, targetCenterWorld, pasteCountOffset = 1 } =
    params;
  const src = payload.elements;
  if (src.length === 0) return [];

  const minX = Math.min(...src.map((e) => e.x));
  const minY = Math.min(...src.map((e) => e.y));
  const maxX = Math.max(...src.map((e) => e.x + e.width));
  const maxY = Math.max(...src.map((e) => e.y + e.height));
  const bboxCenterX = (minX + maxX) / 2;
  const bboxCenterY = (minY + maxY) / 2;

  const sameBoard = payload.sourceBoardId === targetBoardId;
  const step = Math.max(1, pasteCountOffset) * 32;
  const dx =
    targetCenterWorld && !sameBoard
      ? Math.round(targetCenterWorld.x - bboxCenterX)
      : step;
  const dy =
    targetCenterWorld && !sameBoard
      ? Math.round(targetCenterWorld.y - bboxCenterY)
      : step;

  const stamp = Date.now().toString(36).slice(-5);
  const maxZ = existingElements.reduce((m, e) => Math.max(m, e.zIndex ?? 0), 0);

  return src.map((el, idx) => ({
    ...el,
    id: `${el.id.replace(/_paste_[a-z0-9_]+$/u, "")}_paste_${stamp}_${idx}`,
    x: Math.round(el.x + dx),
    y: Math.round(el.y + dy),
    zIndex: maxZ + idx + 1,
    locked: false,
  }));
}
