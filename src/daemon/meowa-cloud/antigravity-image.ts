// Antigravity Image (Nano Banana via `agy -p`) 安全隔离运行与边界校验模块
// 核心加固措施：
// 1. 每次生图在独立空临时目录中运行，仅拷入经过校验的参考图副本，不暴露整个游戏工程树；
// 2. Prompt 强制压成单行，规避 Windows .cmd shim 拒绝参数换行；
// 3. 参数附带 --effort low --sandbox --disable-slash-commands，降低延迟与误执行风险；
// 4. 严格校验返回的图片路径必须 realpath 落于本次 conversationId 对应的 brain 目录内，防止越权读盘；
// 5. 运行结束后自动执行 `agy conversations clean --yes` 清理临时会话并销毁隔离目录。
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  buildAgentProcessEnv,
  discoverRuntimeExecutable,
  type DiscoveredExecutable,
} from "../agent-runtimes/discovery.js";
import { isInsidePath, userHomeDir } from "../infra/relative.js";

const execFileAsync = promisify(execFile);

const PICTURE_EXT_RE = /\.(?:png|jpe?g|webp)$/iu;
const CONVERSATION_ID_RE = /^[A-Za-z0-9_-]+$/u;
const MAX_PICTURE_BYTES = 25 * 1024 * 1024;
const MAX_BRAIN_DEPTH = 4;
const MAX_BRAIN_FILES = 200;
const AGY_IMAGE_TIMEOUT_MS = 5 * 60_000;
const AGY_CLEANUP_TIMEOUT_MS = 10_000;

/** 构造单行、受约束的 Antigravity 生图提示词（兼容 Windows cmd.exe 参数限制） */
export function buildSingleLineAntigravityImagePrompt(params: {
  readonly prompt: string;
  readonly aspectRatio?: string;
  readonly stagedReferencePaths?: readonly string[];
}): string {
  const cleanPrompt = params.prompt.replace(/[\r\n]+/gu, " ").trim();
  const parts = [
    "Generate exactly one image using your built-in image-generator subagent (Nano Banana).",
    ...(params.aspectRatio ? [`Aspect ratio: ${params.aspectRatio}.`] : []),
    ...(params.stagedReferencePaths?.length
      ? [`Reference images (in order): ${params.stagedReferencePaths.join(", ")}.`]
      : []),
    "Do not run shell commands, edit files, use external tools, or ask questions.",
    "Reply only with the saved image file path returned by image-generator.",
    `Prompt: ${cleanPrompt}`,
  ];
  return parts.join(" ");
}

/** 返回推荐的 `agy -p` 非交互低延迟沙箱参数列表 */
export function buildAntigravityImageArgs(singleLinePrompt: string): readonly string[] {
  return [
    "-p",
    singleLinePrompt,
    "--effort",
    "low",
    "--sandbox",
    "--disable-slash-commands",
  ];
}

/** 检测字节流是否为受支持的图片格式并返回真实扩展名 */
export function detectImageExtensionByMagic(bytes: Uint8Array): "png" | "jpg" | "webp" | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpg";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "webp";
  }
  return null;
}

/** 将已校验的参考图字节写入隔离临时目录，返回暂存后的绝对路径列表 */
export async function stageAntigravityReferenceImages(
  isolatedTempDir: string,
  references: readonly Uint8Array[],
): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < references.length; i += 1) {
    const bytes = references[i]!;
    const ext = detectImageExtensionByMagic(bytes);
    if (!ext) {
      throw new Error(`第 ${String(i + 1)} 张参考图不是受支持的 PNG/JPEG/WebP 格式`);
    }
    const target = path.join(isolatedTempDir, `ref-${String(i + 1)}.${ext}`);
    await writeFile(target, bytes);
    out.push(target);
  }
  return out;
}

/**
 * 严格从本次会话专属的 brain/<conversationId> 目录内读取生成图片：
 * - 即使模型回复中携带了任意绝对路径（如 Prompt 注入），只要 realpath 不在会话目录内一律拒绝；
 * - 跳过符号链接与隐藏文件，并限制遍历深度与文件总数。
 */
