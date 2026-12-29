// 内置 Clip 2：2D 游戏实景合成舞台（game-stage-2d，含 character-spotlight 角色图鉴预设）
// 完全基于 PerformanceSpec 与预烘焙帧查找表求值（纯帧号函数，适配 Remotion 并行乱序渲染）：
// - 多层视差地图与接地线 groundY；
// - 角色脚底 pivot 接地、步幅耦合防滑步、动作切换与精灵帧表整数倍像素锐利缩放；
// - 单条 impact 事件联动顿帧、确定性震屏、受击闪白与技能 VFX 叠加。

import React, { useMemo } from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame } from "remotion";
import {
  bakeGameStageFrameLut,
  evaluateActorSpriteFrame,
  type ActorActionEvent,
  type ActorProfile,
  type FxProfile,
  type StageProfile,
  type VideoClip,
} from "@meowa/video-core";
import { SpriteCellView } from "../SpriteCellView.js";
import { resolveFrozenAsset, samplingStyle, useCompositionRuntime } from "../runtime-context.js";

interface StageActorPlacement {
  readonly profileId: string;
  readonly action: string;
  /** 起始归一化 X 坐标（0..1） */
  readonly startX: number;
  /** 目标归一化 X 坐标（若配置 stridePxPerCycle 且 autoStride=true 则由步幅推出） */
  readonly endX?: number;
  readonly flipX?: boolean;
  readonly scale?: number;
  /** 角色动作触发起始模拟帧 */
  readonly actionStartFrame?: number;
}

interface StageVfxCue {
  readonly fxProfileId: string;
  readonly triggerSimFrame: number;
  readonly x: number;
  readonly y: number;
  readonly scale?: number;
  readonly durationFrames?: number;
}

interface SpotlightStatRow {
  readonly label: string;
  readonly value: string;
  readonly ratio?: number;
}

