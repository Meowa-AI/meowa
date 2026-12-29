// 注册项目级 Web / HTML5 / Godot WebGL 实时预览与自动化试玩 REST 路由
import type { FastifyInstance } from "fastify";
import { isProjectTrustedToRun } from "../../shared/contracts.js";
import type { StartWebPreviewRequest, WebPlaytestStep } from "../../shared/web-preview.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import { analyzeProjectPreviewCapabilities } from "./project-preview-analyzer.js";
import type { WebPreviewManager } from "./web-preview-service.js";

export interface RegisterWebPreviewRoutesOptions {
  readonly projects: ProjectRegistry;
  readonly webPreviews: WebPreviewManager;
}

export function registerWebPreviewRoutes(
  app: FastifyInstance,
  options: RegisterWebPreviewRoutesOptions,
): void {
  const { projects, webPreviews } = options;

  // 纯只读项目预览能力自动分析接口（供游戏预览标签页自动识别 Web / Godot 与候选目录）
  app.get<{ Params: { projectId: string } }>(
    "/projects/:projectId/preview-analysis",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      return analyzeProjectPreviewCapabilities(project);
    },
  );

  app.get<{ Params: { projectId: string } }>(
    "/projects/:projectId/web-preview/status",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      return webPreviews.getStatus(project.id);
    },
  );

  app.post<{
    Params: { projectId: string };
    Body?: StartWebPreviewRequest;
  }>("/projects/:projectId/web-preview/start", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      // 仅当调用方显式携带 trustUntrustedScripts=true 时才授予工作区脚本信任；严禁对 opened 工程静默放行
      if (request.body?.trustUntrustedScripts === true) {
        await projects.grantWorkspaceTrust(project.id);
      }
      const latestProject = projects.get(project.id) ?? project;
      return await webPreviews.startPreview(latestProject, request.body ?? {});
    } catch (err) {
      return reply
        .code(409)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{ Params: { projectId: string } }>(
    "/projects/:projectId/web-preview/stop",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      return webPreviews.stopPreview(project.id);
    },
  );

  app.post<{ Params: { projectId: string } }>(
    "/projects/:projectId/web-preview/reload",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      return webPreviews.reloadPreview(project.id);
    },
  );

  app.get<{
    Params: { projectId: string };
    Querystring: { limit?: string };
  }>("/projects/:projectId/web-preview/diagnostics", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    const limit = Number(request.query.limit ?? 80) || 80;
    return { diagnostics: webPreviews.getDiagnostics(project.id, limit) };
  });

  app.post<{
    Params: { projectId: string };
    Body?: { steps?: readonly WebPlaytestStep[] };
  }>("/projects/:projectId/web-preview/playtest", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    // 来自外部导入或社区 Remix 且尚未确认信任的工程禁止自动执行试玩
    if (project.origin === "imported" && !isProjectTrustedToRun(project)) {
      return reply
        .code(403)
        .send({ error: "外部导入工程尚未确认信任，已阻止自动试玩执行。" });
    }
    try {
      return await webPreviews.runPlaytest(project, request.body?.steps ?? []);
    } catch (err) {
      return reply
        .code(409)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });
}
