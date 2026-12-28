// 对话栏多级模型与思考强度选择器：支持按服务商分组展示、悬停/聚焦展开右侧思考强度子菜单、一键刷新与配置入口
// 外层浮层经 Portal 挂载至 body 并声明 role="dialog"，既避免被左侧对话栏 overflow-hidden 裁切，又可触发 Godot 原生视口静帧避让
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  Info,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Terminal,
} from "lucide-react";
import type { AgentModelSummary, AgentReasoningLevel } from "../../shared/contracts.js";
import { useStudioPreferences } from "../i18n.js";

export interface ModelEffortSelectorProps {
  readonly models: readonly AgentModelSummary[];
  /** 当前选中的模型键（格式：`${provider}::${id}`） */
  readonly selectedModelKey: string;
  /** 当前生效的思考强度 */
  readonly reasoningLevel: AgentReasoningLevel;
  /** 读取任意模型在本地记忆或默认推荐的思考强度 */
  readonly resolveModelEffort: (model: AgentModelSummary) => AgentReasoningLevel;
  readonly disabled?: boolean;
  readonly onSelect: (model: AgentModelSummary, effort: AgentReasoningLevel) => void;
  readonly onRefreshModels: () => Promise<void> | void;
  readonly onOpenSettings: () => void;
}

interface MenuCoords {
  readonly left: number;
  readonly bottom: number;
  readonly maxHeight: number;
}

interface SubmenuCoords {
  readonly left: number;
  readonly top: number;
}

const PRIMARY_MENU_WIDTH = 292;
const SUBMENU_WIDTH = 188;
const VIEWPORT_PADDING = 12;

export function buildModelKey(provider: string, id: string): string {
  return `${provider}::${id}`;
}

/** 根据运行时/服务商类型返回统一简洁图标 */
function ModelProviderIcon(props: {
  readonly model: AgentModelSummary;
  readonly className?: string;
}): React.ReactElement {
  const cls = props.className ?? "h-3.5 w-3.5 shrink-0";
  if (props.model.runtimeId) {
    return (
      <Terminal
        className={cls}
        strokeWidth={1.7}
        style={{ color: "var(--ui-accent)" }}
      />
    );
  }
  if (props.model.supportsReasoning) {
    return (
      <Sparkles
        className={cls}
        strokeWidth={1.7}
        style={{ color: "var(--ui-accent)" }}
      />
    );
  }
  return (
    <Cpu
      className={cls}
      strokeWidth={1.7}
      style={{ color: "var(--ui-text-secondary)" }}
    />
  );
}

/** 提取某模型可用的思考强度列表（兜底去重） */
export function getSelectableReasoningLevels(
  model: AgentModelSummary,
): readonly AgentReasoningLevel[] {
  if (!model.supportsReasoning) return [];
  const list = model.reasoningLevels.length > 0 ? model.reasoningLevels : (["low", "medium", "high"] as const);
  return list;
}

