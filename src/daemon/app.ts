// 模块化本地 Fastify 守护进程应用组装器（精简高内聚架构，严格控制在 ~280 行）
// 集成全链路访问令牌、回环 Host 与 Origin 安全拦截（涵盖 HTTP、SSE 与 WebSocket Upgrade）

import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { APP_SLUG, DEFAULT_RENDERER_PORT } from "../shared/brand.js";
import type {
  AgentModelRef,
  AgentReasoningLevel,
  ProjectEngineKind,
  PromptMode,
  SaveCustomProviderRequest,
  UndoTurnRequest,
} from "../shared/contracts.js";
import { RuntimeEventBus } from "../shared/events.js";
import { type DaemonAuthPolicy, verifyIncomingRequestAuth } from "./access.js";
import { ConversationService } from "./agent/conversation-service.js";
import { ModelCatalogService } from "./agent/model-service.js";
import { WorkspaceCheckpointStore } from "./workspace/checkpoints.js";
import { ProjectRegistry } from "./workspace/projects.js";
import { WorkspaceWriteCoordinator } from "./workspace/write-coordinator.js";

export interface CreateMeowaDaemonOptions {
  readonly dataDirectory: string;
  readonly piAgentDirectory?: string;
  readonly accessToken: string;
  readonly development?: boolean;
  readonly allowedOrigins?: readonly string[];
  readonly logger?: boolean;
}

export interface MeowaDaemonApp {
  readonly fastify: FastifyInstance;
  readonly events: RuntimeEventBus;
  readonly coordinator: WorkspaceWriteCoordinator;
  readonly checkpoints: WorkspaceCheckpointStore;
  readonly projects: ProjectRegistry;
  readonly models: ModelCatalogService;
  readonly conversations: ConversationService;
  listen(opts: { readonly host: string; readonly port: number }): Promise<string>;
  close(): Promise<void>;
}

