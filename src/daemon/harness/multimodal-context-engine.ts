// 多模态上下文工程、Prompt Cache 字节稳定信封、持久化分支滞回图像淘汰、空白帧像素预检、
// 豁免 read 的大输出 Spill、跨运行时确定性交接与流式复读机实时熔断器（Phase 1.5 核心引擎）

import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { decodePngBytesToRgba } from "@meowa/godot-exporters";
import type { PromptMode, ThreadItem } from "../../shared/contracts.js";
import { PROJECT_PATHS } from "../../shared/project-layout.js";
import type { ImmutableCasStore } from "../infra/safe-fs.js";

/** 流式复读机熔断后写入历史的标准无毒占位文本（严禁将死循环残片重新喂回下一轮模型请求） */
export const DEGENERATE_STREAM_PLACEHOLDER =
  "[the reply degenerated into a repetition loop and was interrupted]";

/** 高低水位批量滞回图像淘汰默认参数（对齐经实测验证的 20MiB/64 -> 10MiB/32 窗口与 32MiB 单请求硬上限） */
export const IMAGE_BUDGET_DEFAULTS = {
  highWatermarkBytes: 20 * 1024 * 1024,
  lowWatermarkBytes: 10 * 1024 * 1024,
  highWatermarkCount: 64,
  lowWatermarkCount: 32,
  hardCeilingBytes: 32 * 1024 * 1024,
  protectedRecentPlaytestObservations: 2,
} as const;

/** Spill 落盘阈值与单文件硬上限（豁免 read 类工具，仅作用于命令/日志/外部 MCP 超长输出） */
export const SPILL_DEFAULTS = {
  thresholdBytes: 16 * 1024,
  maxSingleSpillBytes: 5 * 1024 * 1024,
  headExcerptChars: 600,
  tailExcerptChars: 600,
} as const;

const READ_EXEMPT_TOOL_PREFIXES = [
  "read",
  "grep",
  "find",
  "ls",
  "canvas_read_",
  "godot_inspect_scene_tree",
  "meowa_read_spilled_output",
  "recall_image",
];

/** 判断工具是否属于免于 Spill 落盘的直接读取类工具（避免读文件被迫二次工具调用） */
export function isReadToolExemptFromSpill(toolName: string): boolean {
  const clean = toolName.replace(/^mcp:/u, "");
  return READ_EXEMPT_TOOL_PREFIXES.some(
    (prefix) => clean === prefix || clean.startsWith(prefix),
  );
}

/**
 * 零模型开销的 PNG 截图黑屏/纯色空白帧像素方差分析器（均匀抽样最多 10,000 个像素）：
 * 当不透明像素占比 < 0.01 或亮度方差 < 1.0 时判定 likelyBlank = true，提前拦截 WebGL 未就绪或镜头偏离假阳性！
 */
export interface BlankFrameAnalysis {
  readonly width: number;
  readonly height: number;
  readonly sampledPixels: number;
  readonly opaqueRatio: number;
  readonly meanLuminance: number;
  readonly luminanceVariance: number;
  readonly likelyBlank: boolean;
}

