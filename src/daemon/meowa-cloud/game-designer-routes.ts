// 注册策划 Agent（立项）本机 REST 路由：渲染层只与守护进程通信，由守护进程携带云端凭证代理 /api/v2/game-designer/*
import type { FastifyInstance, FastifyReply } from "fastify";
import type { ProjectEngineKind } from "../../shared/contracts.js";
import type {
  GameDesignerLanguage,
  GameDesignerSubmitRequest,
} from "../../shared/game-designer-contract.js";
import type { CanvasWorkspaceService } from "../canvas/canvas-service.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import { GameDesignerError, type GameDesignerService } from "./game-designer-service.js";

export interface RegisterGameDesignerRoutesOptions {
  readonly projects: ProjectRegistry;
  readonly gameDesigner: GameDesignerService;
  readonly canvasService?: CanvasWorkspaceService;
}

export function registerGameDesignerRoutes(
  app: FastifyInstance,
  options: RegisterGameDesignerRoutesOptions,
): void {
  const { projects, gameDesigner, canvasService } = options;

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

  // 零云画布副作用水合：从已绑定的云策划项目拉取全部策划线程消息、无缝接力网页端 active-run、同步设计文档树
  app.post<{
    Params: { projectId: string };
    Body?: {
      cloudProjectId?: string;
      threadId?: string;
      forceMessages?: boolean;
    };
  }>("/projects/:projectId/game-designer/hydrate", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      return await gameDesigner.hydrateFromCloudProject(project, request.body);
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // 解决本地 design/kickoff/*.md 与云端 ProjectDesignDoc 的双端并发编辑冲突
  app.post<{
    Params: { projectId: string };
    Body?: {
      path?: string;
      strategy?: "adopt-cloud" | "keep-local";
    };
  }>("/projects/:projectId/game-designer/resolve-conflict", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    const docPath = request.body?.path?.trim();
    const strategy = request.body?.strategy;
    if (!docPath || (strategy !== "adopt-cloud" && strategy !== "keep-local")) {
      return reply.code(400).send({ error: "Missing valid path or strategy" });
    }
    try {
      return await gameDesigner.resolveDocConflict(project, docPath, strategy);
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // 显式点击「基于此策划案启动游戏开发」：此时才更新引擎偏好并将立项文档作为 document 卡片挂载上 main 主画布
  app.post<{
    Params: { projectId: string };
    Body?: { engineKind?: ProjectEngineKind };
  }>("/projects/:projectId/game-designer/start-dev", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      const state = await gameDesigner.syncDocs(project).catch(() => gameDesigner.getState(project));
      const engineKind: ProjectEngineKind =
        request.body?.engineKind === "web" || request.body?.engineKind === "hybrid"
          ? request.body.engineKind
          : "godot";
      const updatedProject = await projects.updateProject(project.id, {
        engineKind,
        preferredView: "workbench",
      });
      const board = canvasService
        ? await canvasService.mountKickoffDocsToMainBoard(updatedProject, state.docs)
        : null;
      return {
        project: updatedProject,
        board,
        docs: state.docs,
      };
    } catch (err) {
      return sendError(reply, err);
    }
  });
}
