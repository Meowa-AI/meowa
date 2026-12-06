// 实时预览悬浮窗外壳：在原位与悬浮两种形态间切换，同一 DOM 节点内完成形态变化，
// 保证 iframe / Godot 视口不被卸载重挂（游戏状态、帧流连接与原生子窗口均保持不变）
import React, { useCallback, useEffect, useRef, useState } from "react";
import { GripHorizontal, PanelRight } from "lucide-react";
import {
  FLOATING_PREVIEW_HEADER_HEIGHT,
  clampFloatingPreviewFrame,
  defaultFloatingPreviewFrame,
  moveFloatingPreviewFrame,
  parseStoredFloatingPreviewFrame,
  resizeFloatingPreviewFrame,
  type FloatingPreviewFrame,
  type FloatingPreviewResizeDirection,
  type FloatingPreviewViewport,
} from "./floating-preview-geometry.js";

/** 悬浮窗位置尺寸存档键（全局共享，下次打开沿用上次的位置与大小） */
const FLOATING_PREVIEW_STORAGE_KEY = "meowa.floatingPreview.frame";

/** 悬浮窗层级：高于常规界面，低于模态弹窗（z-50），避免遮挡设置/确认框 */
const FLOATING_PREVIEW_Z_INDEX = 45;

/** 八方向拉伸手柄的命中区域（落在内容区外沿，确保原生 HWND 嵌入时依然可抓取） */
const RESIZE_HANDLES: ReadonlyArray<{
  readonly direction: FloatingPreviewResizeDirection;
  readonly className: string;
  readonly cursor: string;
}> = [
  { direction: "north", className: "inset-x-2 -top-1 h-2", cursor: "ns-resize" },
  { direction: "south", className: "inset-x-2 -bottom-1 h-2", cursor: "ns-resize" },
  { direction: "west", className: "inset-y-2 -left-1 w-2", cursor: "ew-resize" },
  { direction: "east", className: "inset-y-2 -right-1 w-2", cursor: "ew-resize" },
  { direction: "northwest", className: "-left-1.5 -top-1.5 h-3.5 w-3.5", cursor: "nwse-resize" },
  { direction: "northeast", className: "-right-1.5 -top-1.5 h-3.5 w-3.5", cursor: "nesw-resize" },
  { direction: "southwest", className: "-bottom-1.5 -left-1.5 h-3.5 w-3.5", cursor: "nesw-resize" },
  { direction: "southeast", className: "-bottom-1.5 -right-1.5 h-3.5 w-3.5", cursor: "nwse-resize" },
];

/** 进行中的拖拽/拉伸手势：direction 为 null 表示移动 */
interface FloatingGesture {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly startFrame: FloatingPreviewFrame;
  readonly direction: FloatingPreviewResizeDirection | null;
  readonly cursor: string;
}

function readViewport(): FloatingPreviewViewport {
  return {
    width: typeof window !== "undefined" && window.innerWidth > 0 ? window.innerWidth : 1280,
    height: typeof window !== "undefined" && window.innerHeight > 0 ? window.innerHeight : 720,
  };
}

function loadInitialFrame(): FloatingPreviewFrame {
  const viewport = readViewport();
  let stored: FloatingPreviewFrame | null = null;
  try {
    stored = parseStoredFloatingPreviewFrame(
      window.localStorage.getItem(FLOATING_PREVIEW_STORAGE_KEY),
    );
  } catch {
    // localStorage 不可用时回落默认位置
  }
  return stored
    ? clampFloatingPreviewFrame(stored, viewport)
    : defaultFloatingPreviewFrame(viewport);
}

function persistFrame(frame: FloatingPreviewFrame): void {
  try {
    window.localStorage.setItem(FLOATING_PREVIEW_STORAGE_KEY, JSON.stringify(frame));
  } catch {
    // 存档失败不影响本次会话使用
  }
}

export interface FloatingPreviewShellProps {
  /** 是否处于悬浮形态 */
  readonly floating: boolean;
  /** 标题栏文案（如「Godot 4.6 · 悬浮预览」） */
  readonly title: string;
  /** 收回按钮文案（无障碍标签与悬停提示） */
  readonly dockLabel: string;
  /** 点击收回：退出悬浮形态回到原位 */
  readonly onDock: () => void;
  /** 外框变化回调（移动/拉伸/视口变化），供原生 HWND 视口同步物理裁剪框 */
  readonly onLayoutChange?: (layoutKey: string) => void;
  readonly children: React.ReactNode;
}

