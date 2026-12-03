// 前端与本地 Fastify 守护进程的强鉴权 HTTP + SSE 实时通信客户端
// 自动兼容 Electron 桌面宿主注入令牌与纯浏览器 Vite /api 开发代理模式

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
import type { MeowaDesktopBridge } from "../desktop/preload.cjs";

declare global {
  interface Window {
    readonly meowaDesktop?: MeowaDesktopBridge;
  }
}

function getRuntimeConnection(): { readonly baseUrl: string; readonly token: string } {
  if (typeof window !== "undefined" && window.meowaDesktop?.runtime) {
    return {
      baseUrl: window.meowaDesktop.runtime.daemonUrl.replace(/\/+$/u, ""),
      token: window.meowaDesktop.runtime.token,
    };
  }
  // 浏览器开发模式下通过 Vite /api 代理转发至本地 43210 守护进程
  return {
    baseUrl: "/api",
    token: LOCAL_DEV_FALLBACK_TOKEN,
  };
}

async function daemonFetch<T>(
  endpointPath: string,
  init?: RequestInit,
): Promise<T> {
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
    const body = (await response.json().catch(() => null)) as { error?: string; message?: string } | null;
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

  /** 订阅实时 SSE 事件流（支持断线后基于 lastEventId 自动续传） */
  subscribeEvents(onEvent: (evt: RuntimeSseEvent) => void): () => void {
    const { baseUrl, token } = getRuntimeConnection();
    const url = `${baseUrl}/events?token=${encodeURIComponent(token)}`;
    const source = new EventSource(url);

    source.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(msg.data) as RuntimeSseEvent;
        onEvent(parsed);
      } catch {
        // 忽略心跳注释或非标准帧
      }
    };

    return () => {
      source.close();
    };
  },
};
