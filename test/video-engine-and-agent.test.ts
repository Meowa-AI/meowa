// Meowa 视频剪辑与自动录制 Agent 完整单测与对抗门禁套件（覆盖 v2.0 架构 T01-T19 核心矩阵 + M0 真机渲染闭环）
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { encodeRgbaToPngBytes } from "@meowa/godot-exporters";
import {
  applyVideoProjectPatch,
  assertVideoProjectSecurity,
  assessProjectMediaCapability,
  bakeGameStageFrameLut,
  compileTracksForLocale,
  convertMsSpansToSeamlessFrames,
  createDefaultVideoProject,
  findUnexpectedCjkText,
  formatSrtFromTracks,
  measureCaptionReadingRate,
  parseVideoAssetUri,
  validateTrackFrameContinuity,
  type LocaleOverlayDocument,
  type PerformanceSpecDocument,
  type ShotPlanDocument,
  type SlotRegistryDocument,
  type VideoProjectDocument,
} from "@meowa/video-core";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import { analyzeEncodedVideoFrames } from "../src/daemon/video/auditor.js";
import {
  buildIsolatedVideoWorkerEnv,
  findFfmpegBinary,
  findPrebuiltCompositionsBundleDir,
  findVideoBrowserExecutable,
} from "../src/daemon/video/runtime-resolver.js";
import type { CanvasImageNode } from "../src/shared/canvas-contract.js";
import { isForceKeptInSnapshot, isSnapshotExcludedPath } from "../src/shared/project-layout.js";

const tempDirs: string[] = [];
let activeApp: MeowaDaemonApp | null = null;

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

/** 构造纯色或带角色像素块的测试 PNG 字节流（零外部测试资源依赖） */
async function makePixelSpriteSheetPng(
  cellW: number,
  cellH: number,
  cols: number,
  color: readonly [number, number, number, number],
): Promise<Buffer> {
  const w = cellW * cols;
  const h = cellH;
  const rgba = new Uint8Array(w * h * 4);
  for (let c = 0; c < cols; c += 1) {
    // 在每个精灵格下半部绘制实心像素角色块，检验脚底 pivot 推算
    const x0 = c * cellW + Math.floor(cellW * 0.25);
    const x1 = c * cellW + Math.floor(cellW * 0.75);
    const y0 = Math.floor(cellH * 0.2) + (c % 2) * 2;
    const y1 = Math.floor(cellH * 0.92);
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const off = (y * w + x) * 4;
        rgba[off] = Math.min(255, color[0] + c * 14);
        rgba[off + 1] = color[1];
        rgba[off + 2] = color[2];
        rgba[off + 3] = color[3];
      }
    }
  }
  return Buffer.from(await encodeRgbaToPngBytes(rgba, w, h));
}

async function makeSolidBgPng(w: number, h: number, rgb: readonly [number, number, number]): Promise<Buffer> {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const off = (y * w + x) * 4;
      const stripe = ((x >> 4) + (y >> 4)) % 2 === 0 ? 12 : 0;
      rgba[off] = Math.min(255, rgb[0] + stripe);
      rgba[off + 1] = Math.min(255, rgb[1] + stripe);
      rgba[off + 2] = Math.min(255, rgb[2] + stripe);
      rgba[off + 3] = 255;
    }
  }
  return Buffer.from(await encodeRgbaToPngBytes(rgba, w, h));
}

