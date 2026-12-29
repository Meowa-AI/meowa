// M4 集成与单元测试：@meowa/godot-exporters 纯 JS 烘焙器、@meowa/canvas-workbench 视口裁剪与守护进程画布双向绑定
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkPixelArtRgba,
  compileAudioSourceToGodotResFiles,
  compileRgbaFramesToGodotResFiles,
  compileSpineToGodotResFiles,
  compileUiLayoutToGodotResFiles,
  decodePngBytesToRgba,
  decodeWavBytesToMonoFloat,
  encodeBase64Bytes,
  encodeMonoFloatToWavBytes,
  encodeRgbaToPngBytes,
  fixPixelArtRgba,
  synthesizeRetroSfxMonoFloat,
} from "@meowa/godot-exporters";
import { isElementInViewportAabb } from "@meowa/canvas-workbench";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";

const TEST_TOKEN = "m4-canvas-exporters-secret-token-99887766";

describe("M4 @meowa/godot-exporters, @meowa/canvas-workbench & CanvasWorkspaceService", () => {
  const tempDirs: string[] = [];
  const openApps: Array<{ close: () => Promise<unknown> }> = [];

  afterEach(async () => {
    while (openApps.length > 0) {
      const a = openApps.pop();
      if (a) await a.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  });

  it("encodes/decodes lossless PNG, synthesizes WAV, bakes Spine (stock default vs extension), UI .tscn, and cleans pseudo-pixel art", async () => {
    // 1. 纯 JS PNG 无损编解码往返
    const origRgba = new Uint8Array(4 * 4 * 4);
    origRgba[0] = 255;
    origRgba[1] = 128;
    origRgba[2] = 64;
    origRgba[3] = 255;
    const pngBytes = await encodeRgbaToPngBytes(origRgba, 4, 4);
    const decoded = await decodePngBytesToRgba(pngBytes);
    expect(decoded.width).toBe(4);
    expect(decoded.height).toBe(4);
    expect(Array.from(decoded.rgba.slice(0, 4))).toEqual([255, 128, 64, 255]);

    // 2. 序列帧烘焙 SpriteFrames .tres + AnimatedSprite2D .tscn
    const spriteFiles = await compileRgbaFramesToGodotResFiles({
      assetId: "hero_slash",
      frames: [
        { width: 4, height: 4, durationMs: 100, rgba: origRgba },
        { width: 4, height: 4, durationMs: 100, rgba: origRgba },
      ],
      animated: true,
      sampling: "nearest",
      options: {
        animationName: "slash",
        timingMode: "uniform",
        fps: 12,
        loop: true,
        autoplay: true,
        anchor: "center",
      },
    });
    const tres = spriteFiles.find((f) => f.relativeResPath.endsWith(".tres"));
    const tscn = spriteFiles.find((f) => f.relativeResPath.endsWith(".tscn"));
    expect(tres && typeof tres.content === "string" && tres.content.includes('type="SpriteFrames"')).toBe(true);
    expect(tscn && typeof tscn.content === "string" && tscn.content.includes('type="AnimatedSprite2D"')).toBe(true);

    // 3. Spine 默认原版 Godot 4.6 SpriteFrames 导出 vs godot-spine 插件模式
    const skeleton = {
      bones: [{ name: "root", x: 0, y: 0 }, { name: "arm", parent: "root", rotation: 15 }],
      slots: [{ name: "s1", bone: "arm", attachment: "blade" }],
      animations: { idle: {} },
    };
    const stockOut = await compileSpineToGodotResFiles({
      assetId: "knight_rig",
      skeleton,
      boneTransforms: { arm: { rotation: 45 } },
      atlasText: "page0.png\nsize: 4,4\n",
      textures: [{ fileName: "page0.png", pngBytes }],
    });
    const stockTscn = stockOut.find((f) => f.relativeResPath.endsWith(".tscn"));
    expect(String(stockTscn?.content)).toContain('type="AnimatedSprite2D"');
    expect(String(stockTscn?.content)).not.toContain("SpineSprite");

    const extOut = await compileSpineToGodotResFiles({
      assetId: "knight_rig",
      skeleton,
      atlasText: "page0.png\nsize: 4,4\n",
      textures: [{ fileName: "page0.png", pngBytes }],
      targetRuntime: "godot-spine-extension",
    });
    const extTscn = extOut.find((f) => f.relativeResPath.endsWith(".tscn"));
    expect(String(extTscn?.content)).toContain('type="SpineSprite"');

    // 4. 8-bit 音效合成与 RIFF WAV 往返 + Godot AudioStreamPlayer 场景
    const samples = synthesizeRetroSfxMonoFloat({ preset: "coin", seed: 42, durationMs: 180 });
    expect(samples.length).toBeGreaterThan(4000);
    const wavBytes = encodeMonoFloatToWavBytes(samples, 44_100);
    const wavDecoded = decodeWavBytesToMonoFloat(wavBytes);
    expect(wavDecoded.sampleRate).toBe(44_100);
    expect(wavDecoded.samples.length).toBe(samples.length);

    const audioOut = compileAudioSourceToGodotResFiles("sfx_coin", {
      format: "meowa-audio",
      version: 1,
      kind: "sfx",
      sourceMode: "synth",
      synth: { preset: "coin", durationMs: 160 },
    });
    expect(audioOut.some((f) => f.relativeResPath.endsWith(".wav"))).toBe(true);
    expect(audioOut.some((f) => f.relativeResPath.endsWith(".tscn"))).toBe(true);

    // 5. 像素画半透明杂边检测与净边修复
    const noisyRgba = new Uint8Array(16 * 16 * 4);
    for (let i = 0; i < 16 * 16; i += 1) {
      noisyRgba[i * 4] = 65;
      noisyRgba[i * 4 + 1] = 166;
      noisyRgba[i * 4 + 2] = 246;
      noisyRgba[i * 4 + 3] = i % 3 === 0 ? 90 : 255; // 混入大量半透明杂边像素
    }
    const dirtyCheck = checkPixelArtRgba({ data: noisyRgba, width: 16, height: 16 });
    expect(dirtyCheck.passed).toBe(false);

    const fixed = fixPixelArtRgba({ width: 16, height: 16, data: noisyRgba });
    const cleanCheck = checkPixelArtRgba({
      data: fixed.rgba,
      width: fixed.width,
      height: fixed.height,
    });
    expect(cleanCheck.semiTransparentPixels).toBe(0);

    // 6. UI Layout -> Godot Control .tscn
    const uiOut = compileUiLayoutToGodotResFiles("battle_hud", {
      format: "meowa-ui-layout",
      schemaVersion: 1,
      canvasWidth: 640,
      canvasHeight: 360,
      widgets: [
        { id: "p1", name: "TopBar", kind: "panel", x: 10, y: 10, width: 200, height: 40 },
        { id: "b1", name: "SkillBtn", kind: "button", x: 20, y: 16, width: 80, height: 28, text: "CAST" },
      ],
    });
    expect(String(uiOut[0]?.content)).toContain('[node name="TopBar" type="Panel"');
    expect(String(uiOut[0]?.content)).toContain('[node name="SkillBtn" type="Button"');

    // 7. InfiniteCanvas 世界坐标视口 AABB 裁剪计算验证
    expect(
      isElementInViewportAabb(
        { x: 100, y: 100, width: 200, height: 200 },
        { panX: 0, panY: 0, zoom: 1, viewWidth: 800, viewHeight: 600 },
      ),
    ).toBe(true);
    expect(
      isElementInViewportAabb(
        { x: 5000, y: 5000, width: 200, height: 200 },
        { panX: 0, panY: 0, zoom: 1, viewWidth: 800, viewHeight: 600 },
      ),
    ).toBe(false);
  });

  it("manages Canonical boards (fail-closed), bidirectional GDD/Table + CSV, split source atomic compile, cloud import & Undo draft hazards", async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-m4-daemon-"));
    const workspaceDir = await mkdtemp(path.join(os.tmpdir(), "meowa-m4-ws-"));
    tempDirs.push(dataDir, workspaceDir);

    // 启动模拟 meowart-server 云端画布项目接口
    const mockCloud = Fastify();
    openApps.push(mockCloud);
    mockCloud.get("/api/v2/account/credits", async () => ({
      credits: 500,
      email: "artist@meowa.ai",
    }));
    mockCloud.get("/api/projects/:id", async (req) => {
      const { id } = req.params as { id: string };
      return {
        data: {
          id,
          name: "Legacy Web Canvas",
          elements: [
            {
              id: "web_img_1",
              type: "image",
              title: "Hero Concept",
              x: 40,
              y: 50,
              width: 240,
              height: 240,
              asset_id: "cloud_asset_99",
              presentation: { sampling: "nearest" },
            },
            {
              id: "web_wf_1",
              type: "workflow-node",
              title: "V2 Pipeline",
              x: 320,
              y: 50,
              width: 220,
              height: 160,
              payload: { step: "remove-bg" },
            },
          ],
        },
      };
    });
    const cloudUrl = await mockCloud.listen({ host: "127.0.0.1", port: 0 });

    const daemon: MeowaDaemonApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: TEST_TOKEN,
      development: true,
    });
    openApps.push(daemon);
    const daemonUrl = await daemon.listen({ host: "127.0.0.1", port: 0 });
    const headers = {
      Authorization: `Bearer ${TEST_TOKEN}`,
      "Content-Type": "application/json",
    };

    await daemon.cloudAuth.connectManualApiKey("ma_live_test_canvas_key_123456", cloudUrl);

    // 1. 创建工程并初始化主画布
    const createdProj = await (
      await fetch(`${daemonUrl}/projects`, {
        method: "POST",
        headers,
        body: JSON.stringify({ name: "Canvas Adventure", workspacePath: workspaceDir }),
      })
    ).json();
    const projectId = createdProj.project.id as string;
    const convId = createdProj.initialConversation.id as string;

    const boardsRes = await (
      await fetch(`${daemonUrl}/projects/${projectId}/canvas/boards`, { headers })
    ).json();
    expect(boardsRes.boards.length).toBe(1);
    // 新建画布默认保持空白（直接呈现 L0 空白画布启动台），不再预置 GDD/数值表卡片或占位文件
    expect(boardsRes.boards[0].elements).toEqual([]);
    expect(existsSync(path.join(workspaceDir, "design/gdd.md"))).toBe(false);
    expect(existsSync(path.join(workspaceDir, "data/balance.table.json"))).toBe(false);

    // 1.5 验证历史残留的默认 Web Entry / node_scene_entry 占位卡片在保存与读取时自动精简清理，同时保留用户手动添加的节点
    const legacyCleanupPutRes = await fetch(`${daemonUrl}/projects/${projectId}/canvas/boards/main`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        board: {
          ...boardsRes.boards[0],
          elements: [
            {
              id: "user_doc_1",
              type: "document",
              title: "Custom Design Note",
              x: 60,
              y: 60,
              width: 320,
              height: 220,
              document: { schemaVersion: 1, readonlyPreviewExcerpt: "# Custom\n", wordCount: 2 },
              workspaceBinding: { schemaVersion: 1, relativePath: "design/gdd.md" },
            },
            {
              id: "node_scene_entry",
              type: "scene-entry",
              title: "Web Entry (/)",
              x: 60,
              y: 360,
              width: 280,
              height: 120,
              sceneEntry: { schemaVersion: 1, engine: "web", targetPath: "/" },
            },
          ],
        },
      }),
    });
    expect(legacyCleanupPutRes.status).toBe(200);
    const legacyCleanupJson = await legacyCleanupPutRes.json();
    expect(legacyCleanupJson.board.elements.map((e: { type: string }) => e.type)).toEqual([
      "document",
    ]);

    // 2. Fail-Closed：拒绝未知顶层节点类型
    const badBoardRes = await fetch(`${daemonUrl}/projects/${projectId}/canvas/boards/main`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        board: {
          ...boardsRes.boards[0],
          elements: [
            { id: "bad_1", type: "unknown-future-magic-node", x: 0, y: 0, width: 100, height: 100 },
          ],
        },
      }),
    });
    expect(badBoardRes.status).toBe(409);

    // 3. 双向 GDD 文档读写 + SHA-256 乐观锁冲突拦截（初始不存在时按需创建，随后校验乐观锁）
    const docReadInitial = await (
      await fetch(`${daemonUrl}/projects/${projectId}/canvas/document?path=design%2Fgdd.md`, {
        headers,
      })
    ).json();
    expect(docReadInitial.exists).toBe(false);

    const docCreateRes = await fetch(`${daemonUrl}/projects/${projectId}/canvas/document`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        relativePath: "design/gdd.md",
        content: "# Initial GDD\n",
      }),
    });
    expect(docCreateRes.status).toBe(200);

    const docRead1 = await (
      await fetch(`${daemonUrl}/projects/${projectId}/canvas/document?path=design%2Fgdd.md`, {
        headers,
      })
    ).json();
    expect(docRead1.exists).toBe(true);

    const docWriteOk = await fetch(`${daemonUrl}/projects/${projectId}/canvas/document`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        relativePath: "design/gdd.md",
        content: "# Updated GDD\n\n- Dash cooldown: 1.2s\n",
        expectedSha256: docRead1.sha256,
      }),
    });
    expect(docWriteOk.status).toBe(200);

    // 使用过期 SHA-256 再次保存应返回 409 乐观锁冲突
    const docWriteStale = await fetch(`${daemonUrl}/projects/${projectId}/canvas/document`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        relativePath: "design/gdd.md",
        content: "# Overwrite Attempt\n",
        expectedSha256: docRead1.sha256,
      }),
    });
    expect(docWriteStale.status).toBe(409);

    // 4. 双向数值策划表保存 + 单向派生 CSV 落盘验证
    const tableWriteRes = await fetch(`${daemonUrl}/projects/${projectId}/canvas/table`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        relativePath: "data/balance.table.json",
        delimitedText: "id\tname\tdmg\nsword\tIron Blade\t25\nbow\tLongbow\t18\n",
        delimiter: "\t",
        derivedCsvPath: "data/balance.csv",
      }),
    });
    expect(tableWriteRes.status).toBe(200);
    const csvText = await readFile(path.join(workspaceDir, "data/balance.csv"), "utf8");
    expect(csvText).toContain("id,name,dmg");
    expect(csvText).toContain("sword,Iron Blade,25");

    // 5a. 仅保存分层二进制源工程（PUT /sources/:id），严禁生成 Godot 烘焙产物并自动生成 CAS 预览指纹
    const layerRgba = new Uint8Array(8 * 8 * 4).fill(220);
    const layerPng = await encodeRgbaToPngBytes(layerRgba, 8, 8);
    const splitPayload = {
      manifest: {
        format: "pixel-forge-split",
        schemaVersion: 1,
        width: 8,
        height: 8,
        frames: [
          {
            durationMs: 100,
            layers: [
              {
                id: "l0",
                name: "Body",
                visible: true,
                opacity: 1,
                pngFile: "f0_l0.png",
              },
            ],
          },
        ],
      },
      companionFilesBase64: {
        "f0_l0.png": encodeBase64Bytes(layerPng),
      },
    };
    const saveOnlyRes = await (
      await fetch(`${daemonUrl}/projects/${projectId}/canvas/sources/hero_idle`, {
        method: "PUT",
        headers,
        body: JSON.stringify(splitPayload),
      })
    ).json();
    expect(saveOnlyRes.assetId).toBe("hero_idle");
    expect(saveOnlyRes.sourceDir).toBe(".meowa/sources/hero_idle");
    expect(saveOnlyRes.primaryCasSha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(existsSync(path.join(workspaceDir, ".meowa/sources/hero_idle/manifest.json"))).toBe(
      true,
    );
    expect(existsSync(path.join(workspaceDir, ".meowa/sources/hero_idle/f0_l0.png"))).toBe(true);
    // 仅保存源工程时不应提前创建 Godot 运行时输出目录
    expect(existsSync(path.join(workspaceDir, "assets/sprites/hero_idle"))).toBe(false);

    // 5b. 显式触发烘焙 Godot 资源（POST /sources/:id/compile）后才原子输出 Godot 资源文件
    const compileRes = await (
      await fetch(`${daemonUrl}/projects/${projectId}/canvas/sources/hero_idle/compile`, {
        method: "POST",
        headers,
        body: JSON.stringify(splitPayload),
      })
    ).json();
    expect(compileRes.compiledFiles.length).toBeGreaterThanOrEqual(2);
    expect(compileRes.primaryCasSha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(existsSync(path.join(workspaceDir, "assets/sprites/hero_idle"))).toBe(true);

    // 6. 导入云端老用户画布工程 (/api/projects/:id)
    const importedRes = await (
      await fetch(`${daemonUrl}/projects/${projectId}/canvas/import-cloud`, {
        method: "POST",
        headers,
        body: JSON.stringify({ cloudProjectId: "proj_legacy_77" }),
      })
    ).json();
    expect(importedRes.board.elements.length).toBe(2);
    expect(importedRes.board.elements[0].media.cloudAssetId).toBe("cloud_asset_99");

    // 7. 未保存工坊草稿阻塞破坏性 Undo 三方协商验证
    const beforeCommitId = await daemon.checkpoints.createSnapshot(
      daemon.projects.require(projectId).storagePath,
      workspaceDir,
    );
    await daemon.coordinator.writeBatchAtomically(workspaceDir, [
      { relativePath: "design/gdd.md", content: "# Agent Turn Edit\n" },
    ]);
    const afterCommitId = await daemon.checkpoints.createSnapshot(
      daemon.projects.require(projectId).storagePath,
      workspaceDir,
    );

    await fetch(`${daemonUrl}/projects/${projectId}/canvas/draft-state`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        draftId: "pixel_draft_1",
        active: true,
        kind: "workshop-draft",
        targetPath: ".meowa/sources/hero_idle/manifest.json",
        description: "Unsaved Pixel Sprite draft",
      }),
    });

    const undoBlocked = await (
      await fetch(`${daemonUrl}/projects/${projectId}/conversations/${convId}/undo`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          beforeCommitId,
          afterCommitId,
          forceOverwrite: false,
        }),
      })
    ).json();
    expect(undoBlocked.status).toBe("requires-confirmation");
    expect(undoBlocked.hazards.some((h: { source: string }) => h.source === "workshop-draft")).toBe(
      true,
    );
  });
});
