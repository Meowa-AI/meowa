// 前端与本地 Fastify 守护进程的强鉴权 HTTP + SSE + 双引擎预览实时通信客户端
import type { MeowaDesktopBridge } from "../desktop/preload.cjs";
import type {
  MeowaSplitSourceManifest,
  PixelArtCheckReport,
} from "@meowa/godot-exporters";
import type {
  AgentRuntimeStatus,
  ExternalMcpServerConfig,
  ExternalMcpServerStatus,
  UpdateAgentRuntimeRequest,
} from "../shared/agent-runtimes.js";
import { LOCAL_DEV_FALLBACK_TOKEN } from "../shared/brand.js";
import type {
  CanonicalCanvasBoard,
  GameDataTableDocument,
} from "../shared/canvas-contract.js";
import type {
  AssetLinkRecord,
  BaseImageSourceKind,
  MeowaCloudAccountStatus,
  MeowaV2WorkflowKind,
  TrackedV2JobRecord,
} from "../shared/cloud-v2-contract.js";
import type {
  GameDesignerDocContent,
  GameDesignerState,
  GameDesignerSubmitRequest,
} from "../shared/game-designer-contract.js";
import type {
  AgentModelRef,
  AgentModelSummary,
  AgentReasoningLevel,
  ConversationDetail,
  ConversationSummary,
  ModelOAuthOperationStatus,
  ModelProviderSummary,
  ProjectEngineKind,
  ProjectState,
  PromptMode,
  RuntimeSseEvent,
  SaveCustomProviderRequest,
  UndoTurnRequest,
  UndoTurnResponse,
  WorkspaceFileNode,
} from "../shared/contracts.js";
import type {
  GodotDiagnosticEntry,
  GodotEngineSettingsStatus,
  GodotHeadlessSmokeResult,
  GodotPreviewBounds,
  GodotPreviewMode,
  GodotPreviewStatus,
  GodotProjectCandidate,
} from "../shared/godot.js";
import type {
  CreateFromTemplateRequest,
  CreateFromTemplateResponse,
  StarterTemplateDescriptor,
} from "../shared/templates.js";
import type {
  CommunityGameListing,
  ExportPackageResult,
  ExportTargetKind,
  PublishProjectRequest,
  PublishProjectResponse,
  RemixCommunityGameResponse,
} from "../shared/publish-contract.js";
import type { LeaderboardEntry, PlayerSessionTicket } from "@meowa/game-sdk";
import type {
  StartWebPreviewRequest,
  WebPlaytestResult,
  WebPlaytestStep,
  WebPreviewStatus,
} from "../shared/web-preview.js";
import type { GameTuningStateView } from "../shared/game-tuning.js";
import type {
  NetworkConnectionTest,
  NetworkSettings,
  NetworkSettingsState,
} from "../shared/network-settings.js";
import type {
  CommitSourceKind,
  GameContextGraphView,
  GamePipelineRoleId,
  LearnedSkillView,
  MainSyncState,
  PipelineRunView,
  SkillSecurityScanView,
  UndoSagaStage,
} from "../shared/harness-contracts.js";

declare global {
  interface Window {
    readonly meowaDesktop?: MeowaDesktopBridge;
  }
}

export function getRuntimeConnection(): { readonly baseUrl: string; readonly token: string } {
  if (typeof window !== "undefined" && window.meowaDesktop?.runtime) {
    return {
      baseUrl: window.meowaDesktop.runtime.daemonUrl.replace(/\/+$/u, ""),
      token: window.meowaDesktop.runtime.token,
    };
  }
  return {
    baseUrl: "/api",
    token: LOCAL_DEV_FALLBACK_TOKEN,
  };
}

