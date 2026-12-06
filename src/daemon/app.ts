// 模块化本地 Fastify 守护进程应用组装器（集成 BYOK、四大 BYOS CLI、本地 MCP 中心与 Godot 4.6 + Web 双引擎预览试玩）
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import {
  isAgentRuntimeId,
  type ExternalMcpServerConfig,
  type UpdateAgentRuntimeRequest,
} from "../shared/agent-runtimes.js";
import { APP_SLUG, DEFAULT_RENDERER_PORT } from "../shared/brand.js";
import type {
  AgentModelRef,
  AgentReasoningLevel,
  ProjectEngineKind,
  PromptMode,
  SaveCustomProviderRequest,
  UndoTurnRequest,
} from "../shared/contracts.js";
import type { CredentialVaultProvider } from "../shared/credential-vault.js";
import { RuntimeEventBus } from "../shared/events.js";
import type { NetworkSettings } from "../shared/network-settings.js";
import {
  extractBearerToken,
  isAllowedGameSdkCorsOrigin,
  isAllowedLoopbackHost,
  isAllowedOriginHeader,
  verifyIncomingRequestAuth,
  type DaemonAuthPolicy,
} from "./access.js";
import { ConversationService } from "./agent/conversation-service.js";
import { ModelCatalogService } from "./agent/model-service.js";
import { AgentRuntimeManager } from "./agent-runtimes/runtime-service.js";
import { resolveDefaultDaemonCredentialVault } from "./infra/credential-broker-client.js";
import { registerCanvasRoutes } from "./canvas/canvas-routes.js";
import { CanvasWorkspaceService } from "./canvas/canvas-service.js";
import { createCanvasRegisteredTools } from "./canvas/canvas-tools.js";
import { createGodotRegisteredTools } from "./godot/godot-agent-tools.js";
import { registerGodotRoutes } from "./godot/godot-routes.js";
import { GodotPreviewManager } from "./godot/godot-service.js";
import { CandidateWorkspaceManager } from "./harness/candidate-workspace.js";
import { CommitAndUndoCoordinator } from "./harness/commit-and-undo-coordinator.js";
import { GameContextGraphService } from "./harness/game-context-graph.js";
import { GamePtcRuntime } from "./harness/game-ptc-runtime.js";
import { GameTuningService } from "./harness/game-tuning-service.js";
import { GameTurnOrchestrator } from "./harness/game-turn-orchestrator.js";
import { GodotAuthoritativeSigner } from "./harness/godot-authoritative-signer.js";
import { registerHarnessRoutes } from "./harness/harness-routes.js";
import { createHarnessRegisteredTools } from "./harness/harness-tools.js";
import { HysteresisImageOffloader } from "./harness/multimodal-context-engine.js";
import { RolePipelineOrchestrator } from "./harness/role-pipeline-orchestrator.js";
import { ProjectSkillCurator } from "./harness/skills-guard-curator.js";
import { resolveDefaultOffscreenWebRunner } from "./infra/offscreen-runner-client.js";
import {
  NativeDirectoryPickerUnavailableError,
  pickDirectoryNatively,
} from "./infra/native-directory-picker.js";
import { NetworkSettingsService } from "./infra/network-settings.js";
import { ImmutableCasStore } from "./infra/safe-fs.js";
import { SqliteHarnessLedger } from "./infra/sqlite-ledger.js";
import { MeowaMcpHub } from "./mcp/mcp-hub.js";
import { AssetMaterializer } from "./meowa-cloud/asset-materializer.js";
import { registerMeowaCloudRoutes } from "./meowa-cloud/cloud-routes.js";
import { registerGameDesignerRoutes } from "./meowa-cloud/game-designer-routes.js";
import { GameDesignerService } from "./meowa-cloud/game-designer-service.js";
import { createMeowaCloudRegisteredTools } from "./meowa-cloud/cloud-tools.js";
import { MultiSourceImageRouter } from "./meowa-cloud/image-router.js";
import { MeowaCloudAuthManager } from "./meowa-cloud/pkce-auth.js";
import { MeowaCloudV2Client } from "./meowa-cloud/v2-client.js";
import { GameExportPackager } from "./publish/exporter.js";
import { GameDataAndPublishService } from "./publish/game-data-service.js";
import { registerPublishRoutes } from "./publish/publish-routes.js";
import { createPublishAndSdkRegisteredTools } from "./publish/publish-tools.js";
import { registerWebPreviewRoutes } from "./web-preview/web-preview-routes.js";
import { WebPreviewManager } from "./web-preview/web-preview-service.js";
import { createWebPreviewRegisteredTools } from "./web-preview/web-preview-tools.js";
import { WorkspaceCheckpointStore } from "./workspace/checkpoints.js";
import { ProjectRegistry, WorkspacePathValidationError } from "./workspace/projects.js";
import { registerTemplateRoutes } from "./workspace/template-routes.js";
import { StarterTemplateService } from "./workspace/templates.js";
import { WorkspaceWriteCoordinator } from "./workspace/write-coordinator.js";

