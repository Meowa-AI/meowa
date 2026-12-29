// 注册项目级 Canonical 画布、双向 GDD/数值表、分层源工程无头烘焙与云画布导入 REST 路由
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { MeowaSplitSourceManifest } from "@meowa/godot-exporters";
import type {
  CanonicalCanvasBoard,
  GameDataTableDocument,
} from "../../shared/canvas-contract.js";
import type { LocalFirstCloudSyncEngine } from "../meowa-cloud/local-first-sync.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import { assertRealPathInsideWorkspace } from "../workspace/write-coordinator.js";
import {
  parseDelimitedTextToTable,
  type CanvasWorkspaceService,
} from "./canvas-service.js";

export interface RegisterCanvasRoutesOptions {
  readonly projects: ProjectRegistry;
  readonly canvasService: CanvasWorkspaceService;
  readonly localFirstSync?: LocalFirstCloudSyncEngine;
}

export function registerCanvasRoutes(
  app: FastifyInstance,
  options: RegisterCanvasRoutesOptions,
): void {
  const { projects, canvasService, localFirstSync } = options;

  app.get<{ Params: { projectId: string } }>(
    "/projects/:projectId/canvas/boards",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      return { boards: await canvasService.listOrInitBoards(project) };
    },
  );

  // 单项目多画布：新建画布（若工程已绑定云端 Game，自动在云端追加独立画布并建立双向映射）
  app.post<{
    Params: { projectId: string };
    Body?: { title?: string; syncCloud?: boolean };
  }>("/projects/:projectId/canvas/boards", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      const board = await canvasService.createBoard(project, request.body);
      return { board };
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // 单项目多画布：重命名画布（自动同步云端 PATCH /api/games/:gameId/canvases/:canvasId）
  app.patch<{
    Params: { projectId: string; boardId: string };
    Body: { title: string };
  }>("/projects/:projectId/canvas/boards/:boardId", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      const board = await canvasService.renameBoard(
        project,
        request.params.boardId,
        request.body?.title ?? "",
      );
      return { board };
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // 单项目多画布：持久化画布标签排序并同步云端 PUT /api/games/:gameId/canvases/order
  app.put<{
    Params: { projectId: string };
    Body: { boardIds: readonly string[] };
  }>("/projects/:projectId/canvas/boards-order", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      const boards = await canvasService.reorderBoards(project, request.body?.boardIds ?? []);
      return { boards };
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // 单项目多画布：删除额外画布板（至少保留一块画布，云端画布同步删除）
  app.delete<{ Params: { projectId: string; boardId: string } }>(
    "/projects/:projectId/canvas/boards/:boardId",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      try {
        return await canvasService.deleteBoard(project, request.params.boardId);
      } catch (err) {
        return reply
          .code(409)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  // 从云端 Game 一次性同步拉取该项目的全部多画布标签页
  app.post<{ Params: { projectId: string } }>(
    "/projects/:projectId/canvas/sync-game-canvases",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      if (!localFirstSync) return reply.code(503).send({ error: "Local-First sync engine not active" });
      try {
        const res = await localFirstSync.syncGameCanvasesForProject(project);
        return {
          gameId: res?.gameId ?? null,
          project: res?.project ?? project,
          boards: await canvasService.listOrInitBoards(res?.project ?? project),
        };
      } catch (err) {
        return reply
          .code(400)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  // 网页版同款体验：拖拽或粘贴本地图片/音频直接落盘并放置到无限画布世界坐标
  app.post<{
    Params: { projectId: string; boardId: string };
    Body: {
      filename: string;
      mimeType: string;
      base64Data: string;
      worldX: number;
      worldY: number;
      width?: number;
      height?: number;
      sampling?: "nearest" | "linear";
    };
  }>("/projects/:projectId/canvas/boards/:boardId/import-media", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      return await canvasService.importDroppedMediaToBoard({
        project,
        boardId: request.params.boardId,
        ...request.body,
      });
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get<{ Params: { projectId: string; boardId: string } }>(
    "/projects/:projectId/canvas/boards/:boardId",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      try {
        return { board: await canvasService.getBoard(project, request.params.boardId) };
      } catch (err) {
        return reply
          .code(404)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  app.put<{
    Params: { projectId: string; boardId: string };
    Body: { board: CanonicalCanvasBoard; expectedSha256?: string };
  }>("/projects/:projectId/canvas/boards/:boardId", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      return await canvasService.saveBoard(
        project,
        request.body.board,
        request.body.expectedSha256,
      );
    } catch (err) {
      return reply
        .code(409)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get<{
    Params: { projectId: string };
    Querystring: { path: string };
  }>("/projects/:projectId/canvas/document", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      return await canvasService.readBoundDocument(project, request.query.path);
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.put<{
    Params: { projectId: string };
    Body: {
      relativePath: string;
      content: string;
      expectedSha256?: string;
      boardId?: string;
    };
  }>("/projects/:projectId/canvas/document", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      return await canvasService.writeBoundDocument({
        project,
        relativePath: request.body.relativePath,
        content: request.body.content,
        expectedSha256: request.body.expectedSha256,
        boardId: request.body.boardId,
      });
    } catch (err) {
      return reply
        .code(409)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get<{
    Params: { projectId: string };
    Querystring: { path: string };
  }>("/projects/:projectId/canvas/table", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      return await canvasService.readBoundTable(project, request.query.path);
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.put<{
    Params: { projectId: string };
    Body: {
      relativePath: string;
      table?: GameDataTableDocument;
      delimitedText?: string;
      delimiter?: "," | "\t";
      derivedCsvPath?: string;
      expectedSha256?: string;
      boardId?: string;
    };
  }>("/projects/:projectId/canvas/table", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      const tableDoc =
        request.body.table ??
        parseDelimitedTextToTable(
          request.body.delimitedText ?? "",
          undefined,
          request.body.delimiter ?? ",",
        );
      return await canvasService.writeBoundTable({
        project,
        relativePath: request.body.relativePath,
        table: tableDoc,
        derivedCsvPath: request.body.derivedCsvPath,
        expectedSha256: request.body.expectedSha256,
        boardId: request.body.boardId,
      });
    } catch (err) {
      return reply
        .code(409)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get<{ Params: { projectId: string; assetId: string } }>(
    "/projects/:projectId/canvas/sources/:assetId",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      const loaded = await canvasService.readSplitSource(project, request.params.assetId);
      if (!loaded) return reply.code(404).send({ error: "Source asset not found" });
      return loaded;
    },
  );

  app.put<{
    Params: { projectId: string; assetId: string };
    Body: {
      manifest: MeowaSplitSourceManifest;
      companionFilesBase64?: Record<string, string>;
    };
  }>("/projects/:projectId/canvas/sources/:assetId", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      return await canvasService.saveSplitSource({
        project,
        assetId: request.params.assetId,
        manifest: request.body.manifest,
        companionFilesBase64: request.body.companionFilesBase64,
      });
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{
    Params: { projectId: string; assetId: string };
    Body: {
      manifest: MeowaSplitSourceManifest;
      companionFilesBase64?: Record<string, string>;
    };
  }>("/projects/:projectId/canvas/sources/:assetId/compile", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      return await canvasService.saveSplitSourceAndCompile({
        project,
        assetId: request.params.assetId,
        manifest: request.body.manifest,
        companionFilesBase64: request.body.companionFilesBase64,
      });
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{
    Params: { projectId: string };
    Body: {
      relativePath: string;
      applyFix?: boolean;
    };
  }>("/projects/:projectId/canvas/pixel-check", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      return await canvasService.checkOrFixWorkspacePixelArt({
        project,
        relativePath: request.body.relativePath,
        applyFix: request.body.applyFix === true,
      });
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{
    Params: { projectId: string };
    Body: { cloudProjectId: string };
  }>("/projects/:projectId/canvas/import-cloud", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      const board = await canvasService.importCloudProjectToBoard(
        project,
        request.body.cloudProjectId,
      );
      return { board };
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{
    Params: { projectId: string };
    Body: {
      draftId: string;
      active: boolean;
      kind?: "canvas-draft" | "workshop-draft";
      targetPath?: string;
      description?: string;
    };
  }>("/projects/:projectId/canvas/draft-state", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    const body = request.body;
    canvasService.setDraftStatus(
      project.id,
      body.draftId,
      body.active
        ? {
            kind: body.kind ?? "workshop-draft",
            targetPath: body.targetPath ?? ".meowa/canvas/boards/main.json",
            description: body.description ?? "画布或子工坊存在尚未保存的草稿修改",
          }
        : null,
    );
    return { ok: true };
  });

  // 手动立即将本地画布推送回网页版云端（带 SHA-256 秒传去重与乐观锁三方合并）
  app.post<{ Params: { projectId: string; boardId: string } }>(
    "/projects/:projectId/canvas/boards/:boardId/sync-cloud",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      if (!localFirstSync) return reply.code(503).send({ error: "Local-First sync engine not active" });
      try {
        const board = await localFirstSync.syncBoardToCloudNow(project, request.params.boardId);
        return { board };
      } catch (err) {
        return reply
          .code(409)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  // 从网页版云端拉取最新画布节点增量合并至本地画布
  app.post<{ Params: { projectId: string; boardId: string } }>(
    "/projects/:projectId/canvas/boards/:boardId/pull-cloud",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      if (!localFirstSync) return reply.code(503).send({ error: "Local-First sync engine not active" });
      try {
        const board = await localFirstSync.pullBoardFromCloud(project, request.params.boardId);
        return { board };
      } catch (err) {
        return reply
          .code(400)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  // 双击云端节点打开工坊时，按需将本地 CAS 或云端原始图像/音频水合进 .meowa/sources/<elementId>/
  app.post<{
    Params: { projectId: string; boardId: string };
    Body: { elementId: string };
  }>("/projects/:projectId/canvas/boards/:boardId/hydrate-node", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      return await canvasService.hydrateSplitSourceFromCloudNode(
        project,
        request.params.boardId,
        request.body.elementId,
      );
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // 本地工作区媒体文件 0ms 零延迟预览流（供画布卡片渲染本地已烘焙贴图与音频，强制限制在工程根目录内）
  app.get<{
    Params: { projectId: string };
    Querystring: { path: string };
  }>("/workspace-media/:projectId", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      const cleanRel = (request.query.path ?? "").replace(/^res:\/\//iu, "").replace(/^\/+/u, "");
      const { targetFullPath } = await assertRealPathInsideWorkspace(
        project.workspacePath,
        cleanRel,
      );
      const ext = path.extname(targetFullPath).toLowerCase();
      const mimeMap: Record<string, string> = {
        ".png": "image/png",
        ".webp": "image/webp",
        ".gif": "image/gif",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".wav": "audio/wav",
        ".ogg": "audio/ogg",
        ".mp3": "audio/mpeg",
        ".mp4": "video/mp4",
      };
      const mime = mimeMap[ext];
      if (!mime) {
        return reply.code(403).send({ error: "Unsupported workspace preview media extension" });
      }
      const bytes = await readFile(targetFullPath);
      return reply.type(mime).header("cache-control", "no-cache").send(bytes);
    } catch (err) {
      return reply
        .code(404)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });
}
