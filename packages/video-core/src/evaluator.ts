// 画布与工程素材演出能力分级评估器（L0-L3）及 30 秒游戏宣传片默认分镜生成器
// 避免在素材不足时盲目强演战斗导致廉价 PPT 感，同时为 Agent 提供清晰的缺口提示。

import type {
  DiscoveredMediaItem,
  MediaCapabilityTier,
  ShotPlanDocument,
  ShotPlanItem,
  VideoFps,
  VideoProjectDocument,
} from "./schema.js";

export interface CapabilityAssessment {
  readonly tier: MediaCapabilityTier;
  readonly recommendedFormat: string;
  readonly gaps: readonly string[];
}

/** 按当前画布与工程盘点出的素材完整度评估可支撑的最高演出形态 */
export function assessProjectMediaCapability(
  items: readonly DiscoveredMediaItem[],
  options?: { readonly hasPlayableEngineProject?: boolean },
): CapabilityAssessment {
  const charSheets = items.filter((i) => i.kind === "character-sheet");
  const staticImgs = items.filter((i) => i.kind === "static-image");
  const maps = items.filter((i) => i.kind === "map-or-parallax");
  const vfx = items.filter((i) => i.kind === "vfx-sheet");
  const audios = items.filter((i) => i.kind === "audio");
  const scenes = items.filter((i) => i.kind === "scene-entry");
  const videos = items.filter((i) => i.kind === "video");

  const gaps: string[] = [];
  if (audios.length === 0) {
    gaps.push("未检测到画布或工程 BGM/音效，建议补充免版权配乐或使用音效工坊生成。");
  }

  if ((options?.hasPlayableEngineProject && scenes.length > 0) || videos.length > 0) {
    return {
      tier: "L3",
      recommendedFormat: "实机高光 + 画布角色/特效混剪游戏宣传片（30s）",
      gaps,
    };
  }

  if (charSheets.length > 0 && maps.length > 0 && vfx.length > 0) {
    return {
      tier: "L2",
      recommendedFormat: "事件驱动 2D 实景战斗演出宣传片（game-stage-2d 视差跑图 + 出招打击感 + 角色卡）",
      gaps,
    };
  }

  if (charSheets.length > 0 && maps.length > 0) {
    gaps.push("缺少技能特效（VFX）序列帧，战斗高潮段将以角色动作与镜头推进为主。");
    return {
      tier: "L1",
      recommendedFormat: "2D 动作跑图演出 + 角色动态展示宣传片",
      gaps,
    };
  }

  if (charSheets.length === 0 && staticImgs.length > 0) {
    gaps.push("缺少带帧网格的角色序列帧动画，已自动降级为动态海报/角色图鉴卡模式，不硬演不存在的战斗动作。");
  }
  if (maps.length === 0) {
    gaps.push("缺少地图或视差背景素材，将使用深色氛围舞台与主题光效托底。");
  }
  return {
    tier: "L0",
    recommendedFormat: "角色揭晓动态海报 + 美术图鉴宣传片（不捏造未实现的战斗玩法）",
    gaps,
  };
}

/** 创建标准空白双语 v2 视频工程骨架（默认 1920x1080@30fps，5 轨结构 + 中英双语策略） */
export function createDefaultVideoProject(params: {
  readonly slug: string;
  readonly title: string;
  readonly provenance?: VideoProjectDocument["provenance"];
  readonly fps?: VideoFps;
  readonly auditProfile?: "ui-strict" | "game-pv";
  readonly nowIso?: string;
}): VideoProjectDocument {
  const now = params.nowIso ?? new Date().toISOString();
  const fps = params.fps ?? 30;
  return {
    version: 2,
    slug: params.slug,
    title: params.title,
    revision: 1,
    defaultLocale: "zh-CN",
    locales: ["zh-CN", "en"],
    provenance: params.provenance ?? "showcase",
    video: {
      width: 1920,
      height: 1080,
      fps,
      background: "#080a10",
    },
    audioMix: {
      sampleRateHz: 48000,
      targetLufs: -16,
      maxTruePeakDbtp: -1.5,
      musicVolume: 0.28,
      duckMusicOnVoice: true,
    },
    brand: {
      name: "Meowa",
      accent: "#ff4d79",
    },
    qaPolicy: {
      requiredLocales: ["zh-CN", "en"],
      maxReadingRateByLocale: {
        "zh-CN": 3.8,
        en: 2.8,
        ja: 4.5,
        ko: 4.2,
      },
      minPostActionHoldFrames: Math.round(fps * 1.2),
      auditProfile: params.auditProfile ?? "game-pv",
      autoAlignCrossfadeOverlap: true,
      forbidPlaceholdersInFormalDelivery: true,
    },
    intentionalFlashSpans: [],
    semanticBeats: [],
    tracks: [
      { id: "main", name: "主画面", kind: "video", clips: [] },
      { id: "overlay", name: "叠加层", kind: "overlay", clips: [] },
      { id: "captions", name: "字幕轨", kind: "caption", clips: [] },
      { id: "voiceover", name: "配音轨", kind: "audio", clips: [] },
      { id: "bgm", name: "音乐与音效", kind: "audio", clips: [] },
    ],
    createdAt: now,
    updatedAt: now,
  };
}