export async function createMeowaDaemonApp(
  options: CreateMeowaDaemonOptions,
): Promise<MeowaDaemonApp> {
  const development = options.development === true;
  if (!development && (!options.accessToken || options.accessToken.trim().length < 24)) {
    throw new Error("生产安全阻断：createMeowaDaemonApp 必须提供高熵访问令牌");
  }

  const defaultDevOrigins = development
    ? [
        `http://127.0.0.1:${DEFAULT_RENDERER_PORT}`,
        `http://localhost:${DEFAULT_RENDERER_PORT}`,
      ]
    : [];

  const authPolicy: DaemonAuthPolicy = {
    accessToken: options.accessToken,
    development,
    allowedOrigins: new Set([...defaultDevOrigins, ...(options.allowedOrigins ?? [])]),
  };

  const piAgentDir =
    options.piAgentDirectory ?? path.join(options.dataDirectory, "pi-agent");
  const events = new RuntimeEventBus();
  const coordinator = new WorkspaceWriteCoordinator();
  const checkpoints = new WorkspaceCheckpointStore(coordinator);
  const projects = new ProjectRegistry(options.dataDirectory);
  const models = new ModelCatalogService(options.dataDirectory, piAgentDir);
  const conversations = new ConversationService(
    projects,
    models,
    checkpoints,
    events,
    piAgentDir,
  );

  await projects.load();
  await models.initialize();

  const fastify = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 16 * 1024 * 1024,
  });

  // 1. 统一拦截所有 HTTP 与 SSE 请求的 Host、Origin 与 Bearer Token
  fastify.addHook("onRequest", async (request, reply) => {
    const isSseRoute = request.url.startsWith("/events");
    const check = verifyIncomingRequestAuth(request.raw, authPolicy, {
      allowQueryToken: isSseRoute,
    });
    if (!check.ok) {
      return reply.code(check.statusCode).send({
        error: check.reason ?? "Unauthorized",
      });
    }
    // 为合法的渲染端 Origin 附加精确 CORS 响应头（绝不使用通配符 *）
    const origin = request.headers.origin;
    if (origin && authPolicy.allowedOrigins.has(origin)) {
      reply.header("Access-Control-Allow-Origin", origin);
      reply.header("Access-Control-Allow-Headers", "Authorization, Content-Type");
      reply.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      reply.header("Vary", "Origin");
    }
    if (request.method === "OPTIONS") {
      return reply.code(204).send();
    }
  });

  // 2. 统一拦截底层 HTTP Server 的 WebSocket Upgrade 握手（修复三方评审指出的 Upgrade 漏鉴权漏洞）
  fastify.server.on("upgrade", (req, socket) => {
    const check = verifyIncomingRequestAuth(req, authPolicy, { allowQueryToken: true });
    if (!check.ok) {
      socket.write(`HTTP/1.1 ${check.statusCode} Forbidden\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    }
  });

  // 3. 基础健康探针
  fastify.get("/health", async () => ({
    status: "ok",
    service: APP_SLUG,
    timestamp: Date.now(),
  }));

  // 4. 实时事件流 SSE 端点（支持 after 游标断线补发）
  fastify.get<{ Querystring: { after?: string } }>("/events", async (request, reply) => {
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      ...(request.headers.origin && authPolicy.allowedOrigins.has(request.headers.origin)
        ? { "Access-Control-Allow-Origin": request.headers.origin }
        : {}),
    });

    const writeEvent = (id: number, payload: unknown) => {
      reply.raw.write(`id: ${id}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    const afterSeq = Number(request.query.after ?? 0);
    if (Number.isFinite(afterSeq) && afterSeq > 0) {
      for (const missed of events.eventsAfter(afterSeq)) {
        writeEvent(missed.seq, missed.event);
      }
    } else {
      writeEvent(0, { type: "ready", generation: 1, timestamp: Date.now() });
    }

    const unsubscribe = events.subscribe((sequenced) => {
      writeEvent(sequenced.seq, sequenced.event);
    });

    const heartbeat = setInterval(() => {
      reply.raw.write(": ping\n\n");
    }, 15_000);
    heartbeat.unref?.();

    request.raw.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });

    await new Promise<void>((resolve) => {
      request.raw.once("close", () => resolve());
    });
  });

  // 5. 模型服务商与自定义兼容网关路由
  fastify.get("/providers", async () => ({
    providers: await models.listProviders(),
  }));

  fastify.post<{ Params: { providerId: string }; Body: { apiKey: string } }>(
    "/providers/:providerId/api-key",
    async (request) => {
      await models.connectBuiltInApiKey(request.params.providerId, request.body.apiKey);
      return { providers: await models.listProviders() };
    },
  );

  fastify.delete<{ Params: { providerId: string } }>(
    "/providers/:providerId",
    async (request) => {
      await models.disconnectProvider(request.params.providerId);
      return { providers: await models.listProviders() };
    },
  );

  fastify.post<{ Body: SaveCustomProviderRequest }>("/providers/custom", async (request) => {
    const saved = await models.saveCustomProvider(request.body);
    return { provider: saved, providers: await models.listProviders() };
  });

  fastify.get("/models", async () => models.listAvailableModels());

  // 6. 游戏项目管理与安全文件树路由
  fastify.get("/projects", async () => ({
    projects: projects.list(),
  }));

  fastify.post<{
    Body: { name?: string; workspacePath?: string; engineKind?: ProjectEngineKind };
  }>("/projects", async (request) => {
    const project = await projects.createOrOpenProject(request.body ?? {});
    const conversation = await conversations.createConversation(project.id);
    return { project, initialConversation: conversation };
  });

  fastify.get<{ Params: { projectId: string } }>(
    "/projects/:projectId/files",
    async (request) => ({
      tree: await projects.readWorkspaceTree(request.params.projectId),
    }),
  );

  fastify.get<{ Params: { projectId: string }; Querystring: { path: string } }>(
    "/projects/:projectId/file-content",
    async (request) =>
      projects.readWorkspaceTextFile(request.params.projectId, request.query.path),
  );

  // 7. 会话与流式对话路由
  fastify.get<{ Params: { projectId: string } }>(
    "/projects/:projectId/conversations",
    async (request) => ({
      conversations: await conversations.listConversations(request.params.projectId),
    }),
  );

  fastify.post<{ Params: { projectId: string }; Body: { title?: string } }>(
    "/projects/:projectId/conversations",
    async (request) => ({
      conversation: await conversations.createConversation(
        request.params.projectId,
        request.body,
      ),
    }),
  );

  fastify.get<{ Params: { projectId: string; conversationId: string } }>(
    "/projects/:projectId/conversations/:conversationId",
    async (request) => ({
      conversation: await conversations.getConversation(
        request.params.projectId,
        request.params.conversationId,
      ),
    }),
  );

  fastify.patch<{
    Params: { projectId: string; conversationId: string };
    Body: { model?: AgentModelRef; reasoningLevel?: AgentReasoningLevel };
  }>("/projects/:projectId/conversations/:conversationId", async (request) => ({
    conversation: await conversations.updateConversationSettings(
      request.params.projectId,
      request.params.conversationId,
      request.body,
    ),
  }));

  fastify.post<{
    Params: { projectId: string; conversationId: string };
    Body: { prompt: string; mode?: PromptMode; model?: AgentModelRef };
  }>("/projects/:projectId/conversations/:conversationId/turns", async (request) => ({
    conversation: await conversations.submitPrompt({
      projectId: request.params.projectId,
      conversationId: request.params.conversationId,
      prompt: request.body.prompt,
      mode: request.body.mode,
      modelOverride: request.body.model,
    }),
  }));

  fastify.post<{ Params: { projectId: string; conversationId: string } }>(
    "/projects/:projectId/conversations/:conversationId/cancel",
    async (request) => ({
      cancelled: conversations.cancelTurn(request.params.conversationId),
    }),
  );

  // 8. 支持脏状态三方协商的安全 Checkpoint Undo 路由
  fastify.post<{
    Params: { projectId: string; conversationId: string };
    Body: UndoTurnRequest;
  }>("/projects/:projectId/conversations/:conversationId/undo", async (request) => {
    const project = projects.require(request.params.projectId);
    const result = await checkpoints.undoTurnSafely(
      project.id,
      project.storagePath,
      project.workspacePath,
      request.body,
    );
    if (result.status === "applied") {
      await conversations.markTurnCheckpointUndone(
        project.id,
        request.params.conversationId,
        request.body.afterCommitId,
      );
      events.publish({
        type: "workspace.changed",
        projectId: project.id,
        reason: "undo",
        paths: result.changedPaths,
        timestamp: Date.now(),
      });
    }
    return result;
  });

  return {
    fastify,
    events,
    coordinator,
    checkpoints,
    projects,
    models,
    conversations,
    listen: async ({ host, port }) => fastify.listen({ host, port }),
    close: async () => {
      await fastify.close();
    },
  };
}
