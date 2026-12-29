// 无限画布右侧通顶统一创作面板（1:1 对齐网页端 Quiet Horizon RightChatPanel + InputArea + SettingsPanel）
// 核心架构特性：
// 1. 通顶到底停靠于全屏无限画布右侧，100% 跟随画布独立主题（dark / light / eye-care）单色 Quiet Horizon 规范（#262626 / #2e2e2e / #353535，零品红高亮）；
// 2. 顶栏与网页端一致：左侧当前模式粗体标题，右侧极简操作组（+ 新建草稿 / ⌄ 切换模式 / 🖼 模板与历史 / → 收起面板）；
// 3. 中部空白态对齐网页版「创意 AGENT + 模式大标题 + 简介」居中极简排版，支持点击快捷示例填充；
// 4. 底部一体式 .workspace-composer 圆角卡片：顶部横向排列「64×64 官方模板真实缩略图块」+「64×64 已选参考图块」+「64×64 参考图添加块（支持选画布图/上传本地图/拖拽落图）」，
//    中部无框多行输入，左下「领域图标 + 模式/模板胶囊 ⌄」（点击展开可视化模板画廊弹窗 CanvasModeSettingsModal）+「全部功能」，右下高对比单色「⚡ 积分」发送胶囊。

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Check,
  ChevronDown,
  Crosshair,
  ImagePlus,
  Images,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Upload,
  Volume2,
  X,
  Zap,
} from "lucide-react";
import {
  DRAG_CANVAS_IMAGE_MIME,
  type CanonicalCanvasBoard,
  type CanvasCreationModeId,
  type CanvasImageNode,
  type CanvasThemeId,
} from "@meowa/canvas-workbench";
import type {
  CloudCreativeMessageView,
  MeowaV2WorkflowKind,
  V2TemplateCatalogItem,
} from "../../shared/cloud-v2-contract.js";
import {
  buildCloudMediaProxyUrl,
  buildLocalCasMediaUrl,
  buildWorkspaceMediaUrl,
  studioApi,
} from "../api.js";
import { useStudioPreferences } from "../i18n.js";
import {
  BUILTIN_FALLBACK_TEMPLATES,
  CanvasModeSettingsModal,
  CreationModeDomainIcon,
  TemplatePreviewVisual,
  type CreationModeDescriptor,
} from "./CanvasModeSettingsModal.js";
import { CanvasXiaomeiDrawer } from "./CanvasXiaomeiDrawer.js";

export type CreationModeMeta = CreationModeDescriptor;

export const CREATION_MODE_REGISTRY: readonly CreationModeMeta[] = [
  {
    id: "perfect-pixel",
    labelZh: "像素角色",
    labelEn: "Pixel Character",
    descZh: "官方像素模板角色、精准尺寸精灵、像素套图与高清转像素。",
    descEn: "Curated pixel templates, exact-size sprites, packs & pixelation.",
    defaultWorkflow: "pixel-template",
    templateCatalogKind: "pixel",
    subWorkflows: [
      { workflow: "pixel-template", labelZh: "官方像素模板", labelEn: "Pixel Template" },
      { workflow: "pixel-exact-generate", labelZh: "精准尺寸像素画", labelEn: "Exact-Size Pixel" },
      { workflow: "pixel-general", labelZh: "自由像素画", labelEn: "Free Pixel Art" },
      { workflow: "pixel-asset-pack", labelZh: "像素资产套图", labelEn: "Pixel Asset Pack" },
      { workflow: "pixelate", labelZh: "参考图转像素", labelEn: "Pixelate Image", needsSourceImage: true },
    ],
    startersZh: [
      "64×64 赛博猫咪剑客站立精灵，透明背景，锐利轮廓",
      "一组奇幻 RPG 红蓝紫金药水图标，像素厚涂质感",
      "可爱森林史莱姆与蘑菇小怪像素立绘",
    ],
    startersEn: [
      "64x64 cyber cat swordsman idle sprite, crisp pixel outline, transparent bg",
      "Fantasy RPG potion icon pack (HP, MP, poison, gold), pixel art",
      "Cute forest slime and mushroom enemy sprite",
    ],
  },
  {
    id: "hd-character",
    labelZh: "高清角色",
    labelEn: "HD Character",
    descZh: "高清角色立绘、图标、道具套图与角色多视图转面。",
    descEn: "HD illustrated characters, props, icons & multi-view turnarounds.",
    defaultWorkflow: "hd-template",
    templateCatalogKind: "hd",
    subWorkflows: [
      { workflow: "hd-template", labelZh: "高清模板生成", labelEn: "HD Template" },
      { workflow: "image-generate", labelZh: "自由高清原画", labelEn: "Free HD Concept" },
      {
        workflow: "character-multi-view",
        labelZh: "角色多视图转面",
        labelEn: "Character Multi-View",
        needsSourceImage: true,
      },
    ],
    startersZh: [
      "日式幻想风白发少女法师全身立绘，法杖发光，纯色背景",
      "精致手绘风传奇火焰大剑武器图标，暗黑金属质感",
    ],
    startersEn: [
      "Anime fantasy mage character full-body illustration, glowing staff",
      "Hand-painted legendary flame greatsword weapon icon",
    ],
  },
  {
    id: "animate",
    labelZh: "帧动画",
    labelEn: "Animation",
    descZh: "基于参考角色图生成待机、行走、攻击等无缝循环动作帧。",
    descEn: "Generate idle, walk, and attack sprite frame loops from a character.",
    defaultWorkflow: "animate-v1",
    subWorkflows: [
      { workflow: "animate-v1", labelZh: "AI 序列帧动画", labelEn: "Sprite Animation", needsSourceImage: true },
    ],
    startersZh: [
      "呼吸待机循环动作，武器轻微上下浮动",
      "横向奔跑循环动画，披风向后飘动",
    ],
    startersEn: [
      "Smooth breathing idle animation loop with gentle weapon bob",
      "Side-view run cycle loop with flowing cape",
    ],
  },
  {
    id: "image-edit",
    labelZh: "万能编辑",
    labelEn: "Universal Edit",
    descZh: "针对选中参考图自然语言改图、AI 去背、智能拆层、克隆派生与法线。",
    descEn: "Edit selected artwork, AI cutout, layer split, style clone & normal map.",
    defaultWorkflow: "image-edit",
    subWorkflows: [
      { workflow: "image-edit", labelZh: "万能编辑", labelEn: "Universal Edit", needsSourceImage: true },
      { workflow: "remove-background", labelZh: "AI 精准去背", labelEn: "AI Remove BG", needsSourceImage: true },
      { workflow: "image-layer-split", labelZh: "智能拆层", labelEn: "Layer Split", needsSourceImage: true },
      { workflow: "asset-clone", labelZh: "素材克隆派生", labelEn: "Style Clone", needsSourceImage: true },
      { workflow: "normal-map", labelZh: "2D 法线贴图", labelEn: "2D Normal Map", needsSourceImage: true },
      { workflow: "seamless-loop", labelZh: "无缝循环化", labelEn: "Seamless Loop", needsSourceImage: true },
      { workflow: "image-expand", labelZh: "智能扩图", labelEn: "Image Expand", needsSourceImage: true },
    ],
    startersZh: [
      "把角色的披风改成深蓝色星空披风，保持原有姿态与像素风格",
      "给这件装备加上金色附魔符文与微弱发光特效",
    ],
    startersEn: [
      "Change the character cloak to deep midnight starry blue, keep pose and style",
      "Add glowing golden enchantment runes to this weapon",
    ],
  },
  {
    id: "ui-agent",
    labelZh: "游戏 UI",
    labelEn: "Game UI",
    descZh: "生成按钮、弹窗底框、背包栏位、血条等成套游戏 HUD 界面。",
    descEn: "Generate game buttons, panels, inventory frames & HUD kits.",
    defaultWorkflow: "ui-generate",
    subWorkflows: [{ workflow: "ui-generate", labelZh: "AI 游戏 UI 套件", labelEn: "Game UI Pack" }],
    startersZh: [
      "暖木质 RPG 牧场风格主界面按钮、弹窗边框与血条组件套图",
      "赛博霓虹科技感 HUD 血槽、技能槽与小地图边框",
    ],
    startersEn: [
      "Cozy wooden RPG farm UI kit: buttons, dialog frame, health bar",
      "Cyberpunk neon HUD kit: health gauge, skill slots, minimap border",
    ],
  },
  {
    id: "map-editor",
    labelZh: "游戏地图",
    labelEn: "Game Map",
    descZh: "2D 正交地形瓦片集、无缝材质与像素/高清 2.5D 斜角地块。",
    descEn: "Orthographic tilesets, seamless textures & 2.5D isometric blocks.",
    defaultWorkflow: "map-tileset",
    subWorkflows: [
      { workflow: "map-tileset", labelZh: "2D 正交地形瓦片", labelEn: "Flat Tileset" },
      { workflow: "map-texture", labelZh: "无缝循环材质", labelEn: "Seamless Texture" },
      { workflow: "map-isometric", labelZh: "像素 2.5D 斜角瓦片", labelEn: "Pixel Isometric" },
      { workflow: "map-hd-isometric", labelZh: "高清 2.5D 斜角瓦片", labelEn: "HD Isometric" },
    ],
    startersZh: [
      "青翠草地与鹅卵石小路像素 RPG 地形瓦片图集",
      "古老地牢石砖地板与苔藓无缝循环材质",
    ],
    startersEn: [
      "Lush grass and cobblestone path pixel RPG tileset",
      "Ancient dungeon mossy stone floor seamless texture",
    ],
  },
  {
    id: "sound-effect",
    labelZh: "音效与音乐",
    labelEn: "Audio & SFX",
    descZh: "游戏音效（SFX）、循环背景音乐（BGM）与角色语音合成（TTS）。",
    descEn: "Game sound effects, loopable BGM tracks & character voice lines.",
    defaultWorkflow: "sfx-generate",
    subWorkflows: [
      { workflow: "sfx-generate", labelZh: "游戏音效 (SFX)", labelEn: "Sound Effect" },
      { workflow: "music-generate", labelZh: "背景音乐 (BGM)", labelEn: "Background Music" },
      { workflow: "tts-generate", labelZh: "角色配音 (TTS)", labelEn: "Voice / TTS" },
    ],
    startersZh: [
      "清脆明亮的金币拾取 8-bit 复古音效",
      "轻快治愈的像素牧场小镇循环背景音乐",
      "利剑劈砍命中金属护甲的清脆打击音效",
    ],
    startersEn: [
      "Crisp bright retro 8-bit coin pickup sound effect",
      "Cozy upbeat pixel farming town loopable BGM",
      "Sharp sword slash clashing against metal armor SFX",
    ],
  },
  {
    id: "spine",
    labelZh: "Spine 骨骼",
    labelEn: "Spine Rig",
    descZh: "生成 2D 骨骼角色与整套换肤（默认烘焙原版 Godot 4.6 兼容资源）。",
    descEn: "2D skeletal character generation & full reskin (Godot-compatible).",
    defaultWorkflow: "spine-template",
    templateCatalogKind: "spine",
    subWorkflows: [
      { workflow: "spine-template", labelZh: "骨骼模板角色", labelEn: "Spine Template" },
      { workflow: "spine-reskin", labelZh: "骨骼整套换肤", labelEn: "Spine Full Reskin", needsSourceImage: true },
    ],
    startersZh: [
      "Q 版二头身女骑士，银白轻甲配红色披风，适合横版动作游戏",
    ],
    startersEn: [
      "Chibi female knight in silver armor with crimson cape for 2D action game",
    ],
  },
  {
    id: "general",
    labelZh: "通用生成",
    labelEn: "General Gen",
    descZh: "支持像素/非像素与图生图，适合场景和风格探索。",
    descEn: "Supports pixel & non-pixel text/image-to-image for scene and style exploration.",
    defaultWorkflow: "image-generate",
    subWorkflows: [{ workflow: "image-generate", labelZh: "通用生成", labelEn: "General Gen" }],
    startersZh: [
      "温暖夕阳下的海边猫咪钓鱼小屋横版游戏宣传主视觉",
      "奇幻浮空岛屿 RPG 世界大地图概念原画",
    ],
    startersEn: [
      "Cozy sunset seaside cat fishing cabin key art banner",
      "Fantasy floating islands RPG world map concept art",
    ],
  },
  {
    id: "xiaomei-agent",
    labelZh: "小美 Agent",
    labelEn: "Xiaomei Agent",
    descZh: "自主多步规划、调用多工具并自动排版上画布的创作助手。",
    descEn: "Autonomous multi-step game asset creation assistant.",
    defaultWorkflow: "image-generate",
    subWorkflows: [],
    startersZh: [],
    startersEn: [],
  },
];

