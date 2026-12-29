// L0 空白画布居中启动台（1:1 对齐 nano-banana-webapp Quiet Horizon CanvasEmptyLaunchpad 视觉与极简排布）
// 1. 独立输入状态叶组件，击键绝不引起无限画布重渲染；
// 2. 640px 居中极简玻璃输入岛：[当前模式/模板胶囊 | 提示词输入 | 黑白反色 生成↑]；
// 3. 9 枚 10px 圆角矩形中性灰快捷按钮按 6 + 3 两排分布（像素角色/高清角色/动画/万能编辑/游戏 UI/游戏地图 + 免费特效库/免费音效库/免费去背景）；
// 4. 底部严格保持 1:1 极简：「上传素材 · 全部功能」，桌面专属研发节点统一收进「全部功能」与左侧轨「更多」。
import React, { useMemo, useState } from "react";
import { ArrowUp, ChevronDown, Grid3x3, LayoutGrid, Upload } from "lucide-react";
import {
  CANVAS_LAUNCHPAD_QUICK_PILLS,
  type CanvasFeatureAction,
} from "../core/canvasFeatureCatalog.js";
import { CanvasFeatureIcon } from "./CanvasFeatureIcons.js";

export interface CanvasEmptyLaunchpadProps {
  readonly locale: "zh-CN" | "en";
  readonly activeModeLabel: string;
  readonly isSubmitting?: boolean;
  readonly canUpload?: boolean;
  /** 当左侧图层面板展开时同步右移避让（px） */
  readonly leftOffsetPx?: number;
  readonly onSubmitPrompt: (promptText: string) => void;
  readonly onOpenModeSettings: () => void;
  readonly onOpenAllFeatures: () => void;
  readonly onSelectAction: (action: CanvasFeatureAction) => void;
}

