// 四大本地 BYOS 编程 Agent 运行时与外部标准 MCP 连接共享契约（M1b）
// 修复三方评审 P1-1 / P1-3：将 Antigravity CLI (agy acp) 提升为一级内置运行时，并保留轻量 ExternalMcpHost 契约
import type { AgentReasoningLevel } from "./contracts.js";

/** 内置支持的四大本地 CLI 编程 Agent 标识符 */
export const BUILTIN_AGENT_RUNTIME_IDS = [
  "claude-code-cli",
  "codex-cli",
  "antigravity-cli",
  "opencode-cli",
] as const;

export type AgentRuntimeId = (typeof BUILTIN_AGENT_RUNTIME_IDS)[number];

export function isAgentRuntimeId(value: unknown): value is AgentRuntimeId {
  return (
    typeof value === "string" &&
    (BUILTIN_AGENT_RUNTIME_IDS as readonly string[]).includes(value)
  );
}

/** 二进制可执行文件发现来源 */
export type BinaryDiscoverySource = "manual" | "path" | "bundled-app" | "user-local";

/** 单个本地 CLI Agent 的实时探测与启用状态快照 */
export interface AgentRuntimeStatus {
  readonly id: AgentRuntimeId;
  readonly name: string;
  readonly protocol:
    | "claude-stream-json"
    | "codex-app-server"
    | "codex-jsonl"
    | "acp-v1"
    | "opencode-json";
  readonly enabled: boolean;
  readonly detected: boolean;
  readonly binaryPath: string | null;
  readonly source: BinaryDiscoverySource | null;
  readonly version: string | null;
  /** 本地 CLI 当前登录状态（不直接读取隐私密钥文件，仅通过官方命令/RPC 查询） */
  readonly authStatus?: "signed-in" | "signed-out" | "unknown";
  /** 已登录账号或订阅层级可读摘要（如 ChatGPT · promax） */
  readonly accountLabel?: string;
  readonly manualPathOverride?: string;
  readonly installHintUrl: string;
  readonly loginHintCommand: string;
  readonly diagnosticMessage?: string;
  readonly models: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly reasoningLevels?: readonly AgentReasoningLevel[];
    readonly defaultReasoningLevel?: AgentReasoningLevel;
    readonly reasoningLevelDescriptions?: Readonly<Partial<Record<AgentReasoningLevel, string>>>;
  }>;
}

/** 更新单个本地 CLI Agent 设置的请求体 */
export interface UpdateAgentRuntimeRequest {
  readonly enabled?: boolean;
  readonly manualPathOverride?: string | null;
}

/** 用户在设置页添加的标准外部 MCP 服务器配置 */
export interface ExternalMcpServerConfig {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly transport: "stdio" | "http";
  /** transport === "stdio" 时的启动可执行命令与参数 */
  readonly command?: string;
  readonly args?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  /** transport === "http" 时的远端或本机 MCP 端点 URL */
  readonly url?: string;
  readonly bearerToken?: string;
}

/** 外部 MCP 服务器状态与已发现工具摘要 */
export interface ExternalMcpServerStatus extends ExternalMcpServerConfig {
  readonly toolCount: number;
  readonly lastError?: string;
}
