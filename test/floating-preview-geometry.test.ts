// 实时预览悬浮窗几何计算回归测试：默认停靠、移动钳制、八方向拉伸锚定与存档解析
import { describe, expect, it } from "vitest";
import {
  FLOATING_PREVIEW_DEFAULT_HEIGHT,
  FLOATING_PREVIEW_DEFAULT_WIDTH,
  FLOATING_PREVIEW_MARGIN,
  FLOATING_PREVIEW_MIN_HEIGHT,
  FLOATING_PREVIEW_MIN_WIDTH,
  clampFloatingPreviewFrame,
  defaultFloatingPreviewFrame,
  moveFloatingPreviewFrame,
  parseStoredFloatingPreviewFrame,
  resizeFloatingPreviewFrame,
} from "../src/renderer/components/floating-preview-geometry.js";

const viewport = { width: 1600, height: 900 };

describe("floating preview geometry", () => {
  it("默认停靠在视口右下角并保留留白", () => {
    expect(defaultFloatingPreviewFrame(viewport)).toEqual({
      x: 1600 - FLOATING_PREVIEW_DEFAULT_WIDTH - FLOATING_PREVIEW_MARGIN,
      y: 900 - FLOATING_PREVIEW_DEFAULT_HEIGHT - FLOATING_PREVIEW_MARGIN,
      width: FLOATING_PREVIEW_DEFAULT_WIDTH,
      height: FLOATING_PREVIEW_DEFAULT_HEIGHT,
    });
  });

  it("移动时不允许拖出视口", () => {
    const start = { x: 100, y: 100, width: 400, height: 300 };
    expect(moveFloatingPreviewFrame(start, -500, -500, viewport)).toEqual({
      x: 0,
      y: 0,
      width: 400,
      height: 300,
    });
    expect(moveFloatingPreviewFrame(start, 5000, 5000, viewport)).toEqual({
      x: 1200,
      y: 600,
      width: 400,
      height: 300,
    });
  });

  it("从西北角拉伸时锚定东南角，并在最小尺寸处停住", () => {
    const start = { x: 400, y: 300, width: 400, height: 300 };
    const grown = resizeFloatingPreviewFrame(start, "northwest", -100, -50, viewport);
    expect(grown).toEqual({ x: 300, y: 250, width: 500, height: 350 });

    const shrunk = resizeFloatingPreviewFrame(start, "northwest", 1000, 1000, viewport);
    expect(shrunk.width).toBe(FLOATING_PREVIEW_MIN_WIDTH);
    expect(shrunk.height).toBe(FLOATING_PREVIEW_MIN_HEIGHT);
    expect(shrunk.x + shrunk.width).toBe(800);
    expect(shrunk.y + shrunk.height).toBe(600);
  });

  it("向东拉伸不超过视口右边界，且不改变纵向", () => {
    const start = { x: 1000, y: 100, width: 400, height: 300 };
    expect(resizeFloatingPreviewFrame(start, "east", 900, 77, viewport)).toEqual({
      x: 1000,
      y: 100,
      width: 600,
      height: 300,
    });
  });

  it("视口缩小后把超出范围的窗口钳制回来", () => {
    const frame = { x: 1400, y: 800, width: 2000, height: 100 };
    expect(clampFloatingPreviewFrame(frame, { width: 1000, height: 700 })).toEqual({
      x: 0,
      y: 700 - FLOATING_PREVIEW_MIN_HEIGHT,
      width: 1000,
      height: FLOATING_PREVIEW_MIN_HEIGHT,
    });
  });

  it("解析存档时拒绝非法数据", () => {
    expect(parseStoredFloatingPreviewFrame(null)).toBeNull();
    expect(parseStoredFloatingPreviewFrame("not json")).toBeNull();
    expect(parseStoredFloatingPreviewFrame('{"x":1,"y":2,"width":"3","height":4}')).toBeNull();
    expect(parseStoredFloatingPreviewFrame('{"x":1,"y":2,"width":3,"height":4}')).toEqual({
      x: 1,
      y: 2,
      width: 3,
      height: 4,
    });
  });
});
