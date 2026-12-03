// 注册项目级 Canonical 画布、双向 GDD/数值表、分层源工程无头烘焙与云画布导入 REST 路由
import type { FastifyInstance } from "fastify";
import type { MeowaSplitSourceManifest } from "@meowa/godot-exporters";
import type {
  CanonicalCanvasBoard,
  GameDataTableDocument,
} from "../../shared/canvas-contract.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import {
  parseDelimitedTextToTable,
  type CanvasWorkspaceService,
} from "./canvas-service.js";

export interface RegisterCanvasRoutesOptions {
  readonly projects: ProjectRegistry;
  readonly canvasService: CanvasWorkspaceService;
}

export function registerCanvasRoutes(
  app: FastifyInstance,
  options: RegisterCanvasRoutesOptions,
): void {
  const { projects, canvasService } = options;

  app.get<{ Params: { projectId: string } }>(
    "/projects/:projectId/canvas/boards",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      return { boards: await canvasService.listOrInitBoards(project) };
    },
  );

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
}
