// 无限画布就地图像精修浮层（画布内交互裁切框 / 旋转浮条 / Alpha 杂边修复浮条）与右下角「与 AI 对话」流光胶囊图标
import React, { useId, useRef } from "react";
import { Check, Loader2, RotateCcw, RotateCw, X } from "lucide-react";
import type { NormalizedCropRect } from "../core/canvasImageOps.js";
import type { CanvasImageNode } from "../types.js";

/** 右下角「与 AI 对话」流光胶囊的四芒星 / 运行中旋转轨道 SVG（1:1 对齐 nano-banana-webapp ChatPillGlyph） */
export const ChatFloatingPillGlyph = React.memo(function ChatFloatingPillGlyph(props: {
  readonly busy?: boolean;
}): React.ReactElement {
  const { busy = false } = props;
  const glintId = useId();

  return (
    <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true" className="shrink-0">
      <defs>
        <linearGradient
          id={glintId}
          x1="3"
          y1="17"
          x2="17"
          y2="3"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stopColor="var(--qh-pill-glint-a)" />
          <stop offset="1" stopColor="var(--qh-pill-glint-b)" />
        </linearGradient>
      </defs>
      {busy ? (
        <>
          <circle
            cx="10"
            cy="10"
            r="8"
            fill="none"
            stroke="var(--qh-pill-track)"
            strokeWidth="1.75"
          />
          <circle
            className="qh-ai-pill-orbit"
            cx="10"
            cy="10"
            r="8"
            fill="none"
            stroke={`url(#${glintId})`}
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeDasharray="17 34"
          />
          <path
            className="qh-ai-pill-core"
            d="M10 6.1c.34 2.48 1.42 3.56 3.9 3.9-2.48.34-3.56 1.42-3.9 3.9-.34-2.48-1.42-3.56-3.9-3.9 2.48-.34 3.56-1.42 3.9-3.9Z"
            fill={`url(#${glintId})`}
          />
        </>
      ) : (
        <>
          <path
            d="M8.6 3.6c.55 4.05 2.35 5.85 6.4 6.4-4.05.55-5.85 2.35-6.4 6.4-.55-4.05-2.35-5.85-6.4-6.4 4.05-.55 5.85-2.35 6.4-6.4Z"
            fill={`url(#${glintId})`}
          />
          <path
            d="M15.6 2.2c.2 1.5.9 2.2 2.4 2.4-1.5.2-2.2.9-2.4 2.4-.2-1.5-.9-2.2-2.4-2.4 1.5-.2 2.2-.9 2.4-2.4Z"
            fill={`url(#${glintId})`}
            opacity="0.72"
          />
        </>
      )}
    </svg>
  );
});

type CropHandle = "nw" | "ne" | "sw" | "se" | "move";

