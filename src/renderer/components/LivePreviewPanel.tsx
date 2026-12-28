// 双引擎统一实时预览面板（Godot 4.6 原生 HWND / 帧流 / 冒烟自检 + Web / WebGL 热重载与 COOP/COEP 切换）
import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Gamepad2,
  Globe,
  PanelRight,
  PictureInPicture2,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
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
import type { WebPreviewStatus } from "../../shared/web-preview.js";
import { resolveGodotStreamWsUrl, studioApi } from "../api.js";
import { GodotCanvasViewport } from "../godot/GodotCanvasViewport.js";
import { GodotNativeViewport } from "../godot/GodotNativeViewport.js";
import { useStudioPreferences } from "../i18n.js";
import { FloatingPreviewShell } from "./FloatingPreviewShell.js";

type ActiveEngineTab = "godot" | "web";

interface LivePreviewPanelProps {
  readonly project: ProjectState;
  readonly visible: boolean;
  readonly workspaceRevision: number;
  /** 悬浮窗形态变化回调：工作台据此在切走预览页签时依然保持悬浮窗可见 */
  readonly onFloatingChange?: (floating: boolean) => void;
}

export function LivePreviewPanel(props: LivePreviewPanelProps): React.ReactElement {
  const { project, visible, workspaceRevision, onFloatingChange } = props;
  const { dict, locale } = useStudioPreferences();

  const nativeBridge =
    typeof window !== "undefined" ? window.meowaDesktop?.godotWindow : undefined;
  const nativeSupported = Boolean(nativeBridge?.supported);

  const [engineTab, setEngineTab] = useState<ActiveEngineTab>(() =>
    project.engineKind === "web" ? "web" : "godot",
  );
  const [godotMode, setGodotMode] = useState<GodotPreviewMode>(() =>
    nativeSupported ? "native-hwnd" : "stream",
  );
  const [godotStatus, setGodotStatus] = useState<GodotPreviewStatus | null>(null);
  const [godotDiagnostics, setGodotDiagnostics] = useState<readonly GodotDiagnosticEntry[]>([]);
  const [godotModule, setGodotModule] = useState<OptionalModuleStatus | null>(null);
  const [webStatus, setWebStatus] = useState<WebPreviewStatus | null>(null);
  const [coopCoep, setCoopCoep] = useState(false);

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
  // 悬浮窗外框标识，供原生 HWND 视口在平移后重新对齐子窗口
  const [floatingLayoutKey, setFloatingLayoutKey] = useState("docked");

  useEffect(() => {
    setEngineTab(project.engineKind === "web" ? "web" : "godot");
    setBannerMsg(null);
    setFloating(false);
  }, [project.id, project.engineKind]);

  // 把悬浮状态同步给工作台；卸载时复位，避免残留隐藏策略
  const onFloatingChangeRef = React.useRef(onFloatingChange);
  onFloatingChangeRef.current = onFloatingChange;
  useEffect(() => {
    onFloatingChangeRef.current?.(floating);
  }, [floating]);
  useEffect(() => () => onFloatingChangeRef.current?.(false), []);

  const refreshStatuses = useCallback(async () => {
    try {
      const needGodot =
        engineTab === "godot" ||
        project.engineKind !== "web" ||
        (godotStatus !== null && godotStatus.lifecycleState !== "stopped");
      const [gStatus, gDiag, wStatus, tState, gMod] = await Promise.all([
        needGodot ? studioApi.getGodotStatus(project.id) : Promise.resolve(null),
        needGodot ? studioApi.getGodotDiagnostics(project.id, 80) : Promise.resolve(null),
        studioApi.getWebPreviewStatus(project.id),
        studioApi.getGameTuning(project.id).catch(() => null),
        needGodot ? studioApi.getOptionalModule("godot-engine").catch(() => null) : Promise.resolve(null),
      ]);
      if (gStatus) setGodotStatus(gStatus);
      if (gDiag) setGodotDiagnostics(gDiag.entries);
      setWebStatus(wStatus);
      if (gMod) {
        setGodotModule(gMod.module);
      }
      if (tState) {
        setTuningState(tState);
      }
    } catch {
      // 忽略瞬时轮询波动
    }
  }, [project.id, project.engineKind, engineTab, godotStatus?.lifecycleState]);

  // 监听 Godot 引擎模块按需下载进度；安装完成时自动刷新预览可用态，无需切去设置页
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
    if (!visible) return undefined;
    // 运行中每 3 秒刷新诊断，全空闲态放缓至 10 秒，显著降低后台无效轮询开销
    const intervalMs = anyPreviewActive ? 3000 : 10_000;
    const timer = window.setInterval(() => {
      void refreshStatuses();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [visible, anyPreviewActive, refreshStatuses]);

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

  const handleRunWeb = async (trustUntrustedScripts = false) => {
    setBusy(true);
    setBannerMsg(null);
    try {
      const status = await studioApi.startWebPreview(project.id, {
        coopCoep,
        trustUntrustedScripts,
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
    engineTab === "godot"
      ? godotDiagnostics.filter((d) => d.level === "error").length
      : (webStatus?.diagnostics.length ?? 0);

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* 预览控制工具栏 */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs"
        style={{
          backgroundColor: "var(--ui-bg-muted)",
          borderColor: "var(--ui-border)",
        }}
      >
        <div className="flex items-center gap-1.5">
          {/* 双引擎切换器 */}
          <div
            className="inline-flex rounded border p-0.5"
            style={{
              backgroundColor: "var(--ui-bg-surface)",
              borderColor: "var(--ui-border-strong)",
            }}
          >
            <button
              type="button"
              onClick={() => setEngineTab("godot")}
              className="inline-flex items-center gap-1 rounded px-2 py-1 font-medium"
              style={{
                backgroundColor: engineTab === "godot" ? "var(--ui-accent)" : "transparent",
                color: engineTab === "godot" ? "var(--ui-accent-fg)" : "var(--ui-text-secondary)",
              }}
            >
              <Gamepad2 className="h-3.5 w-3.5" />
              <span>{dict.preview.engineGodot}</span>
            </button>
            <button
              type="button"
              onClick={() => setEngineTab("web")}
              className="inline-flex items-center gap-1 rounded px-2 py-1 font-medium"
              style={{
                backgroundColor: engineTab === "web" ? "var(--ui-accent)" : "transparent",
                color: engineTab === "web" ? "var(--ui-accent-fg)" : "var(--ui-text-secondary)",
              }}
            >
              <Globe className="h-3.5 w-3.5" />
              <span>{dict.preview.engineWeb}</span>
            </button>
          </div>

          {engineTab === "godot" ? (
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
                className="rounded border px-2 py-1 text-xs"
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
                  className="inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium"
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
                  className="inline-flex items-center gap-1 rounded border px-2.5 py-1 font-medium"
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
                className="inline-flex items-center gap-1 rounded border px-2 py-1"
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
                className="inline-flex items-center gap-1 rounded border px-2 py-1"
                style={{
                  borderColor: "var(--ui-border-strong)",
                  color: "var(--ui-text-primary)",
                }}
              >
                <Wrench className="h-3.5 w-3.5" />
                <span>{dict.preview.openGodotEditorBtn}</span>
              </button>
            </>
          ) : (
            <>
              {!isWebRunning ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRunWeb(false)}
                  className="inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium"
                  style={{
                    backgroundColor: "var(--ui-accent)",
                    color: "var(--ui-accent-fg)",
                  }}
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>{dict.preview.runBtn}</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleStopWeb()}
                    className="inline-flex items-center gap-1 rounded border px-2.5 py-1 font-medium"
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
                    className="inline-flex items-center gap-1 rounded border px-2 py-1"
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
                      className="inline-flex items-center gap-1 rounded border px-2 py-1"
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

              <label className="ml-1 inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={coopCoep}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setCoopCoep(next);
                    if (isWebRunning) {
                      void studioApi
                        .startWebPreview(project.id, { coopCoep: next })
                        .then(setWebStatus)
                        .catch(() => {});
                    }
                  }}
                />
                <span style={{ color: "var(--ui-text-secondary)" }}>
                  {dict.preview.coopCoepLabel}
                </span>
              </label>
            </>
          )}
        </div>

        {/* 右侧实时调参与诊断抽屉开关 */}
        <div className="flex items-center gap-1.5">
          {/* 悬浮窗开关：把当前引擎的预览画面弹到置顶悬浮窗，再次点击收回面板 */}
          <button
            type="button"
            aria-pressed={floating}
            onClick={() => setFloating((v) => !v)}
            title={floating ? dict.preview.dockBtn : dict.preview.floatTooltip}
            className="inline-flex items-center gap-1 rounded border px-2 py-1"
            style={{
              borderColor: floating ? "var(--ui-accent)" : "var(--ui-border-strong)",
              color: floating ? "var(--ui-accent)" : "var(--ui-text-secondary)",
            }}
          >
            <PictureInPicture2 className="h-3.5 w-3.5" />
            <span>{floating ? dict.preview.dockBtn : dict.preview.floatBtn}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowTuning((v) => !v)}
            className="inline-flex items-center gap-1 rounded border px-2 py-1"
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
            className="inline-flex items-center gap-1 rounded border px-2 py-1"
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
        </div>
      </div>

      {/* 状态提示条 */}
      {bannerMsg ? (
        <div
          className="flex items-center justify-between border-b px-3 py-1.5 text-xs"
          style={{
            borderColor: "var(--ui-border)",
            color: bannerMsg.kind === "error" ? "var(--ui-danger)" : "var(--ui-success)",
            backgroundColor: "var(--ui-bg-elevated)",
          }}
        >
          <span className="truncate">{bannerMsg.text}</span>
          {engineTab === "web" && !isProjectTrustedToRun(project) ? (
            <button
              type="button"
              onClick={() => void handleRunWeb(true)}
              className="ml-3 inline-flex shrink-0 items-center gap-1 rounded px-2 py-0.5 font-medium"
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
      ) : null}

      {/* 主游戏画面承载区 */}
      <div className="relative flex-1 overflow-hidden">
        {/* 悬浮期间原位显示占位提示，可一键收回 */}
        {floating ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-xs">
            <PictureInPicture2 className="h-8 w-8" style={{ color: "var(--ui-text-muted)" }} />
            <p style={{ color: "var(--ui-text-secondary)" }}>{dict.preview.floatingPlaceholder}</p>
            <button
              type="button"
              onClick={() => setFloating(false)}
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
          title={`${engineTab === "godot" ? dict.preview.engineGodot : dict.preview.engineWeb} · ${dict.preview.floatingTitle}`}
          dockLabel={dict.preview.dockBtn}
          onDock={() => setFloating(false)}
          onLayoutChange={setFloatingLayoutKey}
        >
        {engineTab === "godot" ? (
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
              visible={visible && engineTab === "godot"}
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
              visible={visible && engineTab === "godot"}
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
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleInitGodot()}
                className="rounded border px-3 py-1.5 font-medium"
                style={{
                  borderColor: "var(--ui-border-strong)",
                  color: "var(--ui-text-primary)",
                }}
              >
                {dict.preview.initGodotBtn}
              </button>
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
          <div className="flex h-full flex-col items-center justify-center p-8 text-center text-xs">
            <Globe className="h-8 w-8" style={{ color: "var(--ui-text-muted)" }} />
            <p className="mt-3 max-w-md leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
              {dict.preview.webStoppedHint}
            </p>
          </div>
        )}
        </FloatingPreviewShell>
      </div>

      {/* 底部可折叠实时手感调参面板（免重启、零 Token 热推 + 一键原子落盘） */}
      {showTuning ? (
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
                        onChange={(e) =>
                          void handleTuningPatch(param.id, Number(e.target.value))
                        }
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
      {showConsole ? (
        <div
          className="h-44 shrink-0 overflow-y-auto border-t p-3 font-mono text-[11px]"
          style={{
            backgroundColor: "var(--ui-bg-muted)",
            borderColor: "var(--ui-border)",
          }}
        >
          {engineTab === "godot" ? (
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