export async function analyzePngBlankFrame(pngBytes: Uint8Array): Promise<BlankFrameAnalysis> {
  const decoded = await decodePngBytesToRgba(pngBytes);
  const totalPixels = decoded.width * decoded.height;
  if (totalPixels === 0) {
    return {
      width: decoded.width,
      height: decoded.height,
      sampledPixels: 0,
      opaqueRatio: 0,
      meanLuminance: 0,
      luminanceVariance: 0,
      likelyBlank: true,
    };
  }

  const maxSamples = 10_000;
  const stride = Math.max(1, Math.floor(totalPixels / maxSamples));
  let sampled = 0;
  let opaqueCount = 0;
  let lumSum = 0;
  let lumSqSum = 0;

  for (let px = 0; px < totalPixels; px += stride) {
    const offset = px * 4;
    const r = decoded.rgba[offset] ?? 0;
    const g = decoded.rgba[offset + 1] ?? 0;
    const b = decoded.rgba[offset + 2] ?? 0;
    const a = decoded.rgba[offset + 3] ?? 0;
    sampled += 1;
    if (a >= 16) {
      opaqueCount += 1;
    }
    // ITU-R BT.601 感知亮度并乘以不透明度权重
    const alphaNorm = a / 255;
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) * alphaNorm;
    lumSum += lum;
    lumSqSum += lum * lum;
  }

  const opaqueRatio = sampled > 0 ? opaqueCount / sampled : 0;
  const meanLuminance = sampled > 0 ? lumSum / sampled : 0;
  const luminanceVariance =
    sampled > 0 ? Math.max(0, lumSqSum / sampled - meanLuminance * meanLuminance) : 0;

  return {
    width: decoded.width,
    height: decoded.height,
    sampledPixels: sampled,
    opaqueRatio: Number(opaqueRatio.toFixed(4)),
    meanLuminance: Number(meanLuminance.toFixed(2)),
    luminanceVariance: Number(luminanceVariance.toFixed(2)),
    likelyBlank: opaqueRatio < 0.01 || luminanceVariance < 1.0,
  };
}

/**
 * 流式输出复读机实时熔断器（RunawayStreamWatch）：
 * - 严格仅挂载于可见文本（text_delta）与推理流（thinking_delta），严禁挂载于工具调用 JSON 参数以免误杀大型 TileMap 数组；
 * - 满 16,000 字符起检，取末尾 64 KiB 滑动窗口执行 O(N) 锚点周期匹配 + 唯一行占比 <= 0.5 双重核验。
 */
export class RunawayStreamWatch {
  readonly #minTriggerChars: number;
  readonly #tailWindowChars: number;
  readonly #checkIntervalChars: number;
  #buffer = "";
  #charsSinceLastCheck = 0;
  #triggered = false;

  constructor(options?: {
    readonly minTriggerChars?: number;
    readonly tailWindowChars?: number;
    readonly checkIntervalChars?: number;
  }) {
    this.#minTriggerChars = options?.minTriggerChars ?? 16_000;
    this.#tailWindowChars = options?.tailWindowChars ?? 65_536;
    this.#checkIntervalChars = options?.checkIntervalChars ?? 1_024;
  }

  get triggered(): boolean {
    return this.#triggered;
  }

  /** 喂入增量文本并返回是否检测到失控周期性复读 */
  feed(delta: string): boolean {
    if (this.#triggered || !delta) return this.#triggered;
    this.#buffer += delta;
    if (this.#buffer.length > this.#tailWindowChars * 2) {
      this.#buffer = this.#buffer.slice(-this.#tailWindowChars);
    }
    this.#charsSinceLastCheck += delta.length;

    if (
      this.#buffer.length < this.#minTriggerChars ||
      this.#charsSinceLastCheck < this.#checkIntervalChars
    ) {
      return false;
    }
    this.#charsSinceLastCheck = 0;

    const tail = this.#buffer.slice(-this.#tailWindowChars);
    if (detectPeriodicRunawayTail(tail)) {
      this.#triggered = true;
      return true;
    }
    return false;
  }
}

function detectPeriodicRunawayTail(tail: string): boolean {
  // 1. 多行结构检查唯一行占比（正常批量配表每行 ID/数值不同，唯一行占比 > 0.5 豁免误杀）
  const lines = tail.split(/\r?\n/u).filter((l) => l.trim().length > 0);
  if (lines.length >= 16) {
    const uniqueRatio = new Set(lines).size / lines.length;
    if (uniqueRatio > 0.5) {
      return false;
    }
  }

  // 2. O(N) 尾部锚点周期重复检测：取末尾 160 字符作为锚点，检验是否连续紧密重复 >= 8 次
  const anchorLen = 160;
  if (tail.length < anchorLen * 8) return false;
  const anchor = tail.slice(-anchorLen);
  let occurrences = 0;
  let searchPos = tail.length - anchorLen;
  while (searchPos >= 0) {
    const idx = tail.lastIndexOf(anchor, searchPos);
    if (idx < 0) break;
    occurrences += 1;
    if (occurrences >= 8) {
      // 校验最近 8 次出现覆盖的跨度足够紧凑（重复体占比 >= 70%）
      const span = tail.length - idx;
      const periodEstimate = span / occurrences;
      if (periodEstimate <= 2048) {
        return true;
      }
    }
    if (idx === 0) break;
    searchPos = idx - 1;
  }
  return false;
}

/** 重复无效工具调用循环熔断器（阈值 [3, 5, 8] 渐进提醒至硬阻断） */
export class RepeatToolLoopBreaker {
  #lastSignature = "";
  #consecutiveCount = 0;

