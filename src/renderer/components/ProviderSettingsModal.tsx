// 统一设置中心弹窗：涵盖四大本地 BYOS 编程 Agent、BYOK 模型网关以及外部标准 MCP 连接配置
import React, { useEffect, useState } from "react";
import { Cloud, Cpu, Gamepad2, KeyRound, Plug, Plus, RefreshCw, Trash2, X } from "lucide-react";
import type {
  AgentRuntimeStatus,
  ExternalMcpServerStatus,
} from "../../shared/agent-runtimes.js";
import type { MeowaCloudAccountStatus } from "../../shared/cloud-v2-contract.js";
import type {
  ModelProviderSummary,
  SaveCustomProviderRequest,
} from "../../shared/contracts.js";
import type { GodotEngineSettingsStatus } from "../../shared/godot.js";
import { studioApi } from "../api.js";
import { useStudioPreferences } from "../i18n.js";

type SettingsTab = "cloud" | "agents" | "providers" | "mcp" | "engines";

interface ProviderSettingsModalProps {
  readonly open: boolean;
  readonly providers: readonly ModelProviderSummary[];
  readonly onClose: () => void;
  readonly onUpdated: (nextProviders: readonly ModelProviderSummary[]) => void;
}

export function ProviderSettingsModal(
  props: ProviderSettingsModalProps,
): React.ReactElement | null {
  const { open, providers, onClose, onUpdated } = props;
  const { dict, theme } = useStudioPreferences();

  const [tab, setTab] = useState<SettingsTab>("agents");
  const [runtimes, setRuntimes] = useState<readonly AgentRuntimeStatus[]>([]);
  const [pathDrafts, setPathDrafts] = useState<Record<string, string>>({});
  const [mcpServers, setMcpServers] = useState<readonly ExternalMcpServerStatus[]>([]);

  const [keyInputs, setKeyInputs] = useState<Record<string, string>>({});
  const [activeOAuth, setActiveOAuth] = useState<ModelOAuthOperationStatus | null>(null);
  const [oauthPromptInput, setOauthPromptInput] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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

  // Godot 引擎路径状态
  const [godotSettings, setGodotSettings] = useState<GodotEngineSettingsStatus | null>(null);
  const [godotPathInput, setGodotPathInput] = useState("");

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
    ])
      .then(([rtRes, mcpRes, gRes, cRes]) => {
        setRuntimes(rtRes.runtimes);
        const drafts: Record<string, string> = {};
        for (const r of rtRes.runtimes) {
          drafts[r.id] = r.manualPathOverride ?? "";
        }
        setPathDrafts(drafts);
        setMcpServers(mcpRes.servers);
        setGodotSettings(gRes);
        setGodotPathInput(gRes.configuredPath ?? "");
        setCloudStatus(cRes);
        setCloudBaseUrlInput(cRes.cloudBaseUrl);
      })
      .catch(() => undefined);
  }, [open]);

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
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
            active={tab === "engines"}
            onClick={() => setTab("engines")}
            icon={<Gamepad2 className="h-3.5 w-3.5" />}
            label={dict.providers.tabEngines}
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
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      void studioApi
                        .startCloudPkceSignIn()
                        .then(({ authorizeUrl }) => {
                          if (window.meowaDesktop?.openExternalUrl) {
                            void window.meowaDesktop.openExternalUrl(authorizeUrl);
                          } else {
                            window.open(authorizeUrl, "_blank", "noopener,noreferrer");
                          }
                        })
                        .catch((err) =>
                          setErrorMsg(err instanceof Error ? err.message : String(err)),
                        );
                    }}
                    className="rounded px-3 py-1.5 font-medium"
                    style={{
                      backgroundColor: "var(--ui-accent)",
                      color: "var(--ui-accent-fg)",
                    }}
                  >
                    {dict.providers.cloudPkceBtn}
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
          ) : (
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
