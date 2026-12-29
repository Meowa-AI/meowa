// 智能游戏实时预览面板：按项目文件结构自动识别 Web / Godot 预览类型，支持手动切换与自定义 URL 预览（含悬浮窗与诊断桥）
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Compass,
  Download,
  ExternalLink,
  Gamepad2,
  Globe,
  Link2,
  Loader2,
  PanelRight,
  PictureInPicture2,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  Wrench,
} from "lucide-react";
import { isProjectTrustedToRun, type ProjectState } from "../../shared/contracts.js";
import type { GameTuningStateView } from "../../shared/game-tuning.js";
import type {
  GodotDiagnosticEntry,
  GodotPreviewMode,
  GodotPreviewStatus,
} from "../../shared/godot.js";
import type { OptionalModuleStatus } from "../../shared/modules-contract.js";
import type {
  GamePreviewTargetType,
  ProjectPreviewAnalysis,
} from "../../shared/preview-analysis.js";
import type { WebPreviewServerMode, WebPreviewStatus } from "../../shared/web-preview.js";
import { resolveGodotStreamWsUrl, studioApi } from "../api.js";
import { GodotCanvasViewport } from "../godot/GodotCanvasViewport.js";
import { GodotNativeViewport } from "../godot/GodotNativeViewport.js";
import { useStudioPreferences } from "../i18n.js";
import { FloatingPreviewShell } from "./FloatingPreviewShell.js";
import { PopoverMenu } from "./PopoverMenu.js";
import {
  formatPreviewUrlLabel,
  normalizePreviewUrl,
  type PreviewModePreference,
} from "./workbench-tabs.js";

export interface LivePreviewPanelProps {
  readonly project: ProjectState;
  readonly visible: boolean;
  readonly workspaceRevision: number;
  /** 初始预览类型偏好（auto=自动根据项目分析，也可由外层指定 web / godot / url） */
  readonly initialModePreference?: PreviewModePreference;
  /** 自定义 URL 模式初始地址 */
  readonly initialCustomUrl?: string;
  /** 可选外部缓存的项目分析快照（省略时组件内部自动请求） */
  readonly analysisOverride?: ProjectPreviewAnalysis | null;
  /** 外部缓存分析是否正在加载（用于加载期间展示「正在分析」而非短暂闪烁「未检测到」） */
  readonly analysisLoading?: boolean;
  /** 预览有效类型或目标 URL 变化时同步给标签栏显示 */
  readonly onMetaChange?: (meta: {
    readonly effectiveType: GamePreviewTargetType | "none";
    readonly modePreference: PreviewModePreference;
    readonly customUrl?: string;
    readonly label?: string;
  }) => void;
  /** 悬浮窗形态变化回调：工作台据此在切走预览页签时依然保持悬浮窗可见 */
  readonly onFloatingChange?: (floating: boolean) => void;
  /** 用户在悬浮窗点击「收回面板」时通知宿主同步展开右侧工作台 */
  readonly onDockToWorkbench?: () => void;
}

