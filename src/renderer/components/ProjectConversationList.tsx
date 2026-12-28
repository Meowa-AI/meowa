// 项目内中栏双轨会话面板：正交切换「研发对话」（本地 BYOS/BYOK Coding Agent）与「云画布记录」（只读镜像云项目 ChatThread 创作记录与结果缩略图）
import React, { useCallback, useEffect, useState } from "react";
import { Check, Cloud, ExternalLink, Loader2, Pencil, Plus, RefreshCw, Trash2, Volume2, X } from "lucide-react";
import type {
  CloudCreativeMessageView,
  CloudCreativeThreadSummary,
} from "../../shared/cloud-v2-contract.js";
import {
  resolveProjectCloudId,
  type ConversationSummary,
  type ProjectState,
} from "../../shared/contracts.js";
import {
  buildCloudMediaProxyUrl,
  buildLocalCasMediaUrl,
  studioApi,
} from "../api.js";
import { useStudioPreferences } from "../i18n.js";

export interface ProjectConversationListProps {
  readonly project?: ProjectState | null;
  readonly cloudConnected?: boolean;
  readonly workspaceRevision?: number;
  readonly conversations: readonly ConversationSummary[];
  readonly activeConversationId: string | null;
  readonly onSelectConversation: (conversation: ConversationSummary) => void;
  readonly onNewConversation: () => void;
  readonly onRenameConversation?: (conversation: ConversationSummary, nextTitle: string) => void;
  readonly onDeleteConversation?: (conversation: ConversationSummary) => void;
  readonly onFocusCanvas?: () => void;
}

