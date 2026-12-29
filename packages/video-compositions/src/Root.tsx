// Remotion 根入口（Root.tsx）：注册统一合成 ID "MeowaVideo" 并动态读取 RenderManifest 尺寸/帧率/总帧数
import React from "react";
import { Composition, registerRoot } from "remotion";
import type { RenderManifest } from "@meowa/video-core";
import { MeowaVideoComposition, type MeowaVideoCompositionProps } from "./RootComposition.js";

const FALLBACK_MANIFEST: RenderManifest = {
  schemaVersion: 1,
  manifestId: "empty",
  manifestSha256: "0".repeat(64),
  projectSlug: "empty",
  revisionId: "rev_0",
  projectRevision: 0,
  baseProjectCommitSeq: 0,
  templateVersion: "video-compositions@0.1.0",
  runtimeVersion: "4.0.550",
  seed: 1,
  locale: "zh-CN",
  quality: "720p",
  width: 1280,
  height: 720,
  fps: 30,
  durationFrames: 30,
  showCaptions: true,
  background: "#080a10",
  provenance: "showcase",
  brand: { name: "Meowa", accent: "#ff4d79" },
  audioMix: {
    sampleRateHz: 48000,
    targetLufs: -16,
    maxTruePeakDbtp: -1.5,
    musicVolume: 0.28,
    duckMusicOnVoice: true,
  },
  timelineHash: "0".repeat(64),
  scriptHash: "0".repeat(64),
  assetHashes: {},
  intentionalFlashSpans: [],
  performance: { schemaVersion: 1, profiles: {} },
  tracks: [],
  assets: {},
  createdAt: "2026-01-01T00:00:00.000Z",
};

export const RemotionRoot: React.FC = () => (
  <Composition
    id="MeowaVideo"
    component={MeowaVideoComposition as unknown as React.ComponentType<Record<string, unknown>>}
    durationInFrames={90}
    fps={30}
    width={1280}
    height={720}
    defaultProps={{
      manifest: FALLBACK_MANIFEST,
      assetBaseUrl: "http://127.0.0.1:0",
    }}
    calculateMetadata={({ props }) => {
      const typed = props as unknown as MeowaVideoCompositionProps;
      const m = typed?.manifest ?? FALLBACK_MANIFEST;
      return {
        durationInFrames: Math.max(1, m.durationFrames),
        fps: m.fps,
        width: m.width,
        height: m.height,
      };
    }}
  />
);

registerRoot(RemotionRoot);
