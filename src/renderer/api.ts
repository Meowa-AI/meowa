// 前端与本地 Fastify 守护进程的强鉴权 HTTP + SSE + 双引擎预览实时通信客户端
import type { MeowaDesktopBridge } from "../desktop/preload.cjs";
import type { OptionalModuleStatus } from "../shared/modules-contract.js";
import type {
  MeowaSplitSourceManifest,
  PixelArtCheckReport,
} from "@meowa/godot-exporters";
import type {
  VideoJobRecord,
  VideoMediaDiscoveryResult,
  VideoProjectDocument,
  VideoProjectPatchOp,
  VideoQualityPreset,
  ShotPlanDocument,
  SlotRegistryDocument,
  PerformanceSpecDocument,
  LocaleOverlayDocument,
} from "@meowa/video-core";
import type {
  AgentRuntimeStatus,
  ExternalMcpServerConfig,
  ExternalMcpServerStatus,
  UpdateAgentRuntimeRequest,
} from "../shared/agent-runtimes.js";
import { LOCAL_DEV_FALLBACK_TOKEN } from "../shared/brand.js";
import type {
  CanvasAgentMediaPart,
  CanvasAgentPollResponse,
  CanvasAgentState,
  CanvasAgentSubmitRequest,
} from "../shared/canvas-agent-contract.js";
import type {
  CanonicalCanvasBoard,
  CanonicalCanvasElement,
  GameDataTableDocument,
} from "../shared/canvas-contract.js";
import type {
  AssetLinkRecord,
  BaseImageSourceKind,
  CloudAssetLibraryItem,
  CloudCanvasProjectSummary,
  CloudCreativeMessageView,
  CloudCreativeThreadSummary,
  MeowaCloudAccountStatus,
  MeowaV2WorkflowKind,
  TrackedV2JobRecord,
  V2PricingEstimateResult,
  V2TemplateCatalogItem,
} from "../shared/cloud-v2-contract.js";
import type {
  GitCommitResult,
  GitFileDiffResponse,
  GitStatusSnapshot,
} from "../shared/git.js";
import type {
  MeowaSkillsInstallScope,
  MeowaSkillsStatusResponse,
  MeowaSkillsSyncResult,
} from "../shared/meowa-skills.js";
import type {
  CreateTerminalSessionRequest,
  SendTerminalInputRequest,
  TerminalSessionDetail,
  TerminalSessionSummary,
} from "../shared/terminal.js";
import type {
  GameDesignerDocContent,
  GameDesignerDocSummary,
  GameDesignerState,
  GameDesignerSubmitRequest,
} from "../shared/game-designer-contract.js";
import type {
  AgentAccessMode,
  AgentApprovalDecision,
  AgentModelRef,
  AgentModelSummary,
  AgentReasoningLevel,
  ConversationDetail,
  ConversationSummary,
  ModelOAuthOperationStatus,
  ModelProviderSummary,
  PendingAgentApproval,
  ProjectDeleteCheckResponse,
  ProjectDeleteRequest,
  ProjectDeleteResponse,
  ProjectEngineKind,
  ProjectPreferredView,
  ProjectState,
  PromptMode,
  RuntimeSseEvent,
  SaveCustomProviderRequest,
  UndoTurnRequest,
  UndoTurnResponse,
  UserPromptAttachment,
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
import type { ProjectPreviewAnalysis } from "../shared/preview-analysis.js";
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
import type {
  ApplyProjectLibraryUpdateRequest,
  ApplyProjectLibraryUpdateResponse,
  IngestFromCanvasElementRequest,
  IngestFromCloudItemRequest,
  IngestFromWorkspaceRequest,
  IngestUploadedFilesRequest,
  LibraryFolder,
  LibraryItem,
  LibraryItemKind,
  LibraryStorageStatus,
  MaterializeLibraryItemRequest,
  MaterializeLibraryItemResponse,
  PatchLibraryItemRequest,
  ProjectLibraryUpdateCandidate,
} from "../shared/library-contract.js";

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
    token: import.meta.env?.DEV ? LOCAL_DEV_FALLBACK_TOKEN : "",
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
      code?: string;
      remoteTitle?: string;
      activeJobId?: string;
      hazards?: unknown;
    } | null;
    // Fastify 标准异常体形如 { error: "Internal Server Error", message: "具体原因" }，优先展示详细 message，并保留业务扩展字段
    const err = new Error(body?.message || body?.error || `请求失败 (${response.status})`) as Error & {
      code?: string;
      statusCode?: number;
      remoteTitle?: string;
      activeJobId?: string;
      hazards?: unknown;
    };
    if (body?.code) err.code = body.code;
    if (body?.remoteTitle) err.remoteTitle = body.remoteTitle;
    if (body?.activeJobId) err.activeJobId = body.activeJobId;
    if (body?.hazards !== undefined) err.hazards = body.hazards;
    err.statusCode = response.status;
    throw err;
  }

  return (await response.json()) as T;
}

