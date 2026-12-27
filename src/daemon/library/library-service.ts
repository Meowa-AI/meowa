// 个人素材库核心业务编排服务（收藏入库、跨项目复制投放、同名防覆盖、版本更新检测与脏状态协商）
import { existsSync } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import {
  buildGodotSpriteFramesTresText,
  computeSpritesheetLayout,
  decodePngBytesToRgba,
  encodeRgbaToPngBytes,
  GODOT_SPRITE_EXPORT_MAX_FRAMES,
  packRgbaFramesIntoSpritesheet,
  sanitizeGodotSpriteFileStem,
  type RgbaAnimationFrame,
} from "@meowa/godot-exporters";
import type {
  CanonicalCanvasElement,
  CanvasImageNode,
  CanvasSamplingMode,
} from "../../shared/canvas-contract.js";
import type { AssetLinkRecord } from "../../shared/cloud-v2-contract.js";
import type { ProjectState, UndoDirtyHazard } from "../../shared/contracts.js";
import {
  type ApplyProjectLibraryUpdateRequest,
  type ApplyProjectLibraryUpdateResponse,
  type IngestFromCanvasElementRequest,
  type IngestFromCloudItemRequest,
  type IngestFromWorkspaceRequest,
  type IngestUploadedFilesRequest,
  type LibraryFileRole,
  type LibraryItem,
  type LibraryItemMeta,
  type LibrarySamplingMode,
  type MaterializeLibraryItemRequest,
  type MaterializeLibraryItemResponse,
  type P1LibraryItemKind,
  type ProjectLibraryUpdateCandidate,
} from "../../shared/library-contract.js";
import {
  isSnapshotExcludedPath,
  PROJECT_PATHS,
  toPosixRelativePath,
} from "../../shared/project-layout.js";
import type { CanvasWorkspaceService } from "../canvas/canvas-service.js";
import type { ImmutableCasStore } from "../infra/safe-fs.js";
import type { LocalFirstCloudSyncEngine } from "../meowa-cloud/local-first-sync.js";
import type { DirtyStateInspector } from "../workspace/checkpoints.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import {
  assertRealPathInsideWorkspace,
  computeSha256Hex,
  type AtomicFileWriteSpec,
  type WorkspaceWriteCoordinator,
} from "../workspace/write-coordinator.js";
import {
  getSafeExtensionForMime,
  inspectAndValidateP1MediaBytes,
  LibraryNotFoundError,
  LibraryValidationError,
  type PersonalLibraryStore,
} from "./library-store.js";

/** 向未信任外部项目写盘投放时抛出的安全阻断异常（由 HTTP 路由映射为 403） */
export class LibraryUntrustedProjectError extends Error {
  readonly code = "PROJECT_UNTRUSTED";
  constructor(public readonly projectId: string) {
    super("目标工程尚未经过信任确认，已按「未信任前零写盘」安全准则拦截素材投放。");
    this.name = "LibraryUntrustedProjectError";
  }
}

export interface PersonalLibraryServiceDeps {
  readonly store: PersonalLibraryStore;
  readonly projects: ProjectRegistry;
  readonly coordinator: WorkspaceWriteCoordinator;
  readonly globalCas: ImmutableCasStore;
  readonly canvasService: CanvasWorkspaceService;
  readonly localFirstSync?: LocalFirstCloudSyncEngine;
  /** 外部脏状态探针列表（画布/子工坊草稿 + 外部 Godot 未保存场景） */
  readonly dirtyInspectors?: readonly DirtyStateInspector[];
  /** 直接修改工作区文件后的回调（登记 Harness 修订号并发布 workspace.changed 事件） */
  readonly onProjectWorkspaceMutated?: (params: {
    readonly project: ProjectState;
    readonly writtenPaths: readonly string[];
    readonly recordDirectRevision: boolean;
  }) => Promise<void> | void;
}

function sanitizeFileStem(rawTitle: string, fallback: string): string {
  const cleaned = rawTitle
    .trim()
    .replace(/\.[a-z0-9]{1,6}$/iu, "")
    .replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]+/gu, "_")
    .replace(/^_+|_+$/gu, "")
    .slice(0, 48);
  return cleaned || fallback;
}

function sanitizeTargetSubdir(rawSubdir: string | undefined, defaultSubdir: string): string {
  if (!rawSubdir || !rawSubdir.trim()) return defaultSubdir;
  const norm = toPosixRelativePath(rawSubdir.trim()).replace(/\/+$/u, "");
  if (!norm || norm === ".") return defaultSubdir;
  const segments = norm.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === ".." || /[\0<>:"|?*]/u.test(seg)) {
      throw new LibraryValidationError(`非法的目标投放子目录: ${rawSubdir}`);
    }
  }
  if (isSnapshotExcludedPath(norm) || norm === ".meowa" || norm.startsWith(".meowa/")) {
    throw new LibraryValidationError(`不允许向受保护或排除目录投放素材: ${norm}`);
  }
  return norm;
}

export class PersonalLibraryService {
  constructor(private readonly deps: PersonalLibraryServiceDeps) {}

  get store(): PersonalLibraryStore {
    return this.deps.store;
  }

