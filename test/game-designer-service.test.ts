// 策划 Agent（立项）云端代理服务测试：v2 runs 提交 → 事件游标轮询重建对话 → 终态后文档镜像到 design/kickoff/
// 以及选择题回答携带 `<eventId>:projection` 作为 source_message_id、用户手改文件不被覆盖、路径穿越拦截
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import type { ProjectState } from "../src/shared/contracts.js";
import {
  GameDesignerService,
  toWorkspaceDocPath,
} from "../src/daemon/meowa-cloud/game-designer-service.js";
import type { MeowaCloudAuthManager } from "../src/daemon/meowa-cloud/pkce-auth.js";
import { WorkspaceWriteCoordinator } from "../src/daemon/workspace/write-coordinator.js";

const tempDirs: string[] = [];
const servers: FastifyInstance[] = [];

afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  for (const d of tempDirs.splice(0)) await rm(d, { recursive: true, force: true });
});

/** 启动模拟 meowart-server /api/v2/game-designer/* 协议的本地云端 */
async function startMockCloud() {
  const runBodies: Record<string, unknown>[] = [];
  const createdProjects: Record<string, unknown>[] = [];
  const authHeaders: string[] = [];
  let docRevision = 1;
  let docContent = "# 概念\n\n猫咪钓鱼";
  let jobStatus = "running";
  let rejectWith429 = false;
  const cloud = Fastify();
  servers.push(cloud);

  cloud.addHook("onRequest", async (req) => {
    authHeaders.push(String(req.headers.authorization ?? ""));
  });
  // 立项首次提交前桌面端先调用 POST /api/projects 为本地工程建独立云项目，防止多工程落入共享隐藏项目串线程
  cloud.post("/api/projects", async (req, reply) => {
    createdProjects.push(req.body as Record<string, unknown>);
    return reply.code(201).send({
      id: "cloud_proj",
      title: String((req.body as { title?: string })?.title ?? "Untitled"),
      canvasRevision: 0,
    });
  });
  cloud.post("/api/v2/game-designer/runs", async (req, reply) => {
    if (rejectWith429) {
      return reply.code(429).send({
        error_code: "game_designer_run_already_active",
        detail: { activeProjectId: "other_proj", activeJobId: "job_active_other" },
        error_id: "err_429_active",
      });
    }
    runBodies.push(req.body as Record<string, unknown>);
    jobStatus = "running";
    return reply.code(202).send({
      job_id: `job_${runBodies.length}`,
      project_id: String((req.body as { project_id?: string })?.project_id ?? "cloud_proj"),
      thread_id: "thread_1",
      status: "queued",
    });
  });
  cloud.get<{ Params: { jobId: string }; Querystring: { after_seq?: string } }>(
    "/api/v2/game-designer/runs/:jobId/events",
    async (req) => {
      const after = Number(req.query.after_seq ?? 0);
      const all = [
        { id: "evt_a", seq: 1, kind: "assistant_message", payload: { text: "好的，我们先聊聊核心玩法。" }, created_at: 1 },
        { id: "evt_b", seq: 2, kind: "tool_call", payload: { toolName: "apply_patch" }, created_at: 2 },
        {
          id: "evt_c",
          seq: 3,
          kind: "ask_user",
          payload: {
            prompt: "目标平台？",
            options: [
              { id: "pc", label: "PC" },
              { id: "mobile", label: "手机", description: "竖屏" },
            ],
            allowFreeText: true,
          },
          created_at: 3,
        },
      ];
      const items = all.filter((e) => e.seq > after);
      jobStatus = "success";
      return {
        job: { job_id: req.params.jobId, status: jobStatus, stage: "ask_user" },
        items,
        total: items.length,
        next_after_seq: items.at(-1)?.seq ?? after,
      };
    },
  );
  cloud.get("/api/v2/game-designer/projects/cloud_proj/docs", async () => ({
    project_id: "cloud_proj",
    items: [
      { path: "00_concept/design.md", label: "概念设计", role: "design", order_key: "a", line_count: 3, revision: docRevision },
      { path: "../evil.md", label: "evil", role: "design", order_key: "b", line_count: 1, revision: 1 },
      { path: "01_top_design/design.md", label: "顶层设计", role: "design", order_key: "c", line_count: 0, revision: 0 },
    ],
    total: 3,
  }));
  cloud.get<{ Querystring: { path: string } }>(
    "/api/v2/game-designer/projects/cloud_proj/docs/file",
    async (req) => ({
      path: req.query.path,
      label: "概念设计",
      role: "design",
      order_key: "a",
      line_count: 3,
      revision: docRevision,
      content: docContent,
    }),
  );

  await cloud.listen({ host: "127.0.0.1", port: 0 });
  const address = cloud.server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    runBodies,
    createdProjects,
    authHeaders,
    bumpDoc(content: string) {
      docRevision += 1;
      docContent = content;
    },
    setReject429(flag: boolean) {
      rejectWith429 = flag;
    },
  };
}

