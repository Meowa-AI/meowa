// 精灵序列帧与技能特效动画工坊（多帧时间轴编辑、洋葱皮实时回放、独立源保存与按需烘焙 Godot SpriteFrames .tres + AnimatedSprite2D .tscn）
import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { Copy, Film, Package, Pause, Play, Plus, Save, Trash2, X } from "lucide-react";
import {
  decodeBase64Bytes,
  decodePngBytesToRgba,
  encodeBase64Bytes,
  encodeRgbaToPngBytes,
  type GodotSpriteAnchor,
  type SplitPixelFrameEntry,
} from "@meowa/godot-exporters";
import { useCanvasWorkbench } from "../context/CanvasWorkbenchContext.js";

export interface SpriteAnimationWorkshopModalProps {
  readonly assetId: string;
  readonly onSaved?: (frameCount: number, fps: number, primaryCasSha256?: string) => void;
  readonly onCompiled: (
    compiledFiles: readonly string[],
    frameCount: number,
    fps: number,
    primaryCasSha256?: string,
  ) => void;
  readonly onClose: () => void;
}

interface AnimFrameData {
  readonly id: string;
  readonly durationMs: number;
  readonly rgba: Uint8Array;
}

function generateDefaultSlashFrames(size: number): AnimFrameData[] {
  const frames: AnimFrameData[] = [];
  for (let f = 0; f < 4; f += 1) {
    const rgba = new Uint8Array(size * size * 4);
    const radius = 5 + f * 3;
    const cx = Math.floor(size / 2);
    const cy = Math.floor(size / 2);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const dist = Math.hypot(x - cx, y - cy);
        if (Math.abs(dist - radius) <= 1.6 && x + y >= size - 4 - f * 2) {
          const idx = (y * size + x) * 4;
          rgba[idx] = 115;
          rgba[idx + 1] = 239;
          rgba[idx + 2] = 247;
          rgba[idx + 3] = 255;
        }
      }
    }
    frames.push({ id: `f_${f}`, durationMs: 90, rgba });
  }
  return frames;
}

