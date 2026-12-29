// 像素精修与分层绘制工坊（支持多图层 RGBA 绘制、油漆桶、吸管、FFT 网格净边、独立分层源保存与按需 Godot 资源烘焙）
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Eraser,
  Eye,
  EyeOff,
  Layers,
  Package,
  PaintBucket,
  Pencil,
  Pipette,
  Save,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  checkPixelArtRgba,
  compositeRgbaLayers,
  decodeBase64Bytes,
  decodePngBytesToRgba,
  encodeBase64Bytes,
  encodeRgbaToPngBytes,
  fixPixelArtRgba,
  type SplitPixelLayerEntry,
} from "@meowa/godot-exporters";
import { useCanvasWorkbench } from "../context/CanvasWorkbenchContext.js";

export interface PixelEditorModalProps {
  readonly assetId: string;
  readonly initialWidth?: number;
  readonly initialHeight?: number;
  readonly onSaved?: (width: number, height: number, primaryCasSha256?: string) => void;
  readonly onCompiled: (
    compiledFiles: readonly string[],
    width: number,
    height: number,
    primaryCasSha256?: string,
  ) => void;
  readonly onClose: () => void;
}

interface EditableLayer {
  readonly id: string;
  readonly name: string;
  readonly visible: boolean;
  readonly opacity: number;
  readonly rgba: Uint8Array;
}

type PixelTool = "pencil" | "eraser" | "fill" | "eyedropper";

const GAME_PALETTE = [
  "#1a1c2c",
  "#5d275d",
  "#b13e53",
  "#ef7d57",
  "#ffcd75",
  "#a7f070",
  "#38b764",
  "#257179",
  "#29366f",
  "#3b5dc9",
  "#41a6f6",
  "#73eff7",
  "#f4f4f4",
  "#94b0c2",
  "#566c86",
  "#333c57",
] as const;