  recordCall(toolName: string, args: unknown): {
    readonly count: number;
    readonly action: "allow" | "warn" | "block";
    readonly message?: string;
  } {
    const sig = `${toolName}::${createHash("sha256").update(JSON.stringify(args ?? {})).digest("hex").slice(0, 16)}`;
    if (sig === this.#lastSignature) {
      this.#consecutiveCount += 1;
    } else {
      this.#lastSignature = sig;
      this.#consecutiveCount = 1;
    }

    if (this.#consecutiveCount >= 8) {
      return {
        count: this.#consecutiveCount,
        action: "block",
        message: `[LOOP CIRCUIT BREAKER] Tool "${toolName}" was invoked ${String(this.#consecutiveCount)} times consecutively with identical arguments. Execution blocked; change strategy or inspect error root cause.`,
      };
    }
    if (this.#consecutiveCount === 3 || this.#consecutiveCount === 5) {
      return {
        count: this.#consecutiveCount,
        action: "warn",
        message: `[REPEAT TOOL REMINDER] You have called "${toolName}" ${String(this.#consecutiveCount)} times in a row with identical arguments. Verify whether a different approach is needed.`,
      };
    }
    return { count: this.#consecutiveCount, action: "allow" };
  }
}

/** 超长非读取类工具输出落盘管理器（SpillManager） */
export class ToolOutputSpillManager {
  async maybeSpillToolOutput(params: {
    readonly projectStoragePath: string;
    readonly toolName: string;
    readonly outputText: string;
    readonly thresholdBytes?: number;
  }): Promise<{
    readonly spilled: boolean;
    readonly projectedText: string;
    readonly spillId?: string;
  }> {
    if (isReadToolExemptFromSpill(params.toolName)) {
      return { spilled: false, projectedText: params.outputText };
    }
    const threshold = params.thresholdBytes ?? SPILL_DEFAULTS.thresholdBytes;
    const rawBytes = Buffer.byteLength(params.outputText, "utf8");
    if (rawBytes <= threshold) {
      return { spilled: false, projectedText: params.outputText };
    }

    const spillId = `spill_${randomUUID().slice(0, 12)}`;
    const spillsDir = path.join(params.projectStoragePath, "spills");
    await mkdir(spillsDir, { recursive: true });

    const cappedText =
      rawBytes > SPILL_DEFAULTS.maxSingleSpillBytes
        ? Buffer.from(params.outputText, "utf8")
            .subarray(0, SPILL_DEFAULTS.maxSingleSpillBytes)
            .toString("utf8")
        : params.outputText;

    await writeFile(path.join(spillsDir, `${spillId}.txt`), cappedText, "utf8");
    const totalLines = cappedText.split(/\r?\n/u).length;
    const head = cappedText.slice(0, SPILL_DEFAULTS.headExcerptChars);
    const tail = cappedText.slice(-SPILL_DEFAULTS.tailExcerptChars);

    const projectedText = [
      `[SPILLED TOOL OUTPUT: id="${spillId}", bytes=${String(rawBytes)}, lines=${String(totalLines)}]`,
      `--- HEAD EXCERPT ---`,
      head,
      `--- TAIL EXCERPT ---`,
      tail,
      `[Use tool "meowa_read_spilled_output" with spillId="${spillId}" and startLine/endLine to inspect specific sections.]`,
    ].join("\n");

    return { spilled: true, projectedText, spillId };
  }

