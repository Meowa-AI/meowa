// 通用浮层菜单：点击外部 / Esc 关闭，统一圆角、描边与阴影
// 外层使用 role="dialog"，让原生 Godot 嵌入窗口在菜单打开期间切换为静帧替身，避免菜单被原生窗口遮挡
import React, { useEffect, useRef } from "react";

export function PopoverMenu(props: {
  /** 触发按钮所在容器：点击该容器内部不视为「点击外部」，避免与按钮自身的开关逻辑冲突 */
  readonly anchorRef: React.RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  /** 定位与宽度类名（如 "right-0 top-10 w-[220px]"） */
  readonly className?: string;
  readonly children: React.ReactNode;
}): React.ReactElement {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const { onClose, anchorRef } = props;

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target) || anchorRef.current?.contains(target)) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    // 窗口失焦（如切到原生 Godot 窗口或其它应用）时同样收起菜单
    const onBlur = () => onClose();
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onBlur);
    };
  }, [onClose, anchorRef]);

  return (
    <div
      ref={panelRef}
      role="dialog"
      className={`ui-no-drag absolute z-50 rounded-[12px] border p-1.5 ${props.className ?? ""}`}
      style={{
        backgroundColor: "var(--ui-bg-surface)",
        borderColor: "var(--ui-border)",
        boxShadow: "var(--ui-shadow-pop)",
        color: "var(--ui-text-primary)",
      }}
    >
      <div role="menu">{props.children}</div>
    </div>
  );
}

/** 菜单项：左侧可选图标 + 文案，右侧可选快捷键提示 */
export function PopoverMenuItem(props: {
  readonly label: string;
  readonly icon?: React.ReactNode;
  readonly shortcut?: string;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={props.disabled}
      onClick={props.onClick}
      className="flex h-[34px] w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] hover:bg-[var(--ui-bg-hover)] disabled:opacity-40 disabled:hover:bg-transparent"
    >
      {props.icon ? (
        <span className="shrink-0" style={{ color: "var(--ui-text-secondary)" }}>
          {props.icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate">{props.label}</span>
      {props.shortcut ? (
        <kbd
          className="shrink-0 font-sans text-[11px]"
          style={{ color: "var(--ui-text-muted)" }}
        >
          {props.shortcut}
        </kbd>
      ) : null}
    </button>
  );
}

export function PopoverMenuSeparator(): React.ReactElement {
  return <div className="mx-0.5 my-1 h-px" style={{ backgroundColor: "var(--ui-border)" }} />;
}
