// 画布内嵌「小美 Agent（asset_creator）」守护进程 HTTP 路由注册
import type { FastifyInstance } from "fastify";
import type {
  CanvasAgentMediaPart,
  CanvasAgentSubmitRequest,
} from "../../shared/canvas-agent-contract.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import type { CanvasAgentService } from "./canvas-agent-service.js";
import { CloudHttpError } from "./v2-client.js";

export interface RegisterCanvasAgentRoutesOptions {
  readonly projects: ProjectRegistry;
  readonly canvasAgent: CanvasAgentService;
}

export function registerCanvasAgentRoutes(
  app: FastifyInstance,
  options: RegisterCanvasAgentRoutesOptions,
): void {
  const { projects, canvasAgent } = options;

  // 读取当前画布的小美 Agent 状态快照
  app.get<{ Params: { projectId: string; boardId: string } }>(
    "/projects/:projectId/canvas/boards/:boardId/agent",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      return { state: await canvasAgent.getState(project, request.params.boardId) };
    },
  );

  // 水合云端小美 Agent 线程列表、历史对话与在途任务（或新建对话线程）
  app.post<{
    Params: { projectId: string; boardId: string };
    Body?: { threadId?: string; newThread?: boolean };
  }>(
    "/projects/:projectId/canvas/boards/:boardId/agent/hydrate",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      try {
        const state = await canvasAgent.hydrate(project, request.params.boardId, request.body);
        return { state };
      } catch (err) {
        const statusCode = err instanceof CloudHttpError ? err.status : 400;
        return reply
          .code(statusCode)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  // 向画布上的小美 Agent 发送创作消息或提交 ask_user 选择题答案
  app.post<{
    Params: { projectId: string; boardId: string };
    Body: CanvasAgentSubmitRequest;
  }>(
    "/projects/:projectId/canvas/boards/:boardId/agent/messages",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      try {
        const state = await canvasAgent.submit(project, request.params.boardId, request.body);
        return { state };
      } catch (err) {
        const statusCode = err instanceof CloudHttpError ? err.status : 409;
        return reply.code(statusCode).send({
          error: err instanceof Error ? err.message : String(err),
          ...(err instanceof CloudHttpError && err.errorCode ? { code: err.errorCode } : {}),
        });
      }
    },
  );

  // 增量轮询小美 Agent 事件，并自动将生成好的图片/音频/视频落画布与本地工作区
  app.post<{ Params: { projectId: string; boardId: string } }>(
    "/projects/:projectId/canvas/boards/:boardId/agent/poll",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      try {
        return await canvasAgent.poll(project, request.params.boardId);
      } catch (err) {
        const statusCode = err instanceof CloudHttpError ? err.status : 409;
        return reply
          .code(statusCode)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  // 取消当前正在运行的小美 Agent 任务
  app.post<{ Params: { projectId: string; boardId: string } }>(
    "/projects/:projectId/canvas/boards/:boardId/agent/cancel",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      return { state: await canvasAgent.cancel(project, request.params.boardId) };
    },
  );

  // 将小美历史消息中的任意媒体结果手动再次放置到当前画布
  app.post<{
    Params: { projectId: string; boardId: string };
    Body: { media: CanvasAgentMediaPart };
  }>(
    "/projects/:projectId/canvas/boards/:boardId/agent/place-media",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      try {
        return await canvasAgent.placeMediaOnBoard(
          project,
          request.params.boardId,
          request.body.media,
        );
      } catch (err) {
        return reply
          .code(400)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );
}
