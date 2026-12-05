// BYOK 多模型目录与自定义兼容网关管理服务（基于 @earendil-works/pi-coding-agent）
// 全链路凭据经 CredentialVaultProvider（桌面端主进程 safeStorage）加密托管，磁盘零明文密钥残留

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Credential, CredentialInfo, CredentialStore } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type {
  AgentModelRef,
  AgentModelSummary,
  AgentReasoningLevel,
  ModelProviderSummary,
  SaveCustomProviderRequest,
} from "../../shared/contracts.js";
import {
  InMemoryCredentialVault,
  saveAndVerifyVaultSecret,
  type CredentialVaultProvider,
} from "../../shared/credential-vault.js";

interface StoredCustomProvider {
  readonly id: string;
  readonly name: string;
  readonly baseUrl: string;
  readonly protocol: SaveCustomProviderRequest["protocol"];
  /** 仅标记该自定义网关是否已配置密钥，真实密钥托管于安全凭据保险箱 */
  readonly hasApiKey?: boolean;
  /** 兼容读取升级前的旧版字段，加载迁移后立即从磁盘擦除 */
  readonly apiKey?: string;
  readonly modelIds: readonly string[];
}

interface StoredModelPreferences {
  readonly version: 1 | 2;
  readonly defaultModel?: AgentModelRef;
  readonly disabledProviders: readonly string[];
  /** 记录已在安全凭据保险箱中配置了 API Key 的内置服务商 ID 列表 */
  readonly configuredBuiltInProviders: readonly string[];
  readonly customProviders: readonly StoredCustomProvider[];
}

const DEFAULT_PREFERENCES: StoredModelPreferences = {
  version: 2,
  disabledProviders: [],
  configuredBuiltInProviders: [],
  customProviders: [],
};

function builtInProviderVaultKey(providerId: string): string {
  return `model-provider:${providerId}:api-key`;
}

function customProviderVaultKey(providerId: string): string {
  return `custom-provider:${providerId}:api-key`;
}

/** 构造零落盘的纯内存 Pi CredentialStore，彻底阻断 ModelRuntime 在磁盘自动生成明文 auth.json */
function createZeroDiskPiCredentialStore(): CredentialStore {
  const mem = new Map<string, Credential>();
  return {
    async read(providerId) {
      return mem.get(providerId);
    },
    async list(): Promise<readonly CredentialInfo[]> {
      return [...mem.entries()].map(([providerId, cred]) => ({
        providerId,
        type: cred.type,
      }));
    },
    async modify(providerId, fn) {
      const current = mem.get(providerId);
      const next = await fn(current);
      if (next !== undefined) {
        mem.set(providerId, next);
        return next;
      }
      return current;
    },
    async delete(providerId) {
      mem.delete(providerId);
    },
  };
}

export class ModelCatalogService {
  readonly #piAgentDir: string;
  readonly #prefsFile: string;
  readonly #vault: CredentialVaultProvider;
  readonly #customApiKeys = new Map<string, string>();
  #runtime?: ModelRuntime;
  #prefs: StoredModelPreferences = DEFAULT_PREFERENCES;

  constructor(
    dataDirectory: string,
    piAgentDir: string,
    vault: CredentialVaultProvider = new InMemoryCredentialVault(),
  ) {
    this.#piAgentDir = piAgentDir;
    this.#prefsFile = path.join(dataDirectory, "model-preferences.json");
    this.#vault = vault;
  }

