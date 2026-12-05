// 双端同源 Canonical 画布服务、GDD/数值表双向工作区绑定与分层源工程无头烘焙中心（CanvasWorkspaceService）
// 严格遵循：
// 1. CanonicalCanvasBoard (.meowa/canvas/boards/<id>.json) 遇未知顶层类型 Fail-Closed 拒绝；
// 2. document 卡片唯一权威源为磁盘 design/*.md，table 卡片唯一权威源为 data/*.table.json（支持单向派生 CSV）；
// 3. 分层源工程 (.meowa/sources/<assetId>/manifest.json + *.png/*.wav) 先在内存中无头编译为 Godot res:// 产物，再单次原子批量落盘；
// 4. 实时维护前端画布/子工坊未保存草稿登记表，供 WorkspaceCheckpointStore 在 Undo 前触发三方协商保护。

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import {
  checkPixelArtPngBytes,
  compileSplitSourceToGodotResFiles,
  fixPixelArtPngBytes,
  type CompiledGodotOutputFile,
  type MeowaSplitSourceManifest,
  type PixelArtCheckExpectations,
  type PixelArtCheckReport,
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
  type ProjectState,
  type UndoDirtyHazard,
} from "../../shared/contracts.js";
import type { ClientDirtySuspendAck } from "../../shared/harness-contracts.js";
import { PROJECT_PATHS } from "../../shared/project-layout.js";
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

  constructor(
    private readonly coordinator: WorkspaceWriteCoordinator,
    private readonly cloudClient: MeowaCloudV2Client,
    private readonly onWorkspaceMutated?: (
      projectId: string,
      changedPaths: readonly string[],
      workspacePath: string,
    ) => Promise<void> | void,
  ) {}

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

    const boards: CanonicalCanvasBoard[] = [];
    for (const file of jsonFiles) {
      try {
        const raw = await readFile(path.join(boardsDir, file), "utf8");
        const parsed = assertValidCanonicalBoard(JSON.parse(raw) as CanonicalCanvasBoard);
        boards.push(parsed);
      } catch {
        // 忽略损坏单文件，避免阻塞其余画布
      }
    }
    if (boards.length > 0) return boards;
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
    return assertValidCanonicalBoard(JSON.parse(raw) as CanonicalCanvasBoard);
  }

  async saveBoard(
    project: ProjectState,
    board: CanonicalCanvasBoard,
    expectedSha256?: string,
  ): Promise<{ readonly board: CanonicalCanvasBoard; readonly sha256: string }> {
    const validated = assertValidCanonicalBoard({
      ...board,
      revision: (board.revision || 0) + 1,
    });
    const safeId = validated.id.replace(/[^a-zA-Z0-9_-]/gu, "") || DEFAULT_BOARD_ID;
    const relPath = `${PROJECT_PATHS.canvasBoardsDir}/${safeId}.json`;
    const serialized = `${JSON.stringify(validated, null, 2)}\n`;
    const res = await this.coordinator.writeBatchAtomically(project.workspacePath, [
      {
        relativePath: relPath,
        content: serialized,
        ...(expectedSha256 ? { expectedSha256 } : {}),
      },
    ]);
    await this.onWorkspaceMutated?.(project.id, res.writtenPaths, project.workspacePath);
    return { board: validated, sha256: res.sha256ByPath[relPath]! };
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

    return {
      assetId: safeId,
      compiledFiles: compiledOutputs.map((o) => o.relativeResPath),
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
   * 从 meowart-server 导入老用户的云端画布工程（GET /api/projects/:id），
   * 1:1 保留全部 13 种网页 Canonical 节点类型并写入 .meowa/canvas/boards/。
   */
  async importCloudProjectToBoard(
    project: ProjectState,
    cloudProjectId: string,
  ): Promise<CanonicalCanvasBoard> {
    const rawDetail = await this.cloudClient.getCloudCanvasProjectDetail(cloudProjectId);
    const dataObj =
      rawDetail.data && typeof rawDetail.data === "object"
        ? (rawDetail.data as Record<string, unknown>)
        : rawDetail;
    const title = String(dataObj.name ?? dataObj.title ?? `Cloud Board ${cloudProjectId}`);
    const rawElements = Array.isArray(dataObj.elements)
      ? dataObj.elements
      : Array.isArray((dataObj.canvas_data as { elements?: unknown })?.elements)
        ? ((dataObj.canvas_data as { elements: unknown[] }).elements)
        : [];

    const normalizedElements: CanonicalCanvasElement[] = [];
    for (let idx = 0; idx < rawElements.length; idx += 1) {
      const item = rawElements[idx];
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const rawType = rec.type;
      if (!isRegisteredCanvasNodeType(rawType)) {
        throw new Error(`Fail-Closed: Cloud project contains unknown node type "${String(rawType)}"`);
      }

      const base = {
        id: String(rec.id ?? `cloud_node_${idx}`),
        title: typeof rec.title === "string" ? rec.title : undefined,
        x: typeof rec.x === "number" ? rec.x : idx * 260,
        y: typeof rec.y === "number" ? rec.y : 80,
        width: typeof rec.width === "number" ? rec.width : 220,
        height: typeof rec.height === "number" ? rec.height : 220,
        ...(typeof rec.zIndex === "number" ? { zIndex: rec.zIndex } : {}),
        ...(typeof rec.parentGroupId === "string" ? { parentGroupId: rec.parentGroupId } : {}),
      };

      if (rawType === "image") {
        const mediaObj = (rec.media as Record<string, unknown> | undefined) ?? {};
        const presObj = (rec.presentation as Record<string, unknown> | undefined) ?? {};
        normalizedElements.push({
          ...base,
          type: "image",
          media: {
            kind: mediaObj.kind === "animated-image" ? "animated-image" : "static-image",
            ...(typeof (mediaObj.cloudAssetId ?? rec.assetId ?? rec.asset_id) === "string"
              ? { cloudAssetId: String(mediaObj.cloudAssetId ?? rec.assetId ?? rec.asset_id) }
              : {}),
            revision: typeof mediaObj.revision === "number" ? mediaObj.revision : 1,
            naturalWidth: typeof mediaObj.naturalWidth === "number" ? mediaObj.naturalWidth : 64,
            naturalHeight:
              typeof mediaObj.naturalHeight === "number" ? mediaObj.naturalHeight : 64,
          },
          presentation: {
            sampling: presObj.sampling === "linear" ? "linear" : "nearest",
          },
        });
      } else if (rawType !== "document" && rawType !== "table" && rawType !== "scene-entry") {
        normalizedElements.push({
          ...base,
          type: rawType,
          payload:
            rec.payload && typeof rec.payload === "object"
              ? (rec.payload as Record<string, unknown>)
              : rec,
        });
      }
    }

    const boardId = `cloud_${cloudProjectId.replace(/[^a-zA-Z0-9_-]/gu, "").slice(0, 24) || "board"}`;
    const board: CanonicalCanvasBoard = {
      format: "meowa-canonical-canvas",
      schemaVersion: 1,
      id: boardId,
      title,
      revision: 1,
      cloudProjectId,
      elements: normalizedElements,
    };
    const saved = await this.saveBoard(project, board);
    return saved.board;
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
        {
          id: "node_scene_entry",
          type: "scene-entry",
          title: project.engineKind === "web" ? "Web Entry (/)" : "Main Scene (res://main.tscn)",
          x: 60,
          y: 360,
          width: 280,
          height: 120,
          sceneEntry: {
            schemaVersion: 1,
            engine: project.engineKind === "web" ? "web" : "godot",
            targetPath: project.engineKind === "web" ? "/" : "res://main.tscn",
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
        {
          id: "node_scene_entry",
          type: "scene-entry",
          title: project.engineKind === "web" ? "Web Entry (/)" : "Main Scene (res://main.tscn)",
          x: 60,
          y: 360,
          width: 280,
          height: 120,
          sceneEntry: {
            schemaVersion: 1,
            engine: project.engineKind === "web" ? "web" : "godot",
            targetPath: project.engineKind === "web" ? "/" : "res://main.tscn",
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
