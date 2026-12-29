// 已鉴权本地 Fastify 视频制片与 Range 媒体流路由（/projects/:projectId/videos/* 与 /video-media/*）

import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { VideoProjectPatchOp, VideoQualityPreset } from "@meowa/video-core";
import type { ProjectRegistry } from "../workspace/projects.js";
import type { VideoJobScheduler } from "./job-scheduler.js";
import type { ProjectMediaCatalog } from "./media-catalog.js";
import type { VideoProjectService } from "./project-service.js";

const VIDEO_MEDIA_MIME: Readonly<Record<string, string>> = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".srt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

export interface RegisterVideoRoutesOptions {
  readonly projects: ProjectRegistry;
  readonly mediaCatalog: ProjectMediaCatalog;
  readonly videoProjects: VideoProjectService;
  readonly jobScheduler: VideoJobScheduler;
}

export function registerVideoRoutes(
  app: FastifyInstance,
  options: RegisterVideoRoutesOptions,
): void {
  const { projects, mediaCatalog, videoProjects, jobScheduler } = options;

  app.get<{
    Params: { projectId: string };
    Querystring: { boardId?: string; page?: string; pageSize?: string };
  }>("/projects/:projectId/videos/media-catalog", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    return mediaCatalog.discover(project, {
      ...(request.query.boardId ? { boardId: request.query.boardId } : {}),
      ...(request.query.page ? { page: Number.parseInt(request.query.page, 10) || 1 } : {}),
      ...(request.query.pageSize ? { pageSize: Number.parseInt(request.query.pageSize, 10) || 24 } : {}),
    });
  });

  app.get<{ Params: { projectId: string } }>(
    "/projects/:projectId/videos",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      return {
        projects: await videoProjects.listVideoProjects(project),
        jobs: jobScheduler.listJobs(project.id),
      };
    },
  );

  app.post<{
    Params: { projectId: string };
    Body: {
      slug: string;
      title: string;
      provenance?: "desktop-live" | "web-fixture" | "showcase" | "godot-movie" | "user-import" | "hybrid";
      auditProfile?: "ui-strict" | "game-pv";
      totalSeconds?: number;
      capabilityTier?: "L0" | "L1" | "L2" | "L3";
    };
  }>("/projects/:projectId/videos", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      const bundle = await videoProjects.initVideoProject(project, request.body);
      return bundle;
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get<{ Params: { projectId: string; slug: string } }>(
    "/projects/:projectId/videos/:slug",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      try {
        const bundle = await videoProjects.loadVideoProject(project, request.params.slug);
        const jobs = jobScheduler.listJobs(project.id, bundle.project.slug);
        return { ...bundle, jobs };
      } catch (err) {
        return reply.code(404).send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  app.patch<{
    Params: { projectId: string; slug: string };
    Body: { expectedRevision: number; ops: readonly VideoProjectPatchOp[] };
  }>("/projects/:projectId/videos/:slug", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      return await videoProjects.patchVideoProject(project, {
        slug: request.params.slug,
        expectedRevision: request.body.expectedRevision,
        ops: request.body.ops ?? [],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const code = msg.includes("修订版本冲突") ? 409 : 400;
      return reply.code(code).send({ error: msg });
    }
  });

  app.post<{
    Params: { projectId: string; slug: string };
    Body?: {
      kind?: "render" | "audit";
      locales?: readonly string[];
      quality?: VideoQualityPreset;
      audit?: boolean;
    };
  }>("/projects/:projectId/videos/:slug/jobs", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      const job = await jobScheduler.startJob(project, {
        slug: request.params.slug,
        kind: request.body?.kind ?? "render",
        ...(request.body?.locales ? { locales: request.body.locales } : {}),
        ...(request.body?.quality ? { quality: request.body.quality } : {}),
        audit: request.body?.audit !== false,
      });
      return reply.code(202).send({ job });
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get<{ Params: { projectId: string; jobId: string } }>(
    "/projects/:projectId/videos/jobs/:jobId",
    async (request, reply) => {
      const job = jobScheduler.getJob(request.params.jobId);
      if (!job || job.projectId !== request.params.projectId) {
        return reply.code(404).send({ error: "Video job not found" });
      }
      return { job };
    },
  );

  app.post<{ Params: { projectId: string; jobId: string } }>(
    "/projects/:projectId/videos/jobs/:jobId/cancel",
    async (request, reply) => {
      const job = jobScheduler.getJob(request.params.jobId);
      if (!job || job.projectId !== request.params.projectId) {
        return reply.code(404).send({ error: "Video job not found" });
      }
      return { job: await jobScheduler.cancelJob(job.jobId) };
    },
  );

  app.post<{
    Params: { projectId: string; slug: string };
    Body?: { locale?: string; boardId?: string; revisionId?: string };
  }>("/projects/:projectId/videos/:slug/attach-to-canvas", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      return await jobScheduler.attachDeliveryToCanvas({
        project,
        slug: request.params.slug,
        ...(request.body?.locale ? { locale: request.body.locale } : {}),
        ...(request.body?.boardId ? { boardId: request.body.boardId } : {}),
        ...(request.body?.revisionId ? { revisionId: request.body.revisionId } : {}),
      });
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // 鉴权视频交付媒体流（供渲染层 VideoDeliverableCard 播放 MP4 / 查看审校九宫格 / 下载 SRT，支持 HTTP Range）
  app.get<{
    Params: { projectId: string; slug: string; revisionId: string; fileName: string };
  }>("/video-media/:projectId/:slug/:revisionId/:fileName", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    const absPath = await jobScheduler.resolveSafeDeliveryFile(
      project,
      request.params.slug,
      request.params.revisionId,
      request.params.fileName,
    );
    if (!absPath) return reply.code(404).send({ error: "Video delivery asset not found" });

    const info = await stat(absPath);
    const ext = path.extname(absPath).toLowerCase();
    const contentType = VIDEO_MEDIA_MIME[ext] ?? "application/octet-stream";
    const rangeHeader = request.headers.range;

    if (rangeHeader) {
      const m = /^bytes=(\d+)-(\d*)$/u.exec(rangeHeader.trim());
      if (m) {
        const start = Number.parseInt(m[1]!, 10);
        const end = m[2] ? Math.min(info.size - 1, Number.parseInt(m[2], 10)) : info.size - 1;
        if (start <= end && start < info.size) {
          reply.code(206);
          reply.header("Content-Type", contentType);
          reply.header("Content-Range", `bytes ${start}-${end}/${info.size}`);
          reply.header("Accept-Ranges", "bytes");
          reply.header("Content-Length", String(end - start + 1));
          reply.header("Cache-Control", "no-store");
          return reply.send(createReadStream(absPath, { start, end }));
        }
      }
    }

    reply.header("Content-Type", contentType);
    reply.header("Accept-Ranges", "bytes");
    reply.header("Content-Length", String(info.size));
    reply.header("Cache-Control", "no-store");
    return reply.send(createReadStream(absPath));
  });
}
