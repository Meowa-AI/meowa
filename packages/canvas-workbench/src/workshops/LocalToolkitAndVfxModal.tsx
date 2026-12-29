// 端侧本地零网络秒算与游戏特效工坊（Local Remove-BG · Pixelate · Combat VFX · 2D Normal Map · Auto-Split）
// 100% 运行在客户端本机内存（0ms 网络延迟、0 云端排队、0 积分消耗），保存后直入 Local CAS 与 Godot res:// 目录！

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Eraser,
  Grid,
  Save,
  Scissors,
  Sparkles,
  Sun,
  Wand2,
  X,
} from "lucide-react";
import {
  bakeLocalVfxFrames,
  BUILTIN_PIXEL_PALETTES,
  computeOpaqueBoundsRgba,
  decodeBase64Bytes,
  decodePngBytesToRgba,
  encodeBase64Bytes,
  encodeRgbaToPngBytes,
  generateNormalMapRgba,
  pixelateLocalRgba,
  removeBackgroundLocalRgba,
  splitSpriteComponentsRgba,
  type LocalRemoveBgMode,
  type LocalVfxPresetKind,
  type RgbaAnimationFrame,
} from "@meowa/godot-exporters";
import { useCanvasWorkbench } from "../context/CanvasWorkbenchContext.js";
import type { CanvasImageNode } from "../types.js";

type ToolkitTab = "remove-bg" | "pixelate" | "vfx" | "normal-map" | "split";

export interface LocalToolkitSplitCreatedItem {
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly compiledPath: string;
  readonly primaryCasSha256?: string;
}

export interface LocalToolkitAndVfxModalProps {
  readonly node: CanvasImageNode;
  readonly sourceImageUrl: string | null;
  /** 指定初始打开的工具页签（例如从启动台「免费特效库」进入时直达 vfx） */
  readonly initialTab?: ToolkitTab;
  readonly onAppliedSingle: (result: {
    readonly compiledFiles: readonly string[];
    readonly width: number;
    readonly height: number;
    readonly frameCount: number;
    readonly fps: number;
    readonly primaryCasSha256?: string;
  }) => void;
  readonly onAppliedSplitComponents?: (items: readonly LocalToolkitSplitCreatedItem[]) => void;
  readonly onClose: () => void;
}

