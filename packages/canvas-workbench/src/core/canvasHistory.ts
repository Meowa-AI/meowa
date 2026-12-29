// 实例级无限画布撤销/重做历史引擎（对齐 nano-banana-webapp canvasHistory 语义）
// 核心保证：
// 1. 纯函数 + 实例级类封装，严禁模块级全局单例，支持多画布标签页与副屏弹窗互不干扰；
// 2. 仅记录画布元素结构与几何/图层状态变更；对已落盘的策划文档（document）与数值表（table）正文文件不触发磁盘回滚；
// 3. 支持拖拽/缩放期间先暂停记栈、松手原子提交单步历史，避免产生上百条中间帧。

import type { CanonicalCanvasElement } from "../types.js";

export interface CanvasHistorySnapshot {
  readonly elements: readonly CanonicalCanvasElement[];
  readonly label?: string;
}

export interface CanvasHistoryState {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly undoDepth: number;
  readonly redoDepth: number;
}

const DEFAULT_MAX_HISTORY = 80;

/** 深度结构比对两个元素列表是否完全等价（用于去重与跳过无实质变更的提交） */
export function areCanvasElementListsEqual(
  a: readonly CanonicalCanvasElement[],
  b: readonly CanonicalCanvasElement[],
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] === b[i]) continue;
    if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) return false;
  }
  return true;
}

/** 撤销/重做还原时保留当前磁盘文档与数值表节点的最新 syncedSha256 / 摘要，避免覆盖已落盘的外部编辑 */
function preserveCurrentDiskDocumentMeta(
  target: readonly CanonicalCanvasElement[],
  current: readonly CanonicalCanvasElement[],
): readonly CanonicalCanvasElement[] {
  const currentById = new Map(current.map((el) => [el.id, el]));
  return target.map((el) => {
    const live = currentById.get(el.id);
    if (!live) return el;
    if (el.type === "document" && live.type === "document") {
      return {
        ...el,
        document: live.document,
        workspaceBinding: live.workspaceBinding,
      };
    }
    if (el.type === "table" && live.type === "table") {
      return {
        ...el,
        table: live.table,
        workspaceBinding: live.workspaceBinding,
      };
    }
    return el;
  });
}

/** 实例级撤销/重做管理器（每个 CanvasWorkbench / 画布板实例独立持有） */
export class CanvasHistoryManager {
  readonly #undoStack: CanvasHistorySnapshot[] = [];
  readonly #redoStack: CanvasHistorySnapshot[] = [];
  readonly #maxDepth: number;

  constructor(maxDepth = DEFAULT_MAX_HISTORY) {
    this.#maxDepth = Math.max(10, Math.floor(maxDepth));
  }

  getState(): CanvasHistoryState {
    return {
      canUndo: this.#undoStack.length > 0,
      canRedo: this.#redoStack.length > 0,
      undoDepth: this.#undoStack.length,
      redoDepth: this.#redoStack.length,
    };
  }

  /** 记录一次编辑前快照（若编辑前后无实质差异则自动忽略） */
  record(
    before: readonly CanonicalCanvasElement[],
    after: readonly CanonicalCanvasElement[],
    label?: string,
  ): boolean {
    if (areCanvasElementListsEqual(before, after)) {
      return false;
    }
    this.#undoStack.push({ elements: before, ...(label ? { label } : {}) });
    if (this.#undoStack.length > this.#maxDepth) {
      this.#undoStack.shift();
    }
    this.#redoStack.length = 0;
    return true;
  }

  /** 执行撤销（Ctrl+Z），返回应回退到的元素数组；若栈空则返回 null */
  undo(current: readonly CanonicalCanvasElement[]): readonly CanonicalCanvasElement[] | null {
    const prev = this.#undoStack.pop();
    if (!prev) return null;
    this.#redoStack.push({ elements: current });
    if (this.#redoStack.length > this.#maxDepth) {
      this.#redoStack.shift();
    }
    return preserveCurrentDiskDocumentMeta(prev.elements, current);
  }

  /** 执行重做（Ctrl+Shift+Z / Ctrl+Y），返回应前进到的元素数组；若栈空则返回 null */
  redo(current: readonly CanonicalCanvasElement[]): readonly CanonicalCanvasElement[] | null {
    const next = this.#redoStack.pop();
    if (!next) return null;
    this.#undoStack.push({ elements: current });
    if (this.#undoStack.length > this.#maxDepth) {
      this.#undoStack.shift();
    }
    return preserveCurrentDiskDocumentMeta(next.elements, current);
  }

  /** 切换画布板时清空历史栈 */
  clear(): void {
    this.#undoStack.length = 0;
    this.#redoStack.length = 0;
  }
}
