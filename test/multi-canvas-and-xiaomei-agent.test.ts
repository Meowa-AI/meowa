// 单项目多画布（Game 1:N Project）与画布内嵌「小美 Agent（asset_creator）」全链路集成测试
// 覆盖：
// 1. 打开云项目自动拉取所属 Game 下全部兄弟画布，新建/改名/排序/独立 Write-Behind 同步/安全删除画布，并守护 P0 防撞保护红线；
// 2. 网页版同款拖拽/粘贴本地图音直上画布（import-media），小美 Agent 携带画布参考图对话、ask_user 选择题回复、
//    tool_result / finish 产出的像素图与音效自动入本地 CAS、落工作区磁盘并无重叠自动上画布与幂等去重。
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { encodeRgbaToPngBytes } from "@meowa/godot-exporters";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import { NetworkSettingsService } from "../src/daemon/infra/network-settings.js";
import type {
  CanvasAgentPollResponse,
  CanvasAgentState,
} from "../src/shared/canvas-agent-contract.js";
import type {
  CanonicalCanvasBoard,
  CanonicalCanvasElement,
} from "../src/shared/canvas-contract.js";
import type { ProjectState } from "../src/shared/contracts.js";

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

/** 生成测试用 32x32 像素精灵 PNG */
async function buildSamplePng(r: number, g: number, b: number): Promise<Buffer> {
  const w = 32;
  const h = 32;
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    rgba[i * 4] = r;
    rgba[i * 4 + 1] = g;
    rgba[i * 4 + 2] = b;
    rgba[i * 4 + 3] = 255;
  }
  return Buffer.from(await encodeRgbaToPngBytes(rgba, w, h));
}

/** 生成最小合法 WAV 头部 + 静音采样字节，用于测试音频下载、落盘与自动上画布 */
function buildSampleWav(): Buffer {
  const dataBytes = 64;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(8000, 24);
  buf.writeUInt32LE(8000, 28);
  buf.writeUInt16LE(1, 32);
  buf.writeUInt16LE(8, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);
  return buf;
}