/** 拼接免自定义 Header 的本地云媒体展示代理地址（支持直接传 assetId，或对完整路径做 u_<base64url> 安全编码） */
export function buildCloudMediaProxyUrl(assetIdOrUrl: string): string {
  const { baseUrl, token } = getRuntimeConnection();
  const trimmed = assetIdOrUrl.trim();
  let encodedSegment: string;
  if (trimmed.startsWith("/") || trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
    const b64 = btoa(unescape(encodeURIComponent(trimmed)))
      .replace(/\+/gu, "-")
      .replace(/\//gu, "_")
      .replace(/=+$/gu, "");
    encodedSegment = `u_${b64}`;
  } else {
    encodedSegment = encodeURIComponent(trimmed);
  }
  return `${baseUrl}/cloud-media/${encodedSegment}?token=${encodeURIComponent(token)}`;
}

/** 拼接 Local-First 本机不可变 CAS 0ms 直读媒体地址（强缓存，永不重复下载） */
export function buildLocalCasMediaUrl(sha256: string): string {
  const { baseUrl, token } = getRuntimeConnection();
  return `${baseUrl}/cas-media/${encodeURIComponent(sha256)}?token=${encodeURIComponent(token)}`;
}

/** 拼接工作区内本地已烘焙贴图或音频的 0ms 直读预览地址 */
export function buildWorkspaceMediaUrl(projectId: string, relativePath: string): string {
  const { baseUrl, token } = getRuntimeConnection();
  return `${baseUrl}/workspace-media/${encodeURIComponent(projectId)}?path=${encodeURIComponent(relativePath)}&token=${encodeURIComponent(token)}`;
}

/** 拼接本地个人素材库受保护 CAS 对象 0ms 强缓存直读地址 */
export function buildLibraryBlobMediaUrl(sha256: string): string {
  const { baseUrl, token } = getRuntimeConnection();
  return `${baseUrl}/library/blobs/${encodeURIComponent(sha256)}?token=${encodeURIComponent(token)}`;
}

/** 拼接已鉴权视频交付媒体流地址（支持 HTTP Range 拖动播放 MP4 / 查看审校九宫格 / 下载 SRT） */
export function buildVideoMediaUrl(
  projectId: string,
  slug: string,
  revisionId: string,
  fileName: string,
): string {
  const { baseUrl, token } = getRuntimeConnection();
  return `${baseUrl}/video-media/${encodeURIComponent(projectId)}/${encodeURIComponent(slug)}/${encodeURIComponent(revisionId)}/${encodeURIComponent(fileName)}?token=${encodeURIComponent(token)}`;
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

  probeDesktopPkceEndpoint: () =>
    daemonFetch<{ readonly supported: boolean }>("/cloud/auth/pkce/probe"),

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

  listCloudProjects: (refresh = false) =>
    daemonFetch<{ readonly projects: readonly CloudCanvasProjectSummary[] }>(
      `/cloud/projects${refresh ? "?refresh=1" : ""}`,
    ),

  openCloudProjectWorkspace: (
    cloudProjectId: string,
    options?: { readonly engineKind?: ProjectEngineKind; readonly customName?: string },
  ) =>
    daemonFetch<{
      readonly project: ProjectState;
      readonly board: CanonicalCanvasBoard;
      readonly initialConversation: ConversationDetail;
    }>(`/cloud/projects/${encodeURIComponent(cloudProjectId)}/open-workspace`, {
      method: "POST",
      body: JSON.stringify(options ?? {}),
    }),

  listCloudAssetLibrary: (params?: {
    readonly category?: CloudAssetLibraryItem["category"] | "all";
    readonly query?: string;
    readonly cloudProjectId?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.category) qs.set("category", params.category);
    if (params?.query) qs.set("query", params.query);
    if (params?.cloudProjectId) qs.set("cloudProjectId", params.cloudProjectId);
    const suffix = qs.toString();
    return daemonFetch<{ readonly items: readonly CloudAssetLibraryItem[] }>(
      `/cloud/asset-library${suffix ? `?${suffix}` : ""}`,
    );
  },

  importCloudAssetItemToProject: (
    projectId: string,
    payload: {
      readonly cloudProjectId: string;
      readonly elementId: string;
      readonly boardId?: string;
      readonly materializeToAssets?: boolean;
    },
  ) =>
    daemonFetch<{
      readonly ok: boolean;
      readonly board: CanonicalCanvasBoard;
      readonly addedElementId: string;
      readonly workspaceRelativePath?: string;
      readonly localCasSha256?: string;
    }>(`/projects/${encodeURIComponent(projectId)}/cloud/import-asset-item`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  syncCanvasBoardToCloud: (projectId: string, boardId: string) =>
    daemonFetch<{ readonly board: CanonicalCanvasBoard }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/boards/${encodeURIComponent(boardId)}/sync-cloud`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    ),

  pullCanvasBoardFromCloud: (projectId: string, boardId: string) =>
    daemonFetch<{ readonly board: CanonicalCanvasBoard }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/boards/${encodeURIComponent(boardId)}/pull-cloud`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    ),

  hydrateCloudCanvasNode: (projectId: string, boardId: string, elementId: string) =>
    daemonFetch<{ readonly hydrated: boolean; readonly localCasSha256?: string }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/boards/${encodeURIComponent(boardId)}/hydrate-node`,
      {
        method: "POST",
        body: JSON.stringify({ elementId }),
      },
    ),

  listCloudJobs: (projectId?: string) =>
    daemonFetch<{ readonly jobs: readonly TrackedV2JobRecord[] }>(
      `/cloud/jobs${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ""}`,
    ),

  listCanvasBoards: (projectId: string) =>
    daemonFetch<{ readonly boards: readonly CanonicalCanvasBoard[] }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/boards`,
    ),

  createCanvasBoard: (
    projectId: string,
    payload?: { readonly title?: string; readonly syncCloud?: boolean },
  ) =>
    daemonFetch<{ readonly board: CanonicalCanvasBoard }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/boards`,
      {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      },
    ),

  renameCanvasBoard: (projectId: string, boardId: string, title: string) =>
    daemonFetch<{ readonly board: CanonicalCanvasBoard }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/boards/${encodeURIComponent(boardId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ title }),
      },
    ),

  reorderCanvasBoards: (projectId: string, boardIds: readonly string[]) =>
    daemonFetch<{ readonly boards: readonly CanonicalCanvasBoard[] }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/boards-order`,
      {
        method: "PUT",
        body: JSON.stringify({ boardIds }),
      },
    ),

  deleteCanvasBoard: (projectId: string, boardId: string) =>
    daemonFetch<{
      readonly deletedBoardId: string;
      readonly boards: readonly CanonicalCanvasBoard[];
    }>(`/projects/${encodeURIComponent(projectId)}/canvas/boards/${encodeURIComponent(boardId)}`, {
      method: "DELETE",
    }),

  syncGameCanvases: (projectId: string) =>
    daemonFetch<{
      readonly gameId: string | null;
      readonly project: ProjectState;
      readonly boards: readonly CanonicalCanvasBoard[];
    }>(`/projects/${encodeURIComponent(projectId)}/canvas/sync-game-canvases`, {
      method: "POST",
      body: JSON.stringify({}),
    }),

  importCanvasDroppedMedia: (
    projectId: string,
    boardId: string,
    payload: {
      readonly filename: string;
      readonly mimeType: string;
      readonly base64Data: string;
      readonly worldX: number;
      readonly worldY: number;
      readonly width?: number;
      readonly height?: number;
      readonly sampling?: "nearest" | "linear";
    },
  ) =>
    daemonFetch<{
      readonly board: CanonicalCanvasBoard;
      readonly addedElement: CanonicalCanvasElement;
    }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/boards/${encodeURIComponent(boardId)}/import-media`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  // 画布内嵌「小美 Agent（asset_creator）」对话、轮询与落画布接口
  getCanvasAgentState: (projectId: string, boardId: string) =>
    daemonFetch<{ readonly state: CanvasAgentState }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/boards/${encodeURIComponent(boardId)}/agent`,
    ),

  hydrateCanvasAgent: (
    projectId: string,
    boardId: string,
    payload?: { readonly threadId?: string; readonly newThread?: boolean },
  ) =>
    daemonFetch<{ readonly state: CanvasAgentState }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/boards/${encodeURIComponent(boardId)}/agent/hydrate`,
      {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      },
    ),

  sendCanvasAgentMessage: (
    projectId: string,
    boardId: string,
    payload: CanvasAgentSubmitRequest,
  ) =>
    daemonFetch<{ readonly state: CanvasAgentState }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/boards/${encodeURIComponent(boardId)}/agent/messages`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  pollCanvasAgent: (projectId: string, boardId: string) =>
    daemonFetch<CanvasAgentPollResponse>(
      `/projects/${encodeURIComponent(projectId)}/canvas/boards/${encodeURIComponent(boardId)}/agent/poll`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    ),

  cancelCanvasAgent: (projectId: string, boardId: string) =>
    daemonFetch<{ readonly state: CanvasAgentState }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/boards/${encodeURIComponent(boardId)}/agent/cancel`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    ),

  placeCanvasAgentMedia: (projectId: string, boardId: string, media: CanvasAgentMediaPart) =>
    daemonFetch<{ readonly board: CanonicalCanvasBoard; readonly elementId: string }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/boards/${encodeURIComponent(boardId)}/agent/place-media`,
      {
        method: "POST",
        body: JSON.stringify({ media }),
      },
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

  // 仅保存分层源工程（.meowa/sources/<assetId>/），不烘焙 Godot 资源文件
  saveSplitSource: (
    projectId: string,
    assetId: string,
    payload: {
      readonly manifest: MeowaSplitSourceManifest;
      readonly companionFilesBase64?: Readonly<Record<string, string>>;
    },
  ) =>
    daemonFetch<{
      readonly assetId: string;
      readonly sourceDir: string;
      readonly savedFiles: readonly string[];
      readonly primaryCasSha256?: string;
    }>(`/projects/${encodeURIComponent(projectId)}/canvas/sources/${encodeURIComponent(assetId)}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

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
      readonly primaryCasSha256?: string;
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

  /** 拉取云端 V2 像素 / 高清 / Spine 官方模板列表 */
  listV2Templates: (kind: "pixel" | "hd" | "spine") =>
    daemonFetch<{ readonly templates: readonly V2TemplateCatalogItem[] }>(
      `/cloud/v2/templates/${encodeURIComponent(kind)}`,
    ),

  /** 实时估算 V2 创作任务的积分消耗 */
  estimateV2Pricing: (workflow: MeowaV2WorkflowKind, params?: Record<string, unknown>) =>
    daemonFetch<V2PricingEstimateResult>("/cloud/v2/pricing/estimate", {
      method: "POST",
      body: JSON.stringify({ workflow, ...(params ? { params } : {}) }),
    }),

  /** 从特定画布板发起 V2 AI 生图/加工（main 板同步写云端 ChatThread 与原子闭账本，子画布走本地隔离） */
  runCanvasBoardV2Workflow: (
    projectId: string,
    boardId: string,
    payload: {
      readonly workflow: MeowaV2WorkflowKind;
      readonly promptText?: string;
      readonly operationId?: string;
      readonly localInputPath?: string;
      readonly referenceElementIds?: readonly string[];
      readonly payload?: Record<string, unknown>;
      readonly targetSubdir?: string;
      readonly baseFilename?: string;
      readonly worldX?: number;
      readonly worldY?: number;
    },
  ) =>
    daemonFetch<{
      readonly ok: boolean;
      readonly mode: "cloud-synced-main" | "local-only-subboard";
      readonly operationId: string;
      readonly jobId?: string;
      readonly requestMessageId?: string;
      readonly threadId?: string;
      readonly files: readonly AssetLinkRecord[];
      readonly board: CanonicalCanvasBoard;
    }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/boards/${encodeURIComponent(boardId)}/v2-workflow`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  /** 通知守护进程用户在异步任务尚未物化完成前已主动从画布删除目标元素 */
  markPendingCanvasElementDeleted: (projectId: string, elementId: string) =>
    daemonFetch<{ readonly ok: boolean }>(
      `/projects/${encodeURIComponent(projectId)}/canvas/pending-element-deleted`,
      {
        method: "POST",
        body: JSON.stringify({ elementId }),
      },
    ),

  /** 读取已绑定云项目的只读创作记录（双轨会话栏「云画布记录」） */
  listCloudCreativeRecords: (
    projectId: string,
    params?: { readonly threadId?: string; readonly afterSeq?: number; readonly limit?: number },
  ) => {
    const qs = new URLSearchParams();
    if (params?.threadId) qs.set("threadId", params.threadId);
    if (params?.afterSeq !== undefined) qs.set("afterSeq", String(params.afterSeq));
    if (params?.limit !== undefined) qs.set("limit", String(params.limit));
    const suffix = qs.toString();
    return daemonFetch<{
      readonly cloudProjectId: string | null;
      readonly threads: readonly CloudCreativeThreadSummary[];
      readonly activeThreadId: string | null;
      readonly messages: readonly CloudCreativeMessageView[];
      readonly nextAfterSeq: number | null;
    }>(
      `/projects/${encodeURIComponent(projectId)}/cloud/creative-records${suffix ? `?${suffix}` : ""}`,
    );
  },

  /** 显式开启本地工程的云端同步（串行懒绑定并首次推送 main 主画布） */
  lazyBindProjectToCloud: (projectId: string) =>
    daemonFetch<{ readonly project: ProjectState; readonly board: CanonicalCanvasBoard }>(
      `/projects/${encodeURIComponent(projectId)}/cloud/lazy-bind`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    ),

  /** 更新尚未打开为本地工作区的纯云项目（重命名或置顶） */
  updateUnopenedCloudProject: (
    cloudProjectId: string,
    patch: { readonly title?: string; readonly pinnedAt?: number | null },
  ) =>
    daemonFetch<{ readonly id: string; readonly title: string; readonly pinnedAt: number | null }>(
      `/cloud/projects/${encodeURIComponent(cloudProjectId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    ),

  /** 删除尚未打开为本地工作区的纯云项目（校验 projects:delete Scope 与 409 活跃任务保护） */
  deleteUnopenedCloudProject: (cloudProjectId: string) =>
    daemonFetch<{ readonly deleted: true }>(
      `/cloud/projects/${encodeURIComponent(cloudProjectId)}`,
      {
        method: "DELETE",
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

  getPreviewAnalysis: (projectId: string) =>
    daemonFetch<ProjectPreviewAnalysis>(
      `/projects/${encodeURIComponent(projectId)}/preview-analysis`,
    ),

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

  listModels: (rescan = false) =>
    daemonFetch<{
      readonly models: readonly AgentModelSummary[];
      readonly defaultModel?: AgentModelRef;
    }>(`/models${rescan ? "?rescan=1" : ""}`),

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

  /** 项目元数据治理：重命名（带云标题冲突保护）、置顶（pinnedAt）与首选视图偏好 */
  updateProjectMeta: (
    projectId: string,
    patch: {
      readonly name?: string;
      readonly pinnedAt?: number | null;
      readonly preferredView?: ProjectPreferredView;
      readonly forceTitleOverwrite?: boolean;
    },
  ) =>
    daemonFetch<{ readonly project: ProjectState; readonly cloudSynced: boolean }>(
      `/projects/${encodeURIComponent(projectId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    ),

  /** 删除项目前五维脏状态预检与短效一次性确认令牌签发 */
  prepareProjectDeleteCheck: (projectId: string) =>
    daemonFetch<ProjectDeleteCheckResponse>(
      `/projects/${encodeURIComponent(projectId)}/delete-check`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    ),

  /** 执行七步分级安全项目删除 */
  deleteProject: (projectId: string, payload: ProjectDeleteRequest) =>
    daemonFetch<ProjectDeleteResponse>(
      `/projects/${encodeURIComponent(projectId)}/delete`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  /** 恢复处于 unavailable（远端 404 或无权限）的云绑定项目 */
  recoverProjectCloudBinding: (
    projectId: string,
    action: "convert-to-local" | "recreate-cloud",
  ) =>
    daemonFetch<{ readonly project: ProjectState }>(
      `/projects/${encodeURIComponent(projectId)}/cloud-binding/recover`,
      {
        method: "POST",
        body: JSON.stringify({ action }),
      },
    ),

  /** 查询打开项目时的三优先级智能路由建议（workbench / planner / canvas） */
  getProjectOpenRouteHint: (projectId: string) =>
    daemonFetch<{
      readonly recommendedView: ProjectPreferredView;
      readonly hasEngineFiles: boolean;
    }>(`/projects/${encodeURIComponent(projectId)}/open-route-hint`),

  /** 策划 Agent（立项）：读取本地状态快照 */
  getGameDesignerState: (projectId: string) =>
    daemonFetch<GameDesignerState>(`/projects/${encodeURIComponent(projectId)}/game-designer`),

  /** 策划 Agent：零云画布副作用水合（拉取策划对话线程、接力网页端 active-run、同步设计文档） */
  hydrateGameDesigner: (
    projectId: string,
    payload?: {
      readonly cloudProjectId?: string;
      readonly threadId?: string;
      readonly forceMessages?: boolean;
    },
  ) =>
    daemonFetch<GameDesignerState>(
      `/projects/${encodeURIComponent(projectId)}/game-designer/hydrate`,
      {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      },
    ),

  /** 策划 Agent：解决本地立项文档与云端设计文档的并发冲突 */
  resolveGameDesignerConflict: (
    projectId: string,
    payload: { readonly path: string; readonly strategy: "adopt-cloud" | "keep-local" },
  ) =>
    daemonFetch<GameDesignerState>(
      `/projects/${encodeURIComponent(projectId)}/game-designer/resolve-conflict`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  /** 策划 Agent：基于当前立项策划案正式开启 Godot / Web 游戏开发并将文档挂载上主画布 */
  startGameDevFromPlanner: (projectId: string, engineKind: ProjectEngineKind) =>
    daemonFetch<{
      readonly project: ProjectState;
      readonly board: CanonicalCanvasBoard | null;
      readonly docs: readonly GameDesignerDocSummary[];
    }>(`/projects/${encodeURIComponent(projectId)}/game-designer/start-dev`, {
      method: "POST",
      body: JSON.stringify({ engineKind }),
    }),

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

  createConversation: (
    projectId: string,
    input?:
      | string
      | {
          readonly title?: string;
          readonly model?: AgentModelRef;
          readonly reasoningLevel?: AgentReasoningLevel;
          readonly accessMode?: AgentAccessMode;
        },
  ) =>
    daemonFetch<{ readonly conversation: ConversationDetail }>(
      `/projects/${encodeURIComponent(projectId)}/conversations`,
      {
        method: "POST",
        body: JSON.stringify(typeof input === "string" ? { title: input } : (input ?? {})),
      },
    ),

  getConversation: (projectId: string, conversationId: string) =>
    daemonFetch<{ readonly conversation: ConversationDetail }>(
      `/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}`,
    ),

  updateConversation: (
    projectId: string,
    conversationId: string,
    patch: {
      readonly title?: string;
      readonly model?: AgentModelRef;
      readonly reasoningLevel?: AgentReasoningLevel;
      readonly accessMode?: AgentAccessMode;
    },
  ) =>
    daemonFetch<{ readonly conversation: ConversationDetail }>(
      `/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    ),

  deleteConversation: (projectId: string, conversationId: string) =>
    daemonFetch<{ readonly deleted: boolean }>(
      `/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}`,
      { method: "DELETE" },
    ),

  compactConversation: (projectId: string, conversationId: string) =>
    daemonFetch<{
      readonly conversation: ConversationDetail;
      readonly summary: string;
      readonly compactedMessages: number;
    }>(
      `/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/compact`,
      { method: "POST", body: JSON.stringify({}) },
    ),

  // 内嵌终端会话 API（纯 JS/TS 跨平台实现，实时输出走单例 SSE）
  listTerminalSessions: (projectId: string) =>
    daemonFetch<{ readonly sessions: readonly TerminalSessionSummary[] }>(
      `/projects/${encodeURIComponent(projectId)}/terminal/sessions`,
    ),

  createTerminalSession: (projectId: string, payload: CreateTerminalSessionRequest = {}) =>
    daemonFetch<{ readonly session: TerminalSessionDetail }>(
      `/projects/${encodeURIComponent(projectId)}/terminal/sessions`,
      { method: "POST", body: JSON.stringify(payload) },
    ),

  getTerminalSession: (projectId: string, sessionId: string) =>
    daemonFetch<{ readonly session: TerminalSessionDetail }>(
      `/projects/${encodeURIComponent(projectId)}/terminal/sessions/${encodeURIComponent(sessionId)}`,
    ),

  sendTerminalInput: (
    projectId: string,
    sessionId: string,
    payload: SendTerminalInputRequest,
  ) =>
    daemonFetch<{ readonly session: TerminalSessionSummary }>(
      `/projects/${encodeURIComponent(projectId)}/terminal/sessions/${encodeURIComponent(sessionId)}/input`,
      { method: "POST", body: JSON.stringify(payload) },
    ),

  clearTerminalSession: (projectId: string, sessionId: string) =>
    daemonFetch<{ readonly session: TerminalSessionSummary }>(
      `/projects/${encodeURIComponent(projectId)}/terminal/sessions/${encodeURIComponent(sessionId)}/clear`,
      { method: "POST", body: JSON.stringify({}) },
    ),

  restartTerminalSession: (projectId: string, sessionId: string) =>
    daemonFetch<{ readonly session: TerminalSessionSummary }>(
      `/projects/${encodeURIComponent(projectId)}/terminal/sessions/${encodeURIComponent(sessionId)}/restart`,
      { method: "POST", body: JSON.stringify({}) },
    ),

  closeTerminalSession: (projectId: string, sessionId: string) =>
    daemonFetch<{ readonly closed: boolean }>(
      `/projects/${encodeURIComponent(projectId)}/terminal/sessions/${encodeURIComponent(sessionId)}`,
      { method: "DELETE" },
    ),

  // 原生 Git 状态、Unified Diff 审阅与暂存/提交 API
  getGitStatus: (projectId: string) =>
    daemonFetch<GitStatusSnapshot>(`/projects/${encodeURIComponent(projectId)}/git/status`),

  getGitDiff: (projectId: string, relPath: string, staged = false) =>
    daemonFetch<GitFileDiffResponse>(
      `/projects/${encodeURIComponent(projectId)}/git/diff?path=${encodeURIComponent(relPath)}&staged=${staged ? "1" : "0"}`,
    ),

  stageGitFiles: (projectId: string, paths: readonly string[] | "all") =>
    daemonFetch<GitStatusSnapshot>(`/projects/${encodeURIComponent(projectId)}/git/stage`, {
      method: "POST",
      body: JSON.stringify({ paths }),
    }),

  unstageGitFiles: (projectId: string, paths: readonly string[] | "all") =>
    daemonFetch<GitStatusSnapshot>(`/projects/${encodeURIComponent(projectId)}/git/unstage`, {
      method: "POST",
      body: JSON.stringify({ paths }),
    }),

  discardGitFile: (projectId: string, targetPath: string, untracked = false) =>
    daemonFetch<GitStatusSnapshot>(`/projects/${encodeURIComponent(projectId)}/git/discard`, {
      method: "POST",
      body: JSON.stringify({ path: targetPath, untracked }),
    }),

  commitGitChanges: (projectId: string, message: string) =>
    daemonFetch<GitCommitResult & { readonly status: GitStatusSnapshot }>(
      `/projects/${encodeURIComponent(projectId)}/git/commit`,
      { method: "POST", body: JSON.stringify({ message }) },
    ),

  initGitRepo: (projectId: string) =>
    daemonFetch<GitStatusSnapshot>(`/projects/${encodeURIComponent(projectId)}/git/init`, {
      method: "POST",
      body: JSON.stringify({}),
    }),

  // 官方 Meowa-AI/meowa-skills 检测与一键安装/更新 API
  getMeowaSkillsStatus: (projectId?: string, checkRemote = false) => {
    const q = new URLSearchParams();
    if (projectId) q.set("projectId", projectId);
    if (checkRemote) q.set("checkRemote", "1");
    const suffix = q.toString();
    return daemonFetch<MeowaSkillsStatusResponse>(
      `/meowa-skills/status${suffix ? `?${suffix}` : ""}`,
    );
  },

  syncMeowaSkills: (scope: MeowaSkillsInstallScope, projectId?: string) =>
    daemonFetch<MeowaSkillsSyncResult>("/meowa-skills/sync", {
      method: "POST",
      body: JSON.stringify({ scope, ...(projectId ? { projectId } : {}) }),
    }),

  uninstallMeowaSkills: (scope: MeowaSkillsInstallScope, projectId?: string) =>
    daemonFetch<{ readonly ok: boolean; readonly status: MeowaSkillsStatusResponse }>(
      "/meowa-skills/uninstall",
      {
        method: "POST",
        body: JSON.stringify({ scope, ...(projectId ? { projectId } : {}) }),
      },
    ),

  submitTurn: (
    projectId: string,
    conversationId: string,
    payload: {
      readonly prompt: string;
      readonly attachments?: readonly UserPromptAttachment[];
      readonly mode?: PromptMode;
      readonly model?: AgentModelRef;
      readonly reasoningLevel?: AgentReasoningLevel;
    },
  ) =>
    daemonFetch<{ readonly conversation: ConversationDetail }>(
      `/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/turns`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  respondApproval: (
    projectId: string,
    conversationId: string,
    approvalId: string,
    decision: AgentApprovalDecision,
  ) =>
    daemonFetch<{
      readonly ok: boolean;
      readonly approval: PendingAgentApproval;
      readonly decision: AgentApprovalDecision;
    }>(
      `/projects/${encodeURIComponent(projectId)}/conversations/${encodeURIComponent(conversationId)}/approvals/${encodeURIComponent(approvalId)}`,
      {
        method: "POST",
        body: JSON.stringify({ decision }),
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

  listOptionalModules: () =>
    daemonFetch<{ readonly modules: readonly OptionalModuleStatus[] }>("/modules"),

  getOptionalModule: (moduleId: string) =>
    daemonFetch<{ readonly module: OptionalModuleStatus }>(
      `/modules/${encodeURIComponent(moduleId)}`,
    ),

  installOptionalModule: (moduleId: string) =>
    daemonFetch<{ readonly jobId: string; readonly status: OptionalModuleStatus }>(
      `/modules/${encodeURIComponent(moduleId)}/install`,
      { method: "POST", body: JSON.stringify({}) },
    ),

  cancelOptionalModule: (moduleId: string) =>
    daemonFetch<{ readonly cancelled: boolean }>(
      `/modules/${encodeURIComponent(moduleId)}/cancel`,
      { method: "POST", body: JSON.stringify({}) },
    ),

  uninstallOptionalModule: (moduleId: string) =>
    daemonFetch<{ readonly module: OptionalModuleStatus }>(
      `/modules/${encodeURIComponent(moduleId)}`,
      { method: "DELETE" },
    ),

  // ── 个人素材库（本地优先、跨项目共享）──
  getLibraryStatus: () =>
    daemonFetch<{ readonly status: LibraryStorageStatus }>("/library/status"),

  relocateLibraryDir: (targetDir: string | null) =>
    daemonFetch<{ readonly ok: boolean; readonly status: LibraryStorageStatus }>(
      "/library/location",
      {
        method: "PUT",
        body: JSON.stringify({ targetDir }),
      },
    ),

  runLibraryGc: () =>
    daemonFetch<{
      readonly ok: boolean;
      readonly purgedTrashItems: number;
      readonly deletedOrphanBlobs: number;
      readonly reclaimedBytes: number;
      readonly status: LibraryStorageStatus;
    }>("/library/gc", { method: "POST", body: JSON.stringify({}) }),

  createLibraryFolder: (name: string) =>
    daemonFetch<{ readonly folder: LibraryFolder; readonly folders: readonly LibraryFolder[] }>(
      "/library/folders",
      {
        method: "POST",
        body: JSON.stringify({ name }),
      },
    ),

  deleteLibraryFolder: (folderId: string) =>
    daemonFetch<{ readonly ok: boolean; readonly folders: readonly LibraryFolder[] }>(
      `/library/folders/${encodeURIComponent(folderId)}`,
      { method: "DELETE" },
    ),

  listLibraryItems: (params?: {
    readonly kind?: LibraryItemKind | "all";
    readonly query?: string;
    readonly tag?: string;
    readonly folderId?: string;
    readonly trash?: boolean;
  }) => {
    const qs = new URLSearchParams();
    if (params?.kind) qs.set("kind", params.kind);
    if (params?.query) qs.set("query", params.query);
    if (params?.tag) qs.set("tag", params.tag);
    if (params?.folderId) qs.set("folderId", params.folderId);
    if (params?.trash) qs.set("trash", "1");
    const qStr = qs.toString();
    return daemonFetch<{
      readonly items: readonly LibraryItem[];
      readonly unreadable: boolean;
    }>(`/library/items${qStr ? `?${qStr}` : ""}`);
  },

  uploadLibraryItems: (payload: IngestUploadedFilesRequest) =>
    daemonFetch<{ readonly ok: boolean; readonly item: LibraryItem }>("/library/items/upload", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  ingestWorkspaceFilesToLibrary: (payload: IngestFromWorkspaceRequest) =>
    daemonFetch<{ readonly ok: boolean; readonly item: LibraryItem }>(
      "/library/items/ingest-workspace",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  ingestCanvasElementToLibrary: (payload: IngestFromCanvasElementRequest) =>
    daemonFetch<{ readonly ok: boolean; readonly item: LibraryItem }>(
      "/library/items/ingest-canvas",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  ingestCloudItemToLibrary: (payload: IngestFromCloudItemRequest) =>
    daemonFetch<{ readonly ok: boolean; readonly item: LibraryItem }>(
      "/library/items/ingest-cloud",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  patchLibraryItem: (itemId: string, patch: PatchLibraryItemRequest) =>
    daemonFetch<{ readonly ok: boolean; readonly item: LibraryItem }>(
      `/library/items/${encodeURIComponent(itemId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    ),

  uploadLibraryThumbnail: (itemId: string, thumbWebpBase64: string) =>
    daemonFetch<{ readonly ok: boolean; readonly item: LibraryItem }>(
      `/library/items/${encodeURIComponent(itemId)}/thumbnail`,
      {
        method: "PUT",
        body: JSON.stringify({ thumbWebpBase64 }),
      },
    ),

  deleteLibraryItem: (itemId: string, permanent = false) =>
    daemonFetch<{ readonly ok: boolean }>(
      `/library/items/${encodeURIComponent(itemId)}${permanent ? "?permanent=1" : ""}`,
      { method: "DELETE" },
    ),

  restoreLibraryItem: (itemId: string) =>
    daemonFetch<{ readonly ok: boolean; readonly item: LibraryItem }>(
      `/library/items/${encodeURIComponent(itemId)}/restore`,
      { method: "POST", body: JSON.stringify({}) },
    ),

  materializeLibraryItemToProject: (
    projectId: string,
    payload: MaterializeLibraryItemRequest,
  ) =>
    daemonFetch<MaterializeLibraryItemResponse>(
      `/projects/${encodeURIComponent(projectId)}/library/materialize`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  checkProjectLibraryUpdates: (projectId: string) =>
    daemonFetch<{ readonly updates: readonly ProjectLibraryUpdateCandidate[] }>(
      `/projects/${encodeURIComponent(projectId)}/library/updates`,
    ),

  applyProjectLibraryUpdate: (
    projectId: string,
    payload: ApplyProjectLibraryUpdateRequest,
  ) =>
    daemonFetch<ApplyProjectLibraryUpdateResponse>(
      `/projects/${encodeURIComponent(projectId)}/library/apply-update`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  discoverVideoMedia: (projectId: string, params?: { readonly boardId?: string; readonly page?: number; readonly pageSize?: number }) => {
    const q = new URLSearchParams();
    if (params?.boardId) q.set("boardId", params.boardId);
    if (params?.page) q.set("page", String(params.page));
    if (params?.pageSize) q.set("pageSize", String(params.pageSize));
    const suffix = q.toString() ? `?${q.toString()}` : "";
    return daemonFetch<VideoMediaDiscoveryResult>(
      `/projects/${encodeURIComponent(projectId)}/videos/media-catalog${suffix}`,
    );
  },

  listVideoProjects: (projectId: string) =>
    daemonFetch<{
      readonly projects: ReadonlyArray<{
        readonly slug: string;
        readonly title: string;
        readonly revision: number;
        readonly locales: readonly string[];
        readonly provenance: VideoProjectDocument["provenance"];
        readonly updatedAt: string;
      }>;
      readonly jobs: readonly VideoJobRecord[];
    }>(`/projects/${encodeURIComponent(projectId)}/videos`),

  getVideoProject: (projectId: string, slug: string) =>
    daemonFetch<{
      readonly project: VideoProjectDocument;
      readonly shotPlan: ShotPlanDocument;
      readonly performance: PerformanceSpecDocument;
      readonly slots: SlotRegistryDocument;
      readonly overlays: Readonly<Record<string, LocaleOverlayDocument>>;
      readonly staleAssets: ReadonlyArray<{
        readonly uri: string;
        readonly pinnedSha256: string;
        readonly currentSha256: string;
      }>;
      readonly jobs: readonly VideoJobRecord[];
    }>(`/projects/${encodeURIComponent(projectId)}/videos/${encodeURIComponent(slug)}`),

  patchVideoProject: (
    projectId: string,
    slug: string,
    payload: { readonly expectedRevision: number; readonly ops: readonly VideoProjectPatchOp[] },
  ) =>
    daemonFetch<{ readonly project: VideoProjectDocument }>(
      `/projects/${encodeURIComponent(projectId)}/videos/${encodeURIComponent(slug)}`,
      { method: "PATCH", body: JSON.stringify(payload) },
    ),

  startVideoJob: (
    projectId: string,
    slug: string,
    payload?: {
      readonly kind?: "render" | "audit";
      readonly locales?: readonly string[];
      readonly quality?: VideoQualityPreset;
      readonly audit?: boolean;
    },
  ) =>
    daemonFetch<{ readonly job: VideoJobRecord }>(
      `/projects/${encodeURIComponent(projectId)}/videos/${encodeURIComponent(slug)}/jobs`,
      { method: "POST", body: JSON.stringify(payload ?? {}) },
    ),

  getVideoJob: (projectId: string, jobId: string) =>
    daemonFetch<{ readonly job: VideoJobRecord }>(
      `/projects/${encodeURIComponent(projectId)}/videos/jobs/${encodeURIComponent(jobId)}`,
    ),

  cancelVideoJob: (projectId: string, jobId: string) =>
    daemonFetch<{ readonly job: VideoJobRecord }>(
      `/projects/${encodeURIComponent(projectId)}/videos/jobs/${encodeURIComponent(jobId)}/cancel`,
      { method: "POST", body: JSON.stringify({}) },
    ),

  attachVideoToCanvas: (
    projectId: string,
    slug: string,
    payload?: { readonly locale?: string; readonly boardId?: string; readonly revisionId?: string },
  ) =>
    daemonFetch<{
      readonly boardId: string;
      readonly elementId: string;
      readonly videoCasSha256: string;
    }>(
      `/projects/${encodeURIComponent(projectId)}/videos/${encodeURIComponent(slug)}/attach-to-canvas`,
      { method: "POST", body: JSON.stringify(payload ?? {}) },
    ),

  subscribeEvents(
    onEvent: (evt: RuntimeSseEvent) => void,
    options?: { readonly onError?: () => void },
  ): () => void {
    return subscribeSharedEvents(onEvent, options);
  },
};

/**
 * 渲染进程级单例复用 SSE 连接池：
 * 1. 全窗口最多只维护 1 条 EventSource 连接，彻底消除多组件订阅耗尽 Chromium 6 连接池导致 fetch 死锁的隐患；
 * 2. 追踪 lastEventId 并在断线重连时自动附带 ?after=<seq> 请求参数，防止断网或休眠恢复后丢事件；
 * 3. 当守护进程重启导致 baseUrl/token 变化时自动切换新连接。
 */
interface SharedSseSubscriber {
  readonly onEvent: (evt: RuntimeSseEvent) => void;
  readonly onError?: () => void;
}

const sharedSseSubscribers = new Set<SharedSseSubscriber>();
let sharedSseSource: EventSource | null = null;
let sharedSseConnKey = "";
let sharedSseLastSeq = 0;
let sharedSseReconnectTimer: ReturnType<typeof setTimeout> | null = null;

function closeSharedSseSource(): void {
  if (sharedSseReconnectTimer) {
    clearTimeout(sharedSseReconnectTimer);
    sharedSseReconnectTimer = null;
  }
  if (sharedSseSource) {
    sharedSseSource.close();
    sharedSseSource = null;
  }
}

function ensureSharedSseConnected(): void {
  if (sharedSseSubscribers.size === 0) {
    closeSharedSseSource();
    return;
  }
  const { baseUrl, token } = getRuntimeConnection();
  const nextKey = `${baseUrl}|${token}`;
  if (sharedSseConnKey !== nextKey) {
    closeSharedSseSource();
    sharedSseConnKey = nextKey;
    sharedSseLastSeq = 0;
  }
  if (sharedSseSource && sharedSseSource.readyState !== EventSource.CLOSED) {
    return;
  }
  closeSharedSseSource();

  const afterQuery = sharedSseLastSeq > 0 ? `&after=${encodeURIComponent(String(sharedSseLastSeq))}` : "";
  const url = `${baseUrl}/events?token=${encodeURIComponent(token)}${afterQuery}`;
  const source = new EventSource(url);
  sharedSseSource = source;

  source.onmessage = (msg) => {
    const seqNum = Number(msg.lastEventId);
    if (Number.isFinite(seqNum) && seqNum > sharedSseLastSeq) {
      sharedSseLastSeq = seqNum;
    }
    try {
      const parsed = JSON.parse(msg.data) as RuntimeSseEvent;
      for (const sub of [...sharedSseSubscribers]) {
        sub.onEvent(parsed);
      }
    } catch {
      // 忽略心跳帧
    }
  };

  source.onerror = () => {
    for (const sub of [...sharedSseSubscribers]) {
      sub.onError?.();
    }
    // 关闭浏览器默认不带 ?after= 的连接并由我们以最新 lastEventId 退避重连，避免断线丢事件
    source.close();
    if (sharedSseSource === source) {
      sharedSseSource = null;
    }
    if (sharedSseSubscribers.size > 0 && !sharedSseReconnectTimer) {
      sharedSseReconnectTimer = setTimeout(() => {
        sharedSseReconnectTimer = null;
        ensureSharedSseConnected();
      }, 1_000);
    }
  };
}

function subscribeSharedEvents(
  onEvent: (evt: RuntimeSseEvent) => void,
  options?: { readonly onError?: () => void },
): () => void {
  const subscriber: SharedSseSubscriber = {
    onEvent,
    ...(options?.onError ? { onError: options.onError } : {}),
  };
  sharedSseSubscribers.add(subscriber);
  ensureSharedSseConnected();

  return () => {
    sharedSseSubscribers.delete(subscriber);
    if (sharedSseSubscribers.size === 0) {
      closeSharedSseSource();
    }
  };
}
