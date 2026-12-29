// 无限画布 Quiet Horizon 8 槽位左侧领域功能目录与 L0 空白启动台快捷动作契约
// 1:1 对齐 nano-banana-webapp/utils/canvasFeatureCatalog.ts，并将桌面专属研发节点统一收拢进「更多」与「全部功能」

export type CanvasCreationModeId =
  | "perfect-pixel"
  | "hd-character"
  | "animate"
  | "ui-agent"
  | "map-editor"
  | "sound-effect"
  | "spine"
  | "general"
  | "image-edit"
  | "xiaomei-agent";

export type CanvasRailSlotId =
  | "character"
  | "animation"
  | "edit"
  | "ui"
  | "map"
  | "audio"
  | "more"
  | "upload";

export type CanvasFeatureIconKey =
  | "character"
  | "animation"
  | "edit"
  | "ui"
  | "map"
  | "audio"
  | "more"
  | "upload"
  | "pixel-grid"
  | "sparkles"
  | "ruler"
  | "package"
  | "compass"
  | "wand"
  | "layers"
  | "film"
  | "bone"
  | "scissors"
  | "eraser"
  | "flame"
  | "headphones"
  | "volume"
  | "music"
  | "mic"
  | "tileset"
  | "texture"
  | "hexagon"
  | "expand"
  | "pen-tool"
  | "normal-map"
  | "repeat"
  | "document"
  | "table"
  | "cloud-import";

export type LocalFxWorkshopTab = "remove-bg" | "pixelate" | "vfx" | "normal-map" | "split";

/** 左侧领域轨右侧独立预览卡的离线矢量舞台类型（跨深色/浅色/护眼主题零外链清晰渲染） */
export type CanvasFeaturePreviewKind =
  | "pixel-sprite"
  | "hd-portrait"
  | "motion-frames"
  | "before-after"
  | "ui-layout"
  | "tilemap"
  | "audio-wave"
  | "node-flow";

/** 左侧领域轨、L0 启动台、全部功能弹层与浮动工具条统一触发的确定性动作联合类型 */
export type CanvasFeatureAction =
  | {
      readonly kind: "open-creation-mode";
      readonly mode: CanvasCreationModeId;
      /** 预选对应的 V2 子工序（如 pixel-template / pixel-asset-pack / map-tileset / sfx-generate） */
      readonly workflow?: string;
      readonly openSettings?: boolean;
      readonly prefillPromptZh?: string;
      readonly prefillPromptEn?: string;
    }
  | {
      readonly kind: "run-image-tool";
      readonly tool:
        | "image-edit"
        | "remove-background"
        | "image-layer-split"
        | "character-multi-view"
        | "asset-clone"
        | "pixelate"
        | "normal-map"
        | "seamless-loop"
        | "image-expand";
    }
  | {
      readonly kind: "open-local-workshop";
      readonly workshop: "pixel" | "anim" | "local-fx" | "spine" | "audio" | "ui" | "map";
      /** 指定 local-fx 工坊默认打开的功能页签（如免费特效库直达 vfx，免费去背景直达 remove-bg） */
      readonly initialTab?: LocalFxWorkshopTab;
    }
  | {
      readonly kind: "create-local-node";
      readonly nodeKind: "document" | "table" | "pixel" | "anim";
    }
  | {
      readonly kind: "trigger-upload";
    }
  | {
      readonly kind: "open-cloud-import";
    };

export interface CanvasRailSubItem {
  readonly id: string;
  readonly labelZh: string;
  readonly labelEn: string;
  readonly descZh: string;
  readonly descEn: string;
  readonly icon: CanvasFeatureIconKey;
  readonly badgeZh?: string;
  readonly badgeEn?: string;
  readonly previewKind?: CanvasFeaturePreviewKind;
  readonly action: CanvasFeatureAction;
}

export interface CanvasRailMenuItem {
  readonly id: string;
  readonly labelZh: string;
  readonly labelEn: string;
  readonly descZh: string;
  readonly descEn: string;
  readonly icon: CanvasFeatureIconKey;
  readonly badgeZh?: string;
  readonly badgeEn?: string;
  readonly previewKind?: CanvasFeaturePreviewKind;
  readonly action?: CanvasFeatureAction;
  /** 可选 L3 级联子菜单 */
  readonly children?: readonly CanvasRailSubItem[];
}

export interface CanvasRailMenuGroup {
  readonly id: string;
  readonly titleZh: string;
  readonly titleEn: string;
  readonly items: readonly CanvasRailMenuItem[];
}

export interface CanvasRailSlot {
  readonly id: CanvasRailSlotId;
  readonly kind: "flyout" | "direct";
  readonly labelZh: string;
  readonly labelEn: string;
  readonly icon: CanvasFeatureIconKey;
  readonly separatorBefore?: boolean;
  readonly neverCollapse?: boolean;
  readonly matchedModes?: readonly CanvasCreationModeId[];
  readonly directAction?: CanvasFeatureAction;
  readonly groups?: readonly CanvasRailMenuGroup[];
}

export interface CanvasLaunchpadQuickPill {
  readonly id: string;
  readonly row: 1 | 2;
  readonly labelZh: string;
  readonly labelEn: string;
  readonly icon: CanvasFeatureIconKey;
  readonly action: CanvasFeatureAction;
}

