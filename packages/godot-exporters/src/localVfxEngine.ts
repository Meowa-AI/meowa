// 端侧本地零网络游戏战斗特效（VFX Workshop）合成与烘焙引擎
// 纯 TypeScript 同构实现，支持在客户端 60fps 实时预览或由 Agent 无头调用，直接生成透明序列帧与 Godot 4.6 SpriteFrames：
// 1. hit-flash：受击闪白与元素染色衰减序列；
// 2. afterimage：高速冲刺幻影残影（Dash Ghost Trail）；
// 3. outline-glow：像素硬外描边与呼吸能量发光（LayerFX）；
// 4. sword-slash：新月刀光斩击弧线叠加或独立刀光特效生成；
// 5. dissolve：基于确定性 Bayer 矩阵与上浮火花的像素死亡消散序列。

import type { RgbaAnimationFrame } from "./sprite.js";

export type LocalVfxPresetKind =
  | "hit-flash"
  | "afterimage"
  | "outline-glow"
  | "sword-slash"
  | "dissolve";

export interface LocalVfxBakeOptions {
  readonly preset: LocalVfxPresetKind;
  /** 特效主色调（如 "#38bdf8" 冰蓝刀光/残影、"#facc15" 金色暴走描边、"#ef4444" 烈焰消散） */
  readonly tintHex?: string;
  /** 当输入仅有单张静态角色贴图时，自动派生的动画总帧数（默认 6） */
  readonly frameCount?: number;
  /** 每帧持续毫秒数（默认 75ms，约 13fps） */
  readonly frameDurationMs?: number;
  /** 强度系数（0.2~2.0，默认 1.0） */
  readonly intensity?: number;
}

function hexToRgb(hex: string): [number, number, number] {
  const c = hex.replace(/^#/u, "").trim();
  if (c.length === 3) {
    return [
      Number.parseInt(c[0]! + c[0]!, 16) || 255,
      Number.parseInt(c[1]! + c[1]!, 16) || 255,
      Number.parseInt(c[2]! + c[2]!, 16) || 255,
    ];
  }
  return [
    Number.parseInt(c.slice(0, 2), 16) || 65,
    Number.parseInt(c.slice(2, 4), 16) || 166,
    Number.parseInt(c.slice(4, 6), 16) || 246,
  ];
}

// 4x4 Bayer 有序抖动阈值矩阵（0..15），用于生成极具复古游戏质感的像素化消散效果
const BAYER_4X4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
] as const;

/**
 * 在本机零网络延迟下将静态图或序列帧烘焙为带战斗 VFX 特效的透明序列帧数组
 */
