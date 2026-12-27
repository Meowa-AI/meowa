// Local-First 网页版与客户端数据打通、0ms 本地 CAS 资产库、零延迟图像/战斗特效算法与 Agent 跨项目取资产入游戏端到端测试
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  bakeLocalVfxFrames,
  computeOpaqueBoundsRgba,
  decodePngBytesToRgba,
  encodeMonoFloatToWavBytes,
  encodeRgbaToPngBytes,
  generateNormalMapRgba,
  pixelateLocalRgba,
  removeBackgroundLocalRgba,
  splitSpriteComponentsRgba,
} from "@meowa/godot-exporters";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import { computePkceS256Challenge } from "../src/daemon/meowa-cloud/pkce-auth.js";
import type { CanonicalCanvasBoard } from "../src/shared/canvas-contract.js";

const tempDirs: string[] = [];
const activeDaemons: MeowaDaemonApp[] = [];
const mockCloudServers: FastifyInstance[] = [];

afterEach(async () => {
  for (const d of activeDaemons.splice(0, activeDaemons.length)) {
    await d.close();
  }
  for (const s of mockCloudServers.splice(0, mockCloudServers.length)) {
    await s.close();
  }
  for (const dir of tempDirs.splice(0, tempDirs.length)) {
    await rm(dir, { recursive: true, force: true });
  }
});

/** 构造一张外围纯白底、中间深色轮廓包裹纯白眼睛的 16x16 测试精灵 PNG，验证泛洪抠图不误伤角色内部高光 */
async function buildWhiteBgCharacterWithWhiteEyesPng(): Promise<Buffer> {
  const w = 16;
  const h = 16;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      const insideBody = x >= 4 && x <= 11 && y >= 3 && y <= 12;
      const insideWhiteEye = (x === 6 || x === 9) && (y === 6 || y === 7);
      if (insideWhiteEye) {
        // 角色内部纯白眼睛（与外围白色背景 RGB 完全相同，测试 8-邻域边界泛洪保护！）
        rgba[o] = 255;
        rgba[o + 1] = 255;
        rgba[o + 2] = 255;
        rgba[o + 3] = 255;
      } else if (insideBody) {
        // 闭合深色装甲轮廓
        rgba[o] = 32;
        rgba[o + 1] = 44;
        rgba[o + 2] = 68;
        rgba[o + 3] = 255;
      } else {
        // 外围纯白底背景
        rgba[o] = 255;
        rgba[o + 1] = 255;
        rgba[o + 2] = 255;
        rgba[o + 3] = 255;
      }
    }
  }
  return Buffer.from(await encodeRgbaToPngBytes(rgba, w, h));
}

/** 构造一张 2 帧水平排列（32x16，每帧 16x16）的透明精灵表 PNG */
async function buildTwoFrameHorizontalSpritesheetPng(): Promise<Buffer> {
  const w = 32;
  const h = 16;
  const rgba = new Uint8Array(w * h * 4);
  // 第 0 帧：居中 8x8 蓝色方块；第 1 帧：居中 8x8 金色方块
  for (let y = 4; y < 12; y += 1) {
    for (let x = 4; x < 12; x += 1) {
      const o0 = (y * w + x) * 4;
      rgba[o0] = 56;
      rgba[o0 + 1] = 189;
      rgba[o0 + 2] = 248;
      rgba[o0 + 3] = 255;

      const o1 = (y * w + (x + 16)) * 4;
      rgba[o1] = 250;
      rgba[o1 + 1] = 204;
      rgba[o1 + 2] = 21;
      rgba[o1 + 3] = 255;
    }
  }
  return Buffer.from(await encodeRgbaToPngBytes(rgba, w, h));
}

