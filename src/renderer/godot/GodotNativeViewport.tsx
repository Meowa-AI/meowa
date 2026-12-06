// Windows 原生双层 HWND 子窗口嵌入视口组件（支持弹窗遮挡静帧替身 Still Stand-in 与挂载失败自动回退离屏流）
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import type { DesktopGodotWindowBridge, GodotNativeWindowLayout } from "../../shared/godot.js";
import { studioApi } from "../api.js";
import { useStudioPreferences } from "../i18n.js";

function syncDesktopKeyboardLock(locked: boolean): void {
  if (typeof window === "undefined") return;
  void window.meowaDesktop?.setGameKeyboardLock?.(locked).catch(() => {});
}

function measureNativeLayout(el: HTMLElement | null, visible: boolean): GodotNativeWindowLayout {
  const viewportWidth =
    typeof window !== "undefined" && window.innerWidth > 0 ? window.innerWidth : 1280;
  const viewportHeight =
    typeof window !== "undefined" && window.innerHeight > 0 ? window.innerHeight : 720;
  if (!el) {
    return {
      bounds: { x: 0, y: 0, width: 0, height: 0 },
      visible: false,
      viewportWidth,
      viewportHeight,
    };
  }
  const rect = el.getBoundingClientRect();
  return {
    bounds: {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.max(0, Math.round(rect.width)),
      height: Math.max(0, Math.round(rect.height)),
    },
    visible: visible && rect.width >= 16 && rect.height >= 16,
    viewportWidth,
    viewportHeight,
  };
}

export interface GodotNativeViewportProps {
  readonly projectId: string;
  readonly bridge: DesktopGodotWindowBridge;
  readonly runningPid: number;
  readonly windowHandle: number | null;
  readonly controlWsUrl: string | null;
  readonly visible: boolean;
  /** 宿主容器位置标识（悬浮窗移动/拉伸时变化）；ResizeObserver 感知不到纯平移，需借此重新同步子窗口坐标 */
  readonly layoutKey?: string;
  readonly onProcessExited?: () => void;
  /** 原生挂载超时失败时通知上层自动回退至 WebSocket 帧流模式 */
  readonly onFallbackToStream?: () => void;
}