/** L0 空白画布启动台 9 大高频快捷领域胶囊（1:1 对齐线上截图 6+3 两行排布与真实落点） */
export const CANVAS_LAUNCHPAD_QUICK_PILLS: readonly CanvasLaunchpadQuickPill[] = [
  // Row 1 (6)
  {
    id: "qh-pill-character",
    row: 1,
    labelZh: "像素角色",
    labelEn: "Pixel Character",
    icon: "character",
    action: {
      kind: "open-creation-mode",
      mode: "perfect-pixel",
      workflow: "pixel-template",
      openSettings: true,
    },
  },
  {
    id: "qh-pill-hd-character",
    row: 1,
    labelZh: "高清角色",
    labelEn: "HD Character",
    icon: "sparkles",
    action: {
      kind: "open-creation-mode",
      mode: "hd-character",
      workflow: "hd-template",
      openSettings: true,
    },
  },
  {
    id: "qh-pill-animation",
    row: 1,
    labelZh: "动画",
    labelEn: "Animation",
    icon: "animation",
    action: {
      kind: "open-creation-mode",
      mode: "animate",
      workflow: "animate-v1",
      openSettings: true,
    },
  },
  {
    id: "qh-pill-universal-edit",
    row: 1,
    labelZh: "万能编辑",
    labelEn: "Universal Edit",
    icon: "wand",
    action: {
      kind: "open-creation-mode",
      mode: "image-edit",
      workflow: "image-edit",
      openSettings: true,
    },
  },
  {
    id: "qh-pill-ui",
    row: 1,
    labelZh: "游戏 UI",
    labelEn: "Game UI",
    icon: "ui",
    action: {
      kind: "open-creation-mode",
      mode: "ui-agent",
      workflow: "ui-generate",
      openSettings: true,
    },
  },
  {
    id: "qh-pill-map",
    row: 1,
    labelZh: "游戏地图",
    labelEn: "Game Map",
    icon: "map",
    action: {
      kind: "open-creation-mode",
      mode: "map-editor",
      workflow: "map-tileset",
      openSettings: true,
    },
  },
  // Row 2 (3 — 全部直达离线免费工坊对应页签)
  {
    id: "qh-pill-vfx",
    row: 2,
    labelZh: "免费特效库",
    labelEn: "Free VFX Studio",
    icon: "flame",
    action: {
      kind: "open-local-workshop",
      workshop: "local-fx",
      initialTab: "vfx",
    },
  },
  {
    id: "qh-pill-sfx",
    row: 2,
    labelZh: "免费音效库",
    labelEn: "Free SFX Studio",
    icon: "headphones",
    action: {
      kind: "open-local-workshop",
      workshop: "audio",
    },
  },
  {
    id: "qh-pill-free-remove-bg",
    row: 2,
    labelZh: "免费去背景",
    labelEn: "Free Remove BG",
    icon: "scissors",
    action: {
      kind: "open-local-workshop",
      workshop: "local-fx",
      initialTab: "remove-bg",
    },
  },
];