/** 画布内实时交互裁切框（覆盖在目标图像的世界坐标盒子内，支持四角拖动与框内平移） */
export function CanvasInPlaceCropOverlay(props: {
  readonly element: CanvasImageNode;
  readonly rect: NormalizedCropRect;
  readonly zoom: number;
  readonly locale: "zh-CN" | "en";
  readonly busy: boolean;
  readonly onChangeRect: (next: NormalizedCropRect) => void;
  readonly onApply: () => void;
  readonly onCancel: () => void;
}): React.ReactElement {
  const { element, rect, zoom, locale, busy, onChangeRect, onApply, onCancel } = props;
  const isZh = locale === "zh-CN";
  const dragRef = useRef<{
    readonly handle: CropHandle;
    readonly startX: number;
    readonly startY: number;
    readonly init: NormalizedCropRect;
  } | null>(null);

  const invScale = 1 / Math.max(0.05, zoom);
  const pixelW = Math.max(1, Math.round(rect.width * element.media.naturalWidth));
  const pixelH = Math.max(1, Math.round(rect.height * element.media.naturalHeight));

  const startDrag = (handle: CropHandle, e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = { handle, startX: e.clientX, startY: e.clientY, init: rect };
  };

  const onMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    e.stopPropagation();
    const dxNorm = (e.clientX - d.startX) / (element.width * zoom);
    const dyNorm = (e.clientY - d.startY) / (element.height * zoom);
    const minSpan = 0.05;
    let { x, y, width, height } = d.init;

    if (d.handle === "move") {
      x = Math.min(1 - width, Math.max(0, x + dxNorm));
      y = Math.min(1 - height, Math.max(0, y + dyNorm));
    } else if (d.handle === "se") {
      width = Math.min(1 - x, Math.max(minSpan, width + dxNorm));
      height = Math.min(1 - y, Math.max(minSpan, height + dyNorm));
    } else if (d.handle === "sw") {
      const right = x + width;
      const nextX = Math.max(0, Math.min(right - minSpan, x + dxNorm));
      x = nextX;
      width = right - nextX;
      height = Math.min(1 - y, Math.max(minSpan, height + dyNorm));
    } else if (d.handle === "ne") {
      const bottom = y + height;
      const nextY = Math.max(0, Math.min(bottom - minSpan, y + dyNorm));
      y = nextY;
      height = bottom - nextY;
      width = Math.min(1 - x, Math.max(minSpan, width + dxNorm));
    } else {
      const right = x + width;
      const bottom = y + height;
      const nextX = Math.max(0, Math.min(right - minSpan, x + dxNorm));
      const nextY = Math.max(0, Math.min(bottom - minSpan, y + dyNorm));
      x = nextX;
      y = nextY;
      width = right - nextX;
      height = bottom - nextY;
    }

    onChangeRect({ x, y, width, height });
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const corners: ReadonlyArray<{
    readonly id: Exclude<CropHandle, "move">;
    readonly cls: string;
    readonly cursor: string;
  }> = [
    { id: "nw", cls: "-top-1.5 -left-1.5", cursor: "cursor-nwse-resize" },
    { id: "ne", cls: "-top-1.5 -right-1.5", cursor: "cursor-nesw-resize" },
    { id: "sw", cls: "-bottom-1.5 -left-1.5", cursor: "cursor-nesw-resize" },
    { id: "se", cls: "-bottom-1.5 -right-1.5", cursor: "cursor-nwse-resize" },
  ];

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onPointerMove={onMove}
      onPointerUp={endDrag}
      className="pointer-events-auto absolute inset-0 z-30"
    >
      {/* 选区外部暗色遮罩 */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundColor: "rgba(0, 0, 0, 0.48)",
          clipPath: `polygon(0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${(rect.x * 100).toFixed(2)}% ${(rect.y * 100).toFixed(2)}%, ${(rect.x * 100).toFixed(2)}% ${((rect.y + rect.height) * 100).toFixed(2)}%, ${((rect.x + rect.width) * 100).toFixed(2)}% ${((rect.y + rect.height) * 100).toFixed(2)}%, ${((rect.x + rect.width) * 100).toFixed(2)}% ${(rect.y * 100).toFixed(2)}%, ${(rect.x * 100).toFixed(2)}% ${(rect.y * 100).toFixed(2)}%)`,
        }}
      />

      {/* 可拖拽裁切窗口 */}
      <div
        onPointerDown={(e) => startDrag("move", e)}
        className="absolute cursor-move border border-white/95"
        style={{
          left: `${rect.x * 100}%`,
          top: `${rect.y * 100}%`,
          width: `${rect.width * 100}%`,
          height: `${rect.height * 100}%`,
          borderWidth: `${(1.8 * invScale).toFixed(3)}px`,
          boxShadow: `0 0 0 ${(1 * invScale).toFixed(3)}px rgba(0,0,0,0.45)`,
        }}
      >
        {corners.map((c) => (
          <div
            key={c.id}
            onPointerDown={(e) => startDrag(c.id, e)}
            style={{ transform: `scale(${invScale.toFixed(4)})` }}
            className={`absolute h-3 w-3 rounded-[3px] border-2 border-blue-500 bg-white shadow ${c.cls} ${c.cursor}`}
          />
        ))}
      </div>

      {/* 底部确认/取消浮动条（保持屏幕恒定尺寸） */}
      <div
        className="pointer-events-auto absolute left-1/2 flex items-center gap-2 whitespace-nowrap rounded-[12px] border px-2.5 py-1.5 text-[12px]"
        style={{
          top: `calc(100% + ${Math.round(12 * invScale)}px)`,
          transform: `translateX(-50%) scale(${invScale.toFixed(4)})`,
          transformOrigin: "center top",
          backgroundColor: "var(--qh-surface)",
          borderColor: "var(--qh-line-strong)",
          color: "var(--qh-text)",
          boxShadow: "var(--qh-elevation-floating)",
        }}
      >
        <span className="font-mono text-[11px]" style={{ color: "var(--qh-muted)" }}>
          {pixelW} × {pixelH}
        </span>
        <button
          type="button"
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation();
            onCancel();
          }}
          className="inline-flex items-center gap-1 rounded-[8px] px-2 py-1 font-medium hover:bg-[var(--qh-raised)]"
          style={{ color: "var(--qh-muted)" }}
        >
          <X size={13} />
          <span>{isZh ? "取消" : "Cancel"}</span>
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation();
            onApply();
          }}
          className="inline-flex items-center gap-1 rounded-[8px] px-2.5 py-1 font-semibold disabled:opacity-45"
          style={{
            backgroundColor: "var(--qh-primary-bg)",
            color: "var(--qh-primary-fg)",
          }}
        >
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
          <span>{isZh ? "应用裁切" : "Apply Crop"}</span>
        </button>
      </div>
    </div>
  );
}