export async function readAntigravityGeneratedImageSafely(params: {
  readonly brainRootDir: string;
  readonly conversationId: string | undefined;
  readonly responseText: string;
}): Promise<{ readonly bytes: Buffer; readonly ext: "png" | "jpg" | "webp" } | null> {
  const { brainRootDir, conversationId, responseText } = params;
  if (!conversationId || !CONVERSATION_ID_RE.test(conversationId)) {
    return null;
  }
  const convFolder = await realpath(path.join(brainRootDir, conversationId)).catch(() => null);
  if (!convFolder) {
    return null;
  }

  const tryReadInsideFolder = async (
    candidate: string,
  ): Promise<{ readonly bytes: Buffer; readonly ext: "png" | "jpg" | "webp" } | null> => {
    const resolved = await realpath(candidate).catch(() => null);
    if (!resolved || !isInsidePath(convFolder, resolved)) {
      return null;
    }
    const info = await stat(resolved).catch(() => null);
    if (!info?.isFile() || info.size > MAX_PICTURE_BYTES) {
      return null;
    }
    const bytes = await readFile(resolved).catch(() => null);
    if (!bytes || bytes.length > MAX_PICTURE_BYTES) {
      return null;
    }
    const ext = detectImageExtensionByMagic(bytes);
    return ext ? { bytes, ext } : null;
  };

  // 优先读取回复文本中明确提及的图片路径
  const mentioned = new Set<string>();
  for (const line of responseText.split(/\r?\n/u)) {
    const trimmed = line
      .trim()
      .replace(/^[-*]\s+/u, "")
      .replace(/^["'`(<]+|["'`>),.;:!?]+$/gu, "")
      .trim();
    if (PICTURE_EXT_RE.test(trimmed)) {
      mentioned.add(trimmed);
    }
  }
  for (const token of responseText.match(/[^\s"'`<>()[\]]+\.(?:png|jpe?g|webp)/giu) ?? []) {
    mentioned.add(token.replace(/[.,;:!?]+$/u, ""));
  }
  for (const rawPath of mentioned) {
    const full = path.isAbsolute(rawPath) ? rawPath : path.join(convFolder, rawPath);
    const hit = await tryReadInsideFolder(full);
    if (hit) return hit;
  }

  // 回退：扫描会话目录内最新生成的非隐藏图片文件
  const found: Array<{ readonly filePath: string; readonly mtimeMs: number }> = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_BRAIN_DEPTH || found.length >= MAX_BRAIN_FILES) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (found.length >= MAX_BRAIN_FILES) break;
      if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full, depth + 1);
      } else if (entry.isFile() && PICTURE_EXT_RE.test(entry.name)) {
        const info = await stat(full).catch(() => null);
        if (info) found.push({ filePath: full, mtimeMs: info.mtimeMs });
      }
    }
  };
  await walk(convFolder, 0);
  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const item of found) {
    const hit = await tryReadInsideFolder(item.filePath);
    if (hit) return hit;
  }
  return null;
}

/** 探测本机是否已安装可用的 `agy` CLI */
export async function resolveAvailableAntigravityCli(): Promise<DiscoveredExecutable | null> {
  const discovered = await discoverRuntimeExecutable("antigravity-cli");
  return discovered.executable;
}

function resolveDefaultAntigravityBrainRoot(): string {
  const home = userHomeDir();
  return path.join(home, ".gemini", "antigravity-cli", "brain");
}

/**
 * 执行一次完整的隔离态 `agy -p` 零边际成本生图，并在结束后清理临时会话与临时目录
 */
export async function runAntigravityCliImageGeneration(params: {
  readonly prompt: string;
  readonly aspectRatio?: string;
  readonly references?: readonly Uint8Array[];
  readonly brainRootDir?: string;
  readonly executableOverride?: DiscoveredExecutable;
}): Promise<Buffer> {
  const executable = params.executableOverride ?? (await resolveAvailableAntigravityCli());
  if (!executable) {
    throw new Error("未检测到本机安装的 Antigravity CLI (`agy`)");
  }

  const brainRoot = params.brainRootDir ?? resolveDefaultAntigravityBrainRoot();
  const beforeEntries = new Set(await readdir(brainRoot).catch(() => [] as string[]));
  const isolatedDir = await mkdtemp(path.join(os.tmpdir(), "meowa-agy-img-"));
  const env = buildAgentProcessEnv(
    "antigravity-cli",
    executable.displayPath,
    executable.prefixArgs.length > 0 && process.versions.electron
      ? { ELECTRON_RUN_AS_NODE: "1" }
      : undefined,
  );

  try {
    const stagedRefs = params.references?.length
      ? await stageAntigravityReferenceImages(isolatedDir, params.references)
      : [];
    const singleLine = buildSingleLineAntigravityImagePrompt({
      prompt: params.prompt,
      aspectRatio: params.aspectRatio,
      stagedReferencePaths: stagedRefs,
    });
    const args = [...executable.prefixArgs, ...buildAntigravityImageArgs(singleLine)];

    const { stdout, stderr } = await execFileAsync(executable.command, args, {
      cwd: isolatedDir,
      env,
      timeout: AGY_IMAGE_TIMEOUT_MS,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
    });
    const combined = `${stdout}\n${stderr}`;

    // 从输出提取或对比前后新增的 brain 会话目录定位本次 conversationId
    const idFromPath = /brain[\\/]+([A-Za-z0-9_-]{8,})/u.exec(combined)?.[1];
    const afterEntries = await readdir(brainRoot).catch(() => [] as string[]);
    const newIds = afterEntries.filter(
      (name) => !beforeEntries.has(name) && CONVERSATION_ID_RE.test(name),
    );
    const candidateIds = [...new Set([...(idFromPath ? [idFromPath] : []), ...newIds])];

    for (const convId of candidateIds) {
      const pic = await readAntigravityGeneratedImageSafely({
        brainRootDir: brainRoot,
        conversationId: convId,
        responseText: combined,
      });
      if (pic) {
        return pic.bytes;
      }
    }

    throw new Error("Antigravity CLI 未产出有效图像，请确认已登录 (`agy acp --login`) 且有可用额度。");
  } finally {
    await execFileAsync(
      executable.command,
      [...executable.prefixArgs, "conversations", "clean", "--yes"],
      { cwd: isolatedDir, env, timeout: AGY_CLEANUP_TIMEOUT_MS, windowsHide: true },
    ).catch(() => undefined);
    await rm(isolatedDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
