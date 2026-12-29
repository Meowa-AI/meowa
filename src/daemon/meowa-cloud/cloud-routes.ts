// 注册桌面端 Meowa Cloud PKCE 授权、积分查询、云画布读取、V2 异步资产管线与本地媒体代理 REST 路由
import type { FastifyInstance } from "fastify";
import {
  MEOWA_V2_ENDPOINTS,
  type BaseImageSourceKind,
  type CloudAssetLibraryItem,
  type MeowaV2WorkflowKind,
} from "../../shared/cloud-v2-contract.js";
import type { ProjectEngineKind } from "../../shared/contracts.js";
import { DEFAULT_GAME_SANDBOX_DOMAIN } from "../../shared/publish-contract.js";
import type { ConversationService } from "../agent/conversation-service.js";
import type { CanvasWorkspaceService } from "../canvas/canvas-service.js";
import {
  ProjectLifecycleError,
  type ProjectLifecycleService,
} from "../workspace/project-lifecycle-service.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import type { WorkspaceWriteCoordinator } from "../workspace/write-coordinator.js";
import type { AssetMaterializer } from "./asset-materializer.js";
import type { CanvasV2TaskCoordinator } from "./canvas-v2-task-coordinator.js";
import type { MultiSourceImageRouter } from "./image-router.js";
import type { LocalFirstCloudSyncEngine } from "./local-first-sync.js";
import type { MeowaCloudAuthManager } from "./pkce-auth.js";
import type { MeowaCloudV2Client } from "./v2-client.js";

export interface RegisterMeowaCloudRoutesOptions {
  readonly projects: ProjectRegistry;
  readonly cloudAuth: MeowaCloudAuthManager;
  readonly cloudClient: MeowaCloudV2Client;
  readonly materializer: AssetMaterializer;
  readonly imageRouter: MultiSourceImageRouter;
  readonly localFirstSync?: LocalFirstCloudSyncEngine;
  readonly canvasService?: CanvasWorkspaceService;
  readonly conversations?: ConversationService;
  readonly coordinator?: WorkspaceWriteCoordinator;
  readonly canvasV2Coordinator?: CanvasV2TaskCoordinator;
  readonly projectLifecycle?: ProjectLifecycleService;
}

