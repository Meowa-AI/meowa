// Godot 4 精灵与逐帧动画导出算法（将 RGBA 帧序列无头烘焙为 res:// 下的 PNG 精灵表 + SpriteFrames .tres + .tscn）
import { encodeRgbaToPngBytes } from "./pngCodec.js";

export const GODOT_SPRITE_EXPORT_MAX_FRAMES = 64;
export const GODOT_SPRITE_EXPORT_MAX_SHEET_PIXELS = 64 * 1024 * 1024;

export type GodotSpriteAnchor = "top-left" | "center" | "bottom-center";
export type GodotSpriteTimingMode = "source" | "uniform";

export interface GodotSpriteExportOptions {
  readonly animationName: string;
  readonly timingMode: GodotSpriteTimingMode;
  readonly fps: number;
  readonly loop: boolean;
  readonly autoplay: boolean;
  readonly anchor: GodotSpriteAnchor;
}

export interface RgbaAnimationFrame {
  readonly width: number;
  readonly height: number;
  readonly durationMs: number;
  readonly rgba: Uint8Array | Uint8ClampedArray;
}

export interface SpritesheetLayout {
  readonly frameCount: number;
  readonly columns: number;
  readonly rows: number;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly width: number;
  readonly height: number;
}

export interface CompiledGodotOutputFile {
  readonly relativeResPath: string;
  readonly content: Uint8Array | string;
}

const clampFps = (value: number): number => Math.max(1, Math.min(60, Number(value) || 8));

const formatGodotFloat = (value: number): string => {
  if (!Number.isFinite(value)) return "0.0";
  if (Number.isInteger(value)) return `${value}.0`;
  return Number(value.toFixed(6)).toString();
};

const escapeGodotString = (value: string): string => JSON.stringify(value);

export function sanitizeGodotSpriteFileStem(
  value: string | null | undefined,
  fallback = "sprite",
): string {
  const sanitized = String(value ?? "")
    .trim()
    .replace(/\.[a-z0-9]+$/iu, "")
    .replace(/[^a-z0-9_-]+/giu, "-")
    .replace(/^-+|-+$/gu, "")
    .toLowerCase();
  return sanitized || fallback;
}

export function getGodotNodeName(fileStem: string): string {
  return (
    fileStem
      .split(/[-_]+/u)
      .filter(Boolean)
      .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
      .join("") || "Sprite"
  );
}

export function computeSpritesheetLayout(
  frameCount: number,
  frameWidth: number,
  frameHeight: number,
): SpritesheetLayout {
  if (frameCount <= 0) {
    throw new Error("At least one frame is required to compute a spritesheet layout.");
  }
  const columns = Math.max(1, Math.ceil(Math.sqrt(frameCount)));
  const rows = Math.max(1, Math.ceil(frameCount / columns));
  return {
    frameCount,
    columns,
    rows,
    frameWidth,
    frameHeight,
    width: columns * frameWidth,
    height: rows * frameHeight,
  };
}

export function packRgbaFramesIntoSpritesheet(frames: ReadonlyArray<RgbaAnimationFrame>): {
  readonly rgba: Uint8Array;
  readonly layout: SpritesheetLayout;
} {
  if (frames.length === 0 || frames.length > GODOT_SPRITE_EXPORT_MAX_FRAMES) {
    throw new Error(`Godot sprite export requires 1..${GODOT_SPRITE_EXPORT_MAX_FRAMES} frames.`);
  }
  const first = frames[0]!;
  const layout = computeSpritesheetLayout(frames.length, first.width, first.height);
  if (layout.width * layout.height > GODOT_SPRITE_EXPORT_MAX_SHEET_PIXELS) {
    throw new Error("Spritesheet exceeds the maximum pixel budget.");
  }

  const sheetRgba = new Uint8Array(layout.width * layout.height * 4);
  const frameRowBytes = first.width * 4;
  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index]!;
    if (frame.width !== first.width || frame.height !== first.height) {
      throw new Error("All animation frames must share identical dimensions.");
    }
    const destX = (index % layout.columns) * first.width;
    const destY = Math.floor(index / layout.columns) * first.height;
    for (let row = 0; row < first.height; row += 1) {
      const srcOffset = row * frameRowBytes;
      const destOffset = ((destY + row) * layout.width + destX) * 4;
      sheetRgba.set(frame.rgba.subarray(srcOffset, srcOffset + frameRowBytes), destOffset);
    }
  }
  return { rgba: sheetRgba, layout };
}

