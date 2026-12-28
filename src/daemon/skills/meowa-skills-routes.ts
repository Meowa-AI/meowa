// 注册官方 Meowa-AI/meowa-skills 检测、一键安装/更新与卸载 REST 路由
import type { FastifyInstance } from "fastify";
import type { MeowaSkillsInstallScope } from "../../shared/meowa-skills.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import type { MeowaSkillsService } from "./meowa-skills-service.js";

export interface RegisterMeowaSkillsRoutesOptions {
  readonly projects: ProjectRegistry;
  readonly meowaSkills: MeowaSkillsService;
}

function resolveErrStatus(err: unknown, fallback = 400): number {
  const code = (err as { statusCode?: unknown })?.statusCode;
  return typeof code === "number" && code >= 400 && code < 600 ? code : fallback;
}

export function registerMeowaSkillsRoutes(
  app: FastifyInstance,
  options: RegisterMeowaSkillsRoutesOptions,
): void {
  const { projects, meowaSkills } = options;

  app.get<{ Querystring: { projectId?: string; checkRemote?: string } }>(
    "/meowa-skills/status",
    async (request, reply) => {
      const project = request.query.projectId ? projects.get(request.query.projectId) : undefined;
      try {
        return await meowaSkills.getStatus({
          projectWorkspacePath: project?.workspacePath,
          checkRemote: request.query.checkRemote === "1" || request.query.checkRemote === "true",
        });
      } catch (err) {
        return reply
          .code(resolveErrStatus(err))
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  app.post<{ Body?: { scope?: MeowaSkillsInstallScope; projectId?: string } }>(
    "/meowa-skills/sync",
    async (request, reply) => {
      const scope: MeowaSkillsInstallScope =
        request.body?.scope === "project" ? "project" : "global";
      const project = request.body?.projectId ? projects.get(request.body.projectId) : undefined;
      if (scope === "project" && !project) {
        return reply.code(404).send({ error: "Project not found" });
      }
      try {
        return await meowaSkills.installOrUpdate({ scope, project });
      } catch (err) {
        return reply
          .code(resolveErrStatus(err))
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  app.post<{ Body?: { scope?: MeowaSkillsInstallScope; projectId?: string } }>(
    "/meowa-skills/uninstall",
    async (request, reply) => {
      const scope: MeowaSkillsInstallScope =
        request.body?.scope === "project" ? "project" : "global";
      const project = request.body?.projectId ? projects.get(request.body.projectId) : undefined;
      if (scope === "project" && !project) {
        return reply.code(404).send({ error: "Project not found" });
      }
      try {
        const status = await meowaSkills.uninstall({ scope, project });
        return { ok: true, status };
      } catch (err) {
        return reply
          .code(resolveErrStatus(err))
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );
}
