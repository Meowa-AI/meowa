// 无限画布 Quiet Horizon 创作模式参数与官方模板可视化画廊弹窗（1:1 对齐网页端 SettingsPanel + TemplateFilmstrip）
// 特性：
// 1. 100% 遵循当前画布独立主题（dark / light / eye-care）单色 Quiet Horizon 规范，彻底剔除刺眼品红高亮；
// 2. 支持像素 / 高清 / Spine 官方模板分类筛选（角色/怪物/道具/图标/地图等）、尺寸筛选与关键词检索；
// 3. 模板缩略图支持本机 CAS 代理 -> 海外/国内双源公共 CDN 直连回退 -> 精致多色像素/立绘/骨骼矢量插画三级兜底，绝不白板；
// 4. 所有工序切换与分辨率/画幅/去背/速度参数均采用带图标的 Quiet Horizon 胶囊控件，告别原生丑陋 <select>。

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  Bone,
  Check,
  ChevronDown,
  Clapperboard,
  Compass,
  Eraser,
  Film,
  Grid2x2,
  Grid3x3,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Loader2,
  Map as MapIcon,
  Maximize2,
  Mic,
  Music,
  Package,
  Repeat,
  Ruler,
  Search,
  Sparkles,
  UserRound,
  Volume2,
  Wand2,
  X,
} from "lucide-react";
import type { CanvasCreationModeId, CanvasThemeId } from "@meowa/canvas-workbench";
import type {
  MeowaV2WorkflowKind,
  V2TemplateCatalogItem,
} from "../../shared/cloud-v2-contract.js";
import { buildCloudMediaProxyUrl } from "../api.js";

export interface CreationSubWorkflowOption {
  readonly workflow: MeowaV2WorkflowKind;
  readonly labelZh: string;
  readonly labelEn: string;
  readonly needsSourceImage?: boolean;
}

export interface CreationModeDescriptor {
  readonly id: CanvasCreationModeId;
  readonly labelZh: string;
  readonly labelEn: string;
  readonly descZh: string;
  readonly descEn: string;
  readonly defaultWorkflow: MeowaV2WorkflowKind;
  readonly subWorkflows: readonly CreationSubWorkflowOption[];
  readonly templateCatalogKind?: "pixel" | "hd" | "spine";
  readonly startersZh: readonly string[];
  readonly startersEn: readonly string[];
}

/** 未登录或模板列表加载前的内置精选官方模板兜底（使用线上同源公开双源 CDN 真实预览图） */
export const BUILTIN_FALLBACK_TEMPLATES: Readonly<
  Record<"pixel" | "hd" | "spine", readonly V2TemplateCatalogItem[]>
> = {
  pixel: [
    {
      id: "rpg_side_64px",
      name: "64px · 精致奇幻角色",
      category: "character",
      labels: ["character", "角色"],
      outputSize: "64×64",
      width: 64,
      height: 64,
      renderingMode: "pixelated",
      previewUrl:
        "https://media.meowa.ai/public/frontend/canvas-previews/v1/char-pixel-template-r5.webp",
    },
    {
      id: "pixel_character_large",
      name: "大型横版像素",
      category: "character",
      labels: ["character", "角色"],
      outputSize: "128×128",
      width: 128,
      height: 128,
      renderingMode: "pixelated",
      previewUrl:
        "https://media.meowa.ai/public/frontend/canvas-previews/v1/char-pixel-ranger-128.png",
    },
    {
      id: "24px_icon",
      name: "简约像素图标",
      category: "icon",
      labels: ["icon", "prop", "图标"],
      outputSize: "24×24",
      width: 24,
      height: 24,
      renderingMode: "pixelated",
      previewUrl:
        "https://media.meowa.ai/public/frontend/canvas-previews/v1/char-pixel-pack-r4.webp",
    },
    {
      id: "object",
      name: "精致像素道具",
      category: "prop",
      labels: ["prop", "道具"],
      outputSize: "64×64",
      width: 64,
      height: 64,
      renderingMode: "pixelated",
      previewUrl:
        "https://media.meowa.ai/public/frontend/canvas-previews/v1/char-pixel-prop-r6.webp",
    },
  ],
  hd: [
    {
      id: "hd_char_1",
      name: "日系幻想立绘",
      category: "character",
      labels: ["character", "角色"],
      outputSize: "1K",
      renderingMode: "smooth",
      previewUrl:
        "https://media.meowa.ai/public/frontend/canvas-previews/v1/l0-char-hd-ranger.webp",
    },
    {
      id: "hd_char_3",
      name: "Q 版手绘角色",
      category: "character",
      labels: ["character", "角色"],
      outputSize: "1K",
      renderingMode: "smooth",
      previewUrl:
        "https://media.meowa.ai/public/frontend/canvas-previews/v1/char-hd-duo.webp",
    },
    {
      id: "minimal_pet_icon",
      name: "精致手绘道具",
      category: "prop",
      labels: ["prop", "icon", "道具"],
      outputSize: "1K",
      renderingMode: "smooth",
      previewUrl:
        "https://media.meowa.ai/public/frontend/canvas-previews/v1/char-hd-prop-r4.webp",
    },
  ],
  spine: [
    {
      id: "character_template_2head_celestial_librarian",
      name: "二头身 Q 版骨骼",
      category: "two_head",
      bodyProportion: "two_head",
      outputSize: "2-Head",
      renderingMode: "smooth",
      previewUrl:
        "https://media.meowa.ai/public/frontend/canvas-previews/v1/anim-spine-2head-r4.webp",
    },
    {
      id: "character_template_slim",
      name: "四头身标准骨骼",
      category: "four_head",
      bodyProportion: "four_head",
      outputSize: "4-Head",
      renderingMode: "smooth",
      previewUrl:
        "https://media.meowa.ai/public/frontend/canvas-previews/v1/anim-spine-4head-idle-r5.webp",
    },
  ],
};