/** L1 左侧 8 槽位领域创作轨（角色 / 动画 / 改图 / UI / 地图 / 音频 / 更多 | 上传） */
export const CANVAS_LEFT_RAIL_SLOTS: readonly CanvasRailSlot[] = [
  {
    id: "character",
    kind: "flyout",
    labelZh: "角色",
    labelEn: "Character",
    icon: "character",
    matchedModes: ["perfect-pixel", "hd-character"],
    groups: [
      {
        id: "char-pixel",
        titleZh: "像素美术",
        titleEn: "Pixel Art",
        items: [
          {
            id: "char-pixel-template",
            labelZh: "像素模板角色",
            labelEn: "Pixel Template",
            descZh: "按官方像素规范模板生成角色与立绘，自带完美像素网格对齐",
            descEn: "Generate crisp pixel sprites from curated character templates",
            icon: "pixel-grid",
            previewKind: "pixel-sprite",
            action: {
              kind: "open-creation-mode",
              mode: "perfect-pixel",
              workflow: "pixel-template",
              openSettings: true,
            },
          },
          {
            id: "char-pixel-exact",
            labelZh: "精准尺寸像素画",
            labelEn: "Exact-Size Pixel",
            descZh: "指定 32 / 64 / 128 等精确像素分辨率直出游戏精灵",
            descEn: "Generate exact pixel-grid sprites at 32/64/128 dimensions",
            icon: "ruler",
            previewKind: "pixel-sprite",
            action: {
              kind: "open-creation-mode",
              mode: "perfect-pixel",
              workflow: "pixel-exact-generate",
              openSettings: true,
            },
          },
          {
            id: "char-pixel-pack",
            labelZh: "像素资产套图",
            labelEn: "Pixel Asset Pack",
            descZh: "批量产出画风一致的道具、图标、作物或怪物成套精灵",
            descEn: "Batch-generate cohesive pixel props, icons, or enemy sets",
            icon: "package",
            previewKind: "pixel-sprite",
            action: {
              kind: "open-creation-mode",
              mode: "perfect-pixel",
              workflow: "pixel-asset-pack",
              openSettings: true,
            },
          },
        ],
      },
      {
        id: "char-hd",
        titleZh: "高清美术",
        titleEn: "HD Art",
        items: [
          {
            id: "char-hd-template",
            labelZh: "高清角色 / 立绘",
            labelEn: "HD Character & Prop",
            descZh: "按官方高清模板生成角色立绘、图标与装备原画",
            descEn: "Generate high-definition characters and illustrated props",
            icon: "sparkles",
            previewKind: "hd-portrait",
            action: {
              kind: "open-creation-mode",
              mode: "hd-character",
              workflow: "hd-template",
              openSettings: true,
            },
          },
        ],
      },
      {
        id: "char-common",
        titleZh: "通用角色工具",
        titleEn: "Common",
        items: [
          {
            id: "char-multiview",
            labelZh: "角色多视图转面",
            labelEn: "Character Multi-View",
            descZh: "基于选中角色图生成四向 / 八向一致角色转面图",
            descEn: "Generate consistent multi-direction turnarounds from a selected sprite",
            icon: "compass",
            previewKind: "motion-frames",
            action: { kind: "run-image-tool", tool: "character-multi-view" },
          },
          {
            id: "char-asset-clone",
            labelZh: "素材克隆派生",
            labelEn: "Asset Clone",
            descZh: "锁定现有角色或道具画风，批量派生同系列新角色与变体",
            descEn: "Clone art style from selected sprites into cohesive new variants",
            icon: "layers",
            previewKind: "before-after",
            action: { kind: "run-image-tool", tool: "asset-clone" },
          },
        ],
      },
    ],
  },
  {
    id: "animation",
    kind: "flyout",
    labelZh: "动画",
    labelEn: "Animation",
    icon: "animation",
    matchedModes: ["animate", "spine"],
    groups: [
      {
        id: "anim-frame",
        titleZh: "帧动画",
        titleEn: "Sprite Animation",
        items: [
          {
            id: "anim-v1-generate",
            labelZh: "AI 序列帧动画",
            labelEn: "AI Sprite Animation",
            descZh: "基于选中角色图生成待机、行走、攻击等无缝循环动作帧",
            descEn: "Animate a selected character into idle, walk, or attack loops",
            icon: "film",
            previewKind: "motion-frames",
            action: {
              kind: "open-creation-mode",
              mode: "animate",
              workflow: "animate-v1",
              openSettings: true,
            },
          },
          {
            id: "anim-local-workshop",
            labelZh: "本地序列帧工坊",
            labelEn: "Local Animation Studio",
            descZh: "零延迟洋葱皮手绘序列帧，并直出 Godot SpriteFrames (.tres)",
            descEn: "Edit sprite frames locally with onion skinning & Godot export",
            icon: "pen-tool",
            badgeZh: "免费",
            badgeEn: "Free",
            previewKind: "motion-frames",
            action: { kind: "create-local-node", nodeKind: "anim" },
          },
          {
            id: "anim-vfx-studio",
            labelZh: "免费特效库 (VFX)",
            labelEn: "Free VFX Library",
            descZh: "离线生成刀光、爆发、法阵与像素战斗特效序列帧，零积分消耗",
            descEn: "Generate offline combat slash, burst, and aura VFX sprite loops",
            icon: "flame",
            badgeZh: "免费",
            badgeEn: "Free",
            previewKind: "motion-frames",
            action: { kind: "open-local-workshop", workshop: "local-fx", initialTab: "vfx" },
          },
        ],
      },
      {
        id: "anim-spine",
        titleZh: "Spine 骨骼",
        titleEn: "Spine Rigging",
        items: [
          {
            id: "anim-spine-template",
            labelZh: "Spine 骨骼角色生成",
            labelEn: "Spine Template Character",
            descZh: "生成标准 2D 骨骼角色（默认烘焙原版 Godot 4.6 兼容资源）",
            descEn: "Generate rigged 2D Spine characters with stock Godot baking",
            icon: "bone",
            previewKind: "motion-frames",
            action: {
              kind: "open-creation-mode",
              mode: "spine",
              workflow: "spine-template",
              openSettings: true,
            },
          },
          {
            id: "anim-spine-reskin",
            labelZh: "Spine 整套换肤",
            labelEn: "Spine Full Reskin",
            descZh: "基于参考图一键替换整套骨骼部件外观与服饰",
            descEn: "Reskin all Spine attachment parts from a reference look",
            icon: "layers",
            previewKind: "before-after",
            action: {
              kind: "open-creation-mode",
              mode: "spine",
              workflow: "spine-reskin",
              openSettings: true,
            },
          },
          {
            id: "anim-spine-local",
            labelZh: "本地 Spine 骨骼工坊",
            labelEn: "Local Spine Workshop",
            descZh: "本地预览调优骨骼动作并一键烘焙 Godot 4.6 兼容资源",
            descEn: "Preview rigs locally and bake stock Godot 4.6 resources",
            icon: "bone",
            badgeZh: "本地",
            badgeEn: "Local",
            previewKind: "motion-frames",
            action: { kind: "open-local-workshop", workshop: "spine" },
          },
        ],
      },
    ],
  },
  {
    id: "edit",
    kind: "flyout",
    labelZh: "编辑",
    labelEn: "Edit",
    icon: "edit",
    matchedModes: ["image-edit"],
    groups: [
      {
        id: "edit-image",
        titleZh: "图像编辑",
        titleEn: "Image Edit",
        items: [
          {
            id: "edit-universal",
            labelZh: "万能编辑",
            labelEn: "Universal Edit",
            descZh: "用自然语言修改选中图片的服装、配色、表情、武器或局部细节",
            descEn: "Edit outfits, poses, lighting, or details on a selected image",
            icon: "wand",
            previewKind: "before-after",
            action: { kind: "run-image-tool", tool: "image-edit" },
          },
          {
            id: "edit-smart-split",
            labelZh: "智能拆层",
            labelEn: "Image Layer Split",
            descZh: "将复合画面拆解为独立前景、角色与道具透明图层",
            descEn: "Decompose a composite image into clean separate layers",
            icon: "scissors",
            previewKind: "before-after",
            action: { kind: "run-image-tool", tool: "image-layer-split" },
          },
          {
            id: "edit-asset-clone",
            labelZh: "素材克隆",
            labelEn: "Style Asset Clone",
            descZh: "锁定选中图画风批量扩展同系列新道具与角色变体",
            descEn: "Clone the style of selected art into new cohesive variants",
            icon: "layers",
            previewKind: "before-after",
            action: { kind: "run-image-tool", tool: "asset-clone" },
          },
          {
            id: "edit-remove-bg-group",
            labelZh: "去背景工具",
            labelEn: "Remove Background",
            descZh: "可选免费端侧色键秒抠，或云端 AI 精细半透明轮廓抠图",
            descEn: "Choose instant free offline cutout or cloud AI precision matting",
            icon: "eraser",
            previewKind: "before-after",
            children: [
              {
                id: "edit-free-remove-bg",
                labelZh: "免费去背景（本地秒算）",
                labelEn: "Free Local Cutout",
                descZh: "0 积分 0 延迟端侧泛洪与色键抠图，支持羽化与杂边清理",
                descEn: "Zero-latency offline edge-flood and chroma key cutout",
                icon: "scissors",
                badgeZh: "免费",
                badgeEn: "Free",
                previewKind: "before-after",
                action: { kind: "open-local-workshop", workshop: "local-fx", initialTab: "remove-bg" },
              },
              {
                id: "edit-ai-remove-bg",
                labelZh: "AI 精准去背",
                labelEn: "AI Remove Background",
                descZh: "云端高精度抠图，保留复杂边缘与细腻发丝",
                descEn: "Cloud-precision cutout preserving fine silhouettes",
                icon: "sparkles",
                previewKind: "before-after",
                action: { kind: "run-image-tool", tool: "remove-background" },
              },
            ],
          },
        ],
      },
      {
        id: "edit-pixel",
        titleZh: "像素与局部加工",
        titleEn: "Pixel & Offline",
        items: [
          {
            id: "edit-pixelate",
            labelZh: "完美像素化",
            labelEn: "Perfect Pixelate",
            descZh: "将高清参考图还原为锐利整齐的像素网格（支持云端 AI 与本地秒算）",
            descEn: "Convert smooth artwork into clean grid-aligned pixel art",
            icon: "pixel-grid",
            previewKind: "pixel-sprite",
            children: [
              {
                id: "edit-pixelate-ai",
                labelZh: "AI 完美像素化",
                labelEn: "AI Perfect Pixelate",
                descZh: "云端重绘结构并对齐目标像素分辨率",
                descEn: "Cloud AI grid-aligned pixelation",
                icon: "sparkles",
                previewKind: "pixel-sprite",
                action: { kind: "run-image-tool", tool: "pixelate" },
              },
              {
                id: "edit-pixelate-local",
                labelZh: "本地即时像素化 + 调色板",
                labelEn: "Offline Pixelate & Palette",
                descZh: "端侧瞬时降采样并映射复古游戏色板（PICO-8 / GameBoy 等）",
                descEn: "Instant offline downsampling with retro game palettes",
                icon: "pixel-grid",
                badgeZh: "免费",
                badgeEn: "Free",
                previewKind: "pixel-sprite",
                action: { kind: "open-local-workshop", workshop: "local-fx", initialTab: "pixelate" },
              },
            ],
          },
          {
            id: "edit-local-split",
            labelZh: "本地自动拆件",
            labelEn: "Offline Auto-Split",
            descZh: "按透明连通域自动将合图切分为多个独立画布节点",
            descEn: "Split transparent sheets into individual sprite nodes locally",
            icon: "scissors",
            badgeZh: "免费",
            badgeEn: "Free",
            previewKind: "before-after",
            action: { kind: "open-local-workshop", workshop: "local-fx", initialTab: "split" },
          },
        ],
      },
    ],
  },
  {
    id: "ui",
    kind: "flyout",
    labelZh: "UI",
    labelEn: "UI",
    icon: "ui",
    matchedModes: ["ui-agent"],
    groups: [
      {
        id: "ui-gen",
        titleZh: "游戏界面",
        titleEn: "Game UI",
        items: [
          {
            id: "ui-generate",
            labelZh: "AI 游戏 UI 套件",
            labelEn: "AI Game UI Pack",
            descZh: "生成风格统一的按钮、弹窗底框、背包栏与 HUD 界面组件",
            descEn: "Generate cohesive buttons, panels, bars, and full HUD kits",
            icon: "ui",
            previewKind: "ui-layout",
            action: {
              kind: "open-creation-mode",
              mode: "ui-agent",
              workflow: "ui-generate",
              openSettings: true,
            },
          },
          {
            id: "ui-local-workshop",
            labelZh: "本地 HUD 九宫格工坊",
            labelEn: "Local HUD Workshop",
            descZh: "可视化搭建本地 UI 节点并直接烘焙为 Godot .tscn 场景",
            descEn: "Design local HUD widgets and compile Godot .tscn scenes",
            icon: "pen-tool",
            badgeZh: "本地",
            badgeEn: "Local",
            previewKind: "ui-layout",
            action: { kind: "open-local-workshop", workshop: "ui" },
          },
        ],
      },
    ],
  },
  {
    id: "map",
    kind: "flyout",
    labelZh: "地图",
    labelEn: "Map",
    icon: "map",
    matchedModes: ["map-editor"],
    groups: [
      {
        id: "map-pixel",
        titleZh: "像素地图与瓦片",
        titleEn: "Pixel Maps",
        items: [
          {
            id: "map-tileset",
            labelZh: "2D 正交地形瓦片",
            labelEn: "2D Flat Tileset",
            descZh: "生成 32 / 64px 完整可拼接 RPG 俯视地形瓦片图集",
            descEn: "Generate 32/64px seamless top-down terrain tilesets",
            icon: "tileset",
            previewKind: "tilemap",
            action: {
              kind: "open-creation-mode",
              mode: "map-editor",
              workflow: "map-tileset",
              openSettings: true,
            },
          },
          {
            id: "map-texture",
            labelZh: "无缝循环材质",
            labelEn: "Seamless Texture",
            descZh: "生成四方连续无缝平铺的草地、石砖、水面与地牢材质",
            descEn: "Generate four-way tileable ground, brick, or water textures",
            icon: "texture",
            previewKind: "tilemap",
            action: {
              kind: "open-creation-mode",
              mode: "map-editor",
              workflow: "map-texture",
              openSettings: true,
            },
          },
          {
            id: "map-iso-pixel",
            labelZh: "像素 2.5D 斜角瓦片",
            labelEn: "Pixel Isometric Tiles",
            descZh: "生成斜 45° 像素策略 / RPG 地块瓦片",
            descEn: "Generate pixel isometric tiles for RPG and strategy maps",
            icon: "hexagon",
            previewKind: "tilemap",
            action: {
              kind: "open-creation-mode",
              mode: "map-editor",
              workflow: "map-isometric",
              openSettings: true,
            },
          },
        ],
      },
      {
        id: "map-hd-local",
        titleZh: "高清与本地工坊",
        titleEn: "HD & Local",
        items: [
          {
            id: "map-iso-hd",
            labelZh: "高清 2.5D 斜角瓦片",
            labelEn: "HD Isometric Tiles",
            descZh: "生成高清精细质感的斜角地形与建筑块",
            descEn: "Generate high-detail HD isometric terrain blocks",
            icon: "map",
            previewKind: "tilemap",
            action: {
              kind: "open-creation-mode",
              mode: "map-editor",
              workflow: "map-hd-isometric",
              openSettings: true,
            },
          },
          {
            id: "map-expand",
            labelZh: "智能画幅扩图",
            labelEn: "Image Expand",
            descZh: "围绕选中场景无缝延展四周地图背景与视差视野",
            descEn: "Expand an existing map or backdrop seamlessly outward",
            icon: "expand",
            previewKind: "tilemap",
            action: { kind: "run-image-tool", tool: "image-expand" },
          },
          {
            id: "map-local-workshop",
            labelZh: "本地双网格地图工坊",
            labelEn: "Local Tilemap Studio",
            descZh: "离线刷绘双网格地形并直接导出 Godot 4 地图资源",
            descEn: "Paint dual-grid terrain offline and export to Godot 4",
            icon: "pen-tool",
            badgeZh: "本地",
            badgeEn: "Local",
            previewKind: "tilemap",
            action: { kind: "open-local-workshop", workshop: "map" },
          },
        ],
      },
    ],
  },
  {
    id: "audio",
    kind: "flyout",
    labelZh: "音频",
    labelEn: "Audio",
    icon: "audio",
    matchedModes: ["sound-effect"],
    groups: [
      {
        id: "audio-sfx",
        titleZh: "游戏音效",
        titleEn: "Sound Effects",
        items: [
          {
            id: "audio-local-synth",
            labelZh: "免费音效库（8-bit 合成器）",
            labelEn: "Free SFX Studio",
            descZh: "离线免费合成跳跃、金币、命中、爆炸等复古游戏音效并直出 WAV",
            descEn: "Offline free retro game SFX synthesizer with instant WAV output",
            icon: "headphones",
            badgeZh: "免费",
            badgeEn: "Free",
            previewKind: "audio-wave",
            action: { kind: "open-local-workshop", workshop: "audio" },
          },
          {
            id: "audio-sfx-ai",
            labelZh: "AI 游戏音效生成",
            labelEn: "AI Sound Effects",
            descZh: "用自然语言生成电影级打击、技能、环境与 UI 反馈音效",
            descEn: "Generate crisp combat, UI, pickup, and ambient SFX with AI",
            icon: "volume",
            previewKind: "audio-wave",
            action: {
              kind: "open-creation-mode",
              mode: "sound-effect",
              workflow: "sfx-generate",
              openSettings: true,
            },
          },
        ],
      },
      {
        id: "audio-music-voice",
        titleZh: "配乐与语音",
        titleEn: "Music & Voice",
        items: [
          {
            id: "audio-bgm",
            labelZh: "循环背景音乐 (BGM)",
            labelEn: "Background Music",
            descZh: "创作可无缝循环的城镇、探索、战斗与 Boss 配乐",
            descEn: "Compose loopable town, battle, and boss BGM tracks",
            icon: "music",
            previewKind: "audio-wave",
            action: {
              kind: "open-creation-mode",
              mode: "sound-effect",
              workflow: "music-generate",
              openSettings: true,
            },
          },
          {
            id: "audio-tts",
            labelZh: "NPC 语音配音 (TTS)",
            labelEn: "Voice / TTS",
            descZh: "合成游戏角色台词、旁白与剧情语音",
            descEn: "Synthesize character dialogue and narration lines",
            icon: "mic",
            previewKind: "audio-wave",
            action: {
              kind: "open-creation-mode",
              mode: "sound-effect",
              workflow: "tts-generate",
              openSettings: true,
            },
          },
        ],
      },
    ],
  },
  {
    id: "more",
    kind: "flyout",
    labelZh: "更多",
    labelEn: "More",
    icon: "more",
    matchedModes: ["general", "xiaomei-agent"],
    groups: [
      {
        id: "more-common",
        titleZh: "常用工具",
        titleEn: "Common Tools",
        items: [
          {
            id: "more-vfx-studio",
            labelZh: "免费特效库 (VFX)",
            labelEn: "Free VFX Studio",
            descZh: "零积分端侧生成剑气、爆炸、法阵等战斗帧动画特效",
            descEn: "Generate combat slash, explosion, and aura VFX locally for free",
            icon: "flame",
            badgeZh: "免费",
            badgeEn: "Free",
            previewKind: "motion-frames",
            action: { kind: "open-local-workshop", workshop: "local-fx", initialTab: "vfx" },
          },
          {
            id: "more-pixel-draw",
            labelZh: "像素画编辑器",
            labelEn: "Pixel Art Editor",
            descZh: "手绘像素精灵并自动保存到 assets/sprites/ 与本地 CAS",
            descEn: "Draw pixel sprites from scratch into assets/sprites/",
            icon: "pen-tool",
            badgeZh: "免费",
            badgeEn: "Free",
            previewKind: "pixel-sprite",
            action: { kind: "create-local-node", nodeKind: "pixel" },
          },
          {
            id: "more-xiaomei",
            labelZh: "小美自主 Agent",
            labelEn: "Xiaomei Agent",
            descZh: "自然语言多步规划并连续生成整套游戏美术资产",
            descEn: "Autonomous multi-step game asset creation agent",
            icon: "wand",
            previewKind: "node-flow",
            action: { kind: "open-creation-mode", mode: "xiaomei-agent" },
          },
        ],
      },
      {
        id: "more-ai",
        titleZh: "AI 进阶工具",
        titleEn: "AI Tools",
        items: [
          {
            id: "more-general-gen",
            labelZh: "通用概念生图",
            labelEn: "General Image Gen",
            descZh: "自由描述生成概念图、场景原画、封面主视觉或图标",
            descEn: "Free-form concept art, cover art, and icon generation",
            icon: "sparkles",
            previewKind: "hd-portrait",
            action: {
              kind: "open-creation-mode",
              mode: "general",
              workflow: "image-generate",
              openSettings: true,
            },
          },
          {
            id: "more-normal-map",
            labelZh: "2D 法线贴图",
            labelEn: "2D Normal Map",
            descZh: "为角色或地形生成动态光照法线贴图（支持本地实时与云端 AI）",
            descEn: "Generate 2D dynamic lighting normal maps",
            icon: "normal-map",
            previewKind: "before-after",
            children: [
              {
                id: "more-normal-map-local",
                labelZh: "本地实时 2D 法线",
                labelEn: "Offline 2D Normal Map",
                descZh: "端侧秒算法线图并可拖动光源预览打光效果",
                descEn: "Instant offline normal map with interactive light preview",
                icon: "normal-map",
                badgeZh: "免费",
                badgeEn: "Free",
                previewKind: "before-after",
                action: { kind: "open-local-workshop", workshop: "local-fx", initialTab: "normal-map" },
              },
              {
                id: "more-normal-map-ai",
                labelZh: "AI 深度法线生成",
                labelEn: "AI Normal Map",
                descZh: "云端基于语义立体体积推算精细法线贴图",
                descEn: "Cloud AI volumetric normal map generation",
                icon: "sparkles",
                previewKind: "before-after",
                action: { kind: "run-image-tool", tool: "normal-map" },
              },
            ],
          },
          {
            id: "more-seamless-loop",
            labelZh: "无缝循环化",
            labelEn: "Seamless Loop",
            descZh: "修复边缘接缝使背景或纹理无缝循环滚动",
            descEn: "Make backgrounds and textures loop without visible seams",
            icon: "repeat",
            previewKind: "tilemap",
            action: { kind: "run-image-tool", tool: "seamless-loop" },
          },
        ],
      },
      {
        id: "more-gamedev",
        titleZh: "桌面游戏研发节点",
        titleEn: "Game-Dev Nodes",
        items: [
          {
            id: "more-gdd-doc",
            labelZh: "新建策划文档 (GDD)",
            labelEn: "New Design Doc (GDD)",
            descZh: "双向绑定工作区 design/*.md 策划案文件，修改实时同步磁盘",
            descEn: "Two-way bound design/*.md document card",
            icon: "document",
            badgeZh: "桌面",
            badgeEn: "Desktop",
            previewKind: "node-flow",
            action: { kind: "create-local-node", nodeKind: "document" },
          },
          {
            id: "more-data-table",
            labelZh: "新建数值配表",
            labelEn: "New Balance Table",
            descZh: "双向绑定 data/*.table.json 并自动单向派生 CSV 供引擎读取",
            descEn: "Two-way bound data/*.table.json with derived CSV",
            icon: "table",
            badgeZh: "桌面",
            badgeEn: "Desktop",
            previewKind: "node-flow",
            action: { kind: "create-local-node", nodeKind: "table" },
          },
          {
            id: "more-cloud-import",
            labelZh: "导入网页版历史画布",
            labelEn: "Import Web Canvas",
            descZh: "从云端拉取已有网页画布项目到本地工作区继续开发",
            descEn: "Import an existing cloud web canvas into this project",
            icon: "cloud-import",
            previewKind: "node-flow",
            action: { kind: "open-cloud-import" },
          },
        ],
      },
    ],
  },
  {
    id: "upload",
    kind: "direct",
    labelZh: "上传",
    labelEn: "Upload",
    icon: "upload",
    separatorBefore: true,
    neverCollapse: true,
    directAction: { kind: "trigger-upload" },
  },
];

