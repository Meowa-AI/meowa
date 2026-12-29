// 整数帧统一时间轴编译器、确定性 2D 舞台帧求值烘焙、声明式 Patch 与多语种语速/过期校验
// 100% 浏览器/Node 同构纯 TypeScript（零 node:* 依赖），彻底根治旧版 Math.round(ms) 造成的 1 帧空隙/重叠暗闪，
// 并保证 Remotion 并行乱序渲染的 100% 确定性。

import type {
  ActorActionEvent,
  ActorProfile,
  LocaleOverlayDocument,
  PerformanceSpecDocument,
  ShotPlanDocument,
  SlotRegistryDocument,
  VideoClip,
  VideoFps,
  VideoProjectDocument,
  VideoProjectPatchOp,
  VideoTrack,
} from "./schema.js";
import { assertVideoProjectSecurity } from "./security.js";

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** 零依赖纯 JS/TS 同构 SHA-256（兼容浏览器、Remotion Webpack 与 Node.js） */
export function sha256Utf8Hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  dv.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = dv.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15]!;
      const w2 = w[i - 2]!;
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, "0"))
    .join("");
}

/** 生成轻量稳定 SHA-256 哈希（用于译文原文过期检测与时间轴指纹） */
export function computeStableJsonSha256(value: unknown): string {
  return sha256Utf8Hex(canonicalizeJson(value));
}

function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalizeJson(v)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalizeJson(v)}`).join(",")}}`;
}

/**
 * 将连续切点毫秒数组按“共享切点”转为无空隙、无重叠的左闭右开整数帧区间，
 * 供导入旧版 studio-remotion 毫秒工程时使用。
 */
export function convertMsSpansToSeamlessFrames(
  spansMs: ReadonlyArray<{ readonly startMs: number; readonly durationMs: number }>,
  fps: VideoFps,
): ReadonlyArray<{ readonly startFrame: number; readonly endFrameExclusive: number }> {
  return spansMs.map((span) => {
    const startFrame = Math.max(0, Math.round((span.startMs / 1000) * fps));
    const endRaw = Math.round(((span.startMs + span.durationMs) / 1000) * fps);
    return {
      startFrame,
      endFrameExclusive: Math.max(startFrame + 1, endRaw),
    };
  });
}

/** 计算整片总帧数（整数帧，至少 1 帧） */
export function computeTotalFrames(tracks: readonly VideoTrack[]): number {
  let maxEnd = 0;
  for (const track of tracks) {
    if (track.hidden) continue;
    for (const clip of track.clips) {
      if (clip.endFrameExclusive > maxEnd) {
        maxEnd = clip.endFrameExclusive;
      }
    }
  }
  return Math.max(1, maxEnd);
}

/** 校验轨道内整数帧合法性（严格左闭右开、同轨无意外非转场重叠） */
export function validateTrackFrameContinuity(
  tracks: readonly VideoTrack[],
): ReadonlyArray<{ readonly trackId: string; readonly clipId: string; readonly message: string }> {
  const errors: Array<{ trackId: string; clipId: string; message: string }> = [];
  for (const track of tracks) {
    const sorted = [...track.clips].sort((a, b) => a.startFrame - b.startFrame);
    for (let i = 0; i < sorted.length; i += 1) {
      const clip = sorted[i]!;
      if (!Number.isInteger(clip.startFrame) || !Number.isInteger(clip.endFrameExclusive)) {
        errors.push({
          trackId: track.id,
          clipId: clip.id,
          message: `片段帧区间必须为整数 [${clip.startFrame}, ${clip.endFrameExclusive})`,
        });
      }
      if (clip.startFrame < 0 || clip.endFrameExclusive <= clip.startFrame) {
        errors.push({
          trackId: track.id,
          clipId: clip.id,
          message: `非法帧区间 [${clip.startFrame}, ${clip.endFrameExclusive})`,
        });
      }
      if (i > 0) {
        const prev = sorted[i - 1]!;
        const overlap = prev.endFrameExclusive - clip.startFrame;
        if (overlap > 0 && track.kind === "video") {
          const expectedOverlap =
            clip.transitionIn && clip.transitionIn.type !== "cut"
              ? clip.transitionIn.durationFrames
              : 0;
          if (overlap !== expectedOverlap) {
            errors.push({
              trackId: track.id,
              clipId: clip.id,
              message: `片段与前段 "${prev.id}" 重叠 ${overlap} 帧，但转场声明为 ${expectedOverlap} 帧（易导致切场暗闪）`,
            });
          }
        }
      }
    }
  }
  return errors;
}