export function ProjectConversationList(props: ProjectConversationListProps): React.ReactElement {
  const { dict } = useStudioPreferences();
  const dt = dict.dualTrackChat;
  const boundCloudProjectId = resolveProjectCloudId(props.project);

  const [track, setTrack] = useState<"coding" | "cloud">("coding");
  const [threads, setThreads] = useState<readonly CloudCreativeThreadSummary[]>([]);
  const [selectedThreadId, setSelectedThreadId] = useState<string>("");
  const [messages, setMessages] = useState<readonly CloudCreativeMessageView[]>([]);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [editingConvId, setEditingConvId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");

  // 切换到未绑定云项目的本地工程时自动回到「研发对话」轨
  useEffect(() => {
    if (!boundCloudProjectId && track === "cloud") {
      setTrack("coding");
    }
    setSelectedThreadId("");
    setThreads([]);
    setMessages([]);
  }, [boundCloudProjectId, props.project?.id]);

  const loadCloudRecords = useCallback(
    async (preferThreadId?: string) => {
      if (!props.project || !boundCloudProjectId || !props.cloudConnected) return;
      setCloudLoading(true);
      try {
        const res = await studioApi.listCloudCreativeRecords(props.project.id, {
          ...(preferThreadId ? { threadId: preferThreadId } : {}),
          limit: 50,
        });
        setThreads(res.threads);
        if (res.activeThreadId) {
          setSelectedThreadId(res.activeThreadId);
        }
        setMessages(res.messages);
      } catch {
        setMessages([]);
      } finally {
        setCloudLoading(false);
      }
    },
    [boundCloudProjectId, props.cloudConnected, props.project],
  );

  useEffect(() => {
    if (track === "cloud" && boundCloudProjectId && props.cloudConnected) {
      void loadCloudRecords(selectedThreadId || undefined);
    }
  }, [
    boundCloudProjectId,
    loadCloudRecords,
    props.cloudConnected,
    props.workspaceRevision,
    selectedThreadId,
    track,
  ]);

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

  const formatRelativeMs = (ms: number): string => {
    if (!Number.isFinite(ms) || ms <= 0) return "";
    return formatRelative(new Date(ms).toISOString());
  };

  return (
    <section
      aria-label={dict.sidebar.conversationsSection}
      className="flex w-[248px] shrink-0 flex-col overflow-hidden border-r"
      style={{ backgroundColor: "var(--ui-bg-app)", borderColor: "var(--ui-border)" }}
    >
      <header className="flex h-11 shrink-0 items-center justify-between gap-1.5 pl-3 pr-2.5">
        {boundCloudProjectId ? (
          <div
            className="flex min-w-0 flex-1 items-center rounded-lg p-[2px] text-[11.5px]"
            style={{ backgroundColor: "var(--ui-bg-elevated)" }}
          >
            <button
              type="button"
              onClick={() => setTrack("coding")}
              className="flex-1 truncate rounded-md px-2 py-1 font-medium transition-colors"
              style={{
                backgroundColor: track === "coding" ? "var(--ui-bg-surface)" : "transparent",
                color: track === "coding" ? "var(--ui-text-primary)" : "var(--ui-text-muted)",
              }}
            >
              {dt.tabCoding}
            </button>
            <button
              type="button"
              onClick={() => setTrack("cloud")}
              className="inline-flex flex-1 items-center justify-center gap-1 truncate rounded-md px-2 py-1 font-medium transition-colors"
              style={{
                backgroundColor: track === "cloud" ? "var(--ui-bg-surface)" : "transparent",
                color: track === "cloud" ? "var(--ui-text-primary)" : "var(--ui-text-muted)",
              }}
            >
              <Cloud className="h-3 w-3 shrink-0" />
              <span className="truncate">{dt.tabCloudRecords}</span>
            </button>
          </div>
        ) : (
          <span className="pl-1 text-[13px] font-semibold" style={{ color: "var(--ui-text-primary)" }}>
            {dict.sidebar.conversationsSection}
          </span>
        )}

        {track === "coding" ? (
          <button
            type="button"
            onClick={props.onNewConversation}
            title={dict.sidebar.newConversation}
            aria-label={dict.sidebar.newConversation}
            className="inline-grid h-7 w-7 shrink-0 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)]"
            style={{ color: "var(--ui-text-muted)" }}
          >
            <Plus className="h-4 w-4" strokeWidth={1.7} />
          </button>
        ) : (
          <button
            type="button"
            disabled={cloudLoading}
            onClick={() => void loadCloudRecords(selectedThreadId || undefined)}
            title={dt.refreshBtn}
            aria-label={dt.refreshBtn}
            className="inline-grid h-7 w-7 shrink-0 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)] disabled:opacity-40"
            style={{ color: "var(--ui-text-muted)" }}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${cloudLoading ? "animate-spin" : ""}`} />
          </button>
        )}
      </header>

      {track === "coding" ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {props.conversations.length === 0 ? (
            <div className="px-2.5 py-1 text-[12px]" style={{ color: "var(--ui-text-muted)" }}>
              {dict.sidebar.noConversations}
            </div>
          ) : (
            <div className="space-y-0.5">
              {props.conversations.map((conv) => {
                const isCurrent = conv.id === props.activeConversationId;
                const isEditing = editingConvId === conv.id;
                if (isEditing) {
                  return (
                    <form
                      key={conv.id}
                      onSubmit={(e) => {
                        e.preventDefault();
                        const next = editingTitle.trim();
                        if (next && next !== conv.title) {
                          props.onRenameConversation?.(conv, next);
                        }
                        setEditingConvId(null);
                      }}
                      className="flex h-8 items-center gap-1 rounded-md px-1.5"
                      style={{ backgroundColor: "var(--ui-bg-hover)" }}
                    >
                      <input
                        type="text"
                        autoFocus
                        value={editingTitle}
                        onChange={(e) => setEditingTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") setEditingConvId(null);
                        }}
                        className="min-w-0 flex-1 rounded border px-1.5 py-0.5 text-[12px] outline-none"
                        style={{
                          backgroundColor: "var(--ui-bg-surface)",
                          borderColor: "var(--ui-border-strong)",
                          color: "var(--ui-text-primary)",
                        }}
                      />
                      <button
                        type="submit"
                        className="inline-grid h-5 w-5 shrink-0 place-items-center rounded hover:bg-[var(--ui-bg-elevated)]"
                        style={{ color: "var(--ui-success)" }}
                      >
                        <Check className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingConvId(null)}
                        className="inline-grid h-5 w-5 shrink-0 place-items-center rounded hover:bg-[var(--ui-bg-elevated)]"
                        style={{ color: "var(--ui-text-muted)" }}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </form>
                  );
                }
                return (
                  <div
                    key={conv.id}
                    className="group flex h-8 w-full items-center gap-1.5 rounded-md px-2 text-[13px] hover:bg-[var(--ui-bg-hover)]"
                    style={{
                      backgroundColor: isCurrent ? "var(--ui-bg-hover)" : undefined,
                      color: isCurrent ? "var(--ui-text-primary)" : "var(--ui-text-secondary)",
                      fontWeight: isCurrent ? 500 : 400,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => props.onSelectConversation(conv)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      {conv.status === "running" ? (
                        <span
                          className="inline-block h-1.5 w-1.5 shrink-0 animate-pulse rounded-full"
                          style={{ backgroundColor: "var(--ui-accent)" }}
                        />
                      ) : null}
                      <span className="flex-1 truncate">{conv.title}</span>
                    </button>
                    <span className="shrink-0 text-[11px] tabular-nums group-hover:hidden" style={{ color: "var(--ui-text-muted)" }}>
                      {formatRelative(conv.updatedAt)}
                    </span>
                    <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                      {props.onRenameConversation ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingConvId(conv.id);
                            setEditingTitle(conv.title);
                          }}
                          title={dict.chat.renameThread}
                          className="inline-grid h-5 w-5 place-items-center rounded hover:bg-[var(--ui-bg-elevated)]"
                          style={{ color: "var(--ui-text-muted)" }}
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                      ) : null}
                      {props.onDeleteConversation ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            props.onDeleteConversation?.(conv);
                          }}
                          title={dict.chat.deleteThread}
                          className="inline-grid h-5 w-5 place-items-center rounded hover:bg-[var(--ui-bg-elevated)]"
                          style={{ color: "var(--ui-danger)" }}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* 只读「云画布记录」视图：分页展示网页端与客户端主画布 V2 生图留痕消息及方形缩略图 */
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {threads.length > 1 ? (
            <div className="px-2.5 pb-1.5">
              <select
                value={selectedThreadId}
                onChange={(e) => setSelectedThreadId(e.target.value)}
                className="w-full rounded-md border px-2 py-1 text-[11.5px] outline-none"
                style={{
                  backgroundColor: "var(--ui-bg-surface)",
                  borderColor: "var(--ui-border)",
                  color: "var(--ui-text-primary)",
                }}
              >
                {threads.map((th) => (
                  <option key={th.id} value={th.id}>
                    {th.title || th.id}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div
            className="mx-2.5 mb-2 rounded-md border px-2 py-1.5 text-[11px] leading-snug"
            style={{
              backgroundColor: "var(--ui-bg-surface)",
              borderColor: "var(--ui-border)",
              color: "var(--ui-text-muted)",
            }}
          >
            {dt.cloudReadOnlyHint}
          </div>

          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2.5 pb-3">
            {!props.cloudConnected ? (
              <div className="py-4 text-center text-[12px]" style={{ color: "var(--ui-text-muted)" }}>
                {dt.cloudNotSignedIn}
              </div>
            ) : cloudLoading && messages.length === 0 ? (
              <div
                className="flex items-center justify-center gap-1.5 py-6 text-[12px]"
                style={{ color: "var(--ui-text-muted)" }}
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>{dt.cloudLoading}</span>
              </div>
            ) : messages.length === 0 ? (
              <div
                className="py-4 text-center text-[12px] leading-relaxed"
                style={{ color: "var(--ui-text-muted)" }}
              >
                {dt.cloudEmptyRecords}
              </div>
            ) : (
              messages.map((msg) => {
                const textParts = msg.parts.filter((p) => p.type === "text" && p.text?.trim());
                const mediaParts = msg.parts.filter(
                  (p) =>
                    p.type === "image" ||
                    p.type === "audio" ||
                    p.type === "video",
                );
                return (
                  <div
                    key={msg.id}
                    className="rounded-lg border p-2.5 text-[12px]"
                    style={{
                      backgroundColor:
                        msg.role === "user" ? "var(--ui-bg-elevated)" : "var(--ui-bg-surface)",
                      borderColor: "var(--ui-border)",
                    }}
                  >
                    <div
                      className="flex items-center justify-between text-[10.5px]"
                      style={{ color: "var(--ui-text-muted)" }}
                    >
                      <span className="font-semibold">
                        {msg.role === "user" ? dt.roleUser : dt.roleModel}
                      </span>
                      <span>{formatRelativeMs(msg.createdAt)}</span>
                    </div>

                    {textParts.map((tp, idx) => (
                      <p
                        key={`${msg.id}_t_${idx}`}
                        className="mt-1 line-clamp-3 whitespace-pre-wrap break-words leading-snug"
                        style={{ color: "var(--ui-text-primary)" }}
                      >
                        {tp.text}
                      </p>
                    ))}

                    {mediaParts.length > 0 ? (
                      <div className="mt-2 grid grid-cols-2 gap-1.5">
                        {mediaParts.map((mp, idx) => {
                          const imgUrl = mp.localCasSha256
                            ? buildLocalCasMediaUrl(mp.localCasSha256)
                            : mp.thumbUrl
                              ? buildCloudMediaProxyUrl(mp.thumbUrl)
                              : mp.mediaUrl
                                ? buildCloudMediaProxyUrl(mp.mediaUrl)
                                : mp.assetId
                                  ? buildCloudMediaProxyUrl(mp.assetId)
                                  : null;

                          if (mp.type === "audio") {
                            return (
                              <button
                                key={`${msg.id}_m_${idx}`}
                                type="button"
                                onClick={() => props.onFocusCanvas?.()}
                                title={dt.jumpToCanvasHint}
                                className="flex aspect-square items-center justify-center rounded-md border hover:opacity-85"
                                style={{
                                  borderColor: "var(--ui-border)",
                                  backgroundColor: "var(--ui-bg-elevated)",
                                  color: "var(--ui-accent)",
                                }}
                              >
                                <Volume2 className="h-5 w-5" />
                              </button>
                            );
                          }

                          return (
                            <button
                              key={`${msg.id}_m_${idx}`}
                              type="button"
                              onClick={() => props.onFocusCanvas?.()}
                              title={dt.jumpToCanvasHint}
                              className="group relative aspect-square overflow-hidden rounded-md border"
                              style={{
                                borderColor: "var(--ui-border)",
                                backgroundColor: "var(--ui-bg-elevated)",
                              }}
                            >
                              {imgUrl ? (
                                <img
                                  src={imgUrl}
                                  alt={dt.roleModel}
                                  loading="lazy"
                                  className="h-full w-full object-cover"
                                  style={
                                    mp.renderingMode === "pixelated"
                                      ? { imageRendering: "pixelated" }
                                      : undefined
                                  }
                                />
                              ) : null}
                              <span
                                className="absolute bottom-1 right-1 inline-grid h-5 w-5 place-items-center rounded bg-black/60 text-white opacity-0 transition-opacity group-hover:opacity-100"
                              >
                                <ExternalLink className="h-3 w-3" />
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </section>
  );
}