export const CanvasEmptyLaunchpad = React.memo(function CanvasEmptyLaunchpad(
  props: CanvasEmptyLaunchpadProps,
): React.ReactElement {
  const {
    locale,
    activeModeLabel,
    isSubmitting = false,
    canUpload = true,
    leftOffsetPx = 0,
    onSubmitPrompt,
    onOpenModeSettings,
    onOpenAllFeatures,
    onSelectAction,
  } = props;
  const isZh = locale === "zh-CN";
  const [prompt, setPrompt] = useState("");
  const trimmed = prompt.trim();
  const canSubmit = trimmed.length > 0 && !isSubmitting;

  const row1Pills = useMemo(
    () => CANVAS_LAUNCHPAD_QUICK_PILLS.filter((p) => p.row === 1),
    [],
  );
  const row2Pills = useMemo(
    () => CANVAS_LAUNCHPAD_QUICK_PILLS.filter((p) => p.row === 2),
    [],
  );

  const submit = () => {
    if (!canSubmit) return;
    onSubmitPrompt(trimmed);
    setPrompt("");
  };

  return (
    <div
      className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center transition-[padding-left] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
      style={{
        paddingTop: "68px",
        paddingBottom: "68px",
        paddingRight: "24px",
        paddingLeft: `${84 + leftOffsetPx}px`,
      }}
    >
      <section
        aria-label={isZh ? "画布快速创作启动台" : "Canvas Quick Creation Launchpad"}
        onPointerDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
        className="pointer-events-auto mb-[4vh] flex w-full max-w-[660px] flex-col items-center gap-[11px]"
        style={{ color: "var(--qh-text)" }}
      >
        {/* 主提示词启动岛：[模板/模式胶囊] + [输入框] + [生成 ↑] */}
        <div
          className="qh-launchpad-bar mb-1.5 flex w-full max-w-[640px] items-center gap-2 rounded-[16px] border p-1.5 backdrop-blur-xl transition-all"
          style={{
            backgroundColor: "var(--qh-surface)",
            borderColor: "var(--qh-line)",
            boxShadow: "var(--qh-elevation-floating)",
          }}
        >
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onOpenModeSettings}
            title={isZh ? "切换创作模式与模板参数" : "Switch creation mode and template settings"}
            className="inline-flex h-[34px] max-w-[216px] shrink-0 items-center gap-1.5 rounded-[10px] border px-2.5 text-[12.5px] font-medium transition-colors hover:bg-[var(--qh-control)] disabled:opacity-55"
            style={{
              backgroundColor: "var(--qh-raised)",
              borderColor: "var(--qh-line)",
              color: "var(--qh-text)",
            }}
          >
            <Grid3x3
              className="h-[13px] w-[13px] shrink-0"
              style={{ color: "var(--qh-muted)" }}
            />
            <span className="truncate">{activeModeLabel}</span>
            <ChevronDown
              className="h-3 w-3 shrink-0"
              style={{ color: "var(--qh-muted)" }}
            />
          </button>

          <input
            type="text"
            value={prompt}
            disabled={isSubmitting}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={
              isZh
                ? "描述你想创作的角色，例如：手持光剑的赛博朋克女骑士..."
                : "Describe the character or asset you want to create..."
            }
            className="h-[36px] min-w-0 flex-1 bg-transparent px-1 text-[13.5px] outline-none placeholder:text-[var(--qh-subtle)]"
            style={{ color: "var(--qh-text)" }}
          />

          <button
            type="button"
            disabled={!canSubmit}
            onClick={submit}
            className="inline-flex h-[36px] shrink-0 items-center justify-center gap-1 rounded-[11px] border px-3.5 text-[13px] font-semibold transition-colors"
            style={
              canSubmit
                ? {
                    backgroundColor: "var(--qh-primary-bg)",
                    borderColor: "transparent",
                    color: "var(--qh-primary-fg)",
                  }
                : {
                    backgroundColor: "var(--qh-control)",
                    borderColor: "var(--qh-line)",
                    color: "var(--qh-muted)",
                    cursor: "default",
                  }
            }
          >
            <span>{isZh ? "生成" : "Generate"}</span>
            <ArrowUp className="h-3.5 w-3.5" strokeWidth={2} />
          </button>
        </div>

        {/* 第一行：6 枚核心领域快捷按钮（10px 圆角矩形中性灰，对齐 Quiet Horizon） */}
        <div className="flex w-full flex-wrap items-center justify-center gap-2">
          {row1Pills.map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => onSelectAction(pill.action)}
              className="group inline-flex h-[34px] items-center justify-center gap-1.5 rounded-[10px] border px-[13px] text-[13px] font-medium whitespace-nowrap transition-colors hover:border-[var(--qh-line-strong)] hover:bg-[var(--qh-raised)]"
              style={{
                backgroundColor: "var(--qh-surface)",
                borderColor: "var(--qh-line)",
                color: "var(--qh-text)",
              }}
            >
              <span
                className="transition-colors group-hover:text-[var(--qh-text)]"
                style={{ color: "var(--qh-muted)" }}
              >
                <CanvasFeatureIcon icon={pill.icon} size={14} />
              </span>
              <span>{isZh ? pill.labelZh : pill.labelEn}</span>
            </button>
          ))}
        </div>

        {/* 第二行：3 枚离线免费工坊快捷按钮 */}
        <div className="flex w-full flex-wrap items-center justify-center gap-2">
          {row2Pills.map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => onSelectAction(pill.action)}
              className="group inline-flex h-[34px] items-center justify-center gap-1.5 rounded-[10px] border px-[13px] text-[13px] font-medium whitespace-nowrap transition-colors hover:border-[var(--qh-line-strong)] hover:bg-[var(--qh-raised)]"
              style={{
                backgroundColor: "var(--qh-surface)",
                borderColor: "var(--qh-line)",
                color: "var(--qh-text)",
              }}
            >
              <span
                className="transition-colors group-hover:text-[var(--qh-text)]"
                style={{ color: "var(--qh-muted)" }}
              >
                <CanvasFeatureIcon icon={pill.icon} size={14} />
              </span>
              <span>{isZh ? pill.labelZh : pill.labelEn}</span>
            </button>
          ))}
        </div>

        {/* 1:1 极简底部辅助链接：仅保留「上传素材 · 全部功能」 */}
        <div
          className="flex items-center justify-center gap-1.5 pt-1 text-[12.5px]"
          style={{ color: "var(--qh-muted)" }}
        >
          {canUpload ? (
            <>
              <button
                type="button"
                onClick={() => onSelectAction({ kind: "trigger-upload" })}
                className="inline-flex h-[30px] items-center gap-1.5 rounded-[9px] border border-transparent px-2.5 font-medium transition-colors hover:border-[var(--qh-line)] hover:bg-[var(--qh-surface)] hover:text-[var(--qh-text)]"
              >
                <Upload className="h-[13px] w-[13px]" strokeWidth={1.75} />
                <span>{isZh ? "上传素材" : "Upload"}</span>
              </button>
              <span aria-hidden="true" style={{ color: "var(--qh-subtle)" }}>
                ·
              </span>
            </>
          ) : null}
          <button
            type="button"
            onClick={onOpenAllFeatures}
            className="inline-flex h-[30px] items-center gap-1.5 rounded-[9px] border border-transparent px-2.5 font-medium transition-colors hover:border-[var(--qh-line)] hover:bg-[var(--qh-surface)] hover:text-[var(--qh-text)]"
          >
            <LayoutGrid className="h-[13px] w-[13px]" strokeWidth={1.75} />
            <span>{isZh ? "全部功能" : "All Features"}</span>
          </button>
        </div>

        <p
          className="mt-0.5 max-w-[540px] text-center text-[12px] leading-[1.45]"
          style={{ color: "var(--qh-subtle)" }}
        >
          {isZh
            ? "支持拖拽图片、动图或音频至画布任意位置"
            : "Drag and drop images, sprites, or audio anywhere on the canvas"}
        </p>
      </section>
    </div>
  );
});