export function LivePreviewPanel(props: LivePreviewPanelProps): React.ReactElement {
  const {
    project,
    visible,
    workspaceRevision,
    initialModePreference = "auto",
    initialCustomUrl = "",
    analysisOverride,
    analysisLoading = false,
    onMetaChange,
    onFloatingChange,
    onDockToWorkbench,
  } = props;
  const { dict, locale } = useStudioPreferences();

  const nativeBridge =
    typeof window !== "undefined" ? window.meowaDesktop?.godotWindow : undefined;
  const nativeSupported = Boolean(nativeBridge?.supported);

  // 自动分析结果与用户手动覆盖偏好
  const [localAnalysis, setLocalAnalysis] = useState<ProjectPreviewAnalysis | null>(null);
  const [analyzing, setAnalyzing] = useState<boolean>(analysisOverride === undefined);
  const analysis = analysisOverride !== undefined ? analysisOverride : localAnalysis;

  const [modePreference, setModePreference] = useState<PreviewModePreference>(initialModePreference);
  const [customUrlInput, setCustomUrlInput] = useState<string>(initialCustomUrl);
  const [activeCustomUrl, setActiveCustomUrl] = useState<string>(() =>
    normalizePreviewUrl(initialCustomUrl) ?? "",
  );
  const [customUrlReloadNonce, setCustomUrlReloadNonce] = useState(0);

  // 类型选择下拉菜单与 Web 高级选项弹层
  const [typeMenuOpen, setTypeMenuOpen] = useState(false);
  const typeMenuAnchorRef = useRef<HTMLDivElement | null>(null);
  const [webOptionsOpen, setWebOptionsOpen] = useState(false);
  const webOptionsAnchorRef = useRef<HTMLDivElement | null>(null);

  // Web 高级选项（收纳在齿轮弹层中，不再常驻挤占主工具栏）
  const [webServerModePref, setWebServerModePref] = useState<"auto" | WebPreviewServerMode>("auto");
  const [webStaticDirOverride, setWebStaticDirOverride] = useState("");
  const [coopCoep, setCoopCoep] = useState(false);

  // Godot 与 Web 运行态快照
  const [godotMode, setGodotMode] = useState<GodotPreviewMode>(() =>
    nativeSupported ? "native-hwnd" : "stream",
  );
  const [godotStatus, setGodotStatus] = useState<GodotPreviewStatus | null>(null);
  const [godotDiagnostics, setGodotDiagnostics] = useState<readonly GodotDiagnosticEntry[]>([]);
  const [godotModule, setGodotModule] = useState<OptionalModuleStatus | null>(null);
  const [webStatus, setWebStatus] = useState<WebPreviewStatus | null>(null);

  const [busy, setBusy] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<{
    readonly kind: "error" | "success";
    readonly text: string;
  } | null>(null);
  const [showConsole, setShowConsole] = useState(false);
  const [showTuning, setShowTuning] = useState(false);
  const [tuningState, setTuningState] = useState<GameTuningStateView | null>(null);
  // 悬浮窗形态：预览画面脱离面板，置顶浮在整个界面之上，可拖动与八方向缩放
  const [floating, setFloating] = useState(false);
  const [floatingLayoutKey, setFloatingLayoutKey] = useState("docked");

  // 解析当前生效的预览类型（加载分析期间保持 analyzing 态，绝不误闪 Godot 或「未检测到」）
  const isAnalyzing = analysisOverride !== undefined ? analysisLoading : analyzing;
  const effectiveType: GamePreviewTargetType | "none" | "analyzing" =
    modePreference !== "auto"
      ? modePreference
      : analysis
        ? analysis.recommendedType
        : isAnalyzing
          ? "analyzing"
          : "none";

  // 当外层未提供 analysisOverride 时，自行请求只读项目分析接口
  useEffect(() => {
    if (analysisOverride !== undefined) {
      setAnalyzing(false);
      return;
    }
    let cancelled = false;
    setAnalyzing(true);
    void studioApi
      .getPreviewAnalysis(project.id)
      .then((res) => {
        if (!cancelled) setLocalAnalysis(res);
      })
      .catch(() => {
        if (!cancelled) setLocalAnalysis(null);
      })
      .finally(() => {
        if (!cancelled) setAnalyzing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [analysisOverride, project.id, workspaceRevision]);

  // 响应外部请求强制切到某种初始偏好（例如画布 scene-entry 跳转或 URL 导航）
  useEffect(() => {
    setModePreference(initialModePreference);
  }, [initialModePreference]);

  useEffect(() => {
    if (!initialCustomUrl) return;
    setCustomUrlInput(initialCustomUrl);
    const normalized = normalizePreviewUrl(initialCustomUrl);
    if (normalized) setActiveCustomUrl(normalized);
  }, [initialCustomUrl]);

  // 切换项目时重置报错与悬浮态
  useEffect(() => {
    setBannerMsg(null);
    setFloating(false);
  }, [project.id]);

  // 将当前有效预览类型和标题同步给标签栏
  const onMetaChangeRef = useRef(onMetaChange);
  onMetaChangeRef.current = onMetaChange;
  useEffect(() => {
    if (effectiveType === "analyzing") return;
    let label: string | undefined;
    if (effectiveType === "url" && activeCustomUrl) {
      label = formatPreviewUrlLabel(activeCustomUrl);
    } else if (effectiveType === "web" && analysis?.web.frameworkLabel) {
      label = `${dict.workbench.tabPreview} · ${analysis.web.frameworkLabel}`;
    } else if (effectiveType === "godot") {
      label = `${dict.workbench.tabPreview} · Godot`;
    } else {
      label = dict.workbench.tabPreview;
    }
    onMetaChangeRef.current?.({
      effectiveType,
      modePreference,
      ...(activeCustomUrl ? { customUrl: activeCustomUrl } : {}),
      label,
    });
  }, [
    activeCustomUrl,
    analysis?.web.frameworkLabel,
    dict.workbench.tabPreview,
    effectiveType,
    modePreference,
  ]);

  // 把悬浮状态同步给工作台；卸载时复位，避免残留隐藏策略
  const onFloatingChangeRef = useRef(onFloatingChange);
  onFloatingChangeRef.current = onFloatingChange;
  const onDockToWorkbenchRef = useRef(onDockToWorkbench);
  onDockToWorkbenchRef.current = onDockToWorkbench;
  useEffect(() => {
    onFloatingChangeRef.current?.(floating);
  }, [floating]);
  useEffect(() => () => onFloatingChangeRef.current?.(false), []);

  const handleDockBack = useCallback(() => {
    setFloating(false);
    onDockToWorkbenchRef.current?.();
  }, []);

  // 按需拉取当前生效引擎的状态（Web 项目不产生多余 Godot 轮询，自定义 URL 模式零引擎轮询）
  const refreshStatuses = useCallback(async () => {
    if (effectiveType === "analyzing" || effectiveType === "url") return;
    try {
      const needGodot =
        effectiveType === "godot" ||
        (godotStatus !== null && godotStatus.lifecycleState !== "stopped");
      const needWeb =
        effectiveType === "web" ||
        webStatus?.state === "running" ||
        webStatus?.state === "starting";
      const [gStatus, gDiag, wStatus, tState, gMod] = await Promise.all([
        needGodot ? studioApi.getGodotStatus(project.id) : Promise.resolve(null),
        needGodot ? studioApi.getGodotDiagnostics(project.id, 80) : Promise.resolve(null),
        needWeb ? studioApi.getWebPreviewStatus(project.id) : Promise.resolve(null),
        needGodot || needWeb
          ? studioApi.getGameTuning(project.id).catch(() => null)
          : Promise.resolve(null),
        needGodot
          ? studioApi.getOptionalModule("godot-engine").catch(() => null)
          : Promise.resolve(null),
      ]);
      if (gStatus) setGodotStatus(gStatus);
      if (gDiag) setGodotDiagnostics(gDiag.entries);
      if (wStatus) setWebStatus(wStatus);
      if (gMod) setGodotModule(gMod.module);
      if (tState) setTuningState(tState);
    } catch {
      // 忽略瞬时轮询波动
    }
  }, [effectiveType, godotStatus?.lifecycleState, project.id, webStatus?.state]);

  // 监听 Godot 引擎按需下载进度（仅当处于 Godot 模式时响应刷新）
  useEffect(() => {
    return studioApi.subscribeEvents((evt) => {
      if (evt.type !== "module.updated" || evt.moduleId !== "godot-engine") return;
      void studioApi
        .getOptionalModule("godot-engine")
        .then((res) => setGodotModule(res.module))
        .catch(() => undefined);
      if (evt.state === "installed") {
        setBannerMsg({ kind: "success", text: dict.optionalModules.inlineGodotReadyNotice });
        void refreshStatuses();
      }
    });
  }, [dict.optionalModules.inlineGodotReadyNotice, refreshStatuses]);

  useEffect(() => {
    void refreshStatuses();
  }, [refreshStatuses, workspaceRevision]);

  const anyPreviewActive =
    webStatus?.state === "running" ||
    webStatus?.state === "starting" ||
    (godotStatus !== null && godotStatus.lifecycleState !== "stopped");

  useEffect(() => {
    if (!visible || effectiveType === "url" || effectiveType === "none") return undefined;
    const intervalMs = anyPreviewActive ? 3000 : 10_000;
    const timer = window.setInterval(() => {
      void refreshStatuses();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [visible, anyPreviewActive, effectiveType, refreshStatuses]);

  // ---- Godot 控制逻辑 ----
  const handleRunGodot = async (overrideMode?: GodotPreviewMode) => {
    setBusy(true);
    setBannerMsg(null);
    try {
      const targetMode = overrideMode ?? godotMode;
      const status = await studioApi.startGodotPreview(project.id, {
        mode: targetMode,
        detached: targetMode === "detached",
        locale,
      });
      setGodotStatus(status);
      const diag = await studioApi.getGodotDiagnostics(project.id, 80);
      setGodotDiagnostics(diag.entries);
    } catch (err) {
      setBannerMsg({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleStopGodot = async () => {
    setBusy(true);
    try {
      const status = await studioApi.stopGodotPreview(project.id);
      setGodotStatus(status);
    } finally {
      setBusy(false);
    }
  };

  const handleInitGodot = async () => {
    setBusy(true);
    setBannerMsg(null);
    try {
      await studioApi.initGodotProject(project.id);
      await handleRunGodot();
    } catch (err) {
      setBannerMsg({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSmokeCheck = async () => {
    setBusy(true);
    setBannerMsg(null);
    try {
      const res = await studioApi.runGodotSmokeCheck(project.id, 60);
      await refreshStatuses();
      if (res.ok) {
        setBannerMsg({ kind: "success", text: dict.preview.smokeCheckPassed });
      } else {
        setShowConsole(true);
        setBannerMsg({
          kind: "error",
          text: res.errors[0] ?? `Exit code ${res.exitCode}`,
        });
      }
    } catch (err) {
      setBannerMsg({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleOpenExternalGodot = async () => {
    setBusy(true);
    setBannerMsg(null);
    try {
      await studioApi.openExternalGodotEditor(project.id);
      await refreshStatuses();
    } catch (err) {
      setBannerMsg({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  // ---- Web 控制逻辑 ----
  const handleRunWeb = async (
    trustUntrustedScripts = false,
    overrides?: {
      readonly coopCoep?: boolean;
      readonly preferMode?: "auto" | WebPreviewServerMode;
      readonly directory?: string;
    },
  ) => {
    setBusy(true);
    setBannerMsg(null);
    const effectiveCoop = overrides?.coopCoep ?? coopCoep;
    const effectiveServerMode = overrides?.preferMode ?? webServerModePref;
    const effectiveDir = (overrides?.directory ?? webStaticDirOverride).trim();
    try {
      const status = await studioApi.startWebPreview(project.id, {
        coopCoep: effectiveCoop,
        trustUntrustedScripts,
        ...(effectiveServerMode !== "auto" ? { preferMode: effectiveServerMode } : {}),
        ...(effectiveDir ? { directory: effectiveDir } : {}),
      });
      setWebStatus(status);
    } catch (err) {
      setBannerMsg({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleStopWeb = async () => {
    setBusy(true);
    try {
      const status = await studioApi.stopWebPreview(project.id);
      setWebStatus(status);
    } finally {
      setBusy(false);
    }
  };

  const handleReloadWeb = async () => {
    const status = await studioApi.reloadWebPreview(project.id);
    setWebStatus(status);
  };

  // ---- 自定义 URL 控制逻辑 ----
  const handleApplyCustomUrl = (raw?: string) => {
    const inputVal = raw ?? customUrlInput;
    const normalized = normalizePreviewUrl(inputVal);
    if (!normalized) {
      setBannerMsg({ kind: "error", text: dict.preview.urlInvalidError });
      return;
    }
    setBannerMsg(null);
    setCustomUrlInput(normalized);
    setActiveCustomUrl(normalized);
    setCustomUrlReloadNonce((n) => n + 1);
  };

  // ---- 手感调参逻辑 ----
  const handleTuningPatch = async (paramId: string, nextVal: number | boolean) => {
    try {
      const res = await studioApi.pushLiveGameTuning(project.id, { [paramId]: nextVal });
      setTuningState(res.state);
    } catch (err) {
      setBannerMsg({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleSaveTuning = async () => {
    setBusy(true);
    try {
      const res = await studioApi.saveGameTuning(project.id);
      setTuningState(res.state);
      setBannerMsg({ kind: "success", text: dict.preview.tuningSavedNotice });
    } catch (err) {
      setBannerMsg({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDiscardTuning = async () => {
    setBusy(true);
    try {
      const clean = await studioApi.discardGameTuning(project.id);
      setTuningState(clean);
    } finally {
      setBusy(false);
    }
  };

  const godotStreamUrl = godotStatus ? resolveGodotStreamWsUrl(godotStatus) : null;
  const isGodotRunning =
    godotStatus !== null &&
    (godotStatus.lifecycleState === "embedded-active" ||
      godotStatus.lifecycleState === "embedded-hwnd" ||
      godotStatus.lifecycleState === "detached-floating");
  const isWebRunning = webStatus?.state === "running" && Boolean(webStatus.proxyUrl);

  const errorCount =
    effectiveType === "godot"
      ? godotDiagnostics.filter((d) => d.level === "error").length
      : effectiveType === "web"
        ? (webStatus?.diagnostics.length ?? 0)
        : 0;

  const hasCustomWebOptions =
    coopCoep || webServerModePref !== "auto" || webStaticDirOverride.trim().length > 0;

  // 当前预览类型按钮的展示图标与文案
  const currentTypeDisplay = (() => {
    if (effectiveType === "analyzing") {
      return {
        icon: <Loader2 className="h-3.5 w-3.5 animate-spin" />,
        label: dict.preview.analyzingProject,
      };
    }
    if (effectiveType === "web") {
      return {
        icon: <Globe className="h-3.5 w-3.5" />,
        label: analysis?.web.frameworkLabel
          ? `Web · ${analysis.web.frameworkLabel}`
          : dict.preview.typeWeb,
      };
    }
    if (effectiveType === "godot") {
      return {
        icon: <Gamepad2 className="h-3.5 w-3.5" />,
        label: dict.preview.typeGodot,
      };
    }
    if (effectiveType === "url") {
      return {
        icon: <Link2 className="h-3.5 w-3.5" />,
        label: dict.preview.typeUrl,
      };
    }
    return {
      icon: <Compass className="h-3.5 w-3.5" />,
      label: dict.preview.typeUnknown,
    };
  })();

  const autoRecommendationText = (() => {
    if (!analysis) return dict.preview.analyzingProject;
    if (analysis.recommendedType === "web") {
      return analysis.summaryLabel ? `Web · ${analysis.summaryLabel}` : dict.preview.typeWeb;
    }
    if (analysis.recommendedType === "godot") {
      return analysis.summaryLabel ? `Godot 4.6 (${analysis.summaryLabel})` : dict.preview.typeGodot;
    }
    return dict.preview.notDetectedLabel;
  })();

  const floatingTitlePrefix =
    effectiveType === "godot"
      ? dict.preview.typeGodot
      : effectiveType === "url"
        ? activeCustomUrl
          ? formatPreviewUrlLabel(activeCustomUrl)
          : dict.preview.typeUrl
        : dict.preview.typeWeb;

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* 预览控制工具栏：单一下拉类型切换器（自动识别 + 手动选择）+ 按当前类型精简展示的操作项 */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs"
        style={{
          backgroundColor: "var(--ui-bg-muted)",
          borderColor: "var(--ui-border)",
        }}
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          {/* 预览类型选择器（不再固定常驻展示 Godot） */}
          <div ref={typeMenuAnchorRef} className="relative">
            <button
              type="button"
              onClick={() => setTypeMenuOpen((v) => !v)}
              title={dict.preview.typeSelectorTooltip}
              aria-haspopup="menu"
              aria-expanded={typeMenuOpen}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 font-medium hover:bg-[var(--ui-bg-hover)]"
              style={{
                backgroundColor: "var(--ui-bg-surface)",
                borderColor: "var(--ui-border-strong)",
                color: "var(--ui-text-primary)",
              }}
            >
              <span style={{ color: "var(--ui-accent)" }}>{currentTypeDisplay.icon}</span>
              <span className="max-w-[180px] truncate">{currentTypeDisplay.label}</span>
              {modePreference === "auto" && effectiveType !== "none" && effectiveType !== "analyzing" ? (
                <span
                  className="rounded px-1 py-px text-[10px] font-normal"
                  style={{
                    backgroundColor: "var(--ui-bg-hover)",
                    color: "var(--ui-text-muted)",
                  }}
                >
                  {dict.preview.typeAutoBadge}
                </span>
              ) : null}
              <ChevronDown className="h-3 w-3 opacity-60" />
            </button>

            {typeMenuOpen ? (
              <PopoverMenu
                anchorRef={typeMenuAnchorRef}
                onClose={() => setTypeMenuOpen(false)}
                className="left-0 top-9 w-[268px]"
              >
                <PreviewTypeOption
                  active={modePreference === "auto"}
                  icon={<Sparkles className="h-3.5 w-3.5" />}
                  title={dict.preview.typeAuto}
                  subtitle={autoRecommendationText}
                  onClick={() => {
                    setModePreference("auto");
                    setBannerMsg(null);
                    setTypeMenuOpen(false);
                  }}
                />
                <div className="my-1 h-px" style={{ backgroundColor: "var(--ui-border)" }} />
                <PreviewTypeOption
                  active={modePreference === "web"}
                  icon={<Globe className="h-3.5 w-3.5" />}
                  title={dict.preview.typeWeb}
                  subtitle={
                    analysis?.web.detected
                      ? `${dict.preview.detectedLabel} · ${analysis.web.frameworkLabel ?? analysis.web.staticDirectories[0] ?? "package.json"}`
                      : dict.preview.notDetectedLabel
                  }
                  detected={analysis?.web.detected}
                  onClick={() => {
                    setModePreference("web");
                    setBannerMsg(null);
                    setTypeMenuOpen(false);
                  }}
                />
                <PreviewTypeOption
                  active={modePreference === "godot"}
                  icon={<Gamepad2 className="h-3.5 w-3.5" />}
                  title={dict.preview.typeGodot}
                  subtitle={
                    analysis?.godot.detected
                      ? `${dict.preview.detectedLabel} · ${analysis.godot.projects[0]?.relativePath === "." ? "project.godot" : `${analysis.godot.projects[0]?.relativePath}/project.godot`}`
                      : dict.preview.notDetectedLabel
                  }
                  detected={analysis?.godot.detected}
                  onClick={() => {
                    setModePreference("godot");
                    setBannerMsg(null);
                    setTypeMenuOpen(false);
                  }}
                />
                <PreviewTypeOption
                  active={modePreference === "url"}
                  icon={<Link2 className="h-3.5 w-3.5" />}
                  title={dict.preview.typeUrl}
                  subtitle={dict.preview.urlModeDesc}
                  onClick={() => {
                    setModePreference("url");
                    setBannerMsg(null);
                    setTypeMenuOpen(false);
                  }}
                />
              </PopoverMenu>
            ) : null}
          </div>

          {/* 按当前生效预览类型渲染对应操作控件 */}
          {effectiveType === "godot" ? (
            <>
              <select
                value={godotMode}
                onChange={(e) => {
                  const next = e.target.value as GodotPreviewMode;
                  setGodotMode(next);
                  if (isGodotRunning) {
                    void handleRunGodot(next);
                  }
                }}
                className="h-7 rounded-md border px-2 text-xs outline-none"
                style={{
                  backgroundColor: "var(--ui-bg-surface)",
                  borderColor: "var(--ui-border-strong)",
                  color: "var(--ui-text-primary)",
                }}
              >
                <option value="stream">{dict.preview.modeStream}</option>
                {nativeSupported ? (
                  <option value="native-hwnd">{dict.preview.modeNativeHwnd}</option>
                ) : null}
                <option value="detached">{dict.preview.modeDetached}</option>
              </select>

              {!isGodotRunning ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRunGodot()}
                  className="inline-flex h-7 items-center gap-1 rounded-md px-2.5 font-medium disabled:opacity-50"
                  style={{
                    backgroundColor: "var(--ui-accent)",
                    color: "var(--ui-accent-fg)",
                  }}
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>{dict.preview.runBtn}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleStopGodot()}
                  className="inline-flex h-7 items-center gap-1 rounded-md border px-2.5 font-medium disabled:opacity-50"
                  style={{
                    borderColor: "var(--ui-danger)",
                    color: "var(--ui-danger)",
                  }}
                >
                  <Square className="h-3.5 w-3.5" />
                  <span>{dict.preview.stopBtn}</span>
                </button>
              )}

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSmokeCheck()}
                className="inline-flex h-7 items-center gap-1 rounded-md border px-2 hover:bg-[var(--ui-bg-hover)] disabled:opacity-50"
                style={{
                  borderColor: "var(--ui-border-strong)",
                  color: "var(--ui-text-primary)",
                }}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>{dict.preview.smokeCheckBtn}</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleOpenExternalGodot()}
                className="inline-flex h-7 items-center gap-1 rounded-md border px-2 hover:bg-[var(--ui-bg-hover)] disabled:opacity-50"
                style={{
                  borderColor: "var(--ui-border-strong)",
                  color: "var(--ui-text-primary)",
                }}
              >
                <Wrench className="h-3.5 w-3.5" />
                <span>{dict.preview.openGodotEditorBtn}</span>
              </button>
            </>
          ) : effectiveType === "web" ? (
            <>
              {!isWebRunning ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRunWeb(false)}
                  className="inline-flex h-7 items-center gap-1 rounded-md px-2.5 font-medium disabled:opacity-50"
                  style={{
                    backgroundColor: "var(--ui-accent)",
                    color: "var(--ui-accent-fg)",
                  }}
                >
                  {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  <span>{dict.preview.runBtn}</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleStopWeb()}
                    className="inline-flex h-7 items-center gap-1 rounded-md border px-2.5 font-medium disabled:opacity-50"
                    style={{
                      borderColor: "var(--ui-danger)",
                      color: "var(--ui-danger)",
                    }}
                  >
                    <Square className="h-3.5 w-3.5" />
                    <span>{dict.preview.stopBtn}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleReloadWeb()}
                    className="inline-flex h-7 items-center gap-1 rounded-md border px-2 hover:bg-[var(--ui-bg-hover)]"
                    style={{
                      borderColor: "var(--ui-border-strong)",
                      color: "var(--ui-text-primary)",
                    }}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>{dict.preview.reloadBtn}</span>
                  </button>

                  {webStatus?.proxyUrl ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (window.meowaDesktop?.openExternalUrl) {
                          void window.meowaDesktop.openExternalUrl(webStatus.proxyUrl!);
                        } else {
                          window.open(webStatus.proxyUrl!, "_blank", "noopener,noreferrer");
                        }
                      }}
                      className="inline-flex h-7 items-center gap-1 rounded-md border px-2 hover:bg-[var(--ui-bg-hover)]"
                      style={{
                        borderColor: "var(--ui-border-strong)",
                        color: "var(--ui-text-primary)",
                      }}
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>{dict.preview.openExternalBrowserBtn}</span>
                    </button>
                  ) : null}
                </>
              )}

              {/* 高级 Web 选项弹层（收纳启动模式、静态目录与 COOP/COEP 跨源隔离） */}
              <div ref={webOptionsAnchorRef} className="relative">
                <button
                  type="button"
                  onClick={() => setWebOptionsOpen((v) => !v)}
                  title={dict.preview.webOptionsBtn}
                  className="relative inline-grid h-7 w-7 place-items-center rounded-md border hover:bg-[var(--ui-bg-hover)]"
                  style={{
                    backgroundColor: webOptionsOpen ? "var(--ui-bg-elevated)" : "var(--ui-bg-surface)",
                    borderColor: hasCustomWebOptions ? "var(--ui-accent)" : "var(--ui-border-strong)",
                    color: hasCustomWebOptions ? "var(--ui-accent)" : "var(--ui-text-secondary)",
                  }}
                >
                  <Settings2 className="h-3.5 w-3.5" />
                  {hasCustomWebOptions ? (
                    <span
                      className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: "var(--ui-accent)" }}
                    />
                  ) : null}
                </button>

                {webOptionsOpen ? (
                  <PopoverMenu
                    anchorRef={webOptionsAnchorRef}
                    onClose={() => setWebOptionsOpen(false)}
                    className="left-0 top-9 w-[280px] p-3"
                  >
                    <div className="space-y-3 text-xs">
                      <div>
                        <div className="mb-1 font-medium" style={{ color: "var(--ui-text-primary)" }}>
                          {dict.preview.webModeLabel}
                        </div>
                        <div className="grid grid-cols-3 gap-1">
                          {(
                            [
                              { id: "auto", label: dict.preview.webModeAuto },
                              { id: "command", label: dict.preview.webModeCommand },
                              { id: "static", label: dict.preview.webModeStatic },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                setWebServerModePref(opt.id);
                                if (isWebRunning) {
                                  void handleRunWeb(false, { preferMode: opt.id });
                                }
                              }}
                              className="rounded border px-1.5 py-1 text-[11px] font-medium"
                              style={{
                                borderColor:
                                  webServerModePref === opt.id
                                    ? "var(--ui-accent)"
                                    : "var(--ui-border)",
                                backgroundColor:
                                  webServerModePref === opt.id
                                    ? "var(--ui-accent-soft)"
                                    : "transparent",
                                color:
                                  webServerModePref === opt.id
                                    ? "var(--ui-accent)"
                                    : "var(--ui-text-secondary)",
                              }}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <div className="mb-1 font-medium" style={{ color: "var(--ui-text-primary)" }}>
                          {dict.preview.webStaticDirLabel}
                        </div>
                        <input
                          type="text"
                          value={webStaticDirOverride}
                          onChange={(e) => setWebStaticDirOverride(e.target.value)}
                          placeholder={dict.preview.webStaticDirPlaceholder}
                          className="w-full rounded border px-2 py-1 font-mono text-[11px] outline-none"
                          style={{
                            backgroundColor: "var(--ui-bg-elevated)",
                            borderColor: "var(--ui-border-strong)",
                            color: "var(--ui-text-primary)",
                          }}
                        />
                        {analysis && analysis.web.staticDirectories.length > 0 ? (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {analysis.web.staticDirectories.map((dir) => (
                              <button
                                key={dir}
                                type="button"
                                onClick={() => {
                                  setWebStaticDirOverride(dir);
                                  setWebServerModePref("static");
                                }}
                                className="rounded border px-1.5 py-0.5 font-mono text-[10px] hover:bg-[var(--ui-bg-hover)]"
                                style={{
                                  borderColor: "var(--ui-border)",
                                  color: "var(--ui-text-secondary)",
                                }}
                              >
                                {dir}
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>

                      <div
                        className="border-t pt-2.5"
                        style={{ borderColor: "var(--ui-border)" }}
                      >
                        <label className="flex cursor-pointer items-start gap-2">
                          <input
                            type="checkbox"
                            className="mt-0.5"
                            checked={coopCoep}
                            onChange={(e) => {
                              const next = e.target.checked;
                              setCoopCoep(next);
                              if (isWebRunning) {
                                void handleRunWeb(false, { coopCoep: next });
                              }
                            }}
                          />
                          <div>
                            <div className="font-medium" style={{ color: "var(--ui-text-primary)" }}>
                              {dict.preview.coopCoepLabel}
                            </div>
                            <div className="text-[10.5px]" style={{ color: "var(--ui-text-muted)" }}>
                              {dict.preview.coopCoepHint}
                            </div>
                          </div>
                        </label>
                      </div>
                    </div>
                  </PopoverMenu>
                ) : null}
              </div>
            </>
          ) : effectiveType === "url" ? (
            <form
              className="flex min-w-[200px] flex-1 items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                handleApplyCustomUrl();
              }}
            >
              <input
                type="text"
                value={customUrlInput}
                onChange={(e) => setCustomUrlInput(e.target.value)}
                placeholder={dict.preview.urlInputPlaceholder}
                className="h-7 min-w-0 flex-1 rounded-md border px-2.5 font-mono text-[11.5px] outline-none"
                style={{
                  backgroundColor: "var(--ui-bg-surface)",
                  borderColor: "var(--ui-border-strong)",
                  color: "var(--ui-text-primary)",
                }}
              />
              <button
                type="submit"
                className="inline-flex h-7 items-center gap-1 rounded-md px-2.5 font-medium"
                style={{
                  backgroundColor: "var(--ui-accent)",
                  color: "var(--ui-accent-fg)",
                }}
              >
                <span>{dict.preview.urlGoBtn}</span>
              </button>
              {activeCustomUrl ? (
                <>
                  <button
                    type="button"
                    onClick={() => setCustomUrlReloadNonce((n) => n + 1)}
                    title={dict.preview.reloadBtn}
                    className="inline-grid h-7 w-7 place-items-center rounded-md border hover:bg-[var(--ui-bg-hover)]"
                    style={{
                      borderColor: "var(--ui-border-strong)",
                      color: "var(--ui-text-secondary)",
                    }}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (window.meowaDesktop?.openExternalUrl) {
                        void window.meowaDesktop.openExternalUrl(activeCustomUrl);
                      } else {
                        window.open(activeCustomUrl, "_blank", "noopener,noreferrer");
                      }
                    }}
                    title={dict.preview.openExternalBrowserBtn}
                    className="inline-grid h-7 w-7 place-items-center rounded-md border hover:bg-[var(--ui-bg-hover)]"
                    style={{
                      borderColor: "var(--ui-border-strong)",
                      color: "var(--ui-text-secondary)",
                    }}
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>
                </>
              ) : null}
            </form>
          ) : null}
        </div>

        {/* 右侧：悬浮窗 + 调参 + 诊断日志 */}
        <div className="flex shrink-0 items-center gap-1.5">
          {effectiveType !== "none" && effectiveType !== "analyzing" ? (
            <button
              type="button"
              aria-pressed={floating}
              onClick={() => setFloating((v) => !v)}
              title={floating ? dict.preview.dockBtn : dict.preview.floatTooltip}
              className="inline-flex h-7 items-center gap-1 rounded-md border px-2 hover:bg-[var(--ui-bg-hover)]"
              style={{
                borderColor: floating ? "var(--ui-accent)" : "var(--ui-border-strong)",
                color: floating ? "var(--ui-accent)" : "var(--ui-text-secondary)",
              }}
            >
              <PictureInPicture2 className="h-3.5 w-3.5" />
              <span>{floating ? dict.preview.dockBtn : dict.preview.floatBtn}</span>
            </button>
          ) : null}

          {effectiveType === "godot" || effectiveType === "web" ? (
            <>
              <button
                type="button"
                onClick={() => setShowTuning((v) => !v)}
                className="inline-flex h-7 items-center gap-1 rounded-md border px-2 hover:bg-[var(--ui-bg-hover)]"
                style={{
                  borderColor: tuningState?.hasDirtyDraft
                    ? "var(--ui-accent)"
                    : "var(--ui-border-strong)",
                  color: tuningState?.hasDirtyDraft
                    ? "var(--ui-accent)"
                    : "var(--ui-text-secondary)",
                }}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>
                  {dict.preview.tuningBtn}
                  {tuningState?.hasDirtyDraft ? " *" : ""}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setShowConsole((v) => !v)}
                className="inline-flex h-7 items-center gap-1 rounded-md border px-2 hover:bg-[var(--ui-bg-hover)]"
                style={{
                  borderColor: errorCount > 0 ? "var(--ui-danger)" : "var(--ui-border-strong)",
                  color: errorCount > 0 ? "var(--ui-danger)" : "var(--ui-text-secondary)",
                }}
              >
                <Terminal className="h-3.5 w-3.5" />
                <span>
                  {dict.preview.diagnosticsTitle}
                  {errorCount > 0 ? ` (${errorCount})` : ""}
                </span>
              </button>
            </>
          ) : null}
        </div>
      </div>

      {/* 状态/错误提示条（允许换行完整展示关键报错，附带直达诊断日志按钮） */}
      {bannerMsg ? (
        <div
          className="flex items-start justify-between gap-3 border-b px-3 py-2 text-xs leading-relaxed"
          style={{
            borderColor: "var(--ui-border)",
            color: bannerMsg.kind === "error" ? "var(--ui-danger)" : "var(--ui-success)",
            backgroundColor: "var(--ui-bg-elevated)",
          }}
        >
          <span className="min-w-0 flex-1 break-words">{bannerMsg.text}</span>
          <div className="flex shrink-0 items-center gap-1.5">
            {bannerMsg.kind === "error" && (effectiveType === "web" || effectiveType === "godot") ? (
              <button
                type="button"
                onClick={() => setShowConsole(true)}
                className="rounded border px-2 py-0.5 text-[11px] font-medium hover:bg-[var(--ui-bg-hover)]"
                style={{
                  borderColor: "var(--ui-border-strong)",
                  color: "var(--ui-text-primary)",
                }}
              >
                {dict.preview.viewDiagnosticsBtn}
              </button>
            ) : null}
            {effectiveType === "web" && !isProjectTrustedToRun(project) ? (
              <button
                type="button"
                onClick={() => void handleRunWeb(true)}
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium"
                style={{
                  backgroundColor: "var(--ui-accent)",
                  color: "var(--ui-accent-fg)",
                }}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>{dict.preview.trustAndRunBtn}</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* 主游戏画面承载区 */}
      <div className="relative flex-1 overflow-hidden">
        {floating ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-xs">
            <PictureInPicture2 className="h-8 w-8" style={{ color: "var(--ui-text-muted)" }} />
            <p style={{ color: "var(--ui-text-secondary)" }}>{dict.preview.floatingPlaceholder}</p>
            <button
              type="button"
              onClick={handleDockBack}
              className="inline-flex items-center gap-1 rounded border px-3 py-1.5 font-medium"
              style={{
                borderColor: "var(--ui-border-strong)",
                color: "var(--ui-text-primary)",
              }}
            >
              <PanelRight className="h-3.5 w-3.5" />
              <span>{dict.preview.dockBtn}</span>
            </button>
          </div>
        ) : null}

        <FloatingPreviewShell
          floating={floating}
          title={`${floatingTitlePrefix} · ${dict.preview.floatingTitle}`}
          dockLabel={dict.preview.dockBtn}
          onDock={handleDockBack}
          onLayoutChange={setFloatingLayoutKey}
        >
          {effectiveType === "analyzing" ? (
            <div
              className="flex h-full flex-col items-center justify-center gap-2 p-8 text-xs"
              style={{ color: "var(--ui-text-muted)" }}
            >
              <Loader2 className="h-6 w-6 animate-spin" />
              <span>{dict.preview.analyzingProject}</span>
            </div>
          ) : effectiveType === "none" ? (
            <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center text-xs">
              <Compass className="h-9 w-9" style={{ color: "var(--ui-text-muted)" }} />
              <div className="max-w-md space-y-1.5">
                <div className="text-sm font-semibold" style={{ color: "var(--ui-text-primary)" }}>
                  {dict.preview.unknownProjectTitle}
                </div>
                <p className="leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
                  {dict.preview.unknownProjectDesc}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setModePreference("web")}
                  className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 font-medium hover:bg-[var(--ui-bg-hover)]"
                  style={{
                    backgroundColor: "var(--ui-bg-surface)",
                    borderColor: "var(--ui-border-strong)",
                    color: "var(--ui-text-primary)",
                  }}
                >
                  <Globe className="h-4 w-4" style={{ color: "var(--ui-accent)" }} />
                  <span>{dict.preview.typeWeb}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setModePreference("godot")}
                  className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 font-medium hover:bg-[var(--ui-bg-hover)]"
                  style={{
                    backgroundColor: "var(--ui-bg-surface)",
                    borderColor: "var(--ui-border-strong)",
                    color: "var(--ui-text-primary)",
                  }}
                >
                  <Gamepad2 className="h-4 w-4" style={{ color: "var(--ui-accent)" }} />
                  <span>{dict.preview.typeGodot}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setModePreference("url")}
                  className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 font-medium hover:bg-[var(--ui-bg-hover)]"
                  style={{
                    backgroundColor: "var(--ui-bg-surface)",
                    borderColor: "var(--ui-border-strong)",
                    color: "var(--ui-text-primary)",
                  }}
                >
                  <Link2 className="h-4 w-4" style={{ color: "var(--ui-accent)" }} />
                  <span>{dict.preview.typeUrl}</span>
                </button>
              </div>
            </div>
          ) : effectiveType === "url" ? (
            activeCustomUrl ? (
              <iframe
                key={`${activeCustomUrl}#${String(customUrlReloadNonce)}`}
                title={`Meowa Preview - ${activeCustomUrl}`}
                src={activeCustomUrl}
                className="h-full w-full border-0 bg-white"
                allow="autoplay; fullscreen; gamepad; pointer-lock"
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center text-xs">
                <Link2 className="h-8 w-8" style={{ color: "var(--ui-text-muted)" }} />
                <p className="max-w-md leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
                  {dict.preview.urlEmptyHint}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  {["http://localhost:5173", "http://localhost:3000", "http://127.0.0.1:8080"].map(
                    (preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => handleApplyCustomUrl(preset)}
                        className="rounded-md border px-2.5 py-1 font-mono text-[11px] hover:bg-[var(--ui-bg-hover)]"
                        style={{
                          borderColor: "var(--ui-border-strong)",
                          color: "var(--ui-text-secondary)",
                        }}
                      >
                        {preset}
                      </button>
                    ),
                  )}
                </div>
              </div>
            )
          ) : effectiveType === "godot" ? (
            godotStatus && !godotStatus.godotBinaryAvailable ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-xs">
                <Gamepad2 className="h-8 w-8" style={{ color: "var(--ui-warning)" }} />
                <p className="max-w-md leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
                  {dict.preview.godotMissingBinary}
                </p>

                {godotModule?.state === "installing" ? (
                  <div className="w-full max-w-xs space-y-2">
                    <div
                      className="h-1.5 w-full overflow-hidden rounded-full"
                      style={{ backgroundColor: "var(--ui-bg-elevated)" }}
                    >
                      <div
                        className="h-full transition-all"
                        style={{
                          width: `${String(Math.max(4, godotModule.progress))}%`,
                          backgroundColor: "var(--ui-accent)",
                        }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span style={{ color: "var(--ui-text-muted)" }}>
                        {`${dict.optionalModules.stateInstalling} ${String(godotModule.progress)}%`}
                      </span>
                      <button
                        type="button"
                        onClick={() => void studioApi.cancelOptionalModule("godot-engine")}
                        className="underline"
                        style={{ color: "var(--ui-text-secondary)" }}
                      >
                        {dict.optionalModules.cancelBtn}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setBannerMsg(null);
                      void studioApi
                        .installOptionalModule("godot-engine")
                        .then((res) => setGodotModule(res.status))
                        .catch((err) =>
                          setBannerMsg({
                            kind: "error",
                            text: err instanceof Error ? err.message : String(err),
                          }),
                        );
                    }}
                    className="inline-flex items-center gap-1.5 rounded px-3.5 py-1.5 font-medium"
                    style={{
                      backgroundColor: "var(--ui-accent)",
                      color: "var(--ui-accent-fg)",
                    }}
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>
                      {`${dict.optionalModules.installBtn} Godot 4.6 (~${Math.round((godotModule?.approxSizeBytes ?? 75 * 1024 * 1024) / (1024 * 1024))} MB)`}
                    </span>
                  </button>
                )}

                {godotModule?.error ? (
                  <p className="max-w-md text-[11px]" style={{ color: "var(--ui-danger)" }}>
                    {godotModule.error}
                  </p>
                ) : null}
              </div>
            ) : godotStatus?.lifecycleState === "embedded-hwnd" &&
              nativeBridge &&
              godotStatus.runningPid ? (
              <GodotNativeViewport
                projectId={project.id}
                bridge={nativeBridge}
                runningPid={godotStatus.runningPid}
                windowHandle={godotStatus.windowHandle}
                controlWsUrl={godotStreamUrl}
                visible={visible && effectiveType === "godot"}
                layoutKey={floatingLayoutKey}
                onProcessExited={() => void refreshStatuses()}
                onFallbackToStream={() => {
                  setGodotMode("stream");
                  void handleRunGodot("stream");
                }}
              />
            ) : godotStatus?.lifecycleState === "embedded-active" && godotStreamUrl ? (
              <GodotCanvasViewport
                streamWsUrl={godotStreamUrl}
                visible={visible && effectiveType === "godot"}
                onStreamClosed={() => void refreshStatuses()}
              />
            ) : godotStatus?.lifecycleState === "detached-floating" ? (
              <div className="flex h-full flex-col items-center justify-center p-8 text-center text-xs">
                <Gamepad2 className="h-8 w-8" style={{ color: "var(--ui-accent)" }} />
                <p className="mt-3" style={{ color: "var(--ui-text-primary)" }}>
                  {dict.preview.godotDetachedRunning}
                </p>
              </div>
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-xs">
                <Gamepad2 className="h-8 w-8" style={{ color: "var(--ui-text-muted)" }} />
                <p className="max-w-md leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
                  {dict.preview.godotStoppedHint}
                </p>
                {!analysis?.godot.detected ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleInitGodot()}
                    className="rounded border px-3 py-1.5 font-medium hover:bg-[var(--ui-bg-hover)]"
                    style={{
                      borderColor: "var(--ui-border-strong)",
                      color: "var(--ui-text-primary)",
                    }}
                  >
                    {dict.preview.initGodotBtn}
                  </button>
                ) : null}
              </div>
            )
          ) : isWebRunning && webStatus?.proxyUrl ? (
            <iframe
              title="Meowa Web Game Preview"
              src={webStatus.proxyUrl}
              className="h-full w-full border-0 bg-black"
              allow="autoplay; fullscreen; gamepad; pointer-lock"
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-xs">
              <Globe className="h-8 w-8" style={{ color: "var(--ui-text-muted)" }} />
              <p className="max-w-md leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
                {dict.preview.webStoppedHint}
              </p>
              {analysis?.web.missingNodeModules ? (
                <p
                  className="max-w-md rounded-md border px-3 py-2 text-[11.5px] leading-relaxed"
                  style={{
                    borderColor: "var(--ui-warning)",
                    color: "var(--ui-warning)",
                    backgroundColor: "var(--ui-bg-elevated)",
                  }}
                >
                  {dict.preview.missingNodeModulesHint}
                </p>
              ) : null}
            </div>
          )}
        </FloatingPreviewShell>
      </div>

      {/* 底部可折叠实时手感调参面板（免重启、零 Token 热推 + 一键原子落盘） */}
      {showTuning && (effectiveType === "godot" || effectiveType === "web") ? (
        <div
          className="max-h-48 shrink-0 overflow-y-auto border-t p-3 text-xs"
          style={{
            backgroundColor: "var(--ui-bg-surface)",
            borderColor: "var(--ui-border)",
          }}
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="font-medium" style={{ color: "var(--ui-text-primary)" }}>
              {dict.preview.tuningBtn}
              {tuningState ? ` (${tuningState.relativePath})` : ""}
            </span>
            {tuningState && tuningState.parameters.length > 0 ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busy || !tuningState.hasDirtyDraft}
                  onClick={() => void handleDiscardTuning()}
                  className="inline-flex items-center gap-1 rounded border px-2 py-0.5 disabled:opacity-50"
                  style={{
                    borderColor: "var(--ui-border-strong)",
                    color: "var(--ui-text-secondary)",
                  }}
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>{dict.preview.tuningDiscardBtn}</span>
                </button>
                <button
                  type="button"
                  disabled={busy || !tuningState.hasDirtyDraft}
                  onClick={() => void handleSaveTuning()}
                  className="inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium disabled:opacity-50"
                  style={{
                    backgroundColor: "var(--ui-accent)",
                    color: "var(--ui-accent-fg)",
                  }}
                >
                  <Save className="h-3 w-3" />
                  <span>{dict.preview.tuningSaveBtn}</span>
                </button>
              </div>
            ) : null}
          </div>

          {!tuningState || tuningState.parameters.length === 0 ? (
            <div style={{ color: "var(--ui-text-muted)" }}>{dict.preview.tuningEmptyHint}</div>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {tuningState.parameters.map((param) => (
                <div
                  key={param.id}
                  className="flex items-center justify-between gap-3 rounded border px-2.5 py-1.5"
                  style={{
                    backgroundColor: "var(--ui-bg-muted)",
                    borderColor: "var(--ui-border)",
                  }}
                >
                  <span className="truncate" style={{ color: "var(--ui-text-primary)" }}>
                    {param.label}
                  </span>
                  {param.type === "boolean" ? (
                    <input
                      type="checkbox"
                      checked={param.value}
                      onChange={(e) => void handleTuningPatch(param.id, e.target.checked)}
                    />
                  ) : (
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min={param.min}
                        max={param.max}
                        step={param.step ?? 1}
                        value={param.value}
                        onChange={(e) => void handleTuningPatch(param.id, Number(e.target.value))}
                        className="w-24"
                      />
                      <span
                        className="w-10 text-right font-mono text-[11px]"
                        style={{ color: "var(--ui-text-secondary)" }}
                      >
                        {param.value}
                      </span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {/* 底部可折叠实时诊断日志面板 */}
      {showConsole && (effectiveType === "godot" || effectiveType === "web") ? (
        <div
          className="h-44 shrink-0 overflow-y-auto border-t p-3 font-mono text-[11px]"
          style={{
            backgroundColor: "var(--ui-bg-muted)",
            borderColor: "var(--ui-border)",
          }}
        >
          {effectiveType === "godot" ? (
            godotDiagnostics.length === 0 ? (
              <div style={{ color: "var(--ui-text-muted)" }}>{dict.preview.noDiagnostics}</div>
            ) : (
              godotDiagnostics.map((entry, idx) => (
                <div
                  key={`${entry.timestampIso}-${idx}`}
                  className="py-0.5"
                  style={{
                    color:
                      entry.level === "error"
                        ? "var(--ui-danger)"
                        : entry.level === "warning"
                          ? "var(--ui-warning)"
                          : "var(--ui-text-secondary)",
                  }}
                >
                  [{entry.stream}] {entry.message}
                </div>
              ))
            )
          ) : !webStatus || webStatus.diagnostics.length === 0 ? (
            <div style={{ color: "var(--ui-text-muted)" }}>{dict.preview.noDiagnostics}</div>
          ) : (
            webStatus.diagnostics.map((diag) => (
              <div key={diag.id} className="py-0.5" style={{ color: "var(--ui-danger)" }}>
                [{diag.kind}] {diag.message}
              </div>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

/** 预览类型下拉选项行 */
function PreviewTypeOption(props: {
  readonly active: boolean;
  readonly icon: React.ReactNode;
  readonly title: string;
  readonly subtitle: string;
  readonly detected?: boolean;
  readonly onClick: () => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className="flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-[var(--ui-bg-hover)]"
      style={{
        backgroundColor: props.active ? "var(--ui-bg-elevated)" : undefined,
      }}
    >
      <span
        className="mt-0.5 shrink-0"
        style={{ color: props.active ? "var(--ui-accent)" : "var(--ui-text-secondary)" }}
      >
        {props.icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-[12px] font-medium" style={{ color: "var(--ui-text-primary)" }}>
          <span className="truncate">{props.title}</span>
          {props.detected ? (
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: "var(--ui-success)" }}
            />
          ) : null}
        </span>
        <span className="mt-0.5 block truncate text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
          {props.subtitle}
        </span>
      </span>
      {props.active ? (
        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: "var(--ui-accent)" }} />
      ) : null}
    </button>
  );
}
