// 模块化本地 Fastify 守护进程应用组装器（集成 BYOK、四大 BYOS CLI、本地 MCP 中心与 Godot 4.6 + Web 双引擎预览试玩）
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import {
  isAgentRuntimeId,
  type ExternalMcpServerConfig,
  type UpdateAgentRuntimeRequest,
} from "../shared/agent-runtimes.js";
import { APP_SLUG, DEFAULT_RENDERER_PORT } from "../shared/brand.js";
import {
  isAgentAccessMode,
  isAgentReasoningLevel,
  resolveProjectCloudId,
  type AgentAccessMode,
  type AgentApprovalDecision,
  type AgentModelRef,
  type AgentReasoningLevel,
  type ProjectDeleteRequest,
  type ProjectEngineKind,
  type ProjectPreferredView,
  type PromptMode,
  type SaveCustomProviderRequest,
  type UndoTurnRequest,
  type UserPromptAttachment,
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
import { registerGitRoutes } from "./git/git-routes.js";
import { GitWorkspaceService } from "./git/git-service.js";
import { createGodotRegisteredTools } from "./godot/godot-agent-tools.js";
import { findGodotBinary, invalidateGodotBinaryCache } from "./godot/find-godot-binary.js";
import { registerGodotRoutes } from "./godot/godot-routes.js";
import { GodotPreviewManager } from "./godot/godot-service.js";
import { ModuleManager } from "./modules/module-manager.js";
import { registerModuleRoutes } from "./modules/module-routes.js";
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
import { logDaemonError } from "./infra/daemon-log.js";
import { redactSecrets } from "./infra/redact.js";
import { ImmutableCasStore } from "./infra/safe-fs.js";
import { SqliteHarnessLedger } from "./infra/sqlite-ledger.js";
import { UnreadableStoreError } from "./infra/stored.js";
import { registerPersonalLibraryRoutes } from "./library/library-routes.js";
import { PersonalLibraryService } from "./library/library-service.js";
import { PersonalLibraryStore } from "./library/library-store.js";
import { createPersonalLibraryRegisteredTools } from "./library/library-tools.js";
import { MeowaMcpHub } from "./mcp/mcp-hub.js";
import { AssetMaterializer } from "./meowa-cloud/asset-materializer.js";
import { registerCanvasAgentRoutes } from "./meowa-cloud/canvas-agent-routes.js";
import { CanvasAgentService } from "./meowa-cloud/canvas-agent-service.js";
import { CanvasV2TaskCoordinator } from "./meowa-cloud/canvas-v2-task-coordinator.js";
import { registerMeowaCloudRoutes } from "./meowa-cloud/cloud-routes.js";
import { registerGameDesignerRoutes } from "./meowa-cloud/game-designer-routes.js";
import { GameDesignerService } from "./meowa-cloud/game-designer-service.js";
import { createMeowaCloudRegisteredTools } from "./meowa-cloud/cloud-tools.js";
import { MultiSourceImageRouter } from "./meowa-cloud/image-router.js";
import { LocalFirstCloudSyncEngine } from "./meowa-cloud/local-first-sync.js";
import { MeowaCloudAuthManager } from "./meowa-cloud/pkce-auth.js";
import { MeowaCloudV2Client } from "./meowa-cloud/v2-client.js";
import { GameExportPackager } from "./publish/exporter.js";
import { GameDataAndPublishService } from "./publish/game-data-service.js";
import { registerPublishRoutes } from "./publish/publish-routes.js";
import { createPublishAndSdkRegisteredTools } from "./publish/publish-tools.js";
import { registerWebPreviewRoutes } from "./web-preview/web-preview-routes.js";
import { registerMeowaSkillsRoutes } from "./skills/meowa-skills-routes.js";
import { MeowaSkillsService } from "./skills/meowa-skills-service.js";
import { registerTerminalRoutes } from "./terminal/terminal-routes.js";
import { TerminalSessionManager } from "./terminal/terminal-service.js";
import { VideoJobScheduler } from "./video/job-scheduler.js";
import { ProjectMediaCatalog } from "./video/media-catalog.js";
import { VideoProjectService } from "./video/project-service.js";
import { findFfmpegBinary, findVideoBrowserExecutable } from "./video/runtime-resolver.js";
import { registerVideoRoutes } from "./video/video-routes.js";
import { createVideoRegisteredTools } from "./video/video-tools.js";
import { WebPreviewManager } from "./web-preview/web-preview-service.js";
import { createWebPreviewRegisteredTools } from "./web-preview/web-preview-tools.js";
import { WorkspaceCheckpointStore } from "./workspace/checkpoints.js";
import {
  ProjectLifecycleError,
  ProjectLifecycleService,
} from "./workspace/project-lifecycle-service.js";
import { ProjectRegistry, WorkspacePathValidationError } from "./workspace/projects.js";
import { registerTemplateRoutes } from "./workspace/template-routes.js";
import { StarterTemplateService } from "./workspace/templates.js";
import { WorkspaceFileWatcherManager } from "./workspace/workspace-watcher.js";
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
  /** Electron 宿主主进程注入的一次性项目删除确认签名密钥 */
  readonly electronDeleteTicketSecret?: string;
  /** 可选自定义回收站处理器（未传入且挂载了父子 IPC 时自动走 Electron 主进程 shell.trashItem） */
  readonly moveDirectoryToOsTrash?: (realDirPath: string) => Promise<void>;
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
  readonly modules: ModuleManager;
  readonly webPreviews: WebPreviewManager;
  readonly terminals: TerminalSessionManager;
  readonly git: GitWorkspaceService;
  readonly fileWatcher: WorkspaceFileWatcherManager;
  readonly meowaSkills: MeowaSkillsService;
  readonly cloudAuth: MeowaCloudAuthManager;
  readonly cloudClient: MeowaCloudV2Client;
  readonly localFirstSync: LocalFirstCloudSyncEngine;
  readonly canvasV2Coordinator: CanvasV2TaskCoordinator;
  readonly canvasAgent: CanvasAgentService;
  readonly projectLifecycle: ProjectLifecycleService;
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
  readonly libraryStore: PersonalLibraryStore;
  readonly libraryService: PersonalLibraryService;
  readonly videoMediaCatalog: ProjectMediaCatalog;
  readonly videoProjects: VideoProjectService;
  readonly videoJobScheduler: VideoJobScheduler;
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
  // 启动期异步回收上次异常中断残留的 _staging 临时文件与孤儿候选区目录（不阻塞守护进程启动）
  void cas.sweepStaging().catch(() => undefined);
  void candidateWorkspaces.sweepOrphanCandidates().catch(() => undefined);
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
  let godotPreviewsRef: GodotPreviewManager | null = null;
  const modules = new ModuleManager({
    dataDirectory: options.dataDirectory,
    resolveExternalPath: async (moduleId) => {
      if (moduleId === "godot-engine") {
        // 同时纳入用户在 godot-settings.json 配置的自定义路径与系统安装路径，但不传 managedDirs 防止自我误判
        return findGodotBinary(godotPreviewsRef?.getConfiguredGodotPath() ?? undefined);
      }
      if (moduleId === "ffmpeg-runtime") {
        return findFfmpegBinary() ?? undefined;
      }
      if (moduleId === "video-render-runtime") {
        return findVideoBrowserExecutable() ?? undefined;
      }
      return undefined;
    },
    onModuleStatusChanged: (status) => {
      if (
        status.id === "godot-engine" &&
        (status.state === "installed" || status.state === "not-installed")
      ) {
        // 托管 Godot 引擎安装或卸载完成后主动失效路径探测缓存
        invalidateGodotBinaryCache();
      }
      events.publish({
        type: "module.updated",
        moduleId: status.id,
        state: status.state,
        progress: status.progress,
        phase: status.phase,
        error: status.error,
        timestamp: Date.now(),
      });
    },
  });
  const godotPreviews = new GodotPreviewManager({
    repositoryRoot,
    dataDirectory: options.dataDirectory,
    coordinator,
    getDaemonPort: () => boundLoopbackPort,
    getManagedGodotDirs: () => modules.getManagedInstallDirs("godot-engine"),
    waitForInstallingGodot: () => modules.waitIfInstalling("godot-engine", 45_000),
  });
  godotPreviewsRef = godotPreviews;
  const webPreviews = new WebPreviewManager();
  const terminals = new TerminalSessionManager(events);
  const git = new GitWorkspaceService();
  const fileWatcher = new WorkspaceFileWatcherManager(events);
  const meowaSkills = new MeowaSkillsService(options.dataDirectory);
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
            onlyIfInitialized: true,
            changedPaths: files.map((f) => f.workspaceRelativePath),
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
    onCloudProjectBound: async (project, createdCloudProjectId) => {
      const accountId = cloudAuth.getAccountIdentityKey() ?? "connected";
      await projects.updateProject(project.id, {
        cloudBinding: {
          cloudOrigin: cloudAuth.getCloudBaseUrl(),
          accountId,
          cloudProjectId: createdCloudProjectId,
          syncState: "active",
          lastSyncedTitle: project.name,
        },
        silentTimestamp: true,
      });
    },
    onWorkspaceWritten: async (project, writtenPaths) => {
      await commitUndoCoordinator
        .recordDirectWorkspaceSaveRevision({
          projectId: project.id,
          workspaceRoot: project.workspacePath,
          sourceKind: "cloud_materialize",
          onlyIfInitialized: true,
          changedPaths: [...writtenPaths],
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
            onlyIfInitialized: true,
            changedPaths: [...changedPaths],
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

  // 初始化 Local-First 全局 CAS 资产池与 Write-Behind 后台异步云同步引擎
  const localFirstSync = new LocalFirstCloudSyncEngine({
    dataDirectory: options.dataDirectory,
    cas,
    auth: cloudAuth,
    cloudClient,
    projects,
    events,
    readLocalBoard: (proj, boardId) => canvasService.getBoard(proj, boardId, { readOnly: true }),
    writeLocalBoardDirect: (proj, board) => canvasService.saveBoardFromCloudSync(proj, board),
  });
  canvasService.setLocalFirstSync(localFirstSync);
  const libraryStore = new PersonalLibraryStore(options.dataDirectory);
  const libraryService = new PersonalLibraryService({
    store: libraryStore,
    projects,
    coordinator,
    globalCas: cas,
    canvasService,
    localFirstSync,
    dirtyInspectors: [
      (projectId, affectedPaths) =>
        godotPreviews.inspectUndoDirtyHazards(projectId, affectedPaths),
      (projectId, affectedPaths) =>
        canvasService.inspectUndoDirtyHazards(projectId, affectedPaths),
    ],
    onProjectWorkspaceMutated: async ({ project, writtenPaths, recordDirectRevision }) => {
      if (recordDirectRevision) {
        await commitUndoCoordinator
          .recordDirectWorkspaceSaveRevision({
            projectId: project.id,
            workspaceRoot: project.workspacePath,
            sourceKind: "library_materialize",
            onlyIfInitialized: true,
            changedPaths: [...writtenPaths],
          })
          .catch(() => undefined);
      }
      events.publish({
        type: "workspace.changed",
        projectId: project.id,
        reason: "coordinator-write",
        paths: [...writtenPaths],
        timestamp: Date.now(),
      });
    },
  });
  materializer.setCasIngestHook(async (params) => {
    const res = await localFirstSync.ingestBytesToCas(params);
    return res.sha256;
  });
  const canvasV2Coordinator = new CanvasV2TaskCoordinator({
    dataDirectory: options.dataDirectory,
    projects,
    auth: cloudAuth,
    cloudClient,
    localFirstSync,
    materializer,
    canvasService,
    coordinator,
    events,
    onWorkspaceMutated: async (projectId, writtenPaths) => {
      const proj = projects.get(projectId);
      if (proj) {
        await commitUndoCoordinator
          .recordDirectWorkspaceSaveRevision({
            projectId,
            workspaceRoot: proj.workspacePath,
            sourceKind: "cloud_materialize",
            onlyIfInitialized: true,
            changedPaths: [...writtenPaths],
          })
          .catch(() => undefined);
      }
      events.publish({
        type: "workspace.changed",
        projectId,
        reason: "coordinator-write",
        paths: [...writtenPaths],
        timestamp: Date.now(),
      });
    },
  });
  const canvasAgent = new CanvasAgentService({
    dataDirectory: options.dataDirectory,
    projects,
    auth: cloudAuth,
    cloudClient,
    localFirstSync,
    canvasService,
    coordinator,
    onWorkspaceMutated: async (projectId, changedPaths, writtenWorkspacePath) => {
      const proj = projects.list().find((p) => p.id === projectId);
      if (proj && path.resolve(writtenWorkspacePath) === path.resolve(proj.workspacePath)) {
        await commitUndoCoordinator
          .recordDirectWorkspaceSaveRevision({
            projectId,
            workspaceRoot: proj.workspacePath,
            sourceKind: "cloud_materialize",
            onlyIfInitialized: true,
            changedPaths: [...changedPaths],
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
  });
  cloudAuth.onStatusChanged((account) => {
    void localFirstSync.handleAccountStatusChanged().catch(() => undefined);
    if (account.connected) {
      materializer.recoverPendingJobsInBackground();
      canvasV2Coordinator.recoverInFlightOperationsInBackground();
    }
    events.publish({
      type: "cloud.account.updated",
      connected: account.connected,
      ...(account.email ? { email: account.email } : {}),
      ...(account.userId !== undefined ? { userId: account.userId } : {}),
      ...(account.credits !== undefined ? { credits: account.credits } : {}),
      timestamp: Date.now(),
    });
  });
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
  const videoMediaCatalog = new ProjectMediaCatalog(canvasService, contextGraph, cas);
  const videoProjects = new VideoProjectService(
    coordinator,
    canvasService,
    cas,
    async (proj, changedPaths) => {
      await commitUndoCoordinator
        .recordDirectWorkspaceSaveRevision({
          projectId: proj.id,
          workspaceRoot: proj.workspacePath,
          sourceKind: "workshop_save",
          onlyIfInitialized: true,
          changedPaths: [...changedPaths],
        })
        .catch(() => undefined);
      events.publish({
        type: "workspace.changed",
        projectId: proj.id,
        reason: "coordinator-write",
        paths: [...changedPaths],
        timestamp: Date.now(),
      });
    },
  );
  const videoJobScheduler = new VideoJobScheduler({
    dataDirectory: options.dataDirectory,
    repositoryRoot,
    videoProjects,
    canvasService,
    cas,
    modules,
    events,
    getProjectCommitSeq: async (projectId) => {
      const latest = await ledger.getLatestProjectRevision(projectId).catch(() => null);
      return latest?.commit_seq ?? 0;
    },
  });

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
  const ipcTrashHandler =
    options.moveDirectoryToOsTrash ??
    (process.env.MEOWA_TRASH_IPC === "1" && process.connected && typeof process.send === "function"
      ? (realDirPath: string) =>
          new Promise<void>((resolve, reject) => {
            const requestId = randomUUID();
            const timer = setTimeout(() => {
              process.off("message", onReply);
              reject(new Error("主进程回收站操作响应超时"));
            }, 15_000);
            timer.unref?.();
            const onReply = (msg: unknown) => {
              if (
                !msg ||
                typeof msg !== "object" ||
                (msg as { channel?: unknown }).channel !== "meowa:trash-dir-reply" ||
                (msg as { requestId?: unknown }).requestId !== requestId
              ) {
                return;
              }
              clearTimeout(timer);
              process.off("message", onReply);
              if ((msg as { ok?: boolean }).ok) {
                resolve();
              } else {
                reject(new Error(String((msg as { error?: unknown }).error ?? "移入系统回收站失败")));
              }
            };
            process.on("message", onReply);
            process.send!({ channel: "meowa:trash-dir", requestId, targetPath: realDirPath });
          })
      : undefined);

  const projectLifecycle = new ProjectLifecycleService({
    dataDirectory: options.dataDirectory,
    projects,
    auth: cloudAuth,
    cloudClient,
    localFirstSync,
    canvasService,
    conversations,
    gameDesigner,
    godotPreviews,
    webPreviews,
    ...(options.electronDeleteTicketSecret
      ? { electronDeleteTicketSecret: options.electronDeleteTicketSecret }
      : {}),
    ...(ipcTrashHandler ? { moveDirectoryToOsTrash: ipcTrashHandler } : {}),
  });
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
    // 按工程引擎类型按需暴露工具，避免纯 Web 工程向模型塞入无关的 Godot 工具；Godot 工程保留 Web 预览以支持 WebGL 导出验证
    ...(project.engineKind !== "web"
      ? createGodotRegisteredTools(project, godotPreviews, {
          orchestrator: turnOrchestrator,
          onDeferredMainPreviewRequested: (opts) =>
            conversations.requestDeferredMainGodotPreview(opts),
        })
      : []),
    ...createWebPreviewRegisteredTools(project, webPreviews),
    ...createMeowaCloudRegisteredTools(project, {
      auth: cloudAuth,
      materializer,
      imageRouter,
      localFirstSync,
      canvasService,
      coordinator,
    }),
    ...createCanvasRegisteredTools(project, canvasService, coordinator),
    ...createPersonalLibraryRegisteredTools(project, libraryService),
    ...createVideoRegisteredTools(project, {
      mediaCatalog: videoMediaCatalog,
      videoProjects,
      jobScheduler: videoJobScheduler,
    }),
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
    modules.initialize(),
    godotPreviews.load(),
    cloudAuth.load(),
    localFirstSync.load(),
    canvasV2Coordinator.load(),
    libraryStore.load(),
    materializer.load(),
    gameData.load(),
    videoJobScheduler.load(),
  ]);
  await localFirstSync.handleAccountStatusChanged();
  materializer.recoverPendingJobsInBackground();
  canvasV2Coordinator.recoverInFlightOperationsInBackground();

  const fastify = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 64 * 1024 * 1024,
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

    const allowQueryToken =
      urlPath === "/events" ||
      urlPath.startsWith("/cloud-media/") ||
      urlPath.startsWith("/cas-media/") ||
      urlPath.startsWith("/library/blobs/") ||
      urlPath.startsWith("/workspace-media/") ||
      urlPath.startsWith("/video-media/");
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

    // 同时兼容查询参数 ?after= 与浏览器原生 Last-Event-ID 重连请求头，防止 SSE 断线重连丢事件
    const headerLastId = Array.isArray(request.headers["last-event-id"])
      ? request.headers["last-event-id"][0]
      : request.headers["last-event-id"];
    const afterSeq = Number(request.query.after ?? headerLastId ?? 0);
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

  fastify.get<{ Querystring: { rescan?: string } }>("/models", async (request) => {
    const forceRescan = request.query.rescan === "1";
    const [piCatalog, cliModels] = await Promise.all([
      models.listAvailableModels(),
      runtimes.listEnabledModels(forceRescan),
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
  registerModuleRoutes(fastify, { modules });
  registerGodotRoutes(fastify, { projects, godotPreviews });
  registerWebPreviewRoutes(fastify, { projects, webPreviews });
  registerTerminalRoutes(fastify, { projects, terminals });
  registerGitRoutes(fastify, { projects, git, events });
  registerMeowaSkillsRoutes(fastify, { projects, meowaSkills });
  registerMeowaCloudRoutes(fastify, {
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
  });
  registerGameDesignerRoutes(fastify, { projects, gameDesigner, canvasService });
  registerCanvasRoutes(fastify, { projects, canvasService, localFirstSync });
  registerCanvasAgentRoutes(fastify, { projects, canvasAgent });
  registerPersonalLibraryRoutes(fastify, { libraryService });
  registerVideoRoutes(fastify, {
    projects,
    mediaCatalog: videoMediaCatalog,
    videoProjects,
    jobScheduler: videoJobScheduler,
  });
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
  fastify.setErrorHandler((err, request, reply) => {
    if (err instanceof UnreadableStoreError) {
      logDaemonError("http", `UNREADABLE_STORE ${request.method} ${request.url}`, err);
      return reply.code(409).send({
        error: redactSecrets(err.message),
        code: "UNREADABLE_STORE",
      });
    }
    const statusCode =
      typeof (err as { statusCode?: unknown }).statusCode === "number" &&
      (err as { statusCode: number }).statusCode >= 400
        ? (err as { statusCode: number }).statusCode
        : 500;
    const rawMsg = err instanceof Error ? err.message : String(err);
    if (statusCode >= 500) {
      logDaemonError("http", `${String(statusCode)} ${request.method} ${request.url}`, err);
    }
    return reply.code(statusCode).send({ error: redactSecrets(rawMsg) });
  });

  fastify.get("/projects", async () => ({
    projects: projects.list(),
    ...(projects.isRegistryUnreadable()
      ? {
          warning:
            "projects.json 来自更高版本或已损坏，已进入只读保护模式以避免覆盖原有数据。",
        }
      : {}),
  }));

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

  // 项目生命周期治理：重命名（带 lastSyncedTitle 冲突保护）、置顶（pinnedAt 双向同步）与用户视图偏好
  fastify.patch<{
    Params: { projectId: string };
    Body?: {
      name?: string;
      pinnedAt?: number | null;
      preferredView?: ProjectPreferredView;
      forceTitleOverwrite?: boolean;
    };
  }>("/projects/:projectId", async (request, reply) => {
    if (!projects.get(request.params.projectId)) {
      return reply.code(404).send({ error: "Project not found" });
    }
    try {
      return await projectLifecycle.updateProjectMetadata(
        request.params.projectId,
        request.body ?? {},
      );
    } catch (err) {
      if (err instanceof ProjectLifecycleError) {
        return reply
          .code(err.statusCode)
          .send({ error: err.message, code: err.code, ...(err.extra ?? {}) });
      }
      throw err;
    }
  });

  // 项目删除前五维脏状态预检与签发短效单次确认令牌（严禁暴露给任何 MCP / Agent 工具）
  fastify.post<{ Params: { projectId: string } }>(
    "/projects/:projectId/delete-check",
    async (request, reply) => {
      if (!projects.get(request.params.projectId)) {
        return reply.code(404).send({ error: "Project not found" });
      }
      return projectLifecycle.prepareProjectDeleteCheck(request.params.projectId);
    },
  );

  // 执行七步分级安全删除（先删云端保 409 可恢复性，受管目录进回收站，占用失败保留条目绝不 rm -rf）
  fastify.post<{
    Params: { projectId: string };
    Body: ProjectDeleteRequest;
  }>("/projects/:projectId/delete", async (request, reply) => {
    if (!projects.get(request.params.projectId)) {
      return reply.code(404).send({ error: "Project not found" });
    }
    // 删除前先关闭该项目下的内嵌终端与文件监听，避免 Windows 句柄占用阻碍回收站移动
    fileWatcher.unwatchProject(request.params.projectId);
    await terminals.closeProjectSessions(request.params.projectId).catch(() => undefined);
    try {
      return await projectLifecycle.executeSafeProjectDelete(
        request.params.projectId,
        request.body,
      );
    } catch (err) {
      if (err instanceof ProjectLifecycleError) {
        return reply
          .code(err.statusCode)
          .send({ error: err.message, code: err.code, ...(err.extra ?? {}) });
      }
      throw err;
    }
  });

  // 恢复处于 unavailable（远端 404 或无权限）的云绑定项目：显式转为纯本地项目或重新创建云项目
  fastify.post<{
    Params: { projectId: string };
    Body?: { action?: "convert-to-local" | "recreate-cloud" };
  }>("/projects/:projectId/cloud-binding/recover", async (request, reply) => {
    if (!projects.get(request.params.projectId)) {
      return reply.code(404).send({ error: "Project not found" });
    }
    const action = request.body?.action;
    if (action !== "convert-to-local" && action !== "recreate-cloud") {
      return reply.code(400).send({ error: "Invalid recovery action" });
    }
    const updated = await projectLifecycle.recoverUnavailableCloudBinding(
      request.params.projectId,
      action,
    );
    return { project: updated };
  });

  // 三优先级智能打开路由计算（兼容本地引擎工程 / 纯策划立项项目 / 既有画布又有策划的混合项目）
  fastify.get<{ Params: { projectId: string } }>(
    "/projects/:projectId/open-route-hint",
    async (request, reply) => {
      const project = projects.get(request.params.projectId);
      if (!project) return reply.code(404).send({ error: "Project not found" });

      const hasEngineFiles = await projects.hasInitializedEngineFiles(project.id);
      if (hasEngineFiles) {
        return {
          recommendedView: (project.preferredView ?? "workbench") as ProjectPreferredView,
          hasEngineFiles: true,
        };
      }
      if (project.preferredView) {
        return {
          recommendedView: project.preferredView,
          hasEngineFiles: false,
        };
      }
      const cloudId = resolveProjectCloudId(project);
      if (cloudId) {
        const summaries = await localFirstSync
          .listCloudProjectsLocalFirst()
          .catch(() => []);
        const match = summaries.find((s) => s.id === cloudId);
        if (match?.hasGameDesignerThread && match.previewKind === "game-designer") {
          return { recommendedView: "planner" as const, hasEngineFiles: false };
        }
        return { recommendedView: "canvas" as const, hasEngineFiles: false };
      }
      return { recommendedView: "workbench" as const, hasEngineFiles: false };
    },
  );

  fastify.get<{ Params: { projectId: string } }>(
    "/projects/:projectId/files",
    async (request) => {
      const proj = projects.get(request.params.projectId);
      if (proj) {
        // 打开工作区读取文件树时自动开启轻量防抖文件监听，实时感知外部 IDE/终端改动
        fileWatcher.ensureWatching(proj);
      }
      return {
        tree: await projects.readWorkspaceTree(request.params.projectId),
      };
    },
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

  fastify.post<{
    Params: { projectId: string };
    Body: {
      title?: string;
      model?: AgentModelRef;
      reasoningLevel?: AgentReasoningLevel;
      accessMode?: AgentAccessMode;
    };
  }>("/projects/:projectId/conversations", async (request) => ({
    conversation: await conversations.createConversation(
      request.params.projectId,
      request.body,
    ),
  }));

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
    Body: {
      title?: string;
      model?: AgentModelRef;
      reasoningLevel?: AgentReasoningLevel;
      accessMode?: AgentAccessMode;
    };
  }>("/projects/:projectId/conversations/:conversationId", async (request, reply) => {
    if (
      request.body.reasoningLevel !== undefined &&
      !isAgentReasoningLevel(request.body.reasoningLevel)
    ) {
      return reply.code(400).send({ error: "Unsupported reasoningLevel" });
    }
    if (
      request.body.accessMode !== undefined &&
      !isAgentAccessMode(request.body.accessMode)
    ) {
      return reply.code(400).send({ error: "Unsupported accessMode" });
    }
    return {
      conversation: await conversations.updateConversationSettings(
        request.params.projectId,
        request.params.conversationId,
        request.body,
      ),
    };
  });

  fastify.delete<{ Params: { projectId: string; conversationId: string } }>(
    "/projects/:projectId/conversations/:conversationId",
    async (request) => ({
      deleted: await conversations.deleteConversation(
        request.params.projectId,
        request.params.conversationId,
      ),
    }),
  );

  fastify.post<{ Params: { projectId: string; conversationId: string } }>(
    "/projects/:projectId/conversations/:conversationId/compact",
    async (request, reply) => {
      try {
        return await conversations.compactConversation(
          request.params.projectId,
          request.params.conversationId,
        );
      } catch (err) {
        return reply
          .code(409)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  fastify.post<{
    Params: { projectId: string; conversationId: string };
    Body: {
      prompt: string;
      attachments?: readonly UserPromptAttachment[];
      mode?: PromptMode;
      model?: AgentModelRef;
      reasoningLevel?: AgentReasoningLevel;
    };
  }>("/projects/:projectId/conversations/:conversationId/turns", async (request, reply) => {
    if (
      request.body.reasoningLevel !== undefined &&
      !isAgentReasoningLevel(request.body.reasoningLevel)
    ) {
      return reply.code(400).send({ error: "Unsupported reasoningLevel" });
    }
    return {
      conversation: await conversations.submitPrompt({
        projectId: request.params.projectId,
        conversationId: request.params.conversationId,
        prompt: request.body.prompt,
        ...(request.body.attachments ? { attachments: request.body.attachments } : {}),
        mode: request.body.mode,
        modelOverride: request.body.model,
        reasoningLevel: request.body.reasoningLevel,
      }),
    };
  });

  fastify.post<{
    Params: { projectId: string; conversationId: string; approvalId: string };
    Body: { decision: AgentApprovalDecision };
  }>(
    "/projects/:projectId/conversations/:conversationId/approvals/:approvalId",
    async (request, reply) => {
      const decision = request.body?.decision;
      if (decision !== "allow" && decision !== "allow_turn" && decision !== "deny") {
        return reply.code(400).send({ error: "Invalid approval decision" });
      }
      const approval = conversations.resolveApproval({
        projectId: request.params.projectId,
        conversationId: request.params.conversationId,
        approvalId: request.params.approvalId,
        decision,
      });
      return { ok: true, approval, decision };
    },
  );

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
    modules,
    godotPreviews,
    webPreviews,
    terminals,
    git,
    fileWatcher,
    meowaSkills,
    cloudAuth,
    cloudClient,
    localFirstSync,
    canvasV2Coordinator,
    canvasAgent,
    projectLifecycle,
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
    libraryStore,
    libraryService,
    videoMediaCatalog,
    videoProjects,
    videoJobScheduler,
    listen: async ({ host, port }) => {
      const bound = await fastify.listen({ host, port });
      const addr = fastify.server.address();
      boundLoopbackPort = addr && typeof addr === "object" ? addr.port : port;
      conversations.setDaemonLoopbackOrigin(bound);
      return bound;
    },
    close: async () => {
      conversations.disposeAllWarmSessions();
      fileWatcher.dispose();
      models.dispose();
      localFirstSync.dispose();
      cloudAuth.dispose();
      await Promise.allSettled([
        modules.dispose(),
        godotPreviews.dispose(),
        webPreviews.dispose(),
        terminals.dispose(),
        videoJobScheduler.dispose(),
      ]);
      await fastify.close();
      await ledger.close();
    },
  };
  return appHandle;
}