/** 生成 30 秒动作/RPG 游戏宣传片标准导演分镜骨架（900 帧 @ 30fps） */
export function buildDefaultGameTrailerShotPlan(params: {
  readonly title: string;
  readonly tier: MediaCapabilityTier;
  readonly fps?: VideoFps;
  readonly totalSeconds?: number;
  readonly assetDeps?: readonly string[];
}): ShotPlanDocument {
  const fps = params.fps ?? 30;
  const totalFrames = Math.round((params.totalSeconds ?? 30) * fps);
  const scale = totalFrames / (30 * fps);
  const f = (sec: number) => Math.max(15, Math.round(sec * fps * scale));
  const deps = params.assetDeps ?? [];

  const shots: ShotPlanItem[] = [
    {
      shotId: "shot_01_hook",
      title: "黄金钩子开场",
      purpose: "前 3 秒用最强动作瞬间或核心视觉直接抓住注意力",
      subject: "主角与核心视觉",
      action: params.tier === "L0" ? "主视觉快速推近与核心卖点亮相" : "起手冲刺挥砍命中顿帧",
      cameraIntent: "中近景冲击推拉",
      targetDurationFrames: f(3),
      clipIds: ["clip_01_hook"],
      assetDeps: deps.slice(0, 3),
    },
    {
      shotId: "shot_02_world",
      title: "世界观与场景建立",
      purpose: "交代地图氛围、美术风格与角色入场",
      subject: "地图视差与主角跑图",
      action: params.tier === "L0" ? "多层背景缓移与立绘登场" : "视差卷轴跑图展示空间纵深",
      cameraIntent: "宽景平稳横移",
      targetDurationFrames: f(6),
      clipIds: ["clip_02_world"],
      assetDeps: deps.slice(0, 4),
    },
    {
      shotId: "shot_03_spotlight",
      title: "角色与技能图鉴",
      purpose: "结合数值表/策划案展示核心角色与定位",
      subject: "主力角色与技能信息",
      action: "角色循环待机/攻击展示 + 属性与技能卡切入",
      cameraIntent: "斜切构图聚焦主体",
      targetDurationFrames: f(7),
      clipIds: ["clip_03_spotlight"],
      assetDeps: deps.slice(0, 4),
    },
    {
      shotId: "shot_04_climax",
      title: "核心玩法高潮连招",
      purpose: "密集展示技能特效打击感或实机 Boss 战高光",
      subject: "多技能爆发与敌人受击反馈",
      action: params.tier === "L0" ? "多图鉴快剪节拍蒙太奇" : "连招命中 + 顿帧 + 震屏 + 闪白爆发",
      cameraIntent: "随命中事件动态拉近与冲击震动",
      targetDurationFrames: f(9),
      clipIds: ["clip_04_climax"],
      assetDeps: deps,
    },
    {
      shotId: "shot_05_outro",
      title: "拼字片尾与品牌定格",
      purpose: "汇聚全部美术资产形成记忆点，落下游戏标题与品牌 LOGO",
      subject: "海量资产拼字 + 品牌 LOGO",
      action: "镜头缩小汇聚拼字 + LOGO 弹跳定格",
      cameraIntent: "平滑拉远定格",
      targetDurationFrames: Math.max(
        fps * 3,
        totalFrames - (f(3) + f(6) + f(7) + f(9)),
      ),
      clipIds: ["clip_05_outro"],
      assetDeps: deps,
    },
  ];

  return {
    schemaVersion: 1,
    title: params.title,
    targetTotalFrames: shots.reduce((s, item) => s + item.targetDurationFrames, 0),
    capabilityTier: params.tier,
    shots,
  };
}
