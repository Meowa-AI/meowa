// 网页端（nano-banana-webapp / meowart-server）与桌面客户端（CanonicalCanvasBoard）无损双向归一化器
// 核心职责：
// 1. 100% 兼容网页版最新 16 种顶层节点（含 image / audio / video / spine / map / ui / layered-image-node /
//    character-reskin-node / paperdoll-node / local-animation-node / workflow-node 等）与桌面 3 种扩展节点；
// 2. 提取一切网页历史媒体引用（assetId、content、downloadUrl、audioUrl、videoUrl、thumbUrl 及复合工作区子资产）
//    为统一规范路径，供 Local-First CAS 引擎批量预签与永久本地驻留；
// 3. 支持无损反向投影回网页端 ProjectCanvasPayload (`data.canvasElements`)，满足服务端媒体持久化校验门禁。

import {
  isRegisteredCanvasNodeType,
  type CanonicalCanvasBoard,
  type CanonicalCanvasElement,
  type CanvasImageNode,
  type SpriteFrameGridFact,
} from "../../shared/canvas-contract.js";
import type {
  CloudAssetLibraryItem as SharedCloudAssetLibraryItem,
  CloudCanvasProjectSummary as SharedCloudCanvasProjectSummary,
} from "../../shared/cloud-v2-contract.js";

// 重新导出便于内部一致引用
export type { SharedCloudAssetLibraryItem as NormalizedCloudAssetItem };
export type { SharedCloudCanvasProjectSummary as NormalizedCloudProjectSummary };