/** 底部居中就地调参浮条（供「旋转图像」与「Alpha 杂边修复」共用） */
export function CanvasInlineTransformDock(props: {
  readonly mode: "rotate" | "alpha";
  readonly locale: "zh-CN" | "en";
  readonly value: number;
  readonly busy: boolean;
  readonly onChangeValue: (val: number) => void;
  readonly onApply: () => void;
  readonly onCancel: () => void;
}): React.ReactElement {
  const { mode, locale, value, busy, onChangeValue, onApply, onCancel } = props;
  const isZh = locale === "zh-CN";

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      className="absolute bottom-[70px] left-1/2 z-30 flex -translate-x-1/2 items-center gap-2.5 rounded-[14px] border px-3.5 py-2 text-[12.5px] backdrop-blur-xl select-none"
      style={{
        backgroundColor: "var(--qh-surface)",
        borderColor: "var(--qh-line-strong)",
        color: "var(--qh-text)",
        boxShadow: "var(--qh-elevation-floating)",
      }}
    >
      {mode === "rotate" ? (
        <>
          <span className="font-semibold">{isZh ? "旋转角度" : "Rotate"}</span>
          <button
            type="button"
            onClick={() => onChangeValue((value - 90 + 360) % 360)}
            className="inline-flex h-7 items-center gap-1 rounded-[8px] border px-2 text-[11.5px] hover:bg-[var(--qh-raised)]"
            style={{ borderColor: "var(--qh-line)", color: "var(--qh-text)" }}
          >
            <RotateCcw size={13} />
            <span>-90°</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeValue((value + 90) % 360)}
            className="inline-flex h-7 items-center gap-1 rounded-[8px] border px-2 text-[11.5px] hover:bg-[var(--qh-raised)]"
            style={{ borderColor: "var(--qh-line)", color: "var(--qh-text)" }}
          >
            <RotateCw size={13} />
            <span>+90°</span>
          </button>
          <input
            type="range"
            min={0}
            max={359}
            value={value}
            onChange={(e) => onChangeValue(Number(e.target.value))}
            className="w-28"
          />
          <span className="w-10 text-right font-mono text-[12px]">{value}°</span>
        </>
      ) : (
        <>
          <span className="font-semibold">
            {isZh ? "Alpha 阈值修复" : "Alpha Edge Threshold"}
          </span>
          <input
            type="range"
            min={1}
            max={254}
            value={value}
            onChange={(e) => onChangeValue(Number(e.target.value))}
            className="w-32"
          />
          <span className="w-8 text-right font-mono text-[12px]">{value}</span>
        </>
      )}

      <div className="h-4 w-px" style={{ backgroundColor: "var(--qh-line)" }} />

      <button
        type="button"
        disabled={busy}
        onClick={onCancel}
        className="rounded-[8px] px-2 py-1 font-medium hover:bg-[var(--qh-raised)]"
        style={{ color: "var(--qh-muted)" }}
      >
        {isZh ? "取消" : "Cancel"}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={onApply}
        className="inline-flex items-center gap-1 rounded-[8px] px-3 py-1 font-semibold disabled:opacity-45"
        style={{
          backgroundColor: "var(--qh-primary-bg)",
          color: "var(--qh-primary-fg)",
        }}
      >
        {busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
        <span>{isZh ? "应用" : "Apply"}</span>
      </button>
    </div>
  );
}