export function GodotNativeViewport({
  projectId,
  bridge,
  runningPid,
  windowHandle,
  controlWsUrl,
  visible,
  layoutKey,
  onProcessExited,
  onFallbackToStream,
}: GodotNativeViewportProps): React.ReactElement {
  const { dict } = useStudioPreferences();
  const elementRef = useRef<HTMLDivElement | null>(null);
  const [attachment] = useState(() => crypto.randomUUID());
  const [attached, setAttached] = useState(false);
  const [knownHwnd, setKnownHwnd] = useState<number | null>(windowHandle);
  const [modalOccluded, setModalOccluded] = useState(false);
  const [stillDataUrl, setStillDataUrl] = useState<string | null>(null);

  const onExitedRef = useRef(onProcessExited);
  onExitedRef.current = onProcessExited;
  const onFallbackRef = useRef(onFallbackToStream);
  onFallbackRef.current = onFallbackToStream;

  useEffect(() => {
    if (typeof windowHandle === "number" && windowHandle > 0) {
      setKnownHwnd(windowHandle);
    }
  }, [windowHandle]);

  const effectiveVisible = visible && !modalOccluded;

  const syncLayout = useCallback(() => {
    const layout = measureNativeLayout(elementRef.current, effectiveVisible);
    void bridge.layout(projectId, attachment, layout).catch(() => {});
  }, [bridge, projectId, attachment, effectiveVisible]);

  // 监听网页模态弹窗（如模型设置弹窗、撤回确认框）打开状态：
  // 弹窗出现瞬间截取毫秒级 JPEG 静帧替身铺底，并立即 SW_HIDE 隐藏原生子窗口，彻底消除 Airspace 遮挡穿透
  useEffect(() => {
    if (typeof document === "undefined") return undefined;

    const checkOverlays = () => {
      const hasModal = Boolean(document.querySelector('[aria-modal="true"], [role="dialog"]'));
      setModalOccluded((prev) => {
        if (prev === hasModal) return prev;
        if (hasModal && visible) {
          void studioApi
            .captureGodotStillDataUrl(projectId)
            .then((url) => {
              if (url) setStillDataUrl(url);
            })
            .catch(() => {});
        } else if (!hasModal) {
          setStillDataUrl(null);
        }
        return hasModal;
      });
    };

    checkOverlays();
    const observer = new MutationObserver(checkOverlays);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-modal", "role"],
    });

    return () => {
      observer.disconnect();
    };
  }, [projectId, visible]);

  // 挂载原生 HWND 并在面板尺寸变化时同步物理裁剪框
  useLayoutEffect(() => {
    const el = elementRef.current;
    if (!el || runningPid <= 0) return undefined;

    let disposed = false;
    let retryTimer: number | null = null;

    const attemptAttach = (attempt: number) => {
      if (disposed || !elementRef.current) return;
      const layout = measureNativeLayout(elementRef.current, effectiveVisible);
      void bridge
        .attach(projectId, attachment, { pid: runningPid, windowHandle: knownHwnd }, layout)
        .then((ok) => {
          if (disposed) return;
          if (ok) {
            setAttached(true);
            syncLayout();
          } else if (attempt < 4) {
            retryTimer = window.setTimeout(() => attemptAttach(attempt + 1), 500);
          } else {
            setAttached(false);
            onFallbackRef.current?.();
          }
        })
        .catch(() => {
          if (disposed) return;
          setAttached(false);
          onFallbackRef.current?.();
        });
    };

    attemptAttach(0);

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncLayout) : null;
    ro?.observe(el);
    window.addEventListener("resize", syncLayout);

    return () => {
      disposed = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      ro?.disconnect();
      window.removeEventListener("resize", syncLayout);
      void bridge.detach(projectId, attachment).catch(() => {});
    };
  }, [bridge, projectId, attachment, runningPid, knownHwnd]);

  useLayoutEffect(() => {
    syncLayout();
    if (!effectiveVisible) {
      syncDesktopKeyboardLock(false);
    }
  }, [effectiveVisible, syncLayout]);

  // 悬浮窗平移或形态切换后立即把原生子窗口对齐到新位置
  useLayoutEffect(() => {
    if (layoutKey === undefined) return;
    syncLayout();
  }, [layoutKey, syncLayout]);

  // 维护零视频流控制通道（active=false，零 GPU 读回开销），监听 Esc/Shift+Esc 焦点归还与 HWND 上报
  useEffect(() => {
    if (!controlWsUrl) return undefined;
    let disposed = false;
    const ws = new WebSocket(controlWsUrl);

    ws.addEventListener("open", () => {
      if (!disposed) {
        ws.send(JSON.stringify({ type: "set_stream", active: false }));
      }
    });

    ws.addEventListener("message", (event) => {
      if (disposed || typeof event.data !== "string") return;
      try {
        const parsed = JSON.parse(event.data) as {
          event?: string;
          windowHandle?: number;
          focused?: boolean;
        };
        if (
          parsed.event === "stream_meta" &&
          typeof parsed.windowHandle === "number" &&
          parsed.windowHandle > 0
        ) {
          setKnownHwnd((prev) => (prev === parsed.windowHandle ? prev : parsed.windowHandle!));
        } else if (parsed.event === "embed_focus_changed") {
          const isFocused = parsed.focused === true;
          syncDesktopKeyboardLock(isFocused);
          if (isFocused) {
            void bridge.focusChild?.(projectId).catch(() => {});
          }
        } else if (parsed.event === "embed_release_focus") {
          syncDesktopKeyboardLock(false);
          void bridge.focusHost().catch(() => {});
        }
      } catch {
        // 忽略无关报文
      }
    });

    ws.addEventListener("close", () => {
      if (disposed) return;
      syncDesktopKeyboardLock(false);
      onExitedRef.current?.();
    });

    return () => {
      disposed = true;
      syncDesktopKeyboardLock(false);
      ws.close();
    };
  }, [controlWsUrl, bridge, projectId]);

  return (
    <div ref={elementRef} className="relative h-full w-full overflow-hidden bg-black">
      {stillDataUrl ? (
        <img
          src={stillDataUrl}
          alt=""
          className="h-full w-full object-contain"
        />
      ) : null}

      {!attached ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 bg-black/80 text-xs text-white">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>{dict.preview.godotAttachingNative}</span>
        </div>
      ) : null}
    </div>
  );
}
