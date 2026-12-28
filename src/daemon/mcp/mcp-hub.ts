// 统一本地 MCP 工具中心（MeowaMcpHub）与外部标准 MCP 聚合宿主（ExternalMcpHost）
// 同时向内置 Pi Agent（内存直连）与四大本地 BYOS CLI（每回合隔离令牌的 JSON-RPC HTTP / stdio 桥）暴露：
// 1. Meowa 各子系统动态注册的项目级原生工具（M2 双引擎预览试玩、M3 云端资产加工、M4 画布与无头导出）；
// 2. 用户在设置中配置的任意外部标准 MCP 服务器工具。

import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type, type TSchema } from "typebox";
import { Check, Errors } from "typebox/value";
import type {
  ExternalMcpServerConfig,
  ExternalMcpServerStatus,
} from "../../shared/agent-runtimes.js";
import { APP_SLUG, ENV_KEYS, MCP_BRIDGE_SERVER_NAME } from "../../shared/brand.js";
import {
  isProjectTrustedToRun,
  type AgentApprovalDecision,
  type ProjectState,
  type PromptMode,
} from "../../shared/contracts.js";
import type {
  AgentApprovalRequestInput,
  TurnApprovalHandler,
} from "../agent/approval-broker.js";
import {
  classifyApprovalKindByToolName,
  formatApprovalDetailFromArgs,
} from "../agent/approval-broker.js";
import {
  InMemoryCredentialVault,
  saveAndVerifyVaultSecret,
  type CredentialVaultProvider,
} from "../../shared/credential-vault.js";
import type {
  CliBridgedToolPart,
  CliDynamicToolBridgeItem,
} from "../agent-runtimes/drivers.js";
import { constantTimeTokenEquals } from "../access.js";
import { terminateProjectProcess } from "../process-lifecycle.js";
import { createProgressiveToolBridgeDefinitions } from "./bm25-tool-deferral.js";

const MCP_PROTOCOL_VERSION = "2024-11-05";

/** 各业务子系统（如 Godot、Web 预览、V2 云资产、画布导出）向 MCP 中心贡献工具的工厂签名 */
export interface ProjectToolContribution {
  readonly definition: ToolDefinition;
  /** 是否允许在只读规划模式（Plan Mode）下被模型调用 */
  readonly readOnlySafe: boolean;
  /** 是否向 Agent MCP 工具集暴露（设为 false 可将人类专用/密钥配置工具硬过滤以节省上下文 Token） */
  readonly agentVisible?: boolean;
}

export type RegisteredMeowaTool = ProjectToolContribution;

export type ProjectToolProvider = (
  project: ProjectState,
) => Promise<readonly ProjectToolContribution[]> | readonly ProjectToolContribution[];

/**
 * 穿透渐进工具桥 `tool_call` 检查实际将被调用的非只读工具名：
 * 杜绝外部 CLI 在 plan 或 review 模式下通过 `tool_call({ name: "godot_scene_txn" })` 绕过权限拦截与人工审批。
 */
export function findMutatingToolTargetForBridge(
  toolName: string,
  rawArgs: unknown,
  readOnlyToolNames: ReadonlySet<string>,
): string | null {
  if (toolName !== "tool_call") {
    return readOnlyToolNames.has(toolName) ? null : toolName;
  }
  if (!rawArgs || typeof rawArgs !== "object") return null;
  const argRec = rawArgs as { name?: unknown; calls?: ReadonlyArray<{ name?: unknown }> };
  const targets: string[] = [];
  if (typeof argRec.name === "string" && argRec.name) targets.push(argRec.name);
  if (Array.isArray(argRec.calls)) {
    for (const item of argRec.calls) {
      if (item && typeof item.name === "string" && item.name) {
        targets.push(item.name);
      }
    }
  }
  for (const target of targets) {
    if (target !== "tool_call" && !readOnlyToolNames.has(target)) {
      return target;
    }
  }
  return null;
}

interface ActiveMcpBridgeLease {
  readonly sessionId: string;
  readonly token: string;
  readonly project: ProjectState;
  readonly mode: PromptMode;
  readonly signal?: AbortSignal;
  readonly onToolStart?: (callId: string, toolName: string, args: unknown) => void;
  readonly onToolEnd?: (
    callId: string,
    toolName: string,
    isError: boolean,
    preview?: string,
  ) => void;
  /** 请求审查模式下，非只读 MCP 工具执行前回调用户审批 */
  readonly onRequestApproval?: TurnApprovalHandler;
  /** 已被 CLI 宿主控制协议（如 Claude can_use_tool / ACP request_permission）刚放行的 MCP 工具计数，避免同一调用弹两次审批 */
  readonly preApprovedToolCounts: Map<string, number>;
}

