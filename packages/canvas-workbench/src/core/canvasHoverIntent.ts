// 左侧 52px 创作领域轨悬停意图防抖、挂载防误触守卫、矮屏溢出折叠与子菜单对角线保护工具
// 对齐 nano-banana-webapp/utils/canvasHoverIntent.ts 与 CanvasLeftFeatureRail 定位算法

import {
  isPointInMenuAimTriangle,
  type MenuAimPoint,
  type MenuAimRect,
} from "./canvasToolbarPriority.js";

export const RAIL_OPEN_DELAY_MS = 95;
export const RAIL_CLOSE_DELAY_MS = 220;
export const RAIL_MENU_AIM_GRACE_MS = 260;
export const RAIL_MOUNT_GUARD_MS = 350;
export const RAIL_MOUNT_UNLOCK_DISTANCE_PX = 2;

export interface AdaptiveFlyoutFrame {
  readonly top: number;
  readonly maxHeight: number;
  readonly height: number;
}

export interface RailMountPointerGuard {
  readonly mountedAt: number;
  unlocked: boolean;
  initialPoint: MenuAimPoint | null;
}

/** 创建挂载防误触守卫：防止刚切入画布时光标恰好停在左侧轨上立刻意外弹出菜单 */
export function createRailMountPointerGuard(now = Date.now()): RailMountPointerGuard {
  return {
    mountedAt: now,
    unlocked: false,
    initialPoint: null,
  };
}

/** 记录真实鼠标移动，达到位移阈值或保护窗口后解锁悬停展开 */
export function recordRailMountPointerMove(
  guard: RailMountPointerGuard,
  sample: { readonly x: number; readonly y: number; readonly now?: number },
): boolean {
  if (guard.unlocked) return true;
  const now = sample.now ?? Date.now();
  if (!guard.initialPoint) {
    guard.initialPoint = { x: sample.x, y: sample.y };
    if (now - guard.mountedAt >= RAIL_MOUNT_GUARD_MS) {
      guard.unlocked = true;
    }
    return guard.unlocked;
  }
  const dist = Math.hypot(sample.x - guard.initialPoint.x, sample.y - guard.initialPoint.y);
  if (dist >= RAIL_MOUNT_UNLOCK_DISTANCE_PX || (now - guard.mountedAt >= RAIL_MOUNT_GUARD_MS && dist > 0)) {
    guard.unlocked = true;
  }
  return guard.unlocked;
}

/** 根据当前画布视口高度动态计算左侧 52px 轨最多可直显的领域槽位数，超出自动折入溢出按钮 */
export function computeVisibleRailSlotCount(
  viewportHeight: number,
  totalDomainSlots: number,
): number {
  // 预留上下安全间距 128px + 顶部搜索按钮(46) + 底部上传按钮(46) + 两条分割线(18) + 容器内边距(12)
  const usable = Math.max(80, viewportHeight - 128 - 122);
  const slotPitch = 40; // 38px 槽位 + 2px 间距
  const maxFit = Math.floor(usable / slotPitch);
  if (maxFit >= totalDomainSlots) return totalDomainSlots;
  // 需要额外留出 1 个位置给 `...` 溢出按钮
  return Math.max(2, Math.min(totalDomainSlots, maxFit - 1));
}

/** 将 L2 领域飞出面板垂直居中对齐左侧触发按钮或轨中心，并钳制在视口上下安全边距内 */
export function computeAdaptiveRailFlyoutFrame(params: {
  readonly viewportHeight: number;
  readonly estimatedHeight: number;
  readonly anchorCenterY: number;
  readonly marginPx?: number;
}): AdaptiveFlyoutFrame {
  const margin = params.marginPx ?? 16;
  const maxHeight = Math.max(160, params.viewportHeight - margin * 2);
  const height = Math.min(Math.max(120, Math.round(params.estimatedHeight)), maxHeight);
  const desiredTop = Math.round(params.anchorCenterY - height / 2);
  const maxTop = Math.max(margin, params.viewportHeight - margin - height);
  const top = Math.min(Math.max(margin, desiredTop), maxTop);
  return { top, maxHeight, height };
}

/** 计算 L3 级联子菜单相对于 L2 面板顶部的纵向偏移，使其紧贴触发行且绝不越出视口底边 */
export function computeAnchoredSubmenuOffsetPx(params: {
  readonly rowTop: number;
  readonly flyoutTop: number;
  readonly submenuHeight: number;
  readonly viewportHeight: number;
  readonly marginPx?: number;
}): number {
  const margin = params.marginPx ?? 16;
  const maxTop = Math.max(margin, params.viewportHeight - margin - params.submenuHeight);
  const clampedTop = Math.min(Math.max(margin, params.rowTop - 8), maxTop);
  return Math.max(0, Math.round(clampedTop - params.flyoutTop));
}

/** 判断鼠标是否正斜向移向已打开的飞出面板或级联子菜单 */
export function isMovingTowardFlyout(
  current: MenuAimPoint,
  previous: MenuAimPoint | null,
  targetRect: MenuAimRect | null,
): boolean {
  if (!previous || !targetRect) return false;
  return isPointInMenuAimTriangle(current, previous, targetRect, 18);
}
