// 对话时间线（Version B）：按「用户消息 → 本轮工作日志 → 助手正文 → 变更卡片 → 元信息」组织每一回合
// 设计参考：连续工具调用合并为一行可展开摘要（运行 N 条命令，读取 N 个文件...），
// 已结束回合的整段工作日志收进「已处理 X 分 Y 秒」折叠头，助手正文始终置于工作日志之后便于阅读。
import React, { useState } from "react";
import {
  AlertCircle,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FilePen,
  FileText,
  Loader2,
  RotateCcw,
  Search,
  SquareTerminal,
  Wrench,
} from "lucide-react";
import type { ThreadItem, TurnCheckpointInfo } from "../../shared/contracts.js";
import { formatAttachmentSize } from "../../shared/prompt-attachments.js";
import { useStudioPreferences } from "../i18n.js";
import { ChatMarkdown } from "./ChatMarkdown.js";
import { VideoDeliverableCard } from "./VideoDeliverableCard.js";

type UserItem = Extract<ThreadItem, { type: "userMessage" }>;
type AssistantItem = Extract<ThreadItem, { type: "assistantMessage" }>;
type ToolItem = Extract<ThreadItem, { type: "toolCall" }>;

/** 工具调用的语义分类（决定摘要措辞与图标） */
type ToolAction = "command" | "read" | "edit" | "search" | "other";

/** 一个回合：可选的用户消息 + 本轮全部助手消息与工具调用（保持原始顺序） */
interface ChatTurn {
  readonly key: string;
  readonly user: UserItem | null;
  readonly assistants: AssistantItem[];
  readonly tools: ToolItem[];
}

/** 按用户消息切分回合；首条用户消息之前的孤立项归入一个无用户回合 */
function groupTurns(items: readonly ThreadItem[]): ChatTurn[] {
  const turns: ChatTurn[] = [];
  let current: ChatTurn | null = null;
  for (const item of items) {
    if (item.type === "userMessage") {
      current = { key: item.id, user: item, assistants: [], tools: [] };
      turns.push(current);
      continue;
    }
    if (!current) {
      current = { key: `orphan-${item.id}`, user: null, assistants: [], tools: [] };
      turns.push(current);
    }
    if (item.type === "assistantMessage") current.assistants.push(item);
    else current.tools.push(item);
  }
  return turns;
}

/** 根据工具名推断语义分类（兼容内置工具、MCP 前缀工具与外部 CLI 工具名） */
function classifyTool(toolName: string): ToolAction {
  const name = toolName.toLowerCase().replace(/^mcp__[a-z0-9_-]+?__/, "");
  if (/(^|_)(bash|shell|powershell|terminal|exec|run_command|command)($|_)/.test(name)) {
    return "command";
  }
  if (/(^|_)(read|view|cat|open|read_file|get_file)($|_)/.test(name)) return "read";
  if (/(^|_)(write|edit|multiedit|apply_patch|patch|create_file|mutate|txn|delete_file)($|_)/.test(name)) {
    return "edit";
  }
  if (/(^|_)(grep|glob|search|find|query|ls|list)($|_)/.test(name)) return "search";
  return "other";
}

function formatTemplate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ""));
}

