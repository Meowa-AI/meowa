// 右侧动态多标签工作台纯函数状态机与 URL 安全解析工具（对齐 Codex 客户端新建标签页体验）
import type { GamePreviewTargetType } from "../../shared/preview-analysis.js";

/** 游戏预览标签页的模式偏好：auto 表示按项目自动分析，其余为用户手动指定 */
export type PreviewModePreference = "auto" | GamePreviewTargetType;

/** 可挂载为工作台页面标签的内置功能页标识 */
export type WorkbenchPageId = "templates" | "assetLibrary";

/** 右侧工作台支持的动态标签页联合类型 */
export type WorkbenchTab =
  | {
      readonly id: string;
      readonly kind: "new-tab";
    }
  | {
      readonly id: string;
      readonly kind: "canvas";
      /** 绑定的画布板 ID（main 为主画布，其余为本地子画布） */
      readonly boardId: string;
      readonly title: string;
    }
  | {
      readonly id: string;
      readonly kind: "document";
      /** 工作区相对路径（如 design/gdd.md） */
      readonly relativePath: string;
      readonly title: string;
    }
  | {
      readonly id: string;
      readonly kind: "table";
      /** 工作区相对路径（如 data/balance.table.json） */
      readonly relativePath: string;
      readonly title: string;
    }
  | {
      readonly id: string;
      readonly kind: "file";
      /** 工作区相对路径（只读源码/文本审阅） */
      readonly relativePath: string;
      readonly title: string;
    }
  | {
      readonly id: string;
      readonly kind: "preview";
      readonly title: string;
      readonly modePreference: PreviewModePreference;
      readonly customUrl?: string;
    }
  | {
      readonly id: string;
      readonly kind: "planner";
      readonly title: string;
    }
  | {
      readonly id: string;
      readonly kind: "changes";
      readonly title: string;
      readonly initialSubTab?: "changes" | "source" | "revisions";
    }
  | {
      readonly id: string;
      readonly kind: "page";
      readonly pageId: WorkbenchPageId;
      readonly title: string;
    };

export interface ProjectWorkbenchTabsState {
  readonly tabs: readonly WorkbenchTab[];
  readonly activeTabId: string;
}

let tabUidCounter = 1;

