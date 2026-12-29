// 对话输入框辅助浮层组件：
// - @file 工程文件模糊补全菜单
// - /compact /clear /plan /review /full /terminal 斜杠命令菜单

import React from "react";
import { FileText, Sparkles, Terminal as TerminalIcon } from "lucide-react";
import type { WorkspaceFileNode } from "../../shared/contracts.js";
import { useStudioPreferences } from "../i18n.js";

/** 将工作区文件树扁平化为相对路径数组（上限 1500 个文件，供 @file 毫秒级模糊检索） */
export function flattenWorkspaceFiles(
  nodes: readonly WorkspaceFileNode[],
  limit = 1500,
): readonly string[] {
  const out: string[] = [];
  const walk = (list: readonly WorkspaceFileNode[]) => {
    for (const node of list) {
      if (out.length >= limit) return;
      if (node.kind === "file") {
        out.push(node.relativePath);
      } else if (node.children) {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return out;
}

/** 识别输入框末尾正在输入的 @file 引用词 */
export function detectAtMentionQuery(
  input: string,
): { readonly startIndex: number; readonly query: string } | null {
  const match = /(?:^|\s)@([^\s@]{0,120})$/u.exec(input);
  if (!match) return null;
  const full = match[0];
  const atOffset = full.lastIndexOf("@");
  return {
    startIndex: match.index + atOffset,
    query: match[1] ?? "",
  };
}

/** 识别输入框起始处正在输入的斜杠命令（不含参数空格时弹出补全） */
export function detectSlashCommandQuery(input: string): string | null {
  const match = /^\/([a-z-]{0,20})$/iu.exec(input);
  if (!match) return null;
  return (match[1] ?? "").toLowerCase();
}

export interface SlashCommandOption {
  readonly command: "/compact" | "/clear" | "/plan" | "/review" | "/full" | "/terminal";
  readonly description: string;
}

/** 构建当前语言的内置斜杠命令清单 */
export function buildSlashCommands(
  dict: ReturnType<typeof useStudioPreferences>["dict"],
): readonly SlashCommandOption[] {
  return [
    { command: "/compact", description: dict.chat.slashCompactDesc },
    { command: "/clear", description: dict.chat.slashClearDesc },
    { command: "/plan", description: dict.chat.slashPlanDesc },
    { command: "/review", description: dict.chat.slashReviewDesc },
    { command: "/full", description: dict.chat.slashFullDesc },
    { command: "/terminal", description: dict.chat.slashTerminalDesc },
  ];
}

/** 按路径片段与文件名权重过滤匹配的工作区文件（最多返回 8 项） */
export function filterWorkspaceFiles(
  allFiles: readonly string[],
  query: string,
  limit = 8,
): readonly string[] {
  const q = query.trim().toLowerCase();
  if (!q) return allFiles.slice(0, limit);
  const scored: Array<{ readonly path: string; readonly score: number }> = [];
  for (const p of allFiles) {
    const lower = p.toLowerCase();
    const base = lower.slice(lower.lastIndexOf("/") + 1);
    if (base.startsWith(q)) {
      scored.push({ path: p, score: 0 });
    } else if (base.includes(q)) {
      scored.push({ path: p, score: 1 });
    } else if (lower.includes(q)) {
      scored.push({ path: p, score: 2 });
    }
  }
  scored.sort((a, b) => a.score - b.score || a.path.length - b.path.length);
  return scored.slice(0, limit).map((s) => s.path);
}

export interface ComposerAutocompletePopoverProps {
  readonly kind: "file" | "slash";
  readonly fileMatches: readonly string[];
  readonly slashMatches: readonly SlashCommandOption[];
  readonly activeIndex: number;
  readonly onSelectFile: (relPath: string) => void;
  readonly onSelectSlash: (cmd: SlashCommandOption["command"]) => void;
}

export function ComposerAutocompletePopover(
  props: ComposerAutocompletePopoverProps,
): React.ReactElement {
  const { dict } = useStudioPreferences();

  return (
    <div
      className="mb-1.5 max-h-56 overflow-y-auto rounded-xl border p-1.5 text-[12px]"
      style={{
        backgroundColor: "var(--ui-bg-surface)",
        borderColor: "var(--ui-border-strong)",
        boxShadow: "var(--ui-shadow-pop)",
      }}
    >
      <div
        className="px-2 pb-1 text-[10.5px] font-semibold"
        style={{ color: "var(--ui-text-muted)" }}
      >
        {props.kind === "file" ? dict.chat.atFileTitle : dict.chat.slashCommandsTitle}
      </div>

      {props.kind === "file" ? (
        props.fileMatches.length === 0 ? (
          <div className="px-2 py-2 text-[11.5px]" style={{ color: "var(--ui-text-muted)" }}>
            {dict.chat.atFileEmpty}
          </div>
        ) : (
          props.fileMatches.map((relPath, idx) => (
            <button
              key={relPath}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                props.onSelectFile(relPath);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-mono text-[11.5px]"
              style={{
                backgroundColor:
                  idx === props.activeIndex ? "var(--ui-accent-soft)" : "transparent",
                color:
                  idx === props.activeIndex ? "var(--ui-accent)" : "var(--ui-text-primary)",
              }}
            >
              <FileText className="h-3.5 w-3.5 shrink-0 opacity-70" />
              <span className="truncate">{relPath}</span>
            </button>
          ))
        )
      ) : (
        props.slashMatches.map((opt, idx) => (
          <button
            key={opt.command}
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              props.onSelectSlash(opt.command);
            }}
            className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left"
            style={{
              backgroundColor:
                idx === props.activeIndex ? "var(--ui-accent-soft)" : "transparent",
              color:
                idx === props.activeIndex ? "var(--ui-accent)" : "var(--ui-text-primary)",
            }}
          >
            <span className="inline-flex items-center gap-1.5 font-mono font-semibold">
              {opt.command === "/terminal" ? (
                <TerminalIcon className="h-3.5 w-3.5" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>{opt.command}</span>
            </span>
            <span className="truncate text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
              {opt.description}
            </span>
          </button>
        ))
      )}
    </div>
  );
}
