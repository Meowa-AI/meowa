// 内置 Clip 6：海量资产拼字 + 左侧 LOGO 弹跳片尾（mosaic-logo-outro）
// 采用固定随机种子与离线像素字形采样，支持少量素材规则平铺并在局部换装后不重排其余槽位，
// 渲染期使用固定数量采样格避免千级 React DOM 抖动。

import React, { useMemo } from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame } from "remotion";
import { seededRandom, type VideoClip } from "@meowa/video-core";
import { resolveFrozenAsset, samplingStyle, useCompositionRuntime } from "../runtime-context.js";

/** 轻量 5×7 大写字母点阵字库（用于零字体依赖确定性生成 "MEOWA" 等拼字坐标） */
const GLYPH_5X7: Readonly<Record<string, readonly string[]>> = {
  M: ["10001", "11011", "10101", "10001", "10001", "10001", "10001"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  W: ["10001", "10001", "10001", "10001", "10101", "11011", "10001"],
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01110"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  " ": ["000", "000", "000", "000", "000", "000", "000"],
};

interface MosaicPoint {
  readonly targetX: number;
  readonly targetY: number;
  readonly startX: number;
  readonly startY: number;
  readonly assetIndex: number;
  readonly delayFrames: number;
}

export const MosaicLogoOutroClip: React.FC<{ readonly clip: VideoClip }> = ({ clip }) => {
  const ctx = useCompositionRuntime();
  const frame = useCurrentFrame();
  const fps = ctx.manifest.fps;
  const word = (typeof clip.props.word === "string" && clip.props.word.trim() ? clip.props.word.trim() : "MEOWA")
    .toUpperCase()
    .slice(0, 10);
  const tileUris = Array.isArray(clip.props.tileUris)
    ? clip.props.tileUris.filter((u): u is string => typeof u === "string")
    : [];
  const subtitle = typeof clip.props.subtitle === "string" ? clip.props.subtitle : "";
  const urlText = typeof clip.props.url === "string" ? clip.props.url : "meowa.ai";
  const logoResolved = resolveFrozenAsset(ctx, clip.props.logoUri ?? ctx.manifest.brand.logoUri);
  const accent = ctx.manifest.brand.accent;
  const stageW = ctx.manifest.width;
  const stageH = ctx.manifest.height;

  const points = useMemo<readonly MosaicPoint[]>(() => {
    const rng = seededRandom(ctx.manifest.seed ^ 0x51a7c0de);
    const chars = [...word];
    const colsPerChar = 6;
    const totalCols = Math.max(1, chars.length * colsPerChar - 1);
    const cellSize = Math.min(34, Math.floor((stageW * 0.62) / totalCols));
    const originX = Math.round(stageW * 0.30);
    const originY = Math.round(stageH * 0.5 - (7 * cellSize) / 2 - 24);
    const out: MosaicPoint[] = [];

    chars.forEach((ch, cIdx) => {
      const glyph = GLYPH_5X7[ch] ?? GLYPH_5X7.O!;
      glyph.forEach((rowStr, rIdx) => {
        for (let x = 0; x < rowStr.length; x += 1) {
          if (rowStr[x] !== "1") continue;
          const targetX = originX + (cIdx * colsPerChar + x) * cellSize;
          const targetY = originY + rIdx * cellSize;
          const angle = rng() * Math.PI * 2;
          const dist = 420 + rng() * 520;
          out.push({
            targetX,
            targetY,
            startX: Math.round(targetX + Math.cos(angle) * dist),
            startY: Math.round(targetY + Math.sin(angle) * dist),
            assetIndex: out.length,
            delayFrames: Math.floor(rng() * 14),
          });
        }
      });
    });
    return out;
  }, [ctx.manifest.seed, stageH, stageW, word]);

  const logoDrop = spring({
    frame: Math.max(0, frame - 18),
    fps,
    config: { damping: 10, stiffness: 150, mass: 0.9 },
  });
  const logoY = interpolate(logoDrop, [0, 1], [-220, Math.round(stageH * 0.5 - 110)]);

  return (
    <AbsoluteFill style={{ background: "radial-gradient(circle at 50% 48%, #161b2e 0%, #070910 75%)", overflow: "hidden" }}>
      {/* 汇聚拼字装备瓦片 */}
      {points.map((pt, idx) => {
        const move = spring({
          frame: Math.max(0, frame - pt.delayFrames),
          fps,
          config: { damping: 16, stiffness: 110 },
        });
        const x = Math.round(interpolate(move, [0, 1], [pt.startX, pt.targetX]));
        const y = Math.round(interpolate(move, [0, 1], [pt.startY, pt.targetY]));
        const uri = tileUris.length > 0 ? tileUris[pt.assetIndex % tileUris.length] : undefined;
        const resolved = uri ? resolveFrozenAsset(ctx, uri) : null;
        return (
          <div
            key={`mp_${idx}`}
            style={{
              position: "absolute",
              left: x,
              top: y,
              width: 30,
              height: 30,
              borderRadius: 6,
              background: resolved ? "rgba(255,255,255,0.06)" : accent,
              border: `1px solid ${accent}66`,
              overflow: "hidden",
              opacity: Math.min(1, move * 1.4),
            }}
          >
            {resolved ? (
              <img
                src={resolved.url}
                alt=""
                style={{ width: "100%", height: "100%", objectFit: "contain", ...samplingStyle(resolved.asset.sampling) }}
              />
            ) : null}
          </div>
        );
      })}

      {/* 左侧品牌 LOGO 落下弹跳 */}
      <div
        style={{
          position: "absolute",
          left: Math.round(stageW * 0.11),
          top: logoY,
          width: 176,
          height: 176,
          borderRadius: 36,
          background: `linear-gradient(135deg, ${accent}, #7c3aed)`,
          boxShadow: `0 20px 56px ${accent}55`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
        }}
      >
        {logoResolved ? (
          <img src={logoResolved.url} alt={ctx.manifest.brand.name} style={{ width: 132, height: 132, objectFit: "contain" }} />
        ) : (
          <span style={{ fontSize: 64, fontWeight: 900, color: "#fff" }}>
            {ctx.manifest.brand.name.slice(0, 1).toUpperCase()}
          </span>
        )}
      </div>

      {/* 底部副标题与品牌域名 */}
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 92,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 12,
          opacity: interpolate(frame, [20, 36], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
        }}
      >
        {subtitle ? <div style={{ fontSize: 32, fontWeight: 700, color: "#f8fafc" }}>{subtitle}</div> : null}
        {urlText ? <div style={{ fontSize: 22, fontWeight: 600, color: accent, letterSpacing: "0.1em" }}>{urlText}</div> : null}
      </div>
    </AbsoluteFill>
  );
};
