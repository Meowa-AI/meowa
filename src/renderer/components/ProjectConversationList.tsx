// 项目内中栏：当前项目的对话列表（位于左侧图标栏与对话详情之间，可整体隐藏）
import React from "react";
import { Plus } from "lucide-react";
import type { ConversationSummary } from "../../shared/contracts.js";
import { useStudioPreferences } from "../i18n.js";

export interface ProjectConversationListProps {
  readonly conversations: readonly ConversationSummary[];
  readonly activeConversationId: string | null;
  readonly onSelectConversation: (conversation: ConversationSummary) => void;
  readonly onNewConversation: () => void;
}

export function ProjectConversationList(props: ProjectConversationListProps): React.ReactElement {
  const { dict } = useStudioPreferences();

  // 将 ISO 时间格式化为列表右侧的紧凑相对时间（如 3时 / 2天）
  const formatRelative = (iso: string): string => {
    const diffMs = Date.now() - new Date(iso).getTime();
    if (!Number.isFinite(diffMs) || diffMs < 60_000) return dict.sidebar.justNow;
    const minutes = Math.floor(diffMs / 60_000);
    if (minutes < 60) return `${minutes}${dict.sidebar.minutesShort}`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}${dict.sidebar.hoursShort}`;
    return `${Math.floor(hours / 24)}${dict.sidebar.daysShort}`;
  };

  return (
    <section
      aria-label={dict.sidebar.conversationsSection}
      className="flex w-[240px] shrink-0 flex-col overflow-hidden border-r"
      style={{ backgroundColor: "var(--ui-bg-app)", borderColor: "var(--ui-border)" }}
    >
      <header className="flex h-11 shrink-0 items-center justify-between pl-4 pr-2.5">
        <span className="text-[13px] font-semibold" style={{ color: "var(--ui-text-primary)" }}>
          {dict.sidebar.conversationsSection}
        </span>
        <button
          type="button"
          onClick={props.onNewConversation}
          title={dict.sidebar.newConversation}
          aria-label={dict.sidebar.newConversation}
          className="inline-grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)]"
          style={{ color: "var(--ui-text-muted)" }}
        >
          <Plus className="h-4 w-4" strokeWidth={1.7} />
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {props.conversations.length === 0 ? (
          <div className="px-2.5 py-1 text-[12px]" style={{ color: "var(--ui-text-muted)" }}>
            {dict.sidebar.noConversations}
          </div>
        ) : (
          <div className="space-y-0.5">
            {props.conversations.map((conv) => {
              const isCurrent = conv.id === props.activeConversationId;
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => props.onSelectConversation(conv)}
                  className="flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[13px] hover:bg-[var(--ui-bg-hover)]"
                  style={{
                    backgroundColor: isCurrent ? "var(--ui-bg-hover)" : undefined,
                    color: isCurrent ? "var(--ui-text-primary)" : "var(--ui-text-secondary)",
                    fontWeight: isCurrent ? 500 : 400,
                  }}
                >
                  {conv.status === "running" ? (
                    <span
                      className="inline-block h-1.5 w-1.5 shrink-0 animate-pulse rounded-full"
                      style={{ backgroundColor: "var(--ui-accent)" }}
                    />
                  ) : null}
                  <span className="flex-1 truncate">{conv.title}</span>
                  <span className="shrink-0 text-[11px] tabular-nums" style={{ color: "var(--ui-text-muted)" }}>
                    {formatRelative(conv.updatedAt)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