// ============================================================================
// 网页端同源经过验证的双源公共 CDN 预览媒体映射（海外 media.meowa.ai + 国内 media-cn.meowjito.com 自动切换）
// ============================================================================

export interface CanvasFeaturePreviewMediaSpec {
  /** 主预览图片文件名（位于 public/frontend/canvas-previews/v1/ 下） */
  readonly file: string;
  /** 可选左半侧对比原图文件名（用于 before/after 左右对比展示） */
  readonly beforeFile?: string;
  readonly renderingMode: "pixelated" | "smooth";
  readonly fit?: "contain" | "cover";
}

const PREVIEW_CDN_CN_BASE = "https://media-cn.meowjito.com/public/frontend/canvas-previews/v1/";
const PREVIEW_CDN_OVERSEAS_BASE = "https://media.meowa.ai/public/frontend/canvas-previews/v1/";

/**
 * 为指定预览文件名生成候选地址列表：
 * - 优先走本地守护进程 CAS 媒体代理（命中本地缓存 0ms 直读，并复用桌面代理配置与双源容灾）；
 * - 随后按国内外双源官方公开 CDN 顺序直连兜底。
 */
export function getCanvasFeaturePreviewUrlCandidates(
  file: string,
  resolveCloudMediaUrl?: (url: string) => string,
): readonly string[] {
  const cnUrl = `${PREVIEW_CDN_CN_BASE}${file}`;
  const overseasUrl = `${PREVIEW_CDN_OVERSEAS_BASE}${file}`;
  const candidates: string[] = [];
  if (resolveCloudMediaUrl) {
    const proxied = resolveCloudMediaUrl(cnUrl).trim();
    if (proxied) candidates.push(proxied);
  }
  candidates.push(cnUrl, overseasUrl);
  return [...new Set(candidates)];
}

