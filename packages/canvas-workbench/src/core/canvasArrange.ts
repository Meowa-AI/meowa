// 无限画布多选排版核心算法：6 向对齐（Align）、水平/垂直均分（Distribute）、网格自动与自定义行列排列（Arrange）
// 纯函数零副作用，严格跳过锁定元素，1:1 对齐 nano-banana-webapp/utils/canvasArrange.ts

import type { CanonicalCanvasElement } from "../types.js";

export type CanvasAlignment = "left" | "center-x" | "right" | "top" | "center-y" | "bottom";
export type CanvasDistribution = "horizontal" | "vertical";

export interface CanvasArrangeOptions {
  readonly columns?: number;
  readonly rows?: number;
  readonly gap?: number;
}

/** 筛出参与多选排版的可移动顶级元素（排除隐藏、锁定与编组容器本身） */
export function getMovableArrangeTargets(
  elements: readonly CanonicalCanvasElement[],
  selectedIds: ReadonlySet<string>,
): readonly CanonicalCanvasElement[] {
  return elements.filter(
    (el) => selectedIds.has(el.id) && !el.hidden && !el.locked && el.type !== "group",
  );
}

/** 根据选中元素数量推导默认网格列数与行数（尽量贴近黄金视觉比例） */
export function getDefaultArrangeGrid(count: number): {
  readonly columns: number;
  readonly rows: number;
} {
  const safe = Math.max(1, count);
  const columns = Math.ceil(Math.sqrt(safe));
  const rows = Math.ceil(safe / columns);
  return { columns, rows };
}

/** 6 向对齐选中元素（左 / 水平居中 / 右 / 顶 / 垂直居中 / 底） */
export function alignCanvasElements(
  elements: readonly CanonicalCanvasElement[],
  selectedIds: ReadonlySet<string>,
  alignment: CanvasAlignment,
): readonly CanonicalCanvasElement[] {
  const targets = getMovableArrangeTargets(elements, selectedIds);
  if (targets.length < 2) return elements;

  const minX = Math.min(...targets.map((e) => e.x));
  const maxX = Math.max(...targets.map((e) => e.x + e.width));
  const minY = Math.min(...targets.map((e) => e.y));
  const maxY = Math.max(...targets.map((e) => e.y + e.height));
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  const posById = new Map<string, { readonly x: number; readonly y: number }>();
  for (const el of targets) {
    let x = el.x;
    let y = el.y;
    if (alignment === "left") x = minX;
    else if (alignment === "center-x") x = Math.round(midX - el.width / 2);
    else if (alignment === "right") x = Math.round(maxX - el.width);
    else if (alignment === "top") y = minY;
    else if (alignment === "center-y") y = Math.round(midY - el.height / 2);
    else if (alignment === "bottom") y = Math.round(maxY - el.height);
    posById.set(el.id, { x, y });
  }

  return elements.map((el) => {
    const next = posById.get(el.id);
    return next ? { ...el, x: next.x, y: next.y } : el;
  });
}

/** 水平或垂直均匀分布 3 个及以上选中元素的间距（保持两端外边界锚定不动） */
export function distributeCanvasElements(
  elements: readonly CanonicalCanvasElement[],
  selectedIds: ReadonlySet<string>,
  distribution: CanvasDistribution,
): readonly CanonicalCanvasElement[] {
  const targets = [...getMovableArrangeTargets(elements, selectedIds)];
  if (targets.length < 3) return elements;

  const posById = new Map<string, { readonly x: number; readonly y: number }>();

  if (distribution === "horizontal") {
    targets.sort((a, b) => a.x - b.x || a.y - b.y);
    const first = targets[0]!;
    const last = targets[targets.length - 1]!;
    const totalSpan = last.x + last.width - first.x;
    const totalWidth = targets.reduce((sum, el) => sum + el.width, 0);
    const gap = (totalSpan - totalWidth) / (targets.length - 1);
    let cursor = first.x;
    for (const el of targets) {
      posById.set(el.id, { x: Math.round(cursor), y: el.y });
      cursor += el.width + gap;
    }
  } else {
    targets.sort((a, b) => a.y - b.y || a.x - b.x);
    const first = targets[0]!;
    const last = targets[targets.length - 1]!;
    const totalSpan = last.y + last.height - first.y;
    const totalHeight = targets.reduce((sum, el) => sum + el.height, 0);
    const gap = (totalSpan - totalHeight) / (targets.length - 1);
    let cursor = first.y;
    for (const el of targets) {
      posById.set(el.id, { x: el.x, y: Math.round(cursor) });
      cursor += el.height + gap;
    }
  }

  return elements.map((el) => {
    const next = posById.get(el.id);
    return next ? { ...el, x: next.x, y: next.y } : el;
  });
}

