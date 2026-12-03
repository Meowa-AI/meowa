// BYOK 模型服务商连接与自定义兼容 API 网关配置弹窗（普通紧凑对话框 + 暗色遮罩 + 三配色自适配）
import React, { useState } from "react";
import { KeyRound, Plus, Trash2, X } from "lucide-react";
import type {
  ModelProviderSummary,
  SaveCustomProviderRequest,
} from "../../shared/contracts.js";
import { studioApi } from "../api.js";
import { useStudioPreferences } from "../i18n.js";

interface ProviderSettingsModalProps {
  readonly open: boolean;
  readonly providers: readonly ModelProviderSummary[];
  readonly onClose: () => void;
  readonly onUpdated: (nextProviders: readonly ModelProviderSummary[]) => void;
}

export function ProviderSettingsModal(props: ProviderSettingsModalProps): React.ReactElement | null {
  const { open, providers, onClose, onUpdated } = props;
  const { dict, theme } = useStudioPreferences();

  const [keyInputs, setKeyInputs] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // 自定义网关表单状态
  const [customName, setCustomName] = useState("");
  const [customBaseUrl, setCustomBaseUrl] = useState("");
  const [customProtocol, setCustomProtocol] =
    useState<SaveCustomProviderRequest["protocol"]>("openai-completions");
  const [customApiKey, setCustomApiKey] = useState("");
  const [customModels, setCustomModels] = useState("");

  if (!open) return null;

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
        className="flex max-h-[84vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border shadow-xl"
        style={{
          backgroundColor: "var(--ui-bg-surface)",
          borderColor: "var(--ui-border-strong)",
          color: "var(--ui-text-primary)",
        }}
      >
        {/* 紧凑弹窗标题栏 */}
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: "var(--ui-border)" }}
        >
          <div className="flex items-center gap-2 text-sm font-semibold">
            <KeyRound className="h-4 w-4" />
            <span>{dict.providers.modalTitle}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 transition-colors hover:opacity-80"
            title={dict.providers.close}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-5">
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

          {/* 自定义兼容网关新增表单 */}
          <section className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--ui-text-muted)" }}>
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
                    setCustomProtocol(e.target.value as SaveCustomProviderRequest["protocol"])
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

          {/* 已注册与内置服务商列表 */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--ui-text-muted)" }}>
              {dict.providers.builtInSection}
            </h3>
            <div className="space-y-2">
              {providers.map((prov) => (
                <div
                  key={prov.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-2.5"
                  style={{
                    backgroundColor: "var(--ui-bg-elevated)",
                    borderColor: "var(--ui-border)",
                  }}
                >
                  <div className="min-w-[160px]">
                    <div className="flex items-center gap-2 text-xs font-medium">
                      <span>{prov.name}</span>
                      <span
                        className="rounded px-1.5 py-0.5 text-[11px]"
                        style={{
                          backgroundColor: "var(--ui-bg-surface)",
                          color: prov.configured ? "var(--ui-success)" : "var(--ui-text-muted)",
                        }}
                      >
                        {prov.configured
                          ? dict.providers.configuredTag
                          : dict.providers.unconfiguredTag}
                      </span>
                    </div>
                    {prov.baseUrl ? (
                      <div className="mt-0.5 text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                        {prov.baseUrl}
                      </div>
                    ) : null}
                  </div>

                  <div className="flex flex-1 items-center justify-end gap-2">
                    <input
                      type="password"
                      value={keyInputs[prov.id] ?? ""}
                      onChange={(e) =>
                        setKeyInputs((prev) => ({ ...prev, [prov.id]: e.target.value }))
                      }
                      placeholder={dict.providers.apiKeyPlaceholder}
                      className="w-48 rounded border px-2 py-1 text-xs outline-none"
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
                      className="rounded px-2.5 py-1 text-xs font-medium disabled:opacity-50"
                      style={{
                        backgroundColor: "var(--ui-accent)",
                        color: "var(--ui-accent-fg)",
                      }}
                    >
                      {dict.providers.connectBtn}
                    </button>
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
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
