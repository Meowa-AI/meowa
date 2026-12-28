// 纯 JS/TS 内嵌终端抽屉面板：支持多标签、ANSI 彩色渲染、命令历史、Ctrl+C 中断、拖拽调高与外部终端跳转
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Ban,
  ExternalLink,
  Plus,
  RotateCw,
  ShieldAlert,
  Terminal as TerminalIcon,
  Trash2,
  X,
} from "lucide-react";
import { isProjectTrustedToRun, type ProjectState } from "../../shared/contracts.js";
import type { TerminalSessionSummary } from "../../shared/terminal.js";
import { studioApi } from "../api.js";
import { useStudioPreferences } from "../i18n.js";

/** 标准 16 色 ANSI SGR 映射表（兼顾深色终端可读性） */
const ANSI_FG_COLORS: Readonly<Record<number, string>> = {
  30: "#6b7280",
  31: "#f87171",
  32: "#4ade80",
  33: "#facc15",
  34: "#60a5fa",
  35: "#c084fc",
  36: "#22d3ee",
  37: "#e5e7eb",
  90: "#9ca3af",
  91: "#fca5a5",
  92: "#86efac",
  93: "#fde047",
  94: "#93c5fd",
  95: "#d8b4fe",
  96: "#67e8f9",
  97: "#ffffff",
};

interface AnsiSpan {
  readonly text: string;
  readonly color?: string;
  readonly bold?: boolean;
  readonly dim?: boolean;
}

/** 轻量纯 JS ANSI SGR 转色段解析器（自动剥离 OSC 与非颜色控制符，杜绝终端乱码） */
function parseAnsiText(raw: string): readonly AnsiSpan[] {
  // 去除 OSC 标题序列与退格/光标移动等非 SGR 控制符
  // eslint-disable-next-line no-control-regex
  const cleaned = raw.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/gu, "");
  // eslint-disable-next-line no-control-regex
  const tokenRe = /\x1b\[([0-9;?]*)([A-Za-z])/gu;
  const spans: AnsiSpan[] = [];

  let cursor = 0;
  let color: string | undefined;
  let bold = false;
  let dim = false;

  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(cleaned)) !== null) {
    if (match.index > cursor) {
      spans.push({
        text: cleaned.slice(cursor, match.index),
        ...(color ? { color } : {}),
        ...(bold ? { bold } : {}),
        ...(dim ? { dim } : {}),
      });
    }
    cursor = match.index + match[0].length;
    if (match[2] === "m") {
      const codes = (match[1] || "0")
        .split(";")
        .map((c) => Number(c || "0"));
      for (const code of codes) {
        if (code === 0) {
          color = undefined;
          bold = false;
          dim = false;
        } else if (code === 1) {
          bold = true;
        } else if (code === 2) {
          dim = true;
        } else if (code === 22) {
          bold = false;
          dim = false;
        } else if (code === 39) {
          color = undefined;
        } else if (ANSI_FG_COLORS[code]) {
          color = ANSI_FG_COLORS[code];
        }
      }
    }
  }
  if (cursor < cleaned.length) {
    spans.push({
      text: cleaned.slice(cursor),
      ...(color ? { color } : {}),
      ...(bold ? { bold } : {}),
      ...(dim ? { dim } : {}),
    });
  }
  return spans;
}

export interface EmbeddedTerminalPanelProps {
  readonly project: ProjectState;
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly onRequestTrustProject?: () => void;
}