export function ModelEffortSelector(props: ModelEffortSelectorProps): React.ReactElement {
  const { dict } = useStudioPreferences();
  const [open, setOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [menuCoords, setMenuCoords] = useState<MenuCoords | null>(null);
  const [hoveredModelKey, setHoveredModelKey] = useState<string | null>(null);
  const [submenuCoords, setSubmenuCoords] = useState<SubmenuCoords | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const primaryMenuRef = useRef<HTMLDivElement | null>(null);
  const submenuRef = useRef<HTMLDivElement | null>(null);
  const closeSubmenuTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const selectedModel = useMemo(
    () =>
      props.models.find((m) => buildModelKey(m.provider, m.id) === props.selectedModelKey) ??
      props.models[0] ??
      null,
    [props.models, props.selectedModelKey],
  );

  // 按服务商 / 运行时分组，保持原目录先后顺序
  const groupedModels = useMemo(() => {
    const groups: Array<{
      readonly provider: string;
      readonly providerName: string;
      readonly items: AgentModelSummary[];
    }> = [];
    const byProvider = new Map<string, (typeof groups)[number]>();
    for (const model of props.models) {
      let group = byProvider.get(model.provider);
      if (!group) {
        group = {
          provider: model.provider,
          providerName: model.providerName,
          items: [],
        };
        byProvider.set(model.provider, group);
        groups.push(group);
      }
      group.items.push(model);
    }
    return groups;
  }, [props.models]);

  const hoveredModel = useMemo(
    () =>
      hoveredModelKey
        ? (props.models.find((m) => buildModelKey(m.provider, m.id) === hoveredModelKey) ?? null)
        : null,
    [hoveredModelKey, props.models],
  );

  const clearSubmenuCloseTimer = useCallback(() => {
    if (closeSubmenuTimerRef.current) {
      clearTimeout(closeSubmenuTimerRef.current);
      closeSubmenuTimerRef.current = null;
    }
  }, []);

  const closeMenu = useCallback(() => {
    clearSubmenuCloseTimer();
    setOpen(false);
    setHoveredModelKey(null);
    setSubmenuCoords(null);
  }, [clearSubmenuCloseTimer]);

  const updatePrimaryCoords = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const maxLeft = Math.max(
      VIEWPORT_PADDING,
      window.innerWidth - PRIMARY_MENU_WIDTH - VIEWPORT_PADDING,
    );
    const left = Math.min(Math.max(VIEWPORT_PADDING, rect.left), maxLeft);
    const bottom = Math.max(VIEWPORT_PADDING, window.innerHeight - rect.top + 8);
    const availableAbove = Math.max(180, rect.top - 24);
    setMenuCoords({
      left,
      bottom,
      maxHeight: Math.min(440, availableAbove),
    });
  }, []);

  // 根据悬停/聚焦的模型行位置计算右侧「思考强度」二级浮层坐标（自动做视口边界防溢出）
  const openSubmenuForRow = useCallback(
    (model: AgentModelSummary, rowEl: HTMLElement) => {
      clearSubmenuCloseTimer();
      const levels = getSelectableReasoningLevels(model);
      const key = buildModelKey(model.provider, model.id);
      if (levels.length === 0) {
        setHoveredModelKey(null);
        setSubmenuCoords(null);
        return;
      }

      const menuRect = primaryMenuRef.current?.getBoundingClientRect();
      const rowRect = rowEl.getBoundingClientRect();
      if (!menuRect) return;

      const rightCandidate = menuRect.right + 6;
      const leftCandidate = menuRect.left - SUBMENU_WIDTH - 6;
      const left =
        rightCandidate + SUBMENU_WIDTH + VIEWPORT_PADDING <= window.innerWidth
          ? rightCandidate
          : Math.max(VIEWPORT_PADDING, leftCandidate);

      const estimatedHeight = 44 + levels.length * 34 + 12;
      const rawTop = rowRect.top - 38;
      const maxTop = Math.max(VIEWPORT_PADDING, window.innerHeight - estimatedHeight - VIEWPORT_PADDING);
      const top = Math.min(Math.max(VIEWPORT_PADDING, rawTop), maxTop);

      setHoveredModelKey(key);
      setSubmenuCoords({ left, top });
    },
    [clearSubmenuCloseTimer],
  );

  const scheduleCloseSubmenu = useCallback(() => {
    clearSubmenuCloseTimer();
    closeSubmenuTimerRef.current = setTimeout(() => {
      setHoveredModelKey(null);
      setSubmenuCoords(null);
    }, 140);
  }, [clearSubmenuCloseTimer]);

  useEffect(() => {
    if (!open) return;
    updatePrimaryCoords();

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        triggerRef.current?.contains(target) ||
        primaryMenuRef.current?.contains(target) ||
        submenuRef.current?.contains(target)
      ) {
        return;
      }
      closeMenu();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMenu();
    };
    const onResize = () => updatePrimaryCoords();
    const onBlur = () => closeMenu();

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("blur", onBlur);
    };
  }, [open, updatePrimaryCoords, closeMenu]);

  useEffect(() => () => clearSubmenuCloseTimer(), [clearSubmenuCloseTimer]);

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await props.onRefreshModels();
    } finally {
      setRefreshing(false);
    }
  };

  if (props.models.length === 0) {
    return (
      <button
        type="button"
        onClick={props.onOpenSettings}
        className="rounded-full px-2.5 py-1 text-[12px] font-medium hover:opacity-90"
        style={{
          backgroundColor: "var(--ui-bg-elevated)",
          color: "var(--ui-warning)",
        }}
      >
        {dict.chat.noModelConfigured}
      </button>
    );
  }

  const activeLevels = selectedModel ? getSelectableReasoningLevels(selectedModel) : [];
  const activeShortEffort =
    selectedModel && activeLevels.length > 0
      ? dict.chat.thinkingLevelShort[props.reasoningLevel] ?? props.reasoningLevel
      : null;

  const hoveredLevels = hoveredModel ? getSelectableReasoningLevels(hoveredModel) : [];
  const hoveredActiveEffort = hoveredModel
    ? buildModelKey(hoveredModel.provider, hoveredModel.id) === props.selectedModelKey
      ? props.reasoningLevel
      : props.resolveModelEffort(hoveredModel)
    : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={props.disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (open) {
            closeMenu();
          } else {
            updatePrimaryCoords();
            setOpen(true);
          }
        }}
        className="inline-flex max-w-[232px] items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium hover:bg-[var(--ui-bg-hover)] disabled:opacity-50"
        style={{
          backgroundColor: open ? "var(--ui-bg-hover)" : "var(--ui-bg-elevated)",
          color: "var(--ui-text-primary)",
        }}
        title={
          selectedModel
            ? `${selectedModel.providerName} · ${selectedModel.name}${activeShortEffort ? ` (${dict.chat.thinkingLevels[props.reasoningLevel]})` : ""}`
            : undefined
        }
      >
        {selectedModel ? <ModelProviderIcon model={selectedModel} /> : null}
        <span className="min-w-0 truncate">{selectedModel?.name ?? ""}</span>
        {activeShortEffort ? (
          <span
            className="shrink-0 text-[11px] font-normal"
            style={{ color: "var(--ui-text-muted)" }}
          >
            {activeShortEffort}
          </span>
        ) : null}
        <ChevronDown
          className="h-3.5 w-3.5 shrink-0 opacity-70"
          strokeWidth={1.8}
          style={{
            transform: open ? "rotate(180deg)" : "none",
            transition: "transform 140ms var(--ui-ease)",
          }}
        />
      </button>

      {open && menuCoords && typeof document !== "undefined"
        ? createPortal(
            <div role="dialog" aria-label={dict.chat.modelMenuTitle}>
              {/* 主模型列表浮层 */}
              <div
                ref={primaryMenuRef}
                role="menu"
                onMouseEnter={clearSubmenuCloseTimer}
                onMouseLeave={scheduleCloseSubmenu}
                className="ui-no-drag fixed z-[100] flex flex-col overflow-hidden rounded-[14px] border"
                style={{
                  left: `${menuCoords.left}px`,
                  bottom: `${menuCoords.bottom}px`,
                  width: `${PRIMARY_MENU_WIDTH}px`,
                  maxHeight: `${menuCoords.maxHeight}px`,
                  backgroundColor: "var(--ui-bg-surface)",
                  borderColor: "var(--ui-border)",
                  boxShadow: "var(--ui-shadow-pop)",
                  color: "var(--ui-text-primary)",
                }}
              >
                {/* 顶栏：标题 + 重新扫描刷新按钮 */}
                <div
                  className="flex shrink-0 items-center justify-between px-3.5 py-2.5"
                  style={{ borderBottom: "1px solid var(--ui-border)" }}
                >
                  <span
                    className="text-[12px] font-medium"
                    style={{ color: "var(--ui-text-muted)" }}
                  >
                    {dict.chat.modelMenuTitle}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleRefresh()}
                    disabled={refreshing}
                    title={dict.chat.modelRefreshTooltip}
                    className="inline-grid h-6 w-6 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)] disabled:opacity-50"
                    style={{ color: "var(--ui-text-secondary)" }}
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                      strokeWidth={1.7}
                    />
                  </button>
                </div>

                {/* 分组模型列表 */}
                <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
                  {groupedModels.map((group, groupIdx) => (
                    <div key={group.provider} className={groupIdx > 0 ? "mt-1.5" : undefined}>
                      {groupedModels.length > 1 ? (
                        <div
                          className="px-2.5 pb-1 pt-1 text-[11px] font-medium"
                          style={{ color: "var(--ui-text-muted)" }}
                        >
                          {group.providerName}
                        </div>
                      ) : null}
                      {group.items.map((model) => {
                        const key = buildModelKey(model.provider, model.id);
                        const isSelected = key === props.selectedModelKey;
                        const isHovered = key === hoveredModelKey;
                        const levels = getSelectableReasoningLevels(model);
                        const hasSubmenu = levels.length > 0;
                        const modelEffort = isSelected
                          ? props.reasoningLevel
                          : props.resolveModelEffort(model);
                        const shortEffort = hasSubmenu
                          ? dict.chat.thinkingLevelShort[modelEffort] ?? modelEffort
                          : null;

                        return (
                          <button
                            key={key}
                            type="button"
                            role="menuitem"
                            onMouseEnter={(e) => openSubmenuForRow(model, e.currentTarget)}
                            onFocus={(e) => openSubmenuForRow(model, e.currentTarget)}
                            onClick={() => {
                              props.onSelect(model, hasSubmenu ? modelEffort : "off");
                              closeMenu();
                            }}
                            className="flex h-[36px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-[13px]"
                            style={{
                              backgroundColor: isHovered
                                ? "var(--ui-bg-hover)"
                                : "transparent",
                              color: "var(--ui-text-primary)",
                            }}
                          >
                            <ModelProviderIcon model={model} />
                            <span className="min-w-0 flex-1 truncate font-medium">
                              {model.name}
                            </span>
                            {shortEffort ? (
                              <span
                                className="shrink-0 text-[12px]"
                                style={{ color: "var(--ui-text-muted)" }}
                              >
                                {shortEffort}
                              </span>
                            ) : null}
                            <span className="flex shrink-0 items-center gap-1">
                              {isSelected ? (
                                <Check
                                  className="h-3.5 w-3.5"
                                  strokeWidth={2}
                                  style={{ color: "var(--ui-accent)" }}
                                />
                              ) : null}
                              {hasSubmenu ? (
                                <ChevronRight
                                  className="h-3.5 w-3.5"
                                  strokeWidth={1.7}
                                  style={{ color: "var(--ui-text-muted)" }}
                                />
                              ) : null}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>

                {/* 底栏：快速跳转模型与 Agent 配置 */}
                <div
                  className="shrink-0 p-1.5"
                  style={{ borderTop: "1px solid var(--ui-border)" }}
                >
                  <button
                    type="button"
                    role="menuitem"
                    onMouseEnter={() => {
                      setHoveredModelKey(null);
                      setSubmenuCoords(null);
                    }}
                    onClick={() => {
                      closeMenu();
                      props.onOpenSettings();
                    }}
                    className="flex h-[34px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-[12.5px] hover:bg-[var(--ui-bg-hover)]"
                    style={{ color: "var(--ui-text-secondary)" }}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
                    <span className="min-w-0 flex-1 truncate">{dict.chat.modelManageAction}</span>
                    <ChevronRight
                      className="h-3.5 w-3.5 shrink-0"
                      strokeWidth={1.7}
                      style={{ color: "var(--ui-text-muted)" }}
                    />
                  </button>
                </div>
              </div>

              {/* 二级浮层：思考强度选择菜单（参考用户截图样式，与悬停模型行齐平展开） */}
              {hoveredModel && submenuCoords && hoveredLevels.length > 0 ? (
                <div
                  ref={submenuRef}
                  role="menu"
                  aria-label={dict.chat.thinkingEffortTitle}
                  onMouseEnter={clearSubmenuCloseTimer}
                  onMouseLeave={scheduleCloseSubmenu}
                  className="ui-no-drag fixed z-[101] overflow-hidden rounded-[14px] border p-1.5"
                  style={{
                    left: `${submenuCoords.left}px`,
                    top: `${submenuCoords.top}px`,
                    width: `${SUBMENU_WIDTH}px`,
                    backgroundColor: "var(--ui-bg-surface)",
                    borderColor: "var(--ui-border)",
                    boxShadow: "var(--ui-shadow-pop)",
                    color: "var(--ui-text-primary)",
                  }}
                >
                  <div className="flex items-center justify-between px-2.5 py-1.5">
                    <span
                      className="text-[12px] font-medium"
                      style={{ color: "var(--ui-text-muted)" }}
                    >
                      {dict.chat.thinkingEffortTitle}
                    </span>
                    <span
                      title={dict.chat.thinkingEffortHint}
                      className="inline-flex items-center"
                      style={{ color: "var(--ui-text-muted)" }}
                    >
                      <Info className="h-3.5 w-3.5" strokeWidth={1.6} />
                    </span>
                  </div>
                  <div className="space-y-0.5">
                    {hoveredLevels.map((level) => {
                      const isLevelActive = hoveredActiveEffort === level;
                      const levelLabel = dict.chat.thinkingLevels[level] ?? level;
                      const levelDesc = hoveredModel.reasoningLevelDescriptions?.[level];

                      return (
                        <button
                          key={level}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isLevelActive}
                          title={levelDesc}
                          onClick={() => {
                            props.onSelect(hoveredModel, level);
                            closeMenu();
                          }}
                          className="flex h-[34px] w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-[13px] hover:bg-[var(--ui-bg-hover)]"
                          style={{
                            color: "var(--ui-text-primary)",
                            fontWeight: isLevelActive ? 500 : 400,
                          }}
                        >
                          <span className="truncate">{levelLabel}</span>
                          {isLevelActive ? (
                            <Check
                              className="h-3.5 w-3.5 shrink-0"
                              strokeWidth={2}
                              style={{ color: "var(--ui-accent)" }}
                            />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
