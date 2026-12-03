// 分层二进制源工程编译器（.meowa/sources/<assetId>/manifest.json + 独立无损 PNG/WAV 图层文件）
// 兼容旧版单文件 JSON，同时践行 v2.0 架构规范：将大体积像素/音频字节拆分为独立内容寻址二进制文件以消除快照与 Git 膨胀

import { compileAudioSourceToGodotResFiles, type MeowaAudioSourceDocument } from "./audio.js";
import { decodeBase64Bytes, decodePngBytesToRgba } from "./pngCodec.js";
import {
  compileSpineToGodotResFiles,
  type SpineBoneTransform,
  type SpineGodotTargetRuntime,
  type SpineSkeletonDocument,
} from "./spine.js";
import {
  compileRgbaFramesToGodotResFiles,
  type CompiledGodotOutputFile,
  type GodotSpriteAnchor,
  type GodotSpriteTimingMode,
  type RgbaAnimationFrame,
} from "./sprite.js";
import {
  compileUiLayoutToGodotResFiles,
  type MeowaUiLayoutDocument,
} from "./uiGodotExport.js";

export interface MeowaSpriteCompilePreferences {
  readonly animationName: string;
  readonly timingMode: GodotSpriteTimingMode;
  readonly fps: number;
  readonly loop: boolean;
  readonly autoplay: boolean;
  readonly anchor: GodotSpriteAnchor;
  readonly sampling: "nearest" | "linear";
}

/** 分层存储下的单个像素图层引用（指向同目录独立 PNG 文件名或内联 RGBA） */
export interface SplitPixelLayerEntry {
  readonly id: string;
  readonly name: string;
  readonly visible: boolean;
  readonly opacity: number;
  /** 相对于 .meowa/sources/<assetId>/ 的无损 PNG 文件名，如 "frame0_layer0.png" */
  readonly pngFile?: string;
  /** 兼容内存传递或旧版格式的 Base64 RGBA */
  readonly rgbaBase64?: string;
}

export interface SplitPixelFrameEntry {
  readonly durationMs: number;
  readonly layers: readonly SplitPixelLayerEntry[];
}

/** .meowa/sources/<assetId>/manifest.json 的标准判别联合结构 */
export type MeowaSplitSourceManifest =
  | {
      readonly format: "pixel-forge-split";
      readonly schemaVersion: 1;
      readonly width: number;
      readonly height: number;
      readonly targetSubdir?: string;
      readonly frames: readonly SplitPixelFrameEntry[];
      readonly godotOptions?: Partial<MeowaSpriteCompilePreferences>;
    }
  | {
      readonly format: "spine-split";
      readonly schemaVersion: 1;
      readonly targetSubdir?: string;
      readonly targetRuntime?: SpineGodotTargetRuntime;
      readonly skeleton: SpineSkeletonDocument;
      readonly boneTransforms?: Readonly<Record<string, Partial<SpineBoneTransform>>>;
      readonly atlasText: string;
      readonly textureFiles: readonly string[];
      readonly defaultAnimation?: string;
      readonly defaultSkin?: string;
    }
  | {
      readonly format: "audio-split";
      readonly schemaVersion: 1;
      readonly audioFile?: string;
      readonly audioDoc: MeowaAudioSourceDocument;
    }
  | {
      readonly format: "ui-split";
      readonly schemaVersion: 1;
      readonly targetSubdir?: string;
      readonly layout: MeowaUiLayoutDocument;
    };

/** Alpha 预乘多图层合成算法（与前端画板像素级严格一致） */
export function compositeRgbaLayers(
  layers: ReadonlyArray<{ readonly opacity: number; readonly rgba: Uint8Array }>,
  width: number,
  height: number,
): Uint8Array {
  const expectedBytes = width * height * 4;
  const output = new Uint8Array(expectedBytes);
  if (layers.length === 0) return output;
  if (layers.length === 1 && layers[0]!.opacity >= 1) {
    output.set(layers[0]!.rgba.subarray(0, expectedBytes));
    return output;
  }

  for (let offset = 0; offset < expectedBytes; offset += 4) {
    let outR = 0;
    let outG = 0;
    let outB = 0;
    let outAlpha = 0;
    for (const layer of layers) {
      const srcAlpha = (layer.rgba[offset + 3]! / 255) * Math.max(0, Math.min(1, layer.opacity));
      if (srcAlpha <= 0) continue;
      const nextAlpha = srcAlpha + outAlpha * (1 - srcAlpha);
      if (nextAlpha <= 0) continue;
      outR = (layer.rgba[offset]! * srcAlpha + outR * outAlpha * (1 - srcAlpha)) / nextAlpha;
      outG =
        (layer.rgba[offset + 1]! * srcAlpha + outG * outAlpha * (1 - srcAlpha)) / nextAlpha;
      outB =
        (layer.rgba[offset + 2]! * srcAlpha + outB * outAlpha * (1 - srcAlpha)) / nextAlpha;
      outAlpha = nextAlpha;
    }
    output[offset] = Math.round(outR);
    output[offset + 1] = Math.round(outG);
    output[offset + 2] = Math.round(outB);
    output[offset + 3] = Math.round(outAlpha * 255);
  }
  return output;
}