  /**
   * 通过前端文件选择器或拖拽上传的二进制数组入库：
   * Daemon 不接受渲染层任意本机路径，彻底消除越权读取系统任意文件的攻击面。
   */
  async ingestUploadedFiles(req: IngestUploadedFilesRequest): Promise<LibraryItem> {
    if (!Array.isArray(req.files) || req.files.length === 0) {
      throw new LibraryValidationError("请至少提供一个待收藏的素材文件");
    }

    const decodedInputs = req.files.map((item, idx) => {
      const bytes = Buffer.from(item.bytesBase64, "base64");
      const info = inspectAndValidateP1MediaBytes(bytes, item.filename || `upload_${idx}`);
      return {
        filename: path.basename(item.filename || `file_${idx}${info.ext}`),
        bytes,
        info,
        role: item.role,
      };
    });

    const thumbBytes = req.thumbWebpBase64
      ? Buffer.from(req.thumbWebpBase64, "base64")
      : undefined;

    const firstTitle =
      req.title?.trim() ||
      decodedInputs[0]!.filename.replace(/\.[a-z0-9]+$/iu, "") ||
      "Untitled Asset";

    return this.#buildAndStoreP1Item({
      inputs: decodedInputs,
      explicitKind: req.kind,
      title: firstTitle,
      tags: req.tags,
      folderId: req.folderId,
      sampling: req.sampling,
      fps: req.fps,
      frameColumns: req.frameColumns,
      frameRows: req.frameRows,
      durationSeconds: req.durationSeconds,
      widthOverride: req.width,
      heightOverride: req.height,
      thumbBytes,
      replaceItemId: req.replaceItemId,
      provenance: {
        origin: "file-import",
        ...(req.license ? { license: req.license } : { license: "own" }),
      },
    });
  }

  /**
   * 从项目工作区只读收藏文件进入个人素材库：
   * - 允许从未信任项目收藏（纯只读不写工程），但强制执行 `assertRealPathInsideWorkspace` + `lstat` 拒收符号链接 + 二进制魔数校验，
   *   彻底阻断恶意外部工程利用软链诱导用户将本机敏感文件带入个人库。
   */
  async ingestFromWorkspace(req: IngestFromWorkspaceRequest): Promise<LibraryItem> {
    const project = this.deps.projects.get(req.projectId);
    if (!project) {
      throw new LibraryNotFoundError(`找不到指定游戏工程: ${req.projectId}`);
    }
    if (!Array.isArray(req.relativePaths) || req.relativePaths.length === 0) {
      throw new LibraryValidationError("请指定至少一个工作区文件相对路径");
    }

    const decodedInputs: Array<{
      readonly filename: string;
      readonly bytes: Buffer;
      readonly info: ReturnType<typeof inspectAndValidateP1MediaBytes>;
      readonly role?: "primary" | "frame";
    }> = [];

    for (const rawRel of req.relativePaths) {
      const cleanRel = toPosixRelativePath(rawRel.replace(/^res:\/\//iu, ""));
      const { targetFullPath } = await assertRealPathInsideWorkspace(
        project.workspacePath,
        cleanRel,
      );
      const st = await lstat(targetFullPath).catch(() => null);
      if (!st || !st.isFile() || st.isSymbolicLink()) {
        throw new LibraryValidationError(
          `安全拦截：目标路径不存在、不是普通文件或包含符号链接 (${cleanRel})`,
        );
      }
      const bytes = await readFile(targetFullPath);
      const info = inspectAndValidateP1MediaBytes(bytes, cleanRel);
      decodedInputs.push({
        filename: path.basename(cleanRel),
        bytes,
        info,
      });
    }

    const defaultTitle =
      req.title?.trim() ||
      decodedInputs[0]!.filename.replace(/\.[a-z0-9]+$/iu, "") ||
      "Workspace Asset";

    return this.#buildAndStoreP1Item({
      inputs: decodedInputs,
      explicitKind: req.kind,
      title: defaultTitle,
      tags: req.tags,
      folderId: req.folderId,
      sampling: req.sampling,
      fps: req.fps,
      replaceItemId: req.replaceItemId,
      provenance: {
        origin: "project",
        sourceProjectName: project.name,
        license: "own",
      },
    });
  }

  /**
   * 从项目无限画布节点（支持静态图像、带 frameGrid 的序列帧精灵表与音频节点）一键收藏至个人素材库
   */
  async ingestFromCanvasElement(req: IngestFromCanvasElementRequest): Promise<LibraryItem> {
    const project = this.deps.projects.get(req.projectId);
    if (!project) {
      throw new LibraryNotFoundError(`找不到指定游戏工程: ${req.projectId}`);
    }
    const board = await this.deps.canvasService.getBoard(
      project,
      req.boardId ?? "main",
      { readOnly: true },
    );
    const el = board.elements.find((item) => item.id === req.elementId);
    if (!el) {
      throw new LibraryNotFoundError(`画布中不存在该节点: ${req.elementId}`);
    }
    if (el.type !== "image" && el.type !== "audio") {
      throw new LibraryValidationError(
        `当前阶段仅支持收藏图像、序列帧或音频节点 (当前节点类型: ${el.type})`,
      );
    }

    const resolved = await this.#extractMediaBytesFromCanvasElement(project, el);
    const info = inspectAndValidateP1MediaBytes(resolved.bytes, el.title ?? el.id);

    const frameGrid = el.type === "image" ? el.media.frameGrid : undefined;
    const isAnimatedSheet =
      el.type === "image" &&
      (el.media.kind === "animated-image" || (frameGrid && frameGrid.frameCount > 1));

    const kind: P1LibraryItemKind =
      info.category === "audio"
        ? "audio"
        : isAnimatedSheet
          ? "sprite-frames"
          : "image";

    const sampling: LibrarySamplingMode | undefined =
      el.type === "image"
        ? el.presentation.sampling
        : info.category === "image"
          ? "nearest"
          : undefined;

    const durationFromNode =
      el.type === "audio" && typeof el.payload.durationSeconds === "number"
        ? el.payload.durationSeconds
        : undefined;

    return this.#buildAndStoreP1Item({
      inputs: [
        {
          filename: `${sanitizeFileStem(el.title ?? el.id, el.id)}${info.ext}`,
          bytes: resolved.bytes,
          info,
          role: "primary",
        },
      ],
      explicitKind: kind,
      title: req.title?.trim() || el.title?.trim() || el.id,
      tags: req.tags,
      folderId: req.folderId,
      sampling,
      fps: frameGrid?.fps,
      frameColumns: frameGrid?.columns,
      frameRows: frameGrid?.rows,
      frameCountOverride: frameGrid?.frameCount,
      durationSeconds: info.durationSeconds ?? durationFromNode,
      provenance: {
        origin: el.promptExcerpt ? "generated" : "project",
        sourceProjectName: project.name,
        ...(el.type === "image" && el.media.cloudAssetId
          ? { cloudAssetId: el.media.cloudAssetId }
          : {}),
        ...(el.promptExcerpt ? { promptExcerpt: el.promptExcerpt } : {}),
        license: "own",
      },
    });
  }

  /**
   * 从跨项目云端资产库将远端图像/序列帧/音频永久离线化收藏进本地个人素材库
   */
  async ingestFromCloudItem(req: IngestFromCloudItemRequest): Promise<LibraryItem> {
    if (!this.deps.localFirstSync) {
      throw new LibraryValidationError("云端同步引擎当前不可用");
    }
    const snap = await this.deps.localFirstSync.fetchOrLoadNormalizedCloudBoard(
      req.cloudProjectId,
      { warmAllMedia: false },
    );
    const sourceEl = snap.board.elements.find((e) => e.id === req.elementId);
    if (!sourceEl) {
      throw new LibraryNotFoundError("在指定的云端画布项目中未找到该资产节点");
    }

    const mediaKey =
      sourceEl.localCasSha256 ??
      sourceEl.cloudMediaUrl ??
      (sourceEl.type === "image" ? sourceEl.media.cloudAssetId : undefined);
    if (!mediaKey) {
      throw new LibraryValidationError("该云端节点不包含可离线下载的媒体数据");
    }

    const fetched = await this.deps.localFirstSync.resolveOrFetchCloudMedia(mediaKey);
    const info = inspectAndValidateP1MediaBytes(fetched.bytes, sourceEl.title ?? sourceEl.id);

    const frameGrid = sourceEl.type === "image" ? sourceEl.media.frameGrid : undefined;
    const isAnim =
      info.category === "image" &&
      ((sourceEl.type === "image" &&
        (sourceEl.media.kind === "animated-image" ||
          Boolean(frameGrid && frameGrid.frameCount > 1))) ||
        sourceEl.type === "animation-node" ||
        sourceEl.type === "local-animation-node");

    const kind: P1LibraryItemKind =
      info.category === "audio" ? "audio" : isAnim ? "sprite-frames" : "image";

    return this.#buildAndStoreP1Item({
      inputs: [
        {
          filename: `${sanitizeFileStem(sourceEl.title ?? sourceEl.id, sourceEl.id)}${info.ext}`,
          bytes: fetched.bytes,
          info,
          role: "primary",
        },
      ],
      explicitKind: kind,
      title: req.title?.trim() || sourceEl.title?.trim() || sourceEl.id,
      tags: req.tags,
      folderId: req.folderId,
      sampling: sourceEl.type === "image" ? sourceEl.presentation.sampling : undefined,
      fps: frameGrid?.fps,
      frameColumns: frameGrid?.columns,
      frameRows: frameGrid?.rows,
      frameCountOverride: frameGrid?.frameCount,
      provenance: {
        origin: "cloud",
        sourceProjectName: snap.board.title,
        cloudProjectId: req.cloudProjectId,
        ...(sourceEl.type === "image" && sourceEl.media.cloudAssetId
          ? { cloudAssetId: sourceEl.media.cloudAssetId }
          : {}),
        ...(sourceEl.promptExcerpt ? { promptExcerpt: sourceEl.promptExcerpt } : {}),
        license: "own",
      },
    });
  }

  /**
   * 将个人素材库条目物化复制进目标游戏工程（并可选放置到无限画布）：
   * 1) 强校验目标项目已信任（`project.trustedAt`），遵循未信任前零写盘红线；
   * 2) 同 SHA-256 既有文件自动去重复用路径；同名但不同 SHA-256 自动追加短哈希后缀，绝不静默覆盖；
   * 3) `sprite-frames` 自动输出精灵表 PNG（及独立单帧）+ 不含 `uid://` 的 Godot 4.6 原生 `SpriteFrames (.tres)`；
   * 4) 资产文件与 `.meowa/asset-links.json` 在同一 `WorkspaceWriteCoordinator` 原子批次落盘。
   */
  async materializeToProject(
    projectId: string,
    req: MaterializeLibraryItemRequest,
    options?: {
      /** 由 Agent MCP 工具在回合内调用时置为 false（回合本身已有前后快照），UI 主动投放时默认 true */
      readonly recordDirectRevision?: boolean;
    },
  ): Promise<MaterializeLibraryItemResponse> {
    const project = this.deps.projects.get(projectId);
    if (!project) {
      throw new LibraryNotFoundError(`找不到目标游戏工程: ${projectId}`);
    }
    if (!project.trustedAt) {
      throw new LibraryUntrustedProjectError(project.id);
    }

    const item = this.deps.store.requireActiveItem(req.itemId);
    const primaryFile = item.files.find((f) => f.role === "primary") ?? item.files[0];
    if (!primaryFile) {
      throw new LibraryValidationError(`素材条目缺少主媒体文件: ${item.id}`);
    }

    const existingLinks = await this.#readProjectAssetLinks(project.workspacePath);
    const primaryBlob = await this.deps.store.readReferencedBlob(primaryFile.sha256);
    // 同步注入全局 CAS 以便画布卡片 0ms 直读
    await this.deps.globalCas.storeBytes(primaryBlob.bytes).catch(() => undefined);

    const renderingMode: "pixelated" | "smooth" =
      item.meta.sampling === "linear" ? "smooth" : "pixelated";
    const defaultSubdir = item.kind === "audio" ? "assets/audio" : "assets/sprites";
    const targetSubdir = sanitizeTargetSubdir(req.targetSubdir, defaultSubdir);

    let primaryRelativePath = "";
    const materializedPaths: string[] = [];
    let deduplicated = false;
    const writes: AtomicFileWriteSpec[] = [];
    const newLinkRecords: AssetLinkRecord[] = [];

    if (item.kind === "image" || item.kind === "audio") {
      // 1. 先检查工程内是否已有相同 SHA-256 的文件仍完好存在于磁盘（跨次投放零重复落盘）
      const reusable = await this.#findExistingSameShaPathInWorkspace(
        project.workspacePath,
        existingLinks,
        primaryFile.sha256,
        req.targetSubdir ? targetSubdir : undefined,
      );

      if (reusable) {
        primaryRelativePath = reusable;
        materializedPaths.push(reusable);
        deduplicated = true;
      } else {
        const ext = getSafeExtensionForMime(primaryFile.mimeType);
        const baseStem = sanitizeFileStem(item.title, `asset_${item.id.slice(0, 8)}`);
        primaryRelativePath = await this.#resolveCollisionFreeFilePath(
          project.workspacePath,
          targetSubdir,
          baseStem,
          ext,
          primaryFile.sha256,
        );
        // 若恰好同名文件在磁盘上已经是同一 SHA-256，则无需重复写文件本体
        const existingDiskSha = await this.#readWorkspaceFileShaIfExists(
          project.workspacePath,
          primaryRelativePath,
        );
        if (existingDiskSha === primaryFile.sha256) {
          deduplicated = true;
        } else {
          writes.push({
            relativePath: primaryRelativePath,
            content: primaryBlob.bytes,
          });
        }
        materializedPaths.push(primaryRelativePath);
      }

      newLinkRecords.push({
        sha256: primaryFile.sha256,
        workspaceRelativePath: primaryRelativePath,
        mimeType: primaryFile.mimeType,
        renderingMode,
        libraryItemId: item.id,
        libraryRevision: item.revision,
      });
    } else if (item.kind === "sprite-frames") {
      const godotStem = sanitizeGodotSpriteFileStem(
        item.title,
        `anim-${item.id.slice(0, 8)}`,
      );
      const ext = getSafeExtensionForMime(primaryFile.mimeType);

      // 检查是否已在工程内存在同一主图 SHA-256 的序列帧目录
      const reusable = await this.#findExistingSameShaPathInWorkspace(
        project.workspacePath,
        existingLinks,
        primaryFile.sha256,
        req.targetSubdir ? targetSubdir : undefined,
      );

      if (reusable) {
        primaryRelativePath = reusable;
        materializedPaths.push(reusable);
        const siblingTres = reusable.replace(/\.[a-z0-9]+$/iu, "_frames.tres");
        if (
          (await this.#readWorkspaceFileShaIfExists(project.workspacePath, siblingTres)) !==
          null
        ) {
          materializedPaths.push(siblingTres);
        }
        deduplicated = true;
      } else {
        const folderStem = await this.#resolveCollisionFreeFolderStem(
          project.workspacePath,
          targetSubdir,
          godotStem,
          ext,
          primaryFile.sha256,
        );
        const baseDir = `${targetSubdir}/${folderStem}`;
        primaryRelativePath = `${baseDir}/${folderStem}${ext}`;

        const existingSheetSha = await this.#readWorkspaceFileShaIfExists(
          project.workspacePath,
          primaryRelativePath,
        );
        if (existingSheetSha === primaryFile.sha256) {
          deduplicated = true;
        } else {
          writes.push({
            relativePath: primaryRelativePath,
            content: primaryBlob.bytes,
          });
        }
        materializedPaths.push(primaryRelativePath);

        // 同步输出独立单帧（如果条目包含独立单帧）
        const frameFiles = item.files.filter((f) => f.role === "frame");
        for (const frameFile of frameFiles) {
          const frameBlob = await this.deps.store.readReferencedBlob(frameFile.sha256);
          const frameTargetRel = `${baseDir}/${frameFile.relativePath}`;
          writes.push({
            relativePath: frameTargetRel,
            content: frameBlob.bytes,
          });
          materializedPaths.push(frameTargetRel);
        }

        // 若主精灵表具备多帧网格元数据且目标不是纯 Web 工程（或通用资产目录），一并输出无 uid:// 的 Godot 4.6 原生 SpriteFrames .tres
        const tresText = this.#tryBuildSpriteFramesTres(item, folderStem, primaryRelativePath);
        if (tresText) {
          const tresRelPath = `${baseDir}/${folderStem}_frames.tres`;
          writes.push({
            relativePath: tresRelPath,
            content: tresText,
          });
          materializedPaths.push(tresRelPath);
        }
      }

      newLinkRecords.push({
        sha256: primaryFile.sha256,
        workspaceRelativePath: primaryRelativePath,
        mimeType: primaryFile.mimeType,
        renderingMode,
        libraryItemId: item.id,
        libraryRevision: item.revision,
      });
    } else {
      throw new LibraryValidationError(`当前阶段尚未开放投放类型: ${item.kind}`);
    }

    // 合并更新 .meowa/asset-links.json，与资产文件同批次原子提交
    const mergedLinks = mergeAssetLinkRecords(existingLinks, newLinkRecords);
    writes.push({
      relativePath: PROJECT_PATHS.assetLinksFile,
      content: `${JSON.stringify(mergedLinks, null, 2)}\n`,
    });

    const writeResult = await this.deps.coordinator.writeBatchAtomically(
      project.workspacePath,
      writes,
    );

    let updatedBoard: MaterializeLibraryItemResponse["board"];
    let addedElementId: string | undefined;

    if (req.placeOnBoard) {
      const placed = await this.#placeMaterializedItemOnCanvas({
        project,
        boardId: req.boardId ?? "main",
        item,
        primarySha256: primaryFile.sha256,
        primaryRelativePath,
        worldX: req.worldX,
        worldY: req.worldY,
      });
      updatedBoard = placed.board;
      addedElementId = placed.addedElementId;
    }

    await this.deps.onProjectWorkspaceMutated?.({
      project,
      writtenPaths: writeResult.writtenPaths,
      recordDirectRevision: options?.recordDirectRevision !== false,
    });

    return {
      ok: true,
      item,
      primaryRelativePath,
      materializedPaths,
      deduplicated,
      linkRecords: newLinkRecords,
      ...(updatedBoard ? { board: updatedBoard } : {}),
      ...(addedElementId ? { addedElementId } : {}),
    };
  }

  /**
   * 检测项目内已从个人素材库投放的文件是否存在库端新版本（`item.revision > linkedRevision`）
   */
  async checkProjectUpdates(
    projectId: string,
  ): Promise<readonly ProjectLibraryUpdateCandidate[]> {
    const project = this.deps.projects.get(projectId);
    if (!project) {
      throw new LibraryNotFoundError(`找不到指定游戏工程: ${projectId}`);
    }
    const links = await this.#readProjectAssetLinks(project.workspacePath);
    const candidates: ProjectLibraryUpdateCandidate[] = [];

    for (const rec of links) {
      if (!rec.libraryItemId || rec.libraryRevision === undefined) continue;
      const latestItem = this.deps.store.getItem(rec.libraryItemId);
      if (!latestItem) continue;
      const latestPrimary =
        latestItem.files.find((f) => f.role === "primary") ?? latestItem.files[0];
      if (!latestPrimary) continue;

      if (
        latestItem.revision <= rec.libraryRevision &&
        latestPrimary.sha256 === rec.sha256
      ) {
        continue;
      }

      const currentDiskSha = await this.#readWorkspaceFileShaIfExists(
        project.workspacePath,
        rec.workspaceRelativePath,
      );
      // 若该已投放文件已被用户在工程中彻底删除，则不再提示原地更新
      if (currentDiskSha === null) continue;

      candidates.push({
        workspaceRelativePath: rec.workspaceRelativePath,
        libraryItemId: latestItem.id,
        itemTitle: latestItem.title,
        itemKind: latestItem.kind,
        linkedRevision: rec.libraryRevision,
        latestRevision: latestItem.revision,
        linkedSha256: rec.sha256,
        currentDiskSha256: currentDiskSha,
        latestPrimarySha256: latestPrimary.sha256,
        locallyModified: currentDiskSha !== rec.sha256,
      });
    }

    return candidates;
  }

  /**
   * 显式将个人素材库新版本拉取覆盖至项目现有路径：
   * 强制先与本地文件改动、画布/工坊未保存草稿、外部 Godot 未保存场景做脏状态协商，
   * 未显式 `forceOverwrite` 前绝不静默覆盖用户修改！
   */
  async applyProjectUpdate(
    projectId: string,
    req: ApplyProjectLibraryUpdateRequest,
  ): Promise<ApplyProjectLibraryUpdateResponse> {
    const project = this.deps.projects.get(projectId);
    if (!project) {
      throw new LibraryNotFoundError(`找不到指定游戏工程: ${projectId}`);
    }
    if (!project.trustedAt) {
      throw new LibraryUntrustedProjectError(project.id);
    }

    const item = this.deps.store.requireActiveItem(req.libraryItemId);
    const latestPrimary = item.files.find((f) => f.role === "primary") ?? item.files[0];
    if (!latestPrimary) {
      throw new LibraryValidationError(`素材条目缺少主媒体文件: ${item.id}`);
    }

    const normRel = toPosixRelativePath(req.workspaceRelativePath);
    const links = await this.#readProjectAssetLinks(project.workspacePath);
    const linked = links.find(
      (r) =>
        toPosixRelativePath(r.workspaceRelativePath) === normRel &&
        r.libraryItemId === item.id,
    );
    if (!linked) {
      throw new LibraryNotFoundError(`工程资产链接记录中未找到该绑定路径: ${normRel}`);
    }

    const currentDiskSha = await this.#readWorkspaceFileShaIfExists(
      project.workspacePath,
      normRel,
    );
    const locallyModified = currentDiskSha !== null && currentDiskSha !== linked.sha256;

    const affectedPaths = [normRel];
    if (item.kind === "sprite-frames") {
      affectedPaths.push(normRel.replace(/\.[a-z0-9]+$/iu, "_frames.tres"));
    }

    const hazards: UndoDirtyHazard[] = [];
    for (const inspect of this.deps.dirtyInspectors ?? []) {
      const found = await inspect(project.id, affectedPaths);
      hazards.push(...found);
    }

    if ((locallyModified || hazards.length > 0) && !req.forceOverwrite) {
      return {
        status: "dirty_conflict",
        locallyModified,
        hazards,
      };
    }

    const primaryBlob = await this.deps.store.readReferencedBlob(latestPrimary.sha256);
    await this.deps.globalCas.storeBytes(primaryBlob.bytes).catch(() => undefined);

    const writes: AtomicFileWriteSpec[] = [
      {
        relativePath: normRel,
        content: primaryBlob.bytes,
        expectedSha256: currentDiskSha,
      },
    ];

    if (item.kind === "sprite-frames") {
      const baseDir = path.posix.dirname(normRel);
      const fileBase = path.posix.basename(normRel).replace(/\.[a-z0-9]+$/iu, "");
      for (const frameFile of item.files.filter((f) => f.role === "frame")) {
        const frameBlob = await this.deps.store.readReferencedBlob(frameFile.sha256);
        writes.push({
          relativePath: `${baseDir}/${frameFile.relativePath}`,
          content: frameBlob.bytes,
        });
      }
      const tresText = this.#tryBuildSpriteFramesTres(item, fileBase, normRel);
      if (tresText) {
        writes.push({
          relativePath: `${baseDir}/${fileBase}_frames.tres`,
          content: tresText,
        });
      }
    }

    const updatedLink: AssetLinkRecord = {
      ...linked,
      sha256: latestPrimary.sha256,
      mimeType: latestPrimary.mimeType,
      renderingMode: item.meta.sampling === "linear" ? "smooth" : "pixelated",
      libraryRevision: item.revision,
    };
    const mergedLinks = mergeAssetLinkRecords(links, [updatedLink]);
    writes.push({
      relativePath: PROJECT_PATHS.assetLinksFile,
      content: `${JSON.stringify(mergedLinks, null, 2)}\n`,
    });

    const writeResult = await this.deps.coordinator.writeBatchAtomically(
      project.workspacePath,
      writes,
    );

    // 同步更新项目主画布中绑定了此路径的节点的 localCasSha256 与尺寸/帧网格元数据
    await this.#refreshBoundCanvasNodesAfterUpdate(
      project,
      normRel,
      item,
      latestPrimary.sha256,
    ).catch(() => undefined);

    await this.deps.onProjectWorkspaceMutated?.({
      project,
      writtenPaths: writeResult.writtenPaths,
      recordDirectRevision: true,
    });

    return {
      status: "applied",
      updatedPaths: writeResult.writtenPaths.filter(
        (p) => p !== PROJECT_PATHS.assetLinksFile,
      ),
      newRevision: item.revision,
    };
  }

  async #buildAndStoreP1Item(params: {
    readonly inputs: ReadonlyArray<{
      readonly filename: string;
      readonly bytes: Buffer;
      readonly info: ReturnType<typeof inspectAndValidateP1MediaBytes>;
      readonly role?: "primary" | "frame";
    }>;
    readonly explicitKind?: P1LibraryItemKind;
    readonly title: string;
    readonly tags?: readonly string[];
    readonly folderId?: string;
    readonly sampling?: LibrarySamplingMode;
    readonly fps?: number;
    readonly frameColumns?: number;
    readonly frameRows?: number;
    readonly frameCountOverride?: number;
    readonly durationSeconds?: number;
    readonly widthOverride?: number;
    readonly heightOverride?: number;
    readonly thumbBytes?: Uint8Array;
    readonly replaceItemId?: string;
    readonly provenance: LibraryItem["provenance"];
  }): Promise<LibraryItem> {
    const first = params.inputs[0]!;
    const hasMultiFiles = params.inputs.length > 1;
    const hasMultiGrid =
      (params.frameCountOverride !== undefined && params.frameCountOverride > 1) ||
      ((params.frameColumns ?? 1) * (params.frameRows ?? 1) > 1);

    const inferredKind: P1LibraryItemKind =
      params.explicitKind ??
      (first.info.category === "audio"
        ? "audio"
        : hasMultiFiles || hasMultiGrid
          ? "sprite-frames"
          : "image");

    if (inferredKind === "audio") {
      if (params.inputs.length !== 1 || first.info.category !== "audio") {
        throw new LibraryValidationError("音频素材仅支持上传单个 WAV / OGG / MP3 音频文件");
      }
      const meta: LibraryItemMeta = {
        ...((params.durationSeconds ?? first.info.durationSeconds) !== undefined
          ? { durationSeconds: params.durationSeconds ?? first.info.durationSeconds }
          : {}),
      };
      return this.deps.store.createOrReplaceItem({
        replaceItemId: params.replaceItemId,
        kind: "audio",
        title: params.title,
        tags: params.tags,
        folderId: params.folderId,
        files: [
          {
            role: "primary",
            relativePath: `audio${first.info.ext}`,
            bytes: first.bytes,
            mimeType: first.info.mimeType,
          },
        ],
        meta,
        provenance: params.provenance,
      });
    }

    if (inferredKind === "image") {
      if (first.info.category !== "image") {
        throw new LibraryValidationError("图像素材需要有效的 PNG / WebP / JPEG / GIF 文件");
      }
      const w = params.widthOverride ?? first.info.width;
      const h = params.heightOverride ?? first.info.height;
      // 像素画智能默认采样：尺寸 <= 256px 默认 nearest，高分辨率大图默认 linear
      const defaultSampling: LibrarySamplingMode =
        w && h && w <= 256 && h <= 256 ? "nearest" : "linear";
      const meta: LibraryItemMeta = {
        ...(w ? { width: w } : {}),
        ...(h ? { height: h } : {}),
        sampling: params.sampling ?? defaultSampling,
      };
      return this.deps.store.createOrReplaceItem({
        replaceItemId: params.replaceItemId,
        kind: "image",
        title: params.title,
        tags: params.tags,
        folderId: params.folderId,
        files: [
          {
            role: "primary",
            relativePath: `image${first.info.ext}`,
            bytes: first.bytes,
            mimeType: first.info.mimeType,
          },
        ],
        thumbWebpBytes: params.thumbBytes,
        meta,
        provenance: params.provenance,
      });
    }

    // sprite-frames 组装逻辑：
    // 1) 若上传了多张单帧图像且均为同尺寸 PNG（<= 64 帧），自动无头拼合一张无损 spritesheet.png 作为 primary，并保留各独立单帧；
    // 2) 若传入单张已拼好的精灵表图像，则保存该精灵表作为 primary 并记录网格行列与帧数。
    for (const inp of params.inputs) {
      if (inp.info.category !== "image") {
        throw new LibraryValidationError("序列帧素材的所有输入文件均须为有效图像");
      }
    }

    const fps = Math.min(60, Math.max(1, Math.round(params.fps ?? 10)));

    if (params.inputs.length > 1) {
      const filesToStore: Array<{
        readonly role: LibraryFileRole;
        readonly relativePath: string;
        readonly bytes: Uint8Array;
        readonly mimeType: string;
      }> = [];

      const allPng =
        params.inputs.length <= GODOT_SPRITE_EXPORT_MAX_FRAMES &&
        params.inputs.every((i) => i.info.mimeType === "image/png");

      let packedSheet:
        | {
            readonly pngBytes: Uint8Array;
            readonly width: number;
            readonly height: number;
            readonly columns: number;
            readonly rows: number;
          }
        | undefined;

      if (allPng) {
        try {
          const decodedFrames: RgbaAnimationFrame[] = [];
          for (const inp of params.inputs) {
            const dec = await decodePngBytesToRgba(inp.bytes);
            decodedFrames.push({
              width: dec.width,
              height: dec.height,
              durationMs: Math.round(1000 / fps),
              rgba: dec.rgba,
            });
          }
          const firstDec = decodedFrames[0]!;
          const sameDimensions = decodedFrames.every(
            (f) => f.width === firstDec.width && f.height === firstDec.height,
          );
          if (sameDimensions) {
            const packed = packRgbaFramesIntoSpritesheet(decodedFrames);
            const sheetBytes = await encodeRgbaToPngBytes(
              packed.rgba,
              packed.layout.width,
              packed.layout.height,
            );
            packedSheet = {
              pngBytes: sheetBytes,
              width: packed.layout.width,
              height: packed.layout.height,
              columns: packed.layout.columns,
              rows: packed.layout.rows,
            };
          }
        } catch {
          // 解码或超大尺寸超预算时优雅回退为首帧 primary + 多帧文件存储
        }
      }

      if (packedSheet) {
        filesToStore.push({
          role: "primary",
          relativePath: "spritesheet.png",
          bytes: packedSheet.pngBytes,
          mimeType: "image/png",
        });
      } else {
        filesToStore.push({
          role: "primary",
          relativePath: `frame_00${first.info.ext}`,
          bytes: first.bytes,
          mimeType: first.info.mimeType,
        });
      }

      params.inputs.forEach((inp, idx) => {
        filesToStore.push({
          role: "frame",
          relativePath: `frames/frame_${String(idx).padStart(2, "0")}${inp.info.ext}`,
          bytes: inp.bytes,
          mimeType: inp.info.mimeType,
        });
      });

      const meta: LibraryItemMeta = {
        ...(packedSheet
          ? {
              width: packedSheet.width,
              height: packedSheet.height,
              frameColumns: packedSheet.columns,
              frameRows: packedSheet.rows,
            }
          : {
              ...(first.info.width ? { width: first.info.width } : {}),
              ...(first.info.height ? { height: first.info.height } : {}),
              frameColumns: 1,
              frameRows: 1,
            }),
        frameCount: params.inputs.length,
        fps,
        sampling: params.sampling ?? "nearest",
      };

      return this.deps.store.createOrReplaceItem({
        replaceItemId: params.replaceItemId,
        kind: "sprite-frames",
        title: params.title,
        tags: params.tags,
        folderId: params.folderId,
        files: filesToStore,
        thumbWebpBytes: params.thumbBytes,
        meta,
        provenance: params.provenance,
      });
    }

    // 单文件序列帧（精灵表 Spritesheet 或 GIF/动图）
    const cols = Math.max(1, Math.round(params.frameColumns ?? 1));
    const rows = Math.max(1, Math.round(params.frameRows ?? 1));
    const frameCount = Math.max(
      1,
      Math.round(params.frameCountOverride ?? cols * rows),
    );
    const w = params.widthOverride ?? first.info.width;
    const h = params.heightOverride ?? first.info.height;

    return this.deps.store.createOrReplaceItem({
      replaceItemId: params.replaceItemId,
      kind: "sprite-frames",
      title: params.title,
      tags: params.tags,
      folderId: params.folderId,
      files: [
        {
          role: "primary",
          relativePath: `spritesheet${first.info.ext}`,
          bytes: first.bytes,
          mimeType: first.info.mimeType,
        },
      ],
      thumbWebpBytes: params.thumbBytes,
      meta: {
        ...(w ? { width: w } : {}),
        ...(h ? { height: h } : {}),
        frameCount,
        frameColumns: cols,
        frameRows: rows,
        fps,
        sampling: params.sampling ?? "nearest",
      },
      provenance: params.provenance,
    });
  }

  async #extractMediaBytesFromCanvasElement(
    project: ProjectState,
    el: CanonicalCanvasElement,
  ): Promise<{ readonly bytes: Buffer }> {
    // 1. 优先从工程工作区绑定路径读取（若绑定的是 _frames.tres，自动定位同目录下对应的精灵表 .png）
    if (el.workspaceBinding?.relativePath) {
      const rawRel = toPosixRelativePath(
        el.workspaceBinding.relativePath.replace(/^res:\/\//iu, ""),
      );
      const candidates = rawRel.endsWith("_frames.tres")
        ? [rawRel.replace(/_frames\.tres$/iu, ".png"), rawRel]
        : rawRel.endsWith(".tres")
          ? [rawRel.replace(/\.tres$/iu, ".png"), rawRel]
          : [rawRel];

      for (const rel of candidates) {
        if (!/\.(png|webp|gif|jpe?g|wav|ogg|mp3)$/iu.test(rel)) continue;
        try {
          const { targetFullPath } = await assertRealPathInsideWorkspace(
            project.workspacePath,
            rel,
          );
          const st = await lstat(targetFullPath);
          if (st.isFile() && !st.isSymbolicLink()) {
            return { bytes: await readFile(targetFullPath) };
          }
        } catch {
          // 继续尝试回退源
        }
      }
    }

    // 2. 回退读取本地全局 CAS
    if (el.localCasSha256 && this.deps.globalCas.hasBlob(el.localCasSha256)) {
      return { bytes: await this.deps.globalCas.readBytes(el.localCasSha256) };
    }

    // 3. 回退从云媒体下载
    const cloudKey =
      el.cloudMediaUrl ??
      (el.type === "image" ? el.media.cloudAssetId : undefined) ??
      ("payload" in el && typeof el.payload.audioUrl === "string"
        ? el.payload.audioUrl
        : undefined);
    if (cloudKey && this.deps.localFirstSync) {
      const fetched = await this.deps.localFirstSync.resolveOrFetchCloudMedia(cloudKey);
      return { bytes: fetched.bytes };
    }

    throw new LibraryValidationError(
      "该画布节点尚未烘焙落盘且无可用媒体缓存，请先在工坊保存烘焙后再收藏",
    );
  }

  #tryBuildSpriteFramesTres(
    item: LibraryItem,
    fileStem: string,
    resTexturePath: string,
  ): string | null {
    const w = item.meta.width;
    const h = item.meta.height;
    const cols = item.meta.frameColumns ?? 1;
    const rows = item.meta.frameRows ?? 1;
    const frameCount = item.meta.frameCount ?? cols * rows;
    if (!w || !h || frameCount < 1 || cols < 1 || rows < 1) return null;
    if (w % cols !== 0 || h % rows !== 0) return null;

    const frameWidth = Math.floor(w / cols);
    const frameHeight = Math.floor(h / rows);
    if (frameWidth <= 0 || frameHeight <= 0) return null;

    const fps = item.meta.fps ?? 10;
    const layout = {
      ...computeSpritesheetLayout(frameCount, frameWidth, frameHeight),
      columns: cols,
      rows,
      width: w,
      height: h,
    };
    const frames = Array.from({ length: frameCount }, () => ({
      durationMs: Math.round(1000 / fps),
    }));

    return buildGodotSpriteFramesTresText({
      fileStem,
      resTexturePath: toPosixRelativePath(resTexturePath),
      frames,
      layout,
      options: {
        animationName: "default",
        timingMode: "uniform",
        fps,
        loop: true,
        autoplay: true,
        anchor: "center",
      },
    });
  }

  async #placeMaterializedItemOnCanvas(params: {
    readonly project: ProjectState;
    readonly boardId: string;
    readonly item: LibraryItem;
    readonly primarySha256: string;
    readonly primaryRelativePath: string;
    readonly worldX?: number;
    readonly worldY?: number;
  }) {
    const board = await this.deps.canvasService.getBoard(params.project, params.boardId);
    const suffix = Date.now().toString(36).slice(-5);
    const offset = (board.elements.length % 6) * 36;
    const x =
      params.worldX !== undefined && Number.isFinite(params.worldX)
        ? Math.round(params.worldX / 8) * 8
        : 120 + offset;
    const y =
      params.worldY !== undefined && Number.isFinite(params.worldY)
        ? Math.round(params.worldY / 8) * 8
        : 120 + offset;

    let newNode: CanonicalCanvasElement;
    if (params.item.kind === "audio") {
      newNode = {
        id: `lib_sfx_${suffix}`,
        type: "audio",
        title: params.item.title,
        x,
        y,
        width: 220,
        height: 150,
        localCasSha256: params.primarySha256,
        payload: {
          ...(params.item.meta.durationSeconds !== undefined
            ? { durationSeconds: params.item.meta.durationSeconds }
            : {}),
          libraryItemId: params.item.id,
        },
        workspaceBinding: {
          schemaVersion: 1,
          relativePath: params.primaryRelativePath,
          syncedSha256: params.primarySha256,
        },
      };
    } else {
      const isAnim = params.item.kind === "sprite-frames";
      const cols = params.item.meta.frameColumns ?? 1;
      const rows = params.item.meta.frameRows ?? 1;
      const frameCount = params.item.meta.frameCount ?? cols * rows;
      const sampling: CanvasSamplingMode =
        params.item.meta.sampling === "linear" ? "linear" : "nearest";
      const imgNode: CanvasImageNode = {
        id: `lib_${isAnim ? "anim" : "img"}_${suffix}`,
        type: "image",
        title: params.item.title,
        x,
        y,
        width: 210,
        height: 210,
        localCasSha256: params.primarySha256,
        ...(params.item.provenance.promptExcerpt
          ? { promptExcerpt: params.item.provenance.promptExcerpt }
          : {}),
        media: {
          kind: isAnim ? "animated-image" : "static-image",
          revision: params.item.revision,
          naturalWidth: params.item.meta.width ?? 64,
          naturalHeight: params.item.meta.height ?? 64,
          ...(isAnim && frameCount > 1
            ? {
                frameGrid: {
                  rows,
                  columns: cols,
                  frameCount,
                  fps: params.item.meta.fps ?? 10,
                },
              }
            : {}),
        },
        presentation: { sampling },
        workspaceBinding: {
          schemaVersion: 1,
          relativePath: params.primaryRelativePath,
          syncedSha256: params.primarySha256,
        },
      };
      newNode = imgNode;
    }

    const saved = await this.deps.canvasService.saveBoard(params.project, {
      ...board,
      elements: [...board.elements, newNode],
    });
    return { board: saved.board, addedElementId: newNode.id };
  }

  async #refreshBoundCanvasNodesAfterUpdate(
    project: ProjectState,
    updatedRelPath: string,
    item: LibraryItem,
    newSha256: string,
  ): Promise<void> {
    const boards = await this.deps.canvasService.listOrInitBoards(project);
    for (const board of boards) {
      let changed = false;
      const nextElements = board.elements.map((el): CanonicalCanvasElement => {
        const bound = el.workspaceBinding?.relativePath;
        if (!bound || toPosixRelativePath(bound) !== updatedRelPath) return el;
        changed = true;
        if (el.type === "image") {
          const isAnim = item.kind === "sprite-frames";
          const cols = item.meta.frameColumns ?? 1;
          const rows = item.meta.frameRows ?? 1;
          const frameCount = item.meta.frameCount ?? cols * rows;
          return {
            ...el,
            localCasSha256: newSha256,
            workspaceBinding: {
              schemaVersion: 1,
              relativePath: updatedRelPath,
              syncedSha256: newSha256,
            },
            media: {
              ...el.media,
              revision: el.media.revision + 1,
              naturalWidth: item.meta.width ?? el.media.naturalWidth,
              naturalHeight: item.meta.height ?? el.media.naturalHeight,
              ...(isAnim && frameCount > 1
                ? {
                    kind: "animated-image",
                    frameGrid: {
                      rows,
                      columns: cols,
                      frameCount,
                      fps: item.meta.fps ?? 10,
                    },
                  }
                : {}),
            },
          };
        }
        return {
          ...el,
          localCasSha256: newSha256,
          workspaceBinding: {
            schemaVersion: 1,
            relativePath: updatedRelPath,
            syncedSha256: newSha256,
          },
        };
      });
      if (changed) {
        await this.deps.canvasService.saveBoard(project, {
          ...board,
          elements: nextElements,
        });
      }
    }
  }

  async #readProjectAssetLinks(workspacePath: string): Promise<readonly AssetLinkRecord[]> {
    const canonicalFile = path.join(workspacePath, PROJECT_PATHS.assetLinksFile);
    const legacyLocalFile = path.join(
      workspacePath,
      PROJECT_PATHS.localTransientDir,
      "asset-links.json",
    );

    const readJsonArray = async (p: string): Promise<readonly AssetLinkRecord[]> => {
      if (!existsSync(p)) return [];
      try {
        const parsed = JSON.parse(await readFile(p, "utf8")) as unknown;
        return Array.isArray(parsed) ? (parsed as AssetLinkRecord[]) : [];
      } catch {
        return [];
      }
    };

    const [legacyList, canonicalList] = await Promise.all([
      readJsonArray(legacyLocalFile),
      readJsonArray(canonicalFile),
    ]);
    return mergeAssetLinkRecords(legacyList, canonicalList);
  }

  async #readWorkspaceFileShaIfExists(
    workspacePath: string,
    relativePath: string,
  ): Promise<string | null> {
    try {
      const { targetFullPath } = await assertRealPathInsideWorkspace(
        workspacePath,
        relativePath,
      );
      const st = await lstat(targetFullPath);
      if (!st.isFile() || st.isSymbolicLink()) return null;
      const bytes = await readFile(targetFullPath);
      return computeSha256Hex(bytes);
    } catch {
      return null;
    }
  }

  async #findExistingSameShaPathInWorkspace(
    workspacePath: string,
    links: readonly AssetLinkRecord[],
    targetSha256: string,
    requiredSubdirPrefix?: string,
  ): Promise<string | null> {
    for (const rec of links) {
      if (rec.sha256 !== targetSha256) continue;
      const norm = toPosixRelativePath(rec.workspaceRelativePath);
      if (
        requiredSubdirPrefix &&
        !norm.startsWith(`${requiredSubdirPrefix}/`)
      ) {
        continue;
      }
      const actualDiskSha = await this.#readWorkspaceFileShaIfExists(workspacePath, norm);
      if (actualDiskSha === targetSha256) {
        return norm;
      }
    }
    return null;
  }

  async #resolveCollisionFreeFilePath(
    workspacePath: string,
    subdir: string,
    stem: string,
    ext: string,
    expectedSha256: string,
  ): Promise<string> {
    const primaryCandidate = `${subdir}/${stem}${ext}`;
    const existingSha = await this.#readWorkspaceFileShaIfExists(
      workspacePath,
      primaryCandidate,
    );
    if (existingSha === null || existingSha === expectedSha256) {
      return primaryCandidate;
    }

    // 目标路径已存在但内容哈希不同：追加短哈希后缀防静默覆盖
    const shortHash = expectedSha256.slice(0, 6);
    const hashedCandidate = `${subdir}/${stem}_${shortHash}${ext}`;
    const hashedExistingSha = await this.#readWorkspaceFileShaIfExists(
      workspacePath,
      hashedCandidate,
    );
    if (hashedExistingSha === null || hashedExistingSha === expectedSha256) {
      return hashedCandidate;
    }

    for (let seq = 2; seq <= 99; seq += 1) {
      const seqCandidate = `${subdir}/${stem}_${shortHash}_${seq}${ext}`;
      const seqSha = await this.#readWorkspaceFileShaIfExists(workspacePath, seqCandidate);
      if (seqSha === null || seqSha === expectedSha256) {
        return seqCandidate;
      }
    }
    return `${subdir}/${stem}_${expectedSha256.slice(0, 12)}${ext}`;
  }

  async #resolveCollisionFreeFolderStem(
    workspacePath: string,
    subdir: string,
    stem: string,
    ext: string,
    expectedSha256: string,
  ): Promise<string> {
    const checkStem = async (candidateStem: string): Promise<boolean> => {
      const sheetRel = `${subdir}/${candidateStem}/${candidateStem}${ext}`;
      const existingSha = await this.#readWorkspaceFileShaIfExists(workspacePath, sheetRel);
      if (existingSha === expectedSha256) return true;
      if (existingSha !== null) return false;
      const { targetFullPath } = await assertRealPathInsideWorkspace(
        workspacePath,
        `${subdir}/${candidateStem}`,
      );
      return !existsSync(targetFullPath);
    };

    if (await checkStem(stem)) return stem;
    const shortHash = expectedSha256.slice(0, 6);
    const hashedStem = `${stem}-${shortHash}`;
    if (await checkStem(hashedStem)) return hashedStem;
    for (let seq = 2; seq <= 99; seq += 1) {
      const seqStem = `${hashedStem}-${seq}`;
      if (await checkStem(seqStem)) return seqStem;
    }
    return `${stem}-${expectedSha256.slice(0, 12)}`;
  }
}

function mergeAssetLinkRecords(
  existing: readonly AssetLinkRecord[],
  incoming: readonly AssetLinkRecord[],
): readonly AssetLinkRecord[] {
  const byPath = new Map<string, AssetLinkRecord>();
  for (const rec of existing) {
    byPath.set(toPosixRelativePath(rec.workspaceRelativePath), {
      ...rec,
      workspaceRelativePath: toPosixRelativePath(rec.workspaceRelativePath),
    });
  }
  for (const rec of incoming) {
    const key = toPosixRelativePath(rec.workspaceRelativePath);
    const prev = byPath.get(key);
    byPath.set(key, {
      ...(prev ?? {}),
      ...rec,
      workspaceRelativePath: key,
    });
  }
  return [...byPath.values()];
}
