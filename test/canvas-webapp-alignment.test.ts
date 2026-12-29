// 无限画布前端对齐 nano-banana-webapp（Quiet Horizon）核心引擎与 V2 扩展联调测试
// 覆盖：
// 1. 实例级撤销/重做栈（CanvasHistoryManager）：保留磁盘策划案/数值表最新权威元数据、跳过无变化快照；
// 2. 无重叠智能排布（findNonOverlappingPlacement）与 Priority+ 浮动工具条宽度求解 + avoidRect 防遮挡定位 + menu-aim；
// 3. 滚轮手势（pan / zoom / 触控板捏合）、L1 8 槽位领域轨与 L0 9 胶囊目录完整性；
// 4. 守护进程 V2 扩展路由：GET /cloud/v2/templates/:kind、POST /cloud/v2/pricing/estimate（精准 {operation, params} 契约）、
//    以及携带画布节点 referenceElementIds 触发 image-edit 自动转 pfile_* source_asset_id 全链路。
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  alignCanvasElements,
  arrangeCanvasElements,
  buildGodotSpriteBundleZip,
  buildStoreZipBytes,
  CANVAS_LAUNCHPAD_QUICK_PILLS,
  CANVAS_LEFT_RAIL_SLOTS,
  CANVAS_SHORTCUT_ACTIONS,
  canvasBindingFromEvent,
  CanvasHistoryManager,
  computeDropdownPosition,
  computeToolbarPriorityLayout,
  DEFAULT_CANVAS_BINDINGS,
  DEFAULT_CANVAS_PREFERENCES,
  distributeCanvasElements,
  encodeRgbaToTgaBytes,
  findNonOverlappingPlacement,
  getCanvasFeaturePreviewUrlCandidates,
  hasCanvasBindingConflict,
  isAllowedCanvasBinding,
  isPointInMenuAimTriangle,
  matchesCanvasKeyBinding,
  materializeClipboardElements,
  resolveCanvasWheelAction,
  resolveFeaturePreviewMedia,
  type CanonicalCanvasElement,
} from "@meowa/canvas-workbench";
import { encodeRgbaToPngBytes } from "@meowa/godot-exporters";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import { NetworkSettingsService } from "../src/daemon/infra/network-settings.js";

const tempDirs: string[] = [];
const activeDaemons: MeowaDaemonApp[] = [];
const mockServers: FastifyInstance[] = [];

