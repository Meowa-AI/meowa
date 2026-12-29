// 无限画布快捷键、默认滚轮平移手势、按键重绑定与用户偏好持久化（1:1 对齐 nano-banana-webapp canvasShortcuts.ts）

export const DEFAULT_CANVAS_BINDINGS = {
  toggle_grid: "KeyG",
  fit_canvas: "Shift+Digit1",
  zoom_in: "Mod+Equal",
  zoom_out: "Mod+Minus",
} as const;

export type CanvasShortcutAction = keyof typeof DEFAULT_CANVAS_BINDINGS;

export const CANVAS_SHORTCUT_ACTIONS: readonly CanvasShortcutAction[] = [
  "toggle_grid",
  "fit_canvas",
  "zoom_in",
  "zoom_out",
];

export type CanvasWheelMode = "pan" | "zoom";

export type CanvasThemeId = "dark" | "light" | "eye-care";

export interface CanvasViewportPreferences {
  readonly wheelMode: CanvasWheelMode;
  readonly canvasTheme: CanvasThemeId;
  readonly gridVisible: boolean;
  readonly gridSpacingPx: number;
  readonly bindings: Readonly<Record<CanvasShortcutAction, string>>;
}

/** 默认偏好严格对齐网页版：默认滚轮平移（pan，Ctrl/⌘+滚轮缩放）、深色画布、32px 像素网格 */
export const DEFAULT_CANVAS_PREFERENCES: CanvasViewportPreferences = {
  wheelMode: "pan",
  canvasTheme: "dark",
  gridVisible: false,
  gridSpacingPx: 32,
  bindings: { ...DEFAULT_CANVAS_BINDINGS },
};

const STORAGE_KEY = "meowa:canvas:viewport-prefs:v2";

/** 校验用户录制的快捷按键字符串是否合法（防止误录纯修饰键或非法键码） */
export function isAllowedCanvasBinding(binding: string): boolean {
  return /^(?:(?:Shift\+)?(?:Key[A-Z]|Digit[0-9])|Mod\+(?:Equal|Minus))$/u.test(binding);
}

/** 将一次键盘事件规整为可绑定的规范键码字符串（无效或输入法合成期间返回 null） */
export function canvasBindingFromEvent(
  event: Pick<KeyboardEvent, "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "isComposing">,
): string | null {
  if (event.isComposing || event.altKey) return null;
  const code =
    event.code === "NumpadAdd"
      ? "Equal"
      : event.code === "NumpadSubtract"
        ? "Minus"
        : event.code;
  const hasMod = event.ctrlKey || event.metaKey;
  if (hasMod && event.shiftKey && code !== "Equal") return null;
  const binding = `${hasMod ? "Mod+" : event.shiftKey ? "Shift+" : ""}${code}`;
  return isAllowedCanvasBinding(binding) ? binding : null;
}

/** 检查一组快捷键绑定之间是否存在键位冲突 */
export function hasCanvasBindingConflict(
  bindings: Readonly<Record<CanvasShortcutAction, string>>,
): boolean {
  return new Set(Object.values(bindings)).size !== CANVAS_SHORTCUT_ACTIONS.length;
}

/** 读取本机持久化的画布视口偏好（支持滚轮模式、独立画布主题、像素网格间距与自定义快捷键） */
export function loadCanvasViewportPreferences(): CanvasViewportPreferences {
  if (typeof window === "undefined") return DEFAULT_CANVAS_PREFERENCES;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CANVAS_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<CanvasViewportPreferences>;
    const wheelMode: CanvasWheelMode = parsed.wheelMode === "zoom" ? "zoom" : "pan";
    const canvasTheme: CanvasThemeId =
      parsed.canvasTheme === "light" || parsed.canvasTheme === "eye-care"
        ? parsed.canvasTheme
        : "dark";
    const gridSpacingPx =
      typeof parsed.gridSpacingPx === "number" &&
      Number.isFinite(parsed.gridSpacingPx) &&
      parsed.gridSpacingPx >= 4 &&
      parsed.gridSpacingPx <= 4096
        ? Math.round(parsed.gridSpacingPx)
        : DEFAULT_CANVAS_PREFERENCES.gridSpacingPx;
    const mergedBindings: Record<CanvasShortcutAction, string> = {
      ...DEFAULT_CANVAS_BINDINGS,
      ...(parsed.bindings ?? {}),
    };
    const bindingsValid =
      CANVAS_SHORTCUT_ACTIONS.every((a) => isAllowedCanvasBinding(mergedBindings[a])) &&
      !hasCanvasBindingConflict(mergedBindings);
    return {
      wheelMode,
      canvasTheme,
      gridVisible: Boolean(parsed.gridVisible),
      gridSpacingPx,
      bindings: bindingsValid ? mergedBindings : { ...DEFAULT_CANVAS_BINDINGS },
    };
  } catch {
    return DEFAULT_CANVAS_PREFERENCES;
  }
}

/** 持久化画布视口偏好到本地 localStorage */
export function saveCanvasViewportPreferences(prefs: CanvasViewportPreferences): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // 忽略无痕模式或配额异常
  }
}

/** 判定滚轮事件应执行缩放、自由平移还是水平平移（1:1 对齐网页版手势：Ctrl/⌘ 缩放、Alt 水平平移、Shift 平移） */
export function resolveCanvasWheelAction(
  event: Pick<WheelEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
  mode: CanvasWheelMode,
): "zoom" | "pan" | "horizontal-pan" {
  // 触控板双指捏合在 Chromium/Electron 中会以 ctrlKey=true 的 wheel 事件到达
  if (event.ctrlKey || event.metaKey) return "zoom";
  if (event.altKey) return "horizontal-pan";
  if (event.shiftKey) return "pan";
  return mode === "zoom" ? "zoom" : "pan";
}

/** 检测主修饰键符号（macOS 显示 ⌘，Windows/Linux 显示 Ctrl） */
export function getPrimaryModifierLabel(): string {
  if (typeof navigator === "undefined") return "Ctrl";
  const ua = `${navigator.platform || ""} ${navigator.userAgent || ""}`;
  return /Mac|iPhone|iPad|iPod/iu.test(ua) ? "⌘" : "Ctrl";
}

/** 将标准键码绑定字符串拆分为可读按键序列（如 Shift+Digit1 -> ["Shift", "1"]） */
export function formatBindingKeys(binding: string, modLabel = getPrimaryModifierLabel()): string[] {
  return binding.split("+").map((part) => {
    if (part === "Mod") return modLabel;
    if (part === "Equal") return "+";
    if (part === "Minus") return "−";
    return part.replace(/^(Key|Digit)/u, "");
  });
}

/** 校验键盘事件是否命中某个画布快捷绑定 */
export function matchesCanvasKeyBinding(
  event: Pick<KeyboardEvent, "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
  binding: string,
): boolean {
  if (event.altKey) return false;
  const code =
    event.code === "NumpadAdd"
      ? "Equal"
      : event.code === "NumpadSubtract"
        ? "Minus"
        : event.code;
  const actual = `${event.ctrlKey || event.metaKey ? "Mod+" : event.shiftKey ? "Shift+" : ""}${code}`;
  return actual === binding;
}

/** 检查当前页面是否存在可见的 aria-modal 对话框，弹窗打开期间自动暂停画布快捷键 */
export function hasVisibleModalOverlay(): boolean {
  if (typeof document === "undefined") return false;
  return Array.from(document.querySelectorAll('[aria-modal="true"]')).some(
    (el) => el.getClientRects().length > 0,
  );
}
