// 对话区助手消息 Markdown 渲染（GFM 表格 / 加粗 / 列表 / 代码块 / 链接），统一套用 Version B 暖调令牌
// 安全说明：react-markdown 默认不渲染原始 HTML，只生成 React 元素，Agent 输出中的 <script> 等标签会作为纯文本处理
import React, { useState } from "react";
import { Check, Copy } from "lucide-react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { useStudioPreferences } from "../i18n.js";

/** 从 React children 中提取代码块纯文本用于一键复制 */
function extractCodeText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractCodeText).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractCodeText(node.props.children);
  }
  return "";
}

/** 从 <pre><code> 子节点提取 language-xxx 语言标签 */
function extractCodeLanguage(node: React.ReactNode): string | null {
  if (React.isValidElement<{ className?: string }>(node)) {
    const cls = node.props.className ?? "";
    const m = /language-([a-zA-Z0-9_+-]+)/u.exec(cls);
    if (m?.[1]) return m[1];
  }
  return null;
}

/** 带语言标签与一键复制按钮的代码块容器 */
function CodeBlockPre(props: { readonly children?: React.ReactNode }): React.ReactElement {
  const { dict } = useStudioPreferences();
  const [copied, setCopied] = useState(false);
  const lang = extractCodeLanguage(props.children);

  const handleCopy = () => {
    const raw = extractCodeText(props.children).replace(/\n$/u, "");
    if (!raw) return;
    void navigator.clipboard?.writeText(raw).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  };

  return (
    <div
      className="group/code my-2 overflow-hidden rounded-lg border"
      style={{ backgroundColor: "var(--ui-bg-surface)", borderColor: "var(--ui-border)" }}
    >
      <div
        className="flex items-center justify-between border-b px-3 py-1 text-[11px]"
        style={{
          borderColor: "var(--ui-border)",
          backgroundColor: "var(--ui-bg-elevated)",
          color: "var(--ui-text-muted)",
        }}
      >
        <span className="font-mono uppercase">{lang ?? "code"}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:opacity-85"
          style={{ color: "var(--ui-text-secondary)" }}
        >
          {copied ? (
            <Check className="h-3 w-3" strokeWidth={1.8} />
          ) : (
            <Copy className="h-3 w-3" strokeWidth={1.5} />
          )}
          <span>{copied ? dict.chat.copied : dict.chat.copyCode}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[12px] leading-relaxed">
        {props.children}
      </pre>
    </div>
  );
}

/** 各 Markdown 元素到暖调样式的映射（保持对话正文 14px / 行高 1.65 的节奏） */
const markdownComponents: Components = {
  p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
  h1: ({ children }) => <h3 className="mb-1.5 mt-4 text-[15px] font-semibold first:mt-0">{children}</h3>,
  h2: ({ children }) => <h3 className="mb-1.5 mt-4 text-[15px] font-semibold first:mt-0">{children}</h3>,
  h3: ({ children }) => <h4 className="mb-1 mt-3 text-[14px] font-semibold first:mt-0">{children}</h4>,
  h4: ({ children }) => <h4 className="mb-1 mt-3 text-[14px] font-semibold first:mt-0">{children}</h4>,
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5">{children}</ol>,
  li: ({ children }) => <li className="pl-0.5">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote
      className="my-2 border-l-2 pl-3"
      style={{ borderColor: "var(--ui-border-strong)", color: "var(--ui-text-secondary)" }}
    >
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-3" style={{ borderColor: "var(--ui-border)" }} />,
  a: ({ href, children }) => (
    // 外链一律新窗口打开并切断 opener，避免 Agent 输出的链接劫持渲染进程窗口
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="underline underline-offset-2"
      style={{ color: "var(--ui-accent)" }}
    >
      {children}
    </a>
  ),
  // 行内代码：浅灰胶囊；代码块由 CodeBlockPre 包裹并在下面单独设定样式
  code: ({ className, children }) => {
    const isBlock = typeof className === "string" && className.startsWith("language-");
    if (isBlock) {
      return <code className={`${className} font-mono text-[12px]`}>{children}</code>;
    }
    return (
      <code
        className="rounded px-1.5 py-px font-mono text-[12px]"
        style={{ backgroundColor: "var(--ui-bg-elevated)" }}
      >
        {children}
      </code>
    );
  },
  pre: ({ children }) => <CodeBlockPre>{children}</CodeBlockPre>,
  // GFM 表格：外层可横向滚动，细线分隔，表头浅底
  table: ({ children }) => (
    <div
      className="my-3 overflow-x-auto rounded-lg border"
      style={{ borderColor: "var(--ui-border)", backgroundColor: "var(--ui-bg-surface)" }}
    >
      <table className="w-full border-collapse text-[13px] leading-snug">{children}</table>
    </div>
  ),
  thead: ({ children }) => (
    <thead style={{ backgroundColor: "var(--ui-bg-elevated)" }}>{children}</thead>
  ),
  tr: ({ children }) => (
    <tr className="border-b last:border-b-0" style={{ borderColor: "var(--ui-border)" }}>
      {children}
    </tr>
  ),
  th: ({ children, style }) => (
    <th
      className="whitespace-nowrap px-3 py-2 text-left text-[12px] font-medium"
      style={{ ...style, color: "var(--ui-text-secondary)" }}
    >
      {children}
    </th>
  ),
  td: ({ children, style }) => (
    <td className="px-3 py-2 align-top tabular-nums" style={style}>
      {children}
    </td>
  ),
};

/** 渲染一段助手 Markdown 文本（流式增量期间同样可用，未闭合语法按纯文本降级） */
export function ChatMarkdown(props: { readonly text: string }): React.ReactElement {
  return (
    <div className="break-words">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
        {props.text}
      </ReactMarkdown>
    </div>
  );
}