export function getCreationModeMeta(mode: CanvasCreationModeId): CreationModeMeta {
  return CREATION_MODE_REGISTRY.find((m) => m.id === mode) ?? CREATION_MODE_REGISTRY[0]!;
}

/** 单次 V2 直连运行记录（在面板时间线内即时反馈进度、缩略图与画布定位动作） */
interface LocalV2RunEntry {
  readonly id: string;
  readonly mode: CanvasCreationModeId;
  readonly workflow: MeowaV2WorkflowKind;
  readonly prompt: string;
  readonly status: "running" | "succeeded" | "failed";
  readonly error?: string;
  readonly outputs: ReadonlyArray<{
    readonly sha256?: string;
    readonly relativePath: string;
    readonly mimeType: string;
    readonly renderingMode: "pixelated" | "smooth";
    readonly elementId?: string;
  }>;
  readonly createdAt: number;
}

export interface CanvasCreationPanelExternalCommand {
  readonly nonce: number;
  readonly kind: "launch-mode" | "submit-prompt" | "run-tool";
  readonly mode?: CanvasCreationModeId;
  readonly workflow?: MeowaV2WorkflowKind;
  readonly openSettings?: boolean;
  readonly prompt?: string;
  readonly referenceElementIds?: readonly string[];
  readonly worldAnchor?: { readonly x: number; readonly y: number };
}

export interface CanvasCreationPanelProps {
  readonly projectId: string;
  readonly boardId: string;
  readonly board: CanonicalCanvasBoard | null;
  readonly cloudConnected: boolean;
  readonly canvasTheme?: CanvasThemeId;
  readonly activeMode: CanvasCreationModeId;
  readonly onChangeMode: (mode: CanvasCreationModeId) => void;
  readonly externalCommand?: CanvasCreationPanelExternalCommand | null;
  readonly pendingReferenceIds?: readonly string[];
  readonly onConsumePendingReferenceIds?: () => void;
  readonly onRequestCloudSignIn?: () => void;
  readonly onOpenAllFeatures?: () => void;
  /** 在画布上创建可拖拽生成占位卡，返回占位初始坐标 */
  readonly onCreatePendingPlace: (params: {
    readonly id: string;
    readonly label: string;
    readonly detail?: string;
    readonly worldAnchor?: { readonly x: number; readonly y: number };
  }) => { readonly x: number; readonly y: number };
  readonly onGetPendingPlacePos: (id: string) => { readonly x: number; readonly y: number } | null;
  readonly onRemovePendingPlace: (id: string) => void;
  readonly onBoardAssetsPlaced?: (
    elementIds: readonly string[],
    latestBoard?: CanonicalCanvasBoard,
  ) => void;
  readonly onFocusCanvasElement?: (elementId: string) => void;
  readonly onRunningStateChange?: (running: boolean) => void;
  /** 将当前生效的尺寸/模板摘要同步给 L0 启动台左侧模式胶囊 */
  readonly onActiveModeLabelChange?: (label: string) => void;
  /** V2 创作任务完成扣费后通知外层刷新右上角总积分 */
  readonly onCreditsMayHaveChanged?: () => void;
  readonly onClose: () => void;
}