  async readSpilledRange(params: {
    readonly projectStoragePath: string;
    readonly spillId: string;
    readonly startLine?: number;
    readonly endLine?: number;
  }): Promise<string> {
    const safeId = params.spillId.replace(/[^a-zA-Z0-9_-]/gu, "");
    const fullPath = path.join(params.projectStoragePath, "spills", `${safeId}.txt`);
    if (!existsSync(fullPath)) {
      throw new Error(`Spilled output not found: ${safeId}`);
    }
    const lines = (await readFile(fullPath, "utf8")).split(/\r?\n/u);
    const start = Math.max(1, params.startLine ?? 1);
    const end = Math.min(lines.length, Math.max(start, params.endLine ?? start + 199));
    return lines
      .slice(start - 1, end)
      .map((line, idx) => `${String(start + idx)}: ${line}`)
      .join("\n");
  }
}

export interface SessionImageCandidate {
  readonly imageId: string;
  readonly messageIndex: number;
  readonly sourceKind: "user_attachment" | "playtest_observation";
  readonly mimeType: string;
  readonly base64Data: string;
}

interface PersistedImageOffloadLedger {
  readonly version: 1;
  readonly branchEpoch: number;
  /** imageId -> { casSha256, mimeType, byteLength }（严格绑定当前 projectId + conversationId + branchEpoch 防跨工程越权召回） */
  readonly offloaded: Record<
    string,
    { readonly casSha256: string; readonly mimeType: string; readonly byteLength: number }
  >;
}

/**
 * 持久化分支级高低水位批量滞回图像淘汰与按需召回投影器（PlaytestImageOffloader + recall_image）：
 * 1. 未超 20MiB / 64 张高水位时零淘汰，保持历史消息前缀 100% 字节稳定命中 Prompt Cache；
 * 2. 一旦超过高水位，一次性批量淘汰最老的试玩截图直至回落到 <= 10MiB / <= 32 张低水位，并将决策持久化至会话账本（后续数十轮无需再次改动前缀！）；
 * 3. 严格保护最新一条用户消息附图 + 最近 2 次试玩观测；若仅受保护图像已超 32MiB 单请求硬上限，立即本地快败拒绝发送；
 * 4. 暴露绑定 (projectId, conversationId, branchEpoch) 权限校验的 recallImage 供模型按需回看历史关键帧。
 */
export class HysteresisImageOffloader {
  constructor(private readonly cas: ImmutableCasStore) {}

  async projectImagesWithHysteresis(params: {
    readonly projectStoragePath: string;
    readonly conversationId: string;
    readonly branchEpoch?: number;
    readonly latestUserMessageIndex: number;
    readonly images: readonly SessionImageCandidate[];
    readonly highWatermarkBytes?: number;
    readonly lowWatermarkBytes?: number;
    readonly highWatermarkCount?: number;
    readonly lowWatermarkCount?: number;
    readonly hardCeilingBytes?: number;
  }): Promise<{
    readonly retainedImageIds: ReadonlySet<string>;
    readonly newlyOffloadedIds: readonly string[];
    readonly activeBytes: number;
    readonly activeCount: number;
  }> {
    const highBytes = params.highWatermarkBytes ?? IMAGE_BUDGET_DEFAULTS.highWatermarkBytes;
    const lowBytes = params.lowWatermarkBytes ?? IMAGE_BUDGET_DEFAULTS.lowWatermarkBytes;
    const highCount = params.highWatermarkCount ?? IMAGE_BUDGET_DEFAULTS.highWatermarkCount;
    const lowCount = params.lowWatermarkCount ?? IMAGE_BUDGET_DEFAULTS.lowWatermarkCount;
    const hardCeiling = params.hardCeilingBytes ?? IMAGE_BUDGET_DEFAULTS.hardCeilingBytes;
    const branchEpoch = params.branchEpoch ?? 1;

    const state = await this.#loadLedger(
      params.projectStoragePath,
      params.conversationId,
      branchEpoch,
    );