export function bakeLocalVfxFrames(
  inputFrames: readonly RgbaAnimationFrame[],
  options: LocalVfxBakeOptions,
): readonly RgbaAnimationFrame[] {
  if (inputFrames.length === 0) return [];
  const first = inputFrames[0]!;
  const w = first.width;
  const h = first.height;
  const targetCount =
    inputFrames.length > 1 ? inputFrames.length : Math.max(4, Math.min(24, options.frameCount ?? 6));
  const durationMs = Math.max(30, options.frameDurationMs ?? first.durationMs ?? 75);
  const intensity = Math.max(0.2, Math.min(2.0, options.intensity ?? 1.0));
  const [tr, tg, tb] = hexToRgb(
    options.tintHex ??
      (options.preset === "hit-flash"
        ? "#ef4444"
        : options.preset === "outline-glow"
          ? "#facc15"
          : "#38bdf8"),
  );

  // 将单帧自动扩展为等长工作帧序列
  const sourceSeq: RgbaAnimationFrame[] = Array.from({ length: targetCount }, (_, i) => {
    const src = inputFrames[i % inputFrames.length]!;
    return src;
  });

  if (options.preset === "hit-flash") {
    return sourceSeq.map((frame, idx): RgbaAnimationFrame => {
      const t = idx / Math.max(1, targetCount - 1);
      const out = new Uint8Array(frame.rgba);
      // 第 0~1 帧强纯白闪光，随后衰减过渡为主色调受击余晖，末帧恢复原貌
      const whiteMix = idx === 0 ? Math.min(1, 0.92 * intensity) : idx === 1 ? 0.45 * intensity : 0;
      const tintMix = idx >= 1 ? Math.max(0, (1 - t) * 0.6 * intensity) : 0;

      for (let p = 0; p < w * h; p += 1) {
        const off = p * 4;
        if (out[off + 3]! < 16) continue;
        let r = out[off]!;
        let g = out[off + 1]!;
        let b = out[off + 2]!;
        if (tintMix > 0) {
          r = Math.round(r * (1 - tintMix) + tr * tintMix);
          g = Math.round(g * (1 - tintMix) + tg * tintMix);
          b = Math.round(b * (1 - tintMix) + tb * tintMix);
        }
        if (whiteMix > 0) {
          r = Math.round(r * (1 - whiteMix) + 255 * whiteMix);
          g = Math.round(g * (1 - whiteMix) + 255 * whiteMix);
          b = Math.round(b * (1 - whiteMix) + 255 * whiteMix);
        }
        out[off] = r;
        out[off + 1] = g;
        out[off + 2] = b;
      }
      return { width: w, height: h, durationMs, rgba: out };
    });
  }

  if (options.preset === "afterimage") {
    const maxShift = Math.max(2, Math.round(w * 0.16 * intensity));
    return sourceSeq.map((frame, idx): RgbaAnimationFrame => {
      const out = new Uint8Array(w * h * 4);
      // 叠加 2 层滞后幻影残影
      for (const ghostStep of [2, 1]) {
        const ghostSrc = sourceSeq[(idx - ghostStep + targetCount) % targetCount]!;
        const shiftX = -ghostStep * Math.max(2, Math.round(maxShift * 0.5));
        const ghostAlphaScale = (ghostStep === 1 ? 0.52 : 0.26) * Math.min(1.2, intensity);
        blendTintedGhost(out, ghostSrc.rgba, w, h, shiftX, 0, tr, tg, tb, ghostAlphaScale);
      }
      // 最上层绘制清晰本体
      alphaOver(out, frame.rgba, w, h, 0, 0);
      return { width: w, height: h, durationMs, rgba: out };
    });
  }

  if (options.preset === "outline-glow") {
    return sourceSeq.map((frame, idx): RgbaAnimationFrame => {
      const pulse = 0.55 + 0.45 * Math.sin((idx / targetCount) * Math.PI * 2);
      const out = new Uint8Array(frame.rgba);
      const glowAlpha = Math.min(255, Math.round(235 * pulse * Math.min(1.25, intensity)));

      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const pOff = (y * w + x) * 4;
          if ((frame.rgba[pOff + 3] ?? 0) >= 64) continue;
          // 4 邻域紧贴角色轮廓点亮像素硬外描边，8 邻域外圈叠加柔和呼吸光晕
          const cardNeighbor =
            hasOpaqueAt(frame.rgba, w, h, x - 1, y) ||
            hasOpaqueAt(frame.rgba, w, h, x + 1, y) ||
            hasOpaqueAt(frame.rgba, w, h, x, y - 1) ||
            hasOpaqueAt(frame.rgba, w, h, x, y + 1);
          if (cardNeighbor) {
            out[pOff] = tr;
            out[pOff + 1] = tg;
            out[pOff + 2] = tb;
            out[pOff + 3] = glowAlpha;
          } else {
            const diagNeighbor =
              hasOpaqueAt(frame.rgba, w, h, x - 1, y - 1) ||
              hasOpaqueAt(frame.rgba, w, h, x + 1, y - 1) ||
              hasOpaqueAt(frame.rgba, w, h, x - 1, y + 1) ||
              hasOpaqueAt(frame.rgba, w, h, x + 1, y + 1);
            if (diagNeighbor) {
              out[pOff] = tr;
              out[pOff + 1] = tg;
              out[pOff + 2] = tb;
              out[pOff + 3] = Math.round(glowAlpha * 0.42);
            }
          }
        }
      }
      return { width: w, height: h, durationMs, rgba: out };
    });
  }

  if (options.preset === "sword-slash") {
    return sourceSeq.map((frame, idx): RgbaAnimationFrame => {
      const progress = idx / Math.max(1, targetCount - 1);
      const out = new Uint8Array(frame.rgba);
      renderCrescentSlashOverlay(out, w, h, progress, tr, tg, tb, intensity);
      return { width: w, height: h, durationMs, rgba: out };
    });
  }

  // dissolve：Bayer 矩阵像素消散 + 边缘上浮发光灰烬粒子
  return sourceSeq.map((frame, idx): RgbaAnimationFrame => {
    const progress = idx / Math.max(1, targetCount - 1);
    const threshold = progress * 17;
    const out = new Uint8Array(w * h * 4);

    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const sOff = (y * w + x) * 4;
        const sa = frame.rgba[sOff + 3]!;
        if (sa < 16) continue;
        const bayerVal = BAYER_4X4[(y & 3) * 4 + (x & 3)]!;

        if (bayerVal >= threshold) {
          // 临近消散边界的像素点亮为灼热能量边缘色
          const nearEdge = bayerVal < threshold + 2.4;
          out[sOff] = nearEdge ? tr : frame.rgba[sOff]!;
          out[sOff + 1] = nearEdge ? tg : frame.rgba[sOff + 1]!;
          out[sOff + 2] = nearEdge ? tb : frame.rgba[sOff + 2]!;
          out[sOff + 3] = sa;
        } else if (bayerVal >= threshold - 2.2) {
          // 刚消散的像素向上飘移化作发光灰烬微粒
          const floatY = Math.max(0, y - Math.round((threshold - bayerVal) * 2.5));
          const pOff = (floatY * w + x) * 4;
          out[pOff] = tr;
          out[pOff + 1] = tg;
          out[pOff + 2] = tb;
          out[pOff + 3] = Math.round(sa * 0.75 * (1 - progress * 0.6));
        }
      }
    }
    return { width: w, height: h, durationMs, rgba: out };
  });
}

