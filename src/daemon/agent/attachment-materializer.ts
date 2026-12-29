// 对话附件安全落盘与提示词索引构建器：
// - 受信任工程落盘至工作区 `.meowa/local/attachments/<convId>/`（已排除出 Git / Godot / 快照 / 导出包，同时所有 Agent 与沙箱工具均可读可复制）；
// - 未信任工程（只读 Plan 模式）落盘至守护进程私有 storagePath，不触碰外部用户目录；
// - 小体积纯文本文件同时内联正文，大文件与二进制文件提供精确路径与元信息供 Agent 按需调用工具读取或拷贝进工程。

import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { UserPromptAttachment } from "../../shared/contracts.js";
import { PROJECT_PATHS, toPosixRelativePath } from "../../shared/project-layout.js";
import {
  isLikelyTextAttachment,
  sanitizeAttachmentFileName,
} from "../../shared/prompt-attachments.js";

/** 允许直接内联进提示词的单个纯文本附件字节上限（32 KiB） */
const MAX_INLINE_TEXT_FILE_BYTES = 32 * 1024;

/** 单轮全部内联纯文本附件累计字节上限（64 KiB） */
const MAX_INLINE_TEXT_TOTAL_BYTES = 64 * 1024;

/** 单个已落盘附件的结构化描述 */
export interface MaterializedPromptAttachment {
  readonly id: string;
  readonly kind: "image" | "file";
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  /** 磁盘上的真实绝对路径 */
  readonly absolutePath: string;
  /** 注入提示词的路径（受信任工作区使用相对 POSIX 路径，未信任工作区使用绝对路径） */
  readonly promptPath: string;
  /** 若为小体积纯文本文件，附带解码后的 UTF-8 文本正文 */
  readonly inlineText?: string;
}

/** 净化会话 ID，确保仅包含安全路径字符，防止目录穿越 */
function sanitizeConversationFolderName(conversationId: string): string {
  const safe = conversationId.replace(/[^a-zA-Z0-9_-]/gu, "_").slice(0, 64);
  return safe || "default";
}

/** 转义 XML 属性中的双引号与尖括号，防止畸形文件名破坏标签结构 */
function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/gu, "&amp;")
    .replace(/"/gu, "&quot;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;");
}

/** 将附件列表安全解码并落盘，同时为小体积 UTF-8 文本文件提取内联正文 */
export async function materializePromptAttachments(params: {
  readonly attachments: readonly UserPromptAttachment[];
  readonly workspacePath: string;
  readonly storagePath: string;
  readonly conversationId: string;
  readonly trusted: boolean;
}): Promise<readonly MaterializedPromptAttachment[]> {
  if (params.attachments.length === 0) return [];

  const convFolder = sanitizeConversationFolderName(params.conversationId);
  const targetDir = params.trusted
    ? path.join(params.workspacePath, PROJECT_PATHS.localTransientDir, "attachments", convFolder)
    : path.join(params.storagePath, "attachments", convFolder);
  await mkdir(targetDir, { recursive: true });

  const turnTag = randomUUID().slice(0, 8);
  const results: MaterializedPromptAttachment[] = [];
  let remainingInlineBytes = MAX_INLINE_TEXT_TOTAL_BYTES;

  for (let i = 0; i < params.attachments.length; i += 1) {
    const att = params.attachments[i]!;
    const safeName = sanitizeAttachmentFileName(
      att.name,
      att.kind === "image" ? "image.png" : "file",
    );
    const storedFileName = `${turnTag}-${String(i + 1)}-${safeName}`;
    const absolutePath = path.join(targetDir, storedFileName);
    const bytes = att.base64Data ? Buffer.from(att.base64Data, "base64") : Buffer.alloc(0);
    await writeFile(absolutePath, bytes);

    const promptPath = params.trusted
      ? toPosixRelativePath(path.relative(params.workspacePath, absolutePath))
      : absolutePath;

    let inlineText: string | undefined;
    if (
      att.kind === "file" &&
      bytes.byteLength <= MAX_INLINE_TEXT_FILE_BYTES &&
      bytes.byteLength <= remainingInlineBytes &&
      isLikelyTextAttachment(safeName, att.mimeType, bytes)
    ) {
      inlineText = bytes.toString("utf8");
      remainingInlineBytes -= bytes.byteLength;
    }

    results.push({
      id: att.id,
      kind: att.kind,
      name: safeName,
      mimeType: att.mimeType,
      sizeBytes: bytes.byteLength,
      absolutePath,
      promptPath,
      ...(inlineText !== undefined ? { inlineText } : {}),
    });
  }

  return results;
}

/** 构造注入用户消息层的 `<attached-files>` 索引与内联文本块（不改动静态系统提示词，保持 KV Cache 恒定） */
export function formatAttachedFilesPromptBlock(
  entries: readonly MaterializedPromptAttachment[],
): string {
  if (entries.length === 0) return "";

  const manifestLines = entries.map((entry) => {
    const attrs = `name="${escapeXmlAttr(entry.name)}" mime="${escapeXmlAttr(entry.mimeType)}" size="${String(entry.sizeBytes)}" path="${escapeXmlAttr(entry.promptPath)}"`;
    if (entry.kind === "image") {
      return `- [image] ${attrs}`;
    }
    if (entry.inlineText !== undefined) {
      return `- [file] ${attrs} (inline text below)`;
    }
    return `- [file] ${attrs} (binary or large file; inspect or copy from path via tools)`;
  });

  const inlineSections: string[] = [];
  for (const entry of entries) {
    if (entry.inlineText === undefined) continue;
    // 转义结束标签，防止用户文本内包含同名闭标签截断外层区块
    const safeContent = entry.inlineText.replace(
      /<\/attached-file-content>/giu,
      "&lt;/attached-file-content&gt;",
    );
    inlineSections.push(
      `<attached-file-content name="${escapeXmlAttr(entry.name)}" path="${escapeXmlAttr(entry.promptPath)}">\n${safeContent}\n</attached-file-content>`,
    );
  }

  const body = [
    manifestLines.join("\n"),
    ...(inlineSections.length > 0 ? ["", ...inlineSections] : []),
  ].join("\n");

  return `<attached-files>\n${body}\n</attached-files>`;
}

/** 删除会话时清理该会话在工作区与私有存储中落盘的附件目录 */
export async function cleanupConversationAttachments(
  workspacePath: string,
  storagePath: string,
  conversationId: string,
): Promise<void> {
  const convFolder = sanitizeConversationFolderName(conversationId);
  const wsAttachDir = path.join(
    workspacePath,
    PROJECT_PATHS.localTransientDir,
    "attachments",
    convFolder,
  );
  const storeAttachDir = path.join(storagePath, "attachments", convFolder);
  await Promise.all([
    rm(wsAttachDir, { recursive: true, force: true }).catch(() => undefined),
    rm(storeAttachDir, { recursive: true, force: true }).catch(() => undefined),
  ]);
}