/** 为公开 CDN 图片构建按序回退候选链：[本地 CAS 代理 -> 国内镜像直连 -> 海外镜像直连] */
export function buildTemplateImageFallbackChain(rawUrl?: string): readonly string[] {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return [];
  const chain: string[] = [buildCloudMediaProxyUrl(trimmed)];
  const publicMatch = trimmed.match(
    /^https?:\/\/(?:storage\.googleapis\.com\/meowart-bucket-public|media\.meowa\.ai|media-cn\.meowjito\.com|media\.meowjito\.com)\/(public\/.+)$/iu,
  );
  if (publicMatch?.[1]) {
    chain.push(`https://media-cn.meowjito.com/${publicMatch[1]}`);
    chain.push(`https://media.meowa.ai/${publicMatch[1]}`);
  } else if (/^https:\/\//iu.test(trimmed)) {
    chain.push(trimmed);
  }
  return [...new Set(chain)];
}

/** 渲染创作模式对应的领域单色图标（对齐网页版 InputArea / AgentPicker 领域图标） */
export function CreationModeDomainIcon(props: {
  readonly mode: CanvasCreationModeId;
  readonly size?: number;
}): React.ReactElement {
  const { mode, size = 15 } = props;
  const common = { size, strokeWidth: 1.85, "aria-hidden": true as const };
  switch (mode) {
    case "perfect-pixel":
      return <Grid2x2 {...common} />;
    case "hd-character":
      return <UserRound {...common} />;
    case "image-edit":
      return <Wand2 {...common} />;
    case "animate":
      return <Film {...common} />;
    case "ui-agent":
      return <LayoutGrid {...common} />;
    case "map-editor":
      return <MapIcon {...common} />;
    case "sound-effect":
      return <Volume2 {...common} />;
    case "spine":
      return <Bone {...common} />;
    case "xiaomei-agent":
      return <Sparkles {...common} />;
    case "general":
    default:
      return <ImageIcon {...common} />;
  }
}

/** 渲染各 V2 子工序的专属微图标 */
export function SubWorkflowIcon(props: {
  readonly workflow: MeowaV2WorkflowKind;
  readonly size?: number;
}): React.ReactElement {
  const { workflow, size = 13 } = props;
  const common = { size, strokeWidth: 1.8, "aria-hidden": true as const };
  switch (workflow) {
    case "pixel-template":
    case "hd-template":
      return <Grid3x3 {...common} />;
    case "pixel-exact-generate":
      return <Ruler {...common} />;
    case "pixel-asset-pack":
      return <Package {...common} />;
    case "pixelate":
      return <Grid2x2 {...common} />;
    case "remove-background":
      return <Eraser {...common} />;
    case "image-layer-split":
    case "asset-clone":
      return <Layers {...common} />;
    case "character-multi-view":
      return <Compass {...common} />;
    case "seamless-loop":
      return <Repeat {...common} />;
    case "image-expand":
      return <Maximize2 {...common} />;
    case "animate-v1":
      return <Clapperboard {...common} />;
    case "spine-template":
    case "spine-reskin":
      return <Bone {...common} />;
    case "sfx-generate":
      return <Volume2 {...common} />;
    case "music-generate":
      return <Music {...common} />;
    case "tts-generate":
      return <Mic {...common} />;
    case "map-tileset":
    case "map-texture":
    case "map-isometric":
    case "map-hd-isometric":
      return <MapIcon {...common} />;
    case "ui-generate":
      return <LayoutGrid {...common} />;
    case "image-edit":
      return <Wand2 {...common} />;
    case "pixel-general":
    case "normal-map":
    case "image-generate":
    default:
      return <Sparkles {...common} />;
  }
}

