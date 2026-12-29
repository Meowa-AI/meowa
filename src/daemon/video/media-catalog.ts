// 统一项目媒体目录（ProjectMediaCatalog）：分页聚合无限画布 19 类节点、.meowa/sources 与 GameContextGraph
// 严禁一次性把数百画布节点全文灌入 Agent 上下文，同时通过纯 JS Alpha 包围盒自动推算角色脚底 pivot。

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { computeOpaqueBoundsRgba, decodePngBytesToRgba } from "@meowa/godot-exporters";
import {
  assessProjectMediaCapability,
  type DiscoveredMediaItem,
  type VideoMediaDiscoveryResult,
  type VideoSamplingMode,
} from "@meowa/video-core";
import type { CanonicalCanvasElement, CanvasImageNode } from "../../shared/canvas-contract.js";
import type { ProjectState } from "../../shared/contracts.js";
import type { CanvasWorkspaceService } from "../canvas/canvas-service.js";
import type { GameContextGraphService } from "../harness/game-context-graph.js";
import type { ImmutableCasStore } from "../infra/safe-fs.js";
import { assertRealPathInsideWorkspace } from "../workspace/write-coordinator.js";

export interface DiscoverProjectMediaOptions {
  readonly boardId?: string;
  readonly kindFilter?: DiscoveredMediaItem["kind"];
  /** 优先置顶用户框选的 canvas://<boardId>/<elementId> 或元素 ID */
  readonly selectedElementIds?: readonly string[];
  readonly page?: number;
  readonly pageSize?: number;
  readonly estimatePivots?: boolean;
}

const VFX_HINT_RE = /(?:vfx|fx|slash|fire|ice|explosion|spark|hit|impact|skill|magic|特效|斩击|火球|爆炸|技能)/iu;
const MAP_HINT_RE = /(?:map|tile|tileset|bg|background|parallax|stage|arena|level|地图|背景|关卡|场景)/iu;

function classifyImageNodeKind(node: CanvasImageNode): DiscoveredMediaItem["kind"] {
  const hint = `${node.title ?? ""} ${node.promptExcerpt ?? ""} ${node.workspaceBinding?.relativePath ?? ""}`;
  if (node.media.kind === "animated-image" || node.media.frameGrid) {
    if (VFX_HINT_RE.test(hint)) return "vfx-sheet";
    return "character-sheet";
  }
  if (MAP_HINT_RE.test(hint)) return "map-or-parallax";
  if (VFX_HINT_RE.test(hint)) return "vfx-sheet";
  return "static-image";
}

function mapCanvasNodeToKind(el: CanonicalCanvasElement): DiscoveredMediaItem["kind"] | null {
  switch (el.type) {
    case "image":
      return classifyImageNodeKind(el);
    case "animation-node":
    case "local-animation-node":
    case "spine":
    case "character-reskin-node":
      return "character-sheet";
    case "paperdoll-node":
      return "paperdoll";
    case "map":
    case "parallax":
      return "map-or-parallax";
    case "ui":
      return "ui";
    case "audio":
      return "audio";
    case "video":
      return "video";
    case "document":
      return "gdd-doc";
    case "table":
      return "data-table";
    case "scene-entry":
      return "scene-entry";
    default:
      return null;
  }
}

export class ProjectMediaCatalog {
  constructor(
    private readonly canvasService: CanvasWorkspaceService,
    private readonly contextGraph: GameContextGraphService,
    private readonly cas: ImmutableCasStore,
  ) {}

