// 视频工程安全边界与 URI 强校验（防御路径穿越、任意命令/TSX 执行与未授权远程访问）

import type { BuiltinClipType, VideoProjectDocument } from "./schema.js";

/** 首版严格允许的 6 种参数化内置 Clip 白名单 */
export const ALLOWED_BUILTIN_CLIP_TYPES: ReadonlySet<BuiltinClipType> = new Set<BuiltinClipType>([
  "media",
  "capture-stage",
  "game-stage-2d",
  "paperdoll-showcase",
  "caption",
  "mosaic-logo-outro",
]);

/** 明确禁止出现在视频工程中的危险字段或协议（防旧工程/Remix 夹带 RCE） */
const FORBIDDEN_URI_SCHEMES = [
  "http:",
  "https:",
  "file:",
  "javascript:",
  "data:",
  "blob:",
  "ftp:",
];

export type ParsedVideoAssetUri =
  | { readonly scheme: "canvas"; readonly boardId: string; readonly elementId: string }
  | { readonly scheme: "workspace"; readonly relativePath: string }
  | { readonly scheme: "cas"; readonly sha256: string }
  | { readonly scheme: "slot"; readonly slotId: string }
  | { readonly scheme: "capture"; readonly assetId: string; readonly subPath?: string };

/** 校验视频工程短名 slug（仅允许小写字母、数字、连字符与下划线，防路径穿越） */
export function assertSafeVideoSlug(raw: string): string {
  const slug = raw.trim();
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/u.test(slug)) {
    throw new Error(
      `非法视频工程标识 "${raw}"：仅允许 1-64 位小写字母、数字、连字符或下划线，且须以字母/数字开头。`,
    );
  }
  return slug;
}

/** 校验语种标识（如 zh-CN / en / ja / ko） */
export function assertSafeLocaleCode(raw: string): string {
  const locale = raw.trim();
  if (!/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/u.test(locale)) {
    throw new Error(`非法语种代码 "${raw}"`);
  }
  return locale;
}

/** 校验相对路径不包含越界、绝对根路径或空字节 */
export function assertSafeRelativeSubpath(raw: string): string {
  const normalized = raw.replace(/\\/gu, "/").trim();
  if (
    !normalized ||
    normalized.includes("\0") ||
    normalized.startsWith("/") ||
    /^[A-Za-z]:/u.test(normalized)
  ) {
    throw new Error(`非法相对路径 "${raw}"：禁止绝对路径或空路径`);
  }
  const segments = normalized.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") {
      throw new Error(`非法相对路径 "${raw}"：禁止包含 "." / ".." 越界片段`);
    }
  }
  return segments.join("/");
}

/**
 * 严格解析视频工程内的受控资产 URI：
 * - 仅允许 canvas://、workspace://、cas://、slot://、capture:// 五种内网受控协议；
 * - 一律拒绝 http(s)://、file://、javascript:、绝对路径与 .. 穿越。
 */
