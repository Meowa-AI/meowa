// 双端同源 Canonical 画布服务、GDD/数值表双向工作区绑定与分层源工程无头烘焙中心（CanvasWorkspaceService）
// 严格遵循：
// 1. CanonicalCanvasBoard (.meowa/canvas/boards/<id>.json) 遇未知顶层类型 Fail-Closed 拒绝；
// 2. document 卡片唯一权威源为磁盘 design/*.md，table 卡片唯一权威源为 data/*.table.json（支持单向派生 CSV）；
// 3. 分层源工程 (.meowa/sources/<assetId>/manifest.json + *.png/*.wav) 先在内存中无头编译为 Godot res:// 产物，再单次原子批量落盘；
// 4. 实时维护前端画布/子工坊未保存草稿登记表，供 WorkspaceCheckpointStore 在 Undo 前触发三方协商保护。

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import {
  checkPixelArtPngBytes,
  compileAudioSourceToGodotResFiles,
  compileSplitSourceToGodotResFiles,
  compositeRgbaLayers,
  decodeBase64Bytes,
  decodePngBytesToRgba,
  encodeRgbaToPngBytes,
  fixPixelArtPngBytes,
  packRgbaFramesIntoSpritesheet,
  type CompiledGodotOutputFile,
  type MeowaSplitSourceManifest,
  type PixelArtCheckExpectations,
  type PixelArtCheckReport,
  type RgbaAnimationFrame,
} from "@meowa/godot-exporters";
import {
  isRegisteredCanvasNodeType,
  type CanonicalCanvasBoard,
  type CanonicalCanvasElement,
  type GameDataTableColumn,
  type GameDataTableDocument,
  type GameDataTableRow,
} from "../../shared/canvas-contract.js";
import {
  isProjectTrustedToRun,
  resolveProjectCloudId,
  type ProjectState,
  type UndoDirtyHazard,
} from "../../shared/contracts.js";
import type { ClientDirtySuspendAck } from "../../shared/harness-contracts.js";
import { PROJECT_PATHS } from "../../shared/project-layout.js";
import { normalizeWebCanvasToCanonical } from "../meowa-cloud/cloud-canvas-normalizer.js";
import type { LocalFirstCloudSyncEngine } from "../meowa-cloud/local-first-sync.js";
import type { MeowaCloudV2Client } from "../meowa-cloud/v2-client.js";
import {
  assertRealPathInsideWorkspace,
  computeSha256Hex,
  type AtomicFileWriteSpec,
  type WorkspaceWriteCoordinator,
} from "../workspace/write-coordinator.js";

const DEFAULT_BOARD_ID = "main";

export interface ActiveDraftRegistration {
  readonly draftId: string;
  readonly kind: "canvas-draft" | "workshop-draft";
  readonly targetPath: string;
  readonly description: string;
}

