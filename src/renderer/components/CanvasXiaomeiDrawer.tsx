// 无限画布内嵌「小美 Agent（asset_creator）」侧边创作抽屉
// 对齐 Meowa 网页版右侧小美体验：支持多轮自然语言对话、引用画布图片作参考、ask_user 选择题交互、
// 实时工具调用进度、自动上画布与一键画布定位/再放一张
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  Crosshair,
  ImagePlus,
  Loader2,
  Pause,
  Play,
  Plus,
  Send,
  Settings2,
  Sparkles,
  Square,
  Volume2,
  Wrench,
  X,
} from "lucide-react";
import type {
  CanvasAgentMediaPart,
  CanvasAgentMessage,
  CanvasAgentSettings,
  CanvasAgentState,
} from "../../shared/canvas-agent-contract.js";
import type { CanonicalCanvasBoard, CanvasImageNode } from "../../shared/canvas-contract.js";
import {
  buildCloudMediaProxyUrl,
  buildLocalCasMediaUrl,
  buildWorkspaceMediaUrl,
  studioApi,
} from "../api.js";
import { useStudioPreferences } from "../i18n.js";
import { ChatMarkdown } from "./ChatMarkdown.js";

export interface CanvasXiaomeiDrawerProps {
  readonly projectId: string;
  readonly boardId: string;
  readonly board: CanonicalCanvasBoard | null;
  readonly cloudConnected: boolean;
  /** 从画布「发给小美」按钮传入的待引用图片节点列表 */
  readonly pendingReferenceIds?: readonly string[];
  readonly onConsumePendingReferenceIds?: () => void;
  readonly onRequestCloudSignIn?: () => void;
  /** 当小美自动将新生成的资产放到画布时触发刷新与可选定位 */
  readonly onBoardAssetsPlaced?: (elementIds: readonly string[]) => void;
  readonly onFocusCanvasElement?: (elementId: string) => void;
  readonly onRunningStateChange?: (running: boolean) => void;
  readonly onClose: () => void;
  /** 嵌入统一 CanvasCreationPanel 内部时隐藏外层边框与重复关闭头 */
  readonly embedded?: boolean;
  /** 当后端返回 403 桌面凭证未放行自主 Agent 时，提供一键切回 V2 专业直连模式的回调 */
  readonly onFallbackToV2Mode?: () => void;
}

const TOOL_LABELS_ZH: Readonly<Record<string, string>> = {
  generate_pixel_image: "像素画生成",
  generate_hd_image: "高清美术生成",
  general_image_generate: "参考图编辑 / 概念图",
  generate_animate: "序列帧动画生成",
  generate_character_multi_view: "角色多视图生成",
  generate_sound_effect: "游戏音效生成",
  generate_music: "背景音乐生成",
  generate_tileset: "地形瓦片图集生成",
  generate_texture: "无缝材质纹理生成",
  generate_pixel_isometric_tiles: "像素斜角瓦片生成",
  generate_hd_isometric_tiles: "高清斜角瓦片生成",
  remove_background: "智能透明去背",
  perfect_pixelate_image: "像素网格精修",
  resize_image: "分辨率缩放",
  image_infinite_loop: "无缝循环化",
  agent_ask_user: "确认创作细节",
  agent_finish: "汇总交付",
};

const TOOL_LABELS_EN: Readonly<Record<string, string>> = {
  generate_pixel_image: "Pixel Art Generation",
  generate_hd_image: "HD Asset Generation",
  general_image_generate: "Image Reference Edit",
  generate_animate: "Sprite Animation",
  generate_character_multi_view: "Character Multi-View",
  generate_sound_effect: "Sound Effect Generation",
  generate_music: "Background Music",
  generate_tileset: "Terrain Tileset",
  generate_texture: "Seamless Texture",
  generate_pixel_isometric_tiles: "Pixel Isometric Tiles",
  generate_hd_isometric_tiles: "HD Isometric Tiles",
  remove_background: "Remove Background",
  perfect_pixelate_image: "Pixelate Refine",
  resize_image: "Resize Image",
  image_infinite_loop: "Make Seamless Loop",
  agent_ask_user: "Clarify Details",
  agent_finish: "Deliver Assets",
};

