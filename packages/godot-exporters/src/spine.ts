// Spine 4.2 骨骼校验、姿态变换烘焙与 Godot 4.6 导出核心
// 修复三方评审 P0/P1：默认产出原版 Godot 4.6 100% 原生兼容的 SpriteFrames (.tres) + AnimatedSprite2D 场景，
// 仅在显式指定 targetRuntime="godot-spine-extension"（工程安装了 godot-spine GDExtension）时输出 SpineSprite 节点
import { decodeBase64Bytes } from "./pngCodec.js";
import {
  getGodotNodeName,
  sanitizeGodotSpriteFileStem,
  type CompiledGodotOutputFile,
} from "./sprite.js";

export interface SpineBoneTransform {
  readonly x: number;
  readonly y: number;
  readonly rotation: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

export interface SpineJsonBone extends Record<string, unknown> {
  name: string;
  parent?: string | undefined;
  length?: number | undefined;
  x?: number | undefined;
  y?: number | undefined;
  rotation?: number | undefined;
  scaleX?: number | undefined;
  scaleY?: number | undefined;
}

export interface SpineJsonSlot extends Record<string, unknown> {
  name: string;
  bone: string;
  attachment?: string | undefined;
}

export interface SpineJsonSkin extends Record<string, unknown> {
  name: string;
  attachments?: Record<string, Record<string, unknown>> | undefined;
}

export interface SpineSkeletonDocument extends Record<string, unknown> {
  bones: Array<SpineJsonBone>;
  slots?: Array<SpineJsonSlot> | undefined;
  skins?: Array<SpineJsonSkin> | undefined;
  animations?: Record<string, unknown> | undefined;
}

export type SpineGodotTargetRuntime = "stock-spriteframes" | "godot-spine-extension";

const TRANSFORM_FIELDS = ["x", "y", "rotation", "scaleX", "scaleY"] as const;
const SCALE_EPSILON = 0.001;

const finiteOrDefault = (value: unknown, fallback: number): number => {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
};

const roundTransformValue = (value: number): number => Math.round(value * 10_000) / 10_000;

export function cloneSpineSkeletonDocument(document: SpineSkeletonDocument): SpineSkeletonDocument {
  return JSON.parse(JSON.stringify(document)) as SpineSkeletonDocument;
}

export function readSpineBoneTransform(bone?: Partial<SpineJsonBone> | null): SpineBoneTransform {
  return {
    x: finiteOrDefault(bone?.x, 0),
    y: finiteOrDefault(bone?.y, 0),
    rotation: finiteOrDefault(bone?.rotation, 0),
    scaleX: finiteOrDefault(bone?.scaleX, 1),
    scaleY: finiteOrDefault(bone?.scaleY, 1),
  };
}

export function normalizeSpineBoneTransform(
  transform: Partial<SpineBoneTransform>,
): SpineBoneTransform {
  const normalized: SpineBoneTransform = {
    x: finiteOrDefault(transform.x, 0),
    y: finiteOrDefault(transform.y, 0),
    rotation: finiteOrDefault(transform.rotation, 0),
    scaleX: finiteOrDefault(transform.scaleX, 1),
    scaleY: finiteOrDefault(transform.scaleY, 1),
  };
  if (Math.abs(normalized.scaleX) < SCALE_EPSILON || Math.abs(normalized.scaleY) < SCALE_EPSILON) {
    throw new Error("Spine bone scale cannot be zero.");
  }
  return normalized;
}

function writeTransformField(
  bone: SpineJsonBone,
  field: keyof SpineBoneTransform,
  value: number,
  defaultValue: number,
): void {
  const rounded = roundTransformValue(value);
  if (Math.abs(rounded - defaultValue) < 0.00001) {
    delete bone[field];
    return;
  }
  bone[field] = rounded;
}

export function writeSpineBoneTransform(
  bone: SpineJsonBone,
  transform: Partial<SpineBoneTransform>,
): SpineBoneTransform {
  const normalized = normalizeSpineBoneTransform(transform);
  writeTransformField(bone, "x", normalized.x, 0);
  writeTransformField(bone, "y", normalized.y, 0);
  writeTransformField(bone, "rotation", normalized.rotation, 0);
  writeTransformField(bone, "scaleX", normalized.scaleX, 1);
  writeTransformField(bone, "scaleY", normalized.scaleY, 1);
  return normalized;
}

export function validateSpineSkeletonDocument(document: unknown): SpineSkeletonDocument {
  if (
    !document ||
    typeof document !== "object" ||
    !Array.isArray((document as SpineSkeletonDocument).bones)
  ) {
    throw new Error("Spine JSON is missing a bones array.");
  }
  const typed = document as SpineSkeletonDocument;
  const seenNames = new Set<string>();
  for (const bone of typed.bones) {
    if (!bone || typeof bone.name !== "string" || !bone.name.trim()) {
      throw new Error("Spine JSON contains an invalid bone name.");
    }
    if (seenNames.has(bone.name)) {
      throw new Error(`Spine JSON contains a duplicate bone: ${bone.name}`);
    }
    for (const field of TRANSFORM_FIELDS) {
      if (bone[field] !== undefined && !Number.isFinite(Number(bone[field]))) {
        throw new Error(`Spine bone "${bone.name}" has non-finite ${field}.`);
      }
    }
    seenNames.add(bone.name);
  }
  return typed;
}

export function materializeSpineBoneTransforms(
  source: SpineSkeletonDocument,
  boneTransforms?: Readonly<Record<string, Partial<SpineBoneTransform>>> | undefined,
): SpineSkeletonDocument {
  const cloned = cloneSpineSkeletonDocument(validateSpineSkeletonDocument(source));
  if (!boneTransforms) return cloned;
  for (const bone of cloned.bones) {
    const override = boneTransforms[bone.name];
    if (override) {
      const current = readSpineBoneTransform(bone);
      writeSpineBoneTransform(bone, { ...current, ...override });
    }
  }
  return cloned;
}

export function serializeSpineSkeletonDocument(document: SpineSkeletonDocument): string {
  validateSpineSkeletonDocument(document);
  return `${JSON.stringify(document, null, 2)}\n`;
}

/**
 * 将 Spine 工程编译为 Godot 4.6 资源：
 * - 默认 "stock-spriteframes"：零外部插件依赖，产出原生 SpriteFrames (.tres) + AnimatedSprite2D (.tscn)，同时完整保留 .json/.atlas 源数据；
 * - "godot-spine-extension"：面向已安装 godot-spine GDExtension 的工程，产出 SpineSkeletonDataResource + SpineSprite。
 */
export function compileSpineToGodotResFiles(input: {
  readonly assetId: string;
  readonly targetSubdir?: string | undefined;
  readonly skeleton: SpineSkeletonDocument;
  readonly boneTransforms?: Readonly<Record<string, Partial<SpineBoneTransform>>> | undefined;
  readonly atlasText: string;
  readonly textures: ReadonlyArray<{
    readonly fileName: string;
    readonly pngBase64?: string | undefined;
    readonly pngBytes?: Uint8Array | undefined;
  }>;
  readonly defaultAnimation?: string | undefined;
  readonly defaultSkin?: string | undefined;
  readonly targetRuntime?: SpineGodotTargetRuntime | undefined;
}): ReadonlyArray<CompiledGodotOutputFile> {
  const fileStem = sanitizeGodotSpriteFileStem(input.assetId, "spine-rig");
  const baseDir = input.targetSubdir?.replace(/^\/+|\/+$/gu, "") || `meowa/spine/${fileStem}`;
  const nodeName = getGodotNodeName(fileStem);
  const bakedSkeleton = materializeSpineBoneTransforms(input.skeleton, input.boneTransforms);
  const skeletonJsonText = serializeSpineSkeletonDocument(bakedSkeleton);

  const resJsonPath = `${baseDir}/${fileStem}.json`;
  const resAtlasPath = `${baseDir}/${fileStem}.atlas`;
  const resScenePath = `${baseDir}/${fileStem}.tscn`;

  const textureOutputs: Array<CompiledGodotOutputFile> = input.textures.map((tex) => {
    const safeName = tex.fileName.replace(/^.*[/\\]/u, "") || `${fileStem}.png`;
    const bytes =
      tex.pngBytes ?? (tex.pngBase64 ? decodeBase64Bytes(tex.pngBase64) : new Uint8Array(0));
    return {
      relativeResPath: `${baseDir}/${safeName}`,
      content: bytes,
    };
  });

  const animationKeys = Object.keys(bakedSkeleton.animations ?? {});
  const chosenAnim = input.defaultAnimation ?? animationKeys[0] ?? "idle";
  const runtimeMode: SpineGodotTargetRuntime = input.targetRuntime ?? "stock-spriteframes";

  if (runtimeMode === "godot-spine-extension") {
    const resDataTresPath = `${baseDir}/${fileStem}_data.tres`;
    const dataTresText = [
      '[gd_resource type="SpineSkeletonDataResource" load_steps=3 format=3]',
      "",
      `[ext_resource type="SpineAtlasResource" path="res://${resAtlasPath}" id="1_atlas"]`,
      `[ext_resource type="SpineSkeletonFileResource" path="res://${resJsonPath}" id="2_skel"]`,
      "",
      "[resource]",
      'atlas_res = ExtResource("1_atlas")',
      'skeleton_file_res = ExtResource("2_skel")',
      ...(input.defaultSkin ? [`default_skin = ${JSON.stringify(input.defaultSkin)}`] : []),
      "",
    ].join("\n");

    const sceneText = [
      "[gd_scene load_steps=2 format=3]",
      "",
      `[ext_resource type="SpineSkeletonDataResource" path="res://${resDataTresPath}" id="1_data"]`,
      "",
      `[node name=${JSON.stringify(nodeName)} type="SpineSprite"]`,
      'skeleton_data_res = ExtResource("1_data")',
      ...(chosenAnim ? [`preview_animation = ${JSON.stringify(chosenAnim)}`] : []),
      "",
    ].join("\n");

    return [
      { relativeResPath: resJsonPath, content: skeletonJsonText },
      { relativeResPath: resAtlasPath, content: input.atlasText },
      ...textureOutputs,
      { relativeResPath: resDataTresPath, content: dataTresText },
      { relativeResPath: resScenePath, content: sceneText },
    ];
  }

  // 默认模式（stock-spriteframes）：引用首张纹理生成原版 Godot 4.6 可直接加载运行的 SpriteFrames + AnimatedSprite2D
  const primaryTex = textureOutputs[0]?.relativeResPath;
  const resFramesPath = `${baseDir}/${fileStem}_frames.tres`;

  const framesTresText = primaryTex
    ? [
        '[gd_resource type="SpriteFrames" format=3]',
        "",
        `[ext_resource type="Texture2D" path=${JSON.stringify(`res://${primaryTex}`)} id="1_tex"]`,
        "",
        "[resource]",
        `resource_name = ${JSON.stringify(`${fileStem}_frames`)}`,
        "animations = [{",
        '"frames": [{ "duration": 1.0, "texture": ExtResource("1_tex") }],',
        '"loop": true,',
        `"name": &${JSON.stringify(chosenAnim)},`,
        '"speed": 12.0',
        "}]",
        "",
      ].join("\n")
    : [
        '[gd_resource type="SpriteFrames" format=3]',
        "",
        "[resource]",
        `resource_name = ${JSON.stringify(`${fileStem}_frames`)}`,
        "animations = [{",
        '"frames": [],',
        '"loop": true,',
        `"name": &${JSON.stringify(chosenAnim)},`,
        '"speed": 12.0',
        "}]",
        "",
      ].join("\n");

  const stockSceneText = [
    "[gd_scene format=3]",
    "",
    `[ext_resource type="SpriteFrames" path=${JSON.stringify(`res://${resFramesPath}`)} id="1_frames"]`,
    "",
    `[node name=${JSON.stringify(nodeName)} type="AnimatedSprite2D"]`,
    'sprite_frames = ExtResource("1_frames")',
    `animation = &${JSON.stringify(chosenAnim)}`,
    `autoplay = ${JSON.stringify(chosenAnim)}`,
    "",
  ].join("\n");

  return [
    { relativeResPath: resJsonPath, content: skeletonJsonText },
    { relativeResPath: resAtlasPath, content: input.atlasText },
    ...textureOutputs,
    { relativeResPath: resFramesPath, content: framesTresText },
    { relativeResPath: resScenePath, content: stockSceneText },
  ];
}
