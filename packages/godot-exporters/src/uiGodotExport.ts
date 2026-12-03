// 声明式可编辑 UI 工坊 -> Godot 4 Control 场景树导出器（uiGodotExport）
// 将画布上 type="ui" 节点的层级面板、文本、按钮与贴图框一键烘焙为原版 Godot 4.6 可直接实例化的 .tscn 界面场景

import {
  getGodotNodeName,
  sanitizeGodotSpriteFileStem,
  type CompiledGodotOutputFile,
} from "./sprite.js";

export type MeowaUiWidgetKind = "panel" | "label" | "button" | "progress-bar" | "texture-rect";

export interface MeowaUiWidgetSpec {
  readonly id: string;
  readonly name: string;
  readonly kind: MeowaUiWidgetKind;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly text?: string;
  readonly fontSize?: number;
  readonly bgColorHex?: string;
  readonly textColorHex?: string;
  readonly cornerRadius?: number;
  readonly value?: number;
  readonly maxValue?: number;
  readonly textureResPath?: string;
}

export interface MeowaUiLayoutDocument {
  readonly format: "meowa-ui-layout";
  readonly schemaVersion: 1;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly widgets: readonly MeowaUiWidgetSpec[];
}

function hexToGodotColor(hex: string | undefined, fallback = "Color(0.12, 0.14, 0.2, 0.92)"): string {
  if (!hex) return fallback;
  const clean = hex.trim().replace(/^#/u, "");
  if (clean.length !== 6 && clean.length !== 8) return fallback;
  const r = (Number.parseInt(clean.slice(0, 2), 16) / 255).toFixed(3);
  const g = (Number.parseInt(clean.slice(2, 4), 16) / 255).toFixed(3);
  const b = (Number.parseInt(clean.slice(4, 6), 16) / 255).toFixed(3);
  const a = clean.length === 8 ? (Number.parseInt(clean.slice(6, 8), 16) / 255).toFixed(3) : "1.0";
  return `Color(${r}, ${g}, ${b}, ${a})`;
}

/** 将 Meowa UI 布局规格编译为原版 Godot 4 Control 界面场景 (.tscn) */
export function compileUiLayoutToGodotResFiles(
  assetId: string,
  layout: MeowaUiLayoutDocument,
  targetSubdir?: string,
): ReadonlyArray<CompiledGodotOutputFile> {
  const stem = sanitizeGodotSpriteFileStem(assetId, "game-hud");
  const baseDir = targetSubdir?.replace(/^\/+|\/+$/gu, "") || `meowa/ui/${stem}`;
  const rootName = getGodotNodeName(stem);
  const resScenePath = `${baseDir}/${stem}.tscn`;

  const extLines: string[] = [];
  const subLines: string[] = [];
  const nodeLines: string[] = [
    `[node name=${JSON.stringify(rootName)} type="Control"]`,
    "layout_mode = 3",
    "anchors_preset = 15",
    "anchor_right = 1.0",
    "anchor_bottom = 1.0",
    "grow_horizontal = 2",
    "grow_vertical = 2",
    "",
  ];

  let extIndex = 0;
  let subIndex = 0;

  for (const w of layout.widgets) {
    const safeNodeName = getGodotNodeName(w.name || w.id);
    const rectProps = [
      "layout_mode = 0",
      `offset_left = ${w.x.toFixed(1)}`,
      `offset_top = ${w.y.toFixed(1)}`,
      `offset_right = ${(w.x + w.width).toFixed(1)}`,
      `offset_bottom = ${(w.y + w.height).toFixed(1)}`,
    ];

    if (w.kind === "panel") {
      subIndex += 1;
      const styleId = `StyleBoxFlat_${subIndex}`;
      const radius = Math.max(0, Math.round(w.cornerRadius ?? 8));
      subLines.push(
        `[sub_resource type="StyleBoxFlat" id=${JSON.stringify(styleId)}]`,
        `bg_color = ${hexToGodotColor(w.bgColorHex)}`,
        `corner_radius_top_left = ${radius}`,
        `corner_radius_top_right = ${radius}`,
        `corner_radius_bottom_right = ${radius}`,
        `corner_radius_bottom_left = ${radius}`,
        "",
      );
      nodeLines.push(
        `[node name=${JSON.stringify(safeNodeName)} type="Panel" parent="."]`,
        ...rectProps,
        `theme_override_styles/panel = SubResource(${JSON.stringify(styleId)})`,
        "",
      );
    } else if (w.kind === "label") {
      nodeLines.push(
        `[node name=${JSON.stringify(safeNodeName)} type="Label" parent="."]`,
        ...rectProps,
        `text = ${JSON.stringify(w.text ?? "")}`,
        ...(w.fontSize ? [`theme_override_font_sizes/font_size = ${Math.round(w.fontSize)}`] : []),
        ...(w.textColorHex
          ? [`theme_override_colors/font_color = ${hexToGodotColor(w.textColorHex, "Color(1,1,1,1)")}`]
          : []),
        "",
      );
    } else if (w.kind === "button") {
      nodeLines.push(
        `[node name=${JSON.stringify(safeNodeName)} type="Button" parent="."]`,
        ...rectProps,
        `text = ${JSON.stringify(w.text ?? "Button")}`,
        ...(w.fontSize ? [`theme_override_font_sizes/font_size = ${Math.round(w.fontSize)}`] : []),
        "",
      );
    } else if (w.kind === "progress-bar") {
      nodeLines.push(
        `[node name=${JSON.stringify(safeNodeName)} type="ProgressBar" parent="."]`,
        ...rectProps,
        `max_value = ${(w.maxValue ?? 100).toFixed(1)}`,
        `value = ${(w.value ?? 75).toFixed(1)}`,
        "",
      );
    } else if (w.kind === "texture-rect") {
      let texLine: string | null = null;
      if (w.textureResPath) {
        extIndex += 1;
        const extId = `tex_${extIndex}`;
        const normalizedRes = w.textureResPath.startsWith("res://")
          ? w.textureResPath
          : `res://${w.textureResPath.replace(/^\/+/u, "")}`;
        extLines.push(
          `[ext_resource type="Texture2D" path=${JSON.stringify(normalizedRes)} id=${JSON.stringify(extId)}]`,
        );
        texLine = `texture = ExtResource(${JSON.stringify(extId)})`;
      }
      nodeLines.push(
        `[node name=${JSON.stringify(safeNodeName)} type="TextureRect" parent="."]`,
        ...rectProps,
        "expand_mode = 1",
        "stretch_mode = 5",
        ...(texLine ? [texLine] : []),
        "",
      );
    }
  }

  const tscnText = [
    "[gd_scene format=3]",
    "",
    ...(extLines.length > 0 ? [...extLines, ""] : []),
    ...(subLines.length > 0 ? subLines : []),
    ...nodeLines,
  ].join("\n");

  return [{ relativeResPath: resScenePath, content: tscnText }];
}
