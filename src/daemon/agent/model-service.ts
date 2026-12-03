// BYOK 多模型目录与自定义兼容网关管理服务（基于 @earendil-works/pi-coding-agent）
// 支持 40+ 内置大模型服务商连接，以及任意 OpenAI / Anthropic / Gemini 兼容端点与自定义 Base URL

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type {
  AgentModelRef,
  AgentModelSummary,
  AgentReasoningLevel,
  ModelProviderSummary,
  SaveCustomProviderRequest,
} from "../../shared/contracts.js";

interface StoredCustomProvider {
  readonly id: string;
  readonly name: string;
  readonly baseUrl: string;
  readonly protocol: SaveCustomProviderRequest["protocol"];
  readonly apiKey?: string;
  readonly modelIds: readonly string[];
}

interface StoredModelPreferences {
  readonly version: 1;
  readonly defaultModel?: AgentModelRef;
  readonly disabledProviders: readonly string[];
  readonly customProviders: readonly StoredCustomProvider[];
}

const DEFAULT_PREFERENCES: StoredModelPreferences = {
  version: 1,
  disabledProviders: [],
  customProviders: [],
};

export class ModelCatalogService {
  readonly #piAgentDir: string;
  readonly #prefsFile: string;
  #runtime?: ModelRuntime;
  #prefs: StoredModelPreferences = DEFAULT_PREFERENCES;

  constructor(dataDirectory: string, piAgentDir: string) {
    this.#piAgentDir = piAgentDir;
    this.#prefsFile = path.join(dataDirectory, "model-preferences.json");
  }

