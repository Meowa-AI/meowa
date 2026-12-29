// 对话提示词附件（图片与任意类型文件）共享校验、分类、命名净化与文本嗅探工具（前后端通用，零 Node/DOM 依赖）

/** 单条消息最多允许附加的文件/图片数量 */
export const MAX_PROMPT_ATTACHMENTS = 8;

/** 单个附件允许的最大原始字节数（20 MiB） */
export const MAX_PROMPT_ATTACHMENT_BYTES = 20 * 1024 * 1024;

/** 单条消息全部附件合计允许的最大原始字节数（36 MiB，Base64 编码后约 48 MiB，安全低于 Fastify 64 MiB 报文上限） */
export const MAX_PROMPT_ATTACHMENTS_TOTAL_BYTES = 36 * 1024 * 1024;

/** 单个附件 Base64 文本长度上限 */
export const MAX_PROMPT_ATTACHMENT_BASE64_CHARS =
  Math.ceil((MAX_PROMPT_ATTACHMENT_BYTES * 4) / 3) + 16;

/** 单条消息全部附件 Base64 总长度上限 */
export const MAX_PROMPT_ATTACHMENTS_TOTAL_BASE64_CHARS =
  Math.ceil((MAX_PROMPT_ATTACHMENTS_TOTAL_BYTES * 4) / 3) + 256;

/** 视觉多模态模型原生支持按 image 块透传的栅格图片 MIME 白名单（SVG/ICO 等走 file 路径，避免上游视觉接口 400 拒收） */
export const VISION_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

/** 常见扩展名到 MIME 类型映射表（补齐 Windows 下 File.type 为空时的识别） */
const EXTENSION_MIME_MAP: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".pdf": "application/pdf",
  ".json": "application/json",
  ".jsonl": "application/x-ndjson",
  ".csv": "text/csv",
  ".tsv": "text/tab-separated-values",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".txt": "text/plain",
  ".log": "text/plain",
  ".xml": "application/xml",
  ".html": "text/html",
  ".htm": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".cjs": "text/javascript",
  ".jsx": "text/javascript",
  ".ts": "text/typescript",
  ".tsx": "text/typescript",
  ".mts": "text/typescript",
  ".cts": "text/typescript",
  ".py": "text/x-python",
  ".gd": "text/plain",
  ".tscn": "text/plain",
  ".tres": "text/plain",
  ".godot": "text/plain",
  ".gdshader": "text/plain",
  ".shader": "text/plain",
  ".glsl": "text/plain",
  ".yaml": "application/yaml",
  ".yml": "application/yaml",
  ".toml": "application/toml",
  ".ini": "text/plain",
  ".cfg": "text/plain",
  ".env": "text/plain",
  ".sh": "text/x-shellscript",
  ".ps1": "text/plain",
  ".bat": "text/plain",
  ".sql": "application/sql",
  ".c": "text/x-c",
  ".h": "text/x-c",
  ".cpp": "text/x-c++",
  ".hpp": "text/x-c++",
  ".cs": "text/x-csharp",
  ".rs": "text/x-rust",
  ".go": "text/x-go",
  ".java": "text/x-java",
  ".lua": "text/x-lua",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".zip": "application/zip",
  ".gz": "application/gzip",
  ".tar": "application/x-tar",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".obj": "text/plain",
};

/** 明确属于二进制格式的扩展名集合（永不尝试作为纯文本内联进提示词） */
const KNOWN_BINARY_EXTENSIONS: ReadonlySet<string> = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".bmp",
  ".ico",
  ".tiff",
  ".tif",
  ".psd",
  ".ase",
  ".aseprite",
  ".pdf",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".ppt",
  ".pptx",
  ".zip",
  ".rar",
  ".7z",
  ".gz",
  ".tar",
  ".bz2",
  ".xz",
  ".wav",
  ".mp3",
  ".ogg",
  ".flac",
  ".m4a",
  ".aac",
  ".mp4",
  ".webm",
  ".mov",
  ".avi",
  ".mkv",
  ".glb",
  ".fbx",
  ".blend",
  ".ttf",
  ".otf",
  ".woff",
  ".woff2",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".wasm",
  ".pck",
  ".sqlite",
  ".db",
]);

/** 根据文件名后缀推断小写扩展名（含前导点，无扩展名返回空字符串） */
export function getLowerExtension(fileName: string): string {
  const base = fileName.split(/[\\/]/u).pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot).toLowerCase();
}

/** 根据文件名推断 MIME 类型 */
export function inferMimeTypeFromName(fileName: string): string {
  const ext = getLowerExtension(fileName);
  return (ext && EXTENSION_MIME_MAP[ext]) || "application/octet-stream";
}