/** 将毫秒时长格式化为「X 分 Y 秒」/「Y 秒」 */
function formatDuration(
  ms: number,
  dict: ReturnType<typeof useStudioPreferences>["dict"],
): string {
  const totalSec = Math.max(1, Math.round(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return m > 0
    ? formatTemplate(dict.chat.durationMinSec, { m, s })
    : formatTemplate(dict.chat.durationSec, { s });
}

/** 生成一组工具调用的摘要句：最多列出两类主要操作，其余合并为「其他 N 项操作」 */
function summarizeTools(
  tools: readonly ToolItem[],
  dict: ReturnType<typeof useStudioPreferences>["dict"],
): string {
  const counts = new Map<ToolAction, number>();
  for (const t of tools) {
    const action = classifyTool(t.toolName);
    counts.set(action, (counts.get(action) ?? 0) + 1);
  }
  const labelFor = (action: ToolAction, count: number): string => {
    const pick = (one: string, many: string) => (count === 1 ? one : formatTemplate(many, { count }));
    switch (action) {
      case "command":
        return pick(dict.chat.workRanCommandsOne, dict.chat.workRanCommands);
      case "read":
        return pick(dict.chat.workReadFilesOne, dict.chat.workReadFiles);
      case "edit":
        return pick(dict.chat.workEditedFilesOne, dict.chat.workEditedFiles);
      case "search":
        return pick(dict.chat.workSearchedOne, dict.chat.workSearched);
      default:
        return pick(dict.chat.workUsedToolsOne, dict.chat.workUsedTools);
    }
  };
  // 命令与修改优先展示，其次读取 / 搜索，最后泛化工具
  const priority: readonly ToolAction[] = ["command", "edit", "read", "search", "other"];
  const present = priority.filter((a) => (counts.get(a) ?? 0) > 0);
  const shown = present.slice(0, 2);
  const labels = shown.map((a) => labelFor(a, counts.get(a) ?? 0));
  const rest = present.slice(2).reduce((sum, a) => sum + (counts.get(a) ?? 0), 0);
  if (rest > 0) {
    labels.push(
      rest === 1
        ? dict.chat.workOtherActionsOne
        : formatTemplate(dict.chat.workOtherActions, { count: rest }),
    );
  }
  const sentence = labels.join(dict.chat.workJoiner);
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

function toolIcon(action: ToolAction): React.ReactNode {
  const cls = "h-3.5 w-3.5 shrink-0";
  switch (action) {
    case "command":
      return <SquareTerminal className={cls} strokeWidth={1.5} />;
    case "read":
      return <FileText className={cls} strokeWidth={1.5} />;
    case "edit":
      return <FilePen className={cls} strokeWidth={1.5} />;
    case "search":
      return <Search className={cls} strokeWidth={1.5} />;
    default:
      return <Wrench className={cls} strokeWidth={1.5} />;
  }
}

/** 工具组摘要图标：取组内数量最多的一类 */
function dominantAction(tools: readonly ToolItem[]): ToolAction {
  const counts = new Map<ToolAction, number>();
  for (const t of tools) {
    const a = classifyTool(t.toolName);
    counts.set(a, (counts.get(a) ?? 0) + 1);
  }
  let best: ToolAction = "other";
  let bestCount = -1;
  for (const [a, c] of counts) {
    if (c > bestCount) {
      best = a;
      bestCount = c;
    }
  }
  return best;
}

export interface ChatTimelineProps {
  readonly projectId?: string;
  readonly items: readonly ThreadItem[];
  readonly onRequestUndo: (checkpoint: TurnCheckpointInfo) => void;
  /** 点击变更文件清单中的路径时跳转到右侧 Git Diff 审阅视图 */
  readonly onOpenFileDiff?: (relPath: string) => void;
  /** 点击视频审片卡快捷修改按钮时回填对话输入框 */
  readonly onInsertChatPrompt?: (prompt: string) => void;
}

export function ChatTimeline(props: ChatTimelineProps): React.ReactElement {
  const turns = groupTurns(props.items);
  return (
    <>
      {turns.map((turn, index) => (
        <TurnView
          key={turn.key}
          projectId={props.projectId}
          turn={turn}
          isLast={index === turns.length - 1}
          onRequestUndo={props.onRequestUndo}
          onOpenFileDiff={props.onOpenFileDiff}
          onInsertChatPrompt={props.onInsertChatPrompt}
        />
      ))}
    </>
  );
}

/** 从本轮视频工具输出预览中提取持久化任务 ID（vjob_*），自动挂载审片交付卡 */
function extractVideoJobIdsFromTools(tools: readonly ToolItem[]): readonly string[] {
  const ids = new Set<string>();
  for (const t of tools) {
    if (!t.outputPreview) continue;
    const matches = t.outputPreview.match(/\bvjob_[a-z0-9]+_[a-f0-9]{8}\b/gu);
    if (matches) {
      for (const m of matches) ids.add(m);
    }
  }
  return [...ids];
}

function TurnView(props: {
  readonly projectId?: string;
  readonly turn: ChatTurn;
  readonly isLast: boolean;
  readonly onRequestUndo: (checkpoint: TurnCheckpointInfo) => void;
  readonly onOpenFileDiff?: (relPath: string) => void;
  readonly onInsertChatPrompt?: (prompt: string) => void;
}): React.ReactElement {
  const { dict } = useStudioPreferences();
  const { turn } = props;
  const running =
    turn.assistants.some((a) => a.status === "streaming") ||
    turn.tools.some((t) => t.status === "running");
  const thinkingTexts = turn.assistants.map((a) => a.thinking).filter((t): t is string => !!t);
  const hasWork = turn.tools.length > 0 || thinkingTexts.length > 0;

  // 已结束回合默认折叠工作日志；进行中回合始终展开以便观察实时进度
  const [workOpen, setWorkOpen] = useState(false);

  // 回合耗时：用户消息时间 -> 最后一条助手消息完成时间（旧记录无 completedAt 时退回最后一项时间戳）
  const startTs = turn.user?.timestamp ?? turn.assistants[0]?.timestamp ?? 0;
  const endTs = Math.max(
    0,
    ...turn.assistants.map((a) => a.completedAt ?? a.timestamp),
    ...turn.tools.map((t) => t.timestamp),
  );

  const lastAssistant = turn.assistants.at(-1);
  const checkpoint = [...turn.assistants].reverse().find((a) => a.checkpoint)?.checkpoint;
  const videoJobIds = extractVideoJobIdsFromTools(turn.tools);

  return (
    <div className="group/turn space-y-3">
      {turn.user ? (
        <div className="flex justify-end">
          <div
            className="max-w-[88%] whitespace-pre-wrap rounded-xl px-3.5 py-2.5 text-[14px] leading-[1.6]"
            style={{ backgroundColor: "var(--ui-bg-elevated)", color: "var(--ui-text-primary)" }}
          >
            {turn.user.mode === "plan" ? (
              <div className="mb-1 text-[11px] font-medium" style={{ color: "var(--ui-accent)" }}>
                [{dict.chat.modePlan}]
              </div>
            ) : null}
            {turn.user.attachments && turn.user.attachments.length > 0 ? (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {turn.user.attachments.map((att) =>
                  att.kind === "image" && att.previewDataUrl ? (
                    <img
                      key={att.id}
                      src={att.previewDataUrl}
                      alt={att.name}
                      title={att.name}
                      className="max-h-32 max-w-[180px] rounded-lg border object-cover"
                      style={{ borderColor: "var(--ui-border)" }}
                    />
                  ) : (
                    <span
                      key={att.id}
                      title={att.name}
                      className="inline-flex max-w-[220px] items-center gap-1.5 rounded-lg border px-2 py-1 text-[12px]"
                      style={{
                        backgroundColor: "var(--ui-bg-surface)",
                        borderColor: "var(--ui-border)",
                        color: "var(--ui-text-secondary)",
                      }}
                    >
                      <FileText className="h-3.5 w-3.5 shrink-0 opacity-75" strokeWidth={1.5} />
                      <span className="truncate">{att.name}</span>
                      {att.sizeBytes !== undefined ? (
                        <span
                          className="shrink-0 text-[10.5px] tabular-nums"
                          style={{ color: "var(--ui-text-muted)" }}
                        >
                          {formatAttachmentSize(att.sizeBytes)}
                        </span>
                      ) : null}
                    </span>
                  ),
                )}
              </div>
            ) : null}
            {turn.user.text}
          </div>
        </div>
      ) : null}

      {/* 工作日志：已结束回合收进「已处理 X」折叠头 */}
      {hasWork ? (
        running ? (
          <WorkLog tools={turn.tools} thinking={thinkingTexts} live />
        ) : (
          <div>
            <button
              type="button"
              onClick={() => setWorkOpen((v) => !v)}
              className="flex items-center gap-1 text-[13px] hover:opacity-80"
              style={{ color: "var(--ui-text-muted)" }}
            >
              <span>
                {formatTemplate(dict.chat.workedFor, {
                  duration: formatDuration(endTs - startTs, dict),
                })}
              </span>
              <ChevronDown
                className="h-3.5 w-3.5"
                strokeWidth={1.5}
                style={{
                  transform: workOpen ? "rotate(180deg)" : "none",
                  transition: "transform 140ms var(--ui-ease)",
                }}
              />
            </button>
            {workOpen ? (
              <div className="mt-2 border-t pt-2" style={{ borderColor: "var(--ui-border)" }}>
                <WorkLog tools={turn.tools} thinking={thinkingTexts} live={false} />
              </div>
            ) : null}
          </div>
        )
      ) : null}

      {/* 助手正文、状态与错误 */}
      {turn.assistants.map((a) => (
        <div
          key={a.id}
          className="space-y-2 text-[14px] leading-[1.65]"
          style={{ color: "var(--ui-text-primary)" }}
        >
          {a.text ? <ChatMarkdown text={a.text} /> : null}
          {a.status === "cancelled" && !a.errorMessage ? (
            <div className="text-[12px]" style={{ color: "var(--ui-text-muted)" }}>
              {dict.chat.cancelledLabel}
            </div>
          ) : null}
          {a.errorMessage ? (
            <div
              className="rounded-lg border px-3 py-2 text-[12px]"
              style={{
                backgroundColor: "var(--ui-bg-surface)",
                borderColor: "var(--ui-border)",
                color: "var(--ui-danger)",
              }}
            >
              {a.errorMessage}
            </div>
          ) : null}
        </div>
      ))}

      {/* 视频剪辑 Agent 交付审片卡（支持双语播放、四态质检、审校图与一键回写画布） */}
      {props.projectId && videoJobIds.length > 0 ? (
        <div className="space-y-2.5">
          {videoJobIds.map((jobId) => (
            <VideoDeliverableCard
              key={jobId}
              projectId={props.projectId!}
              jobId={jobId}
              onInsertChatPrompt={props.onInsertChatPrompt}
            />
          ))}
        </div>
      ) : null}

      {/* 进行中状态行：即使已有部分引导文字，只要仍在流式或执行工具就始终展示当前活动阶段，避免假死错觉 */}
      {running ? (
        <div
          className="flex animate-pulse items-center gap-2 text-[13px]"
          style={{ color: "var(--ui-text-secondary)" }}
        >
          <span
            className="inline-block h-2 w-2 rounded-full"
            style={{ backgroundColor: "var(--ui-accent)" }}
          />
          <span>
            {(() => {
              const activeTool = [...turn.tools].reverse().find((t) => t.status === "running");
              if (activeTool) {
                return formatTemplate(dict.chat.runningToolStatus, {
                  tool: activeTool.toolName,
                });
              }
              return dict.chat.runningStatus;
            })()}
          </span>
        </div>
      ) : null}

      {checkpoint && checkpoint.files.length > 0 ? (
        <CheckpointCard
          checkpoint={checkpoint}
          onRequestUndo={props.onRequestUndo}
          onOpenFileDiff={props.onOpenFileDiff}
        />
      ) : null}

      {/* 回答操作行：复制 + 时间；最新回合常显，历史回合悬停显示（对齐参考产品） */}
      {!running && lastAssistant && lastAssistant.text ? (
        <AnswerActions
          text={turn.assistants.map((a) => a.text).filter(Boolean).join("\n\n")}
          timestamp={lastAssistant.completedAt ?? endTs}
          alwaysVisible={props.isLast}
        />
      ) : null}
    </div>
  );
}

/** 工作日志：推理过程 + 连续工具调用摘要组 */
function WorkLog(props: {
  readonly tools: readonly ToolItem[];
  readonly thinking: readonly string[];
  readonly live: boolean;
}): React.ReactElement {
  const { dict } = useStudioPreferences();
  return (
    <div className="space-y-0.5">
      {props.thinking.length > 0 ? (
        <ExpandableRow
          icon={<Brain className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />}
          label={dict.chat.thinkingLabel}
        >
          <div
            className="whitespace-pre-wrap py-1 pl-6 text-[12px] leading-relaxed"
            style={{ color: "var(--ui-text-muted)" }}
          >
            {props.thinking.join("\n\n")}
          </div>
        </ExpandableRow>
      ) : null}
      {props.tools.length > 0 ? (
        <ExpandableRow
          defaultOpen={props.live}
          icon={
            props.live && props.tools.some((t) => t.status === "running") ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" strokeWidth={1.5} />
            ) : (
              toolIcon(dominantAction(props.tools))
            )
          }
          label={summarizeTools(props.tools, dict)}
          failed={props.tools.some((t) => t.status === "error")}
        >
          <div className="space-y-1 py-1 pl-6">
            {props.tools.map((t) => (
              <ToolRow key={t.id} tool={t} />
            ))}
          </div>
        </ExpandableRow>
      ) : null}
    </div>
  );
}

/** 单行可展开条目：图标 + 摘要 + 右侧箭头 */
function ExpandableRow(props: {
  readonly icon: React.ReactNode;
  readonly label: string;
  readonly failed?: boolean;
  readonly defaultOpen?: boolean;
  readonly children: React.ReactNode;
}): React.ReactElement {
  const [open, setOpen] = useState(Boolean(props.defaultOpen));
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="group flex w-full items-center gap-2 rounded-md py-1 text-left text-[13px]"
        style={{ color: "var(--ui-text-secondary)" }}
      >
        <span style={{ color: "var(--ui-text-muted)" }}>{props.icon}</span>
        <span className="min-w-0 flex-1 truncate group-hover:text-[var(--ui-text-primary)]">
          {props.label}
        </span>
        {props.failed ? (
          <AlertCircle
            className="h-3.5 w-3.5 shrink-0"
            strokeWidth={1.5}
            style={{ color: "var(--ui-danger)" }}
          />
        ) : null}
        <ChevronRight
          className="h-3.5 w-3.5 shrink-0 opacity-0 group-hover:opacity-100"
          strokeWidth={1.5}
          style={{
            color: "var(--ui-text-muted)",
            opacity: open ? 1 : undefined,
            transform: open ? "rotate(90deg)" : "none",
            transition: "transform 140ms var(--ui-ease)",
          }}
        />
      </button>
      {open ? props.children : null}
    </div>
  );
}

/** 渲染工具输出与简易 unified diff 高亮（+/- 行自动着色） */
function ToolOutputViewer(props: { readonly output: string }): React.ReactElement {
  const lines = props.output.split(/\r?\n/u);
  const looksLikeDiff = lines.some(
    (l) => l.startsWith("@@ ") || l.startsWith("+++ ") || l.startsWith("--- "),
  );
  return (
    <pre
      className="mt-1 max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-md border p-2 font-mono text-[11px] leading-relaxed"
      style={{
        backgroundColor: "var(--ui-bg-surface)",
        borderColor: "var(--ui-border)",
        color: "var(--ui-text-secondary)",
      }}
    >
      {looksLikeDiff
        ? lines.map((line, idx) => {
            const color =
              line.startsWith("+") && !line.startsWith("+++")
                ? "var(--ui-success)"
                : line.startsWith("-") && !line.startsWith("---")
                  ? "var(--ui-danger)"
                  : line.startsWith("@@")
                    ? "var(--ui-accent)"
                    : undefined;
            return (
              <span key={idx} style={color ? { color } : undefined}>
                {line}
                {idx < lines.length - 1 ? "\n" : ""}
              </span>
            );
          })
        : props.output}
    </pre>
  );
}

/** 展开后的单条工具调用明细：工具名胶囊 + 参数摘要 + 可展开实时输出/Diff，失败标红、运行中转圈 */
function ToolRow(props: { readonly tool: ToolItem }): React.ReactElement {
  const { dict } = useStudioPreferences();
  const { tool } = props;
  const hasOutput = Boolean(tool.outputPreview && tool.outputPreview.trim());
  const [expanded, setExpanded] = useState(
    tool.status === "running" || tool.status === "error",
  );
  return (
    <div className="min-w-0">
      <button
        type="button"
        disabled={!hasOutput}
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full min-w-0 items-center gap-2 py-0.5 text-left text-[12px] disabled:cursor-default"
        style={{ color: "var(--ui-text-muted)" }}
        title={tool.inputSummary}
      >
        {tool.status === "running" ? (
          <Loader2 className="h-3 w-3 shrink-0 animate-spin" strokeWidth={1.5} />
        ) : (
          <span style={{ color: "var(--ui-text-muted)" }}>{toolIcon(classifyTool(tool.toolName))}</span>
        )}
        <code
          className="shrink-0 rounded px-1.5 py-px font-mono text-[11px]"
          style={{ backgroundColor: "var(--ui-bg-elevated)", color: "var(--ui-text-secondary)" }}
        >
          {tool.toolName}
        </code>
        <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{tool.inputSummary}</span>
        {tool.status === "error" ? (
          <span className="shrink-0" style={{ color: "var(--ui-danger)" }}>
            {dict.chat.workToolFailed}
          </span>
        ) : null}
        {hasOutput ? (
          <ChevronRight
            className="h-3 w-3 shrink-0"
            strokeWidth={1.5}
            style={{
              transform: expanded ? "rotate(90deg)" : "none",
              transition: "transform 140ms var(--ui-ease)",
            }}
          />
        ) : null}
      </button>
      {hasOutput && expanded ? <ToolOutputViewer output={tool.outputPreview!} /> : null}
    </div>
  );
}

/** 本轮变更文件：与工作日志同级的低调行（修改 N 个文件 +a −d），可展开文件清单，右侧「撤回」文字按钮 */
function CheckpointCard(props: {
  readonly checkpoint: TurnCheckpointInfo;
  readonly onRequestUndo: (checkpoint: TurnCheckpointInfo) => void;
  readonly onOpenFileDiff?: (relPath: string) => void;
}): React.ReactElement {
  const { dict } = useStudioPreferences();
  const { checkpoint } = props;
  const [open, setOpen] = useState(false);
  const additions = checkpoint.files.reduce((n, f) => n + f.additions, 0);
  const deletions = checkpoint.files.reduce((n, f) => n + f.deletions, 0);
  const count = checkpoint.files.length;
  const label =
    count === 1
      ? dict.chat.workEditedFilesOne
      : formatTemplate(dict.chat.workEditedFiles, { count });
  return (
    <div>
      <div className="group flex items-center gap-2 py-1 text-[13px]">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
          style={{ color: "var(--ui-text-secondary)" }}
        >
          <FilePen
            className="h-3.5 w-3.5 shrink-0"
            strokeWidth={1.5}
            style={{ color: "var(--ui-text-muted)" }}
          />
          <span className="truncate group-hover:text-[var(--ui-text-primary)]">
            {label.charAt(0).toUpperCase() + label.slice(1)}
          </span>
          <span className="shrink-0 font-mono text-[12px]" style={{ color: "var(--ui-success)" }}>
            +{additions}
          </span>
          <span className="shrink-0 font-mono text-[12px]" style={{ color: "var(--ui-danger)" }}>
            −{deletions}
          </span>
          <ChevronRight
            className="h-3.5 w-3.5 shrink-0 opacity-0 group-hover:opacity-100"
            strokeWidth={1.5}
            style={{
              color: "var(--ui-text-muted)",
              opacity: open ? 1 : undefined,
              transform: open ? "rotate(90deg)" : "none",
              transition: "transform 140ms var(--ui-ease)",
            }}
          />
        </button>
        {checkpoint.undone ? (
          <span className="shrink-0 text-[12px]" style={{ color: "var(--ui-text-muted)" }}>
            {dict.chat.undoneLabel}
          </span>
        ) : (
          <button
            type="button"
            onClick={() => props.onRequestUndo(checkpoint)}
            className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[12px] hover:bg-[var(--ui-bg-elevated)]"
            style={{ color: "var(--ui-text-muted)" }}
          >
            <RotateCcw className="h-3 w-3" strokeWidth={1.5} />
            <span>{dict.chat.undoButton}</span>
          </button>
        )}
      </div>
      {open ? (
        <div className="space-y-0.5 py-1 pl-6">
          {checkpoint.files.map((f) => (
            <button
              key={f.path}
              type="button"
              onClick={() => props.onOpenFileDiff?.(f.path)}
              className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-left font-mono text-[11px] hover:bg-[var(--ui-bg-elevated)]"
              style={{ color: "var(--ui-text-muted)" }}
            >
              <span
                className="min-w-0 flex-1 truncate hover:underline"
                style={{ color: props.onOpenFileDiff ? "var(--ui-text-secondary)" : undefined }}
                title={f.path}
              >
                {f.path}
              </span>
              <span style={{ color: "var(--ui-success)" }}>+{f.additions}</span>
              <span style={{ color: "var(--ui-danger)" }}>−{f.deletions}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** 将时间戳格式化为参考产品式的日内时间：今天 HH:mm / 昨天 HH:mm / 日期 HH:mm */
function formatAnswerTime(
  ts: number,
  dict: ReturnType<typeof useStudioPreferences>["dict"],
  locale: string,
): string {
  const date = new Date(ts);
  const time = date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false });
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const dayMs = 86_400_000;
  if (ts >= startOfToday.getTime()) return time;
  if (ts >= startOfToday.getTime() - dayMs) return formatTemplate(dict.chat.timeYesterday, { time });
  return `${date.toLocaleDateString(locale, { month: "short", day: "numeric" })} ${time}`;
}

/** 回答下方操作行：复制正文 + 时间 */
function AnswerActions(props: {
  readonly text: string;
  readonly timestamp: number;
  readonly alwaysVisible: boolean;
}): React.ReactElement {
  const { dict, locale } = useStudioPreferences();
  const [copied, setCopied] = useState(false);
  return (
    <div
      className={`flex items-center gap-2 text-[12px] tabular-nums transition-opacity ${
        props.alwaysVisible ? "opacity-100" : "opacity-0 group-hover/turn:opacity-100"
      }`}
      style={{ color: "var(--ui-text-muted)" }}
    >
      <button
        type="button"
        title={copied ? dict.chat.copied : dict.chat.copyResponse}
        onClick={() => {
          void navigator.clipboard.writeText(props.text).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          });
        }}
        className="inline-grid h-6 w-6 place-items-center rounded-md hover:bg-[var(--ui-bg-elevated)]"
      >
        {copied ? (
          <Check className="h-3.5 w-3.5" strokeWidth={1.5} />
        ) : (
          <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
        )}
      </button>
      <span>{formatAnswerTime(props.timestamp, dict, locale)}</span>
    </div>
  );
}