describe("单项目多画布（Game 1:N Project）与画布内嵌小美 Agent 联调验收", () => {
  it("Game 多画布全生命周期：打开自动拉取兄弟画布 -> 新建/改名/排序/子画布独立同步/删除，同时守住 P0 伪造子画布清洗红线", async () => {
    const cloud = Fastify();
    mockServers.push(cloud);

    const gameCanvases: Array<{
      id: string;
      title: string;
      revision: number;
      elements: Record<string, unknown>[];
      lastModified: number;
    }> = [
      {
        id: "canvas_main_01",
        title: "主画布",
        revision: 2,
        elements: [],
        lastModified: 1700000001000,
      },
      {
        id: "canvas_ui_02",
        title: "UI 草图",
        revision: 1,
        elements: [],
        lastModified: 1700000002000,
      },
    ];

    const putCanvasTargets: string[] = [];
    const renamedCalls: Array<{ canvasId: string; title: string }> = [];
    const reorderCalls: string[][] = [];
    const v2DeletedCanvasIds: string[] = [];
    let createdSeq = 2;

    const buildGamePayload = () => ({
      id: "game_sky_01",
      title: "Sky Knight",
      projectTitleSource: "manual",
      accessRole: "owner",
      readOnly: false,
      canvases: gameCanvases.map((c) => ({
        id: c.id,
        title: c.title,
        lastModified: c.lastModified,
      })),
    });

    cloud.get("/api/v2/account/me", async () => ({
      user_id: 301,
      email: "creator@meowa.ai",
    }));
    cloud.get("/api/v2/account/credits", async () => ({
      credits: 1200,
      trial_credits: 0,
      total_credits: 1200,
      user_id: 301,
      email: "creator@meowa.ai",
    }));
    cloud.get("/api/projects/sync-manifest", async () => ({
      items: gameCanvases.map((c, idx) => ({
        id: c.id,
        title: "Sky Knight",
        gameId: "game_sky_01",
        canvasTitle: c.title,
        canvasSortOrder: idx,
        canvasRevision: c.revision,
        lastModified: c.lastModified,
        readOnly: false,
        accessRole: "owner",
      })),
      total: gameCanvases.length,
    }));

    cloud.get<{ Params: { canvasId: string } }>("/api/games/by-canvas/:canvasId", async (req, reply) => {
      if (!gameCanvases.some((c) => c.id === req.params.canvasId)) {
        return reply.code(404).send({ detail: "Not found" });
      }
      return buildGamePayload();
    });

    cloud.post<{ Params: { gameId: string }; Body: { title?: string } }>(
      "/api/games/:gameId/canvases",
      async (req) => {
        createdSeq += 1;
        const next = {
          id: `canvas_extra_0${createdSeq}`,
          title: req.body?.title?.trim() || `画布 ${createdSeq}`,
          revision: 1,
          elements: [],
          lastModified: Date.now(),
        };
        gameCanvases.push(next);
        return { id: next.id, title: next.title, lastModified: next.lastModified };
      },
    );

    cloud.patch<{ Params: { gameId: string; canvasId: string }; Body: { title: string } }>(
      "/api/games/:gameId/canvases/:canvasId",
      async (req, reply) => {
        const target = gameCanvases.find((c) => c.id === req.params.canvasId);
        if (!target) return reply.code(404).send({ detail: "Canvas not found" });
        target.title = req.body.title;
        target.lastModified = Date.now();
        renamedCalls.push({ canvasId: target.id, title: target.title });
        return buildGamePayload();
      },
    );

    cloud.put<{ Params: { gameId: string }; Body: { canvasIds: string[] } }>(
      "/api/games/:gameId/canvases/order",
      async (req) => {
        const order = req.body.canvasIds ?? [];
        reorderCalls.push([...order]);
        const byId = new Map(gameCanvases.map((c) => [c.id, c]));
        const nextList: typeof gameCanvases = [];
        for (const id of order) {
          const item = byId.get(id);
          if (item) {
            nextList.push(item);
            byId.delete(id);
          }
        }
        for (const rest of byId.values()) nextList.push(rest);
        gameCanvases.splice(0, gameCanvases.length, ...nextList);
        return buildGamePayload();
      },
    );

    cloud.delete<{ Params: { gameId: string; canvasId: string } }>(
      "/api/v2/games/:gameId/canvases/:canvasId",
      async (req) => {
        const idx = gameCanvases.findIndex((c) => c.id === req.params.canvasId);
        if (idx >= 0) gameCanvases.splice(idx, 1);
        v2DeletedCanvasIds.push(req.params.canvasId);
        return { ok: true };
      },
    );

    cloud.get<{ Params: { id: string } }>("/api/projects/:id", async (req, reply) => {
      const target = gameCanvases.find((c) => c.id === req.params.id);
      if (!target) return reply.code(404).send({ detail: "Not found" });
      return {
        id: target.id,
        title: "Sky Knight",
        canvasTitle: target.title,
        gameId: "game_sky_01",
        readOnly: false,
        accessRole: "owner",
        projectTitleSource: "manual",
      };
    });

    cloud.get<{ Params: { id: string } }>("/api/projects/:id/canvas", async (req, reply) => {
      const target = gameCanvases.find((c) => c.id === req.params.id);
      if (!target) return reply.code(404).send({ detail: "Not found" });
      return {
        projectId: target.id,
        revision: target.revision,
        readOnly: false,
        accessRole: "owner",
        data: { canvasElements: target.elements },
      };
    });

    cloud.put<{ Params: { id: string } }>("/api/projects/:id/canvas", async (req, reply) => {
      const target = gameCanvases.find((c) => c.id === req.params.id);
      if (!target) return reply.code(404).send({ detail: "Not found" });
      putCanvasTargets.push(target.id);
      target.revision += 1;
      return {
        projectId: target.id,
        revision: target.revision,
        lastModified: Date.now(),
        data: null,
        dataOmitted: true,
      };
    });

    const cloudOrigin = await cloud.listen({ host: "127.0.0.1", port: 0 });
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-multicanvas-"));
    tempDirs.push(dataDir);

    const token = "meowa-multicanvas-test-token-123456";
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

    // 登录云账号
    const authRes = await fetch(`${daemonUrl}/cloud/auth/api-key`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        apiKey: "ma_live_creator_01",
        cloudBaseUrl: cloudOrigin,
        accountEmail: "creator@meowa.ai",
      }),
    });
    expect(authRes.status).toBe(200);

    // 1. 打开云端主画布：应自动拉取所属 Game 下的兄弟画布 UI 草图
    const openRes = await fetch(`${daemonUrl}/cloud/projects/canvas_main_01/open-workspace`, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    expect(openRes.status).toBe(200);
    const { project } = (await openRes.json()) as { project: ProjectState };
    expect(project.cloudBinding?.cloudProjectId).toBe("canvas_main_01");
    expect(project.cloudBinding?.cloudGameId).toBe("game_sky_01");

    const boardsAfterOpen = (
      (await (await fetch(`${daemonUrl}/projects/${project.id}/canvas/boards`, { headers })).json()) as {
        boards: CanonicalCanvasBoard[];
      }
    ).boards;
    expect(boardsAfterOpen.map((b) => b.cloudProjectId)).toEqual([
      "canvas_main_01",
      "canvas_ui_02",
    ]);
    expect(boardsAfterOpen[1]?.title).toBe("UI 草图");
    expect(boardsAfterOpen[1]?.cloudGameId).toBe("game_sky_01");

    // 2. 新建第 3 块画布：自动调用云端 POST /api/games/game_sky_01/canvases 建立独立云画布绑定
    const createRes = await fetch(`${daemonUrl}/projects/${project.id}/canvas/boards`, {
      method: "POST",
      headers,
      body: JSON.stringify({ title: "Boss 动画" }),
    });
    expect(createRes.status).toBe(200);
    const { board: bossBoard } = (await createRes.json()) as { board: CanonicalCanvasBoard };
    expect(bossBoard.cloudGameId).toBe("game_sky_01");
    expect(bossBoard.cloudProjectId).toBe("canvas_extra_03");
    expect(bossBoard.title).toBe("Boss 动画");

    // 3. 重命名画布：同步 PATCH 到云端
    const renameRes = await fetch(
      `${daemonUrl}/projects/${project.id}/canvas/boards/${bossBoard.id}`,
      {
        method: "PATCH",
        headers,
        body: JSON.stringify({ title: "Boss 阶段二" }),
      },
    );
    expect(renameRes.status).toBe(200);
    expect(renamedCalls).toEqual([{ canvasId: "canvas_extra_03", title: "Boss 阶段二" }]);

    // 4. 拖拽调整画布标签顺序：同步 PUT order 到云端并持久化本地 sortOrder
    const uiBoardId = boardsAfterOpen[1]!.id;
    const reorderRes = await fetch(`${daemonUrl}/projects/${project.id}/canvas/boards-order`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ boardIds: ["main", bossBoard.id, uiBoardId] }),
    });
    expect(reorderRes.status).toBe(200);
    const reordered = ((await reorderRes.json()) as { boards: CanonicalCanvasBoard[] }).boards;
    expect(reordered.map((b) => b.id)).toEqual(["main", bossBoard.id, uiBoardId]);
    expect(reorderCalls).toEqual([["canvas_main_01", "canvas_extra_03", "canvas_ui_02"]]);

    // 5. 编辑第 3 块子画布：Write-Behind 仅回写 canvas_extra_03，绝不误写 canvas_main_01
    const editBossRes = await fetch(
      `${daemonUrl}/projects/${project.id}/canvas/boards/${bossBoard.id}`,
      {
        method: "PUT",
        headers,
        body: JSON.stringify({
          board: {
            ...bossBoard,
            title: "Boss 阶段二",
            elements: [
              {
                id: "doc_boss_note",
                type: "document",
                title: "Boss Note",
                x: 100,
                y: 80,
                width: 280,
                height: 180,
                document: { schemaVersion: 1 },
                workspaceBinding: { schemaVersion: 1, relativePath: "design/boss.md" },
              },
            ],
          },
        }),
      },
    );
    expect(editBossRes.status).toBe(200);
    // Write-Behind 默认防抖延迟为 1200ms，等待其静默触发云端 PUT
    await new Promise((r) => setTimeout(r, 1550));
    expect(putCanvasTargets).toContain("canvas_extra_03");
    expect(putCanvasTargets).not.toContain("canvas_main_01");

    // 6. P0 回归保护：无 cloudGameId 或试图冒充主画布 cloudProjectId 的非法子画布仍被强制清洗为 local-only
    const putTargetsBeforeSpoof = putCanvasTargets.length;
    const spoofRes = await fetch(`${daemonUrl}/projects/${project.id}/canvas/boards/spoof_sub`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        board: {
          format: "meowa-canonical-canvas",
          schemaVersion: 1,
          id: "spoof_sub",
          title: "Spoof",
          revision: 1,
          cloudGameId: "game_sky_01",
          cloudProjectId: "canvas_main_01",
          cloudRevision: 9,
          cloudSyncState: "dirty",
          elements: [],
        },
      }),
    });
    expect(spoofRes.status).toBe(200);
    const savedSpoof = ((await spoofRes.json()) as { board: CanonicalCanvasBoard }).board;
    expect(savedSpoof.cloudProjectId).toBeUndefined();
    expect(savedSpoof.cloudSyncState).toBe("local-only");
    await new Promise((r) => setTimeout(r, 1450));
    expect(putCanvasTargets.length).toBe(putTargetsBeforeSpoof);

    // 7. 清空并删除第 3 块画布：走 V2 空画布删除并从本地移除
    await fetch(`${daemonUrl}/projects/${project.id}/canvas/boards/${bossBoard.id}`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        board: {
          ...bossBoard,
          elements: [],
        },
      }),
    });
    const delRes = await fetch(
      `${daemonUrl}/projects/${project.id}/canvas/boards/${bossBoard.id}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    expect(delRes.status).toBe(200);
    expect(v2DeletedCanvasIds).toEqual(["canvas_extra_03"]);
    const boardsAfterDel = (
      (await (await fetch(`${daemonUrl}/projects/${project.id}/canvas/boards`, { headers })).json()) as {
        boards: CanonicalCanvasBoard[];
      }
    ).boards;
    expect(boardsAfterDel.some((b) => b.id === bossBoard.id)).toBe(false);
  });

  it("网页版同款体验：本地拖图上画布 + 小美 Agent 附参考图对话 -> ask_user 选择确认 -> 像素图/音效自动入 CAS、落工作区、无重叠上画布且重轮询幂等去重", async () => {
    const cloud = Fastify();
    mockServers.push(cloud);
    // 兼容 POST /api/project-assets 的 multipart/form-data 参考图上传
    cloud.addContentTypeParser("multipart/form-data", (_req, payload, done) => {
      const chunks: Buffer[] = [];
      payload.on("data", (chunk: Buffer) => chunks.push(chunk));
      payload.on("end", () => done(null, Buffer.concat(chunks)));
      payload.on("error", (err) => done(err));
    });

    const refPng = await buildSamplePng(240, 120, 80);
    const outPixelPng = await buildSamplePng(80, 220, 140);
    const outSfxWav = buildSampleWav();

    const receivedAgentPayloads: Array<Record<string, unknown>> = [];
    let uploadedRefAssetCount = 0;

    cloud.get("/api/v2/account/me", async () => ({
      user_id: 401,
      email: "artist@meowa.ai",
    }));
    cloud.get("/api/v2/account/credits", async () => ({
      credits: 800,
      trial_credits: 0,
      total_credits: 800,
      user_id: 401,
      email: "artist@meowa.ai",
    }));
    cloud.get("/api/projects/sync-manifest", async () => ({
      items: [
        {
          id: "proj_xiaomei_01",
          title: "Pixel Cat RPG",
          gameId: "game_cat_01",
          canvasTitle: "主画布",
          canvasSortOrder: 0,
          canvasRevision: 1,
          lastModified: Date.now(),
          readOnly: false,
          accessRole: "owner",
        },
      ],
      total: 1,
    }));
    cloud.get("/api/games/by-canvas/proj_xiaomei_01", async () => ({
      id: "game_cat_01",
      title: "Pixel Cat RPG",
      accessRole: "owner",
      readOnly: false,
      canvases: [{ id: "proj_xiaomei_01", title: "主画布", lastModified: Date.now() }],
    }));
    cloud.get("/api/projects/proj_xiaomei_01", async () => ({
      id: "proj_xiaomei_01",
      title: "Pixel Cat RPG",
      readOnly: false,
      accessRole: "owner",
      threads: [],
    }));
    cloud.get("/api/projects/proj_xiaomei_01/canvas", async () => ({
      projectId: "proj_xiaomei_01",
      revision: 1,
      readOnly: false,
      accessRole: "owner",
      data: { canvasElements: [] },
    }));
    cloud.put("/api/projects/proj_xiaomei_01/canvas", async () => ({
      projectId: "proj_xiaomei_01",
      revision: 2,
      lastModified: Date.now(),
      data: null,
      dataOmitted: true,
    }));

    // 线程管理
    cloud.get("/api/projects/proj_xiaomei_01/threads", async () => ({
      items: [],
    }));
    cloud.post("/api/projects/proj_xiaomei_01/threads", async () => ({
      id: "thread_xm_01",
      projectId: "proj_xiaomei_01",
      title: "小美创作",
      kind: "agent",
      archived: false,
      lastMessageAt: Date.now(),
    }));
    cloud.get("/api/projects/proj_xiaomei_01/threads/thread_xm_01/messages", async () => ({
      items: [],
      hasMore: false,
    }));

    // 参考图上传（对齐 meowart-server 真实路由：POST /api/v2/assets/check-sha256 与 POST /api/project-assets）
    cloud.post("/api/v2/assets/check-sha256", async () => ({ matches: {} }));
    cloud.post("/api/project-assets", async () => {
      uploadedRefAssetCount += 1;
      return {
        assetId: `asset_ref_${uploadedRefAssetCount}`,
        url: `/api/project-assets/asset_ref_${uploadedRefAssetCount}/download`,
        thumbUrl: `/api/project-assets/asset_ref_${uploadedRefAssetCount}/download`,
        mimeType: "image/png",
      };
    });

    // 小美 Agent 媒体资源下载桩
    cloud.get("/api/media/out_cat_pixel.png", async (_req, reply) => {
      reply.header("content-type", "image/png");
      return reply.send(outPixelPng);
    });
    cloud.get("/api/media/out_coin_sfx.wav", async (_req, reply) => {
      reply.header("content-type", "audio/wav");
      return reply.send(outSfxWav);
    });

    // 小美 Agent 消息提交与两阶段事件流（严格对齐 meowart-server AgentJobView / AgentEventView 真实字段）
    let currentJobId = "";
    cloud.post<{ Body: Record<string, unknown> }>(
      "/api/projects/proj_xiaomei_01/threads/thread_xm_01/agent/messages",
      async (req) => {
        receivedAgentPayloads.push(req.body);
        if (req.body.kind === "ask_user_submission") {
          currentJobId = "job_xm_02";
          return {
            acceptedMessageId: "msg_user_answer_02",
            job: { jobId: currentJobId, status: "running" },
          };
        }
        currentJobId = "job_xm_01";
        return {
          acceptedMessageId: "msg_user_prompt_01",
          job: { jobId: currentJobId, status: "running" },
        };
      },
    );

    cloud.get<{ Querystring: { jobId?: string; after_seq?: string } }>(
      "/api/projects/proj_xiaomei_01/threads/thread_xm_01/agent/events",
      async (req) => {
        const jobId = req.query.jobId || currentJobId;
        const afterSeq = Number(req.query.after_seq ?? 0) || 0;
        if (jobId === "job_xm_01") {
          const events = [
            {
              id: "evt_ask_1",
              seq: 1,
              kind: "ask_user",
              payload: {
                messageId: "ask_server_msg_01",
                prompt: "请选择猫咪剑客的像素视角：",
                multiSelect: false,
                allowFreeText: true,
                options: [
                  { id: "side", label: "横版侧面视角", description: "适合平台跳跃与横版动作" },
                  { id: "topdown", label: "俯视 3/4 视角", description: "适合 RPG 城镇探索" },
                ],
              },
            },
          ].filter((e) => e.seq > afterSeq);
          return {
            job: { jobId: "job_xm_01", status: "success" },
            events,
            nextAfterSeq: 1,
          };
        }
        if (jobId === "job_xm_02") {
          const events = [
            {
              id: "evt_tc_1",
              seq: 1,
              kind: "tool_call",
              payload: {
                toolCallId: "call_pixel_1",
                toolName: "generate_pixel_image",
              },
            },
            {
              id: "evt_tr_2",
              seq: 2,
              kind: "tool_result",
              payload: {
                toolCallId: "call_pixel_1",
                toolName: "generate_pixel_image",
                ok: true,
                summary: "已生成 32x32 赛博猫咪剑客精灵",
                images: [
                  {
                    assetId: "asset_out_pixel_1",
                    url: "/api/media/out_cat_pixel.png",
                    downloadUrl: "/api/media/out_cat_pixel.png",
                    mimeType: "image/png",
                    label: "赛博猫咪剑客",
                    renderingMode: "pixelated",
                  },
                ],
              },
            },
            {
              id: "evt_tr_3",
              seq: 3,
              kind: "tool_result",
              payload: {
                toolCallId: "call_sfx_2",
                toolName: "generate_sound_effect",
                ok: true,
                summary: "已生成 8-bit 拔剑音效",
                audios: [
                  {
                    assetId: "asset_out_sfx_2",
                    url: "/api/media/out_coin_sfx.wav",
                    downloadUrl: "/api/media/out_coin_sfx.wav",
                    mimeType: "audio/wav",
                    label: "拔剑音效",
                  },
                ],
              },
            },
            {
              id: "evt_fin_4",
              seq: 4,
              kind: "finish",
              payload: {
                summary: "已为你生成赛博猫咪剑客像素精灵和拔剑音效，并直接放上画布啦！",
              },
            },
          ].filter((e) => e.seq > afterSeq);
          return {
            job: { jobId: "job_xm_02", status: "success" },
            events,
            nextAfterSeq: 4,
          };
        }
        return { job: null, events: [], nextAfterSeq: afterSeq };
      },
    );

    const cloudOrigin = await cloud.listen({ host: "127.0.0.1", port: 0 });
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-xiaomei-"));
    tempDirs.push(dataDir);

    const token = "meowa-xiaomei-test-token-123456";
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
        apiKey: "ma_live_artist_01",
        cloudBaseUrl: cloudOrigin,
        accountEmail: "artist@meowa.ai",
      }),
    });

    const openRes = await fetch(`${daemonUrl}/cloud/projects/proj_xiaomei_01/open-workspace`, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    expect(openRes.status).toBe(200);
    const { project } = (await openRes.json()) as { project: ProjectState };

    // 1. 拖拽本地参考图片直上画布（import-media）
    const dropRes = await fetch(`${daemonUrl}/projects/${project.id}/canvas/boards/main/import-media`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        filename: "cat_sketch.png",
        mimeType: "image/png",
        base64Data: refPng.toString("base64"),
        worldX: 120,
        worldY: 160,
        width: 128,
        height: 128,
      }),
    });
    expect(dropRes.status).toBe(200);
    const dropped = (await dropRes.json()) as {
      board: CanonicalCanvasBoard;
      addedElement: CanonicalCanvasElement;
    };
    expect(dropped.addedElement.type).toBe("image");
    expect(dropped.addedElement.localCasSha256).toBeTruthy();
    expect(dropped.addedElement.workspaceBinding?.relativePath).toMatch(/^assets\/sprites\//u);
    expect(
      existsSync(
        path.join(project.workspacePath, dropped.addedElement.workspaceBinding!.relativePath),
      ),
    ).toBe(true);

    // 2. 在画布上选中该参考图并「发给小美」
    const send1Res = await fetch(
      `${daemonUrl}/projects/${project.id}/canvas/boards/main/agent/messages`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          kind: "user_message",
          prompt: "按这张草图生成像素风猫咪剑客和拔剑音效",
          referenceElementIds: [dropped.addedElement.id],
        }),
      },
    );
    expect(send1Res.status).toBe(200);
    expect(uploadedRefAssetCount).toBe(1);
    expect(receivedAgentPayloads[0]?.kind).toBe("user_message");
    expect((receivedAgentPayloads[0]?.settings as { agentProfile?: string })?.agentProfile).toBe(
      "asset_creator",
    );
    const sentParts = receivedAgentPayloads[0]?.parts as Array<{ type?: string; assetId?: string }>;
    expect(Array.isArray(sentParts)).toBe(true);
    expect(sentParts.some((p) => p.type === "image" && p.assetId === "asset_ref_1")).toBe(true);
    expect(sentParts.some((p) => p.type === "text")).toBe(true);

    // 3. 轮询第一轮：收到 ask_user 互动选择题
    const poll1Res = await fetch(
      `${daemonUrl}/projects/${project.id}/canvas/boards/main/agent/poll`,
      { method: "POST", headers, body: "{}" },
    );
    expect(poll1Res.status).toBe(200);
    const poll1 = (await poll1Res.json()) as CanvasAgentPollResponse;
    expect(poll1.state.running).toBe(false);
    const askMsg = poll1.state.messages.find((m) => m.role === "ask");
    expect(askMsg).toBeDefined();
    expect(askMsg?.role === "ask" && askMsg.options.length).toBe(2);

    // 4. 用户勾选选项并提交 ask_user_submission
    const send2Res = await fetch(
      `${daemonUrl}/projects/${project.id}/canvas/boards/main/agent/messages`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          kind: "ask_user_submission",
          askMessageId: askMsg!.id,
          selectedOptionIds: ["side"],
          freeText: "加上霓虹护目镜",
        }),
      },
    );
    expect(send2Res.status).toBe(200);
    expect(receivedAgentPayloads[1]?.kind).toBe("ask_user_submission");
    expect(receivedAgentPayloads[1]?.sourceMessageId).toBe("ask_server_msg_01");

    // 5. 轮询第二轮：收到像素精灵 + 8-bit 音效并自动固化入本地 CAS + 工作区磁盘 + 无重叠放到画布
    const poll2Res = await fetch(
      `${daemonUrl}/projects/${project.id}/canvas/boards/main/agent/poll`,
      { method: "POST", headers, body: "{}" },
    );
    expect(poll2Res.status).toBe(200);
    const poll2 = (await poll2Res.json()) as CanvasAgentPollResponse;
    expect(poll2.state.running).toBe(false);
    expect(poll2.newlyPlacedElementIds.length).toBe(2);

    const finalBoard = (
      (await (
        await fetch(`${daemonUrl}/projects/${project.id}/canvas/boards/main`, { headers })
      ).json()) as { board: CanonicalCanvasBoard }
    ).board;
    // 原先拖入的 1 张参考图 + 小美新生成的 1 张像素图 + 1 段音效 = 共 3 个节点
    expect(finalBoard.elements.length).toBe(3);

    const placedPixel = finalBoard.elements.find(
      (e) => e.id === poll2.newlyPlacedElementIds[0],
    );
    const placedAudio = finalBoard.elements.find(
      (e) => e.id === poll2.newlyPlacedElementIds[1],
    );
    expect(placedPixel?.type).toBe("image");
    if (placedPixel?.type === "image") {
      expect(placedPixel.presentation.sampling).toBe("nearest");
      expect(placedPixel.localCasSha256).toBeTruthy();
      expect(
        existsSync(path.join(project.workspacePath, placedPixel.workspaceBinding!.relativePath)),
      ).toBe(true);
    }
    expect(placedAudio?.type).toBe("audio");
    expect(placedAudio?.localCasSha256).toBeTruthy();
    expect(
      existsSync(path.join(project.workspacePath, placedAudio!.workspaceBinding!.relativePath)),
    ).toBe(true);

    // 验证两个自动放置的节点不会互相重叠
    expect(placedPixel!.x !== placedAudio!.x || placedPixel!.y !== placedAudio!.y).toBe(true);

    // 6. 再次轮询：验证幂等去重不会重复向画布追加重复节点
    const poll3Res = await fetch(
      `${daemonUrl}/projects/${project.id}/canvas/boards/main/agent/poll`,
      { method: "POST", headers, body: "{}" },
    );
    expect(poll3Res.status).toBe(200);
    const poll3 = (await poll3Res.json()) as CanvasAgentPollResponse;
    expect(poll3.newlyPlacedElementIds).toEqual([]);
    const stateAfter = (
      (await (
        await fetch(`${daemonUrl}/projects/${project.id}/canvas/boards/main/agent`, { headers })
      ).json()) as { state: CanvasAgentState }
    ).state;
    expect(stateAfter.messages.some((m) => m.role === "assistant" && m.text.includes("拔剑音效"))).toBe(
      true,
    );
  });

  it("在独立子画布标签页上直接打开小美 Agent：自动在云端 Game 下建立子画布与专属线程，生成结果仅落到该子画布、不污染主画布", async () => {
    const cloud = Fastify();
    mockServers.push(cloud);
    const subArtPng = await buildSamplePng(120, 90, 240);
    const createdCanvases: string[] = [];
    const agentThreadCallsByCanvas: string[] = [];

    cloud.get("/api/v2/account/me", async () => ({
      user_id: 501,
      email: "subboard@meowa.ai",
    }));
    cloud.get("/api/v2/account/credits", async () => ({
      credits: 600,
      trial_credits: 0,
      total_credits: 600,
      user_id: 501,
      email: "subboard@meowa.ai",
    }));
    cloud.get("/api/projects/sync-manifest", async () => ({
      items: [
        {
          id: "proj_main_501",
          title: "Multi-Canvas World",
          gameId: "game_501",
          canvasTitle: "主画布",
          canvasSortOrder: 0,
          canvasRevision: 1,
          lastModified: Date.now(),
          readOnly: false,
          accessRole: "owner",
        },
      ],
      total: 1,
    }));
    cloud.get("/api/games/by-canvas/proj_main_501", async () => ({
      id: "game_501",
      title: "Multi-Canvas World",
      accessRole: "owner",
      readOnly: false,
      canvases: [{ id: "proj_main_501", title: "主画布", lastModified: Date.now() }],
    }));
    cloud.post<{ Params: { gameId: string }; Body: { title?: string } }>(
      "/api/games/:gameId/canvases",
      async (req) => {
        const cid = `proj_sub_501_${createdCanvases.length + 1}`;
        createdCanvases.push(cid);
        return { id: cid, title: req.body?.title ?? "子画布", lastModified: Date.now() };
      },
    );
    cloud.get<{ Params: { id: string } }>("/api/projects/:id", async (req) => ({
      id: req.params.id,
      title: "Multi-Canvas World",
      readOnly: false,
      accessRole: "owner",
      threads: [],
    }));
    cloud.get<{ Params: { id: string } }>("/api/projects/:id/canvas", async (req) => ({
      projectId: req.params.id,
      revision: 1,
      readOnly: false,
      accessRole: "owner",
      data: { canvasElements: [] },
    }));
    cloud.put<{ Params: { id: string } }>("/api/projects/:id/canvas", async (req) => ({
      projectId: req.params.id,
      revision: 2,
      lastModified: Date.now(),
      data: null,
      dataOmitted: true,
    }));
    cloud.post<{ Params: { id: string } }>("/api/projects/:id/threads", async (req) => {
      agentThreadCallsByCanvas.push(req.params.id);
      return {
        id: `thread_for_${req.params.id}`,
        projectId: req.params.id,
        title: "小美 · 资产创作",
        kind: "agent",
        archived: false,
        lastMessageAt: Date.now(),
      };
    });
    cloud.get<{ Params: { id: string; tid: string } }>(
      "/api/projects/:id/threads/:tid/messages",
      async () => ({ items: [], hasMore: false }),
    );
    cloud.post<{ Params: { id: string; tid: string } }>(
      "/api/projects/:id/threads/:tid/agent/messages",
      async () => ({
        acceptedMessageId: "msg_sub_01",
        job: { jobId: "job_sub_01", status: "running" },
      }),
    );
    cloud.get<{ Params: { id: string; tid: string } }>(
      "/api/projects/:id/threads/:tid/agent/events",
      async () => ({
        job: { jobId: "job_sub_01", status: "success" },
        events: [
          {
            id: "evt_sub_1",
            seq: 1,
            kind: "finish",
            payload: {
              summary: "子画布角色立绘已生成",
              images: [
                {
                  assetId: "asset_sub_hero_1",
                  url: "/api/media/sub_hero.png",
                  downloadUrl: "/api/media/sub_hero.png",
                  mimeType: "image/png",
                  label: "子画布立绘",
                  renderingMode: "smooth",
                },
              ],
            },
          },
        ],
        nextAfterSeq: 1,
      }),
    );
    cloud.get("/api/media/sub_hero.png", async (_req, reply) => {
      reply.header("content-type", "image/png");
      return reply.send(subArtPng);
    });

    const cloudOrigin = await cloud.listen({ host: "127.0.0.1", port: 0 });
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-sub-xm-"));
    tempDirs.push(dataDir);
    const token = "meowa-sub-xm-test-token-123456";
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
        apiKey: "ma_live_sub_01",
        cloudBaseUrl: cloudOrigin,
        accountEmail: "subboard@meowa.ai",
      }),
    });
    const openRes = await fetch(`${daemonUrl}/cloud/projects/proj_main_501/open-workspace`, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    const { project } = (await openRes.json()) as { project: ProjectState };

    // 先创建一个纯本地子画布（syncCloud: false），模拟离线或旧本地子画布
    const localSubRes = await fetch(`${daemonUrl}/projects/${project.id}/canvas/boards`, {
      method: "POST",
      headers,
      body: JSON.stringify({ title: "角色立绘板", syncCloud: false }),
    });
    const { board: localSub } = (await localSubRes.json()) as { board: CanonicalCanvasBoard };
    expect(localSub.cloudProjectId).toBeUndefined();

    // 在该子画布上直接对话小美：自动按需在云端 Game 下建立子画布并绑定
    const submitRes = await fetch(
      `${daemonUrl}/projects/${project.id}/canvas/boards/${localSub.id}/agent/messages`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          kind: "user_message",
          prompt: "生成一张暗黑奇幻风角色立绘",
        }),
      },
    );
    expect(submitRes.status).toBe(200);
    expect(createdCanvases).toEqual(["proj_sub_501_1"]);
    expect(agentThreadCallsByCanvas).toEqual(["proj_sub_501_1"]);

    const pollRes = await fetch(
      `${daemonUrl}/projects/${project.id}/canvas/boards/${localSub.id}/agent/poll`,
      { method: "POST", headers, body: "{}" },
    );
    expect(pollRes.status).toBe(200);
    const polled = (await pollRes.json()) as CanvasAgentPollResponse;
    expect(polled.newlyPlacedElementIds.length).toBe(1);

    // 验证仅子画布增加了 1 个节点，且已升级绑定到 proj_sub_501_1，主画布完全干净零污染
    const subAfter = (
      (await (
        await fetch(`${daemonUrl}/projects/${project.id}/canvas/boards/${localSub.id}`, { headers })
      ).json()) as { board: CanonicalCanvasBoard }
    ).board;
    const mainAfter = (
      (await (
        await fetch(`${daemonUrl}/projects/${project.id}/canvas/boards/main`, { headers })
      ).json()) as { board: CanonicalCanvasBoard }
    ).board;
    expect(subAfter.cloudProjectId).toBe("proj_sub_501_1");
    expect(subAfter.cloudGameId).toBe("game_501");
    expect(subAfter.elements.length).toBe(1);
    expect(mainAfter.elements.length).toBe(0);
  });

  it("并发批量删除多个画布元素时，pending-element-deleted 串行安全落盘且零 EPERM / 零孤儿 .tmp 文件", async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-v2-del-data-"));
    const wsDir = await mkdtemp(path.join(os.tmpdir(), "meowa-v2-del-ws-"));
    tempDirs.push(dataDir, wsDir);

    const token = "meowa-v2-concurrent-delete-token-123456";
    const daemon = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: token,
    });
    activeDaemons.push(daemon);
    const daemonUrl = await daemon.listen({ host: "127.0.0.1", port: 0 });
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    const createRes = await fetch(`${daemonUrl}/projects`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspacePath: wsDir, name: "ConcurrentDeleteTest" }),
    });
    expect(createRes.status).toBe(200);
    const { project } = (await createRes.json()) as { project: ProjectState };

    const ids = Array.from({ length: 12 }, (_, idx) => `node_del_${String(idx + 1)}`);
    const responses = await Promise.all(
      ids.map((elementId) =>
        fetch(`${daemonUrl}/projects/${project.id}/canvas/pending-element-deleted`, {
          method: "POST",
          headers,
          body: JSON.stringify({ elementId }),
        }),
      ),
    );
    expect(responses.every((r) => r.status === 200)).toBe(true);

    const files = await readdir(dataDir);
    expect(files).toContain("canvas-v2-operations.json");
    expect(files.filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });
});