export interface CreateMeowaDaemonOptions {
  readonly dataDirectory: string;
  readonly repositoryRoot?: string;
  readonly piAgentDirectory?: string;
  readonly accessToken: string;
  readonly development?: boolean;
  readonly allowedOrigins?: readonly string[];
  readonly logger?: boolean;
  /** 可选注入的系统安全凭据保险箱（默认在桌面宿主下连接主进程 safeStorage IPC 代理） */
  readonly credentialVault?: CredentialVaultProvider;
  /** 可选注入的网络代理设置与系统代理自动刷新服务 */
  readonly networkSettings?: NetworkSettingsService;
}

export interface MeowaDaemonApp {
  readonly fastify: FastifyInstance;
  readonly events: RuntimeEventBus;
  readonly networkSettings: NetworkSettingsService;
  readonly coordinator: WorkspaceWriteCoordinator;
  readonly checkpoints: WorkspaceCheckpointStore;
  readonly projects: ProjectRegistry;
  readonly templates: StarterTemplateService;
  readonly models: ModelCatalogService;
  readonly runtimes: AgentRuntimeManager;
  readonly mcpHub: MeowaMcpHub;
  readonly godotPreviews: GodotPreviewManager;
  readonly webPreviews: WebPreviewManager;
  readonly cloudAuth: MeowaCloudAuthManager;
  readonly cloudClient: MeowaCloudV2Client;
  readonly materializer: AssetMaterializer;
  readonly imageRouter: MultiSourceImageRouter;
  readonly canvasService: CanvasWorkspaceService;
  readonly exporter: GameExportPackager;
  readonly gameData: GameDataAndPublishService;
  readonly conversations: ConversationService;
  readonly ledger: SqliteHarnessLedger;
  readonly cas: ImmutableCasStore;
  readonly candidateWorkspaces: CandidateWorkspaceManager;
  readonly godotSigner: GodotAuthoritativeSigner;
  readonly commitUndoCoordinator: CommitAndUndoCoordinator;
  readonly turnOrchestrator: GameTurnOrchestrator;
  readonly imageOffloader: HysteresisImageOffloader;
  readonly contextGraph: GameContextGraphService;
  readonly tuningService: GameTuningService;
  readonly ptcRuntime: GamePtcRuntime;
  readonly skillCurator: ProjectSkillCurator;
  readonly rolePipeline: RolePipelineOrchestrator;
  listen(opts: { readonly host: string; readonly port: number }): Promise<string>;
  close(): Promise<void>;
}

const defaultRepoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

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

  let boundLoopbackPort = 0;

  const repositoryRoot = options.repositoryRoot ?? defaultRepoRoot;
  const piAgentDir =
    options.piAgentDirectory ?? path.join(options.dataDirectory, "pi-agent");
  const credentialVault = options.credentialVault ?? resolveDefaultDaemonCredentialVault();
  const networkSettings = options.networkSettings ?? new NetworkSettingsService(options.dataDirectory);
  const events = new RuntimeEventBus();
  const coordinator = new WorkspaceWriteCoordinator();
  const checkpoints = new WorkspaceCheckpointStore(coordinator);
  const projects = new ProjectRegistry(options.dataDirectory);
  const ledger = new SqliteHarnessLedger(options.dataDirectory);
  const cas = new ImmutableCasStore(options.dataDirectory);
  await Promise.all([ledger.initialize(), cas.initialize()]);
  const candidateWorkspaces = new CandidateWorkspaceManager(options.dataDirectory, cas, ledger);
  const godotSigner = new GodotAuthoritativeSigner(ledger, repositoryRoot);
  const commitUndoCoordinator = new CommitAndUndoCoordinator(
    repositoryRoot,
    coordinator,
    cas,
    ledger,
    candidateWorkspaces,
  );
  const templates = new StarterTemplateService(repositoryRoot, projects, coordinator);
  const models = new ModelCatalogService(options.dataDirectory, piAgentDir, credentialVault);
  const runtimes = new AgentRuntimeManager(options.dataDirectory);
  const mcpHub = new MeowaMcpHub(options.dataDirectory, credentialVault);
  const godotPreviews = new GodotPreviewManager({
    repositoryRoot,
    dataDirectory: options.dataDirectory,
    coordinator,
    getDaemonPort: () => boundLoopbackPort,
  });
  const webPreviews = new WebPreviewManager();
  const defaultOffscreenRunner = resolveDefaultOffscreenWebRunner();
  if (defaultOffscreenRunner) {
    webPreviews.setHeadlessPlaytestRunner(defaultOffscreenRunner);
  }
  const cloudAuth = new MeowaCloudAuthManager(options.dataDirectory, credentialVault);
  const cloudClient = new MeowaCloudV2Client(cloudAuth);
  const materializer = new AssetMaterializer(
    options.dataDirectory,
    cloudAuth,
    cloudClient,
    coordinator,
    async (projectId, files, writtenWorkspacePath) => {
      const proj = projects.list().find((p) => p.id === projectId);
      if (proj && path.resolve(writtenWorkspacePath) === path.resolve(proj.workspacePath)) {
        await commitUndoCoordinator
          .recordDirectWorkspaceSaveRevision({
            projectId,
            workspaceRoot: proj.workspacePath,
            sourceKind: "cloud_materialize",
          })
          .catch(() => undefined);
      }
      events.publish({
        type: "workspace.changed",
        projectId,
        reason: "coordinator-write",
        paths: files.map((f) => f.workspaceRelativePath),
        timestamp: Date.now(),
      });
    },
  );
  materializer.setLedger(ledger);
  // 策划 Agent（立项）：代理云端 /api/v2/game-designer/*，立项文档镜像到工作区 design/kickoff/
  const gameDesigner = new GameDesignerService({
    dataDirectory: options.dataDirectory,
    cloudAuth,
    coordinator,
    onWorkspaceWritten: async (project, writtenPaths) => {
      await commitUndoCoordinator
        .recordDirectWorkspaceSaveRevision({
          projectId: project.id,
          workspaceRoot: project.workspacePath,
          sourceKind: "cloud_materialize",
        })
        .catch(() => undefined);
      events.publish({
        type: "workspace.changed",
        projectId: project.id,
        reason: "coordinator-write",
        paths: [...writtenPaths],
        timestamp: Date.now(),
      });
    },
  });
  const imageRouter = new MultiSourceImageRouter(models, cloudAuth, materializer, coordinator);
  const canvasService = new CanvasWorkspaceService(
    coordinator,
    cloudClient,
    async (projectId, changedPaths, writtenWorkspacePath) => {
      const proj = projects.list().find((p) => p.id === projectId);
      if (proj && path.resolve(writtenWorkspacePath) === path.resolve(proj.workspacePath)) {
        await commitUndoCoordinator
          .recordDirectWorkspaceSaveRevision({
            projectId,
            workspaceRoot: proj.workspacePath,
            sourceKind: "workshop_save",
          })
          .catch(() => undefined);
      }
      events.publish({
        type: "workspace.changed",
        projectId,
        reason: "coordinator-write",
        paths: [...changedPaths],
        timestamp: Date.now(),
      });
    },
  );
  const turnOrchestrator = new GameTurnOrchestrator(
    cas,
    ledger,
    candidateWorkspaces,
    godotSigner,
    commitUndoCoordinator,
    godotPreviews,
    webPreviews,
  );
  const imageOffloader = new HysteresisImageOffloader(cas);
  const contextGraph = new GameContextGraphService();
  const tuningService = new GameTuningService(
    coordinator,
    commitUndoCoordinator,
    webPreviews,
    godotPreviews,
  );
  const ptcRuntime = new GamePtcRuntime({
    repositoryRoot,
    turnOrchestrator,
    godotPreviews,
    canvasService,
    contextGraph,
    tuningService,
  });
  const skillCurator = new ProjectSkillCurator();
  const rolePipeline = new RolePipelineOrchestrator({
    ledger,
    turnOrchestrator,
  });
  const exporter = new GameExportPackager(godotPreviews);
  const gameData = new GameDataAndPublishService(
    options.dataDirectory,
    projects,
    coordinator,
    exporter,
    cloudAuth,
  );

  // 注册外部 Godot 编辑器未保存脏场景与画布/子工坊草稿检查探针，参与三方安全 Undo 协商
  checkpoints.registerDirtyInspector((projectId, affectedPaths) =>
    godotPreviews.inspectUndoDirtyHazards(projectId, affectedPaths),
  );
  checkpoints.registerDirtyInspector((projectId, affectedPaths) =>
    canvasService.inspectUndoDirtyHazards(projectId, affectedPaths),
  );
  commitUndoCoordinator.registerClientAckCollector((params) =>
    canvasService.collectCanvasDirtySuspendAck(params),
  );
  commitUndoCoordinator.registerClientAckCollector(async (params) => {
    const proj = projects.list().find((p) => p.id === params.projectId);
    return proj
      ? tuningService.collectTuningDirtySuspendAck({
          project: proj,
          expectedCommitSeq: params.expectedCommitSeq,
          affectedPaths: params.affectedPaths,
        })
      : [];
  });
  commitUndoCoordinator.registerClientAckCollector((params) =>
    godotPreviews.collectBridgeDirtySuspendAck(params),
  );
  commitUndoCoordinator.setBridgedEngineSyncHandler(({ projectId, changedPaths }) =>
    godotPreviews.syncBridgedExternalEditor({ projectId, changedPaths }),
  );

  const conversations = new ConversationService(
    projects,
    models,
    runtimes,
    mcpHub,
    checkpoints,
    events,
    piAgentDir,
    repositoryRoot,
  );
  conversations.setImageOffloader(imageOffloader);
  commitUndoCoordinator.setSessionRewindHandler((params) =>
    conversations.rewindConversationSessionToRevision(params),
  );
  conversations.setTurnOrchestrator(turnOrchestrator);
  conversations.setGodotPreviewManager(godotPreviews);
  runtimes.setBeforeNetworkProbeHook(() => networkSettings.refreshAutoProxy());
  conversations.setBeforeNetworkTurnHook(() => networkSettings.refreshAutoProxy());

  mcpHub.registerToolProvider((project) => [
    ...createHarnessRegisteredTools(project, turnOrchestrator, {
      spillManager: conversations.spillManager,
      imageOffloader,
      contextGraph,
      ptcRuntime,
      skillCurator,
    }),
    ...createGodotRegisteredTools(project, godotPreviews, {
      orchestrator: turnOrchestrator,
      onDeferredMainPreviewRequested: (opts) => conversations.requestDeferredMainGodotPreview(opts),
    }),
    ...createWebPreviewRegisteredTools(project, webPreviews),
    ...createMeowaCloudRegisteredTools(project, {
      auth: cloudAuth,
      materializer,
      imageRouter,
    }),
    ...createCanvasRegisteredTools(project, canvasService),
    ...createPublishAndSdkRegisteredTools(project, {
      repositoryRoot,
      coordinator,
      exporter,
    }),
  ]);

  await Promise.all([
    networkSettings.load(),
    projects.load(),
    templates.load(),
    models.initialize(),
    runtimes.load(),
    mcpHub.load(),
    godotPreviews.load(),
    cloudAuth.load(),
    materializer.load(),
    gameData.load(),
  ]);
  materializer.recoverPendingJobsInBackground();

  const fastify = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 16 * 1024 * 1024,
  });

  // 1. 统一安全门禁：
  // - /mcp/session/:sessionId 使用每回合独立短生命周期租约票据鉴权（仅允许本机回环 Host 访问）；
  // - 其余全部管理接口校验主访问令牌 + Host + Origin；
  // - 浏览器跨源 CORS 预检（OPTIONS）按规范不会携带 Authorization 头，因此需在校验 Host 与 Origin 白名单后直接放行 204，
  //   避免桌面端（file:// 或渲染进程端口 -> 动态端口本地守护进程）所有跨源请求因预检 401 触发 Failed to fetch。
  fastify.addHook("onRequest", async (request, reply) => {
    const urlPath = request.url.split("?")[0] ?? "/";
    if (
      urlPath.startsWith("/mcp/session/") ||
      urlPath === "/api/v2/game-auth/guest-ticket" ||
      urlPath.startsWith("/v1/games/")
    ) {
      if (!isAllowedLoopbackHost(request.headers.host, development)) {
        return reply.code(403).send({ error: "Invalid loopback Host for scoped bridge" });
      }
      if (request.method === "OPTIONS") {
        const reqOrigin = request.headers.origin;
        if (reqOrigin && isAllowedGameSdkCorsOrigin(reqOrigin, authPolicy.allowedOrigins)) {
          reply.header("Access-Control-Allow-Origin", reqOrigin);
          reply.header("Vary", "Origin");
        }
        reply.header("Access-Control-Allow-Headers", "Authorization, Content-Type");
        reply.header("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");
        return reply.code(204).send();
      }
      return;
    }

    const hostAllowed = isAllowedLoopbackHost(request.headers.host, development);
    const origin = request.headers.origin;
    const originAllowed = isAllowedOriginHeader(origin, authPolicy);

    // 对合法本机回环 Host 且在白名单内的 Origin 提前附加 CORS 响应头，
    // 确保 204 预检及 4xx/5xx 业务错误响应均能被前端正确读取而非被浏览器拦截为 Failed to fetch
    if (hostAllowed && origin && originAllowed) {
      reply.header("Access-Control-Allow-Origin", origin);
      reply.header("Access-Control-Allow-Headers", "Authorization, Content-Type");
      reply.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      reply.header("Vary", "Origin");
    }

    // 处理跨源 CORS 预检：仍严格执行 Host 与 Origin 白名单校验，仅豁免预检阶段不会携带的 Bearer 令牌
    if (request.method === "OPTIONS") {
      if (!hostAllowed) {
        return reply.code(403).send({ error: "Invalid loopback Host header" });
      }
      if (!originAllowed) {
        return reply.code(403).send({ error: "Disallowed request Origin" });
      }
      return reply.code(204).send();
    }

    const allowQueryToken = urlPath === "/events" || urlPath.startsWith("/cloud-media/");
    const check = verifyIncomingRequestAuth(request.raw, authPolicy, {
      allowQueryToken,
    });
    if (!check.ok) {
      return reply.code(check.statusCode).send({
        error: check.reason ?? "Unauthorized",
      });
    }
  });

  // WebSocket Upgrade 统一安全分发：先校验回环 Host 与 Origin，随后交由 Godot 会话随机令牌通道或主访问令牌校验
  fastify.server.on("upgrade", (req, socket, head) => {
    const hostHeader = typeof req.headers.host === "string" ? req.headers.host : undefined;
    const originHeader = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
    if (
      !isAllowedLoopbackHost(hostHeader, development) ||
      !isAllowedOriginHeader(originHeader, authPolicy)
    ) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    if (godotPreviews.handleUpgrade(req, socket, head)) {
      return;
    }

    const check = verifyIncomingRequestAuth(req, authPolicy, { allowQueryToken: true });
    if (!check.ok) {
      socket.write(`HTTP/1.1 ${check.statusCode} Forbidden\r\nConnection: close\r\n\r\n`);
      socket.destroy();
      return;
    }
    socket.destroy();
  });

  // 2. 健康探针与实时事件流
  fastify.get("/health", async () => ({
    status: "ok",
    service: APP_SLUG,
    timestamp: Date.now(),
  }));

  fastify.get<{ Querystring: { after?: string } }>("/events", async (request, reply) => {
    const origin = request.headers.origin;
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      ...(origin && isAllowedOriginHeader(origin, authPolicy)
        ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" }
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

  // 3. 本地 BYOS CLI 专用隔离 MCP JSON-RPC 2.0 端点
  fastify.post<{ Params: { sessionId: string } }>(
    "/mcp/session/:sessionId",
    async (request, reply) => {
      const bearer = extractBearerToken(request.headers.authorization);
      const outcome = await mcpHub.handleCliRpcRequest(
        request.params.sessionId,
        bearer,
        request.body,
      );
      if (outcome.statusCode === 204) {
        return reply.code(204).send();
      }
      return reply.code(outcome.statusCode).send(outcome.payload);
    },
  );

  // 4. 四大本地 BYOS CLI 运行时与外部 MCP 服务器管理路由
  fastify.get<{ Querystring: { rescan?: string } }>("/agent-runtimes", async (request) => ({
    runtimes: await runtimes.listStatuses(request.query.rescan === "1"),
  }));

  fastify.patch<{ Params: { runtimeId: string }; Body: UpdateAgentRuntimeRequest }>(
    "/agent-runtimes/:runtimeId",
    async (request, reply) => {
      if (!isAgentRuntimeId(request.params.runtimeId)) {
        return reply.code(400).send({ error: "Unsupported agent runtime ID" });
      }
      const updated = await runtimes.updateRuntime(request.params.runtimeId, request.body);
      return {
        runtime: updated,
        runtimes: await runtimes.listStatuses(false),
      };
    },
  );

  fastify.get("/mcp-servers", async () => ({
    servers: mcpHub.listExternalServers(),
  }));

  fastify.post<{ Body: Omit<ExternalMcpServerConfig, "id"> & { id?: string } }>(
    "/mcp-servers",
    async (request) => {
      const server = await mcpHub.saveExternalServer(request.body);
      return { server, servers: mcpHub.listExternalServers() };
    },
  );

  fastify.delete<{ Params: { serverId: string } }>(
    "/mcp-servers/:serverId",
    async (request) => {
      await mcpHub.deleteExternalServer(request.params.serverId);
      return { servers: mcpHub.listExternalServers() };
    },
  );

  // 5. BYOK 模型服务商与合并模型目录路由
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

  fastify.post<{ Params: { providerId: string } }>(
    "/providers/:providerId/oauth/start",
    async (request) => ({
      operation: await models.startProviderOAuthLogin(request.params.providerId),
    }),
  );

  fastify.get<{ Params: { operationId: string } }>(
    "/providers/oauth/:operationId",
    async (request) => ({
      operation: models.getOAuthOperation(request.params.operationId),
      providers: await models.listProviders(),
    }),
  );

  fastify.post<{
    Params: { operationId: string };
    Body: { promptId: string; value: string };
  }>("/providers/oauth/:operationId/respond", async (request) => ({
    operation: models.respondOAuthPrompt(
      request.params.operationId,
      request.body.promptId,
      request.body.value,
    ),
  }));

  fastify.delete<{ Params: { operationId: string } }>(
    "/providers/oauth/:operationId",
    async (request) => {
      models.cancelOAuthLogin(request.params.operationId);
      return { cancelled: true };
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

  fastify.get("/models", async () => {
    const [piCatalog, cliModels] = await Promise.all([
      models.listAvailableModels(),
      runtimes.listEnabledModels(),
    ]);
    const combined = [...cliModels, ...piCatalog.models];
    const defaultModel =
      piCatalog.defaultModel ??
      (combined[0] ? { provider: combined[0].provider, id: combined[0].id } : undefined);
    return { models: combined, defaultModel };
  });

  // 5.5 全局网络代理设置、系统代理重探与外网连通性测试路由
  const networkSettingsSchema = {
    body: {
      type: "object",
      additionalProperties: false,
      required: ["mode", "proxyUrl", "noProxy"],
      properties: {
        mode: { type: "string", enum: ["auto", "manual", "direct"] },
        proxyUrl: { type: "string", maxLength: 2_000 },
        noProxy: { type: "string", maxLength: 4_000 },
      },
    },
  } as const;

  fastify.get("/settings/network", async () => networkSettings.get());

  fastify.put<{ Body: NetworkSettings }>(
    "/settings/network",
    { schema: networkSettingsSchema },
    async (request, reply) => {
      try {
        return await networkSettings.update(request.body);
      } catch (cause) {
        return reply
          .code(400)
          .send({ error: cause instanceof Error ? cause.message : String(cause) });
      }
    },
  );

  fastify.post("/settings/network/detect", async (_request, reply) => {
    try {
      return await networkSettings.detect();
    } catch {
      return reply
        .code(502)
        .send({ error: "无法探测操作系统代理，请检查系统网络设置或手动指定 HTTP 代理端口。" });
    }
  });

  fastify.post<{ Body: NetworkSettings }>(
    "/settings/network/test",
    { schema: networkSettingsSchema },
    async (request, reply) => {
      try {
        return await networkSettings.test(request.body);
      } catch (cause) {
        return reply
          .code(400)
          .send({ error: cause instanceof Error ? cause.message : String(cause) });
      }
    },
  );

  // 浏览器开发调试模式专用：由 Daemon 调起系统原生文件夹选择框（生产构建不注册此路由，桌面端走 Electron dialog）
  if (development) {
    fastify.post("/dev/pick-directory", async (_request, reply) => {
      try {
        return { path: await pickDirectoryNatively() };
      } catch (cause) {
        if (cause instanceof NativeDirectoryPickerUnavailableError) {
          return reply.code(501).send({ error: "当前系统没有可用的原生文件夹选择对话框" });
        }
        throw cause;
      }
    });
  }

  // 6. 挂载 Godot 4.6、Web / WebGL 双引擎预览、Meowa Cloud V2 资产管线与同源无限画布路由族
  registerGodotRoutes(fastify, { projects, godotPreviews });
  registerWebPreviewRoutes(fastify, { projects, webPreviews });
  registerMeowaCloudRoutes(fastify, {
    projects,
    cloudAuth,
    cloudClient,
    materializer,
    imageRouter,
  });
  registerGameDesignerRoutes(fastify, { projects, gameDesigner });
  registerCanvasRoutes(fastify, { projects, canvasService });
  registerTemplateRoutes(fastify, { templates, projects, conversations });
  registerPublishRoutes(fastify, {
    projects,
    conversations,
    cloudAuth,
    exporter,
    gameData,
    allowedOrigins: authPolicy.allowedOrigins,
  });
  let appHandle: MeowaDaemonApp;

  registerHarnessRoutes(fastify, {
    projects,
    ledger,
    commitUndo: commitUndoCoordinator,
    turnOrchestrator,
    contextGraph,
    tuningService,
    skillCurator,
    rolePipeline,
    getApp: () => appHandle,
  });

  // 7. 游戏工程、会话与安全 Undo 路由
  fastify.get("/projects", async () => ({ projects: projects.list() }));

  fastify.post<{
    Body: {
      name?: string;
      workspacePath?: string;
      engineKind?: ProjectEngineKind;
      mustExist?: boolean;
    };
  }>("/projects", async (request, reply) => {
    try {
      const project = await projects.createOrOpenProject(request.body ?? {});
      const conversation = await conversations.createConversation(project.id);
      return { project, initialConversation: conversation };
    } catch (err) {
      if (err instanceof WorkspacePathValidationError) {
        return reply.code(400).send({ error: err.message });
      }
      throw err;
    }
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
      await Promise.all([
        conversations.markTurnCheckpointUndone(
          project.id,
          request.params.conversationId,
          request.body.afterCommitId,
        ),
        godotPreviews.reloadScenesAfterUndo(
          project.id,
          result.changedPaths,
          request.body.forceOverwrite === true,
        ),
      ]);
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

  appHandle = {
    fastify,
    events,
    networkSettings,
    coordinator,
    checkpoints,
    projects,
    templates,
    models,
    runtimes,
    mcpHub,
    godotPreviews,
    webPreviews,
    cloudAuth,
    cloudClient,
    materializer,
    imageRouter,
    canvasService,
    exporter,
    gameData,
    conversations,
    ledger,
    cas,
    candidateWorkspaces,
    godotSigner,
    commitUndoCoordinator,
    turnOrchestrator,
    imageOffloader,
    contextGraph,
    tuningService,
    ptcRuntime,
    skillCurator,
    rolePipeline,
    listen: async ({ host, port }) => {
      const bound = await fastify.listen({ host, port });
      const addr = fastify.server.address();
      boundLoopbackPort = addr && typeof addr === "object" ? addr.port : port;
      conversations.setDaemonLoopbackOrigin(bound);
      return bound;
    },
    close: async () => {
      conversations.disposeAllWarmSessions();
      models.dispose();
      cloudAuth.dispose();
      await Promise.allSettled([godotPreviews.dispose(), webPreviews.dispose()]);
      await fastify.close();
      await ledger.close();
    },
  };
  return appHandle;
}