/** 归一化 MIME 类型字符串（转小写、剔除参数并将 image/jpg 统一为 image/jpeg） */
export function normalizeAttachmentMimeType(rawMimeType?: string): string {
  const base = (rawMimeType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (base === "image/jpg") return "image/jpeg";
  return base;
}

/** 判断指定附件应归类为视觉图片（image）还是通用文件（file），并补全缺省名称与 MIME */
export function classifyPromptAttachment(
  rawName: string,
  rawMimeType?: string,
): {
  readonly kind: "image" | "file";
  readonly mimeType: string;
  readonly name: string;
} {
  let mimeType = normalizeAttachmentMimeType(rawMimeType);
  if (!mimeType || mimeType === "application/octet-stream") {
    const inferred = inferMimeTypeFromName(rawName);
    if (inferred !== "application/octet-stream") {
      mimeType = inferred;
    }
  }
  if (!mimeType) {
    mimeType = "application/octet-stream";
  }

  const isVisionImage = VISION_IMAGE_MIME_TYPES.has(mimeType);
  const kind: "image" | "file" = isVisionImage ? "image" : "file";
  const defaultExt =
    mimeType === "image/jpeg"
      ? ".jpg"
      : mimeType === "image/webp"
        ? ".webp"
        : mimeType === "image/gif"
          ? ".gif"
          : ".png";
  const fallbackName = isVisionImage ? `pasted-image${defaultExt}` : "attached-file";
  const name = sanitizeAttachmentFileName(rawName, fallbackName);

  return { kind, mimeType, name };
}

/** 净化附件文件名：剥离目录路径、危险控制字符与 Windows 禁用字符，防路径穿越且保留扩展名 */
export function sanitizeAttachmentFileName(rawName: string, fallback = "attachment"): string {
  const baseSegment = (rawName ?? "").split(/[\\/]/u).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const cleaned = baseSegment
    .replace(/[\x00-\x1f\x7f<>:"|?*]/gu, "_")
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/^[.\s]+|[.\s]+$/gu, "");

  if (!cleaned || cleaned === "." || cleaned === "..") {
    return fallback;
  }

  if (cleaned.length <= 120) {
    return cleaned;
  }

  const ext = getLowerExtension(cleaned);
  if (ext && ext.length <= 16) {
    const stem = cleaned.slice(0, Math.max(1, 120 - ext.length));
    return `${stem}${ext}`;
  }
  return cleaned.slice(0, 120);
}

/** 根据 Base64 字符串估算原始字节数（兼容带或不带 = 填充） */
export function estimateBase64ByteSize(base64Data: string): number {
  const trimmed = base64Data.trim();
  if (!trimmed) return 0;
  let padding = 0;
  if (trimmed.endsWith("==")) padding = 2;
  else if (trimmed.endsWith("=")) padding = 1;
  return Math.max(0, Math.floor((trimmed.length * 3) / 4) - padding);
}

/** 格式化文件字节体积为人类可读短文本（B / KB / MB） */
export function formatAttachmentSize(bytes?: number): string {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${String(Math.round(bytes))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 校验字节序列是否适合作为安全 UTF-8 纯文本直接内联进提示词 */
export function isLikelyTextAttachment(
  fileName: string,
  mimeType: string,
  bytes: Uint8Array,
): boolean {
  const ext = getLowerExtension(fileName);
  if (ext && KNOWN_BINARY_EXTENSIONS.has(ext)) {
    return false;
  }
  const normalizedMime = normalizeAttachmentMimeType(mimeType);
  if (
    normalizedMime.startsWith("image/") &&
    normalizedMime !== "image/svg+xml"
  ) {
    return false;
  }
  if (
    normalizedMime.startsWith("audio/") ||
    normalizedMime.startsWith("video/") ||
    normalizedMime === "application/pdf" ||
    normalizedMime === "application/zip" ||
    normalizedMime === "application/gzip"
  ) {
    return false;
  }

  // 空文件可视为合法空文本
  if (bytes.byteLength === 0) {
    return true;
  }

  // 检查前 8 KiB 是否包含 NUL 字节或异常控制字符
  const sampleLen = Math.min(bytes.byteLength, 8192);
  let controlChars = 0;
  for (let i = 0; i < sampleLen; i += 1) {
    const b = bytes[i]!;
    if (b === 0) return false;
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) {
      controlChars += 1;
    }
  }
  if (controlChars / sampleLen > 0.02) {
    return false;
  }

  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}