afterEach(async () => {
  for (const d of activeDaemons.splice(0)) await d.close();
  for (const s of mockServers.splice(0)) await s.close();
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function buildTinyPng(): Promise<Buffer> {
  const rgba = new Uint8Array(16 * 16 * 4);
  for (let i = 0; i < 16 * 16; i += 1) {
    rgba[i * 4] = 88;
    rgba[i * 4 + 1] = 180;
    rgba[i * 4 + 2] = 250;
    rgba[i * 4 + 3] = 255;
  }
  return Buffer.from(await encodeRgbaToPngBytes(rgba, 16, 16));
}

describe("无限画布对齐网页端核心引擎单元测试", () => {
  it("CanvasHistoryManager 支持撤销/重做，并严格保护磁盘策划文档与数值表的最新正文元数据", () => {
    const history = new CanvasHistoryManager(20);
    const docBefore: CanonicalCanvasElement = {
      id: "doc_1",
      type: "document",
      title: "GDD",
      x: 100,
      y: 100,
      width: 300,
      height: 200,
      document: { schemaVersion: 1, readonlyPreviewExcerpt: "old text", wordCount: 12 },
      workspaceBinding: { schemaVersion: 1, relativePath: "design/gdd.md", syncedSha256: "sha_old" },
    };
    const docMoved: CanonicalCanvasElement = {
      ...docBefore,
      x: 240,
      y: 180,
      document: { schemaVersion: 1, readonlyPreviewExcerpt: "updated on disk", wordCount: 99 },
      workspaceBinding: { schemaVersion: 1, relativePath: "design/gdd.md", syncedSha256: "sha_new" },
    };

    expect(history.record([docBefore], [docBefore])).toBe(false);
    expect(history.record([docBefore], [docMoved], "move")).toBe(true);
    expect(history.getState().canUndo).toBe(true);

    const undone = history.undo([docMoved]);
    expect(undone).not.toBeNull();
    expect(undone![0]!.x).toBe(100);
    expect(undone![0]!.type === "document" && undone![0]!.workspaceBinding.syncedSha256).toBe(
      "sha_new",
    );
    expect(undone![0]!.type === "document" && undone![0]!.document.wordCount).toBe(99);

    const redone = history.redo(undone!);
    expect(redone).not.toBeNull();
    expect(redone![0]!.x).toBe(240);
  });

  it("findNonOverlappingPlacement 能避开已有节点与在途占位卡找到零重叠 8px 栅格落点", () => {
    const existing = [
      { x: 120, y: 100, width: 240, height: 240 },
      { x: 388, y: 100, width: 240, height: 240 },
    ];
    const placed = findNonOverlappingPlacement({
      existingRects: existing,
      width: 240,
      height: 240,
      preferredAnchor: { x: 120, y: 100 },
    });
    expect(Math.abs(placed.x % 8)).toBe(0);
    expect(Math.abs(placed.y % 8)).toBe(0);
    for (const r of existing) {
      const overlaps = !(
        placed.x + placed.width <= r.x ||
        placed.x >= r.x + r.width ||
        placed.y + placed.height <= r.y ||
        placed.y >= r.y + r.height
      );
      expect(overlaps).toBe(false);
    }
  });

  it("Priority+ 浮动工具条宽度求解、avoidRect 防遮挡菜单定位与对角线 menu-aim 正确生效", () => {
    const layout = computeToolbarPriorityLayout({
      availableWidth: 380,
      pinnedLeftWidth: 0,
      pinnedRightWidth: 160,
      collapsibleItems: [
        { id: "edit", width: 84 },
        { id: "rmbg", width: 84 },
        { id: "split", width: 84 },
        { id: "mention", width: 88 },
      ],
    });
    expect(layout.visibleIds.length).toBeGreaterThan(0);
    expect(layout.overflowIds.length).toBeGreaterThan(0);
    expect(layout.visibleIds.length + layout.overflowIds.length).toBe(4);

    // 选中图像居中，右侧空间充足时菜单应自动展开在图像右侧而非遮住图像
    const placement = computeDropdownPosition({
      anchorRect: { left: 480, top: 200, right: 540, bottom: 232 },
      avoidRect: { left: 320, top: 240, right: 560, bottom: 500 },
      menuWidth: 210,
      menuHeight: 320,
      viewportWidth: 1280,
      viewportHeight: 800,
    });
    expect(placement.left).toBeGreaterThanOrEqual(560);

    // 鼠标从 (200, 150) 斜向右下方移向右侧子菜单 (300..480, 120..300) 时应命中保护三角形
    expect(
      isPointInMenuAimTriangle(
        { x: 240, y: 175 },
        { x: 200, y: 150 },
        { left: 300, top: 120, right: 480, bottom: 300 },
      ),
    ).toBe(true);
  });

  it("滚轮模式与 Quiet Horizon 8 槽位左侧轨 / 9 胶囊启动台结构完整", () => {
    // 默认滚轮模式必须为 pan（滚轮平移，Ctrl/⌘+滚轮缩放，Alt+滚轮水平平移）
    expect(DEFAULT_CANVAS_PREFERENCES.wheelMode).toBe("pan");
    expect(
      resolveCanvasWheelAction(
        { ctrlKey: true, metaKey: false, altKey: false, shiftKey: false },
        "pan",
      ),
    ).toBe("zoom");
    expect(
      resolveCanvasWheelAction(
        { ctrlKey: false, metaKey: true, altKey: false, shiftKey: false },
        "pan",
      ),
    ).toBe("zoom");
    expect(
      resolveCanvasWheelAction(
        { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false },
        "pan",
      ),
    ).toBe("pan");
    expect(
      resolveCanvasWheelAction(
        { ctrlKey: false, metaKey: false, altKey: false, shiftKey: true },
        "zoom",
      ),
    ).toBe("pan");
    expect(
      resolveCanvasWheelAction(
        { ctrlKey: false, metaKey: false, altKey: true, shiftKey: false },
        "pan",
      ),
    ).toBe("horizontal-pan");
    expect(
      resolveCanvasWheelAction(
        { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false },
        "zoom",
      ),
    ).toBe("zoom");
    expect(
      matchesCanvasKeyBinding(
        { code: "KeyG", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false },
        "KeyG",
      ),
    ).toBe(true);
    expect(
      matchesCanvasKeyBinding(
        { code: "Digit1", ctrlKey: false, metaKey: false, altKey: false, shiftKey: true },
        "Shift+Digit1",
      ),
    ).toBe(true);

    // 快捷键自定义录入校验与冲突检测
    expect(CANVAS_SHORTCUT_ACTIONS.length).toBe(4);
    expect(isAllowedCanvasBinding("KeyH")).toBe(true);
    expect(isAllowedCanvasBinding("Escape")).toBe(false);
    expect(
      canvasBindingFromEvent({
        code: "KeyK",
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: true,
        isComposing: false,
      }),
    ).toBe("Shift+KeyK");
    expect(hasCanvasBindingConflict(DEFAULT_CANVAS_BINDINGS)).toBe(false);
    expect(
      hasCanvasBindingConflict({
        ...DEFAULT_CANVAS_BINDINGS,
        toggle_grid: DEFAULT_CANVAS_BINDINGS.fit_canvas,
      }),
    ).toBe(true);

    // L1 8 槽位左侧轨（含 L3 子菜单与「更多」中聚合的桌面研发节点）
    expect(CANVAS_LEFT_RAIL_SLOTS.map((s) => s.id)).toEqual([
      "character",
      "animation",
      "edit",
      "ui",
      "map",
      "audio",
      "more",
      "upload",
    ]);
    const editSlot = CANVAS_LEFT_RAIL_SLOTS.find((s) => s.id === "edit");
    expect(
      (editSlot?.groups ?? []).some((g) => g.items.some((i) => (i.children?.length ?? 0) > 0)),
    ).toBe(true);
    const moreSlot = CANVAS_LEFT_RAIL_SLOTS.find((s) => s.id === "more");
    const moreItems = (moreSlot?.groups ?? []).flatMap((g) => g.items);
    expect(moreItems.find((i) => i.id === "more-gdd-doc")?.action).toEqual({
      kind: "create-local-node",
      nodeKind: "document",
    });
    expect(moreItems.find((i) => i.id === "more-data-table")?.action).toEqual({
      kind: "create-local-node",
      nodeKind: "table",
    });
    expect(moreItems.find((i) => i.id === "more-cloud-import")?.action).toEqual({
      kind: "open-cloud-import",
    });

    // L0 启动台严格为 6 + 3 双排胶囊，第 2 排三个免费工具分别指向 vfx / audio / remove-bg
    expect(CANVAS_LAUNCHPAD_QUICK_PILLS.length).toBe(9);
    expect(CANVAS_LAUNCHPAD_QUICK_PILLS.filter((p) => p.row === 1).length).toBe(6);
    const row2 = CANVAS_LAUNCHPAD_QUICK_PILLS.filter((p) => p.row === 2);
    expect(row2.length).toBe(3);
    const vfxPill = row2.find((p) => p.id === "qh-pill-vfx");
    const audioPill = row2.find((p) => p.id === "qh-pill-sfx");
    const rmbgPill = row2.find((p) => p.id === "qh-pill-free-remove-bg");
    expect(vfxPill?.action).toEqual({
      kind: "open-local-workshop",
      workshop: "local-fx",
      initialTab: "vfx",
    });
    expect(audioPill?.action).toEqual({ kind: "open-local-workshop", workshop: "audio" });
    expect(rmbgPill?.action).toEqual({
      kind: "open-local-workshop",
      workshop: "local-fx",
      initialTab: "remove-bg",
    });

    // 验证左侧轨与「全部功能」预览图映射（含本地 CAS 代理优先 + 双源公共 CDN 候选链与 before/after 对比图）
    const pixelTplPreview = resolveFeaturePreviewMedia("char-pixel-template");
    expect(pixelTplPreview?.file).toBe("char-pixel-template-r5.webp");
    const cutoutPreview = resolveFeaturePreviewMedia("edit-free-remove-bg");
    expect(cutoutPreview?.beforeFile).toBe("edit-chroma-phoenix-before.png");
    const cdnCandidates = getCanvasFeaturePreviewUrlCandidates("char-pixel-template-r5.webp");
    expect(cdnCandidates).toEqual([
      "https://media-cn.meowjito.com/public/frontend/canvas-previews/v1/char-pixel-template-r5.webp",
      "https://media.meowa.ai/public/frontend/canvas-previews/v1/char-pixel-template-r5.webp",
    ]);
    const proxiedCandidates = getCanvasFeaturePreviewUrlCandidates(
      "char-pixel-template-r5.webp",
      (url) => `http://127.0.0.1:43210/cloud-media/proxy?u=${encodeURIComponent(url)}`,
    );
    expect(proxiedCandidates.length).toBe(3);
    expect(proxiedCandidates[0]).toContain("http://127.0.0.1:43210/cloud-media/proxy");
    expect(proxiedCandidates[1]).toBe(cdnCandidates[0]);
    expect(proxiedCandidates[2]).toBe(cdnCandidates[1]);
  });

  it("多选 6 向对齐 / 水平垂直均分 / 网格自定义行列排版与跨画布剪贴板物化准确无误", () => {
    const mkImg = (
      id: string,
      x: number,
      y: number,
      w: number,
      h: number,
      locked = false,
    ): CanonicalCanvasElement => ({
      id,
      type: "image",
      title: id,
      x,
      y,
      width: w,
      height: h,
      locked,
      media: { kind: "static-image", revision: 1, naturalWidth: w, naturalHeight: h },
      presentation: { sampling: "nearest" },
    });

    const items = [
      mkImg("a", 10, 20, 100, 80),
      mkImg("b", 300, 60, 120, 80),
      mkImg("c", 500, 10, 80, 100),
      mkImg("locked_d", 900, 900, 50, 50, true),
    ];
    const sel = new Set(["a", "b", "c", "locked_d"]);

    // 左对齐：a/b/c 均对齐到 minX=10，锁定节点保持不动
    const alignedLeft = alignCanvasElements(items, sel, "left");
    expect(alignedLeft.find((e) => e.id === "b")?.x).toBe(10);
    expect(alignedLeft.find((e) => e.id === "c")?.x).toBe(10);
    expect(alignedLeft.find((e) => e.id === "locked_d")?.x).toBe(900);

    // 水平均分：总跨度 580-10=570，三块总宽 300，间距 (570-300)/2 = 135 -> b.x = 10 + 100 + 135 = 245
    const distH = distributeCanvasElements(items, sel, "horizontal");
    expect(distH.find((e) => e.id === "a")?.x).toBe(10);
    expect(distH.find((e) => e.id === "b")?.x).toBe(245);
    expect(distH.find((e) => e.id === "c")?.x).toBe(500);

    // 自定义 2 列网格排列（gap=24）：按视觉阅读序 a(10,20) 与 c(500,10) 落入第 0 行并居中对齐，b(300,60) 落入第 1 行
    const arranged = arrangeCanvasElements(items, sel, { columns: 2, gap: 24 });
    const aPos = arranged.find((e) => e.id === "a")!;
    const bPos = arranged.find((e) => e.id === "b")!;
    const cPos = arranged.find((e) => e.id === "c")!;
    expect(cPos.x).toBeGreaterThan(aPos.x);
    expect(aPos.y + aPos.height / 2).toBe(cPos.y + cPos.height / 2);
    expect(bPos.y).toBeGreaterThan(aPos.y + aPos.height);

    // 跨画布粘贴剪贴板物化：生成不冲突的新 ID、解锁克隆体并居于目标视口中心
    const materialized = materializeClipboardElements({
      payload: {
        format: "meowa-canvas-clipboard",
        schemaVersion: 1,
        sourceBoardId: "main",
        copiedAt: Date.now(),
        elements: [items[0]!, items[1]!],
      },
      targetBoardId: "sub_board_1",
      existingElements: [],
      targetCenterWorld: { x: 1000, y: 1000 },
    });
    expect(materialized.length).toBe(2);
    expect(materialized[0]!.id).not.toBe("a");
    expect(materialized[0]!.locked).toBe(false);
    const minMx = Math.min(...materialized.map((e) => e.x));
    const maxMx = Math.max(...materialized.map((e) => e.x + e.width));
    expect(Math.abs((minMx + maxMx) / 2 - 1000)).toBeLessThanOrEqual(2);
  });

  it("纯 JS 零原生依赖编码器可输出合规 32-bit TGA、Store ZIP 与 Godot 4 精灵资源包", async () => {
    const rgba = new Uint8Array(2 * 2 * 4);
    // 左上角像素设为 R=255, G=128, B=64, A=255
    rgba[0] = 255;
    rgba[1] = 128;
    rgba[2] = 64;
    rgba[3] = 255;
    const tga = encodeRgbaToTgaBytes(rgba, 2, 2);
    expect(tga.length).toBe(18 + 2 * 2 * 4);
    expect(tga[2]).toBe(2); // Uncompressed True-Color
    expect(tga[12]).toBe(2); // width LSB
    expect(tga[14]).toBe(2); // height LSB
    expect(tga[16]).toBe(32); // 32-bit BGRA
    // TGA 为左下角原点，因此原图第 0 行位于写入后的最后一行 (row=1, col=0 -> offset 18 + 2*4 = 26)
    expect(tga[26]).toBe(64); // B
    expect(tga[27]).toBe(128); // G
    expect(tga[28]).toBe(255); // R
    expect(tga[29]).toBe(255); // A

    // 验证纯 JS 无压缩 ZIP 结构签名与 Godot 4 Bundle 内部清单
    const pngBytes = new Uint8Array(await buildTinyPng());
    const storeZip = buildStoreZipBytes([{ name: "test.txt", bytes: new TextEncoder().encode("ok") }]);
    expect(storeZip[0]).toBe(0x50); // 'P'
    expect(storeZip[1]).toBe(0x4b); // 'K'
    expect(storeZip[2]).toBe(0x03);
    expect(storeZip[3]).toBe(0x04);

    const godotZip = buildGodotSpriteBundleZip({
      baseName: "Hero Cat",
      pngBytes,
      width: 64,
      height: 16,
      sampling: "nearest",
      frameGrid: { rows: 1, columns: 4, frameCount: 4, fps: 12 },
    });
    const zipText = new TextDecoder("latin1").decode(godotZip);
    expect(zipText).toContain("Hero_Cat/Hero_Cat.png");
    expect(zipText).toContain("Hero_Cat/Hero_Cat.png.import");
    expect(zipText).toContain("Hero_Cat/Hero_Cat_frames.tres");
    expect(zipText).toContain('type="SpriteFrames"');
    expect(zipText).toContain("Hero_Cat/README.md");
  });
});

describe("守护进程 V2 模板目录、精准积分报价与画布参考图直连 V2 加工全链路", () => {
  it("支持拉取 V2 模板列表、按 {operation, params} 查询报价并自动解析画布 referenceElementIds 执行 image-edit", async () => {
    const pngBytes = await buildTinyPng();
    const cloud = Fastify();
    mockServers.push(cloud);
    cloud.addContentTypeParser(
      /^multipart\/form-data/u,
      { parseAs: "buffer" },
      (_req, body, done) => done(null, body),
    );

    const capturedEstimateBodies: Record<string, unknown>[] = [];
    const capturedImageEditBodies: Record<string, unknown>[] = [];

    cloud.get("/api/v2/account/me", async () => ({ user_id: 99, email: "artist@meowa.ai" }));
    cloud.get("/api/v2/account/credits", async () => ({
      total_credits: 500,
      credits: 500,
      trial_credits: 0,
      user_id: 99,
      email: "artist@meowa.ai",
    }));
    cloud.get("/api/v2/pixel/templates", async () => ({
      items: [
        {
          template_id: "pixel_char_64",
          template_name: "pixel_char_64",
          display_name: "大型横版像素",
          category: "standard",
          labels: ["character", "角色"],
          output_size: "64x64",
          display_image_url:
            "https://storage.googleapis.com/meowart-bucket-public/public/pixel-templates/pixel_char_64.webp",
          preview_image_url:
            "https://storage.googleapis.com/meowart-bucket-public/public/pixel-templates/pixel_char_64.webp",
        },
        {
          template_id: "dev_internal_tpl",
          display_name: "Internal Only",
          developer_only: true,
          preview_image_url: "https://media.meowa.ai/public/internal.webp",
        },
      ],
      total: 2,
    }));
    cloud.post("/api/v2/pricing/estimate", async (req) => {
      capturedEstimateBodies.push(req.body as Record<string, unknown>);
      return {
        operation: "pixel/exact-size-generate",
        estimated_credits: 12,
        min_credits: 12,
        max_credits: 12,
        settlement: "fixed",
      };
    });
    cloud.post("/api/v2/assets", async () => ({ asset_id: "pfile_ref_001" }));
    cloud.post("/api/v2/tools/image-edit", async (req) => {
      capturedImageEditBodies.push(req.body as Record<string, unknown>);
      return { job_id: "job_edit_001", status: "queued" };
    });
    cloud.get("/api/v2/jobs/job_edit_001/wait", async () => ({
      job_id: "job_edit_001",
      status: "success",
      outputs: [
        {
          output_key: "primary",
          media_type: "image",
          mime_type: "image/png",
          rendering_mode: "pixelated",
          asset_id: "asset_out_001",
          url: "/api/project-assets/asset_out_001/download",
        },
      ],
    }));
    cloud.post("/api/v2/media/access", async () => ({ delivery: "proxy" }));
    cloud.get("/api/project-assets/asset_out_001/download", async (_req, reply) =>
      reply.type("image/png").send(pngBytes),
    );

    const cloudOrigin = await cloud.listen({ host: "127.0.0.1", port: 0 });
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-v2align-data-"));
    const projDir = await mkdtemp(path.join(os.tmpdir(), "meowa-v2align-proj-"));
    tempDirs.push(dataDir, projDir);

    const token = "meowa-v2align-token-987654321";
    const daemon = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: token,
      networkSettings: new NetworkSettingsService(dataDir, {
        environment: {},
        initialSystemProxy: "DIRECT",
        resolveSystemProxy: async () => "DIRECT",
      }),
    });
    activeDaemons.push(daemon);
    const daemonUrl = await daemon.listen({ host: "127.0.0.1", port: 0 });
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    // 1. 绑定测试云账号
    const loginRes = await fetch(`${daemonUrl}/cloud/auth/api-key`, {
      method: "POST",
      headers,
      body: JSON.stringify({ apiKey: "ma_live_artist_01", cloudBaseUrl: cloudOrigin }),
    });
    expect(loginRes.status).toBe(200);

    // 2. 验证真实 meowart-server items + display_image_url/preview_image_url 解析、GCS 域名规整与 developer_only 过滤
    const tplRes = await fetch(`${daemonUrl}/cloud/v2/templates/pixel`, { headers });
    expect(tplRes.status).toBe(200);
    const tplJson = (await tplRes.json()) as {
      templates: Array<{
        id: string;
        name: string;
        previewUrl?: string;
        width?: number;
        height?: number;
        outputSize?: string;
        labels?: string[];
      }>;
    };
    expect(tplJson.templates.length).toBe(1);
    expect(tplJson.templates[0]?.id).toBe("pixel_char_64");
    expect(tplJson.templates[0]?.name).toBe("大型横版像素");
    expect(tplJson.templates[0]?.previewUrl).toBe(
      "https://media.meowa.ai/public/pixel-templates/pixel_char_64.webp",
    );
    expect(tplJson.templates[0]?.width).toBe(64);
    expect(tplJson.templates[0]?.height).toBe(64);
    expect(tplJson.templates[0]?.labels).toEqual(["character", "角色"]);

    // 3. 验证实时积分报价请求契约严格为 { operation, params }
    const quoteRes = await fetch(`${daemonUrl}/cloud/v2/pricing/estimate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workflow: "pixel-exact-generate",
        params: { width: 64, height: 64, prompt: "should be stripped" },
      }),
    });
    expect(quoteRes.status).toBe(200);
    const quoteJson = (await quoteRes.json()) as { estimatedCredits?: number };
    expect(quoteJson.estimatedCredits).toBe(12);
    expect(capturedEstimateBodies[0]).toEqual({
      operation: "pixel/exact-size-generate",
      params: { width: 64, height: 64 },
    });

    // 4. 在子画布导入本地图片节点后，通过 referenceElementIds 直调 V2 image-edit
    const createProjRes = await fetch(`${daemonUrl}/projects`, {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "AlignTest", workspacePath: projDir, engineKind: "web" }),
    });
    expect(createProjRes.status).toBe(200);
    const { project } = (await createProjRes.json()) as { project: { id: string } };

    const boardCreateRes = await fetch(`${daemonUrl}/projects/${project.id}/canvas/boards`, {
      method: "POST",
      headers,
      body: JSON.stringify({ title: "SubBoard", syncCloud: false }),
    });
    const { board: subBoard } = (await boardCreateRes.json()) as { board: { id: string } };

    const importRes = await fetch(
      `${daemonUrl}/projects/${project.id}/canvas/boards/${subBoard.id}/import-media`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          filename: "hero.png",
          mimeType: "image/png",
          base64Data: pngBytes.toString("base64"),
          worldX: 120,
          worldY: 120,
          width: 16,
          height: 16,
        }),
      },
    );
    expect(importRes.status).toBe(200);
    const { addedElement } = (await importRes.json()) as { addedElement: { id: string } };

    const editRes = await fetch(
      `${daemonUrl}/projects/${project.id}/canvas/boards/${subBoard.id}/v2-workflow`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          workflow: "image-edit",
          promptText: "Add golden cape",
          referenceElementIds: [addedElement.id],
          payload: { prompt: "Add golden cape", style_mode: "pixel" },
          worldX: 400,
          worldY: 120,
        }),
      },
    );
    expect(editRes.status).toBe(200);
    expect(capturedImageEditBodies[0]?.source_asset_id).toBe("pfile_ref_001");
    expect(capturedImageEditBodies[0]?.prompt).toBe("Add golden cape");
  });
});
