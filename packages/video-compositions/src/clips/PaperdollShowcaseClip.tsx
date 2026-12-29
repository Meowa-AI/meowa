// 内置 Clip 4：纸娃娃环绕换装展示舞台（paperdoll-showcase）
// 中央角色持续循环攻击/待机，四周铺满装备槽位网格，按整数帧节拍依次点亮并同步切换装备（零硬编码中文）。
import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import type { VideoClip } from "@meowa/video-core";
import { SpriteCellView } from "../SpriteCellView.js";
import { resolveFrozenAsset, samplingStyle, useCompositionRuntime } from "../runtime-context.js";

interface ShowcaseOutfitItem {
  readonly id: string;
  readonly label: string;
  /** 装备图标资源 */
  readonly iconUri: string;
  /** 穿戴该装备后的中央角色精灵表资源 */
  readonly characterUri: string;
}

export const PaperdollShowcaseClip: React.FC<{ readonly clip: VideoClip }> = ({ clip }) => {
  const ctx = useCompositionRuntime();
  const frame = useCurrentFrame();
  const fps = ctx.manifest.fps;
  const outfits = Array.isArray(clip.props.outfits)
    ? (clip.props.outfits as readonly ShowcaseOutfitItem[])
    : [];
  const framesPerSwitch = Math.max(
    6,
    typeof clip.props.framesPerSwitch === "number" ? Math.round(clip.props.framesPerSwitch) : 24,
  );
  const activeIndex = outfits.length > 0 ? Math.floor(frame / framesPerSwitch) % outfits.length : 0;
  const activeOutfit = outfits[activeIndex];
  const heroResolved = resolveFrozenAsset(
    ctx,
    activeOutfit?.characterUri ?? clip.props.fallbackCharacterUri,
  );
  const actionFps = typeof clip.props.actionFps === "number" ? clip.props.actionFps : 10;
  const spriteFrame = Math.floor((frame * actionFps) / fps);
  const headerLabel = typeof clip.props.headerLabel === "string" ? clip.props.headerLabel : "";
  const accent = ctx.manifest.brand.accent;

  return (
    <AbsoluteFill
      style={{
        background: "radial-gradient(circle at 50% 50%, #1b1f33 0%, #090b12 76%)",
        overflow: "hidden",
      }}
    >
      {/* 周围装备展示网格 */}
      <div
        style={{
          position: "absolute",
          inset: 44,
          display: "grid",
          gridTemplateColumns: "repeat(6, 1fr)",
          gridTemplateRows: "repeat(3, 1fr)",
          gap: 20,
          alignItems: "center",
          justifyItems: "center",
        }}
      >
        {outfits.slice(0, 14).map((item, idx) => {
          // 避开正中 2×1 角色主舞台槽位
          const gridColumn = idx < 6 ? idx + 1 : idx < 8 ? (idx === 6 ? 1 : 6) : idx < 10 ? (idx === 8 ? 2 : 5) : idx - 9;
          const gridRow = idx < 6 ? 1 : idx < 10 ? 2 : 3;
          const isActive = idx === activeIndex;
          const icon = resolveFrozenAsset(ctx, item.iconUri);
          return (
            <div
              key={item.id}
              style={{
                gridColumn,
                gridRow,
                width: 148,
                height: 148,
                borderRadius: 18,
                border: `2px solid ${isActive ? accent : "rgba(255,255,255,0.12)"}`,
                background: isActive ? `${accent}24` : "rgba(18, 22, 36, 0.72)",
                boxShadow: isActive ? `0 0 28px ${accent}66` : "none",
                transform: isActive ? "scale(1.1)" : "scale(0.96)",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
                padding: 10,
              }}
            >
              {icon ? (
                <img
                  src={icon.url}
                  alt={item.label}
                  style={{
                    width: 96,
                    height: 96,
                    objectFit: "contain",
                    ...samplingStyle(icon.asset.sampling),
                  }}
                />
              ) : null}
              <span
                style={{
                  fontSize: 15,
                  color: isActive ? "#fff" : "#94a3b8",
                  fontWeight: isActive ? 700 : 500,
                  maxWidth: 128,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {item.label}
              </span>
            </div>
          );
        })}
      </div>

      {/* 中央循环攻击主角舞台 */}
      <div
        style={{
          position: "absolute",
          left: "50%",
          top: "50%",
          transform: "translate(-50%, -50%)",
          width: 440,
          height: 440,
          borderRadius: 32,
          border: `2px solid ${accent}88`,
          background: "rgba(10, 14, 24, 0.88)",
          boxShadow: `0 0 60px ${accent}33`,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 12,
        }}
      >
        {headerLabel ? (
          <div style={{ fontSize: 18, color: "#94a3b8", fontWeight: 700, letterSpacing: "0.08em" }}>
            {headerLabel}
          </div>
        ) : null}
        {heroResolved ? (
          <SpriteCellView
            src={heroResolved.url}
            frameIndex={spriteFrame}
            grid={heroResolved.asset.frameGrid}
            sampling={heroResolved.asset.sampling}
            width={300}
            height={300}
          />
        ) : null}
        {activeOutfit?.label ? (
          <div
            style={{
              padding: "6px 18px",
              borderRadius: 999,
              background: accent,
              color: "#fff",
              fontSize: 20,
              fontWeight: 700,
            }}
          >
            {activeOutfit.label}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};
