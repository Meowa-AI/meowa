// @vitest-environment happy-dom
// 回归测试：无限画布功能导览预览图（CanvasFeaturePreviewStage）与模板缩略图（TemplatePreviewVisual）
// 验证：
// 1. 优先使用本地守护进程 CAS 媒体代理，失败时按序切换国内/海外双源 CDN；
// 2. 即使首帧 onError 瞬时触发，也不会被滞后的 useEffect 重置卡死在裂图 <img>，全部源失败后必须平滑回退到离线矢量舞台；
// 3. 切换 itemId / previewUrl 后能立即从第 1 个候选源重新尝试加载。

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CanvasFeaturePreviewStage } from "../packages/canvas-workbench/src/viewport/CanvasLeftFeatureRail.js";
import { TemplatePreviewVisual } from "../src/renderer/components/CanvasModeSettingsModal.js";

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
});

/** 触发图片元素的 error 事件，模拟网络不可达或资源加载失败 */
function fireImageError(img: HTMLImageElement): void {
  act(() => {
    img.dispatchEvent(new window.Event("error"));
  });
}

describe("画布功能导览与模板预览图多源容灾及离线矢量回退回归测试", () => {
  it("CanvasFeaturePreviewStage 优先走本地代理，全部候选源失败后稳定回退离线矢量舞台，切项后正常重置", () => {
    const resolveProxy = (url: string) =>
      `http://127.0.0.1:43210/cloud-media/u_test?src=${encodeURIComponent(url)}`;

    act(() => {
      root!.render(
        <CanvasFeaturePreviewStage
          itemId="ui-generate"
          kind="ui-layout"
          icon="ui"
          resolveCloudMediaUrl={resolveProxy}
        />,
      );
    });

    // 第 1 候选：本地守护进程 CAS 代理
    let img = container!.querySelector("img");
    expect(img).not.toBeNull();
    expect(img!.getAttribute("src")).toContain("http://127.0.0.1:43210/cloud-media/u_test");

    // 代理失败 -> 第 2 候选：国内公共 CDN
    fireImageError(img!);
    img = container!.querySelector("img");
    expect(img).not.toBeNull();
    expect(img!.getAttribute("src")).toBe(
      "https://media-cn.meowjito.com/public/frontend/canvas-previews/v1/l0-game-ui-fantasy-hud.webp",
    );

    // 国内 CDN 失败 -> 第 3 候选：海外公共 CDN
    fireImageError(img!);
    img = container!.querySelector("img");
    expect(img).not.toBeNull();
    expect(img!.getAttribute("src")).toBe(
      "https://media.meowa.ai/public/frontend/canvas-previews/v1/l0-game-ui-fantasy-hud.webp",
    );

    // 全部源失败 -> 卸载裂图 <img>，平滑回落到离线矢量舞台
    fireImageError(img!);
    expect(container!.querySelector("img")).toBeNull();
    expect(container!.children.length).toBeGreaterThan(0);

    // 切换到另一个功能项后，立即恢复从第 1 候选源尝试加载
    act(() => {
      root!.render(
        <CanvasFeaturePreviewStage
          itemId="ui-local-workshop"
          kind="ui-layout"
          icon="pen-tool"
          resolveCloudMediaUrl={resolveProxy}
        />,
      );
    });
    const nextImg = container!.querySelector("img");
    expect(nextImg).not.toBeNull();
    expect(nextImg!.getAttribute("src")).toContain("ui-asset-pack-r4.webp");
    expect(nextImg!.getAttribute("src")).toContain("http://127.0.0.1:43210/cloud-media/u_test");
  });

  it("TemplatePreviewVisual 所有候选源失败后稳定回落到矢量插画，切换模板后重新尝试加载", () => {
    act(() => {
      root!.render(
        <TemplatePreviewVisual
          previewUrl="https://media.meowa.ai/public/frontend/canvas-previews/v1/char-pixel-template-r5.webp"
          alt="像素模板"
          fallbackKind="pixel"
        />,
      );
    });

    // 依次触发：本地代理 -> 国内镜像 -> 海外镜像 全部失败
    const seenSrcs: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const img = container!.querySelector("img");
      expect(img).not.toBeNull();
      seenSrcs.push(img!.getAttribute("src") ?? "");
      fireImageError(img!);
    }

    expect(seenSrcs[0]).toContain("/cloud-media/u_");
    expect(seenSrcs[1]).toBe(
      "https://media-cn.meowjito.com/public/frontend/canvas-previews/v1/char-pixel-template-r5.webp",
    );
    expect(seenSrcs[2]).toBe(
      "https://media.meowa.ai/public/frontend/canvas-previews/v1/char-pixel-template-r5.webp",
    );

    // 全部源失败后不再保留裂图 <img>，渲染离线像素矢量 SVG
    expect(container!.querySelector("img")).toBeNull();
    expect(container!.querySelector("svg")).not.toBeNull();

    // 切换 previewUrl 后重新从代理源开始加载
    act(() => {
      root!.render(
        <TemplatePreviewVisual
          previewUrl="https://media.meowa.ai/public/frontend/canvas-previews/v1/l0-char-hd-ranger.webp"
          alt="高清立绘"
          fallbackKind="hd"
        />,
      );
    });
    const nextImg = container!.querySelector("img");
    expect(nextImg).not.toBeNull();
    expect(nextImg!.getAttribute("src")).toContain("/cloud-media/u_");
  });
});