const FEATURE_PREVIEW_MEDIA_BY_ID: Readonly<Record<string, CanvasFeaturePreviewMediaSpec>> = {
  // 角色（像素 & 高清）
  "char-pixel-template": {
    file: "char-pixel-template-r5.webp",
    renderingMode: "pixelated",
    fit: "contain",
  },
  "char-pixel-exact": {
    file: "char-pixel-precise-r5.webp",
    renderingMode: "smooth",
    fit: "cover",
  },
  "char-pixel-pack": {
    file: "char-pixel-pack-r4.webp",
    renderingMode: "pixelated",
    fit: "cover",
  },
  "char-hd-template": {
    file: "l0-char-hd-ranger.webp",
    renderingMode: "smooth",
    fit: "cover",
  },
  "char-multiview": {
    file: "char-pixel-8dir-q-r6.webp",
    renderingMode: "pixelated",
    fit: "contain",
  },
  "char-asset-clone": {
    file: "edit-asset-clone-chars-r4.webp",
    renderingMode: "smooth",
    fit: "cover",
  },

  // 动画 & Spine & VFX
  "anim-v1-generate": {
    file: "anim-attack-cat-preview.webp",
    renderingMode: "smooth",
    fit: "contain",
  },
  "anim-local-workshop": {
    file: "anim-ref-local-r4.webp",
    renderingMode: "pixelated",
    fit: "cover",
  },
  "anim-vfx-studio": {
    file: "l1-vfx-quad-showcase.webp",
    renderingMode: "smooth",
    fit: "cover",
  },
  "anim-spine-template": {
    file: "anim-spine-4head-idle-r5.webp",
    renderingMode: "smooth",
    fit: "contain",
  },
  "anim-spine-reskin": {
    file: "anim-spine-reskin-after-r5.webp",
    beforeFile: "anim-spine-reskin-before-r5.webp",
    renderingMode: "smooth",
    fit: "contain",
  },
  "anim-spine-local": {
    file: "anim-spine-2head-r4.webp",
    renderingMode: "smooth",
    fit: "cover",
  },

  // 图像编辑 & 像素加工
  "edit-universal": {
    file: "edit-universal-pixel-after-r6.png",
    beforeFile: "edit-universal-pixel-before-r6.png",
    renderingMode: "pixelated",
    fit: "contain",
  },
  "edit-smart-split": {
    file: "edit-smart-split-trio-r6.webp",
    renderingMode: "pixelated",
    fit: "contain",
  },
  "edit-asset-clone": {
    file: "edit-asset-clone-chars-r4.webp",
    renderingMode: "smooth",
    fit: "cover",
  },
  "edit-remove-bg-group": {
    file: "edit-cutout-after.webp",
    beforeFile: "edit-cutout-before.webp",
    renderingMode: "smooth",
    fit: "cover",
  },
  "edit-free-remove-bg": {
    file: "edit-chroma-phoenix-after.png",
    beforeFile: "edit-chroma-phoenix-before.png",
    renderingMode: "pixelated",
    fit: "cover",
  },
  "edit-ai-remove-bg": {
    file: "edit-cutout-after.webp",
    beforeFile: "edit-cutout-before.webp",
    renderingMode: "smooth",
    fit: "cover",
  },
  "edit-pixelate": {
    file: "edit-perfect-pixelate-r4.webp",
    renderingMode: "pixelated",
    fit: "cover",
  },
  "edit-pixelate-ai": {
    file: "edit-perfect-pixelate-r4.webp",
    renderingMode: "pixelated",
    fit: "cover",
  },
  "edit-pixelate-local": {
    file: "edit-palette-remap-r4.webp",
    renderingMode: "smooth",
    fit: "cover",
  },
  "edit-local-split": {
    file: "char-pixel-8dir-still.png",
    renderingMode: "pixelated",
    fit: "contain",
  },

  // 游戏 UI
  "ui-generate": {
    file: "l0-game-ui-fantasy-hud.webp",
    renderingMode: "smooth",
    fit: "cover",
  },
  "ui-local-workshop": {
    file: "ui-asset-pack-r4.webp",
    renderingMode: "smooth",
    fit: "cover",
  },

  // 游戏地图
  "map-tileset": {
    file: "map-pixel-tileset-r4.webp",
    renderingMode: "pixelated",
    fit: "cover",
  },
  "map-texture": {
    file: "map-pixel-texture-r4.webp",
    renderingMode: "pixelated",
    fit: "cover",
  },
  "map-iso-pixel": {
    file: "map-pixel-iso-1v4-r4.webp",
    renderingMode: "pixelated",
    fit: "cover",
  },
  "map-iso-hd": {
    file: "map-hd-iso-astra-r4.webp",
    renderingMode: "smooth",
    fit: "contain",
  },
  "map-expand": {
    file: "map-expand-r4.webp",
    renderingMode: "pixelated",
    fit: "cover",
  },
  "map-local-workshop": {
    file: "map-pixel-hex-1v4-r4.webp",
    renderingMode: "pixelated",
    fit: "cover",
  },

  // 更多工具
  "more-vfx-studio": {
    file: "l1-vfx-quad-showcase.webp",
    renderingMode: "smooth",
    fit: "cover",
  },
  "more-pixel-draw": {
    file: "more-pixel-editor-board.webp",
    renderingMode: "smooth",
    fit: "cover",
  },
  "more-general-gen": {
    file: "char-hd-duo.webp",
    renderingMode: "smooth",
    fit: "contain",
  },
  "more-normal-map": {
    file: "char-pixel-prop-r6.webp",
    renderingMode: "pixelated",
    fit: "contain",
  },
  "more-normal-map-local": {
    file: "char-pixel-prop-r6.webp",
    renderingMode: "pixelated",
    fit: "contain",
  },
  "more-normal-map-ai": {
    file: "char-hd-prop-r4.webp",
    renderingMode: "smooth",
    fit: "cover",
  },
  "more-seamless-loop": {
    file: "map-pixel-parallax-bg-r5.webp",
    renderingMode: "pixelated",
    fit: "cover",
  },
};

/** 根据功能项 ID 解析其对应的网页端同源真实视觉预览规格 */
export function resolveFeaturePreviewMedia(
  itemId: string,
): CanvasFeaturePreviewMediaSpec | undefined {
  return FEATURE_PREVIEW_MEDIA_BY_ID[itemId];
}