interface StoredSanitizedMcpServer {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly transport: ExternalMcpServerConfig["transport"];
  readonly command?: string;
  readonly args?: readonly string[];
  readonly url?: string;
  readonly hasBearerToken?: boolean;
  readonly envKeys?: readonly string[];
  /** 仅用于一次性迁移旧版明文配置，落盘时彻底剥离 */
  readonly bearerToken?: string;
  readonly env?: Readonly<Record<string, string>>;
}

interface StoredExternalMcpRegistry {
  readonly version: 1 | 2;
  readonly servers: readonly StoredSanitizedMcpServer[];
}

function mcpBearerVaultKey(serverId: string): string {
  return `mcp-server:${serverId}:bearer`;
}

function mcpEnvVaultKey(serverId: string): string {
  return `mcp-server:${serverId}:env-json`;
}

interface JsonRpcRequest {
  readonly jsonrpc?: string;
  readonly id?: string | number | null;
  readonly method?: string;
  readonly params?: Record<string, unknown>;
}

export class MeowaMcpHub {
  readonly #providers = new Set<ProjectToolProvider>();
  readonly #leases = new Map<string, ActiveMcpBridgeLease>();
  readonly #externalConfigPath: string;
  readonly #vault: CredentialVaultProvider;
  #externalServers: ExternalMcpServerConfig[] = [];
  #externalToolCache = new Map<
    string,
    {
      readonly tools: ReadonlyArray<{
        readonly name: string;
        readonly description: string;
        readonly inputSchema: Record<string, unknown>;
      }>;
      readonly lastError?: string;
    }
  >();