describe("Local-First 纯 JS 零延迟图像与战斗特效引擎单元测试", () => {
  it("smart-flood 边界泛洪去背景精确剥离外部白底并 100% 保留角色内部纯白眼睛，同时支持自动拆件、像素化、法线贴图与战斗特效烘焙", async () => {
    const rawPng = await buildWhiteBgCharacterWithWhiteEyesPng();
    const decoded = await decodePngBytesToRgba(rawPng);

    // 1. 智能边界泛洪抠图
    const strippedRes = removeBackgroundLocalRgba(decoded.rgba, decoded.width, decoded.height, {
      mode: "auto-edge-flood",
      tolerance: 28,
      despillStrength: 0.65,
    });
    const stripped = strippedRes.rgba;
    expect(strippedRes.removedPixels).toBeGreaterThan(100);
    // 左上角外部白底必须彻底变透明
    expect(stripped[3]).toBe(0);
    // 角色内部 (6, 6) 纯白眼睛被闭合深色轮廓保护，Alpha 必须保持 255 且 RGB 仍为纯白
    const eyeOffset = (6 * decoded.width + 6) * 4;
    expect(stripped[eyeOffset]).toBe(255);
    expect(stripped[eyeOffset + 1]).toBe(255);
    expect(stripped[eyeOffset + 2]).toBe(255);
    expect(stripped[eyeOffset + 3]).toBe(255);

    // 2. 精确非透明碰撞包围盒计算
    const bounds = computeOpaqueBoundsRgba(stripped, decoded.width, decoded.height);
    expect(bounds.empty).toBe(false);
    expect(bounds.x).toBe(4);
    expect(bounds.y).toBe(3);
    expect(bounds.width).toBe(8);
    expect(bounds.height).toBe(10);

    // 3. 连通域多物件自动拆件（拿 2 帧透明精灵表测试拆出左右两个独立 8x8 组件）
    const sheetPng = await buildTwoFrameHorizontalSpritesheetPng();
    const sheetDecoded = await decodePngBytesToRgba(sheetPng);
    const components = splitSpriteComponentsRgba(
      sheetDecoded.rgba,
      sheetDecoded.width,
      sheetDecoded.height,
      { minPixelArea: 16, gapMergePx: 2 },
    );
    expect(components.length).toBe(2);
    expect(components[0]?.width).toBe(8);
    expect(components[1]?.width).toBe(8);

    // 4. 本地像素化 + PICO-8 调色板映射 & 2D 切线空间法线贴图生成
    const pixelated = pixelateLocalRgba(stripped, decoded.width, decoded.height, {
      targetWidth: 8,
      palette: "pico8",
    });
    expect(pixelated.width).toBe(8);
    expect(pixelated.height).toBe(8);

    const normalRgba = generateNormalMapRgba(stripped, decoded.width, decoded.height, 2.2);
    expect(normalRgba.byteLength).toBe(decoded.width * decoded.height * 4);

    // 5. 本地零延迟战斗特效序列帧烘焙（刀光 & 受击闪白 & 死亡溶解）
    for (const preset of ["sword-slash", "hit-flash", "dissolve"] as const) {
      const frames = bakeLocalVfxFrames(
        [{ width: decoded.width, height: decoded.height, durationMs: 75, rgba: stripped }],
        { preset, frameCount: 6, tintHex: "#38bdf8" },
      );
      expect(frames.length).toBe(6);
      expect(frames[0]!.width).toBeGreaterThanOrEqual(decoded.width);
    }
  });
});

