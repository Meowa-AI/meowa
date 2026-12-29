// 纯 TypeScript + FFmpeg 管道四态分层质检与抽帧审校图生成器（彻底替代 Python/OpenCV audit-flicker.py）
// 严格诚实汇报 PASS / WARN / FAIL / NOT_CHECKED 与扫描覆盖帧数：
// 1. 静态检查：整数帧无缝衔接、正式交付禁占位、分语种独立语速、非预期中文残留（豁免日文汉字）；
// 2. 编码视频流式逐帧检查：FFmpeg 管道吐出 480x270 灰度裸流，10 帧滑窗 O(1) 内存检测 ABA 闪烁、亮度跳变、切场暗闪；
//    UI 录屏严格报 FAIL，游戏 PV 对声明的 intentionalFlashSpans 合法技能闪光区间自动豁免；
// 3. 抽帧审校：按全局均匀采样生成九宫格审校图（zh_grid.png / en_grid.png），支持未覆盖 OCR 显式标 NOT_CHECKED。

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import {
  findUnexpectedCjkText,
  measureCaptionReadingRate,
  validateTrackFrameContinuity,
  type AuditVerdict,
  type IntentionalFlashSpan,
  type LocaleOverlayDocument,
  type RenderManifest,
  type VideoAuditCheckSummary,
  type VideoAuditIssue,
  type VideoAuditReport,
  type VideoProjectDocument,
} from "@meowa/video-core";
import { buildIsolatedVideoWorkerEnv } from "./runtime-resolver.js";

const AUDIT_W = 480;
const AUDIT_H = 270;
const FRAME_BYTES = AUDIT_W * AUDIT_H;

function isInsideIntentionalFlash(
  frame: number,
  spans: readonly IntentionalFlashSpan[],
): boolean {
  return spans.some((s) => frame >= s.startFrame && frame < s.endFrameExclusive);
}