/** 将守护进程返回的相对 streamWsPath 解析为浏览器可直接握手的 ws:// 地址 */
export function resolveGodotStreamWsUrl(status: GodotPreviewStatus): string | null {
  if (status.streamWsUrl) return status.streamWsUrl;
  if (!status.streamWsPath || typeof window === "undefined") return null;
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}/api${status.streamWsPath}`;
}

async function daemonFetch<T>(endpointPath: string, init?: RequestInit): Promise<T> {
  const { baseUrl, token } = getRuntimeConnection();
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(`${baseUrl}${endpointPath}`, {
    ...init,
    headers,
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: string;
      message?: string;
    } | null;
    // Fastify 标准异常体形如 { error: "Internal Server Error", message: "具体原因" }，优先展示详细 message
    throw new Error(body?.message || body?.error || `请求失败 (${response.status})`);
  }

  return (await response.json()) as T;
}

/** 拼接免自定义 Header 的本地云媒体展示代理地址（遵循前端规范：媒体 GET 请求不带自定义 Header） */
export function buildCloudMediaProxyUrl(assetId: string): string {
  const { baseUrl, token } = getRuntimeConnection();
  return `${baseUrl}/cloud-media/${encodeURIComponent(assetId)}?token=${encodeURIComponent(token)}`;
}

export const studioApi = {
  getCloudAccount: (refresh = false) =>
    daemonFetch<MeowaCloudAccountStatus>(`/cloud/account${refresh ? "?refresh=1" : ""}`),

  setCloudBaseUrl: (cloudBaseUrl: string) =>
    daemonFetch<MeowaCloudAccountStatus>("/cloud/base-url", {
      method: "PUT",
      body: JSON.stringify({ cloudBaseUrl }),
    }),

  startCloudPkceSignIn: () =>
    daemonFetch<{ readonly authorizeUrl: string; readonly redirectUri: string }>(
      "/cloud/auth/pkce/start",
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    ),

  connectCloudApiKey: (apiKey: string, cloudBaseUrl?: string, accountEmail?: string) =>
    daemonFetch<MeowaCloudAccountStatus>("/cloud/auth/api-key", {
      method: "POST",
      body: JSON.stringify({
        apiKey,
        ...(cloudBaseUrl ? { cloudBaseUrl } : {}),
        // 网页账号登录时附带账号邮箱，用于展示账号名
        ...(accountEmail ? { accountEmail } : {}),
      }),
    }),

  logoutCloudAccount: () =>
    daemonFetch<MeowaCloudAccountStatus>("/cloud/auth/logout", {
      method: "POST",
      body: JSON.stringify({}),
    }),

  runCloudPreflight: (payload?: { readonly sandboxDomain?: string; readonly probeNetwork?: boolean }) =>
    daemonFetch<{
      readonly ok: boolean;
      readonly cloudBaseUrl: string;
      readonly sandboxDomain: string;
      readonly sampleBuildOrigin: string;
      readonly sandboxIsolated: boolean;
      readonly httpsEnforced: boolean;
      readonly networkReachable: boolean;
      readonly httpStatus?: number;
      readonly reason?: string;
    }>("/cloud/preflight", {
      method: "POST",
      body: JSON.stringify(payload ?? {}),
    }),

  listCloudProjects: () =>
    daemonFetch<{ readonly projects: readonly Record<string, unknown>[] }>("/cloud/projects"),

  listCloudJobs: (projectId?: string) =>
    daemonFetch<{ readonly jobs: readonly TrackedV2JobRecord[] }>(
      `/cloud/jobs${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ""}`,
    ),

  listCanvasBoards: (projectId: string) =>
    daemonFetch<{ readonly boards: readonly CanonicalCanvasBoard[] }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/boards`,
    ),

  getCanvasBoard: (projectId: string, boardId: string) =>
    daemonFetch<{ readonly board: CanonicalCanvasBoard }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/boards/${encodeURIComponent(boardId)}`,
    ),

  saveCanvasBoard: (
    projectId: string,
    board: CanonicalCanvasBoard,
    expectedSha256?: string,
  ) =>
    daemonFetch<{ readonly board: CanonicalCanvasBoard; readonly sha256: string }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/boards/${encodeURIComponent(board.id)}`,
      {
        method: "PUT",
        body: JSON.stringify({ board, ...(expectedSha256 ? { expectedSha256 } : {}) }),
      },
    ),

  readCanvasDocument: (projectId: string, relativePath: string) =>
    daemonFetch<{ readonly content: string; readonly sha256: string; readonly exists: boolean }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/document?path=${encodeURIComponent(relativePath)}`,
    ),

  writeCanvasDocument: (
    projectId: string,
    payload: {
      readonly relativePath: string;
      readonly content: string;
      readonly expectedSha256?: string;
      readonly boardId?: string;
    },
  ) =>
    daemonFetch<{ readonly sha256: string; readonly wordCount: number }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/document`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      },
    ),

  readCanvasTable: (projectId: string, relativePath: string) =>
    daemonFetch<{ readonly table: GameDataTableDocument; readonly sha256: string }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/table?path=${encodeURIComponent(relativePath)}`,
    ),

  writeCanvasTable: (
    projectId: string,
    payload: {
      readonly relativePath: string;
      readonly table: GameDataTableDocument;
      readonly derivedCsvPath?: string;
      readonly expectedSha256?: string;
      readonly boardId?: string;
    },
  ) =>
    daemonFetch<{ readonly sha256: string; readonly csvWrittenPath?: string }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/table`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      },
    ),

  readSplitSource: async (projectId: string, assetId: string) => {
    const { baseUrl, token } = getRuntimeConnection();
    const res = await fetch(
      `${baseUrl}/projects/${encodeURIComponent(projectId)}/canvas/sources/${encodeURIComponent(assetId)}`,
      {
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`读取源工程失败 (${res.status})`);
    return (await res.json()) as {
      readonly manifest: MeowaSplitSourceManifest;
      readonly companionFilesBase64: Record<string, string>;
    };
  },

  compileSplitSource: (
    projectId: string,
    assetId: string,
    payload: {
      readonly manifest: MeowaSplitSourceManifest;
      readonly companionFilesBase64?: Readonly<Record<string, string>>;
    },
  ) =>
    daemonFetch<{
      readonly assetId: string;
      readonly compiledFiles: readonly string[];
    }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/sources/${encodeURIComponent(assetId)}/compile`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  checkOrFixPixelArt: (
    projectId: string,
    payload: { readonly relativePath: string; readonly applyFix?: boolean },
  ) =>
    daemonFetch<{
      readonly report: PixelArtCheckReport;
      readonly fixedRelativePath?: string;
    }>(`/projects/${encodeURIComponent(projectId)}/canvas/pixel-check`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  importCloudCanvasProject: (projectId: string, cloudProjectId: string) =>
    daemonFetch<{ readonly board: CanonicalCanvasBoard }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/import-cloud`,
      {
        method: "POST",
        body: JSON.stringify({ cloudProjectId }),
      },
    ),

  setCanvasDraftState: (
    projectId: string,
    payload: {
      readonly draftId: string;
      readonly active: boolean;
      readonly kind?: "canvas-draft" | "workshop-draft";
      readonly targetPath?: string;
      readonly description?: string;
    },
  ) =>
    daemonFetch<{ readonly ok: boolean }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/draft-state`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  generateProjectBaseImage: (
    projectId: string,
    payload: {
      readonly prompt: string;
      readonly source?: BaseImageSourceKind;
      readonly targetRelativePath?: string;
    },
  ) =>
    daemonFetch<{
      readonly sourceUsed: string;
      readonly relativePath: string;
      readonly sha256: string;
      readonly width: number;
      readonly height: number;
    }>(`/projects/${encodeURIComponent(projectId)}/cloud/generate-image`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  runProjectV2Workflow: (
    projectId: string,
    payload: {
      readonly workflow: MeowaV2WorkflowKind;
      readonly localInputPath?: string;
      readonly payload?: Record<string, unknown>;
      readonly targetSubdir?: string;
      readonly baseFilename?: string;
    },
  ) =>
    daemonFetch<{ readonly ok: boolean; readonly files: readonly AssetLinkRecord[] }>(
      `/projects/${encodeURIComponent(projectId)}/cloud/v2-workflow`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  listAgentRuntimes: (rescan = false) =>
    daemonFetch<{ readonly runtimes: readonly AgentRuntimeStatus[] }>(
      `/agent-runtimes${rescan ? "?rescan=1" : ""}`,
    ),

  updateAgentRuntime: (runtimeId: string, patch: UpdateAgentRuntimeRequest) =>
    daemonFetch<{
      readonly runtime: AgentRuntimeStatus;
      readonly runtimes: readonly AgentRuntimeStatus[];
    }>(`/agent-runtimes/${encodeURIComponent(runtimeId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  listMcpServers: () =>
    daemonFetch<{ readonly servers: readonly ExternalMcpServerStatus[] }>("/mcp-servers"),

  saveMcpServer: (payload: Omit<ExternalMcpServerConfig, "id"> & { readonly id?: string }) =>
    daemonFetch<{
      readonly server: ExternalMcpServerStatus;
      readonly servers: readonly ExternalMcpServerStatus[];
    }>("/mcp-servers", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  deleteMcpServer: (serverId: string) =>
    daemonFetch<{ readonly servers: readonly ExternalMcpServerStatus[] }>(
      `/mcp-servers/${encodeURIComponent(serverId)}`,
      { method: "DELETE" },
    ),

  getGodotEngineSettings: () => daemonFetch<GodotEngineSettingsStatus>("/engines/godot"),

  updateGodotEngineSettings: (configuredPath: string | null) =>
    daemonFetch<GodotEngineSettingsStatus>("/engines/godot", {
      method: "PUT",
      body: JSON.stringify({ configuredPath }),
    }),

  getGodotStatus: (projectId: string) =>
    daemonFetch<GodotPreviewStatus>(`/projects/${encodeURIComponent(projectId)}/godot/status`),

  listGodotProjects: (projectId: string) =>
    daemonFetch<{ readonly projects: readonly GodotProjectCandidate[] }>(
      `/projects/${encodeURIComponent(projectId)}/godot/projects`,
    ),

  initGodotProject: (projectId: string) =>
    daemonFetch<GodotProjectCandidate>(`/projects/${encodeURIComponent(projectId)}/godot/init`, {
      method: "POST",
      body: JSON.stringify({}),
    }),

  startGodotPreview: (
    projectId: string,
    payload: {
      readonly projectRoot?: string;
      readonly scenePath?: string;
      readonly bounds?: GodotPreviewBounds;
      readonly mode?: GodotPreviewMode;
      readonly detached?: boolean;
      readonly locale?: string;
    } = {},
  ) =>
    daemonFetch<GodotPreviewStatus>(`/projects/${encodeURIComponent(projectId)}/godot/run`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  stopGodotPreview: (projectId: string) =>
    daemonFetch<GodotPreviewStatus>(`/projects/${encodeURIComponent(projectId)}/godot/stop`, {
      method: "POST",
      body: JSON.stringify({}),
    }),

  runGodotSmokeCheck: (projectId: string, frames = 60) =>
    daemonFetch<GodotHeadlessSmokeResult>(
      `/projects/${encodeURIComponent(projectId)}/godot/smoke-check`,
      {
        method: "POST",
        body: JSON.stringify({ frames }),
      },
    ),

  getGodotDiagnostics: (projectId: string, limit = 100) =>
    daemonFetch<{ readonly entries: readonly GodotDiagnosticEntry[] }>(
      `/projects/${encodeURIComponent(projectId)}/godot/diagnostics?limit=${limit}`,
    ),

  openExternalGodotEditor: (
    projectId: string,
    payload: { readonly scenePath?: string; readonly scriptPath?: string } = {},
  ) =>
    daemonFetch<{ readonly mode: "focused-existing" | "spawned-new" }>(
      `/projects/${encodeURIComponent(projectId)}/godot/open-editor`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  captureGodotStillDataUrl: async (projectId: string): Promise<string | null> => {
    const { baseUrl, token } = getRuntimeConnection();
    const res = await fetch(
      `${baseUrl}/projects/${encodeURIComponent(projectId)}/godot/capture-jpeg`,
      {
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    if (!res.ok || res.status === 204) return null;
    const blob = await res.blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === "string" ? reader.result : "");
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  },

  getWebPreviewStatus: (projectId: string) =>
    daemonFetch<WebPreviewStatus>(`/projects/${encodeURIComponent(projectId)}/web-preview/status`),

  startWebPreview: (projectId: string, payload: StartWebPreviewRequest = {}) =>
    daemonFetch<WebPreviewStatus>(`/projects/${encodeURIComponent(projectId)}/web-preview/start`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  stopWebPreview: (projectId: string) =>
    daemonFetch<WebPreviewStatus>(`/projects/${encodeURIComponent(projectId)}/web-preview/stop`, {
      method: "POST",
      body: JSON.stringify({}),
    }),

  reloadWebPreview: (projectId: string) =>
    daemonFetch<WebPreviewStatus>(`/projects/${encodeURIComponent(projectId)}/web-preview/reload`, {
      method: "POST",
      body: JSON.stringify({}),
    }),

  runWebPlaytest: (projectId: string, steps: readonly WebPlaytestStep[]) =>
    daemonFetch<WebPlaytestResult>(
      `/projects/${encodeURIComponent(projectId)}/web-preview/playtest`,
      {
        method: "POST",
        body: JSON.stringify({ steps }),
      },
    ),

  listProviders: () =>
    daemonFetch<{ readonly providers: readonly ModelProviderSummary[] }>("/providers"),

  connectProviderApiKey: (providerId: string, apiKey: string) =>
    daemonFetch<{ readonly providers: readonly ModelProviderSummary[] }>(
      `/providers/${encodeURIComponent(providerId)}/api-key`,
      {
        method: "POST",
        body: JSON.stringify({ apiKey }),
      },
    ),

  startProviderOAuth: (providerId: string) =>
    daemonFetch<{ readonly operation: ModelOAuthOperationStatus }>(
      `/providers/${encodeURIComponent(providerId)}/oauth/start`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    ),

  getProviderOAuthStatus: (operationId: string) =>
    daemonFetch<{
      readonly operation: ModelOAuthOperationStatus;
      readonly providers: readonly ModelProviderSummary[];
    }>(`/providers/oauth/${encodeURIComponent(operationId)}`),

  respondProviderOAuth: (operationId: string, promptId: string, value: string) =>
    daemonFetch<{ readonly operation: ModelOAuthOperationStatus }>(
      `/providers/oauth/${encodeURIComponent(operationId)}/respond`,
      {
        method: "POST",
        body: JSON.stringify({ promptId, value }),
      },
    ),

  cancelProviderOAuth: (operationId: string) =>
    daemonFetch<{ readonly cancelled: boolean }>(
      `/providers/oauth/${encodeURIComponent(operationId)}`,
      { method: "DELETE" },
    ),

  disconnectProvider: (providerId: string) =>
    daemonFetch<{ readonly providers: readonly ModelProviderSummary[] }>(
      `/providers/${encodeURIComponent(providerId)}`,
      { method: "DELETE" },
    ),

  saveCustomProvider: (payload: SaveCustomProviderRequest) =>
    daemonFetch<{
      readonly provider: ModelProviderSummary;
      readonly providers: readonly ModelProviderSummary[];
    }>("/providers/custom", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  listModels: () =>
    daemonFetch<{
      readonly models: readonly AgentModelSummary[];
      readonly defaultModel?: AgentModelRef;
    }>("/models"),

  listProjects: () =>
    daemonFetch<{ readonly projects: readonly ProjectState[] }>("/projects"),

  listTemplates: () =>
    daemonFetch<{ readonly templates: readonly StarterTemplateDescriptor[] }>("/templates"),

  createProjectFromTemplate: (
    templateId: string,
    payload: CreateFromTemplateRequest = {},
  ) =>
    daemonFetch<
      CreateFromTemplateResponse & { readonly initialConversation: ConversationDetail }
    >(`/templates/${encodeURIComponent(templateId)}/create`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  trustProject: (projectId: string) =>
    daemonFetch<{ readonly project: ProjectState }>(
      `/projects/${encodeURIComponent(projectId)}/trust`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    ),

  exportProjectPackage: (projectId: string, target: ExportTargetKind) =>
    daemonFetch<ExportPackageResult>(`/projects/${encodeURIComponent(projectId)}/export`, {
      method: "POST",
      body: JSON.stringify({ target }),
    }),

  publishProject: (projectId: string, payload: PublishProjectRequest = {}) =>
    daemonFetch<PublishProjectResponse>(`/projects/${encodeURIComponent(projectId)}/publish`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  listCommunityGames: () =>
    daemonFetch<{ readonly games: readonly CommunityGameListing[] }>("/community/games"),

  remixCommunityGame: (gameId: string) =>
    daemonFetch<
      RemixCommunityGameResponse & { readonly initialConversation: ConversationDetail }
    >(`/community/games/${encodeURIComponent(gameId)}/remix`, {
      method: "POST",
      body: JSON.stringify({}),
    }),

  issueGamePlayerTicket: (gameId: string) =>
    daemonFetch<PlayerSessionTicket>("/api/v2/game-auth/ticket", {
      method: "POST",
      body: JSON.stringify({ gameId }),
    }),

  listGameLeaderboard: (gameId: string, board = "highscores", limit = 10) =>
    daemonFetch<{ readonly entries: readonly LeaderboardEntry[] }>(
      `/v1/games/${encodeURIComponent(gameId)}/leaderboards/${encodeURIComponent(board)}/scores?limit=${limit}`,
    ),

  /** 浏览器开发调试模式：请求本机 Daemon 弹出系统原生文件夹选择框，取消时 path 为 null */
  pickDirectoryViaDaemon: () =>
    daemonFetch<{ readonly path: string | null }>("/dev/pick-directory", { method: "POST" }),

  createProject: (payload: {
    readonly name?: string;
    readonly workspacePath?: string;
    readonly engineKind?: ProjectEngineKind;
    readonly mustExist?: boolean;
  }) =>
    daemonFetch<{
      readonly project: ProjectState;
      readonly initialConversation: ConversationDetail;
    }>("/projects", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  /** 策划 Agent（立项）：读取本地状态快照 */
  getGameDesignerState: (projectId: string) =>
    daemonFetch<GameDesignerState>(`/projects/${encodeURIComponent(projectId)}/game-designer`),

  /** 策划 Agent：提交一轮消息或选择题回答 */
  submitGameDesignerMessage: (projectId: string, payload: GameDesignerSubmitRequest) =>
    daemonFetch<GameDesignerState>(
      `/projects/${encodeURIComponent(projectId)}/game-designer/messages`,
      { method: "POST", body: JSON.stringify(payload) },
    ),

  /** 策划 Agent：增量拉取运行事件（终态后自动同步立项文档到工作区） */
  pollGameDesigner: (projectId: string) =>
    daemonFetch<GameDesignerState>(
      `/projects/${encodeURIComponent(projectId)}/game-designer/poll`,
      { method: "POST", body: "{}" },
    ),

  cancelGameDesigner: (projectId: string) =>
    daemonFetch<GameDesignerState>(
      `/projects/${encodeURIComponent(projectId)}/game-designer/cancel`,
      { method: "POST", body: "{}" },
    ),

  syncGameDesignerDocs: (projectId: string) =>
    daemonFetch<GameDesignerState>(
      `/projects/${encodeURIComponent(projectId)}/game-designer/sync-docs`,
      { method: "POST", body: "{}" },
    ),

  readGameDesignerDoc: (projectId: string, docPath: string) =>
    daemonFetch<GameDesignerDocContent>(
      `/projects/${encodeURIComponent(projectId)}/game-designer/doc?path=${encodeURIComponent(docPath)}`,
    ),

  listProjectFiles: (projectId: string) =>
    daemonFetch<{ readonly tree: readonly WorkspaceFileNode[] }>(
      `/projects/${encodeURIComponent(projectId)}/files`,
    ),

  readProjectFile: (projectId: string, relativePath: string) =>
    daemonFetch<{ readonly content: string; readonly truncated: boolean }>(
      `/projects/${encodeURIComponent(projectId)}/file-content?path=${encodeURIComponent(relativePath)}`,
    ),

  listConversations: (projectId: string) =>
    daemonFetch<{ readonly conversations: readonly ConversationSummary[] }>(
      `/projects/${encodeURIComponent(projectId)}/conversations`,
    ),

  createConversation: (projectId: string, title?: string) =>
    daemonFetch<{ readonly conversation: ConversationDetail }>(
      `/projects/${encodeURIComponent(projectId)}/conversations`,
      {
        method: "POST",
        body: JSON.stringify({ title }),
      },
    ),

  getConversation: (projectId: string, conversationId: string) =>
    daemonFetch<{ readonly conversation: ConversationDetail }>(
      `/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}`,
    ),

  updateConversation: (
    projectId: string,
    conversationId: string,
    patch: { readonly model?: AgentModelRef; readonly reasoningLevel?: AgentReasoningLevel },
  ) =>
    daemonFetch<{ readonly conversation: ConversationDetail }>(
      `/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    ),

  submitTurn: (
    projectId: string,
    conversationId: string,
    payload: { readonly prompt: string; readonly mode?: PromptMode; readonly model?: AgentModelRef },
  ) =>
    daemonFetch<{ readonly conversation: ConversationDetail }>(
      `/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/turns`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  cancelTurn: (projectId: string, conversationId: string) =>
    daemonFetch<{ readonly cancelled: boolean }>(
      `/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/cancel`,
      { method: "POST" },
    ),

  undoTurn: (projectId: string, conversationId: string, payload: UndoTurnRequest) =>
    daemonFetch<UndoTurnResponse>(
      `/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/undo`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  getGameTuning: (projectId: string) =>
    daemonFetch<GameTuningStateView>(
      `/projects/${encodeURIComponent(projectId)}/harness/tuning`,
    ),

  pushLiveGameTuning: (
    projectId: string,
    values: Readonly<Record<string, number | boolean>>,
  ) =>
    daemonFetch<{
      readonly state: GameTuningStateView;
      readonly deliveredToWebMain: boolean;
      readonly deliveredToGodotMain: boolean;
    }>(`/projects/${encodeURIComponent(projectId)}/harness/tuning/live`, {
      method: "PATCH",
      body: JSON.stringify({ values }),
    }),

  saveGameTuning: (projectId: string) =>
    daemonFetch<{
      readonly state: GameTuningStateView;
      readonly projectCommitSeq: number;
    }>(`/projects/${encodeURIComponent(projectId)}/harness/tuning/save`, {
      method: "POST",
      body: JSON.stringify({}),
    }),

  discardGameTuning: (projectId: string) =>
    daemonFetch<GameTuningStateView>(
      `/projects/${encodeURIComponent(projectId)}/harness/tuning/draft`,
      { method: "DELETE" },
    ),

  scanProjectTrust: (projectId: string) =>
    daemonFetch<{ readonly hazards: readonly string[] }>(
      `/projects/${encodeURIComponent(projectId)}/trust-scan`,
    ),

  grantProjectTrust: (projectId: string) =>
    daemonFetch<{ readonly project: ProjectState; readonly hazards: readonly string[] }>(
      `/projects/${encodeURIComponent(projectId)}/trust`,
      { method: "POST", body: JSON.stringify({}) },
    ),

  getHarnessRevisions: (projectId: string) =>
    daemonFetch<{
      readonly latestCommitSeq: number;
      readonly revisions: ReadonlyArray<{
        readonly commit_seq: number;
        readonly parent_commit_seq: number;
        readonly source_kind: CommitSourceKind;
        readonly owner_conversation_id: string | null;
        readonly run_id: string | null;
        readonly tree_cas_sha256: string;
      }>;
    }>(`/projects/${encodeURIComponent(projectId)}/harness/revisions`),

  undoHarnessRevision: async (
    projectId: string,
    payload: {
      readonly conversationId: string;
      readonly targetUndoCommitSeq: number;
      readonly cascadeAllSuccessors?: boolean;
    },
  ) => {
    const { baseUrl, token } = getRuntimeConnection();
    const res = await fetch(
      `${baseUrl}/projects/${encodeURIComponent(projectId)}/harness/undo`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      },
    );
    const data = await res.json();
    return data as
      | {
          readonly status: "applied";
          readonly sagaId: string;
          readonly finalStage: UndoSagaStage;
          readonly newProjectCommitSeq: number;
          readonly restoredPaths: readonly string[];
          readonly mainSyncState: MainSyncState;
        }
      | {
          readonly status: "conflict";
          readonly code: string;
          readonly reason: string;
          readonly blockingSuccessors?: ReadonlyArray<{
            readonly commitSeq: number;
            readonly sourceKind: CommitSourceKind;
            readonly ownerConversationId: string | null;
          }>;
        };
  },

  getContextGraph: (projectId: string, query?: string) =>
    daemonFetch<GameContextGraphView>(
      `/projects/${encodeURIComponent(projectId)}/harness/context-graph${
        query?.trim() ? `?query=${encodeURIComponent(query.trim())}` : ""
      }`,
    ),

  listLearnedSkills: (projectId: string, includeArchived = false) =>
    daemonFetch<{ readonly skills: readonly LearnedSkillView[] }>(
      `/projects/${encodeURIComponent(projectId)}/harness/skills${
        includeArchived ? "?includeArchived=1" : ""
      }`,
    ),

  scanSkillMarkdown: (projectId: string, content: string) =>
    daemonFetch<{
      readonly scan: SkillSecurityScanView;
      readonly metadata?: { readonly name: string; readonly description: string };
      readonly formatError?: string;
    }>(`/projects/${encodeURIComponent(projectId)}/harness/skills/scan`, {
      method: "POST",
      body: JSON.stringify({ content }),
    }),

  curateLearnedSkill: (
    projectId: string,
    payload: {
      readonly slug: string;
      readonly content: string;
      readonly origin?: "agent" | "user";
      readonly pinned?: boolean;
      readonly approval: {
        readonly userApprovedDiff: boolean;
        readonly approvedContentSha256: string;
        readonly approvedScannerVersion: string;
      };
    },
  ) =>
    daemonFetch<{ readonly record: LearnedSkillView; readonly scan: SkillSecurityScanView }>(
      `/projects/${encodeURIComponent(projectId)}/harness/skills`,
      { method: "POST", body: JSON.stringify(payload) },
    ),

  setLearnedSkillPinned: (projectId: string, slug: string, pinned: boolean) =>
    daemonFetch<{ readonly record: LearnedSkillView }>(
      `/projects/${encodeURIComponent(projectId)}/harness/skills/${encodeURIComponent(slug)}`,
      { method: "PATCH", body: JSON.stringify({ pinned }) },
    ),

  archiveStaleSkills: (projectId: string, staleAfterMs?: number) =>
    daemonFetch<{ readonly archivedSlugs: readonly string[] }>(
      `/projects/${encodeURIComponent(projectId)}/harness/skills/archive-stale`,
      { method: "POST", body: JSON.stringify({ staleAfterMs }) },
    ),

  restoreLearnedSkill: (projectId: string, slug: string) =>
    daemonFetch<{ readonly record: LearnedSkillView }>(
      `/projects/${encodeURIComponent(projectId)}/harness/skills/${encodeURIComponent(slug)}/restore`,
      { method: "POST", body: JSON.stringify({}) },
    ),

  listPipelines: (projectId: string) =>
    daemonFetch<{ readonly pipelines: readonly PipelineRunView[] }>(
      `/projects/${encodeURIComponent(projectId)}/harness/pipelines`,
    ),

  startPipeline: (
    projectId: string,
    payload: {
      readonly conversationId: string;
      readonly goal: string;
      readonly existingPipelineRunId?: string;
      readonly budget?: {
        readonly maxTotalTokens?: number;
        readonly maxCloudCredits?: number;
      };
    },
  ) =>
    daemonFetch<{ readonly pipeline: PipelineRunView }>(
      `/projects/${encodeURIComponent(projectId)}/harness/pipelines`,
      { method: "POST", body: JSON.stringify(payload) },
    ),

  rollbackPipeline: (
    projectId: string,
    pipelineRunId: string,
    rollbackFromRole: GamePipelineRoleId,
  ) =>
    daemonFetch<{ readonly pipeline: PipelineRunView }>(
      `/projects/${encodeURIComponent(projectId)}/harness/pipelines/${encodeURIComponent(pipelineRunId)}/rollback`,
      { method: "POST", body: JSON.stringify({ rollbackFromRole }) },
    ),

  getNetworkSettings: () => daemonFetch<NetworkSettingsState>("/settings/network"),

  updateNetworkSettings: (settings: NetworkSettings) =>
    daemonFetch<NetworkSettingsState>("/settings/network", {
      method: "PUT",
      body: JSON.stringify(settings),
    }),

  detectNetworkProxy: () =>
    daemonFetch<NetworkSettingsState>("/settings/network/detect", {
      method: "POST",
      body: JSON.stringify({}),
    }),

  testNetworkProxy: (settings: NetworkSettings) =>
    daemonFetch<NetworkConnectionTest>("/settings/network/test", {
      method: "POST",
      body: JSON.stringify(settings),
    }),

  subscribeEvents(onEvent: (evt: RuntimeSseEvent) => void): () => void {
    const { baseUrl, token } = getRuntimeConnection();
    const url = `${baseUrl}/events?token=${encodeURIComponent(token)}`;
    const source = new EventSource(url);

    source.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(msg.data) as RuntimeSseEvent;
        onEvent(parsed);
      } catch {
        // 忽略心跳帧
      }
    };

    return () => {
      source.close();
    };
  },
};
