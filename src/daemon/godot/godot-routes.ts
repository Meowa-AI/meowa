// 注册全局引擎配置与项目级 Godot 4.6 实时预览、子工程扫描、无头冒烟检查与外部编辑器跳转 REST 路由
import type { FastifyInstance } from "fastify";
import { isProjectTrustedToRun } from "../../shared/contracts.js";
import type { GodotPreviewBounds, GodotPreviewMode } from "../../shared/godot.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import type { GodotPreviewManager } from "./godot-service.js";

export interface RegisterGodotRoutesOptions {
  readonly projects: ProjectRegistry;
  readonly godotPreviews: GodotPreviewManager;
}

export function registerGodotRoutes(
  app: FastifyInstance,
  options: RegisterGodotRoutesOptions,
): void {
  const { projects, godotPreviews } = options;

  // 全局引擎路径查询与自定义覆盖（支持切换到 .NET Mono 版或自定义 Godot 4.6 路径）
  app.get("/engines/godot", async () => godotPreviews.getEngineSettings());

  app.put<{ Body?: { configuredPath?: string | null } }>(
    "/engines/godot",
    async (request, reply) => {
      try {
        return await godotPreviews.updateEngineSettings(request.body?.configuredPath ?? null);
      } catch (err) {
        return reply
          .code(400)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  app.get<{ Params: { projectId: string } }>(
    "/projects/:projectId/godot/status",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      return godotPreviews.getStatus(project.id);
    },
  );

  app.get<{ Params: { projectId: string } }>(
    "/projects/:projectId/godot/projects",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      const candidates = await godotPreviews.discoverProjects(project.workspacePath);
      return { projects: candidates };
    },
  );

    app.post<{ Params: { projectId: string } }>(
    "/projects/:projectId/godot/init",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      try {
        // 初始化纯静态起步 project.godot 与 main.tscn（不启动引擎二进制，不自动解锁代码执行信任）
        return await godotPreviews.initStarterProject({
          projectId: project.id,
          workspaceRoot: project.workspacePath,
          projectName: project.name,
        });
      } catch (cause) {
        return reply
          .code(400)
          .send({ error: cause instanceof Error ? cause.message : String(cause) });
      }
    },
  );

  app.post<{
    Params: { projectId: string };
    Body?: {
      projectRoot?: string;
      scenePath?: string;
      bounds?: GodotPreviewBounds;
      mode?: GodotPreviewMode;
      detached?: boolean;
      locale?: string;
    };
  }>("/projects/:projectId/godot/run", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    if (!isProjectTrustedToRun(project)) {
      return reply.code(409).send({
        error:
          "安全保护：当前外部或导入工程尚未确认信任（防 @tool 脚本与 GDExtension 原生库自动执行），请先确认信任后再启动 Godot 预览。",
      });
    }
    try {
      const body = request.body ?? {};
      const validMode: GodotPreviewMode | undefined =
        body.mode === "stream" || body.mode === "native-hwnd" || body.mode === "detached"
          ? body.mode
          : undefined;
      return await godotPreviews.startPreview({
        projectId: project.id,
        workspaceRoot: project.workspacePath,
        ...(typeof body.projectRoot === "string" ? { projectRoot: body.projectRoot } : {}),
        ...(typeof body.scenePath === "string" ? { scenePath: body.scenePath } : {}),
        ...(body.bounds &&
        typeof body.bounds.width === "number" &&
        typeof body.bounds.height === "number"
          ? { bounds: { width: body.bounds.width, height: body.bounds.height } }
          : {}),
        ...(validMode ? { mode: validMode } : {}),
        ...(typeof body.locale === "string" ? { locale: body.locale } : {}),
        detached: body.detached === true,
      });
    } catch (cause) {
      return reply
        .code(409)
        .send({ error: cause instanceof Error ? cause.message : String(cause) });
    }
  });

  app.get<{ Params: { projectId: string } }>(
    "/projects/:projectId/godot/capture-jpeg",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      const jpeg = await godotPreviews.capturePreviewFrameJpegBuffer(project.id);
      if (!jpeg) return reply.code(204).send();
      return reply.type("image/jpeg").header("cache-control", "no-store").send(jpeg);
    },
  );

  app.post<{ Params: { projectId: string } }>(
    "/projects/:projectId/godot/stop",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      return godotPreviews.stopPreview(project.id);
    },
  );

  app.post<{
    Params: { projectId: string };
    Body?: { projectRoot?: string; scenePath?: string; frames?: number };
  }>("/projects/:projectId/godot/smoke-check", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    if (!isProjectTrustedToRun(project)) {
      return reply.code(409).send({
        error: "安全保护：当前外部或导入工程尚未确认信任，已阻止启动无头 Godot 引擎进程。",
      });
    }
    try {
      const body = request.body ?? {};
      return await godotPreviews.runHeadlessSmokeCheck({
        projectId: project.id,
        workspaceRoot: project.workspacePath,
        ...(typeof body.projectRoot === "string" ? { projectRoot: body.projectRoot } : {}),
        ...(typeof body.scenePath === "string" ? { scenePath: body.scenePath } : {}),
        ...(typeof body.frames === "number" ? { frames: body.frames } : {}),
      });
    } catch (cause) {
      return reply
        .code(409)
        .send({ error: cause instanceof Error ? cause.message : String(cause) });
    }
  });

  app.get<{
    Params: { projectId: string };
    Querystring: { limit?: string };
  }>("/projects/:projectId/godot/diagnostics", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    const limit = Number(request.query.limit ?? 100) || 100;
    return { entries: godotPreviews.getDiagnostics(project.id, limit) };
  });

  app.post<{
    Params: { projectId: string };
    Body?: { projectRoot?: string; scenePath?: string; scriptPath?: string; line?: number };
  }>("/projects/:projectId/godot/open-editor", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    if (!isProjectTrustedToRun(project)) {
      return reply.code(409).send({
        error: "安全保护：当前外部或导入工程尚未确认信任，已阻止启动外部 Godot 编辑器。",
      });
    }
    try {
      const body = request.body ?? {};
      return await godotPreviews.openInExternalGodot({
        projectId: project.id,
        workspaceRoot: project.workspacePath,
        ...(typeof body.projectRoot === "string" ? { projectRoot: body.projectRoot } : {}),
        ...(typeof body.scenePath === "string" ? { scenePath: body.scenePath } : {}),
        ...(typeof body.scriptPath === "string" ? { scriptPath: body.scriptPath } : {}),
        ...(typeof body.line === "number" ? { line: body.line } : {}),
      });
    } catch (cause) {
      return reply
        .code(409)
        .send({ error: cause instanceof Error ? cause.message : String(cause) });
    }
  });
}
