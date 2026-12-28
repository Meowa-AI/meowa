// 「请求审查」模式下的交互式权限审批代理：管理挂起审批队列、SSE 实时通知、本轮自动放行与取消时 Fail-Closed 回收
import { randomUUID } from "node:crypto";
import type {
  AgentApprovalDecision,
  AgentApprovalKind,
  PendingAgentApproval,
} from "../../shared/contracts.js";
import type { RuntimeEventBus } from "../../shared/events.js";

/** 发起单次操作审查所需的描述载荷 */
export interface AgentApprovalRequestInput {
  readonly kind: AgentApprovalKind;
  readonly title: string;
  readonly detail: string;
  readonly reason?: string;
  readonly toolName?: string;
}

/** 单轮对话维度的审批处理器（支持“允许一次 / 本轮均允许 / 拒绝”） */
export type TurnApprovalHandler = (
  request: AgentApprovalRequestInput,
) => Promise<AgentApprovalDecision>;

interface PendingApprovalEntry {
  readonly approval: PendingAgentApproval;
  readonly resolve: (decision: AgentApprovalDecision) => void;
  readonly cleanup: () => void;
}

export class AgentApprovalBroker {
  readonly #pendingById = new Map<string, PendingApprovalEntry>();

  constructor(private readonly eventBus: RuntimeEventBus) {}

  /**
   * 为单个运行中回合创建独立的审批处理器：
   * - 用户选择 `allow_turn` 后，同一回合内的后续请求自动放行；
   * - 回合被中止（signal abort）或结束时，所有未决审批强制按 `deny` 结案（Fail-Closed）。
   */
  createTurnHandler(params: {
    readonly projectId: string;
    readonly conversationId: string;
    readonly signal: AbortSignal;
  }): TurnApprovalHandler {
    let allowAllForTurn = false;

    return (request: AgentApprovalRequestInput): Promise<AgentApprovalDecision> => {
      if (params.signal.aborted) {
        return Promise.resolve("deny");
      }
      if (allowAllForTurn) {
        return Promise.resolve("allow_turn");
      }

      const approvalId = `appr_${randomUUID()}`;
      const approval: PendingAgentApproval = {
        approvalId,
        projectId: params.projectId,
        conversationId: params.conversationId,
        kind: request.kind,
        title: request.title,
        detail: request.detail,
        ...(request.reason ? { reason: request.reason } : {}),
        ...(request.toolName ? { toolName: request.toolName } : {}),
        createdAt: Date.now(),
      };

      return new Promise<AgentApprovalDecision>((resolve) => {
        let settled = false;
        const finish = (decision: AgentApprovalDecision) => {
          if (settled) return;
          settled = true;
          this.#pendingById.delete(approvalId);
          params.signal.removeEventListener("abort", onAbort);
          if (decision === "allow_turn") {
            allowAllForTurn = true;
          }
          this.eventBus.publish({
            type: "conversation.approval",
            projectId: params.projectId,
            conversationId: params.conversationId,
            action: "resolved",
            approval,
            decision,
            timestamp: Date.now(),
          });
          resolve(decision);
        };

        const onAbort = () => {
          finish("deny");
        };

        params.signal.addEventListener("abort", onAbort, { once: true });
        this.#pendingById.set(approvalId, {
          approval,
          resolve: finish,
          cleanup: () => params.signal.removeEventListener("abort", onAbort),
        });

        this.eventBus.publish({
          type: "conversation.approval",
          projectId: params.projectId,
          conversationId: params.conversationId,
          action: "requested",
          approval,
          timestamp: Date.now(),
        });
      });
    };
  }

  /** 列出指定会话当前挂起等待人工确认的操作列表 */
  listPending(conversationId: string): readonly PendingAgentApproval[] {
    const items: PendingAgentApproval[] = [];
    for (const entry of this.#pendingById.values()) {
      if (entry.approval.conversationId === conversationId) {
        items.push(entry.approval);
      }
    }
    return items.sort((a, b) => a.createdAt - b.createdAt);
  }

  /** 响应指定审批请求（严格校验 projectId 与 conversationId 归属，防止跨会话越权审批） */
  resolveApproval(params: {
    readonly projectId: string;
    readonly conversationId: string;
    readonly approvalId: string;
    readonly decision: AgentApprovalDecision;
  }): PendingAgentApproval {
    const entry = this.#pendingById.get(params.approvalId);
    if (
      !entry ||
      entry.approval.projectId !== params.projectId ||
      entry.approval.conversationId !== params.conversationId
    ) {
      throw new Error("未找到对应的待审查请求，可能已处理或已过期");
    }
    entry.resolve(params.decision);
    return entry.approval;
  }

  /** 回合结束兜底回收：拒绝并清理该会话仍残留的所有未决审批，避免孤儿 Promise 泄露 */
  clearConversationPending(conversationId: string): void {
    for (const entry of [...this.#pendingById.values()]) {
      if (entry.approval.conversationId === conversationId) {
        entry.resolve("deny");
      }
    }
  }
}

/** 按工具名称将操作归类为前端易读的审批类型（命令 / 文件变更 / 工具调用） */
export function classifyApprovalKindByToolName(toolName: string): AgentApprovalKind {
  const normalized = toolName.toLowerCase().replace(/^mcp__[a-z0-9_-]+__/u, "");
  if (/(^|_)(bash|shell|powershell|terminal|exec|run_command|command)($|_)/u.test(normalized)) {
    return "command";
  }
  if (
    /(^|_)(write|edit|multiedit|apply_patch|patch|create_file|delete_file|notebookedit)($|_)/u.test(
      normalized,
    )
  ) {
    return "file_change";
  }
  return "tool";
}

/** 提取适合审批卡片展示的工具参数摘要 */
export function formatApprovalDetailFromArgs(toolName: string, args: unknown): string {
  if (typeof args === "string") {
    return args.slice(0, 600);
  }
  if (args && typeof args === "object" && !Array.isArray(args)) {
    const rec = args as Record<string, unknown>;
    if (typeof rec.command === "string" && rec.command.trim()) {
      return rec.command.trim().slice(0, 600);
    }
    if (typeof rec.file_path === "string" && rec.file_path.trim()) {
      return rec.file_path.trim().slice(0, 400);
    }
    if (typeof rec.path === "string" && rec.path.trim()) {
      return rec.path.trim().slice(0, 400);
    }
    if (typeof rec.scenePath === "string" && rec.scenePath.trim()) {
      return rec.scenePath.trim().slice(0, 400);
    }
    try {
      const json = JSON.stringify(rec, null, 2);
      return json.length > 600 ? `${json.slice(0, 600)}…` : json;
    } catch {
      return toolName;
    }
  }
  return toolName;
}