describe("Local-First 网页版历史 Canvas 同步、0ms CAS 缓存、Write-Behind 增量回写与 Agent 跨项目取资产入游戏全链路", () => {
  it("跑通 PKCE 登录 -> 拉取网页 16 类节点项目 -> 0ms 本地 CAS 免重复下载 -> Write-Behind SHA-256 零字节去重回写 -> Agent 检视并编译精灵表/换装动作包/分层图/循环音频入 Godot 工程", async () => {
    const heroRunPng = await buildTwoFrameHorizontalSpritesheetPng();
    const charSpritePng = await buildWhiteBgCharacterWithWhiteEyesPng();
    const tinyWav = Buffer.from(
      encodeMonoFloatToWavBytes(new Float32Array([0, 0.25, -0.25, 0.1, -0.1, 0]), 22050),
    );

    const mediaCounters = {
      heroRunDownloads: 0,
      checkShaCalls: 0,
      uploadCalls: 0,
      putCanvasCalls: 0,
      patchDeleteCalls: 0,
    };
    let serverCanvasRevision = 3;
    let lastSavedServerElements: unknown[] = [];
    let lastSavedDesktopElements: unknown[] = [];
    const tombstonedElementIds = new Set<string>();

    const recordedChallenges = new Map<string, string>();
    const knownServerSha256 = new Map<string, { asset_id: string; url: string }>([
      [
        createHash("sha256").update(heroRunPng).digest("hex"),
        {
          asset_id: "media_hero_run",
          url: "/api/projects/proj_web_cyber_01/media/media_hero_run",
        },
      ],
      [
        createHash("sha256").update(charSpritePng).digest("hex"),
        {
          asset_id: "media_char_base",
          url: "/api/projects/proj_web_cyber_01/media/media_char_base",
        },
      ],
    ]);

    const cloud = Fastify();
    mockCloudServers.push(cloud);

    cloud.addContentTypeParser(
      "multipart/form-data",
      { parseAs: "buffer" },
      (_req, body, done) => {
        done(null, body);
      },
    );

    // 1. RFC 8252 PKCE 授权与令牌换取
    cloud.get<{
      Querystring: {
        redirect_uri: string;
        state: string;
        code_challenge: string;
        code_challenge_method: string;
      };
    }>("/api/auth/desktop/authorize", async (req, reply) => {
      expect(req.query.code_challenge_method).toBe("S256");
      recordedChallenges.set("code_sync_01", req.query.code_challenge);
      const cb = new URL(req.query.redirect_uri);
      cb.searchParams.set("code", "code_sync_01");
      cb.searchParams.set("state", req.query.state);
      return reply.redirect(cb.toString());
    });

    cloud.post<{ Body: { code: string; code_verifier: string } }>(
      "/api/auth/desktop/token",
      async (req, reply) => {
        const expected = recordedChallenges.get(req.body.code);
        expect(computePkceS256Challenge(req.body.code_verifier)).toBe(expected);
        return reply.send({
          access_token: "ma_live_local_first_sync_token_777",
          key_prefix: "ma_live_lfs7",
          user_id: 88,
          email: "studio@meowa.ai",
          scopes: [
            "account:credits:read",
            "projects:read",
            "v2:assets:write",
            "v2:jobs:run",
            "v2:media:read",
          ],
        });
      },
    );

    cloud.get("/api/v2/account/credits", async (_req, reply) =>
      reply.send({ credits: 3600, email: "studio@meowa.ai", user_id: 88 }),
    );

    // 2. 网页版增量同步清单 /api/projects/sync-manifest 与双接口真实画布数据
    const webCanvasElements = [
      {
        id: "grp_hero_pack",
        type: "group",
        x: 40,
        y: 40,
        width: 680,
        height: 420,
        name: "Cyber Hero Pack",
      },
      {
        id: "el_hero_run",
        type: "image",
        groupId: "grp_hero_pack",
        x: 80,
        y: 100,
        width: 240,
        height: 120,
        name: "Hero Run Strip",
        prompt: "cyberpunk ninja 2-frame run cycle pixel art",
        url: "/api/projects/proj_web_cyber_01/media/media_hero_run",
        naturalWidth: 32,
        naturalHeight: 16,
        renderingMode: "pixelated",
        frameGrid: {
          columns: 2,
          rows: 1,
          frameCount: 2,
          fps: 12,
        },
      },
      {
        id: "el_reskin_knight",
        type: "character-reskin-node",
        groupId: "grp_hero_pack",
        x: 360,
        y: 100,
        width: 260,
        height: 240,
        name: "Cyber Knight Actions",
        characterReskin: {
          characterName: "Cyber Knight",
          actions: {
            idle: {
              activeVersionIndex: 0,
              versions: [{ url: "/api/projects/proj_web_cyber_01/media/media_char_base" }],
            },
            slash: {
              activeVersionIndex: 0,
              versions: [{ url: "/api/projects/proj_web_cyber_01/media/media_hero_run" }],
            },
          },
        },
      },
      {
        id: "el_city_layers",
        type: "layered-image-node",
        x: 780,
        y: 100,
        width: 320,
        height: 180,
        name: "Neon City Parallax",
        layeredImage: {
          layers: [
            {
              id: "ly_sky",
              name: "Sky Backdrop",
              role: "background",
              visible: true,
              asset: { url: "/api/projects/proj_web_cyber_01/media/media_char_base" },
            },
            {
              id: "ly_towers",
              name: "Midground Towers",
              role: "midground",
              visible: true,
              asset: { url: "/api/projects/proj_web_cyber_01/media/media_hero_run" },
            },
            {
              id: "ly_hidden_draft",
              name: "Hidden Draft",
              role: "draft",
              visible: false,
              asset: { url: "/api/projects/proj_web_cyber_01/media/media_char_base" },
            },
          ],
        },
      },
      {
        id: "el_boss_bgm",
        type: "audio",
        x: 80,
        y: 320,
        width: 260,
        height: 110,
        name: "Cyber Boss BGM",
        url: "/api/projects/proj_web_cyber_01/files/pfile_bgm_01",
        mimeType: "audio/wav",
        durationSeconds: 48.5,
      },
    ];
    lastSavedServerElements = webCanvasElements;

    cloud.get("/api/projects/sync-manifest", async (_req, reply) =>
      reply.send({
        items: [
          {
            id: "proj_web_cyber_01",
            title: "Cyber Blade Web Canvas",
            coverThumbUrl: "/api/projects/proj_web_cyber_01/media/media_hero_run",
            canvasRevision: serverCanvasRevision,
            lastModified: 1766145600000,
          },
        ],
        total: 1,
      }),
    );

    cloud.get("/api/projects/proj_web_cyber_01", async (_req, reply) =>
      reply.send({
        id: "proj_web_cyber_01",
        name: "Cyber Blade Web Canvas",
        coverUrl: "/api/projects/proj_web_cyber_01/media/media_hero_run",
        updatedAt: "2026-12-19T12:00:00Z",
      }),
    );

    cloud.get("/api/projects/proj_web_cyber_01/canvas", async (_req, reply) =>
      reply.send({
        projectId: "proj_web_cyber_01",
        revision: serverCanvasRevision,
        data: {
          viewport: { panX: 0, panY: 0, zoom: 1 },
          canvasElements: lastSavedServerElements,
          ...(lastSavedDesktopElements.length > 0
            ? { desktopElements: lastSavedDesktopElements }
            : {}),
        },
      }),
    );

    cloud.patch<{
      Body: {
        operationId?: string;
        baseRevision?: number;
        deletedElementIds?: string[];
      };
    }>("/api/projects/proj_web_cyber_01/canvas/elements", async (req, reply) => {
      mediaCounters.patchDeleteCalls += 1;
      expect(typeof req.body.operationId).toBe("string");
      expect(req.body.operationId?.length).toBeGreaterThan(0);
      if (req.body.baseRevision !== serverCanvasRevision) {
        return reply.code(409).send({
          detail: { message: "Canvas revision conflict", expectedRevision: serverCanvasRevision },
          error_code: "canvas_revision_conflict",
          error_id: "err_patch_409",
        });
      }
      const deleted = new Set(req.body.deletedElementIds ?? []);
      expect(deleted.size).toBeGreaterThan(0);
      for (const id of deleted) tombstonedElementIds.add(id);
      lastSavedServerElements = lastSavedServerElements.filter(
        (el) => !deleted.has(String((el as { id?: string }).id ?? "")),
      );
      serverCanvasRevision += 1;
      return reply.send({
        projectId: "proj_web_cyber_01",
        revision: serverCanvasRevision,
        lastModified: Date.now(),
        data: {
          canvasElements: lastSavedServerElements,
          desktopElements: lastSavedDesktopElements,
          sessionMeta: {
            appliedCanvasMutationIds: [req.body.operationId],
            suppressedJobOutputKeys: [],
          },
        },
        dataOmitted: false,
      });
    });

    cloud.put<{
      Body: {
        baseRevision?: number;
        data?: { canvasElements?: unknown[]; desktopElements?: unknown[] };
      };
    }>("/api/projects/proj_web_cyber_01/canvas", async (req, reply) => {
      mediaCounters.putCanvasCalls += 1;
      if (
        req.body.baseRevision !== undefined &&
        req.body.baseRevision !== serverCanvasRevision
      ) {
        return reply.code(409).send({
          detail: { message: "Canvas revision conflict", expectedRevision: serverCanvasRevision },
          error_code: "canvas_revision_conflict",
          error_id: "err_put_409",
        });
      }
      // 忠实仿真线上 PUT /canvas 行为：未写墓碑而被省略的旧网页节点会被服务端合并插回（若客户端不走 PATCH 删节点则必复活）
      const incomingEls = req.body.data?.canvasElements ?? [];
      const incomingIds = new Set(
        incomingEls.map((el) => String((el as { id?: string }).id ?? "")),
      );
      const omittedKept = lastSavedServerElements.filter((el) => {
        const id = String((el as { id?: string }).id ?? "");
        return id && !incomingIds.has(id) && !tombstonedElementIds.has(id);
      });
      serverCanvasRevision += 1;
      lastSavedServerElements = [...incomingEls, ...omittedKept];
      lastSavedDesktopElements = req.body.data?.desktopElements ?? [];
      // 对齐线上 PUT /canvas 在无需服务端合并修正时返回 data: null, dataOmitted: true
      return reply.send({
        projectId: "proj_web_cyber_01",
        revision: serverCanvasRevision,
        lastModified: Date.now(),
        data: null,
        dataOmitted: true,
      });
    });

    // 3. 批量签名与单条签名下载路由（完全对齐线上 { source_url, url, delivery: "oss" } 格式）
    const resolveSignedForUrl = (rawUrl: string): string => {
      if (rawUrl.includes("media_hero_run")) return `${cloudOrigin}/dl/media_hero_run`;
      if (rawUrl.includes("media_char_base")) return `${cloudOrigin}/dl/media_char_base`;
      if (rawUrl.includes("pfile_bgm_01")) return `${cloudOrigin}/dl/pfile_bgm_01`;
      return `${cloudOrigin}/dl/media_char_base`;
    };

    cloud.post<{ Body: { items?: Array<{ url: string; prefer_original?: boolean }> } }>(
      "/api/v2/media/access/batch",
      async (req, reply) =>
        reply.send({
          items: (req.body.items ?? []).map((item) => ({
            source_url: item.url,
            delivery: "oss",
            url: resolveSignedForUrl(item.url),
            prefer_original: item.prefer_original !== false,
            expires_at: Math.floor(Date.now() / 1000) + 300,
          })),
        }),
    );

    cloud.post<{ Body: { url?: string; version?: number } }>(
      "/api/v2/media/access",
      async (req, reply) => {
        expect(req.body.version).toBe(2);
        return reply.send({
          delivery: "oss",
          url: resolveSignedForUrl(req.body.url ?? ""),
          expires_at: Math.floor(Date.now() / 1000) + 300,
        });
      },
    );

    cloud.get("/dl/media_hero_run", async (_req, reply) => {
      mediaCounters.heroRunDownloads += 1;
      return reply.type("image/png").send(heroRunPng);
    });
    cloud.get("/dl/media_char_base", async (_req, reply) =>
      reply.type("image/png").send(charSpritePng),
    );
    cloud.get("/dl/pfile_bgm_01", async (_req, reply) =>
      reply.type("audio/wav").send(tinyWav),
    );

    // 对齐 v3.0：画布资产秒传去重走 POST /api/project-assets/check-sha256，新资产上传复用 POST /api/project-assets
    cloud.post<{ Body: { items: Array<{ sha256: string }> } }>(
      "/api/project-assets/check-sha256",
      async (req, reply) => {
        mediaCounters.checkShaCalls += 1;
        const matches: Record<string, { asset_id: string; url: string }> = {};
        for (const item of req.body.items ?? []) {
          const hit = knownServerSha256.get(item.sha256.toLowerCase());
          if (hit) matches[item.sha256.toLowerCase()] = hit;
        }
        return reply.send({ matches });
      },
    );

    cloud.post("/api/project-assets", async (_req, reply) => {
      mediaCounters.uploadCalls += 1;
      // 对齐线上 201 Created camelCase ProjectAssetResponse
      return reply.code(201).send({
        assetId: "asset_0123456789abcdef0123456789abcdef",
        assetKind: "image",
        url: "/api/project-assets/asset_0123456789abcdef0123456789abcdef/download",
        thumbUrl: "/api/project-assets/asset_0123456789abcdef0123456789abcdef/thumbnail",
        mimeType: "image/png",
      });
    });

    const cloudOrigin = await cloud.listen({ host: "127.0.0.1", port: 0 });

    // 4. 启动本地 Meowa Daemon 并完成 PKCE 登录
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-lfs-data-"));
    const gameWsDir = await mkdtemp(path.join(os.tmpdir(), "meowa-lfs-game-"));
    tempDirs.push(dataDir, gameWsDir);

    const daemonToken = "meowa-lfs-daemon-secret-token-1234567890";
    const daemon = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: daemonToken,
    });
    activeDaemons.push(daemon);
    const daemonUrl = await daemon.listen({ host: "127.0.0.1", port: 0 });
    const headers = {
      Authorization: `Bearer ${daemonToken}`,
      "Content-Type": "application/json",
    };

    await fetch(`${daemonUrl}/cloud/base-url`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ cloudBaseUrl: cloudOrigin }),
    });

    const pkceRes = await fetch(`${daemonUrl}/cloud/auth/pkce/start`, {
      method: "POST",
      headers,
      body: JSON.stringify({ deviceName: "LocalFirstDesktop" }),
    });
    const { authorizeUrl } = (await pkceRes.json()) as { authorizeUrl: string };
    const cbRes = await fetch(authorizeUrl, { redirect: "follow" });
    expect(cbRes.status).toBe(200);

    // 5. 拉取网页版历史项目列表与跨项目聚合资产中心
    const listProjRes = await fetch(`${daemonUrl}/cloud/projects?refresh=1`, { headers });
    expect(listProjRes.status).toBe(200);
    const listProjBody = (await listProjRes.json()) as {
      projects: Array<{ id: string; title: string; canvasRevision: number }>;
    };
    expect(listProjBody.projects[0]?.id).toBe("proj_web_cyber_01");
    expect(listProjBody.projects[0]?.canvasRevision).toBe(3);

    const libRes = await fetch(`${daemonUrl}/cloud/asset-library`, { headers });
    expect(libRes.status).toBe(200);
    const libBody = (await libRes.json()) as {
      items: Array<{ elementId: string; category: string }>;
    };
    const categories = new Set(libBody.items.map((i) => i.category));
    expect(categories.has("animation")).toBe(true);
    expect(categories.has("character")).toBe(true);
    expect(categories.has("ui-map")).toBe(true);
    expect(categories.has("audio")).toBe(true);

    // 6. 将网页版历史 Canvas 一键作为本地工作区打开，并校验 CAS 0ms 直出不发生二次云端下载
    const openCloudWsRes = await fetch(
      `${daemonUrl}/cloud/projects/proj_web_cyber_01/open-workspace`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({}),
      },
    );
    expect(openCloudWsRes.status).toBe(200);
    const openedCloud = (await openCloudWsRes.json()) as {
      project: { id: string; boundCloudProjectId: string; workspacePath: string };
      board: CanonicalCanvasBoard;
    };
    expect(openedCloud.project.boundCloudProjectId).toBe("proj_web_cyber_01");
    expect(openedCloud.board.elements.length).toBe(5);

    // 强制拉取一次 heroRun 写入 CAS，随后连续多次通过 /cas-media/:sha256 读取，验证云端下载计数不再增长！
    const heroRunSha = createHash("sha256").update(heroRunPng).digest("hex");
    const firstMediaProxy = await fetch(
      `${daemonUrl}/cloud-media/${encodeURIComponent("/api/projects/proj_web_cyber_01/media/media_hero_run")}?token=${encodeURIComponent(daemonToken)}`,
    );
    expect(firstMediaProxy.status).toBe(200);
    const downloadsAfterFirst = mediaCounters.heroRunDownloads;
    expect(downloadsAfterFirst).toBe(1);

    for (let i = 0; i < 3; i += 1) {
      const casRes = await fetch(
        `${daemonUrl}/cas-media/${heroRunSha}?token=${encodeURIComponent(daemonToken)}`,
      );
      expect(casRes.status).toBe(200);
      expect(casRes.headers.get("content-type")).toBe("image/png");
      const bytes = Buffer.from(await casRes.arrayBuffer());
      expect(bytes.equals(heroRunPng)).toBe(true);
    }
    // 连续 3 次本地读取 + 再次通过 /cloud-media 访问同一 URL，云端下载次数恒为 1（0ms 本地直出）！
    await fetch(
      `${daemonUrl}/cloud-media/${encodeURIComponent("/api/projects/proj_web_cyber_01/media/media_hero_run")}?token=${encodeURIComponent(daemonToken)}`,
    );
    expect(mediaCounters.heroRunDownloads).toBe(1);

    // 7. 测试本地编辑画布后 Write-Behind 增量回写（含 check-sha256 零字节秒传去重 + 桌面扩展节点隔离写入 desktopElements）
    const boardToEdit = openedCloud.board;
    const editedBoard: CanonicalCanvasBoard = {
      ...boardToEdit,
      elements: [
        ...boardToEdit.elements.map((el) =>
          el.id === "el_hero_run"
            ? {
                ...el,
                title: "Hero Run Strip (Desktop Tuned)",
                localCasSha256: heroRunSha,
              }
            : el,
        ),
        {
          id: "doc_gdd_local",
          type: "document",
          title: "Cyber Blade GDD",
          x: 60,
          y: 520,
          width: 280,
          height: 180,
          document: { schemaVersion: 1, readonlyPreviewExcerpt: "Core loop notes" },
          workspaceBinding: { schemaVersion: 1, relativePath: "design/gdd.md" },
        },
      ],
    };
    const saveBoardRes = await fetch(
      `${daemonUrl}/projects/${openedCloud.project.id}/canvas/boards/main`,
      {
        method: "PUT",
        headers,
        body: JSON.stringify({ board: editedBoard }),
      },
    );
    expect(saveBoardRes.status).toBe(200);

    // 显式触发同步推送以确定性断言回写完成与版本号推进至 4，且因 check-sha256 命中无需重复上传二进制；
    // 同时断言 document 节点严禁混入 data.canvasElements（防网页端裂图），必须正交落入 data.desktopElements！
    const pushSyncRes = await fetch(
      `${daemonUrl}/projects/${openedCloud.project.id}/canvas/boards/main/sync-cloud`,
      { method: "POST", headers, body: JSON.stringify({}) },
    );
    expect(pushSyncRes.status).toBe(200);
    const pushSyncBody = (await pushSyncRes.json()) as { board: CanonicalCanvasBoard };
    expect(pushSyncBody.board.cloudSyncState).toBe("synced");
    expect(pushSyncBody.board.cloudRevision).toBe(4);
    expect(mediaCounters.uploadCalls).toBe(0);
    expect(mediaCounters.putCanvasCalls).toBeGreaterThanOrEqual(1);
    expect(
      (lastSavedServerElements as Array<{ type?: string }>).some((e) => e.type === "document"),
    ).toBe(false);
    expect(
      (lastSavedDesktopElements as Array<{ id?: string; type?: string }>).some(
        (e) => e.id === "doc_gdd_local" && e.type === "document",
      ),
    ).toBe(true);

    // 8. 创建独立 Godot 4.6 游戏工程，测试 Agent 全套跨项目读资产/看图/编译入游戏与本地抠图特效 MCP 工具
    const rawGameProj = await daemon.projects.createOrOpenProject({
      name: "CyberBladeGodotGame",
      workspacePath: gameWsDir,
      engineKind: "godot",
    });
    const gameProj = await daemon.projects.grantWorkspaceTrust(rawGameProj.id);

    const { tools } = await daemon.mcpHub.collectSessionStableTools({
      project: gameProj,
      trusted: true,
      getDynamicMode: () => "default",
    });
    const findTool = (name: string) => {
      const found = tools.find((t) => t.name === name);
      expect(found, `Expected MCP tool "${name}" to be registered`).toBeDefined();
      return found!;
    };

    // 8.1 meowa_list_cloud_projects
    const listToolOut = (await findTool("meowa_list_cloud_projects").execute(
      "c1",
      { query: "Cyber" },
      undefined,
      undefined,
      undefined as never,
    )) as { details: { count: number } };
    expect(listToolOut.details.count).toBe(1);

    // 8.2 meowa_inspect_cloud_project
    const inspectOut = (await findTool("meowa_inspect_cloud_project").execute(
      "c2",
      { cloudProjectId: "proj_web_cyber_01" },
      undefined,
      undefined,
      undefined as never,
    )) as {
      details: {
        elements: Array<{
          elementId: string;
          groupTitle?: string;
          actionNames?: string[];
          layers?: unknown[];
        }>;
      };
    };
    const reskinSummary = inspectOut.details.elements.find(
      (e) => e.elementId === "el_reskin_knight",
    );
    expect(reskinSummary?.groupTitle).toBe("Cyber Hero Pack");
    expect(reskinSummary?.actionNames).toEqual(["idle", "slash"]);

    // 8.3 meowa_preview_cloud_asset（验证多模态 image 块与 opaqueBounds 输出，且依然命中本地 CAS 零下载）
    const previewOut = await findTool("meowa_preview_cloud_asset").execute(
      "c3",
      { cloudProjectId: "proj_web_cyber_01", elementId: "el_hero_run" },
      undefined,
      undefined,
      undefined as never,
    );
    expect(previewOut.content.some((b) => b.type === "image")).toBe(true);
    expect(mediaCounters.heroRunDownloads).toBe(1);

    // 8.4 meowa_import_cloud_assets_to_game（批量将 frameGrid 精灵表、换装多动作包、分层场景与循环 BGM 编译入 Godot 工程）
    const importOut = (await findTool("meowa_import_cloud_assets_to_game").execute(
      "c4",
      {
        items: [
          {
            cloudProjectId: "proj_web_cyber_01",
            elementId: "el_hero_run",
            baseFilename: "hero_run",
            targetSubdir: "assets/sprites/hero",
          },
          {
            cloudProjectId: "proj_web_cyber_01",
            elementId: "el_reskin_knight",
            baseFilename: "knight",
            targetSubdir: "assets/sprites/knight",
          },
          {
            cloudProjectId: "proj_web_cyber_01",
            elementId: "el_city_layers",
            baseFilename: "neon_city",
            targetSubdir: "assets/sprites/city_layers",
          },
          {
            cloudProjectId: "proj_web_cyber_01",
            elementId: "el_boss_bgm",
            baseFilename: "boss_theme",
            audioLoop: true,
          },
        ],
      },
      undefined,
      undefined,
      undefined as never,
    )) as {
      details: {
        ok: boolean;
        importedCount: number;
        assets: Array<{ elementId: string; writtenPaths: string[] }>;
      };
    };
    expect(importOut.details.ok).toBe(true);
    expect(importOut.details.importedCount).toBe(4);

    // 验证 Godot 4.6 原生 SpriteFrames .tres 动画资源已自动切帧落盘
    const tresText = await readFile(
      path.join(gameWsDir, "assets/sprites/hero/hero_run_frames.tres"),
      "utf8",
    );
    expect(tresText).toContain('type="SpriteFrames"');
    expect(tresText).toContain("AtlasTexture");

    // 验证换装节点 2 个动作槽位全部落盘
    await expect(
      stat(path.join(gameWsDir, "assets/sprites/knight/knight_idle.png")),
    ).resolves.toBeTruthy();
    await expect(
      stat(path.join(gameWsDir, "assets/sprites/knight/knight_slash.png")),
    ).resolves.toBeTruthy();

    // 验证分层图仅导出 2 个可见层（隐藏草稿层被自动跳过）
    const cityAssetEntry = importOut.details.assets.find((a) => a.elementId === "el_city_layers");
    expect(cityAssetEntry?.writtenPaths.length).toBe(2);

    // 验证 BGM 伴生 Godot .import 循环配置落盘（edit/loop_mode=1）
    const bgmImportText = await readFile(
      path.join(gameWsDir, "assets/audio/boss_theme.wav.import"),
      "utf8",
    );
    expect(bgmImportText).toContain("edit/loop_mode=1");

    // 8.5 测试本地零延迟 Agent 工具：去背景、连通域拆件、战斗刀光烘焙与法线贴图生成
    await writeFile(path.join(gameWsDir, "assets/sprites/raw_white_bg.png"), charSpritePng);

    const rmBgOut = (await findTool("meowa_local_remove_background").execute(
      "c5",
      {
        relativePath: "assets/sprites/raw_white_bg.png",
        outputRelativePath: "assets/sprites/clean_hero.png",
        mode: "auto-edge-flood",
      },
      undefined,
      undefined,
      undefined as never,
    )) as { details: { ok: boolean; opaqueBounds: { width: number; height: number } } };
    expect(rmBgOut.details.ok).toBe(true);
    expect(rmBgOut.details.opaqueBounds.width).toBe(8);

    const splitOut = (await findTool("meowa_local_split_sprite_components").execute(
      "c6",
      {
        relativePath: "assets/sprites/hero/hero_run.png",
        targetSubdir: "assets/sprites/hero_split",
      },
      undefined,
      undefined,
      undefined as never,
    )) as { details: { ok: boolean; componentCount: number } };
    expect(splitOut.details.ok).toBe(true);
    expect(splitOut.details.componentCount).toBe(2);

    const vfxOut = (await findTool("meowa_local_bake_combat_vfx").execute(
      "c7",
      {
        relativePath: "assets/sprites/clean_hero.png",
        effect: "sword-slash",
        tintHex: "#38bdf8",
        frameCount: 6,
      },
      undefined,
      undefined,
      undefined as never,
    )) as { details: { ok: boolean; frameCount: number; compiledResPaths: string[] } };
    expect(vfxOut.details.ok).toBe(true);
    expect(vfxOut.details.frameCount).toBe(6);
    expect(vfxOut.details.compiledResPaths.some((p) => p.endsWith("_frames.tres"))).toBe(true);

    // 9. 测试在桌面端删除一个网页节点（el_boss_bgm）与一个桌面扩展节点（doc_gdd_local），并模拟网页端并发推进版本触发 409：
    // 必须自动先调用 PATCH /canvas/elements（409 后自动拉最新 revision 重试写墓碑），再 PUT /canvas 清空 desktopElements，
    // 且再次拉取画布时 el_boss_bgm 与 doc_gdd_local 均绝不复活，网页并发新增节点亦完整保留！
    serverCanvasRevision += 1; // 模拟网页端并发新增节点，使服务端版本领先桌面缓存 1 个 revision (4 -> 5)
    lastSavedServerElements = [
      ...lastSavedServerElements,
      {
        id: "el_web_concurrent_note",
        type: "image",
        x: 900,
        y: 300,
        width: 128,
        height: 128,
        name: "Web Concurrent Sprite",
        url: "/api/projects/proj_web_cyber_01/media/media_char_base",
        naturalWidth: 16,
        naturalHeight: 16,
      },
    ];

    const boardAfterDeletes: CanonicalCanvasBoard = {
      ...pushSyncBody.board,
      elements: pushSyncBody.board.elements.filter(
        (e) => e.id !== "el_boss_bgm" && e.id !== "doc_gdd_local",
      ),
    };
    const saveDeleteRes = await fetch(
      `${daemonUrl}/projects/${openedCloud.project.id}/canvas/boards/main`,
      {
        method: "PUT",
        headers,
        body: JSON.stringify({ board: boardAfterDeletes }),
      },
    );
    expect(saveDeleteRes.status).toBe(200);

    const syncDeleteRes = await fetch(
      `${daemonUrl}/projects/${openedCloud.project.id}/canvas/boards/main/sync-cloud`,
      { method: "POST", headers, body: JSON.stringify({}) },
    );
    expect(syncDeleteRes.status).toBe(200);
    const syncDeleteBody = (await syncDeleteRes.json()) as { board: CanonicalCanvasBoard };
    // 首次 PATCH(baseRevision=4) 遇 409 后自动拉取 revision=5 重试 PATCH 成功(5->6)，再 PUT 成功(6->7)
    expect(mediaCounters.patchDeleteCalls).toBe(2);
    expect(tombstonedElementIds.has("el_boss_bgm")).toBe(true);
    expect(tombstonedElementIds.has("doc_gdd_local")).toBe(false);
    expect(syncDeleteBody.board.cloudRevision).toBe(7);
    expect(
      (lastSavedServerElements as Array<{ id?: string }>).some((e) => e.id === "el_boss_bgm"),
    ).toBe(false);
    expect(
      (lastSavedServerElements as Array<{ id?: string }>).some(
        (e) => e.id === "el_web_concurrent_note",
      ),
    ).toBe(true);
    expect(lastSavedDesktopElements).toEqual([]);

    // 验证从云端重新拉取后，被删的 el_boss_bgm 与 doc_gdd_local 均未复活，且网页并发新增节点完整保留
    const pullAfterDeleteRes = await fetch(
      `${daemonUrl}/projects/${openedCloud.project.id}/canvas/boards/main/pull-cloud`,
      { method: "POST", headers, body: JSON.stringify({}) },
    );
    expect(pullAfterDeleteRes.status).toBe(200);
    const pullAfterDeleteBody = (await pullAfterDeleteRes.json()) as {
      board: CanonicalCanvasBoard;
    };
    expect(pullAfterDeleteBody.board.elements.some((e) => e.id === "el_boss_bgm")).toBe(false);
    expect(pullAfterDeleteBody.board.elements.some((e) => e.id === "doc_gdd_local")).toBe(false);
    expect(
      pullAfterDeleteBody.board.elements.some((e) => e.id === "el_web_concurrent_note"),
    ).toBe(true);
  });
});