    // 确定受保护图像集合：最新用户消息中的附图 + 最近 2 条带图试玩观测
    const playtestMsgIndices = [
      ...new Set(
        params.images
          .filter((img) => img.sourceKind === "playtest_observation")
          .map((img) => img.messageIndex),
      ),
    ].sort((a, b) => a - b);
    const protectedPlaytestMsgSet = new Set(
      playtestMsgIndices.slice(-IMAGE_BUDGET_DEFAULTS.protectedRecentPlaytestObservations),
    );

    const isProtected = (img: SessionImageCandidate): boolean =>
      (img.sourceKind === "user_attachment" &&
        img.messageIndex === params.latestUserMessageIndex) ||
      (img.sourceKind === "playtest_observation" && protectedPlaytestMsgSet.has(img.messageIndex));

    const byteSizes = new Map<string, number>();
    let protectedBytes = 0;
    for (const img of params.images) {
      const bytes = Math.floor((img.base64Data.length * 3) / 4);
      byteSizes.set(img.imageId, bytes);
      if (isProtected(img)) {
        protectedBytes += bytes;
      }
    }

    if (protectedBytes > hardCeiling) {
      throw new Error(
        `IMAGE_HARD_CEILING_EXCEEDED: Protected images alone (${String(protectedBytes)} bytes) exceed single-request hard limit (${String(hardCeiling)} bytes).`,
      );
    }

    // 先应用历史已持久化的卸载决策，保证前缀稳定不反复漂移
    let active = params.images.filter((img) => !(img.imageId in state.offloaded));
    let activeBytes = active.reduce((sum, img) => sum + (byteSizes.get(img.imageId) ?? 0), 0);
    const newlyOffloadedIds: string[] = [];

    if (activeBytes > highBytes || active.length > highCount) {
      // 按消息顺序从老到新批量淘汰非保护图像，直至同时低于低水位字节数与张数
      for (const candidate of active) {
        if (activeBytes <= lowBytes && active.length <= lowCount) {
          break;
        }
        if (isProtected(candidate)) continue;

        const rawBuf = Buffer.from(candidate.base64Data, "base64");
        const stored = await this.cas.storeBytes(rawBuf);
        state.offloaded[candidate.imageId] = {
          casSha256: stored.sha256,
          mimeType: candidate.mimeType,
          byteLength: stored.size,
        };
        newlyOffloadedIds.push(candidate.imageId);
        activeBytes -= byteSizes.get(candidate.imageId) ?? 0;
        active = active.filter((x) => x.imageId !== candidate.imageId);
      }

      await this.#saveLedger(params.projectStoragePath, params.conversationId, state);
    }

    if (activeBytes > hardCeiling) {
      throw new Error(
        `IMAGE_HARD_CEILING_EXCEEDED: Active image payload (${String(activeBytes)} bytes) exceeds hard limit (${String(hardCeiling)} bytes).`,
      );
    }

    return {
      retainedImageIds: new Set(active.map((i) => i.imageId)),
      newlyOffloadedIds,
      activeBytes,
      activeCount: active.length,
    };
  }

  /** 按需召回属于当前项目、当前会话且当前分支纪元的已卸载图像（跨会话/跨分支请求立即拒绝） */
  async recallAuthorizedImage(params: {
    readonly projectStoragePath: string;
    readonly conversationId: string;
    readonly branchEpoch?: number;
    readonly imageId: string;
  }): Promise<{ readonly mimeType: string; readonly base64Data: string; readonly byteLength: number }> {
    const branchEpoch = params.branchEpoch ?? 1;
    const state = await this.#loadLedger(
      params.projectStoragePath,
      params.conversationId,
      branchEpoch,
    );
    const entry = state.offloaded[params.imageId];
    if (!entry) {
      throw new Error(
        `IMAGE_RECALL_DENIED: Image "${params.imageId}" is not registered in the active conversation branch.`,
      );
    }
    const bytes = await this.cas.readBytes(entry.casSha256);
    return {
      mimeType: entry.mimeType,
      base64Data: bytes.toString("base64"),
      byteLength: entry.byteLength,
    };
  }

