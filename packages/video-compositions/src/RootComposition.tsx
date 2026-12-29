// 顶层 Remotion 合成根组件（RootComposition）：只消费不可变 RenderManifest，严格整数帧渲染
import React from "react";
import { AbsoluteFill, Audio, interpolate, Sequence, useCurrentFrame } from "remotion";
import type { RenderManifest, VideoClip } from "@meowa/video-core";
import { CaptionClip } from "./clips/CaptionClip.js";
import { CaptureStageClip } from "./clips/CaptureStageClip.js";
import { GameStage2dClip } from "./clips/GameStage2dClip.js";
import { MediaClip } from "./clips/MediaClip.js";
import { MosaicLogoOutroClip } from "./clips/MosaicLogoOutroClip.js";
import { PaperdollShowcaseClip } from "./clips/PaperdollShowcaseClip.js";
import {
  CompositionRuntimeProvider,
  resolveFrozenAsset,
  useCompositionRuntime,
} from "./runtime-context.js";

const ClipTransitionWrapper: React.FC<{
  readonly clip: VideoClip;
  readonly children: React.ReactNode;
}> = ({ clip, children }) => {
  const frame = useCurrentFrame();
  const transIn = clip.transitionIn;
  if (!transIn || transIn.type === "cut" || transIn.durationFrames <= 0) {
    return <AbsoluteFill>{children}</AbsoluteFill>;
  }
  const progress = interpolate(frame, [0, transIn.durationFrames], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  if (transIn.type === "slide-left") {
    return (
      <AbsoluteFill style={{ transform: `translateX(${(1 - progress) * 100}%)` }}>
        {children}
      </AbsoluteFill>
    );
  }
  if (transIn.type === "slide-up") {
    return (
      <AbsoluteFill style={{ transform: `translateY(${(1 - progress) * 100}%)` }}>
        {children}
      </AbsoluteFill>
    );
  }
  return <AbsoluteFill style={{ opacity: progress }}>{children}</AbsoluteFill>;
};

const AudioClipNode: React.FC<{ readonly clip: VideoClip }> = ({ clip }) => {
  const ctx = useCompositionRuntime();
  const frame = useCurrentFrame();
  const duration = Math.max(1, clip.endFrameExclusive - clip.startFrame);
  const resolved = resolveFrozenAsset(ctx, clip.props.src ?? clip.props.sourceUri);
  if (!resolved) return null;
  const baseVol = typeof clip.volume === "number" ? clip.volume : 1;
  const fadeIn = Math.max(0, clip.fadeInFrames ?? 0);
  const fadeOut = Math.max(0, clip.fadeOutFrames ?? 0);
  let gain = baseVol;
  if (fadeIn > 0 && frame < fadeIn) gain *= frame / fadeIn;
  if (fadeOut > 0 && frame > duration - fadeOut) gain *= Math.max(0, (duration - frame) / fadeOut);
  return <Audio src={resolved.url} volume={Math.max(0, Math.min(2, gain))} loop={clip.props.loop === true} />;
};

const VisualClipSwitch: React.FC<{ readonly clip: VideoClip }> = ({ clip }) => {
  switch (clip.type) {
    case "media":
      return <MediaClip clip={clip} />;
    case "capture-stage":
      return <CaptureStageClip clip={clip} />;
    case "game-stage-2d":
      return <GameStage2dClip clip={clip} />;
    case "paperdoll-showcase":
      return <PaperdollShowcaseClip clip={clip} />;
    case "caption":
      return <CaptionClip clip={clip} />;
    case "mosaic-logo-outro":
      return <MosaicLogoOutroClip clip={clip} />;
  }
};

export interface MeowaVideoCompositionProps {
  readonly manifest: RenderManifest;
  readonly assetBaseUrl: string;
}

export const MeowaVideoComposition: React.FC<MeowaVideoCompositionProps> = ({
  manifest,
  assetBaseUrl,
}) => {
  return (
    <CompositionRuntimeProvider value={{ manifest, assetBaseUrl }}>
      <AbsoluteFill style={{ backgroundColor: manifest.background, fontFamily: "system-ui, 'Segoe UI', 'Microsoft YaHei', sans-serif" }}>
        {manifest.tracks.map((track) => {
          if (track.hidden) return null;
          if (track.kind === "audio") {
            if (track.muted) return null;
            return (
              <React.Fragment key={track.id}>
                {track.clips.map((clip) => (
                  <Sequence
                    key={clip.id}
                    from={clip.startFrame}
                    durationInFrames={Math.max(1, clip.endFrameExclusive - clip.startFrame)}
                  >
                    <AudioClipNode clip={clip} />
                  </Sequence>
                ))}
              </React.Fragment>
            );
          }

          return (
            <React.Fragment key={track.id}>
              {track.clips.map((clip) => (
                <Sequence
                  key={clip.id}
                  from={clip.startFrame}
                  durationInFrames={Math.max(1, clip.endFrameExclusive - clip.startFrame)}
                >
                  <ClipTransitionWrapper clip={clip}>
                    <VisualClipSwitch clip={clip} />
                  </ClipTransitionWrapper>
                </Sequence>
              ))}
            </React.Fragment>
          );
        })}
      </AbsoluteFill>
    </CompositionRuntimeProvider>
  );
};
