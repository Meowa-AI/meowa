// 复古 8-bit 合成器与游戏音频工坊（对标 sfxr 实时示波器试听、裁剪淡入淡出峰值归一化、一键烘焙 WAV + AudioStreamPlayer.tscn）
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Play, Save, Volume2, X } from "lucide-react";
import {
  processPcmSamples,
  synthesizeRetroSfxMonoFloat,
  type SfxSynthPreset,
} from "@meowa/godot-exporters";
import { useCanvasWorkbench } from "../context/CanvasWorkbenchContext.js";

export interface AudioStudioModalProps {
  readonly assetId: string;
  /** 标记该节点已关联云端或外部音频资产，避免 8-bit 合成器在未确认时误覆写原音乐/音效 */
  readonly hasExternalAudio?: boolean;
  readonly onCompiled: (compiledFiles: readonly string[], preset: SfxSynthPreset) => void;
  readonly onClose: () => void;
}

const PRESETS: readonly SfxSynthPreset[] = [
  "jump",
  "laser",
  "coin",
  "explosion",
  "hit",
  "powerup",
];

export function AudioStudioModal(props: AudioStudioModalProps): React.ReactElement {
  const { assetId, hasExternalAudio = false, onCompiled, onClose } = props;
  const { adapter, copy } = useCanvasWorkbench();
  const draftId = useId();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [preset, setPreset] = useState<SfxSynthPreset>("jump");
  const [seed, setSeed] = useState(1337);
  const [durationMs, setDurationMs] = useState(260);
  const [fadeInMs, setFadeInMs] = useState(5);
  const [fadeOutMs, setFadeOutMs] = useState(35);
  const [normalizePeakDb, setNormalizePeakDb] = useState(-1);
  const [hasExistingSynthSource, setHasExistingSynthSource] = useState(false);
  const [confirmOverwriteExternal, setConfirmOverwriteExternal] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void adapter.readSplitSource(assetId).then((loaded) => {
      if (cancelled || !loaded || loaded.manifest.format !== "audio-split") return;
      const doc = loaded.manifest.audioDoc;
      if (doc.sourceMode === "synth") {
        setHasExistingSynthSource(true);
      }
      if (doc.synth?.preset) setPreset(doc.synth.preset);
      if (doc.synth?.seed !== undefined) setSeed(doc.synth.seed);
      if (doc.synth?.durationMs !== undefined) setDurationMs(doc.synth.durationMs);
      if (doc.fadeInMs !== undefined) setFadeInMs(doc.fadeInMs);
      if (doc.fadeOutMs !== undefined) setFadeOutMs(doc.fadeOutMs);
      setDirty(false);
    });
    return () => {
      cancelled = true;
      void adapter.setDraftStatus(draftId, false);
    };
  }, [adapter, assetId, draftId]);

  const overwriteGuardActive = hasExternalAudio && !hasExistingSynthSource && !confirmOverwriteExternal;

  useEffect(() => {
    void adapter.setDraftStatus(draftId, dirty, {
      kind: "workshop-draft",
      targetPath: `.meowa/sources/${assetId}/manifest.json`,
      description: `Unsaved Audio Studio draft: ${assetId}`,
    });
  }, [adapter, assetId, dirty, draftId]);

  const pcmSamples = useMemo(() => {
    const raw = synthesizeRetroSfxMonoFloat({ preset, seed, durationMs }, 44_100);
    return processPcmSamples(raw, 44_100, {
      fadeInMs,
      fadeOutMs,
      normalizePeakDb,
    });
  }, [durationMs, fadeInMs, fadeOutMs, normalizePeakDb, preset, seed]);

  // 实时绘制音频波形示波器
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, el.width, el.height);
    ctx.strokeStyle = "#41a6f6";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    const midY = el.height / 2;
    const step = Math.max(1, Math.floor(pcmSamples.length / el.width));
    for (let x = 0; x < el.width; x += 1) {
      const s = pcmSamples[Math.min(pcmSamples.length - 1, x * step)] ?? 0;
      const y = midY - s * (midY - 12);
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }, [pcmSamples]);

  const playPreview = () => {
    if (typeof window === "undefined" || typeof window.AudioContext === "undefined") return;
    const ctx = new window.AudioContext();
    const buf = ctx.createBuffer(1, pcmSamples.length, 44_100);
    buf.getChannelData(0).set(pcmSamples);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.onended = () => {
      void ctx.close();
    };
    src.start();
  };

  const handleSaveAndCompile = useCallback(async () => {
    setSaving(true);
    setNotice(null);
    try {
      const res = await adapter.saveSplitSourceAndCompile({
        assetId,
        manifest: {
          format: "audio-split",
          schemaVersion: 1,
          audioDoc: {
            format: "meowa-audio",
            version: 1,
            kind: "sfx",
            sourceMode: "synth",
            synth: {
              preset,
              seed,
              durationMs,
            },
            fadeInMs,
            fadeOutMs,
            normalizePeakDb,
          },
        },
      });
      setDirty(false);
      setNotice(`${copy.compiledNoticePrefix} ${res.compiledFiles.join(", ")}`);
      onCompiled(res.compiledFiles, preset);
    } finally {
      setSaving(false);
    }
  }, [
    adapter,
    assetId,
    copy.compiledNoticePrefix,
    durationMs,
    fadeInMs,
    fadeOutMs,
    normalizePeakDb,
    onCompiled,
    preset,
    seed,
  ]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={copy.audioModalTitle}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(31,28,24,0.32)] backdrop-blur-[2px] p-6"
    >
      <div
        className="flex w-full max-w-3xl flex-col overflow-hidden rounded-xl border shadow-2xl"
        style={{
          backgroundColor: "var(--ui-bg-surface)",
          borderColor: "var(--ui-border-strong)",
          color: "var(--ui-text-primary)",
        }}
      >
        <header
          className="flex items-center justify-between border-b px-4 py-3"
          style={{ borderColor: "var(--ui-border)" }}
        >
          <div className="flex items-center gap-2">
            <Volume2 className="h-4 w-4" style={{ color: "var(--ui-accent)" }} />
            <span className="text-sm font-semibold">{copy.audioModalTitle}</span>
            <span className="font-mono text-xs opacity-75">{assetId}</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={playPreview}
              className="inline-flex items-center gap-1 rounded border px-3 py-1.5 text-xs font-medium"
              style={{ borderColor: "var(--ui-border-strong)" }}
            >
              <Play className="h-3.5 w-3.5" />
              <span>{copy.playBtn}</span>
            </button>
            <button
              type="button"
              disabled={saving || overwriteGuardActive}
              onClick={() => void handleSaveAndCompile()}
              className="inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium disabled:opacity-50"
              style={{
                backgroundColor: "var(--ui-accent)",
                color: "var(--ui-accent-fg)",
              }}
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? copy.savingBtn : copy.compileGodotBtn}</span>
            </button>
            <button type="button" onClick={onClose} className="rounded p-1.5 hover:opacity-80">
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {hasExternalAudio && !hasExistingSynthSource ? (
          <div
            className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs"
            style={{
              borderColor: "var(--ui-border)",
              backgroundColor: "var(--ui-bg-elevated)",
              color: "var(--ui-warning)",
            }}
          >
            <span>
              当前音频节点关联了云端或外部音频资产；直接保存将用 8-bit 合成音效覆盖原文件。
            </span>
            <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium">
              <input
                type="checkbox"
                checked={confirmOverwriteExternal}
                onChange={(e) => setConfirmOverwriteExternal(e.target.checked)}
              />
              <span>确认以 8-bit 合成覆盖</span>
            </label>
          </div>
        ) : null}

        {notice ? (
          <div className="border-b px-4 py-1.5 text-xs" style={{ color: "var(--ui-success)" }}>
            {notice}
          </div>
        ) : null}

        <div className="space-y-4 p-5 text-xs">
          {/* 预设按钮行 */}
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  setPreset(p);
                  setSeed((s) => s + 7);
                  setDirty(true);
                }}
                className="rounded border px-3 py-1.5 font-mono uppercase"
                style={{
                  borderColor: preset === p ? "var(--ui-accent)" : "var(--ui-border)",
                  backgroundColor:
                    preset === p ? "var(--ui-accent)" : "var(--ui-bg-elevated)",
                  color: preset === p ? "var(--ui-accent-fg)" : "var(--ui-text-primary)",
                }}
              >
                {p}
              </button>
            ))}
          </div>

          {/* 波形示波器画布 */}
          <div
            className="rounded-lg border p-3"
            style={{ backgroundColor: "var(--ui-bg-app)", borderColor: "var(--ui-border)" }}
          >
            <canvas ref={canvasRef} width={640} height={130} className="w-full" />
          </div>

          {/* 参数滑杆网格 */}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <label className="space-y-1">
              <span className="font-mono">Seed: {seed}</span>
              <input
                type="number"
                value={seed}
                onChange={(e) => {
                  setSeed(Number(e.target.value) || 1);
                  setDirty(true);
                }}
                className="w-full rounded border px-2 py-1 font-mono"
                style={{
                  backgroundColor: "var(--ui-bg-muted)",
                  borderColor: "var(--ui-border)",
                }}
              />
            </label>

            <label className="space-y-1">
              <span className="font-mono">Duration: {durationMs}ms</span>
              <input
                type="range"
                min={60}
                max={1500}
                step={20}
                value={durationMs}
                onChange={(e) => {
                  setDurationMs(Number(e.target.value));
                  setDirty(true);
                }}
                className="w-full"
              />
            </label>

            <label className="space-y-1">
              <span className="font-mono">Fade Out: {fadeOutMs}ms</span>
              <input
                type="range"
                min={0}
                max={400}
                step={5}
                value={fadeOutMs}
                onChange={(e) => {
                  setFadeOutMs(Number(e.target.value));
                  setDirty(true);
                }}
                className="w-full"
              />
            </label>

            <label className="space-y-1">
              <span className="font-mono">Peak: {normalizePeakDb}dB</span>
              <input
                type="range"
                min={-12}
                max={0}
                step={0.5}
                value={normalizePeakDb}
                onChange={(e) => {
                  setNormalizePeakDb(Number(e.target.value));
                  setDirty(true);
                }}
                className="w-full"
              />
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}
