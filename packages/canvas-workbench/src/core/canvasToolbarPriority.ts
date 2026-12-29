// 无限画布 Priority+ 浮动工具条宽度求解器、对角线 menu-aim 与防遮挡弹层定位算法
// 移植并对齐 nano-banana-webapp/utils/canvasToolbarPriority.ts，确保中英文混排零溢出且弹层绝不遮挡选中图像

export const TOOLBAR_MORE_MENU_HOVER_OPEN_DELAY_MS = 180;
export const TOOLBAR_MORE_MENU_HOVER_CLOSE_DELAY_MS = 180;
export const TOOLBAR_BESIDE_MENU_HOVER_CLOSE_DELAY_MS = 380;
export const TOOLBAR_MORE_SUBMENU_AIM_HOLD_MS = 240;
export const TOOLBAR_COMPACT_RIGHT_THRESHOLD_PX = 520;
export const TOOLBAR_ULTRA_COMPACT_THRESHOLD_PX = 420;
export const TOOLBAR_AVOID_RECT_GAP_PX = 12;

export interface ToolbarPriorityItem {
  readonly id: string;
  /** 按钮预估或实测宽度（CSS px） */
  readonly width: number;
}

export interface EstimateToolbarButtonWidthOptions {
  readonly horizontalPadding?: number;
  readonly iconWidth?: number;
  readonly iconGap?: number;
  readonly trailingWidth?: number;
}

/** 估算中/英文单行 12px 按钮标签宽度，避免 ResizeObserver 抖动与溢出折叠误判 */
export function estimateToolbarLabelWidth(label: string): number {
  let width = 0;
  for (const char of label) {
    const code = char.codePointAt(0) ?? 0;
    if (
      (code >= 0x2e80 && code <= 0x9fff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff01 && code <= 0xff60)
    ) {
      width += 12.5;
    } else if (" -.,!|iIljt1f()".includes(char)) {
      width += 4.5;
    } else if ("mwMW@".includes(char)) {
      width += 10.2;
    } else if (char >= "A" && char <= "Z") {
      width += 8.2;
    } else if (char >= "0" && char <= "9") {
      width += 7.6;
    } else {
      width += 7.0;
    }
  }
  return Math.ceil(width);
}

export function estimateToolbarButtonWidth(
  label: string,
  options: EstimateToolbarButtonWidthOptions = {},
): number {
  const { horizontalPadding = 14, iconWidth = 14, iconGap = 5, trailingWidth = 0 } = options;
  const trimmed = label.trim();
  if (!trimmed) {
    return Math.ceil(horizontalPadding + iconWidth + trailingWidth);
  }
  return Math.ceil(
    horizontalPadding + iconWidth + iconGap + estimateToolbarLabelWidth(trimmed) + trailingWidth,
  );
}

export interface ComputeToolbarPriorityLayoutInput {
  readonly availableWidth: number;
  readonly pinnedLeftWidth: number;
  readonly pinnedRightWidth: number;
  readonly compactDownloadPinnedRightWidth?: number;
  readonly collapsibleItems: readonly ToolbarPriorityItem[];
  readonly shellChromeWidth?: number;
  readonly itemGap?: number;
  readonly sectionSeparatorWidth?: number;
  readonly sectionSeparatorCount?: number;
}

export interface ToolbarPriorityLayoutResult {
  readonly visibleIds: readonly string[];
  readonly overflowIds: readonly string[];
  readonly compactRight: boolean;
  readonly compactDownload: boolean;
  readonly ultraCompact: boolean;
}

/**
 * Priority+ 浮动工具条自适应折叠算法：
 * 保持左右固定区常驻，空间不足时先压缩下载分裂按钮文字，再将中间操作按优先级从右向左折入「更多工具 -> 常用」。
 */