function hexToRgba(hex: string): [number, number, number, number] {
  const clean = hex.replace(/^#/u, "");
  const num = Number.parseInt(clean.length === 6 ? clean : "41a6f6", 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255, 255];
}

function rgbaToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function createStarterKnightRgba(width: number, height: number): Uint8Array {
  const buf = new Uint8Array(width * height * 4);
  const cx = Math.floor(width / 2);
  const cy = Math.floor(height / 2);
  for (let y = cy - 6; y <= cy + 6; y += 1) {
    for (let x = cx - 4; x <= cx + 4; x += 1) {
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const idx = (y * width + x) * 4;
      const isBorder = x === cx - 4 || x === cx + 4 || y === cy - 6 || y === cy + 6;
      buf[idx] = isBorder ? 26 : 65;
      buf[idx + 1] = isBorder ? 28 : 166;
      buf[idx + 2] = isBorder ? 44 : 246;
      buf[idx + 3] = 255;
    }
  }
  return buf;
}

export function PixelEditorModal(props: PixelEditorModalProps): React.ReactElement {
  const { assetId, initialWidth = 32, initialHeight = 32, onSaved, onCompiled, onClose } = props;
  const { adapter, copy } = useCanvasWorkbench();
  const draftId = useId();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const paintingRef = useRef(false);

  const [width, setWidth] = useState(initialWidth);
  const [height, setHeight] = useState(initialHeight);
  const [layers, setLayers] = useState<readonly EditableLayer[]>(() => [
    {
      id: "layer_0",
      name: "Base",
      visible: true,
      opacity: 1,
      rgba: createStarterKnightRgba(initialWidth, initialHeight),
    },
  ]);
  const [activeLayerId, setActiveLayerId] = useState("layer_0");
  const [tool, setTool] = useState<PixelTool>("pencil");
  const [colorHex, setColorHex] = useState("#41a6f6");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [baking, setBaking] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // 启动时尝试从 .meowa/sources/<assetId> 恢复分层无损 PNG 图层
  useEffect(() => {
    let cancelled = false;
    void adapter.readSplitSource(assetId).then(async (loaded) => {
      if (cancelled || !loaded || loaded.manifest.format !== "pixel-forge-split") return;
      const m = loaded.manifest;
      const firstFrame = m.frames[0];
      if (!firstFrame) return;
      const restored: EditableLayer[] = [];
      for (const l of firstFrame.layers) {
        if (l.pngFile && loaded.companionFilesBase64[l.pngFile]) {
          const decoded = await decodePngBytesToRgba(
            decodeBase64Bytes(loaded.companionFilesBase64[l.pngFile]!),
          );
          restored.push({
            id: l.id,
            name: l.name,
            visible: l.visible,
            opacity: l.opacity,
            rgba: decoded.rgba,
          });
        }
      }
      if (!cancelled && restored.length > 0) {
        setWidth(m.width);
        setHeight(m.height);
        setLayers(restored);
        setActiveLayerId(restored[0]!.id);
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
      description: `Unsaved Pixel Workshop draft: ${assetId}`,
    });
  }, [adapter, assetId, dirty, draftId]);

  const compositedRgba = useMemo(
    () =>
      compositeRgbaLayers(
        layers.filter((l) => l.visible).map((l) => ({ opacity: l.opacity, rgba: l.rgba })),
        width,
        height,
      ),
    [layers, width, height],
  );

  const checkReport = useMemo(
    () =>
      checkPixelArtRgba(
        { data: compositedRgba, width, height },
        { maxColors: 32 },
      ),
    [compositedRgba, width, height],
  );

  // 将合成画面渲染到 HTML Canvas（像素级硬边缘 + 棋盘格透明底）
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    const imageData = new ImageData(new Uint8ClampedArray(compositedRgba), width, height);
    ctx.putImageData(imageData, 0, 0);
  }, [compositedRgba, width, height]);

  const applyPixelAt = useCallback(
    (px: number, py: number) => {
      if (px < 0 || py < 0 || px >= width || py >= height) return;
      const targetLayer = layers.find((l) => l.id === activeLayerId);
      if (!targetLayer) return;

      if (tool === "eyedropper") {
        const idx = (py * width + px) * 4;
        if (compositedRgba[idx + 3]! > 0) {
          setColorHex(
            rgbaToHex(
              compositedRgba[idx]!,
              compositedRgba[idx + 1]!,
              compositedRgba[idx + 2]!,
            ),
          );
        }
        setTool("pencil");
        return;
      }

      const nextBuf = new Uint8Array(targetLayer.rgba);
      const [r, g, b, a] = tool === "eraser" ? [0, 0, 0, 0] : hexToRgba(colorHex);

      if (tool === "fill") {
        const startIdx = (py * width + px) * 4;
        const sr = nextBuf[startIdx]!;
        const sg = nextBuf[startIdx + 1]!;
        const sb = nextBuf[startIdx + 2]!;
        const sa = nextBuf[startIdx + 3]!;
        if (sr === r && sg === g && sb === b && sa === a) return;

        const visited = new Uint8Array(width * height);
        const queue: Array<[number, number]> = [[px, py]];
        while (queue.length > 0) {
          const [cx, cy] = queue.pop()!;
          if (cx < 0 || cy < 0 || cx >= width || cy >= height) continue;
          const cell = cy * width + cx;
          if (visited[cell]) continue;
          const bi = cell * 4;
          if (
            nextBuf[bi] !== sr ||
            nextBuf[bi + 1] !== sg ||
            nextBuf[bi + 2] !== sb ||
            nextBuf[bi + 3] !== sa
          ) {
            continue;
          }
          visited[cell] = 1;
          nextBuf[bi] = r;
          nextBuf[bi + 1] = g;
          nextBuf[bi + 2] = b;
          nextBuf[bi + 3] = a;
          queue.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
        }
      } else {
        const idx = (py * width + px) * 4;
        nextBuf[idx] = r;
        nextBuf[idx + 1] = g;
        nextBuf[idx + 2] = b;
        nextBuf[idx + 3] = a;
      }

      setLayers((prev) =>
        prev.map((l) => (l.id === activeLayerId ? { ...l, rgba: nextBuf } : l)),
      );
      setDirty(true);
    },
    [activeLayerId, colorHex, compositedRgba, height, layers, tool, width],
  );

  const pointerToPixel = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = Math.floor(((e.clientX - rect.left) / rect.width) * width);
    const py = Math.floor(((e.clientY - rect.top) / rect.height) * height);
    return [px, py];
  };

  const handleAutoFix = () => {
    const target = layers.find((l) => l.id === activeLayerId);
    if (!target) return;
    const fixed = fixPixelArtRgba({ width, height, data: target.rgba });
    setWidth(fixed.width);
    setHeight(fixed.height);
    setLayers((prev) =>
      prev.map((l) => (l.id === activeLayerId ? { ...l, rgba: fixed.rgba } : l)),
    );
    setDirty(true);
  };

  // 组装分层无损 PNG 源工程载荷，供「仅保存」与「烘焙 Godot 资源」复用
  const buildSplitSourcePayload = useCallback(async () => {
    const companionFilesBase64: Record<string, string> = {};
    const splitEntries: SplitPixelLayerEntry[] = [];
    for (let i = 0; i < layers.length; i += 1) {
      const l = layers[i]!;
      const pngFile = `frame0_layer${i}.png`;
      const pngBytes = await encodeRgbaToPngBytes(l.rgba, width, height);
      companionFilesBase64[pngFile] = encodeBase64Bytes(pngBytes);
      splitEntries.push({
        id: l.id,
        name: l.name,
        visible: l.visible,
        opacity: l.opacity,
        pngFile,
      });
    }
    return {
      assetId,
      manifest: {
        format: "pixel-forge-split" as const,
        schemaVersion: 1 as const,
        width,
        height,
        frames: [{ durationMs: 100, layers: splitEntries }],
        godotOptions: {
          sampling: "nearest" as const,
          anchor: "center" as const,
        },
      },
      companionFilesBase64,
    };
  }, [assetId, height, layers, width]);

  // 仅保存源工程（.meowa/sources/<assetId>/）并刷新画布卡片预览，不触发 Godot 烘焙
  const handleSave = useCallback(async () => {
    if (saving || baking) return;
    setSaving(true);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      const payload = await buildSplitSourcePayload();
      const res = await adapter.saveSplitSource(payload);
      setDirty(false);
      setStatusNotice(`${copy.savedSourceNoticePrefix} ${res.sourceDir}`);
      onSaved?.(width, height, res.primaryCasSha256);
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
    height,
    onSaved,
    saving,
    width,
  ]);

  // 将当前最新分层像素原子烘焙为 Godot 贴图与场景资源（assets/sprites/...）
  const handleBakeGodot = useCallback(async () => {
    if (saving || baking) return;
    setBaking(true);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      const payload = await buildSplitSourcePayload();
      const res = await adapter.saveSplitSourceAndCompile(payload);
      setDirty(false);
      setStatusNotice(`${copy.compiledNoticePrefix} ${res.compiledFiles.join(", ")}`);
      onCompiled(res.compiledFiles, width, height, res.primaryCasSha256);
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
    height,
    onCompiled,
    saving,
    width,
  ]);

  // Ctrl+S / Cmd+S 仅执行保存，不附带烘焙 Godot 资源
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
      aria-label={copy.pixelModalTitle}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(31,28,24,0.32)] backdrop-blur-[2px] p-6"
    >
      <div
        className="flex h-[84vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border shadow-2xl"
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
            <Sparkles className="h-4 w-4" style={{ color: "var(--ui-accent)" }} />
            <span className="text-sm font-semibold">{copy.pixelModalTitle}</span>
            <span className="font-mono text-xs opacity-75">
              {assetId} ({width}x{height})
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
          <div className="border-b px-4 py-2 text-xs" style={{ color: "var(--ui-danger)" }}>
            {errorMsg}
          </div>
        ) : null}
        {statusNotice ? (
          <div className="border-b px-4 py-1.5 text-xs" style={{ color: "var(--ui-success)" }}>
            {statusNotice}
          </div>
        ) : null}

        <div className="flex flex-1 overflow-hidden">
          {/* 左侧工具与调色板栏 */}
          <aside
            className="flex w-52 shrink-0 flex-col gap-4 border-r p-3 text-xs"
            style={{ borderColor: "var(--ui-border)", backgroundColor: "var(--ui-bg-muted)" }}
          >
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  ["pencil", <Pencil key="p" className="h-3.5 w-3.5" />, "Pencil"],
                  ["eraser", <Eraser key="e" className="h-3.5 w-3.5" />, "Eraser"],
                  ["fill", <PaintBucket key="f" className="h-3.5 w-3.5" />, "Fill"],
                  ["eyedropper", <Pipette key="i" className="h-3.5 w-3.5" />, "Pick"],
                ] as const
              ).map(([id, icon, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTool(id)}
                  className="inline-flex items-center justify-center gap-1 rounded border py-1.5"
                  style={{
                    borderColor: "var(--ui-border)",
                    backgroundColor:
                      tool === id ? "var(--ui-accent)" : "var(--ui-bg-surface)",
                    color: tool === id ? "var(--ui-accent-fg)" : "var(--ui-text-primary)",
                  }}
                >
                  {icon}
                  <span>{label}</span>
                </button>
              ))}
            </div>

            <div className="space-y-2">
              <input
                type="color"
                value={colorHex}
                onChange={(e) => setColorHex(e.target.value)}
                className="h-8 w-full cursor-pointer rounded border"
              />
              <div className="grid grid-cols-4 gap-1">
                {GAME_PALETTE.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setColorHex(hex)}
                    className="h-6 rounded border"
                    style={{
                      backgroundColor: hex,
                      borderColor: colorHex === hex ? "#ffffff" : "var(--ui-border)",
                    }}
                  />
                ))}
              </div>
            </div>

            {/* 像素质检与自动净边 */}
            <div
              className="space-y-2 rounded border p-2.5"
              style={{
                borderColor: "var(--ui-border)",
                backgroundColor: "var(--ui-bg-surface)",
              }}
            >
              <div className="flex items-center gap-1.5 font-medium">
                <CheckCircle2
                  className="h-3.5 w-3.5"
                  style={{
                    color: checkReport.passed ? "var(--ui-success)" : "var(--ui-warning)",
                  }}
                />
                <span>{checkReport.passed ? copy.pixelCheckClean : copy.pixelCheckIssues}</span>
              </div>
              <div className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                Colors: {checkReport.colorCount} · Stray α:{" "}
                {checkReport.semiTransparentPixels}px
              </div>
              <button
                type="button"
                onClick={handleAutoFix}
                className="w-full rounded border px-2 py-1 text-[11px] font-medium"
                style={{ borderColor: "var(--ui-border-strong)" }}
              >
                {copy.pixelAutoFixBtn}
              </button>
            </div>
          </aside>

          {/* 中央像素绘制视口 */}
          <div
            className="flex flex-1 items-center justify-center p-6"
            style={{ backgroundColor: "var(--ui-bg-app)" }}
          >
            <canvas
              ref={canvasRef}
              width={width}
              height={height}
              onPointerDown={(e) => {
                paintingRef.current = true;
                e.currentTarget.setPointerCapture(e.pointerId);
                const [px, py] = pointerToPixel(e);
                applyPixelAt(px, py);
              }}
              onPointerMove={(e) => {
                if (!paintingRef.current || tool === "fill" || tool === "eyedropper") return;
                const [px, py] = pointerToPixel(e);
                applyPixelAt(px, py);
              }}
              onPointerUp={() => {
                paintingRef.current = false;
              }}
              className="cursor-crosshair border shadow-lg"
              style={{
                width: "384px",
                height: "384px",
                imageRendering: "pixelated",
                borderColor: "var(--ui-border-strong)",
                backgroundImage:
                  "repeating-conic-gradient(#2a2e39 0% 25%, #1f222b 0% 50%)",
                backgroundSize: "24px 24px",
              }}
            />
          </div>

          {/* 右侧图层栈管理 */}
          <aside
            className="flex w-56 shrink-0 flex-col border-l p-3 text-xs"
            style={{ borderColor: "var(--ui-border)", backgroundColor: "var(--ui-bg-muted)" }}
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="inline-flex items-center gap-1 font-semibold">
                <Layers className="h-3.5 w-3.5" /> Layers
              </span>
              <button
                type="button"
                onClick={() => {
                  const id = `layer_${Date.now().toString(36)}`;
                  setLayers((prev) => [
                    ...prev,
                    {
                      id,
                      name: `Layer ${prev.length + 1}`,
                      visible: true,
                      opacity: 1,
                      rgba: new Uint8Array(width * height * 4),
                    },
                  ]);
                  setActiveLayerId(id);
                  setDirty(true);
                }}
                className="rounded border px-2 py-0.5 text-[11px]"
                style={{ borderColor: "var(--ui-border-strong)" }}
              >
                {copy.addLayerBtn}
              </button>
            </div>

            <div className="flex-1 space-y-1.5 overflow-y-auto">
              {layers.map((layer) => {
                const active = layer.id === activeLayerId;
                return (
                  <div
                    key={layer.id}
                    onClick={() => setActiveLayerId(layer.id)}
                    className="flex cursor-pointer items-center justify-between rounded border px-2 py-1.5"
                    style={{
                      borderColor: active ? "var(--ui-accent)" : "var(--ui-border)",
                      backgroundColor: active
                        ? "var(--ui-bg-elevated)"
                        : "var(--ui-bg-surface)",
                    }}
                  >
                    <span className="truncate font-medium">{layer.name}</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setLayers((prev) =>
                            prev.map((l) =>
                              l.id === layer.id ? { ...l, visible: !l.visible } : l,
                            ),
                          );
                          setDirty(true);
                        }}
                      >
                        {layer.visible ? (
                          <Eye className="h-3.5 w-3.5" />
                        ) : (
                          <EyeOff className="h-3.5 w-3.5 opacity-50" />
                        )}
                      </button>
                      {layers.length > 1 ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const remaining = layers.filter((l) => l.id !== layer.id);
                            setLayers(remaining);
                            if (activeLayerId === layer.id && remaining[0]) {
                              setActiveLayerId(remaining[0].id);
                            }
                            setDirty(true);
                          }}
                          style={{ color: "var(--ui-danger)" }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
