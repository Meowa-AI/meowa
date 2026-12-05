// M5 官方起步模板库查询、一键开局创建与外部/二创工程显式信任授权路由
import type { FastifyInstance } from "fastify";
import type { CreateFromTemplateRequest } from "../../shared/templates.js";
import type { ConversationService } from "../agent/conversation-service.js";
import type { ProjectRegistry } from "./projects.js";
import type { StarterTemplateService } from "./templates.js";

export interface RegisterTemplateRoutesOptions {
  readonly templates: StarterTemplateService;
  readonly projects: ProjectRegistry;
  readonly conversations: ConversationService;
}

export function registerTemplateRoutes(
  app: FastifyInstance,
  options: RegisterTemplateRoutesOptions,
): void {
  const { templates, projects, conversations } = options;

  app.get("/templates", async () => ({
    templates: templates.listTemplates(),
  }));

  app.post<{
    Params: { templateId: string };
    Body: CreateFromTemplateRequest;
  }>("/templates/:templateId/create", async (request, reply) => {
    try {
      const created = await templates.createProjectFromTemplate(
        request.params.templateId,
        request.body ?? {},
      );
      const initialConversation = await conversations.createConversation(created.project.id);
      return {
        ...created,
        initialConversation,
      };
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // 预扫描未信任外部工程内的可执行风险项（@tool、.gdextension、CLI 配置钩子、package.json 脚本）
  app.get<{ Params: { projectId: string } }>(
    "/projects/:projectId/trust-scan",
    async (request, reply) => {
      try {
        const hazards = await projects.scanWorkspaceTrustHazards(request.params.projectId);
        return { hazards };
      } catch (err) {
        return reply
          .code(404)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  // 显式确认信任外部打开或社区 Remix 导入的游戏工程（写入独立 trustedAt，解除受限模式门禁）
  app.post<{ Params: { projectId: string } }>(
    "/projects/:projectId/trust",
    async (request, reply) => {
      try {
        const hazards = await projects.scanWorkspaceTrustHazards(request.params.projectId);
        const updated = await projects.grantWorkspaceTrust(request.params.projectId);
        return { project: updated, hazards };
      } catch (err) {
        return reply
          .code(404)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );
}
