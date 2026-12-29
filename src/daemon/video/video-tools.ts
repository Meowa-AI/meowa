// 面向内置 Pi 与四大 BYOS CLI 统一暴露的 6 个严格读写分离视频 MCP 工具（经 BM25 tool_search 渐进暴露）
// 绝不用复合工具的 action 参数混淆只读与写入权限，确保 Plan / Review / trustedAt 安全拦截 100% 生效。

import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { VideoProjectPatchOp } from "@meowa/video-core";
import type { ProjectState } from "../../shared/contracts.js";
import type { RegisteredMeowaTool } from "../mcp/mcp-hub.js";
import type { VideoJobScheduler } from "./job-scheduler.js";
import type { ProjectMediaCatalog } from "./media-catalog.js";
import type { VideoProjectService } from "./project-service.js";

function jsonResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
    details: payload,
  };
}

export function createVideoRegisteredTools(
  project: ProjectState,
  deps: {
    readonly mediaCatalog: ProjectMediaCatalog;
    readonly videoProjects: VideoProjectService;
    readonly jobScheduler: VideoJobScheduler;
  },
): RegisteredMeowaTool[] {
  return [
    // 1. 只读：分页盘点画布与工程素材并评估演出能力等级 (L0-L3)
    {
      readOnlySafe: true,
      definition: defineTool({
        name: "video_discover_media",
        label: "Discover Canvas & Project Media for Video",
        description:
          "Paginated discovery of InfiniteCanvas assets (sprites with frameGrid/nearest sampling, maps, VFX, audio, paperdoll, GDD docs, data tables) and workspace scenes, returning L0-L3 trailer capability tier and asset gaps.",
        parameters: Type.Object({
          boardId: Type.Optional(Type.String({ description: "Optional canvas board ID to scope search." })),
          kindFilter: Type.Optional(
            Type.Union([
              Type.Literal("character-sheet"),
              Type.Literal("static-image"),
              Type.Literal("vfx-sheet"),
              Type.Literal("map-or-parallax"),
              Type.Literal("paperdoll"),
              Type.Literal("ui"),
              Type.Literal("audio"),
              Type.Literal("video"),
              Type.Literal("gdd-doc"),
              Type.Literal("data-table"),
              Type.Literal("scene-entry"),
            ]),
          ),
          selectedElementIds: Type.Optional(Type.Array(Type.String())),
          page: Type.Optional(Type.Integer({ minimum: 1 })),
          pageSize: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          const result = await deps.mediaCatalog.discover(project, {
            ...(input.boardId ? { boardId: input.boardId } : {}),
            ...(input.kindFilter ? { kindFilter: input.kindFilter } : {}),
            ...(input.selectedElementIds ? { selectedElementIds: input.selectedElementIds } : {}),
            ...(input.page ? { page: input.page } : {}),
            ...(input.pageSize ? { pageSize: input.pageSize } : {}),
          });
          return jsonResult(result);
        },
      }),
    },

    // 2. 只读：读取视频工程列表或指定视频工程完整状态（含分镜、演出语义、槽位、语种覆盖与资产过期检测）
    {
      readOnlySafe: true,
      definition: defineTool({
        name: "video_project_read",
        label: "Read Video Project & Shot Plan",
        description:
          "List video projects in .meowa/videos/ or inspect one video project (project.json, shot-plan.json, performance.json, slots.json, locale overlays, stale canvas asset hashes).",
        parameters: Type.Object({
          slug: Type.Optional(
            Type.String({ description: "Video project slug. Omit to list all video projects in this workspace." }),
          ),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          if (!input.slug) {
            return jsonResult({
              projects: await deps.videoProjects.listVideoProjects(project),
            });
          }
          return jsonResult(await deps.videoProjects.loadVideoProject(project, input.slug));
        },
      }),
    },

    // 3. 只读：查询异步视频任务进度、四态质检报告与抽帧审校图路径
    {
      readOnlySafe: true,
      definition: defineTool({
        name: "video_job_inspect",
        label: "Inspect Video Render/Audit Job",
        description:
          "Check async video job status, progress, deliverables (MP4/SRT/contact-sheet grids), and 4-state audit report (PASS/WARN/FAIL/NOT_CHECKED).",
        parameters: Type.Object({
          jobId: Type.Optional(Type.String({ description: "Specific jobId to inspect." })),
          slug: Type.Optional(Type.String({ description: "Optional video project slug to list recent jobs." })),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          if (input.jobId) {
            const job = deps.jobScheduler.getJob(input.jobId);
            if (!job || job.projectId !== project.id) {
              throw new Error(`找不到视频任务 ${input.jobId}`);
            }
            return jsonResult({ job });
          }
          return jsonResult({
            jobs: deps.jobScheduler.listJobs(project.id, input.slug),
          });
        },
      }),
    },

    // 4. 写入：初始化或携带 expectedRevision 乐观锁原子修改视频脚本、分镜、演出语义、槽位与语种覆盖
    {
      readOnlySafe: false,
      definition: defineTool({
        name: "video_project_patch",
        label: "Create or Patch Video Project Script",
        description:
          "Initialize a new bilingual video project in .meowa/videos/<slug>/ or atomically patch clips (by clipId, never array index), shots, PerformanceSpec, slots, and locale overlays with optimistic expectedRevision locking.",
        parameters: Type.Object({
          slug: Type.String({ description: "Video project slug (lowercase alphanumeric, hyphen, underscore)." }),
          initIfMissing: Type.Optional(
            Type.Object({
              title: Type.String(),
              provenance: Type.Optional(
                Type.Union([
                  Type.Literal("desktop-live"),
                  Type.Literal("web-fixture"),
                  Type.Literal("showcase"),
                  Type.Literal("godot-movie"),
                  Type.Literal("user-import"),
                  Type.Literal("hybrid"),
                ]),
              ),
              auditProfile: Type.Optional(Type.Union([Type.Literal("ui-strict"), Type.Literal("game-pv")])),
              totalSeconds: Type.Optional(Type.Number({ minimum: 3, maximum: 300 })),
              capabilityTier: Type.Optional(
                Type.Union([Type.Literal("L0"), Type.Literal("L1"), Type.Literal("L2"), Type.Literal("L3")]),
              ),
            }),
          ),
          expectedRevision: Type.Optional(
            Type.Integer({ minimum: 1, description: "Required when applying ops to an existing video project." }),
          ),
          ops: Type.Optional(
            Type.Array(Type.Record(Type.String(), Type.Unknown()), {
              description:
                "Declarative patch operations (set-meta, upsert-clip, update-clip, delete-clip, split-clip, upsert-shot, delete-shot, upsert-performance, upsert-slot, upsert-locale-overlay, set-intentional-flashes, set-semantic-beats).",
            }),
          ),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          let current;
          if (input.initIfMissing) {
            current = await deps.videoProjects.initVideoProject(project, {
              slug: input.slug,
              ...input.initIfMissing,
            });
            if (!input.ops || input.ops.length === 0) {
              return jsonResult({
                slug: current.project.slug,
                revision: current.project.revision,
                locales: current.project.locales,
                shots: current.shotPlan.shots.length,
              });
            }
          }
          const expectedRevision = input.expectedRevision ?? current?.project.revision;
          if (typeof expectedRevision !== "number") {
            throw new Error("修改已有视频工程时必须传入 expectedRevision 防止并发覆盖");
          }
          const updated = await deps.videoProjects.patchVideoProject(project, {
            slug: input.slug,
            expectedRevision,
            ops: (input.ops ?? []) as unknown as readonly VideoProjectPatchOp[],
          });
          return jsonResult({
            slug: updated.project.slug,
            revision: updated.project.revision,
            locales: updated.project.locales,
            shots: updated.shotPlan.shots.length,
            staleAssets: updated.staleAssets,
          });
        },
      }),
    },

    // 5. 写入：启动持久化异步渲染/质检任务（默认 720p 中英双语 + 4 态质检 + 抽帧审校图），立即返回 jobId
    {
      readOnlySafe: false,
      definition: defineTool({
        name: "video_job_start",
        label: "Start Async Video Render/Audit Job",
        description:
          "Enqueue a persistent async video job (render/audit) using a frozen immutable RenderManifest. Defaults to 720p bilingual draft with 4-state flicker/locale audit and proof contact sheets. Returns jobId immediately.",
        parameters: Type.Object({
          slug: Type.String(),
          kind: Type.Optional(
            Type.Union([Type.Literal("render"), Type.Literal("audit")]),
          ),
          locales: Type.Optional(
            Type.Array(Type.String(), { description: "Target locales (defaults to all project locales, e.g. ['zh-CN','en'])." }),
          ),
          quality: Type.Optional(
            Type.Union([Type.Literal("720p"), Type.Literal("1080p"), Type.Literal("1440p")]),
          ),
          audit: Type.Optional(Type.Boolean()),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          const job = await deps.jobScheduler.startJob(project, {
            slug: input.slug,
            kind: input.kind ?? "render",
            ...(input.locales ? { locales: input.locales } : {}),
            ...(input.quality ? { quality: input.quality } : {}),
            audit: input.audit !== false,
          });
          return jsonResult({ job });
        },
      }),
    },

    // 6. 写入：流式将已完成交付视频回写至 InfiniteCanvas video 节点
    {
      readOnlySafe: false,
      definition: defineTool({
        name: "video_attach_to_canvas",
        label: "Attach Rendered Video to InfiniteCanvas",
        description:
          "Stream a completed rendered MP4 delivery into local CAS, extract a poster thumbnail, and atomically place it as a Canonical 'video' node on InfiniteCanvas.",
        parameters: Type.Object({
          slug: Type.String(),
          locale: Type.Optional(Type.String()),
          boardId: Type.Optional(Type.String({ description: "Target board ID (defaults to 'main')." })),
          revisionId: Type.Optional(Type.String()),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          const attached = await deps.jobScheduler.attachDeliveryToCanvas({
            project,
            slug: input.slug,
            ...(input.locale ? { locale: input.locale } : {}),
            ...(input.boardId ? { boardId: input.boardId } : {}),
            ...(input.revisionId ? { revisionId: input.revisionId } : {}),
          });
          return jsonResult(attached);
        },
      }),
    },
  ];
}