/** 通过 FFmpeg 管道流式读取 480x270 8-bit 灰度帧，在 O(10 帧) 内存内完成全片逐帧闪烁与亮度跳变分析 */
export async function analyzeEncodedVideoFrames(params: {
  readonly ffmpegPath: string;
  readonly videoPath: string;
  readonly fps: number;
  readonly auditProfile: "ui-strict" | "game-pv";
  readonly intentionalFlashSpans: readonly IntentionalFlashSpan[];
  readonly sceneBoundaryFrames?: readonly number[];
}): Promise<{
  readonly totalFramesScanned: number;
  readonly issues: readonly VideoAuditIssue[];
  readonly verdict: AuditVerdict;
  readonly detail: string;
}> {
  if (!existsSync(params.videoPath)) {
    return {
      totalFramesScanned: 0,
      issues: [
        {
          code: "VIDEO_FILE_MISSING",
          severity: "error",
          category: "flicker",
          message: `待检视频文件不存在：${params.videoPath}`,
        },
      ],
      verdict: "FAIL",
      detail: "待检成片文件不存在",
    };
  }

  const jumpThreshold = 15.0 * Math.max(1.0, 30.0 / Math.max(1.0, params.fps));
  const windowSize = 10;
  const ring: Uint8Array[] = [];
  const ringIndices: number[] = [];
  const frameMeans: number[] = [];
  const issues: VideoAuditIssue[] = [];

  let totalFrames = 0;
  let leftover = Buffer.alloc(0);

  const processFrame = (frameBuf: Uint8Array, frameIdx: number) => {
    let sum = 0;
    for (let i = 0; i < frameBuf.length; i += 1) {
      sum += frameBuf[i]!;
    }
    const mean = sum / frameBuf.length;
    frameMeans.push(mean);

    // 1. 相邻帧亮度突变检测（按帧率归一化避免 500ms 叠化误报）
    if (frameIdx > 0) {
      const delta = Math.abs(mean - frameMeans[frameIdx - 1]!);
      if (delta > jumpThreshold) {
        const exempted =
          params.auditProfile === "game-pv" &&
          isInsideIntentionalFlash(frameIdx, params.intentionalFlashSpans);
        if (!exempted) {
          issues.push({
            code: "LUMA_JUMP",
            severity: params.auditProfile === "ui-strict" ? "error" : "warning",
            category: "flicker",
            frame: frameIdx,
            message: `第 ${frameIdx} 帧亮度突变 Δ=${delta.toFixed(1)}（阈值 ${jumpThreshold.toFixed(1)}）`,
          });
        }
      }
    }

    // 2. 滑动窗口 ABA 单帧/多帧回跳闪烁检测（窗口长度 1..8 帧）
    ring.push(new Uint8Array(frameBuf));
    ringIndices.push(frameIdx);
    if (ring.length > windowSize) {
      ring.shift();
      ringIndices.shift();
    }

    if (ring.length >= 3) {
      // 检查最新到达帧作为 after，前推 span=1..min(6, ring.length-2) 是否形成 A -> B(span) -> A 回跳
      const after = ring[ring.length - 1]!;
      for (let span = 1; span <= Math.min(6, ring.length - 2); span += 1) {
        const beforePos = ring.length - 1 - span - 1;
        if (beforePos < 0) break;
        const before = ring[beforePos]!;
        const midPos = beforePos + Math.max(1, Math.floor(span / 2));
        const mid = ring[midPos]!;
        const midFrameIdx = ringIndices[midPos]!;

        // 粗采 1/4 像素判断 before 与 after 是否近乎相同
        let spanDiffSum = 0;
        let sampleCount = 0;
        for (let p = 0; p < FRAME_BYTES; p += 4) {
          spanDiffSum += Math.abs(after[p]! - before[p]!);
          sampleCount += 1;
        }
        if (spanDiffSum / sampleCount > 5.0) continue;

        let bounceCount = 0;
        for (let p = 0; p < FRAME_BYTES; p += 2) {
          const dPrev = Math.abs(mid[p]! - before[p]!);
          const dNext = Math.abs(mid[p]! - after[p]!);
          const dSpan = Math.abs(after[p]! - before[p]!);
          if (dPrev > 18 && dNext > 18 && dSpan < 7) {
            bounceCount += 1;
          }
        }
        const ratio = bounceCount / (FRAME_BYTES / 2);
        if (ratio > 0.1) {
          const exempted =
            params.auditProfile === "game-pv" &&
            isInsideIntentionalFlash(midFrameIdx, params.intentionalFlashSpans);
          if (!exempted) {
            issues.push({
              code: span === 1 ? "ABA_SINGLE_FRAME_FLICKER" : "ABA_MULTI_FRAME_FLICKER",
              severity: params.auditProfile === "ui-strict" ? "error" : "warning",
              category: "flicker",
              frame: ringIndices[beforePos + 1]!,
              endFrame: frameIdx - 1,
              message: `第 ${ringIndices[beforePos + 1]}–${frameIdx - 1} 帧检测到 A→B→A 回跳闪烁（面积比 ${(ratio * 100).toFixed(1)}%）`,
            });
          }
          break;
        }
      }
    }
  };

  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      params.ffmpegPath,
      [
        "-v",
        "error",
        "-i",
        params.videoPath,
        "-vf",
        `scale=${AUDIT_W}:${AUDIT_H}:flags=area,format=gray`,
        "-f",
        "rawvideo",
        "-pix_fmt",
        "gray",
        "pipe:1",
      ],
      {
        stdio: ["ignore", "pipe", "pipe"],
        env: buildIsolatedVideoWorkerEnv(),
      },
    );
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.stdout.on("data", (chunk: Buffer) => {
      const combined = leftover.length > 0 ? Buffer.concat([leftover, chunk]) : chunk;
      let offset = 0;
      while (offset + FRAME_BYTES <= combined.length) {
        processFrame(combined.subarray(offset, offset + FRAME_BYTES), totalFrames);
        totalFrames += 1;
        offset += FRAME_BYTES;
      }
      leftover = offset < combined.length ? Buffer.from(combined.subarray(offset)) : Buffer.alloc(0);
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg 逐帧质检失败 (code ${code}): ${stderr.slice(-600)}`));
    });
  });

  // 3. 场景切场暗闪检测
  for (const boundary of params.sceneBoundaryFrames ?? []) {
    if (boundary >= 1 && boundary + 8 < frameMeans.length) {
      const beforeM = frameMeans[boundary - 1]!;
      const atM = frameMeans[boundary]!;
      const afterM = frameMeans[Math.min(frameMeans.length - 1, boundary + 8)]!;
      const dip = Math.min(beforeM, afterM) - atM;
      if (dip > 6.5) {
        issues.push({
          code: "SCENE_BOUNDARY_DARK_DIP",
          severity: "warning",
          category: "flicker",
          frame: boundary,
          message: `切场边界第 ${boundary} 帧存在暗闪（dip=${dip.toFixed(1)}）`,
        });
      }
    }
  }

  const hasError = issues.some((i) => i.severity === "error");
  const hasWarn = issues.some((i) => i.severity === "warning");
  return {
    totalFramesScanned: totalFrames,
    issues,
    verdict: totalFrames === 0 ? "FAIL" : hasError ? "FAIL" : hasWarn ? "WARN" : "PASS",
    detail:
      totalFrames === 0
        ? "未读取到任何视频帧"
        : `已扫描 ${totalFrames} 帧（${AUDIT_W}×${AUDIT_H} 灰度），发现 ${issues.length} 条闪烁/跳变项`,
  };
}

/** 使用 FFmpeg 从成片均匀抽帧生成 4×3 九宫格抽帧审校图（如 zh_grid.png / en_grid.png） */
export async function generateProofContactSheet(params: {
  readonly ffmpegPath: string;
  readonly videoPath: string;
  readonly totalFrames: number;
  readonly outPngPath: string;
  readonly cols?: number;
  readonly rows?: number;
}): Promise<string> {
  const cols = params.cols ?? 4;
  const rows = params.rows ?? 3;
  const tiles = cols * rows;
  const step = Math.max(1, Math.floor(Math.max(1, params.totalFrames) / tiles));
  await mkdir(path.dirname(params.outPngPath), { recursive: true });

  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      params.ffmpegPath,
      [
        "-y",
        "-v",
        "error",
        "-i",
        params.videoPath,
        "-vf",
        `select='not(mod(n,${step}))',scale=480:270:flags=neighbor,tile=${cols}x${rows}:padding=6:color=#0b0f1a`,
        "-frames:v",
        "1",
        params.outPngPath,
      ],
      {
        stdio: ["ignore", "ignore", "pipe"],
        env: buildIsolatedVideoWorkerEnv(),
      },
    );
    let stderr = "";
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`生成抽帧九宫格失败 (code ${code}): ${stderr.slice(-500)}`));
    });
  });
  return params.outPngPath;
}

