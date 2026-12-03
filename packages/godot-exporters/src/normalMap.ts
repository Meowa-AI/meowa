// Godot 4 2D 法线光照贴图（CanvasTexture + PointLight2D）无头导出器
import {
  getGodotNodeName,
  sanitizeGodotSpriteFileStem,
  type CompiledGodotOutputFile,
} from "./sprite.js";

const INTERACTIVE_LIGHT_GDSCRIPT = `extends PointLight2D

func _input(event: InputEvent) -> void:
\tif event is InputEventMouseMotion:
\t\tglobal_position = get_canvas_transform().affine_inverse() * event.position
`;

export function compileNormalMapToGodotResFiles(input: {
  readonly assetId: string;
  readonly targetSubdir?: string | undefined;
  readonly diffusePngBytes: Uint8Array;
  readonly normalMapPngBytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly pixelated: boolean;
}): ReadonlyArray<CompiledGodotOutputFile> {
  const fileStem = sanitizeGodotSpriteFileStem(input.assetId, "lit-sprite");
  const baseDir = input.targetSubdir?.replace(/^\/+|\/+$/gu, "") || `meowa/normal/${fileStem}`;
  const nodeName = getGodotNodeName(fileStem);
  const fit = Math.min(640 / Math.max(1, input.width), 440 / Math.max(1, input.height));
  const scale = input.pixelated && fit >= 1 ? Math.floor(fit) : Number(fit.toFixed(4));

  const resSourcePath = `${baseDir}/${fileStem}_diffuse.png`;
  const resNormalPath = `${baseDir}/${fileStem}_normal.png`;
  const resScriptPath = `${baseDir}/${fileStem}_light.gd`;
  const resScenePath = `${baseDir}/${fileStem}_lit.tscn`;

  const sceneText = `[gd_scene load_steps=7 format=3]

[ext_resource type="Texture2D" path="res://${resSourcePath}" id="source"]
[ext_resource type="Texture2D" path="res://${resNormalPath}" id="normal"]
[ext_resource type="Script" path="res://${resScriptPath}" id="script"]

[sub_resource type="CanvasTexture" id="lit_texture"]
diffuse_texture = ExtResource("source")
normal_texture = ExtResource("normal")
texture_filter = ${input.pixelated ? 1 : 2}

[sub_resource type="Gradient" id="light_falloff"]
offsets = PackedFloat32Array(0, 1)
colors = PackedColorArray(1, 1, 1, 1, 1, 1, 1, 0)

[sub_resource type="GradientTexture2D" id="light_texture"]
gradient = SubResource("light_falloff")
width = 512
height = 512
fill = 1
fill_from = Vector2(0.5, 0.5)
fill_to = Vector2(1, 0.5)

[node name="${nodeName}Lighting" type="Node2D"]

[node name="Ambient" type="CanvasModulate" parent="."]
color = Color(0.27, 0.27, 0.27, 1)

[node name="${nodeName}" type="Sprite2D" parent="."]
position = Vector2(400, 300)
scale = Vector2(${scale}, ${scale})
texture = SubResource("lit_texture")

[node name="Light" type="PointLight2D" parent="."]
position = Vector2(310, 215)
energy = 1.4
height = 85.0
texture = SubResource("light_texture")
texture_scale = 2.0
script = ExtResource("script")
`;

  return [
    { relativeResPath: resSourcePath, content: input.diffusePngBytes },
    { relativeResPath: resNormalPath, content: input.normalMapPngBytes },
    { relativeResPath: resScriptPath, content: INTERACTIVE_LIGHT_GDSCRIPT },
    { relativeResPath: resScenePath, content: sceneText },
  ];
}
