// 本地 BYOS 编程 Agent 状态持久化、自动探测缓存、开箱自动关联与动态模型目录桥接服务（M1b）
import path from "node:path";
import {
  BUILTIN_AGENT_RUNTIME_IDS,
  type AgentRuntimeId,
  type AgentRuntimeStatus,
  type UpdateAgentRuntimeRequest,
} from "../../shared/agent-runtimes.js";
import type { AgentModelSummary } from "../../shared/contracts.js";
import {
  readStoredAsync,
  refuseUnreadable,
  writeStoredAsync,
  type Stored,
} from "../infra/stored.js";
import {
  discoverRuntimeExecutable,
  probeRuntimeAuthAndModels,
  RUNTIME_METADATA,
  type DiscoveredExecutable,
  type RuntimeAuthAndModelProbe,
} from "./discovery.js";

interface StoredRuntimePreferences {
  readonly version: 1;
  readonly settings: Partial<
    Record<
      AgentRuntimeId,
      {
        readonly enabled?: boolean;
        readonly manualPathOverride?: string;
      }
    >
  >;
}

export class AgentRuntimeManager {
  readonly #settingsPath: string;
  #prefs: StoredRuntimePreferences = { version: 1, settings: {} };
  #storedPrefs: Stored<StoredRuntimePreferences> = { value: { version: 1, settings: {} } };
  #beforeNetworkProbe: (() => Promise<unknown>) | null = null;
  readonly #probeCache = new Map<
    AgentRuntimeId,
    {
      readonly checkedAt: number;
      readonly executable: DiscoveredExecutable | null;
      readonly authAndModels: RuntimeAuthAndModelProbe | null;
      readonly diagnosticMessage?: string;
    }
  >();

  constructor(dataDirectory: string) {
    this.#settingsPath = path.join(dataDirectory, "agent-runtimes.json");
  }

  /** 注册探测前网络代理自动刷新钩子，确保 Codex / Claude 登录与模型清单探测可即时读取最新系统代理 */
  setBeforeNetworkProbeHook(hook: () => Promise<unknown>): void {
    this.#beforeNetworkProbe = hook;
  }

  async load(): Promise<void> {
    // 通过统一 stored.ts 读取：兼容 BOM，遇损坏或更高版本 schema 时标记 unreadable 且拒绝回写覆盖
    const stored = await readStoredAsync<StoredRuntimePreferences>(
      this.#settingsPath,
      { version: 1, settings: {} },
      (value) =>
        value.version === 1 &&
        value.settings &&
        typeof value.settings === "object" &&
        !Array.isArray(value.settings)
          ? { version: 1, settings: { ...(value.settings as StoredRuntimePreferences["settings"]) } }
          : undefined,
    );
    this.#storedPrefs = stored;
    this.#prefs = stored.value;
  }

  /** 获取全部四大本地 CLI Agent 的探测状态（支持 forceRescan 强制清除缓存重扫） */
  async listStatuses(forceRescan = false): Promise<readonly AgentRuntimeStatus[]> {
    if (forceRescan) {
      this.#probeCache.clear();
    }

    const results = await Promise.all(
      BUILTIN_AGENT_RUNTIME_IDS.map((id) => this.getStatus(id, forceRescan)),
    );
    return results;
  }

  async getStatus(id: AgentRuntimeId, forceRescan = false): Promise<AgentRuntimeStatus> {
    const meta = RUNTIME_METADATA[id];
    const saved = this.#prefs.settings[id];
    const manualPath = saved?.manualPathOverride;

    let cached = this.#probeCache.get(id);
    if (!cached || forceRescan || Date.now() - cached.checkedAt > 60_000) {
      const discovered = await discoverRuntimeExecutable(id, manualPath, forceRescan);
      if (discovered.executable && this.#beforeNetworkProbe) {
        await this.#beforeNetworkProbe().catch(() => undefined);
      }
      const authAndModels = discovered.executable
        ? await probeRuntimeAuthAndModels(id, discovered.executable)
        : null;
      cached = {
        checkedAt: Date.now(),
        executable: discovered.executable,
        authAndModels,
        diagnosticMessage: discovered.diagnosticMessage,
      };
      this.#probeCache.set(id, cached);
    }

    // 开箱即用智能启用：当用户未显式关闭（saved?.enabled === undefined）且本机已安装且已登录（如 Codex / Claude Code 已登录）时默认自动启用
    const autoReady =
      Boolean(cached.executable) && cached.authAndModels?.authStatus === "signed-in";
    const enabled = saved?.enabled !== undefined ? saved.enabled : autoReady;

    const diagnostic =
      cached.diagnosticMessage ??
      (cached.executable && cached.authAndModels?.authStatus === "signed-out"
        ? `检测到 ${meta.name} 尚未登录，请在终端执行 \`${meta.loginHintCommand}\` 完成授权后点击重新扫描。`
        : undefined);

    return {
      id,
      name: meta.name,
      protocol: meta.protocol,
      enabled,
      detected: Boolean(cached.executable),
      binaryPath: cached.executable?.displayPath ?? null,
      source: cached.executable?.source ?? null,
      version: cached.executable?.version ?? null,
      ...(cached.authAndModels?.authStatus ? { authStatus: cached.authAndModels.authStatus } : {}),
      ...(cached.authAndModels?.accountLabel
        ? { accountLabel: cached.authAndModels.accountLabel }
        : {}),
      ...(manualPath ? { manualPathOverride: manualPath } : {}),
      installHintUrl: meta.installHintUrl,
      loginHintCommand: meta.loginHintCommand,
      ...(diagnostic ? { diagnosticMessage: diagnostic } : {}),
      models: cached.authAndModels?.models ?? meta.defaultModels,
    };
  }

