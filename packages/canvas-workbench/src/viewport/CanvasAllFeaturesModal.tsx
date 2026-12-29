// 「全部功能」搜索与分类导航弹窗（对齐 nano-banana-webapp WorkspaceFunctionGuide / CanvasAllFeaturesSheet）
// 1. 支持实时中英文搜索、领域分类标签切换与键盘 Escape 关闭；
// 2. 集中承载全部 AI 创作工具、离线免费工坊与桌面专属游戏研发节点（GDD 策划案 / 数值表 / 像素手绘 / 云画布导入），保持首屏 L0 启动台 1:1 极简。
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, Upload, X } from "lucide-react";
import {
  CANVAS_LEFT_RAIL_SLOTS,
  type CanvasFeatureAction,
  type CanvasFeatureIconKey,
  type CanvasFeaturePreviewKind,
  type CanvasRailSlotId,
} from "../core/canvasFeatureCatalog.js";
import type { CanvasThemeId } from "../core/canvasShortcuts.js";
import { CanvasFeatureIcon } from "./CanvasFeatureIcons.js";
import { CanvasFeaturePreviewStage } from "./CanvasLeftFeatureRail.js";

export interface CanvasAllFeaturesModalProps {
  readonly open: boolean;
  readonly locale: "zh-CN" | "en";
  readonly canvasTheme: CanvasThemeId;
  readonly canUpload?: boolean;
  /** 可选本地守护进程媒体代理地址构造器（优先走本地 CAS 缓存） */
  readonly resolveCloudMediaUrl?: (url: string) => string;
  readonly onClose: () => void;
  readonly onSelectAction: (action: CanvasFeatureAction) => void;
}

interface FlatFeatureCard {
  readonly id: string;
  readonly slotId: CanvasRailSlotId;
  readonly groupTitle: string;
  readonly label: string;
  readonly desc: string;
  readonly searchText: string;
  readonly icon: CanvasFeatureIconKey;
  readonly previewKind: CanvasFeaturePreviewKind;
  readonly badge?: string;
  readonly action: CanvasFeatureAction;
}