/**
 * 模板与音效缩略图可视化组件：
 * - 支持自动多源 URL 容灾切换；
 * - 若处于离线环境或音效模式，自动渲染高辨识度的像素精灵 / 角色立绘 / 骨骼 / 音频频谱封面插画，杜绝空白占位框。
 */
export function TemplatePreviewVisual(props: {
  readonly previewUrl?: string;
  readonly alt: string;
  readonly renderingMode?: "pixelated" | "smooth";
  readonly fallbackKind?: "pixel" | "hd" | "spine" | "audio";
  readonly className?: string;
}): React.ReactElement {
  const {
    previewUrl,
    alt,
    renderingMode = "pixelated",
    fallbackKind = "pixel",
    className = "h-full w-full object-contain",
  } = props;

  const candidates = useMemo(() => buildTemplateImageFallbackChain(previewUrl), [previewUrl]);
  // 以候选列表指纹绑定重试索引，避免挂载后 useEffect 晚于同步/瞬时 onError 误把候选索引重置回 0
  const candidatesKey = candidates.join("\n");
  const [attemptState, setAttemptState] = useState<{
    readonly key: string;
    readonly idx: number;
  }>(() => ({ key: candidatesKey, idx: 0 }));
  const candidateIdx = attemptState.key === candidatesKey ? attemptState.idx : 0;

  const activeSrc = candidates[candidateIdx];

  if (activeSrc && fallbackKind !== "audio") {
    return (
      <img
        key={activeSrc}
        src={activeSrc}
        alt={alt}
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={() => setAttemptState({ key: candidatesKey, idx: candidateIdx + 1 })}
        className={className}
        style={{
          imageRendering: renderingMode === "pixelated" ? "pixelated" : "auto",
        }}
      />
    );
  }

  // 离线或纯音频模式下的高质感领域矢量封面插画
  if (fallbackKind === "audio") {
    const bars = [10, 18, 28, 20, 34, 42, 26, 16, 24, 38, 30, 18, 12];
    return (
      <svg viewBox="0 0 80 80" className="h-full w-full p-2.5" aria-hidden="true">
        <rect x="6" y="6" width="68" height="68" rx="14" fill="rgba(255,255,255,0.04)" />
        {bars.map((h, idx) => (
          <rect
            key={idx}
            x={12 + idx * 4.5}
            y={40 - h / 2}
            width="3"
            height={h}
            rx="1.5"
            fill={idx >= 4 && idx <= 9 ? "#fbbf24" : "currentColor"}
            opacity={idx >= 4 && idx <= 9 ? 0.92 : 0.38}
          />
        ))}
      </svg>
    );
  }

  if (fallbackKind === "spine") {
    return (
      <svg viewBox="0 0 64 64" className="h-full w-full p-2" aria-hidden="true">
        <circle cx="32" cy="15" r="7" fill="#94a3b8" opacity="0.85" />
        <rect x="26" y="24" width="12" height="18" rx="4" fill="#64748b" opacity="0.85" />
        <path
          d="M32 16v24M22 27l10-2 10 2M27 42l-4 13M37 42l4 13"
          stroke="#38bdf8"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <circle cx="32" cy="16" r="2.2" fill="#f8fafc" />
        <circle cx="32" cy="25" r="2.2" fill="#f8fafc" />
        <circle cx="32" cy="40" r="2.2" fill="#f8fafc" />
      </svg>
    );
  }

  if (fallbackKind === "hd") {
    return (
      <svg viewBox="0 0 64 64" className="h-full w-full p-2" aria-hidden="true">
        <defs>
          <linearGradient id="qhHdGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#60a5fa" stopOpacity="0.85" />
            <stop offset="100%" stopColor="#a78bfa" stopOpacity="0.85" />
          </linearGradient>
        </defs>
        <circle cx="32" cy="22" r="10" fill="url(#qhHdGrad)" />
        <path d="M16 52c2-11 9-17 16-17s14 6 16 17H16Z" fill="url(#qhHdGrad)" opacity="0.85" />
      </svg>
    );
  }

  // 默认像素风骑士小精灵多色点阵画（离线时也有清晰的像素质感图标）
  return (
    <svg
      viewBox="0 0 16 16"
      className="h-full w-full p-2.5"
      style={{ shapeRendering: "crispEdges" }}
      aria-hidden="true"
    >
      <rect x="5" y="2" width="6" height="2" fill="#60a5fa" />
      <rect x="4" y="4" width="8" height="3" fill="#93c5fd" />
      <rect x="5" y="5" width="2" height="1" fill="#0f172a" />
      <rect x="9" y="5" width="2" height="1" fill="#0f172a" />
      <rect x="5" y="7" width="6" height="4" fill="#3b82f6" />
      <rect x="3" y="8" width="2" height="3" fill="#f59e0b" />
      <rect x="11" y="6" width="2" height="5" fill="#e2e8f0" />
      <rect x="5" y="11" width="2" height="3" fill="#475569" />
      <rect x="9" y="11" width="2" height="3" fill="#475569" />
    </svg>
  );
}