export function parseVideoAssetUri(rawUri: string): ParsedVideoAssetUri {
  const trimmed = rawUri.trim();
  if (!trimmed) {
    throw new Error("资产 URI 不能为空");
  }
  const lower = trimmed.toLowerCase();
  for (const bad of FORBIDDEN_URI_SCHEMES) {
    if (lower.startsWith(bad)) {
      throw new Error(`安全拦截：视频资产禁止使用不受控外部协议 (${bad})`);
    }
  }
  if (/^[A-Za-z]:[\\/]/u.test(trimmed) || trimmed.startsWith("/") || trimmed.startsWith("\\\\")) {
    throw new Error(`安全拦截：禁止直接引用本机绝对路径 (${trimmed})`);
  }

  if (trimmed.startsWith("canvas://")) {
    const rest = trimmed.slice("canvas://".length);
    const parts = rest.split("/").filter(Boolean);
    if (parts.length !== 2) {
      throw new Error(`无效 canvas:// URI "${trimmed}"，期望格式 canvas://<boardId>/<elementId>`);
    }
    const [boardId, elementId] = parts as [string, string];
    if (!/^[A-Za-z0-9_-]{1,80}$/u.test(boardId) || !/^[A-Za-z0-9_.:-]{1,120}$/u.test(elementId)) {
      throw new Error(`非法 canvas:// 标识 "${trimmed}"`);
    }
    return { scheme: "canvas", boardId, elementId };
  }

  if (trimmed.startsWith("workspace://")) {
    const rel = assertSafeRelativeSubpath(trimmed.slice("workspace://".length));
    return { scheme: "workspace", relativePath: rel };
  }

  if (trimmed.startsWith("cas://")) {
    const sha256 = trimmed.slice("cas://".length).trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/u.test(sha256)) {
      throw new Error(`非法 cas:// SHA-256 摘要 "${trimmed}"`);
    }
    return { scheme: "cas", sha256 };
  }

  if (trimmed.startsWith("slot://")) {
    const slotId = trimmed.slice("slot://".length).trim();
    if (!/^[A-Za-z0-9_-]{1,80}$/u.test(slotId)) {
      throw new Error(`非法 slot:// 槽位标识 "${trimmed}"`);
    }
    return { scheme: "slot", slotId };
  }

  if (trimmed.startsWith("capture://")) {
    const rest = trimmed.slice("capture://".length);
    const slashIdx = rest.indexOf("/");
    const assetId = (slashIdx >= 0 ? rest.slice(0, slashIdx) : rest).trim();
    if (!/^[A-Za-z0-9_-]{1,80}$/u.test(assetId)) {
      throw new Error(`非法 capture:// 录制资产标识 "${trimmed}"`);
    }
    if (slashIdx >= 0) {
      const subPath = assertSafeRelativeSubpath(rest.slice(slashIdx + 1));
      return { scheme: "capture", assetId, subPath };
    }
    return { scheme: "capture", assetId };
  }

  throw new Error(`不支持的视频资产 URI "${trimmed}"（仅允许 canvas:// / workspace:// / cas:// / slot:// / capture://）`);
}

/** 扫描并拦截视频工程文档中任何越权扩展（command / custom-clips / evaluate / 非法 URI） */
export function assertVideoProjectSecurity(project: VideoProjectDocument): void {
  assertSafeVideoSlug(project.slug);
  assertSafeLocaleCode(project.defaultLocale);
  for (const loc of project.locales) {
    assertSafeLocaleCode(loc);
  }
  const rawRecord = project as unknown as Record<string, unknown>;
  if ("producers" in rawRecord && rawRecord.producers && typeof rawRecord.producers === "object") {
    for (const [id, entry] of Object.entries(rawRecord.producers as Record<string, unknown>)) {
      const rec = entry as Record<string, unknown> | null;
      if (rec?.producer === "command") {
        throw new Error(`安全拦截：已禁用不安全的 command Producer ("${id}")`);
      }
      if (rec?.config && typeof rec.config === "object" && "browserPath" in (rec.config as Record<string, unknown>)) {
        throw new Error(`安全拦截：禁止在视频工程中指定浏览器可执行路径 ("${id}")`);
      }
    }
  }
  if ("customClips" in rawRecord || "custom_clips" in rawRecord) {
    throw new Error("安全拦截：首版禁用项目级自定义 TSX Clip 执行");
  }

  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (!ALLOWED_BUILTIN_CLIP_TYPES.has(clip.type)) {
        throw new Error(`安全拦截：Clip "${clip.id}" 使用了未在白名单内的类型 "${String(clip.type)}"`);
      }
      assertNoForbiddenProps(clip.id, clip.props);
    }
  }
}

function assertNoForbiddenProps(clipId: string, value: unknown): void {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) assertNoForbiddenProps(clipId, item);
    return;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === "evaluate" || k === "command" || k === "shell" || k === "customComponentPath" || k === "browserPath") {
      throw new Error(`安全拦截：Clip "${clipId}" 包含被禁用的危险属性 "${k}"`);
    }
    if (
      typeof v === "string" &&
      (k === "src" || k === "sourceUri" || k === "logoUri" || k === "sfxUri" || k.endsWith("Uri"))
    ) {
      parseVideoAssetUri(v);
    } else if (v && typeof v === "object") {
      assertNoForbiddenProps(clipId, v);
    }
  }
}
