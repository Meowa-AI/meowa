// Win32 原生嵌入坐标换算回归测试：Electron 菜单栏位于客户区内部时，嵌入窗口不得上移遮挡 UI
import { describe, expect, it } from "vitest";
import { mapViewportBoundsToClientPhysical } from "../src/desktop/godot-window-host.js";

describe("mapViewportBoundsToClientPhysical", () => {
  it("无菜单栏时按 DPI 等比换算", () => {
    const rect = mapViewportBoundsToClientPhysical(
      { bounds: { x: 100, y: 50, width: 400, height: 300 }, visible: true, viewportWidth: 1000, viewportHeight: 800 },
      { width: 1500, height: 1200 },
    );
    expect(rect).toEqual({ x: 150, y: 75, width: 600, height: 450 });
  });

  it("客户区含 20px 菜单栏（150% DPI）时把菜单栏高度计入顶部偏移", () => {
    // 网页内容 800 CSS px = 1200 物理像素，菜单栏 20 CSS px = 30 物理像素
    const rect = mapViewportBoundsToClientPhysical(
      { bounds: { x: 100, y: 50, width: 400, height: 300 }, visible: true, viewportWidth: 1000, viewportHeight: 800 },
      { width: 1500, height: 1230 },
    );
    expect(rect).toEqual({ x: 150, y: 105, width: 600, height: 450 });
  });
});