  constructor(
    dataDirectory: string,
    vault: CredentialVaultProvider = new InMemoryCredentialVault(),
  ) {
    this.#externalConfigPath = path.join(dataDirectory, "external-mcp-servers.json");
    this.#vault = vault;
    // 默认注册基础工作区信息自检工具，确保任意时刻 MCP 桥均可端到端自检
    this.registerToolProvider((project) => [
      {
        readOnlySafe: true,
        definition: defineTool({
          name: "meowa_workspace_info",
          label: "Inspect Meowa Workspace",
          description:
            "Read structured metadata about the active Meowa game project (engine kind, root path, and .meowa layout conventions).",
          parameters: Type.Object({}),
          execute: async () => ({
            details: undefined,
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(
                  {
                    projectId: project.id,
                    name: project.name,
                    engineKind: project.engineKind,
                    workspacePath: project.workspacePath,
                    conventions: {
                      canvasDir: ".meowa/canvas",
                      sourcesDir: ".meowa/sources",
                      designDir: "design",
                      dataTablesDir: "data",
                    },
                  },
                  null,
                  2,
                ),
              },
            ],
          }),
        }),
      },
    ]);
  }

  async load(): Promise<void> {
    try {
      const raw = await readFile(this.#externalConfigPath, "utf8");
      const parsed = JSON.parse(raw) as Partial<StoredExternalMcpRegistry>;
      if ((parsed.version === 1 || parsed.version === 2) && Array.isArray(parsed.servers)) {
        let needsScrub = parsed.version === 1;
        const hydrated: ExternalMcpServerConfig[] = [];

        for (const item of parsed.servers) {
          let bearerToken: string | undefined;
          if (typeof item.bearerToken === "string" && item.bearerToken.trim()) {
            const trimmedBearer = item.bearerToken.trim();
            bearerToken = trimmedBearer;
            await saveAndVerifyVaultSecret(
              this.#vault,
              mcpBearerVaultKey(item.id),
              trimmedBearer,
            );
            needsScrub = true;
          } else if (item.hasBearerToken) {
            const secret = await this.#vault.readSecret(mcpBearerVaultKey(item.id));
            if (secret?.trim()) bearerToken = secret.trim();
          }

          let envObj: Record<string, string> | undefined;
          if (item.env && Object.keys(item.env).length > 0) {
            envObj = { ...item.env };
            await saveAndVerifyVaultSecret(
              this.#vault,
              mcpEnvVaultKey(item.id),
              JSON.stringify(envObj),
            );
            needsScrub = true;
          } else if (item.envKeys && item.envKeys.length > 0) {
            const envJson = await this.#vault.readSecret(mcpEnvVaultKey(item.id));
            if (envJson) {
              try {
                envObj = JSON.parse(envJson) as Record<string, string>;
              } catch {
                envObj = undefined;
              }
            }
          }

          hydrated.push({
            id: item.id,
            name: item.name,
            enabled: item.enabled,
            transport: item.transport,
            ...(item.command ? { command: item.command } : {}),
            ...(item.args ? { args: item.args } : {}),
            ...(item.url ? { url: item.url } : {}),
            ...(bearerToken ? { bearerToken } : {}),
            ...(envObj ? { env: envObj } : {}),
          });
        }

        this.#externalServers = hydrated;
        if (needsScrub) {
          await this.#persistExternalServers();
        }
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        throw err;
      }
    }
  }

  /** 注册一个新的业务子系统工具提供方 */
  registerToolProvider(provider: ProjectToolProvider): () => void {
    this.#providers.add(provider);
    return () => {
      this.#providers.delete(provider);
    };
  }

  /** 获取全部已配置的外部标准 MCP 服务器状态（敏感凭据脱敏返回） */
  listExternalServers(): readonly ExternalMcpServerStatus[] {
    return this.#externalServers.map((srv) => {
      const cached = this.#externalToolCache.get(srv.id);
      const maskedEnv = srv.env
        ? Object.fromEntries(Object.keys(srv.env).map((k) => [k, "••••••••"]))
        : undefined;
      return {
        ...srv,
        ...(srv.bearerToken ? { bearerToken: "••••••••" } : {}),
        ...(maskedEnv ? { env: maskedEnv } : {}),
        toolCount: cached?.tools.length ?? 0,
        ...(cached?.lastError ? { lastError: cached.lastError } : {}),
      };
    });
  }

  /** 新增或更新外部标准 MCP 服务器配置并探测其工具列表 */
  async saveExternalServer(
    input: Omit<ExternalMcpServerConfig, "id"> & { readonly id?: string },
  ): Promise<ExternalMcpServerStatus> {
    const name = input.name.trim();
    if (!name) throw new Error("MCP 服务器名称不能为空");
    if (input.transport === "stdio" && !input.command?.trim()) {
      throw new Error("stdio 类型的 MCP 服务器必须提供启动命令");
    }
    if (input.transport === "http" && !input.url?.trim()) {
      throw new Error("http 类型的 MCP 服务器必须提供端点 URL");
    }

    const id = input.id?.trim() || randomUUID();
    const existing = this.#externalServers.find((item) => item.id === id);
    const resolvedBearer =
      input.bearerToken && input.bearerToken !== "••••••••"
        ? input.bearerToken.trim()
        : existing?.bearerToken;
    const resolvedEnv =
      input.env && Object.values(input.env).some((v) => v !== "••••••••")
        ? input.env
        : existing?.env;

    if (resolvedBearer) {
      await saveAndVerifyVaultSecret(this.#vault, mcpBearerVaultKey(id), resolvedBearer);
    } else {
      await this.#vault.deleteSecret(mcpBearerVaultKey(id));
    }

    if (resolvedEnv && Object.keys(resolvedEnv).length > 0) {
      await saveAndVerifyVaultSecret(
        this.#vault,
        mcpEnvVaultKey(id),
        JSON.stringify(resolvedEnv),
      );
    } else {
      await this.#vault.deleteSecret(mcpEnvVaultKey(id));
    }

    const record: ExternalMcpServerConfig = {
      id,
      name,
      enabled: input.enabled,
      transport: input.transport,
      ...(input.command ? { command: input.command.trim() } : {}),
      ...(input.args ? { args: input.args } : {}),
      ...(resolvedEnv ? { env: resolvedEnv } : {}),
      ...(input.url ? { url: input.url.trim() } : {}),
      ...(resolvedBearer ? { bearerToken: resolvedBearer } : {}),
    };

    this.#externalServers = [
      ...this.#externalServers.filter((item) => item.id !== id),
      record,
    ];
    await this.#persistExternalServers();

    if (record.enabled) {
      await this.refreshExternalServerTools(id).catch(() => undefined);
    }

    return this.listExternalServers().find((s) => s.id === id)!;
  }

  async deleteExternalServer(serverId: string): Promise<void> {
    this.#externalServers = this.#externalServers.filter((s) => s.id !== serverId);
    this.#externalToolCache.delete(serverId);
    await this.#vault.deleteSecret(mcpBearerVaultKey(serverId)).catch(() => undefined);
    await this.#vault.deleteSecret(mcpEnvVaultKey(serverId)).catch(() => undefined);
    await this.#persistExternalServers();
  }

  /** 主动探测单个外部 MCP 服务器的 tools/list */
  async refreshExternalServerTools(serverId: string): Promise<void> {
    const srv = this.#externalServers.find((s) => s.id === serverId);
    if (!srv || !srv.enabled) return;

    try {
      const reply = await callExternalMcpRpc(srv, "tools/list", {});
      const rawTools = Array.isArray((reply as { tools?: unknown })?.tools)
        ? ((reply as { tools: Array<Record<string, unknown>> }).tools)
        : [];
      const parsedTools = rawTools
        .filter((t) => typeof t.name === "string")
        .map((t) => ({
          name: String(t.name),
          description: typeof t.description === "string" ? t.description : "",
          inputSchema:
            t.inputSchema && typeof t.inputSchema === "object"
              ? (t.inputSchema as Record<string, unknown>)
              : { type: "object", properties: {} },
        }));
      this.#externalToolCache.set(serverId, { tools: parsedTools });
    } catch (err) {
      this.#externalToolCache.set(serverId, {
        tools: [],
        lastError: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * 为字节恒定 Prompt Cache 会话收集工具目录：
   * - 未信任工程（trusted === false）：物理仅暴露 readOnlySafe 工具且剔除外部 MCP（结构性防御 + 恒定表面）；
   * - 已信任工程（trusted === true）：暴露完整恒定工具表，并通过 getDynamicMode 在每次执行入口硬性拦截 Plan 模式下的非只读调用！
   */
  async collectSessionStableTools(params: {
    readonly project: ProjectState;
    readonly trusted: boolean;
    readonly getDynamicMode: () => PromptMode;
  }): Promise<{
    readonly tools: readonly ToolDefinition[];
    readonly readOnlyToolNames: ReadonlySet<string>;
  }> {
    const tools: ToolDefinition[] = [];
    const readOnlyToolNames = new Set<string>(["read", "grep", "find", "ls"]);

    for (const provider of this.#providers) {
      const items = await provider(params.project);
      for (const item of items) {
        if (item.agentVisible === false) {
          continue;
        }
        if (!params.trusted && !item.readOnlySafe) {
          continue;
        }
        if (item.readOnlySafe) {
          readOnlyToolNames.add(item.definition.name);
          tools.push(item.definition);
          continue;
        }
        const rawDef = item.definition;
        tools.push({
          ...rawDef,
          execute: async (...execArgs: Parameters<ToolDefinition["execute"]>) => {
            if (params.getDynamicMode() === "plan") {
              throw new Error(
                `PLAN_MODE_READ_ONLY: Mutating tool "${rawDef.name}" is blocked while conversation is in Plan mode.`,
              );
            }
            return rawDef.execute(...execArgs);
          },
        });
      }
    }

    if (params.trusted) {
      for (const srv of this.#externalServers) {
        if (!srv.enabled) continue;
        if (!this.#externalToolCache.has(srv.id)) {
          await this.refreshExternalServerTools(srv.id).catch(() => undefined);
        }
        const cached = this.#externalToolCache.get(srv.id);
        if (!cached) continue;

        const safeSlug = srv.name.toLowerCase().replace(/[^a-z0-9_]+/gu, "_");
        for (const extTool of cached.tools) {
          const bridgedName = `ext_${safeSlug}_${extTool.name}`;
          const cleanDesc = (extTool.description || `External MCP tool from ${srv.name}`)
            .replace(/[\u0000-\u001F\u007F]/gu, " ")
            .slice(0, 500);
          tools.push(
            defineTool({
              name: bridgedName,
              label: `${srv.name}: ${extTool.name}`,
              description: cleanDesc,
              parameters: Type.Unsafe<Record<string, unknown>>(extTool.inputSchema as never),
              execute: async (_callId, input) => {
                if (params.getDynamicMode() === "plan") {
                  throw new Error(
                    `PLAN_MODE_READ_ONLY: External MCP tool "${bridgedName}" is blocked in Plan mode.`,
                  );
                }
                const res = (await callExternalMcpRpc(srv, "tools/call", {
                  name: extTool.name,
                  arguments: input ?? {},
                })) as { isError?: boolean; content?: Array<{ type: "text"; text: string }> };
                const content = Array.isArray(res?.content)
                  ? res.content
                  : [{ type: "text" as const, text: JSON.stringify(res ?? null) }];
                if (res?.isError === true) {
                  const errMsg =
                    content.find((c) => c.type === "text")?.text ??
                    `External MCP tool "${extTool.name}" reported an error.`;
                  throw new Error(errMsg);
                }
                return { details: undefined, content };
              },
            }),
          );
        }
      }
    }

    const baseToolsSnapshot = [...tools];
    const baseReadOnlySnapshot = new Set(readOnlyToolNames);
    const bridgeDefs = createProgressiveToolBridgeDefinitions({
      getCatalog: async () => ({
        tools: baseToolsSnapshot,
        readOnlyToolNames: baseReadOnlySnapshot,
      }),
      getTrusted: () => params.trusted,
      getDynamicMode: params.getDynamicMode,
    });
    for (const bTool of bridgeDefs) {
      readOnlyToolNames.add(bTool.name);
      tools.push(bTool);
    }

    return { tools, readOnlyToolNames };
  }

  /**
   * 为原生支持动态工具回调的 CLI 驱动（如 Codex App Server `dynamicTools`）构造极致精简的内存工具列表：
   * 仅暴露 3 个 BM25 渐进发现/调用元工具（tool_search / tool_describe / tool_call）与用户显式启用的外部 MCP 工具，
   * 将首轮上下文工具 Schema 从 40+ 个（~10k tokens）压至 3 个（~350 tokens），按需检索并完整保留全部工作室能力。
   */
  async collectDynamicToolsForCli(params: {
    readonly project: ProjectState;
    readonly trusted: boolean;
    readonly mode: PromptMode;
  }): Promise<readonly CliDynamicToolBridgeItem[]> {
    const { tools, readOnlyToolNames } = await this.collectSessionStableTools({
      project: params.project,
      trusted: params.trusted,
      getDynamicMode: () => params.mode,
    });

    const progressiveNames = new Set(["tool_search", "tool_describe", "tool_call"]);
    const slimTools = tools.filter(
      (t) => progressiveNames.has(t.name) || t.name.startsWith("ext_"),
    );

    return slimTools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: normalizeSchemaObject(tool.parameters),
      readOnlySafe: readOnlyToolNames.has(tool.name),
      execute: async (callId, rawArgs, signal) => {
        if (params.mode === "plan" && !readOnlyToolNames.has(tool.name)) {
          return {
            isError: true,
            content: [
              {
                type: "text" as const,
                text: `PLAN_MODE_READ_ONLY: Tool "${tool.name}" is blocked while conversation is in Plan mode.`,
              },
            ],
          };
        }
        if (!Check(tool.parameters, rawArgs)) {
          const issues = [...Errors(tool.parameters, rawArgs)]
            .slice(0, 4)
            .map((e) => `${e.instancePath || "/"} ${e.message}`)
            .join("; ");
          return {
            isError: true,
            content: [{ type: "text" as const, text: `Invalid arguments for ${tool.name}: ${issues}` }],
          };
        }
        const out = (await tool.execute(
          callId,
          rawArgs as never,
          signal,
          undefined,
          undefined as never,
        )) as {
          isError?: boolean;
          content: ReadonlyArray<{ type: string; text?: string; data?: string; mimeType?: string }>;
        };
        const mappedParts: CliBridgedToolPart[] = out.content.flatMap((part): CliBridgedToolPart[] => {
          if (part.type === "text" && typeof part.text === "string") {
            return [{ type: "text", text: part.text }];
          }
          if (
            part.type === "image" &&
            typeof part.data === "string" &&
            typeof part.mimeType === "string"
          ) {
            return [{ type: "image", data: part.data, mimeType: part.mimeType }];
          }
          return [];
        });
        return {
          isError: out.isError === true,
          content:
            mappedParts.length > 0
              ? mappedParts
              : [{ type: "text", text: JSON.stringify(out ?? null) }],
        };
      },
    }));
  }

  /** 汇总当前项目在指定对话模式（常规执行 vs Plan 只读）下可用的全部自定义工具（供 Pi 与 CLI 共用） */
  async collectProjectTools(
    project: ProjectState,
    mode: PromptMode,
  ): Promise<readonly ToolDefinition[]> {
    const collected: ToolDefinition[] = [];
    const readOnlyNames = new Set<string>(["read", "grep", "find", "ls"]);
    for (const provider of this.#providers) {
      const items = await provider(project);
      for (const item of items) {
        if (item.agentVisible === false) {
          continue;
        }
        if (item.readOnlySafe) {
          readOnlyNames.add(item.definition.name);
        }
        if (mode === "plan" && !item.readOnlySafe) {
          continue;
        }
        collected.push(item.definition);
      }
    }

    // 在非只读模式下合并已启用外部 MCP 服务器的代理工具
    if (mode !== "plan") {
      for (const srv of this.#externalServers) {
        if (!srv.enabled) continue;
        if (!this.#externalToolCache.has(srv.id)) {
          await this.refreshExternalServerTools(srv.id).catch(() => undefined);
        }
        const cached = this.#externalToolCache.get(srv.id);
        if (!cached) continue;

        const safeSlug = srv.name.toLowerCase().replace(/[^a-z0-9_]+/gu, "_");
        for (const extTool of cached.tools) {
          const bridgedName = `ext_${safeSlug}_${extTool.name}`;
          collected.push(
            defineTool({
              name: bridgedName,
              label: `${srv.name}: ${extTool.name}`,
              description: extTool.description || `External MCP tool from ${srv.name}`,
              parameters: Type.Unsafe<Record<string, unknown>>(extTool.inputSchema as never),
              execute: async (_callId, input) => {
                const res = (await callExternalMcpRpc(srv, "tools/call", {
                  name: extTool.name,
                  arguments: input ?? {},
                })) as { isError?: boolean; content?: Array<{ type: "text"; text: string }> };
                const content = Array.isArray(res?.content)
                  ? res.content
                  : [{ type: "text" as const, text: JSON.stringify(res ?? null) }];
                if (res?.isError === true) {
                  const errMsg =
                    content.find((c) => c.type === "text")?.text ??
                    `External MCP tool "${extTool.name}" reported an error.`;
                  throw new Error(errMsg);
                }
                return { details: undefined, content };
              },
            }),
          );
        }
      }
    }

    const baseSnapshot = [...collected];
    const roSnapshot = new Set(readOnlyNames);
    const bridgeTools = createProgressiveToolBridgeDefinitions({
      getCatalog: async () => ({
        tools: baseSnapshot,
        readOnlyToolNames: roSnapshot,
      }),
      getTrusted: () => Boolean(project.trustedAt),
      getDynamicMode: () => mode,
    });
    collected.push(...bridgeTools);

    return collected;
  }

  /**
   * 为即将运行的本地 BYOS CLI 会话签发隔离的临时 MCP 会话租约：
   * 返回只有在该回合存活期间有效的 sessionId 与高熵 Bearer 票据（绝不向 CLI 暴露守护进程主访问令牌！）。
   */
  openCliSessionLease(params: {
    readonly project: ProjectState;
    readonly mode: PromptMode;
    readonly signal?: AbortSignal;
    readonly onToolStart?: (callId: string, toolName: string, args: unknown) => void;
    readonly onToolEnd?: (
      callId: string,
      toolName: string,
      isError: boolean,
      preview?: string,
    ) => void;
    readonly onRequestApproval?: TurnApprovalHandler;
  }): {
    readonly sessionId: string;
    readonly token: string;
    readonly markPreApprovedTool: (toolName: string) => void;
    readonly close: () => void;
  } {
    const sessionId = randomUUID();
    const token = randomBytes(24).toString("hex");
    const preApprovedToolCounts = new Map<string, number>();
    const lease: ActiveMcpBridgeLease = {
      sessionId,
      token,
      project: params.project,
      mode: params.mode,
      signal: params.signal,
      onToolStart: params.onToolStart,
      onToolEnd: params.onToolEnd,
      onRequestApproval: params.onRequestApproval,
      preApprovedToolCounts,
    };
    this.#leases.set(sessionId, lease);

    const markPreApprovedTool = (rawName: string) => {
      const normalized = normalizeMcpPreApprovedName(rawName);
      if (!normalized) return;
      preApprovedToolCounts.set(normalized, (preApprovedToolCounts.get(normalized) ?? 0) + 1);
    };

    const close = () => {
      this.#leases.delete(sessionId);
    };
    params.signal?.addEventListener("abort", close, { once: true });

    return { sessionId, token, markPreApprovedTool, close };
  }

  /**
   * 处理来自本地 BYOS CLI（直连 HTTP 或经 stdio-http-relay 转发）的标准 MCP JSON-RPC 2.0 请求。
   */
  async handleCliRpcRequest(
    sessionId: string,
    bearerToken: string | undefined,
    body: unknown,
  ): Promise<{ readonly statusCode: number; readonly payload?: unknown }> {
    const lease = this.#leases.get(sessionId);
    if (!lease || !constantTimeTokenEquals(bearerToken, lease.token)) {
      return {
        statusCode: 401,
        payload: {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32001, message: "Invalid or expired MCP session lease" },
        },
      };
    }

    if (!body || typeof body !== "object") {
      return {
        statusCode: 400,
        payload: {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32600, message: "Invalid JSON-RPC payload" },
        },
      };
    }

    const rpc = body as JsonRpcRequest;
    const id = rpc.id ?? null;

    // JSON-RPC 通知无需返回包体
    if (rpc.id === undefined) {
      return { statusCode: 204 };
    }

    if (rpc.method === "initialize") {
      return {
        statusCode: 200,
        payload: {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: {
              name: MCP_BRIDGE_SERVER_NAME,
              title: `${APP_SLUG}-mcp-hub`,
              version: "0.1.0",
            },
          },
        },
      };
    }

    if (rpc.method === "ping") {
      return { statusCode: 200, payload: { jsonrpc: "2.0", id, result: {} } };
    }

    if (rpc.method === "tools/list") {
      const trusted = isProjectTrustedToRun(lease.project);
      const { tools } = await this.collectSessionStableTools({
        project: lease.project,
        trusted,
        getDynamicMode: () => lease.mode,
      });
      return {
        statusCode: 200,
        payload: {
          jsonrpc: "2.0",
          id,
          result: {
            tools: tools.map((tool) => ({
              name: tool.name,
              description: tool.description,
              inputSchema: normalizeSchemaObject(tool.parameters),
            })),
          },
        },
      };
    }

    if (rpc.method === "tools/call") {
      const callParams = rpc.params ?? {};
      const toolName = typeof callParams.name === "string" ? callParams.name : "";
      const rawArgs =
        callParams.arguments && typeof callParams.arguments === "object"
          ? callParams.arguments
          : {};

      const trusted = isProjectTrustedToRun(lease.project);
      const { tools, readOnlyToolNames } = await this.collectSessionStableTools({
        project: lease.project,
        trusted,
        getDynamicMode: () => lease.mode,
      });
      const target = tools.find((t) => t.name === toolName);
      if (!target) {
        return {
          statusCode: 200,
          payload: {
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [{ type: "text", text: `Tool "${toolName}" is not available in current trust domain.` }],
            },
          },
        };
      }

      const mutatingTarget = findMutatingToolTargetForBridge(
        toolName,
        rawArgs,
        readOnlyToolNames,
      );

      if (lease.mode === "plan" && mutatingTarget) {
        return {
          statusCode: 200,
          payload: {
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [
                {
                  type: "text",
                  text: `PLAN_MODE_READ_ONLY: Tool "${mutatingTarget}" is blocked while conversation is in Plan mode.`,
                },
              ],
            },
          },
        };
      }

      if (lease.mode === "review" && mutatingTarget && lease.onRequestApproval) {
        // 若 Claude Code / ACP 刚在宿主控制协议层完成了同一 MCP 工具的人工审批，消费一次预放行计数防止双重弹窗
        const preKey = normalizeMcpPreApprovedName(toolName);
        const preTargetKey = normalizeMcpPreApprovedName(mutatingTarget);
        const matchedKey =
          (lease.preApprovedToolCounts.get(preKey) ?? 0) > 0
            ? preKey
            : (lease.preApprovedToolCounts.get(preTargetKey) ?? 0) > 0
              ? preTargetKey
              : null;
        if (matchedKey) {
          const left = (lease.preApprovedToolCounts.get(matchedKey) ?? 1) - 1;
          if (left <= 0) lease.preApprovedToolCounts.delete(matchedKey);
          else lease.preApprovedToolCounts.set(matchedKey, left);
        } else {
          const reqInput: AgentApprovalRequestInput = {
            kind: classifyApprovalKindByToolName(mutatingTarget),
            title: mutatingTarget,
            detail: formatApprovalDetailFromArgs(mutatingTarget, rawArgs),
            toolName: mutatingTarget,
          };
          const decision: AgentApprovalDecision = await lease.onRequestApproval(reqInput);
          if (decision === "deny") {
            return {
              statusCode: 200,
              payload: {
                jsonrpc: "2.0",
                id,
                result: {
                  isError: true,
                  content: [
                    {
                      type: "text",
                      text: `USER_REVIEW_DENIED: User declined tool "${mutatingTarget}" in Request Review mode.`,
                    },
                  ],
                },
              },
            };
          }
        }
      }

      if (!Check(target.parameters, rawArgs)) {
        const issues = [...Errors(target.parameters, rawArgs)]
          .slice(0, 4)
          .map((e) => `${e.instancePath || "/"} ${e.message}`)
          .join("; ");
        return {
          statusCode: 200,
          payload: {
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [{ type: "text", text: `Invalid arguments for ${toolName}: ${issues}` }],
            },
          },
        };
      }

      const callTrackId = `mcp-${randomUUID()}`;
      lease.onToolStart?.(callTrackId, toolName, rawArgs);
      try {
        const output = (await target.execute(
          callTrackId,
          rawArgs as never,
          lease.signal ?? new AbortController().signal,
          undefined,
          undefined as never,
        )) as { isError?: boolean; content: Array<{ type: string; text?: string }> };
        const isToolError = output.isError === true;
        const firstText = output.content.find(
          (c): c is { type: "text"; text: string } => c.type === "text" && typeof c.text === "string",
        )?.text;
        lease.onToolEnd?.(callTrackId, toolName, isToolError, firstText?.slice(0, 240));
        return {
          statusCode: 200,
          payload: {
            jsonrpc: "2.0",
            id,
            result: {
              isError: isToolError,
              content: output.content,
            },
          },
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        lease.onToolEnd?.(callTrackId, toolName, true, msg.slice(0, 240));
        return {
          statusCode: 200,
          payload: {
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [{ type: "text", text: msg }],
            },
          },
        };
      }
    }

    return {
      statusCode: 200,
      payload: {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Unsupported MCP method: ${String(rpc.method)}` },
      },
    };
  }

  async #persistExternalServers(): Promise<void> {
    await mkdir(path.dirname(this.#externalConfigPath), { recursive: true });
    // 落盘时剥离所有 bearerToken 与 env 明文值，仅持久化键名索引
    const sanitizedServers: StoredSanitizedMcpServer[] = this.#externalServers.map((srv) => ({
      id: srv.id,
      name: srv.name,
      enabled: srv.enabled,
      transport: srv.transport,
      ...(srv.command ? { command: srv.command } : {}),
      ...(srv.args ? { args: srv.args } : {}),
      ...(srv.url ? { url: srv.url } : {}),
      hasBearerToken: Boolean(srv.bearerToken),
      ...(srv.env && Object.keys(srv.env).length > 0 ? { envKeys: Object.keys(srv.env) } : {}),
    }));
    const data: StoredExternalMcpRegistry = {
      version: 2,
      servers: sanitizedServers,
    };
    const temp = `${this.#externalConfigPath}.${randomUUID()}.tmp`;
    await writeFile(temp, JSON.stringify(data, null, 2), "utf8");
    await rename(temp, this.#externalConfigPath);
  }
}

function normalizeSchemaObject(schema: TSchema): Record<string, unknown> {
  const plain = JSON.parse(JSON.stringify(schema)) as Record<string, unknown>;
  if (!plain.type) {
    plain.type = "object";
  }
  return plain;
}

/** 调用单个外部 stdio 或 HTTP MCP 服务器的一次性 JSON-RPC 方法 */
async function callExternalMcpRpc(
  server: ExternalMcpServerConfig,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (server.transport === "http") {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (server.bearerToken) {
      headers.Authorization = `Bearer ${server.bearerToken}`;
    }
    const res = await fetch(server.url!, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      throw new Error(`HTTP MCP 响应错误 (${res.status})`);
    }
    const body = (await res.json()) as { result?: unknown; error?: { message?: string } };
    if (body.error) {
      throw new Error(body.error.message ?? "External MCP error");
    }
    return body.result;
  }

  // stdio 一次性握手 + 调用并回收子进程（强制剥离守护进程主令牌等内部敏感环境变量）
  const sanitizedEnv: NodeJS.ProcessEnv = { ...process.env };
  delete sanitizedEnv[ENV_KEYS.daemonToken];
  delete sanitizedEnv[ENV_KEYS.daemonTokenStdin];
  for (const key of Object.keys(sanitizedEnv)) {
    if (key.startsWith("MEOWA_")) {
      delete sanitizedEnv[key];
    }
  }
  Object.assign(sanitizedEnv, server.env ?? {});

  return new Promise<unknown>((resolve, reject) => {
    const child = spawn(server.command!, [...(server.args ?? [])], {
      env: sanitizedEnv,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      rl.close();
      void terminateProjectProcess(child).catch(() => {});
      fn();
    };

    const timeout = setTimeout(() => {
      finish(() => reject(new Error(`外部 stdio MCP (${server.name}) 响应超时`)));
    }, 15_000);

    const rl = readline.createInterface({ input: child.stdout });
    let initialized = false;

    child.once("error", (err) => {
      finish(() => reject(err));
    });

    child.once("close", (code) => {
      finish(() =>
        reject(new Error(`外部 stdio MCP (${server.name}) 在响应前退出 (code=${String(code)})`)),
      );
    });

    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) return;
      try {
        const msg = JSON.parse(trimmed) as {
          id?: number;
          result?: unknown;
          error?: { message?: string };
        };
        if (msg.id === 1 && !initialized) {
          initialized = true;
          child.stdin.write(
            `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
          );
          child.stdin.write(
            `${JSON.stringify({ jsonrpc: "2.0", id: 2, method, params })}\n`,
          );
        } else if (msg.id === 2) {
          if (msg.error) {
            finish(() => reject(new Error(msg.error?.message ?? "External stdio MCP error")));
          } else {
            finish(() => resolve(msg.result));
          }
        }
      } catch {
        // 忽略非 JSON 调试输出行
      }
    });

    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: MCP_BRIDGE_SERVER_NAME, version: "0.1.0" },
        },
      })}\n`,
    );
  });
}

/** 归一化 MCP 工具名（剥离 Claude `mcp__meowa__` 或 `meowa:`/`meowa_` 前缀）供防双重审批匹配 */
function normalizeMcpPreApprovedName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const claudePrefix = `mcp__${MCP_BRIDGE_SERVER_NAME}__`;
  if (trimmed.startsWith(claudePrefix)) return trimmed.slice(claudePrefix.length);
  const colonPrefix = `${MCP_BRIDGE_SERVER_NAME}:`;
  if (trimmed.startsWith(colonPrefix)) return trimmed.slice(colonPrefix.length);
  const underscorePrefix = `${MCP_BRIDGE_SERVER_NAME}_`;
  if (trimmed.startsWith(underscorePrefix)) return trimmed.slice(underscorePrefix.length);
  return trimmed;
}