  /** 初始化底层 ModelRuntime 并恢复所有用户自定义网关配置 */
  async initialize(): Promise<ModelRuntime> {
    if (this.#runtime) return this.#runtime;

    await mkdir(this.#piAgentDir, { recursive: true });
    await this.#loadPreferences();

    const runtime = await ModelRuntime.create({
      authPath: path.join(this.#piAgentDir, "auth.json"),
      modelsPath: path.join(this.#piAgentDir, "models.json"),
      allowModelNetwork: false,
    });

    for (const custom of this.#prefs.customProviders) {
      this.#registerCustomOnRuntime(runtime, custom);
    }

    this.#runtime = runtime;
    return runtime;
  }

  async getRuntime(): Promise<ModelRuntime> {
    return this.initialize();
  }

  getDefaultModel(): AgentModelRef | undefined {
    return this.#prefs.defaultModel;
  }

  async setDefaultModel(model: AgentModelRef): Promise<void> {
    this.#prefs = {
      ...this.#prefs,
      defaultModel: model,
    };
    await this.#savePreferences();
  }

  /** 列出所有内置及自定义模型服务商的连接状态 */
  async listProviders(): Promise<readonly ModelProviderSummary[]> {
    const runtime = await this.initialize();
    const disabledSet = new Set(this.#prefs.disabledProviders);
    const customMap = new Map(this.#prefs.customProviders.map((c) => [c.id, c]));

    const summaries: ModelProviderSummary[] = [];
    for (const provider of runtime.getProviders()) {
      const authStatus = runtime.getProviderAuthStatus(provider.id);
      const custom = customMap.get(provider.id);
      const authMethods: Array<{ type: "api_key" | "oauth"; label: string }> = [];

      if (provider.auth.apiKey?.login || custom) {
        authMethods.push({
          type: "api_key",
          label: provider.auth.apiKey?.name ?? "API Key",
        });
      }
      if (provider.auth.oauth) {
        authMethods.push({
          type: "oauth",
          label: provider.auth.oauth.loginLabel ?? provider.auth.oauth.name,
        });
      }

      if (!authStatus.configured && authMethods.length === 0 && !custom) {
        continue;
      }

      const models = runtime.getModels(provider.id);
      summaries.push({
        id: provider.id,
        name: custom?.name ?? provider.name,
        configured: authStatus.configured || Boolean(custom?.apiKey),
        enabled: !disabledSet.has(provider.id),
        isCustom: Boolean(custom),
        ...(custom?.baseUrl ? { baseUrl: custom.baseUrl } : {}),
        modelCount: models.length,
        authMethods,
      });
    }

    return summaries.sort((a, b) => {
      if (a.configured !== b.configured) return a.configured ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  /** 列出当前已连接且启用的全部可用对话模型（供对话栏模型选择器展示） */
  async listAvailableModels(): Promise<{
    readonly models: readonly AgentModelSummary[];
    readonly defaultModel?: AgentModelRef;
  }> {
    const runtime = await this.initialize();
    const disabledSet = new Set(this.#prefs.disabledProviders);
    const customMap = new Map(this.#prefs.customProviders.map((c) => [c.id, c]));
    const items: AgentModelSummary[] = [];

    for (const provider of runtime.getProviders()) {
      if (disabledSet.has(provider.id)) continue;
      const custom = customMap.get(provider.id);
      const isConfigured =
        runtime.hasConfiguredAuth(provider.id) || Boolean(custom?.apiKey);
      if (!isConfigured) continue;

      for (const model of runtime.getModels(provider.id)) {
        const supportsImages = Array.isArray(model.input) && model.input.includes("image");
        const supportsReasoning = Boolean(model.reasoning);
        const reasoningLevels: AgentReasoningLevel[] = supportsReasoning
          ? ["low", "medium", "high"]
          : ["off"];

        items.push({
          provider: provider.id,
          providerName: custom?.name ?? provider.name,
          id: model.id,
          name: model.name || model.id,
          contextWindow: model.contextWindow,
          maxTokens: model.maxTokens,
          supportsImages,
          supportsReasoning,
          reasoningLevels,
        });
      }
    }

    const fallbackDefault = items[0]
      ? { provider: items[0].provider, id: items[0].id }
      : undefined;

    return {
      models: items,
      defaultModel: this.#prefs.defaultModel ?? fallbackDefault,
    };
  }

  /** 为内置服务商保存或更新 API Key（持久化至 pi-agent/auth.json） */
  async connectBuiltInApiKey(providerId: string, apiKey: string): Promise<void> {
    const trimmedKey = apiKey.trim();
    if (!trimmedKey) {
      throw new Error("API Key 不能为空");
    }
    const runtime = await this.initialize();
    const provider = runtime.getProvider(providerId);
    if (!provider) {
      throw new Error(`未找到模型服务商: ${providerId}`);
    }

    if (provider.auth.apiKey?.login) {
      const controller = new AbortController();
      await runtime.login(providerId, "api_key", {
        signal: controller.signal,
        notify: () => undefined,
        prompt: async () => trimmedKey,
      });
    } else {
      await runtime.setRuntimeApiKey(providerId, trimmedKey);
    }
  }

  /** 移除指定服务商凭证或删除自定义网关 */
  async disconnectProvider(providerId: string): Promise<void> {
    const runtime = await this.initialize();
    const isCustom = this.#prefs.customProviders.some((c) => c.id === providerId);
    if (isCustom) {
      runtime.unregisterProvider(providerId);
      this.#prefs = {
        ...this.#prefs,
        customProviders: this.#prefs.customProviders.filter((c) => c.id !== providerId),
      };
      await this.#savePreferences();
      return;
    }
    await runtime.logout(providerId).catch(() => undefined);
    await runtime.removeRuntimeApiKey(providerId).catch(() => undefined);
  }

  /** 新增或更新自定义兼容模型网关（支持 OpenAI / Anthropic / Gemini 协议与自定义中转 Base URL） */
  async saveCustomProvider(input: SaveCustomProviderRequest): Promise<ModelProviderSummary> {
    const runtime = await this.initialize();
    const name = input.name.trim();
    const baseUrl = input.baseUrl.trim().replace(/\/+$/u, "");
    const modelIds = [...new Set(input.modelIds.map((m) => m.trim()).filter(Boolean))];

    if (!name) throw new Error("自定义服务商名称不能为空");
    if (!/^https?:\/\/.+/iu.test(baseUrl)) throw new Error("请输入合法的 HTTP/HTTPS Base URL");
    if (modelIds.length === 0) throw new Error("请至少填写一个模型 ID");

    const id =
      input.id?.trim() ||
      `custom-${name.toLowerCase().replace(/[^a-z0-9]+/gu, "-").replace(/^-|-$/gu, "") || randomUUID().slice(0, 8)}`;

    const existing = this.#prefs.customProviders.find((item) => item.id === id);
    const record: StoredCustomProvider = {
      id,
      name,
      baseUrl,
      protocol: input.protocol,
      apiKey: input.apiKey?.trim() || existing?.apiKey,
      modelIds,
    };

    this.#registerCustomOnRuntime(runtime, record);

    const others = this.#prefs.customProviders.filter((item) => item.id !== id);
    this.#prefs = {
      ...this.#prefs,
      customProviders: [...others, record],
      defaultModel: this.#prefs.defaultModel ?? { provider: id, id: modelIds[0]! },
    };
    await this.#savePreferences();

    const all = await this.listProviders();
    const summary = all.find((p) => p.id === id);
    if (!summary) {
      throw new Error("自定义服务商注册后未能读取状态");
    }
    return summary;
  }

  /**
   * 为多源底图路由器提取已配置的 OpenAI 或 Google Gemini 网关凭证（优先自定义兼容网关，其次内置 auth.json）
   */
  async resolveImageGatewayCredential(
    family: "openai" | "google",
  ): Promise<{ readonly baseUrl: string; readonly apiKey: string } | null> {
    await this.initialize();

    const customMatch = this.#prefs.customProviders.find((c) => {
      if (!c.apiKey) return false;
      if (family === "google") return c.protocol === "google-generative-ai";
      return c.protocol === "openai-completions" || c.protocol === "openai-responses";
    });
    if (customMatch?.apiKey) {
      return { baseUrl: customMatch.baseUrl, apiKey: customMatch.apiKey };
    }

    try {
      const authJsonPath = path.join(this.#piAgentDir, "auth.json");
      const raw = JSON.parse(await readFile(authJsonPath, "utf8")) as Record<string, unknown>;
      const targetKey = family === "google" ? "google" : "openai";
      const entry = raw[targetKey];
      const extracted =
        typeof entry === "string"
          ? entry
          : entry && typeof entry === "object"
            ? String(
                (entry as Record<string, unknown>).key ??
                  (entry as Record<string, unknown>).apiKey ??
                  (entry as Record<string, unknown>).access ??
                  "",
              )
            : "";
      if (extracted.trim()) {
        return {
          baseUrl:
            family === "google"
              ? "https://generativelanguage.googleapis.com/v1beta"
              : "https://api.openai.com/v1",
          apiKey: extracted.trim(),
        };
      }
    } catch {
      // 未配置内置凭证时忽略
    }
    return null;
  }

  #registerCustomOnRuntime(runtime: ModelRuntime, custom: StoredCustomProvider): void {
    runtime.registerProvider(custom.id, {
      name: custom.name,
      baseUrl: custom.baseUrl,
      api: custom.protocol,
      ...(custom.apiKey ? { apiKey: custom.apiKey } : { authHeader: false }),
      models: custom.modelIds.map((modelId) => ({
        id: modelId,
        name: modelId,
        api: custom.protocol,
        baseUrl: custom.baseUrl,
        input: ["text", "image"],
        reasoning: true,
        contextWindow: 128_000,
        maxTokens: 16_384,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      })),
    });
  }

  async #loadPreferences(): Promise<void> {
    try {
      const raw = await readFile(this.#prefsFile, "utf8");
      const parsed = JSON.parse(raw) as Partial<StoredModelPreferences>;
      if (parsed.version === 1) {
        this.#prefs = {
          version: 1,
          ...(parsed.defaultModel ? { defaultModel: parsed.defaultModel } : {}),
          disabledProviders: Array.isArray(parsed.disabledProviders)
            ? parsed.disabledProviders
            : [],
          customProviders: Array.isArray(parsed.customProviders) ? parsed.customProviders : [],
        };
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        throw err;
      }
    }
  }

  async #savePreferences(): Promise<void> {
    await mkdir(path.dirname(this.#prefsFile), { recursive: true });
    const tempPath = `${this.#prefsFile}.${randomUUID()}.tmp`;
    await writeFile(tempPath, JSON.stringify(this.#prefs, null, 2), "utf8");
    await rename(tempPath, this.#prefsFile);
  }
}
