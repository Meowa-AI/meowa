// 双引擎实时游戏手感热调参服务（GameTuningService）
// 严格遵循三模审计收紧规范：
// 1. 引擎感知路径：Web 工程优先使用 public/tuning.json（若无 public 目录则用 tuning.json），Godot/Hybrid 使用 data/tuning.json；
// 2. 有限标量白名单（number 含 min/max 夹取 | boolean）、拒绝符号链接与 >256KiB 畸形文件；
// 3. 实时草稿仅热推至 "main" 用户主预览视口，严禁流入 "candidate:*" 自动验证作用域（确保试玩回执 100% 可复现）；
// 4. 异步落盘期间维护 moved 并发拖动保护队列，并通过 CommitAndUndoCoordinator 记入全局单调 projectCommitSeq (workshop_save)。

import { existsSync } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { isProjectTrustedToRun, type ProjectState } from "../../shared/contracts.js";
import {
  GAME_TUNING_LIMITS,
  type GameTuningDocument,
  type GameTuningParameterSpec,
  type GameTuningStateView,
} from "../../shared/game-tuning.js";
import type { ClientDirtySuspendAck } from "../../shared/harness-contracts.js";
import type { GodotPreviewManager } from "../godot/godot-service.js";
import type { WebPreviewManager } from "../web-preview/web-preview-service.js";
import type { WorkspaceWriteCoordinator } from "../workspace/write-coordinator.js";
import type { CommitAndUndoCoordinator } from "./commit-and-undo-coordinator.js";

interface ProjectTuningRuntimeDraft {
  /** 当前尚未落盘的滑块草稿值 */
  draftValues: Map<string, number | boolean>;
  /** 正在执行 save 异步写盘期间新发生的滑块拖动（落盘完成后保留，绝不被旧落盘冲掉！） */
  movedDuringSave: Map<string, number | boolean> | null;
}

export function resolveProjectTuningRelPath(project: ProjectState): string {
  if (project.engineKind === "web") {
    return existsSync(path.join(project.workspacePath, "public"))
      ? "public/tuning.json"
      : "tuning.json";
  }
  return "data/tuning.json";
}

export function sanitizeAndValidateTuningDoc(raw: unknown): GameTuningDocument {
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid tuning document: expected JSON object.");
  }
  const obj = raw as { schemaVersion?: unknown; parameters?: unknown };
  if (!Array.isArray(obj.parameters)) {
    throw new Error("Invalid tuning document: 'parameters' must be an array.");
  }
  if (obj.parameters.length > GAME_TUNING_LIMITS.maxParameters) {
    throw new Error(
      `Tuning parameter count (${String(obj.parameters.length)}) exceeds limit (${String(GAME_TUNING_LIMITS.maxParameters)}).`,
    );
  }

  const seenIds = new Set<string>();
  const parameters: GameTuningParameterSpec[] = [];

  for (const item of obj.parameters) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = String(rec.id ?? "").trim();
    if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/u.test(id)) {
      throw new Error(`Invalid tuning parameter id: "${id}"`);
    }
    if (seenIds.has(id)) {
      throw new Error(`Duplicate tuning parameter id: "${id}"`);
    }
    seenIds.add(id);

    const label = String(rec.label ?? id)
      .trim()
      .slice(0, GAME_TUNING_LIMITS.maxLabelLength);

    if (rec.type === "boolean" || typeof rec.value === "boolean") {
      parameters.push({
        id,
        label,
        type: "boolean",
        value: Boolean(rec.value),
      });
      continue;
    }

    const min = Number(rec.min ?? 0);
    const max = Number(rec.max ?? 100);
    const rawVal = Number(rec.value ?? min);
    const step = rec.step !== undefined ? Number(rec.step) : undefined;
    if (
      !Number.isFinite(min) ||
      !Number.isFinite(max) ||
      !Number.isFinite(rawVal) ||
      min > max ||
      (step !== undefined && (!Number.isFinite(step) || step <= 0))
    ) {
      throw new Error(`Invalid numeric range on tuning parameter "${id}".`);
    }
    const clamped = Math.min(max, Math.max(min, rawVal));
    parameters.push({
      id,
      label,
      type: "number",
      value: clamped,
      min,
      max,
      ...(step !== undefined ? { step } : {}),
    });
  }

  return {
    schemaVersion: 1,
    parameters,
  };
}

export class GameTuningService {
  readonly #runtimeDrafts = new Map<string, ProjectTuningRuntimeDraft>();
  readonly #saveQueues = new Map<string, Promise<unknown>>();

  constructor(
    private readonly coordinator: WorkspaceWriteCoordinator,
    private readonly commitUndo: CommitAndUndoCoordinator,
    private readonly webPreviews: WebPreviewManager,
    private readonly godotPreviews: GodotPreviewManager,
  ) {}

