// 统一设置中心弹窗：涵盖四大本地 BYOS 编程 Agent、BYOK 模型网关以及外部标准 MCP 连接配置
import React, { useEffect, useState } from "react";
import { BookOpen, Cloud, Cpu, Download, Gamepad2, Globe, KeyRound, Plug, Plus, RefreshCw, Trash2, X } from "lucide-react";
import type {
  AgentRuntimeStatus,
  ExternalMcpServerStatus,
} from "../../shared/agent-runtimes.js";
import type { MeowaCloudAccountStatus } from "../../shared/cloud-v2-contract.js";
import type {
  ModelOAuthOperationStatus,
  ModelProviderSummary,
  ProjectState,
  SaveCustomProviderRequest,
} from "../../shared/contracts.js";
import type { GodotEngineSettingsStatus } from "../../shared/godot.js";
import type { OptionalModuleStatus } from "../../shared/modules-contract.js";
import type {
  NetworkConnectionTest,
  NetworkProxyMode,
  NetworkSettingsState,
} from "../../shared/network-settings.js";
import { studioApi } from "../api.js";
import { useStudioPreferences } from "../i18n.js";
import { canSignInWithMeowaAccount, signInWithMeowaAccount } from "../meowa-account.js";
import { HarnessPipelineAndSkillsPanel } from "./HarnessPipelineAndSkillsPanel.js";

export type ProviderSettingsTab =
  | "cloud"
  | "agents"
  | "providers"
  | "mcp"
  | "skills"
  | "engines"
  | "network";

interface ProviderSettingsModalProps {
  readonly open: boolean;
  readonly providers: readonly ModelProviderSummary[];
  /** 可选默认定位的设置页签（例如点击左侧栏「Meowa Skill」时直达 skills 页签） */
  readonly initialTab?: ProviderSettingsTab;
  /** 当前打开的游戏项目（供「技能管家」执行项目作用域安装/更新） */
  readonly activeProject?: ProjectState | null;
  readonly workspaceRevision?: number;
  readonly onWorkspaceChanged?: () => void;
  readonly onClose: () => void;
  readonly onUpdated: (nextProviders: readonly ModelProviderSummary[]) => void;
}

