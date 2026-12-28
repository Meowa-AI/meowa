// 「请求审查」模式实时审批卡片：在输入框上方展示待确认的命令、文件修改或工具调用，支持允许一次 / 本轮均允许 / 拒绝
import React, { useState } from "react";
import { FilePen, ShieldAlert, SquareTerminal, Wrench } from "lucide-react";
import type {
  AgentApprovalDecision,
  AgentApprovalKind,
  PendingAgentApproval,
} from "../../shared/contracts.js";
import { useStudioPreferences } from "../i18n.js";

export interface ApprovalRequestCardProps {
  readonly approvals: readonly PendingAgentApproval[];
  readonly onDecide: (approvalId: string, decision: AgentApprovalDecision) => Promise<void>;
}

function approvalKindIcon(kind: AgentApprovalKind): React.ReactNode {
  const cls = "h-3.5 w-3.5 shrink-0";
  switch (kind) {
    case "command":
      return <SquareTerminal className={cls} strokeWidth={1.7} />;
    case "file_change":
      return <FilePen className={cls} strokeWidth={1.7} />;
    case "permissions":
      return <ShieldAlert className={cls} strokeWidth={1.7} />;
    default:
      return <Wrench className={cls} strokeWidth={1.7} />;
  }
}

export function ApprovalRequestCard(props: ApprovalRequestCardProps): React.ReactElement | null {
  const { dict } = useStudioPreferences();
  const [submittingId, setSubmittingId] = useState<string | null>(null);

  const current = props.approvals[0];
  if (!current) return null;

  const kindLabel =
    current.kind === "command"
      ? dict.chat.approvalKindCommand
      : current.kind === "file_change"
        ? dict.chat.approvalKindFileChange
        : current.kind === "permissions"
          ? dict.chat.approvalKindPermissions
          : dict.chat.approvalKindTool;

  const busy = submittingId === current.approvalId;

  const handleDecision = async (decision: AgentApprovalDecision) => {
    if (busy) return;
    setSubmittingId(current.approvalId);
    try {
      await props.onDecide(current.approvalId, decision);
    } finally {
      setSubmittingId((prev) => (prev === current.approvalId ? null : prev));
    }
  };

  return (
    <div
      className="rounded-[14px] border p-3"
      style={{
        backgroundColor: "var(--ui-bg-surface)",
        borderColor: "var(--ui-accent)",
        boxShadow: "var(--ui-shadow-sm)",
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <ShieldAlert
            className="h-4 w-4 shrink-0"
            strokeWidth={1.8}
            style={{ color: "var(--ui-accent)" }}
          />
          <span
            className="truncate text-[12.5px] font-semibold"
            style={{ color: "var(--ui-text-primary)" }}
          >
            {dict.chat.approvalCardTitle}
          </span>
          <span
            className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
            style={{
              backgroundColor: "var(--ui-accent-soft)",
              color: "var(--ui-accent)",
            }}
          >
            {approvalKindIcon(current.kind)}
            <span>{kindLabel}</span>
          </span>
        </div>

        {props.approvals.length > 1 ? (
          <span
            className="shrink-0 text-[11px]"
            style={{ color: "var(--ui-text-muted)" }}
          >
            {dict.chat.approvalQueueHint
              .replace("{current}", "1")
              .replace("{total}", String(props.approvals.length))}
          </span>
        ) : null}
      </div>

      <div className="mt-2 space-y-1.5">
        <div
          className="text-[12.5px] font-medium"
          style={{ color: "var(--ui-text-primary)" }}
        >
          {current.title}
        </div>
        {current.detail ? (
          <pre
            className="max-h-[112px] overflow-auto whitespace-pre-wrap break-all rounded-lg px-2.5 py-1.5 font-mono text-[11.5px] leading-relaxed"
            style={{
              backgroundColor: "var(--ui-bg-elevated)",
              color: "var(--ui-text-secondary)",
            }}
          >
            {current.detail}
          </pre>
        ) : null}
        {current.reason ? (
          <div
            className="text-[11.5px] leading-snug"
            style={{ color: "var(--ui-text-muted)" }}
          >
            {current.reason}
          </div>
        ) : null}
      </div>

      <div className="mt-2.5 flex flex-wrap items-center justify-end gap-1.5">
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleDecision("deny")}
          className="rounded-lg border px-2.5 py-1 text-[12px] font-medium hover:bg-[var(--ui-bg-hover)] disabled:opacity-50"
          style={{
            borderColor: "var(--ui-border-strong)",
            color: "var(--ui-text-secondary)",
          }}
        >
          {dict.chat.approvalDeny}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleDecision("allow_turn")}
          className="rounded-lg px-2.5 py-1 text-[12px] font-medium hover:opacity-90 disabled:opacity-50"
          style={{
            backgroundColor: "var(--ui-bg-elevated)",
            color: "var(--ui-text-primary)",
          }}
        >
          {dict.chat.approvalAllowTurn}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleDecision("allow")}
          className="rounded-lg px-3 py-1 text-[12px] font-medium hover:opacity-90 disabled:opacity-50"
          style={{
            backgroundColor: "var(--ui-accent)",
            color: "var(--ui-accent-fg)",
          }}
        >
          {dict.chat.approvalAllowOnce}
        </button>
      </div>
    </div>
  );
}
