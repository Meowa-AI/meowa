// 无限画布领域图标统一渲染映射（供 L0 启动台、L1 左侧领域轨与快捷菜单共用）
import React from "react";
import {
  Bone,
  Clapperboard,
  CloudDownload,
  Compass,
  Eraser,
  FileText,
  Film,
  Flame,
  Grid2x2,
  Grid3x3,
  Headphones,
  Hexagon,
  Layers,
  LayoutGrid,
  Map as MapIcon,
  Maximize2,
  Mic,
  MoreHorizontal,
  Music,
  Package,
  PenTool,
  Repeat,
  Ruler,
  Scissors,
  Sparkles,
  Table2,
  Upload,
  User,
  Volume2,
  Wand2,
} from "lucide-react";
import type { CanvasFeatureIconKey } from "../core/canvasFeatureCatalog.js";

export function CanvasFeatureIcon(props: {
  readonly icon: CanvasFeatureIconKey;
  readonly size?: number;
  readonly className?: string;
}): React.ReactElement {
  const { icon, size = 16, className } = props;
  const common = { size, strokeWidth: 1.7, className, "aria-hidden": true as const };

  switch (icon) {
    case "character":
      return <User {...common} />;
    case "animation":
      return <Clapperboard {...common} />;
    case "edit":
      return <Wand2 {...common} />;
    case "ui":
      return <LayoutGrid {...common} />;
    case "map":
      return <MapIcon {...common} />;
    case "audio":
      return <Volume2 {...common} />;
    case "more":
      return <MoreHorizontal {...common} />;
    case "upload":
      return <Upload {...common} />;
    case "pixel-grid":
      return <Grid3x3 {...common} />;
    case "sparkles":
      return <Sparkles {...common} />;
    case "ruler":
      return <Ruler {...common} />;
    case "package":
      return <Package {...common} />;
    case "compass":
      return <Compass {...common} />;
    case "wand":
      return <Wand2 {...common} />;
    case "layers":
      return <Layers {...common} />;
    case "film":
      return <Film {...common} />;
    case "bone":
      return <Bone {...common} />;
    case "scissors":
      return <Scissors {...common} />;
    case "eraser":
      return <Eraser {...common} />;
    case "flame":
      return <Flame {...common} />;
    case "headphones":
      return <Headphones {...common} />;
    case "volume":
      return <Volume2 {...common} />;
    case "music":
      return <Music {...common} />;
    case "mic":
      return <Mic {...common} />;
    case "tileset":
      return <Grid2x2 {...common} />;
    case "texture":
      return <Grid3x3 {...common} />;
    case "hexagon":
      return <Hexagon {...common} />;
    case "expand":
      return <Maximize2 {...common} />;
    case "pen-tool":
      return <PenTool {...common} />;
    case "normal-map":
      return <Layers {...common} />;
    case "repeat":
      return <Repeat {...common} />;
    case "document":
      return <FileText {...common} />;
    case "table":
      return <Table2 {...common} />;
    case "cloud-import":
      return <CloudDownload {...common} />;
  }
}