function getAnchorLines(anchor: GodotSpriteAnchor, frameHeight: number): ReadonlyArray<string> {
  if (anchor === "top-left") return ["centered = false"];
  if (anchor === "bottom-center") {
    return ["centered = true", `offset = Vector2(0, ${formatGodotFloat(-frameHeight / 2)})`];
  }
  return ["centered = true"];
}

function getFrameDurationUnits(durationMs: number, options: GodotSpriteExportOptions): number {
  if (options.timingMode === "uniform") return 1;
  return Math.max(0.001, (Math.max(1, durationMs) * clampFps(options.fps)) / 1000);
}

export function buildGodotSpriteFramesTresText(input: {
  readonly fileStem: string;
  readonly resTexturePath: string;
  readonly frames: ReadonlyArray<{ readonly durationMs: number }>;
  readonly layout: SpritesheetLayout;
  readonly options: GodotSpriteExportOptions;
}): string {
  const { fileStem, resTexturePath, frames, layout, options } = input;
  const subResources = frames.map((_, index) => {
    const column = index % layout.columns;
    const row = Math.floor(index / layout.columns);
    return [
      `[sub_resource type="AtlasTexture" id="AtlasTexture_${String(index).padStart(4, "0")}"]`,
      'atlas = ExtResource("1_sheet")',
      "filter_clip = true",
      `region = Rect2(${column * layout.frameWidth}, ${row * layout.frameHeight}, ${layout.frameWidth}, ${layout.frameHeight})`,
    ].join("\n");
  });

  const frameEntries = frames.map((frame, index) =>
    [
      "{",
      `"duration": ${formatGodotFloat(getFrameDurationUnits(frame.durationMs, options))},`,
      `"texture": SubResource("AtlasTexture_${String(index).padStart(4, "0")}")`,
      "}",
    ].join("\n"),
  );
  const animationName = options.animationName.trim() || "default";

  return [
    '[gd_resource type="SpriteFrames" format=3]',
    "",
    `[ext_resource type="Texture2D" path=${escapeGodotString(`res://${resTexturePath}`)} id="1_sheet"]`,
    "",
    subResources.join("\n\n"),
    "",
    "[resource]",
    `resource_name = ${escapeGodotString(`${fileStem}_frames`)}`,
    "animations = [{",
    `"frames": [${frameEntries.join(", ")}],`,
    `"loop": ${options.loop ? "true" : "false"},`,
    `"name": &${escapeGodotString(animationName)},`,
    `"speed": ${formatGodotFloat(clampFps(options.fps))}`,
    "}]",
    "",
  ].join("\n");
}