/** 将结构化数值策划表序列化为 RFC 4180 标准 CSV 文本（供 Godot / Web 运行时单向读取） */
export function serializeGameTableToCsv(doc: GameDataTableDocument): string {
  const escapeCell = (val: string | number | boolean | null | undefined): string => {
    if (val === null || val === undefined) return "";
    const str = String(val);
    if (/[",\r\n]/u.test(str)) {
      return `"${str.replace(/"/gu, '""')}"`;
    }
    return str;
  };
  const header = doc.columns.map((c) => escapeCell(c.name)).join(",");
  const lines = doc.rows.map((row) =>
    doc.columns.map((col) => escapeCell(row.cells[col.id])).join(","),
  );
  return `${[header, ...lines].join("\n")}\n`;
}

/** 将 TSV / CSV 文本解析为结构化列与行（供表格卡片粘贴或导入） */
export function parseDelimitedTextToTable(
  rawText: string,
  title = "Balance Table",
  delimiter: "," | "\t" = ",",
): GameDataTableDocument {
  const lines = rawText
    .replace(/\r\n/gu, "\n")
    .split("\n")
    .filter((l) => l.trim().length > 0);
  if (lines.length === 0) {
    return {
      format: "meowa-game-table",
      schemaVersion: 1,
      revision: 1,
      title,
      columns: [
        { id: "col_id", name: "id", valueType: "text" },
        { id: "col_name", name: "name", valueType: "text" },
        { id: "col_hp", name: "hp", valueType: "number" },
      ],
      rows: [],
    };
  }

  const headerCells = lines[0]!.split(delimiter).map((s) => s.trim());
  const dataMatrix = lines.slice(1).map((line) => line.split(delimiter).map((s) => s.trim()));

  const columns: GameDataTableColumn[] = headerCells.map((colName, idx) => {
    const sampleVals = dataMatrix.map((r) => r[idx] ?? "").filter((v) => v.length > 0);
    const allNum =
      sampleVals.length > 0 && sampleVals.every((v) => !Number.isNaN(Number(v)));
    const allBool =
      sampleVals.length > 0 &&
      sampleVals.every((v) => v === "true" || v === "false");
    return {
      id: `col_${idx}_${colName.toLowerCase().replace(/[^a-z0-9]+/gu, "_") || idx}`,
      name: colName || `Column ${idx + 1}`,
      valueType: allBool ? "boolean" : allNum ? "number" : "text",
    };
  });

  const rows: GameDataTableRow[] = dataMatrix.map((rawRow, rIdx) => {
    const cells: Record<string, string | number | boolean | null> = {};
    columns.forEach((col, cIdx) => {
      const raw = rawRow[cIdx] ?? "";
      if (!raw) {
        cells[col.id] = null;
      } else if (col.valueType === "number") {
        cells[col.id] = Number(raw);
      } else if (col.valueType === "boolean") {
        cells[col.id] = raw === "true";
      } else {
        cells[col.id] = raw;
      }
    });
    return { id: `row_${rIdx + 1}`, cells };
  });

  return {
    format: "meowa-game-table",
    schemaVersion: 1,
    revision: 1,
    title,
    columns,
    rows,
  };
}

/**
 * 判断节点是否为已废弃的默认入口占位卡片（Web Entry 或初始化自动生成的默认 scene-entry），
 * 读取/保存时自动剥离，避免老项目画布继续残留冗余卡片。
 */
function isLegacyStarterSceneEntry(el: CanonicalCanvasElement): boolean {
  return (
    el.type === "scene-entry" &&
    (el.id === "node_scene_entry" || el.sceneEntry.engine === "web")
  );
}

/**
 * 判断非 main 子画布是否持有合法的独立多画布云端归属（Game 1:N Project Canvas）：
 * 必须同时具备 cloudGameId 与独立 cloudProjectId，且严禁与主画布云 ID 碰撞！
 */
export function hasValidIndependentCloudCanvas(
  board: Pick<CanonicalCanvasBoard, "id" | "cloudGameId" | "cloudProjectId">,
  projectMainCloudId?: string,
): boolean {
  const safeId = board.id.replace(/[^a-zA-Z0-9_-]/gu, "") || DEFAULT_BOARD_ID;
  if (safeId === DEFAULT_BOARD_ID) return Boolean(board.cloudProjectId?.trim());
  const gameId = board.cloudGameId?.trim();
  const canvasId = board.cloudProjectId?.trim();
  if (!gameId || !canvasId) return false;
  if (projectMainCloudId && canvasId === projectMainCloudId.trim()) return false;
  return true;
}

/**
 * 清洗并校验画布与云项目的基数隔离契约（支持单项目 Game 1:N 独立云画布，同时守住防伪造/防覆写红线）：
 * 1. 非 `main` 子画布若未隶属合法 `cloudGameId` 或错误复用了主画布的 `cloudProjectId`，强制剥离残留云字段并锁定为 `local-only`，
 *    彻底杜绝子画布保存时误覆写云端主画布的 P0 隐患；
 * 2. 合法通过 Game 多画布体系创建的独立子画布（拥有独立 `cloudProjectId !== mainCloudId` 与 `cloudGameId`）完整保留其云同步绑定；
 * 3. 自动清理历史版本默认种下的 `node_scene_entry` 与 Web `scene-entry` 占位卡片。
 */
export function sanitizeBoardForProjectScope(
  board: CanonicalCanvasBoard,
  projectMainCloudId?: string,
): {
  readonly board: CanonicalCanvasBoard;
  readonly scrubbedLegacyCloudFields: boolean;
  readonly prunedLegacySceneEntries: boolean;
} {
  const safeId = board.id.replace(/[^a-zA-Z0-9_-]/gu, "") || DEFAULT_BOARD_ID;
  const filteredElements = board.elements.filter((el) => !isLegacyStarterSceneEntry(el));
  const prunedLegacySceneEntries = filteredElements.length !== board.elements.length;
  const cleanedBoard: CanonicalCanvasBoard = prunedLegacySceneEntries
    ? { ...board, elements: filteredElements }
    : board;

  if (safeId === DEFAULT_BOARD_ID || hasValidIndependentCloudCanvas(cleanedBoard, projectMainCloudId)) {
    return {
      board: cleanedBoard,
      scrubbedLegacyCloudFields: false,
      prunedLegacySceneEntries,
    };
  }
  const hadCloudFields =
    cleanedBoard.cloudProjectId !== undefined ||
    cleanedBoard.cloudGameId !== undefined ||
    cleanedBoard.cloudRevision !== undefined ||
    (cleanedBoard.cloudSyncState !== undefined && cleanedBoard.cloudSyncState !== "local-only");
  if (!hadCloudFields) {
    return {
      board:
        cleanedBoard.cloudSyncState === "local-only"
          ? cleanedBoard
          : { ...cleanedBoard, cloudSyncState: "local-only" },
      scrubbedLegacyCloudFields: false,
      prunedLegacySceneEntries,
    };
  }
  const {
    cloudProjectId: _droppedId,
    cloudGameId: _droppedGameId,
    cloudRevision: _droppedRev,
    ...rest
  } = cleanedBoard;
  return {
    board: {
      ...rest,
      id: safeId,
      cloudSyncState: "local-only",
    },
    scrubbedLegacyCloudFields: true,
    prunedLegacySceneEntries,
  };
}

/** Fail-Closed 校验整张画布的所有顶层节点类型合法性 */
export function assertValidCanonicalBoard(board: CanonicalCanvasBoard): CanonicalCanvasBoard {
  if (board.format !== "meowa-canonical-canvas" || board.schemaVersion !== 1) {
    throw new Error("Invalid CanonicalCanvasBoard format or schemaVersion.");
  }
  for (const el of board.elements) {
    if (!el || typeof el !== "object" || !isRegisteredCanvasNodeType(el.type)) {
      throw new Error(
        `Fail-Closed: Unregistered top-level canvas node type "${String((el as { type?: unknown })?.type)}".`,
      );
    }
  }
  return board;
}

export class CanvasWorkspaceService {
  /** projectId -> Map<draftId, ActiveDraftRegistration> */
  readonly #activeDrafts = new Map<string, Map<string, ActiveDraftRegistration>>();
  #localFirstSync: LocalFirstCloudSyncEngine | null = null;

  constructor(
    private readonly coordinator: WorkspaceWriteCoordinator,
    private readonly cloudClient: MeowaCloudV2Client,
    private readonly onWorkspaceMutated?: (
      projectId: string,
      changedPaths: readonly string[],
      workspacePath: string,
    ) => Promise<void> | void,
  ) {}

  /** 注入 Local-First 全局 CAS 与 Write-Behind 后台云同步引擎 */
  setLocalFirstSync(sync: LocalFirstCloudSyncEngine): void {
    this.#localFirstSync = sync;
  }

  /** 登记或清除前端正在编辑的未保存草稿状态 */
  setDraftStatus(
    projectId: string,
    draftId: string,
    registration: Omit<ActiveDraftRegistration, "draftId"> | null,
  ): void {
    let projectDrafts = this.#activeDrafts.get(projectId);
    if (!registration) {
      projectDrafts?.delete(draftId);
      return;
    }
    if (!projectDrafts) {
      projectDrafts = new Map();
      this.#activeDrafts.set(projectId, projectDrafts);
    }
    projectDrafts.set(draftId, { draftId, ...registration });
  }

  /** 列出指定项目当前所有未保存的画布或子工坊草稿（供项目删除与关闭前脏状态检查使用） */
  listActiveDrafts(projectId: string): readonly ActiveDraftRegistration[] {
    const drafts = this.#activeDrafts.get(projectId);
    return drafts ? [...drafts.values()] : [];
  }

  /** 供 WorkspaceCheckpointStore 调用的画布与工坊未保存草稿检查探针 */
  async inspectUndoDirtyHazards(
    projectId: string,
    affectedPaths: readonly string[],
  ): Promise<readonly UndoDirtyHazard[]> {
    const drafts = this.#activeDrafts.get(projectId);
    if (!drafts || drafts.size === 0) return [];
    const affectedSet = new Set(affectedPaths.map((p) => p.replace(/\\/gu, "/")));
    const hazards: UndoDirtyHazard[] = [];
    for (const draft of drafts.values()) {
      const normalized = draft.targetPath.replace(/\\/gu, "/");
      if (
        affectedSet.has(normalized) ||
        normalized.startsWith(".meowa/canvas/") ||
        normalized.startsWith(".meowa/sources/")
      ) {
        hazards.push({
          source: draft.kind,
          targetPath: normalized,
          description: draft.description,
        });
      }
    }
    return hazards;
  }

  /** 供 CommitAndUndoCoordinator 阶段 0 收集画布与子工坊未保存草稿的 dirty/suspend ACK */
  async collectCanvasDirtySuspendAck(params: {
    readonly projectId: string;
    readonly expectedCommitSeq: number;
    readonly affectedPaths: readonly string[];
  }): Promise<readonly ClientDirtySuspendAck[]> {
    const hazards = await this.inspectUndoDirtyHazards(params.projectId, params.affectedPaths);
    if (hazards.length === 0) {
      return [
        {
          clientId: `canvas_workbench:${params.projectId}`,
          clientKind: "canvas",
          observedCommitSeq: params.expectedCommitSeq,
          dirty: false,
          suspended: true,
        },
      ];
    }
    return hazards.map((h, idx) => ({
      clientId: `canvas_draft:${params.projectId}:${String(idx)}`,
      clientKind: h.source === "workshop-draft" ? "workshop" : "canvas",
      observedCommitSeq: params.expectedCommitSeq,
      dirty: true,
      suspended: false,
      dirtyPaths: [h.targetPath],
      detail: h.description,
    }));
  }

  /**
   * 列出工作区内全部画布板；
   * - 对未确认信任的外部/导入工程（!isProjectTrustedToRun）：仅在内存中返回默认画布视图，严禁向工作区写盘；
   * - 对已受信任工程且尚无画布文件时：自动初始化默认主画布（附带起步 GDD 与数值表节点）。
   */
  async listOrInitBoards(project: ProjectState): Promise<readonly CanonicalCanvasBoard[]> {
    const boardsDir = path.join(project.workspacePath, PROJECT_PATHS.canvasBoardsDir);
    if (!existsSync(boardsDir)) {
      if (!isProjectTrustedToRun(project)) {
        return [await this.#buildStarterBoardInMemory(project)];
      }
      await mkdir(boardsDir, { recursive: true });
    }
    const entries = await readdir(boardsDir).catch(() => [] as string[]);
    const jsonFiles = entries.filter((f) => f.endsWith(".json")).sort();

    if (jsonFiles.length === 0) {
      if (!isProjectTrustedToRun(project)) {
        return [await this.#buildStarterBoardInMemory(project)];
      }
      const defaultBoard = await this.#initializeStarterBoard(project);
      return [defaultBoard];
    }

    const mainCloudId = resolveProjectCloudId(project);
    const boards: CanonicalCanvasBoard[] = [];
    for (const file of jsonFiles) {
      try {
        const fullFile = path.join(boardsDir, file);
        const raw = await readFile(fullFile, "utf8");
        const parsed = assertValidCanonicalBoard(JSON.parse(raw) as CanonicalCanvasBoard);
        const sanitized = sanitizeBoardForProjectScope(parsed, mainCloudId);
        if (
          (sanitized.scrubbedLegacyCloudFields || sanitized.prunedLegacySceneEntries) &&
          isProjectTrustedToRun(project)
        ) {
          const relPath = `${PROJECT_PATHS.canvasBoardsDir}/${file}`;
          await this.coordinator
            .writeBatchAtomically(project.workspacePath, [
              { relativePath: relPath, content: `${JSON.stringify(sanitized.board, null, 2)}\n` },
            ])
            .catch(() => undefined);
        }
        boards.push(sanitized.board);
      } catch {
        // 忽略损坏单文件，避免阻塞其余画布
      }
    }
    if (boards.length > 0) {
      // 按多画布 sortOrder 排序（未指定时 main 排首位，其余按 ID 稳定排序）
      return boards.sort((a, b) => {
        const orderA = a.sortOrder ?? (a.id === DEFAULT_BOARD_ID ? 0 : 1000);
        const orderB = b.sortOrder ?? (b.id === DEFAULT_BOARD_ID ? 0 : 1000);
        return orderA - orderB || a.id.localeCompare(b.id);
      });
    }
    return isProjectTrustedToRun(project)
      ? [await this.#initializeStarterBoard(project)]
      : [await this.#buildStarterBoardInMemory(project)];
  }

  async getBoard(
    project: ProjectState,
    boardId = DEFAULT_BOARD_ID,
    options?: { readonly readOnly?: boolean },
  ): Promise<CanonicalCanvasBoard> {
    const safeId = boardId.replace(/[^a-zA-Z0-9_-]/gu, "") || DEFAULT_BOARD_ID;
    const relPath = `${PROJECT_PATHS.canvasBoardsDir}/${safeId}.json`;
    const fullPath = path.join(project.workspacePath, relPath);
    if (!existsSync(fullPath)) {
      if (safeId === DEFAULT_BOARD_ID) {
        if (options?.readOnly || !isProjectTrustedToRun(project)) {
          return this.#buildStarterBoardInMemory(project);
        }
        return this.#initializeStarterBoard(project);
      }
      throw new Error(`Canvas board not found: ${safeId}`);
    }
    const raw = await readFile(fullPath, "utf8");
    const parsed = assertValidCanonicalBoard(JSON.parse(raw) as CanonicalCanvasBoard);
    const sanitized = sanitizeBoardForProjectScope(parsed, resolveProjectCloudId(project));
    if (
      (sanitized.scrubbedLegacyCloudFields || sanitized.prunedLegacySceneEntries) &&
      !options?.readOnly &&
      isProjectTrustedToRun(project)
    ) {
      await this.coordinator
        .writeBatchAtomically(project.workspacePath, [
          { relativePath: relPath, content: `${JSON.stringify(sanitized.board, null, 2)}\n` },
        ])
        .catch(() => undefined);
    }
    return sanitized.board;
  }

  async saveBoard(
    project: ProjectState,
    board: CanonicalCanvasBoard,
    expectedSha256?: string,
  ): Promise<{ readonly board: CanonicalCanvasBoard; readonly sha256: string }> {
    const safeId = board.id.replace(/[^a-zA-Z0-9_-]/gu, "") || DEFAULT_BOARD_ID;
    const isMainBoard = safeId === DEFAULT_BOARD_ID;
    const projectCloudId = resolveProjectCloudId(project);
    const sanitizedInput = sanitizeBoardForProjectScope(
      { ...board, id: safeId },
      projectCloudId,
    ).board;

    // 主画布继承项目云绑定；独立多画布子板仅在持有合法 cloudGameId + 独立 cloudProjectId 时启用云同步
    const isIndependentCloudSubBoard =
      !isMainBoard && hasValidIndependentCloudCanvas(sanitizedInput, projectCloudId);
    const effectiveCloudId = isMainBoard
      ? (sanitizedInput.cloudProjectId ?? projectCloudId)
      : isIndependentCloudSubBoard
        ? sanitizedInput.cloudProjectId
        : undefined;
    const effectiveGameId = isMainBoard
      ? (sanitizedInput.cloudGameId ?? project.cloudBinding?.cloudGameId)
      : isIndependentCloudSubBoard
        ? sanitizedInput.cloudGameId
        : undefined;
    const canScheduleCloudSync =
      Boolean(effectiveCloudId) &&
      (isMainBoard ? projectCloudId === effectiveCloudId : isIndependentCloudSubBoard) &&
      (!project.cloudBinding || project.cloudBinding.syncState === "active");

    const validated = assertValidCanonicalBoard({
      ...sanitizedInput,
      id: safeId,
      ...(effectiveCloudId ? { cloudProjectId: effectiveCloudId } : {}),
      ...(effectiveGameId ? { cloudGameId: effectiveGameId } : {}),
      cloudSyncState: !effectiveCloudId
        ? "local-only"
        : sanitizedInput.cloudSyncState === "synced" && expectedSha256 === "__internal_sync__"
          ? "synced"
          : "dirty",
      revision: (sanitizedInput.revision || 0) + 1,
    });
    const relPath = `${PROJECT_PATHS.canvasBoardsDir}/${safeId}.json`;
    const serialized = `${JSON.stringify(validated, null, 2)}\n`;
    const res = await this.coordinator.writeBatchAtomically(project.workspacePath, [
      {
        relativePath: relPath,
        content: serialized,
        ...(expectedSha256 && expectedSha256 !== "__internal_sync__" ? { expectedSha256 } : {}),
      },
    ]);
    await this.onWorkspaceMutated?.(project.id, res.writtenPaths, project.workspacePath);

    // 主画布或合法多画布子板在活跃绑定态下非阻塞触发 Write-Behind 后台静默同步上云
    if (canScheduleCloudSync && expectedSha256 !== "__internal_sync__") {
      this.#localFirstSync?.scheduleWriteBehindBoardSync(project, safeId);
    }
    return { board: validated, sha256: res.sha256ByPath[relPath]! };
  }

  /**
   * 新建画布板：
   * - 若当前工程已绑定云端且处于活跃可写状态，先解析所属 cloudGameId 并调用 POST /api/games/:gameId/canvases 创建独立云画布；
   * - 若处于离线/未登录/只读或远端暂不支持多画布接口，平滑降级为本地子画布（不阻断创作）。
   */
  async createBoard(
    project: ProjectState,
    options?: { readonly title?: string; readonly syncCloud?: boolean },
  ): Promise<CanonicalCanvasBoard> {
    const existing = await this.listOrInitBoards(project);
    const nextOrder = existing.length;
    const title = options?.title?.trim() || `画布 ${String(existing.length + 1)}`;

    let cloudGameId: string | undefined;
    let cloudProjectId: string | undefined;
    let boardId = `board_${Date.now().toString(36)}_${randomUUID().slice(0, 4)}`;

    if (
      options?.syncCloud !== false &&
      this.#localFirstSync &&
      resolveProjectCloudId(project) &&
      (!project.cloudBinding || project.cloudBinding.syncState === "active")
    ) {
      try {
        const created = await this.#localFirstSync.createCloudCanvasForProject(project, title);
        if (created) {
          cloudGameId = created.cloudGameId;
          cloudProjectId = created.cloudProjectId;
          const slug = created.cloudProjectId.replace(/[^a-zA-Z0-9_-]/gu, "").slice(-20);
          if (slug && !existing.some((b) => b.id === `canvas_${slug}`)) {
            boardId = `canvas_${slug}`;
          }
        }
      } catch {
        // 离线或只读协作者自动降级为纯本地画布
      }
    }

    const newBoard: CanonicalCanvasBoard = {
      format: "meowa-canonical-canvas",
      schemaVersion: 1,
      id: boardId,
      title,
      revision: 1,
      sortOrder: nextOrder,
      ...(cloudGameId ? { cloudGameId } : {}),
      ...(cloudProjectId ? { cloudProjectId, cloudRevision: 0, cloudSyncState: "synced" as const } : { cloudSyncState: "local-only" as const }),
      elements: [],
    };
    const saved = await this.saveBoard(
      project,
      newBoard,
      cloudProjectId ? "__internal_sync__" : undefined,
    );
    return saved.board;
  }

  /** 重命名画布板，并在关联云端 Game 时同步调用 PATCH /api/games/:gameId/canvases/:canvasId */
  async renameBoard(
    project: ProjectState,
    boardId: string,
    nextTitle: string,
  ): Promise<CanonicalCanvasBoard> {
    const trimmed = nextTitle.trim().slice(0, 255);
    if (!trimmed) throw new Error("画布名称不能为空");
    const board = await this.getBoard(project, boardId);
    const saved = await this.saveBoard(project, { ...board, title: trimmed }, "__internal_sync__");
    if (this.#localFirstSync && saved.board.cloudProjectId) {
      await this.#localFirstSync
        .renameCloudCanvasForBoard(project, saved.board, trimmed)
        .catch(() => undefined);
    }
    return saved.board;
  }

  /** 按前端拖拽后的顺序持久化多画布 sortOrder，并将云画布顺序同步至 PUT /api/games/:gameId/canvases/order */
  async reorderBoards(
    project: ProjectState,
    orderedBoardIds: readonly string[],
  ): Promise<readonly CanonicalCanvasBoard[]> {
    const existing = await this.listOrInitBoards(project);
    const byId = new Map(existing.map((b) => [b.id, b]));
    const finalOrder: CanonicalCanvasBoard[] = [];
    const seen = new Set<string>();
    for (const id of orderedBoardIds) {
      const hit = byId.get(id);
      if (hit && !seen.has(hit.id)) {
        seen.add(hit.id);
        finalOrder.push(hit);
      }
    }
    for (const b of existing) {
      if (!seen.has(b.id)) finalOrder.push(b);
    }

    const writes: AtomicFileWriteSpec[] = [];
    const updated: CanonicalCanvasBoard[] = [];
    finalOrder.forEach((b, idx) => {
      const next: CanonicalCanvasBoard = { ...b, sortOrder: idx };
      updated.push(next);
      writes.push({
        relativePath: `${PROJECT_PATHS.canvasBoardsDir}/${b.id}.json`,
        content: `${JSON.stringify(next, null, 2)}\n`,
      });
    });
    if (writes.length > 0 && isProjectTrustedToRun(project)) {
      const res = await this.coordinator.writeBatchAtomically(project.workspacePath, writes);
      await this.onWorkspaceMutated?.(project.id, res.writtenPaths, project.workspacePath);
    }
    if (this.#localFirstSync) {
      await this.#localFirstSync.reorderCloudCanvasesForProject(project, updated).catch(() => undefined);
    }
    return updated;
  }

  /** 删除指定画布板（至少保留最后一块画布；若关联云画布则同步删除远端画布） */
  async deleteBoard(
    project: ProjectState,
    boardId: string,
  ): Promise<{ readonly deletedBoardId: string; readonly boards: readonly CanonicalCanvasBoard[] }> {
    const safeId = boardId.replace(/[^a-zA-Z0-9_-]/gu, "") || DEFAULT_BOARD_ID;
    const existing = await this.listOrInitBoards(project);
    if (existing.length <= 1) {
      throw new Error("项目至少需要保留一块画布。");
    }
    const target = existing.find((b) => b.id === safeId);
    if (!target) {
      throw new Error(`Canvas board not found: ${safeId}`);
    }
    if (safeId === DEFAULT_BOARD_ID) {
      throw new Error("主画布不能删除，仅支持删除额外新建的画布。");
    }

    if (this.#localFirstSync && target.cloudProjectId && target.cloudGameId) {
      await this.#localFirstSync.deleteCloudCanvasForBoard(project, target);
    }

    const relPath = `${PROJECT_PATHS.canvasBoardsDir}/${safeId}.json`;
    const { targetFullPath } = await assertRealPathInsideWorkspace(project.workspacePath, relPath);
    await rm(targetFullPath, { force: true });
    await this.onWorkspaceMutated?.(project.id, [relPath], project.workspacePath);
    return {
      deletedBoardId: safeId,
      boards: await this.listOrInitBoards(project),
    };
  }

  /**
   * 直接将用户拖拽或粘贴到画布上的本地图片/音频（Base64）落盘到工作区 assets/ 与本地 CAS，
   * 并即时在指定世界坐标插入 Canonical 画布节点（对齐网页版拖图/粘贴即上画布体验）。
   */
  async importDroppedMediaToBoard(params: {
    readonly project: ProjectState;
    readonly boardId: string;
    readonly filename: string;
    readonly mimeType: string;
    readonly base64Data: string;
    readonly worldX: number;
    readonly worldY: number;
    readonly width?: number;
    readonly height?: number;
    readonly sampling?: "nearest" | "linear";
  }): Promise<{ readonly board: CanonicalCanvasBoard; readonly addedElement: CanonicalCanvasElement }> {
    const cleanMime = params.mimeType.split(";")[0]?.trim().toLowerCase() ?? "image/png";
    const isAudio = cleanMime.startsWith("audio/");
    const isImage = cleanMime.startsWith("image/");
    if (!isImage && !isAudio) {
      throw new Error(`仅支持将图片或音频文件直接拖入画布，当前类型：${cleanMime}`);
    }
    const bytes = Buffer.from(params.base64Data, "base64");
    if (bytes.byteLength === 0 || bytes.byteLength > 32 * 1024 * 1024) {
      throw new Error("拖入文件为空或超过 32MB 限制。");
    }

    const extMap: Record<string, string> = {
      "image/png": ".png",
      "image/webp": ".webp",
      "image/gif": ".gif",
      "image/jpeg": ".jpg",
      "audio/wav": ".wav",
      "audio/ogg": ".ogg",
      "audio/mpeg": ".mp3",
    };
    const ext = extMap[cleanMime] ?? (isAudio ? ".wav" : ".png");
    const stem =
      path
        .basename(params.filename || "asset", path.extname(params.filename || ""))
        .replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5]+/gu, "_")
        .replace(/^_+|_+$/gu, "")
        .slice(0, 40) || "asset";
    const stamp = Date.now().toString(36).slice(-5);
    const relPath = `${isAudio ? "assets/audio" : "assets/sprites"}/${stem}_${stamp}${ext}`;

    // 1. 封存入本地不可变 CAS（0ms 永久直读）
    let localCasSha256: string | undefined;
    if (this.#localFirstSync) {
      const ingested = await this.#localFirstSync.ingestBytesToCas({
        bytes,
        mimeType: cleanMime,
      });
      localCasSha256 = ingested.sha256;
    }

    // 2. 已信任工程同步写入工作区目录，供 Godot / Web / Coding Agent 立即使用
    if (isProjectTrustedToRun(params.project)) {
      await this.coordinator.writeBatchAtomically(params.project.workspacePath, [
        { relativePath: relPath, content: bytes },
      ]);
    }

    const board = await this.getBoard(params.project, params.boardId);
    const elId = `${isAudio ? "aud" : "img"}_${Date.now().toString(36)}_${randomUUID().slice(0, 4)}`;
    let addedElement: CanonicalCanvasElement;
    if (isImage) {
      const natW = Math.max(16, Math.round(params.width ?? 256));
      const natH = Math.max(16, Math.round(params.height ?? 256));
      const maxEdge = 320;
      const scale = Math.min(1, maxEdge / Math.max(natW, natH));
      const dispW = Math.max(120, Math.round(natW * scale));
      const dispH = Math.max(120, Math.round(natH * scale));
      const sampling =
        params.sampling ?? (natW <= 128 && natH <= 128 ? "nearest" : "linear");
      addedElement = {
        id: elId,
        type: "image",
        title: stem,
        x: Math.round(params.worldX / 8) * 8,
        y: Math.round(params.worldY / 8) * 8,
        width: dispW,
        height: dispH,
        ...(localCasSha256 ? { localCasSha256 } : {}),
        media: {
          kind: cleanMime === "image/gif" ? "animated-image" : "static-image",
          revision: 1,
          naturalWidth: natW,
          naturalHeight: natH,
        },
        presentation: { sampling },
        ...(isProjectTrustedToRun(params.project)
          ? { workspaceBinding: { schemaVersion: 1, relativePath: relPath } }
          : {}),
      };
    } else {
      addedElement = {
        id: elId,
        type: "audio",
        title: stem,
        x: Math.round(params.worldX / 8) * 8,
        y: Math.round(params.worldY / 8) * 8,
        width: 240,
        height: 112,
        ...(localCasSha256 ? { localCasSha256 } : {}),
        payload: { mimeType: cleanMime, name: stem },
        ...(isProjectTrustedToRun(params.project)
          ? { workspaceBinding: { schemaVersion: 1, relativePath: relPath } }
          : {}),
      };
    }

    const saved = await this.saveBoard(params.project, {
      ...board,
      elements: [...board.elements, addedElement],
    });
    return { board: saved.board, addedElement };
  }

  /**
   * 仅当用户在立项视图显式点击「基于此策划案启动游戏开发」时调用：
   * 按 workspacePath 幂等去重，将已落盘于 design/kickoff/*.md 的核心立项文档作为 document 卡片挂载到 main 画布。
   */
  async mountKickoffDocsToMainBoard(
    project: ProjectState,
    docs: ReadonlyArray<{
      readonly label: string;
      readonly workspacePath?: string;
    }>,
  ): Promise<CanonicalCanvasBoard> {
    const board = await this.getBoard(project, DEFAULT_BOARD_ID);
    const existingBoundPaths = new Set(
      board.elements
        .filter((e): e is Extract<CanonicalCanvasElement, { type: "document" }> => e.type === "document")
        .map((e) => e.workspaceBinding.relativePath.replace(/\\/gu, "/")),
    );

    const addedNodes: CanonicalCanvasElement[] = [];
    let slotIdx = 0;
    for (const doc of docs) {
      const relPath = doc.workspacePath?.replace(/\\/gu, "/").trim();
      if (!relPath || existingBoundPaths.has(relPath)) continue;
      const fullPath = path.join(project.workspacePath, relPath);
      if (!existsSync(fullPath)) continue;
      const content = await readFile(fullPath, "utf8").catch(() => "");
      if (!content.trim()) continue;
      existingBoundPaths.add(relPath);
      const col = slotIdx % 3;
      const row = Math.floor(slotIdx / 3);
      const safeSlug = relPath.replace(/[^a-zA-Z0-9_-]+/gu, "_").slice(-36);
      addedNodes.push({
        id: `node_kickoff_${safeSlug}`,
        type: "document",
        title: doc.label || path.basename(relPath),
        x: 60 + col * 370,
        y: 520 + row * 290,
        width: 340,
        height: 260,
        document: {
          schemaVersion: 1,
          readonlyPreviewExcerpt: content.slice(0, 240),
          wordCount: content.trim().split(/\s+/u).length,
        },
        workspaceBinding: {
          schemaVersion: 1,
          relativePath: relPath,
          syncedSha256: computeSha256Hex(content),
        },
      });
      slotIdx += 1;
    }

    if (addedNodes.length === 0) return board;
    const saved = await this.saveBoard(project, {
      ...board,
      elements: [...board.elements, ...addedNodes],
    });
    return saved.board;
  }

  /** 供后台云同步引擎在完成上云后直接写回最新 cloudRevision，不重复触发同步队列 */
  async saveBoardFromCloudSync(
    project: ProjectState,
    board: CanonicalCanvasBoard,
  ): Promise<CanonicalCanvasBoard> {
    const res = await this.saveBoard(
      project,
      { ...board, cloudSyncState: "synced" },
      "__internal_sync__",
    );
    return res.board;
  }

  /** 读取双向绑定的 Markdown GDD 文档内容及当前 SHA-256 */
  async readBoundDocument(
    project: ProjectState,
    relativePath: string,
  ): Promise<{ readonly content: string; readonly sha256: string; readonly exists: boolean }> {
    const { targetFullPath } = await assertRealPathInsideWorkspace(
      project.workspacePath,
      relativePath,
    );
    try {
      const content = await readFile(targetFullPath, "utf8");
      return { content, sha256: computeSha256Hex(content), exists: true };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        return { content: "", sha256: computeSha256Hex(""), exists: false };
      }
      throw err;
    }
  }

  /** 乐观锁原子保存 Markdown GDD 文档，并同步刷新主画布对应 document 节点的只读摘要 */
  async writeBoundDocument(params: {
    readonly project: ProjectState;
    readonly relativePath: string;
    readonly content: string;
    readonly expectedSha256?: string;
    readonly boardId?: string;
  }): Promise<{ readonly sha256: string; readonly wordCount: number }> {
    const cleanRel = params.relativePath.replace(/\\/gu, "/").replace(/^\/+/u, "");
    const res = await this.coordinator.writeBatchAtomically(params.project.workspacePath, [
      {
        relativePath: cleanRel,
        content: params.content,
        ...(params.expectedSha256 ? { expectedSha256: params.expectedSha256 } : {}),
      },
    ]);
    const newSha = res.sha256ByPath[cleanRel]!;
    const wordCount = params.content.trim() ? params.content.trim().split(/\s+/u).length : 0;

    // 同步更新画布上绑定了此路径的 document 节点快照（供网页云同步预览，不存双份权威正文）
    const board = await this.getBoard(params.project, params.boardId ?? DEFAULT_BOARD_ID);
    let touched = false;
    const nextElements = board.elements.map((el) => {
      if (el.type === "document" && el.workspaceBinding.relativePath === cleanRel) {
        touched = true;
        return {
          ...el,
          document: {
            schemaVersion: 1 as const,
            readonlyPreviewExcerpt: params.content.slice(0, 280),
            wordCount,
          },
          workspaceBinding: {
            schemaVersion: 1 as const,
            relativePath: cleanRel,
            syncedSha256: newSha,
          },
        };
      }
      return el;
    });
    if (touched) {
      await this.saveBoard(params.project, { ...board, elements: nextElements });
    } else {
      await this.onWorkspaceMutated?.(
        params.project.id,
        res.writtenPaths,
        params.project.workspacePath,
      );
    }

    return { sha256: newSha, wordCount };
  }

  /** 读取双向绑定的数值策划表 data/*.table.json */
  async readBoundTable(
    project: ProjectState,
    relativePath: string,
  ): Promise<{ readonly table: GameDataTableDocument; readonly sha256: string }> {
    const { targetFullPath } = await assertRealPathInsideWorkspace(
      project.workspacePath,
      relativePath,
    );
    try {
      const raw = await readFile(targetFullPath, "utf8");
      const parsed = JSON.parse(raw) as GameDataTableDocument;
      return { table: parsed, sha256: computeSha256Hex(raw) };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        const empty: GameDataTableDocument = {
          format: "meowa-game-table",
          schemaVersion: 1,
          revision: 1,
          title: path.basename(relativePath, ".table.json"),
          columns: [
            { id: "col_id", name: "id", valueType: "text" },
            { id: "col_name", name: "name", valueType: "text" },
            { id: "col_value", name: "value", valueType: "number" },
          ],
          rows: [{ id: "row_1", cells: { col_id: "item_1", col_name: "Starter", col_value: 10 } }],
        };
        return { table: empty, sha256: "" };
      }
      throw err;
    }
  }

  /** 原子保存 data/*.table.json 并在配置了 derivedCsvPath 时同步单向导出 CSV */
  async writeBoundTable(params: {
    readonly project: ProjectState;
    readonly relativePath: string;
    readonly table: GameDataTableDocument;
    readonly derivedCsvPath?: string;
    readonly expectedSha256?: string;
    readonly boardId?: string;
  }): Promise<{ readonly sha256: string; readonly csvWrittenPath?: string }> {
    const cleanRel = params.relativePath.replace(/\\/gu, "/").replace(/^\/+/u, "");
    const nextDoc: GameDataTableDocument = {
      ...params.table,
      format: "meowa-game-table",
      schemaVersion: 1,
      revision: (params.table.revision || 0) + 1,
    };
    const serialized = `${JSON.stringify(nextDoc, null, 2)}\n`;
    const writes: AtomicFileWriteSpec[] = [
      {
        relativePath: cleanRel,
        content: serialized,
        ...(params.expectedSha256 ? { expectedSha256: params.expectedSha256 } : {}),
      },
    ];

    let cleanCsv: string | undefined;
    if (params.derivedCsvPath?.trim()) {
      cleanCsv = params.derivedCsvPath.trim().replace(/\\/gu, "/").replace(/^\/+/u, "");
      writes.push({
        relativePath: cleanCsv,
        content: serializeGameTableToCsv(nextDoc),
      });
      // 同步写入 Godot 4.6 importer="keep" 伴生文件，防止数值平衡 CSV 被误当多语言翻译表导入报错
      writes.push({
        relativePath: `${cleanCsv}.import`,
        content: buildGodotKeepImportFileContent(),
      });
    }

    const res = await this.coordinator.writeBatchAtomically(params.project.workspacePath, writes);
    const newSha = res.sha256ByPath[cleanRel]!;

    const board = await this.getBoard(params.project, params.boardId ?? DEFAULT_BOARD_ID);
    let touched = false;
    const nextElements = board.elements.map((el) => {
      if (el.type === "table" && el.workspaceBinding.relativePath === cleanRel) {
        touched = true;
        return {
          ...el,
          table: {
            schemaVersion: 1 as const,
            columnCount: nextDoc.columns.length,
            rowCount: nextDoc.rows.length,
            ...(cleanCsv ?? el.table.derivedCsvPath
              ? { derivedCsvPath: cleanCsv ?? el.table.derivedCsvPath }
              : {}),
          },
          workspaceBinding: {
            schemaVersion: 1 as const,
            relativePath: cleanRel,
            syncedSha256: newSha,
          },
        };
      }
      return el;
    });

    if (touched) {
      await this.saveBoard(params.project, { ...board, elements: nextElements });
    } else {
      await this.onWorkspaceMutated?.(
        params.project.id,
        res.writtenPaths,
        params.project.workspacePath,
      );
    }

    return {
      sha256: newSha,
      ...(cleanCsv ? { csvWrittenPath: cleanCsv } : {}),
    };
  }

  /**
   * 读取分层二进制源工程（.meowa/sources/<assetId>/manifest.json + 同目录无损 PNG/WAV）
   */
  async readSplitSource(
    project: ProjectState,
    assetId: string,
  ): Promise<{
    readonly manifest: MeowaSplitSourceManifest;
    readonly companionFilesBase64: Record<string, string>;
  } | null> {
    const safeId = assetId.replace(/[^a-zA-Z0-9_-]/gu, "");
    if (!safeId) return null;
    const sourceDirRel = `${PROJECT_PATHS.sourcesDir}/${safeId}`;
    const { targetFullPath: sourceDir } = await assertRealPathInsideWorkspace(
      project.workspacePath,
      sourceDirRel,
    );
    const manifestPath = path.join(sourceDir, "manifest.json");
    if (!existsSync(manifestPath)) return null;

    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as MeowaSplitSourceManifest;
    const entries = await readdir(sourceDir);
    const companionFilesBase64: Record<string, string> = {};
    for (const entry of entries) {
      if (entry === "manifest.json") continue;
      const bytes = await readFile(path.join(sourceDir, entry));
      companionFilesBase64[entry] = bytes.toString("base64");
    }
    return { manifest, companionFilesBase64 };
  }

  /**
   * 仅将分层二进制源工程（.meowa/sources/<assetId>/manifest.json + 分层无损 PNG/WAV）
   * 原子写入工作区，不生成或修改任何 Godot 运行时烘焙文件（assets/*、*.tscn、*.tres）。
   * 若 Local-First CAS 引擎已激活，会顺带在内存合成预览图像/音频入 CAS 以即时刷新画布节点预览。
   */
  async saveSplitSource(params: {
    readonly project: ProjectState;
    readonly assetId: string;
    readonly manifest: MeowaSplitSourceManifest;
    readonly companionFilesBase64?: Readonly<Record<string, string>>;
  }): Promise<{
    readonly assetId: string;
    readonly sourceDir: string;
    readonly savedFiles: readonly string[];
    readonly primaryCasSha256?: string;
  }> {
    const safeId =
      params.assetId.replace(/[^a-zA-Z0-9_-]/gu, "") || `asset_${randomUUID().slice(0, 8)}`;
    const sourceDirRel = `${PROJECT_PATHS.sourcesDir}/${safeId}`;

    // 合并历史未变动的分层文件与本次新传入的分层文件
    const companionBytes: Record<string, Uint8Array> = {};
    const existing = await this.readSplitSource(params.project, safeId);
    if (existing) {
      for (const [name, b64] of Object.entries(existing.companionFilesBase64)) {
        companionBytes[name] = Buffer.from(b64, "base64");
      }
    }
    for (const [name, b64] of Object.entries(params.companionFilesBase64 ?? {})) {
      const cleanName = path.basename(name);
      companionBytes[cleanName] = Buffer.from(b64, "base64");
    }

    // 仅组装 .meowa/sources/<assetId>/ 下的源工程文件，严禁触碰 Godot 输出目录
    const atomicBatch: AtomicFileWriteSpec[] = [
      {
        relativePath: `${sourceDirRel}/manifest.json`,
        content: `${JSON.stringify(params.manifest, null, 2)}\n`,
      },
      ...Object.entries(companionBytes).map(([fileName, content]) => ({
        relativePath: `${sourceDirRel}/${fileName}`,
        content,
      })),
    ];

    const writeResult = await this.coordinator.writeBatchAtomically(
      params.project.workspacePath,
      atomicBatch,
    );
    await this.onWorkspaceMutated?.(
      params.project.id,
      writeResult.writtenPaths,
      params.project.workspacePath,
    );

    // 在内存合成画布卡片预览二进制并写入全局 Local-First CAS（不落盘到 Godot 资源目录）
    let primaryCasSha256: string | undefined;
    if (this.#localFirstSync) {
      const previewMedia = await this.#buildSplitSourcePreviewBytes(
        safeId,
        params.manifest,
        companionBytes,
      ).catch(() => null);
      if (previewMedia) {
        const ingested = await this.#localFirstSync
          .ingestBytesToCas(previewMedia)
          .catch(() => null);
        if (ingested) primaryCasSha256 = ingested.sha256;
      }
    }

    return {
      assetId: safeId,
      sourceDir: sourceDirRel,
      savedFiles: writeResult.writtenPaths,
      ...(primaryCasSha256 ? { primaryCasSha256 } : {}),
    };
  }

  /**
   * 仅在内存中将分层源工程合成为画布卡片 0ms 预览所需的 PNG / WAV 字节（不生成任何 Godot 资源文件）
   */
  async #buildSplitSourcePreviewBytes(
    assetId: string,
    manifest: MeowaSplitSourceManifest,
    companionBytes: Readonly<Record<string, Uint8Array>>,
  ): Promise<{ readonly bytes: Uint8Array; readonly mimeType: string } | null> {
    if (manifest.format === "pixel-forge-split") {
      const compositedFrames: RgbaAnimationFrame[] = [];
      for (const frame of manifest.frames) {
        const resolvedLayers: Array<{ opacity: number; rgba: Uint8Array }> = [];
        for (const layer of frame.layers) {
          if (!layer.visible || layer.opacity <= 0) continue;
          if (layer.pngFile && companionBytes[layer.pngFile]) {
            const decoded = await decodePngBytesToRgba(companionBytes[layer.pngFile]!);
            resolvedLayers.push({ opacity: layer.opacity, rgba: decoded.rgba });
          } else if (layer.rgbaBase64) {
            resolvedLayers.push({
              opacity: layer.opacity,
              rgba: decodeBase64Bytes(layer.rgbaBase64),
            });
          }
        }
        compositedFrames.push({
          width: manifest.width,
          height: manifest.height,
          durationMs: frame.durationMs,
          rgba: compositeRgbaLayers(resolvedLayers, manifest.width, manifest.height),
        });
      }
      if (compositedFrames.length === 0) return null;
      if (compositedFrames.length === 1) {
        const pngBytes = await encodeRgbaToPngBytes(
          compositedFrames[0]!.rgba,
          manifest.width,
          manifest.height,
        );
        return { bytes: pngBytes, mimeType: "image/png" };
      }
      const packed = packRgbaFramesIntoSpritesheet(compositedFrames);
      const sheetPng = await encodeRgbaToPngBytes(
        packed.rgba,
        packed.layout.width,
        packed.layout.height,
      );
      return { bytes: sheetPng, mimeType: "image/png" };
    }

    if (manifest.format === "audio-split") {
      const rawOverride = manifest.audioFile ? companionBytes[manifest.audioFile] : undefined;
      const outputs = compileAudioSourceToGodotResFiles(assetId, manifest.audioDoc, rawOverride);
      const wavOut = outputs.find(
        (o) => o.content instanceof Uint8Array && o.relativeResPath.endsWith(".wav"),
      );
      if (wavOut && wavOut.content instanceof Uint8Array) {
        return { bytes: wavOut.content, mimeType: "audio/wav" };
      }
    }

    return null;
  }

  /**
   * 先在内存执行 @meowa/godot-exporters 无头烘焙校验，通过后再单次原子提交：
   * 1) .meowa/sources/<assetId>/manifest.json + 分层二进制文件；
   * 2) 全部目标 Godot res:// 精灵表/SpriteFrames/WAV/场景文件。
   * 彻底杜绝半成品写入破坏运行中的游戏预览！
   */
  async saveSplitSourceAndCompile(params: {
    readonly project: ProjectState;
    readonly assetId: string;
    readonly manifest: MeowaSplitSourceManifest;
    readonly companionFilesBase64?: Readonly<Record<string, string>>;
  }): Promise<{
    readonly assetId: string;
    readonly compiledFiles: readonly string[];
    readonly primaryCasSha256?: string;
  }> {
    const safeId =
      params.assetId.replace(/[^a-zA-Z0-9_-]/gu, "") || `asset_${randomUUID().slice(0, 8)}`;
    const sourceDirRel = `${PROJECT_PATHS.sourcesDir}/${safeId}`;

    // 合并历史未变动的分层文件与本次新传入的分层文件
    const companionBytes: Record<string, Uint8Array> = {};
    const existing = await this.readSplitSource(params.project, safeId);
    if (existing) {
      for (const [name, b64] of Object.entries(existing.companionFilesBase64)) {
        companionBytes[name] = Buffer.from(b64, "base64");
      }
    }
    for (const [name, b64] of Object.entries(params.companionFilesBase64 ?? {})) {
      const cleanName = path.basename(name);
      companionBytes[cleanName] = Buffer.from(b64, "base64");
    }

    // 合规与运行安全红线：Spine 第三方专用节点仅允许在已检测到 addons/godot-spine 插件的工程中输出
    if (
      params.manifest.format === "spine-split" &&
      params.manifest.targetRuntime === "godot-spine-extension"
    ) {
      const spineAddonDir = path.join(params.project.workspacePath, "addons", "godot-spine");
      if (!existsSync(spineAddonDir)) {
        throw new Error(
          "当前工程未安装 addons/godot-spine 第三方插件，已禁止输出 SpineSprite 专有节点；请改用原版 Godot 4.6 兼容的 SpriteFrames 导出模式。",
        );
      }
    }

    // 阶段 1：先在内存完成完整无头烘焙与格式校验
    const compiledOutputs: readonly CompiledGodotOutputFile[] =
      await compileSplitSourceToGodotResFiles(safeId, params.manifest, companionBytes);

    // 阶段 2：组装源工程分层文件 + 运行时烘焙产物，一次性原子写入
    const atomicBatch: AtomicFileWriteSpec[] = [
      {
        relativePath: `${sourceDirRel}/manifest.json`,
        content: `${JSON.stringify(params.manifest, null, 2)}\n`,
      },
      ...Object.entries(companionBytes).map(([fileName, content]) => ({
        relativePath: `${sourceDirRel}/${fileName}`,
        content,
      })),
      ...compiledOutputs.map((out) => ({
        relativePath: out.relativeResPath.replace(/^res:\/\//iu, "").replace(/^\/+/u, ""),
        content: out.content,
      })),
    ];

    const writeResult = await this.coordinator.writeBatchAtomically(
      params.project.workspacePath,
      atomicBatch,
    );
    await this.onWorkspaceMutated?.(
      params.project.id,
      writeResult.writtenPaths,
      params.project.workspacePath,
    );

    // 将主二进制编译产物同步封存入全局 Local-First CAS，确保画布卡片 0ms 直读并可后台秒传回云端
    let primaryCasSha256: string | undefined;
    if (this.#localFirstSync) {
      const primaryOut = compiledOutputs.find(
        (o) =>
          o.content instanceof Uint8Array &&
          (o.relativeResPath.endsWith(".png") || o.relativeResPath.endsWith(".wav")),
      );
      if (primaryOut && primaryOut.content instanceof Uint8Array) {
        const mime = primaryOut.relativeResPath.endsWith(".wav") ? "audio/wav" : "image/png";
        const ingested = await this.#localFirstSync
          .ingestBytesToCas({ bytes: primaryOut.content, mimeType: mime })
          .catch(() => null);
        if (ingested) primaryCasSha256 = ingested.sha256;
      }
    }

    return {
      assetId: safeId,
      compiledFiles: compiledOutputs.map((o) => o.relativeResPath),
      ...(primaryCasSha256 ? { primaryCasSha256 } : {}),
    };
  }

  /** 对工程内任意 PNG 贴图执行像素画网格质检或自动修复 */
  async checkOrFixWorkspacePixelArt(params: {
    readonly project: ProjectState;
    readonly relativePath: string;
    readonly applyFix?: boolean;
    readonly expectations?: PixelArtCheckExpectations;
  }): Promise<{
    readonly report: PixelArtCheckReport;
    readonly fixedRelativePath?: string;
  }> {
    const cleanRel = params.relativePath.replace(/\\/gu, "/").replace(/^\/+/u, "");
    const { targetFullPath } = await assertRealPathInsideWorkspace(
      params.project.workspacePath,
      cleanRel,
    );
    const pngBytes = await readFile(targetFullPath);

    if (!params.applyFix) {
      const report = await checkPixelArtPngBytes(pngBytes, params.expectations ?? {});
      return { report };
    }

    const fixed = await fixPixelArtPngBytes(pngBytes);
    await this.coordinator.writeBatchAtomically(params.project.workspacePath, [
      { relativePath: cleanRel, content: fixed.pngBytes },
    ]);
    await this.onWorkspaceMutated?.(params.project.id, [cleanRel], params.project.workspacePath);
    const report = await checkPixelArtPngBytes(fixed.pngBytes, params.expectations ?? {});
    return { report, fixedRelativePath: cleanRel };
  }

  /**
   * 从 meowart-server 导入老用户的云端画布工程（GET /api/projects/:id + /canvas），
   * 1:1 无损保留全部 16 种网页 Canonical 节点类型并触发后台批量媒体预热入本地 CAS。
   */
  async importCloudProjectToBoard(
    project: ProjectState,
    cloudProjectId: string,
  ): Promise<CanonicalCanvasBoard> {
    if (this.#localFirstSync) {
      const snap = await this.#localFirstSync.fetchOrLoadNormalizedCloudBoard(cloudProjectId, {
        forceRemote: true,
        warmAllMedia: true,
      });
      const saved = await this.saveBoardFromCloudSync(project, snap.board);
      return saved;
    }

    const detail = await this.cloudClient.getCloudCanvasProjectDetail(cloudProjectId);
    const normalized = normalizeWebCanvasToCanonical({
      cloudProjectId,
      title: detail.title,
      cloudRevision: detail.revision,
      rawElements: detail.canvasElements,
      rawDesktopElements: detail.desktopElements,
    });
    const saved = await this.saveBoardFromCloudSync(project, normalized.board);
    return saved;
  }

  /**
   * 当用户在客户端双击来自网页版的云端节点打开像素/逐帧/音频子工坊时，按需将本地 CAS 或云端原始媒体水合进 `.meowa/sources/<elementId>/`
   */
  async hydrateSplitSourceFromCloudNode(
    project: ProjectState,
    boardId: string,
    elementId: string,
  ): Promise<{ readonly hydrated: boolean; readonly localCasSha256?: string }> {
    const existing = await this.readSplitSource(project, elementId);
    if (existing) {
      return { hydrated: true };
    }
    if (!this.#localFirstSync) {
      return { hydrated: false };
    }

    const board = await this.getBoard(project, boardId);
    const targetNode = board.elements.find((e) => e.id === elementId);
    if (!targetNode) return { hydrated: false };

    const mediaKey =
      targetNode.localCasSha256 ??
      targetNode.cloudMediaUrl ??
      (targetNode.type === "image" ? targetNode.media.cloudAssetId : undefined);
    if (!mediaKey) return { hydrated: false };

    const resolved = await this.#localFirstSync.resolveOrFetchCloudMedia(mediaKey);
    const safeId = elementId.replace(/[^a-zA-Z0-9_-]/gu, "") || "cloud_asset";
    const sourceDirRel = `${PROJECT_PATHS.sourcesDir}/${safeId}`;

    if (targetNode.type === "image" && resolved.mimeType === "image/png") {
      const decoded = await decodePngBytesToRgba(resolved.bytes);
      const grid = targetNode.media.frameGrid;
      if (grid && grid.frameCount > 1 && (grid.columns > 1 || grid.rows > 1)) {
        // 自动将精灵帧表切分为多帧分层源，打开逐帧/特效工坊即可直接逐帧编辑！
        const frameW = Math.max(1, Math.floor(decoded.width / grid.columns));
        const frameH = Math.max(1, Math.floor(decoded.height / grid.rows));
        const { encodeRgbaToPngBytes } = await import("@meowa/godot-exporters");
        const writes: AtomicFileWriteSpec[] = [];
        const framesMeta = [];
        const total = Math.min(grid.frameCount, grid.rows * grid.columns, 64);

        for (let f = 0; f < total; f += 1) {
          const col = f % grid.columns;
          const row = Math.floor(f / grid.columns);
          const subRgba = new Uint8Array(frameW * frameH * 4);
          for (let y = 0; y < frameH; y += 1) {
            const srcRowStart = ((row * frameH + y) * decoded.width + col * frameW) * 4;
            const dstRowStart = y * frameW * 4;
            subRgba.set(
              decoded.rgba.subarray(srcRowStart, srcRowStart + frameW * 4),
              dstRowStart,
            );
          }
          const framePng = await encodeRgbaToPngBytes(subRgba, frameW, frameH);
          const fileName = `frame${f}_layer0.png`;
          writes.push({ relativePath: `${sourceDirRel}/${fileName}`, content: framePng });
          framesMeta.push({
            durationMs: Math.round(1000 / Math.max(1, grid.fps ?? 10)),
            layers: [
              { id: "layer_0", name: "Cloud Layer", visible: true, opacity: 1, pngFile: fileName },
            ],
          });
        }

        const manifest: MeowaSplitSourceManifest = {
          format: "pixel-forge-split",
          schemaVersion: 1,
          width: frameW,
          height: frameH,
          frames: framesMeta,
          godotOptions: {
            fps: grid.fps ?? 10,
            sampling: targetNode.presentation.sampling,
          },
        };
        writes.unshift({
          relativePath: `${sourceDirRel}/manifest.json`,
          content: `${JSON.stringify(manifest, null, 2)}\n`,
        });
        await this.coordinator.writeBatchAtomically(project.workspacePath, writes);
        return { hydrated: true, localCasSha256: resolved.sha256 };
      }

      const manifest: MeowaSplitSourceManifest = {
        format: "pixel-forge-split",
        schemaVersion: 1,
        width: decoded.width,
        height: decoded.height,
        frames: [
          {
            durationMs: 100,
            layers: [
              {
                id: "layer_0",
                name: "Base Layer",
                visible: true,
                opacity: 1,
                pngFile: "frame0_layer0.png",
              },
            ],
          },
        ],
        godotOptions: {
          sampling: targetNode.presentation.sampling,
        },
      };
      await this.coordinator.writeBatchAtomically(project.workspacePath, [
        {
          relativePath: `${sourceDirRel}/manifest.json`,
          content: `${JSON.stringify(manifest, null, 2)}\n`,
        },
        {
          relativePath: `${sourceDirRel}/frame0_layer0.png`,
          content: resolved.bytes,
        },
      ]);
      return { hydrated: true, localCasSha256: resolved.sha256 };
    }

    if (targetNode.type === "audio") {
      const ext =
        resolved.mimeType === "audio/ogg"
          ? "ogg"
          : resolved.mimeType === "audio/mpeg"
            ? "mp3"
            : "wav";
      const audioFile = `cloud_source.${ext}`;
      const manifest: MeowaSplitSourceManifest = {
        format: "audio-split",
        schemaVersion: 1,
        audioFile,
        audioDoc: {
          format: "meowa-audio",
          version: 1,
          kind: "sfx",
          sourceMode: "synth",
          synth: { preset: "coin", durationMs: 320 },
        },
      };
      await this.coordinator.writeBatchAtomically(project.workspacePath, [
        {
          relativePath: `${sourceDirRel}/manifest.json`,
          content: `${JSON.stringify(manifest, null, 2)}\n`,
        },
        {
          relativePath: `${sourceDirRel}/${audioFile}`,
          content: resolved.bytes,
        },
      ]);
      return { hydrated: true, localCasSha256: resolved.sha256 };
    }

    return { hydrated: false, localCasSha256: resolved.sha256 };
  }

  async #initializeStarterBoard(project: ProjectState): Promise<CanonicalCanvasBoard> {
    const gddRel = `${PROJECT_PATHS.designDir}/gdd.md`;
    const tableRel = `${PROJECT_PATHS.dataDir}/balance.table.json`;
    const gddFull = path.join(project.workspacePath, gddRel);
    const tableFull = path.join(project.workspacePath, tableRel);

    const starterBatch: AtomicFileWriteSpec[] = [];
    let gddText = `# ${project.name} — Game Design Document\n\n## Core Loop\n- Move, dodge, collect upgrades, and defeat boss waves.\n\n## Controls\n- WASD / Arrow Keys: Move\n- Space: Primary Skill\n`;
    if (existsSync(gddFull)) {
      gddText = await readFile(gddFull, "utf8");
    } else {
      starterBatch.push({ relativePath: gddRel, content: gddText });
    }

    let tableDoc: GameDataTableDocument = {
      format: "meowa-game-table",
      schemaVersion: 1,
      revision: 1,
      title: "Unit Balance",
      columns: [
        { id: "col_id", name: "id", valueType: "text" },
        { id: "col_name", name: "name", valueType: "text" },
        { id: "col_hp", name: "hp", valueType: "number" },
        { id: "col_speed", name: "speed", valueType: "number" },
        { id: "col_elite", name: "elite", valueType: "boolean" },
      ],
      rows: [
        {
          id: "r1",
          cells: { col_id: "hero", col_name: "Knight", col_hp: 100, col_speed: 220, col_elite: false },
        },
        {
          id: "r2",
          cells: { col_id: "slime", col_name: "Pixel Slime", col_hp: 30, col_speed: 95, col_elite: false },
        },
        {
          id: "r3",
          cells: { col_id: "boss", col_name: "Iron Golem", col_hp: 450, col_speed: 65, col_elite: true },
        },
      ],
    };
    let tableText = `${JSON.stringify(tableDoc, null, 2)}\n`;
    if (existsSync(tableFull)) {
      tableText = await readFile(tableFull, "utf8");
      try {
        tableDoc = JSON.parse(tableText) as GameDataTableDocument;
      } catch {
        // 保留默认结构计数
      }
    } else {
      starterBatch.push({ relativePath: tableRel, content: tableText });
    }

    const initialBoard: CanonicalCanvasBoard = {
      format: "meowa-canonical-canvas",
      schemaVersion: 1,
      id: DEFAULT_BOARD_ID,
      title: `${project.name} Main Canvas`,
      revision: 1,
      elements: [
        {
          id: "node_gdd_main",
          type: "document",
          title: "Game Design Document",
          x: 60,
          y: 60,
          width: 340,
          height: 260,
          document: {
            schemaVersion: 1,
            readonlyPreviewExcerpt: gddText.slice(0, 240),
            wordCount: gddText.trim().split(/\s+/u).length,
          },
          workspaceBinding: {
            schemaVersion: 1,
            relativePath: gddRel,
            syncedSha256: computeSha256Hex(gddText),
          },
        },
        {
          id: "node_table_balance",
          type: "table",
          title: tableDoc.title,
          x: 440,
          y: 60,
          width: 400,
          height: 260,
          table: {
            schemaVersion: 1,
            columnCount: tableDoc.columns.length,
            rowCount: tableDoc.rows.length,
            derivedCsvPath: "data/balance.csv",
          },
          workspaceBinding: {
            schemaVersion: 1,
            relativePath: tableRel,
            syncedSha256: computeSha256Hex(tableText),
          },
        },
      ],
    };

    starterBatch.push({
      relativePath: `${PROJECT_PATHS.canvasBoardsDir}/${DEFAULT_BOARD_ID}.json`,
      content: `${JSON.stringify(initialBoard, null, 2)}\n`,
    });

    await this.coordinator.writeBatchAtomically(project.workspacePath, starterBatch);
    return initialBoard;
  }

  /** 纯内存构造默认画布预览结构（用于 Plan 只读模式及未信任工程，严格保证零磁盘写入） */
  async #buildStarterBoardInMemory(project: ProjectState): Promise<CanonicalCanvasBoard> {
    const gddRel = "design/gdd.md";
    const tableRel = "data/balance.table.json";
    const gddFull = path.join(project.workspacePath, gddRel);
    const tableFull = path.join(project.workspacePath, tableRel);

    const gddText = existsSync(gddFull)
      ? await readFile(gddFull, "utf8").catch(() => `# ${project.name}\n`)
      : `# ${project.name} — Game Design Document\n`;

    let colCount = 5;
    let rowCount = 3;
    let tableSha = "";
    if (existsSync(tableFull)) {
      const rawTable = await readFile(tableFull, "utf8").catch(() => "");
      tableSha = rawTable ? computeSha256Hex(rawTable) : "";
      try {
        const parsed = JSON.parse(rawTable) as GameDataTableDocument;
        colCount = parsed.columns?.length ?? colCount;
        rowCount = parsed.rows?.length ?? rowCount;
      } catch {
        // 保留默认计数
      }
    }

    return {
      format: "meowa-canonical-canvas",
      schemaVersion: 1,
      id: DEFAULT_BOARD_ID,
      title: `${project.name} Main Canvas`,
      revision: 1,
      elements: [
        {
          id: "node_gdd_main",
          type: "document",
          title: "Game Design Document",
          x: 60,
          y: 60,
          width: 340,
          height: 260,
          document: {
            schemaVersion: 1,
            readonlyPreviewExcerpt: gddText.slice(0, 240),
            wordCount: gddText.trim().split(/\s+/u).length,
          },
          workspaceBinding: {
            schemaVersion: 1,
            relativePath: gddRel,
            syncedSha256: computeSha256Hex(gddText),
          },
        },
        {
          id: "node_table_balance",
          type: "table",
          title: "Unit Balance",
          x: 440,
          y: 60,
          width: 400,
          height: 260,
          table: {
            schemaVersion: 1,
            columnCount: colCount,
            rowCount,
            derivedCsvPath: "data/balance.csv",
          },
          workspaceBinding: {
            schemaVersion: 1,
            relativePath: tableRel,
            syncedSha256: tableSha,
          },
        },
      ],
    };
  }
}

/** 生成 Godot 4.6 原样保留（importer="keep"）的 .import 伴生文本，阻止引擎把数值 CSV 当成多语言翻译文件编译 */
export function buildGodotKeepImportFileContent(): string {
  return '[remap]\n\nimporter="keep"\n';
}
