// @meowa/godot-exporters 统一公共导出入口
// 纯标准 Web/Node API 实现（零 sharp 原生编译依赖），供本地守护进程与前端创意工坊同构调用

export {
  decodeBase64Bytes,
  decodePngBytesToRgba,
  encodeBase64Bytes,
  encodeRgbaToPngBytes,
  type DecodedRgbaPng,
} from "./pngCodec.js";

export {
  fixPixelArtPngBytes,
  fixPixelArtRgba,
  type PixelArtFixOptions,
  type PixelArtFixOutput,
  type RgbaSurface,
} from "./pixelArtFixer.js";

export {
  checkPixelArtBatchRgba,
  checkPixelArtPngBytes,
  checkPixelArtRgba,
  type PixelArtBatchCheckResult,
  type PixelArtCheckExpectations,
  type PixelArtCheckItem,
  type PixelArtCheckReport,
} from "./pixelArtChecker.js";

export {
  compileAudioSourceToGodotResFiles,
  decodeWavBytesToMonoFloat,
  encodeMonoFloatToWavBytes,
  processPcmSamples,
  synthesizeRetroSfxMonoFloat,
  type MeowaAudioSourceDocument,
  type SfxSynthParams,
  type SfxSynthPreset,
} from "./audio.js";

export {
  buildGodotSpriteFramesTresText,
  buildSpritesheetMetadataJson,
  compileRgbaFramesToGodotResFiles,
  computeSpritesheetLayout,
  GODOT_SPRITE_EXPORT_MAX_FRAMES,
  GODOT_SPRITE_EXPORT_MAX_SHEET_PIXELS,
  getGodotNodeName,
  packRgbaFramesIntoSpritesheet,
  sanitizeGodotSpriteFileStem,
  type CompiledGodotOutputFile,
  type GodotSpriteAnchor,
  type GodotSpriteExportOptions,
  type GodotSpriteTimingMode,
  type RgbaAnimationFrame,
  type SpritesheetLayout,
} from "./sprite.js";

export {
  cloneSpineSkeletonDocument,
  compileSpineToGodotResFiles,
  materializeSpineBoneTransforms,
  normalizeSpineBoneTransform,
  readSpineBoneTransform,
  serializeSpineSkeletonDocument,
  validateSpineSkeletonDocument,
  writeSpineBoneTransform,
  type SpineBoneTransform,
  type SpineGodotTargetRuntime,
  type SpineJsonBone,
  type SpineJsonSkin,
  type SpineJsonSlot,
  type SpineSkeletonDocument,
} from "./spine.js";

export { compileNormalMapToGodotResFiles } from "./normalMap.js";

export {
  compileUiLayoutToGodotResFiles,
  type MeowaUiLayoutDocument,
  type MeowaUiWidgetKind,
  type MeowaUiWidgetSpec,
} from "./uiGodotExport.js";

export {
  compileSplitSourceToGodotResFiles,
  compositeRgbaLayers,
  type MeowaSplitSourceManifest,
  type MeowaSpriteCompilePreferences,
  type SplitPixelFrameEntry,
  type SplitPixelLayerEntry,
} from "./splitSourceCompiler.js";

export {
  BUILTIN_PIXEL_PALETTES,
  computeOpaqueBoundsRgba,
  generateNormalMapRgba,
  pixelateLocalRgba,
  removeBackgroundLocalRgba,
  splitSpriteComponentsRgba,
  type LocalRemoveBgMode,
  type LocalRemoveBgOptions,
  type OpaquePixelBounds,
  type SplitComponentItem,
} from "./localImageAlgorithms.js";

export {
  bakeLocalVfxFrames,
  type LocalVfxBakeOptions,
  type LocalVfxPresetKind,
} from "./localVfxEngine.js";