type TemplateCategoryFilter = "all" | "character" | "prop" | "icon" | "monster" | "map" | "other";

const CATEGORY_FILTER_OPTIONS: ReadonlyArray<{
  readonly id: TemplateCategoryFilter;
  readonly labelZh: string;
  readonly labelEn: string;
  readonly keywords: readonly string[];
}> = [
  { id: "all", labelZh: "全部", labelEn: "All", keywords: [] },
  {
    id: "character",
    labelZh: "角色",
    labelEn: "Character",
    keywords: ["character", "char", "角色", "人物", "小人", "立绘", "npc"],
  },
  {
    id: "prop",
    labelZh: "道具与装备",
    labelEn: "Props & Gear",
    keywords: ["prop", "object", "item", "weapon", "food", "道具", "武器", "物品", "矿石", "植物"],
  },
  {
    id: "icon",
    labelZh: "图标",
    labelEn: "Icons",
    keywords: ["icon", "图标", "徽章", "技能"],
  },
  {
    id: "monster",
    labelZh: "怪物与宠物",
    labelEn: "Monsters & Pets",
    keywords: ["monster", "animal", "cat", "dog", "怪物", "动物", "宠物"],
  },
  {
    id: "map",
    labelZh: "场景与地图",
    labelEn: "Scenes & Maps",
    keywords: ["map", "tile", "building", "large", "横版", "地图", "建筑", "场景", "树木"],
  },
  { id: "other", labelZh: "其他", labelEn: "Other", keywords: [] },
];

function inferTemplateCategory(tpl: V2TemplateCatalogItem): Exclude<TemplateCategoryFilter, "all"> {
  const haystack = [tpl.id, tpl.name, tpl.category ?? "", ...(tpl.labels ?? [])]
    .join(" ")
    .toLowerCase();
  for (const opt of CATEGORY_FILTER_OPTIONS) {
    if (opt.id === "all" || opt.id === "other") continue;
    if (opt.keywords.some((kw) => haystack.includes(kw))) {
      return opt.id;
    }
  }
  return "other";
}

export interface CanvasModeSettingsModalProps {
  readonly open: boolean;
  readonly locale: "zh-CN" | "en";
  readonly canvasTheme: CanvasThemeId;
  readonly modes: readonly CreationModeDescriptor[];
  readonly activeMode: CanvasCreationModeId;
  readonly onChangeMode: (mode: CanvasCreationModeId) => void;
  readonly workflow: MeowaV2WorkflowKind;
  readonly onChangeWorkflow: (wf: MeowaV2WorkflowKind) => void;
  readonly templates: readonly V2TemplateCatalogItem[];
  readonly templatesLoading: boolean;
  readonly selectedTemplateId: string;
  readonly onSelectTemplate: (templateId: string) => void;
  readonly pixelSize: 32 | 64 | 128;
  readonly onChangePixelSize: (sz: 32 | 64 | 128) => void;
  readonly tileSize: 32 | 64;
  readonly onChangeTileSize: (sz: 32 | 64) => void;
  readonly styleMode: "pixel" | "hd";
  readonly onChangeStyleMode: (style: "pixel" | "hd") => void;
  readonly resolution: "1K" | "2K";
  readonly onChangeResolution: (res: "1K" | "2K") => void;
  readonly aspectRatio: "1:1" | "4:3" | "3:4" | "16:9";
  readonly onChangeAspectRatio: (ar: "1:1" | "4:3" | "3:4" | "16:9") => void;
  readonly removeBg: "none" | "standard" | "advanced";
  readonly onChangeRemoveBg: (rm: "none" | "standard" | "advanced") => void;
  readonly speed: "normal" | "fast";
  readonly onChangeSpeed: (sp: "normal" | "fast") => void;
  readonly onClose: () => void;
}