/** 按指定列数/行数或自动网格将多个选中元素规整排布，同时保持从左上到右下的视觉阅读序 */
export function arrangeCanvasElements(
  elements: readonly CanonicalCanvasElement[],
  selectedIds: ReadonlySet<string>,
  options: CanvasArrangeOptions = {},
): readonly CanonicalCanvasElement[] {
  const targets = [...getMovableArrangeTargets(elements, selectedIds)];
  if (targets.length < 2) return elements;

  const gap = Math.max(4, Math.round(options.gap ?? 24));
  const minX = Math.min(...targets.map((e) => e.x));
  const minY = Math.min(...targets.map((e) => e.y));

  // 按视觉阅读顺序（行优先，容差为中位高度的一半）排序，避免规整时元素随机跳位
  const sortedHeights = [...targets.map((t) => t.height)].sort((a, b) => a - b);
  const medianH = sortedHeights[Math.floor(sortedHeights.length / 2)] ?? 120;
  const rowTolerance = Math.max(24, medianH * 0.45);
  targets.sort((a, b) => {
    if (Math.abs(a.y - b.y) > rowTolerance) return a.y - b.y;
    return a.x - b.x;
  });

  const defaults = getDefaultArrangeGrid(targets.length);
  let columns =
    typeof options.columns === "number" && options.columns >= 1
      ? Math.round(options.columns)
      : defaults.columns;
  if (
    options.columns === undefined &&
    typeof options.rows === "number" &&
    options.rows >= 1
  ) {
    columns = Math.max(1, Math.ceil(targets.length / Math.round(options.rows)));
  }

  const colWidths = new Array<number>(columns).fill(0);
  const rowCount = Math.ceil(targets.length / columns);
  const rowHeights = new Array<number>(rowCount).fill(0);

  targets.forEach((el, idx) => {
    const col = idx % columns;
    const row = Math.floor(idx / columns);
    colWidths[col] = Math.max(colWidths[col]!, el.width);
    rowHeights[row] = Math.max(rowHeights[row]!, el.height);
  });

  const colOffsets: number[] = [];
  let cx = minX;
  for (let c = 0; c < columns; c += 1) {
    colOffsets.push(cx);
    cx += colWidths[c]! + gap;
  }

  const rowOffsets: number[] = [];
  let cy = minY;
  for (let r = 0; r < rowCount; r += 1) {
    rowOffsets.push(cy);
    cy += rowHeights[r]! + gap;
  }

  const posById = new Map<string, { readonly x: number; readonly y: number }>();
  targets.forEach((el, idx) => {
    const col = idx % columns;
    const row = Math.floor(idx / columns);
    // 在网格单元内居中放置，视觉重心更整齐
    const cellX = colOffsets[col]! + Math.round((colWidths[col]! - el.width) / 2);
    const cellY = rowOffsets[row]! + Math.round((rowHeights[row]! - el.height) / 2);
    posById.set(el.id, { x: cellX, y: cellY });
  });

  return elements.map((el) => {
    const next = posById.get(el.id);
    return next ? { ...el, x: next.x, y: next.y } : el;
  });
}
