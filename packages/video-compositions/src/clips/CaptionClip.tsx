// 内置 Clip 5：胶囊字幕条与标题开场卡（caption）—— 零硬编码语种字符，支持双语排版
import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame } from "remotion";
import type { VideoClip } from "@meowa/video-core";
import { useCompositionRuntime } from "../runtime-context.js";

export const CaptionClip: React.FC<{ readonly clip: VideoClip }> = ({ clip }) => {
  const ctx = useCompositionRuntime();
  const frame = useCurrentFrame();
  const fps = ctx.manifest.fps;
  const duration = Math.max(1, clip.endFrameExclusive - clip.startFrame);
  const variant = clip.props.variant === "title-card" ? "title-card" : "subtitle-pill";
  const accent = ctx.manifest.brand.accent;

  if (variant === "title-card") {
    const enter = spring({ frame, fps, config: { damping: 16, stiffness: 130 } });
    const kicker = typeof clip.props.kicker === "string" ? clip.props.kicker : "";
    const title = typeof clip.props.title === "string" ? clip.props.title : "";
    const subtitle = typeof clip.props.subtitle === "string" ? clip.props.subtitle : "";
    const chips = Array.isArray(clip.props.chips)
      ? clip.props.chips.filter((c): c is string => typeof c === "string")
      : [];

    return (
      <AbsoluteFill
        style={{
          background: "radial-gradient(circle at 50% 42%, #1a2138 0%, #070910 74%)",
          alignItems: "center",
          justifyContent: "center",
          padding: 96,
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 24,
            opacity: enter,
            transform: `translateY(${interpolate(enter, [0, 1], [32, 0])}px)`,
            textAlign: "center",
          }}
        >
          {kicker ? (
            <div
              style={{
                padding: "8px 20px",
                borderRadius: 999,
                border: `1px solid ${accent}99`,
                background: `${accent}1e`,
                color: accent,
                fontSize: 22,
                fontWeight: 700,
                letterSpacing: "0.14em",
              }}
            >
              {kicker}
            </div>
          ) : null}
          <div
            style={{
              fontSize: 84,
              fontWeight: 900,
              color: "#f8fafc",
              lineHeight: 1.12,
              maxWidth: 1400,
              textShadow: "0 8px 32px rgba(0,0,0,0.6)",
            }}
          >
            {title}
          </div>
          {subtitle ? (
            <div style={{ fontSize: 32, color: "#cbd5e1", maxWidth: 1120, lineHeight: 1.45 }}>
              {subtitle}
            </div>
          ) : null}
          {chips.length > 0 ? (
            <div style={{ display: "flex", gap: 16, flexWrap: "wrap", justifyContent: "center", marginTop: 10 }}>
              {chips.map((chip, idx) => (
                <span
                  key={`${chip}_${idx}`}
                  style={{
                    padding: "10px 22px",
                    borderRadius: 12,
                    background: "rgba(255,255,255,0.08)",
                    border: "1px solid rgba(255,255,255,0.16)",
                    color: "#f1f5f9",
                    fontSize: 22,
                    fontWeight: 600,
                  }}
                >
                  {chip}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </AbsoluteFill>
    );
  }

  // 默认胶囊字幕条：由 manifest.showCaptions 控制纯净版一键隐藏
  if (!ctx.manifest.showCaptions) return null;
  const text = typeof clip.props.text === "string" ? clip.props.text.trim() : "";
  if (!text) return null;

  const fadeIn = interpolate(frame, [0, 5], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const fadeOut = interpolate(frame, [Math.max(0, duration - 5), duration], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const bottomPx = typeof clip.props.bottomPx === "number" ? clip.props.bottomPx : 56;

  return (
    <AbsoluteFill style={{ pointerEvents: "none", justifyContent: "flex-end", alignItems: "center", paddingBottom: bottomPx }}>
      <div
        style={{
          opacity: Math.min(fadeIn, fadeOut),
          maxWidth: "82%",
          padding: "14px 32px",
          borderRadius: 999,
          background: "rgba(8, 10, 18, 0.86)",
          border: "1px solid rgba(255, 255, 255, 0.16)",
          boxShadow: "0 12px 36px rgba(0, 0, 0, 0.55)",
          color: "#f8fafc",
          fontSize: 32,
          fontWeight: 700,
          lineHeight: 1.38,
          textAlign: "center",
        }}
      >
        {text}
      </div>
    </AbsoluteFill>
  );
};