  /** 供 CommitAndUndoCoordinator 阶段 0 采集调参面板未保存草稿状态，防止静默冲掉用户正在调试的手感参数 */
  async collectTuningDirtySuspendAck(params: {
    readonly project: ProjectState;
    readonly expectedCommitSeq: number;
    readonly affectedPaths: readonly string[];
  }): Promise<readonly ClientDirtySuspendAck[]> {
    const draft = this.#runtimeDrafts.get(params.project.id);
    if (!draft || draft.draftValues.size === 0) {
      return [];
    }
    const tuningRel = resolveProjectTuningRelPath(params.project);
    const touchesTuning =
      params.affectedPaths.length === 0 || params.affectedPaths.includes(tuningRel);
    if (!touchesTuning) return [];

    return [
      {
        clientId: `game_tuning:${params.project.id}`,
        clientKind: "workshop",
        observedCommitSeq: params.expectedCommitSeq,
        dirty: true,
        suspended: false,
        dirtyPaths: [tuningRel],
        detail: `实时调参面板存在未保存的手感滑块修改 (${tuningRel})`,
      },
    ];
  }

  async getTuningState(project: ProjectState): Promise<GameTuningStateView> {
    const relPath = resolveProjectTuningRelPath(project);
    const fullPath = path.join(project.workspacePath, relPath);
    let doc: GameTuningDocument = { schemaVersion: 1, parameters: [] };
    let existsOnDisk = false;

    if (existsSync(fullPath)) {
      const st = await lstat(fullPath);
      if (st.isSymbolicLink() || st.nlink > 1) {
        throw new Error(`Refusing symlink or hardlinked tuning file: ${relPath}`);
      }
      if (st.size > GAME_TUNING_LIMITS.maxFileBytes) {
        throw new Error(`Tuning file exceeds 256KiB limit: ${relPath}`);
      }
      const rawText = await readFile(fullPath, "utf8");
      doc = sanitizeAndValidateTuningDoc(JSON.parse(rawText));
      existsOnDisk = true;
    }

    const draft = this.#runtimeDrafts.get(project.id);
    const unsavedDraftValues: Record<string, number | boolean> = {};
    if (draft) {
      for (const [k, v] of draft.draftValues.entries()) {
        unsavedDraftValues[k] = v;
      }
    }

    const mergedParams = doc.parameters.map((p) => {
      const override = unsavedDraftValues[p.id];
      if (override === undefined) return p;
      if (p.type === "boolean" && typeof override === "boolean") {
        return { ...p, value: override };
      }
      if (p.type === "number" && typeof override === "number") {
        return { ...p, value: Math.min(p.max, Math.max(p.min, override)) };
      }
      return p;
    });

    return {
      relativePath: relPath,
      existsOnDisk,
      parameters: mergedParams,
      unsavedDraftValues,
      hasDirtyDraft: Object.keys(unsavedDraftValues).length > 0,
    };
  }

  /**
   * 实时拖动滑块热推（不落盘、不消耗模型 Token、严格仅推送至 "main" 预览作用域！）
   */
  async pushLiveDraftUpdate(
    project: ProjectState,
    patchValues: Readonly<Record<string, number | boolean>>,
  ): Promise<{
    readonly state: GameTuningStateView;
    readonly deliveredToWebMain: boolean;
    readonly deliveredToGodotMain: boolean;
  }> {
    const currentView = await this.getTuningState(project);
    const specMap = new Map(currentView.parameters.map((p) => [p.id, p]));
    const draft = this.#ensureDraft(project.id);

    const validatedPatch: Record<string, number | boolean> = {};
    for (const [id, rawVal] of Object.entries(patchValues)) {
      const spec = specMap.get(id);
      if (!spec) continue;
      if (spec.type === "boolean") {
        const b = Boolean(rawVal);
        draft.draftValues.set(id, b);
        draft.movedDuringSave?.set(id, b);
        validatedPatch[id] = b;
      } else if (typeof rawVal === "number" && Number.isFinite(rawVal)) {
        const clamped = Math.min(spec.max, Math.max(spec.min, rawVal));
        draft.draftValues.set(id, clamped);
        draft.movedDuringSave?.set(id, clamped);
        validatedPatch[id] = clamped;
      }
    }

    // 仅向 "main" 作用域推送实时草稿（candidate:* 自动试玩作用域严格隔离，绝不受草稿污染！）
    const [deliveredToWebMain, deliveredToGodotMain] = await Promise.all([
      this.webPreviews.pushLiveTuningToMainScope(project.id, validatedPatch),
      this.godotPreviews.pushLiveTuningToMainScope(project.id, validatedPatch),
    ]);

    return {
      state: await this.getTuningState(project),
      deliveredToWebMain,
      deliveredToGodotMain,
    };
  }

  /** 放弃未落盘滑块草稿并将运行中主预览恢复为磁盘权威值 */
  async discardDraft(project: ProjectState): Promise<GameTuningStateView> {
    this.#runtimeDrafts.delete(project.id);
    const cleanState = await this.getTuningState(project);
    const cleanValues: Record<string, number | boolean> = {};
    for (const p of cleanState.parameters) {
      cleanValues[p.id] = p.value;
    }
    await Promise.all([
      this.webPreviews.pushLiveTuningToMainScope(project.id, cleanValues),
      this.godotPreviews.pushLiveTuningToMainScope(project.id, cleanValues),
    ]);
    return cleanState;
  }

