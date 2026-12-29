// 画布无重叠智能排布算法与可拖拽生成占位卡（WaitingPlace）模型（对齐 nano-banana-webapp canvasLayout）
// 支持用户在 AI 异步生成中途直接拖动占位卡，决定任务终态后真实资产落到画布上的精确世界坐标

export interface CanvasWorldRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface CanvasPendingPlace {
  readonly id: string;
  readonly boardId: string;
  readonly label: string;
  readonly detail?: string;
  readonly phase: "queued" | "running";
  readonly rect: CanvasWorldRect;
  readonly createdAt: number;
}

const SNAP_GRID = 8;

function snap8(val: number): number {
  const snapped = Math.round(val / SNAP_GRID) * SNAP_GRID;
  return Object.is(snapped, -0) ? 0 : snapped;
}

function rectsOverlap(a: CanvasWorldRect, b: CanvasWorldRect, padding = 16): boolean {
  return !(
    a.x + a.width + padding <= b.x ||
    a.x >= b.x + b.width + padding ||
    a.y + a.height + padding <= b.y ||
    a.y >= b.y + b.height + padding
  );
}

/**
 * 为新节点或即将生成的资产计算一块与现有元素及在途占位卡零重叠的世界坐标落点：
 * - 优先围绕 anchor 中心或参考元素右侧横向排列；
 * - 若被占用则按螺旋/网格步进寻找最近空位，始终对齐 8px 栅格。
 */
export function findNonOverlappingPlacement(params: {
  readonly existingRects: readonly CanvasWorldRect[];
  readonly width: number;
  readonly height: number;
  readonly preferredAnchor?: { readonly x: number; readonly y: number };
  readonly gap?: number;
}): CanvasWorldRect {
  const width = Math.max(80, snap8(params.width));
  const height = Math.max(64, snap8(params.height));
  const gap = params.gap ?? 28;
  const occupied = params.existingRects;

  const baseX = snap8(params.preferredAnchor?.x ?? 120);
  const baseY = snap8(params.preferredAnchor?.y ?? 100);

  const primary: CanvasWorldRect = { x: baseX, y: baseY, width, height };
  if (!occupied.some((r) => rectsOverlap(primary, r, 12))) {
    return primary;
  }

  // 螺旋网格搜索（最多 6 圈，向右与向下优先，符合人眼阅读动线）
  const stepX = width + gap;
  const stepY = height + gap;
  for (let ring = 1; ring <= 6; ring += 1) {
    for (let dy = 0; dy <= ring; dy += 1) {
      for (let dx = 0; dx <= ring; dx += 1) {
        if (dx !== ring && dy !== ring) continue;
        const candidates: Array<[number, number]> = [
          [baseX + dx * stepX, baseY + dy * stepY],
          ...(dx > 0 ? [[baseX - dx * stepX, baseY + dy * stepY] as [number, number]] : []),
          ...(dy > 0 ? [[baseX + dx * stepX, baseY - dy * stepY] as [number, number]] : []),
        ];
        for (const [cx, cy] of candidates) {
          const cand: CanvasWorldRect = { x: snap8(cx), y: snap8(cy), width, height };
          if (!occupied.some((r) => rectsOverlap(cand, r, 12))) {
            return cand;
          }
        }
      }
    }
  }

  // 兜底：落在全部节点最底端下方一行
  const maxBottom =
    occupied.length > 0 ? Math.max(...occupied.map((r) => r.y + r.height)) : baseY;
  return {
    x: baseX,
    y: snap8(maxBottom + gap * 1.5),
    width,
    height,
  };
}