  /** 基于 Alpha 透明包围盒估算精灵表首帧的归一化脚底锚点 [pivotX, pivotY] */
  async #estimateSpritePivot(
    pngBytes: Uint8Array,
    columns = 1,
    rows = 1,
  ): Promise<readonly [number, number] | undefined> {
    try {
      const decoded = await decodePngBytesToRgba(pngBytes);
      const cellW = Math.max(1, Math.floor(decoded.width / Math.max(1, columns)));
      const cellH = Math.max(1, Math.floor(decoded.height / Math.max(1, rows)));
      // 提取首帧像素子图计算不透明边界
      const firstCell = new Uint8Array(cellW * cellH * 4);
      for (let y = 0; y < cellH; y += 1) {
        const srcOff = y * decoded.width * 4;
        firstCell.set(decoded.rgba.subarray(srcOff, srcOff + cellW * 4), y * cellW * 4);
      }
      const bounds = computeOpaqueBoundsRgba(firstCell, cellW, cellH);
      if (bounds.empty) return undefined;
      const cx = (bounds.x + bounds.width / 2) / cellW;
      const footY = (bounds.y + bounds.height) / cellH;
      return [Number(cx.toFixed(3)), Number(Math.min(1, footY).toFixed(3))];
    } catch {
      return undefined;
    }
  }

  /** 分页盘点当前工程画布节点与 GameContextGraph 资产，输出素材能力分级与缺口诊断 */
  async discover(
    project: ProjectState,
    options: DiscoverProjectMediaOptions = {},
  ): Promise<VideoMediaDiscoveryResult> {
    const page = Math.max(1, Math.floor(options.page ?? 1));
    const pageSize = Math.max(1, Math.min(50, Math.floor(options.pageSize ?? 24)));
    const selectedSet = new Set(options.selectedElementIds ?? []);
    const allItems: DiscoveredMediaItem[] = [];
    const seenPaths = new Set<string>();

    // 1. 盘点画布全部板（或指定 boardId）
    const boards = options.boardId
      ? [await this.canvasService.getBoard(project, options.boardId, { readOnly: true })]
      : await this.canvasService.listOrInitBoards(project);

    for (const board of boards) {
      for (const el of board.elements) {
        const kind = mapCanvasNodeToKind(el);
        if (!kind) continue;
        const uri = `canvas://${board.id}/${el.id}`;
        const sampling: VideoSamplingMode =
          el.type === "image" && el.presentation.sampling === "nearest" ? "nearest" : "linear";
        const frameGrid = el.type === "image" ? el.media.frameGrid : undefined;
        let estimatedPivot: readonly [number, number] | undefined;

        if (
          options.estimatePivots !== false &&
          (kind === "character-sheet" || kind === "vfx-sheet") &&
          allItems.length < 32
        ) {
          const bytes = await this.#tryReadCanvasElementBytes(project, el);
          if (bytes && bytes.byteLength <= 8 * 1024 * 1024) {
            estimatedPivot = await this.#estimateSpritePivot(
              bytes,
              frameGrid?.columns ?? 1,
              frameGrid?.rows ?? 1,
            );
          }
        }

        const relPath = el.workspaceBinding?.relativePath;
        if (relPath) seenPaths.add(relPath);

        allItems.push({
          uri,
          kind,
          title: el.title?.trim() || `${el.type}:${el.id}`,
          boardId: board.id,
          elementId: el.id,
          ...(relPath ? { relativePath: relPath } : {}),
          ...(el.localCasSha256 ? { sha256: el.localCasSha256 } : {}),
          sampling,
          ...(el.type === "image"
            ? { width: el.media.naturalWidth, height: el.media.naturalHeight }
            : {}),
          ...(frameGrid ? { frameGrid } : {}),
          ...(estimatedPivot ? { estimatedPivot } : {}),
          ...(el.promptExcerpt ? { promptExcerpt: el.promptExcerpt.slice(0, 160) } : {}),
        });
      }
    }

    // 2. 盘点 GameContextGraph（策划案、数值表、Godot 场景与工程内独立音视频/美术素材）
    const graph = await this.contextGraph.buildGraph(project.workspacePath);
    for (const node of graph.nodes) {
      if (seenPaths.has(node.relativePath)) continue;
      let kind: DiscoveredMediaItem["kind"] | null = null;
      if (node.kind === "gdd_doc") kind = "gdd-doc";
      else if (node.kind === "data_table") kind = "data-table";
      else if (node.kind === "godot_scene") kind = "scene-entry";
      else if (node.kind === "game_asset") {
        const lower = node.relativePath.toLowerCase();
        if (/\.(?:wav|mp3|ogg|flac|m4a)$/u.test(lower)) kind = "audio";
        else if (/\.(?:mp4|webm|mov)$/u.test(lower)) kind = "video";
        else if (/\.(?:png|webp|jpg|jpeg)$/u.test(lower)) {
          kind = MAP_HINT_RE.test(lower)
            ? "map-or-parallax"
            : VFX_HINT_RE.test(lower)
              ? "vfx-sheet"
              : "static-image";
        }
      }
      if (!kind) continue;

      allItems.push({
        uri: `workspace://${node.relativePath}`,
        kind,
        title: node.title,
        relativePath: node.relativePath,
        sampling: kind === "vfx-sheet" ? "nearest" : "linear",
      });
    }

    // 按框选优先排序
    allItems.sort((a, b) => {
      const aSel = selectedSet.has(a.uri) || (a.elementId ? selectedSet.has(a.elementId) : false) ? 0 : 1;
      const bSel = selectedSet.has(b.uri) || (b.elementId ? selectedSet.has(b.elementId) : false) ? 0 : 1;
      if (aSel !== bSel) return aSel - bSel;
      return a.uri.localeCompare(b.uri);
    });

    const assessment = assessProjectMediaCapability(allItems, {
      hasPlayableEngineProject:
        project.engineKind === "godot" || project.engineKind === "web" || project.engineKind === "hybrid",
    });

    const summary = {
      characters: allItems.filter((i) => i.kind === "character-sheet" || i.kind === "paperdoll").length,
      maps: allItems.filter((i) => i.kind === "map-or-parallax").length,
      vfx: allItems.filter((i) => i.kind === "vfx-sheet").length,
      audio: allItems.filter((i) => i.kind === "audio").length,
      videos: allItems.filter((i) => i.kind === "video").length,
      gddDocs: allItems.filter((i) => i.kind === "gdd-doc").length,
      dataTables: allItems.filter((i) => i.kind === "data-table").length,
      scenes: allItems.filter((i) => i.kind === "scene-entry").length,
    };

    const filtered = options.kindFilter
      ? allItems.filter((i) => i.kind === options.kindFilter)
      : allItems;
    const start = (page - 1) * pageSize;
    const sliced = filtered.slice(start, start + pageSize);

    return {
      capabilityTier: assessment.tier,
      recommendedFormat: assessment.recommendedFormat,
      gaps: assessment.gaps,
      totalCount: filtered.length,
      page,
      pageSize,
      hasMore: start + sliced.length < filtered.length,
      items: sliced,
      summary,
    };
  }

  async #tryReadCanvasElementBytes(
    project: ProjectState,
    el: CanonicalCanvasElement,
  ): Promise<Uint8Array | null> {
    if (el.localCasSha256) {
      const blob = await this.cas.readBytes(el.localCasSha256).catch(() => null);
      if (blob) return blob;
    }
    const rel = el.workspaceBinding?.relativePath;
    if (rel) {
      try {
        const { targetFullPath } = await assertRealPathInsideWorkspace(project.workspacePath, rel);
        if (existsSync(targetFullPath)) {
          return await readFile(targetFullPath);
        }
      } catch {
        return null;
      }
    }
    return null;
  }
}
