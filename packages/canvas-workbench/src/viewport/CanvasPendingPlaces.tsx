// 画布上实时可拖拽的 AI 生成占位卡（1:1 对齐 nano-banana-webapp Quiet Horizon CanvasPendingPlaces）
// 磨砂玻璃底 + 缓慢漂移双径向柔光 + 扩散波纹点阵 + 自量化 --pending-px 恒定细描边与圆角；
// 支持拖拽改变终态落点、中键透传平移画布、极小缩放自动降级为精简 Spinner。
import React, { useRef } from "react";
import { X } from "lucide-react";
import type { CanvasPendingPlace } from "../core/canvasLayout.js";

export interface CanvasPendingPlacesProps {
  readonly places: readonly CanvasPendingPlace[];
  readonly zoom: number;
  readonly locale: "zh-CN" | "en";
  readonly onMovePlace: (id: string, nextPos: { readonly x: number; readonly y: number }) => void;
  readonly onDismissPlace?: (id: string) => void;
}

export const CanvasPendingPlaces = React.memo(function CanvasPendingPlaces(
  props: CanvasPendingPlacesProps,
): React.ReactElement | null {
  const { places, zoom, locale, onMovePlace, onDismissPlace } = props;
  const dragRef = useRef<{
    readonly id: string;
    readonly pointerId: number;
    readonly startClientX: number;
    readonly startClientY: number;
    readonly origX: number;
    readonly origY: number;
  } | null>(null);

  if (places.length === 0) return null;
  const isZh = locale === "zh-CN";
  // 按 2 的幂次量化单屏幕像素对应的世界尺寸，避免细微缩放时高频重算布局
  const quantizedPixel = 2 ** Math.round(Math.log2(1 / Math.max(0.05, zoom)));

  return (
    <>
      {places.map((place) => {
        const screenW = place.rect.width * zoom;
        const screenH = place.rect.height * zoom;
        const screenSide = Math.min(screenW, screenH);
        const isSmall = screenSide < 52;

        return (
          <div
            key={place.id}
            data-canvas-pending-place={place.id}
            role="status"
            aria-label={place.label}
            className={`qh-pending-place group pointer-events-auto cursor-grab active:cursor-grabbing ${
              isSmall ? "is-small" : ""
            }`}
            style={
              {
                left: `${place.rect.x}px`,
                top: `${place.rect.y}px`,
                width: `${place.rect.width}px`,
                height: `${place.rect.height}px`,
                "--pending-px": `${quantizedPixel}px`,
              } as React.CSSProperties
            }
            onPointerDown={(e) => {
              // 仅拦截左键拖动占位卡；中键放行给外层画布平移
              if (e.button !== 0) return;
              if ((e.target as HTMLElement | null)?.closest("button")) return;
              e.stopPropagation();
              e.currentTarget.setPointerCapture(e.pointerId);
              dragRef.current = {
                id: place.id,
                pointerId: e.pointerId,
                startClientX: e.clientX,
                startClientY: e.clientY,
                origX: place.rect.x,
                origY: place.rect.y,
              };
            }}
            onPointerMove={(e) => {
              const drag = dragRef.current;
              if (!drag || drag.id !== place.id || drag.pointerId !== e.pointerId) return;
              e.stopPropagation();
              const dx = (e.clientX - drag.startClientX) / Math.max(0.05, zoom);
              const dy = (e.clientY - drag.startClientY) / Math.max(0.05, zoom);
              onMovePlace(place.id, {
                x: Math.round(drag.origX + dx),
                y: Math.round(drag.origY + dy),
              });
            }}
            onPointerUp={(e) => {
              if (dragRef.current?.pointerId === e.pointerId) {
                dragRef.current = null;
              }
            }}
            onLostPointerCapture={() => {
              dragRef.current = null;
            }}
          >
            <span className="qh-pending-place-glow" aria-hidden="true" />
            <span className="qh-pending-place-dots" aria-hidden="true">
              <i />
            </span>

            {onDismissPlace && !isSmall ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDismissPlace(place.id);
                }}
                title={isZh ? "取消此生成占位" : "Dismiss placeholder"}
                className="absolute top-1.5 right-1.5 z-20 inline-grid h-5 w-5 place-items-center rounded-full opacity-0 transition-opacity hover:bg-[var(--qh-control)] group-hover:opacity-80"
                style={{
                  color: "var(--qh-muted)",
                  transform: `scale(${quantizedPixel})`,
                  transformOrigin: "top right",
                }}
              >
                <X size={12} />
              </button>
            ) : null}

            {screenSide >= 24 ? (
              <div
                className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center text-center"
                style={{
                  gap: `${quantizedPixel * 10}px`,
                  padding: `${quantizedPixel * 12}px`,
                  color: "var(--qh-text)",
                }}
              >
                <i className="qh-pending-place-spinner" aria-hidden="true" />
                {screenW >= 110 && screenH >= 84 ? (
                  <span
                    className="max-w-full truncate font-medium"
                    style={{ fontSize: `${quantizedPixel * 12}px`, lineHeight: 1.4 }}
                  >
                    {place.label}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
    </>
  );
});