export const GameStage2dClip: React.FC<{ readonly clip: VideoClip }> = ({ clip }) => {
  const ctx = useCompositionRuntime();
  const frame = useCurrentFrame();
  const fps = ctx.manifest.fps;
  const duration = Math.max(1, clip.endFrameExclusive - clip.startFrame);
  const preset = clip.props.preset === "character-spotlight" ? "character-spotlight" : "combat-stage";

  const stageProfileId = typeof clip.props.stageProfileId === "string" ? clip.props.stageProfileId : "";
  const stageProfile =
    stageProfileId && ctx.manifest.performance.profiles[stageProfileId]?.kind === "stage"
      ? (ctx.manifest.performance.profiles[stageProfileId] as StageProfile)
      : null;

  const actorPlacements = Array.isArray(clip.props.actors)
    ? (clip.props.actors as readonly StageActorPlacement[])
    : [];
  const vfxCues = Array.isArray(clip.props.vfxCues)
    ? (clip.props.vfxCues as readonly StageVfxCue[])
    : [];

  // 汇总本片段所有已排期动作事件并在渲染前确定性预烘焙顿帧/震屏/闪白查找表
  const baked = useMemo(() => {
    const scheduledEvents: Array<{ simFrame: number; event: ActorActionEvent }> = [];
    for (const placement of actorPlacements) {
      const profile = ctx.manifest.performance.profiles[placement.profileId];
      if (!profile || profile.kind !== "actor") continue;
      const actionSpec = profile.actions[placement.action];
      if (!actionSpec?.events?.length) continue;
      const startSim = placement.actionStartFrame ?? 0;
      for (const ev of actionSpec.events) {
        const simOffset = Math.round((ev.frame * fps) / Math.max(1, actionSpec.fps));
        scheduledEvents.push({ simFrame: startSim + simOffset, event: ev });
      }
    }
    return bakeGameStageFrameLut({
      durationFrames: duration,
      fps,
      seed: ctx.manifest.seed ^ (clip.startFrame + 17),
      clipStartFrame: clip.startFrame,
      scheduledEvents,
    });
  }, [actorPlacements, clip.startFrame, ctx.manifest.performance.profiles, ctx.manifest.seed, duration, fps]);

  const frameState = baked.lut[Math.min(baked.lut.length - 1, Math.max(0, frame))]!;
  const simFrame = frameState.simulationFrame;

  const stageW = ctx.manifest.width;
  const stageH = ctx.manifest.height;
  const groundY = Math.round((stageProfile?.groundY ?? 0.78) * stageH);
  const scrollSpeedPxPerFrame =
    typeof clip.props.scrollPxPerFrame === "number" ? clip.props.scrollPxPerFrame : 2.5;
  const cameraZoomStart = typeof clip.props.cameraZoomStart === "number" ? clip.props.cameraZoomStart : 1;
  const cameraZoomEnd = typeof clip.props.cameraZoomEnd === "number" ? clip.props.cameraZoomEnd : 1;
  const cameraZoom = interpolate(frame, [0, duration], [cameraZoomStart, cameraZoomEnd], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  if (preset === "character-spotlight") {
    const heroPlacement = actorPlacements[0];
    const heroProfile =
      heroPlacement && ctx.manifest.performance.profiles[heroPlacement.profileId]?.kind === "actor"
        ? (ctx.manifest.performance.profiles[heroPlacement.profileId] as ActorProfile)
        : null;
    const heroAsset = heroProfile ? resolveFrozenAsset(ctx, heroProfile.sourceUri) : null;
    const spriteEval = heroProfile
      ? evaluateActorSpriteFrame(heroProfile, heroPlacement?.action ?? "idle", simFrame, fps)
      : { spriteIndex: 0, actionFrameIndex: 0 };
    const enter = spring({ frame, fps, config: { damping: 16, stiffness: 120 } });
    const title = typeof clip.props.title === "string" ? clip.props.title : heroProfile?.label ?? "";
    const roleBadge = typeof clip.props.roleBadge === "string" ? clip.props.roleBadge : "";
    const summary = typeof clip.props.summary === "string" ? clip.props.summary : "";
    const stats = Array.isArray(clip.props.stats) ? (clip.props.stats as readonly SpotlightStatRow[]) : [];
    const accent = ctx.manifest.brand.accent;

    return (
      <AbsoluteFill style={{ background: "radial-gradient(circle at 28% 50%, #1c2238 0%, #090b12 72%)", overflow: "hidden" }}>
        {/* 斜切动感装饰背景 */}
        <div
          style={{
            position: "absolute",
            inset: "-20% -10%",
            background: `linear-gradient(112deg, transparent 44%, ${accent}22 44.2%, ${accent}08 62%, transparent 62.2%)`,
            transform: `translateX(${interpolate(enter, [0, 1], [120, 0])}px)`,
          }}
        />
        <div style={{ display: "flex", width: "100%", height: "100%", padding: "84px 96px", alignItems: "center", gap: 72 }}>
          <div
            style={{
              flex: "0 0 44%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transform: `scale(${interpolate(enter, [0, 1], [0.88, 1])})`,
            }}
          >
            {heroProfile && heroAsset ? (
              <SpriteCellView
                src={heroAsset.url}
                frameIndex={spriteEval.spriteIndex}
                grid={heroProfile.frameGrid ?? heroAsset.asset.frameGrid}
                sampling={heroProfile.sampling}
                width={384}
                height={384}
                flipX={heroPlacement?.flipX}
              />
            ) : null}
          </div>

          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              gap: 22,
              opacity: enter,
              transform: `translateY(${interpolate(enter, [0, 1], [28, 0])}px)`,
            }}
          >
            {roleBadge ? (
              <span
                style={{
                  alignSelf: "flex-start",
                  padding: "6px 16px",
                  borderRadius: 999,
                  background: accent,
                  color: "#fff",
                  fontSize: 20,
                  fontWeight: 700,
                }}
              >
                {roleBadge}
              </span>
            ) : null}
            <div style={{ fontSize: 64, fontWeight: 900, color: "#f8fafc", lineHeight: 1.1 }}>{title}</div>
            {summary ? (
              <div style={{ fontSize: 26, color: "#cbd5e1", lineHeight: 1.5, maxWidth: 740 }}>{summary}</div>
            ) : null}
            {stats.length > 0 ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 12, maxWidth: 660 }}>
                {stats.map((row, idx) => (
                  <div key={`${row.label}_${idx}`} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 22, color: "#e2e8f0", fontWeight: 600 }}>
                      <span>{row.label}</span>
                      <span>{row.value}</span>
                    </div>
                    {typeof row.ratio === "number" ? (
                      <div style={{ height: 10, borderRadius: 999, background: "rgba(255,255,255,0.12)", overflow: "hidden" }}>
                        <div
                          style={{
                            width: `${Math.max(4, Math.min(100, row.ratio * 100 * enter))}%`,
                            height: "100%",
                            borderRadius: 999,
                            background: accent,
                          }}
                        />
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </AbsoluteFill>
    );
  }

  return (
    <AbsoluteFill style={{ backgroundColor: ctx.manifest.background, overflow: "hidden" }}>
      <div
        style={{
          position: "absolute",
          inset: 0,
          transform: `translate(${frameState.shakeX}px, ${frameState.shakeY}px) scale(${cameraZoom})`,
          transformOrigin: "center center",
        }}
      >
        {/* 1. 多层视差舞台背景 */}
        {stageProfile?.layers.map((layer, idx) => {
          const resolved = resolveFrozenAsset(ctx, layer.sourceUri);
          if (!resolved) return null;
          const offsetPx = layer.loopable
            ? -Math.round((simFrame * scrollSpeedPxPerFrame * layer.depth) % stageW)
            : -Math.round(simFrame * scrollSpeedPxPerFrame * layer.depth * 0.2);
          return (
            <div key={`layer_${idx}`} style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
              <img
                src={resolved.url}
                alt=""
                style={{
                  position: "absolute",
                  left: offsetPx,
                  top: 0,
                  width: stageW,
                  height: stageH,
                  objectFit: "cover",
                  ...samplingStyle(layer.sampling),
                }}
              />
              {layer.loopable ? (
                <img
                  src={resolved.url}
                  alt=""
                  style={{
                    position: "absolute",
                    left: offsetPx + stageW,
                    top: 0,
                    width: stageW,
                    height: stageH,
                    objectFit: "cover",
                    ...samplingStyle(layer.sampling),
                  }}
                />
              ) : null}
            </div>
          );
        })}

        {/* 地面氛围压暗渐变，增强角色可读性 */}
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: groundY - 40,
            bottom: 0,
            background: "linear-gradient(to bottom, transparent, rgba(8,10,16,0.52))",
          }}
        />

        {/* 2. 接地角色层（脚底 pivot 锁定 groundY，步幅耦合防滑步） */}
        {actorPlacements.map((placement, idx) => {
          const profile = ctx.manifest.performance.profiles[placement.profileId];
          if (!profile || profile.kind !== "actor") return null;
          const resolved = resolveFrozenAsset(ctx, profile.sourceUri);
          if (!resolved) return null;

          const localSim = Math.max(0, simFrame - (placement.actionStartFrame ?? 0));
          const evalRes = evaluateActorSpriteFrame(profile, placement.action, localSim, fps);
          const actionSpec = profile.actions[placement.action];
          const baseScale = placement.scale ?? profile.scale ?? 3;
          const finalScale = profile.sampling === "nearest" ? Math.max(1, Math.round(baseScale)) : baseScale;
          const grid = profile.frameGrid ?? resolved.asset.frameGrid;
          const cellW = Math.round(((resolved.asset.width ?? 64) / Math.max(1, grid?.columns ?? 1)) * finalScale);
          const cellH = Math.round(((resolved.asset.height ?? 64) / Math.max(1, grid?.rows ?? 1)) * finalScale);

          let xPx = placement.startX * stageW;
          if (typeof placement.endX === "number") {
            const t = Math.min(1, localSim / Math.max(1, duration));
            xPx = (placement.startX + (placement.endX - placement.startX) * t) * stageW;
          } else if (actionSpec?.stridePxPerCycle && actionSpec.frames.length > 0) {
            const cycles = (localSim * actionSpec.fps) / (fps * actionSpec.frames.length);
            const dir = placement.flipX ? -1 : profile.facing === "left" ? -1 : 1;
            xPx += dir * cycles * actionSpec.stridePxPerCycle * finalScale;
          }
          // 像素画角色坐标吸附整数像素网格
          const left = Math.round(xPx - cellW * profile.pivot[0]);
          const top = Math.round(groundY - cellH * profile.pivot[1]);

          return (
            <div key={`actor_${placement.profileId}_${idx}`} style={{ position: "absolute", left, top }}>
              {/* 落地投影 */}
              <div
                style={{
                  position: "absolute",
                  left: Math.round(cellW * 0.2),
                  top: Math.round(cellH * profile.pivot[1] - 10),
                  width: Math.round(cellW * 0.6),
                  height: 16,
                  borderRadius: "50%",
                  background: "rgba(0,0,0,0.45)",
                  filter: "blur(3px)",
                }}
              />
              <SpriteCellView
                src={resolved.url}
                frameIndex={evalRes.spriteIndex}
                grid={grid}
                sampling={profile.sampling}
                width={cellW}
                height={cellH}
                flipX={placement.flipX}
              />
            </div>
          );
        })}

        {/* 3. 技能 VFX 发光叠加层 */}
        {vfxCues.map((cue, idx) => {
          const profile = ctx.manifest.performance.profiles[cue.fxProfileId];
          if (!profile || profile.kind !== "fx") return null;
          const resolved = resolveFrozenAsset(ctx, profile.sourceUri);
          if (!resolved) return null;
          const relSim = simFrame - cue.triggerSimFrame;
          const fxGrid = profile.frameGrid ?? resolved.asset.frameGrid;
          const totalFxFrames = Math.max(1, fxGrid?.frameCount ?? 1);
          const maxDur = cue.durationFrames ?? Math.ceil((totalFxFrames * fps) / Math.max(1, profile.fps));
          if (relSim < 0 || relSim >= maxDur) return null;

          const fxFrameIdx = Math.min(totalFxFrames - 1, Math.floor((relSim * profile.fps) / fps));
          const scale = cue.scale ?? 3;
          const finalScale = profile.sampling === "nearest" ? Math.max(1, Math.round(scale)) : scale;
          const cellW = Math.round(((resolved.asset.width ?? 64) / Math.max(1, fxGrid?.columns ?? 1)) * finalScale);
          const cellH = Math.round(((resolved.asset.height ?? 64) / Math.max(1, fxGrid?.rows ?? 1)) * finalScale);
          const left = Math.round(cue.x * stageW - cellW * profile.anchor[0]);
          const top = Math.round(cue.y * stageH - cellH * profile.anchor[1]);

          return (
            <div key={`fx_${cue.fxProfileId}_${idx}`} style={{ position: "absolute", left, top }}>
              <SpriteCellView
                src={resolved.url}
                frameIndex={fxFrameIdx}
                grid={fxGrid}
                sampling={profile.sampling}
                width={cellW}
                height={cellH}
                blendMode={profile.blend}
              />
            </div>
          );
        })}
      </div>

      {/* 4. 命中受击瞬态闪白层（同步登记进 intentionalFlashSpans，不被质检误杀） */}
      {frameState.flashIntensity > 0 ? (
        <AbsoluteFill
          style={{
            backgroundColor: `rgba(255, 255, 255, ${frameState.flashIntensity})`,
            pointerEvents: "none",
          }}
        />
      ) : null}
    </AbsoluteFill>
  );
};