export function computeToolbarPriorityLayout(
  input: ComputeToolbarPriorityLayoutInput,
): ToolbarPriorityLayoutResult {
  const {
    availableWidth,
    pinnedLeftWidth,
    pinnedRightWidth,
    compactDownloadPinnedRightWidth,
    collapsibleItems,
    shellChromeWidth = 20,
    itemGap = 4,
    sectionSeparatorWidth = 10,
    sectionSeparatorCount = 1,
  } = input;

  const safeAvailable = Number.isFinite(availableWidth) && availableWidth > 0 ? availableWidth : 0;
  const compactRight = safeAvailable > 0 && safeAvailable < TOOLBAR_COMPACT_RIGHT_THRESHOLD_PX;
  const ultraCompact = safeAvailable > 0 && safeAvailable < TOOLBAR_ULTRA_COMPACT_THRESHOLD_PX;

  if (collapsibleItems.length === 0) {
    return {
      visibleIds: [],
      overflowIds: [],
      compactRight,
      compactDownload: compactRight,
      ultraCompact,
    };
  }
  if (safeAvailable <= 0) {
    return {
      visibleIds: collapsibleItems.map((i) => i.id),
      overflowIds: [],
      compactRight: false,
      compactDownload: false,
      ultraCompact: false,
    };
  }

  const safeGap = Math.max(0, itemGap);
  const safeSepCount = Math.max(0, sectionSeparatorCount);
  const leftToMiddleGap = safeSepCount === 1 && pinnedLeftWidth > 0 ? safeGap : 0;

  const computeMiddleBudget = (rightW: number) =>
    safeAvailable -
    (Math.max(0, shellChromeWidth) +
      Math.max(0, pinnedLeftWidth) +
      Math.max(0, rightW) +
      Math.max(0, sectionSeparatorWidth) * safeSepCount +
      leftToMiddleGap);

  const totalMiddleWidth = collapsibleItems.reduce(
    (sum, item, idx) => sum + Math.max(0, item.width) + (idx > 0 ? safeGap : 0),
    0,
  );

  const fullBudget = computeMiddleBudget(pinnedRightWidth);
  const hasCompactDownload =
    !compactRight &&
    typeof compactDownloadPinnedRightWidth === "number" &&
    compactDownloadPinnedRightWidth < pinnedRightWidth;
  const compactDownload =
    compactRight || (hasCompactDownload && totalMiddleWidth > fullBudget);
  const middleBudget =
    compactDownload && hasCompactDownload
      ? computeMiddleBudget(compactDownloadPinnedRightWidth!)
      : fullBudget;

  if (middleBudget <= 0) {
    return {
      visibleIds: [],
      overflowIds: collapsibleItems.map((i) => i.id),
      compactRight,
      compactDownload,
      ultraCompact,
    };
  }

  const visibleIds: string[] = [];
  const overflowIds: string[] = [];
  let used = 0;
  let overflowed = false;

  for (const item of collapsibleItems) {
    if (overflowed) {
      overflowIds.push(item.id);
      continue;
    }
    const needed = visibleIds.length > 0 ? item.width + safeGap : item.width;
    if (used + needed <= middleBudget) {
      visibleIds.push(item.id);
      used += needed;
    } else {
      overflowed = true;
      overflowIds.push(item.id);
    }
  }

  return { visibleIds, overflowIds, compactRight, compactDownload, ultraCompact };
}

export interface MenuAimPoint {
  readonly x: number;
  readonly y: number;
}

export interface MenuAimRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

function cross2D(a: MenuAimPoint, b: MenuAimPoint, c: MenuAimPoint): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

