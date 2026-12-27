// 个人素材库（跨项目本地优先）REST 路由与强鉴权不可变 CAS 媒体流端点
import type { FastifyInstance, FastifyReply } from "fastify";
import type {
  ApplyProjectLibraryUpdateRequest,
  IngestFromCanvasElementRequest,
  IngestFromCloudItemRequest,
  IngestFromWorkspaceRequest,
  IngestUploadedFilesRequest,
  LibraryItemKind,
  MaterializeLibraryItemRequest,
  PatchLibraryItemRequest,
} from "../../shared/library-contract.js";
import { UnreadableStoreError } from "../infra/stored.js";
import { OptimisticConcurrencyError } from "../workspace/write-coordinator.js";
import {
  LibraryUntrustedProjectError,
  type PersonalLibraryService,
} from "./library-service.js";
import { LibraryNotFoundError, LibraryValidationError } from "./library-store.js";

export interface RegisterPersonalLibraryRoutesOptions {
  readonly libraryService: PersonalLibraryService;
}

function mapLibraryErrorToHttp(err: unknown, reply: FastifyReply) {
  if (err instanceof UnreadableStoreError) {
    return reply.code(409).send({
      error: err.message,
      code: "UNREADABLE_STORE",
    });
  }
  if (err instanceof LibraryUntrustedProjectError) {
    return reply.code(403).send({
      error: err.message,
      code: err.code,
    });
  }
  if (err instanceof LibraryNotFoundError) {
    return reply.code(404).send({
      error: err.message,
      code: "LIBRARY_NOT_FOUND",
    });
  }
  if (err instanceof LibraryValidationError) {
    return reply.code(400).send({
      error: err.message,
      code: "LIBRARY_VALIDATION_ERROR",
    });
  }
  if (err instanceof OptimisticConcurrencyError) {
    return reply.code(409).send({
      error: err.message,
      code: "OPTIMISTIC_CONCURRENCY_CONFLICT",
    });
  }
  return reply.code(400).send({
    error: err instanceof Error ? err.message : String(err),
  });
}