export function CanvasXiaomeiDrawer(props: CanvasXiaomeiDrawerProps): React.ReactElement {
  const {
    projectId,
    boardId,
    board,
    cloudConnected,
    pendingReferenceIds,
    onConsumePendingReferenceIds,
    onRequestCloudSignIn,
    onBoardAssetsPlaced,
    onFocusCanvasElement,
    onRunningStateChange,
    onClose,
    embedded = false,
    onFallbackToV2Mode,
  } = props;
  const { dict, locale } = useStudioPreferences();
  const xm = dict.xiaomeiCanvas;

  const [state, setState] = useState<CanvasAgentState | null>(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [referenceIds, setReferenceIds] = useState<string[]>([]);
  const [refPickerOpen, setRefPickerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [localSettings, setLocalSettings] = useState<Partial<CanvasAgentSettings>>({});
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const boardImages = useMemo<readonly CanvasImageNode[]>(
    () => (board?.elements.filter((e): e is CanvasImageNode => e.type === "image") ?? []),
    [board?.elements],
  );

  // 合并从画布选中工具栏「发给小美」传来的参考图片节点
  useEffect(() => {
    if (!pendingReferenceIds || pendingReferenceIds.length === 0) return;
    setReferenceIds((prev) => [...new Set([...prev, ...pendingReferenceIds])].slice(0, 6));
    onConsumePendingReferenceIds?.();
  }, [onConsumePendingReferenceIds, pendingReferenceIds]);

  const loadAndHydrate = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const localRes = await studioApi.getCanvasAgentState(projectId, boardId);
      setState(localRes.state);
      if (cloudConnected) {
        const hydrated = await studioApi.hydrateCanvasAgent(projectId, boardId);
        setState(hydrated.state);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [boardId, cloudConnected, projectId]);

  useEffect(() => {
    void loadAndHydrate();
  }, [loadAndHydrate]);

  // 同步运行态给外层画布按钮脉动提示
  const isRunning = Boolean(state?.running);
  useEffect(() => {
    onRunningStateChange?.(isRunning);
  }, [isRunning, onRunningStateChange]);

  // 运行中每 1.2s 增量轮询事件，一旦有新资产自动上画布即刻通知画布刷新
  useEffect(() => {
    if (!state?.running) return;
    let disposed = false;
    let timer: number | null = null;
    const tick = async () => {
      if (disposed) return;
      try {
        const res = await studioApi.pollCanvasAgent(projectId, boardId);
        if (disposed) return;
        setState(res.state);
        if (res.newlyPlacedElementIds.length > 0) {
          onBoardAssetsPlaced?.(res.newlyPlacedElementIds);
        }
        if (res.state.running) {
          timer = window.setTimeout(() => void tick(), 1200);
        }
      } catch (err) {
        if (!disposed) {
          setError(err instanceof Error ? err.message : String(err));
          timer = window.setTimeout(() => void tick(), 2500);
        }
      }
    };
    timer = window.setTimeout(() => void tick(), 900);
    return () => {
      disposed = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [boardId, onBoardAssetsPlaced, projectId, state?.activeJobId, state?.running]);

  // 新消息到来自动滚到底部
  const msgCount = state?.messages.length ?? 0;
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgCount, state?.activity]);

  const effectiveSettings: CanvasAgentSettings = {
    qualityMode: localSettings.qualityMode ?? state?.settings.qualityMode ?? "standard",
    budgetCapCredits: localSettings.budgetCapCredits ?? state?.settings.budgetCapCredits ?? 200,
    autoExecuteTools: true,
    confirmPaidTools: false,
    generationSpeed: localSettings.generationSpeed ?? state?.settings.generationSpeed ?? "normal",
    responseLocale: locale,
  };

  const handleSendPrompt = async (overrideText?: string) => {
    const text = (overrideText ?? prompt).trim();
    if (!text || sending || state?.running) return;
    if (!cloudConnected) {
      onRequestCloudSignIn?.();
      return;
    }
    setSending(true);
    setError(null);
    try {
      const res = await studioApi.sendCanvasAgentMessage(projectId, boardId, {
        kind: "user_message",
        prompt: text,
        ...(referenceIds.length > 0 ? { referenceElementIds: referenceIds } : {}),
        settings: effectiveSettings,
        language: locale,
      });
      setState(res.state);
      if (!overrideText) setPrompt("");
      setReferenceIds([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  const handleSubmitAskUser = async (
    askMessageId: string,
    selectedOptionIds: readonly string[],
    freeText: string,
  ) => {
    if (sending || state?.running) return;
    setSending(true);
    setError(null);
    try {
      const res = await studioApi.sendCanvasAgentMessage(projectId, boardId, {
        kind: "ask_user_submission",
        askMessageId,
        selectedOptionIds,
        ...(freeText.trim() ? { freeText: freeText.trim() } : {}),
        settings: effectiveSettings,
        language: locale,
      });
      setState(res.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  const handleCancel = async () => {
    try {
      const res = await studioApi.cancelCanvasAgent(projectId, boardId);
      setState(res.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleNewThread = async () => {
    if (!cloudConnected || state?.running) return;
    setLoading(true);
    setError(null);
    try {
      const res = await studioApi.hydrateCanvasAgent(projectId, boardId, { newThread: true });
      setState(res.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleSwitchThread = async (threadId: string) => {
    if (!cloudConnected || state?.running) return;
    setLoading(true);
    setError(null);
    try {
      const res = await studioApi.hydrateCanvasAgent(projectId, boardId, { threadId });
      setState(res.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handlePlaceMediaAgain = async (media: CanvasAgentMediaPart) => {
    try {
      const res = await studioApi.placeCanvasAgentMedia(projectId, boardId, media);
      if (res.elementId) {
        onBoardAssetsPlaced?.([res.elementId]);
        onFocusCanvasElement?.(res.elementId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const resolveThumbUrl = (node: CanvasImageNode): string | null => {
    if (node.localCasSha256) return buildLocalCasMediaUrl(node.localCasSha256);
    if (node.workspaceBinding?.relativePath) {
      return buildWorkspaceMediaUrl(projectId, node.workspaceBinding.relativePath);
    }
    if (node.cloudThumbUrl) return buildCloudMediaProxyUrl(node.cloudThumbUrl);
    if (node.cloudMediaUrl) return buildCloudMediaProxyUrl(node.cloudMediaUrl);
    if (node.media.cloudAssetId) return buildCloudMediaProxyUrl(node.media.cloudAssetId);
    return null;
  };

  const starterPrompts = [
    xm.starterPixelHero,
    xm.starterHdIcons,
    xm.starterSfxPack,
    xm.starterBgm,
  ];

  return (
    <aside
      className={
        embedded
          ? "flex min-h-0 flex-1 flex-col overflow-hidden"
          : "flex h-full w-[360px] shrink-0 flex-col border-l"
      }
      style={{
        backgroundColor: "var(--ui-bg-surface)",
        borderColor: "var(--ui-border)",
      }}
    >
      {/* 顶栏：小美线程切换 / 新对话 / 参数设置（嵌入统一面板时精简为线程工具条） */}
      <header
        className="flex h-10 shrink-0 items-center justify-between gap-2 border-b px-3"
        style={{
          backgroundColor: embedded ? "var(--ui-bg-surface)" : "var(--ui-bg-app)",
          borderColor: "var(--ui-border)",
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          {!embedded ? (
            <span
              className="inline-grid h-6 w-6 shrink-0 place-items-center rounded-full"
              style={{
                backgroundColor: "var(--ui-accent-soft)",
                color: "var(--ui-accent)",
              }}
            >
              <Sparkles className="h-3.5 w-3.5" />
            </span>
          ) : null}
          <div className="min-w-0">
            <div
              className="truncate text-xs font-semibold"
              style={{ color: "var(--ui-text-primary)" }}
            >
              {xm.title}
            </div>
            {!embedded ? (
              <div
                className="truncate text-[10px]"
                style={{ color: "var(--ui-text-muted)" }}
              >
                {xm.subtitle}
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {state && state.threads.length > 1 ? (
            <select
              value={state.threadId ?? ""}
              disabled={state.running}
              onChange={(e) => void handleSwitchThread(e.target.value)}
              className="max-w-[96px] truncate rounded-md border px-1.5 py-0.5 text-[11px] outline-none"
              style={{
                backgroundColor: "var(--ui-bg-elevated)",
                borderColor: "var(--ui-border)",
                color: "var(--ui-text-secondary)",
              }}
            >
              {state.threads.map((t, idx) => (
                <option key={t.id} value={t.id}>
                  {t.title || `${xm.threadFallback} ${idx + 1}`}
                </option>
              ))}
            </select>
          ) : null}

          <button
            type="button"
            disabled={!cloudConnected || state?.running}
            onClick={() => void handleNewThread()}
            title={xm.newThreadBtn}
            className="inline-grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)] disabled:opacity-40"
            style={{ color: "var(--ui-text-secondary)" }}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen((v) => !v)}
            title={xm.settingsBtn}
            className="inline-grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)]"
            style={{
              backgroundColor: settingsOpen ? "var(--ui-accent-soft)" : undefined,
              color: settingsOpen ? "var(--ui-accent)" : "var(--ui-text-secondary)",
            }}
          >
            <Settings2 className="h-3.5 w-3.5" />
          </button>
          {!embedded ? (
            <button
              type="button"
              onClick={onClose}
              title={xm.closeBtn}
              className="inline-grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)]"
              style={{ color: "var(--ui-text-secondary)" }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      </header>

      {/* 可折叠运行参数条（画质 / 速度 / 预算上限） */}
      {settingsOpen ? (
        <div
          className="grid grid-cols-3 gap-2 border-b px-3 py-2 text-[11px]"
          style={{
            backgroundColor: "var(--ui-bg-elevated)",
            borderColor: "var(--ui-border)",
          }}
        >
          <label className="space-y-1">
            <span className="block opacity-70">{xm.qualityLabel}</span>
            <select
              value={effectiveSettings.qualityMode}
              onChange={(e) =>
                setLocalSettings((prev) => ({
                  ...prev,
                  qualityMode: e.target.value as CanvasAgentSettings["qualityMode"],
                }))
              }
              className="w-full rounded border px-1.5 py-1 text-[11px] outline-none"
              style={{
                backgroundColor: "var(--ui-bg-surface)",
                borderColor: "var(--ui-border-strong)",
                color: "var(--ui-text-primary)",
              }}
            >
              <option value="quick">{xm.qualityQuick}</option>
              <option value="standard">{xm.qualityStandard}</option>
              <option value="thorough">{xm.qualityThorough}</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="block opacity-70">{xm.speedLabel}</span>
            <select
              value={effectiveSettings.generationSpeed}
              onChange={(e) =>
                setLocalSettings((prev) => ({
                  ...prev,
                  generationSpeed: e.target.value as CanvasAgentSettings["generationSpeed"],
                }))
              }
              className="w-full rounded border px-1.5 py-1 text-[11px] outline-none"
              style={{
                backgroundColor: "var(--ui-bg-surface)",
                borderColor: "var(--ui-border-strong)",
                color: "var(--ui-text-primary)",
              }}
            >
              <option value="normal">{xm.speedNormal}</option>
              <option value="fast">{xm.speedFast}</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="block opacity-70">{xm.budgetLabel}</span>
            <select
              value={effectiveSettings.budgetCapCredits}
              onChange={(e) =>
                setLocalSettings((prev) => ({
                  ...prev,
                  budgetCapCredits: Number(e.target.value) as CanvasAgentSettings["budgetCapCredits"],
                }))
              }
              className="w-full rounded border px-1.5 py-1 text-[11px] outline-none"
              style={{
                backgroundColor: "var(--ui-bg-surface)",
                borderColor: "var(--ui-border-strong)",
                color: "var(--ui-text-primary)",
              }}
            >
              <option value={50}>50</option>
              <option value={100}>100</option>
              <option value={200}>200</option>
              <option value={500}>500</option>
            </select>
          </label>
        </div>
      ) : null}

      {/* 未登录云账号提示条 */}
      {!cloudConnected ? (
        <div
          className="flex items-center justify-between gap-2 border-b px-3 py-2 text-xs"
          style={{
            backgroundColor: "var(--ui-bg-elevated)",
            borderColor: "var(--ui-border)",
          }}
        >
          <span style={{ color: "var(--ui-text-secondary)" }}>{xm.signInPrompt}</span>
          <button
            type="button"
            onClick={onRequestCloudSignIn}
            className="shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
            style={{
              backgroundColor: "var(--ui-accent)",
              color: "var(--ui-accent-fg)",
            }}
          >
            {xm.signInBtn}
          </button>
        </div>
      ) : null}

      {/* 对话时间线主体 */}
      <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto px-3 py-3 text-xs">
        {loading && (!state || state.messages.length === 0) ? (
          <div
            className="flex items-center justify-center gap-2 py-8"
            style={{ color: "var(--ui-text-muted)" }}
          >
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>{xm.loading}</span>
          </div>
        ) : !state || state.messages.length === 0 ? (
          <div className="space-y-3 py-4">
            <div className="text-center">
              <div
                className="mx-auto mb-2 inline-grid h-10 w-10 place-items-center rounded-2xl"
                style={{
                  backgroundColor: "var(--ui-accent-soft)",
                  color: "var(--ui-accent)",
                }}
              >
                <Sparkles className="h-5 w-5" />
              </div>
              <div
                className="text-[13px] font-semibold"
                style={{ color: "var(--ui-text-primary)" }}
              >
                {xm.emptyTitle}
              </div>
              <p
                className="mt-1 text-[11.5px] leading-relaxed"
                style={{ color: "var(--ui-text-secondary)" }}
              >
                {xm.emptyDesc}
              </p>
            </div>
            <div className="space-y-1.5">
              {starterPrompts.map((item) => (
                <button
                  key={item}
                  type="button"
                  disabled={!cloudConnected || sending}
                  onClick={() => void handleSendPrompt(item)}
                  className="block w-full rounded-xl border px-3 py-2 text-left text-[11.5px] leading-snug transition-colors hover:bg-[var(--ui-bg-hover)] disabled:opacity-45"
                  style={{
                    backgroundColor: "var(--ui-bg-elevated)",
                    borderColor: "var(--ui-border)",
                    color: "var(--ui-text-primary)",
                  }}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
        ) : (
          state.messages.map((msg) => (
            <XiaomeiMessageItem
              key={msg.id}
              message={msg}
              locale={locale}
              disabled={sending || state.running}
              onSubmitAsk={handleSubmitAskUser}
              onFocusCanvasElement={onFocusCanvasElement}
              onPlaceMediaAgain={(m) => void handlePlaceMediaAgain(m)}
            />
          ))
        )}

        {/* 运行中实时进度提示条 */}
        {state?.running ? (
          <div
            className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[11.5px]"
            style={{
              backgroundColor: "var(--ui-bg-elevated)",
              borderColor: "var(--ui-border-strong)",
            }}
          >
            <div className="flex min-w-0 items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" style={{ color: "var(--ui-accent)" }} />
              <span className="truncate" style={{ color: "var(--ui-text-primary)" }}>
                {state.activity || xm.workingFallback}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleCancel()}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] hover:bg-[var(--ui-bg-hover)]"
              style={{
                borderColor: "var(--ui-border-strong)",
                color: "var(--ui-danger)",
              }}
            >
              <Square className="h-2.5 w-2.5 fill-current" />
              <span>{xm.stopBtn}</span>
            </button>
          </div>
        ) : null}

        {error ? (() => {
          const isScope403 =
            error.includes("(403)") ||
            error.includes("does not have permission") ||
            error.includes("insufficient_scope");
          return (
            <div
              className="space-y-2 rounded-xl border px-3 py-2.5 text-[11.5px]"
              style={{
                borderColor: isScope403 ? "var(--ui-warning)" : "var(--ui-danger)",
                color: isScope403 ? "var(--ui-text-primary)" : "var(--ui-danger)",
                backgroundColor: "var(--ui-bg-elevated)",
              }}
            >
              {isScope403 ? (
                <>
                  <div className="font-semibold" style={{ color: "var(--ui-warning)" }}>
                    {locale === "en"
                      ? "Autonomous Agent endpoint not yet enabled for desktop tokens (403)"
                      : "当前云端尚未为桌面凭证放行自主 Agent 路由 (403)"}
                  </div>
                  <p className="text-[11px] leading-relaxed opacity-85">
                    {locale === "en"
                      ? "Your cloud server needs the latest desktop-scope allowlist deployment for /agent/messages. Meanwhile, all direct V2 creation modes (Pixel, HD, Edit, Audio, Map, UI) already work right now."
                      : "云端服务需要部署最新桌面 Scope 白名单后才支持小美自主对话。你现在可以直接切回专业 V2 直连模式（像素 / 高清 / 改图 / 地图 / 音效）立即创作上画布。"}
                  </p>
                  {onFallbackToV2Mode ? (
                    <button
                      type="button"
                      onClick={onFallbackToV2Mode}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                      style={{
                        backgroundColor: "var(--ui-accent)",
                        color: "var(--ui-accent-fg)",
                      }}
                    >
                      <Sparkles className="h-3 w-3" />
                      <span>
                        {locale === "en"
                          ? "Switch to Direct V2 Mode"
                          : "一键切到 V2 专业生图模式"}
                      </span>
                    </button>
                  ) : null}
                </>
              ) : (
                error
              )}
            </div>
          );
        })() : null}
      </div>

      {/* 底部输入区：画布参考图胶囊 + 选取画布图片弹层 + 多行输入框 */}
      <div
        className="shrink-0 border-t p-2.5"
        style={{
          backgroundColor: "var(--ui-bg-app)",
          borderColor: "var(--ui-border)",
        }}
      >
        {/* 已附加的画布参考图列表 */}
        {referenceIds.length > 0 ? (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {referenceIds.map((id) => {
              const node = boardImages.find((n) => n.id === id);
              const thumb = node ? resolveThumbUrl(node) : null;
              return (
                <span
                  key={id}
                  className="inline-flex items-center gap-1.5 rounded-lg border py-0.5 pr-1.5 pl-1 text-[11px]"
                  style={{
                    backgroundColor: "var(--ui-bg-elevated)",
                    borderColor: "var(--ui-border-strong)",
                    color: "var(--ui-text-primary)",
                  }}
                >
                  {thumb ? (
                    <img
                      src={thumb}
                      alt=""
                      className="h-5 w-5 rounded object-cover"
                      style={{
                        imageRendering:
                          node?.presentation.sampling === "nearest" ? "pixelated" : "auto",
                      }}
                    />
                  ) : null}
                  <span className="max-w-[96px] truncate">{node?.title ?? id}</span>
                  <button
                    type="button"
                    onClick={() => setReferenceIds((prev) => prev.filter((x) => x !== id))}
                    className="rounded p-0.5 hover:bg-[var(--ui-bg-hover)]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              );
            })}
          </div>
        ) : null}

        {/* 可折叠画布图片引用选择器 */}
        {refPickerOpen ? (
          <div
            className="mb-2 max-h-36 overflow-y-auto rounded-xl border p-2"
            style={{
              backgroundColor: "var(--ui-bg-surface)",
              borderColor: "var(--ui-border-strong)",
            }}
          >
            <div
              className="mb-1.5 flex items-center justify-between text-[10.5px]"
              style={{ color: "var(--ui-text-muted)" }}
            >
              <span>{xm.pickRefTitle}</span>
              <button type="button" onClick={() => setRefPickerOpen(false)}>
                <X className="h-3 w-3" />
              </button>
            </div>
            {boardImages.length === 0 ? (
              <div className="py-2 text-center text-[11px] opacity-65">{xm.pickRefEmpty}</div>
            ) : (
              <div className="grid grid-cols-4 gap-1.5">
                {boardImages.map((node) => {
                  const picked = referenceIds.includes(node.id);
                  const thumb = resolveThumbUrl(node);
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
                      className="relative flex aspect-square flex-col items-center justify-center overflow-hidden rounded-lg border"
                      style={{
                        borderColor: picked ? "var(--ui-accent)" : "var(--ui-border)",
                        backgroundColor: "var(--ui-bg-elevated)",
                      }}
                      title={node.title ?? node.id}
                    >
                      {thumb ? (
                        <img
                          src={thumb}
                          alt=""
                          className="h-full w-full object-contain"
                          style={{
                            imageRendering:
                              node.presentation.sampling === "nearest" ? "pixelated" : "auto",
                          }}
                        />
                      ) : (
                        <span className="truncate px-1 text-[9px]">{node.title ?? node.id}</span>
                      )}
                      {picked ? (
                        <span
                          className="absolute top-0.5 right-0.5 inline-grid h-4 w-4 place-items-center rounded-full"
                          style={{
                            backgroundColor: "var(--ui-accent)",
                            color: "var(--ui-accent-fg)",
                          }}
                        >
                          <Check className="h-2.5 w-2.5" />
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}

        <div
          className="rounded-xl border p-2"
          style={{
            backgroundColor: "var(--ui-bg-surface)",
            borderColor: "var(--ui-border-strong)",
          }}
        >
          <textarea
            rows={2}
            value={prompt}
            disabled={sending || state?.running}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void handleSendPrompt();
              }
            }}
            placeholder={xm.inputPlaceholder}
            className="w-full resize-none bg-transparent text-xs outline-none"
            style={{ color: "var(--ui-text-primary)" }}
          />
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setRefPickerOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] hover:bg-[var(--ui-bg-hover)]"
              style={{ color: "var(--ui-text-secondary)" }}
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span>{xm.attachRefBtn}</span>
            </button>
            <button
              type="button"
              disabled={sending || Boolean(state?.running) || !prompt.trim()}
              onClick={() => void handleSendPrompt()}
              className="inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold disabled:opacity-40"
              style={{
                backgroundColor: "var(--ui-accent)",
                color: "var(--ui-accent-fg)",
              }}
            >
              {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              <span>{xm.sendBtn}</span>
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}

function XiaomeiMessageItem(props: {
  readonly message: CanvasAgentMessage;
  readonly locale: "zh-CN" | "en";
  readonly disabled: boolean;
  readonly onSubmitAsk: (askMessageId: string, selectedOptionIds: readonly string[], freeText: string) => void;
  readonly onFocusCanvasElement?: (elementId: string) => void;
  readonly onPlaceMediaAgain: (media: CanvasAgentMediaPart) => void;
}): React.ReactElement {
  const { message, locale, disabled, onSubmitAsk, onFocusCanvasElement, onPlaceMediaAgain } = props;
  const { dict } = useStudioPreferences();
  const xm = dict.xiaomeiCanvas;

  if (message.role === "user") {
    return (
      <div className="flex flex-col items-end gap-1.5">
        {message.attachments && message.attachments.length > 0 ? (
          <div className="flex flex-wrap justify-end gap-1.5">
            {message.attachments.map((att, idx) => {
              const src = att.localCasSha256
                ? buildLocalCasMediaUrl(att.localCasSha256)
                : att.previewUrl
                  ? buildCloudMediaProxyUrl(att.previewUrl)
                  : null;
              return src ? (
                <img
                  key={`${att.label}_${idx}`}
                  src={src}
                  alt={att.label}
                  className="h-12 w-12 rounded-lg border object-contain"
                  style={{
                    borderColor: "var(--ui-border-strong)",
                    backgroundColor: "var(--ui-bg-elevated)",
                  }}
                />
              ) : null;
            })}
          </div>
        ) : null}
        <div
          className="max-w-[88%] rounded-2xl rounded-tr-sm px-3 py-2 whitespace-pre-wrap leading-relaxed"
          style={{
            backgroundColor: "var(--ui-accent)",
            color: "var(--ui-accent-fg)",
          }}
        >
          {message.text}
        </div>
      </div>
    );
  }

  if (message.role === "tool") {
    const labelMap = locale === "en" ? TOOL_LABELS_EN : TOOL_LABELS_ZH;
    const friendlyTool = labelMap[message.toolName] ?? message.toolName;
    return (
      <div
        className="rounded-xl border px-2.5 py-2"
        style={{
          backgroundColor: "var(--ui-bg-elevated)",
          borderColor: "var(--ui-border)",
        }}
      >
        <div className="flex items-center gap-1.5 text-[11px] font-medium">
          {message.status === "running" ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" style={{ color: "var(--ui-accent)" }} />
          ) : message.status === "completed" ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--ui-success)" }} />
          ) : (
            <Wrench className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--ui-danger)" }} />
          )}
          <span style={{ color: "var(--ui-text-primary)" }}>{friendlyTool}</span>
        </div>
        {message.summary ? (
          <div className="mt-1 text-[11px] opacity-80" style={{ color: "var(--ui-text-secondary)" }}>
            {message.summary}
          </div>
        ) : null}
        {message.media && message.media.length > 0 ? (
          <XiaomeiMediaGrid
            items={message.media}
            onFocusCanvasElement={onFocusCanvasElement}
            onPlaceMediaAgain={onPlaceMediaAgain}
          />
        ) : null}
      </div>
    );
  }

  if (message.role === "ask") {
    return (
      <XiaomeiAskCard
        message={message}
        disabled={disabled}
        onSubmit={(ids, freeText) => onSubmitAsk(message.id, ids, freeText)}
      />
    );
  }

  if (message.role === "status") {
    return (
      <div
        className="rounded-xl border px-3 py-1.5 text-[11px]"
        style={{
          borderColor: message.kind === "error" ? "var(--ui-danger)" : "var(--ui-border)",
          color: message.kind === "error" ? "var(--ui-danger)" : "var(--ui-text-muted)",
          backgroundColor: "var(--ui-bg-elevated)",
        }}
      >
        {message.text}
      </div>
    );
  }

  return (
    <div
      className="rounded-2xl rounded-tl-sm border px-3 py-2"
      style={{
        backgroundColor: "var(--ui-bg-elevated)",
        borderColor: "var(--ui-border)",
        color: "var(--ui-text-primary)",
      }}
    >
      {message.text ? <ChatMarkdown text={message.text} /> : null}
      {message.media && message.media.length > 0 ? (
        <XiaomeiMediaGrid
          items={message.media}
          onFocusCanvasElement={onFocusCanvasElement}
          onPlaceMediaAgain={onPlaceMediaAgain}
        />
      ) : null}
      {!message.text && (!message.media || message.media.length === 0) ? (
        <span className="opacity-60">{xm.doneFallback}</span>
      ) : null}
    </div>
  );
}

function XiaomeiAskCard(props: {
  readonly message: Extract<CanvasAgentMessage, { role: "ask" }>;
  readonly disabled: boolean;
  readonly onSubmit: (selectedOptionIds: readonly string[], freeText: string) => void;
}): React.ReactElement {
  const { message, disabled, onSubmit } = props;
  const { dict } = useStudioPreferences();
  const xm = dict.xiaomeiCanvas;
  const [selected, setSelected] = useState<string[]>([]);
  const [freeText, setFreeText] = useState("");
  const locked = disabled || message.answered;

  const toggle = (id: string) => {
    if (locked) return;
    setSelected((prev) =>
      message.multiSelect
        ? prev.includes(id)
          ? prev.filter((x) => x !== id)
          : [...prev, id]
        : prev.includes(id)
          ? []
          : [id],
    );
  };

  return (
    <div
      className="rounded-2xl border p-3"
      style={{
        backgroundColor: "var(--ui-bg-elevated)",
        borderColor: message.answered ? "var(--ui-border)" : "var(--ui-accent)",
      }}
    >
      <div className="text-xs font-medium leading-relaxed" style={{ color: "var(--ui-text-primary)" }}>
        {message.prompt}
      </div>
      {message.options.length > 0 ? (
        <div className="mt-2 space-y-1.5">
          {message.options.map((opt) => {
            const isSel = selected.includes(opt.id);
            return (
              <button
                key={opt.id}
                type="button"
                disabled={locked}
                onClick={() => toggle(opt.id)}
                className="flex w-full items-start gap-2 rounded-xl border px-2.5 py-2 text-left transition-colors disabled:opacity-60"
                style={{
                  backgroundColor: isSel ? "var(--ui-accent-soft)" : "var(--ui-bg-surface)",
                  borderColor: isSel ? "var(--ui-accent)" : "var(--ui-border)",
                  color: "var(--ui-text-primary)",
                }}
              >
                <div className="min-w-0 flex-1">
                  <div className="text-[11.5px] font-medium">{opt.label}</div>
                  {opt.description ? (
                    <div className="mt-0.5 text-[10.5px] opacity-75">{opt.description}</div>
                  ) : null}
                </div>
                {isSel ? <Check className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--ui-accent)" }} /> : null}
              </button>
            );
          })}
        </div>
      ) : null}

      {message.allowFreeText && !message.answered ? (
        <input
          type="text"
          disabled={locked}
          value={freeText}
          onChange={(e) => setFreeText(e.target.value)}
          placeholder={xm.askFreeTextPlaceholder}
          className="mt-2 w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
          style={{
            backgroundColor: "var(--ui-bg-surface)",
            borderColor: "var(--ui-border-strong)",
            color: "var(--ui-text-primary)",
          }}
        />
      ) : null}

      {!message.answered ? (
        <button
          type="button"
          disabled={locked || (selected.length === 0 && !freeText.trim())}
          onClick={() => onSubmit(selected, freeText)}
          className="mt-2.5 w-full rounded-xl py-1.5 text-xs font-semibold disabled:opacity-40"
          style={{
            backgroundColor: "var(--ui-accent)",
            color: "var(--ui-accent-fg)",
          }}
        >
          {xm.askSubmitBtn}
        </button>
      ) : (
        <div className="mt-2 text-[10.5px] opacity-60">{xm.askAnsweredBadge}</div>
      )}
    </div>
  );
}

/** 对齐网页版聊天结果网格：固定正方形圆角缩略图 + 像素临近采样 + 音频内联试听 + 画布定位/再放一张 */
function XiaomeiMediaGrid(props: {
  readonly items: readonly CanvasAgentMediaPart[];
  readonly onFocusCanvasElement?: (elementId: string) => void;
  readonly onPlaceMediaAgain: (media: CanvasAgentMediaPart) => void;
}): React.ReactElement {
  const { items, onFocusCanvasElement, onPlaceMediaAgain } = props;
  const { dict } = useStudioPreferences();
  const xm = dict.xiaomeiCanvas;
  const [playingUrl, setPlayingUrl] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
      audioRef.current = null;
    };
  }, []);

  const resolveMediaSrc = (m: CanvasAgentMediaPart): string => {
    if (m.localCasSha256) return buildLocalCasMediaUrl(m.localCasSha256);
    return buildCloudMediaProxyUrl(m.downloadUrl || m.url);
  };

  return (
    <div className="mt-2 grid grid-cols-3 gap-1.5">
      {items.map((item, idx) => {
        const src = resolveMediaSrc(item);
        return (
          <div
            key={`${item.assetId ?? item.url}_${idx}`}
            className="group relative flex flex-col overflow-hidden rounded-xl border"
            style={{
              backgroundColor: "var(--ui-bg-canvas)",
              borderColor: "var(--ui-border-strong)",
            }}
          >
            {item.kind === "image" ? (
              <div className="aspect-square w-full overflow-hidden">
                <img
                  src={src}
                  alt={item.label ?? "Asset"}
                  className="h-full w-full object-contain"
                  style={{
                    imageRendering: item.renderingMode === "pixelated" ? "pixelated" : "auto",
                  }}
                />
              </div>
            ) : item.kind === "audio" ? (
              <button
                type="button"
                onClick={() => {
                  if (playingUrl === src) {
                    audioRef.current?.pause();
                    setPlayingUrl(null);
                    return;
                  }
                  audioRef.current?.pause();
                  const player = new Audio(src);
                  audioRef.current = player;
                  setPlayingUrl(src);
                  player.onended = () => setPlayingUrl(null);
                  player.onerror = () => setPlayingUrl(null);
                  void player.play().catch(() => setPlayingUrl(null));
                }}
                className="flex aspect-square w-full flex-col items-center justify-center gap-1 p-2"
                style={{ color: "var(--ui-accent)" }}
              >
                {playingUrl === src ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
                <Volume2 className="h-3.5 w-3.5 opacity-70" />
                <span className="max-w-full truncate text-[10px]">
                  {item.label || "Audio"}
                </span>
              </button>
            ) : (
              <video src={src} controls className="aspect-square w-full object-cover" />
            )}

            <div
              className="flex items-center justify-between gap-1 border-t px-1.5 py-1 text-[10px]"
              style={{
                backgroundColor: "var(--ui-bg-surface)",
                borderColor: "var(--ui-border)",
              }}
            >
              {item.placedElementId && onFocusCanvasElement ? (
                <button
                  type="button"
                  onClick={() => onFocusCanvasElement(item.placedElementId!)}
                  className="inline-flex items-center gap-0.5 truncate hover:underline"
                  style={{ color: "var(--ui-success)" }}
                  title={xm.locateOnCanvasBtn}
                >
                  <Crosshair className="h-2.5 w-2.5 shrink-0" />
                  <span className="truncate">{xm.placedBadge}</span>
                </button>
              ) : (
                <span className="truncate opacity-65">{item.label || item.kind}</span>
              )}
              <button
                type="button"
                onClick={() => onPlaceMediaAgain(item)}
                title={xm.placeAgainBtn}
                className="shrink-0 rounded p-0.5 hover:bg-[var(--ui-bg-hover)]"
                style={{ color: "var(--ui-accent)" }}
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