  /** 初始化底层 ModelRuntime、执行旧版磁盘明文凭据安全迁移，并从保险箱注入内存态密钥 */
  async initialize(): Promise<ModelRuntime> {
    if (this.#runtime) return this.#runtime;

    await mkdir(this.#piAgentDir, { recursive: true });
    await this.#loadAndMigratePreferences();
    await this.#migrateLegacyAuthJson();

    const runtime = await ModelRuntime.create({
      credentials: createZeroDiskPiCredentialStore(),
      modelsPath: path.join(this.#piAgentDir, "models.json"),
      allowModelNetwork: false,
    });

    // 从安全保险箱恢复内置服务商内存态 API Key（不写 pi-agent/auth.json）
    for (const providerId of this.#prefs.configuredBuiltInProviders) {
      const secret = await this.#vault.readSecret(builtInProviderVaultKey(providerId));
      if (secret?.trim()) {
        await runtime.setRuntimeApiKey(providerId, secret.trim());
      }
    }

    // 从安全保险箱恢复自定义兼容网关内存态 API Key 并注册至运行时
    for (const custom of this.#prefs.customProviders) {
      if (custom.hasApiKey && !this.#customApiKeys.has(custom.id)) {
        const secret = await this.#vault.readSecret(customProviderVaultKey(custom.id));
        if (secret?.trim()) {
          this.#customApiKeys.set(custom.id, secret.trim());
        }
      }
      this.#registerCustomOnRuntime(runtime, custom, this.#customApiKeys.get(custom.id));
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

  /**
   * 从已启用模型列表中挑选轻量辅助模型（Auxiliary Slot）：
   * 默认严格限制在同一供应商内匹配 haiku / flash / mini / nano 等轻量型号，防止跨供应商静默外发上下文与截图；
   * 若同供应商无轻量型号（且未显式开启 allowCrossProvider），安全回退至当前主模型。
   */
  selectAuxiliaryCandidateFromList(
    primaryModel: AgentModelRef,
    availableModels: readonly AgentModelRef[],
    options?: { readonly allowCrossProvider?: boolean },
  ): AgentModelRef {
    const lightPattern = /\b(?:haiku|flash|mini|nano|lite|small)\b/iu;
    const sameProviderLight = availableModels.find(
      (m) => m.provider === primaryModel.provider && lightPattern.test(m.id),
    );
    if (sameProviderLight) {
      return sameProviderLight;
    }

    if (options?.allowCrossProvider === true) {
      const anyLight = availableModels.find((m) => lightPattern.test(m.id));
      if (anyLight) {
        return anyLight;
      }
    }

    return primaryModel;
  }

  async resolveAuxiliaryModel(
    primaryModel: AgentModelRef,
    options?: { readonly allowCrossProvider?: boolean },
  ): Promise<AgentModelRef> {
    const catalog = await this.listAvailableModels();
    const refs = catalog.models.map((m) => ({ provider: m.provider, id: m.id }));
    return this.selectAuxiliaryCandidateFromList(primaryModel, refs, options);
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
      const hasCustomKey = Boolean(custom && (this.#customApiKeys.has(custom.id) || custom.hasApiKey));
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
        configured: authStatus.configured || hasCustomKey,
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
        runtime.hasConfiguredAuth(provider.id) ||
        Boolean(custom && (this.#customApiKeys.has(custom.id) || custom.hasApiKey));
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

  /** 为内置服务商保存或更新 API Key（加密持久化至 safeStorage 保险箱，严禁落盘明文 auth.json） */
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

    await saveAndVerifyVaultSecret(this.#vault, builtInProviderVaultKey(providerId), trimmedKey);
    await runtime.setRuntimeApiKey(providerId, trimmedKey);

    // 确保若历史存在遗留 auth.json 则清理干净
    const authJsonPath = path.join(this.#piAgentDir, "auth.json");
    await rm(authJsonPath, { force: true }).catch(() => undefined);

    if (!this.#prefs.configuredBuiltInProviders.includes(providerId)) {
      this.#prefs = {
        ...this.#prefs,
        configuredBuiltInProviders: [...this.#prefs.configuredBuiltInProviders, providerId],
      };
      await this.#savePreferences();
    }
  }

  /** 移除指定服务商凭证或删除自定义网关 */
  async disconnectProvider(providerId: string): Promise<void> {
    const runtime = await this.initialize();
    const isCustom = this.#prefs.customProviders.some((c) => c.id === providerId);
    if (isCustom) {
      runtime.unregisterProvider(providerId);
      this.#customApiKeys.delete(providerId);
      await this.#vault.deleteSecret(customProviderVaultKey(providerId));
      this.#prefs = {
        ...this.#prefs,
        customProviders: this.#prefs.customProviders.filter((c) => c.id !== providerId),
      };
      await this.#savePreferences();
      return;
    }

    await this.#vault.deleteSecret(builtInProviderVaultKey(providerId));
    await runtime.logout(providerId).catch(() => undefined);
    await runtime.removeRuntimeApiKey(providerId).catch(() => undefined);
    this.#prefs = {
      ...this.#prefs,
      configuredBuiltInProviders: this.#prefs.configuredBuiltInProviders.filter(
        (id) => id !== providerId,
      ),
    };
    await this.#savePreferences();
  }

  /** 新增或更新自定义兼容模型网关（密钥写入 safeStorage 保险箱，磁盘仅存脱敏元数据） */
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

    const nextKey = input.apiKey?.trim() || this.#customApiKeys.get(id);
    if (nextKey) {
      await saveAndVerifyVaultSecret(this.#vault, customProviderVaultKey(id), nextKey);
      this.#customApiKeys.set(id, nextKey);
    }

    const record: StoredCustomProvider = {
      id,
      name,
      baseUrl,
      protocol: input.protocol,
      hasApiKey: Boolean(nextKey),
      modelIds,
    };

    this.#registerCustomOnRuntime(runtime, record, nextKey);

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
   * 为多源底图路由器从安全保险箱提取已配置的 OpenAI 或 Google Gemini 网关凭证
   */
  async resolveImageGatewayCredential(
    family: "openai" | "google",
  ): Promise<{ readonly baseUrl: string; readonly apiKey: string } | null> {
    await this.initialize();

    const customMatch = this.#prefs.customProviders.find((c) => {
      if (!c.hasApiKey && !this.#customApiKeys.has(c.id)) return false;
      if (family === "google") return c.protocol === "google-generative-ai";
      return c.protocol === "openai-completions" || c.protocol === "openai-responses";
    });
    if (customMatch) {
      const customKey =
        this.#customApiKeys.get(customMatch.id) ??
        (await this.#vault.readSecret(customProviderVaultKey(customMatch.id)));
      if (customKey?.trim()) {
        return { baseUrl: customMatch.baseUrl, apiKey: customKey.trim() };
      }
    }

    const targetKey = family === "google" ? "google" : "openai";
    const builtInKey = await this.#vault.readSecret(builtInProviderVaultKey(targetKey));
    if (builtInKey?.trim()) {
      return {
        baseUrl:
          family === "google"
            ? "https://generativelanguage.googleapis.com/v1beta"
            : "https://api.openai.com/v1",
        apiKey: builtInKey.trim(),
      };
    }

    return null;
  }

  #registerCustomOnRuntime(
    runtime: ModelRuntime,
    custom: StoredCustomProvider,
    resolvedApiKey?: string,
  ): void {
    runtime.registerProvider(custom.id, {
      name: custom.name,
      baseUrl: custom.baseUrl,
      api: custom.protocol,
      ...(resolvedApiKey ? { apiKey: resolvedApiKey } : { authHeader: false }),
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

  /** 读取偏好配置，并将任何旧版明文 customProviders[].apiKey 迁移至保险箱后擦除落盘明文 */
  async #loadAndMigratePreferences(): Promise<void> {
    try {
      const raw = await readFile(this.#prefsFile, "utf8");
      const parsed = JSON.parse(raw) as Partial<StoredModelPreferences>;
      if (parsed.version !== 1 && parsed.version !== 2) return;

      let needsScrubSave = parsed.version === 1;
      const sanitizedCustoms: StoredCustomProvider[] = [];
      for (const item of Array.isArray(parsed.customProviders) ? parsed.customProviders : []) {
        if (typeof item.apiKey === "string" && item.apiKey.trim()) {
          const trimmed = item.apiKey.trim();
          await saveAndVerifyVaultSecret(this.#vault, customProviderVaultKey(item.id), trimmed);
          this.#customApiKeys.set(item.id, trimmed);
          needsScrubSave = true;
          sanitizedCustoms.push({
            id: item.id,
            name: item.name,
            baseUrl: item.baseUrl,
            protocol: item.protocol,
            hasApiKey: true,
            modelIds: item.modelIds,
          });
        } else {
          sanitizedCustoms.push({
            id: item.id,
            name: item.name,
            baseUrl: item.baseUrl,
            protocol: item.protocol,
            hasApiKey: Boolean(item.hasApiKey),
            modelIds: item.modelIds,
          });
        }
      }

      this.#prefs = {
        version: 2,
        ...(parsed.defaultModel ? { defaultModel: parsed.defaultModel } : {}),
        disabledProviders: Array.isArray(parsed.disabledProviders) ? parsed.disabledProviders : [],
        configuredBuiltInProviders: Array.isArray(parsed.configuredBuiltInProviders)
          ? parsed.configuredBuiltInProviders
          : [],
        customProviders: sanitizedCustoms,
      };

      if (needsScrubSave) {
        await this.#savePreferences();
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        throw err;
      }
    }
  }

  /** 检测并迁移历史遗留的 pi-agent/auth.json 明文密钥至保险箱，校验无误后彻底删除明文文件 */
  async #migrateLegacyAuthJson(): Promise<void> {
    const authJsonPath = path.join(this.#piAgentDir, "auth.json");
    let rawObj: Record<string, unknown>;
    try {
      rawObj = JSON.parse(await readFile(authJsonPath, "utf8")) as Record<string, unknown>;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
      return;
    }

    const migratedProviders = new Set(this.#prefs.configuredBuiltInProviders);
    for (const [providerId, entry] of Object.entries(rawObj)) {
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
        await saveAndVerifyVaultSecret(
          this.#vault,
          builtInProviderVaultKey(providerId),
          extracted.trim(),
        );
        migratedProviders.add(providerId);
      }
    }

    this.#prefs = {
      ...this.#prefs,
      configuredBuiltInProviders: [...migratedProviders],
    };
    await this.#savePreferences();
    await rm(authJsonPath, { force: true });
  }

  async #savePreferences(): Promise<void> {
    await mkdir(path.dirname(this.#prefsFile), { recursive: true });
    const sanitized: StoredModelPreferences = {
      version: 2,
      ...(this.#prefs.defaultModel ? { defaultModel: this.#prefs.defaultModel } : {}),
      disabledProviders: this.#prefs.disabledProviders,
      configuredBuiltInProviders: this.#prefs.configuredBuiltInProviders,
      customProviders: this.#prefs.customProviders.map((c) => ({
        id: c.id,
        name: c.name,
        baseUrl: c.baseUrl,
        protocol: c.protocol,
        hasApiKey: Boolean(c.hasApiKey || this.#customApiKeys.has(c.id)),
        modelIds: c.modelIds,
      })),
    };
    const tempPath = `${this.#prefsFile}.${randomUUID()}.tmp`;
    await writeFile(tempPath, JSON.stringify(sanitized, null, 2), "utf8");
    await rename(tempPath, this.#prefsFile);
  }
}