/** 网页版同款收起侧栏箭头图标 */
function HideChatPanelIcon(): React.ReactElement {
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden="true">
      <path
        d="M4.5 10h9.2M11 6.5l3.5 3.5-3.5 3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** 将本地上传文件编码为纯 Base64 字符串 */
async function readFileAsBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function CanvasCreationPanel(props: CanvasCreationPanelProps): React.ReactElement {
  const {
    projectId,
    boardId,
    board,
    cloudConnected,
    canvasTheme = "dark",
    activeMode,
    onChangeMode,
    externalCommand,
    pendingReferenceIds,
    onConsumePendingReferenceIds,
    onRequestCloudSignIn,
    onOpenAllFeatures,
    onCreatePendingPlace,
    onGetPendingPlacePos,
    onRemovePendingPlace,
    onBoardAssetsPlaced,
    onFocusCanvasElement,
    onRunningStateChange,
    onActiveModeLabelChange,
    onCreditsMayHaveChanged,
    onClose,
  } = props;

  const { locale } = useStudioPreferences();
  const isZh = locale === "zh-CN";
  const modeMeta = getCreationModeMeta(activeMode);

  // 可拖拽面板宽度（默认对齐网页版 392px，范围 320px ~ 520px）
  const [panelWidth, setPanelWidth] = useState(392);
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [workflow, setWorkflow] = useState<MeowaV2WorkflowKind>(modeMeta.defaultWorkflow);

  // 各 V2 模式工艺参数
  const [pixelSize, setPixelSize] = useState<32 | 64 | 128>(64);
  const [resolution, setResolution] = useState<"1K" | "2K">("1K");
  const [aspectRatio, setAspectRatio] = useState<"1:1" | "4:3" | "3:4" | "16:9">("1:1");
  const [speed, setSpeed] = useState<"normal" | "fast">("normal");
  const [removeBg, setRemoveBg] = useState<"none" | "standard" | "advanced">("standard");
  const [styleMode, setStyleMode] = useState<"pixel" | "hd">("pixel");
  const [tileSize, setTileSize] = useState<32 | 64>(64);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>("");

  // 云端模板目录缓存（pixel / hd / spine）
  const [templatesByKind, setTemplatesByKind] = useState<
    Partial<Record<"pixel" | "hd" | "spine", readonly V2TemplateCatalogItem[]>>
  >({});
  const [templatesLoading, setTemplatesLoading] = useState(false);

  // 实时积分报价
  const [creditQuote, setCreditQuote] = useState<number | null>(null);

  // 输入草稿、参考图与本地参考图上传态
  const [prompt, setPrompt] = useState("");
  const [referenceIds, setReferenceIds] = useState<string[]>([]);
  const [refPickerOpen, setRefPickerOpen] = useState(false);
  const [uploadingRef, setUploadingRef] = useState(false);
  const [dropActive, setDropActive] = useState(false);

  // V2 运行时间线 + 云端同步历史记录
  const [localRuns, setLocalRuns] = useState<readonly LocalV2RunEntry[]>([]);
  const [cloudRecords, setCloudRecords] = useState<readonly CloudCreativeMessageView[]>([]);
  const [loadingCloudRecords, setLoadingCloudRecords] = useState(false);
  const [xiaomeiRunning, setXiaomeiRunning] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const modePickerRef = useRef<HTMLDivElement | null>(null);
  const refPickerWrapRef = useRef<HTMLDivElement | null>(null);
  const localRefFileInputRef = useRef<HTMLInputElement | null>(null);
  const lastCommandNonceRef = useRef<number>(-1);
  const pendingAnchorRef = useRef<{ readonly x: number; readonly y: number } | undefined>(
    undefined,
  );

  const boardImages = useMemo<readonly CanvasImageNode[]>(
    () => board?.elements.filter((e): e is CanvasImageNode => e.type === "image") ?? [],
    [board?.elements],
  );

  const activeSubWorkflowMeta = useMemo(
    () => modeMeta.subWorkflows.find((s) => s.workflow === workflow) ?? modeMeta.subWorkflows[0],
    [modeMeta.subWorkflows, workflow],
  );

  // 当前模式可用的官方模板列表（云端已拉到则用云端真实全量目录，否则平滑使用内置精选模板）
  const activeTemplates = useMemo<readonly V2TemplateCatalogItem[]>(() => {
    const kind = modeMeta.templateCatalogKind;
    if (!kind) return [];
    const fetched = templatesByKind[kind];
    return fetched && fetched.length > 0 ? fetched : BUILTIN_FALLBACK_TEMPLATES[kind];
  }, [modeMeta.templateCatalogKind, templatesByKind]);

  const activeTemplate = useMemo(
    () => activeTemplates.find((t) => t.id === selectedTemplateId) ?? activeTemplates[0],
    [activeTemplates, selectedTemplateId],
  );

  // 计算同步至 L0 启动台胶囊与底部触发器的精简标签（如「64px · 精致奇幻角色」或「通用生成」）
  const activeModeBadgeLabel = useMemo(() => {
    if (activeMode === "perfect-pixel") {
      if (workflow === "pixel-template" && activeTemplate) {
        const prefix =
          activeTemplate.width && !activeTemplate.name.includes("px")
            ? `${activeTemplate.width}px · `
            : "";
        return `${prefix}${activeTemplate.name}`;
      }
      if (workflow === "pixel-exact-generate") {
        return `${pixelSize}px · ${isZh ? "精准像素画" : "Exact Pixel"}`;
      }
      const subText = isZh
        ? (activeSubWorkflowMeta?.labelZh ?? modeMeta.labelZh)
        : (activeSubWorkflowMeta?.labelEn ?? modeMeta.labelEn);
      return subText;
    }
    if (activeMode === "hd-character" && workflow === "hd-template" && activeTemplate) {
      return `${resolution} · ${activeTemplate.name}`;
    }
    if (activeMode === "spine" && workflow === "spine-template" && activeTemplate) {
      return activeTemplate.name;
    }
    if (activeSubWorkflowMeta) {
      return isZh ? activeSubWorkflowMeta.labelZh : activeSubWorkflowMeta.labelEn;
    }
    return isZh ? modeMeta.labelZh : modeMeta.labelEn;
  }, [
    activeMode,
    activeSubWorkflowMeta,
    activeTemplate,
    isZh,
    modeMeta.labelEn,
    modeMeta.labelZh,
    pixelSize,
    resolution,
    workflow,
  ]);

  useEffect(() => {
    onActiveModeLabelChange?.(activeModeBadgeLabel);
  }, [activeModeBadgeLabel, onActiveModeLabelChange]);

  // 模式切换时默认对齐其首个子工作流，并切到该类型首个有效模板
  useEffect(() => {
    if (activeMode === "xiaomei-agent") return;
    if (!modeMeta.subWorkflows.some((s) => s.workflow === workflow)) {
      setWorkflow(modeMeta.defaultWorkflow);
    }
  }, [activeMode, modeMeta.defaultWorkflow, modeMeta.subWorkflows, workflow]);

  useEffect(() => {
    if (activeTemplates.length > 0 && !activeTemplates.some((t) => t.id === selectedTemplateId)) {
      const preferred =
        activeTemplates.find((t) => t.id === "rpg_side_64px" || t.id === "hd_char_1") ??
        activeTemplates[0]!;
      setSelectedTemplateId(preferred.id);
    }
  }, [activeTemplates, selectedTemplateId]);

  // 点击外部关闭顶栏模式菜单与参考图选择器
  useEffect(() => {
    if (!modeMenuOpen && !refPickerOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (modeMenuOpen && !modePickerRef.current?.contains(target)) {
        setModeMenuOpen(false);
      }
      if (refPickerOpen && !refPickerWrapRef.current?.contains(target)) {
        setRefPickerOpen(false);
      }
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [modeMenuOpen, refPickerOpen]);

  // 拉取当前模式所需的云端官方模板列表（仅拉一次并缓存）
  useEffect(() => {
    const kind = modeMeta.templateCatalogKind;
    if (!kind || !cloudConnected || templatesByKind[kind]) return;
    let cancelled = false;
    setTemplatesLoading(true);
    void studioApi
      .listV2Templates(kind)
      .then((res) => {
        if (cancelled) return;
        setTemplatesByKind((prev) => ({ ...prev, [kind]: res.templates }));
      })
      .catch(() => {
        if (!cancelled) {
          setTemplatesByKind((prev) => ({ ...prev, [kind]: [] }));
        }
      })
      .finally(() => {
        if (!cancelled) setTemplatesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [cloudConnected, modeMeta.templateCatalogKind, templatesByKind]);

  // 合并外部追加的参考图片节点
  useEffect(() => {
    if (!pendingReferenceIds || pendingReferenceIds.length === 0) return;
    setReferenceIds((prev) => [...new Set([...prev, ...pendingReferenceIds])].slice(0, 6));
    onConsumePendingReferenceIds?.();
  }, [onConsumePendingReferenceIds, pendingReferenceIds]);

  // 加载云端主画布既有创作历史
  const loadCloudRecords = useCallback(async () => {
    if (!cloudConnected || boardId !== "main") return;
    setLoadingCloudRecords(true);
    try {
      const res = await studioApi.listCloudCreativeRecords(projectId, { limit: 40 });
      setCloudRecords(res.messages);
    } catch {
      // 尚未绑定云项目时静默忽略
    } finally {
      setLoadingCloudRecords(false);
    }
  }, [boardId, cloudConnected, projectId]);

  useEffect(() => {
    if (activeMode !== "xiaomei-agent") {
      void loadCloudRecords();
    }
  }, [activeMode, loadCloudRecords]);

  // 构建发往后端 /api/v2/* 的精确强类型 Payload
  const buildWorkflowPayload = useCallback(
    (wf: MeowaV2WorkflowKind, cleanPrompt: string): Record<string, unknown> => {
      const resolvedTplId = activeTemplate?.id || selectedTemplateId || "";

      switch (wf) {
        case "pixel-exact-generate":
          return {
            prompt: cleanPrompt || "Crisp game pixel sprite",
            width: pixelSize,
            height: pixelSize,
            generation_speed: speed,
            ...(removeBg !== "none" ? { remove_bg_method: removeBg } : {}),
          };
        case "pixel-template":
          return {
            template_id: resolvedTplId || "rpg_side_64px",
            prompt: cleanPrompt || "Pixel game character sprite",
            aspect_ratio: aspectRatio,
            generation_speed: speed,
            ...(removeBg !== "none" ? { remove_bg_method: removeBg } : {}),
          };
        case "pixel-general":
          return {
            prompt: cleanPrompt || "Pixel art game asset",
            aspect_ratio: aspectRatio === "1:1" || aspectRatio === "16:9" ? "4:3" : aspectRatio,
            remove_bg_method: removeBg,
            generation_speed: speed,
          };
        case "pixel-asset-pack":
          return {
            prompt: cleanPrompt || "Pixel art RPG item pack",
            resolution,
            pack_mode: "batch",
            remove_bg_method: "standard",
          };
        case "pixelate":
          return { pixel_size: pixelSize };
        case "hd-template":
          return {
            template_id: resolvedTplId || "hd_char_1",
            prompt: cleanPrompt || "HD game character illustration",
            resolution,
            aspect_ratio: aspectRatio,
            generation_speed: speed,
          };
        case "image-edit":
          return {
            prompt: cleanPrompt || "Refine visual details and silhouette",
            style_mode: styleMode,
          };
        case "remove-background":
          return {
            style_mode: styleMode,
            ...(removeBg !== "none" ? { remove_bg_method: removeBg } : {}),
          };
        case "image-layer-split":
          return {
            style_mode: styleMode,
            resolution,
            layers: [
              { name: "foreground", description: cleanPrompt || "Main subject foreground" },
            ],
          };
        case "character-multi-view":
          return {
            style_mode: styleMode,
            resolution,
            generation_speed: speed,
            remove_bg_method: removeBg === "none" ? "standard" : removeBg,
          };
        case "asset-clone":
          return {
            prompt: cleanPrompt || "Create a cohesive style variant",
            style_mode: styleMode,
            count: 1,
          };
        case "normal-map":
          return { style_mode: styleMode };
        case "seamless-loop":
          return {
            prompt: cleanPrompt,
            mode: "basic",
            direction: "horizontal",
          };
        case "ui-generate":
          return {
            prompt: cleanPrompt || "Game HUD buttons and frames kit",
            resolution,
            aspect_ratio: aspectRatio,
            generation_speed: speed,
            ...(removeBg !== "none" ? { remove_bg_method: removeBg } : {}),
          };
        case "map-tileset":
          return {
            prompt: cleanPrompt || "Seamless grass and stone terrain tileset",
            tile_size: tileSize,
          };
        case "map-texture":
          return {
            prompt: cleanPrompt || "Seamless tileable ground texture",
            tile_size: tileSize,
            self_loop: true,
          };
        case "map-isometric":
          return {
            prompt: cleanPrompt || "Pixel isometric RPG ground tiles",
            generation_speed: speed,
          };
        case "map-hd-isometric":
          return {
            prompt: cleanPrompt || "HD isometric terrain blocks",
            generation_speed: speed,
          };
        case "image-expand":
          return {
            prompt: cleanPrompt || "Seamlessly extend surrounding game scene",
            style_mode: styleMode,
            resolution,
          };
        case "animate-v1":
          return {
            prompt: cleanPrompt || "Smooth idle animation loop",
          };
        case "spine-template":
          return {
            template_id: resolvedTplId || "character_template_2head_celestial_librarian",
            prompt: cleanPrompt || "2D rigged game character",
          };
        case "spine-reskin":
          return {
            prompt: cleanPrompt || "Reskin character outfit",
          };
        case "sfx-generate":
          return { prompt: cleanPrompt || "Crisp retro arcade sound effect" };
        case "music-generate":
          return { prompt: cleanPrompt || "Cozy upbeat loopable game town background music" };
        case "tts-generate":
          return { text: cleanPrompt || "Welcome to Meowa Studio!" };
        case "image-generate":
        default:
          return {
            prompt: cleanPrompt || "Game concept art asset",
            resolution,
            aspect_ratio: aspectRatio,
            generation_speed: speed,
            remove_bg_method: removeBg,
          };
      }
    },
    [
      activeTemplate?.id,
      aspectRatio,
      pixelSize,
      removeBg,
      resolution,
      selectedTemplateId,
      speed,
      styleMode,
      tileSize,
    ],
  );

  // 防抖查询当前配置对应的云端实时积分报价
  useEffect(() => {
    if (!cloudConnected || activeMode === "xiaomei-agent") {
      setCreditQuote(null);
      return;
    }
    let disposed = false;
    const timer = window.setTimeout(() => {
      const sampleParams = buildWorkflowPayload(workflow, "sample");
      void studioApi
        .estimateV2Pricing(workflow, sampleParams)
        .then((res) => {
          if (disposed) return;
          setCreditQuote(
            typeof res.estimatedCredits === "number"
              ? res.estimatedCredits
              : typeof res.minCredits === "number"
                ? res.minCredits
                : null,
          );
        })
        .catch(() => {
          if (!disposed) setCreditQuote(null);
        });
    }, 260);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [activeMode, buildWorkflowPayload, cloudConnected, workflow]);

  const anyV2Running = localRuns.some((r) => r.status === "running");
  useEffect(() => {
    onRunningStateChange?.(anyV2Running || xiaomeiRunning);
  }, [anyV2Running, onRunningStateChange, xiaomeiRunning]);

  // 导入本地图片作为画布参考图（支持空画布直接选本地文件落板并附加引用）
  const importLocalReferenceFiles = useCallback(
    async (files: readonly File[]) => {
      const imgFiles = files.filter((f) => /^image\/(png|webp|gif|jpe?g)$/iu.test(f.type));
      if (imgFiles.length === 0) return;
      setUploadingRef(true);
      setPanelError(null);
      try {
        const addedIds: string[] = [];
        let latestBoard: CanonicalCanvasBoard | undefined;
        for (let i = 0; i < imgFiles.length; i += 1) {
          const file = imgFiles[i]!;
          const base64Data = await readFileAsBase64(file);
          const res = await studioApi.importCanvasDroppedMedia(projectId, boardId, {
            filename: file.name || `ref_${i + 1}.png`,
            mimeType: file.type || "image/png",
            base64Data,
            worldX: 120 + i * 36,
            worldY: 120 + i * 36,
          });
          addedIds.push(res.addedElement.id);
          latestBoard = res.board;
        }
        if (addedIds.length > 0) {
          onBoardAssetsPlaced?.(addedIds, latestBoard);
          setReferenceIds((prev) => [...new Set([...prev, ...addedIds])].slice(0, 6));
          setRefPickerOpen(false);
        }
      } catch (err) {
        setPanelError(err instanceof Error ? err.message : String(err));
      } finally {
        setUploadingRef(false);
      }
    },
    [boardId, onBoardAssetsPlaced, projectId],
  );

  // 执行单次 V2 专业生图/修图任务
  const executeV2Workflow = useCallback(
    async (opts: {
      readonly targetWorkflow: MeowaV2WorkflowKind;
      readonly promptText: string;
      readonly refs: readonly string[];
      readonly worldAnchor?: { readonly x: number; readonly y: number };
    }) => {
      if (!cloudConnected) {
        onRequestCloudSignIn?.();
        return;
      }

      const targetSubMeta = CREATION_MODE_REGISTRY.flatMap((m) => m.subWorkflows).find(
        (s) => s.workflow === opts.targetWorkflow,
      );
      if (targetSubMeta?.needsSourceImage && opts.refs.length === 0) {
        setPanelError(
          isZh
            ? "该功能需要先添加至少一张参考图（点击下方「参考图」方块，或从画布直接拖图进来）。"
            : "This tool requires at least one reference image.",
        );
        return;
      }

      const runId = `v2run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const displayLabel =
        (isZh ? targetSubMeta?.labelZh : targetSubMeta?.labelEn) || opts.targetWorkflow;
      const cleanPrompt = opts.promptText.trim();

      // 若云端模板列表因网络原因为空，无缝回退到免模板工序确保首次提交必成功
      let effectiveWorkflow = opts.targetWorkflow;
      if (
        effectiveWorkflow === "pixel-template" &&
        templatesByKind.pixel !== undefined &&
        templatesByKind.pixel.length === 0
      ) {
        effectiveWorkflow = "pixel-exact-generate";
      } else if (
        effectiveWorkflow === "hd-template" &&
        templatesByKind.hd !== undefined &&
        templatesByKind.hd.length === 0
      ) {
        effectiveWorkflow = "image-generate";
      }

      const initialPos = onCreatePendingPlace({
        id: runId,
        label: displayLabel,
        detail: cleanPrompt.slice(0, 64) || undefined,
        worldAnchor: opts.worldAnchor ?? pendingAnchorRef.current,
      });
      pendingAnchorRef.current = undefined;

      setPanelError(null);
      setLocalRuns((prev) => [
        ...prev,
        {
          id: runId,
          mode: activeMode,
          workflow: effectiveWorkflow,
          prompt: cleanPrompt || displayLabel,
          status: "running",
          outputs: [],
          createdAt: Date.now(),
        },
      ]);

      try {
        const payload = buildWorkflowPayload(effectiveWorkflow, cleanPrompt);
        const latestPos = onGetPendingPlacePos(runId) ?? initialPos;
        const targetSubdir =
          effectiveWorkflow === "sfx-generate" ||
          effectiveWorkflow === "music-generate" ||
          effectiveWorkflow === "tts-generate"
            ? "assets/audio"
            : effectiveWorkflow === "spine-template" || effectiveWorkflow === "spine-reskin"
              ? "assets/spine"
              : "assets/sprites";

        const result = await studioApi.runCanvasBoardV2Workflow(projectId, boardId, {
          workflow: effectiveWorkflow,
          ...(cleanPrompt ? { promptText: cleanPrompt } : {}),
          ...(opts.refs.length > 0 ? { referenceElementIds: opts.refs } : {}),
          payload,
          targetSubdir,
          worldX: latestPos.x,
          worldY: latestPos.y,
        });

        const oldIds = new Set((board?.elements ?? []).map((e) => e.id));
        const newEls = result.board.elements.filter((e) => !oldIds.has(e.id));
        const newIds = newEls.map((e) => e.id);

        setLocalRuns((prev) =>
          prev.map((item) =>
            item.id === runId
              ? {
                  ...item,
                  status: "succeeded",
                  outputs: result.files.map((f, idx) => ({
                    sha256: f.sha256,
                    relativePath: f.workspaceRelativePath,
                    mimeType: f.mimeType,
                    renderingMode: f.renderingMode,
                    elementId: newIds[idx] ?? newIds[0],
                  })),
                }
              : item,
          ),
        );

        onBoardAssetsPlaced?.(newIds, result.board);
        onCreditsMayHaveChanged?.();
        if (newIds[0]) {
          onFocusCanvasElement?.(newIds[0]);
        }
        void loadCloudRecords();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        // 失败原因已直接在当前 localRuns 任务卡片内展示，避免底部 panelError 再次重复渲染同一报错
        setLocalRuns((prev) =>
          prev.map((item) =>
            item.id === runId ? { ...item, status: "failed", error: msg } : item,
          ),
        );
      } finally {
        onRemovePendingPlace(runId);
      }
    },
    [
      activeMode,
      board?.elements,
      boardId,
      buildWorkflowPayload,
      cloudConnected,
      isZh,
      loadCloudRecords,
      onBoardAssetsPlaced,
      onCreatePendingPlace,
      onCreditsMayHaveChanged,
      onFocusCanvasElement,
      onGetPendingPlacePos,
      onRemovePendingPlace,
      onRequestCloudSignIn,
      projectId,
      templatesByKind.hd,
      templatesByKind.pixel,
    ],
  );

  // 响应来自 L0 启动台、L1 左侧领域轨或画布浮动工具条的外部指令
  useEffect(() => {
    if (!externalCommand || externalCommand.nonce === lastCommandNonceRef.current) return;
    lastCommandNonceRef.current = externalCommand.nonce;

    if (externalCommand.worldAnchor) {
      pendingAnchorRef.current = externalCommand.worldAnchor;
    }
    if (externalCommand.referenceElementIds?.length) {
      setReferenceIds((prev) =>
        [...new Set([...prev, ...externalCommand.referenceElementIds!])].slice(0, 6),
      );
    }

    if (externalCommand.kind === "launch-mode") {
      if (externalCommand.mode) onChangeMode(externalCommand.mode);
      if (externalCommand.workflow) setWorkflow(externalCommand.workflow);
      if (externalCommand.openSettings) setSettingsOpen(true);
      if (externalCommand.prompt) setPrompt(externalCommand.prompt);
      return;
    }

    if (externalCommand.kind === "submit-prompt" && externalCommand.prompt) {
      const targetWf = externalCommand.workflow ?? workflow;
      if (activeMode === "xiaomei-agent") {
        onChangeMode("perfect-pixel");
      }
      void executeV2Workflow({
        targetWorkflow: targetWf,
        promptText: externalCommand.prompt,
        refs: externalCommand.referenceElementIds ?? referenceIds,
        worldAnchor: externalCommand.worldAnchor,
      });
      return;
    }

    if (externalCommand.kind === "run-tool" && externalCommand.workflow) {
      const toolWf = externalCommand.workflow;
      onChangeMode("image-edit");
      setWorkflow(toolWf);
      const oneClickTools = new Set<MeowaV2WorkflowKind>([
        "remove-background",
        "pixelate",
        "normal-map",
        "seamless-loop",
        "character-multi-view",
        "image-layer-split",
      ]);
      if (oneClickTools.has(toolWf) && externalCommand.referenceElementIds?.length) {
        void executeV2Workflow({
          targetWorkflow: toolWf,
          promptText: "",
          refs: externalCommand.referenceElementIds,
          worldAnchor: externalCommand.worldAnchor,
        });
      }
    }
  }, [activeMode, executeV2Workflow, externalCommand, onChangeMode, referenceIds, workflow]);

  // 新记录自动滚动到底部
  useEffect(() => {
    const el = scrollRef.current;
    if (el && (localRuns.length > 0 || cloudRecords.length > 0)) {
      el.scrollTop = el.scrollHeight;
    }
  }, [localRuns.length, cloudRecords.length]);

  const resolveBoardImgThumb = (node: CanvasImageNode): string | null => {
    if (node.localCasSha256) return buildLocalCasMediaUrl(node.localCasSha256);
    if (node.workspaceBinding?.relativePath) {
      return buildWorkspaceMediaUrl(projectId, node.workspaceBinding.relativePath);
    }
    if (node.cloudThumbUrl) return buildCloudMediaProxyUrl(node.cloudThumbUrl);
    if (node.cloudMediaUrl) return buildCloudMediaProxyUrl(node.cloudMediaUrl);
    if (node.media.cloudAssetId) return buildCloudMediaProxyUrl(node.media.cloudAssetId);
    return null;
  };

  // 支持从画布直接拖拽图片卡片或从操作系统拖入图片文件作为参考图
  const handleDragOver = (e: React.DragEvent) => {
    const types = Array.from(e.dataTransfer.types);
    if (types.includes(DRAG_CANVAS_IMAGE_MIME) || types.includes("Files")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      if (!dropActive) setDropActive(true);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    setDropActive(false);
    const raw = e.dataTransfer.getData(DRAG_CANVAS_IMAGE_MIME);
    if (raw) {
      e.preventDefault();
      try {
        const parsed = JSON.parse(raw) as { elementId?: string };
        if (parsed.elementId) {
          setReferenceIds((prev) => [...new Set([...prev, parsed.elementId!])].slice(0, 6));
        }
      } catch {
        // 忽略非法拖拽载荷
      }
      return;
    }
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length > 0) {
      e.preventDefault();
      void importLocalReferenceFiles(files);
    }
  };

  // 左侧拖拽调宽手柄（320px ~ 520px）
  const handleResizePointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = panelWidth;
    const onMove = (ev: PointerEvent) => {
      const nextW = Math.min(520, Math.max(320, startW + (startX - ev.clientX)));
      setPanelWidth(nextW);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const needsPrompt = !activeSubWorkflowMeta?.needsSourceImage || workflow === "image-edit";
  const canSend =
    cloudConnected &&
    !anyV2Running &&
    (needsPrompt ? Boolean(prompt.trim()) : referenceIds.length > 0);

  const handleComposerSend = () => {
    if (!cloudConnected) {
      onRequestCloudSignIn?.();
      return;
    }
    const clean = prompt.trim();
    if (needsPrompt && !clean) return;
    void executeV2Workflow({
      targetWorkflow: workflow,
      promptText: clean,
      refs: referenceIds,
    });
    setPrompt("");
  };

  // 判断当前工序是否应在输入框顶部展示 64×64 官方模板/音频缩略图块（1:1 对齐网页版 InputArea TemplateImagePreview）
  const showTemplateTile =
    (workflow === "pixel-template" ||
      workflow === "hd-template" ||
      workflow === "spine-template") &&
    Boolean(activeTemplate);
  const showAudioCoverTile = activeMode === "sound-effect";
  const supportsRefImages = activeMode !== "sound-effect";

  const placeholderText =
    activeMode === "sound-effect"
      ? workflow === "tts-generate"
        ? isZh
          ? "输入要合成的角色台词文本..."
          : "Enter character dialogue line..."
        : isZh
          ? "描述想要的音效或背景音乐氛围..."
          : "Describe the sound effect or BGM mood..."
      : activeSubWorkflowMeta?.needsSourceImage
        ? isZh
          ? "描述修改要求（无参去背/像素化/法线可留空直接发送）..."
          : "Describe edits (optional for auto cutout/pixelate)..."
        : isZh
          ? "今天想创造些什么？"
          : "What would you like to create today?";

  return (
    <aside
      data-canvas-theme={canvasTheme}
      onDragOver={handleDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropActive(false);
      }}
      onDrop={handleDrop}
      style={{
        width: `${panelWidth}px`,
        backgroundColor: "var(--qh-panel-bg)",
        borderColor: dropActive ? "var(--qh-text)" : "var(--qh-line)",
        color: "var(--qh-text)",
      }}
      className="relative flex h-full shrink-0 flex-col border-l select-none"
    >
      {/* 隐藏的本地参考图文件选择器 */}
      <input
        ref={localRefFileInputRef}
        type="file"
        multiple
        accept="image/png,image/webp,image/gif,image/jpeg"
        className="hidden"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (picked.length > 0) void importLocalReferenceFiles(picked);
        }}
      />

      {/* 左侧调宽拖拽热区 */}
      <div
        role="separator"
        aria-orientation="vertical"
        onPointerDown={handleResizePointerDown}
        className="absolute top-0 bottom-0 -left-1 z-20 w-2 cursor-col-resize hover:bg-white/10"
      />

      {/* 顶栏（1:1 对齐网页版 RightChatPanel 顶栏：左侧粗体模式标题，右侧 + / ⌄ / 🖼 / → 极简图标组） */}
      <header
        className="flex h-[52px] shrink-0 items-center justify-between gap-3 border-b px-5"
        style={{ borderColor: "var(--qh-line)" }}
      >
        <div ref={modePickerRef} className="relative min-w-0 flex-1">
          <button
            type="button"
            onClick={() => setModeMenuOpen((v) => !v)}
            className="inline-flex max-w-full items-center gap-1.5 text-left text-[15px] font-bold tracking-tight transition-opacity hover:opacity-80"
            style={{ color: "var(--qh-text)" }}
          >
            <span className="truncate">{isZh ? modeMeta.labelZh : modeMeta.labelEn}</span>
          </button>

          {modeMenuOpen ? (
            <div
              role="listbox"
              style={{
                backgroundColor: "var(--qh-surface)",
                borderColor: "var(--qh-line-strong)",
                color: "var(--qh-text)",
                boxShadow: "var(--qh-elevation-popover)",
              }}
              className="absolute top-9 left-0 z-50 max-h-[420px] w-[268px] overflow-y-auto rounded-[16px] border p-1.5 text-xs"
            >
              {CREATION_MODE_REGISTRY.map((item) => {
                const isSel = item.id === activeMode;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isSel}
                    onClick={() => {
                      onChangeMode(item.id);
                      setModeMenuOpen(false);
                    }}
                    className="flex w-full items-start gap-2.5 rounded-[11px] px-2.5 py-2 text-left transition-colors hover:bg-[var(--qh-raised)]"
                    style={{
                      backgroundColor: isSel ? "var(--qh-control)" : undefined,
                    }}
                  >
                    <span className="mt-0.5 shrink-0" style={{ color: "var(--qh-text)" }}>
                      <CreationModeDomainIcon mode={item.id} size={15} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1 font-semibold">
                        <span>{isZh ? item.labelZh : item.labelEn}</span>
                        {isSel ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
                      </div>
                      <div
                        className="mt-0.5 line-clamp-1 text-[11px]"
                        style={{ color: "var(--qh-muted)" }}
                      >
                        {isZh ? item.descZh : item.descEn}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {activeMode !== "xiaomei-agent" ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setLocalRuns([]);
                  setPrompt("");
                  setPanelError(null);
                }}
                title={isZh ? "新建对话草稿" : "New Session"}
                className="inline-grid h-7 w-7 place-items-center rounded-[8px] transition-colors hover:bg-[var(--qh-raised)] hover:text-[var(--qh-text)]"
                style={{ color: "var(--qh-muted)" }}
              >
                <Plus className="h-4 w-4" strokeWidth={1.7} />
              </button>
              <button
                type="button"
                onClick={() => setModeMenuOpen((v) => !v)}
                title={isZh ? "切换创作模式" : "Switch Mode"}
                className="inline-grid h-7 w-7 place-items-center rounded-[8px] transition-colors hover:bg-[var(--qh-raised)] hover:text-[var(--qh-text)]"
                style={{
                  backgroundColor: modeMenuOpen ? "var(--qh-raised)" : undefined,
                  color: modeMenuOpen ? "var(--qh-text)" : "var(--qh-muted)",
                }}
              >
                <ChevronDown className="h-4 w-4" strokeWidth={1.7} />
              </button>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                title={isZh ? "官方模板画廊与参数设置" : "Templates & Settings"}
                className="inline-grid h-7 w-7 place-items-center rounded-[8px] transition-colors hover:bg-[var(--qh-raised)] hover:text-[var(--qh-text)]"
                style={{
                  backgroundColor: settingsOpen ? "var(--qh-raised)" : undefined,
                  color: settingsOpen ? "var(--qh-text)" : "var(--qh-muted)",
                }}
              >
                <Images className="h-3.5 w-3.5" strokeWidth={1.7} />
              </button>
              {cloudConnected && boardId === "main" ? (
                <button
                  type="button"
                  disabled={loadingCloudRecords}
                  onClick={() => void loadCloudRecords()}
                  title={isZh ? "同步云端画布记录" : "Refresh History"}
                  className="inline-grid h-7 w-7 place-items-center rounded-[8px] transition-colors hover:bg-[var(--qh-raised)] hover:text-[var(--qh-text)] disabled:opacity-40"
                  style={{ color: "var(--qh-muted)" }}
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${loadingCloudRecords ? "animate-spin" : ""}`}
                    strokeWidth={1.7}
                  />
                </button>
              ) : null}
            </>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            title={isZh ? "收起创作面板" : "Hide Panel"}
            aria-label={isZh ? "收起创作面板" : "Hide Panel"}
            className="inline-grid h-7 w-7 place-items-center rounded-[8px] transition-colors hover:bg-[var(--qh-raised)] hover:text-[var(--qh-text)]"
            style={{ color: "var(--qh-muted)" }}
          >
            <HideChatPanelIcon />
          </button>
        </div>
      </header>

      {/* 分支 A：小美自主 Agent 模式 */}
      {activeMode === "xiaomei-agent" ? (
        <CanvasXiaomeiDrawer
          embedded
          projectId={projectId}
          boardId={boardId}
          board={board}
          cloudConnected={cloudConnected}
          pendingReferenceIds={referenceIds}
          onConsumePendingReferenceIds={() => undefined}
          onRequestCloudSignIn={onRequestCloudSignIn}
          onBoardAssetsPlaced={(ids) => onBoardAssetsPlaced?.(ids)}
          onFocusCanvasElement={onFocusCanvasElement}
          onRunningStateChange={setXiaomeiRunning}
          onFallbackToV2Mode={() => onChangeMode("perfect-pixel")}
          onClose={onClose}
        />
      ) : (
        <>
          {/* 未登录云账号轻量提示条（Quiet Horizon 单色高对比按钮） */}
          {!cloudConnected ? (
            <div
              className="flex items-center justify-between gap-2 border-b px-4 py-2.5 text-xs"
              style={{
                backgroundColor: "var(--qh-surface)",
                borderColor: "var(--qh-line)",
              }}
            >
              <span style={{ color: "var(--qh-muted)" }}>
                {isZh ? "登录云账号即可生成美术与音效" : "Sign in to Meowa Cloud to generate"}
              </span>
              <button
                type="button"
                onClick={onRequestCloudSignIn}
                className="shrink-0 rounded-full px-3 py-1 text-[11px] font-semibold"
                style={{
                  backgroundColor: "var(--qh-primary-bg)",
                  color: "var(--qh-primary-fg)",
                }}
              >
                {isZh ? "登录" : "Sign In"}
              </button>
            </div>
          ) : null}

          {/* 中部对话与生成时间线（空白态 1:1 对齐网页版「创意 AGENT + 大标题 + 描述」） */}
          <div
            ref={scrollRef}
            className="flex-1 space-y-3.5 overflow-y-auto px-5 py-5 text-xs select-text"
          >
            {cloudRecords.length === 0 && localRuns.length === 0 ? (
              <div className="flex h-full min-h-[240px] flex-col items-center justify-center px-3 text-center">
                <div
                  className="mb-2.5 font-mono text-[10.5px] font-medium tracking-[0.14em] uppercase"
                  style={{ color: "var(--qh-subtle)" }}
                >
                  {isZh ? "创意 AGENT" : "CREATIVE AGENT"}
                </div>
                <h3
                  className="text-[20px] font-bold tracking-tight"
                  style={{ color: "var(--qh-text)" }}
                >
                  {isZh ? modeMeta.labelZh : modeMeta.labelEn}
                </h3>
                <p
                  className="mt-2 max-w-[272px] text-[12.5px] leading-relaxed"
                  style={{ color: "var(--qh-muted)" }}
                >
                  {isZh ? modeMeta.descZh : modeMeta.descEn}
                </p>

                {/* 低调单色灵感示例（点击填入输入框） */}
                {(isZh ? modeMeta.startersZh : modeMeta.startersEn).length > 0 ? (
                  <div className="mt-6 w-full space-y-1.5 text-left">
                    {(isZh ? modeMeta.startersZh : modeMeta.startersEn).map((starter) => (
                      <button
                        key={starter}
                        type="button"
                        onClick={() => setPrompt(starter)}
                        className="block w-full rounded-[12px] border px-3 py-2 text-left text-[11.5px] leading-snug transition-colors hover:border-[var(--qh-line-strong)] hover:bg-[var(--qh-raised)]"
                        style={{
                          backgroundColor: "var(--qh-surface)",
                          borderColor: "var(--qh-line)",
                          color: "var(--qh-muted)",
                        }}
                      >
                        {starter}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : (
              <>
                {/* 云端互通历史记录 */}
                {cloudRecords.map((msg) => {
                  const textParts = msg.parts.filter((p) => p.type === "text" && p.text);
                  const mediaParts = msg.parts.filter(
                    (p) => p.type === "image" || p.type === "audio" || p.type === "video",
                  );
                  if (textParts.length === 0 && mediaParts.length === 0) return null;
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col gap-1.5 ${
                        msg.role === "user" ? "items-end" : "items-start"
                      }`}
                    >
                      {textParts.length > 0 ? (
                        <div
                          className="max-w-[90%] rounded-[18px] border px-3.5 py-2 whitespace-pre-wrap leading-relaxed"
                          style={
                            msg.role === "user"
                              ? {
                                  backgroundColor: "var(--qh-raised)",
                                  borderColor: "transparent",
                                  color: "var(--qh-text)",
                                }
                              : {
                                  backgroundColor: "var(--qh-surface)",
                                  borderColor: "var(--qh-line)",
                                  color: "var(--qh-text)",
                                }
                          }
                        >
                          {textParts.map((p) => p.text).join("\n")}
                        </div>
                      ) : null}

                      {mediaParts.length > 0 ? (
                        <div className="grid w-full grid-cols-3 gap-1.5">
                          {mediaParts.map((part, idx) => {
                            const src = part.localCasSha256
                              ? buildLocalCasMediaUrl(part.localCasSha256)
                              : part.thumbUrl
                                ? buildCloudMediaProxyUrl(part.thumbUrl)
                                : part.mediaUrl
                                  ? buildCloudMediaProxyUrl(part.mediaUrl)
                                  : null;
                            const matchedEl = board?.elements.find(
                              (e) =>
                                (part.localCasSha256 &&
                                  e.localCasSha256 === part.localCasSha256) ||
                                (part.assetId &&
                                  e.type === "image" &&
                                  e.media.cloudAssetId === part.assetId),
                            );
                            return (
                              <div
                                key={`${msg.id}_${idx}`}
                                className="overflow-hidden rounded-[12px] border"
                                style={{
                                  backgroundColor: "var(--qh-media-backdrop)",
                                  borderColor: "var(--qh-line)",
                                }}
                              >
                                {src && part.type === "image" ? (
                                  <img
                                    src={src}
                                    alt=""
                                    className="aspect-square w-full object-contain p-1"
                                    style={{
                                      imageRendering:
                                        part.renderingMode === "pixelated"
                                          ? "pixelated"
                                          : "auto",
                                    }}
                                  />
                                ) : (
                                  <div className="grid aspect-square place-items-center opacity-70">
                                    <Volume2 className="h-5 w-5" />
                                  </div>
                                )}
                                {matchedEl && onFocusCanvasElement ? (
                                  <button
                                    type="button"
                                    onClick={() => onFocusCanvasElement(matchedEl.id)}
                                    className="flex w-full items-center justify-center gap-1 border-t py-1 text-[10px] transition-colors hover:bg-[var(--qh-raised)]"
                                    style={{
                                      borderColor: "var(--qh-line)",
                                      color: "var(--qh-muted)",
                                    }}
                                  >
                                    <Crosshair className="h-2.5 w-2.5" />
                                    <span>{isZh ? "定位" : "Locate"}</span>
                                  </button>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  );
                })}

                {/* 本次会话实时 V2 任务卡片 */}
                {localRuns.map((run) => (
                  <div
                    key={run.id}
                    className="space-y-2 rounded-[16px] border p-3"
                    style={{
                      backgroundColor: "var(--qh-surface)",
                      borderColor:
                        run.status === "failed"
                          ? "var(--qh-danger-text)"
                          : run.status === "running"
                            ? "var(--qh-line-strong)"
                            : "var(--qh-line)",
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-[11.5px] font-semibold">
                          {run.status === "running" ? (
                            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                          ) : (
                            <Sparkles
                              className="h-3.5 w-3.5 shrink-0"
                              style={{
                                color:
                                  run.status === "failed"
                                    ? "var(--qh-danger-text)"
                                    : "var(--qh-text)",
                              }}
                            />
                          )}
                          <span className="truncate">{run.prompt}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPrompt(run.prompt)}
                        title={isZh ? "复用此提示词" : "Reuse Prompt"}
                        className="shrink-0 rounded p-1 opacity-65 hover:bg-[var(--qh-raised)] hover:opacity-100"
                      >
                        <RotateCcw className="h-3 w-3" />
                      </button>
                    </div>

                    {run.status === "failed" && run.error ? (
                      <div className="text-[11px]" style={{ color: "var(--qh-danger-text)" }}>
                        {run.error}
                      </div>
                    ) : null}

                    {run.outputs.length > 0 ? (
                      <div className="grid grid-cols-3 gap-1.5">
                        {run.outputs.map((out, idx) => {
                          const src = out.sha256
                            ? buildLocalCasMediaUrl(out.sha256)
                            : buildWorkspaceMediaUrl(projectId, out.relativePath);
                          const isImg = out.mimeType.startsWith("image/");
                          return (
                            <div
                              key={`${run.id}_${idx}`}
                              className="overflow-hidden rounded-[12px] border"
                              style={{
                                backgroundColor: "var(--qh-media-backdrop)",
                                borderColor: "var(--qh-line)",
                              }}
                            >
                              {isImg ? (
                                <img
                                  src={src}
                                  alt=""
                                  className="aspect-square w-full object-contain p-1"
                                  style={{
                                    imageRendering:
                                      out.renderingMode === "pixelated" ? "pixelated" : "auto",
                                  }}
                                />
                              ) : (
                                <div className="grid aspect-square place-items-center">
                                  <Volume2 className="h-5 w-5" />
                                </div>
                              )}
                              {out.elementId && onFocusCanvasElement ? (
                                <button
                                  type="button"
                                  onClick={() => onFocusCanvasElement(out.elementId!)}
                                  className="flex w-full items-center justify-center gap-1 border-t py-1 text-[10px] transition-colors hover:bg-[var(--qh-raised)]"
                                  style={{
                                    borderColor: "var(--qh-line)",
                                    color: "var(--qh-muted)",
                                  }}
                                >
                                  <Crosshair className="h-2.5 w-2.5" />
                                  <span>{isZh ? "画布定位" : "Locate"}</span>
                                </button>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                ))}
              </>
            )}

            {panelError ? (
              <div
                className="rounded-[14px] border px-3 py-2 text-[11.5px]"
                style={{
                  borderColor: "var(--qh-danger-text)",
                  color: "var(--qh-danger-text)",
                  backgroundColor: "var(--qh-danger-bg)",
                }}
              >
                {panelError}
              </div>
            ) : null}
          </div>

          {/* 底部一体式 .workspace-composer 圆角输入卡（1:1 对齐网页版 InputArea） */}
          <div className="shrink-0 p-2.5">
            {dropActive ? (
              <div
                className="mb-2 rounded-[14px] border border-dashed py-2 text-center text-[11.5px] font-medium"
                style={{
                  borderColor: "var(--qh-text)",
                  backgroundColor: "var(--qh-raised)",
                  color: "var(--qh-text)",
                }}
              >
                {isZh ? "松手即可添加为参考图" : "Drop to attach reference image"}
              </div>
            ) : null}

            <div
              ref={refPickerWrapRef}
              className="relative rounded-[18px] border p-3.5 transition-colors"
              style={{
                backgroundColor: "var(--qh-input)",
                borderColor: "var(--qh-line)",
              }}
            >
              {/* 参考图弹出选择器（支持一键上传本地参考图 + 勾选当前画布图片） */}
              {refPickerOpen ? (
                <div
                  style={{
                    backgroundColor: "var(--qh-surface)",
                    borderColor: "var(--qh-line-strong)",
                    color: "var(--qh-text)",
                    boxShadow: "var(--qh-elevation-popover)",
                  }}
                  className="absolute right-2 bottom-[calc(100%+8px)] left-2 z-40 rounded-[16px] border p-3"
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-[11.5px] font-semibold">
                      {isZh ? "添加参考图" : "Attach Reference Image"}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={uploadingRef}
                        onClick={() => localRefFileInputRef.current?.click()}
                        className="inline-flex items-center gap-1 rounded-[8px] border px-2 py-1 text-[11px] font-medium transition-colors hover:bg-[var(--qh-control)] disabled:opacity-45"
                        style={{
                          backgroundColor: "var(--qh-raised)",
                          borderColor: "var(--qh-line-strong)",
                          color: "var(--qh-text)",
                        }}
                      >
                        {uploadingRef ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Upload className="h-3 w-3" />
                        )}
                        <span>{isZh ? "本地图片" : "Upload"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRefPickerOpen(false)}
                        className="inline-grid h-6 w-6 place-items-center rounded-[7px] hover:bg-[var(--qh-raised)]"
                        style={{ color: "var(--qh-muted)" }}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {boardImages.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => localRefFileInputRef.current?.click()}
                      className="flex w-full flex-col items-center justify-center gap-1.5 rounded-[12px] border border-dashed py-5 text-[11.5px] transition-colors hover:bg-[var(--qh-raised)]"
                      style={{
                        borderColor: "var(--qh-line-strong)",
                        color: "var(--qh-muted)",
                      }}
                    >
                      <Upload className="h-4 w-4" />
                      <span>
                        {isZh
                          ? "画布暂无图片，点击从本地选择图片作为参考"
                          : "No canvas images yet — click to upload a reference"}
                      </span>
                    </button>
                  ) : (
                    <div className="grid max-h-40 grid-cols-4 gap-1.5 overflow-y-auto pr-0.5">
                      {boardImages.map((node) => {
                        const picked = referenceIds.includes(node.id);
                        const thumb = resolveBoardImgThumb(node);
                        return (
                          <button
                            key={node.id}
                            type="button"
                            onClick={() =>
                              setReferenceIds((prev) =>
                                prev.includes(node.id)
                                  ? prev.filter((x) => x !== node.id)
                                  : [...prev, node.id].slice(0, 6),
                              )
                            }
                            title={node.title ?? node.id}
                            className="relative flex aspect-square items-center justify-center overflow-hidden rounded-[10px] border transition-colors"
                            style={{
                              borderColor: picked ? "var(--qh-text)" : "var(--qh-line)",
                              backgroundColor: "var(--qh-media-backdrop)",
                            }}
                          >
                            {thumb ? (
                              <img
                                src={thumb}
                                alt=""
                                className="h-full w-full object-contain p-1"
                                style={{
                                  imageRendering:
                                    node.presentation.sampling === "nearest"
                                      ? "pixelated"
                                      : "auto",
                                }}
                              />
                            ) : (
                              <span className="truncate px-1 text-[9.5px]">
                                {node.title ?? node.id}
                              </span>
                            )}
                            {picked ? (
                              <span
                                className="absolute top-1 right-1 inline-grid h-4 w-4 place-items-center rounded-full"
                                style={{
                                  backgroundColor: "var(--qh-primary-bg)",
                                  color: "var(--qh-primary-fg)",
                                }}
                              >
                                <Check className="h-2.5 w-2.5" strokeWidth={2.5} />
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : null}

              {/* 顶部 64×64 媒体磁贴行（官方模板真实缩略图块 + 已附加参考图块 + 64×64 参考图添加块） */}
              {(showTemplateTile ||
                showAudioCoverTile ||
                referenceIds.length > 0 ||
                supportsRefImages) && (
                <div className="mb-2.5 flex items-center gap-2 overflow-x-auto pt-0.5 pb-0.5">
                  {/* 1. 当前选中的官方创作模板 64×64 视觉缩略图块（点击打开模板画廊） */}
                  {showTemplateTile && activeTemplate ? (
                    <button
                      type="button"
                      onClick={() => setSettingsOpen(true)}
                      title={
                        isZh
                          ? `当前模板：${activeTemplate.name}（点击切换）`
                          : `Template: ${activeTemplate.name} (click to switch)`
                      }
                      className="group relative h-16 w-16 shrink-0 overflow-hidden rounded-[14px] border text-left transition-transform hover:scale-[1.02]"
                      style={{
                        borderColor: "var(--qh-line-strong)",
                        backgroundColor: "var(--qh-media-backdrop)",
                      }}
                    >
                      <TemplatePreviewVisual
                        previewUrl={activeTemplate.previewUrl}
                        alt={activeTemplate.name}
                        renderingMode={activeTemplate.renderingMode ?? "pixelated"}
                        fallbackKind={modeMeta.templateCatalogKind ?? "pixel"}
                        className="h-full w-full object-contain p-1.5"
                      />
                      <div className="pointer-events-none absolute inset-x-1 bottom-1 truncate rounded-[8px] bg-black/72 px-1.5 py-0.5 text-center text-[9.5px] font-medium text-amber-50">
                        {activeTemplate.name}
                      </div>
                    </button>
                  ) : showAudioCoverTile ? (
                    <button
                      type="button"
                      onClick={() => setSettingsOpen(true)}
                      title={isZh ? "点击切换音效/音乐参数" : "Audio settings"}
                      className="group relative h-16 w-16 shrink-0 overflow-hidden rounded-[14px] border"
                      style={{
                        borderColor: "var(--qh-line-strong)",
                        backgroundColor: "var(--qh-media-backdrop)",
                        color: "var(--qh-text)",
                      }}
                    >
                      <TemplatePreviewVisual
                        alt={activeModeBadgeLabel}
                        fallbackKind="audio"
                      />
                      <div className="pointer-events-none absolute inset-x-1 bottom-1 truncate rounded-[8px] bg-black/72 px-1.5 py-0.5 text-center text-[9.5px] font-medium text-amber-50">
                        {activeModeBadgeLabel}
                      </div>
                    </button>
                  ) : null}

                  {/* 2. 已附加的 64×64 参考图缩略图块 */}
                  {referenceIds.map((id) => {
                    const node = boardImages.find((n) => n.id === id);
                    const thumb = node ? resolveBoardImgThumb(node) : null;
                    return (
                      <div
                        key={id}
                        className="group relative h-16 w-16 shrink-0 overflow-hidden rounded-[14px] border"
                        style={{
                          borderColor: "var(--qh-line-strong)",
                          backgroundColor: "var(--qh-media-backdrop)",
                        }}
                        title={node?.title ?? id}
                      >
                        {thumb ? (
                          <img
                            src={thumb}
                            alt=""
                            className="h-full w-full object-contain p-1"
                            style={{
                              imageRendering:
                                node?.presentation.sampling === "nearest"
                                  ? "pixelated"
                                  : "auto",
                            }}
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center px-1 text-center text-[9.5px]">
                            {node?.title ?? id}
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setReferenceIds((prev) => prev.filter((x) => x !== id))
                          }
                          aria-label={isZh ? "移除参考图" : "Remove reference"}
                          className="absolute top-1 right-1 inline-grid h-4 w-4 place-items-center rounded-full bg-black/70 text-white transition-opacity hover:bg-black"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    );
                  })}

                  {/* 3. 网页版同款 64×64「参考图」方形添加块（ReferenceImageAddButton） */}
                  {supportsRefImages && referenceIds.length < 6 ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (boardImages.length === 0) {
                          localRefFileInputRef.current?.click();
                        } else {
                          setRefPickerOpen((v) => !v);
                        }
                      }}
                      title={
                        isZh
                          ? "点击选择画布图片或上传本地参考图（也支持直接拖图进来）"
                          : "Attach canvas or local reference image"
                      }
                      className="inline-flex h-16 w-16 shrink-0 flex-col items-center justify-center gap-1 rounded-[14px] text-[11px] font-medium transition-colors hover:bg-[var(--qh-control)] hover:text-[var(--qh-text)]"
                      style={{
                        backgroundColor: "var(--qh-raised)",
                        color: "var(--qh-muted)",
                      }}
                    >
                      {uploadingRef ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ImagePlus className="h-[18px] w-[18px]" strokeWidth={1.7} />
                      )}
                      <span>{isZh ? "参考图" : "Ref"}</span>
                    </button>
                  ) : null}
                </div>
              )}

              {/* 中部无框输入框 */}
              <textarea
                rows={2}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    handleComposerSend();
                  }
                }}
                placeholder={placeholderText}
                className="min-h-[44px] w-full resize-none bg-transparent px-0.5 py-1 text-[13px] leading-relaxed outline-none select-text"
                style={{ color: "var(--qh-text)" }}
              />

              {/* 底部工具条：左侧「领域图标 + 模式/模板胶囊 ⌄」+「全部功能」，右侧高对比单色「⚡ 积分」发送胶囊 */}
              <div className="mt-2 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSettingsOpen(true)}
                    title={isZh ? "切换创作模式、模板与参数" : "Mode, templates & settings"}
                    className="inline-flex h-8 max-w-[210px] items-center gap-1.5 rounded-[10px] border px-2.5 text-[12px] font-medium transition-colors hover:border-[var(--qh-text)] hover:bg-[var(--qh-control)]"
                    style={{
                      backgroundColor: "var(--qh-raised)",
                      borderColor: "var(--qh-line-strong)",
                      color: "var(--qh-text)",
                    }}
                  >
                    <span className="shrink-0">
                      <CreationModeDomainIcon mode={activeMode} size={14} />
                    </span>
                    <span className="truncate">{activeModeBadgeLabel}</span>
                    <ChevronDown
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: "var(--qh-muted)" }}
                    />
                  </button>

                  {onOpenAllFeatures ? (
                    <button
                      type="button"
                      onClick={onOpenAllFeatures}
                      title={isZh ? "浏览全部画布创作功能 (Ctrl+K)" : "All Features (Ctrl+K)"}
                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[10px] px-2 text-[11.5px] font-medium transition-colors hover:bg-[var(--qh-raised)] hover:text-[var(--qh-text)]"
                      style={{ color: "var(--qh-muted)" }}
                    >
                      <Sparkles className="h-3.5 w-3.5" strokeWidth={1.8} />
                      <span>{isZh ? "全部功能" : "Features"}</span>
                    </button>
                  ) : null}
                </div>

                <button
                  type="button"
                  disabled={!canSend && cloudConnected}
                  onClick={handleComposerSend}
                  aria-label={isZh ? "发送生成请求" : "Generate"}
                  className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-full px-3 text-[12px] font-semibold tabular-nums transition-all disabled:cursor-not-allowed"
                  style={
                    canSend
                      ? {
                          backgroundColor: "var(--qh-primary-bg)",
                          color: "var(--qh-primary-fg)",
                        }
                      : {
                          backgroundColor: "var(--qh-control)",
                          color: "var(--qh-subtle)",
                        }
                  }
                >
                  {anyV2Running ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : creditQuote !== null ? (
                    <>
                      <Zap className="h-3 w-3" fill="currentColor" />
                      <span>{creditQuote}</span>
                    </>
                  ) : (
                    <ArrowUp className="h-3.5 w-3.5" strokeWidth={2.2} />
                  )}
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Quiet Horizon 可视化官方模板画廊与模式参数弹窗 */}
      <CanvasModeSettingsModal
        open={settingsOpen}
        locale={locale}
        canvasTheme={canvasTheme}
        modes={CREATION_MODE_REGISTRY}
        activeMode={activeMode}
        onChangeMode={onChangeMode}
        workflow={workflow}
        onChangeWorkflow={setWorkflow}
        templates={activeTemplates}
        templatesLoading={templatesLoading}
        selectedTemplateId={selectedTemplateId}
        onSelectTemplate={setSelectedTemplateId}
        pixelSize={pixelSize}
        onChangePixelSize={setPixelSize}
        tileSize={tileSize}
        onChangeTileSize={setTileSize}
        styleMode={styleMode}
        onChangeStyleMode={setStyleMode}
        resolution={resolution}
        onChangeResolution={setResolution}
        aspectRatio={aspectRatio}
        onChangeAspectRatio={setAspectRatio}
        removeBg={removeBg}
        onChangeRemoveBg={setRemoveBg}
        speed={speed}
        onChangeSpeed={setSpeed}
        onClose={() => setSettingsOpen(false)}
      />
    </aside>
  );
}
