// 注册策划 Agent（立项）本机 REST 路由：渲染层只与守护进程通信，由守护进程携带云端凭证代理 /api/v2/game-designer/*
import type { FastifyInstance, FastifyReply } from "fastify";
import type {
  GameDesignerLanguage,
  GameDesignerSubmitRequest,
} from "../../shared/game-designer-contract.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import { GameDesignerError, type GameDesignerService } from "./game-designer-service.js";

export interface RegisterGameDesignerRoutesOptions {
  readonly projects: ProjectRegistry;
  readonly gameDesigner: GameDesignerService;
}

export function registerGameDesignerRoutes(
  app: FastifyInstance,
  options: RegisterGameDesignerRoutesOptions,
): void {
  const { projects, gameDesigner } = options;

  /** 统一错误出口：业务错误码原样作为 message 返回，供渲染层映射双语文案 */
  const sendError = (reply: FastifyReply, err: unknown) => {
    if (err instanceof GameDesignerError) {
      return reply.code(err.httpStatus).send({ error: err.code, message: err.code, detail: err.message });
    }
    return reply.code(502).send({ error: err instanceof Error ? err.message : String(err) });
  };

  app.get<{ Params: { projectId: string } }>(
    "/projects/:projectId/game-designer",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      try {
        return await gameDesigner.getState(project);
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.post<{
    Params: { projectId: string };
    Body?: {
      kind?: string;
      prompt?: string;
      askMessageId?: string;
      selectedOptionIds?: unknown;
      freeText?: string;
      language?: string;
    };
  }>("/projects/:projectId/game-designer/messages", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    const body = request.body ?? {};
    const language: GameDesignerLanguage = body.language === "en" ? "en" : "zh";
    let input: GameDesignerSubmitRequest;
    if (body.kind === "ask_user_submission") {
      if (!body.askMessageId) return reply.code(400).send({ error: "Missing askMessageId" });
      const selected = Array.isArray(body.selectedOptionIds)
        ? body.selectedOptionIds.filter((v): v is string => typeof v === "string")
        : [];
      input = {
        kind: "ask_user_submission",
        askMessageId: body.askMessageId,
        selectedOptionIds: selected,
        ...(body.freeText ? { freeText: body.freeText } : {}),
        language,
      };
    } else {
      if (!body.prompt?.trim()) return reply.code(400).send({ error: "Prompt is required" });
      input = { kind: "user_message", prompt: body.prompt, language };
    }
    try {
      return await gameDesigner.submit(project, input);
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post<{ Params: { projectId: string } }>(
    "/projects/:projectId/game-designer/poll",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      try {
        return await gameDesigner.poll(project);
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.post<{ Params: { projectId: string } }>(
    "/projects/:projectId/game-designer/cancel",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      try {
        return await gameDesigner.cancel(project);
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.post<{ Params: { projectId: string } }>(
    "/projects/:projectId/game-designer/sync-docs",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      try {
        return await gameDesigner.syncDocs(project);
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  app.get<{ Params: { projectId: string }; Querystring: { path?: string } }>(
    "/projects/:projectId/game-designer/doc",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      const docPath = request.query.path?.trim();
      if (!docPath) return reply.code(400).send({ error: "Missing path" });
      try {
        return await gameDesigner.readDoc(project, docPath);
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );
}