  /** 解析已启用且可用的本地 CLI 可执行描述（复用探测缓存，消除每轮对话重复全盘扫描与 --version 进程开销） */
  async requireReadyExecutable(id: AgentRuntimeId): Promise<DiscoveredExecutable> {
    const status = await this.getStatus(id);
    if (!status.enabled) {
      throw new Error(`本地编程 Agent (${RUNTIME_METADATA[id].name}) 尚未在设置中启用`);
    }
    if (status.authStatus === "signed-out") {
      throw new Error(
        `${RUNTIME_METADATA[id].name} 当前处于未登录状态，请先运行 \`${RUNTIME_METADATA[id].loginHintCommand}\` 登录账号。`,
      );
    }
    const cachedExecutable = this.#probeCache.get(id)?.executable;
    if (cachedExecutable) {
      return cachedExecutable;
    }
    const saved = this.#prefs.settings[id];
    const discovered = await discoverRuntimeExecutable(id, saved?.manualPathOverride);
    if (!discovered.executable) {
      throw new Error(
        discovered.diagnosticMessage ||
          `本机未检测到可用的 ${RUNTIME_METADATA[id].name} 可执行文件，请检查安装或指定路径`,
      );
    }
    return discovered.executable;
  }

  /** 更新单个本地 CLI Agent 的启用开关或手动可执行路径，并立即重新探测校验 */
  async updateRuntime(
    id: AgentRuntimeId,
    patch: UpdateAgentRuntimeRequest,
  ): Promise<AgentRuntimeStatus> {
    const prev = this.#prefs.settings[id] ?? {};
    const nextManual =
      patch.manualPathOverride === null
        ? undefined
        : patch.manualPathOverride !== undefined
          ? patch.manualPathOverride.trim() || undefined
          : prev.manualPathOverride;
    const nextEnabled = patch.enabled !== undefined ? patch.enabled : prev.enabled;

    this.#prefs = {
      version: 1,
      settings: {
        ...this.#prefs.settings,
        [id]: {
          ...(nextEnabled !== undefined ? { enabled: nextEnabled } : {}),
          ...(nextManual ? { manualPathOverride: nextManual } : {}),
        },
      },
    };
    this.#probeCache.delete(id);
    await this.#persist();
    return this.getStatus(id, true);
  }

  /** 向对话模型选择器输出当前所有已启用且本机已安装就绪的 BYOS CLI 模型列表 */
  async listEnabledModels(forceRescan = false): Promise<readonly AgentModelSummary[]> {
    const statuses = await this.listStatuses(forceRescan);
    const items: AgentModelSummary[] = [];

    for (const status of statuses) {
      if (!status.enabled || !status.detected || status.authStatus === "signed-out") continue;
      for (const m of status.models) {
        // 显式传入空数组 [] 表示该模型不支持思考强度调节（如 Antigravity Orchestrator），仅未声明时兜底默认三档
        const levels =
          m.reasoningLevels !== undefined
            ? m.reasoningLevels
            : (["low", "medium", "high"] as const);
        const supportsReasoning = levels.some((level) => level !== "off");
        items.push({
          provider: status.id,
          providerName: status.name,
          id: m.id,
          name: m.name,
          supportsImages: true,
          supportsReasoning,
          reasoningLevels: levels,
          ...(m.defaultReasoningLevel ? { defaultReasoningLevel: m.defaultReasoningLevel } : {}),
          ...(m.reasoningLevelDescriptions
            ? { reasoningLevelDescriptions: m.reasoningLevelDescriptions }
            : {}),
          runtimeId: status.id,
        });
      }
    }
    return items;
  }

  async #persist(): Promise<void> {
    refuseUnreadable(this.#storedPrefs, "agent-runtimes.json");
    await writeStoredAsync(this.#settingsPath, this.#prefs);
  }
}