export function EmbeddedTerminalPanel(
  props: EmbeddedTerminalPanelProps,
): React.ReactElement | null {
  const { project, visible, onClose, onRequestTrustProject } = props;
  const { dict } = useStudioPreferences();
  const trusted = isProjectTrustedToRun(project);

  const [height, setHeight] = useState(260);
  const [sessions, setSessions] = useState<readonly TerminalSessionSummary[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [buffersBySession, setBuffersBySession] = useState<Readonly<Record<string, string>>>({});
  const [commandInput, setCommandInput] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyCreating, setBusyCreating] = useState(false);

  const historyRef = useRef<string[]>([]);
  const historyIdxRef = useRef(-1);
  const outputEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const loadOrCreateDefaultSession = useCallback(async () => {
    if (!trusted) return;
    setErrorMsg(null);
    try {
      const listRes = await studioApi.listTerminalSessions(project.id);
      if (listRes.sessions.length > 0) {
        setSessions(listRes.sessions);
        const targetId =
          listRes.sessions.find((s) => s.id === activeSessionId)?.id ?? listRes.sessions[0]!.id;
        setActiveSessionId(targetId);
        const detail = await studioApi.getTerminalSession(project.id, targetId);
        setBuffersBySession((prev) => ({ ...prev, [targetId]: detail.session.buffer }));
        return;
      }
      setBusyCreating(true);
      const created = await studioApi.createTerminalSession(project.id);
      setSessions([created.session]);
      setActiveSessionId(created.session.id);
      setBuffersBySession((prev) => ({
        ...prev,
        [created.session.id]: created.session.buffer,
      }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyCreating(false);
    }
  }, [activeSessionId, project.id, trusted]);

  // 面板首次打开或切换工程时自动加载/创建默认终端
  useEffect(() => {
    if (!visible) return;
    void loadOrCreateDefaultSession();
  }, [visible, project.id, trusted]);

  // 聚焦输入框
  useEffect(() => {
    if (visible && trusted) {
      inputRef.current?.focus();
    }
  }, [visible, activeSessionId, trusted]);

  // 订阅单例 SSE 终端输出与状态事件
  useEffect(() => {
    return studioApi.subscribeEvents((evt) => {
      if (evt.type === "terminal.output" && evt.projectId === project.id) {
        setBuffersBySession((prev) => {
          const nextBuf = `${prev[evt.sessionId] ?? ""}${evt.chunk}`;
          return {
            ...prev,
            [evt.sessionId]: nextBuf.length > 180_000 ? nextBuf.slice(-180_000) : nextBuf,
          };
        });
      } else if (evt.type === "terminal.status" && evt.projectId === project.id) {
        setSessions((prev) =>
          prev.map((s) =>
            s.id === evt.sessionId
              ? { ...s, status: evt.status, exitCode: evt.exitCode }
              : s,
          ),
        );
      }
    });
  }, [project.id]);

  const activeBuffer = activeSessionId ? (buffersBySession[activeSessionId] ?? "") : "";
  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;

  // 输出刷新时自动滚动至底部
  useEffect(() => {
    if (!visible) return;
    outputEndRef.current?.scrollIntoView({ block: "end" });
  }, [activeBuffer, visible]);

  const parsedSpans = useMemo(() => parseAnsiText(activeBuffer), [activeBuffer]);

  const handleSelectSession = async (sessionId: string) => {
    setActiveSessionId(sessionId);
    try {
      const detail = await studioApi.getTerminalSession(project.id, sessionId);
      setBuffersBySession((prev) => ({ ...prev, [sessionId]: detail.session.buffer }));
    } catch {
      // 保留现有缓存
    }
  };

  const handleNewTab = async () => {
    if (!trusted || busyCreating) return;
    setBusyCreating(true);
    setErrorMsg(null);
    try {
      const created = await studioApi.createTerminalSession(project.id);
      setSessions((prev) => [...prev, created.session]);
      setActiveSessionId(created.session.id);
      setBuffersBySession((prev) => ({
        ...prev,
        [created.session.id]: created.session.buffer,
      }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyCreating(false);
    }
  };

  const handleCloseTab = async (sessionId: string) => {
    try {
      await studioApi.closeTerminalSession(project.id, sessionId);
      setSessions((prev) => {
        const remaining = prev.filter((s) => s.id !== sessionId);
        if (activeSessionId === sessionId) {
          setActiveSessionId(remaining[0]?.id ?? null);
        }
        return remaining;
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSubmitCommand = async () => {
    if (!activeSessionId || !trusted) return;
    const cmd = commandInput;
    setCommandInput("");
    if (cmd.trim()) {
      const hist = historyRef.current;
      if (hist[hist.length - 1] !== cmd.trim()) {
        hist.push(cmd.trim());
        if (hist.length > 100) hist.shift();
      }
    }
    historyIdxRef.current = -1;
    setErrorMsg(null);
    try {
      await studioApi.sendTerminalInput(project.id, activeSessionId, { command: cmd });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleInterrupt = async () => {
    if (!activeSessionId || !trusted) return;
    try {
      await studioApi.sendTerminalInput(project.id, activeSessionId, { interrupt: true });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleClear = async () => {
    if (!activeSessionId) return;
    setBuffersBySession((prev) => ({ ...prev, [activeSessionId]: "" }));
    await studioApi.clearTerminalSession(project.id, activeSessionId).catch(() => undefined);
  };

  const handleRestart = async () => {
    if (!activeSessionId || !trusted) return;
    try {
      await studioApi.restartTerminalSession(project.id, activeSessionId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  // 顶部拖拽条调整终端抽屉高度
  const handleResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = height;
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(150, Math.min(540, startH + (startY - ev.clientY)));
      setHeight(next);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  if (!visible) return null;

  return (
    <section
      aria-label={dict.terminal.title}
      className="flex shrink-0 flex-col border-t"
      style={{
        height: `${String(height)}px`,
        borderColor: "var(--ui-border-strong)",
        backgroundColor: "#111318",
        color: "#e5e7eb",
      }}
    >
      {/* 顶部高度拖拽条 */}
      <div
        onMouseDown={handleResizeStart}
        className="h-1 cursor-row-resize hover:bg-[var(--ui-accent)]/40"
      />

      {/* 终端顶栏：标签列表 + 控制操作 */}
      <header
        className="flex h-8 shrink-0 items-center justify-between gap-2 border-b px-2.5 text-[11.5px]"
        style={{ borderColor: "rgba(255,255,255,0.08)", backgroundColor: "#161922" }}
      >
        <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
          <TerminalIcon className="h-3.5 w-3.5 shrink-0 text-cyan-400" strokeWidth={1.7} />
          <span className="mr-1 font-semibold text-gray-200">{dict.terminal.title}</span>

          {sessions.map((s) => {
            const active = s.id === activeSessionId;
            return (
              <div
                key={s.id}
                className="inline-flex items-center gap-1 rounded px-2 py-0.5"
                style={{
                  backgroundColor: active ? "rgba(255,255,255,0.12)" : "transparent",
                  color: active ? "#ffffff" : "#9ca3af",
                }}
              >
                <button
                  type="button"
                  onClick={() => void handleSelectSession(s.id)}
                  className="inline-flex items-center gap-1.5"
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{
                      backgroundColor: s.status === "running" ? "#4ade80" : "#6b7280",
                    }}
                  />
                  <span>{s.title}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCloseTab(s.id)}
                  title={dict.terminal.closeTab}
                  className="rounded p-0.5 opacity-60 hover:bg-white/10 hover:opacity-100"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </div>
            );
          })}

          {trusted ? (
            <button
              type="button"
              disabled={busyCreating}
              onClick={() => void handleNewTab()}
              title={dict.terminal.newTab}
              className="inline-grid h-6 w-6 place-items-center rounded text-gray-400 hover:bg-white/10 hover:text-white disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {activeSession ? (
            <>
              <button
                type="button"
                onClick={() => void handleInterrupt()}
                title={dict.terminal.interruptBtn}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-amber-300 hover:bg-white/10"
              >
                <Ban className="h-3 w-3" />
                <span>^C</span>
              </button>
              <button
                type="button"
                onClick={() => void handleClear()}
                title={dict.terminal.clearBtn}
                className="inline-grid h-6 w-6 place-items-center rounded text-gray-400 hover:bg-white/10 hover:text-white"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void handleRestart()}
                title={dict.terminal.restartBtn}
                className="inline-grid h-6 w-6 place-items-center rounded text-gray-400 hover:bg-white/10 hover:text-white"
              >
                <RotateCw className="h-3.5 w-3.5" />
              </button>
            </>
          ) : null}
          {window.meowaDesktop?.openExternalTerminal ? (
            <button
              type="button"
              onClick={() =>
                void window.meowaDesktop?.openExternalTerminal(project.workspacePath)
              }
              title={dict.workbench.openExternalTerminal}
              className="inline-grid h-6 w-6 place-items-center rounded text-gray-400 hover:bg-white/10 hover:text-white"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            title={dict.terminal.closePanel}
            className="inline-grid h-6 w-6 place-items-center rounded text-gray-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* 未信任外部工程拦截提示 */}
      {!trusted ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-xs text-gray-300">
          <ShieldAlert className="h-6 w-6 text-amber-400" />
          <p className="max-w-md leading-relaxed">{dict.terminal.untrustedHint}</p>
          {onRequestTrustProject ? (
            <button
              type="button"
              onClick={onRequestTrustProject}
              className="rounded-md bg-amber-500 px-3 py-1.5 text-xs font-semibold text-black hover:bg-amber-400"
            >
              {dict.chat.trustProjectBtn}
            </button>
          ) : null}
        </div>
      ) : (
        <>
          {/* 终端输出滚屏区 */}
          <div
            onClick={() => {
              // 仅在未框选复制文本时点击输出区自动聚焦命令输入框
              if (!window.getSelection()?.toString()) {
                inputRef.current?.focus();
              }
            }}
            className="min-h-0 flex-1 overflow-y-auto px-3 py-2 font-mono text-[12px] leading-[1.55]"
          >
            {errorMsg ? (
              <div className="mb-2 rounded border border-red-500/40 bg-red-950/50 px-2.5 py-1 text-red-300">
                {errorMsg}
              </div>
            ) : null}

            {parsedSpans.length === 0 ? (
              <div className="text-gray-500">{dict.terminal.emptyHint}</div>
            ) : (
              <pre className="m-0 whitespace-pre-wrap break-all font-mono">
                {parsedSpans.map((span, idx) => (
                  <span
                    key={idx}
                    style={{
                      ...(span.color ? { color: span.color } : {}),
                      ...(span.bold ? { fontWeight: 600 } : {}),
                      ...(span.dim ? { opacity: 0.65 } : {}),
                    }}
                  >
                    {span.text}
                  </span>
                ))}
              </pre>
            )}
            <div ref={outputEndRef} />
          </div>

          {/* 底部命令行输入栏 */}
          <div
            className="flex h-9 shrink-0 items-center gap-2 border-t px-3 font-mono text-[12px]"
            style={{ borderColor: "rgba(255,255,255,0.08)", backgroundColor: "#161922" }}
          >
            <span className="shrink-0 font-bold text-cyan-400">❯</span>
            <input
              ref={inputRef}
              type="text"
              value={commandInput}
              onChange={(e) => setCommandInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleSubmitCommand();
                } else if (e.key === "c" && (e.ctrlKey || e.metaKey) && !window.getSelection()?.toString()) {
                  e.preventDefault();
                  void handleInterrupt();
                } else if (e.key === "l" && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  void handleClear();
                } else if (e.key === "ArrowUp") {
                  const hist = historyRef.current;
                  if (hist.length === 0) return;
                  e.preventDefault();
                  const nextIdx =
                    historyIdxRef.current < 0
                      ? hist.length - 1
                      : Math.max(0, historyIdxRef.current - 1);
                  historyIdxRef.current = nextIdx;
                  setCommandInput(hist[nextIdx] ?? "");
                } else if (e.key === "ArrowDown") {
                  const hist = historyRef.current;
                  if (historyIdxRef.current < 0) return;
                  e.preventDefault();
                  const nextIdx = historyIdxRef.current + 1;
                  if (nextIdx >= hist.length) {
                    historyIdxRef.current = -1;
                    setCommandInput("");
                  } else {
                    historyIdxRef.current = nextIdx;
                    setCommandInput(hist[nextIdx] ?? "");
                  }
                }
              }}
              placeholder={dict.terminal.inputPlaceholder}
              className="min-w-0 flex-1 bg-transparent text-gray-100 outline-none placeholder:text-gray-500"
            />
          </div>
        </>
      )}
    </section>
  );
}