export function CanvasModeSettingsModal(
  props: CanvasModeSettingsModalProps,
): React.ReactElement | null {
  const {
    open,
    locale,
    canvasTheme,
    modes,
    activeMode,
    onChangeMode,
    workflow,
    onChangeWorkflow,
    templates,
    templatesLoading,
    selectedTemplateId,
    onSelectTemplate,
    pixelSize,
    onChangePixelSize,
    tileSize,
    onChangeTileSize,
    styleMode,
    onChangeStyleMode,
    resolution,
    onChangeResolution,
    aspectRatio,
    onChangeAspectRatio,
    removeBg,
    onChangeRemoveBg,
    speed,
    onChangeSpeed,
    onClose,
  } = props;

  const isZh = locale === "zh-CN";
  const [modeDropdownOpen, setModeDropdownOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<TemplateCategoryFilter>("all");
  const [sizeFilter, setSizeFilter] = useState<"all" | "small" | "64" | "large">("all");
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    if (!open) return;
    setModeDropdownOpen(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose, open]);

  useEffect(() => {
    setCategoryFilter("all");
    setSizeFilter("all");
    setSearchQuery("");
  }, [activeMode, workflow]);

  const modeMeta = useMemo(
    () => modes.find((m) => m.id === activeMode) ?? modes[0]!,
    [activeMode, modes],
  );

  const isTemplateWorkflow =
    Boolean(modeMeta.templateCatalogKind) &&
    (workflow === "pixel-template" ||
      workflow === "hd-template" ||
      workflow === "spine-template");

  const effectiveTemplates = useMemo(() => {
    if (!modeMeta.templateCatalogKind) return [];
    return templates.length > 0
      ? templates
      : BUILTIN_FALLBACK_TEMPLATES[modeMeta.templateCatalogKind];
  }, [modeMeta.templateCatalogKind, templates]);

  const filteredTemplates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return effectiveTemplates.filter((tpl) => {
      if (categoryFilter !== "all" && inferTemplateCategory(tpl) !== categoryFilter) {
        return false;
      }
      if (sizeFilter !== "all" && modeMeta.templateCatalogKind === "pixel") {
        const maxDim = Math.max(tpl.width ?? 0, tpl.height ?? 0);
        if (sizeFilter === "small" && (maxDim <= 0 || maxDim > 32)) return false;
        if (sizeFilter === "64" && (maxDim <= 32 || maxDim > 64)) return false;
        if (sizeFilter === "large" && maxDim <= 64 && tpl.category !== "large") return false;
      }
      if (q) {
        const hay = `${tpl.name} ${tpl.id} ${(tpl.labels ?? []).join(" ")} ${tpl.outputSize ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [categoryFilter, effectiveTemplates, modeMeta.templateCatalogKind, searchQuery, sizeFilter]);

  if (!open || typeof document === "undefined") return null;

  const activeTplId = selectedTemplateId || effectiveTemplates[0]?.id || "";
  const fallbackKind: "pixel" | "hd" | "spine" =
    modeMeta.templateCatalogKind ?? "pixel";

  return createPortal(
    <div
      data-canvas-theme={canvasTheme}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/55 p-4 backdrop-blur-[3px]"
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={isZh ? "创作模式与官方模板设置" : "Creation Mode & Templates"}
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: "var(--qh-panel-bg)",
          borderColor: "var(--qh-line-strong)",
          color: "var(--qh-text)",
          boxShadow: "0 28px 64px rgba(0, 0, 0, 0.52)",
        }}
        className="relative flex max-h-[84vh] w-[min(92vw,800px)] flex-col overflow-hidden rounded-[22px] border"
      >
        {/* 顶栏主控制区：模式切换器（AgentPicker）+ 子工序图标胶囊组 + 关闭按钮 */}
        <header
          className="flex flex-wrap items-center justify-between gap-2.5 border-b px-5 py-3.5"
          style={{ borderColor: "var(--qh-line)" }}
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            {/* 模式切换下拉触发器 */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setModeDropdownOpen((v) => !v)}
                className="inline-flex h-9 items-center gap-2 rounded-[11px] border px-3 text-[13px] font-semibold transition-colors hover:bg-[var(--qh-control)]"
                style={{
                  backgroundColor: "var(--qh-raised)",
                  borderColor: "var(--qh-line-strong)",
                  color: "var(--qh-text)",
                }}
              >
                <CreationModeDomainIcon mode={activeMode} size={15} />
                <span>{isZh ? modeMeta.labelZh : modeMeta.labelEn}</span>
                <ChevronDown size={14} style={{ color: "var(--qh-muted)" }} />
              </button>

              {modeDropdownOpen ? (
                <div
                  role="listbox"
                  style={{
                    backgroundColor: "var(--qh-surface)",
                    borderColor: "var(--qh-line-strong)",
                    color: "var(--qh-text)",
                    boxShadow: "var(--qh-elevation-popover)",
                  }}
                  className="absolute top-11 left-0 z-50 max-h-[380px] w-[276px] overflow-y-auto rounded-[16px] border p-1.5"
                >
                  {modes.map((m) => {
                    const picked = m.id === activeMode;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        role="option"
                        aria-selected={picked}
                        onClick={() => {
                          onChangeMode(m.id);
                          setModeDropdownOpen(false);
                        }}
                        className="flex w-full items-start gap-2.5 rounded-[11px] px-2.5 py-2 text-left transition-colors hover:bg-[var(--qh-raised)]"
                        style={{
                          backgroundColor: picked ? "var(--qh-control)" : undefined,
                        }}
                      >
                        <span className="mt-0.5 shrink-0" style={{ color: "var(--qh-text)" }}>
                          <CreationModeDomainIcon mode={m.id} size={15} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1 text-[12.5px] font-semibold">
                            <span>{isZh ? m.labelZh : m.labelEn}</span>
                            {picked ? <Check size={14} /> : null}
                          </div>
                          <div
                            className="mt-0.5 line-clamp-1 text-[11px]"
                            style={{ color: "var(--qh-muted)" }}
                          >
                            {isZh ? m.descZh : m.descEn}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>

            {/* 子工序单色分段胶囊条（带专属微图标） */}
            {modeMeta.subWorkflows.length > 1 ? (
              <div
                className="inline-flex flex-wrap items-center gap-1 rounded-[12px] border p-1"
                style={{
                  backgroundColor: "var(--qh-surface)",
                  borderColor: "var(--qh-line)",
                }}
              >
                {modeMeta.subWorkflows.map((sub) => {
                  const active = sub.workflow === workflow;
                  return (
                    <button
                      key={sub.workflow}
                      type="button"
                      onClick={() => onChangeWorkflow(sub.workflow)}
                      className="inline-flex h-7 items-center gap-1.5 rounded-[8px] px-2.5 text-[12px] font-medium transition-colors"
                      style={
                        active
                          ? {
                              backgroundColor: "var(--qh-primary-bg)",
                              color: "var(--qh-primary-fg)",
                            }
                          : {
                              color: "var(--qh-muted)",
                            }
                      }
                    >
                      <SubWorkflowIcon workflow={sub.workflow} size={13} />
                      <span>{isZh ? sub.labelZh : sub.labelEn}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={isZh ? "关闭设置" : "Close"}
            className="inline-grid h-8 w-8 shrink-0 place-items-center rounded-[10px] transition-colors hover:bg-[var(--qh-raised)]"
            style={{ color: "var(--qh-muted)" }}
          >
            <X size={17} />
          </button>
        </header>

        {/* 第二行：精简工艺参数胶囊工具条（完全摆脱原生 <select>） */}
        {activeMode !== "xiaomei-agent" ? (
          <div
            className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-5 py-2.5 text-[11.5px]"
            style={{
              backgroundColor: "var(--qh-surface)",
              borderColor: "var(--qh-line)",
            }}
          >
            {(workflow === "pixel-exact-generate" || workflow === "pixelate") && (
              <CompactPillGroup
                label={isZh ? "尺寸" : "Size"}
                value={String(pixelSize)}
                options={[
                  { value: "32", label: "32px" },
                  { value: "64", label: "64px" },
                  { value: "128", label: "128px" },
                ]}
                onChange={(v) => onChangePixelSize(Number(v) as 32 | 64 | 128)}
              />
            )}

            {(workflow === "map-tileset" || workflow === "map-texture") && (
              <CompactPillGroup
                label={isZh ? "瓦片" : "Tile"}
                value={String(tileSize)}
                options={[
                  { value: "32", label: "32px" },
                  { value: "64", label: "64px" },
                ]}
                onChange={(v) => onChangeTileSize(Number(v) as 32 | 64)}
              />
            )}

            {activeMode === "image-edit" && (
              <CompactPillGroup
                label={isZh ? "画风" : "Style"}
                value={styleMode}
                options={[
                  { value: "pixel", label: isZh ? "像素" : "Pixel" },
                  { value: "hd", label: isZh ? "高清" : "HD" },
                ]}
                onChange={(v) => onChangeStyleMode(v as "pixel" | "hd")}
              />
            )}

            {activeMode !== "sound-effect" && activeMode !== "spine" && (
              <>
                <CompactPillGroup
                  label={isZh ? "分辨率" : "Res"}
                  value={resolution}
                  options={[
                    { value: "1K", label: "1K" },
                    { value: "2K", label: "2K" },
                  ]}
                  onChange={(v) => onChangeResolution(v as "1K" | "2K")}
                />

                <CompactPillGroup
                  label={isZh ? "比例" : "Ratio"}
                  value={aspectRatio}
                  options={[
                    { value: "1:1", label: "1:1" },
                    { value: "4:3", label: "4:3" },
                    { value: "3:4", label: "3:4" },
                    { value: "16:9", label: "16:9" },
                  ]}
                  onChange={(v) => onChangeAspectRatio(v as "1:1" | "4:3" | "3:4" | "16:9")}
                />

                <CompactPillGroup
                  label={isZh ? "去背" : "Cutout"}
                  value={removeBg}
                  options={[
                    { value: "standard", label: isZh ? "标准" : "Std" },
                    { value: "advanced", label: isZh ? "精细" : "Fine" },
                    { value: "none", label: isZh ? "保留背景" : "Keep" },
                  ]}
                  onChange={(v) => onChangeRemoveBg(v as "none" | "standard" | "advanced")}
                />

                <CompactPillGroup
                  label={isZh ? "速度" : "Speed"}
                  value={speed}
                  options={[
                    { value: "normal", label: isZh ? "标准画质" : "Quality" },
                    { value: "fast", label: isZh ? "极速" : "Fast" },
                  ]}
                  onChange={(v) => onChangeSpeed(v as "normal" | "fast")}
                />
              </>
            )}
          </div>
        ) : null}

        {/* 主体内容区：官方模板可视化大图网格 或 当前模式说明 */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {isTemplateWorkflow ? (
            <div className="space-y-3.5">
              {/* 分类胶囊筛选 + 尺寸筛选 + 搜索框 */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  {modeMeta.templateCatalogKind !== "spine"
                    ? CATEGORY_FILTER_OPTIONS.map((cat) => {
                        const active = categoryFilter === cat.id;
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => setCategoryFilter(cat.id)}
                            className="h-7 rounded-full border px-2.5 text-[11.5px] font-medium transition-colors"
                            style={
                              active
                                ? {
                                    backgroundColor: "var(--qh-primary-bg)",
                                    borderColor: "var(--qh-primary-bg)",
                                    color: "var(--qh-primary-fg)",
                                  }
                                : {
                                    backgroundColor: "var(--qh-surface)",
                                    borderColor: "var(--qh-line)",
                                    color: "var(--qh-muted)",
                                  }
                            }
                          >
                            {isZh ? cat.labelZh : cat.labelEn}
                          </button>
                        );
                      })
                    : null}

                  {modeMeta.templateCatalogKind === "pixel" ? (
                    <div
                      className="ml-1 inline-flex items-center gap-0.5 rounded-full border p-0.5 text-[11px]"
                      style={{
                        backgroundColor: "var(--qh-surface)",
                        borderColor: "var(--qh-line)",
                      }}
                    >
                      {(
                        [
                          { id: "all", label: isZh ? "全部尺寸" : "All Sizes" },
                          { id: "small", label: "≤32px" },
                          { id: "64", label: "64px" },
                          { id: "large", label: "128px+" },
                        ] as const
                      ).map((sz) => (
                        <button
                          key={sz.id}
                          type="button"
                          onClick={() => setSizeFilter(sz.id)}
                          className="rounded-full px-2 py-0.5 transition-colors"
                          style={
                            sizeFilter === sz.id
                              ? {
                                  backgroundColor: "var(--qh-control)",
                                  color: "var(--qh-text)",
                                  fontWeight: 600,
                                }
                              : { color: "var(--qh-muted)" }
                          }
                        >
                          {sz.label}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>

                <div className="flex items-center gap-2">
                  {templatesLoading ? (
                    <span
                      className="inline-flex items-center gap-1 text-[11px]"
                      style={{ color: "var(--qh-muted)" }}
                    >
                      <Loader2 size={12} className="animate-spin" />
                      <span>{isZh ? "同步云端模板..." : "Syncing..."}</span>
                    </span>
                  ) : null}
                  <div
                    className="flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11.5px]"
                    style={{
                      backgroundColor: "var(--qh-surface)",
                      borderColor: "var(--qh-line)",
                    }}
                  >
                    <Search size={12} style={{ color: "var(--qh-muted)" }} />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={isZh ? "搜索模板..." : "Search templates..."}
                      className="w-28 bg-transparent outline-none"
                      style={{ color: "var(--qh-text)" }}
                    />
                  </div>
                </div>
              </div>

              {/* 4 列可视化模板画廊卡片 */}
              {filteredTemplates.length === 0 ? (
                <div
                  className="rounded-2xl border py-12 text-center text-xs"
                  style={{
                    borderColor: "var(--qh-line)",
                    backgroundColor: "var(--qh-surface)",
                    color: "var(--qh-muted)",
                  }}
                >
                  {isZh ? "当前筛选条件下没有匹配的模板" : "No templates match current filters"}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                  {filteredTemplates.map((tpl) => {
                    const isPicked = tpl.id === activeTplId;
                    const sizeBadge =
                      tpl.outputSize ||
                      (tpl.width && tpl.height ? `${tpl.width}×${tpl.height}` : undefined);

                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => {
                          onSelectTemplate(tpl.id);
                          onClose();
                        }}
                        className="group relative flex flex-col overflow-hidden rounded-[16px] border p-2 text-left transition-all hover:-translate-y-0.5"
                        style={{
                          backgroundColor: isPicked ? "var(--qh-raised)" : "var(--qh-surface)",
                          borderColor: isPicked ? "var(--qh-text)" : "var(--qh-line)",
                          boxShadow: isPicked ? "0 0 0 1px var(--qh-text)" : "none",
                        }}
                      >
                        {/* 1:1 方形棋盘格/中性舞台预览窗 */}
                        <div
                          className="relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-[11px]"
                          style={{
                            backgroundColor: "var(--qh-media-backdrop, rgba(0,0,0,0.22))",
                            backgroundImage:
                              "radial-gradient(circle, var(--qh-line) 0.8px, transparent 0.8px)",
                            backgroundSize: "12px 12px",
                          }}
                        >
                          <TemplatePreviewVisual
                            previewUrl={tpl.previewUrl}
                            alt={tpl.name}
                            renderingMode={tpl.renderingMode ?? "pixelated"}
                            fallbackKind={fallbackKind}
                            className="h-full w-full object-contain p-2 transition-transform duration-200 group-hover:scale-[1.05]"
                          />

                          {sizeBadge ? (
                            <span className="pointer-events-none absolute top-1.5 left-1.5 rounded-[6px] bg-black/65 px-1.5 py-0.5 font-mono text-[9.5px] font-medium text-white/90 backdrop-blur-sm">
                              {sizeBadge}
                            </span>
                          ) : null}

                          {isPicked ? (
                            <span
                              className="pointer-events-none absolute top-1.5 right-1.5 inline-grid h-5 w-5 place-items-center rounded-full"
                              style={{
                                backgroundColor: "var(--qh-primary-bg)",
                                color: "var(--qh-primary-fg)",
                              }}
                            >
                              <Check size={12} strokeWidth={2.5} />
                            </span>
                          ) : null}
                        </div>

                        <div className="mt-2 flex items-center justify-between gap-1 px-0.5">
                          <span
                            className="truncate text-[12px] font-semibold"
                            style={{ color: "var(--qh-text)" }}
                          >
                            {tpl.name}
                          </span>
                        </div>
                        {tpl.description ? (
                          <div
                            className="mt-0.5 line-clamp-1 px-0.5 text-[10.5px]"
                            style={{ color: "var(--qh-muted)" }}
                          >
                            {tpl.description}
                          </div>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div
              className="flex flex-col items-center justify-center rounded-2xl border py-10 text-center"
              style={{
                borderColor: "var(--qh-line)",
                backgroundColor: "var(--qh-surface)",
              }}
            >
              <div
                className="mb-3 inline-grid h-11 w-11 place-items-center rounded-2xl border"
                style={{
                  backgroundColor: "var(--qh-raised)",
                  borderColor: "var(--qh-line-strong)",
                  color: "var(--qh-text)",
                }}
              >
                <CreationModeDomainIcon mode={activeMode} size={20} />
              </div>
              <div className="text-[14px] font-semibold">{isZh ? modeMeta.labelZh : modeMeta.labelEn}</div>
              <p
                className="mt-1 max-w-md text-[12px] leading-relaxed"
                style={{ color: "var(--qh-muted)" }}
              >
                {isZh ? modeMeta.descZh : modeMeta.descEn}
              </p>
              <button
                type="button"
                onClick={onClose}
                className="mt-4 rounded-full px-4 py-1.5 text-[12px] font-semibold transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: "var(--qh-primary-bg)",
                  color: "var(--qh-primary-fg)",
                }}
              >
                {isZh ? "完成设置并开始创作" : "Done"}
              </button>
            </div>
          )}
        </div>
      </section>
    </div>,
    document.body,
  );
}

function CompactPillGroup(props: {
  readonly label: string;
  readonly value: string;
  readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
  readonly onChange: (next: string) => void;
}): React.ReactElement {
  return (
    <div className="inline-flex items-center gap-1.5">
      <span style={{ color: "var(--qh-muted)" }}>{props.label}</span>
      <div
        className="inline-flex items-center gap-0.5 rounded-[9px] border p-0.5"
        style={{
          backgroundColor: "var(--qh-panel-bg)",
          borderColor: "var(--qh-line)",
        }}
      >
        {props.options.map((opt) => {
          const active = opt.value === props.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => props.onChange(opt.value)}
              className="rounded-[7px] px-2 py-0.5 text-[11px] font-medium transition-colors"
              style={
                active
                  ? {
                      backgroundColor: "var(--qh-control)",
                      color: "var(--qh-text)",
                    }
                  : {
                      color: "var(--qh-muted)",
                    }
              }
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
