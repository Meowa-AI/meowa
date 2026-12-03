// 本地 BYOS 编程 Agent 状态持久化、自动探测缓存与模型目录桥接服务（M1b）
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  BUILTIN_AGENT_RUNTIME_IDS,
  type AgentRuntimeId,
  type AgentRuntimeStatus,
  type UpdateAgentRuntimeRequest,
} from "../../shared/agent-runtimes.js";
import type { AgentModelSummary } from "../../shared/contracts.js";
import {
  discoverRuntimeExecutable,
  RUNTIME_METADATA,
  type DiscoveredExecutable,
} from "./discovery.js";

interface StoredRuntimePreferences {
  readonly version: 1;
  readonly settings: Partial<
    Record<
      AgentRuntimeId,
      {
        readonly enabled: boolean;
        readonly manualPathOverride?: string;
      }
    >
  >;
}

export class AgentRuntimeManager {
  readonly #settingsPath: string;
  #prefs: StoredRuntimePreferences = { version: 1, settings: {} };
  readonly #probeCache = new Map<
    AgentRuntimeId,
    {
      readonly checkedAt: number;
      readonly executable: DiscoveredExecutable | null;
      readonly diagnosticMessage?: string;
    }
  >();

  constructor(dataDirectory: string) {
    this.#settingsPath = path.join(dataDirectory, "agent-runtimes.json");
  }

  async load(): Promise<void> {
    try {
      const raw = await readFile(this.#settingsPath, "utf8");
      const parsed = JSON.parse(raw) as Partial<StoredRuntimePreferences>;
      if (parsed.version === 1 && parsed.settings && typeof parsed.settings === "object") {
        this.#prefs = { version: 1, settings: { ...parsed.settings } };
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        throw err;
      }
    }
  }

  /** 获取全部四大本地 CLI Agent 的探测状态（支持 forceRescan 强制清除缓存重扫） */
  async listStatuses(forceRescan = false): Promise<readonly AgentRuntimeStatus[]> {
    if (forceRescan) {
      this.#probeCache.clear();
    }

    const results = await Promise.all(
      BUILTIN_AGENT_RUNTIME_IDS.map((id) => this.getStatus(id)),
    );
    return results;
  }

  async getStatus(id: AgentRuntimeId): Promise<AgentRuntimeStatus> {
    const meta = RUNTIME_METADATA[id];
    const saved = this.#prefs.settings[id];
    const enabled = saved?.enabled === true;
    const manualPath = saved?.manualPathOverride;

    let cached = this.#probeCache.get(id);
    if (!cached || Date.now() - cached.checkedAt > 60_000) {
      const discovered = await discoverRuntimeExecutable(id, manualPath);
      cached = {
        checkedAt: Date.now(),
        executable: discovered.executable,
        diagnosticMessage: discovered.diagnosticMessage,
      };
      this.#probeCache.set(id, cached);
    }

    return {
      id,
      name: meta.name,
      protocol: meta.protocol,
      enabled,
      detected: Boolean(cached.executable),
      binaryPath: cached.executable?.displayPath ?? null,
      source: cached.executable?.source ?? null,
      version: cached.executable?.version ?? null,
      ...(manualPath ? { manualPathOverride: manualPath } : {}),
      installHintUrl: meta.installHintUrl,
      loginHintCommand: meta.loginHintCommand,
      ...(cached.diagnosticMessage ? { diagnosticMessage: cached.diagnosticMessage } : {}),
      models: meta.defaultModels,
    };
  }

  /** 解析已启用且可用的本地 CLI 可执行描述（供 ConversationService 启动对话回合时调用） */
  async requireReadyExecutable(id: AgentRuntimeId): Promise<DiscoveredExecutable> {
    const saved = this.#prefs.settings[id];
    if (!saved?.enabled) {
      throw new Error(`本地编程 Agent (${RUNTIME_METADATA[id].name}) 尚未在设置中启用`);
    }
    const discovered = await discoverRuntimeExecutable(id, saved.manualPathOverride);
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
    const prev = this.#prefs.settings[id] ?? { enabled: false };
    const nextManual =
      patch.manualPathOverride === null
        ? undefined
        : patch.manualPathOverride !== undefined
          ? patch.manualPathOverride.trim() || undefined
          : prev.manualPathOverride;

    this.#prefs = {
      version: 1,
      settings: {
        ...this.#prefs.settings,
        [id]: {
          enabled: patch.enabled ?? prev.enabled,
          ...(nextManual ? { manualPathOverride: nextManual } : {}),
        },
      },
    };
    this.#probeCache.delete(id);
    await this.#persist();
    return this.getStatus(id);
  }

  /** 向对话模型选择器输出当前所有已启用且本机已安装就绪的 BYOS CLI 模型列表 */
  async listEnabledModels(): Promise<readonly AgentModelSummary[]> {
    const statuses = await this.listStatuses(false);
    const items: AgentModelSummary[] = [];

    for (const status of statuses) {
      if (!status.enabled || !status.detected) continue;
      for (const m of status.models) {
        items.push({
          provider: status.id,
          providerName: status.name,
          id: m.id,
          name: m.name,
          supportsImages: true,
          supportsReasoning: true,
          reasoningLevels: ["low", "medium", "high"],
          runtimeId: status.id,
        });
      }
    }
    return items;
  }

  async #persist(): Promise<void> {
    await mkdir(path.dirname(this.#settingsPath), { recursive: true });
    const temp = `${this.#settingsPath}.${randomUUID()}.tmp`;
    await writeFile(temp, JSON.stringify(this.#prefs, null, 2), "utf8");
    await rename(temp, this.#settingsPath);
  }
}
