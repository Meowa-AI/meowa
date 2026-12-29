// Windows Beta 上线前 P0 修复与桌面安全边界专项回归测试套件
// 覆盖：
// 1. index.html CSP 必须显式包含 frame-src 允许本机回环预览 iframe（防止 Web 游戏实时预览白屏）；
// 2. meowa-workbench-popout 严格锁定受控 Origin 与入口路径，拒绝任意 file:// 路径获取特权 preload；
// 3. 外部云端媒体下载 SSRF 防护（拦截 http://、127.0.0.1、169.254.169.254、RFC1918 私网）；
// 4. DesktopUpdateChecker 对 latest.yml 的版本比较与安全下载 URL 校验；
// 5. Outbox 确定性 4xx 拒绝（如 402 积分不足 / 401 失效）不误锁 outcome_unknown，允许充值/重登后重试；
// 6. Spine 第三方扩展节点导出强门禁（未安装 addons/godot-spine 拒绝输出 SpineSprite）；
// 7. 模板画布无悬空 node_hud_layout.tscn 引用；双语词典 zh-CN / en 严格 1:1 键对齐。

import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { isAllowedOriginHeader } from "../src/daemon/access.js";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import {
  normalizeWebCanvasToCanonical,
  projectCanonicalBoardToWebElements,
} from "../src/daemon/meowa-cloud/cloud-canvas-normalizer.js";
import {
  assertSafeExternalMediaUrl,
  resolveProjectMediaAssetKind,
} from "../src/daemon/meowa-cloud/v2-client.js";
import {
  handleStudioWindowOpen,
  MEOWA_WORKBENCH_POPOUT_WINDOW_NAME,
} from "../src/desktop/meowa-game-sign-in.js";
import {
  checkForDesktopUpdate,
  isNewerSemver,
  parseLatestYml,
} from "../src/desktop/update-checker.js";
import { enUS } from "../src/renderer/locales/en.js";
import { zhCN } from "../src/renderer/locales/zh-CN.js";
import { MEOWA_HELP_LINKS, resolveCommunitySupportUrl } from "../src/shared/brand.js";
import { DESKTOP_TOKEN_SCOPES } from "../src/shared/cloud-v2-contract.js";

const tempDirs: string[] = [];
const activeDaemons: MeowaDaemonApp[] = [];
const mockServers: FastifyInstance[] = [];

afterEach(async () => {
  for (const d of activeDaemons.splice(0, activeDaemons.length)) {
    await d.close();
  }
  for (const s of mockServers.splice(0, mockServers.length)) {
    await s.close();
  }
  for (const dir of tempDirs.splice(0, tempDirs.length)) {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

function collectLeafKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      keys.push(...collectLeafKeys(v as Record<string, unknown>, full));
    } else {
      keys.push(full);
    }
  }
  return keys.sort();
}