export function buildSpritesheetMetadataJson(
  fileStem: string,
  imageFileName: string,
  frames: ReadonlyArray<{
    readonly width: number;
    readonly height: number;
    readonly durationMs: number;
  }>,
  layout: SpritesheetLayout,
): string {
  const payload = {
    frames: frames.map((frame, index) => ({
      filename: `frame-${String(index + 1).padStart(3, "0")}.png`,
      frame: {
        x: (index % layout.columns) * frame.width,
        y: Math.floor(index / layout.columns) * frame.height,
        w: frame.width,
        h: frame.height,
      },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: frame.width, h: frame.height },
      sourceSize: { w: frame.width, h: frame.height },
      duration: frame.durationMs,
    })),
    meta: {
      app: "Meowa Studio",
      version: "1",
      image: imageFileName,
      format: "RGBA8888",
      size: { w: layout.width, h: layout.height },
      scale: "1",
      frameTags: [
        { name: fileStem, from: 0, to: Math.max(0, frames.length - 1), direction: "forward" },
      ],
    },
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export async function compileRgbaFramesToGodotResFiles(input: {
  readonly assetId: string;
  readonly targetSubdir?: string | undefined;
  readonly frames: ReadonlyArray<RgbaAnimationFrame>;
  readonly animated: boolean;
  readonly sampling: "nearest" | "linear";
  readonly options: GodotSpriteExportOptions;
}): Promise<ReadonlyArray<CompiledGodotOutputFile>> {
  const fileStem = sanitizeGodotSpriteFileStem(input.assetId);
  const baseDir = input.targetSubdir?.replace(/^\/+|\/+$/gu, "") || `meowa/sprites/${fileStem}`;
  const nodeName = getGodotNodeName(fileStem);
  const textureFilter = input.sampling === "nearest" ? 1 : 2;
  const firstFrame = input.frames[0];
  if (!firstFrame) {
    throw new Error("Cannot compile empty frame list to Godot resources.");
  }
  const anchorLines = getAnchorLines(input.options.anchor, firstFrame.height);

  if (!input.animated && input.frames.length === 1) {
    const pngBytes = await encodeRgbaToPngBytes(
      firstFrame.rgba,
      firstFrame.width,
      firstFrame.height,
    );
    const resTexturePath = `${baseDir}/textures/${fileStem}.png`;
    const resScenePath = `${baseDir}/${fileStem}.tscn`;
    const sceneText = [
      "[gd_scene format=3]",
      "",
      `[ext_resource type="Texture2D" path=${escapeGodotString(`res://${resTexturePath}`)} id="1_texture"]`,
      "",
      `[node name=${escapeGodotString(nodeName)} type="Sprite2D"]`,
      `texture_filter = ${textureFilter}`,
      'texture = ExtResource("1_texture")',
      ...anchorLines,
      "",
    ].join("\n");
    return [
      { relativeResPath: resTexturePath, content: pngBytes },
      { relativeResPath: resScenePath, content: sceneText },
    ];
  }

  const { rgba: sheetRgba, layout } = packRgbaFramesIntoSpritesheet(input.frames);
  const sheetPngBytes = await encodeRgbaToPngBytes(sheetRgba, layout.width, layout.height);
  const sheetFileName = `${fileStem}_spritesheet.png`;
  const resTexturePath = `${baseDir}/textures/${sheetFileName}`;
  const resFramesPath = `${baseDir}/${fileStem}_frames.tres`;
  const resScenePath = `${baseDir}/${fileStem}.tscn`;
  const resSheetJsonPath = `${baseDir}/textures/${fileStem}_spritesheet.json`;
  const animationName = input.options.animationName.trim() || "default";

  const tresText = buildGodotSpriteFramesTresText({
    fileStem,
    resTexturePath,
    frames: input.frames,
    layout,
    options: input.options,
  });

  const sceneText = [
    "[gd_scene format=3]",
    "",
    `[ext_resource type="SpriteFrames" path=${escapeGodotString(`res://${resFramesPath}`)} id="1_frames"]`,
    "",
    `[node name=${escapeGodotString(nodeName)} type="AnimatedSprite2D"]`,
    `texture_filter = ${textureFilter}`,
    'sprite_frames = ExtResource("1_frames")',
    `animation = &${escapeGodotString(animationName)}`,
    ...(input.options.autoplay ? [`autoplay = ${escapeGodotString(animationName)}`] : []),
    ...anchorLines,
    "",
  ].join("\n");

  return [
    { relativeResPath: resTexturePath, content: sheetPngBytes },
    {
      relativeResPath: resSheetJsonPath,
      content: buildSpritesheetMetadataJson(fileStem, sheetFileName, input.frames, layout),
    },
    { relativeResPath: resFramesPath, content: tresText },
    { relativeResPath: resScenePath, content: sceneText },
  ];
}