export function SpriteAnimationWorkshopModal(
  props: SpriteAnimationWorkshopModalProps,
): React.ReactElement {
  const { assetId, onSaved, onCompiled, onClose } = props;
  const { adapter, copy } = useCanvasWorkbench();
  const draftId = useId();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [size, setSize] = useState(32);
  const [frames, setFrames] = useState<readonly AnimFrameData[]>(() =>
    generateDefaultSlashFrames(32),
  );
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [fps, setFps] = useState(10);
  const [loop, setLoop] = useState(true);
  const [anchor, setAnchor] = useState<GodotSpriteAnchor>("center");
  const [playing, setPlaying] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [baking, setBaking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void adapter.readSplitSource(assetId).then(async (loaded) => {
      if (cancelled || !loaded || loaded.manifest.format !== "pixel-forge-split") return;
      const m = loaded.manifest;
      const restored: AnimFrameData[] = [];
      for (let i = 0; i < m.frames.length; i += 1) {
        const entry = m.frames[i]!;
        const firstLayer = entry.layers[0];
        if (firstLayer?.pngFile && loaded.companionFilesBase64[firstLayer.pngFile]) {
          const decoded = await decodePngBytesToRgba(
            decodeBase64Bytes(loaded.companionFilesBase64[firstLayer.pngFile]!),
          );
          restored.push({
            id: `f_${i}`,
            durationMs: entry.durationMs,
            rgba: decoded.rgba,
          });
        }
      }
      if (!cancelled && restored.length > 0) {
        setSize(m.width);
        setFrames(restored);
        if (m.godotOptions?.fps) setFps(m.godotOptions.fps);
        if (m.godotOptions?.loop !== undefined) setLoop(m.godotOptions.loop);
        if (m.godotOptions?.anchor) setAnchor(m.godotOptions.anchor);
        setDirty(false);
      }
    });
    return () => {
      cancelled = true;
      void adapter.setDraftStatus(draftId, false);
    };
  }, [adapter, assetId, draftId]);

  useEffect(() => {
    void adapter.setDraftStatus(draftId, dirty, {
      kind: "workshop-draft",
      targetPath: `.meowa/sources/${assetId}/manifest.json`,
      description: `Unsaved Sprite Animation draft: ${assetId}`,
    });
  }, [adapter, assetId, dirty, draftId]);

  useEffect(() => {
    if (!playing || frames.length <= 1) return;
    const timer = window.setInterval(() => {
      setSelectedIndex((prev) => {
        const next = prev + 1;
        if (next >= frames.length) return loop ? 0 : prev;
        return next;
      });
    }, Math.max(30, Math.round(1000 / fps)));
    return () => window.clearInterval(timer);
  }, [fps, frames.length, loop, playing]);

  useEffect(() => {
    const el = canvasRef.current;
    const current = frames[selectedIndex] ?? frames[0];
    if (!el || !current) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(current.rgba), size, size), 0, 0);
  }, [frames, selectedIndex, size]);

  // 组装序列帧源工程载荷，供「仅保存」与「烘焙 Godot 资源」复用
  const buildSplitSourcePayload = useCallback(async () => {
    const companionFilesBase64: Record<string, string> = {};
    const splitFrames: SplitPixelFrameEntry[] = [];
    const frameDurationMs = Math.max(20, Math.round(1000 / fps));

    for (let i = 0; i < frames.length; i += 1) {
      const f = frames[i]!;
      const pngFile = `frame${i}_layer0.png`;
      const pngBytes = await encodeRgbaToPngBytes(f.rgba, size, size);
      companionFilesBase64[pngFile] = encodeBase64Bytes(pngBytes);
      splitFrames.push({
        durationMs: frameDurationMs,
        layers: [
          {
            id: "layer_0",
            name: "Frame",
            visible: true,
            opacity: 1,
            pngFile,
          },
        ],
      });
    }

    return {
      assetId,
      manifest: {
        format: "pixel-forge-split" as const,
        schemaVersion: 1 as const,
        width: size,
        height: size,
        frames: splitFrames,
        godotOptions: {
          animationName: "default",
          timingMode: "uniform" as const,
          fps,
          loop,
          autoplay: true,
          anchor,
          sampling: "nearest" as const,
        },
      },
      companionFilesBase64,
    };
  }, [anchor, assetId, fps, frames, loop, size]);

  // 仅保存序列帧源工程并刷新画布卡片预览，不烘焙 Godot 资源
  const handleSave = useCallback(async () => {
    if (saving || baking) return;
    setSaving(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const payload = await buildSplitSourcePayload();
      const res = await adapter.saveSplitSource(payload);
      setDirty(false);
      setNotice(`${copy.savedSourceNoticePrefix} ${res.sourceDir}`);
      onSaved?.(frames.length, fps, res.primaryCasSha256);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }, [
    adapter,
    baking,
    buildSplitSourcePayload,
    copy.savedSourceNoticePrefix,
    fps,
    frames.length,
    onSaved,
    saving,
  ]);

  // 将当前序列帧原子烘焙为 Godot SpriteFrames / 精灵表资源
  const handleBakeGodot = useCallback(async () => {
    if (saving || baking) return;
    setBaking(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const payload = await buildSplitSourcePayload();
      const res = await adapter.saveSplitSourceAndCompile(payload);
      setDirty(false);
      setNotice(`${copy.compiledNoticePrefix} ${res.compiledFiles.join(", ")}`);
      onCompiled(res.compiledFiles, frames.length, fps, res.primaryCasSha256);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBaking(false);
    }
  }, [
    adapter,
    baking,
    buildSplitSourcePayload,
    copy.compiledNoticePrefix,
    fps,
    frames.length,
    onCompiled,
    saving,
  ]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={copy.animModalTitle}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(31,28,24,0.32)] backdrop-blur-[2px] p-6"
    >
      <div
        className="flex h-[80vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border shadow-2xl"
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
            <Film className="h-4 w-4" style={{ color: "var(--ui-accent)" }} />
            <span className="text-sm font-semibold">{copy.animModalTitle}</span>
            <span className="font-mono text-xs opacity-75">
              {assetId} · {frames.length}f @ {fps} FPS
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving || baking}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium disabled:opacity-50"
              style={{
                backgroundColor: "var(--ui-accent)",
                color: "var(--ui-accent-fg)",
              }}
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? copy.savingBtn : copy.saveBtn}</span>
            </button>
            <button
              type="button"
              disabled={saving || baking}
              onClick={() => void handleBakeGodot()}
              className="inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-medium disabled:opacity-50"
              style={{
                borderColor: "var(--ui-border-strong)",
                backgroundColor: "var(--ui-bg-elevated)",
                color: "var(--ui-text-primary)",
              }}
            >
              <Package className="h-3.5 w-3.5" />
              <span>{baking ? copy.bakingGodotBtn : copy.compileGodotBtn}</span>
            </button>
            <button type="button" onClick={onClose} className="rounded p-1.5 hover:opacity-80">
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {errorMsg ? (
          <div className="border-b px-4 py-1.5 text-xs" style={{ color: "var(--ui-danger)" }}>
            {errorMsg}
          </div>
        ) : null}
        {notice ? (
          <div className="border-b px-4 py-1.5 text-xs" style={{ color: "var(--ui-success)" }}>
            {notice}
          </div>
        ) : null}

        <div className="flex flex-1 overflow-hidden">
          {/* 实时播放视口与当前帧涂抹 */}
          <div
            className="flex flex-1 flex-col items-center justify-center gap-4 p-6"
            style={{ backgroundColor: "var(--ui-bg-app)" }}
          >
            <canvas
              ref={canvasRef}
              width={size}
              height={size}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const px = Math.floor(((e.clientX - rect.left) / rect.width) * size);
                const py = Math.floor(((e.clientY - rect.top) / rect.height) * size);
                setFrames((prev) =>
                  prev.map((f, idx) => {
                    if (idx !== selectedIndex) return f;
                    const next = new Uint8Array(f.rgba);
                    const o = (py * size + px) * 4;
                    next[o] = 255;
                    next[o + 1] = 205;
                    next[o + 2] = 117;
                    next[o + 3] = 255;
                    return { ...f, rgba: next };
                  }),
                );
                setDirty(true);
              }}
              className="cursor-crosshair border shadow-lg"
              style={{
                width: "280px",
                height: "280px",
                imageRendering: "pixelated",
                borderColor: "var(--ui-border-strong)",
                backgroundImage:
                  "repeating-conic-gradient(#2a2e39 0% 25%, #1f222b 0% 50%)",
                backgroundSize: "20px 20px",
              }}
            />

            <div className="flex items-center gap-3 text-xs">
              <button
                type="button"
                onClick={() => setPlaying((p) => !p)}
                className="inline-flex items-center gap-1 rounded border px-3 py-1"
                style={{ borderColor: "var(--ui-border-strong)" }}
              >
                {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                <span>{playing ? copy.pauseBtn : copy.playBtn}</span>
              </button>

              <label className="flex items-center gap-1.5">
                <span>FPS</span>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={fps}
                  onChange={(e) => {
                    setFps(Math.max(1, Math.min(60, Number(e.target.value) || 10)));
                    setDirty(true);
                  }}
                  className="w-14 rounded border px-1.5 py-0.5 font-mono"
                  style={{
                    backgroundColor: "var(--ui-bg-surface)",
                    borderColor: "var(--ui-border)",
                  }}
                />
              </label>

              <select
                value={anchor}
                onChange={(e) => {
                  setAnchor(e.target.value as GodotSpriteAnchor);
                  setDirty(true);
                }}
                className="rounded border px-2 py-1"
                style={{
                  backgroundColor: "var(--ui-bg-surface)",
                  borderColor: "var(--ui-border)",
                }}
              >
                <option value="center">Anchor: Center</option>
                <option value="bottom-center">Anchor: Feet (Bottom)</option>
                <option value="top-left">Anchor: Top-Left</option>
              </select>
            </div>
          </div>
        </div>

        {/* 底部帧序列轨道 */}
        <footer
          className="flex items-center justify-between border-t px-4 py-3 text-xs"
          style={{ borderColor: "var(--ui-border)", backgroundColor: "var(--ui-bg-muted)" }}
        >
          <div className="flex items-center gap-2 overflow-x-auto">
            {frames.map((frame, idx) => (
              <button
                key={frame.id}
                type="button"
                onClick={() => {
                  setPlaying(false);
                  setSelectedIndex(idx);
                }}
                className="rounded border px-3 py-1.5 font-mono"
                style={{
                  borderColor: idx === selectedIndex ? "var(--ui-accent)" : "var(--ui-border)",
                  backgroundColor:
                    idx === selectedIndex ? "var(--ui-accent)" : "var(--ui-bg-surface)",
                  color:
                    idx === selectedIndex ? "var(--ui-accent-fg)" : "var(--ui-text-primary)",
                }}
              >
                #{idx + 1}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setFrames((prev) => [
                  ...prev,
                  {
                    id: `f_${Date.now().toString(36)}`,
                    durationMs: 90,
                    rgba: new Uint8Array(size * size * 4),
                  },
                ]);
                setSelectedIndex(frames.length);
                setDirty(true);
              }}
              className="inline-flex items-center gap-1 rounded border px-2.5 py-1"
              style={{ borderColor: "var(--ui-border-strong)" }}
            >
              <Plus className="h-3 w-3" />
              <span>{copy.addFrameBtn}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const cur = frames[selectedIndex];
                if (!cur) return;
                setFrames((prev) => [
                  ...prev,
                  {
                    id: `f_${Date.now().toString(36)}`,
                    durationMs: cur.durationMs,
                    rgba: new Uint8Array(cur.rgba),
                  },
                ]);
                setDirty(true);
              }}
              className="inline-flex items-center gap-1 rounded border px-2.5 py-1"
              style={{ borderColor: "var(--ui-border-strong)" }}
            >
              <Copy className="h-3 w-3" />
              <span>{copy.duplicateFrameBtn}</span>
            </button>

            {frames.length > 1 ? (
              <button
                type="button"
                onClick={() => {
                  const next = frames.filter((_, i) => i !== selectedIndex);
                  setFrames(next);
                  setSelectedIndex((i) => Math.max(0, Math.min(i, next.length - 1)));
                  setDirty(true);
                }}
                className="rounded border p-1"
                style={{ borderColor: "var(--ui-border)", color: "var(--ui-danger)" }}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        </footer>
      </div>
    </div>
  );
}
