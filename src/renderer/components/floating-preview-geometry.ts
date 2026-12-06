// 实时预览悬浮窗几何计算（纯函数）：默认停靠位置、拖拽移动、八方向拉伸与视口边界钳制
// 参考旧版 T3 迷你播放器的手势模型，独立成纯函数便于单元测试与跨组件复用

/** 悬浮窗外框（含标题栏），坐标为渲染层 CSS 像素，相对浏览器视口左上角 */
export interface FloatingPreviewFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** 渲染层视口尺寸 */
export interface FloatingPreviewViewport {
  readonly width: number;
  readonly height: number;
}

/** 八方向拉伸手柄 */
export type FloatingPreviewResizeDirection =
  | "north"
  | "south"
  | "west"
  | "east"
  | "northwest"
  | "northeast"
  | "southwest"
  | "southeast";

/** 悬浮窗标题栏高度（CSS 像素），拖拽移动的抓取区域 */
export const FLOATING_PREVIEW_HEADER_HEIGHT = 28;
/** 默认外框宽高：内容区约 16:9，加上标题栏 */
export const FLOATING_PREVIEW_DEFAULT_WIDTH = 480;
export const FLOATING_PREVIEW_DEFAULT_HEIGHT = 270 + FLOATING_PREVIEW_HEADER_HEIGHT;
/** 最小外框宽高，避免缩到无法操作 */
export const FLOATING_PREVIEW_MIN_WIDTH = 240;
export const FLOATING_PREVIEW_MIN_HEIGHT = 135 + FLOATING_PREVIEW_HEADER_HEIGHT;
/** 默认停靠时距视口右下角的留白 */
export const FLOATING_PREVIEW_MARGIN = 16;

/** 默认停靠在视口右下角（与 T3 Code 迷你播放器一致） */
export function defaultFloatingPreviewFrame(
  viewport: FloatingPreviewViewport,
): FloatingPreviewFrame {
  return clampFloatingPreviewFrame(
    {
      x: viewport.width - FLOATING_PREVIEW_DEFAULT_WIDTH - FLOATING_PREVIEW_MARGIN,
      y: viewport.height - FLOATING_PREVIEW_DEFAULT_HEIGHT - FLOATING_PREVIEW_MARGIN,
      width: FLOATING_PREVIEW_DEFAULT_WIDTH,
      height: FLOATING_PREVIEW_DEFAULT_HEIGHT,
    },
    viewport,
  );
}

function clamp(value: number, min: number, max: number): number {
  // max 小于 min 时（视口比最小尺寸还小）以 min 为准
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/**
 * 把外框钳制在视口内：尺寸不小于最小值、不大于视口，位置保证整个窗口可见。
 * 视口窗口缩小或从存档恢复时调用，避免悬浮窗跑出屏幕后再也拖不回来。
 */
export function clampFloatingPreviewFrame(
  frame: FloatingPreviewFrame,
  viewport: FloatingPreviewViewport,
): FloatingPreviewFrame {
  const width = Math.round(clamp(frame.width, FLOATING_PREVIEW_MIN_WIDTH, viewport.width));
  const height = Math.round(clamp(frame.height, FLOATING_PREVIEW_MIN_HEIGHT, viewport.height));
  const x = Math.round(clamp(frame.x, 0, viewport.width - width));
  const y = Math.round(clamp(frame.y, 0, viewport.height - height));
  return { x, y, width, height };
}

/** 拖拽标题栏移动：基于手势起点外框叠加指针位移，并保持整体在视口内 */
export function moveFloatingPreviewFrame(
  start: FloatingPreviewFrame,
  dx: number,
  dy: number,
  viewport: FloatingPreviewViewport,
): FloatingPreviewFrame {
  return clampFloatingPreviewFrame(
    { ...start, x: start.x + dx, y: start.y + dy },
    viewport,
  );
}

/**
 * 拖拽边/角拉伸：被拖动的边跟随指针，对边保持锚定；
 * 触及最小尺寸或视口边缘时停止，而不是把对边推走。
 */
export function resizeFloatingPreviewFrame(
  start: FloatingPreviewFrame,
  direction: FloatingPreviewResizeDirection,
  dx: number,
  dy: number,
  viewport: FloatingPreviewViewport,
): FloatingPreviewFrame {
  let left = start.x;
  let top = start.y;
  let right = start.x + start.width;
  let bottom = start.y + start.height;

  if (direction.includes("west")) {
    left = clamp(start.x + dx, 0, right - FLOATING_PREVIEW_MIN_WIDTH);
  }
  if (direction.includes("east")) {
    right = clamp(right + dx, left + FLOATING_PREVIEW_MIN_WIDTH, viewport.width);
  }
  if (direction.includes("north")) {
    top = clamp(start.y + dy, 0, bottom - FLOATING_PREVIEW_MIN_HEIGHT);
  }
  if (direction.includes("south")) {
    bottom = clamp(bottom + dy, top + FLOATING_PREVIEW_MIN_HEIGHT, viewport.height);
  }

  return clampFloatingPreviewFrame(
    { x: left, y: top, width: right - left, height: bottom - top },
    viewport,
  );
}

/** 校验并解析本地存档中的外框，非法数据返回 null 以回落默认位置 */
export function parseStoredFloatingPreviewFrame(raw: string | null): FloatingPreviewFrame | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<Record<keyof FloatingPreviewFrame, unknown>>;
    const { x, y, width, height } = parsed;
    if (
      typeof x !== "number" ||
      typeof y !== "number" ||
      typeof width !== "number" ||
      typeof height !== "number" ||
      ![x, y, width, height].every(Number.isFinite)
    ) {
      return null;
    }
    return { x, y, width, height };
  } catch {
    return null;
  }
}
