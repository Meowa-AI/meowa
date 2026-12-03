// 焦点隔离且免疫输入法候选窗干扰的 Godot 4.6 实时离屏帧流 Canvas 视口组件
import React, { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { useStudioPreferences } from "../i18n.js";

const HEADER_BYTES = 8;
const FRAME_MAGIC = 0x4d;
const FORMAT_JPEG = 1;
const FORMAT_RAW_RGBA8 = 2;
const STREAM_MAX_AREA = 1280 * 720;
const STREAM_MAX_DPR = 1.25;

type PendingCanvasFrame =
  | {
      readonly kind: "raw";
      readonly width: number;
      readonly height: number;
      readonly data: Uint8ClampedArray<ArrayBuffer>;
    }
  | {
      readonly kind: "bitmap";
      readonly width: number;
      readonly height: number;
      readonly bitmap: ImageBitmap;
    };

/** 按容器长宽比与 720p 总像素预算等比计算离屏推流分辨率 */
export function computeStreamViewportSize(
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio = 1,
): { width: number; height: number } {
  const effectiveDpr = Math.max(1, Math.min(STREAM_MAX_DPR, devicePixelRatio || 1));
  const rawW = Math.max(64, cssWidth * effectiveDpr);
  const rawH = Math.max(64, cssHeight * effectiveDpr);
  const scale = Math.min(1, 1600 / rawW, 1080 / rawH, Math.sqrt(STREAM_MAX_AREA / (rawW * rawH)));
  const scaledW = Math.round(rawW * scale);
  const scaledH = Math.round(rawH * scale);
  return {
    width: Math.max(64, scale < 1 ? scaledW & ~1 : scaledW),
    height: Math.max(64, scale < 1 ? scaledH & ~1 : scaledH),
  };
}

/** 物理按键 KeyboardEvent.code 到 Godot 4 键名的确定性映射表（彻底免疫中文输入法干扰） */
const CODE_TO_GODOT_KEY: Readonly<Record<string, string>> = {
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Space: "Space",
  Enter: "Enter",
  NumpadEnter: "Enter",
  Escape: "Escape",
  Backspace: "Backspace",
  Tab: "Tab",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  ShiftLeft: "Shift",
  ShiftRight: "Shift",
  ControlLeft: "Ctrl",
  ControlRight: "Ctrl",
  AltLeft: "Alt",
  AltRight: "Alt",
  MetaLeft: "Meta",
  MetaRight: "Meta",
  CapsLock: "Capslock",
  Minus: "Minus",
  Equal: "Equal",
  BracketLeft: "BracketLeft",
  BracketRight: "BracketRight",
  Backslash: "BackSlash",
  Semicolon: "Semicolon",
  Quote: "Apostrophe",
  Backquote: "QuoteLeft",
  Comma: "Comma",
  Period: "Period",
  Slash: "Slash",
  NumpadAdd: "Kp Add",
  NumpadSubtract: "Kp Subtract",
  NumpadMultiply: "Kp Multiply",
  NumpadDivide: "Kp Divide",
  NumpadDecimal: "Kp Period",
};

export function mapDomCodeToGodotKey(code: string): string | null {
  if (code.startsWith("Key") && code.length === 4) return code.slice(3);
  if (code.startsWith("Digit") && code.length === 6) return code.slice(5);
  if (code.startsWith("Numpad") && code.length === 7) {
    const digit = code.slice(6);
    if (digit >= "0" && digit <= "9") return `Kp ${digit}`;
  }
  if (/^F(?:[1-9]|1[0-2])$/u.test(code)) return code;
  return CODE_TO_GODOT_KEY[code] ?? null;
}

function mapDomButtonToGodot(button: number): number {
  if (button === 0) return 1;
  if (button === 1) return 3;
  if (button === 2) return 2;
  if (button === 3) return 8;
  if (button === 4) return 9;
  return 1;
}

function syncDesktopKeyboardLock(locked: boolean): void {
  if (typeof window === "undefined") return;
  void window.meowaDesktop?.setGameKeyboardLock?.(locked).catch(() => {});
}

export interface GodotCanvasViewportProps {
  readonly streamWsUrl: string;
  readonly visible: boolean;
  readonly onStreamClosed?: () => void;
}

export function GodotCanvasViewport({
  streamWsUrl,
  visible,
  onStreamClosed,
}: GodotCanvasViewportProps): React.ReactElement {
  const { dict } = useStudioPreferences();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const onClosedRef = useRef(onStreamClosed);
  onClosedRef.current = onStreamClosed;

  const gameWindowSizeRef = useRef<{ width: number; height: number }>({
    width: 1280,
    height: 720,
  });
  const pendingMotionRef = useRef<{
    x: number;
    y: number;
    relX: number;
    relY: number;
    mask: number;
  } | null>(null);
  const motionRafRef = useRef<number | null>(null);

  const [hasFirstFrame, setHasFirstFrame] = useState(false);
  const [isRawPixelFrame, setIsRawPixelFrame] = useState(false);
  const [gameMouseCaptured, setGameMouseCaptured] = useState(false);
  const [pointerLocked, setPointerLocked] = useState(false);
  const [focused, setFocused] = useState(false);
  const [agentControlling, setAgentControlling] = useState(false);
  const [aspectRatio, setAspectRatio] = useState(16 / 9);

  const sendJson = (payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  };

  const cancelPendingMotion = () => {
    if (motionRafRef.current !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame?.(motionRafRef.current);
      motionRafRef.current = null;
    }
    pendingMotionRef.current = null;
  };

  const flushPendingMotion = () => {
    if (motionRafRef.current !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame?.(motionRafRef.current);
      motionRafRef.current = null;
    }
    const motion = pendingMotionRef.current;
    if (!motion) return;
    pendingMotionRef.current = null;
    sendJson({
      type: "mouse_motion",
      x: motion.x,
      y: motion.y,
      relX: motion.relX,
      relY: motion.relY,
      mask: motion.mask,
    });
  };

  useEffect(() => {
    if (!visible) {
      cancelPendingMotion();
      syncDesktopKeyboardLock(false);
      sendJson({ type: "release_all" });
    }
  }, [visible]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !streamWsUrl) return undefined;

    let disposed = false;
    let decoding = false;
    let queuedBuffer: ArrayBuffer | null = null;
    let pendingPaint: PendingCanvasFrame | null = null;
    let paintRafId: number | null = null;
    let resizeTimer: number | null = null;
    let lastSentWidth = 0;
    let lastSentHeight = 0;
    let prevRawPixel: boolean | null = null;
    let prevCaptured: boolean | null = null;
    let markedFirstFrame = false;

    ctxRef.current = null;
    setHasFirstFrame(false);
    setAgentControlling(false);

    const ws = new WebSocket(streamWsUrl);
    ws.binaryType = "arraybuffer";
    wsRef.current = ws;

    const releasePendingPaint = () => {
      if (paintRafId !== null && typeof window !== "undefined") {
        window.cancelAnimationFrame?.(paintRafId);
        paintRafId = null;
      }
      if (pendingPaint?.kind === "bitmap") {
        pendingPaint.bitmap.close();
      }
      pendingPaint = null;
    };

    const paintFrameNow = (frame: PendingCanvasFrame) => {
      const canvas = canvasRef.current;
      if (!canvas || disposed) {
        if (frame.kind === "bitmap") frame.bitmap.close();
        return;
      }
      let ctx = ctxRef.current;
      if (!ctx) {
        ctx = canvas.getContext("2d", { alpha: false });
        ctxRef.current = ctx;
      }
      if (!ctx) {
        if (frame.kind === "bitmap") frame.bitmap.close();
        return;
      }
      if (canvas.width !== frame.width || canvas.height !== frame.height) {
        canvas.width = frame.width;
        canvas.height = frame.height;
        setAspectRatio(Math.max(1, frame.width) / Math.max(1, frame.height));
      }
      if (frame.kind === "raw") {
        if (typeof ImageData !== "undefined") {
          ctx.putImageData(new ImageData(frame.data, frame.width, frame.height), 0, 0);
        }
      } else {
        ctx.drawImage(frame.bitmap, 0, 0);
        frame.bitmap.close();
      }
    };

    const scheduleFramePaint = (frame: PendingCanvasFrame) => {
      if (!markedFirstFrame) {
        paintFrameNow(frame);
        markedFirstFrame = true;
        setHasFirstFrame(true);
        return;
      }
      if (pendingPaint?.kind === "bitmap") {
        pendingPaint.bitmap.close();
      }
      pendingPaint = frame;
      if (paintRafId === null) {
        if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
          paintRafId = window.requestAnimationFrame(() => {
            paintRafId = null;
            const latest = pendingPaint;
            pendingPaint = null;
            if (latest) paintFrameNow(latest);
          });
        } else {
          const latest = pendingPaint;
          pendingPaint = null;
          if (latest) paintFrameNow(latest);
        }
      }
    };

    const syncStreamState = () => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const shouldStream = visible && document.visibilityState === "visible";
      ws.send(JSON.stringify({ type: "set_stream", active: shouldStream, targetFps: 60 }));
    };

    const sendViewportResize = () => {
      if (disposed || !visible || ws.readyState !== WebSocket.OPEN) return;
      const rect = container.getBoundingClientRect();
      if (rect.width < 64 || rect.height < 64) return;
      const dpr = window.devicePixelRatio || 1;
      const { width, height } = computeStreamViewportSize(rect.width, rect.height, dpr);
      if (width === lastSentWidth && height === lastSentHeight) return;
      lastSentWidth = width;
      lastSentHeight = height;
      ws.send(JSON.stringify({ type: "resize", width, height }));
    };

    const scheduleResize = () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null;
        sendViewportResize();
      }, 140);
    };

    const decodeIncomingFrame = async (buffer: ArrayBuffer) => {
      if (disposed || buffer.byteLength <= HEADER_BYTES) return;
      const view = new DataView(buffer, 0, HEADER_BYTES);
      if (view.getUint8(0) !== FRAME_MAGIC) return;

      const fmt = view.getUint8(1);
      const width = view.getUint16(2, true);
      const height = view.getUint16(4, true);
      const flags = view.getUint16(6, true);
      if (width === 0 || height === 0) return;

      const captured = (flags & 1) !== 0;
      if (prevCaptured !== captured) {
        prevCaptured = captured;
        setGameMouseCaptured(captured);
        if (!captured && document.pointerLockElement === canvasRef.current) {
          void document.exitPointerLock?.();
        }
      }
      const isRaw = fmt === FORMAT_RAW_RGBA8;
      if (prevRawPixel !== isRaw) {
        prevRawPixel = isRaw;
        setIsRawPixelFrame(isRaw);
      }

      if (fmt === FORMAT_RAW_RGBA8) {
        const byteCount = width * height * 4;
        if (buffer.byteLength < HEADER_BYTES + byteCount) return;
        const clamped = new Uint8ClampedArray(buffer, HEADER_BYTES, byteCount);
        scheduleFramePaint({ kind: "raw", width, height, data: clamped });
        return;
      }

      if (fmt === FORMAT_JPEG && typeof createImageBitmap === "function") {
        const blob = new Blob([new Uint8Array(buffer, HEADER_BYTES)], { type: "image/jpeg" });
        const bitmap = await createImageBitmap(blob);
        if (disposed) {
          bitmap.close();
          return;
        }
        scheduleFramePaint({
          kind: "bitmap",
          width: bitmap.width,
          height: bitmap.height,
          bitmap,
        });
      }
    };

    const pumpDecodeQueue = () => {
      if (decoding || queuedBuffer === null || disposed) return;
      const next = queuedBuffer;
      queuedBuffer = null;
      decoding = true;
      void decodeIncomingFrame(next)
        .catch(() => {})
        .finally(() => {
          decoding = false;
          if (queuedBuffer !== null && !disposed) {
            pumpDecodeQueue();
          }
        });
    };

    ws.addEventListener("open", () => {
      if (disposed) return;
      syncStreamState();
      sendViewportResize();
    });

    ws.addEventListener("close", () => {
      if (disposed) return;
      onClosedRef.current?.();
    });

    ws.addEventListener("message", (event) => {
      if (disposed) return;
      if (event.data instanceof ArrayBuffer) {
        queuedBuffer = event.data;
        pumpDecodeQueue();
        return;
      }
      if (typeof event.data === "string") {
        try {
          const parsed = JSON.parse(event.data) as {
            event?: string;
            windowWidth?: number;
            windowHeight?: number;
            mouseCaptured?: boolean;
            active?: boolean;
          };
          if (parsed.event === "stream_meta") {
            if (typeof parsed.windowWidth === "number" && typeof parsed.windowHeight === "number") {
              const nextW = Math.max(1, parsed.windowWidth);
              const nextH = Math.max(1, parsed.windowHeight);
              gameWindowSizeRef.current = { width: nextW, height: nextH };
              setAspectRatio(nextW / nextH);
            }
            if (
              typeof parsed.mouseCaptured === "boolean" &&
              prevCaptured !== parsed.mouseCaptured
            ) {
              prevCaptured = parsed.mouseCaptured;
              setGameMouseCaptured(parsed.mouseCaptured);
              if (!parsed.mouseCaptured && document.pointerLockElement === canvasRef.current) {
                void document.exitPointerLock?.();
              }
            }
          } else if (parsed.event === "agent_control") {
            setAgentControlling(parsed.active === true);
          }
        } catch {
          // 忽略未知消息
        }
      }
    });

    const releaseAllInputs = () => {
      cancelPendingMotion();
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "release_all" }));
      }
    };

    const handleVisibilityChange = () => {
      syncStreamState();
      if (document.visibilityState !== "visible") {
        syncDesktopKeyboardLock(false);
        releaseAllInputs();
      }
    };

    const handleWindowBlur = () => {
      syncDesktopKeyboardLock(false);
      releaseAllInputs();
    };

    const handlePointerLockChange = () => {
      const locked = document.pointerLockElement === canvasRef.current;
      setPointerLocked(locked);
      if (!locked) {
        releaseAllInputs();
      }
    };

    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(scheduleResize) : null;
    resizeObserver?.observe(container);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    document.addEventListener("pointerlockchange", handlePointerLockChange);
    window.addEventListener("blur", handleWindowBlur);

    return () => {
      disposed = true;
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      releasePendingPaint();
      cancelPendingMotion();
      resizeObserver?.disconnect();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      document.removeEventListener("pointerlockchange", handlePointerLockChange);
      window.removeEventListener("blur", handleWindowBlur);
      syncDesktopKeyboardLock(false);
      releaseAllInputs();
      if (document.pointerLockElement === canvasRef.current) {
        void document.exitPointerLock?.();
      }
      wsRef.current = null;
      ws.close();
    };
  }, [streamWsUrl, visible]);

  const mapPointerCoords = (
    e: React.PointerEvent<HTMLCanvasElement> | React.WheelEvent<HTMLCanvasElement>,
  ) => {
    const canvas = canvasRef.current;
    const gameSize = gameWindowSizeRef.current;
    if (!canvas) return { x: 0, y: 0, relX: 0, relY: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = gameSize.width / Math.max(1, rect.width);
    const scaleY = gameSize.height / Math.max(1, rect.height);
    const x = Math.max(0, Math.min(gameSize.width, (e.clientX - rect.left) * scaleX));
    const y = Math.max(0, Math.min(gameSize.height, (e.clientY - rect.top) * scaleY));
    const movementX = "movementX" in e ? e.movementX : 0;
    const movementY = "movementY" in e ? e.movementY : 0;
    return { x, y, relX: movementX * scaleX, relY: movementY * scaleY };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.focus({ preventScroll: true });
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // 忽略合成事件异常
    }
    if (gameMouseCaptured && document.pointerLockElement !== canvas) {
      try {
        void canvas.requestPointerLock?.();
      } catch {
        // 忽略沙盒指针锁拒绝
      }
    }
    flushPendingMotion();
    const coords = mapPointerCoords(e);
    sendJson({
      type: "mouse_button",
      x: coords.x,
      y: coords.y,
      button: mapDomButtonToGodot(e.button),
      pressed: true,
      doubleClick: e.detail === 2,
      mask: e.buttons,
    });
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture?.(e.pointerId);
      }
    } catch {
      // 忽略异常释放
    }
    flushPendingMotion();
    const coords = mapPointerCoords(e);
    sendJson({
      type: "mouse_button",
      x: coords.x,
      y: coords.y,
      button: mapDomButtonToGodot(e.button),
      pressed: false,
      doubleClick: false,
      mask: e.buttons,
    });
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const coords = mapPointerCoords(e);
    const prev = pendingMotionRef.current;
    if (prev) {
      prev.x = coords.x;
      prev.y = coords.y;
      prev.relX += coords.relX;
      prev.relY += coords.relY;
      prev.mask = e.buttons;
    } else {
      pendingMotionRef.current = {
        x: coords.x,
        y: coords.y,
        relX: coords.relX,
        relY: coords.relY,
        mask: e.buttons,
      };
    }
    if (motionRafRef.current === null) {
      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        motionRafRef.current = window.requestAnimationFrame(() => {
          motionRafRef.current = null;
          flushPendingMotion();
        });
      } else {
        flushPendingMotion();
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (e.deltaY === 0) return;
    flushPendingMotion();
    const coords = mapPointerCoords(e);
    sendJson({
      type: "mouse_button",
      x: coords.x,
      y: coords.y,
      button: e.deltaY < 0 ? 4 : 5,
      pressed: true,
      doubleClick: false,
      mask: e.buttons,
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (e.code === "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      cancelPendingMotion();
      if (!e.shiftKey && !e.repeat) {
        sendJson({
          type: "key",
          godotKey: "Escape",
          unicode: 0,
          pressed: true,
          echo: false,
          shift: false,
          ctrl: false,
          alt: false,
          meta: false,
        });
        sendJson({
          type: "key",
          godotKey: "Escape",
          unicode: 0,
          pressed: false,
          echo: false,
          shift: false,
          ctrl: false,
          alt: false,
          meta: false,
        });
      }
      if (document.pointerLockElement === canvasRef.current) {
        void document.exitPointerLock?.();
      }
      sendJson({ type: "release_all" });
      syncDesktopKeyboardLock(false);
      canvasRef.current?.blur();
      return;
    }

    e.preventDefault();
    e.stopPropagation();
    const godotKey = mapDomCodeToGodotKey(e.code);
    if (!godotKey) return;

    flushPendingMotion();
    const isImeComposing =
      Boolean(e.nativeEvent?.isComposing) || e.key === "Process" || e.keyCode === 229;
    const unicode = !isImeComposing && e.key.length === 1 ? (e.key.codePointAt(0) ?? 0) : 0;
    sendJson({
      type: "key",
      godotKey,
      unicode,
      pressed: true,
      echo: e.repeat,
      shift: e.shiftKey,
      ctrl: e.ctrlKey,
      alt: e.altKey,
      meta: e.metaKey,
    });
  };

  const handleKeyUp = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (e.code === "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const godotKey = mapDomCodeToGodotKey(e.code);
    if (!godotKey) return;

    flushPendingMotion();
    sendJson({
      type: "key",
      godotKey,
      unicode: 0,
      pressed: false,
      echo: false,
      shift: e.shiftKey,
      ctrl: e.ctrlKey,
      alt: e.altKey,
      meta: e.metaKey,
    });
  };

  const pillText = agentControlling
    ? dict.preview.godotAgentControlling
    : hasFirstFrame && gameMouseCaptured && !pointerLocked
      ? dict.preview.godotClickToCaptureMouse
      : hasFirstFrame && !focused
        ? dict.preview.godotClickToControl
        : null;

  return (
    <div
      ref={containerRef}
      className="relative flex h-full w-full items-center justify-center overflow-hidden bg-black select-none"
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (e.target !== canvasRef.current) {
          canvasRef.current?.focus({ preventScroll: true });
        }
      }}
    >
      <canvas
        ref={canvasRef}
        role="application"
        data-godot-viewport=""
        tabIndex={0}
        onFocus={() => {
          setFocused(true);
          syncDesktopKeyboardLock(true);
        }}
        onBlur={() => {
          cancelPendingMotion();
          setFocused(false);
          syncDesktopKeyboardLock(false);
          sendJson({ type: "release_all" });
        }}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={handleKeyDown}
        onKeyUp={handleKeyUp}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={() => {
          cancelPendingMotion();
          sendJson({ type: "release_all" });
        }}
        onWheel={handleWheel}
        style={{
          aspectRatio: String(aspectRatio),
          imageRendering: isRawPixelFrame ? "pixelated" : "auto",
          outline: focused ? "2px solid var(--ui-accent)" : "none",
        }}
        className="max-h-full max-w-full cursor-crosshair"
      />

      {!hasFirstFrame ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 bg-black/80 text-xs text-white">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>{dict.preview.godotConnecting}</span>
        </div>
      ) : null}

      {pillText ? (
        <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-white/15 bg-black/75 px-3 py-1 text-[11px] text-white/90">
          {pillText}
        </div>
      ) : null}
    </div>
  );
}