/** 经典对角线菜单防误关三角形测试：鼠标斜向移入二级子菜单时不提前关闭当前展开项 */
export function isPointInMenuAimTriangle(
  current: MenuAimPoint,
  previous: MenuAimPoint,
  submenuRect: MenuAimRect,
  padding = 14,
): boolean {
  const isRight = submenuRect.left >= previous.x;
  const isLeft = submenuRect.right <= previous.x;
  if (!isRight && !isLeft) return false;
  if (isRight && current.x <= previous.x) return false;
  if (isLeft && current.x >= previous.x) return false;

  const edgeX = isRight ? submenuRect.left : submenuRect.right;
  const topCorner: MenuAimPoint = { x: edgeX, y: submenuRect.top - padding };
  const bottomCorner: MenuAimPoint = { x: edgeX, y: submenuRect.bottom + padding };

  const d1 = cross2D(previous, topCorner, current);
  const d2 = cross2D(topCorner, bottomCorner, current);
  const d3 = cross2D(bottomCorner, previous, current);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

export interface DropdownPlacementInput {
  readonly anchorRect: MenuAimRect;
  readonly avoidRect?: MenuAimRect | null;
  readonly menuWidth: number;
  readonly menuHeight: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly viewportLeftBound?: number;
  readonly viewportRightBound?: number;
  readonly gap?: number;
  readonly margin?: number;
}

export interface DropdownPlacement {
  readonly left: number;
  readonly top: number;
  readonly maxHeight: number;
  readonly preferredSubmenuSide: "right" | "left";
}

/** 计算尽量避开选中图片本体且不超出安全视口边界的菜单位置 */
export function computeDropdownPosition(input: DropdownPlacementInput): DropdownPlacement {
  const margin = input.margin ?? 12;
  const gap = input.gap ?? 8;
  const usableLeft = Math.max(margin, input.viewportLeftBound ?? margin);
  const usableRight = Math.min(
    input.viewportWidth - margin,
    input.viewportRightBound ?? input.viewportWidth - margin,
  );
  const maxHeight = Math.max(160, input.viewportHeight - margin * 2);
  const effectiveHeight = Math.min(input.menuHeight, maxHeight);

  // 若选中图片右侧或左侧有充足空间，优先紧贴图片侧面展开避免遮挡画面
  if (input.avoidRect) {
    const rightSpace = usableRight - (input.avoidRect.right + TOOLBAR_AVOID_RECT_GAP_PX);
    const leftSpace = input.avoidRect.left - TOOLBAR_AVOID_RECT_GAP_PX - usableLeft;
    if (rightSpace >= input.menuWidth) {
      const left = Math.round(input.avoidRect.right + TOOLBAR_AVOID_RECT_GAP_PX);
      const top = Math.round(
        Math.min(
          Math.max(margin, input.anchorRect.top),
          Math.max(margin, input.viewportHeight - margin - effectiveHeight),
        ),
      );
      return {
        left,
        top,
        maxHeight,
        preferredSubmenuSide: usableRight - (left + input.menuWidth) >= 180 ? "right" : "left",
      };
    }
    if (leftSpace >= input.menuWidth) {
      const left = Math.round(input.avoidRect.left - TOOLBAR_AVOID_RECT_GAP_PX - input.menuWidth);
      const top = Math.round(
        Math.min(
          Math.max(margin, input.anchorRect.top),
          Math.max(margin, input.viewportHeight - margin - effectiveHeight),
        ),
      );
      return {
        left,
        top,
        maxHeight,
        preferredSubmenuSide: left - usableLeft >= 180 ? "left" : "right",
      };
    }
  }

  // 回退：紧贴触发按钮下方/上方展开
  const rawLeft = Math.min(
    Math.max(usableLeft, input.anchorRect.left),
    Math.max(usableLeft, usableRight - input.menuWidth),
  );
  const belowSpace = input.viewportHeight - input.anchorRect.bottom - gap - margin;
  const openAbove = belowSpace < effectiveHeight && input.anchorRect.top - gap - margin > belowSpace;
  const rawTop = openAbove
    ? Math.max(margin, input.anchorRect.top - gap - effectiveHeight)
    : Math.min(
        Math.max(margin, input.anchorRect.bottom + gap),
        Math.max(margin, input.viewportHeight - margin - effectiveHeight),
      );

  return {
    left: Math.round(rawLeft),
    top: Math.round(rawTop),
    maxHeight,
    preferredSubmenuSide: usableRight - (rawLeft + input.menuWidth) >= 190 ? "right" : "left",
  };
}
