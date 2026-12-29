// 立项视图：左侧立项文档（云端设计文档树 + Markdown 阅读 + 双端冲突治理），右侧策划 Agent 对话（支持云项目历史水合、多策划线程切换与网页端活跃运行无缝接力）
// 运行中每 3 秒经本机守护进程轮询云端事件；点击「基于此策划开发游戏」时才将立项文档作为 document 卡片挂载上主画布
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ClipboardList,
  ExternalLink,
  FileText,
  Gamepad2,
  Globe,
  Loader2,
  MessageSquare,
  RefreshCw,
  Square,
  X,
} from "lucide-react";
import {
  GAME_DESIGNER_ERROR_CODES,
  type GameDesignerDocContent,
  type GameDesignerMessage,
  type GameDesignerState,
} from "../../shared/game-designer-contract.js";
import {
  resolveProjectCloudId,
  type ProjectEngineKind,
  type ProjectState,
} from "../../shared/contracts.js";
import { studioApi } from "../api.js";
import { useStudioPreferences } from "../i18n.js";
import { ChatMarkdown } from "./ChatMarkdown.js";

/** 轮询云端运行事件的间隔（与网页端一致） */
const POLL_INTERVAL_MS = 3_000;

interface GameDesignerViewProps {
  readonly project: ProjectState;
  /** 返回项目工作台（嵌入标签页时可省略） */
  readonly onClose?: () => void;
  /** 是否嵌入在右侧工作台标签页中（自动启用紧凑容器响应布局并隐藏多余返回按钮） */
  readonly embeddedInTab?: boolean;
  /** 点击某篇已落盘立项文档的「在标签页编辑」按钮时通知工作台打开 Markdown 编辑标签页 */
  readonly onOpenDocInTab?: (relativePath: string, title?: string) => void;
  /** 打开设置中心（用于连接云账号） */
  readonly onOpenSettings: () => void;
  /** 用户点击「基于此策划开发 Godot / Web 游戏」完成挂载立项文档并切换引擎后的回调 */
  readonly onStartedGameDev?: (result: {
    readonly project: ProjectState;
    readonly engineKind: ProjectEngineKind;
  }) => void;
}

type AskMessage = Extract<GameDesignerMessage, { role: "ask" }>;

