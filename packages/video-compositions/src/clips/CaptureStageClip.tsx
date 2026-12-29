// 内置 Clip 3：实机录屏舞台（capture-stage）—— 支持帧序列播放、合成光标、SVG 框选标注与安全区推拉镜头
import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import type { VideoClip } from "@meowa/video-core";
import { resolveFrozenAsset, samplingStyle, useCompositionRuntime } from "../runtime-context.js";

interface CaptureFrameItem {
  readonly t_ms: number;
  readonly assetKey: string;
}

interface CaptureCameraCue {
  readonly startFrame: number;
  readonly endFrame: number;
  readonly zoom: number;
  readonly cx: number;
  readonly cy: number;
}

interface CaptureAnnotationBox {
  readonly startFrame: number;
  readonly endFrame: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly label?: string;
}

export const CaptureStageClip: React.FC<{ readonly clip: VideoClip }> = ({ clip }) => {
  const ctx = useCompositionRuntime();
  const frame = useCurrentFrame();
  const fps = ctx.manifest.fps;
  const localMs = (frame / fps) * 1000;

  const frames = Array.isArray(clip.props.frames) ? (clip.props.frames as readonly CaptureFrameItem[]) : [];
  let activeKey = typeof clip.props.fallbackAssetKey === "string" ? clip.props.fallbackAssetKey : "";
  for (const item of frames) {
    if (item.t_ms <= localMs) {
      activeKey = item.assetKey;
    } else {
      break;
    }
  }
  const resolved = resolveFrozenAsset(ctx, activeKey);

  // 安全区 Auto-Zoom 镜头计算（平滑插值，避免画面越界露出黑边）
  const cameraCues = Array.isArray(clip.props.camera) ? (clip.props.camera as readonly CaptureCameraCue[]) : [];
  let zoom = 1;
  let cx = 0.5;
  let cy = 0.5;
  for (const cue of cameraCues) {
    if (frame >= cue.startFrame && frame <= cue.endFrame) {
      const easeFrames = Math.max(1, Math.min(12, Math.floor((cue.endFrame - cue.startFrame) / 3)));
      const inWeight = interpolate(frame, [cue.startFrame, cue.startFrame + easeFrames], [0, 1], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      });
      const outWeight = interpolate(frame, [cue.endFrame - easeFrames, cue.endFrame], [1, 0], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      });
      const w = Math.min(inWeight, outWeight);
      zoom = 1 + (cue.zoom - 1) * w;
      cx = 0.5 + (cue.cx - 0.5) * w;
      cy = 0.5 + (cue.cy - 0.5) * w;
      break;
    }
  }

  const annotations = Array.isArray(clip.props.annotations)
    ? (clip.props.annotations as readonly CaptureAnnotationBox[])
    : [];

  return (
    <AbsoluteFill style={{ backgroundColor: "#080a10", overflow: "hidden" }}>
      <div
        style={{
          position: "absolute",
          inset: 0,
          transformOrigin: `${cx * 100}% ${cy * 100}%`,
          transform: `scale(${zoom})`,
        }}
      >
        {resolved ? (
          <img
            src={resolved.url}
            alt=""
            style={{
              width: "100%",
              height: "100%",
              objectFit: "contain",
              ...samplingStyle(resolved.asset.sampling),
            }}
          />
        ) : null}

        {annotations.map((box, idx) => {
          if (frame < box.startFrame || frame > box.endFrame) return null;
          return (
            <div
              key={`ann_${idx}`}
              style={{
                position: "absolute",
                left: `${box.x * 100}%`,
                top: `${box.y * 100}%`,
                width: `${box.w * 100}%`,
                height: `${box.h * 100}%`,
                border: `3px solid ${ctx.manifest.brand.accent}`,
                borderRadius: 12,
                boxShadow: `0 0 24px ${ctx.manifest.brand.accent}66`,
              }}
            >
              {box.label ? (
                <div
                  style={{
                    position: "absolute",
                    top: -38,
                    left: 0,
                    padding: "4px 12px",
                    borderRadius: 8,
                    background: ctx.manifest.brand.accent,
                    color: "#fff",
                    fontSize: 18,
                    fontWeight: 700,
                    whiteSpace: "nowrap",
                  }}
                >
                  {box.label}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