describe("Windows Beta 上线前 P0 阻断与安全红线回归门禁", () => {
  it("index.html CSP 显式放行本机回环预览 iframe 与官方公开静态预览 CDN，且应用图标资源已就位", async () => {
    const html = await readFile(path.resolve("index.html"), "utf8");
    expect(html).toMatch(/frame-src[^;]*http:\/\/127\.0\.0\.1:\*/u);
    expect(html).toMatch(/img-src[^;]*http:\/\/127\.0\.0\.1:\*/u);
    expect(html).toMatch(/img-src[^;]*https:\/\/media-cn\.meowjito\.com/u);
    expect(html).toMatch(/img-src[^;]*https:\/\/media\.meowa\.ai/u);
    // 禁止放宽为通配 https:，仅精确放行官方只读静态预览域名
    expect(html).not.toMatch(/img-src[^;]*\bhttps:(?!\/\/)/u);
    expect(existsSync(path.resolve("resources/icon.ico"))).toBe(true);
    expect(existsSync(path.resolve("resources/icon.png"))).toBe(true);
    expect(existsSync(path.resolve("resources/godot-addon/meowa_sdk/plugin.gd"))).toBe(true);
  });

  it("zh-CN 与 en 双语词典叶子键 100% 对称且无内部开发阶段文案残留", () => {
    const zhKeys = collectLeafKeys(zhCN as unknown as Record<string, unknown>);
    const enKeys = collectLeafKeys(enUS as unknown as Record<string, unknown>);
    expect(zhKeys).toEqual(enKeys);
    expect(zhCN.workbench.canvasReadyDesc).not.toContain("M4");
    expect(enUS.workbench.canvasReadyDesc).not.toContain("M4");
  });

  it("自定义协议源校验不再盲目放行 file:// 与 null Origin，popout 弹窗拒绝任意 file:// 路径", () => {
    const policy = {
      accessToken: "x".repeat(32),
      development: false,
      allowedOrigins: new Set(["meowa-app://studio"]),
    };
    expect(isAllowedOriginHeader("meowa-app://studio", policy)).toBe(true);
    expect(isAllowedOriginHeader("null", policy)).toBe(false);
    expect(isAllowedOriginHeader("file://", policy)).toBe(false);
    expect(isAllowedOriginHeader("https://evil.example", policy)).toBe(false);

    // 任意 file:// 路径企图冒充副屏弹窗必须被拒绝
    const denyFile = handleStudioWindowOpen({
      url: "file:///C:/Users/Public/evil.html?popoutProject=p1",
      frameName: MEOWA_WORKBENCH_POPOUT_WINDOW_NAME,
      preloadPath: "C:/app/preload.cjs",
      allowedStudioOrigin: "meowa-app://studio",
    });
    expect(denyFile.action).toBe("deny");

    // 仅精确匹配受控协议与入口路径的副屏弹窗允许打开
    const allowStudio = handleStudioWindowOpen({
      url: "meowa-app://studio/index.html?popoutProject=p1&tab=canvas",
      frameName: MEOWA_WORKBENCH_POPOUT_WINDOW_NAME,
      preloadPath: "C:/app/preload.cjs",
      allowedStudioOrigin: "meowa-app://studio",
    });
    expect(allowStudio.action).toBe("allow");
  });

  it("非同源外部媒体下载严格阻断回环与内网 SSRF 地址", () => {
    expect(() =>
      assertSafeExternalMediaUrl(new URL("https://cdn.meowa.ai/assets/hero.png")),
    ).not.toThrow();
    expect(() =>
      assertSafeExternalMediaUrl(new URL("http://cdn.meowa.ai/assets/hero.png")),
    ).toThrow();
    expect(() =>
      assertSafeExternalMediaUrl(new URL("https://127.0.0.1:8080/secret")),
    ).toThrow();
    expect(() =>
      assertSafeExternalMediaUrl(new URL("https://169.254.169.254/latest/meta-data/")),
    ).toThrow();
    expect(() =>
      assertSafeExternalMediaUrl(new URL("https://192.168.1.1/admin")),
    ).toThrow();
    expect(() =>
      assertSafeExternalMediaUrl(new URL("https://10.0.0.5/internal")),
    ).toThrow();
  });

  it("更新检查器准确解析 latest.yml 并仅对更高语义版本返回下载提示", async () => {
    expect(isNewerSemver("0.1.1", "0.1.0")).toBe(true);
    expect(isNewerSemver("0.2.0", "0.1.9")).toBe(true);
    expect(isNewerSemver("0.1.0", "0.1.0")).toBe(false);
    expect(isNewerSemver("0.0.9", "0.1.0")).toBe(false);

    const sampleYml = [
      "version: 0.2.0",
      "path: Meowa-Studio-Setup-0.2.0-x64.exe",
      "releaseDate: '2026-12-27T10:00:00.000Z'",
    ].join("\n");
    expect(parseLatestYml(sampleYml)).toEqual({
      version: "0.2.0",
      path: "Meowa-Studio-Setup-0.2.0-x64.exe",
      releaseDate: "2026-12-27T10:00:00.000Z",
    });

    const notice = await checkForDesktopUpdate({
      currentVersion: "0.1.0",
      feedBaseUrl: "https://downloads.meowa.ai/desktop/win",
      fetchImpl: (async () =>
        new Response(sampleYml, { status: 200 })) as unknown as typeof fetch,
    });
    expect(notice).toEqual({
      currentVersion: "0.1.0",
      latestVersion: "0.2.0",
      downloadUrl: "https://downloads.meowa.ai/desktop/win/Meowa-Studio-Setup-0.2.0-x64.exe",
      releaseDate: "2026-12-27T10:00:00.000Z",
    });
  });

  it("402 积分不足不永久锁死 Outbox（充值后重试可成功），且 Spine 未装 addons/godot-spine 时阻断专有节点导出", async () => {
    let creditsAvailable = false;
    let revokeCalled = false;
    const tinyPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    );

    const cloud = Fastify();
    mockServers.push(cloud);
    cloud.get("/api/v2/account/credits", async (_req, reply) =>
      reply.send({
        credits: 0,
        trial_credits: creditsAvailable ? 500 : 0,
        total_credits: creditsAvailable ? 500 : 0,
        email: "beta@meowa.ai",
        user_id: 7,
      }),
    );
    cloud.post("/api/auth/desktop/revoke", async (_req, reply) => {
      revokeCalled = true;
      return reply.send({ ok: true });
    });
    cloud.post("/api/v2/pixel/exact-size-generate", async (_req, reply) => {
      if (!creditsAvailable) {
        // 对齐线上真实扁平错误信封与 402 error_code
        return reply.code(402).send({
          error_code: "insufficient_credits",
          detail: "Not enough credits",
          error_id: "err_test_402",
        });
      }
      return reply.code(202).send({ job_id: "job_retry_ok", status: "queued" });
    });
    cloud.get("/api/v2/jobs/:jobId/wait", async (_req, reply) =>
      reply.send({
        job_id: "job_retry_ok",
        status: "success",
        progress: { label: "Done", percent: 100 },
        outputs: [
          {
            output_key: "primary",
            role: "primary",
            media_type: "image",
            mime_type: "image/png",
            rendering_mode: "pixelated",
            asset_id: "ast_retry_1",
            url: "/api/project-assets/ast_retry_1/download",
          },
        ],
      }),
    );
    cloud.post("/api/v2/media/access", async (_req, reply) =>
      reply.send({ delivery: "oss", url: `${cloudOrigin}/signed/retry_1` }),
    );
    cloud.get("/signed/retry_1", async (_req, reply) => reply.type("image/png").send(tinyPng));

    const cloudOrigin = await cloud.listen({ host: "127.0.0.1", port: 0 });
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-rel-data-"));
    tempDirs.push(dataDir);

    const daemon = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: "meowa-release-gate-secret-token-123456",
    });
    activeDaemons.push(daemon);

    await daemon.cloudAuth.connectManualApiKey("ma_live_test_key", cloudOrigin, "beta@meowa.ai");

    // 1. 模板创建的主画布默认应保持空白启动台（不含默认 GDD/数值表卡片与悬空 node_hud_layout）
    const tplCreated = await daemon.templates.createProjectFromTemplate("web-roguelike-deckbuilder", {
      projectName: "Clean Template Board",
    });
    const board = await daemon.canvasService.getBoard(tplCreated.project, "main", { readOnly: true });
    expect(board.elements).toEqual([]);
    expect(board.elements.some((e) => e.id === "node_hud_layout")).toBe(false);

    // 2. 首次 402 积分不足报错；充值后以完全相同参数重试不得被 OUTCOME_UNKNOWN 永久锁死
    await expect(
      daemon.materializer.runAndMaterializeV2Workflow({
        projectId: tplCreated.project.id,
        workspacePath: tplCreated.project.workspacePath,
        workflow: "pixel-exact-generate",
        payload: { prompt: "pixel cat hero", width: 64, height: 64 },
        baseFilename: "retry_hero",
      }),
    ).rejects.toThrow(/积分余额不足/u);

    creditsAvailable = true;
    const retryRes = await daemon.materializer.runAndMaterializeV2Workflow({
      projectId: tplCreated.project.id,
      workspacePath: tplCreated.project.workspacePath,
      workflow: "pixel-exact-generate",
      payload: { prompt: "pixel cat hero", width: 64, height: 64 },
      baseFilename: "retry_hero",
    });
    expect(retryRes.length).toBe(1);

    // 3. 未安装 addons/godot-spine 的工程尝试导出 Spine 第三方节点必须被阻断
    await expect(
      daemon.canvasService.saveSplitSourceAndCompile({
        project: tplCreated.project,
        assetId: "spine_guard_test",
        manifest: {
          format: "spine-split",
          schemaVersion: 1,
          targetRuntime: "godot-spine-extension",
          skeleton: {
            skeleton: { spine: "4.2.0", width: 64, height: 64 },
            bones: [{ name: "root" }],
            slots: [],
            skins: [],
            animations: {},
          },
          atlasText: "",
          textureFiles: [],
        },
      }),
    ).rejects.toThrow(/addons\/godot-spine/u);

    // 4. 核实退出清理流程不会抛出异常（PKCE 模式下才触发 revoke，api-key 模式仅本地清理）
    await daemon.cloudAuth.disconnect();
    expect(revokeCalled).toBe(false);
  });

  it("严格对齐 meowart-server v3.0 生产契约：Scope 含 game-designer:run 无 games:publish、desktopElements 隐私脱敏、general-image 无 width/height、failure 终态不死循环与零死链外链", async () => {
    // 1. 一期 Scope 移除未上线的 games:publish、补入 game-designer:run，POST /api/project-assets 严格限定 image/audio/video
    expect((DESKTOP_TOKEN_SCOPES as readonly string[]).includes("games:publish")).toBe(false);
    expect((DESKTOP_TOKEN_SCOPES as readonly string[]).includes("game-designer:run")).toBe(true);
    expect(resolveProjectMediaAssetKind("image/png")).toBe("image");
    expect(resolveProjectMediaAssetKind("audio/wav")).toBe("audio");
    expect(resolveProjectMediaAssetKind("video/mp4")).toBe("video");
    expect(resolveProjectMediaAssetKind("application/zip")).toBeUndefined();
    const allHelpUrls = [
      ...Object.values(MEOWA_HELP_LINKS),
      resolveCommunitySupportUrl("zh-CN"),
      resolveCommunitySupportUrl("en"),
    ];
    for (const url of allHelpUrls) {
      expect(url).not.toMatch(/\/(feedback|changelog|community|download)$/u);
    }

    // 2. 桌面扩展节点严格隔离进 desktopElements，剥离私密 GDD 摘要并阻断 Windows 绝对路径外泄，且图片回退路径带 /download
    const normalized = normalizeWebCanvasToCanonical({
      cloudProjectId: "p_v2_test",
      title: "V2 Contract Board",
      cloudRevision: 2,
      rawElements: [
        {
          id: "img_1",
          type: "image",
          assetId: "asset_0123456789abcdef0123456789abcdef",
          x: 0,
          y: 0,
          width: 64,
          height: 64,
        },
      ],
      rawDesktopElements: [
        {
          id: "doc_1",
          type: "document",
          title: "GDD",
          x: 100,
          y: 0,
          width: 240,
          height: 160,
          document: {
            schemaVersion: 1,
            readonlyPreviewExcerpt: "SECRET UNPUBLISHED GAME PLOT",
            wordCount: 420,
          },
          workspaceBinding: {
            schemaVersion: 1,
            relativePath: "C:\\Users\\Alice\\secret-game\\gdd.md",
          },
        },
        {
          id: "doc_2",
          type: "document",
          title: "Safe GDD",
          x: 360,
          y: 0,
          width: 240,
          height: 160,
          document: { schemaVersion: 1, wordCount: 80 },
          workspaceBinding: { schemaVersion: 1, relativePath: "design/gdd.md" },
        },
      ],
    });
    expect(normalized.board.elements.map((e) => e.id)).toEqual(["img_1", "doc_1", "doc_2"]);
    expect(normalized.board.elements[0]?.cloudMediaUrl).toBe(
      "/api/project-assets/asset_0123456789abcdef0123456789abcdef/download",
    );

    const projected = projectCanonicalBoardToWebElements(normalized.board);
    expect(projected.webElements.map((e) => e.id)).toEqual(["img_1"]);
    expect(projected.desktopElements.map((e) => e.id)).toEqual(["doc_1", "doc_2"]);
    const doc1Out = projected.desktopElements[0] as Record<string, unknown>;
    const doc2Out = projected.desktopElements[1] as Record<string, unknown>;
    // 绝不外泄 GDD 摘要文本或宿主机绝对路径
    expect(JSON.stringify(doc1Out)).not.toContain("SECRET UNPUBLISHED");
    expect(JSON.stringify(doc1Out)).not.toContain("C:");
    expect(doc1Out.workspaceBinding).toBeUndefined();
    expect((doc2Out.workspaceBinding as { relativePath?: string })?.relativePath).toBe(
      "design/gdd.md",
    );

    // 3. 验证 general-image/generate 不传 width/height，且 status: "failure" 立即终止轮询而非死循环
    let capturedImageBody: Record<string, unknown> | null = null;
    const cloud = Fastify();
    mockServers.push(cloud);
    cloud.get("/api/v2/account/credits", async (_req, reply) =>
      reply.send({ credits: 100, trial_credits: 20, total_credits: 120 }),
    );
    cloud.post<{ Body: Record<string, unknown> }>(
      "/api/v2/general-image/generate",
      async (req, reply) => {
        capturedImageBody = req.body;
        return reply.code(202).send({ job_id: "job_fail_term", status: "queued" });
      },
    );
    cloud.get("/api/v2/jobs/job_fail_term/wait", async (_req, reply) =>
      reply.send({
        job_id: "job_fail_term",
        status: "failure",
        error_code: "generation_failed",
        error: "Upstream model timeout",
        outputs: [],
      }),
    );

    const cloudOrigin = await cloud.listen({ host: "127.0.0.1", port: 0 });
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-v2c-data-"));
    const wsDir = await mkdtemp(path.join(os.tmpdir(), "meowa-v2c-ws-"));
    tempDirs.push(dataDir, wsDir);

    const daemon = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: "meowa-v2-contract-test-token-12345678",
    });
    activeDaemons.push(daemon);
    await daemon.cloudAuth.connectManualApiKey("ma_live_v2_test", cloudOrigin, "v2@meowa.ai");

    await expect(
      daemon.imageRouter.generateBaseImage({
        projectId: "proj_v2",
        workspacePath: wsDir,
        prompt: "cozy pixel tavern",
        source: "meowa-cloud",
        size: "1536x1024",
      }),
    ).rejects.toThrow(/Upstream model timeout/u);

    expect(capturedImageBody).toEqual({
      prompt: "cozy pixel tavern",
      resolution: "1K",
      aspect_ratio: "3:2",
    });
  });
});