  async #loadLedger(
    projectStoragePath: string,
    conversationId: string,
    branchEpoch: number,
  ): Promise<{
    version: 1;
    branchEpoch: number;
    offloaded: Record<string, { casSha256: string; mimeType: string; byteLength: number }>;
  }> {
    const file = path.join(projectStoragePath, "image-offload", `${conversationId}.json`);
    try {
      const parsed = JSON.parse(await readFile(file, "utf8")) as PersistedImageOffloadLedger;
      if (parsed.version === 1 && parsed.branchEpoch === branchEpoch) {
        return {
          version: 1,
          branchEpoch,
          offloaded: { ...parsed.offloaded },
        };
      }
    } catch {
      // 首次初始化或分支纪元已递增
    }
    return { version: 1, branchEpoch, offloaded: {} };
  }

  async #saveLedger(
    projectStoragePath: string,
    conversationId: string,
    state: PersistedImageOffloadLedger,
  ): Promise<void> {
    const dir = path.join(projectStoragePath, "image-offload");
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, `${conversationId}.json`);
    const tmp = `${file}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(state, null, 2), "utf8");
    await rename(tmp, file);
  }
}

/**
 * 扫描工作区轻量策划案/画布/数值表索引（仅用于注入用户消息尾部，绝不拼入系统提示词以免修改 GDD 击穿缓存！）
 */
export async function buildGameDesignUserMessageIndex(workspaceRoot: string): Promise<string | null> {
  const parts: string[] = [];
  const gddPath = path.join(workspaceRoot, "design", "gdd.md");
  if (existsSync(gddPath)) {
    const raw = await readFile(gddPath, "utf8").catch(() => "");
    const sha8 = createHash("sha256").update(raw, "utf8").digest("hex").slice(0, 8);
    parts.push(`gdd=design/gdd.md(rev:${sha8})`);
  }

  const dataDir = path.join(workspaceRoot, "data");
  if (existsSync(dataDir)) {
    const files = (await readdir(dataDir).catch(() => [])).filter(
      (f) => f.endsWith(".table.json") || f === "tuning.json",
    );
    if (files.length > 0) {
      parts.push(`tables=[${files.sort().join(",")}]`);
    }
  }

  const boardsDir = path.join(workspaceRoot, PROJECT_PATHS.canvasBoardsDir);
  if (existsSync(boardsDir)) {
    const boards = (await readdir(boardsDir).catch(() => [])).filter((f) => f.endsWith(".json"));
    if (boards.length > 0) {
      parts.push(`boards=[${boards.sort().join(",")}]`);
    }
  }

  if (parts.length === 0) return null;
  return `<game_design_index>${parts.join(" | ")} — Disk files are authoritative; re-read before editing if user edited in workbench.</game_design_index>`;
}

/**
 * 生成零 LLM 成本、防标签闭合逃逸的跨运行时会话交接摘要（供同一会话在内置 Pi 与外部 CLI 间切换时无缝承接上下文）
 */
export function buildDeterministicConversationHandoff(
  items: readonly ThreadItem[],
  maxChars = 12_000,
): string | null {
  if (items.length === 0) return null;
  const escapeTag = (s: string) => s.replaceAll("</conversation-handoff>", "<\\/conversation-handoff>");

  const lines: string[] = ["<conversation-handoff>"];
  const recentMessages = items
    .filter((it) => it.type === "userMessage" || it.type === "assistantMessage")
    .slice(-12);

  for (const msg of recentMessages) {
    if (msg.type === "userMessage") {
      lines.push(`[User]: ${escapeTag(msg.text.slice(0, 600))}`);
    } else if (msg.type === "assistantMessage" && msg.text.trim()) {
      lines.push(
        `[Assistant (${msg.status})]: ${escapeTag(msg.text.slice(0, 600))}`,
      );
    }
  }

  // 提取末尾尚未被成功后续操作消解的工具报错
  const lastToolIdx = items.map((it) => it.type).lastIndexOf("toolCall");
  if (lastToolIdx >= 0) {
    const lastTool = items[lastToolIdx];
    if (lastTool?.type === "toolCall" && lastTool.status === "error") {
      lines.push(
        `[Unresolved Tool Error]: ${escapeTag(lastTool.toolName)} -> ${escapeTag(lastTool.outputPreview ?? "failed")}`,
      );
    }
  }

  const lastAssistant = [...items].reverse().find((it) => it.type === "assistantMessage");
  if (lastAssistant?.type === "assistantMessage" && lastAssistant.status === "cancelled") {
    lines.push("[Notice]: Previous turn was interrupted/cancelled by user.");
  }

  lines.push("</conversation-handoff>");
  const joined = lines.join("\n");
  return joined.length > maxChars ? `${joined.slice(0, maxChars - 26)}\n</conversation-handoff>` : joined;
}

/**
 * 组装用户消息边界上下文信封（所有随回合变化的模式指令、恢复通知、跨运行时交接与 GDD 版本索引均置于此处，确保系统提示词 100% 字节恒定！）
 */
export function wrapUserPromptWithTurnEnvelope(params: {
  readonly rawUserPrompt: string;
  readonly mode: PromptMode;
  readonly previousMode?: PromptMode;
  readonly restoreNoticeCommitSeq?: number;
  readonly crossRuntimeHandoff?: string | null;
  readonly gameDesignIndex?: string | null;
}): string {
  const prefixes: string[] = [];

  if (params.mode === "plan") {
    prefixes.push(
      "<mode_switch>PLAN_ONLY: Read-only exploration and architecture planning. Mutating tools and shell commands are strictly blocked by the host.</mode_switch>",
    );
  } else if (params.mode === "review" && params.previousMode !== "review") {
    prefixes.push(
      "<mode_switch>REQUEST_REVIEW: File edits, shell commands, and mutating tools require explicit user review before execution. Keep actions focused and clear.</mode_switch>",
    );
  } else if (
    (params.mode === "full-access" || params.mode === "default") &&
    (params.previousMode === "plan" || params.previousMode === "review")
  ) {
    prefixes.push(
      "<mode_switch>FULL_ACCESS: Mutating and verification tools are active without per-action review prompts.</mode_switch>",
    );
  }

  if (params.restoreNoticeCommitSeq !== undefined) {
    prefixes.push(
      `<workspace-restore-notice commitSeq="${String(params.restoreNoticeCommitSeq)}">Workspace files were rolled back via Undo to revision #${String(params.restoreNoticeCommitSeq)}. Do NOT trust earlier file excerpts in history; re-read current disk files before editing.</workspace-restore-notice>`,
    );
  }

  if (params.crossRuntimeHandoff) {
    prefixes.push(params.crossRuntimeHandoff);
  }

  const suffixes: string[] = [];
  if (params.gameDesignIndex) {
    suffixes.push(params.gameDesignIndex);
  }

  return [
    ...(prefixes.length > 0 ? [`${prefixes.join("\n")}\n`] : []),
    params.rawUserPrompt,
    ...(suffixes.length > 0 ? [`\n${suffixes.join("\n")}`] : []),
  ].join("\n");
}

/**
 * 80% 上下文预算结构化压缩钉住头构造器（强制保留目标验收标准、活跃场景/配表图摘要与最新未解决错误三要素）
 */
export function buildPinnedCompactionAnchor(params: {
  readonly goalAndCriteria: string;
  readonly activeGraphSummary: string;
  readonly latestUnresolvedError?: string;
}): string {
  return [
    "[PINNED GAME HARNESS CONTEXT]",
    `1. Goal & Acceptance Criteria: ${params.goalAndCriteria.trim() || "Maintain playable, zero-error game state."}`,
    `2. Active Scene & Data Graph: ${params.activeGraphSummary.trim() || "None indexed yet."}`,
    `3. Latest Unresolved Diagnostic: ${params.latestUnresolvedError?.trim() || "None."}`,
  ].join("\n");
}
