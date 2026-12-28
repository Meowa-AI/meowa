// 注册项目级原生 Git 状态、Unified Diff 审阅、暂存与提交 REST 路由
import type { FastifyInstance } from "fastify";
import { isProjectTrustedToRun } from "../../shared/contracts.js";
import type { RuntimeEventBus } from "../../shared/events.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import type { GitWorkspaceService } from "./git-service.js";

export interface RegisterGitRoutesOptions {
  readonly projects: ProjectRegistry;
  readonly git: GitWorkspaceService;
  readonly events: RuntimeEventBus;
}

function resolveErrStatus(err: unknown, fallback = 400): number {
  const code = (err as { statusCode?: unknown })?.statusCode;
  return typeof code === "number" && code >= 400 && code < 600 ? code : fallback;
}

export function registerGitRoutes(
  app: FastifyInstance,
  options: RegisterGitRoutesOptions,
): void {
  const { projects, git, events } = options;

  app.get<{ Params: { projectId: string } }>(
    "/projects/:projectId/git/status",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      try {
        return await git.getStatus(project.workspacePath);
      } catch (err) {
        return reply
          .code(resolveErrStatus(err))
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  app.get<{
    Params: { projectId: string };
    Querystring: { path?: string; staged?: string };
  }>("/projects/:projectId/git/diff", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    const relPath = request.query.path ?? "";
    const staged = request.query.staged === "1" || request.query.staged === "true";
    try {
      return await git.getFileDiff(project.workspacePath, relPath, staged);
    } catch (err) {
      return reply
        .code(resolveErrStatus(err))
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{
    Params: { projectId: string };
    Body?: { paths?: readonly string[] | "all" };
  }>("/projects/:projectId/git/stage", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      return await git.stageFiles(project.workspacePath, request.body?.paths ?? "all");
    } catch (err) {
      return reply
        .code(resolveErrStatus(err))
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{
    Params: { projectId: string };
    Body?: { paths?: readonly string[] | "all" };
  }>("/projects/:projectId/git/unstage", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      return await git.unstageFiles(project.workspacePath, request.body?.paths ?? "all");
    } catch (err) {
      return reply
        .code(resolveErrStatus(err))
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{
    Params: { projectId: string };
    Body?: { path?: string; untracked?: boolean };
  }>("/projects/:projectId/git/discard", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    if (!isProjectTrustedToRun(project)) {
      return reply.code(409).send({
        error: "安全保护：外部导入工程尚未确认信任，禁止执行丢弃文件操作。",
      });
    }
    const targetPath = request.body?.path ?? "";
    try {
      const status = await git.discardFile(
        project.workspacePath,
        targetPath,
        request.body?.untracked === true,
      );
      events.publish({
        type: "workspace.changed",
        projectId: project.id,
        reason: "undo",
        paths: targetPath ? [targetPath] : [],
        timestamp: Date.now(),
      });
      return status;
    } catch (err) {
      return reply
        .code(resolveErrStatus(err))
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{
    Params: { projectId: string };
    Body?: { message?: string };
  }>("/projects/:projectId/git/commit", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    if (!isProjectTrustedToRun(project)) {
      return reply.code(409).send({
        error: "安全保护：外部导入工程尚未确认信任，禁止执行 Git 提交（防恶意 Git 钩子执行）。",
      });
    }
    try {
      const outcome = await git.commitChanges(project.workspacePath, request.body?.message ?? "");
      const status = await git.getStatus(project.workspacePath);
      events.publish({
        type: "workspace.changed",
        projectId: project.id,
        reason: "coordinator-write",
        paths: [],
        timestamp: Date.now(),
      });
      return { ...outcome, status };
    } catch (err) {
      return reply
        .code(resolveErrStatus(err))
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{ Params: { projectId: string } }>(
    "/projects/:projectId/git/init",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      if (!isProjectTrustedToRun(project)) {
        return reply.code(409).send({
          error: "安全保护：请先确认信任当前工程后再初始化 Git 仓库。",
        });
      }
      try {
        return await git.initRepository(project.workspacePath);
      } catch (err) {
        return reply
          .code(resolveErrStatus(err))
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );
}
