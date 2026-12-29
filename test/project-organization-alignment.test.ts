// Project-First 跨端统一组织架构对齐端到端集成测试（覆盖 P0 同步硬隔离与只读/404 保护、P1 主画布 V2 生图写云对话与原子闭账本、P2 分级安全删项与 Scope/占用保护、P3 策划立项零画布副作用水合与接力）
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { encodeRgbaToPngBytes } from "@meowa/godot-exporters";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import { NetworkSettingsService } from "../src/daemon/infra/network-settings.js";
import { computePkceS256Challenge } from "../src/daemon/meowa-cloud/pkce-auth.js";
import { signElectronDeleteTicket } from "../src/daemon/workspace/project-lifecycle-service.js";
import type { CanonicalCanvasBoard } from "../src/shared/canvas-contract.js";
import type {
  ProjectDeleteCheckResponse,
  ProjectState,
} from "../src/shared/contracts.js";

const tempDirs: string[] = [];
const activeDaemons: MeowaDaemonApp[] = [];
const mockServers: FastifyInstance[] = [];

afterEach(async () => {
  for (const d of activeDaemons.splice(0)) {
    await d.close();
  }
  for (const s of mockServers.splice(0)) {
    await s.close();
  }
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function buildSamplePixelPng(): Promise<Buffer> {
  const w = 16;
  const h = 16;
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    rgba[i * 4] = 56;
    rgba[i * 4 + 1] = 189;
    rgba[i * 4 + 2] = 248;
    rgba[i * 4 + 3] = 255;
  }
  return Buffer.from(await encodeRgbaToPngBytes(rgba, w, h));
}

describe("Project-First 跨端统一组织架构对齐全链路验收 (P0 ~ P3)", () => {
  it("P0: 非 main 子画布强制清洗残留 cloudProjectId 且零云端写入；只读云项目零回写；同账号 404 转 unavailable 而切号仅暂停同步", async () => {
    const cloud = Fastify();
    mockServers.push(cloud);

    let currentAccount = { userId: 101, email: "alice@meowa.ai" };
    const deletedCloudIds = new Set<string>();
    const putCanvasCalls: string[] = [];
    const patchElementCalls: string[] = [];

    cloud.get("/api/v2/account/me", async () => ({
      user_id: currentAccount.userId,
      email: currentAccount.email,
    }));
    cloud.get("/api/v2/account/credits", async () => ({
      credits: 500,
      trial_credits: 0,
      total_credits: 500,
      user_id: currentAccount.userId,
      email: currentAccount.email,
    }));

    cloud.get("/api/projects/sync-manifest", async () => ({
      items: [
        {
          id: "proj_owner_01",
          title: "Owner Adventure",
          canvasRevision: 2,
          lastModified: 1700000002000,
          previewKind: "image",
          hasGameDesignerThread: false,
          readOnly: false,
          accessRole: "owner",
          projectTitleSource: "manual",
          pinnedAt: 1700000001000,
          coverRenderingMode: "pixelated",
        },
        {
          id: "proj_viewer_ro",
          title: "Shared ReadOnly World",
          canvasRevision: 4,
          lastModified: 1700000003000,
          previewKind: "image",
          hasGameDesignerThread: false,
          readOnly: true,
          accessRole: "viewer",
        },
      ].filter((p) => !deletedCloudIds.has(p.id) && currentAccount.userId === 101),
      total: 2,
    }));

    cloud.get<{ Params: { id: string } }>("/api/projects/:id", async (req, reply) => {
      if (currentAccount.userId !== 101 || deletedCloudIds.has(req.params.id)) {
        return reply.code(404).send({ error_code: "project_not_found", detail: "Not found" });
      }
      const isRo = req.params.id === "proj_viewer_ro";
      return {
        id: req.params.id,
        title: isRo ? "Shared ReadOnly World" : "Owner Adventure",
        readOnly: isRo,
        accessRole: isRo ? "viewer" : "owner",
        projectTitleSource: "manual",
      };
    });

    cloud.get<{ Params: { id: string } }>("/api/projects/:id/canvas", async (req, reply) => {
      if (currentAccount.userId !== 101 || deletedCloudIds.has(req.params.id)) {
        return reply.code(404).send({ error_code: "project_not_found", detail: "Not found" });
      }
      const isRo = req.params.id === "proj_viewer_ro";
      return {
        projectId: req.params.id,
        revision: 2,
        readOnly: isRo,
        accessRole: isRo ? "viewer" : "owner",
        data: { canvasElements: [] },
      };
    });

    cloud.put<{ Params: { id: string } }>("/api/projects/:id/canvas", async (req, reply) => {
      if (currentAccount.userId !== 101 || deletedCloudIds.has(req.params.id)) {
        return reply.code(404).send({ error_code: "project_not_found", detail: "Not found" });
      }
      putCanvasCalls.push(req.params.id);
      return {
        projectId: req.params.id,
        revision: 3,
        lastModified: Date.now(),
        data: null,
        dataOmitted: true,
      };
    });

    cloud.patch<{ Params: { id: string } }>(
      "/api/projects/:id/canvas/elements",
      async (req) => {
        patchElementCalls.push(req.params.id);
        return { projectId: req.params.id, revision: 3, data: { canvasElements: [] } };
      },
    );

    const cloudOrigin = await cloud.listen({ host: "127.0.0.1", port: 0 });
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-align-p0-"));
    tempDirs.push(dataDir);

    const token = "meowa-p0-test-daemon-token-123456";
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

    const authRes = await fetch(`${daemonUrl}/cloud/auth/api-key`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        apiKey: "ma_live_alice_token_0001",
        cloudBaseUrl: cloudOrigin,
        accountEmail: "alice@meowa.ai",
      }),
    });
    expect(authRes.status).toBe(200);
    const authJson = (await authRes.json()) as { userId?: number };
    expect(authJson.userId).toBe(101);

    // 1. 打开 owner 云项目并测试非 main 子画布污染清洗与零云端回写
    const openOwnerRes = await fetch(`${daemonUrl}/cloud/projects/proj_owner_01/open-workspace`, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    expect(openOwnerRes.status).toBe(200);
    const { project: ownerProj } = (await openOwnerRes.json()) as { project: ProjectState };
    expect(ownerProj.cloudBinding?.accountId).toBe("uid:101");

    // 故意向非 main 子画布传入伪造的 cloudProjectId/cloudRevision，验证保存后被清洗且绝不触发云端 PUT
    const putSubRes = await fetch(
      `${daemonUrl}/projects/${ownerProj.id}/canvas/boards/sub_draft`,
      {
        method: "PUT",
        headers,
        body: JSON.stringify({
          board: {
            format: "meowa-canonical-canvas",
            schemaVersion: 1,
            id: "sub_draft",
            title: "Local Draft",
            revision: 1,
            cloudProjectId: "proj_owner_01",
            cloudRevision: 99,
            cloudSyncState: "dirty",
            elements: [],
          },
        }),
      },
    );
    expect(putSubRes.status).toBe(200);
    const savedSub = ((await putSubRes.json()) as { board: CanonicalCanvasBoard }).board;
    expect(savedSub.cloudProjectId).toBeUndefined();
    expect(savedSub.cloudRevision).toBeUndefined();
    expect(savedSub.cloudSyncState).toBe("local-only");
    await new Promise((r) => setTimeout(r, 950));
    expect(putCanvasCalls).toEqual([]);

    // 2. 打开只读协作者项目并在 main 画布编辑：本地可存盘，但对云端必须保持 0 次 PUT/PATCH
    const openRoRes = await fetch(`${daemonUrl}/cloud/projects/proj_viewer_ro/open-workspace`, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    expect(openRoRes.status).toBe(200);
    const { project: roProj, board: roBoard } = (await openRoRes.json()) as {
      project: ProjectState;
      board: CanonicalCanvasBoard;
    };

    const editRoRes = await fetch(`${daemonUrl}/projects/${roProj.id}/canvas/boards/main`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        board: {
          ...roBoard,
          elements: [
            {
              id: "doc_local_note",
              type: "document",
              title: "Local Note",
              x: 40,
              y: 40,
              width: 280,
              height: 180,
              document: { schemaVersion: 1 },
              workspaceBinding: { schemaVersion: 1, relativePath: "design/local.md" },
            },
          ],
        },
      }),
    });
    expect(editRoRes.status).toBe(200);
    await new Promise((r) => setTimeout(r, 950));
    expect(putCanvasCalls).toEqual([]);
    expect(patchElementCalls).toEqual([]);

    // 3. 切换到账号 B (uid:202)：绑定账号不匹配应自动置为 paused，绝不因 404 误标为 unavailable
    currentAccount = { userId: 202, email: "bob@meowa.ai" };
    await fetch(`${daemonUrl}/cloud/auth/api-key`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        apiKey: "ma_live_bob_token_0002",
        cloudBaseUrl: cloudOrigin,
        accountEmail: "bob@meowa.ai",
      }),
    });
    const listAfterSwitch = (await (
      await fetch(`${daemonUrl}/projects`, { headers })
    ).json()) as { projects: ProjectState[] };
    const ownerAfterSwitch = listAfterSwitch.projects.find((p) => p.id === ownerProj.id)!;
    expect(ownerAfterSwitch.cloudBinding?.syncState).toBe("paused");

    // 4. 切回原账号 A (uid:101)，模拟网页端已删除 proj_owner_01 返回 404 -> 应平滑转为 unavailable
    currentAccount = { userId: 101, email: "alice@meowa.ai" };
    deletedCloudIds.add("proj_owner_01");
    await fetch(`${daemonUrl}/cloud/auth/api-key`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        apiKey: "ma_live_alice_token_0001",
        cloudBaseUrl: cloudOrigin,
        accountEmail: "alice@meowa.ai",
      }),
    });
    await fetch(`${daemonUrl}/projects/${ownerProj.id}/canvas/boards/main/sync-cloud`, {
      method: "POST",
      headers,
      body: "{}",
    });
    const listAfter404 = (await (
      await fetch(`${daemonUrl}/projects`, { headers })
    ).json()) as { projects: ProjectState[] };
    const ownerAfter404 = listAfter404.projects.find((p) => p.id === ownerProj.id)!;
    expect(ownerAfter404.cloudBinding?.syncState).toBe("unavailable");

    // 5. 用户显式选择「转为纯本地项目」恢复
    const recoverRes = await fetch(
      `${daemonUrl}/projects/${ownerProj.id}/cloud-binding/recover`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ action: "convert-to-local" }),
      },
    );
    expect(recoverRes.status).toBe(200);
    const recoveredProj = ((await recoverRes.json()) as { project: ProjectState }).project;
    expect(recoveredProj.cloudBinding).toBeUndefined();
    expect(recoveredProj.boundCloudProjectId).toBeUndefined();
  });

  it("P1: main 主画布发起 V2 生图幂等写入 role=user 云端对话、不二次上传资产、直接调 outputs/materialize 原子闭账本；子画布生图严格保持本地隔离", async () => {
    const pixelPng = await buildSamplePixelPng();
    const cloud = Fastify();
    mockServers.push(cloud);

    const postedMessages: Array<Record<string, unknown>> = [];
    const submittedV2Jobs: Array<{
      body: Record<string, unknown>;
      reqMsgHeader?: string;
      idempotencyKey?: string;
    }> = [];
    const materializeCalls: Array<Record<string, unknown>> = [];
    let projectAssetsUploadCount = 0;
    let serverCanvasElements: Array<Record<string, unknown>> = [];

    cloud.get("/api/v2/account/me", async () => ({ user_id: 77, email: "artist@meowa.ai" }));
    cloud.get("/api/v2/account/credits", async () => ({
      credits: 900,
      trial_credits: 0,
      total_credits: 900,
      user_id: 77,
      email: "artist@meowa.ai",
    }));

    cloud.post<{ Body: { title?: string } }>("/api/projects", async (req, reply) =>
      reply.code(201).send({
        id: "cloud_p1_art",
        title: req.body.title ?? "Untitled",
        canvasRevision: 1,
      }),
    );

    cloud.get("/api/projects/cloud_p1_art", async () => ({
      id: "cloud_p1_art",
      title: "P1 Art Project",
      readOnly: false,
      accessRole: "owner",
      activeThreadId: "thread_global_01",
    }));

    cloud.get("/api/projects/cloud_p1_art/canvas", async () => ({
      projectId: "cloud_p1_art",
      revision: 1,
      readOnly: false,
      accessRole: "owner",
      data: { canvasElements: serverCanvasElements },
    }));

    cloud.put("/api/projects/cloud_p1_art/canvas", async () => ({
      projectId: "cloud_p1_art",
      revision: 2,
      lastModified: Date.now(),
      data: null,
      dataOmitted: true,
    }));

    cloud.get("/api/projects/cloud_p1_art/threads", async () => ({
      items: [
        {
          id: "thread_global_01",
          projectId: "cloud_p1_art",
          title: "Main Thread",
          kind: "global",
          archived: false,
          lastMessageAt: Date.now(),
        },
      ],
    }));

    cloud.post<{ Body: Record<string, unknown> }>(
      "/api/projects/cloud_p1_art/threads/thread_global_01/messages",
      async (req, reply) => {
        // 验证客户端绝不伪造 role="model"，且绝不泄露宿主机本地路径
        expect(req.body.role).toBe("user");
        expect(JSON.stringify(req.body)).not.toContain("C:\\");
        expect(JSON.stringify(req.body)).not.toContain("/Users/");
        postedMessages.push(req.body);
        return reply.code(201).send({
          id: "msg_user_req_01",
          threadId: "thread_global_01",
          role: "user",
          status: "complete",
          serverSeq: 1,
          createdAt: Date.now(),
          parts: (req.body.parts as unknown[]) ?? [],
        });
      },
    );

    cloud.get("/api/projects/cloud_p1_art/threads/thread_global_01/messages", async () => ({
      items: [
        {
          id: "msg_user_req_01",
          threadId: "thread_global_01",
          role: "user",
          status: "complete",
          serverSeq: 1,
          createdAt: Date.now() - 1000,
          parts: [{ type: "text", text: "像素风蓝色史莱姆" }],
        },
        // 模拟服务端 TerminalMessageOutbox 自动写入的终态模型回复消息
        {
          id: "msg_model_outbox_01",
          threadId: "thread_global_01",
          role: "model",
          status: "complete",
          serverSeq: 2,
          createdAt: Date.now(),
          jobId: "job_v2_main_01",
          replyToMessageId: "msg_user_req_01",
          parts: [
            {
              type: "image",
              assetId: "asset_slime_01",
              jobId: "job_v2_main_01",
              jobOutputKey: "primary",
              mediaUrl: "/api/project-assets/asset_slime_01/download",
              thumbUrl: "/api/project-assets/asset_slime_01/thumbnail",
              renderingMode: "pixelated",
            },
          ],
        },
      ],
      nextAfterSeq: null,
    }));

    cloud.post<{ Body: Record<string, unknown> }>(
      "/api/v2/pixel/exact-size-generate",
      async (req, reply) => {
        // 复现真实 meowart-server 幂等校验：同时存在 Idempotency-Key 头与 client_operation_id 请求体时必须严格一致
        const idemHeader =
          typeof req.headers["idempotency-key"] === "string"
            ? req.headers["idempotency-key"].trim()
            : "";
        const bodyClientOpId =
          typeof req.body.client_operation_id === "string"
            ? req.body.client_operation_id.trim()
            : "";
        if (idemHeader && bodyClientOpId && idemHeader !== bodyClientOpId) {
          return reply.code(400).send({
            detail: "Idempotency-Key header conflicts with client_operation_id body field.",
          });
        }
        submittedV2Jobs.push({
          body: req.body,
          reqMsgHeader: req.headers["x-meowa-request-message-id"] as string | undefined,
          idempotencyKey: idemHeader || undefined,
        });
        const jobId = req.body.project_id ? "job_v2_main_01" : "job_v2_sub_local_02";
        return reply.code(202).send({
          job_id: jobId,
          status: "queued",
          outputs: [],
        });
      },
    );

    const jobPayload = (jobId: string) => ({
      job_id: jobId,
      status: "succeeded",
      outputs: [
        {
          output_key: "primary",
          role: "primary",
          media_type: "image",
          mime_type: "image/png",
          rendering_mode: "pixelated",
          asset_id: "asset_slime_01",
          download_path: "/api/project-assets/asset_slime_01/download",
        },
      ],
    });
    cloud.get<{ Params: { jobId: string } }>("/api/v2/jobs/:jobId/wait", async (req) =>
      jobPayload(req.params.jobId),
    );
    cloud.get<{ Params: { jobId: string } }>("/api/v2/jobs/:jobId", async (req) =>
      jobPayload(req.params.jobId),
    );

    let cloudOrigin = "";
    cloud.post("/api/v2/media/access", async () => ({
      delivery: "oss",
      url: `${cloudOrigin}/dl/asset_slime_01.png`,
      expires_at: Math.floor(Date.now() / 1000) + 300,
    }));
    cloud.get("/dl/asset_slime_01.png", async (_req, reply) =>
      reply.type("image/png").send(pixelPng),
    );

    cloud.post("/api/project-assets", async (_req, reply) => {
      projectAssetsUploadCount += 1;
      return reply.code(500).send({ error: "Should not re-upload V2 output via project-assets" });
    });

    // 模拟线上 outputs/materialize：原子锁画布与账本，追加节点并返回权威 element ID
    cloud.post<{ Body: Record<string, unknown> }>(
      "/api/projects/cloud_p1_art/canvas/outputs/materialize",
      async (req) => {
        materializeCalls.push(req.body);
        const authoritativeElement = {
          id: "srv_el_slime_auth_99",
          type: "image",
          name: "Slime Sprite",
          x: 160,
          y: 180,
          width: 64,
          height: 64,
          url: "/api/project-assets/asset_slime_01/download",
          thumbUrl: "/api/project-assets/asset_slime_01/thumbnail",
          assetId: "asset_slime_01",
          jobId: "job_v2_main_01",
          jobOutputKey: "primary",
          renderingMode: "pixelated",
        };
        serverCanvasElements = [authoritativeElement];
        return {
          materializedCount: 1,
          canvas: {
            projectId: "cloud_p1_art",
            revision: 3,
            data: { canvasElements: serverCanvasElements },
          },
        };
      },
    );

    cloudOrigin = await cloud.listen({ host: "127.0.0.1", port: 0 });
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-align-p1-"));
    tempDirs.push(dataDir);

    const token = "meowa-p1-test-daemon-token-123456";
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

    await fetch(`${daemonUrl}/cloud/auth/api-key`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        apiKey: "ma_live_artist_key",
        cloudBaseUrl: cloudOrigin,
        accountEmail: "artist@meowa.ai",
      }),
    });

    // 1. 新建本地空白项目：此时绝不应偷跑创建云端空壳项目（懒绑定策略）
    const createRes = await fetch(`${daemonUrl}/projects`, {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "Slime Quest", engineKind: "godot" }),
    });
    const { project } = (await createRes.json()) as { project: ProjectState };
    expect(project.cloudBinding).toBeUndefined();

    // 2. 在 main 主画布发起 V2 生图 -> 自动触发串行懒绑定 + 写 user 消息 + 提交带 project_id/thread_id 任务 + outputs/materialize 闭账本
    const mainGenRes = await fetch(
      `${daemonUrl}/projects/${project.id}/canvas/boards/main/v2-workflow`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          workflow: "pixel-exact-generate",
          promptText: "像素风蓝色史莱姆",
          payload: { prompt: "像素风蓝色史莱姆", width: 32, height: 32 },
          worldX: 160,
          worldY: 180,
        }),
      },
    );
    expect(mainGenRes.status).toBe(200);
    const mainGenJson = (await mainGenRes.json()) as {
      mode: string;
      operationId: string;
      board: CanonicalCanvasBoard;
    };
    expect(mainGenJson.mode).toBe("cloud-synced-main");
    expect(postedMessages.length).toBe(1);
    expect(submittedV2Jobs[0]?.body).toMatchObject({
      project_id: "cloud_p1_art",
      thread_id: "thread_global_01",
      source_message_id: "msg_user_req_01",
      client_operation_id: mainGenJson.operationId,
    });
    expect(submittedV2Jobs[0]?.idempotencyKey).toBe(mainGenJson.operationId);
    expect(submittedV2Jobs[0]?.reqMsgHeader).toBe("msg_user_req_01");
    // 铁律验证：绝不二次上传字节到 /api/project-assets，且直接收敛采用服务端 outputs/materialize 返回的权威元素 ID
    expect(projectAssetsUploadCount).toBe(0);
    expect(materializeCalls.length).toBe(1);
    expect(mainGenJson.board.elements.some((e) => e.id === "srv_el_slime_auth_99")).toBe(true);

    // 3. 双轨会话面板拉取只读「云画布记录」：包含 user 请求与服务端 Outbox model 回复，且自动命中本地 CAS SHA-256
    const recordsRes = await fetch(
      `${daemonUrl}/projects/${project.id}/cloud/creative-records`,
      { headers },
    );
    expect(recordsRes.status).toBe(200);
    const recordsJson = (await recordsRes.json()) as {
      messages: Array<{ role: string; parts: Array<{ localCasSha256?: string }> }>;
    };
    expect(recordsJson.messages.map((m) => m.role)).toEqual(["user", "model"]);
    expect(recordsJson.messages[1]?.parts[0]?.localCasSha256).toMatch(/^[a-f0-9]{64}$/u);

    // 4. 在非 main 本地子画布发起 V2 生图 -> 严格保持 local-only，不传 project_id，不追加云端对话消息，不调 materialize
    const subGenRes = await fetch(
      `${daemonUrl}/projects/${project.id}/canvas/boards/sub_experiment/v2-workflow`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          workflow: "pixel-exact-generate",
          promptText: "子画布草稿实验",
          payload: { prompt: "子画布草稿实验", width: 32, height: 32 },
        }),
      },
    );
    expect(subGenRes.status).toBe(200);
    const subGenJson = (await subGenRes.json()) as { mode: string };
    expect(subGenJson.mode).toBe("local-only-subboard");
    expect(postedMessages.length).toBe(1);
    expect(materializeCalls.length).toBe(1);
    expect(submittedV2Jobs[1]?.body.project_id).toBeUndefined();
  });

  it("P2: 重命名冲突保护、置顶排序、缺少 projects:delete 拦截、409 活跃运行保护、外部连接目录零物理删除、受管目录占用失败保留条目绝不 rm -rf 及 MCP 零删项暴露", async () => {
    const cloud = Fastify();
    mockServers.push(cloud);

    let grantedScopes = [
      "account:credits:read",
      "projects:read",
      "projects:sync",
      "v2:assets:write",
      "v2:jobs:run",
      "v2:media:read",
      "game-designer:run",
    ];
    let cloudActiveRunBlocking = false;
    let cloudTitle = "Web Renamed By User";
    const deletedCloudProjects: string[] = [];
    const recordedChallenges = new Map<string, string>();

    cloud.get<{
      Querystring: {
        redirect_uri: string;
        state: string;
        code_challenge: string;
      };
    }>("/api/auth/desktop/authorize", async (req, reply) => {
      recordedChallenges.set("code_p2", req.query.code_challenge);
      const cb = new URL(req.query.redirect_uri);
      cb.searchParams.set("code", "code_p2");
      cb.searchParams.set("state", req.query.state);
      return reply.redirect(cb.toString());
    });

    cloud.post<{ Body: { code: string; code_verifier: string } }>(
      "/api/auth/desktop/token",
      async (req) => {
        expect(computePkceS256Challenge(req.body.code_verifier)).toBe(
          recordedChallenges.get(req.body.code),
        );
        return {
          access_token: `ma_desk_token_${grantedScopes.length}`,
          key_prefix: "ma_desk_p2",
          user_id: 55,
          email: "owner@meowa.ai",
          scopes: grantedScopes,
        };
      },
    );

    cloud.get("/api/v2/account/me", async () => ({ user_id: 55, email: "owner@meowa.ai" }));
    cloud.get("/api/v2/account/credits", async () => ({
      credits: 100,
      trial_credits: 0,
      total_credits: 100,
      user_id: 55,
      email: "owner@meowa.ai",
    }));

    cloud.get("/api/projects/sync-manifest", async () => ({
      items: [
        {
          id: "cloud_p2_managed",
          title: cloudTitle,
          canvasRevision: 1,
          lastModified: Date.now(),
          previewKind: "empty",
          hasGameDesignerThread: false,
          readOnly: false,
          accessRole: "owner",
          projectTitleSource: "manual",
        },
      ],
      total: 1,
    }));

    cloud.get("/api/projects/cloud_p2_managed", async () => ({
      id: "cloud_p2_managed",
      title: cloudTitle,
      readOnly: false,
      accessRole: "owner",
      projectTitleSource: "manual",
    }));

    cloud.get("/api/projects/cloud_p2_managed/canvas", async () => ({
      projectId: "cloud_p2_managed",
      revision: 1,
      readOnly: false,
      accessRole: "owner",
      data: { canvasElements: [] },
    }));

    cloud.patch<{ Body: { title?: string; pinnedAt?: number | null } }>(
      "/api/projects/cloud_p2_managed",
      async (req) => {
        if (req.body.title) cloudTitle = req.body.title;
        return {
          id: "cloud_p2_managed",
          title: cloudTitle,
          pinnedAt: req.body.pinnedAt ?? null,
        };
      },
    );

    cloud.delete("/api/projects/cloud_p2_managed", async (_req, reply) => {
      if (cloudActiveRunBlocking) {
        return reply.code(409).send({
          error_code: "project_has_active_run",
          detail: { message: "Active run in progress", activeJobId: "job_running_99" },
        });
      }
      deletedCloudProjects.push("cloud_p2_managed");
      return { ok: true };
    });

    const cloudOrigin = await cloud.listen({ host: "127.0.0.1", port: 0 });
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-align-p2-"));
    const externalDir = await mkdtemp(path.join(os.tmpdir(), "meowa-external-game-"));
    tempDirs.push(dataDir, externalDir);
    await writeFile(path.join(externalDir, "project.godot"), "; external user project\n", "utf8");

    const ticketSecret = "electron-hmac-secret-test-998877";
    let simulateTrashBusy = false;
    const trashedDirs: string[] = [];

    const token = "meowa-p2-test-daemon-token-123456";
    const daemon = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: token,
      networkSettings: new NetworkSettingsService(dataDir, {
        environment: {},
        initialSystemProxy: "DIRECT",
        resolveSystemProxy: async () => "DIRECT",
      }),
      electronDeleteTicketSecret: ticketSecret,
      moveDirectoryToOsTrash: async (realDir) => {
        if (simulateTrashBusy) {
          throw new Error("EBUSY: resource busy or locked by Godot editor");
        }
        trashedDirs.push(realDir);
        await rm(realDir, { recursive: true, force: true });
      },
    });
    activeDaemons.push(daemon);
    const daemonUrl = await daemon.listen({ host: "127.0.0.1", port: 0 });
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    await fetch(`${daemonUrl}/cloud/base-url`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ cloudBaseUrl: cloudOrigin }),
    });

    // 先以旧版 7-scope PKCE 登录（不含 projects:delete）
    const pkce1 = (await (
      await fetch(`${daemonUrl}/cloud/auth/pkce/start`, {
        method: "POST",
        headers,
        body: "{}",
      })
    ).json()) as { authorizeUrl: string };
    await fetch(pkce1.authorizeUrl, { redirect: "follow" });

    // 打开受管云工作区 & 导入外部本地目录
    const openedRes = await fetch(
      `${daemonUrl}/cloud/projects/cloud_p2_managed/open-workspace`,
      { method: "POST", headers, body: "{}" },
    );
    const { project: managedProj } = (await openedRes.json()) as { project: ProjectState };

    const extCreateRes = await fetch(`${daemonUrl}/projects`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspacePath: externalDir, mustExist: true, name: "External Game" }),
    });
    const { project: extProj } = (await extCreateRes.json()) as { project: ProjectState };

    // 1. 验证重命名冲突保护：云端标题已在网页端被人工改为其他名字时返回 409 TITLE_CONFLICT_WITH_CLOUD
    cloudTitle = "Changed On Web While Offline";
    const conflictRename = await fetch(`${daemonUrl}/projects/${managedProj.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ name: "My Desktop Title" }),
    });
    expect(conflictRename.status).toBe(409);
    const conflictBody = (await conflictRename.json()) as { code?: string; remoteTitle?: string };
    expect(conflictBody.code).toBe("REMOTE_TITLE_CONFLICT");
    expect(conflictBody.remoteTitle).toBe("Changed On Web While Offline");

    // 显式 forceTitleOverwrite: true 成功后同步更新云端标题，并支持置顶排序
    const forceRename = await fetch(`${daemonUrl}/projects/${managedProj.id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({
        name: "My Desktop Title",
        forceTitleOverwrite: true,
        pinnedAt: 1700009999000,
      }),
    });
    expect(forceRename.status).toBe(200);
    expect(cloudTitle).toBe("My Desktop Title");

    const sortedProjects = ((await (
      await fetch(`${daemonUrl}/projects`, { headers })
    ).json()) as { projects: ProjectState[] }).projects;
    expect(sortedProjects[0]?.id).toBe(managedProj.id);

    // 2. 外部连接目录 (origin === "opened") 删除：即使请求传 moveLocalToTrash: true，也绝不进回收站、磁盘文件 100% 完好！
    const extCheck = (await (
      await fetch(`${daemonUrl}/projects/${extProj.id}/delete-check`, {
        method: "POST",
        headers,
        body: "{}",
      })
    ).json()) as ProjectDeleteCheckResponse;
    expect(extCheck.isManagedWorkspace).toBe(false);

    const extDelRes = await fetch(`${daemonUrl}/projects/${extProj.id}/delete`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        confirmationToken: extCheck.confirmationToken,
        electronTicket: signElectronDeleteTicket({
          secret: ticketSecret,
          projectId: extProj.id,
          deleteCloud: false,
          moveLocalToTrash: true,
        }),
        deleteCloud: false,
        moveLocalToTrash: true,
      }),
    });
    expect(extDelRes.status).toBe(200);
    expect(existsSync(path.join(externalDir, "project.godot"))).toBe(true);
    expect(trashedDirs.length).toBe(0);

    // 3. 缺少 projects:delete Scope 时尝试删云端项目 -> 403 DELETE_SCOPE_UPGRADE_REQUIRED，本地目录完好无损
    const checkNoScope = (await (
      await fetch(`${daemonUrl}/projects/${managedProj.id}/delete-check`, {
        method: "POST",
        headers,
        body: "{}",
      })
    ).json()) as ProjectDeleteCheckResponse;
    expect(checkNoScope.requiresDeleteScopeUpgrade).toBe(true);

    const delNoScopeRes = await fetch(`${daemonUrl}/projects/${managedProj.id}/delete`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        confirmationToken: checkNoScope.confirmationToken,
        electronTicket: signElectronDeleteTicket({
          secret: ticketSecret,
          projectId: managedProj.id,
          deleteCloud: true,
          moveLocalToTrash: true,
        }),
        deleteCloud: true,
        moveLocalToTrash: true,
      }),
    });
    expect(delNoScopeRes.status).toBe(403);
    expect(((await delNoScopeRes.json()) as { code?: string }).code).toBe(
      "DELETE_SCOPE_UPGRADE_REQUIRED",
    );
    expect(existsSync(managedProj.workspacePath)).toBe(true);

    // 4. PKCE 升级至包含第 8 个 Scope projects:delete 后：测试云端 409 活跃运行保护
    grantedScopes = [...grantedScopes, "projects:delete"];
    const pkce2 = (await (
      await fetch(`${daemonUrl}/cloud/auth/pkce/start`, {
        method: "POST",
        headers,
        body: "{}",
      })
    ).json()) as { authorizeUrl: string };
    await fetch(pkce2.authorizeUrl, { redirect: "follow" });

    cloudActiveRunBlocking = true;
    const checkActiveRun = (await (
      await fetch(`${daemonUrl}/projects/${managedProj.id}/delete-check`, {
        method: "POST",
        headers,
        body: "{}",
      })
    ).json()) as ProjectDeleteCheckResponse;
    expect(checkActiveRun.requiresDeleteScopeUpgrade).toBe(false);

    const del409Res = await fetch(`${daemonUrl}/projects/${managedProj.id}/delete`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        confirmationToken: checkActiveRun.confirmationToken,
        electronTicket: signElectronDeleteTicket({
          secret: ticketSecret,
          projectId: managedProj.id,
          deleteCloud: true,
          moveLocalToTrash: true,
        }),
        deleteCloud: true,
        moveLocalToTrash: true,
      }),
    });
    expect(del409Res.status).toBe(409);
    expect(((await del409Res.json()) as { code?: string }).code).toBe("CLOUD_ACTIVE_RUN");
    expect(existsSync(managedProj.workspacePath)).toBe(true);

    // 5. 测试 Windows 文件被外部占用移入回收站失败：必须返回 409 LOCAL_TRASH_BUSY、保留列表条目且绝不 rm -rf！
    cloudActiveRunBlocking = false;
    simulateTrashBusy = true;
    const checkBusy = (await (
      await fetch(`${daemonUrl}/projects/${managedProj.id}/delete-check`, {
        method: "POST",
        headers,
        body: "{}",
      })
    ).json()) as ProjectDeleteCheckResponse;

    const delBusyRes = await fetch(`${daemonUrl}/projects/${managedProj.id}/delete`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        confirmationToken: checkBusy.confirmationToken,
        electronTicket: signElectronDeleteTicket({
          secret: ticketSecret,
          projectId: managedProj.id,
          deleteCloud: false,
          moveLocalToTrash: true,
        }),
        deleteCloud: false,
        moveLocalToTrash: true,
      }),
    });
    expect(delBusyRes.status).toBe(409);
    expect(((await delBusyRes.json()) as { code?: string }).code).toBe("LOCAL_TRASH_BUSY");
    expect(existsSync(managedProj.workspacePath)).toBe(true);
    const stillListed = ((await (
      await fetch(`${daemonUrl}/projects`, { headers })
    ).json()) as { projects: ProjectState[] }).projects;
    expect(stillListed.some((p) => p.id === managedProj.id)).toBe(true);

    // 6. 释放占用并携带合法 Electron 票据删除云端 + 受管目录进回收站 -> 全链路安全收敛
    simulateTrashBusy = false;
    const checkFinal = (await (
      await fetch(`${daemonUrl}/projects/${managedProj.id}/delete-check`, {
        method: "POST",
        headers,
        body: "{}",
      })
    ).json()) as ProjectDeleteCheckResponse;

    const delFinalRes = await fetch(`${daemonUrl}/projects/${managedProj.id}/delete`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        confirmationToken: checkFinal.confirmationToken,
        electronTicket: signElectronDeleteTicket({
          secret: ticketSecret,
          projectId: managedProj.id,
          deleteCloud: true,
          moveLocalToTrash: true,
        }),
        deleteCloud: true,
        moveLocalToTrash: true,
      }),
    });
    expect(delFinalRes.status).toBe(200);
    expect(deletedCloudProjects).toEqual(["cloud_p2_managed"]);
    expect(trashedDirs.length).toBe(1);

    // 验证 MCP Hub 未向任何编程 Agent 暴露删项目工具
    const collected = await daemon.mcpHub.collectSessionStableTools({
      project: extProj,
      trusted: true,
      getDynamicMode: () => "default",
    });
    const toolNames = collected.tools.map((t) => t.name.toLowerCase());
    expect(toolNames.some((n) => n.includes("delete_project") || n.includes("remove_project"))).toBe(
      false,
    );
  });

  it("P3: 纯云端策划立项项目智能路由至 planner、零云画布副作用水合消息与接力网页端 active-run、冲突解决及显式 start-dev 挂载文档上主画布", async () => {
    const cloud = Fastify();
    mockServers.push(cloud);

    let putCanvasCalls = 0;
    let docContent = "# 核心循环\n\n深海潜水收集远古遗物。";
    let docRevision = 1;

    cloud.get("/api/v2/account/me", async () => ({ user_id: 33, email: "designer@meowa.ai" }));
    cloud.get("/api/v2/account/credits", async () => ({
      credits: 300,
      trial_credits: 0,
      total_credits: 300,
      user_id: 33,
      email: "designer@meowa.ai",
    }));

    cloud.get("/api/projects/sync-manifest", async () => ({
      items: [
        {
          id: "cloud_p3_planner",
          title: "Deep Sea Relic Kickoff",
          canvasRevision: 0,
          lastModified: Date.now(),
          previewKind: "game-designer",
          hasGameDesignerThread: true,
          readOnly: false,
          accessRole: "owner",
        },
      ],
      total: 1,
    }));

    cloud.get("/api/projects/cloud_p3_planner", async () => ({
      id: "cloud_p3_planner",
      title: "Deep Sea Relic Kickoff",
      readOnly: false,
      accessRole: "owner",
    }));

    cloud.get("/api/projects/cloud_p3_planner/canvas", async () => ({
      projectId: "cloud_p3_planner",
      revision: 0,
      readOnly: false,
      accessRole: "owner",
      data: { canvasElements: [] },
    }));

    cloud.put("/api/projects/cloud_p3_planner/canvas", async () => {
      putCanvasCalls += 1;
      return {
        projectId: "cloud_p3_planner",
        revision: 1,
        lastModified: Date.now(),
        data: null,
        dataOmitted: true,
      };
    });

    cloud.get("/api/projects/cloud_p3_planner/threads", async () => ({
      items: [
        {
          id: "gd_thread_web_01",
          projectId: "cloud_p3_planner",
          title: "深海遗物立项",
          kind: "game-designer",
          archived: false,
          lastMessageAt: Date.now(),
        },
      ],
    }));

    cloud.get("/api/projects/cloud_p3_planner/threads/gd_thread_web_01/messages", async () => ({
      items: [
        {
          id: "m_web_1",
          threadId: "gd_thread_web_01",
          role: "user",
          status: "complete",
          serverSeq: 1,
          createdAt: 1700000001000,
          parts: [{ type: "text", text: "想做一个深海潜水肉鸽游戏" }],
        },
        {
          id: "m_web_2",
          threadId: "gd_thread_web_01",
          role: "model",
          status: "complete",
          serverSeq: 2,
          createdAt: 1700000002000,
          parts: [{ type: "text", text: "很好的题材！我已经整理了初版核心循环文档。" }],
        },
      ],
      nextAfterSeq: null,
    }));

    // 模拟网页端发起的仍在运行中的策划 Agent 任务（第 1 次拉事件处于 running，第 2 次 poll 完成终态）
    let activeRunEventsCallCount = 0;
    cloud.get("/api/v2/game-designer/active-run", async () => ({
      active: activeRunEventsCallCount < 2,
      job:
        activeRunEventsCallCount < 2
          ? {
              job_id: "job_web_gd_live_01",
              project_id: "cloud_p3_planner",
              thread_id: "gd_thread_web_01",
              status: "running",
            }
          : null,
    }));

    cloud.get<{ Querystring: { after_seq?: string } }>(
      "/api/v2/game-designer/runs/job_web_gd_live_01/events",
      async (req) => {
        activeRunEventsCallCount += 1;
        const afterSeq = Number(req.query.after_seq ?? 0);
        if (activeRunEventsCallCount === 1) {
          return {
            job: { job_id: "job_web_gd_live_01", status: "running", stage: "tool_call" },
            items: [
              {
                id: "evt_live_tool",
                seq: 1,
                kind: "tool_call",
                payload: { toolName: "apply_patch" },
                created_at: 1700000002500,
              },
            ].filter((e) => e.seq > afterSeq),
            total: 1,
            next_after_seq: 1,
          };
        }
        return {
          job: { job_id: "job_web_gd_live_01", status: "success", stage: "finish" },
          items: [
            {
              id: "evt_live_finish",
              seq: 2,
              kind: "assistant_message",
              payload: { text: "网页端运行接力完成：已补充氧气与水压系统设计。" },
              created_at: 1700000003000,
            },
          ].filter((e) => e.seq > afterSeq),
          total: 1,
          next_after_seq: 2,
        };
      },
    );

    cloud.get("/api/v2/game-designer/projects/cloud_p3_planner/docs", async () => ({
      project_id: "cloud_p3_planner",
      items: [
        {
          path: "00_concept/design.md",
          label: "核心循环",
          role: "design",
          order_key: "00",
          line_count: 3,
          revision: docRevision,
        },
      ],
      total: 1,
    }));

    cloud.get("/api/v2/game-designer/projects/cloud_p3_planner/docs/file", async () => ({
      path: "00_concept/design.md",
      label: "核心循环",
      role: "design",
      order_key: "00",
      line_count: 3,
      revision: docRevision,
      content: docContent,
    }));

    const cloudOrigin = await cloud.listen({ host: "127.0.0.1", port: 0 });
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-align-p3-"));
    tempDirs.push(dataDir);

    const token = "meowa-p3-test-daemon-token-123456";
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

    await fetch(`${daemonUrl}/cloud/auth/api-key`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        apiKey: "ma_live_designer_key",
        cloudBaseUrl: cloudOrigin,
        accountEmail: "designer@meowa.ai",
      }),
    });

    // 1. 打开纯策划云项目 -> open-route-hint 必须推荐 "planner"
    const openedRes = await fetch(
      `${daemonUrl}/cloud/projects/cloud_p3_planner/open-workspace`,
      { method: "POST", headers, body: "{}" },
    );
    const { project } = (await openedRes.json()) as { project: ProjectState };

    const hintRes = await fetch(`${daemonUrl}/projects/${project.id}/open-route-hint`, {
      headers,
    });
    expect(await hintRes.json()).toEqual({
      recommendedView: "planner",
      hasEngineFiles: false,
    });

    // 2. 水合策划历史并接力网页端 active-run：期间对云端画布 PUT 必须严格为 0 次（不污染空画布的 previewKind）！
    const hydrateRes = await fetch(
      `${daemonUrl}/projects/${project.id}/game-designer/hydrate`,
      { method: "POST", headers, body: "{}" },
    );
    expect(hydrateRes.status).toBe(200);
    const hydratedState = (await hydrateRes.json()) as {
      bound: boolean;
      running: boolean;
      messages: Array<{ role: string; text?: string }>;
      docs: Array<{ path: string }>;
    };
    expect(hydratedState.bound).toBe(true);
    expect(hydratedState.running).toBe(true);
    expect(hydratedState.messages.length).toBe(2);

    // 轮询完成网页端启动的 active-run
    const pollRes = await fetch(`${daemonUrl}/projects/${project.id}/game-designer/poll`, {
      method: "POST",
      headers,
      body: "{}",
    });
    const polledState = (await pollRes.json()) as {
      running: boolean;
      messages: Array<{ role: string; text?: string }>;
    };
    expect(polledState.running).toBe(false);
    expect(
      polledState.messages.some((m) => m.text?.includes("网页端运行接力完成")),
    ).toBe(true);
    await new Promise((r) => setTimeout(r, 900));
    expect(putCanvasCalls).toBe(0);

    // 3. 本地手改立项文档 + 云端更新产生冲突 -> resolve-conflict 采用云端版本恢复一致
    const localDocFile = path.join(
      project.workspacePath,
      "design/kickoff/00_concept/design.md",
    );
    await mkdir(path.dirname(localDocFile), { recursive: true });
    await writeFile(localDocFile, "# 本地手改冲突版本", "utf8");
    docRevision = 2;
    docContent = "# 核心循环 v2\n\n云端最新修订版。";

    const syncConflictState = (await (
      await fetch(`${daemonUrl}/projects/${project.id}/game-designer/sync-docs`, {
        method: "POST",
        headers,
        body: "{}",
      })
    ).json()) as { syncConflicts: string[] };
    expect(syncConflictState.syncConflicts).toContain("design/kickoff/00_concept/design.md");

    const resolvedState = (await (
      await fetch(`${daemonUrl}/projects/${project.id}/game-designer/resolve-conflict`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          path: "design/kickoff/00_concept/design.md",
          strategy: "adopt-cloud",
        }),
      })
    ).json()) as { syncConflicts: string[] };
    expect(resolvedState.syncConflicts).toEqual([]);
    expect(await readFile(localDocFile, "utf8")).toBe(docContent);

    // 4. 用户显式点击「基于此策划开发 Godot 游戏」：此时才将立项文档作为 document 卡片挂载上 main 主画布
    const startDevRes = await fetch(
      `${daemonUrl}/projects/${project.id}/game-designer/start-dev`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ engineKind: "godot" }),
      },
    );
    expect(startDevRes.status).toBe(200);
    const startDevJson = (await startDevRes.json()) as {
      project: ProjectState;
      board: CanonicalCanvasBoard;
    };
    expect(startDevJson.project.engineKind).toBe("godot");
    expect(startDevJson.project.preferredView).toBe("workbench");
    expect(
      startDevJson.board.elements.some(
        (el) =>
          el.type === "document" &&
          el.workspaceBinding.relativePath === "design/kickoff/00_concept/design.md",
      ),
    ).toBe(true);
  });
});