export function registerMeowaCloudRoutes(
  app: FastifyInstance,
  options: RegisterMeowaCloudRoutesOptions,
): void {
  const {
    projects,
    cloudAuth,
    cloudClient,
    materializer,
    imageRouter,
    localFirstSync,
    canvasService,
    conversations,
    coordinator,
    canvasV2Coordinator,
    projectLifecycle,
  } = options;

  app.get<{ Querystring: { refresh?: string } }>("/cloud/account", async (request) =>
    cloudAuth.getStatus(request.query.refresh === "1"),
  );

  app.put<{ Body?: { cloudBaseUrl?: string } }>("/cloud/base-url", async (request, reply) => {
    try {
      if (!request.body?.cloudBaseUrl) {
        return reply.code(400).send({ error: "Missing cloudBaseUrl" });
      }
      return await cloudAuth.setCloudBaseUrl(request.body.cloudBaseUrl);
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{ Body?: { deviceName?: string } }>("/cloud/auth/pkce/start", async (request, reply) => {
    try {
      return await cloudAuth.startPkceSignInFlow(request.body?.deviceName);
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // 轻量探测当前云端节点是否已部署 /api/auth/desktop/authorize（供前端自动决定优先系统浏览器 PKCE 或回退独立窗口）
  app.get("/cloud/auth/pkce/probe", async () => {
    const baseUrl = cloudAuth.getCloudBaseUrl();
    try {
      const probeUrl = new URL(MEOWA_V2_ENDPOINTS.desktopAuthorize, baseUrl);
      probeUrl.searchParams.set("redirect_uri", "http://127.0.0.1:49152/auth/callback");
      // 使用合法长度（>= 16 字符）的探测 state，避免命中后端长度校验产生无效 400 日志
      probeUrl.searchParams.set("state", "meowa_pkce_probe_0001");
      probeUrl.searchParams.set(
        "code_challenge",
        "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      );
      probeUrl.searchParams.set("code_challenge_method", "S256");
      const res = await fetch(probeUrl.toString(), {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(2_500),
      });
      return { supported: res.status !== 404 && res.status < 500 };
    } catch {
      return { supported: false };
    }
  });

  app.post<{ Body?: { apiKey?: string; cloudBaseUrl?: string; accountEmail?: string } }>(
    "/cloud/auth/api-key",
    async (request, reply) => {
      try {
        // accountEmail 仅用于展示账号名，类型不符时忽略
        const accountEmail =
          typeof request.body?.accountEmail === "string" ? request.body.accountEmail : undefined;
        const status = await cloudAuth.connectManualApiKey(
          request.body?.apiKey ?? "",
          request.body?.cloudBaseUrl,
          accountEmail,
        );
        if (localFirstSync) {
          await localFirstSync.handleAccountStatusChanged();
        }
        materializer.recoverPendingJobsInBackground();
        return status;
      } catch (err) {
        return reply
          .code(400)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  app.post("/cloud/auth/logout", async () => {
    const status = await cloudAuth.disconnect();
    if (localFirstSync) {
      await localFirstSync.handleAccountStatusChanged();
    }
    return status;
  });

  // P2：云端 V2 网关协议安全与独立无凭证沙箱域（*.meowaplay.com）同源隔离预检
  app.post<{
    Body?: { sandboxDomain?: string; probeNetwork?: boolean };
  }>("/cloud/preflight", async (request) => {
    const status = await cloudAuth.getStatus(false);
    const sandboxDomain = (request.body?.sandboxDomain ?? DEFAULT_GAME_SANDBOX_DOMAIN)
      .trim()
      .toLowerCase();
    const isolation = verifySandboxOriginDisjointFromCloud(status.cloudBaseUrl, sandboxDomain);

    let networkReachable = false;
    let httpStatus: number | undefined;
    if (request.body?.probeNetwork !== false) {
      try {
        const probeUrl = `${status.cloudBaseUrl.replace(/\/+$/u, "")}/health`;
        const res = await fetch(probeUrl, {
          method: "GET",
          signal: AbortSignal.timeout(2_500),
        });
        httpStatus = res.status;
        networkReachable = res.status < 500;
      } catch {
        networkReachable = false;
      }
    }

    return {
      ok: isolation.isolated && isolation.httpsEnforced,
      cloudBaseUrl: status.cloudBaseUrl,
      sandboxDomain,
      sampleBuildOrigin: isolation.sampleBuildOrigin,
      sandboxIsolated: isolation.isolated,
      httpsEnforced: isolation.httpsEnforced,
      networkReachable,
      ...(httpStatus !== undefined ? { httpStatus } : {}),
      ...(isolation.reason ? { reason: isolation.reason } : {}),
    };
  });

  app.get<{ Querystring: { refresh?: string } }>("/cloud/projects", async (request, reply) => {
    try {
      if (localFirstSync) {
        return {
          projects: await localFirstSync.listCloudProjectsLocalFirst({
            forceRefresh: request.query.refresh === "1",
          }),
        };
      }
      return { projects: await cloudClient.listCloudCanvasProjects() };
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // 一键在客户端直接打开网页版历史 Canvas 项目（或基于该云画布新建 Godot / Web 游戏工程）
  app.post<{
    Params: { cloudProjectId: string };
    Body?: { engineKind?: ProjectEngineKind; customName?: string };
  }>("/cloud/projects/:cloudProjectId/open-workspace", async (request, reply) => {
    if (!localFirstSync || !conversations) {
      return reply.code(503).send({ error: "Local-First cloud workspace engine unavailable" });
    }
    try {
      const opened = await localFirstSync.openCloudProjectAsWorkspace(
        request.params.cloudProjectId,
        request.body,
      );
      const existingConvs = await conversations.listConversations(opened.project.id);
      const initialConversation = existingConvs[0]
        ? await conversations.getConversation(opened.project.id, existingConvs[0].id)
        : await conversations.createConversation(opened.project.id);
      return {
        project: opened.project,
        board: opened.board,
        initialConversation,
      };
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // 跨项目云资产库聚合查询（供左侧栏「资产库」页面即时检索与分类预览）
  app.get<{
    Querystring: {
      category?: CloudAssetLibraryItem["category"] | "all";
      query?: string;
      cloudProjectId?: string;
    };
  }>("/cloud/asset-library", async (request, reply) => {
    if (!localFirstSync) {
      return { items: [] };
    }
    try {
      const items = await localFirstSync.listAggregatedAssetLibrary({
        category: request.query.category,
        query: request.query.query,
        cloudProjectId: request.query.cloudProjectId,
      });
      return { items };
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // 从跨项目「资产库」一键将网页版资产放入当前项目的无限画布或物化进游戏工程 assets/ 目录
  app.post<{
    Params: { projectId: string };
    Body: {
      cloudProjectId: string;
      elementId: string;
      boardId?: string;
      materializeToAssets?: boolean;
    };
  }>("/projects/:projectId/cloud/import-asset-item", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    if (!localFirstSync || !canvasService || !coordinator) {
      return reply.code(503).send({ error: "Local-First asset engine unavailable" });
    }
    try {
      const snap = await localFirstSync.fetchOrLoadNormalizedCloudBoard(
        request.body.cloudProjectId,
        { warmAllMedia: false },
      );
      const sourceEl = snap.board.elements.find((e) => e.id === request.body.elementId);
      if (!sourceEl) {
        return reply.code(404).send({ error: "Asset element not found in cloud project" });
      }

      let localCasSha256 = sourceEl.localCasSha256;
      let writtenRelPath: string | undefined;
      const mediaKey =
        localCasSha256 ??
        sourceEl.cloudMediaUrl ??
        (sourceEl.type === "image" ? sourceEl.media.cloudAssetId : undefined);

      if (mediaKey) {
        const fetched = await localFirstSync.resolveOrFetchCloudMedia(mediaKey);
        localCasSha256 = fetched.sha256;
        if (request.body.materializeToAssets !== false) {
          const ext =
            fetched.mimeType === "audio/wav"
              ? ".wav"
              : fetched.mimeType === "audio/ogg"
                ? ".ogg"
                : fetched.mimeType === "audio/mpeg"
                  ? ".mp3"
                  : fetched.mimeType === "application/zip"
                    ? ".zip"
                    : ".png";
          const subdir =
            sourceEl.type === "audio"
              ? "assets/audio"
              : sourceEl.type === "spine"
                ? "assets/spine"
                : "assets/sprites";
          const safeBase = (sourceEl.title ?? sourceEl.id)
            .replace(/[^a-zA-Z0-9_-]+/gu, "_")
            .replace(/^_+|_+$/gu, "")
            .slice(0, 40) || sourceEl.id;
          writtenRelPath = `${subdir}/${safeBase}${ext}`;
          await coordinator.writeBatchAtomically(project.workspacePath, [
            { relativePath: writtenRelPath, content: fetched.bytes },
          ]);
        }
      }

      const targetBoard = await canvasService.getBoard(project, request.body.boardId ?? "main");
      const newElId = `${sourceEl.id}_${Date.now().toString(36).slice(-4)}`;
      const offset = (targetBoard.elements.length % 6) * 36;
      const cloned = {
        ...sourceEl,
        id: newElId,
        x: 120 + offset,
        y: 120 + offset,
        ...(localCasSha256 ? { localCasSha256 } : {}),
        ...(writtenRelPath
          ? { workspaceBinding: { schemaVersion: 1 as const, relativePath: writtenRelPath } }
          : {}),
      };
      const saved = await canvasService.saveBoard(project, {
        ...targetBoard,
        elements: [...targetBoard.elements, cloned],
      });
      return {
        ok: true,
        board: saved.board,
        addedElementId: newElId,
        ...(writtenRelPath ? { workspaceRelativePath: writtenRelPath } : {}),
        ...(localCasSha256 ? { localCasSha256 } : {}),
      };
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get<{ Params: { cloudProjectId: string } }>(
    "/cloud/projects/:cloudProjectId",
    async (request, reply) => {
      try {
        return await cloudClient.getCloudCanvasProjectDetail(request.params.cloudProjectId);
      } catch (err) {
        return reply
          .code(400)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  app.get<{ Querystring: { projectId?: string } }>("/cloud/jobs", async (request) => ({
    jobs: materializer.listJobs(request.query.projectId),
  }));

  // 拉取云端 V2 像素 / 高清 / Spine 官方模板列表（供统一右侧创作面板与 L0 启动台模板选择器实时展示）
  app.get<{ Params: { kind: string } }>("/cloud/v2/templates/:kind", async (request, reply) => {
    const kind = request.params.kind;
    if (kind !== "pixel" && kind !== "hd" && kind !== "spine") {
      return reply.code(400).send({ error: "Unsupported template kind (expected pixel | hd | spine)" });
    }
    if (!cloudAuth.getAccessToken()) {
      return { templates: [] };
    }
    try {
      const templates = await cloudClient.listV2Templates(kind);
      return { templates };
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // 实时查询指定 V2 创作工作流的积分预估（供发送按钮 CreditCostBadge 展示，离线或未登录时优雅返回空报价）
  app.post<{
    Body?: { workflow?: MeowaV2WorkflowKind; params?: Record<string, unknown> };
  }>("/cloud/v2/pricing/estimate", async (request, reply) => {
    const workflow = request.body?.workflow;
    if (!workflow) {
      return reply.code(400).send({ error: "Missing workflow" });
    }
    if (!cloudAuth.getAccessToken()) {
      return { operation: workflow };
    }
    try {
      return await cloudClient.estimateWorkflowPricing(workflow, request.body?.params ?? {});
    } catch {
      return { operation: workflow };
    }
  });

  // Local-First 本机不可变 CAS 0ms 直读媒体路由（一旦入库永不触网，浏览器强缓存 1 年）
  app.get<{ Params: { sha256: string } }>("/cas-media/:sha256", async (request, reply) => {
    if (!localFirstSync) {
      return reply.code(404).send({ error: "CAS engine unavailable" });
    }
    try {
      const media = await localFirstSync.readCasMedia(request.params.sha256);
      return reply
        .type(media.mimeType)
        .header("cache-control", "public, max-age=31536000, immutable")
        .send(media.bytes);
    } catch (err) {
      return reply
        .code(404)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // 本地免 Header 媒体展示代理路由（供 <img>/<audio>/<video> 通过 ?token=<daemonToken> 安全读取，命中本地 CAS 时 0ms 直出）
  app.get<{ Params: { assetId: string } }>(
    "/cloud-media/:assetId",
    async (request, reply) => {
      try {
        const rawParam = request.params.assetId;
        const decodedKey = rawParam.startsWith("u_")
          ? Buffer.from(rawParam.slice(2), "base64url").toString("utf8")
          : rawParam;
        const media = localFirstSync
          ? await localFirstSync.resolveOrFetchCloudMedia(decodedKey)
          : await materializer.readCachedOrRemoteCloudMedia(decodedKey);
        return reply
          .type(media.mimeType)
          .header("cache-control", "private, max-age=86400")
          .send(media.bytes);
      } catch (err) {
        return reply
          .code(404)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  app.post<{
    Params: { projectId: string };
    Body?: {
      prompt?: string;
      source?: BaseImageSourceKind;
      targetRelativePath?: string;
    };
  }>("/projects/:projectId/cloud/generate-image", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      const prompt = request.body?.prompt?.trim() ?? "";
      if (!prompt) return reply.code(400).send({ error: "Prompt is required" });
      return await imageRouter.generateBaseImage({
        projectId: project.id,
        workspacePath: project.workspacePath,
        prompt,
        source: request.body?.source ?? "auto",
        ...(request.body?.targetRelativePath
          ? { targetRelativePath: request.body.targetRelativePath }
          : {}),
      });
    } catch (err) {
      return reply
        .code(409)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{
    Params: { projectId: string };
    Body?: {
      workflow?: MeowaV2WorkflowKind;
      boardId?: string;
      promptText?: string;
      operationId?: string;
      localInputPath?: string;
      referenceElementIds?: readonly string[];
      payload?: Record<string, unknown>;
      targetSubdir?: string;
      baseFilename?: string;
      worldX?: number;
      worldY?: number;
    };
  }>("/projects/:projectId/cloud/v2-workflow", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      const body = request.body ?? {};
      if (!body.workflow) {
        return reply.code(400).send({ error: "Missing V2 workflow kind" });
      }
      if (body.boardId && canvasV2Coordinator) {
        const result = await canvasV2Coordinator.runCanvasV2Workflow({
          projectId: project.id,
          boardId: body.boardId,
          workflow: body.workflow,
          ...(body.promptText ? { promptText: body.promptText } : {}),
          ...(body.operationId ? { operationId: body.operationId } : {}),
          ...(body.localInputPath ? { localInputPath: body.localInputPath } : {}),
          ...(body.referenceElementIds?.length
            ? { referenceElementIds: body.referenceElementIds }
            : {}),
          ...(body.payload ? { payload: body.payload } : {}),
          ...(body.targetSubdir ? { targetSubdir: body.targetSubdir } : {}),
          ...(body.baseFilename ? { baseFilename: body.baseFilename } : {}),
          ...(typeof body.worldX === "number" ? { worldX: body.worldX } : {}),
          ...(typeof body.worldY === "number" ? { worldY: body.worldY } : {}),
        });
        return { ok: true, ...result };
      }
      const files = await materializer.runAndMaterializeV2Workflow({
        projectId: project.id,
        workspacePath: project.workspacePath,
        workflow: body.workflow,
        ...(body.localInputPath ? { localInputPath: body.localInputPath } : {}),
        ...(body.payload ? { payload: body.payload } : {}),
        ...(body.targetSubdir ? { targetSubdir: body.targetSubdir } : {}),
        ...(body.baseFilename ? { baseFilename: body.baseFilename } : {}),
      });
      return { ok: true, files };
    } catch (err) {
      return reply
        .code(409)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // 从特定画布板发起 V2 AI 生图/加工：main 主画布走七步断点可恢复状态机同步写云端 ChatThread 与原子闭账本；子画布走纯本地隔离
  app.post<{
    Params: { projectId: string; boardId: string };
    Body?: {
      workflow?: MeowaV2WorkflowKind;
      promptText?: string;
      operationId?: string;
      localInputPath?: string;
      referenceElementIds?: readonly string[];
      payload?: Record<string, unknown>;
      targetSubdir?: string;
      baseFilename?: string;
      worldX?: number;
      worldY?: number;
    };
  }>("/projects/:projectId/canvas/boards/:boardId/v2-workflow", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    if (!canvasV2Coordinator) {
      return reply.code(503).send({ error: "Canvas V2 coordinator unavailable" });
    }
    const body = request.body ?? {};
    if (!body.workflow) {
      return reply.code(400).send({ error: "Missing V2 workflow kind" });
    }
    try {
      const result = await canvasV2Coordinator.runCanvasV2Workflow({
        projectId: project.id,
        boardId: request.params.boardId,
        workflow: body.workflow,
        ...(body.promptText ? { promptText: body.promptText } : {}),
        ...(body.operationId ? { operationId: body.operationId } : {}),
        ...(body.localInputPath ? { localInputPath: body.localInputPath } : {}),
        ...(body.referenceElementIds?.length
          ? { referenceElementIds: body.referenceElementIds }
          : {}),
        ...(body.payload ? { payload: body.payload } : {}),
        ...(body.targetSubdir ? { targetSubdir: body.targetSubdir } : {}),
        ...(body.baseFilename ? { baseFilename: body.baseFilename } : {}),
        ...(typeof body.worldX === "number" ? { worldX: body.worldX } : {}),
        ...(typeof body.worldY === "number" ? { worldY: body.worldY } : {}),
      });
      return { ok: true, ...result };
    } catch (err) {
      return reply
        .code(409)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // 记录用户在异步生成尚未闭合账本前已在本地删除目标元素，终态时直接推进云端账本为 deleted
  app.post<{
    Params: { projectId: string };
    Body?: { elementId?: string };
  }>("/projects/:projectId/canvas/pending-element-deleted", async (request, reply) => {
    const elementId = request.body?.elementId?.trim();
    if (!elementId) return reply.code(400).send({ error: "Missing elementId" });
    if (canvasV2Coordinator) {
      await canvasV2Coordinator.markPendingTargetElementDeleted(elementId);
    }
    return { ok: true };
  });

  // 双轨会话面板「云画布记录」只读拉取（分页读取云项目创作线程与结果缩略图）
  app.get<{
    Params: { projectId: string };
    Querystring: { threadId?: string; afterSeq?: string; limit?: string };
  }>("/projects/:projectId/cloud/creative-records", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    if (!canvasV2Coordinator) {
      return {
        cloudProjectId: null,
        threads: [],
        activeThreadId: null,
        messages: [],
        nextAfterSeq: null,
      };
    }
    try {
      const afterSeq = request.query.afterSeq ? Number(request.query.afterSeq) : undefined;
      const limit = request.query.limit ? Number(request.query.limit) : undefined;
      return await canvasV2Coordinator.listCloudCreativeRecords(project, {
        ...(request.query.threadId ? { threadId: request.query.threadId } : {}),
        ...(afterSeq !== undefined && Number.isFinite(afterSeq) ? { afterSeq } : {}),
        ...(limit !== undefined && Number.isFinite(limit) ? { limit } : {}),
      });
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // 显式开启本地工程云同步（仅对从未绑定过的本地工程触发串行懒绑定并首次推送 main 主画布）
  app.post<{ Params: { projectId: string } }>(
    "/projects/:projectId/cloud/lazy-bind",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });
      if (!localFirstSync) {
        return reply.code(503).send({ error: "Local-First cloud sync engine unavailable" });
      }
      try {
        const bound = await localFirstSync.ensureLazyCloudProjectBinding(project.id);
        const board = await localFirstSync.syncBoardToCloudNow(bound, "main");
        return { project: bound, board };
      } catch (err) {
        return reply
          .code(409)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  // 对尚未打开为本地工作区的纯云项目执行重命名或置顶
  app.patch<{
    Params: { cloudProjectId: string };
    Body?: { title?: string; pinnedAt?: number | null };
  }>("/cloud/projects/:cloudProjectId", async (request, reply) => {
    if (!projectLifecycle) {
      return reply.code(503).send({ error: "Project lifecycle service unavailable" });
    }
    try {
      return await projectLifecycle.updateUnopenedCloudProjectMeta(
        request.params.cloudProjectId,
        request.body ?? {},
      );
    } catch (err) {
      if (err instanceof ProjectLifecycleError) {
        return reply
          .code(err.statusCode)
          .send({ error: err.message, code: err.code, ...(err.extra ?? {}) });
      }
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // 对尚未打开为本地工作区的纯云项目执行删除（校验 projects:delete Scope 与 409 活跃任务保护）
  app.delete<{ Params: { cloudProjectId: string } }>(
    "/cloud/projects/:cloudProjectId",
    async (request, reply) => {
      if (!projectLifecycle) {
        return reply.code(503).send({ error: "Project lifecycle service unavailable" });
      }
      try {
        return await projectLifecycle.deleteUnopenedCloudProject(request.params.cloudProjectId);
      } catch (err) {
        if (err instanceof ProjectLifecycleError) {
          return reply
            .code(err.statusCode)
            .send({ error: err.message, code: err.code, ...(err.extra ?? {}) });
        }
        return reply
          .code(400)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );
}

function extractRegistrableDomainTail(hostname: string): string {
  const parts = hostname.toLowerCase().split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  return parts.slice(-2).join(".");
}

/**
 * 强校验社区发布沙箱根域与主站/云 API 根域 100% 物理隔离（绝不共享同一可注册后缀如 meowa.ai），且非回环云网关强制开启 HTTPS
 */
export function verifySandboxOriginDisjointFromCloud(
  cloudBaseUrl: string,
  sandboxDomain: string,
): {
  readonly isolated: boolean;
  readonly httpsEnforced: boolean;
  readonly sampleBuildOrigin: string;
  readonly reason?: string;
} {
  const cleanSandbox = sandboxDomain.trim().toLowerCase().replace(/^\.+|\.+$/gu, "");
  const sampleHash32 = "0123456789abcdef0123456789abcdef";
  const sampleBuildOrigin = `https://${sampleHash32}.${cleanSandbox}`;

  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u.test(cleanSandbox)) {
    return {
      isolated: false,
      httpsEnforced: false,
      sampleBuildOrigin,
      reason: `INVALID_SANDBOX_DOMAIN: "${sandboxDomain}" is not a valid registrable domain.`,
    };
  }

  let parsedCloud: URL;
  try {
    parsedCloud = new URL(cloudBaseUrl);
  } catch {
    return {
      isolated: false,
      httpsEnforced: false,
      sampleBuildOrigin,
      reason: `INVALID_CLOUD_BASE_URL: "${cloudBaseUrl}".`,
    };
  }

  const cloudHost = parsedCloud.hostname.toLowerCase();
  const isLoopback =
    cloudHost === "127.0.0.1" || cloudHost === "localhost" || cloudHost === "::1";
  const httpsEnforced = isLoopback || parsedCloud.protocol === "https:";
  if (!httpsEnforced) {
    return {
      isolated: true,
      httpsEnforced: false,
      sampleBuildOrigin,
      reason: "INSECURE_CLOUD_PROTOCOL: Non-loopback cloudBaseUrl must use https://.",
    };
  }

  if (!isLoopback) {
    const cloudTail = extractRegistrableDomainTail(cloudHost);
    const sandboxTail = extractRegistrableDomainTail(cleanSandbox);
    if (
      cleanSandbox === cloudHost ||
      cleanSandbox.endsWith(`.${cloudHost}`) ||
      cloudTail === sandboxTail
    ) {
      return {
        isolated: false,
        httpsEnforced,
        sampleBuildOrigin,
        reason: `SANDBOX_SHARES_MAIN_DOMAIN: Sandbox "${cleanSandbox}" must not share registrable domain "${cloudTail}" with cloud host "${cloudHost}".`,
      };
    }
  } else if (cleanSandbox.endsWith("meowa.ai") || cleanSandbox === "meowa.ai") {
    return {
      isolated: false,
      httpsEnforced,
      sampleBuildOrigin,
      reason: `SANDBOX_SHARES_MAIN_DOMAIN: Sandbox "${cleanSandbox}" must not use main meowa.ai domain.`,
    };
  }

  return {
    isolated: true,
    httpsEnforced: true,
    sampleBuildOrigin,
  };
}