/** 自动对齐主视频轨的转场重叠帧，消除切场空隙与暗闪 */
export function alignVideoTrackTransitions(track: VideoTrack): VideoTrack {
  if (track.kind !== "video" || track.clips.length <= 1) return track;
  const sorted = [...track.clips].sort((a, b) => a.startFrame - b.startFrame);
  const aligned: VideoClip[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const cur = sorted[i]!;
    if (i === 0) {
      aligned.push(cur);
      continue;
    }
    const prev = aligned[i - 1]!;
    const dur = Math.max(1, cur.endFrameExclusive - cur.startFrame);
    const transFrames =
      cur.transitionIn && cur.transitionIn.type !== "cut"
        ? Math.min(cur.transitionIn.durationFrames, Math.max(0, prev.endFrameExclusive - prev.startFrame - 1))
        : 0;
    const expectedStart = Math.max(0, prev.endFrameExclusive - transFrames);
    // 仅当原起点与前段尾部偏差在 ±6 帧内或发生未声明重叠时自动吸附，保留刻意留黑间隙
    const gap = cur.startFrame - expectedStart;
    if (gap !== 0 && (gap < 0 || Math.abs(gap) <= 6)) {
      aligned.push({
        ...cur,
        startFrame: expectedStart,
        endFrameExclusive: expectedStart + dur,
      });
    } else {
      aligned.push(cur);
    }
  }
  return { ...track, clips: aligned };
}