export function FloatingPreviewShell(props: FloatingPreviewShellProps): React.ReactElement {
  const { floating, title, dockLabel, onDock, onLayoutChange, children } = props;
  const [frame, setFrame] = useState<FloatingPreviewFrame>(loadInitialFrame);
  const [gesture, setGesture] = useState<FloatingGesture | null>(null);
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const onLayoutChangeRef = useRef(onLayoutChange);
  onLayoutChangeRef.current = onLayoutChange;

  // 形态或外框变化后通知上层（原生 HWND 视口靠它在移动时重新定位子窗口）
  useEffect(() => {
    onLayoutChangeRef.current?.(
      floating ? `${frame.x}:${frame.y}:${frame.width}:${frame.height}` : "docked",
    );
  }, [floating, frame]);

  // 宿主窗口缩放时把悬浮窗钳制回可视区域
  useEffect(() => {
    if (!floating) return undefined;
    const onResize = () => {
      setFrame((prev) => clampFloatingPreviewFrame(prev, readViewport()));
    };
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [floating]);

  // 手势期间在 window 上监听指针，松开、取消或窗口失焦时结束并存档
  useEffect(() => {
    if (!gesture) return undefined;

    const onMove = (event: PointerEvent) => {
      if (event.pointerId !== gesture.pointerId) return;
      const dx = event.clientX - gesture.startX;
      const dy = event.clientY - gesture.startY;
      const viewport = readViewport();
      setFrame(
        gesture.direction === null
          ? moveFloatingPreviewFrame(gesture.startFrame, dx, dy, viewport)
          : resizeFloatingPreviewFrame(gesture.startFrame, gesture.direction, dx, dy, viewport),
      );
    };
    const finish = () => {
      persistFrame(frameRef.current);
      setGesture(null);
    };
    const onUp = (event: PointerEvent) => {
      if (event.pointerId === gesture.pointerId) finish();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("blur", finish);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("blur", finish);
    };
  }, [gesture]);

  // 退出悬浮形态时中止进行中的手势
  useEffect(() => {
    if (!floating) setGesture(null);
  }, [floating]);

  const beginGesture = useCallback(
    (
      event: React.PointerEvent<HTMLElement>,
      direction: FloatingPreviewResizeDirection | null,
      cursor: string,
    ) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      setGesture({
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startFrame: frameRef.current,
        direction,
        cursor,
      });
    },
    [],
  );

  // 注意：外壳不能使用 role="dialog" / aria-modal，否则会被原生 HWND 视口误判为模态遮挡而隐藏游戏画面
  return (
    <section
      aria-label={floating ? title : undefined}
      data-floating-preview={floating ? "" : undefined}
      className={floating ? "select-none overflow-visible rounded-lg border shadow-2xl" : ""}
      style={
        floating
          ? {
              position: "fixed",
              left: frame.x,
              top: frame.y,
              width: frame.width,
              height: frame.height,
              zIndex: FLOATING_PREVIEW_Z_INDEX,
              backgroundColor: "var(--ui-bg-surface)",
              borderColor: "var(--ui-border-strong)",
            }
          : { position: "absolute", inset: 0 }
      }
    >
      {floating ? (
        <header
          className="flex items-center gap-1.5 rounded-t-lg border-b pl-2 pr-1 text-xs"
          style={{
            height: FLOATING_PREVIEW_HEADER_HEIGHT,
            cursor: gesture?.direction === null ? "grabbing" : "grab",
            backgroundColor: "var(--ui-bg-muted)",
            borderColor: "var(--ui-border)",
            color: "var(--ui-text-secondary)",
            touchAction: "none",
          }}
          onPointerDown={(event) => beginGesture(event, null, "grabbing")}
        >
          <GripHorizontal className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--ui-text-muted)" }} />
          <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
          <button
            type="button"
            aria-label={dockLabel}
            title={dockLabel}
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded hover:bg-black/10"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={onDock}
          >
            <PanelRight className="h-3.5 w-3.5" />
          </button>
        </header>
      ) : null}

      {/* 内容区：无论形态如何都保持同一节点，避免预览被重新挂载 */}
      <div
        className={floating ? "overflow-hidden rounded-b-lg" : "overflow-hidden"}
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          top: floating ? FLOATING_PREVIEW_HEADER_HEIGHT : 0,
          pointerEvents: gesture ? "none" : undefined,
        }}
      >
        {children}
      </div>

      {floating
        ? RESIZE_HANDLES.map(({ direction, className, cursor }) => (
            <div
              key={direction}
              role="presentation"
              data-floating-preview-resize={direction}
              className={`absolute ${className}`}
              style={{ cursor, touchAction: "none" }}
              onPointerDown={(event) => beginGesture(event, direction, cursor)}
            />
          ))
        : null}

      {/* 手势期间铺一层全屏透明遮罩，防止指针划过 iframe 时事件被其吞掉 */}
      {gesture ? (
        <div
          className="fixed inset-0"
          style={{ zIndex: FLOATING_PREVIEW_Z_INDEX + 1, cursor: gesture.cursor }}
        />
      ) : null}
    </section>
  );
}