afterEach(async () => {
  if (activeApp) {
    await activeApp.close();
    activeApp = null;
  }
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) await rm(d, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe("视频引擎核心契约与安全对抗门禁 (T01-T19)", () => {
  it("T01/T02: 严禁 command / custom-clips / evaluate / 远程协议与路径穿越", () => {
    expect(() => parseVideoAssetUri("https://evil.example.com/a.png")).toThrow(/不受控外部协议/u);
    expect(() => parseVideoAssetUri("file:///C:/Windows/win.ini")).toThrow(/不受控外部协议/u);
    expect(() => parseVideoAssetUri("workspace://../../secret.txt")).toThrow(/越界/u);
    expect(() => parseVideoAssetUri("C:\\Users\\PC\\secret.png")).toThrow(/绝对路径/u);
    expect(parseVideoAssetUri("canvas://main/hero_01")).toEqual({
      scheme: "canvas",
      boardId: "main",
      elementId: "hero_01",
    });

    const badCmdProj = {
      ...createDefaultVideoProject({ slug: "bad-cmd", title: "Bad" }),
      producers: { hack: { producer: "command", config: { command: "calc.exe" } } },
    } as unknown as VideoProjectDocument;
    expect(() => assertVideoProjectSecurity(badCmdProj)).toThrow(/command Producer/u);

    const badTsxProj = {
      ...createDefaultVideoProject({ slug: "bad-tsx", title: "Bad" }),
      customClips: ["evil.tsx"],
    } as unknown as VideoProjectDocument;
    expect(() => assertVideoProjectSecurity(badTsxProj)).toThrow(/自定义 TSX/u);

    const badEvalProj = createDefaultVideoProject({ slug: "bad-eval", title: "Bad" });
    const withEval: VideoProjectDocument = {
      ...badEvalProj,
      tracks: badEvalProj.tracks.map((t) =>
        t.id === "main"
          ? {
              ...t,
              clips: [
                {
                  id: "c1",
                  type: "media",
                  startFrame: 0,
                  endFrameExclusive: 30,
                  props: { evaluate: "alert(1)" },
                },
              ],
            }
          : t,
      ),
    };
    expect(() => assertVideoProjectSecurity(withEval)).toThrow(/evaluate/u);

    // 验证白名单隔离环境不包含任何 Daemon 或云端密钥
    process.env.MEOWA_DAEMON_TOKEN = "super-secret-daemon-token";
    const isolated = buildIsolatedVideoWorkerEnv();
    expect(isolated.MEOWA_DAEMON_TOKEN).toBeUndefined();
    delete process.env.MEOWA_DAEMON_TOKEN;
  });

  it("T09/T18: 整数帧时基无缝转换、防 1 帧空隙/重叠，且 2D 舞台顿帧预烘焙 100% 确定性", () => {
    const seamless = convertMsSpansToSeamlessFrames(
      [
        { startMs: 0, durationMs: 50 },
        { startMs: 50, durationMs: 50 },
        { startMs: 100, durationMs: 100 },
      ],
      30,
    );
    expect(seamless[0]!.endFrameExclusive).toBe(seamless[1]!.startFrame);
    expect(seamless[1]!.endFrameExclusive).toBe(seamless[2]!.startFrame);

    const lutA = bakeGameStageFrameLut({
      durationFrames: 60,
      fps: 30,
      seed: 12345,
      clipStartFrame: 30,
      scheduledEvents: [
        { simFrame: 12, event: { frame: 3, type: "impact", hitStopFrames: 4, shakePx: 14 } },
      ],
    });
    const lutB = bakeGameStageFrameLut({
      durationFrames: 60,
      fps: 30,
      seed: 12345,
      clipStartFrame: 30,
      scheduledEvents: [
        { simFrame: 12, event: { frame: 3, type: "impact", hitStopFrames: 4, shakePx: 14 } },
      ],
    });
    expect(lutA).toEqual(lutB);
    expect(lutA.lut.filter((f) => f.inHitStop).length).toBe(4);
    expect(lutA.intentionalFlashSpans).toEqual([
      { startFrame: 42, endFrameExclusive: 46, reason: "game-stage-2d:impact@sim12" },
    ]);
  });

  it("多语种独立语速、跨语种零残留（日文豁免汉字）、乐观锁 Patch 与快照分层规则", () => {
    expect(measureCaptionReadingRate("像素角色连招一击必杀", "zh-CN", 90, 30)).toEqual({
      rate: 3.33,
      unit: "chars/s",
      durationSec: 3,
    });
    expect(measureCaptionReadingRate("Unleash blazing combo skills now", "en", 90, 30)).toEqual({
      rate: 1.67,
      unit: "words/s",
      durationSec: 3,
    });
    expect(findUnexpectedCjkText("Ready to fight 角色", "en")).toEqual(["角色"]);
    expect(findUnexpectedCjkText("Meowa 角色", "en", ["角色"])).toEqual([]);
    expect(findUnexpectedCjkText("炎の斬撃スキル発動", "ja")).toEqual([]);

    // 路径快照分层：.meowa/videos 进 Undo 快照，.meowa/local/video 彻底排除出快照
    expect(isForceKeptInSnapshot(".meowa/videos/pv/project.json")).toBe(true);
    expect(isSnapshotExcludedPath(".meowa/local/video/pv/deliveries/rev_1/final.mp4")).toBe(true);

    const proj = createDefaultVideoProject({ slug: "patch-test", title: "Test" });
    const shotPlan: ShotPlanDocument = {
      schemaVersion: 1,
      title: "Test",
      targetTotalFrames: 90,
      capabilityTier: "L0",
      shots: [],
    };
    const performance: PerformanceSpecDocument = { schemaVersion: 1, profiles: {} };
    const slots: SlotRegistryDocument = { schemaVersion: 1, slots: {} };

    // 乐观锁冲突检测
    expect(() =>
      applyVideoProjectPatch({
        project: proj,
        shotPlan,
        performance,
        slots,
        overlays: {},
        expectedRevision: 99,
        ops: [{ op: "set-meta", title: "Wrong" }],
      }),
    ).toThrow(/修订版本冲突/u);

    const patched = applyVideoProjectPatch({
      project: proj,
      shotPlan,
      performance,
      slots,
      overlays: {},
      expectedRevision: 1,
      ops: [
        {
          op: "upsert-clip",
          trackId: "captions",
          clip: {
            id: "cap_1",
            type: "caption",
            startFrame: 0,
            endFrameExclusive: 90,
            props: { text: "开启你的像素冒险" },
          },
        },
      ],
    });
    expect(patched.project.revision).toBe(2);
    expect(validateTrackFrameContinuity(patched.project.tracks)).toEqual([]);
    expect(formatSrtFromTracks(patched.project.tracks, 30)).toContain("00:00:00,000 --> 00:00:03,000");

    // 原文改动后英文覆盖包自动检测为 stale
    const staleOverlay: LocaleOverlayDocument = {
      schemaVersion: 1,
      locale: "en",
      localeChannels: { uiLocale: "en", captureLocale: "en", captionLocale: "en" },
      timingMode: "fixed-duration",
      assetOverrides: {},
      clipOverrides: {
        cap_1: { sourceHash: "0000000000000000", props: { text: "Start your adventure" } },
      },
    };
    const compiled = compileTracksForLocale(patched.project, staleOverlay);
    expect(compiled.staleClipIds).toEqual(["cap_1"]);
  });

  it("T04/T05/T07/T13: 不可变 RenderManifest、占位阻断正式交付、禁英文静默回退中文、Undo 过期任务拒发", async () => {
    const dataDir = await makeTempDir("meowa-vid-data-");
    const wsDir = await makeTempDir("meowa-vid-ws-");
    await mkdir(path.join(wsDir, "assets"), { recursive: true });
    const heroV1 = await makePixelSpriteSheetPng(32, 32, 4, [230, 80, 90, 255]);
    await writeFile(path.join(wsDir, "assets", "hero.png"), heroV1);

    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: "video-gate-high-entropy-token-1234567890",
    });
    const project = await activeApp.projects.createOrOpenProject({
      name: "VideoContractTest",
      workspacePath: wsDir,
      engineKind: "godot",
    });
    await activeApp.projects.grantWorkspaceTrust(project.id);

    // 在画布写入一个带 frameGrid 与 nearest 采样的角色节点
    const storedHero = await activeApp.cas.storeBytes(heroV1);
    const board = await activeApp.canvasService.getBoard(project, "main", { readOnly: true });
    const heroNode: CanvasImageNode = {
      id: "el_hero_sheet",
      type: "image",
      title: "烈焰骑士攻击",
      x: 100,
      y: 100,
      width: 128,
      height: 32,
      localCasSha256: storedHero.sha256,
      media: {
        kind: "animated-image",
        revision: 1,
        naturalWidth: 128,
        naturalHeight: 32,
        frameGrid: { rows: 1, columns: 4, frameCount: 4, fps: 12 },
      },
      presentation: { sampling: "nearest" },
    };
    await activeApp.canvasService.saveBoard(project, { ...board, elements: [heroNode] });

    // 1. 盘点画布资产应自动推算出脚底 pivot 且准确评估能力等级
    const catalog = await activeApp.videoMediaCatalog.discover(project);
    const foundHero = catalog.items.find((i) => i.uri === "canvas://main/el_hero_sheet");
    expect(foundHero?.sampling).toBe("nearest");
    expect(foundHero?.frameGrid?.columns).toBe(4);
    expect(foundHero?.estimatedPivot?.[1]).toBeGreaterThan(0.8);
    expect(assessProjectMediaCapability(catalog.items).tier).toBe("L0");

    // 2. 初始化视频工程并写入 placeholder 槽位
    const created = await activeApp.videoProjects.initVideoProject(project, {
      slug: "trailer-test",
      title: "烈焰远征",
      provenance: "showcase",
    });
    await activeApp.videoProjects.patchVideoProject(project, {
      slug: "trailer-test",
      expectedRevision: created.project.revision,
      ops: [
        {
          op: "upsert-slot",
          slot: {
            id: "outfit_05",
            label: "第五套服装",
            kind: "image",
            state: "placeholder",
            sourceUri: null,
            placeholderUri: "canvas://main/el_hero_sheet",
            sampling: "nearest",
          },
        },
        {
          op: "upsert-clip",
          trackId: "main",
          clip: {
            id: "clip_slot",
            type: "media",
            startFrame: 0,
            endFrameExclusive: 30,
            props: { src: "slot://outfit_05" },
          },
        },
      ],
    });

    // T13: 720p 草稿允许占位槽位，1080p 正式交付必须阻断占位槽位
    const draftFreeze = await activeApp.videoProjects.freezeRenderManifest(project, {
      slug: "trailer-test",
      locale: "zh-CN",
      quality: "720p",
      showCaptions: true,
      baseProjectCommitSeq: 1,
    });
    expect(draftFreeze.manifest.assets["slot://outfit_05"]?.sha256).toBe(storedHero.sha256);

    await expect(
      activeApp.videoProjects.freezeRenderManifest(project, {
        slug: "trailer-test",
        locale: "zh-CN",
        quality: "1080p",
        showCaptions: true,
        baseProjectCommitSeq: 1,
      }),
    ).rejects.toThrow(/正式交付阻断/u);

    // T04: 冻结后修改画布节点图片，已冻结 RenderManifest 磁盘副本字节保持 100% 不变
    const heroV2 = await makePixelSpriteSheetPng(32, 32, 4, [40, 220, 120, 255]);
    const storedHeroV2 = await activeApp.cas.storeBytes(heroV2);
    await activeApp.canvasService.saveBoard(project, {
      ...board,
      elements: [{ ...heroNode, localCasSha256: storedHeroV2.sha256 }],
    });
    const frozenOnDisk = await readFile(
      path.join(
        draftFreeze.inputBundleDir,
        draftFreeze.manifest.assets["slot://outfit_05"]!.bundleRelativePath,
      ),
    );
    expect(Buffer.compare(frozenOnDisk, heroV1)).toBe(0);

    // T05: 英文录屏资产缺失而中文录屏存在时，严禁静默回退中文录屏
    const zhCaptureDir = path.join(
      activeApp.videoProjects.videoLocalWorkDirAbsolute(project, "trailer-test"),
      "captures",
      "zh-CN",
      "walkthrough",
    );
    await mkdir(zhCaptureDir, { recursive: true });
    await writeFile(path.join(zhCaptureDir, "telemetry.json"), '{"duration_ms":1000,"frames":[]}', "utf8");
    const loadedNow = await activeApp.videoProjects.loadVideoProject(project, "trailer-test");
    await activeApp.videoProjects.patchVideoProject(project, {
      slug: "trailer-test",
      expectedRevision: loadedNow.project.revision,
      ops: [
        {
          op: "upsert-clip",
          trackId: "main",
          clip: {
            id: "clip_cap",
            type: "capture-stage",
            startFrame: 30,
            endFrameExclusive: 60,
            props: { fallbackAssetKey: "capture://walkthrough/telemetry.json" },
          },
        },
      ],
    });
    await expect(
      activeApp.videoProjects.freezeRenderManifest(project, {
        slug: "trailer-test",
        locale: "en",
        quality: "720p",
        showCaptions: true,
        baseProjectCommitSeq: 1,
      }),
    ).rejects.toThrow(/跨语种防泄露拦截/u);
  });

  it("T10/T11: 纯 TS + FFmpeg 流式质检精准捕获单帧白块闪烁，并豁免合法 intentionalFlash 区间", async () => {
    const ffmpegPath = findFfmpegBinary();
    if (!ffmpegPath) return;

    const dir = await makeTempDir("meowa-flicker-test-");
    const framesDir = path.join(dir, "frames");
    await mkdir(framesDir, { recursive: true });
    const darkPng = await makeSolidBgPng(160, 90, [20, 24, 34]);
    const flashPng = await makeSolidBgPng(160, 90, [250, 250, 250]);

    // 20 帧暗底视频，在第 10 帧注入单帧全白闪烁（0-indexed frame 10）
    for (let i = 0; i < 20; i += 1) {
      await writeFile(
        path.join(framesDir, `f_${String(i).padStart(4, "0")}.png`),
        i === 10 ? flashPng : darkPng,
      );
    }
    const mp4Path = path.join(dir, "synthetic.mp4");
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        ffmpegPath,
        [
          "-y",
          "-v",
          "error",
          "-framerate",
          "30",
          "-i",
          path.join(framesDir, "f_%04d.png"),
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-crf",
          "17",
          mp4Path,
        ],
        { stdio: "ignore", env: buildIsolatedVideoWorkerEnv() },
      );
      child.once("error", reject);
      child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}`))));
    });

    // T10: UI 严格模式必须捕获第 10 帧闪烁并判 FAIL
    const strictAudit = await analyzeEncodedVideoFrames({
      ffmpegPath,
      videoPath: mp4Path,
      fps: 30,
      auditProfile: "ui-strict",
      intentionalFlashSpans: [],
    });
    expect(strictAudit.verdict).toBe("FAIL");
    expect(strictAudit.issues.some((i) => i.code === "ABA_SINGLE_FRAME_FLICKER" || i.code === "LUMA_JUMP")).toBe(true);

    // T11: 游戏 PV 模式对声明为合法技能爆光的 [10, 12) 区间豁免不误杀
    const pvAudit = await analyzeEncodedVideoFrames({
      ffmpegPath,
      videoPath: mp4Path,
      fps: 30,
      auditProfile: "game-pv",
      intentionalFlashSpans: [{ startFrame: 10, endFrameExclusive: 12, reason: "skill-impact" }],
    });
    expect(pvAudit.verdict).toBe("PASS");
  });

  it(
    "M0 实机端到端验收：画布资产 → 预编译 Remotion 4 隔离渲染双语 MP4 → 四态质检 + 九宫格 → 流式回写画布",
    async () => {
      const ffmpegPath = findFfmpegBinary();
      const browserPath = findVideoBrowserExecutable();
      const bundleDir = findPrebuiltCompositionsBundleDir(process.cwd());
      if (!ffmpegPath || !browserPath || !bundleDir) {
        return;
      }

      const dataDir = await makeTempDir("meowa-m0-data-");
      const wsDir = await makeTempDir("meowa-m0-ws-");
      activeApp = await createMeowaDaemonApp({
        dataDirectory: dataDir,
        accessToken: "m0-render-e2e-high-entropy-token-1234567890",
      });
      const project = await activeApp.projects.createOrOpenProject({
        name: "M0_GamePV_E2E",
        workspacePath: wsDir,
        engineKind: "godot",
      });
      await activeApp.projects.grantWorkspaceTrust(project.id);

      // 写入真实画布角色序列帧、视差地图与技能特效
      const heroBytes = await makePixelSpriteSheetPng(48, 48, 4, [240, 88, 112, 255]);
      const vfxBytes = await makePixelSpriteSheetPng(48, 48, 4, [255, 210, 60, 255]);
      const bgBytes = await makeSolidBgPng(320, 180, [24, 30, 56]);
      const [heroCas, vfxCas, bgCas] = await Promise.all([
        activeApp.cas.storeBytes(heroBytes),
        activeApp.cas.storeBytes(vfxBytes),
        activeApp.cas.storeBytes(bgBytes),
      ]);

      const board = await activeApp.canvasService.getBoard(project, "main", { readOnly: true });
      await activeApp.canvasService.saveBoard(project, {
        ...board,
        elements: [
          {
            id: "el_hero",
            type: "image",
            title: "烈焰骑士",
            x: 80,
            y: 80,
            width: 192,
            height: 48,
            localCasSha256: heroCas.sha256,
            media: {
              kind: "animated-image",
              revision: 1,
              naturalWidth: 192,
              naturalHeight: 48,
              frameGrid: { rows: 1, columns: 4, frameCount: 4, fps: 12 },
            },
            presentation: { sampling: "nearest" },
          },
          {
            id: "el_vfx",
            type: "image",
            title: "烈焰斩击特效",
            x: 320,
            y: 80,
            width: 192,
            height: 48,
            localCasSha256: vfxCas.sha256,
            media: {
              kind: "animated-image",
              revision: 1,
              naturalWidth: 192,
              naturalHeight: 48,
              frameGrid: { rows: 1, columns: 4, frameCount: 4, fps: 12 },
            },
            presentation: { sampling: "nearest" },
          },
          {
            id: "el_map",
            type: "image",
            title: "熔岩关卡地图",
            x: 80,
            y: 200,
            width: 320,
            height: 180,
            localCasSha256: bgCas.sha256,
            media: { kind: "static-image", revision: 1, naturalWidth: 320, naturalHeight: 180 },
            presentation: { sampling: "nearest" },
          },
        ],
      });

      const discovered = await activeApp.videoMediaCatalog.discover(project);
      expect(discovered.capabilityTier).toBe("L2");

      const init = await activeApp.videoProjects.initVideoProject(project, {
        slug: "m0-sample",
        title: "余烬远征 样片",
        provenance: "showcase",
        auditProfile: "game-pv",
        capabilityTier: "L2",
      });

      await activeApp.videoProjects.patchVideoProject(project, {
        slug: "m0-sample",
        expectedRevision: init.project.revision,
        ops: [
          {
            op: "upsert-performance",
            profile: {
              kind: "stage",
              assetId: "stage_volcano",
              label: "熔岩舞台",
              groundY: 0.78,
              layers: [{ sourceUri: "canvas://main/el_map", depth: 0.6, loopable: true, sampling: "nearest" }],
            },
          },
          {
            op: "upsert-performance",
            profile: {
              kind: "actor",
              assetId: "actor_hero",
              label: "烈焰骑士",
              sourceUri: "canvas://main/el_hero",
              sampling: "nearest",
              frameGrid: { rows: 1, columns: 4, frameCount: 4, fps: 12 },
              pivot: [0.5, 0.92],
              facing: "right",
              scale: 4,
              actions: {
                attack: {
                  frames: [0, 1, 2, 3],
                  fps: 12,
                  loop: true,
                  events: [{ frame: 2, type: "impact", hitStopFrames: 3, shakePx: 10 }],
                },
              },
            },
          },
          {
            op: "upsert-performance",
            profile: {
              kind: "fx",
              assetId: "fx_slash",
              label: "烈焰斩",
              sourceUri: "canvas://main/el_vfx",
              sampling: "nearest",
              frameGrid: { rows: 1, columns: 4, frameCount: 4, fps: 12 },
              blend: "lighter",
              anchor: [0.5, 0.5],
              contactFrame: 1,
              fps: 12,
            },
          },
          {
            op: "set-intentional-flashes",
            spans: [{ startFrame: 5, endFrameExclusive: 12, reason: "game-stage-2d:impact" }],
          },
          {
            op: "upsert-clip",
            trackId: "main",
            clip: {
              id: "clip_combat",
              type: "game-stage-2d",
              startFrame: 0,
              endFrameExclusive: 12,
              props: {
                stageProfileId: "stage_volcano",
                actors: [{ profileId: "actor_hero", action: "attack", startX: 0.35, endX: 0.55 }],
                vfxCues: [{ fxProfileId: "fx_slash", triggerSimFrame: 4, x: 0.52, y: 0.65 }],
              },
            },
          },
          {
            op: "upsert-clip",
            trackId: "main",
            clip: {
              id: "clip_outro",
              type: "mosaic-logo-outro",
              startFrame: 10,
              endFrameExclusive: 18,
              transitionIn: { type: "crossfade", durationFrames: 2 },
              props: {
                word: "MEOWA",
                tileUris: ["canvas://main/el_hero", "canvas://main/el_vfx"],
                subtitle: "余烬远征 · 画布直出宣传片",
              },
            },
          },
          {
            op: "upsert-clip",
            trackId: "captions",
            clip: {
              id: "cap_1",
              type: "caption",
              startFrame: 0,
              endFrameExclusive: 18,
              props: { text: "烈焰骑士" },
            },
          },
          {
            op: "upsert-locale-overlay",
            overlay: {
              schemaVersion: 1,
              locale: "en",
              title: "Ember Crusade Demo",
              localeChannels: { uiLocale: "en", captureLocale: "en", captionLocale: "en" },
              timingMode: "fixed-duration",
              assetOverrides: {},
              clipOverrides: {
                clip_outro: { props: { subtitle: "Ember Crusade · Direct From Canvas" } },
                cap_1: { props: { text: "Flame Knight" } },
              },
            },
          },
        ],
      });

      const startedJob = await activeApp.videoJobScheduler.startJob(project, {
        slug: "m0-sample",
        kind: "render",
        locales: ["zh-CN", "en"],
        quality: "720p",
        audit: true,
        concurrency: 1,
      });
      const finished = await activeApp.videoJobScheduler.waitForJob(startedJob.jobId, 110_000);
      expect(finished.state, finished.error).toBe("succeeded");
      expect(finished.outputs.length).toBe(2);

      for (const out of finished.outputs) {
        expect(existsSync(path.join(wsDir, out.videoRelativePath))).toBe(true);
        expect(existsSync(path.join(wsDir, out.srtRelativePath))).toBe(true);
        expect(out.proofGridRelativePath && existsSync(path.join(wsDir, out.proofGridRelativePath))).toBe(true);
        expect(out.auditReport?.overallVerdict).not.toBe("FAIL");
        expect(
          out.auditReport?.checks.find((c) => c.name === "static-locale-leak")?.verdict,
        ).toBe("PASS");
      }

      // 流式回写画布 video 节点
      const attached = await activeApp.videoJobScheduler.attachDeliveryToCanvas({
        project,
        slug: "m0-sample",
        locale: "zh-CN",
      });
      expect(attached.videoCasSha256).toMatch(/^[a-f0-9]{64}$/u);
      const boardAfter = await activeApp.canvasService.getBoard(project, "main", { readOnly: true });
      expect(boardAfter.elements.some((e) => e.id === attached.elementId && e.type === "video")).toBe(true);
    },
    120_000,
  );

  it("T07 & 权限门禁: 6 个视频 MCP 工具严格读写分离（未信任工程物理剔除写工具），且过期修订任务拒绝发布", async () => {
    const dataDir = await makeTempDir("meowa-vid-perm-data-");
    const wsDir = await makeTempDir("meowa-vid-perm-ws-");
    // 预置外部文件使工程被识别为 origin="opened" 未信任外部工程
    await writeFile(path.join(wsDir, "README.md"), "# External Untrusted Repo\n", "utf8");
    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: "video-perm-gate-high-entropy-token-1234567890",
    });

    // 1. 未信任外部工程：只暴露 3 个只读视频工具，物理剔除 3 个写入工具
    const untrusted = await activeApp.projects.createOrOpenProject({
      name: "UntrustedVideoProj",
      workspacePath: wsDir,
      engineKind: "web",
    });
    const untrustedSurface = await activeApp.conversations.inspectPromptSurface(untrusted, "plan");
    expect(untrustedSurface.allowedToolNames).toContain("video_discover_media");
    expect(untrustedSurface.allowedToolNames).toContain("video_project_read");
    expect(untrustedSurface.allowedToolNames).toContain("video_job_inspect");
    expect(untrustedSurface.allowedToolNames).not.toContain("video_project_patch");
    expect(untrustedSurface.allowedToolNames).not.toContain("video_job_start");
    expect(untrustedSurface.allowedToolNames).not.toContain("video_attach_to_canvas");

    // 2. T07：任务渲染中途工程 revision 发生变更（如 Undo/改稿），旧任务结束时必须拒绝发布为当前成片
    const trusted = await activeApp.projects.grantWorkspaceTrust(untrusted.id);
    const created = await activeApp.videoProjects.initVideoProject(trusted, {
      slug: "stale-job-test",
      title: "Stale Job Test",
    });
    const { VideoJobScheduler } = await import("../src/daemon/video/job-scheduler.js");
    const mockScheduler = new VideoJobScheduler({
      dataDirectory: dataDir,
      repositoryRoot: process.cwd(),
      videoProjects: activeApp.videoProjects,
      canvasService: activeApp.canvasService,
      cas: activeApp.cas,
      modules: activeApp.modules,
      events: activeApp.events,
      renderExecutorOverride: async () => {
        // 模拟渲染期间外部修改了工程（revision 1 -> 2）
        await activeApp!.videoProjects.patchVideoProject(trusted, {
          slug: "stale-job-test",
          expectedRevision: created.project.revision,
          ops: [{ op: "set-meta", title: "Modified Mid-Render" }],
        });
      },
    });
    const job = await mockScheduler.startJob(trusted, {
      slug: "stale-job-test",
      kind: "render",
      locales: ["zh-CN"],
      quality: "720p",
      audit: false,
    });
    const finished = await mockScheduler.waitForJob(job.jobId, 10_000);
    expect(finished.state).toBe("failed");
    expect(finished.error).toMatch(/过期任务拒绝发布/u);
    await mockScheduler.dispose();
  });
});