function deepMergeRecord(
  base: Readonly<Record<string, unknown>>,
  patch: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    const cur = out[k];
    if (
      v &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      cur &&
      typeof cur === "object" &&
      !Array.isArray(cur)
    ) {
      out[k] = deepMergeRecord(cur as Record<string, unknown>, v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out;
}

/** 将目标语种覆盖包与语义节拍编译为目标语种的最终整数帧轨道 */
export function compileTracksForLocale(
  project: VideoProjectDocument,
  overlay: LocaleOverlayDocument | null,
): {
  readonly tracks: readonly VideoTrack[];
  readonly totalFrames: number;
  readonly staleClipIds: readonly string[];
} {
  const staleClipIds: string[] = [];
  const nextTracks: VideoTrack[] = project.tracks.map((track) => {
    const nextClips = track.clips.map((clip) => {
      const ov = overlay?.clipOverrides[clip.id];
      if (!ov) return clip;

      // 原文哈希过期检测：中文原文修改后标记目标译文为过期待更新
      const sourceTextHash = computeClipTextSourceHash(clip);
      if (ov.sourceHash && sourceTextHash && ov.sourceHash !== sourceTextHash) {
        staleClipIds.push(clip.id);
      }

      const startFrame = ov.startFrame ?? clip.startFrame;
      let endFrameExclusive = ov.endFrameExclusive ?? clip.endFrameExclusive;
      if (
        overlay?.timingMode === "fit-content" &&
        typeof ov.audioDurationFrames === "number" &&
        ov.audioDurationFrames > 0
      ) {
        const beat = project.semanticBeats.find((b) => b.clipId === clip.id);
        const minHold = beat?.minHoldFrames ?? 0;
        const needed = ov.audioDurationFrames + minHold;
        endFrameExclusive = Math.max(endFrameExclusive, startFrame + needed);
      }

      return {
        ...clip,
        startFrame,
        endFrameExclusive: Math.max(startFrame + 1, endFrameExclusive),
        ...(ov.sourceStartFrame !== undefined ? { sourceStartFrame: ov.sourceStartFrame } : {}),
        ...(ov.assetRef !== undefined ? { assetRef: ov.assetRef } : {}),
        props: ov.props ? deepMergeRecord(clip.props, ov.props) : clip.props,
      };
    });

    const rebuilt: VideoTrack = { ...track, clips: nextClips };
    return project.qaPolicy.autoAlignCrossfadeOverlap ? alignVideoTrackTransitions(rebuilt) : rebuilt;
  });

  return {
    tracks: nextTracks,
    totalFrames: computeTotalFrames(nextTracks),
    staleClipIds,
  };
}

/** 计算单个 Clip 文本内容哈希（供译文过期检测使用） */
export function computeClipTextSourceHash(clip: VideoClip): string | null {
  const textFields: Record<string, unknown> = {};
  for (const key of ["text", "title", "subtitle", "kicker", "badge", "title_prefix", "title_highlight", "title_suffix"]) {
    if (clip.props[key] !== undefined) {
      textFields[key] = clip.props[key];
    }
  }
  if (Object.keys(textFields).length === 0) return null;
  return computeStableJsonSha256(textFields).slice(0, 16);
}

/** 计算多语种字幕阅读速率（中文按有效汉字/标点数，英文按词数，返回数值与单位） */
export function measureCaptionReadingRate(
  text: string,
  locale: string,
  durationFrames: number,
  fps: VideoFps,
): { readonly rate: number; readonly unit: "chars/s" | "words/s"; readonly durationSec: number } {
  const durationSec = Math.max(0.1, durationFrames / fps);
  const clean = text.trim();
  if (locale.toLowerCase().startsWith("en")) {
    const words = clean ? clean.split(/\s+/u).filter(Boolean).length : 0;
    return { rate: Number((words / durationSec).toFixed(2)), unit: "words/s", durationSec };
  }
  const chars = clean.replace(/\s+/gu, "").length;
  return { rate: Number((chars / durationSec).toFixed(2)), unit: "chars/s", durationSec };
}

/** 检测非预期中文字符残留（对中文/日文语种豁免汉字，英文等拉丁语种严格扫描并支持专有名词白名单） */
export function findUnexpectedCjkText(
  text: string,
  locale: string,
  allowlistTerms: readonly string[] = [],
): readonly string[] {
  const lower = locale.toLowerCase();
  if (lower.startsWith("zh") || lower.startsWith("ja")) {
    return [];
  }
  let masked = text;
  for (const term of allowlistTerms) {
    if (term) masked = masked.split(term).join("");
  }
  const matches = masked.match(/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]+/gu);
  return matches ? [...new Set(matches)] : [];
}

/** 将整数帧字幕导出为标准 SRT 文本 */
export function formatSrtFromTracks(tracks: readonly VideoTrack[], fps: VideoFps): string {
  const entries: Array<{ startFrame: number; endFrame: number; text: string }> = [];
  for (const track of tracks) {
    if (track.hidden || track.kind !== "caption") continue;
    for (const clip of track.clips) {
      const text = String(clip.props.text ?? "").trim();
      if (!text) continue;
      entries.push({
        startFrame: clip.startFrame,
        endFrame: clip.endFrameExclusive,
        text,
      });
    }
  }
  entries.sort((a, b) => a.startFrame - b.startFrame);
  return entries
    .map(
      (e, idx) =>
        `${idx + 1}\n${formatSrtTimestamp(Math.round((e.startFrame / fps) * 1000))} --> ${formatSrtTimestamp(Math.round((e.endFrame / fps) * 1000))}\n${e.text}\n`,
    )
    .join("\n");
}

function formatSrtTimestamp(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const hh = Math.floor(clamped / 3600000);
  const mm = Math.floor((clamped % 3600000) / 60000);
  const ss = Math.floor((clamped % 60000) / 1000);
  const rem = clamped % 1000;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")},${String(rem).padStart(3, "0")}`;
}

/** 基于稳定 clipId / shotId 执行原子声明式 Patch（携带 expectedRevision 乐观锁防并发覆盖） */
export function applyVideoProjectPatch(params: {
  readonly project: VideoProjectDocument;
  readonly shotPlan: ShotPlanDocument;
  readonly performance: PerformanceSpecDocument;
  readonly slots: SlotRegistryDocument;
  readonly overlays: Readonly<Record<string, LocaleOverlayDocument>>;
  readonly expectedRevision: number;
  readonly ops: readonly VideoProjectPatchOp[];
  readonly nowIso?: string;
}): {
  readonly project: VideoProjectDocument;
  readonly shotPlan: ShotPlanDocument;
  readonly performance: PerformanceSpecDocument;
  readonly slots: SlotRegistryDocument;
  readonly overlays: Readonly<Record<string, LocaleOverlayDocument>>;
} {
  if (params.project.revision !== params.expectedRevision) {
    throw new Error(
      `修订版本冲突：期望 revision=${params.expectedRevision}，当前实际为 ${params.project.revision}。请重新读取工程后再提交修改。`,
    );
  }

  let project: VideoProjectDocument = structuredClone(params.project);
  let shotPlan: ShotPlanDocument = structuredClone(params.shotPlan);
  let performance: PerformanceSpecDocument = structuredClone(params.performance);
  let slots: SlotRegistryDocument = structuredClone(params.slots);
  const overlays: Record<string, LocaleOverlayDocument> = structuredClone(params.overlays);

  for (const op of params.ops) {
    switch (op.op) {
      case "set-meta": {
        project = {
          ...project,
          ...(op.title !== undefined ? { title: op.title } : {}),
          ...(op.provenance !== undefined ? { provenance: op.provenance } : {}),
          ...(op.locales !== undefined ? { locales: [...op.locales] } : {}),
        };
        break;
      }
      case "upsert-clip": {
        const trackIdx = project.tracks.findIndex((t) => t.id === op.trackId);
        if (trackIdx < 0) {
          throw new Error(`找不到目标轨道 "${op.trackId}"`);
        }
        const tracks = [...project.tracks];
        const targetTrack = tracks[trackIdx]!;
        if (targetTrack.locked) throw new Error(`轨道 "${op.trackId}" 已锁定`);
        const existingIdx = targetTrack.clips.findIndex((c) => c.id === op.clip.id);
        const clips = [...targetTrack.clips];
        if (existingIdx >= 0) clips[existingIdx] = op.clip;
        else clips.push(op.clip);
        clips.sort((a, b) => a.startFrame - b.startFrame);
        tracks[trackIdx] = project.qaPolicy.autoAlignCrossfadeOverlap
          ? alignVideoTrackTransitions({ ...targetTrack, clips })
          : { ...targetTrack, clips };
        project = { ...project, tracks };
        break;
      }
      case "update-clip": {
        let updated = false;
        const tracks = project.tracks.map((track) => {
          const idx = track.clips.findIndex((c) => c.id === op.clipId);
          if (idx < 0) return track;
          if (track.locked) throw new Error(`轨道 "${track.id}" 已锁定`);
          updated = true;
          const clips = [...track.clips];
          const prev = clips[idx]!;
          clips[idx] = {
            ...prev,
            ...op.patch,
            id: prev.id,
            props: op.patch.props ? deepMergeRecord(prev.props, op.patch.props) : prev.props,
          };
          clips.sort((a, b) => a.startFrame - b.startFrame);
          return project.qaPolicy.autoAlignCrossfadeOverlap
            ? alignVideoTrackTransitions({ ...track, clips })
            : { ...track, clips };
        });
        if (!updated) throw new Error(`找不到目标片段 clipId="${op.clipId}"`);
        project = { ...project, tracks };
        break;
      }
      case "delete-clip": {
        let deleted = false;
        const tracks = project.tracks.map((track) => {
          const next = track.clips.filter((c) => c.id !== op.clipId);
          if (next.length !== track.clips.length) {
            if (track.locked) throw new Error(`轨道 "${track.id}" 已锁定`);
            deleted = true;
            return { ...track, clips: next };
          }
          return track;
        });
        if (!deleted) throw new Error(`找不到要删除的片段 clipId="${op.clipId}"`);
        project = { ...project, tracks };
        break;
      }
      case "split-clip": {
        let splitDone = false;
        const tracks = project.tracks.map((track) => {
          const idx = track.clips.findIndex((c) => c.id === op.clipId);
          if (idx < 0) return track;
          if (track.locked) throw new Error(`轨道 "${track.id}" 已锁定`);
          const target = track.clips[idx]!;
          if (
            !Number.isInteger(op.splitFrame) ||
            op.splitFrame <= target.startFrame ||
            op.splitFrame >= target.endFrameExclusive
          ) {
            throw new Error(
              `切分帧 ${op.splitFrame} 超出片段 "${target.id}" 范围 [${target.startFrame}, ${target.endFrameExclusive})`,
            );
          }
          splitDone = true;
          const left: VideoClip = { ...target, endFrameExclusive: op.splitFrame };
          const right: VideoClip = {
            ...structuredClone(target),
            id: op.rightClipId,
            startFrame: op.splitFrame,
            sourceStartFrame: (target.sourceStartFrame ?? 0) + (op.splitFrame - target.startFrame),
            transitionIn: { type: "cut", durationFrames: 0 },
          };
          const clips = [...track.clips];
          clips.splice(idx, 1, left, right);
          return { ...track, clips };
        });
        if (!splitDone) throw new Error(`找不到要切分的片段 clipId="${op.clipId}"`);
        project = { ...project, tracks };
        break;
      }
      case "upsert-shot": {
        const shots = [...shotPlan.shots];
        const idx = shots.findIndex((s) => s.shotId === op.shot.shotId);
        if (idx >= 0) shots[idx] = op.shot;
        else shots.push(op.shot);
        shotPlan = {
          ...shotPlan,
          shots,
          targetTotalFrames: shots.reduce((s, item) => s + item.targetDurationFrames, 0),
        };
        break;
      }
      case "delete-shot": {
        shotPlan = {
          ...shotPlan,
          shots: shotPlan.shots.filter((s) => s.shotId !== op.shotId),
        };
        break;
      }
      case "upsert-performance": {
        performance = {
          ...performance,
          profiles: {
            ...performance.profiles,
            [op.profile.assetId]: op.profile,
          },
        };
        break;
      }
      case "upsert-slot": {
        slots = {
          ...slots,
          slots: {
            ...slots.slots,
            [op.slot.id]: op.slot,
          },
        };
        break;
      }
      case "upsert-locale-overlay": {
        overlays[op.overlay.locale] = op.overlay;
        if (!project.locales.includes(op.overlay.locale)) {
          project = { ...project, locales: [...project.locales, op.overlay.locale] };
        }
        break;
      }
      case "set-intentional-flashes": {
        project = { ...project, intentionalFlashSpans: [...op.spans] };
        break;
      }
      case "set-semantic-beats": {
        project = { ...project, semanticBeats: [...op.beats] };
        break;
      }
    }
  }

  project = {
    ...project,
    revision: project.revision + 1,
    updatedAt: params.nowIso ?? new Date().toISOString(),
  };

  assertVideoProjectSecurity(project);
  return { project, shotPlan, performance, slots, overlays };
}

/** 确定性伪随机生成器（Mulberry32），确保 Remotion 并行乱序帧渲染每次结果逐像素一致 */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 2D 舞台预烘焙单帧状态（纯帧号查找表，避免在渲染时累积状态导致并发乱序错乱） */
export interface BakedGameStageFrame {
  readonly outputFrame: number;
  readonly simulationFrame: number;
  readonly inHitStop: boolean;
  readonly shakeX: number;
  readonly shakeY: number;
  readonly flashIntensity: number;
  readonly triggeredEvents: readonly ActorActionEvent[];
}

/**
 * 预先烘焙 `game-stage-2d` 在 `[0, durationFrames)` 每一输出帧的确定性状态表：
 * - 单条 `impact` 事件自动展开顿帧（冻结 simulationFrame）、确定性震屏与受击闪白；
 * - 同步返回 `intentionalFlashSpans` 供质检层自动豁免合法技能爆光。
 */
export function bakeGameStageFrameLut(params: {
  readonly durationFrames: number;
  readonly fps: VideoFps;
  readonly seed: number;
  readonly clipStartFrame: number;
  readonly scheduledEvents: ReadonlyArray<{
    readonly simFrame: number;
    readonly event: ActorActionEvent;
  }>;
}): {
  readonly lut: readonly BakedGameStageFrame[];
  readonly intentionalFlashSpans: ReadonlyArray<{
    readonly startFrame: number;
    readonly endFrameExclusive: number;
    readonly reason: string;
  }>;
} {
  const duration = Math.max(1, Math.round(params.durationFrames));
  const eventBySimFrame = new Map<number, ActorActionEvent[]>();
  for (const item of params.scheduledEvents) {
    const f = Math.max(0, Math.round(item.simFrame));
    const list = eventBySimFrame.get(f) ?? [];
    list.push(item.event);
    eventBySimFrame.set(f, list);
  }

  const lut: BakedGameStageFrame[] = [];
  const flashSpans: Array<{ startFrame: number; endFrameExclusive: number; reason: string }> = [];
  let simFrame = 0;
  let hitStopRemaining = 0;
  let activeShakeRemaining = 0;
  let activeShakePeak = 0;
  let activeFlashRemaining = 0;
  const triggeredSimFrames = new Set<number>();

  for (let outFrame = 0; outFrame < duration; outFrame += 1) {
    let triggered: ActorActionEvent[] = [];
    if (hitStopRemaining === 0 && !triggeredSimFrames.has(simFrame)) {
      const evs = eventBySimFrame.get(simFrame);
      if (evs && evs.length > 0) {
        triggeredSimFrames.add(simFrame);
        triggered = evs;
        for (const ev of evs) {
          if (ev.hitStopFrames && ev.hitStopFrames > 0) {
            hitStopRemaining = Math.max(hitStopRemaining, Math.round(ev.hitStopFrames));
          }
          if (ev.shakePx && ev.shakePx > 0) {
            activeShakeRemaining = Math.max(activeShakeRemaining, 8);
            activeShakePeak = Math.max(activeShakePeak, ev.shakePx);
          }
          if (ev.type === "impact" || ev.type === "flash") {
            const flashDur = Math.max(3, Math.round(ev.hitStopFrames ?? 3));
            activeFlashRemaining = Math.max(activeFlashRemaining, flashDur);
            flashSpans.push({
              startFrame: params.clipStartFrame + outFrame,
              endFrameExclusive: params.clipStartFrame + outFrame + flashDur,
              reason: `game-stage-2d:${ev.type}@sim${simFrame}`,
            });
          }
        }
      }
    }
    const inHitStop = hitStopRemaining > 0;

    const rng = seededRandom((params.seed ^ Math.imul(outFrame + 1, 2654435761)) >>> 0);
    const shakeDecay = activeShakeRemaining > 0 ? activeShakeRemaining / 8 : 0;
    const shakeX =
      activeShakeRemaining > 0 ? Math.round((rng() * 2 - 1) * activeShakePeak * shakeDecay) : 0;
    const shakeY =
      activeShakeRemaining > 0 ? Math.round((rng() * 2 - 1) * activeShakePeak * shakeDecay) : 0;
    const flashIntensity = activeFlashRemaining > 0 ? Math.min(0.65, activeFlashRemaining * 0.18) : 0;

    lut.push({
      outputFrame: outFrame,
      simulationFrame: simFrame,
      inHitStop,
      shakeX,
      shakeY,
      flashIntensity,
      triggeredEvents: triggered,
    });

    if (hitStopRemaining > 0) {
      hitStopRemaining -= 1;
    } else {
      simFrame += 1;
    }
    if (activeShakeRemaining > 0) activeShakeRemaining -= 1;
    if (activeFlashRemaining > 0) activeFlashRemaining -= 1;
  }

  return { lut, intentionalFlashSpans: flashSpans };
}

/** 计算给定模拟帧下角色当前应展示的精灵表帧索引（整数帧确定性求值） */
export function evaluateActorSpriteFrame(
  actor: ActorProfile,
  actionName: string,
  simFrame: number,
  stageFps: VideoFps,
): { readonly spriteIndex: number; readonly actionFrameIndex: number } {
  const action = actor.actions[actionName] ?? Object.values(actor.actions)[0];
  if (!action || action.frames.length === 0) {
    return { spriteIndex: 0, actionFrameIndex: 0 };
  }
  const rawIndex = Math.floor((Math.max(0, simFrame) * action.fps) / stageFps);
  const actionFrameIndex = action.loop
    ? rawIndex % action.frames.length
    : Math.min(action.frames.length - 1, rawIndex);
  return {
    spriteIndex: action.frames[actionFrameIndex] ?? 0,
    actionFrameIndex,
  };
}