export function GameDesignerView(props: GameDesignerViewProps): React.ReactElement {
  const {
    project,
    onClose,
    embeddedInTab = false,
    onOpenDocInTab,
    onOpenSettings,
    onStartedGameDev,
  } = props;
  const { dict, locale } = useStudioPreferences();
  const t = dict.gameDesigner;
  const boundCloudId = resolveProjectCloudId(project);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const [compactLayout, setCompactLayout] = useState(embeddedInTab);
  const [narrowPane, setNarrowPane] = useState<"chat" | "docs">("chat");

  // 按容器实际宽度自适应：宽屏左右并排展示文档与策划对话，窄栏切换为对话/文档分段页签防止挤压
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const updateWidth = (w: number) => {
      if (w > 0) setCompactLayout(w < 840);
    };
    updateWidth(el.getBoundingClientRect().width);
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) updateWidth(rect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const [state, setState] = useState<GameDesignerState | null>(null);
  const [hydrating, setHydrating] = useState(false);
  const [resolvingConflictPath, setResolvingConflictPath] = useState<string | null>(null);
  const [startingEngine, setStartingEngine] = useState<ProjectEngineKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [selectedDocPath, setSelectedDocPath] = useState<string | null>(null);
  const [doc, setDoc] = useState<GameDesignerDocContent | null>(null);
  const [docLoading, setDocLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  // 每道选择题的已选项与补充说明（按本地 ask 条目 id 记录）
  const [askSelections, setAskSelections] = useState<Record<string, readonly string[]>>({});
  const [askFreeText, setAskFreeText] = useState<Record<string, string>>({});
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // 把守护进程返回的稳定错误码映射为双语文案
  const describeError = useCallback(
    (err: unknown): string => {
      const message = err instanceof Error ? err.message : String(err);
      switch (message) {
        case GAME_DESIGNER_ERROR_CODES.cloudNotConnected:
          return t.errorCloudNotConnected;
        case GAME_DESIGNER_ERROR_CODES.creditsExhausted:
          return t.errorCreditsExhausted;
        case GAME_DESIGNER_ERROR_CODES.alreadyRunning:
          return t.errorAlreadyRunning;
        case GAME_DESIGNER_ERROR_CODES.askExpired:
          return t.errorAskExpired;
        default:
          return message || t.errorGeneric;
      }
    },
    [t],
  );

  // 切换项目时重新加载状态；若该项目已关联云项目，自动执行零云画布副作用水合以恢复网页端策划对话并接力 active-run
  useEffect(() => {
    let cancelled = false;
    setState(null);
    setDoc(null);
    setSelectedDocPath(null);
    setError(null);
    void (async () => {
      try {
        const localSnap = await studioApi.getGameDesignerState(project.id);
        if (cancelled) return;
        setState(localSnap);
        if (boundCloudId && (!localSnap.bound || localSnap.messages.length === 0 || !localSnap.threads)) {
          setHydrating(true);
          try {
            const hydrated = await studioApi.hydrateGameDesigner(project.id, {
              cloudProjectId: boundCloudId,
            });
            if (!cancelled) setState(hydrated);
          } catch {
            // 未登录云账号或离线时静默保留本地立项快照
          } finally {
            if (!cancelled) setHydrating(false);
          }
        }
      } catch (err) {
        if (!cancelled) setError(describeError(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [boundCloudId, project.id, describeError]);

  // 运行中定时轮询；结束一轮后刷新当前文档
  const running = state?.running ?? false;
  useEffect(() => {
    if (!running) return undefined;
    let stopped = false;
    const timer = window.setInterval(() => {
      void studioApi
        .pollGameDesigner(project.id)
        .then((res) => {
          if (!stopped) setState(res);
        })
        .catch((err: unknown) => {
          if (!stopped) setError(describeError(err));
        });
    }, POLL_INTERVAL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [running, project.id, describeError]);

  // 文档树变化时：未选中则默认打开第一篇有内容的设计文档；已选中则在修订号变化后重新读取
  const docs = state?.docs ?? [];
  const selectedSummary = docs.find((d) => d.path === selectedDocPath) ?? null;
  useEffect(() => {
    if (selectedDocPath || docs.length === 0) return;
    const first = docs.find((d) => d.lineCount > 0) ?? docs[0];
    if (first) setSelectedDocPath(first.path);
  }, [docs, selectedDocPath]);

  const loadSelectedDoc = useCallback(
    async (docPath: string) => {
      setDocLoading(true);
      try {
        const res = await studioApi.readGameDesignerDoc(project.id, docPath);
        setDoc(res);
      } catch (err) {
        setError(describeError(err));
      } finally {
        setDocLoading(false);
      }
    },
    [describeError, project.id],
  );

  const selectedRevision = selectedSummary?.revision;
  useEffect(() => {
    if (!selectedDocPath) return undefined;
    void loadSelectedDoc(selectedDocPath);
    return undefined;
  }, [loadSelectedDoc, selectedDocPath, selectedRevision]);

  // 新消息到达时滚动到底部
  const messageCount = state?.messages.length ?? 0;
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messageCount, running]);

  const language = locale === "en" ? "en" : "zh";

  const handleSwitchThread = async (nextThreadId: string) => {
    if (!nextThreadId || nextThreadId === state?.threadId || hydrating || running) return;
    setHydrating(true);
    setError(null);
    try {
      const hydrated = await studioApi.hydrateGameDesigner(project.id, {
        ...(boundCloudId ? { cloudProjectId: boundCloudId } : {}),
        threadId: nextThreadId,
        forceMessages: true,
      });
      setState(hydrated);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setHydrating(false);
    }
  };

  const handleResolveConflict = async (
    conflictPath: string,
    strategy: "adopt-cloud" | "keep-local",
  ) => {
    if (resolvingConflictPath) return;
    setResolvingConflictPath(conflictPath);
    setError(null);
    try {
      const next = await studioApi.resolveGameDesignerConflict(project.id, {
        path: conflictPath,
        strategy,
      });
      setState(next);
      if (selectedDocPath === conflictPath || selectedSummary?.workspacePath === conflictPath) {
        if (selectedDocPath) {
          await loadSelectedDoc(selectedDocPath);
        }
      }
    } catch (err) {
      setError(describeError(err));
    } finally {
      setResolvingConflictPath(null);
    }
  };

  const handleStartGameDev = async (engineKind: "godot" | "web") => {
    if (startingEngine || running) return;
    setStartingEngine(engineKind);
    setError(null);
    try {
      const res = await studioApi.startGameDevFromPlanner(project.id, engineKind);
      if (onStartedGameDev) {
        onStartedGameDev({ project: res.project, engineKind });
      } else {
        onClose?.();
      }
    } catch (err) {
      setError(describeError(err));
    } finally {
      setStartingEngine(null);
    }
  };

  const handleSend = async () => {
    const text = input.trim();
    if (!text || submitting || running) return;
    setSubmitting(true);
    setError(null);
    setInput("");
    try {
      setState(
        await studioApi.submitGameDesignerMessage(project.id, {
          kind: "user_message",
          prompt: text,
          language,
        }),
      );
    } catch (err) {
      setInput(text);
      setError(describeError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleAnswer = async (ask: AskMessage) => {
    const selected = askSelections[ask.id] ?? [];
    const freeText = askFreeText[ask.id]?.trim() ?? "";
    if ((selected.length === 0 && !freeText) || submitting || running) return;
    setSubmitting(true);
    setError(null);
    try {
      setState(
        await studioApi.submitGameDesignerMessage(project.id, {
          kind: "ask_user_submission",
          askMessageId: ask.id,
          selectedOptionIds: selected,
          ...(freeText ? { freeText } : {}),
          language,
        }),
      );
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    try {
      setState(await studioApi.cancelGameDesigner(project.id));
    } catch (err) {
      setError(describeError(err));
    }
  };

  const handleSyncDocs = async () => {
    if (syncing) return;
    setSyncing(true);
    setError(null);
    try {
      setState(await studioApi.syncGameDesignerDocs(project.id));
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSyncing(false);
    }
  };

  // 工具调用名称 → 进度文案
  const activityLabel = (tool: string | undefined): string => {
    switch (tool) {
      case "apply_patch":
        return t.activityWriting;
      case "read_design_doc":
      case "list_design_docs":
        return t.activityReading;
      case "web_search":
        return t.activitySearching;
      case "retrieve_game_reports":
      case "analyze_game_reports":
        return t.activityResearching;
      default:
        return t.activityThinking;
    }
  };

  const messages = state?.messages ?? [];
  const threads = state?.threads ?? [];
  const cloudNotConnected = error === t.errorCloudNotConnected;

  return (
    <div
      ref={rootRef}
      className="flex h-full min-w-0 flex-1 flex-col overflow-hidden"
      style={{ backgroundColor: "var(--ui-bg-app)" }}
    >
      {/* 顶栏：标题/窄栏切换 + 多策划线程切换 + 一键启动游戏开发 + 同步文档 */}
      <header
        className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2"
        style={{ borderColor: "var(--ui-border)", backgroundColor: "var(--ui-bg-muted)" }}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-[12.5px]">
          {compactLayout ? (
            <div
              className="inline-flex items-center rounded-md border p-0.5"
              style={{
                backgroundColor: "var(--ui-bg-surface)",
                borderColor: "var(--ui-border-strong)",
              }}
            >
              <button
                type="button"
                onClick={() => setNarrowPane("chat")}
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11.5px] font-medium"
                style={{
                  backgroundColor: narrowPane === "chat" ? "var(--ui-accent)" : "transparent",
                  color: narrowPane === "chat" ? "var(--ui-accent-fg)" : "var(--ui-text-secondary)",
                }}
              >
                <MessageSquare className="h-3 w-3" />
                <span>{t.tabChat}</span>
              </button>
              <button
                type="button"
                onClick={() => setNarrowPane("docs")}
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11.5px] font-medium"
                style={{
                  backgroundColor: narrowPane === "docs" ? "var(--ui-accent)" : "transparent",
                  color: narrowPane === "docs" ? "var(--ui-accent-fg)" : "var(--ui-text-secondary)",
                }}
              >
                <FileText className="h-3 w-3" />
                <span>
                  {t.tabDocs}
                  {docs.length > 0 ? ` (${docs.length})` : ""}
                </span>
              </button>
            </div>
          ) : (
            <>
              <ClipboardList
                className="h-4 w-4 shrink-0"
                strokeWidth={1.6}
                style={{ color: "var(--ui-accent)" }}
              />
              <span className="font-medium">{t.title}</span>
              {!embeddedInTab ? (
                <span className="truncate" style={{ color: "var(--ui-text-muted)" }}>
                  {project.name}
                </span>
              ) : null}
            </>
          )}
          {threads.length > 1 ? (
            <label className="inline-flex items-center gap-1 text-[11.5px]">
              <span style={{ color: "var(--ui-text-muted)" }}>{t.threadLabel}</span>
              <select
                value={state?.threadId ?? ""}
                disabled={hydrating || running}
                onChange={(e) => void handleSwitchThread(e.target.value)}
                className="max-w-[160px] rounded border px-2 py-0.5 text-[11.5px] outline-none"
                style={{
                  backgroundColor: "var(--ui-bg-surface)",
                  borderColor: "var(--ui-border)",
                  color: "var(--ui-text-primary)",
                }}
              >
                {threads.map((th) => (
                  <option key={th.id} value={th.id}>
                    {th.title}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {docs.length > 0 ? (
            <>
              <button
                type="button"
                disabled={Boolean(startingEngine) || running}
                onClick={() => void handleStartGameDev("godot")}
                className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11.5px] font-semibold disabled:opacity-40"
                style={{
                  backgroundColor: "var(--ui-accent)",
                  color: "var(--ui-accent-fg)",
                }}
              >
                {startingEngine === "godot" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Gamepad2 className="h-3.5 w-3.5" />
                )}
                <span>{startingEngine === "godot" ? t.startingDevBtn : t.startGodotDevBtn}</span>
              </button>

              <button
                type="button"
                disabled={Boolean(startingEngine) || running}
                onClick={() => void handleStartGameDev("web")}
                className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11.5px] font-medium hover:bg-[var(--ui-bg-hover)] disabled:opacity-40"
                style={{
                  borderColor: "var(--ui-border-strong)",
                  color: "var(--ui-text-primary)",
                }}
              >
                {startingEngine === "web" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Globe className="h-3.5 w-3.5" />
                )}
                <span>{startingEngine === "web" ? t.startingDevBtn : t.startWebDevBtn}</span>
              </button>
            </>
          ) : null}

          <button
            type="button"
            onClick={() => void handleSyncDocs()}
            disabled={!state?.bound || syncing || running}
            title={t.syncDocsHint}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] hover:bg-[var(--ui-bg-hover)] disabled:opacity-40"
            style={{ color: "var(--ui-text-secondary)" }}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} strokeWidth={1.7} />
            <span>{t.syncDocs}</span>
          </button>
          {!embeddedInTab && onClose ? (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[12px] hover:bg-[var(--ui-bg-hover)]"
              style={{ color: "var(--ui-text-secondary)" }}
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.7} />
              <span>{t.backToWorkbench}</span>
            </button>
          ) : null}
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* 左：立项文档与双端并发编辑冲突治理 */}
        <section
          className={
            compactLayout && narrowPane !== "docs"
              ? "hidden"
              : "flex min-w-0 flex-1 overflow-hidden"
          }
        >
          <nav
            className={`${compactLayout ? "w-[180px]" : "w-[220px]"} shrink-0 overflow-y-auto border-r px-2 py-3`}
            style={{ borderColor: "var(--ui-border)" }}
          >
            <div className="px-2 pb-2 text-[11px] font-medium" style={{ color: "var(--ui-text-muted)" }}>
              {t.docsTitle}
            </div>
            {docs.length === 0 ? (
              <p className="px-2 text-[12px] leading-relaxed" style={{ color: "var(--ui-text-muted)" }}>
                {hydrating ? t.hydratingNotice : t.docsEmpty}
              </p>
            ) : (
              docs.map((d) => {
                const active = d.path === selectedDocPath;
                return (
                  <button
                    key={d.path}
                    type="button"
                    onClick={() => setSelectedDocPath(d.path)}
                    title={d.workspacePath ?? d.path}
                    className="flex w-full items-start gap-1.5 rounded-md px-2 py-1.5 text-left text-[12px] hover:bg-[var(--ui-bg-hover)]"
                    style={{
                      backgroundColor: active ? "var(--ui-bg-elevated)" : undefined,
                      color: d.lineCount > 0 ? "var(--ui-text-primary)" : "var(--ui-text-muted)",
                    }}
                  >
                    <FileText className="mt-px h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
                    <span className="min-w-0">
                      <span className="block truncate">{d.label}</span>
                      {d.phaseLabel ? (
                        <span className="block truncate text-[10px]" style={{ color: "var(--ui-text-muted)" }}>
                          {d.phaseLabel} · {d.role === "analysis" ? t.docRoleAnalysis : t.docRoleDesign}
                        </span>
                      ) : null}
                    </span>
                  </button>
                );
              })
            )}
            {state && state.syncConflicts.length > 0 ? (
              <div
                className="mx-1 mt-3 space-y-2 rounded-md border px-2 py-2 text-[11px] leading-snug"
                style={{ borderColor: "var(--ui-warning)", color: "var(--ui-warning)" }}
              >
                <div>{t.syncConflicts}</div>
                <ul className="space-y-2">
                  {state.syncConflicts.map((p) => {
                    const busy = resolvingConflictPath === p;
                    return (
                      <li key={p} className="space-y-1">
                        <div className="truncate font-mono" title={p}>
                          {p}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            disabled={Boolean(resolvingConflictPath)}
                            onClick={() => void handleResolveConflict(p, "adopt-cloud")}
                            className="rounded border px-1.5 py-0.5 text-[10px] font-medium hover:bg-[var(--ui-bg-hover)] disabled:opacity-40"
                            style={{
                              borderColor: "var(--ui-border-strong)",
                              color: "var(--ui-text-primary)",
                            }}
                          >
                            {busy ? "…" : t.adoptCloudBtn}
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(resolvingConflictPath)}
                            onClick={() => void handleResolveConflict(p, "keep-local")}
                            className="rounded border px-1.5 py-0.5 text-[10px] font-medium hover:bg-[var(--ui-bg-hover)] disabled:opacity-40"
                            style={{
                              borderColor: "var(--ui-border)",
                              color: "var(--ui-text-secondary)",
                            }}
                          >
                            {t.keepLocalBtn}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}
          </nav>
          <article className="min-w-0 flex-1 overflow-y-auto px-6 py-5 text-[14px] leading-[1.7]">
            {doc && selectedDocPath ? (
              <>
                {selectedSummary?.workspacePath ? (
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                      {selectedSummary.workspacePath}
                    </span>
                    {onOpenDocInTab ? (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenDocInTab(selectedSummary.workspacePath!, selectedSummary.label)
                        }
                        className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium hover:bg-[var(--ui-bg-hover)]"
                        style={{
                          borderColor: "var(--ui-border-strong)",
                          color: "var(--ui-text-primary)",
                        }}
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>{t.editInDocTabBtn}</span>
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {doc.content.trim() ? (
                  <ChatMarkdown text={doc.content} />
                ) : (
                  <p style={{ color: "var(--ui-text-muted)" }}>{t.docEmptyContent}</p>
                )}
              </>
            ) : (
              <div
                className="flex h-full flex-col items-center justify-center gap-2 text-center text-[13px]"
                style={{ color: "var(--ui-text-muted)" }}
              >
                <ClipboardList className="h-8 w-8" strokeWidth={1.3} />
                <span>{docLoading || hydrating ? t.docLoading : t.docPlaceholder}</span>
              </div>
            )}
          </article>
        </section>

        {/* 右：策划 Agent 对话 */}
        <section
          className={
            compactLayout
              ? narrowPane === "chat"
                ? "flex min-w-0 flex-1 flex-col overflow-hidden"
                : "hidden"
              : "flex w-[360px] shrink-0 flex-col overflow-hidden border-l"
          }
          style={{ borderColor: "var(--ui-border)" }}
        >
          <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-[13.5px] leading-[1.65]">
            {hydrating && messages.length === 0 ? (
              <div
                className="flex items-center justify-center gap-2 pt-10 text-[12.5px]"
                style={{ color: "var(--ui-text-muted)" }}
              >
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>{t.hydratingNotice}</span>
              </div>
            ) : messages.length === 0 && !running ? (
              <div className="pt-6 text-center">
                <div className="text-[15px] font-semibold">{t.welcomeTitle}</div>
                <p className="mt-2 text-[12.5px]" style={{ color: "var(--ui-text-muted)" }}>
                  {t.welcomeSubtitle}
                </p>
                <div className="mt-5 flex flex-col gap-2">
                  {[t.ideaExample1, t.ideaExample2, t.ideaExample3].map((idea) => (
                    <button
                      key={idea}
                      type="button"
                      onClick={() => setInput(idea)}
                      className="rounded-lg border px-3 py-2 text-left text-[12.5px] hover:bg-[var(--ui-bg-hover)]"
                      style={{ borderColor: "var(--ui-border)", color: "var(--ui-text-secondary)" }}
                    >
                      {idea}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {messages.map((m) => {
              if (m.role === "user") {
                return (
                  <div key={m.id} className="flex justify-end">
                    <div
                      className="max-w-[85%] whitespace-pre-wrap rounded-[14px] px-3.5 py-2"
                      style={{ backgroundColor: "var(--ui-bg-elevated)" }}
                    >
                      {m.text}
                    </div>
                  </div>
                );
              }
              if (m.role === "assistant") {
                return <ChatMarkdown key={m.id} text={m.text} />;
              }
              if (m.role === "ask") {
                const selected = askSelections[m.id] ?? [];
                const canSubmit =
                  !m.answered && !running && !submitting &&
                  (selected.length > 0 || Boolean(askFreeText[m.id]?.trim()));
                return (
                  <div
                    key={m.id}
                    className="rounded-[12px] border p-3"
                    style={{
                      borderColor: m.answered ? "var(--ui-border)" : "var(--ui-accent)",
                      backgroundColor: "var(--ui-bg-surface)",
                      opacity: m.answered ? 0.65 : 1,
                    }}
                  >
                    <ChatMarkdown text={m.prompt} />
                    <div className="mt-2 flex flex-col gap-1.5">
                      {m.options.map((opt) => {
                        const checked = selected.includes(opt.id);
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={m.answered}
                            onClick={() =>
                              setAskSelections((prev) => ({ ...prev, [m.id]: [opt.id] }))
                            }
                            className="rounded-lg border px-3 py-2 text-left text-[12.5px] enabled:hover:bg-[var(--ui-bg-hover)]"
                            style={{
                              borderColor: checked ? "var(--ui-accent)" : "var(--ui-border)",
                              backgroundColor: checked ? "var(--ui-accent-soft)" : undefined,
                            }}
                          >
                            <span className="font-medium">{opt.label}</span>
                            {opt.description ? (
                              <span className="mt-0.5 block text-[11.5px]" style={{ color: "var(--ui-text-muted)" }}>
                                {opt.description}
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                    {!m.answered ? (
                      <div className="mt-2 flex items-center gap-2">
                        {m.allowFreeText ? (
                          <input
                            type="text"
                            value={askFreeText[m.id] ?? ""}
                            onChange={(e) =>
                              setAskFreeText((prev) => ({ ...prev, [m.id]: e.target.value }))
                            }
                            placeholder={t.askFreeTextPlaceholder}
                            className="min-w-0 flex-1 rounded-md border bg-transparent px-2.5 py-1.5 text-[12px] outline-none"
                            style={{ borderColor: "var(--ui-border)" }}
                          />
                        ) : (
                          <span className="flex-1" />
                        )}
                        <button
                          type="button"
                          disabled={!canSubmit}
                          onClick={() => void handleAnswer(m)}
                          className="rounded-md px-3 py-1.5 text-[12px] font-medium disabled:opacity-40"
                          style={{ backgroundColor: "var(--ui-send)", color: "var(--ui-send-fg)" }}
                        >
                          {t.askSubmit}
                        </button>
                      </div>
                    ) : null}
                  </div>
                );
              }
              // 运行状态条目：完成摘要 / 取消 / 失败
              const color =
                m.kind === "error"
                  ? "var(--ui-danger)"
                  : m.kind === "cancelled"
                    ? "var(--ui-text-muted)"
                    : "var(--ui-text-secondary)";
              const label =
                m.kind === "error" ? t.statusError : m.kind === "cancelled" ? t.statusCancelled : t.statusFinish;
              return (
                <div
                  key={m.id}
                  className="rounded-lg border px-3 py-2 text-[12.5px]"
                  style={{ borderColor: "var(--ui-border)", color }}
                >
                  <div className="font-medium">{label}</div>
                  {m.text ? (
                    <div className="mt-1" style={{ color: "var(--ui-text-secondary)" }}>
                      <ChatMarkdown text={m.text} />
                    </div>
                  ) : null}
                </div>
              );
            })}

            {running ? (
              <div className="flex items-center gap-2 text-[12.5px]" style={{ color: "var(--ui-text-muted)" }}>
                <span
                  className="inline-block h-2 w-2 animate-pulse rounded-full"
                  style={{ backgroundColor: "var(--ui-accent)" }}
                />
                <span>{activityLabel(state?.activity)}</span>
              </div>
            ) : null}
          </div>

          <footer className="shrink-0 space-y-2 px-4 pb-4 pt-1">
            {error ? (
              <div
                className="flex items-start justify-between gap-2 rounded-lg border px-3 py-2 text-[12px] leading-relaxed"
                style={{
                  borderColor: "var(--ui-border)",
                  color: "var(--ui-danger)",
                  backgroundColor: "var(--ui-bg-surface)",
                }}
              >
                <span className="flex-1">{error}</span>
                <div className="flex shrink-0 items-center gap-1.5">
                  {cloudNotConnected ? (
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="rounded border px-1.5 py-0.5 font-medium"
                      style={{ borderColor: "var(--ui-border-strong)", color: "var(--ui-text-primary)" }}
                    >
                      {t.openSettings}
                    </button>
                  ) : null}
                  <button type="button" onClick={() => setError(null)} className="opacity-70 hover:opacity-100">
                    ✕
                  </button>
                </div>
              </div>
            ) : null}
            <div
              className="ui-composer rounded-[20px] border p-3"
              style={{
                backgroundColor: "var(--ui-bg-surface)",
                borderColor: "var(--ui-border-strong)",
                boxShadow: "var(--ui-shadow-sm)",
              }}
            >
              <textarea
                rows={3}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                placeholder={t.inputPlaceholder}
                className="ui-composer-input w-full resize-none bg-transparent px-1 text-[14px] leading-[1.6] outline-none"
                style={{ color: "var(--ui-text-primary)" }}
              />
              <div className="mt-1 flex justify-end">
                {running ? (
                  <button
                    type="button"
                    onClick={() => void handleCancel()}
                    title={dict.chat.cancel}
                    className="inline-grid h-8 w-8 place-items-center rounded-full"
                    style={{ backgroundColor: "var(--ui-send)", color: "var(--ui-send-fg)" }}
                  >
                    <Square className="h-3 w-3" fill="currentColor" strokeWidth={1.5} />
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!input.trim() || submitting}
                    onClick={() => void handleSend()}
                    title={dict.chat.send}
                    className="inline-grid h-8 w-8 place-items-center rounded-full disabled:opacity-30"
                    style={{ backgroundColor: "var(--ui-send)", color: "var(--ui-send-fg)" }}
                  >
                    <ArrowUp className="h-4 w-4" strokeWidth={2} />
                  </button>
                )}
              </div>
            </div>
          </footer>
        </section>
      </div>
    </div>
  );
}
