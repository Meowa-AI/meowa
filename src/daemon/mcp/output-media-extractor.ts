// 工具输出媒体路径预提取器与 Agent 自适应等待超时工具
// 核心思路：
// 1. 在截断工具 stdout 之前，先扫描完整输出匹配工程内真实生成的图片/音视频/3D 文件路径，避免长日志截掉尾部产物；
// 2. 按宿主 Agent 的工具超时上限动态调节同步等待时长，让异步生成任务尽量在单轮内返回，省掉额外轮询 Token。
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import type { AgentRuntimeId } from "../../shared/agent-runtimes.js";
import { isInsidePath, relativePosixPath } from "../infra/relative.js";

const MEDIA_EXT_RE = /\.(?:png|jpe?g|webp|gif|svg|wav|mp3|ogg|mp4|webm|mov|glb|gltf)$/iu;
const MAX_MEDIA_FILES_PER_STEP = 8;
const DEFAULT_MAX_OUTPUT_CHARS = 2_000;

/**
 * 从完整工具输出中提取真实存在于工程目录内的媒体文件相对路径（最多 8 个），
 * 并返回按上限截断后的持久化输出文本。
 */
export function extractMediaAndTruncateOutput(
  projectRoot: string,
  fullOutput: string,
  maxChars = DEFAULT_MAX_OUTPUT_CHARS,
): { readonly mediaPaths: readonly string[]; readonly truncatedOutput: string } {
  const candidates = new Set<string>();

  for (const line of fullOutput.split(/\r?\n/u)) {
    const trimmed = line
      .trim()
      .replace(/^[-*]\s+/u, "")
      .replace(/^["'`(<]+|["'`>),.;:!?]+$/gu, "")
      .trim();
    if (trimmed && MEDIA_EXT_RE.test(trimmed)) {
      candidates.add(trimmed);
    }
  }
  for (const token of fullOutput.match(
    /[^\s"'`<>()[\]]+\.(?:png|jpe?g|webp|gif|svg|wav|mp3|ogg|mp4|webm|mov|glb|gltf)/giu,
  ) ?? []) {
    candidates.add(token.replace(/[.,;:!?]+$/u, ""));
  }

  const resolvedRoot = path.resolve(projectRoot);
  const mediaPaths: string[] = [];
  const seenRel = new Set<string>();

  for (const raw of candidates) {
    if (mediaPaths.length >= MAX_MEDIA_FILES_PER_STEP) break;
    const abs = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(resolvedRoot, raw);
    if (!isInsidePath(resolvedRoot, abs)) continue;
    if (!existsSync(abs)) continue;
    const info = statSync(abs);
    if (!info.isFile()) continue;
    const rel = relativePosixPath(resolvedRoot, abs);
    if (!seenRel.has(rel)) {
      seenRel.add(rel);
      mediaPaths.push(rel);
    }
  }

  const truncatedOutput =
    fullOutput.length > maxChars
      ? `${fullOutput.slice(0, maxChars)}\n... [已截断，共 ${String(fullOutput.length)} 字符]`
      : fullOutput;

  return { mediaPaths, truncatedOutput };
}

/**
 * 返回与目标 Agent 运行时工具超时天花板匹配的推荐同步等待时长（秒）：
 * - Codex（放宽工具超时至 600s）：等待 540s，尽量单轮拿到生图/构建结果；
 * - Claude Code（单命令 2 分钟上限）：等待 110s，不拉高全局命令超时以防真挂死；
 * - 默认：45s。
 */
export function resolveAdaptiveWaitSeconds(runtimeId?: AgentRuntimeId | "pi-builtin"): number {
  if (runtimeId === "codex-cli") return 540;
  if (runtimeId === "claude-code-cli") return 110;
  return 45;
}
