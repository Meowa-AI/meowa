// 内置 Clip 1：通用媒体展示片段（media）—— 支持图片/导入视频、Ken Burns 轻推拉与像素整数缩放
import React from "react";
import { AbsoluteFill, interpolate, OffthreadVideo, useCurrentFrame } from "remotion";
import type { VideoClip } from "@meowa/video-core";
import { resolveFrozenAsset, samplingStyle, useCompositionRuntime } from "../runtime-context.js";

export const MediaClip: React.FC<{ readonly clip: VideoClip }> = ({ clip }) => {
  const ctx = useCompositionRuntime();
  const frame = useCurrentFrame();
  const duration = Math.max(1, clip.endFrameExclusive - clip.startFrame);
  const srcRef = clip.props.src ?? clip.props.sourceUri;
  const resolved = resolveFrozenAsset(ctx, srcRef);
  const fit = clip.props.fit === "cover" ? "cover" : "contain";
  const sampling =
    clip.props.sampling === "nearest" || resolved?.asset.sampling === "nearest"
      ? "nearest"
      : "linear";
  const zoomStart = typeof clip.props.zoomStart === "number" ? clip.props.zoomStart : 1;
  const zoomEnd = typeof clip.props.zoomEnd === "number" ? clip.props.zoomEnd : 1;
  const rawScale = interpolate(frame, [0, duration], [zoomStart, zoomEnd], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  // 像素风素材避免非整数倍插值抖动
  const scale = sampling === "nearest" && Math.abs(zoomEnd - zoomStart) < 0.001 ? Math.round(rawScale) : rawScale;
  const title = typeof clip.props.title === "string" ? clip.props.title : "";
  const badge = typeof clip.props.badge === "string" ? clip.props.badge : "";
  const isVideo =
    resolved?.asset.mimeType.startsWith("video/") ||
    /\.(?:mp4|webm|mov)$/iu.test(resolved?.asset.bundleRelativePath ?? "");

  return (
    <AbsoluteFill
      style={{
        backgroundColor: typeof clip.props.background === "string" ? clip.props.background : "#080a10",
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
      }}
    >
      {resolved ? (
        isVideo ? (
          <OffthreadVideo
            src={resolved.url}
            muted={clip.props.muted === true}
            style={{
              width: "100%",
              height: "100%",
              objectFit: fit,
              transform: `scale(${scale})`,
            }}
          />
        ) : (
          <img
            src={resolved.url}
            alt={title}
            style={{
              width: "100%",
              height: "100%",
              objectFit: fit,
              transform: `scale(${scale})`,
              ...samplingStyle(sampling),
            }}
          />
        )
      ) : null}

      {title || badge ? (
        <div
          style={{
            position: "absolute",
            left: 56,
            top: 48,
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          {badge ? (
            <span
              style={{
                alignSelf: "flex-start",
                padding: "6px 14px",
                borderRadius: 999,
                background: ctx.manifest.brand.accent,
                color: "#fff",
                fontSize: 18,
                fontWeight: 700,
                letterSpacing: "0.08em",
              }}
            >
              {badge}
            </span>
          ) : null}
          {title ? (
            <div
              style={{
                fontSize: 44,
                fontWeight: 800,
                color: "#f8fafc",
                textShadow: "0 4px 24px rgba(0,0,0,0.65)",
              }}
            >
              {title}
            </div>
          ) : null}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};