async function setup() {
  const mock = await startMockCloud();
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-gd-data-"));
  const workspace = await mkdtemp(path.join(os.tmpdir(), "meowa-gd-ws-"));
  tempDirs.push(dataDir, workspace);
  const written: string[][] = [];
  // 仅实现服务实际用到的两个方法
  const auth = {
    getAccessToken: () => "ma_live_test",
    getCloudBaseUrl: () => mock.baseUrl,
  } as unknown as MeowaCloudAuthManager;
  const service = new GameDesignerService({
    dataDirectory: dataDir,
    cloudAuth: auth,
    coordinator: new WorkspaceWriteCoordinator(),
    onWorkspaceWritten: async (_project, paths) => {
      written.push([...paths]);
    },
  });
  const project = { id: "proj_1", name: "Test", workspacePath: workspace } as unknown as ProjectState;
  return { mock, service, project, workspace, written };
}

describe("策划 Agent 云端代理服务", () => {
  it("提交 → 轮询重建对话 → 终态后镜像文档；回答选择题携带投影消息 id", async () => {
    const { mock, service, project, workspace, written } = await setup();

    const afterSubmit = await service.submit(project, {
      kind: "user_message",
      prompt: "做一个猫咪钓鱼游戏",
      language: "zh",
    });
    expect(afterSubmit.running).toBe(true);
    expect(mock.createdProjects.length).toBe(1);
    expect(mock.runBodies[0]).toMatchObject({
      kind: "user_message",
      prompt: "做一个猫咪钓鱼游戏",
      language: "zh",
      project_id: "cloud_proj",
      agent_settings: { agent_profile: "game_designer", auto_execute_tools: true },
    });
    expect(mock.authHeaders.every((h) => h === "Bearer ma_live_test")).toBe(true);

    const afterPoll = await service.poll(project);
    expect(afterPoll.running).toBe(false);
    expect(afterPoll.messages.map((m) => m.role)).toEqual(["user", "assistant", "ask"]);
    const ask = afterPoll.messages[2];
    if (ask?.role !== "ask") throw new Error("expected ask message");
    expect(ask.sourceMessageId).toBe("evt_c:projection");
    expect(ask.options[1]).toEqual({ id: "mobile", label: "手机", description: "竖屏" });

    // 非法路径与空文档不落盘，合法文档写入 design/kickoff/
    expect(written).toEqual([["design/kickoff/00_concept/design.md"]]);
    expect(await readFile(path.join(workspace, "design/kickoff/00_concept/design.md"), "utf8")).toBe(
      "# 概念\n\n猫咪钓鱼",
    );
    expect(afterPoll.docs.map((d) => d.path)).toContain("00_concept/design.md");

    // 回答选择题：沿用云端项目/会话并带上投影消息 id
    const afterAnswer = await service.submit(project, {
      kind: "ask_user_submission",
      askMessageId: ask.id,
      selectedOptionIds: ["mobile"],
      language: "zh",
    });
    expect(mock.runBodies[1]).toMatchObject({
      kind: "ask_user_submission",
      project_id: "cloud_proj",
      thread_id: "thread_1",
      source_message_id: "evt_c:projection",
      selected_option_ids: ["mobile"],
    });
    const answeredAsk = afterAnswer.messages.find((m) => m.id === ask.id);
    expect(answeredAsk?.role === "ask" && answeredAsk.answered).toBe(true);
    expect(afterAnswer.messages.at(-1)).toMatchObject({ role: "user", text: "手机" });
  });

  it("用户手改过的镜像文档在云端更新后不会被静默覆盖", async () => {
    const { mock, service, project, workspace } = await setup();
    await service.submit(project, { kind: "user_message", prompt: "idea", language: "zh" });
    await service.poll(project);

    const target = path.join(workspace, "design/kickoff/00_concept/design.md");
    await writeFile(target, "我自己改过的内容", "utf8");
    mock.bumpDoc("# 云端新版本");

    const state = await service.syncDocs(project);
    expect(state.syncConflicts).toEqual(["design/kickoff/00_concept/design.md"]);
    expect(await readFile(target, "utf8")).toBe("我自己改过的内容");
  });

  it("云端返回 429 game_designer_run_already_active（dict detail）时准确抛出 alreadyRunning 业务错误", async () => {
    const { mock, service, project } = await setup();
    mock.setReject429(true);
    await expect(
      service.submit(project, { kind: "user_message", prompt: "idea", language: "zh" }),
    ).rejects.toMatchObject({
      code: "GAME_DESIGNER_ALREADY_RUNNING",
      httpStatus: 429,
    });
  });

  it("云端文档路径映射拒绝穿越、绝对路径与非 Markdown", () => {
    expect(toWorkspaceDocPath("00_concept/design.md")).toBe("design/kickoff/00_concept/design.md");
    expect(toWorkspaceDocPath("../x.md")).toBeNull();
    expect(toWorkspaceDocPath("C:/x.md")).toBeNull();
    expect(toWorkspaceDocPath("a/b.txt")).toBeNull();
  });
});