export const CanvasAllFeaturesModal = React.memo(function CanvasAllFeaturesModal(
  props: CanvasAllFeaturesModalProps,
): React.ReactElement | null {
  const {
    open,
    locale,
    canvasTheme,
    canUpload = true,
    resolveCloudMediaUrl,
    onClose,
    onSelectAction,
  } = props;
  const isZh = locale === "zh-CN";
  const [activeCategory, setActiveCategory] = useState<"all" | CanvasRailSlotId>("all");
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose, open]);

  const domainSlots = useMemo(
    () => CANVAS_LEFT_RAIL_SLOTS.filter((s) => s.id !== "upload"),
    [],
  );

  // 展平 L2 / L3 所有可执行功能条目，方便全局搜索与按分类卡片浏览
  const allCards = useMemo<readonly FlatFeatureCard[]>(() => {
    const list: FlatFeatureCard[] = [];
    for (const slot of domainSlots) {
      for (const grp of slot.groups ?? []) {
        const groupTitle = isZh ? grp.titleZh : grp.titleEn;
        for (const item of grp.items) {
          if (item.children && item.children.length > 0) {
            for (const sub of item.children) {
              const label = isZh ? sub.labelZh : sub.labelEn;
              const desc = isZh ? sub.descZh : sub.descEn;
              const badge = isZh ? sub.badgeZh : sub.badgeEn;
              list.push({
                id: sub.id,
                slotId: slot.id,
                groupTitle,
                label,
                desc,
                searchText: `${sub.labelZh} ${sub.labelEn} ${sub.descZh} ${sub.descEn} ${grp.titleZh} ${grp.titleEn}`.toLowerCase(),
                icon: sub.icon,
                previewKind: sub.previewKind ?? item.previewKind ?? "pixel-sprite",
                ...(badge ? { badge } : {}),
                action: sub.action,
              });
            }
          } else if (item.action) {
            const label = isZh ? item.labelZh : item.labelEn;
            const desc = isZh ? item.descZh : item.descEn;
            const badge = isZh ? item.badgeZh : item.badgeEn;
            list.push({
              id: item.id,
              slotId: slot.id,
              groupTitle,
              label,
              desc,
              searchText: `${item.labelZh} ${item.labelEn} ${item.descZh} ${item.descEn} ${grp.titleZh} ${grp.titleEn}`.toLowerCase(),
              icon: item.icon,
              previewKind: item.previewKind ?? "pixel-sprite",
              ...(badge ? { badge } : {}),
              action: item.action,
            });
          }
        }
      }
    }
    return list;
  }, [domainSlots, isZh]);

  const filteredCards = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allCards.filter((card) => {
      if (activeCategory !== "all" && card.slotId !== activeCategory) return false;
      if (!q) return true;
      return card.searchText.includes(q);
    });
  }, [activeCategory, allCards, query]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      data-canvas-theme={canvasTheme}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[150] flex items-center justify-center p-5 backdrop-blur-[2px]"
      style={{ backgroundColor: "var(--qh-scrim)" }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={isZh ? "全部功能导航" : "All Canvas Features"}
        onPointerDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
        className="flex max-h-[82vh] w-full max-w-[780px] flex-col overflow-hidden rounded-[18px] border"
        style={{
          backgroundColor: "var(--qh-surface)",
          borderColor: "var(--qh-line-strong)",
          color: "var(--qh-text)",
          boxShadow: "var(--qh-elevation-floating)",
        }}
      >
        {/* 顶栏：搜索输入框 + 上传快捷按钮 + 关闭 */}
        <header
          className="flex shrink-0 items-center gap-2.5 border-b px-4 py-3"
          style={{ borderColor: "var(--qh-line)" }}
        >
          <div
            className="flex flex-1 items-center gap-2 rounded-[11px] border px-3 py-1.5"
            style={{
              backgroundColor: "var(--qh-raised)",
              borderColor: "var(--qh-line)",
            }}
          >
            <Search size={15} style={{ color: "var(--qh-muted)" }} />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                isZh
                  ? "搜索创作功能、免费工坊或桌面研发节点（如：像素、去背、特效、策划案、数值表）..."
                  : "Search AI workflows, free studios, or workspace nodes (pixel, VFX, GDD, table)..."
              }
              className="w-full border-0 bg-transparent text-[13px] outline-none placeholder:text-[var(--qh-subtle)]"
              style={{ color: "var(--qh-text)", boxShadow: "none" }}
            />
          </div>

          {canUpload ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onSelectAction({ kind: "trigger-upload" });
              }}
              className="inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-[10px] border px-3 text-[12.5px] font-medium transition-colors hover:bg-[var(--qh-control)]"
              style={{
                backgroundColor: "var(--qh-raised)",
                borderColor: "var(--qh-line-strong)",
                color: "var(--qh-text)",
              }}
            >
              <Upload size={14} />
              <span>{isZh ? "上传素材" : "Upload"}</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={onClose}
            aria-label={isZh ? "关闭" : "Close"}
            className="inline-grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[10px] transition-colors hover:bg-[var(--qh-raised)]"
            style={{ color: "var(--qh-muted)" }}
          >
            <X size={16} />
          </button>
        </header>

        {/* 分类胶囊标签条 */}
        <div
          role="tablist"
          className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b px-4 py-2.5"
          style={{ borderColor: "var(--qh-line)", scrollbarWidth: "none" }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeCategory === "all"}
            onClick={() => setActiveCategory("all")}
            className="inline-flex h-[30px] shrink-0 items-center rounded-full border px-3 text-[12px] font-medium transition-colors"
            style={
              activeCategory === "all"
                ? {
                    backgroundColor: "var(--qh-primary-bg)",
                    borderColor: "transparent",
                    color: "var(--qh-primary-fg)",
                  }
                : {
                    backgroundColor: "var(--qh-raised)",
                    borderColor: "var(--qh-line)",
                    color: "var(--qh-muted)",
                  }
            }
          >
            {isZh ? "全部功能" : "All"}
          </button>
          {domainSlots.map((slot) => {
            const active = activeCategory === slot.id;
            return (
              <button
                key={slot.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveCategory(slot.id)}
                className="inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium transition-colors"
                style={
                  active
                    ? {
                        backgroundColor: "var(--qh-primary-bg)",
                        borderColor: "transparent",
                        color: "var(--qh-primary-fg)",
                      }
                    : {
                        backgroundColor: "var(--qh-raised)",
                        borderColor: "var(--qh-line)",
                        color: "var(--qh-muted)",
                      }
                }
              >
                <CanvasFeatureIcon icon={slot.icon} size={13} />
                <span>{isZh ? slot.labelZh : slot.labelEn}</span>
              </button>
            );
          })}
        </div>

        {/* 功能卡片网格 */}
        <div className="flex-1 overflow-y-auto p-4">
          {filteredCards.length === 0 ? (
            <div className="py-12 text-center text-[13px]" style={{ color: "var(--qh-muted)" }}>
              {isZh ? "未找到匹配的功能，换个关键词试试" : "No matching features found"}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
              {filteredCards.map((card) => (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => {
                    onClose();
                    onSelectAction(card.action);
                  }}
                  className="group flex flex-col overflow-hidden rounded-[14px] border text-left transition-all hover:-translate-y-0.5 hover:border-[var(--qh-line-strong)]"
                  style={{
                    backgroundColor: "var(--qh-raised)",
                    borderColor: "var(--qh-line)",
                    color: "var(--qh-text)",
                  }}
                >
                  {/* 卡片上方 16:10 视觉效果预览图（对齐网页版 WorkspaceFunctionGuide 图文导览卡） */}
                  <div
                    className="relative flex aspect-[16/10] w-full items-center justify-center overflow-hidden border-b"
                    style={{
                      backgroundColor: "var(--qh-stage-bg)",
                      borderColor: "var(--qh-line)",
                    }}
                  >
                    <CanvasFeaturePreviewStage
                      itemId={card.id}
                      kind={card.previewKind}
                      icon={card.icon}
                      resolveCloudMediaUrl={resolveCloudMediaUrl}
                    />
                    {card.badge ? (
                      <span
                        className="pointer-events-none absolute top-2 right-2 rounded-[6px] border px-1.5 py-0.5 text-[10px] font-medium backdrop-blur-sm"
                        style={{
                          backgroundColor: "var(--qh-surface)",
                          borderColor: "var(--qh-line)",
                          color: "var(--qh-text)",
                        }}
                      >
                        {card.badge}
                      </span>
                    ) : null}
                  </div>

                  {/* 卡片下方图标 + 标题 + 说明 */}
                  <div className="flex items-start gap-2.5 p-3">
                    <span
                      className="mt-0.5 inline-grid h-7 w-7 shrink-0 place-items-center rounded-[8px] border transition-colors group-hover:text-[var(--qh-text)]"
                      style={{
                        backgroundColor: "var(--qh-surface)",
                        borderColor: "var(--qh-line)",
                        color: "var(--qh-muted)",
                      }}
                    >
                      <CanvasFeatureIcon icon={card.icon} size={14} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-semibold">{card.label}</div>
                      <p
                        className="mt-0.5 line-clamp-2 text-[11.5px] leading-[1.42]"
                        style={{ color: "var(--qh-muted)" }}
                      >
                        {card.desc}
                      </p>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>,
    document.body,
  );
});