/** 从单个网页版节点提取出的待后台预热入本地 CAS 的媒体引用描述符 */
export interface ExtractedCloudMediaRef {
  readonly elementId: string;
  readonly assetId?: string;
  /** 传给 /api/v2/media/access(/batch) 的规范 URL 或相对路径 */
  readonly url: string;
  readonly isThumbnail: boolean;
  readonly expectedMimeType?: string;
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === "object" && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

function readStr(obj: Record<string, unknown> | null | undefined, key: string): string | undefined {
  if (!obj) return undefined;
  const v = obj[key];
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;
}

function readNum(obj: Record<string, unknown> | null | undefined, key: string): number | undefined {
  if (!obj) return undefined;
  const v = obj[key];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/**
 * 校验并脱敏写入云端的工程相对路径：严禁将宿主机绝对路径（如 C:\Users\...、/Users/...）或路径穿越段写入云画布 JSON，
 * 防止项目开启公开分享（public_view_enabled）时暴露创作者本机用户名与目录结构。
 */
export function sanitizeWorkspaceRelativePathForCloud(
  raw: string | undefined,
  allowResProtocol = false,
): string | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().replace(/\\/gu, "/");
  if (!normalized) return undefined;
  if (allowResProtocol && normalized.startsWith("res://")) {
    const inner = normalized.slice("res://".length);
    if (!inner || inner.startsWith("/") || inner.includes(":") || inner.split("/").includes("..")) {
      return undefined;
    }
    return `res://${inner}`;
  }
  // 拦截驱动器盘符（如 C:/...）、任意协议前缀、根路径与 .. 穿越
  if (normalized.startsWith("/") || normalized.includes(":")) return undefined;
  const segments = normalized.split("/").filter(Boolean);
  if (segments.length === 0 || segments.some((s) => s === "." || s === "..")) return undefined;
  return segments.join("/");
}

/** 判断字符串是否为可远程拉取的有效云端媒体地址（排除内联 data: 与浏览器瞬态 blob:） */
export function isFetchableCloudMediaUrl(raw: string | undefined): raw is string {
  if (!raw) return false;
  const trimmed = raw.trim();
  return (
    trimmed.startsWith("/api/") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://")
  );
}

/** 根据网页版节点的多种历史与 V2 字段推导主媒体规范 URL */
export function extractPrimaryCloudMediaUrl(raw: Record<string, unknown>): string | undefined {
  const candidates = [
    readStr(raw, "downloadUrl"),
    readStr(raw, "audioUrl"),
    readStr(raw, "videoUrl"),
    readStr(raw, "content"),
    readStr(raw, "url"),
    readStr(raw, "src"),
    readStr(asRecord(raw.media), "url"),
    readStr(asRecord(raw.characterReskin), "anchorAssetUrl"),
    readStr(asRecord(raw.characterReskin), "spritesheetUrl"),
    readStr(asRecord(asRecord(raw.localAnimation)?.bakedPatchAsset), "url"),
    readStr(asRecord(asRecord(raw.localAnimation)?.baseAsset), "url"),
    readStr(asRecord(asRecord(raw.layeredImage)?.sourceAsset), "url"),
  ];
  for (const c of candidates) {
    if (isFetchableCloudMediaUrl(c)) return c;
  }
  const assetId =
    readStr(raw, "assetId") ??
    readStr(raw, "asset_id") ??
    readStr(asRecord(raw.media), "cloudAssetId");
  if (assetId) {
    if (raw.type === "spine") {
      return `/api/project-assets/spine/${encodeURIComponent(assetId)}/download`;
    }
    // 注意：/api/project-assets/{id} 返回 JSON 元数据，真实二进制流必须带 /download 后缀
    return `/api/project-assets/${encodeURIComponent(assetId)}/download`;
  }
  return undefined;
}

/** 提取网页版节点的缩略图 URL */
export function extractThumbCloudMediaUrl(raw: Record<string, unknown>): string | undefined {
  const thumb =
    readStr(raw, "thumbUrl") ??
    readStr(raw, "thumb_url") ??
    readStr(asRecord(asRecord(raw.workflowNode)?.coverAssetRef), "url");
  if (isFetchableCloudMediaUrl(thumb)) return thumb;
  const thumbAssetId = readStr(raw, "thumbAssetId");
  if (thumbAssetId) {
    return `/api/project-assets/${encodeURIComponent(thumbAssetId)}/thumbnail`;
  }
  // 图片节点自身即可充当预览源
  if (raw.type === "image") {
    return extractPrimaryCloudMediaUrl(raw);
  }
  // 纸娃娃衣橱取首个条目的预览
  const paperdollItems = asRecord(raw.paperdoll)?.items;
  if (Array.isArray(paperdollItems) && paperdollItems[0]) {
    const firstItem = asRecord(paperdollItems[0]);
    const itemUrl =
      readStr(asRecord(firstItem?.asset), "url") ?? readStr(firstItem, "previewUrl");
    if (isFetchableCloudMediaUrl(itemUrl)) return itemUrl;
  }
  return undefined;
}

/** 提取节点上的生成提示词或语义摘要，方便资产库搜索与 Agent 语义理解 */
function extractPromptExcerpt(raw: Record<string, unknown>): string | undefined {
  const direct =
    readStr(raw, "prompt") ??
    readStr(asRecord(raw.generationMeta), "prompt") ??
    readStr(asRecord(asRecord(raw.characterReskin)?.defaults), "prompt") ??
    readStr(asRecord(raw.animationNode), "prompt") ??
    readStr(asRecord(raw.workflowNode), "description");
  return direct ? direct.slice(0, 300) : undefined;
}

/** 解析序列帧网格事实（同时兼容 Canonical frameGrid 与旧版 animationFrameRows/Columns/Count） */
function extractFrameGrid(raw: Record<string, unknown>): SpriteFrameGridFact | undefined {
  const fg = asRecord(raw.frameGrid) ?? asRecord(asRecord(raw.media)?.frameGrid);
  if (fg) {
    const rows = Math.max(1, Math.floor(readNum(fg, "rows") ?? 1));
    const columns = Math.max(1, Math.floor(readNum(fg, "columns") ?? 1));
    const frameCount = Math.max(1, Math.floor(readNum(fg, "frameCount") ?? rows * columns));
    const fps = readNum(fg, "fps");
    if (frameCount > 1 || rows > 1 || columns > 1) {
      return { rows, columns, frameCount, ...(fps ? { fps } : {}) };
    }
  }
  const legacyCols = readNum(raw, "animationFrameColumns");
  const legacyRows = readNum(raw, "animationFrameRows");
  const legacyCount = readNum(raw, "animationFrameCount");
  if (legacyCols && legacyRows && (legacyCols > 1 || legacyRows > 1)) {
    return {
      rows: Math.max(1, Math.floor(legacyRows)),
      columns: Math.max(1, Math.floor(legacyCols)),
      frameCount: Math.max(1, Math.floor(legacyCount ?? legacyCols * legacyRows)),
    };
  }
  return undefined;
}

/**
 * 将网页版 ProjectCanvasPayload 中的 `canvasElements` 与正交存储的 `desktopElements`
 * 无损归一化为桌面端 CanonicalCanvasElement[]，同时收集全部引用的云端媒体 URL 供后台批量签名与本地 CAS 预热。
 */
export function normalizeWebCanvasToCanonical(params: {
  readonly cloudProjectId: string;
  readonly title: string;
  readonly cloudRevision: number;
  readonly rawElements: readonly Record<string, unknown>[];
  /** 从 `data.desktopElements` 读取的桌面研发扩展节点（document/table/scene-entry） */
  readonly rawDesktopElements?: readonly Record<string, unknown>[];
  /** 本地已知的 `${cloudUrlOrAssetId} -> localCasSha256` 映射表，命中即直接绑定 0ms 本地哈希 */
  readonly lookupLocalCasSha256?: (urlOrAssetId: string) => string | undefined;
  readonly boardIdOverride?: string;
}): {
  readonly board: CanonicalCanvasBoard;
  readonly mediaRefs: readonly ExtractedCloudMediaRef[];
  readonly elementCounts: NonNullable<SharedCloudCanvasProjectSummary["elementCounts"]>;
} {
  // 合并标准网页节点与正交桌面扩展节点（对 rawDesktopElements 按 id 去重并仅接纳已登记桌面节点类型）
  const seenIds = new Set<string>();
  const combinedRawElements: Record<string, unknown>[] = [];
  for (const item of params.rawElements) {
    const id = readStr(item, "id");
    if (id) seenIds.add(id);
    combinedRawElements.push(item);
  }
  for (const dItem of params.rawDesktopElements ?? []) {
    if (!dItem || typeof dItem !== "object") continue;
    const dType = dItem.type;
    if (dType !== "document" && dType !== "table" && dType !== "scene-entry") continue;
    const id = readStr(dItem, "id");
    if (id && seenIds.has(id)) continue;
    if (id) seenIds.add(id);
    combinedRawElements.push(dItem);
  }

  // 1. 先扫描所有 group 节点的 childElementIds，反向建立 childId -> parentGroupId 映射
  const parentGroupByChildId = new Map<string, string>();
  for (const item of combinedRawElements) {
    if (item.type !== "group") continue;
    const gid = readStr(item, "id");
    const groupMeta = asRecord(item.group) ?? asRecord(item.payload);
    const children = groupMeta?.childElementIds;
    if (gid && Array.isArray(children)) {
      for (const cid of children) {
        if (typeof cid === "string" && cid.trim()) {
          parentGroupByChildId.set(cid.trim(), gid);
        }
      }
    }
  }

  const elements: CanonicalCanvasElement[] = [];
  const mediaRefs: ExtractedCloudMediaRef[] = [];
  let images = 0;
  let animations = 0;
  let audio = 0;
  let spine = 0;
  let characters = 0;
  let uiAndMaps = 0;

  for (let idx = 0; idx < combinedRawElements.length; idx += 1) {
    const rec = combinedRawElements[idx];
    if (!rec || typeof rec !== "object") continue;
    const rawType = rec.type;
    if (!isRegisteredCanvasNodeType(rawType)) {
      throw new Error(
        `Fail-Closed: Cloud project "${params.cloudProjectId}" contains unregistered node type "${String(rawType)}"`,
      );
    }

    const id = readStr(rec, "id") ?? `cloud_node_${idx}`;
    const title =
      readStr(rec, "title") ??
      readStr(rec, "name") ??
      readStr(asRecord(rec.characterReskin), "templateTitle") ??
      readStr(asRecord(rec.paperdoll), "title") ??
      readStr(asRecord(rec.workflowNode), "title");

    const primaryUrl = extractPrimaryCloudMediaUrl(rec);
    const thumbUrl = extractThumbCloudMediaUrl(rec);
    const assetId =
      readStr(rec, "assetId") ??
      readStr(rec, "asset_id") ??
      readStr(asRecord(rec.media), "cloudAssetId");
    const existingLocalSha =
      readStr(rec, "localCasSha256") ??
      (assetId ? params.lookupLocalCasSha256?.(assetId) : undefined) ??
      (primaryUrl ? params.lookupLocalCasSha256?.(primaryUrl) : undefined);

    if (primaryUrl) {
      mediaRefs.push({
        elementId: id,
        ...(assetId ? { assetId } : {}),
        url: primaryUrl,
        isThumbnail: false,
        ...(readStr(rec, "mimeType") ? { expectedMimeType: readStr(rec, "mimeType") } : {}),
      });
    }
    if (thumbUrl && thumbUrl !== primaryUrl) {
      mediaRefs.push({
        elementId: id,
        url: thumbUrl,
        isThumbnail: true,
      });
    }

    // 针对角色工作区与多层图层，额外收集其内部子动作/子图层媒体引用以便后台一并预热入本地 CAS
    if (rawType === "character-reskin-node") {
      const actions = asRecord(asRecord(rec.characterReskin)?.actions);
      if (actions) {
        for (const slotVal of Object.values(actions)) {
          const slot = asRecord(slotVal);
          const versions = Array.isArray(slot?.versions) ? slot.versions : [];
          const activeIdx = Math.max(0, Math.floor(readNum(slot, "activeVersionIndex") ?? versions.length - 1));
          const activeVer = asRecord(versions[activeIdx] ?? versions[versions.length - 1]);
          const actionUrl = readStr(activeVer, "url") ?? readStr(activeVer, "assetUrl");
          if (isFetchableCloudMediaUrl(actionUrl)) {
            mediaRefs.push({ elementId: id, url: actionUrl, isThumbnail: false });
          }
        }
      }
    } else if (rawType === "layered-image-node") {
      const layers = asRecord(rec.layeredImage)?.layers;
      if (Array.isArray(layers)) {
        for (const layerVal of layers) {
          const layer = asRecord(layerVal);
          const layerUrl = readStr(asRecord(layer?.asset), "url");
          if (isFetchableCloudMediaUrl(layerUrl)) {
            mediaRefs.push({ elementId: id, url: layerUrl, isThumbnail: false });
          }
        }
      }
    }

    const parentGroupId =
      readStr(rec, "parentGroupId") ??
      readStr(rec, "groupId") ??
      parentGroupByChildId.get(id);
    const promptExcerpt = extractPromptExcerpt(rec);

    const base = {
      id,
      ...(title ? { title } : {}),
      x: readNum(rec, "x") ?? (idx % 5) * 260,
      y: readNum(rec, "y") ?? Math.floor(idx / 5) * 260,
      width: Math.max(48, readNum(rec, "width") ?? 220),
      height: Math.max(48, readNum(rec, "height") ?? 220),
      ...(readNum(rec, "zIndex") !== undefined ? { zIndex: readNum(rec, "zIndex") } : {}),
      ...(Boolean(rec.hidden ?? rec.isHidden) ? { hidden: true } : {}),
      ...(Boolean(rec.locked ?? rec.isLocked) ? { locked: true } : {}),
      ...(parentGroupId ? { parentGroupId } : {}),
      ...(existingLocalSha ? { localCasSha256: existingLocalSha } : {}),
      ...(primaryUrl ? { cloudMediaUrl: primaryUrl } : {}),
      ...(thumbUrl ? { cloudThumbUrl: thumbUrl } : {}),
      ...(promptExcerpt ? { promptExcerpt } : {}),
    };

    if (rawType === "image") {
      const mediaObj = asRecord(rec.media);
      const presObj = asRecord(rec.presentation);
      const frameGrid = extractFrameGrid(rec);
      const isAnimated =
        mediaObj?.kind === "animated-image" ||
        rec.mediaKind === "animated-image" ||
        rec.mimeType === "image/gif" ||
        (readNum(rec, "animationFrameCount") ?? 0) > 1 ||
        Boolean(frameGrid);
      const isPixel =
        presObj?.sampling === "nearest" ||
        rec.renderingMode === "pixelated" ||
        rec.isPixelSource === true;

      if (isAnimated) animations += 1;
      else images += 1;

      const imgNode: CanvasImageNode = {
        ...base,
        type: "image",
        media: {
          kind: isAnimated ? "animated-image" : "static-image",
          ...(assetId ? { cloudAssetId: assetId } : {}),
          revision:
            readNum(mediaObj, "revision") ??
            (Number.parseInt(String(rec.mediaRevision ?? "1"), 10) || 1),
          naturalWidth: Math.max(
            1,
            readNum(mediaObj, "naturalWidth") ?? readNum(rec, "naturalWidth") ?? base.width,
          ),
          naturalHeight: Math.max(
            1,
            readNum(mediaObj, "naturalHeight") ?? readNum(rec, "naturalHeight") ?? base.height,
          ),
          ...(frameGrid ? { frameGrid } : {}),
        },
        presentation: {
          sampling: isPixel ? "nearest" : "linear",
        },
      };
      elements.push(imgNode);
      continue;
    }

    if (rawType === "document") {
      const docObj = asRecord(rec.document);
      const wb = asRecord(rec.workspaceBinding);
      elements.push({
        ...base,
        type: "document",
        document: {
          schemaVersion: 1,
          ...(readStr(docObj, "readonlyPreviewExcerpt")
            ? { readonlyPreviewExcerpt: readStr(docObj, "readonlyPreviewExcerpt") }
            : {}),
          ...(readNum(docObj, "wordCount") !== undefined
            ? { wordCount: readNum(docObj, "wordCount") }
            : {}),
        },
        workspaceBinding: {
          schemaVersion: 1,
          relativePath: readStr(wb, "relativePath") ?? `design/${id}.md`,
          ...(readStr(wb, "syncedSha256") ? { syncedSha256: readStr(wb, "syncedSha256") } : {}),
        },
      });
      continue;
    }

    if (rawType === "table") {
      const tblObj = asRecord(rec.table);
      const wb = asRecord(rec.workspaceBinding);
      elements.push({
        ...base,
        type: "table",
        table: {
          schemaVersion: 1,
          columnCount: readNum(tblObj, "columnCount") ?? 3,
          rowCount: readNum(tblObj, "rowCount") ?? 0,
          ...(readStr(tblObj, "derivedCsvPath")
            ? { derivedCsvPath: readStr(tblObj, "derivedCsvPath") }
            : {}),
        },
        workspaceBinding: {
          schemaVersion: 1,
          relativePath: readStr(wb, "relativePath") ?? `data/${id}.table.json`,
          ...(readStr(wb, "syncedSha256") ? { syncedSha256: readStr(wb, "syncedSha256") } : {}),
        },
      });
      continue;
    }

    if (rawType === "scene-entry") {
      const seObj = asRecord(rec.sceneEntry);
      elements.push({
        ...base,
        type: "scene-entry",
        sceneEntry: {
          schemaVersion: 1,
          engine: seObj?.engine === "web" ? "web" : "godot",
          targetPath: readStr(seObj, "targetPath") ?? "res://scenes/main.tscn",
        },
      });
      continue;
    }

    // 统计其余 15 种网页端标准节点分类
    if (rawType === "audio") audio += 1;
    else if (rawType === "spine") spine += 1;
    else if (rawType === "character-reskin-node" || rawType === "paperdoll-node") characters += 1;
    else if (rawType === "ui" || rawType === "map" || rawType === "layered-image-node") uiAndMaps += 1;
    else if (
      rawType === "video" ||
      rawType === "animation-node" ||
      rawType === "local-animation-node"
    ) {
      animations += 1;
    }

    // 保留完整原始网页端字段进入 payload，确保双向写回云端时零字段丢失
    const preservedPayload =
      asRecord(rec.payload) && !("mimeType" in rec)
        ? { ...(rec.payload as Record<string, unknown>) }
        : { ...rec };

    elements.push({
      ...base,
      type: rawType,
      payload: preservedPayload,
    });
  }

  const cleanSlug = params.cloudProjectId.replace(/[^a-zA-Z0-9_-]/gu, "").slice(0, 28) || "board";
  const boardId = params.boardIdOverride ?? `cloud_${cleanSlug}`;

  return {
    board: {
      format: "meowa-canonical-canvas",
      schemaVersion: 1,
      id: boardId,
      title: params.title,
      revision: Math.max(1, params.cloudRevision || 1),
      cloudProjectId: params.cloudProjectId,
      cloudRevision: params.cloudRevision,
      cloudSyncState: "synced",
      elements,
    },
    mediaRefs,
    elementCounts: {
      total: elements.filter((e) => e.type !== "group").length,
      images,
      animations,
      audio,
      spine,
      characters,
      uiAndMaps,
    },
  };
}

/**
 * 将桌面端编辑后的 CanonicalCanvasBoard 反向投影为网页端 `PUT /api/projects/:id/canvas` 所需结构：
 * - `webElements` 严格仅包含网页端已登记的合法节点类型（写入 `data.canvasElements`）；
 * - `desktopElements` 承载桌面专属扩展节点（document/table/scene-entry，写入正交键 `data.desktopElements`），
 *   彻底避免网页端 InfiniteCanvas 落入默认图片分支渲染裂图且完全符合 canvas_component_classification.md 规范；
 * - 自动合并已完成后台上传的 `cloudAssetIdBySha256` 以通过服务端 `_validate_canvas_media_references` 校验。
 */
export function projectCanonicalBoardToWebElements(
  board: CanonicalCanvasBoard,
  resolvedCloudAssetBySha256?: ReadonlyMap<
    string,
    { readonly assetId: string; readonly url?: string; readonly mimeType?: string }
  >,
): {
  readonly webElements: readonly Record<string, unknown>[];
  readonly desktopElements: readonly Record<string, unknown>[];
  readonly pendingLocalElementIds: readonly string[];
} {
  const childrenByGroupId = new Map<string, string[]>();
  for (const el of board.elements) {
    if (el.parentGroupId) {
      const arr = childrenByGroupId.get(el.parentGroupId) ?? [];
      arr.push(el.id);
      childrenByGroupId.set(el.parentGroupId, arr);
    }
  }

  const webElements: Record<string, unknown>[] = [];
  const desktopElements: Record<string, unknown>[] = [];
  const pendingLocalElementIds: string[] = [];

  for (const el of board.elements) {
    const resolvedFromCas = el.localCasSha256
      ? resolvedCloudAssetBySha256?.get(el.localCasSha256)
      : undefined;

    if (el.type === "image") {
      const assetId = resolvedFromCas?.assetId ?? el.media.cloudAssetId;
      const mediaUrl =
        resolvedFromCas?.url ??
        el.cloudMediaUrl ??
        (assetId ? `/api/project-assets/${encodeURIComponent(assetId)}/download` : undefined);

      // 满足后端 projects.py:2283 校验：未获得云端持久化 assetId/URL 的新本地图片暂缓入云快照，等后台上传完成后自动补齐
      if (!assetId && !isFetchableCloudMediaUrl(mediaUrl)) {
        pendingLocalElementIds.push(el.id);
        continue;
      }

      webElements.push({
        id: el.id,
        type: "image",
        ...(el.title ? { name: el.title, title: el.title } : {}),
        x: el.x,
        y: el.y,
        width: el.width,
        height: el.height,
        naturalWidth: el.media.naturalWidth,
        naturalHeight: el.media.naturalHeight,
        mimeType: resolvedFromCas?.mimeType ?? "image/png",
        ...(assetId ? { assetId } : {}),
        ...(mediaUrl ? { content: mediaUrl, downloadUrl: mediaUrl } : {}),
        ...(el.cloudThumbUrl ? { thumbUrl: el.cloudThumbUrl } : {}),
        mediaKind: el.media.kind,
        mediaRevision: String(el.media.revision),
        renderingMode: el.presentation.sampling === "nearest" ? "pixelated" : "smooth",
        isPixelSource: el.presentation.sampling === "nearest",
        ...(el.media.frameGrid ? { frameGrid: el.media.frameGrid } : {}),
        ...(el.hidden ? { isHidden: true } : {}),
        ...(el.locked ? { isLocked: true } : {}),
      });
      continue;
    }

    if (el.type === "group") {
      webElements.push({
        ...el.payload,
        id: el.id,
        type: "group",
        ...(el.title ? { name: el.title, title: el.title } : {}),
        x: el.x,
        y: el.y,
        width: el.width,
        height: el.height,
        mimeType: "application/x-meowa-group",
        group: {
          ...(asRecord(el.payload.group) ?? {}),
          childElementIds: childrenByGroupId.get(el.id) ?? [],
        },
      });
      continue;
    }

    if (el.type === "document" || el.type === "table" || el.type === "scene-entry") {
      // 桌面研发扩展节点严禁混入 data.canvasElements（防网页端渲染裂图），统一归入正交键 data.desktopElements；
      // 同时执行公开分享隐私脱敏：剥离大段未脱敏 GDD 摘要（readonlyPreviewExcerpt）并拦截任何宿主机绝对路径
      const safeCommon: Record<string, unknown> = {
        id: el.id,
        type: el.type,
        ...(el.title ? { title: el.title.slice(0, 120) } : {}),
        x: el.x,
        y: el.y,
        width: el.width,
        height: el.height,
        ...(el.zIndex !== undefined ? { zIndex: el.zIndex } : {}),
        ...(el.hidden ? { hidden: true } : {}),
        ...(el.locked ? { locked: true } : {}),
        ...(el.parentGroupId ? { parentGroupId: el.parentGroupId } : {}),
        mimeType: "application/x-meowa-studio-node",
      };

      if (el.type === "document") {
        const safeRel = sanitizeWorkspaceRelativePathForCloud(el.workspaceBinding.relativePath);
        desktopElements.push({
          ...safeCommon,
          document: {
            schemaVersion: 1,
            ...(el.document.wordCount !== undefined ? { wordCount: el.document.wordCount } : {}),
          },
          ...(safeRel
            ? {
                workspaceBinding: {
                  schemaVersion: 1,
                  relativePath: safeRel,
                  ...(el.workspaceBinding.syncedSha256
                    ? { syncedSha256: el.workspaceBinding.syncedSha256 }
                    : {}),
                },
              }
            : {}),
        });
      } else if (el.type === "table") {
        const safeRel = sanitizeWorkspaceRelativePathForCloud(el.workspaceBinding.relativePath);
        const safeCsv = sanitizeWorkspaceRelativePathForCloud(el.table.derivedCsvPath);
        desktopElements.push({
          ...safeCommon,
          table: {
            schemaVersion: 1,
            columnCount: el.table.columnCount,
            rowCount: el.table.rowCount,
            ...(safeCsv ? { derivedCsvPath: safeCsv } : {}),
          },
          ...(safeRel
            ? {
                workspaceBinding: {
                  schemaVersion: 1,
                  relativePath: safeRel,
                  ...(el.workspaceBinding.syncedSha256
                    ? { syncedSha256: el.workspaceBinding.syncedSha256 }
                    : {}),
                },
              }
            : {}),
        });
      } else {
        const safeTarget = sanitizeWorkspaceRelativePathForCloud(el.sceneEntry.targetPath, true);
        desktopElements.push({
          ...safeCommon,
          sceneEntry: {
            schemaVersion: 1,
            engine: el.sceneEntry.engine,
            targetPath:
              safeTarget ?? (el.sceneEntry.engine === "web" ? "index.html" : "res://scenes/main.tscn"),
          },
        });
      }
      continue;
    }

    // 其余网页端标准节点（audio / video / spine / ui / map / character-reskin-node / paperdoll-node 等）
    const basePayload = { ...el.payload };
    const assetId =
      resolvedFromCas?.assetId ??
      readStr(basePayload, "assetId") ??
      readStr(basePayload, "asset_id");
    const mediaUrl = resolvedFromCas?.url ?? el.cloudMediaUrl;

    if (
      (el.type === "audio" || el.type === "video" || el.type === "spine") &&
      !assetId &&
      !isFetchableCloudMediaUrl(mediaUrl) &&
      !isFetchableCloudMediaUrl(readStr(basePayload, "audioUrl")) &&
      !isFetchableCloudMediaUrl(readStr(basePayload, "videoUrl")) &&
      !isFetchableCloudMediaUrl(readStr(basePayload, "downloadUrl")) &&
      !isFetchableCloudMediaUrl(readStr(basePayload, "content")) &&
      !isFetchableCloudMediaUrl(readStr(basePayload, "url"))
    ) {
      pendingLocalElementIds.push(el.id);
      continue;
    }

    webElements.push({
      ...basePayload,
      id: el.id,
      type: el.type,
      ...(el.title ? { name: el.title, title: el.title } : {}),
      x: el.x,
      y: el.y,
      width: el.width,
      height: el.height,
      mimeType:
        readStr(basePayload, "mimeType") ??
        (el.type === "audio"
          ? "audio/wav"
          : el.type === "video"
            ? "video/mp4"
            : el.type === "spine"
              ? "application/zip"
              : "application/json"),
      ...(assetId ? { assetId } : {}),
      ...(mediaUrl && el.type === "audio" && !basePayload.audioUrl ? { audioUrl: mediaUrl } : {}),
      ...(mediaUrl && el.type === "spine" && !basePayload.downloadUrl
        ? { downloadUrl: mediaUrl }
        : {}),
      ...(el.hidden ? { isHidden: true } : {}),
      ...(el.locked ? { isLocked: true } : {}),
    });
  }

  return { webElements, desktopElements, pendingLocalElementIds };
}

/**
 * 从已缓存的云画布板中提取供左侧栏「资产库（AssetLibraryView）」与 Agent 搜索使用的扁平化资产条目
 */
export function extractAssetLibraryItemsFromBoard(params: {
  readonly cloudProjectId: string;
  readonly cloudProjectTitle: string;
  readonly board: CanonicalCanvasBoard;
  readonly updatedAtMs: number;
}): readonly SharedCloudAssetLibraryItem[] {
  const groupTitleById = new Map<string, string>();
  for (const el of params.board.elements) {
    if (el.type === "group" && el.title) {
      groupTitleById.set(el.id, el.title);
    }
  }

  const out: SharedCloudAssetLibraryItem[] = [];
  for (const el of params.board.elements) {
    if (
      el.type === "group" ||
      el.type === "document" ||
      el.type === "table" ||
      el.type === "scene-entry" ||
      el.type === "workflow-node" ||
      el.type === "seedance-frame-node"
    ) {
      continue;
    }

    const groupTitle = el.parentGroupId ? groupTitleById.get(el.parentGroupId) : undefined;
    if (el.type === "image") {
      const isAnim = el.media.kind === "animated-image" || Boolean(el.media.frameGrid);
      out.push({
        id: `${params.cloudProjectId}::${el.id}`,
        cloudProjectId: params.cloudProjectId,
        cloudProjectTitle: params.cloudProjectTitle,
        elementId: el.id,
        category: isAnim ? "animation" : "image",
        nodeType: "image",
        title: el.title ?? (isAnim ? `Sprite Anim ${el.id}` : `Image ${el.id}`),
        mimeType: "image/png",
        width: el.media.naturalWidth,
        height: el.media.naturalHeight,
        ...(el.media.frameGrid ? { frameCount: el.media.frameGrid.frameCount } : {}),
        sampling: el.presentation.sampling,
        ...(el.promptExcerpt ? { promptExcerpt: el.promptExcerpt } : {}),
        ...(groupTitle ? { groupTitle } : {}),
        ...(el.localCasSha256 ? { localCasSha256: el.localCasSha256 } : {}),
        ...(el.cloudMediaUrl
          ? { cloudMediaUrl: el.cloudMediaUrl }
          : el.media.cloudAssetId
            ? { cloudMediaUrl: `/api/project-assets/${encodeURIComponent(el.media.cloudAssetId)}/download` }
            : {}),
        ...(el.cloudThumbUrl ? { cloudThumbUrl: el.cloudThumbUrl } : {}),
        updatedAtMs: params.updatedAtMs,
      });
      continue;
    }

    let category: SharedCloudAssetLibraryItem["category"] = "image";
    if (el.type === "audio") category = "audio";
    else if (el.type === "spine") category = "spine";
    else if (el.type === "character-reskin-node" || el.type === "paperdoll-node") {
      category = "character";
    } else if (el.type === "ui" || el.type === "map" || el.type === "layered-image-node") {
      category = "ui-map";
    } else {
      category = "animation";
    }

    const durationSeconds = readNum(el.payload, "durationSeconds");
    const mimeType =
      readStr(el.payload, "mimeType") ??
      (el.type === "audio" ? "audio/wav" : el.type === "spine" ? "application/zip" : "image/png");

    out.push({
      id: `${params.cloudProjectId}::${el.id}`,
      cloudProjectId: params.cloudProjectId,
      cloudProjectTitle: params.cloudProjectTitle,
      elementId: el.id,
      category,
      nodeType: el.type,
      title: el.title ?? `${el.type} (${el.id})`,
      mimeType,
      width: readNum(el.payload, "naturalWidth") ?? el.width,
      height: readNum(el.payload, "naturalHeight") ?? el.height,
      ...(durationSeconds !== undefined ? { durationSeconds } : {}),
      ...(el.promptExcerpt ? { promptExcerpt: el.promptExcerpt } : {}),
      ...(groupTitle ? { groupTitle } : {}),
      ...(el.localCasSha256 ? { localCasSha256: el.localCasSha256 } : {}),
      ...(el.cloudMediaUrl ? { cloudMediaUrl: el.cloudMediaUrl } : {}),
      ...(el.cloudThumbUrl ? { cloudThumbUrl: el.cloudThumbUrl } : {}),
      updatedAtMs: params.updatedAtMs,
    });
  }
  return out;
}
