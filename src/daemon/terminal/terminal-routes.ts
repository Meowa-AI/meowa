// 注册项目级内嵌终端 REST 路由（受主访问令牌、Host/Origin 校验与外部工程信任门禁保护）
import type { FastifyInstance } from "fastify";
import type {
  CreateTerminalSessionRequest,
  SendTerminalInputRequest,
} from "../../shared/terminal.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import type { TerminalSessionManager } from "./terminal-service.js";

export interface RegisterTerminalRoutesOptions {
  readonly projects: ProjectRegistry;
  readonly terminals: TerminalSessionManager;
}

/** 从业务异常中安全提取 HTTP 状态码 */
function extractStatusCode(err: unknown, fallback = 400): number {
  const code = (err as { statusCode?: unknown })?.statusCode;
  return typeof code === "number" && code >= 400 && code < 600 ? code : fallback;
}

export function registerTerminalRoutes(
  app: FastifyInstance,
  options: RegisterTerminalRoutesOptions,
): void {
  const { projects, terminals } = options;

  app.get<{ Params: { projectId: string } }>(
    "/projects/:projectId/terminal/sessions",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      return { sessions: terminals.listSessions(project.id) };
    },
  );

  app.post<{
    Params: { projectId: string };
    Body?: CreateTerminalSessionRequest;
  }>("/projects/:projectId/terminal/sessions", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      const session = terminals.createSession(project, request.body ?? {});
      return { session };
    } catch (err) {
      return reply
        .code(extractStatusCode(err))
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get<{ Params: { projectId: string; sessionId: string } }>(
    "/projects/:projectId/terminal/sessions/:sessionId",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      const session = terminals.getSession(project.id, request.params.sessionId);
      if (!session) return reply.code(404).send({ error: "Terminal session not found" });
      return { session };
    },
  );

  app.post<{
    Params: { projectId: string; sessionId: string };
    Body?: SendTerminalInputRequest;
  }>("/projects/:projectId/terminal/sessions/:sessionId/input", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      const session = await terminals.sendInput(
        project,
        request.params.sessionId,
        request.body ?? {},
      );
      return { session };
    } catch (err) {
      return reply
        .code(extractStatusCode(err))
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{ Params: { projectId: string; sessionId: string } }>(
    "/projects/:projectId/terminal/sessions/:sessionId/clear",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      try {
        const session = terminals.clearSession(project.id, request.params.sessionId);
        return { session };
      } catch (err) {
        return reply
          .code(extractStatusCode(err))
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  app.post<{ Params: { projectId: string; sessionId: string } }>(
    "/projects/:projectId/terminal/sessions/:sessionId/restart",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      try {
        const session = await terminals.restartSession(project, request.params.sessionId);
        return { session };
      } catch (err) {
        return reply
          .code(extractStatusCode(err))
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  app.delete<{ Params: { projectId: string; sessionId: string } }>(
    "/projects/:projectId/terminal/sessions/:sessionId",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      const closed = await terminals.closeSession(project.id, request.params.sessionId);
      return { closed };
    },
  );
}