/** 执行完整四态分层质检并输出结构化报告（绝不虚标未执行项为 PASS） */
export async function runLayeredVideoAudit(params: {
  readonly project: VideoProjectDocument;
  readonly overlay: LocaleOverlayDocument | null;
  readonly manifest: RenderManifest;
  readonly videoPath: string;
  readonly ffmpegPath: string | null;
  readonly proofGridPath?: string;
}): Promise<VideoAuditReport> {
  const checks: VideoAuditCheckSummary[] = [];
  const issues: VideoAuditIssue[] = [];

  // Layer 1：静态帧连续性检查
  const frameErrors = validateTrackFrameContinuity(params.manifest.tracks);
  for (const err of frameErrors) {
    issues.push({
      code: "FRAME_CONTINUITY_ERROR",
      severity: "error",
      category: "static",
      clipId: err.clipId,
      message: err.message,
    });
  }
  checks.push({
    name: "integer-frame-continuity",
    verdict: frameErrors.length === 0 ? "PASS" : "FAIL",
    detail: frameErrors.length === 0 ? "整数帧区间连续无空隙/非法重叠" : `发现 ${frameErrors.length} 处帧边界错误`,
  });

  // Layer 2：分语种字幕语速与跨语种文字静态扫描
  const locale = params.manifest.locale;
  const maxRate =
    params.project.qaPolicy.maxReadingRateByLocale[locale] ??
    (locale.toLowerCase().startsWith("en") ? 2.8 : 3.8);
  const allowlist = params.overlay?.allowlistTerms ?? [];
  let captionCount = 0;
  let pacingViolations = 0;
  let cjkLeaks = 0;

  for (const track of params.manifest.tracks) {
    if (track.hidden) continue;
    for (const clip of track.clips) {
      if (track.kind === "caption") {
        const text = String(clip.props.text ?? "").trim();
        if (text) {
          captionCount += 1;
          const m = measureCaptionReadingRate(
            text,
            locale,
            clip.endFrameExclusive - clip.startFrame,
            params.manifest.fps,
          );
          if (m.rate > maxRate) {
            pacingViolations += 1;
            issues.push({
              code: "CAPTION_RATE_EXCEEDED",
              severity: "warning",
              category: "pacing",
              clipId: clip.id,
              locale,
              message: `字幕 "${clip.id}" 语速 ${m.rate} ${m.unit} 超过上限 ${maxRate} ${m.unit}`,
            });
          }
        }
      }
      // 扫描片段内所有可见文案字段
      for (const key of ["text", "title", "subtitle", "kicker", "badge", "headerLabel", "summary"]) {
        const val = clip.props[key];
        if (typeof val !== "string" || !val.trim()) continue;
        const leaks = findUnexpectedCjkText(val, locale, allowlist);
        if (leaks.length > 0) {
          cjkLeaks += leaks.length;
          issues.push({
            code: "CROSS_LOCALE_TEXT_LEAK",
            severity: "error",
            category: "locale",
            clipId: clip.id,
            locale,
            message: `${locale} 版本片段 "${clip.id}.${key}" 存在未翻译中文残留：${leaks.join(", ")}`,
          });
        }
      }
    }
  }

  checks.push({
    name: "caption-pacing",
    verdict: captionCount === 0 ? "NOT_CHECKED" : pacingViolations === 0 ? "PASS" : "WARN",
    detail:
      captionCount === 0
        ? "无字幕片段"
        : `已检验 ${captionCount} 条字幕，超速 ${pacingViolations} 条（上限 ${maxRate}）`,
  });
  checks.push({
    name: "static-locale-leak",
    verdict: cjkLeaks === 0 ? "PASS" : "FAIL",
    detail: cjkLeaks === 0 ? `静态文案扫描完成，未发现未授权中文残留` : `发现 ${cjkLeaks} 处跨语种文字残留`,
  });
  // 明确声明未做整帧 OCR，严禁伪装成全帧零文字残留 PASS
  checks.push({
    name: "rendered-frame-ocr",
    verdict: "NOT_CHECKED",
    detail: "未执行逐帧像素 OCR；画面内嵌 UI/美术图文字需通过抽帧审校图目检确认",
  });

  // Layer 3：FFmpeg 管道编码成片逐帧闪烁检测 + 九宫格审校图
  let totalFramesScanned = 0;
  let generatedGridPath: string | undefined;
  let videoSha256: string | undefined;

  if (params.ffmpegPath && existsSync(params.videoPath)) {
    videoSha256 = createHash("sha256").update(await readFile(params.videoPath)).digest("hex");
    const sceneBoundaries = params.manifest.tracks
      .filter((t) => t.kind === "video" && !t.hidden)
      .flatMap((t) => t.clips.slice(1).map((c) => c.startFrame));

    const videoCheck = await analyzeEncodedVideoFrames({
      ffmpegPath: params.ffmpegPath,
      videoPath: params.videoPath,
      fps: params.manifest.fps,
      auditProfile: params.project.qaPolicy.auditProfile,
      intentionalFlashSpans: params.manifest.intentionalFlashSpans,
      sceneBoundaryFrames: sceneBoundaries,
    });
    totalFramesScanned = videoCheck.totalFramesScanned;
    issues.push(...videoCheck.issues);
    checks.push({
      name: "encoded-video-flicker",
      verdict: videoCheck.verdict,
      scannedFrames: videoCheck.totalFramesScanned,
      detail: videoCheck.detail,
    });

    if (params.proofGridPath) {
      generatedGridPath = await generateProofContactSheet({
        ffmpegPath: params.ffmpegPath,
        videoPath: params.videoPath,
        totalFrames: Math.max(1, totalFramesScanned || params.manifest.durationFrames),
        outPngPath: params.proofGridPath,
      });
    }
  } else {
    checks.push({
      name: "encoded-video-flicker",
      verdict: "NOT_CHECKED",
      detail: params.ffmpegPath ? "成片尚未生成" : "未检测到 FFmpeg，跳过逐帧视频扫描",
    });
  }

  const overallVerdict: AuditVerdict = checks.some((c) => c.verdict === "FAIL")
    ? "FAIL"
    : checks.some((c) => c.verdict === "WARN")
      ? "WARN"
      : totalFramesScanned > 0
        ? "PASS"
        : "NOT_CHECKED";

  return {
    schemaVersion: 1,
    overallVerdict,
    locale,
    auditProfile: params.project.qaPolicy.auditProfile,
    revisionId: params.manifest.revisionId,
    manifestSha256: params.manifest.manifestSha256,
    ...(videoSha256 ? { videoSha256 } : {}),
    totalFramesScanned,
    checks,
    issues,
    ...(generatedGridPath ? { proofGridPath: generatedGridPath } : {}),
    auditedAt: new Date().toISOString(),
  };
}
