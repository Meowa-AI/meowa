// M3 端到端集成测试：桌面端 RFC 8252 PKCE (S256) 授权、真实 /api/v2/* 异步管线（upload -> 202 -> wait -> media/access 签名下载）、
// SHA-256 防重传、恶意 Content-Type 毒化拦截以及本地免 Header 媒体代理 /cloud-media/:assetId
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import { inspectImageHeaderPureJs } from "../src/daemon/meowa-cloud/image-router.js";
import { computePkceS256Challenge, type MeowaCloudAuthManager } from "../src/daemon/meowa-cloud/pkce-auth.js";
import { MeowaCloudV2Client } from "../src/daemon/meowa-cloud/v2-client.js";

// 1x1 合法透明 PNG 字节
const TINY_VALID_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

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

describe("M3: RFC 8252 PKCE 授权与真实 /api/v2/* 异步资产物化全链路", () => {
  it("纯 JS 图像魔数解析器在零 sharp 依赖下准确解析 PNG 宽高", () => {
    const meta = inspectImageHeaderPureJs(TINY_VALID_PNG);
    expect(meta.mimeType).toBe("image/png");
    expect(meta.width).toBe(1);
    expect(meta.height).toBe(1);
  });

  it("跑通 PKCE S256 回调换取 ma_live_ 凭证 -> SHA-256 去重上传 -> /api/v2/pixel/pixelate 202 异步轮询 -> /media/access 签名下载落盘 -> /cloud-media 代理与 Content-Type 防毒化", async () => {
    // 1. 启动模拟真实 meowart-server 协议的本地云端仿真服务器
    let uploadCallCount = 0;
    let pollCount = 0;
    const recordedChallenges = new Map<string, string>();
    const cloud = Fastify();
    mockCloudServers.push(cloud);

    // 仅将 multipart/form-data 作为原始 Buffer 解析，保留 Fastify 默认的 application/json 对象解析器
    cloud.addContentTypeParser(
      "multipart/form-data",
      { parseAs: "buffer" },
      (_req, body, done) => {
        done(null, body);
      },
    );

    cloud.get<{
      Querystring: {
        redirect_uri: string;
        state: string;
        code_challenge: string;
        code_challenge_method: string;
      };
    }>("/api/auth/desktop/authorize", async (req, reply) => {
      expect(req.query.code_challenge_method).toBe("S256");
      recordedChallenges.set("auth_code_m3", req.query.code_challenge);
      const cb = new URL(req.query.redirect_uri);
      cb.searchParams.set("code", "auth_code_m3");
      cb.searchParams.set("state", req.query.state);
      return reply.redirect(cb.toString());
    });

    cloud.post<{
      Body: { code: string; code_verifier: string };
    }>("/api/auth/desktop/token", async (req, reply) => {
      const expectedChallenge = recordedChallenges.get(req.body.code);
      const actualChallenge = computePkceS256Challenge(req.body.code_verifier);
      expect(actualChallenge).toBe(expectedChallenge);
      return reply.send({
        access_token: "ma_live_desktop_scoped_token_999",
        key_prefix: "ma_live_desk",
        user_id: 42,
        email: "creator@meowa.ai",
        scopes: ["account:credits:read", "v2:assets:write", "v2:jobs:run", "v2:media:read"],
      });
    });

    cloud.get("/api/v2/account/credits", async (req, reply) => {
      // 仅发送标准 Authorization: Bearer，不再发送冗余 X-API-Key
      expect(req.headers.authorization).toBe("Bearer ma_live_desktop_scoped_token_999");
      expect(req.headers["x-api-key"]).toBeUndefined();
      // 验证优先读取 total_credits（含试用积分），确保新用户试用积分不误显为 0
      return reply.send({
        credits: 0,
        trial_credits: 1280,
        total_credits: 1280,
        email: "creator@meowa.ai",
        user_id: 42,
      });
    });

    // 对齐线上既有 POST /api/v2/assets（非画布本地输入文件落 ProjectFileAsset 返回 pfile_*）
    cloud.post("/api/v2/assets", async (_req, reply) => {
      uploadCallCount += 1;
      return reply.send({
        asset_id: "pfile_input_hero_01",
        mime_type: "image/png",
      });
    });

    cloud.post<{
      Body: Record<string, unknown>;
    }>("/api/v2/pixel/pixelate", async (req, reply) => {
      expect(req.headers["idempotency-key"]).toBeTruthy();
      expect(req.headers["x-api-key"]).toBeUndefined();
      if (req.body.poisonTest) {
        return reply.code(202).send({ job_id: "job_poison_json", status: "queued" });
      }
      // 严格校验 extra="forbid" 契约：仅传 source_asset_id，绝不携带历史多别名字段
      expect(req.body.source_asset_id).toBe("pfile_input_hero_01");
      expect(req.body).not.toHaveProperty("input_asset_id");
      expect(req.body).not.toHaveProperty("asset_id");
      expect(req.body).not.toHaveProperty("image_asset_id");
      return reply.code(202).send({ job_id: "job_pixel_001", status: "queued" });
    });

    cloud.get<{ Params: { jobId: string } }>("/api/v2/jobs/:jobId/wait", async (req, reply) => {
      if (req.params.jobId === "job_poison_json") {
        return reply.send({
          job_id: "job_poison_json",
          status: "success",
          outputs: [
            {
              output_key: "primary",
              role: "primary",
              media_type: "image",
              mime_type: "image/png",
              asset_id: "ast_poison_01",
              url: "/signed-dl/poison",
            },
          ],
        });
      }
      pollCount += 1;
      if (pollCount < 2) {
        return reply.send({
          job_id: "job_pixel_001",
          status: "running",
          progress: { label: "Pixelating", percent: 50 },
        });
      }
      return reply.send({
        job_id: "job_pixel_001",
        status: "success",
        progress: { label: "Done", percent: 100 },
        outputs: [
          {
            output_key: "primary",
            role: "primary",
            media_type: "image",
            mime_type: "image/png",
            rendering_mode: "pixelated",
            asset_id: "ast_output_pixel_01",
            url: "/api/project-assets/ast_output_pixel_01/download",
          },
        ],
      });
    });

    cloud.post<{ Body: { asset_id?: string; url?: string } }>("/api/v2/media/access", async (req, reply) => {
      if (req.body.asset_id === "ast_poison_01" || req.body.url?.includes("poison")) {
        return reply.send({ delivery: "oss", url: `${cloudOrigin}/signed-dl/poison` });
      }
      expect(req.body.url).toBe("/api/project-assets/ast_output_pixel_01/download");
      return reply.send({
        delivery: "oss",
        url: `${cloudOrigin}/signed-dl/ast_output_pixel_01?sig=ok`,
        expires_at: Math.floor(Date.now() / 1000) + 300,
      });
    });

    cloud.get("/signed-dl/ast_output_pixel_01", async (_req, reply) =>
      reply.type("image/png").send(TINY_VALID_PNG),
    );

    cloud.get("/signed-dl/poison", async (_req, reply) =>
      reply.type("application/json").send(Buffer.from('{"detail":"error"}')),
    );

    const cloudOrigin = await cloud.listen({ host: "127.0.0.1", port: 0 });

    // 2. 启动本地 Meowa 守护进程并指向仿真云地址
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-m3-data-"));
    const wsDir = await mkdtemp(path.join(os.tmpdir(), "meowa-m3-ws-"));
    tempDirs.push(dataDir, wsDir);

    const daemonToken = "meowa-m3-daemon-secret-token-9876543210";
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

    // 3. 发起 RFC 8252 PKCE 浏览器授权握手并跟随回环回调
    const pkceStartRes = await fetch(`${daemonUrl}/cloud/auth/pkce/start`, {
      method: "POST",
      headers,
      body: JSON.stringify({ deviceName: "TestRig" }),
    });
    expect(pkceStartRes.status).toBe(200);
    const { authorizeUrl } = (await pkceStartRes.json()) as { authorizeUrl: string };
    const browserCallbackRes = await fetch(authorizeUrl, { redirect: "follow" });
    expect(browserCallbackRes.status).toBe(200);

    // 校验加密持久化文件中不含明文 ma_live_ 字符串
    const sealedText = await readFile(
      path.join(dataDir, "meowa-cloud-account.sealed.json"),
      "utf8",
    );
    expect(sealedText).not.toContain("ma_live_desktop_scoped_token_999");

    const accountRes = await fetch(`${daemonUrl}/cloud/account`, { headers });
    const accountBody = (await accountRes.json()) as {
      connected: boolean;
      credits: number;
      email: string;
    };
    expect(accountBody.connected).toBe(true);
    expect(accountBody.credits).toBe(1280);
    expect(accountBody.email).toBe("creator@meowa.ai");

    // 4. 创建游戏工程并放入一张本地输入草图，跑通两次 V2 pixelate 验证 SHA-256 防重传与落盘物化
    const createProjRes = await fetch(`${daemonUrl}/projects`, {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "PixelHeroGame", workspacePath: wsDir, engineKind: "godot" }),
    });
    const { project } = (await createProjRes.json()) as { project: { id: string } };

    await writeFile(path.join(wsDir, "sketch.png"), TINY_VALID_PNG);

    const wfRes1 = await fetch(`${daemonUrl}/projects/${project.id}/cloud/v2-workflow`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workflow: "pixelate",
        localInputPath: "sketch.png",
        baseFilename: "hero_idle",
      }),
    });
    expect(wfRes1.status).toBe(200);
    const wfBody1 = (await wfRes1.json()) as {
      ok: boolean;
      files: Array<{
        workspaceRelativePath: string;
        renderingMode: string;
        cloudAssetId: string;
        sha256: string;
      }>;
    };
    expect(wfBody1.ok).toBe(true);
    expect(wfBody1.files[0]?.workspaceRelativePath).toBe("assets/sprites/hero_idle.png");
    expect(wfBody1.files[0]?.renderingMode).toBe("pixelated");
    expect(uploadCallCount).toBe(1);

    // 验证第二次传入相同 SHA-256 文件不会重复调用 /api/v2/assets/upload
    const wfRes2 = await fetch(`${daemonUrl}/projects/${project.id}/cloud/v2-workflow`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workflow: "pixelate",
        localInputPath: "sketch.png",
        baseFilename: "hero_walk",
      }),
    });
    expect(wfRes2.status).toBe(200);
    expect(uploadCallCount).toBe(1);

    const diskSprite = await readFile(path.join(wsDir, "assets/sprites/hero_idle.png"));
    expect(createHash("sha256").update(diskSprite).digest("hex")).toBe(wfBody1.files[0]?.sha256);

    // 5. 验证前端 <img> 免自定义 Header 的本地 /cloud-media/:assetId?token=... 展示代理
    const mediaProxyRes = await fetch(
      `${daemonUrl}/cloud-media/ast_output_pixel_01?token=${encodeURIComponent(daemonToken)}`,
    );
    expect(mediaProxyRes.status).toBe(200);
    expect(mediaProxyRes.headers.get("content-type")).toBe("image/png");

    // 6. 验证远端返回 application/json 时被 Content-Type 白名单硬拦截，绝不污染工程目录
    const poisonRes = await fetch(`${daemonUrl}/projects/${project.id}/cloud/v2-workflow`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        workflow: "pixelate",
        payload: { poisonTest: true },
        baseFilename: "poisoned",
      }),
    });
    expect(poisonRes.status).toBe(409);
  });

  it("submitWorkflowJob 自动确保 Idempotency-Key 请求头与 client_operation_id 请求体完全一致且不破坏 extra=forbid", async () => {
    const cloud = Fastify();
    mockCloudServers.push(cloud);

    const captured: Array<{
      readonly idempotencyKey?: string;
      readonly body: Record<string, unknown>;
    }> = [];

    cloud.post<{ Body: Record<string, unknown> }>(
      "/api/v2/pixel/template-generate",
      async (req, reply) => {
        const headerKey =
          typeof req.headers["idempotency-key"] === "string"
            ? req.headers["idempotency-key"].trim()
            : "";
        const bodyOpId =
          typeof req.body.client_operation_id === "string"
            ? req.body.client_operation_id.trim()
            : "";
        if (headerKey && bodyOpId && headerKey !== bodyOpId) {
          return reply.code(400).send({
            detail: "Idempotency-Key header conflicts with client_operation_id body field.",
          });
        }
        captured.push({ idempotencyKey: headerKey || undefined, body: req.body });
        return reply.code(202).send({ job_id: `job_tpl_${captured.length}`, status: "queued" });
      },
    );

    const cloudOrigin = await cloud.listen({ host: "127.0.0.1", port: 0 });
    const mockAuth = {
      getCloudBaseUrl: () => cloudOrigin,
      getAccessToken: () => "ma_live_test_idem_token",
    } as unknown as MeowaCloudAuthManager;
    const client = new MeowaCloudV2Client(mockAuth);

    // 1. 仅传请求体 client_operation_id、省略 idempotencyKey 时，请求头直接复用 client_operation_id
    await client.submitWorkflowJob("pixel-template", {
      template_id: "rpg_side_64px",
      prompt: "美女",
      client_operation_id: "cv2_inherit_001",
    });
    expect(captured[0]?.idempotencyKey).toBe("cv2_inherit_001");
    expect(captured[0]?.body.client_operation_id).toBe("cv2_inherit_001");

    // 2. 同时传入不一致的 idempotencyKey 与 client_operation_id 时，统一对齐为权威 idempotencyKey
    await client.submitWorkflowJob(
      "pixel-template",
      {
        template_id: "rpg_side_64px",
        prompt: "美女",
        client_operation_id: "cv2_stale_body_id",
      },
      "meowa-v2-auth-key-002",
    );
    expect(captured[1]?.idempotencyKey).toBe("meowa-v2-auth-key-002");
    expect(captured[1]?.body.client_operation_id).toBe("meowa-v2-auth-key-002");

    // 3. 请求体不含 client_operation_id 时，严禁额外注入该字段（兼容后端 extra="forbid"）
    await client.submitWorkflowJob(
      "pixel-template",
      {
        template_id: "rpg_side_64px",
        prompt: "美女",
      },
      "meowa-v2-no-body-op-003",
    );
    expect(captured[2]?.idempotencyKey).toBe("meowa-v2-no-body-op-003");
    expect(captured[2]?.body).not.toHaveProperty("client_operation_id");
  });
});