  /**
   * 初始化或保存完整调参文档，或将当前内存草稿一键原子落盘并记入全局单调 projectCommitSeq（workshop_save）
   */
  async saveTuningToDisk(params: {
    readonly project: ProjectState;
    readonly replaceDocument?: GameTuningDocument;
  }): Promise<{ readonly state: GameTuningStateView; readonly projectCommitSeq: number }> {
    if (!isProjectTrustedToRun(params.project)) {
      throw new Error("Untrusted project cannot write tuning configuration to disk.");
    }

    const prev = this.#saveQueues.get(params.project.id) ?? Promise.resolve();
    const next = prev.then(async () => {
      const draft = this.#ensureDraft(params.project.id);
      // 必须在首次异步磁盘 I/O（readFile）让出事件循环前原子冻结待落盘草稿快照，防止读盘期间的新滑块拖动覆写本次落盘基线
      const snapshotDraft = new Map(draft.draftValues);
      draft.movedDuringSave = new Map();

      try {
        const relPath = resolveProjectTuningRelPath(params.project);
        const fullPath = path.join(params.project.workspacePath, relPath);
        let baseDoc: GameTuningDocument;

        if (params.replaceDocument) {
          baseDoc = sanitizeAndValidateTuningDoc(params.replaceDocument);
        } else if (existsSync(fullPath)) {
          baseDoc = sanitizeAndValidateTuningDoc(JSON.parse(await readFile(fullPath, "utf8")));
        } else {
          throw new Error(`No tuning configuration file exists at ${relPath} to save drafts into.`);
        }

        const nextParams = baseDoc.parameters.map((p) => {
          const v = snapshotDraft.get(p.id);
          if (v === undefined) return p;
          if (p.type === "boolean" && typeof v === "boolean") {
            return { ...p, value: v };
          }
          if (p.type === "number" && typeof v === "number") {
            return { ...p, value: Math.min(p.max, Math.max(p.min, v)) };
          }
          return p;
        });

        const finalDoc: GameTuningDocument = {
          schemaVersion: 1,
          parameters: nextParams,
        };
        const serialized = `${JSON.stringify(finalDoc, null, 2)}\n`;
        if (Buffer.byteLength(serialized, "utf8") > GAME_TUNING_LIMITS.maxFileBytes) {
          throw new Error("Serialized tuning configuration exceeds 256KiB limit.");
        }

        await this.coordinator.writeBatchAtomically(params.project.workspacePath, [
          { relativePath: relPath, content: serialized },
        ]);

        // 保留异步写盘期间用户新拖动的滑块值（movedDuringSave），清理已落盘项
        const moved = draft.movedDuringSave ?? new Map<string, number | boolean>();
        draft.draftValues = new Map(moved);

        // 若为 Godot 工程且存在 export_presets.cfg，幂等确保 json 包含在 include_filter 内防导出遗漏
        if (params.project.engineKind !== "web") {
          await ensureGodotExportPresetsIncludeJson(
            params.project.workspacePath,
            this.coordinator,
          );
        }

        const commitSeq = await this.commitUndo.recordDirectWorkspaceSaveRevision({
          projectId: params.project.id,
          workspaceRoot: params.project.workspacePath,
          sourceKind: "workshop_save",
          onlyIfInitialized: true,
          changedPaths: [relPath],
        });

        return {
          state: await this.getTuningState(params.project),
          projectCommitSeq: commitSeq,
        };
      } finally {
        draft.movedDuringSave = null;
      }
    });

    this.#saveQueues.set(
      params.project.id,
      next.catch(() => undefined),
    );
    return next;
  }

  #ensureDraft(projectId: string): ProjectTuningRuntimeDraft {
    let d = this.#runtimeDrafts.get(projectId);
    if (!d) {
      d = { draftValues: new Map(), movedDuringSave: null };
      this.#runtimeDrafts.set(projectId, d);
    }
    return d;
  }
}

async function ensureGodotExportPresetsIncludeJson(
  workspaceRoot: string,
  coordinator: WorkspaceWriteCoordinator,
): Promise<void> {
  const cfgPath = path.join(workspaceRoot, "export_presets.cfg");
  if (!existsSync(cfgPath)) return;
  const raw = await readFile(cfgPath, "utf8").catch(() => "");
  if (!raw || raw.includes("*.json") || raw.includes("data/tuning.json")) return;
  const updated = raw.replace(
    /include_filter="([^"]*)"/gu,
    (_m, inner: string) =>
      `include_filter="${inner.trim() ? `${inner}, data/tuning.json` : "data/tuning.json"}"`,
  );
  if (updated !== raw) {
    await coordinator.writeBatchAtomically(workspaceRoot, [
      { relativePath: "export_presets.cfg", content: updated },
    ]);
  }
}