export function ProviderSettingsModal(
  props: ProviderSettingsModalProps,
): React.ReactElement | null {
  const {
    open,
    providers,
    initialTab = "agents",
    activeProject = null,
    workspaceRevision = 0,
    onWorkspaceChanged,
    onClose,
    onUpdated,
  } = props;
  const { dict, theme, locale } = useStudioPreferences();

  const [tab, setTab] = useState<ProviderSettingsTab>(initialTab);

  // 每次弹窗打开时对齐外部指定的默认页签
  useEffect(() => {
    if (open) {
      setTab(initialTab);
    }
  }, [initialTab, open]);
  const [runtimes, setRuntimes] = useState<readonly AgentRuntimeStatus[]>([]);
  const [pathDrafts, setPathDrafts] = useState<Record<string, string>>({});
  const [mcpServers, setMcpServers] = useState<readonly ExternalMcpServerStatus[]>([]);

  const [keyInputs, setKeyInputs] = useState<Record<string, string>>({});
  const [activeOAuth, setActiveOAuth] = useState<ModelOAuthOperationStatus | null>(null);
  const [oauthPromptInput, setOauthPromptInput] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  // Meowa 网页账号登录窗口是否进行中
  const [cloudSigningIn, setCloudSigningIn] = useState(false);

  // 自定义网关表单状态
  const [customName, setCustomName] = useState("");
  const [customBaseUrl, setCustomBaseUrl] = useState("");
  const [customProtocol, setCustomProtocol] =
    useState<SaveCustomProviderRequest["protocol"]>("openai-completions");
  const [customApiKey, setCustomApiKey] = useState("");
  const [customModels, setCustomModels] = useState("");

  // 外部 MCP 表单状态
  const [mcpName, setMcpName] = useState("");
  const [mcpTransport, setMcpTransport] = useState<"stdio" | "http">("stdio");
  const [mcpCmdOrUrl, setMcpCmdOrUrl] = useState("");
  const [mcpArgs, setMcpArgs] = useState("");

  // Godot 引擎路径与按需模块状态
  const [godotSettings, setGodotSettings] = useState<GodotEngineSettingsStatus | null>(null);
  const [godotPathInput, setGodotPathInput] = useState("");
  const [optionalModules, setOptionalModules] = useState<readonly OptionalModuleStatus[]>([]);

  // 全局网络与系统代理状态
  const [networkState, setNetworkState] = useState<NetworkSettingsState | null>(null);
  const [netMode, setNetMode] = useState<NetworkProxyMode>("auto");
  const [netProxyUrl, setNetProxyUrl] = useState("");
  const [netNoProxy, setNetNoProxy] = useState("");
  const [netTestResult, setNetTestResult] = useState<NetworkConnectionTest | null>(null);
  const [netNotice, setNetNotice] = useState<string | null>(null);

  // Meowa 云账号与 PKCE 状态
  const [cloudStatus, setCloudStatus] = useState<MeowaCloudAccountStatus | null>(null);
  const [cloudBaseUrlInput, setCloudBaseUrlInput] = useState("");
  const [cloudApiKeyInput, setCloudApiKeyInput] = useState("");
  const [preflightBusy, setPreflightBusy] = useState(false);
  const [preflightMsg, setPreflightMsg] = useState<{
    readonly ok: boolean;
    readonly text: string;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    void Promise.all([
      studioApi.listAgentRuntimes(false),
      studioApi.listMcpServers(),
      studioApi.getGodotEngineSettings(),
      studioApi.getCloudAccount(false),
      studioApi.getNetworkSettings(),
      studioApi.listOptionalModules(),
    ])
      .then(([rtRes, mcpRes, gRes, cRes, netRes, modRes]) => {
        setRuntimes(rtRes.runtimes);
        const drafts: Record<string, string> = {};
        for (const r of rtRes.runtimes) {
          drafts[r.id] = r.manualPathOverride ?? "";
        }
        setPathDrafts(drafts);
        setMcpServers(mcpRes.servers);
        setGodotSettings(gRes);
        setGodotPathInput(gRes.configuredPath ?? "");
        setOptionalModules(modRes.modules);
        setCloudStatus(cRes);
        setCloudBaseUrlInput(cRes.cloudBaseUrl);
        setNetworkState(netRes);
        setNetMode(netRes.settings.mode);
        setNetProxyUrl(netRes.settings.proxyUrl);
        setNetNoProxy(netRes.settings.noProxy);
        setNetTestResult(null);
        setNetNotice(null);
      })
      .catch(() => undefined);
  }, [open]);

  // 订阅模块按需下载进度 SSE 事件，下载完成时自动同步刷新 Godot 探测路径
  useEffect(() => {
    if (!open) return undefined;
    return studioApi.subscribeEvents((evt) => {
      if (evt.type !== "module.updated") return;
      void studioApi
        .listOptionalModules()
        .then((res) => setOptionalModules(res.modules))
        .catch(() => undefined);
      if (evt.state === "installed" || evt.state === "not-installed" || evt.state === "external") {
        void studioApi
          .getGodotEngineSettings()
          .then((gRes) => setGodotSettings(gRes))
          .catch(() => undefined);
      }
    });
  }, [open]);

  // 轮询正在进行的内置模型服务商 OAuth 授权状态（如 Sign in with ChatGPT / Codex / Copilot）
  useEffect(() => {
    if (!open || !activeOAuth || activeOAuth.state !== "pending") return undefined;
    const timer = window.setInterval(() => {
      void studioApi
        .getProviderOAuthStatus(activeOAuth.operationId)
        .then((res) => {
          setActiveOAuth(res.operation);
          if (res.operation.state === "completed") {
            setActiveOAuth(null);
            setOauthPromptInput("");
            onUpdated(res.providers);
          } else if (res.operation.state === "error") {
            setErrorMsg(res.operation.error ?? "OAuth authorization failed");
            setActiveOAuth(null);
          } else if (res.operation.state === "cancelled") {
            setActiveOAuth(null);
          }
        })
        .catch(() => undefined);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open, activeOAuth, onUpdated]);

  if (!open) return null;

  const handleRescanAgents = async () => {
    setBusyId("__rescan__");
    setErrorMsg(null);
    try {
      const res = await studioApi.listAgentRuntimes(true);
      setRuntimes(res.runtimes);
      onUpdated(providers);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleRuntime = async (rt: AgentRuntimeStatus, enabled: boolean) => {
    setBusyId(rt.id);
    setErrorMsg(null);
    try {
      const res = await studioApi.updateAgentRuntime(rt.id, { enabled });
      setRuntimes(res.runtimes);
      onUpdated(providers);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveManualPath = async (rtId: string) => {
    setBusyId(rtId);
    setErrorMsg(null);
    try {
      const val = pathDrafts[rtId]?.trim() || null;
      const res = await studioApi.updateAgentRuntime(rtId, { manualPathOverride: val });
      setRuntimes(res.runtimes);
      onUpdated(providers);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleAddMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId("__mcp__");
    setErrorMsg(null);
    try {
      const parsedArgs = mcpArgs
        .split(/\s+/u)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await studioApi.saveMcpServer({
        name: mcpName,
        enabled: true,
        transport: mcpTransport,
        ...(mcpTransport === "stdio"
          ? { command: mcpCmdOrUrl, args: parsedArgs }
          : { url: mcpCmdOrUrl }),
      });
      setMcpName("");
      setMcpCmdOrUrl("");
      setMcpArgs("");
      setMcpServers(res.servers);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteMcp = async (serverId: string) => {
    setBusyId(serverId);
    setErrorMsg(null);
    try {
      const res = await studioApi.deleteMcpServer(serverId);
      setMcpServers(res.servers);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const openExternalAuthLink = (url: string) => {
    if (window.meowaDesktop?.openExternalUrl) {
      void window.meowaDesktop.openExternalUrl(url);
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const handleStartProviderOAuth = async (providerId: string) => {
    setBusyId(providerId);
    setErrorMsg(null);
    setOauthPromptInput("");
    try {
      const res = await studioApi.startProviderOAuth(providerId);
      setActiveOAuth(res.operation);
      if (res.operation.authUrl) {
        openExternalAuthLink(res.operation.authUrl);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmitOAuthPrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOAuth?.pendingPrompt) return;
    setBusyId(activeOAuth.providerId);
    setErrorMsg(null);
    try {
      const res = await studioApi.respondProviderOAuth(
        activeOAuth.operationId,
        activeOAuth.pendingPrompt.promptId,
        oauthPromptInput,
      );
      setOauthPromptInput("");
      setActiveOAuth(res.operation);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleConnectKey = async (providerId: string) => {
    const rawKey = keyInputs[providerId]?.trim();
    if (!rawKey) return;
    setBusyId(providerId);
    setErrorMsg(null);
    try {
      const res = await studioApi.connectProviderApiKey(providerId, rawKey);
      setKeyInputs((prev) => ({ ...prev, [providerId]: "" }));
      onUpdated(res.providers);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleDisconnect = async (providerId: string) => {
    setBusyId(providerId);
    setErrorMsg(null);
    try {
      const res = await studioApi.disconnectProvider(providerId);
      onUpdated(res.providers);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    const modelIds = customModels
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    setBusyId("__custom__");
    setErrorMsg(null);
    try {
      const res = await studioApi.saveCustomProvider({
        name: customName,
        baseUrl: customBaseUrl,
        protocol: customProtocol,
        apiKey: customApiKey || undefined,
        modelIds,
      });
      setCustomName("");
      setCustomBaseUrl("");
      setCustomApiKey("");
      setCustomModels("");
      onUpdated(res.providers);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      data-ui-theme={theme}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(31,28,24,0.32)] backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
    >
      <div
        className="flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border shadow-xl"
        style={{
          backgroundColor: "var(--ui-bg-surface)",
          borderColor: "var(--ui-border-strong)",
          color: "var(--ui-text-primary)",
        }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: "var(--ui-border)" }}
        >
          <span className="text-sm font-semibold">{dict.providers.modalTitle}</span>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 transition-colors hover:opacity-80"
            title={dict.providers.close}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 顶部三标签页切换栏 */}
        <div
          className="flex items-center gap-1 border-b px-4 py-2"
          style={{
            backgroundColor: "var(--ui-bg-muted)",
            borderColor: "var(--ui-border)",
          }}
        >
          <ModalTabBtn
            active={tab === "cloud"}
            onClick={() => setTab("cloud")}
            icon={<Cloud className="h-3.5 w-3.5" />}
            label={dict.providers.tabCloud}
          />
          <ModalTabBtn
            active={tab === "agents"}
            onClick={() => setTab("agents")}
            icon={<Cpu className="h-3.5 w-3.5" />}
            label={dict.providers.tabAgents}
          />
          <ModalTabBtn
            active={tab === "providers"}
            onClick={() => setTab("providers")}
            icon={<KeyRound className="h-3.5 w-3.5" />}
            label={dict.providers.tabProviders}
          />
          <ModalTabBtn
            active={tab === "mcp"}
            onClick={() => setTab("mcp")}
            icon={<Plug className="h-3.5 w-3.5" />}
            label={dict.providers.tabMcp}
          />
          <ModalTabBtn
            active={tab === "skills"}
            onClick={() => setTab("skills")}
            icon={<BookOpen className="h-3.5 w-3.5" />}
            label={dict.providers.tabSkills}
          />
          <ModalTabBtn
            active={tab === "engines"}
            onClick={() => setTab("engines")}
            icon={<Gamepad2 className="h-3.5 w-3.5" />}
            label={dict.providers.tabEngines}
          />
          <ModalTabBtn
            active={tab === "network"}
            onClick={() => setTab("network")}
            icon={<Globe className="h-3.5 w-3.5" />}
            label={dict.providers.tabNetwork}
          />
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {errorMsg ? (
            <div
              className="rounded border px-3 py-2 text-xs"
              style={{
                borderColor: "var(--ui-danger)",
                color: "var(--ui-danger)",
              }}
            >
              {errorMsg}
            </div>
          ) : null}

          {tab === "cloud" ? (
            <div className="space-y-3">
              <div
                className="space-y-3.5 rounded-md border p-4 text-xs"
                style={{
                  backgroundColor: "var(--ui-bg-elevated)",
                  borderColor: "var(--ui-border)",
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold">{dict.providers.cloudTitle}</span>
                  <span
                    className="rounded px-2 py-0.5 text-[11px]"
                    style={{
                      backgroundColor: "var(--ui-bg-surface)",
                      color: cloudStatus?.connected
                        ? "var(--ui-success)"
                        : "var(--ui-text-muted)",
                    }}
                  >
                    {cloudStatus?.connected
                      ? `${dict.providers.cloudConnectedLabel}${cloudStatus.email ? ` · ${cloudStatus.email}` : ""}`
                      : dict.providers.cloudDisconnectedLabel}
                  </span>
                </div>

                {cloudStatus?.connected ? (
                  <div
                    className="flex items-center justify-between rounded border px-3 py-2"
                    style={{
                      backgroundColor: "var(--ui-bg-surface)",
                      borderColor: "var(--ui-border)",
                    }}
                  >
                    <div>
                      <span>{dict.providers.cloudCreditsLabel}</span>
                      <span className="font-mono font-semibold">
                        {cloudStatus.credits !== undefined ? String(cloudStatus.credits) : "--"}
                      </span>
                      {cloudStatus.keyPrefix ? (
                        <span className="ml-2 font-mono text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                          ({cloudStatus.keyPrefix})
                        </span>
                      ) : null}
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          void studioApi.getCloudAccount(true).then(setCloudStatus);
                        }}
                        className="rounded border px-2.5 py-1"
                        style={{
                          borderColor: "var(--ui-border-strong)",
                          color: "var(--ui-text-primary)",
                        }}
                      >
                        {dict.providers.cloudRefreshBtn}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void studioApi.logoutCloudAccount().then(setCloudStatus);
                        }}
                        className="rounded border px-2.5 py-1"
                        style={{
                          borderColor: "var(--ui-danger)",
                          color: "var(--ui-danger)",
                        }}
                      >
                        {dict.providers.cloudLogoutBtn}
                      </button>
                    </div>
                  </div>
                ) : null}

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={cloudBaseUrlInput}
                    onChange={(e) => setCloudBaseUrlInput(e.target.value)}
                    placeholder={dict.providers.cloudBaseUrlPlaceholder}
                    className="flex-1 rounded border px-2.5 py-1.5 font-mono text-xs"
                    style={{
                      backgroundColor: "var(--ui-bg-surface)",
                      borderColor: "var(--ui-border)",
                      color: "var(--ui-text-primary)",
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      void studioApi
                        .setCloudBaseUrl(cloudBaseUrlInput)
                        .then(setCloudStatus)
                        .catch((err) =>
                          setErrorMsg(err instanceof Error ? err.message : String(err)),
                        );
                    }}
                    className="rounded border px-3 py-1.5"
                    style={{
                      borderColor: "var(--ui-border-strong)",
                      color: "var(--ui-text-primary)",
                    }}
                  >
                    {dict.providers.savePathBtn}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* 使用 Meowa 网页账号登录：弹出网页登录窗口，登录后自动为本机签发 API Key */}
                  <button
                    type="button"
                    disabled={cloudSigningIn || !canSignInWithMeowaAccount()}
                    onClick={() => {
                      setErrorMsg(null);
                      setCloudSigningIn(true);
                      void signInWithMeowaAccount(locale)
                        .then((next) => {
                          if (next) setCloudStatus(next);
                        })
                        .catch((err) =>
                          setErrorMsg(err instanceof Error ? err.message : String(err)),
                        )
                        .finally(() => setCloudSigningIn(false));
                    }}
                    className="rounded px-3 py-1.5 font-medium disabled:opacity-60"
                    style={{
                      backgroundColor: "var(--ui-accent)",
                      color: "var(--ui-accent-fg)",
                    }}
                  >
                    {cloudSigningIn ? dict.providers.cloudSigningIn : dict.providers.cloudSignInBtn}
                  </button>

                  <input
                    type="password"
                    value={cloudApiKeyInput}
                    onChange={(e) => setCloudApiKeyInput(e.target.value)}
                    placeholder={dict.providers.cloudApiKeyPlaceholder}
                    className="min-w-[220px] flex-1 rounded border px-2.5 py-1.5 font-mono text-xs"
                    style={{
                      backgroundColor: "var(--ui-bg-surface)",
                      borderColor: "var(--ui-border)",
                      color: "var(--ui-text-primary)",
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      void studioApi
                        .connectCloudApiKey(cloudApiKeyInput, cloudBaseUrlInput)
                        .then((next) => {
                          setCloudStatus(next);
                          setCloudApiKeyInput("");
                        })
                        .catch((err) =>
                          setErrorMsg(err instanceof Error ? err.message : String(err)),
                        );
                    }}
                    className="rounded border px-3 py-1.5 font-medium"
                    style={{
                      borderColor: "var(--ui-border-strong)",
                      color: "var(--ui-text-primary)",
                    }}
                  >
                    {dict.providers.cloudConnectKeyBtn}
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3" style={{ borderColor: "var(--ui-border)" }}>
                  <button
                    type="button"
                    disabled={preflightBusy}
                    onClick={() => {
                      setPreflightBusy(true);
                      setPreflightMsg(null);
                      void studioApi
                        .runCloudPreflight({ probeNetwork: true })
                        .then((res) => {
                          setPreflightMsg({
                            ok: res.ok,
                            text: res.ok
                              ? `${dict.cloudPreflight.passedLabel} (${res.sampleBuildOrigin})`
                              : res.reason ?? "Preflight failed",
                          });
                        })
                        .catch((err) => {
                          setPreflightMsg({
                            ok: false,
                            text: err instanceof Error ? err.message : String(err),
                          });
                        })
                        .finally(() => setPreflightBusy(false));
                    }}
                    className="rounded border px-3 py-1 font-medium disabled:opacity-50"
                    style={{
                      borderColor: "var(--ui-border-strong)",
                      backgroundColor: "var(--ui-bg-surface)",
                      color: "var(--ui-text-primary)",
                    }}
                  >
                    {preflightBusy ? dict.cloudPreflight.runningBtn : dict.cloudPreflight.runBtn}
                  </button>

                  {preflightMsg ? (
                    <span
                      className="font-mono text-[11px]"
                      style={{ color: preflightMsg.ok ? "var(--ui-success)" : "var(--ui-danger)" }}
                    >
                      {preflightMsg.text}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
          ) : tab === "agents" ? (
            <div className="space-y-3">
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busyId === "__rescan__"}
                  onClick={() => void handleRescanAgents()}
                  className="inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-medium"
                  style={{
                    borderColor: "var(--ui-border-strong)",
                    color: "var(--ui-text-primary)",
                  }}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>{dict.providers.rescanBtn}</span>
                </button>
              </div>

              {runtimes.map((rt) => (
                <div
                  key={rt.id}
                  className="space-y-2.5 rounded-md border p-3.5"
                  style={{
                    backgroundColor: "var(--ui-bg-elevated)",
                    borderColor: "var(--ui-border)",
                  }}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold">{rt.name}</span>
                      <span
                        className="rounded px-1.5 py-0.5 text-[11px]"
                        style={{
                          backgroundColor: "var(--ui-bg-surface)",
                          color: rt.detected ? "var(--ui-success)" : "var(--ui-text-muted)",
                        }}
                      >
                        {rt.detected
                          ? `${dict.providers.detectedLabel}${rt.version ? ` v${rt.version}` : ""}`
                          : dict.providers.notFoundLabel}
                      </span>
                      {rt.detected && rt.authStatus === "signed-in" ? (
                        <span
                          className="rounded px-1.5 py-0.5 text-[11px]"
                          style={{
                            backgroundColor: "var(--ui-bg-surface)",
                            color: "var(--ui-success)",
                          }}
                        >
                          {dict.providers.signedInBadge}
                          {rt.accountLabel ? ` · ${rt.accountLabel}` : ""}
                        </span>
                      ) : rt.detected && rt.authStatus === "signed-out" ? (
                        <span
                          className="rounded px-1.5 py-0.5 text-[11px]"
                          style={{
                            backgroundColor: "var(--ui-bg-surface)",
                            color: "var(--ui-warning)",
                          }}
                        >
                          {dict.providers.signedOutBadge}
                        </span>
                      ) : null}
                    </div>

                    <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        checked={rt.enabled}
                        disabled={busyId === rt.id}
                        onChange={(e) => void handleToggleRuntime(rt, e.target.checked)}
                      />
                      <span>{dict.providers.enableToggle}</span>
                    </label>
                  </div>

                  {rt.binaryPath ? (
                    <div className="truncate font-mono text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                      {rt.binaryPath}
                    </div>
                  ) : null}

                  {rt.diagnosticMessage ? (
                    <div className="text-[11px]" style={{ color: "var(--ui-warning)" }}>
                      {rt.diagnosticMessage}
                    </div>
                  ) : null}

                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={pathDrafts[rt.id] ?? ""}
                      onChange={(e) =>
                        setPathDrafts((prev) => ({ ...prev, [rt.id]: e.target.value }))
                      }
                      placeholder={dict.providers.manualPathPlaceholder}
                      className="flex-1 rounded border px-2.5 py-1 font-mono text-xs outline-none"
                      style={{
                        backgroundColor: "var(--ui-bg-surface)",
                        borderColor: "var(--ui-border)",
                        color: "var(--ui-text-primary)",
                      }}
                    />
                    {window.meowaDesktop?.pickExecutable ? (
                      <button
                        type="button"
                        disabled={busyId === rt.id}
                        onClick={() => {
                          void window.meowaDesktop?.pickExecutable().then((picked) => {
                            if (picked) {
                              setPathDrafts((prev) => ({ ...prev, [rt.id]: picked }));
                            }
                          });
                        }}
                        className="rounded border px-2.5 py-1 text-xs"
                        style={{
                          borderColor: "var(--ui-border-strong)",
                          color: "var(--ui-text-primary)",
                        }}
                      >
                        {dict.providers.browseBtn}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={busyId === rt.id}
                      onClick={() => void handleSaveManualPath(rt.id)}
                      className="rounded border px-2.5 py-1 text-xs font-medium"
                      style={{
                        borderColor: "var(--ui-border-strong)",
                        color: "var(--ui-text-primary)",
                      }}
                    >
                      {dict.providers.savePathBtn}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : tab === "providers" ? (
            <div className="space-y-6">
              <section className="space-y-3">
                <h3
                  className="text-xs font-semibold uppercase tracking-wider"
                  style={{ color: "var(--ui-text-muted)" }}
                >
                  {dict.providers.customSection}
                </h3>
                <form
                  onSubmit={handleSaveCustom}
                  className="space-y-2.5 rounded-md border p-3.5"
                  style={{
                    backgroundColor: "var(--ui-bg-elevated)",
                    borderColor: "var(--ui-border)",
                  }}
                >
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <input
                      type="text"
                      value={customName}
                      onChange={(e) => setCustomName(e.target.value)}
                      placeholder={dict.providers.customNamePlaceholder}
                      className="rounded border px-2.5 py-1.5 text-xs outline-none"
                      style={{
                        backgroundColor: "var(--ui-bg-surface)",
                        borderColor: "var(--ui-border)",
                        color: "var(--ui-text-primary)",
                      }}
                    />
                    <select
                      value={customProtocol}
                      onChange={(e) =>
                        setCustomProtocol(
                          e.target.value as SaveCustomProviderRequest["protocol"],
                        )
                      }
                      className="rounded border px-2.5 py-1.5 text-xs outline-none"
                      style={{
                        backgroundColor: "var(--ui-bg-surface)",
                        borderColor: "var(--ui-border)",
                        color: "var(--ui-text-primary)",
                      }}
                    >
                      <option value="openai-completions">{dict.providers.protocolOpenAIChat}</option>
                      <option value="openai-responses">{dict.providers.protocolOpenAIResponses}</option>
                      <option value="anthropic-messages">{dict.providers.protocolAnthropic}</option>
                      <option value="google-generative-ai">{dict.providers.protocolGoogle}</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <input
                      type="text"
                      value={customBaseUrl}
                      onChange={(e) => setCustomBaseUrl(e.target.value)}
                      placeholder={dict.providers.customBaseUrlPlaceholder}
                      className="rounded border px-2.5 py-1.5 text-xs outline-none"
                      style={{
                        backgroundColor: "var(--ui-bg-surface)",
                        borderColor: "var(--ui-border)",
                        color: "var(--ui-text-primary)",
                      }}
                    />
                    <input
                      type="password"
                      value={customApiKey}
                      onChange={(e) => setCustomApiKey(e.target.value)}
                      placeholder={dict.providers.apiKeyPlaceholder}
                      className="rounded border px-2.5 py-1.5 text-xs outline-none"
                      style={{
                        backgroundColor: "var(--ui-bg-surface)",
                        borderColor: "var(--ui-border)",
                        color: "var(--ui-text-primary)",
                      }}
                    />
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={customModels}
                      onChange={(e) => setCustomModels(e.target.value)}
                      placeholder={dict.providers.customModelsPlaceholder}
                      className="flex-1 rounded border px-2.5 py-1.5 text-xs outline-none"
                      style={{
                        backgroundColor: "var(--ui-bg-surface)",
                        borderColor: "var(--ui-border)",
                        color: "var(--ui-text-primary)",
                      }}
                    />
                    <button
                      type="submit"
                      disabled={busyId === "__custom__"}
                      className="inline-flex items-center gap-1 rounded px-3 py-1.5 text-xs font-medium"
                      style={{
                        backgroundColor: "var(--ui-accent)",
                        color: "var(--ui-accent-fg)",
                      }}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{dict.providers.saveCustomBtn}</span>
                    </button>
                  </div>
                </form>
              </section>

              <section className="space-y-2.5">
                <h3
                  className="text-xs font-semibold uppercase tracking-wider"
                  style={{ color: "var(--ui-text-muted)" }}
                >
                  {dict.providers.builtInSection}
                </h3>
                <div className="space-y-2">
                  {providers.map((prov) => {
                    const oauthMethod = prov.authMethods.find((m) => m.type === "oauth");
                    const supportsApiKey =
                      prov.isCustom || prov.authMethods.some((m) => m.type === "api_key");
                    const isThisOAuthPending =
                      activeOAuth?.providerId === prov.id && activeOAuth.state === "pending";

                    return (
                      <div
                        key={prov.id}
                        className="space-y-2 rounded border px-3 py-2.5"
                        style={{
                          backgroundColor: "var(--ui-bg-elevated)",
                          borderColor: "var(--ui-border)",
                        }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-[160px]">
                            <div className="flex items-center gap-2 text-xs font-medium">
                              <span>{prov.name}</span>
                              <span
                                className="rounded px-1.5 py-0.5 text-[11px]"
                                style={{
                                  backgroundColor: "var(--ui-bg-surface)",
                                  color: prov.configured
                                    ? "var(--ui-success)"
                                    : "var(--ui-text-muted)",
                                }}
                              >
                                {prov.configured
                                  ? dict.providers.configuredTag
                                  : dict.providers.unconfiguredTag}
                              </span>
                            </div>
                            {prov.baseUrl ? (
                              <div
                                className="mt-0.5 text-[11px]"
                                style={{ color: "var(--ui-text-muted)" }}
                              >
                                {prov.baseUrl}
                              </div>
                            ) : null}
                          </div>

                          <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
                            {oauthMethod ? (
                              <button
                                type="button"
                                disabled={busyId === prov.id || isThisOAuthPending}
                                onClick={() => void handleStartProviderOAuth(prov.id)}
                                className="rounded px-2.5 py-1 text-xs font-medium disabled:opacity-50"
                                style={{
                                  backgroundColor: "var(--ui-accent)",
                                  color: "var(--ui-accent-fg)",
                                }}
                              >
                                {oauthMethod.label}
                              </button>
                            ) : null}

                            {supportsApiKey ? (
                              <>
                                <input
                                  type="password"
                                  value={keyInputs[prov.id] ?? ""}
                                  onChange={(e) =>
                                    setKeyInputs((prev) => ({
                                      ...prev,
                                      [prov.id]: e.target.value,
                                    }))
                                  }
                                  placeholder={dict.providers.apiKeyPlaceholder}
                                  className="w-44 rounded border px-2 py-1 text-xs outline-none"
                                  style={{
                                    backgroundColor: "var(--ui-bg-surface)",
                                    borderColor: "var(--ui-border)",
                                    color: "var(--ui-text-primary)",
                                  }}
                                />
                                <button
                                  type="button"
                                  disabled={busyId === prov.id || !(keyInputs[prov.id]?.trim())}
                                  onClick={() => void handleConnectKey(prov.id)}
                                  className="rounded border px-2.5 py-1 text-xs font-medium disabled:opacity-50"
                                  style={{
                                    borderColor: "var(--ui-border-strong)",
                                    backgroundColor: oauthMethod
                                      ? "var(--ui-bg-surface)"
                                      : "var(--ui-accent)",
                                    color: oauthMethod
                                      ? "var(--ui-text-primary)"
                                      : "var(--ui-accent-fg)",
                                  }}
                                >
                                  {dict.providers.connectBtn}
                                </button>
                              </>
                            ) : null}

                            {prov.configured ? (
                              <button
                                type="button"
                                disabled={busyId === prov.id}
                                onClick={() => void handleDisconnect(prov.id)}
                                className="inline-flex items-center gap-1 rounded border px-2 py-1 text-xs"
                                style={{
                                  borderColor: "var(--ui-border-strong)",
                                  color: "var(--ui-danger)",
                                }}
                                title={dict.providers.disconnectBtn}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            ) : null}
                          </div>
                        </div>

                        {isThisOAuthPending ? (
                          <div
                            className="space-y-2 rounded border p-2.5 text-xs"
                            style={{
                              backgroundColor: "var(--ui-bg-surface)",
                              borderColor: "var(--ui-border-strong)",
                            }}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span style={{ color: "var(--ui-text-secondary)" }}>
                                {activeOAuth.message ?? dict.providers.oauthWaitingHint}
                                {activeOAuth.userCode ? (
                                  <strong className="ml-2 font-mono text-sm">
                                    {activeOAuth.userCode}
                                  </strong>
                                ) : null}
                              </span>
                              <div className="flex items-center gap-2">
                                {activeOAuth.authUrl ? (
                                  <button
                                    type="button"
                                    onClick={() => openExternalAuthLink(activeOAuth.authUrl!)}
                                    className="rounded border px-2 py-0.5 text-[11px]"
                                    style={{
                                      borderColor: "var(--ui-border-strong)",
                                      color: "var(--ui-text-primary)",
                                    }}
                                  >
                                    {dict.providers.oauthOpenBrowserBtn}
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  onClick={() => {
                                    void studioApi
                                      .cancelProviderOAuth(activeOAuth.operationId)
                                      .finally(() => setActiveOAuth(null));
                                  }}
                                  className="rounded border px-2 py-0.5 text-[11px]"
                                  style={{
                                    borderColor: "var(--ui-danger)",
                                    color: "var(--ui-danger)",
                                  }}
                                >
                                  {dict.providers.oauthCancelBtn}
                                </button>
                              </div>
                            </div>

                            {activeOAuth.pendingPrompt ? (
                              <form onSubmit={handleSubmitOAuthPrompt} className="flex gap-2">
                                <input
                                  type={
                                    activeOAuth.pendingPrompt.type === "secret"
                                      ? "password"
                                      : "text"
                                  }
                                  value={oauthPromptInput}
                                  onChange={(e) => setOauthPromptInput(e.target.value)}
                                  placeholder={
                                    activeOAuth.pendingPrompt.placeholder ??
                                    activeOAuth.pendingPrompt.message
                                  }
                                  className="flex-1 rounded border px-2.5 py-1 font-mono text-xs outline-none"
                                  style={{
                                    backgroundColor: "var(--ui-bg-elevated)",
                                    borderColor: "var(--ui-border)",
                                    color: "var(--ui-text-primary)",
                                  }}
                                />
                                <button
                                  type="submit"
                                  className="rounded px-3 py-1 text-xs font-medium"
                                  style={{
                                    backgroundColor: "var(--ui-accent)",
                                    color: "var(--ui-accent-fg)",
                                  }}
                                >
                                  {dict.providers.oauthSubmitBtn}
                                </button>
                              </form>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          ) : tab === "mcp" ? (
            <div className="space-y-4">
              <form
                onSubmit={handleAddMcp}
                className="space-y-2.5 rounded-md border p-3.5"
                style={{
                  backgroundColor: "var(--ui-bg-elevated)",
                  borderColor: "var(--ui-border)",
                }}
              >
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <input
                    type="text"
                    value={mcpName}
                    onChange={(e) => setMcpName(e.target.value)}
                    placeholder={dict.providers.mcpNamePlaceholder}
                    className="rounded border px-2.5 py-1.5 text-xs outline-none"
                    style={{
                      backgroundColor: "var(--ui-bg-surface)",
                      borderColor: "var(--ui-border)",
                      color: "var(--ui-text-primary)",
                    }}
                  />
                  <select
                    value={mcpTransport}
                    onChange={(e) => setMcpTransport(e.target.value as "stdio" | "http")}
                    className="rounded border px-2.5 py-1.5 text-xs outline-none"
                    style={{
                      backgroundColor: "var(--ui-bg-surface)",
                      borderColor: "var(--ui-border)",
                      color: "var(--ui-text-primary)",
                    }}
                  >
                    <option value="stdio">stdio</option>
                    <option value="http">Streamable HTTP</option>
                  </select>
                  <input
                    type="text"
                    value={mcpCmdOrUrl}
                    onChange={(e) => setMcpCmdOrUrl(e.target.value)}
                    placeholder={dict.providers.mcpCmdOrUrlPlaceholder}
                    className="rounded border px-2.5 py-1.5 font-mono text-xs outline-none"
                    style={{
                      backgroundColor: "var(--ui-bg-surface)",
                      borderColor: "var(--ui-border)",
                      color: "var(--ui-text-primary)",
                    }}
                  />
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={mcpArgs}
                    disabled={mcpTransport !== "stdio"}
                    onChange={(e) => setMcpArgs(e.target.value)}
                    placeholder={dict.providers.mcpArgsPlaceholder}
                    className="flex-1 rounded border px-2.5 py-1.5 font-mono text-xs outline-none disabled:opacity-40"
                    style={{
                      backgroundColor: "var(--ui-bg-surface)",
                      borderColor: "var(--ui-border)",
                      color: "var(--ui-text-primary)",
                    }}
                  />
                  <button
                    type="submit"
                    disabled={busyId === "__mcp__"}
                    className="inline-flex items-center gap-1 rounded px-3 py-1.5 text-xs font-medium"
                    style={{
                      backgroundColor: "var(--ui-accent)",
                      color: "var(--ui-accent-fg)",
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{dict.providers.addMcpBtn}</span>
                  </button>
                </div>
              </form>

              <div className="space-y-2">
                {mcpServers.map((srv) => (
                  <div
                    key={srv.id}
                    className="flex items-center justify-between rounded border px-3 py-2.5 text-xs"
                    style={{
                      backgroundColor: "var(--ui-bg-elevated)",
                      borderColor: "var(--ui-border)",
                    }}
                  >
                    <div>
                      <div className="font-semibold">
                        {srv.name} ({srv.transport}) · {srv.toolCount} tools
                      </div>
                      <div className="font-mono text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                        {srv.transport === "stdio"
                          ? `${srv.command} ${(srv.args ?? []).join(" ")}`
                          : srv.url}
                      </div>
                      {srv.lastError ? (
                        <div className="text-[11px]" style={{ color: "var(--ui-danger)" }}>
                          {srv.lastError}
                        </div>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteMcp(srv.id)}
                      className="rounded border p-1.5"
                      style={{
                        borderColor: "var(--ui-border-strong)",
                        color: "var(--ui-danger)",
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : tab === "engines" ? (
            <div className="space-y-3">
              <div
                className="space-y-3 rounded-md border p-4"
                style={{
                  backgroundColor: "var(--ui-bg-elevated)",
                  borderColor: "var(--ui-border)",
                }}
              >
                <div className="text-xs font-semibold">{dict.providers.godotSectionTitle}</div>
                <div className="text-xs" style={{ color: "var(--ui-text-secondary)" }}>
                  <span>{dict.providers.godotDetectedPathLabel}</span>
                  <span className="font-mono">
                    {godotSettings?.resolvedPath ?? dict.providers.notFoundLabel}
                  </span>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={godotPathInput}
                    onChange={(e) => setGodotPathInput(e.target.value)}
                    placeholder={dict.providers.godotPathPlaceholder}
                    className="flex-1 rounded border px-2.5 py-1.5 font-mono text-xs"
                    style={{
                      backgroundColor: "var(--ui-bg-surface)",
                      borderColor: "var(--ui-border)",
                      color: "var(--ui-text-primary)",
                    }}
                  />
                  {window.meowaDesktop?.pickExecutable ? (
                    <button
                      type="button"
                      onClick={() => {
                        void window.meowaDesktop?.pickExecutable().then((picked) => {
                          if (picked) setGodotPathInput(picked);
                        });
                      }}
                      className="rounded border px-3 py-1.5 text-xs"
                      style={{
                        borderColor: "var(--ui-border-strong)",
                        color: "var(--ui-text-primary)",
                      }}
                    >
                      {dict.providers.browseBtn}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={busyId === "__godot__"}
                    onClick={() => {
                      setBusyId("__godot__");
                      setErrorMsg(null);
                      void studioApi
                        .updateGodotEngineSettings(godotPathInput.trim() || null)
                        .then((next) => {
                          setGodotSettings(next);
                          setGodotPathInput(next.configuredPath ?? "");
                        })
                        .catch((err) => {
                          setErrorMsg(err instanceof Error ? err.message : String(err));
                        })
                        .finally(() => setBusyId(null));
                    }}
                    className="rounded px-3 py-1.5 text-xs font-medium"
                    style={{
                      backgroundColor: "var(--ui-accent)",
                      color: "var(--ui-accent-fg)",
                    }}
                  >
                    {dict.providers.savePathBtn}
                  </button>
                  {godotSettings?.configuredPath ? (
                    <button
                      type="button"
                      onClick={() => {
                        void studioApi.updateGodotEngineSettings(null).then((next) => {
                          setGodotSettings(next);
                          setGodotPathInput("");
                        });
                      }}
                      className="rounded border px-3 py-1.5 text-xs"
                      style={{
                        borderColor: "var(--ui-border-strong)",
                        color: "var(--ui-text-secondary)",
                      }}
                    >
                      {dict.providers.godotClearOverrideBtn}
                    </button>
                  ) : null}
                </div>
              </div>

              {/* 按需可选引擎与导出模板模块管理卡片 */}
              <div
                className="space-y-3 rounded-md border p-4 text-xs"
                style={{
                  backgroundColor: "var(--ui-bg-elevated)",
                  borderColor: "var(--ui-border)",
                }}
              >
                <div>
                  <div className="font-semibold">{dict.optionalModules.sectionTitle}</div>
                  <p className="mt-1 leading-relaxed" style={{ color: "var(--ui-text-muted)" }}>
                    {dict.optionalModules.sectionSubtitle}
                  </p>
                </div>

                <div className="space-y-2.5">
                  {optionalModules.map((mod) => {
                    const titleText = locale === "zh-CN" ? mod.title["zh-CN"] : mod.title.en;
                    const descText =
                      locale === "zh-CN" ? mod.description["zh-CN"] : mod.description.en;
                    const formatMb = (bytes: number) =>
                      `${(bytes / (1024 * 1024)).toFixed(bytes >= 100 * 1024 * 1024 ? 0 : 1)} MB`;
                    const badgeLabel =
                      mod.state === "installed"
                        ? dict.optionalModules.stateInstalled
                        : mod.state === "external"
                          ? dict.optionalModules.stateExternal
                          : mod.state === "installing"
                            ? `${dict.optionalModules.stateInstalling} ${String(mod.progress)}%`
                            : mod.state === "error"
                              ? dict.optionalModules.stateError
                              : dict.optionalModules.stateNotInstalled;
                    const phaseLabel =
                      mod.phase === "fetching-meta"
                        ? dict.optionalModules.phaseFetchingMeta
                        : mod.phase === "verifying"
                          ? dict.optionalModules.phaseVerifying
                          : mod.phase === "extracting"
                            ? dict.optionalModules.phaseExtracting
                            : dict.optionalModules.phaseDownloading;

                    return (
                      <div
                        key={mod.id}
                        className="space-y-2 rounded border p-3"
                        style={{
                          backgroundColor: "var(--ui-bg-surface)",
                          borderColor: "var(--ui-border)",
                        }}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold">{titleText}</span>
                              <span
                                className="rounded px-1.5 py-0.5 font-mono text-[10px]"
                                style={{
                                  backgroundColor: "var(--ui-bg-elevated)",
                                  color: "var(--ui-text-muted)",
                                }}
                              >
                                {mod.version}
                              </span>
                              <span
                                className="rounded px-1.5 py-0.5 text-[11px]"
                                style={{
                                  backgroundColor: "var(--ui-bg-elevated)",
                                  color:
                                    mod.state === "installed" || mod.state === "external"
                                      ? "var(--ui-success)"
                                      : mod.state === "error"
                                        ? "var(--ui-danger)"
                                        : "var(--ui-text-secondary)",
                                }}
                              >
                                {badgeLabel}
                              </span>
                            </div>
                            <p style={{ color: "var(--ui-text-secondary)" }}>{descText}</p>
                            <div
                              className="text-[11px]"
                              style={{ color: "var(--ui-text-muted)" }}
                            >
                              {mod.installedBytes !== null
                                ? `${dict.optionalModules.installedSizePrefix}${formatMb(mod.installedBytes)}`
                                : `${dict.optionalModules.approxSizePrefix}${formatMb(mod.approxSizeBytes)}`}
                              {mod.entryPath ? ` · ${mod.entryPath}` : ""}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {mod.state === "installing" ? (
                              <button
                                type="button"
                                onClick={() => {
                                  void studioApi.cancelOptionalModule(mod.id);
                                }}
                                className="rounded border px-2.5 py-1 text-xs"
                                style={{
                                  borderColor: "var(--ui-border-strong)",
                                  color: "var(--ui-text-primary)",
                                }}
                              >
                                {dict.optionalModules.cancelBtn}
                              </button>
                            ) : mod.state === "installed" ? (
                              <button
                                type="button"
                                disabled={busyId === mod.id}
                                onClick={() => {
                                  setBusyId(mod.id);
                                  setErrorMsg(null);
                                  void studioApi
                                    .uninstallOptionalModule(mod.id)
                                    .then(async () => {
                                      const [mods, gRes] = await Promise.all([
                                        studioApi.listOptionalModules(),
                                        studioApi.getGodotEngineSettings(),
                                      ]);
                                      setOptionalModules(mods.modules);
                                      setGodotSettings(gRes);
                                    })
                                    .catch((err) =>
                                      setErrorMsg(err instanceof Error ? err.message : String(err)),
                                    )
                                    .finally(() => setBusyId(null));
                                }}
                                className="inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs"
                                style={{
                                  borderColor: "var(--ui-border-strong)",
                                  color: "var(--ui-danger)",
                                }}
                              >
                                <Trash2 className="h-3 w-3" />
                                <span>{dict.optionalModules.uninstallBtn}</span>
                              </button>
                            ) : mod.state !== "external" ? (
                              <button
                                type="button"
                                disabled={busyId === mod.id}
                                onClick={() => {
                                  setBusyId(mod.id);
                                  setErrorMsg(null);
                                  void studioApi
                                    .installOptionalModule(mod.id)
                                    .then((res) => {
                                      setOptionalModules((prev) =>
                                        prev.map((m) => (m.id === mod.id ? res.status : m)),
                                      );
                                    })
                                    .catch((err) =>
                                      setErrorMsg(err instanceof Error ? err.message : String(err)),
                                    )
                                    .finally(() => setBusyId(null));
                                }}
                                className="inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium"
                                style={{
                                  backgroundColor: "var(--ui-accent)",
                                  color: "var(--ui-accent-fg)",
                                }}
                              >
                                <Download className="h-3 w-3" />
                                <span>
                                  {mod.state === "error"
                                    ? dict.optionalModules.retryBtn
                                    : dict.optionalModules.installBtn}
                                </span>
                              </button>
                            ) : null}
                          </div>
                        </div>

                        {mod.state === "installing" ? (
                          <div className="space-y-1">
                            <div
                              className="h-1.5 w-full overflow-hidden rounded-full"
                              style={{ backgroundColor: "var(--ui-bg-elevated)" }}
                            >
                              <div
                                className="h-full transition-all"
                                style={{
                                  width: `${String(Math.max(4, mod.progress))}%`,
                                  backgroundColor: "var(--ui-accent)",
                                }}
                              />
                            </div>
                            <div
                              className="text-[11px]"
                              style={{ color: "var(--ui-text-muted)" }}
                            >
                              {phaseLabel}
                            </div>
                          </div>
                        ) : null}

                        {mod.error ? (
                          <div className="text-[11px]" style={{ color: "var(--ui-danger)" }}>
                            {mod.error}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : tab === "skills" ? (
            <div className="-m-5 h-[560px]">
              <HarnessPipelineAndSkillsPanel
                project={activeProject}
                workspaceRevision={workspaceRevision}
                onWorkspaceChanged={onWorkspaceChanged}
              />
            </div>
          ) : (
            <div className="space-y-3">
              <div
                className="space-y-4 rounded-md border p-4 text-xs"
                style={{
                  backgroundColor: "var(--ui-bg-elevated)",
                  borderColor: "var(--ui-border)",
                }}
              >
                <div className="font-semibold">{dict.networkSettings.sectionTitle}</div>

                {/* 当前生效代理路由摘要 */}
                {networkState ? (
                  <div
                    className="space-y-1 rounded border px-3 py-2"
                    style={{
                      backgroundColor: "var(--ui-bg-surface)",
                      borderColor: "var(--ui-border)",
                    }}
                  >
                    <div>
                      <span style={{ color: "var(--ui-text-secondary)" }}>
                        {dict.networkSettings.activeRouteLabel}
                      </span>
                      <span className="font-medium">
                        {networkState.active.source === "system"
                          ? dict.networkSettings.sourceSystem
                          : networkState.active.source === "environment"
                            ? dict.networkSettings.sourceEnvironment
                            : networkState.active.source === "manual"
                              ? dict.networkSettings.sourceManual
                              : dict.networkSettings.sourceDirect}
                      </span>
                      {networkState.active.httpsProxy ? (
                        <span className="ml-2 font-mono">{networkState.active.httpsProxy}</span>
                      ) : null}
                    </div>
                    {networkState.active.warning ? (
                      <div style={{ color: "var(--ui-danger)" }}>{networkState.active.warning}</div>
                    ) : null}
                  </div>
                ) : null}

                {/* 代理模式单选 */}
                <div className="space-y-1.5">
                  <div className="font-medium">{dict.networkSettings.modeLabel}</div>
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        { id: "auto", label: dict.networkSettings.modeAuto },
                        { id: "manual", label: dict.networkSettings.modeManual },
                        { id: "direct", label: dict.networkSettings.modeDirect },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setNetMode(item.id);
                          setNetNotice(null);
                          setNetTestResult(null);
                        }}
                        className="rounded border px-3 py-1.5 text-xs font-medium transition-colors"
                        style={{
                          backgroundColor:
                            netMode === item.id ? "var(--ui-accent)" : "var(--ui-bg-surface)",
                          color:
                            netMode === item.id ? "var(--ui-accent-fg)" : "var(--ui-text-primary)",
                          borderColor:
                            netMode === item.id ? "var(--ui-accent)" : "var(--ui-border-strong)",
                        }}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                  <div style={{ color: "var(--ui-text-muted)" }}>
                    {netMode === "auto"
                      ? dict.networkSettings.modeAutoDesc
                      : netMode === "manual"
                        ? dict.networkSettings.modeManualDesc
                        : dict.networkSettings.modeDirectDesc}
                  </div>
                </div>

                {netMode === "manual" ? (
                  <div className="space-y-1">
                    <label className="block font-medium">{dict.networkSettings.proxyUrlLabel}</label>
                    <input
                      type="text"
                      value={netProxyUrl}
                      onChange={(e) => setNetProxyUrl(e.target.value)}
                      placeholder={dict.networkSettings.proxyUrlPlaceholder}
                      className="w-full rounded border px-2.5 py-1.5 font-mono text-xs"
                      style={{
                        backgroundColor: "var(--ui-bg-surface)",
                        borderColor: "var(--ui-border)",
                        color: "var(--ui-text-primary)",
                      }}
                    />
                  </div>
                ) : null}

                <div className="space-y-1">
                  <label className="block font-medium">{dict.networkSettings.noProxyLabel}</label>
                  <input
                    type="text"
                    value={netNoProxy}
                    onChange={(e) => setNetNoProxy(e.target.value)}
                    placeholder={dict.networkSettings.noProxyPlaceholder}
                    className="w-full rounded border px-2.5 py-1.5 font-mono text-xs"
                    style={{
                      backgroundColor: "var(--ui-bg-surface)",
                      borderColor: "var(--ui-border)",
                      color: "var(--ui-text-primary)",
                    }}
                  />
                </div>

                {/* 操作按钮栏：保存应用 / 重新检测系统代理 / 连通性测试 */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busyId === "__net_save__"}
                    onClick={() => {
                      setBusyId("__net_save__");
                      setErrorMsg(null);
                      setNetNotice(null);
                      void studioApi
                        .updateNetworkSettings({
                          mode: netMode,
                          proxyUrl: netProxyUrl,
                          noProxy: netNoProxy,
                        })
                        .then((next) => {
                          setNetworkState(next);
                          setNetMode(next.settings.mode);
                          setNetProxyUrl(next.settings.proxyUrl);
                          setNetNoProxy(next.settings.noProxy);
                          setNetNotice(dict.networkSettings.savedNotice);
                        })
                        .catch((err) => {
                          setErrorMsg(err instanceof Error ? err.message : String(err));
                        })
                        .finally(() => setBusyId(null));
                    }}
                    className="rounded px-3 py-1.5 text-xs font-medium"
                    style={{
                      backgroundColor: "var(--ui-accent)",
                      color: "var(--ui-accent-fg)",
                    }}
                  >
                    {busyId === "__net_save__"
                      ? dict.networkSettings.savingBtn
                      : dict.networkSettings.saveBtn}
                  </button>

                  {networkState?.systemProxyAvailable ? (
                    <button
                      type="button"
                      disabled={busyId === "__net_detect__"}
                      onClick={() => {
                        setBusyId("__net_detect__");
                        setErrorMsg(null);
                        setNetNotice(null);
                        void studioApi
                          .detectNetworkProxy()
                          .then((next) => {
                            setNetworkState(next);
                          })
                          .catch((err) => {
                            setErrorMsg(err instanceof Error ? err.message : String(err));
                          })
                          .finally(() => setBusyId(null));
                      }}
                      className="inline-flex items-center gap-1 rounded border px-3 py-1.5 text-xs"
                      style={{
                        borderColor: "var(--ui-border-strong)",
                        color: "var(--ui-text-primary)",
                      }}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>
                        {busyId === "__net_detect__"
                          ? dict.networkSettings.detectingBtn
                          : dict.networkSettings.detectBtn}
                      </span>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    disabled={busyId === "__net_test__"}
                    onClick={() => {
                      setBusyId("__net_test__");
                      setErrorMsg(null);
                      setNetTestResult(null);
                      void studioApi
                        .testNetworkProxy({
                          mode: netMode,
                          proxyUrl: netProxyUrl,
                          noProxy: netNoProxy,
                        })
                        .then((res) => {
                          setNetTestResult(res);
                        })
                        .catch((err) => {
                          setErrorMsg(err instanceof Error ? err.message : String(err));
                        })
                        .finally(() => setBusyId(null));
                    }}
                    className="rounded border px-3 py-1.5 text-xs"
                    style={{
                      borderColor: "var(--ui-border-strong)",
                      color: "var(--ui-text-primary)",
                    }}
                  >
                    {busyId === "__net_test__"
                      ? dict.networkSettings.testingBtn
                      : dict.networkSettings.testBtn}
                  </button>
                </div>

                {netNotice ? (
                  <div style={{ color: "var(--ui-success)" }}>{netNotice}</div>
                ) : null}

                {netTestResult ? (
                  <div
                    className="rounded border px-3 py-2 text-xs"
                    style={{
                      borderColor: netTestResult.reachable
                        ? "var(--ui-success)"
                        : "var(--ui-danger)",
                      color: netTestResult.reachable ? "var(--ui-success)" : "var(--ui-danger)",
                    }}
                  >
                    {netTestResult.reachable
                      ? `${dict.networkSettings.testSuccessPrefix} (${netTestResult.elapsedMs}ms · HTTP ${String(netTestResult.statusCode ?? "-")}${netTestResult.route.httpsProxy ? ` · ${netTestResult.route.httpsProxy}` : ""})`
                      : `${dict.networkSettings.testFailedPrefix}${netTestResult.error ?? ""}`}
                  </div>
                ) : null}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ModalTabBtn(props: {
  readonly active: boolean;
  readonly onClick: () => void;
  readonly icon: React.ReactNode;
  readonly label: string;
}): React.ReactElement {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className="inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors"
      style={{
        backgroundColor: props.active ? "var(--ui-bg-surface)" : "transparent",
        color: props.active ? "var(--ui-text-primary)" : "var(--ui-text-muted)",
      }}
    >
      {props.icon}
      <span>{props.label}</span>
    </button>
  );
}