export function LocalToolkitAndVfxModal(
  props: LocalToolkitAndVfxModalProps,
): React.ReactElement {
  const { node, sourceImageUrl, initialTab, onAppliedSingle, onAppliedSplitComponents, onClose } =
    props;
  const { adapter, locale } = useCanvasWorkbench();
  const isZh = locale !== "en";

  const [tab, setTab] = useState<ToolkitTab>(initialTab ?? "remove-bg");
  const [sourceFrame, setSourceFrame] = useState<{
    readonly width: number;
    readonly height: number;
    readonly rgba: Uint8Array;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 1. 去背景参数
  const [bgMode, setBgMode] = useState<LocalRemoveBgMode>("auto-edge-flood");
  const [keyColor, setKeyColor] = useState("#ffffff");
  const [useCustomKeyColor, setUseCustomKeyColor] = useState(false);
  const [tolerance, setTolerance] = useState(38);
  const [feather, setFeather] = useState(8);
  const [alphaClip, setAlphaClip] = useState(16);

  // 2. 像素化参数
  const [targetPixelWidth, setTargetPixelWidth] = useState(64);
  const [paletteId, setPaletteId] = useState<keyof typeof BUILTIN_PIXEL_PALETTES>("none");

  // 3. 战斗特效 VFX 参数
  const [vfxPreset, setVfxPreset] = useState<LocalVfxPresetKind>("sword-slash");
  const [vfxTint, setVfxTint] = useState("#38bdf8");
  const [vfxFramesCount, setVfxFramesCount] = useState(6);
  const [vfxIntensity, setVfxIntensity] = useState(1.0);
  const [previewFrameIdx, setPreviewFrameIdx] = useState(0);

  // 4. 法线光照参数
  const [normalStrength, setNormalStrength] = useState(2.6);
  const [lightDir, setLightDir] = useState({ x: 0.45, y: -0.45 });

  // 5. 自动拆件参数
  const [minArea, setMinArea] = useState(24);
  const [gapMerge, setGapMerge] = useState(3);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // 加载原始 RGBA（优先从已水合的 .meowa/sources/<id>/ 无损 PNG 读取，回退从本地 CAS / 代理 URL 解码）
  useEffect(() => {
    let cancelled = false;
    const loadSource = async () => {
      try {
        const split = await adapter.readSplitSource(node.id).catch(() => null);
        if (split && split.manifest.format === "pixel-forge-split") {
          const firstLayer = split.manifest.frames[0]?.layers[0];
          const b64 = firstLayer?.pngFile
            ? split.companionFilesBase64[firstLayer.pngFile]
            : undefined;
          if (b64) {
            const decoded = await decodePngBytesToRgba(decodeBase64Bytes(b64));
            if (!cancelled) {
              setSourceFrame(decoded);
              return;
            }
          }
        }

        if (sourceImageUrl && typeof document !== "undefined") {
          const img = new Image();
          img.crossOrigin = "anonymous";
          await new Promise<void>((resolve, reject) => {
            img.onload = () => resolve();
            img.onerror = () => reject(new Error("Failed to load image for local processing"));
            img.src = sourceImageUrl;
          });
          const w = Math.max(1, Math.min(2048, img.naturalWidth || node.media.naturalWidth || 64));
          const h = Math.max(1, Math.min(2048, img.naturalHeight || node.media.naturalHeight || 64));
          const offscreen = document.createElement("canvas");
          offscreen.width = w;
          offscreen.height = h;
          const ctx = offscreen.getContext("2d");
          if (ctx) {
            ctx.drawImage(img, 0, 0, w, h);
            const imgData = ctx.getImageData(0, 0, w, h);
            if (!cancelled) {
              setSourceFrame({
                width: w,
                height: h,
                rgba: new Uint8Array(imgData.data.buffer.slice(0)),
              });
              return;
            }
          }
        }

        // 无现有图时生成默认演示角色以便随时测试全部端侧工坊
        const demoW = 48;
        const demoH = 48;
        const demo = new Uint8Array(demoW * demoH * 4);
        for (let y = 0; y < demoH; y += 1) {
          for (let x = 0; x < demoW; x += 1) {
            const off = (y * demoW + x) * 4;
            const inBody = Math.hypot(x - 24, y - 25) <= 13;
            demo[off] = inBody ? 56 : 255;
            demo[off + 1] = inBody ? 189 : 255;
            demo[off + 2] = inBody ? 248 : 255;
            demo[off + 3] = 255;
          }
        }
        if (!cancelled) setSourceFrame({ width: demoW, height: demoH, rgba: demo });
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    };
    void loadSource();
    return () => {
      cancelled = true;
    };
  }, [adapter, node.id, node.media.naturalHeight, node.media.naturalWidth, sourceImageUrl]);

  // 实时计算当前 Tab 的本地秒算结果（0 网络开销）
  const computedResult = useMemo(() => {
    if (!sourceFrame) return null;
    const { width, height, rgba } = sourceFrame;

    if (tab === "remove-bg") {
      const removed = removeBackgroundLocalRgba(rgba, width, height, {
        mode: bgMode,
        ...(useCustomKeyColor || bgMode === "chroma-key" ? { keyColorHex: keyColor } : {}),
        tolerance,
        feather,
        alphaClipThreshold: alphaClip,
      });
      const bounds = computeOpaqueBoundsRgba(removed.rgba, width, height);
      return {
        kind: "single" as const,
        frames: [{ width, height, durationMs: 100, rgba: removed.rgba }],
        info: `${isZh ? "检测背景" : "Detected BG"}: ${removed.detectedBgHex} · ${isZh ? "碰撞盒" : "Hitbox"}: ${bounds.width}×${bounds.height}`,
      };
    }

    if (tab === "pixelate") {
      const pix = pixelateLocalRgba(rgba, width, height, {
        targetWidth: targetPixelWidth,
        palette: paletteId,
      });
      return {
        kind: "single" as const,
        frames: [{ width: pix.width, height: pix.height, durationMs: 100, rgba: pix.rgba }],
        info: `${pix.width}×${pix.height}px · ${paletteId === "none" ? "TrueColor" : paletteId.toUpperCase()}`,
      };
    }

    if (tab === "vfx") {
      const baked = bakeLocalVfxFrames(
        [{ width, height, durationMs: 75, rgba }],
        {
          preset: vfxPreset,
          tintHex: vfxTint,
          frameCount: vfxFramesCount,
          intensity: vfxIntensity,
        },
      );
      return {
        kind: "anim" as const,
        frames: baked,
        info: `VFX: ${vfxPreset} · ${baked.length} frames @ 13fps`,
      };
    }

    if (tab === "normal-map") {
      const normal = generateNormalMapRgba(rgba, width, height, normalStrength);
      // 叠加实时 2D 点光源漫反射预览图（保存时将法线贴图写入工程）
      const lit = new Uint8Array(width * height * 4);
      const lx = lightDir.x;
      const ly = lightDir.y;
      const lz = 0.65;
      const lLen = Math.hypot(lx, ly, lz) || 1;
      for (let i = 0; i < width * height; i += 1) {
        const off = i * 4;
        const a = rgba[off + 3]!;
        if (a < 8) continue;
        const nx = (normal[off]! / 255) * 2 - 1;
        const ny = (normal[off + 1]! / 255) * 2 - 1;
        const nz = (normal[off + 2]! / 255) * 2 - 1;
        const ndotl = Math.max(0.18, (nx * lx + ny * ly + nz * lz) / lLen);
        const factor = Math.min(1.65, ndotl * 1.45);
        lit[off] = Math.min(255, Math.round(rgba[off]! * factor));
        lit[off + 1] = Math.min(255, Math.round(rgba[off + 1]! * factor));
        lit[off + 2] = Math.min(255, Math.round(rgba[off + 2]! * factor));
        lit[off + 3] = a;
      }
      return {
        kind: "normal" as const,
        normalRgba: normal,
        frames: [{ width, height, durationMs: 100, rgba: lit }],
        info: `${isZh ? "移动鼠标测试 2D 动态点光源" : "Move cursor over preview to test 2D lighting"}`,
      };
    }

    // split：连通域智能自动拆件
    const components = splitSpriteComponentsRgba(rgba, width, height, {
      minPixelArea: minArea,
      gapMergePx: gapMerge,
    });
    return {
      kind: "split" as const,
      components,
      frames: [{ width, height, durationMs: 100, rgba }],
      info: `${isZh ? "自动识别独立组件" : "Detected components"}: ${components.length}`,
    };
  }, [
    alphaClip,
    bgMode,
    feather,
    gapMerge,
    isZh,
    keyColor,
    lightDir.x,
    lightDir.y,
    minArea,
    normalStrength,
    paletteId,
    sourceFrame,
    tab,
    targetPixelWidth,
    tolerance,
    useCustomKeyColor,
    vfxFramesCount,
    vfxIntensity,
    vfxPreset,
    vfxTint,
  ]);

  // VFX 预览帧循环播放
  useEffect(() => {
    if (tab !== "vfx" || !computedResult || computedResult.frames.length <= 1) {
      setPreviewFrameIdx(0);
      return undefined;
    }
    const timer = window.setInterval(() => {
      setPreviewFrameIdx((i) => (i + 1) % computedResult.frames.length);
    }, 80);
    return () => window.clearInterval(timer);
  }, [computedResult, tab]);

  // 将实时计算帧绘制到 HTML5 Canvas（并在自动拆件模式下绘制每个组件的包围框）
  useEffect(() => {
    const cvs = previewCanvasRef.current;
    if (!cvs || !computedResult || computedResult.frames.length === 0) return;
    const frame: RgbaAnimationFrame =
      computedResult.frames[previewFrameIdx % computedResult.frames.length]!;
    cvs.width = frame.width;
    cvs.height = frame.height;
    const ctx = cvs.getContext("2d");
    if (!ctx) return;
    const clamped = new Uint8ClampedArray(frame.width * frame.height * 4);
    clamped.set(frame.rgba);
    const imgData = new ImageData(clamped, frame.width, frame.height);
    ctx.putImageData(imgData, 0, 0);

    if (computedResult.kind === "split") {
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = Math.max(1, Math.round(frame.width / 180));
      for (const comp of computedResult.components) {
        ctx.strokeRect(comp.bbox[0], comp.bbox[1], comp.width, comp.height);
      }
    }
  }, [computedResult, previewFrameIdx]);

  const handleApplyAndBake = useCallback(async () => {
    if (!computedResult || saving) return;
    setSaving(true);
    setError(null);
    try {
      if (computedResult.kind === "split") {
        if (computedResult.components.length === 0) {
          throw new Error(isZh ? "未检测到可拆分的独立前景组件" : "No foreground components detected");
        }
        const createdItems: LocalToolkitSplitCreatedItem[] = [];
        for (const comp of computedResult.components.slice(0, 32)) {
          const partId = `${node.id}_part_${comp.index + 1}`;
          const pngBytes = await encodeRgbaToPngBytes(comp.rgba, comp.width, comp.height);
          const compiled = await adapter.saveSplitSourceAndCompile({
            assetId: partId,
            manifest: {
              format: "pixel-forge-split",
              schemaVersion: 1,
              width: comp.width,
              height: comp.height,
              frames: [
                {
                  durationMs: 100,
                  layers: [
                    {
                      id: "layer_0",
                      name: "Split Part",
                      visible: true,
                      opacity: 1,
                      pngFile: "frame0_layer0.png",
                    },
                  ],
                },
              ],
              godotOptions: { sampling: node.presentation.sampling },
            },
            companionFilesBase64: {
              "frame0_layer0.png": encodeBase64Bytes(pngBytes),
            },
          });
          createdItems.push({
            title: `${node.title ?? node.id} #${comp.index + 1}`,
            width: comp.width,
            height: comp.height,
            compiledPath: compiled.compiledFiles[0] ?? `assets/sprites/${partId}.png`,
            primaryCasSha256: (compiled as { primaryCasSha256?: string }).primaryCasSha256,
          });
        }
        onAppliedSplitComponents?.(createdItems);
        onClose();
        return;
      }

      const framesToSave =
        computedResult.kind === "normal" && sourceFrame
          ? [
              {
                width: sourceFrame.width,
                height: sourceFrame.height,
                durationMs: 100,
                rgba: computedResult.normalRgba,
              },
            ]
          : computedResult.frames;

      const companionFilesBase64: Record<string, string> = {};
      const manifestFrames = [];
      for (let idx = 0; idx < framesToSave.length; idx += 1) {
        const f = framesToSave[idx]!;
        const pngBytes = await encodeRgbaToPngBytes(f.rgba, f.width, f.height);
        const fileName = `frame${idx}_layer0.png`;
        companionFilesBase64[fileName] = encodeBase64Bytes(pngBytes);
        manifestFrames.push({
          durationMs: f.durationMs,
          layers: [
            { id: "layer_0", name: "Processed", visible: true, opacity: 1, pngFile: fileName },
          ],
        });
      }

      const first = framesToSave[0]!;
      const targetId = computedResult.kind === "normal" ? `${node.id}_normal` : node.id;
      const compiled = await adapter.saveSplitSourceAndCompile({
        assetId: targetId,
        manifest: {
          format: "pixel-forge-split",
          schemaVersion: 1,
          width: first.width,
          height: first.height,
          frames: manifestFrames,
          godotOptions: {
            fps: 13,
            sampling: tab === "pixelate" ? "nearest" : node.presentation.sampling,
          },
        },
        companionFilesBase64,
      });

      onAppliedSingle({
        compiledFiles: compiled.compiledFiles,
        width: first.width,
        height: first.height,
        frameCount: framesToSave.length,
        fps: 13,
        primaryCasSha256: (compiled as { primaryCasSha256?: string }).primaryCasSha256,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }, [
    adapter,
    computedResult,
    isZh,
    node.id,
    node.presentation.sampling,
    node.title,
    onAppliedSingle,
    onAppliedSplitComponents,
    onClose,
    saving,
    sourceFrame,
    tab,
  ]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Local Image & VFX Toolkit"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(15,23,42,0.48)] p-6 backdrop-blur-[2px]"
    >
      <div
        className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border shadow-2xl"
        style={{
          backgroundColor: "var(--ui-bg-surface)",
          borderColor: "var(--ui-border-strong)",
          color: "var(--ui-text-primary)",
        }}
      >
        {/* 头部与五大端侧秒算工坊 Tab 切换 */}
        <header
          className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3"
          style={{ borderColor: "var(--ui-border)" }}
        >
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Wand2 className="h-4 w-4" style={{ color: "var(--ui-accent)" }} />
            <span>
              {isZh
                ? `端侧零延迟图像与特效工坊 — ${node.title ?? node.id}`
                : `Local Zero-Latency Media & VFX Studio — ${node.title ?? node.id}`}
            </span>
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 hover:opacity-80">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div
          className="flex flex-wrap gap-1.5 border-b px-4 py-2 text-xs"
          style={{ backgroundColor: "var(--ui-bg-elevated)", borderColor: "var(--ui-border)" }}
        >
          {(
            [
              { id: "remove-bg", icon: <Eraser className="h-3.5 w-3.5" />, label: isZh ? "本地去背景/抠图" : "Remove BG" },
              { id: "pixelate", icon: <Grid className="h-3.5 w-3.5" />, label: isZh ? "一键像素化/调色板" : "Pixelate & Palette" },
              { id: "vfx", icon: <Sparkles className="h-3.5 w-3.5" />, label: isZh ? "战斗特效工坊 (VFX)" : "Combat VFX" },
              { id: "normal-map", icon: <Sun className="h-3.5 w-3.5" />, label: isZh ? "2D 法线与动态光照" : "2D Normal & Light" },
              { id: "split", icon: <Scissors className="h-3.5 w-3.5" />, label: isZh ? "自动连通域拆件" : "Auto Split Parts" },
            ] as const
          ).map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium"
                style={{
                  backgroundColor: active ? "var(--ui-accent)" : "transparent",
                  color: active ? "var(--ui-accent-fg)" : "var(--ui-text-secondary)",
                }}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* 主体：左侧 60fps 棋盘格实时预览舞台 + 右侧零延迟参数滑杆 */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 md:grid-cols-[1fr_290px]">
          <div className="flex flex-col items-center justify-center rounded-xl border p-4"
            style={{
              borderColor: "var(--ui-border)",
              backgroundImage:
                "repeating-conic-gradient(rgba(128,128,128,0.16) 0% 25%, transparent 0% 50%)",
              backgroundSize: "16px 16px",
            }}
            onPointerMove={(e) => {
              if (tab !== "normal-map") return;
              const rect = e.currentTarget.getBoundingClientRect();
              const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
              const ny = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1;
              setLightDir({ x: nx, y: ny });
            }}
          >
            <canvas
              ref={previewCanvasRef}
              className="max-h-[340px] max-w-full object-contain shadow"
              style={{ imageRendering: "pixelated" }}
            />
            {computedResult ? (
              <div className="mt-3 rounded-full border px-3 py-1 font-mono text-[11px]"
                style={{ backgroundColor: "var(--ui-bg-surface)", borderColor: "var(--ui-border)" }}
              >
                {computedResult.info}
              </div>
            ) : null}
          </div>

          {/* 右侧参数控制区 */}
          <div className="flex flex-col justify-between space-y-4 text-xs">
            <div className="space-y-3.5">
              {tab === "remove-bg" ? (
                <>
                  <label className="block space-y-1">
                    <span className="font-semibold">{isZh ? "去背算法模式" : "Algorithm Mode"}</span>
                    <select
                      value={bgMode}
                      onChange={(e) => setBgMode(e.target.value as LocalRemoveBgMode)}
                      className="w-full rounded border px-2.5 py-1.5"
                      style={{ backgroundColor: "var(--ui-bg-elevated)", borderColor: "var(--ui-border)" }}
                    >
                      <option value="auto-edge-flood">
                        {isZh ? "智能四边洪水（保护内部白眼仁/高光）" : "Smart Edge Flood (Protect Inner Highlights)"}
                      </option>
                      <option value="chroma-key">
                        {isZh ? "全局色度键 ChromaKey（适合镂空绿幕）" : "Global Chroma Key (Green/Magenta Screen)"}
                      </option>
                      <option value="alpha-clean">
                        {isZh ? "半透明毛刺净边（Matte Clean）" : "Alpha Fringe Cleanup"}
                      </option>
                    </select>
                  </label>

                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={useCustomKeyColor || bgMode === "chroma-key"}
                        onChange={(e) => setUseCustomKeyColor(e.target.checked)}
                      />
                      <span>{isZh ? "手动指定背景色" : "Custom Key Color"}</span>
                    </label>
                    <input
                      type="color"
                      value={keyColor}
                      onChange={(e) => {
                        setKeyColor(e.target.value);
                        setUseCustomKeyColor(true);
                      }}
                      className="h-6 w-10 cursor-pointer rounded border-0"
                    />
                  </div>

                  <label className="block space-y-1">
                    <span>{isZh ? "色彩容差" : "Tolerance"}: {tolerance}</span>
                    <input
                      type="range"
                      min={2}
                      max={150}
                      value={tolerance}
                      onChange={(e) => setTolerance(Number(e.target.value))}
                      className="w-full"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span>{isZh ? "边缘柔和羽化（像素画建议 0）" : "Edge Feather"}: {feather}</span>
                    <input
                      type="range"
                      min={0}
                      max={60}
                      value={feather}
                      onChange={(e) => setFeather(Number(e.target.value))}
                      className="w-full"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span>{isZh ? "杂边 Alpha 裁切阈值" : "Alpha Clip"}: {alphaClip}</span>
                    <input
                      type="range"
                      min={0}
                      max={220}
                      value={alphaClip}
                      onChange={(e) => setAlphaClip(Number(e.target.value))}
                      className="w-full"
                    />
                  </label>
                </>
              ) : tab === "pixelate" ? (
                <>
                  <label className="block space-y-1">
                    <span>{isZh ? "目标横向像素分辨率" : "Target Pixel Width"}: {targetPixelWidth}px</span>
                    <input
                      type="range"
                      min={16}
                      max={256}
                      step={4}
                      value={targetPixelWidth}
                      onChange={(e) => setTargetPixelWidth(Number(e.target.value))}
                      className="w-full"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="font-semibold">{isZh ? "经典游戏调色板重映射" : "Retro Palette"}</span>
                    <select
                      value={paletteId}
                      onChange={(e) => setPaletteId(e.target.value as keyof typeof BUILTIN_PIXEL_PALETTES)}
                      className="w-full rounded border px-2.5 py-1.5"
                      style={{ backgroundColor: "var(--ui-bg-elevated)", borderColor: "var(--ui-border)" }}
                    >
                      <option value="none">{isZh ? "保留原画色彩（主色投票抗糊边）" : "Original Colors (Sharp Vote)"}</option>
                      <option value="pico8">PICO-8 (16 Colors)</option>
                      <option value="sweetie16">Sweetie 16 (Indie Fantasy)</option>
                      <option value="gameboy">GameBoy Classic (4 Greens)</option>
                    </select>
                  </label>
                </>
              ) : tab === "vfx" ? (
                <>
                  <label className="block space-y-1">
                    <span className="font-semibold">{isZh ? "战斗特效预设" : "Combat VFX Preset"}</span>
                    <select
                      value={vfxPreset}
                      onChange={(e) => setVfxPreset(e.target.value as LocalVfxPresetKind)}
                      className="w-full rounded border px-2.5 py-1.5"
                      style={{ backgroundColor: "var(--ui-bg-elevated)", borderColor: "var(--ui-border)" }}
                    >
                      <option value="sword-slash">{isZh ? "新月刀光斩击 (Sword Slash)" : "Crescent Sword Slash"}</option>
                      <option value="hit-flash">{isZh ? "受击闪白与余晖 (Hit Flash)" : "Damage Hit Flash"}</option>
                      <option value="afterimage">{isZh ? "高速冲刺幻影残影 (Dash Afterimage)" : "Dash Ghost Afterimage"}</option>
                      <option value="outline-glow">{isZh ? "像素能量外描边 (Outline Glow)" : "Pulsing Pixel Outline"}</option>
                      <option value="dissolve">{isZh ? "像素死亡灰烬消散 (Bayer Dissolve)" : "Pixel Death Dissolve"}</option>
                    </select>
                  </label>

                  <div className="flex items-center justify-between">
                    <span>{isZh ? "特效能量主色" : "Effect Tint"}</span>
                    <input
                      type="color"
                      value={vfxTint}
                      onChange={(e) => setVfxTint(e.target.value)}
                      className="h-6 w-12 cursor-pointer rounded"
                    />
                  </div>

                  <label className="block space-y-1">
                    <span>{isZh ? "生成帧数" : "Frame Count"}: {vfxFramesCount}</span>
                    <input
                      type="range"
                      min={4}
                      max={16}
                      value={vfxFramesCount}
                      onChange={(e) => setVfxFramesCount(Number(e.target.value))}
                      className="w-full"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span>{isZh ? "特效强度" : "Intensity"}: {vfxIntensity.toFixed(1)}x</span>
                    <input
                      type="range"
                      min={0.4}
                      max={1.8}
                      step={0.1}
                      value={vfxIntensity}
                      onChange={(e) => setVfxIntensity(Number(e.target.value))}
                      className="w-full"
                    />
                  </label>
                </>
              ) : tab === "normal-map" ? (
                <label className="block space-y-1">
                  <span>{isZh ? "凹凸法线深度强度" : "Normal Bump Strength"}: {normalStrength.toFixed(1)}</span>
                  <input
                    type="range"
                    min={0.5}
                    max={8}
                    step={0.2}
                    value={normalStrength}
                    onChange={(e) => setNormalStrength(Number(e.target.value))}
                    className="w-full"
                  />
                </label>
              ) : (
                <>
                  <label className="block space-y-1">
                    <span>{isZh ? "最小组件像素面积（过滤杂点）" : "Min Component Area"}: {minArea}px</span>
                    <input
                      type="range"
                      min={4}
                      max={256}
                      value={minArea}
                      onChange={(e) => setMinArea(Number(e.target.value))}
                      className="w-full"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span>{isZh ? "碎片自动合并间距" : "Fragment Merge Gap"}: {gapMerge}px</span>
                    <input
                      type="range"
                      min={0}
                      max={16}
                      value={gapMerge}
                      onChange={(e) => setGapMerge(Number(e.target.value))}
                      className="w-full"
                    />
                  </label>
                </>
              )}

              {error ? (
                <div className="rounded border px-2.5 py-1.5" style={{ borderColor: "var(--ui-danger)", color: "var(--ui-danger)" }}>
                  {error}
                </div>
              ) : null}
            </div>

            <button
              type="button"
              disabled={saving || !computedResult}
              onClick={() => void handleApplyAndBake()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-4 py-2.5 font-semibold disabled:opacity-50"
              style={{
                backgroundColor: "var(--ui-accent)",
                color: "var(--ui-accent-fg)",
              }}
            >
              <Save className="h-4 w-4" />
              <span>
                {saving
                  ? isZh
                    ? "正在烘焙至本地工程..."
                    : "Baking to workspace..."
                  : tab === "split"
                    ? isZh
                      ? "一键拆分为独立节点并落盘"
                      : "Split into Standalone Sprites"
                    : isZh
                      ? "应用并烘焙至本地 CAS 与游戏目录"
                      : "Apply & Bake to Local CAS & Game"}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