/** 生成稳定唯一的标签页实例 ID */
export function nextWorkbenchTabId(prefix: WorkbenchTab["kind"]): string {
  tabUidCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${String(tabUidCounter)}`;
}

/**
 * 校验并规范化自定义预览 URL：
 * - 允许 `http://` 与 `https://`；
 * - 兼容 `localhost:5173` / `127.0.0.1:3000` / `[::1]:8080` 无协议简写，自动补全 `http://`；
 * - 严格拒绝 `javascript:`、`file:`、`data:` 等危险协议。
 */
export function normalizePreviewUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?(?:\/.*)?$/iu.test(trimmed)
    ? `http://${trimmed}`
    : trimmed;
  if (!/^https?:\/\//iu.test(candidate)) {
    return null;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (!parsed.hostname) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** 提取相对路径的文件名作为默认标签标题 */
export function basenameOfPath(relativePath: string): string {
  const normalized = relativePath.replace(/\\/gu, "/").replace(/\/+$/u, "");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

/** 提取 URL 主机与端口作为预览标签精简展示名 */
export function formatPreviewUrlLabel(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.host || url;
  } catch {
    return url;
  }
}

/** 创建项目初始工作台标签状态（默认打开一个干净的「新标签页」） */
export function createEmptyNewTabState(): ProjectWorkbenchTabsState {
  const tab: WorkbenchTab = { id: nextWorkbenchTabId("new-tab"), kind: "new-tab" };
  return { tabs: [tab], activeTabId: tab.id };
}

/** 判断两个标签页是否指向同一目标资源（用于按需去重聚焦） */
function isSameTabTarget(existing: WorkbenchTab, incoming: WorkbenchTab): boolean {
  if (existing.kind !== incoming.kind) return false;
  switch (existing.kind) {
    case "new-tab":
      return true;
    case "canvas":
      return existing.boardId === (incoming as Extract<WorkbenchTab, { kind: "canvas" }>).boardId;
    case "document":
      return (
        existing.relativePath ===
        (incoming as Extract<WorkbenchTab, { kind: "document" }>).relativePath
      );
    case "table":
      return (
        existing.relativePath ===
        (incoming as Extract<WorkbenchTab, { kind: "table" }>).relativePath
      );
    case "file":
      return (
        existing.relativePath ===
        (incoming as Extract<WorkbenchTab, { kind: "file" }>).relativePath
      );
    case "planner":
      return true;
    case "changes":
      return true;
    case "page":
      return existing.pageId === (incoming as Extract<WorkbenchTab, { kind: "page" }>).pageId;
    case "preview": {
      const inc = incoming as Extract<WorkbenchTab, { kind: "preview" }>;
      if (inc.modePreference === "url" || existing.modePreference === "url") {
        return (
          existing.modePreference === "url" &&
          inc.modePreference === "url" &&
          (existing.customUrl ?? "") === (inc.customUrl ?? "")
        );
      }
      return true;
    }
  }
}

/** 打开或聚焦指定标签页（支持原地替换当前空新标签页与按需允许多个预览实例） */
export function openOrFocusWorkbenchTab(
  state: ProjectWorkbenchTabsState,
  incoming: WorkbenchTab,
  options?: {
    /** 当前激活的是「新标签页」时是否原地替换为目标页（默认 true） */
    readonly replaceActiveNewTab?: boolean;
    /** 是否跳过同类去重直接新建标签页（例如从新标签页再开一个预览标签） */
    readonly allowDuplicate?: boolean;
  },
): ProjectWorkbenchTabsState {
  const replaceActiveNewTab = options?.replaceActiveNewTab !== false;
  const allowDuplicate = options?.allowDuplicate === true;

  const activeTab = state.tabs.find((t) => t.id === state.activeTabId);

  if (!allowDuplicate) {
    const existing = state.tabs.find((t) => isSameTabTarget(t, incoming));
    if (existing) {
      // 若用户是从空的「新标签页」点击了已打开的同一目标，聚焦已有标签并顺手清理该空新标签页
      if (
        replaceActiveNewTab &&
        activeTab &&
        activeTab.kind === "new-tab" &&
        activeTab.id !== existing.id
      ) {
        const nextTabs = state.tabs.filter((t) => t.id !== activeTab.id);
        return { tabs: nextTabs, activeTabId: existing.id };
      }
      return { ...state, activeTabId: existing.id };
    }
  }

  if (replaceActiveNewTab && activeTab && activeTab.kind === "new-tab") {
    const nextTabs = state.tabs.map((t) => (t.id === activeTab.id ? incoming : t));
    return { tabs: nextTabs, activeTabId: incoming.id };
  }

  return {
    tabs: [...state.tabs, incoming],
    activeTabId: incoming.id,
  };
}

/** 点击标签栏「+」按钮：若已有空闲新标签页则直接聚焦，否则在末尾追加一个新标签页 */
export function openNewLauncherTab(state: ProjectWorkbenchTabsState): ProjectWorkbenchTabsState {
  const existing = state.tabs.find((t) => t.kind === "new-tab");
  if (existing) {
    return { ...state, activeTabId: existing.id };
  }
  const created: WorkbenchTab = { id: nextWorkbenchTabId("new-tab"), kind: "new-tab" };
  return {
    tabs: [...state.tabs, created],
    activeTabId: created.id,
  };
}

/** 关闭指定标签页；若关闭的是最后一个标签，则自动回落至空白「新标签页」 */
export function closeWorkbenchTab(
  state: ProjectWorkbenchTabsState,
  tabId: string,
): ProjectWorkbenchTabsState {
  const idx = state.tabs.findIndex((t) => t.id === tabId);
  if (idx < 0) return state;
  const remaining = state.tabs.filter((t) => t.id !== tabId);
  if (remaining.length === 0) {
    return createEmptyNewTabState();
  }
  if (state.activeTabId !== tabId) {
    return { tabs: remaining, activeTabId: state.activeTabId };
  }
  const nextActive = remaining[idx] ?? remaining[idx - 1] ?? remaining[0]!;
  return { tabs: remaining, activeTabId: nextActive.id };
}

/** 关闭除指定标签页以外的全部标签页（对齐 LibTV / 浏览器右键标签菜单） */
export function closeOtherWorkbenchTabs(
  state: ProjectWorkbenchTabsState,
  keepTabId: string,
): ProjectWorkbenchTabsState {
  const target = state.tabs.find((t) => t.id === keepTabId);
  if (!target) return state;
  return { tabs: [target], activeTabId: target.id };
}

/** 关闭指定标签页右侧的全部标签页 */
export function closeWorkbenchTabsToRight(
  state: ProjectWorkbenchTabsState,
  anchorTabId: string,
): ProjectWorkbenchTabsState {
  const idx = state.tabs.findIndex((t) => t.id === anchorTabId);
  if (idx < 0 || idx === state.tabs.length - 1) return state;
  const remaining = state.tabs.slice(0, idx + 1);
  const stillHasActive = remaining.some((t) => t.id === state.activeTabId);
  return {
    tabs: remaining,
    activeTabId: stillHasActive ? state.activeTabId : remaining[remaining.length - 1]!.id,
  };
}

/** 拖拽调整标签页顺序（将 draggedTabId 移动到 targetTabId 之前或之后） */
export function reorderWorkbenchTabs(
  state: ProjectWorkbenchTabsState,
  draggedTabId: string,
  targetTabId: string,
  position: "before" | "after" = "before",
): ProjectWorkbenchTabsState {
  if (draggedTabId === targetTabId) return state;
  const fromIdx = state.tabs.findIndex((t) => t.id === draggedTabId);
  const toIdx = state.tabs.findIndex((t) => t.id === targetTabId);
  if (fromIdx < 0 || toIdx < 0) return state;
  const moving = state.tabs[fromIdx]!;
  const withoutMoving = state.tabs.filter((t) => t.id !== draggedTabId);
  const anchorIdx = withoutMoving.findIndex((t) => t.id === targetTabId);
  if (anchorIdx < 0) return state;
  const insertAt = position === "after" ? anchorIdx + 1 : anchorIdx;
  const nextTabs = [
    ...withoutMoving.slice(0, insertAt),
    moving,
    ...withoutMoving.slice(insertAt),
  ];
  return { ...state, tabs: nextTabs };
}

/** 局部更新指定标签页元数据（例如预览类型/标题或画布改名） */
export function patchWorkbenchTab(
  state: ProjectWorkbenchTabsState,
  tabId: string,
  updater: (tab: WorkbenchTab) => WorkbenchTab,
): ProjectWorkbenchTabsState {
  let changed = false;
  const nextTabs = state.tabs.map((t) => {
    if (t.id !== tabId) return t;
    const updated = updater(t);
    if (updated !== t) changed = true;
    return updated;
  });
  return changed ? { ...state, tabs: nextTabs } : state;
}

/**
 * 将已打开的画布标签页与磁盘最新画布列表对齐：
 * 1. 磁盘仍存在的画布标签同步最新标题；
 * 2. 磁盘已不存在的幽灵/失效画布标签（例如外部 Git 清理、Undo 或跨版本残留的 localStorage 标签）自动剔除，
 *    避免画布组件回退渲染主画布导致编辑误覆盖 main.json 或 boardId 错位致使「与 AI 对话」无响应；
 * 3. 若当前激活标签正好被剔除，优先平滑切到已打开的主画布标签或最近存活标签；若标签被清空则打开主画布（或首块有效画布）。
 */
export function reconcileCanvasTabsWithDiskBoards(
  state: ProjectWorkbenchTabsState,
  diskBoards: ReadonlyArray<{ readonly id: string; readonly title: string }>,
): ProjectWorkbenchTabsState {
  if (diskBoards.length === 0) return state;

  const titleById = new Map(diskBoards.map((b) => [b.id, b.title]));
  let changed = false;
  const nextTabs: WorkbenchTab[] = [];
  let removedActiveIndex = -1;

  for (let i = 0; i < state.tabs.length; i += 1) {
    const tab = state.tabs[i]!;
    if (tab.kind !== "canvas") {
      nextTabs.push(tab);
      continue;
    }
    const diskTitle = titleById.get(tab.boardId);
    if (diskTitle === undefined) {
      changed = true;
      if (tab.id === state.activeTabId) {
        removedActiveIndex = nextTabs.length;
      }
      continue;
    }
    if (diskTitle && diskTitle !== tab.title) {
      changed = true;
      nextTabs.push({ ...tab, title: diskTitle });
    } else {
      nextTabs.push(tab);
    }
  }

  if (!changed) return state;

  if (nextTabs.length === 0) {
    const fallbackBoard = diskBoards.find((b) => b.id === "main") ?? diskBoards[0]!;
    const fallbackTab: WorkbenchTab = {
      id: nextWorkbenchTabId("canvas"),
      kind: "canvas",
      boardId: fallbackBoard.id,
      title: fallbackBoard.title,
    };
    return { tabs: [fallbackTab], activeTabId: fallbackTab.id };
  }

  if (nextTabs.some((t) => t.id === state.activeTabId)) {
    return { tabs: nextTabs, activeTabId: state.activeTabId };
  }

  // 被关闭的是激活态失效画布标签：优先切到已打开的主画布，其次切到原位置邻近存活标签
  const openMainTab = nextTabs.find((t) => t.kind === "canvas" && t.boardId === "main");
  if (openMainTab) {
    return { tabs: nextTabs, activeTabId: openMainTab.id };
  }
  const neighbor =
    nextTabs[Math.min(Math.max(0, removedActiveIndex), nextTabs.length - 1)] ?? nextTabs[0]!;
  return { tabs: nextTabs, activeTabId: neighbor.id };
}

const WORKBENCH_TABS_STORAGE_PREFIX = "meowa.studio.workbenchTabs.v1.";

function isValidPersistedTab(raw: unknown): raw is WorkbenchTab {
  if (!raw || typeof raw !== "object") return false;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== "string" || !obj.id) return false;
  switch (obj.kind) {
    case "new-tab":
      return true;
    case "canvas":
      return typeof obj.boardId === "string" && typeof obj.title === "string";
    case "document":
    case "table":
    case "file":
      return typeof obj.relativePath === "string" && typeof obj.title === "string";
    case "preview":
      return (
        typeof obj.title === "string" &&
        (obj.modePreference === "auto" ||
          obj.modePreference === "web" ||
          obj.modePreference === "godot" ||
          obj.modePreference === "url")
      );
    case "planner":
    case "changes":
      return typeof obj.title === "string";
    case "page":
      return (
        typeof obj.title === "string" &&
        (obj.pageId === "templates" || obj.pageId === "assetLibrary")
      );
    default:
      return false;
  }
}

/** 按项目 ID 从 localStorage 恢复上次打开的工作台标签组（损坏或缺失时返回 null） */
export function loadPersistedProjectTabs(projectId: string): ProjectWorkbenchTabsState | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    const raw = window.localStorage.getItem(`${WORKBENCH_TABS_STORAGE_PREFIX}${projectId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { tabs?: unknown; activeTabId?: unknown };
    if (!Array.isArray(parsed.tabs)) return null;
    const validTabs = parsed.tabs.filter(isValidPersistedTab);
    if (validTabs.length === 0) return null;
    const activeTabId =
      typeof parsed.activeTabId === "string" && validTabs.some((t) => t.id === parsed.activeTabId)
        ? parsed.activeTabId
        : validTabs[0]!.id;
    return { tabs: validTabs, activeTabId };
  } catch {
    return null;
  }
}

/** 将指定项目当前打开的工作台标签组持久化到 localStorage */
export function savePersistedProjectTabs(
  projectId: string,
  state: ProjectWorkbenchTabsState,
): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(
      `${WORKBENCH_TABS_STORAGE_PREFIX}${projectId}`,
      JSON.stringify(state),
    );
  } catch {
    // 忽略受限环境或存储空间不足异常
  }
}