function hasOpaqueAt(
  rgba: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number,
  x: number,
  y: number,
): boolean {
  if (x < 0 || x >= w || y < 0 || y >= h) return false;
  return (rgba[(y * w + x) * 4 + 3] ?? 0) >= 64;
}

function blendTintedGhost(
  dst: Uint8Array,
  src: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number,
  dx: number,
  dy: number,
  tr: number,
  tg: number,
  tb: number,
  alphaScale: number,
): void {
  for (let y = 0; y < h; y += 1) {
    const ty = y + dy;
    if (ty < 0 || ty >= h) continue;
    for (let x = 0; x < w; x += 1) {
      const tx = x + dx;
      if (tx < 0 || tx >= w) continue;
      const sOff = (y * w + x) * 4;
      const sa = src[sOff + 3]!;
      if (sa < 16) continue;
      const ga = Math.min(255, Math.round(sa * alphaScale));
      const dOff = (ty * w + tx) * 4;
      const inv = 1 - ga / 255;
      dst[dOff] = Math.round(tr * (ga / 255) + dst[dOff]! * inv);
      dst[dOff + 1] = Math.round(tg * (ga / 255) + dst[dOff + 1]! * inv);
      dst[dOff + 2] = Math.round(tb * (ga / 255) + dst[dOff + 2]! * inv);
      dst[dOff + 3] = Math.min(255, Math.round(ga + dst[dOff + 3]! * inv));
    }
  }
}

function alphaOver(
  dst: Uint8Array,
  src: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number,
  dx: number,
  dy: number,
): void {
  for (let y = 0; y < h; y += 1) {
    const ty = y + dy;
    if (ty < 0 || ty >= h) continue;
    for (let x = 0; x < w; x += 1) {
      const tx = x + dx;
      if (tx < 0 || tx >= w) continue;
      const sOff = (y * w + x) * 4;
      const sa = src[sOff + 3]!;
      if (sa === 0) continue;
      const dOff = (ty * w + tx) * 4;
      const aNorm = sa / 255;
      const inv = 1 - aNorm;
      dst[dOff] = Math.round(src[sOff]! * aNorm + dst[dOff]! * inv);
      dst[dOff + 1] = Math.round(src[sOff + 1]! * aNorm + dst[dOff + 1]! * inv);
      dst[dOff + 2] = Math.round(src[sOff + 2]! * aNorm + dst[dOff + 2]! * inv);
      dst[dOff + 3] = Math.min(255, Math.round(sa + dst[dOff + 3]! * inv));
    }
  }
}

function renderCrescentSlashOverlay(
  dst: Uint8Array,
  w: number,
  h: number,
  progress: number,
  tr: number,
  tg: number,
  tb: number,
  intensity: number,
): void {
  // 新月弧线随 progress 从 -110° 挥砍扫过至 +75°，并在末尾快速收束消散
  const cx = w * 0.42;
  const cy = h * 0.5;
  const outerR = Math.min(w, h) * 0.46;
  const thickness = Math.max(2, outerR * 0.24 * Math.min(1.3, intensity));
  const headAngle = -1.9 + progress * 3.1;
  const arcSpan = 1.65 * (1 - progress * 0.45);
  const fade = progress < 0.8 ? 1 : Math.max(0, (1 - progress) / 0.2);

  if (fade <= 0.02) return;

  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const rx = x - cx;
      const ry = y - cy;
      const r = Math.hypot(rx, ry);
      if (Math.abs(r - outerR) > thickness) continue;

      let angDiff = headAngle - Math.atan2(ry, rx);
      while (angDiff < -Math.PI) angDiff += Math.PI * 2;
      while (angDiff > Math.PI) angDiff -= Math.PI * 2;
      if (angDiff < 0 || angDiff > arcSpan) continue;

      const along = 1 - angDiff / arcSpan;
      const radial = 1 - Math.abs(r - outerR) / (thickness * along + 0.5);
      if (radial <= 0) continue;

      const energy = Math.min(1, radial * along * fade * 1.35);
      const isCore = energy > 0.72;
      const sr = isCore ? 255 : tr;
      const sg = isCore ? 255 : tg;
      const sb = isCore ? 255 : tb;
      const sa = Math.round(energy * 245);

      const dOff = (y * w + x) * 4;
      const aNorm = sa / 255;
      const inv = 1 - aNorm;
      dst[dOff] = Math.min(255, Math.round(sr * aNorm + dst[dOff]! * inv));
      dst[dOff + 1] = Math.min(255, Math.round(sg * aNorm + dst[dOff + 1]! * inv));
      dst[dOff + 2] = Math.min(255, Math.round(sb * aNorm + dst[dOff + 2]! * inv));
      dst[dOff + 3] = Math.min(255, Math.round(sa + dst[dOff + 3]! * inv));
    }
  }
}
