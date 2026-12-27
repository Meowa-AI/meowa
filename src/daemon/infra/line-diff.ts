// 带复杂度上限的 Myers 行级 Diff 算法（避免大文件或大量重复行拖垮守护进程事件循环）

/** 单行差异描述 */
export interface DiffLine {
  readonly kind: "same" | "added" | "removed";
  readonly text: string;
  /** 修改前 1-based 行号（新增行无此字段） */
  readonly before?: number;
  /** 修改后 1-based 行号（删除行无此字段） */
  readonly after?: number;
}

/** 带上下文窗口的连续差异片段 */
export type DiffHunk = readonly DiffLine[];

const CONTEXT_LINES = 3;
/** 允许的最大增删编辑总距离，超出时降级为整块替换 */
const MAX_EDITS = 2_000;
/** 允许的最大探索步数，防止极端重复文本造成 O(N*D) 卡顿 */
const MAX_STEPS = 20_000_000;

function splitNormalizedLines(text: string): string[] {
  if (!text) return [];
  const normalized = text.replace(/\r\n/gu, "\n").replace(/\r/gu, "\n");
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

function trimCommonEdges(
  left: readonly string[],
  right: readonly string[],
): { readonly start: number; readonly leftEnd: number; readonly rightEnd: number } {
  let start = 0;
  while (start < left.length && start < right.length && left[start] === right[start]) {
    start += 1;
  }
  let leftEnd = left.length;
  let rightEnd = right.length;
  while (leftEnd > start && rightEnd > start && left[leftEnd - 1] === right[rightEnd - 1]) {
    leftEnd -= 1;
    rightEnd -= 1;
  }
  return { start, leftEnd, rightEnd };
}

type EditStep = "same" | "removed" | "added";

function computeMyersSteps(
  left: readonly string[],
  right: readonly string[],
): EditStep[] | undefined {
  const n = left.length;
  const m = right.length;
  if (n === 0 && m === 0) return [];
  if (n === 0) return Array<EditStep>(m).fill("added");
  if (m === 0) return Array<EditStep>(n).fill("removed");

  const max = Math.min(n + m, MAX_EDITS);
  const offset = max;
  const v = new Int32Array(2 * max + 1);
  const trace: Int32Array[] = [];
  let steps = 0;

  for (let d = 0; d <= max; d += 1) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      steps += 1;
      if (steps > MAX_STEPS) {
        return undefined;
      }
      const goDown = k === -d || (k !== d && v[k - 1 + offset]! < v[k + 1 + offset]!);
      let x = goDown ? v[k + 1 + offset]! : v[k - 1 + offset]! + 1;
      let y = x - k;
      while (x < n && y < m && left[x] === right[y]) {
        x += 1;
        y += 1;
      }
      v[k + offset] = x;
      if (x >= n && y >= m) {
        // 回溯还原操作序列
        const out: EditStep[] = [];
        let bx = n;
        let by = m;
        for (let bd = d; bd > 0; bd -= 1) {
          const prev = trace[bd]!;
          const bk = bx - by;
          const prevGoDown =
            bk === -bd || (bk !== bd && prev[bk - 1 + offset]! < prev[bk + 1 + offset]!);
          const prevK = prevGoDown ? bk + 1 : bk - 1;
          const prevX = prev[prevK + offset]!;
          const prevY = prevX - prevK;

          while (bx > prevX && by > prevY) {
            out.push("same");
            bx -= 1;
            by -= 1;
          }
          if (bx === prevX) {
            out.push("added");
            by -= 1;
          } else {
            out.push("removed");
            bx -= 1;
          }
        }
        while (bx > 0 && by > 0) {
          out.push("same");
          bx -= 1;
          by -= 1;
        }
        return out.reverse();
      }
    }
  }

  return undefined;
}

function buildHunks(lines: readonly DiffLine[]): DiffHunk[] {
  const changedIndices: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i]!.kind !== "same") {
      changedIndices.push(i);
    }
  }
  if (changedIndices.length === 0) return [];

  const result: DiffHunk[] = [];
  let rangeStart = Math.max(0, changedIndices[0]! - CONTEXT_LINES);
  let rangeEnd = Math.min(lines.length, changedIndices[0]! + CONTEXT_LINES + 1);

  for (let i = 1; i < changedIndices.length; i += 1) {
    const idx = changedIndices[i]!;
    const nextStart = Math.max(0, idx - CONTEXT_LINES);
    if (nextStart <= rangeEnd) {
      rangeEnd = Math.min(lines.length, idx + CONTEXT_LINES + 1);
    } else {
      result.push(lines.slice(rangeStart, rangeEnd));
      rangeStart = nextStart;
      rangeEnd = Math.min(lines.length, idx + CONTEXT_LINES + 1);
    }
  }
  result.push(lines.slice(rangeStart, rangeEnd));
  return result;
}

/**
 * 逐行比较两段文本并生成统一上下文 hunk 列表：
 * 忽略 CRLF/LF 差异及末尾空行差异；超过预算时安全降级为整段替换。
 */
export function lineDiff(before: string, after: string): DiffHunk[] {
  const left = splitNormalizedLines(before);
  const right = splitNormalizedLines(after);
  const { start, leftEnd, rightEnd } = trimCommonEdges(left, right);

  const lines: DiffLine[] = [];
  let l = 0;
  let r = 0;

  const pushSame = () => {
    lines.push({ kind: "same", text: left[l]!, before: l + 1, after: r + 1 });
    l += 1;
    r += 1;
  };
  const pushRemoved = () => {
    lines.push({ kind: "removed", text: left[l]!, before: l + 1 });
    l += 1;
  };
  const pushAdded = () => {
    lines.push({ kind: "added", text: right[r]!, after: r + 1 });
    r += 1;
  };

  while (l < start) pushSame();
  const steps = computeMyersSteps(left.slice(start, leftEnd), right.slice(start, rightEnd));
  if (steps) {
    for (const step of steps) {
      if (step === "same") pushSame();
      else if (step === "removed") pushRemoved();
      else pushAdded();
    }
  } else {
    // 超过安全预算时直接输出整段替换，确保不会阻塞线程
    while (l < leftEnd) pushRemoved();
    while (r < rightEnd) pushAdded();
  }
  while (l < left.length) pushSame();

  return buildHunks(lines);
}