export function registerPersonalLibraryRoutes(
  app: FastifyInstance,
  options: RegisterPersonalLibraryRoutesOptions,
): void {
  const { libraryService } = options;
  const { store } = libraryService;

  // 1. 获取存储状态、目录位置、只读保护告警与分组列表
  app.get("/library/status", async () => ({
    status: await store.getStorageStatus(),
  }));

  // 2. 迁移或重置个人素材库存储目录（传 { targetDir: null } 迁回默认 <dataDir>/library）
  app.put<{ Body: { targetDir: string | null } }>("/library/location", async (request, reply) => {
    try {
      const status = await store.relocateLibraryDir(request.body?.targetDir ?? null);
      return { ok: true, status };
    } catch (err) {
      return mapLibraryErrorToHttp(err, reply);
    }
  });

  // 3. 手动触发引用计数垃圾回收与过期回收站清理
  app.post("/library/gc", async (_request, reply) => {
    try {
      const result = await store.runGarbageCollection();
      const status = await store.getStorageStatus();
      return { ok: true, ...result, status };
    } catch (err) {
      return mapLibraryErrorToHttp(err, reply);
    }
  });

  // 4. 用户分组管理
  app.post<{ Body: { name: string } }>("/library/folders", async (request, reply) => {
    try {
      const folder = await store.createFolder(request.body?.name ?? "");
      return { folder, folders: store.listFolders() };
    } catch (err) {
      return mapLibraryErrorToHttp(err, reply);
    }
  });

  app.delete<{ Params: { folderId: string } }>(
    "/library/folders/:folderId",
    async (request, reply) => {
      try {
        await store.deleteFolder(request.params.folderId);
        return { ok: true, folders: store.listFolders() };
      } catch (err) {
        return mapLibraryErrorToHttp(err, reply);
      }
    },
  );

  // 5. 检索个人素材库条目列表
  app.get<{
    Querystring: {
      kind?: LibraryItemKind | "all";
      query?: string;
      tag?: string;
      folderId?: string;
      trash?: string;
    };
  }>("/library/items", async (request) => {
    const onlyDeleted = request.query.trash === "1";
    return {
      items: store.listItems({
        kind: request.query.kind,
        query: request.query.query,
        tag: request.query.tag,
        folderId: request.query.folderId,
        onlyDeleted,
      }),
      unreadable: store.isUnreadable(),
    };
  });

  // 6. 单条目详情
  app.get<{ Params: { itemId: string } }>("/library/items/:itemId", async (request, reply) => {
    const item = store.getItem(request.params.itemId, { allowDeleted: true });
    if (!item) {
      return reply.code(404).send({ error: "Library item not found" });
    }
    return { item };
  });

  // 7. 通过前端文件选择或拖拽上传二进制收藏入库（或传 replaceItemId 覆盖发布新版本）
  app.post<{ Body: IngestUploadedFilesRequest }>("/library/items/upload", async (request, reply) => {
    try {
      const item = await libraryService.ingestUploadedFiles(request.body);
      return { ok: true, item };
    } catch (err) {
      return mapLibraryErrorToHttp(err, reply);
    }
  });

  // 8. 从游戏工程工作区相对路径只读收藏入库
  app.post<{ Body: IngestFromWorkspaceRequest }>(
    "/library/items/ingest-workspace",
    async (request, reply) => {
      try {
        const item = await libraryService.ingestFromWorkspace(request.body);
        return { ok: true, item };
      } catch (err) {
        return mapLibraryErrorToHttp(err, reply);
      }
    },
  );

  // 9. 从无限画布节点一键收藏入库
  app.post<{ Body: IngestFromCanvasElementRequest }>(
    "/library/items/ingest-canvas",
    async (request, reply) => {
      try {
        const item = await libraryService.ingestFromCanvasElement(request.body);
        return { ok: true, item };
      } catch (err) {
        return mapLibraryErrorToHttp(err, reply);
      }
    },
  );

  // 10. 从跨项目云端资产库条目永久离线化收藏入库
  app.post<{ Body: IngestFromCloudItemRequest }>(
    "/library/items/ingest-cloud",
    async (request, reply) => {
      try {
        const item = await libraryService.ingestFromCloudItem(request.body);
        return { ok: true, item };
      } catch (err) {
        return mapLibraryErrorToHttp(err, reply);
      }
    },
  );

  // 11. 编辑条目标题、标签、分组、采样偏好或授权信息
  app.patch<{ Params: { itemId: string }; Body: PatchLibraryItemRequest }>(
    "/library/items/:itemId",
    async (request, reply) => {
      try {
        const item = await store.patchItemMetadata(request.params.itemId, request.body ?? {});
        return { ok: true, item };
      } catch (err) {
        return mapLibraryErrorToHttp(err, reply);
      }
    },
  );

  // 12. 接收前端 OffscreenCanvas/<canvas> 生成的缩放 WebP 缩略图缓存
  app.put<{ Params: { itemId: string }; Body: { thumbWebpBase64: string } }>(
    "/library/items/:itemId/thumbnail",
    async (request, reply) => {
      try {
        const raw = request.body?.thumbWebpBase64 ?? "";
        if (!raw) {
          return reply.code(400).send({ error: "Missing thumbWebpBase64" });
        }
        const item = await store.saveItemThumbnail(
          request.params.itemId,
          Buffer.from(raw, "base64"),
        );
        return { ok: true, item };
      } catch (err) {
        return mapLibraryErrorToHttp(err, reply);
      }
    },
  );

  // 13. 软删除（移入回收站）或永久删除（?permanent=1）
  app.delete<{ Params: { itemId: string }; Querystring: { permanent?: string } }>(
    "/library/items/:itemId",
    async (request, reply) => {
      try {
        await store.deleteItem(request.params.itemId, {
          permanent: request.query.permanent === "1",
        });
        return { ok: true };
      } catch (err) {
        return mapLibraryErrorToHttp(err, reply);
      }
    },
  );

  // 14. 从回收站恢复软删除条目
  app.post<{ Params: { itemId: string } }>(
    "/library/items/:itemId/restore",
    async (request, reply) => {
      try {
        const item = await store.restoreItem(request.params.itemId);
        return { ok: true, item };
      } catch (err) {
        return mapLibraryErrorToHttp(err, reply);
      }
    },
  );

  // 15. 受强鉴权保护的内容寻址媒体流（供前端 <img> / <audio> 0ms 直读，防嗅探与长期不可变缓存）
  app.get<{ Params: { sha256: string } }>("/library/blobs/:sha256", async (request, reply) => {
    try {
      const { bytes, mimeType } = await store.readReferencedBlob(request.params.sha256);
      return reply
        .type(mimeType)
        .header("Cache-Control", "private, max-age=31536000, immutable")
        .header("X-Content-Type-Options", "nosniff")
        .send(bytes);
    } catch (err) {
      return mapLibraryErrorToHttp(err, reply);
    }
  });

  // 16. 将个人素材库条目物化复制进目标游戏工程（并可选放置到无限画布）
  app.post<{ Params: { projectId: string }; Body: MaterializeLibraryItemRequest }>(
    "/projects/:projectId/library/materialize",
    async (request, reply) => {
      try {
        return await libraryService.materializeToProject(
          request.params.projectId,
          request.body,
        );
      } catch (err) {
        return mapLibraryErrorToHttp(err, reply);
      }
    },
  );

  // 17. 检测项目内引用的个人素材库条目是否有新版本
  app.get<{ Params: { projectId: string } }>(
    "/projects/:projectId/library/updates",
    async (request, reply) => {
      try {
        const updates = await libraryService.checkProjectUpdates(request.params.projectId);
        return { updates };
      } catch (err) {
        return mapLibraryErrorToHttp(err, reply);
      }
    },
  );

  // 18. 显式拉取并应用库端新版本（含本地修改检测与三方脏状态协商）
  app.post<{ Params: { projectId: string }; Body: ApplyProjectLibraryUpdateRequest }>(
    "/projects/:projectId/library/apply-update",
    async (request, reply) => {
      try {
        return await libraryService.applyProjectUpdate(
          request.params.projectId,
          request.body,
        );
      } catch (err) {
        return mapLibraryErrorToHttp(err, reply);
      }
    },
  );
}
