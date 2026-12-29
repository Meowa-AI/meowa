// 精灵表确定性裁剪渲染组件：支持像素画整数倍缩放与脚底 pivot 精准接地对齐
import React from "react";
import type { SpriteGridSpec, VideoSamplingMode } from "@meowa/video-core";
import { samplingStyle } from "./runtime-context.js";

export interface SpriteCellViewProps {
  readonly src: string;
  readonly frameIndex: number;
  readonly grid?: SpriteGridSpec;
  readonly sampling: VideoSamplingMode;
  /** 目标显示尺寸（像素画按整数倍对齐） */
  readonly width: number;
  readonly height: number;
  readonly flipX?: boolean;
  readonly blendMode?: "normal" | "screen" | "lighter";
  readonly opacity?: number;
}

export const SpriteCellView: React.FC<SpriteCellViewProps> = ({
  src,
  frameIndex,
  grid,
  sampling,
  width,
  height,
  flipX = false,
  blendMode = "normal",
  opacity = 1,
}) => {
  const cols = Math.max(1, grid?.columns ?? 1);
  const rows = Math.max(1, grid?.rows ?? 1);
  const total = Math.max(1, grid?.frameCount ?? cols * rows);
  const safeIdx = ((Math.floor(frameIndex) % total) + total) % total;
  const col = safeIdx % cols;
  const row = Math.floor(safeIdx / cols) % rows;

  const w = sampling === "nearest" ? Math.round(width) : width;
  const h = sampling === "nearest" ? Math.round(height) : height;
  const cssBlend =
    blendMode === "lighter" ? "plus-lighter" : blendMode === "screen" ? "screen" : "normal";

  return (
    <div
      style={{
        width: w,
        height: h,
        overflow: "hidden",
        position: "relative",
        opacity,
        mixBlendMode: cssBlend as React.CSSProperties["mixBlendMode"],
        transform: flipX ? "scaleX(-1)" : undefined,
      }}
    >
      <img
        src={src}
        alt=""
        style={{
          position: "absolute",
          left: -col * w,
          top: -row * h,
          width: cols * w,
          height: rows * h,
          maxWidth: "none",
          ...samplingStyle(sampling),
        }}
      />
    </div>
  );
};
