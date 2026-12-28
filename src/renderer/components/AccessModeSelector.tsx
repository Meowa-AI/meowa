// 对话权限访问模式选择器：仅提供「请求审查」与「完全访问」两种明确权限模式，经 Portal 弹层展示并避让原生 Godot 视口
import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, ShieldCheck, Zap } from "lucide-react";
import type { AgentAccessMode } from "../../shared/contracts.js";
import { useStudioPreferences } from "../i18n.js";

export interface AccessModeSelectorProps {
  readonly value: AgentAccessMode;
  readonly disabled?: boolean;
  readonly onChange: (mode: AgentAccessMode) => void;
}

const MENU_WIDTH = 256;
const VIEWPORT_PADDING = 12;

export function AccessModeSelector(props: AccessModeSelectorProps): React.ReactElement {
  const { dict } = useStudioPreferences();
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ readonly left: number; readonly bottom: number } | null>(
    null,
  );
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const updateCoords = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const maxLeft = Math.max(VIEWPORT_PADDING, window.innerWidth - MENU_WIDTH - VIEWPORT_PADDING);
    setCoords({
      left: Math.min(Math.max(VIEWPORT_PADDING, rect.left), maxLeft),
      bottom: Math.max(VIEWPORT_PADDING, window.innerHeight - rect.top + 8),
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    updateCoords();
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onBlur = () => setOpen(false);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", updateCoords);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", updateCoords);
      window.removeEventListener("blur", onBlur);
    };
  }, [open, updateCoords]);

  const isFullAccess = props.value === "full-access";

  const options: ReadonlyArray<{
    readonly mode: AgentAccessMode;
    readonly title: string;
    readonly description: string;
    readonly icon: React.ReactNode;
  }> = [
    {
      mode: "review",
      title: dict.chat.accessModeReview,
      description: dict.chat.accessModeReviewDesc,
      icon: <ShieldCheck className="h-4 w-4 shrink-0" strokeWidth={1.7} />,
    },
    {
      mode: "full-access",
      title: dict.chat.accessModeFull,
      description: dict.chat.accessModeFullDesc,
      icon: <Zap className="h-4 w-4 shrink-0" strokeWidth={1.7} />,
    },
  ];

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
            setOpen(false);
          } else {
            updateCoords();
            setOpen(true);
          }
        }}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium hover:opacity-90 disabled:opacity-50"
        style={{
          backgroundColor: isFullAccess ? "var(--ui-accent-soft)" : "var(--ui-bg-elevated)",
          color: isFullAccess ? "var(--ui-accent)" : "var(--ui-text-secondary)",
        }}
      >
        {isFullAccess ? (
          <Zap className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
        ) : (
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
        )}
        <span>{isFullAccess ? dict.chat.accessModeFull : dict.chat.accessModeReview}</span>
        <ChevronDown
          className="h-3 w-3 shrink-0 opacity-75"
          strokeWidth={1.8}
          style={{
            transform: open ? "rotate(180deg)" : "none",
            transition: "transform 140ms var(--ui-ease)",
          }}
        />
      </button>

      {open && coords && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={menuRef}
              role="dialog"
              aria-label={dict.chat.accessModeMenuTitle}
              className="ui-no-drag fixed z-[100] rounded-[14px] border p-1.5"
              style={{
                left: `${coords.left}px`,
                bottom: `${coords.bottom}px`,
                width: `${MENU_WIDTH}px`,
                backgroundColor: "var(--ui-bg-surface)",
                borderColor: "var(--ui-border)",
                boxShadow: "var(--ui-shadow-pop)",
                color: "var(--ui-text-primary)",
              }}
            >
              <div
                className="px-2.5 pb-1.5 pt-1 text-[11px] font-medium"
                style={{ color: "var(--ui-text-muted)" }}
              >
                {dict.chat.accessModeMenuTitle}
              </div>
              <div role="menu" className="space-y-0.5">
                {options.map((opt) => {
                  const active = opt.mode === props.value;
                  return (
                    <button
                      key={opt.mode}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      onClick={() => {
                        props.onChange(opt.mode);
                        setOpen(false);
                      }}
                      className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-[var(--ui-bg-hover)]"
                    >
                      <span
                        className="mt-0.5"
                        style={{
                          color:
                            opt.mode === "full-access"
                              ? "var(--ui-accent)"
                              : "var(--ui-text-secondary)",
                        }}
                      >
                        {opt.icon}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13px] font-medium leading-snug">
                          {opt.title}
                        </span>
                        <span
                          className="mt-0.5 block text-[11.5px] leading-snug"
                          style={{ color: "var(--ui-text-muted)" }}
                        >
                          {opt.description}
                        </span>
                      </span>
                      {active ? (
                        <Check
                          className="mt-0.5 h-3.5 w-3.5 shrink-0"
                          strokeWidth={2}
                          style={{ color: "var(--ui-accent)" }}
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
