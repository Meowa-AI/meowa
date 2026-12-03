// 前端与本地 Fastify 守护进程的强鉴权 HTTP + SSE + 双引擎预览实时通信客户端
import type { MeowaDesktopBridge } from "../desktop/preload.cjs";
import type {
  AgentRuntimeStatus,
  ExternalMcpServerConfig,
  ExternalMcpServerStatus,
  UpdateAgentRuntimeRequest,
} from "../shared/agent-runtimes.js";
import { LOCAL_DEV_FALLBACK_TOKEN } from "../shared/brand.js";
import type {
  AgentModelRef,
  AgentModelSummary,
  AgentReasoningLevel,
  ConversationDetail,
  ConversationSummary,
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
  StartWebPreviewRequest,
  WebPlaytestResult,
  WebPlaytestStep,
  WebPreviewStatus,
} from "../shared/web-preview.js";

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
    throw new Error(body?.error || body?.message || `请求失败 (${response.status})`);
  }

  return (await response.json()) as T;
}

export const studioApi = {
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

  createProject: (payload: {
    readonly name?: string;
    readonly workspacePath?: string;
    readonly engineKind?: ProjectEngineKind;
  }) =>
    daemonFetch<{
      readonly project: ProjectState;
      readonly initialConversation: ConversationDetail;
    }>("/projects", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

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