/**
 * 将分层源工程清单与附带的二进制文件表无头编译为 Godot 4.6 res:// 目标文件集合
 */
export async function compileSplitSourceToGodotResFiles(
  assetId: string,
  manifest: MeowaSplitSourceManifest,
  companionFiles: Readonly<Record<string, Uint8Array>>,
): Promise<ReadonlyArray<CompiledGodotOutputFile>> {
  if (manifest.format === "pixel-forge-split") {
    const prefs: MeowaSpriteCompilePreferences = {
      animationName: manifest.godotOptions?.animationName ?? "default",
      timingMode: manifest.godotOptions?.timingMode ?? "source",
      fps: manifest.godotOptions?.fps ?? 10,
      loop: manifest.godotOptions?.loop ?? true,
      autoplay: manifest.godotOptions?.autoplay ?? true,
      anchor: manifest.godotOptions?.anchor ?? "center",
      sampling: manifest.godotOptions?.sampling ?? "nearest",
    };

    const compiledFrames: RgbaAnimationFrame[] = [];
    for (const frame of manifest.frames) {
      const resolvedLayers: Array<{ opacity: number; rgba: Uint8Array }> = [];
      for (const layer of frame.layers) {
        if (!layer.visible || layer.opacity <= 0) continue;
        if (layer.pngFile) {
          const pngBytes = companionFiles[layer.pngFile];
          if (!pngBytes) {
            throw new Error(`Missing split layer PNG file: ${layer.pngFile}`);
          }
          const decoded = await decodePngBytesToRgba(pngBytes);
          resolvedLayers.push({ opacity: layer.opacity, rgba: decoded.rgba });
        } else if (layer.rgbaBase64) {
          resolvedLayers.push({
            opacity: layer.opacity,
            rgba: decodeBase64Bytes(layer.rgbaBase64),
          });
        }
      }
      compiledFrames.push({
        width: manifest.width,
        height: manifest.height,
        durationMs: frame.durationMs,
        rgba: compositeRgbaLayers(resolvedLayers, manifest.width, manifest.height),
      });
    }

    return compileRgbaFramesToGodotResFiles({
      assetId,
      targetSubdir: manifest.targetSubdir ?? `assets/sprites/${assetId}`,
      frames: compiledFrames,
      animated: compiledFrames.length > 1,
      sampling: prefs.sampling,
      options: prefs,
    });
  }

  if (manifest.format === "spine-split") {
    const textures = manifest.textureFiles.map((fileName) => {
      const bytes = companionFiles[fileName];
      if (!bytes) {
        throw new Error(`Missing Spine texture file: ${fileName}`);
      }
      return { fileName, pngBytes: bytes };
    });
    return compileSpineToGodotResFiles({
      assetId,
      targetSubdir: manifest.targetSubdir ?? `assets/spine/${assetId}`,
      skeleton: manifest.skeleton,
      boneTransforms: manifest.boneTransforms,
      atlasText: manifest.atlasText,
      textures,
      defaultAnimation: manifest.defaultAnimation,
      defaultSkin: manifest.defaultSkin,
      targetRuntime: manifest.targetRuntime ?? "stock-spriteframes",
    });
  }

  if (manifest.format === "audio-split") {
    const rawOverride = manifest.audioFile ? companionFiles[manifest.audioFile] : undefined;
    return compileAudioSourceToGodotResFiles(assetId, manifest.audioDoc, rawOverride);
  }

  if (manifest.format === "ui-split") {
    return compileUiLayoutToGodotResFiles(assetId, manifest.layout, manifest.targetSubdir);
  }

  throw new Error("Unsupported split source manifest format.");
}
