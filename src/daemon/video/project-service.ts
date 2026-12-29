// 视频工程持久化管理与不可变 RenderManifest 冻结服务（VideoProjectService）
// 严格遵循 v2.0 架构红线：
// 1. 轻量脚本存于 .meowa/videos/<slug>/，全部写操作经 WorkspaceWriteCoordinator 落盘并支持四步 Undo；
// 2. 渲染前冻结所有可变 URI（canvas:// / slot:// / workspace:// / cas://）至只读不可变包
//    .meowa/local/video/render-inputs/<manifestSha256>/，渲染期零回查动态状态、零接触 Daemon 凭证；
// 3. 正式交付（1080p/1440p）硬阻断 placeholder 槽位；缺失目标语种录屏时严禁静默回退中文。

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  applyVideoProjectPatch,
  assertSafeLocaleCode,
  assertSafeVideoSlug,
  assertVideoProjectSecurity,
  buildDefaultGameTrailerShotPlan,
  compileTracksForLocale,
  computeStableJsonSha256,
  createDefaultVideoProject,
  parseVideoAssetUri,
  type FrozenRenderAsset,
  type LocaleOverlayDocument,
  type PerformanceSpecDocument,
  type RenderManifest,
  type ShotPlanDocument,
  type SlotRegistryDocument,
  type VideoProjectDocument,
  type VideoProjectPatchOp,
  type VideoQualityPreset,
} from "@meowa/video-core";
import type { CanonicalCanvasElement } from "../../shared/canvas-contract.js";
import type { ProjectState } from "../../shared/contracts.js";
import { PROJECT_PATHS } from "../../shared/project-layout.js";
import type { CanvasWorkspaceService } from "../canvas/canvas-service.js";
import type { ImmutableCasStore } from "../infra/safe-fs.js";
import {
  assertRealPathInsideWorkspace,
  computeSha256Hex,
  type AtomicFileWriteSpec,
  type WorkspaceWriteCoordinator,
} from "../workspace/write-coordinator.js";

export interface LoadedVideoProjectBundle {
  readonly project: VideoProjectDocument;
  readonly shotPlan: ShotPlanDocument;
  readonly performance: PerformanceSpecDocument;
  readonly slots: SlotRegistryDocument;
  readonly overlays: Readonly<Record<string, LocaleOverlayDocument>>;
  readonly staleAssets: ReadonlyArray<{
    readonly uri: string;
    readonly pinnedSha256: string;
    readonly currentSha256: string;
  }>;
}

export interface VideoProjectSummary {
  readonly slug: string;
  readonly title: string;
  readonly revision: number;
  readonly locales: readonly string[];
  readonly provenance: VideoProjectDocument["provenance"];
  readonly updatedAt: string;
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
};

function resolveQualityDimensions(quality: VideoQualityPreset): { readonly width: number; readonly height: number } {
  if (quality === "1440p") return { width: 2560, height: 1440 };
  if (quality === "1080p") return { width: 1920, height: 1080 };
  return { width: 1280, height: 720 };
}

function inferExtFromBytesOrPath(filePath: string | null, bytes: Buffer): string {
  if (filePath) {
    const ext = path.extname(filePath).toLowerCase();
    if (ext && MIME_BY_EXT[ext]) return ext;
  }
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return ".png";
  }
  if (bytes.length >= 4 && bytes.subarray(0, 4).toString("ascii") === "RIFF") {
    return ".wav";
  }
  if (bytes.length >= 8 && bytes.subarray(4, 8).toString("ascii") === "ftyp") {
    return ".mp4";
  }
  return ".bin";
}

export class VideoProjectService {
  constructor(
    private readonly coordinator: WorkspaceWriteCoordinator,
    private readonly canvasService: CanvasWorkspaceService,
    private readonly cas: ImmutableCasStore,
    private readonly onWorkspaceMutated?: (
      project: ProjectState,
      changedPaths: readonly string[],
    ) => Promise<void> | void,
  ) {}

  videoDirRelative(slug: string): string {
    return `${PROJECT_PATHS.videosDir}/${assertSafeVideoSlug(slug)}`;
  }

  videoLocalWorkDirAbsolute(project: ProjectState, slug: string): string {
    return path.join(project.workspacePath, PROJECT_PATHS.videoLocalWorkDir, assertSafeVideoSlug(slug));
  }

  /** 列出当前工程内所有声明式视频工程摘要 */
  async listVideoProjects(project: ProjectState): Promise<readonly VideoProjectSummary[]> {
    const root = path.join(project.workspacePath, PROJECT_PATHS.videosDir);
    if (!existsSync(root)) return [];
    const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
    const out: VideoProjectSummary[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const projPath = path.join(root, entry.name, "project.json");
      if (!existsSync(projPath)) continue;
      try {
        const doc = JSON.parse(await readFile(projPath, "utf8")) as VideoProjectDocument;
        out.push({
          slug: doc.slug || entry.name,
          title: doc.title || entry.name,
          revision: doc.revision ?? 1,
          locales: doc.locales ?? ["zh-CN"],
          provenance: doc.provenance ?? "showcase",
          updatedAt: doc.updatedAt ?? new Date(0).toISOString(),
        });
      } catch {
        // 忽略损坏目录
      }
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /** 初始化新视频工程（走 WorkspaceWriteCoordinator，天然带 .meowa/.gdignore 与 Undo 保护） */
  async initVideoProject(
    project: ProjectState,
    params: {
      readonly slug: string;
      readonly title: string;
      readonly provenance?: VideoProjectDocument["provenance"];
      readonly auditProfile?: "ui-strict" | "game-pv";
      readonly totalSeconds?: number;
      readonly capabilityTier?: "L0" | "L1" | "L2" | "L3";
    },
  ): Promise<LoadedVideoProjectBundle> {
    const slug = assertSafeVideoSlug(params.slug);
    const relBase = this.videoDirRelative(slug);
    const absProjFile = path.join(project.workspacePath, relBase, "project.json");
    if (existsSync(absProjFile)) {
      return this.loadVideoProject(project, slug);
    }

    const doc = createDefaultVideoProject({
      slug,
      title: params.title,
      provenance: params.provenance,
      auditProfile: params.auditProfile,
    });
    const shotPlan = buildDefaultGameTrailerShotPlan({
      title: params.title,
      tier: params.capabilityTier ?? "L0",
      fps: doc.video.fps,
      totalSeconds: params.totalSeconds ?? 30,
    });
    const performance: PerformanceSpecDocument = { schemaVersion: 1, profiles: {} };
    const slots: SlotRegistryDocument = { schemaVersion: 1, slots: {} };
    const enOverlay: LocaleOverlayDocument = {
      schemaVersion: 1,
      locale: "en",
      title: params.title,
      localeChannels: {
        uiLocale: "en",
        captureLocale: "en",
        captionLocale: "en",
      },
      timingMode: params.auditProfile === "ui-strict" ? "fit-content" : "fixed-duration",
      assetOverrides: {},
      clipOverrides: {},
    };

    const files: AtomicFileWriteSpec[] = [
      { relativePath: `${relBase}/project.json`, content: `${JSON.stringify(doc, null, 2)}\n` },
      { relativePath: `${relBase}/shot-plan.json`, content: `${JSON.stringify(shotPlan, null, 2)}\n` },
      { relativePath: `${relBase}/performance.json`, content: `${JSON.stringify(performance, null, 2)}\n` },
      { relativePath: `${relBase}/slots.json`, content: `${JSON.stringify(slots, null, 2)}\n` },
      { relativePath: `${relBase}/locales/en.json`, content: `${JSON.stringify(enOverlay, null, 2)}\n` },
    ];
    await this.coordinator.writeBatchAtomically(project.workspacePath, files);
    await this.onWorkspaceMutated?.(
      project,
      files.map((f) => f.relativePath),
    );
    return this.loadVideoProject(project, slug);
  }

  /** 读取完整视频工程束并检测引用的画布/工作区素材是否已发生变更 */
  async loadVideoProject(project: ProjectState, rawSlug: string): Promise<LoadedVideoProjectBundle> {
    const slug = assertSafeVideoSlug(rawSlug);
    const dir = path.join(project.workspacePath, this.videoDirRelative(slug));
    const projFile = path.join(dir, "project.json");
    if (!existsSync(projFile)) {
      throw new Error(`找不到视频工程 "${slug}"`);
    }

    const doc = JSON.parse(await readFile(projFile, "utf8")) as VideoProjectDocument;
    assertVideoProjectSecurity(doc);

    const shotPlan: ShotPlanDocument = existsSync(path.join(dir, "shot-plan.json"))
      ? (JSON.parse(await readFile(path.join(dir, "shot-plan.json"), "utf8")) as ShotPlanDocument)
      : buildDefaultGameTrailerShotPlan({ title: doc.title, tier: "L0", fps: doc.video.fps });
    const performance: PerformanceSpecDocument = existsSync(path.join(dir, "performance.json"))
      ? (JSON.parse(await readFile(path.join(dir, "performance.json"), "utf8")) as PerformanceSpecDocument)
      : { schemaVersion: 1, profiles: {} };
    const slots: SlotRegistryDocument = existsSync(path.join(dir, "slots.json"))
      ? (JSON.parse(await readFile(path.join(dir, "slots.json"), "utf8")) as SlotRegistryDocument)
      : { schemaVersion: 1, slots: {} };

    const overlays: Record<string, LocaleOverlayDocument> = {};
    const localesDir = path.join(dir, "locales");
    if (existsSync(localesDir)) {
      const files = await readdir(localesDir).catch(() => []);
      for (const f of files) {
        if (!f.endsWith(".json")) continue;
        const parsed = JSON.parse(
          await readFile(path.join(localesDir, f), "utf8"),
        ) as LocaleOverlayDocument;
        overlays[parsed.locale || f.slice(0, -5)] = parsed;
      }
    }

    const staleAssets = await this.#detectStaleAssets(project, slots, performance);
    return { project: doc, shotPlan, performance, slots, overlays, staleAssets };
  }

  /** 携带 expectedRevision 乐观锁提交声明式修改，经 WorkspaceWriteCoordinator 原子落盘 */
  async patchVideoProject(
    project: ProjectState,
    params: {
      readonly slug: string;
      readonly expectedRevision: number;
      readonly ops: readonly VideoProjectPatchOp[];
    },
  ): Promise<LoadedVideoProjectBundle> {
    const slug = assertSafeVideoSlug(params.slug);
    const current = await this.loadVideoProject(project, slug);
    const next = applyVideoProjectPatch({
      project: current.project,
      shotPlan: current.shotPlan,
      performance: current.performance,
      slots: current.slots,
      overlays: current.overlays,
      expectedRevision: params.expectedRevision,
      ops: params.ops,
    });

    const relBase = this.videoDirRelative(slug);
    const files: AtomicFileWriteSpec[] = [
      { relativePath: `${relBase}/project.json`, content: `${JSON.stringify(next.project, null, 2)}\n` },
      { relativePath: `${relBase}/shot-plan.json`, content: `${JSON.stringify(next.shotPlan, null, 2)}\n` },
      { relativePath: `${relBase}/performance.json`, content: `${JSON.stringify(next.performance, null, 2)}\n` },
      { relativePath: `${relBase}/slots.json`, content: `${JSON.stringify(next.slots, null, 2)}\n` },
    ];
    for (const [locale, overlay] of Object.entries(next.overlays)) {
      assertSafeLocaleCode(locale);
      files.push({
        relativePath: `${relBase}/locales/${locale}.json`,
        content: `${JSON.stringify(overlay, null, 2)}\n`,
      });
    }

    await this.coordinator.writeBatchAtomically(project.workspacePath, files);
    await this.onWorkspaceMutated?.(
      project,
      files.map((f) => f.relativePath),
    );
    return this.loadVideoProject(project, slug);
  }

  /**
   * 冻结生成单次渲染所需的完全不可变只读输入包（.meowa/local/video/<slug>/render-inputs/<hash>/）：
   * - 将全部 canvas:// / slot:// / workspace:// / cas:// / capture:// 资产物化进独立只读包并记录 sha256；
   * - 正式交付（1080p/1440p）禁止 placeholder 槽位；
   * - 目标语种录屏资产缺失时严禁静默回退默认语种中文录屏（除非显式开启 allowOriginalUiNotice）。
   */
  async freezeRenderManifest(
    project: ProjectState,
    params: {
      readonly slug: string;
      readonly locale: string;
      readonly quality: VideoQualityPreset;
      readonly showCaptions: boolean;
      readonly baseProjectCommitSeq: number;
      readonly seed?: number;
      /** 同批次双语交付共享的固定素材快照，确保中英文画面基础素材完全一致 */
      readonly sharedAssetCache?: Map<string, FrozenRenderAsset & { readonly absSourcePath: string }>;
    },
  ): Promise<{
    readonly manifest: RenderManifest;
    readonly inputBundleDir: string;
  }> {
    const slug = assertSafeVideoSlug(params.slug);
    const locale = assertSafeLocaleCode(params.locale);
    const loaded = await this.loadVideoProject(project, slug);
    const overlay = locale === loaded.project.defaultLocale ? null : loaded.overlays[locale] ?? null;

    if (locale !== loaded.project.defaultLocale && !overlay) {
      throw new Error(`找不到目标语种 "${locale}" 的覆盖包 (.meowa/videos/${slug}/locales/${locale}.json)`);
    }

    // 1. 正式交付（1080p / 1440p）强校验槽位完整度，禁止占位素材混入正式成片
    const isFormalDelivery = params.quality === "1080p" || params.quality === "1440p";
    if (isFormalDelivery && loaded.project.qaPolicy.forbidPlaceholdersInFormalDelivery) {
      for (const slot of Object.values(loaded.slots.slots)) {
        if (slot.state === "placeholder" || slot.state === "empty" || slot.state === "failed") {
          throw new Error(
            `正式交付阻断：槽位 "${slot.id}" 当前状态为 "${slot.state}"（占位或失败素材仅允许用于 720p 草稿）。`,
          );
        }
      }
    }

    // 2. 编译目标语种整数帧轨道
    const compiled = compileTracksForLocale(loaded.project, overlay);

    // 3. 收集全部引用的资产 URI 并严格解析（带 fs.realpath 越界校验）
    const referencedUris = new Set<string>();
    const collectFromUnknown = (val: unknown): void => {
      if (typeof val === "string") {
        if (/^(?:canvas|workspace|cas|slot|capture):\/\//u.test(val)) {
          referencedUris.add(val);
        }
        return;
      }
      if (Array.isArray(val)) {
        for (const item of val) collectFromUnknown(item);
        return;
      }
      if (val && typeof val === "object") {
        for (const v of Object.values(val as Record<string, unknown>)) {
          collectFromUnknown(v);
        }
      }
    };

    collectFromUnknown(compiled.tracks);
    collectFromUnknown(loaded.performance);
    if (loaded.project.brand.logoUri) referencedUris.add(loaded.project.brand.logoUri);

    const dims = resolveQualityDimensions(params.quality);
    const resolvedEntries: Array<{
      readonly uri: string;
      readonly bytes: Buffer;
      readonly sha256: string;
      readonly ext: string;
      readonly mimeType: string;
      readonly sampling: "nearest" | "linear";
      readonly width?: number;
      readonly height?: number;
      readonly frameGrid?: FrozenRenderAsset["frameGrid"];
    }> = [];

    for (const uri of [...referencedUris].sort()) {
      const resolved = await this.#resolveSingleAssetUri(
        project,
        slug,
        uri,
        locale,
        loaded.project.defaultLocale,
        overlay,
        loaded.slots,
        isFormalDelivery,
      );
      resolvedEntries.push(resolved);
    }

    const assetHashes: Record<string, string> = {};
    const frozenAssets: Record<string, FrozenRenderAsset> = {};
    for (const entry of resolvedEntries) {
      assetHashes[entry.uri] = entry.sha256;
      const relBundle = `assets/${entry.sha256.slice(0, 16)}${entry.ext}`;
      frozenAssets[entry.uri] = {
        key: entry.uri,
        sourceUri: entry.uri,
        sha256: entry.sha256,
        bundleRelativePath: relBundle,
        mimeType: entry.mimeType,
        sampling: entry.sampling,
        ...(entry.width !== undefined ? { width: entry.width } : {}),
        ...(entry.height !== undefined ? { height: entry.height } : {}),
        ...(entry.frameGrid ? { frameGrid: entry.frameGrid } : {}),
      };
    }

    const timelineHash = computeStableJsonSha256(compiled.tracks);
    const scriptHash = computeStableJsonSha256({
      project: loaded.project,
      overlay,
      performance: loaded.performance,
      slots: loaded.slots,
    });
    const seed = params.seed ?? 48261;
    const revisionId = `rev_${String(loaded.project.revision).padStart(4, "0")}_${timelineHash.slice(0, 8)}`;

    const manifestBase = {
      schemaVersion: 1 as const,
      projectSlug: slug,
      revisionId,
      projectRevision: loaded.project.revision,
      baseProjectCommitSeq: params.baseProjectCommitSeq,
      templateVersion: "video-compositions@0.1.0",
      runtimeVersion: "4.0.550",
      seed,
      locale,
      quality: params.quality,
      width: dims.width,
      height: dims.height,
      fps: loaded.project.video.fps,
      durationFrames: compiled.totalFrames,
      showCaptions: params.showCaptions,
      background: loaded.project.video.background,
      provenance: loaded.project.provenance,
      brand: loaded.project.brand,
      audioMix: loaded.project.audioMix,
      timelineHash,
      scriptHash,
      assetHashes,
      intentionalFlashSpans: loaded.project.intentionalFlashSpans,
      performance: loaded.performance,
      tracks: compiled.tracks,
      assets: frozenAssets,
    };
    const manifestSha256 = computeStableJsonSha256(manifestBase);
    const manifest: RenderManifest = {
      ...manifestBase,
      manifestId: `mf_${manifestSha256.slice(0, 14)}`,
      manifestSha256,
      createdAt: new Date().toISOString(),
    };

    // 4. 写入只读不可变输入包目录（.meowa/local/video/<slug>/render-inputs/<hash>/）
    const inputBundleDir = path.join(
      this.videoLocalWorkDirAbsolute(project, slug),
      "render-inputs",
      manifestSha256.slice(0, 20),
    );
    const assetsOutDir = path.join(inputBundleDir, "assets");
    await mkdir(assetsOutDir, { recursive: true });

    for (const entry of resolvedEntries) {
      const dest = path.join(inputBundleDir, frozenAssets[entry.uri]!.bundleRelativePath);
      if (!existsSync(dest)) {
        await writeFile(dest, entry.bytes);
      }
    }
    await writeFile(
      path.join(inputBundleDir, "manifest.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
      "utf8",
    );

    return { manifest, inputBundleDir };
  }

  async #resolveSingleAssetUri(
    project: ProjectState,
    slug: string,
    uri: string,
    locale: string,
    defaultLocale: string,
    overlay: LocaleOverlayDocument | null,
    slots: SlotRegistryDocument,
    isFormalDelivery: boolean,
  ): Promise<{
    readonly uri: string;
    readonly bytes: Buffer;
    readonly sha256: string;
    readonly ext: string;
    readonly mimeType: string;
    readonly sampling: "nearest" | "linear";
    readonly width?: number;
    readonly height?: number;
    readonly frameGrid?: FrozenRenderAsset["frameGrid"];
  }> {
    const parsed = parseVideoAssetUri(uri);

    if (parsed.scheme === "slot") {
      const slot = slots.slots[parsed.slotId];
      if (!slot) throw new Error(`找不到槽位 slot://${parsed.slotId}`);
      const targetUri =
        slot.state === "ready" && slot.sourceUri
          ? slot.sourceUri
          : !isFormalDelivery && slot.placeholderUri
            ? slot.placeholderUri
            : null;
      if (!targetUri) {
        throw new Error(`槽位 "${slot.id}" 缺少可用资产（当前状态 ${slot.state}）`);
      }
      const inner = await this.#resolveSingleAssetUri(
        project,
        slug,
        targetUri,
        locale,
        defaultLocale,
        overlay,
        slots,
        isFormalDelivery,
      );
      return {
        ...inner,
        uri,
        sampling: slot.sampling,
        ...(slot.frameGrid ? { frameGrid: slot.frameGrid } : {}),
      };
    }

    if (parsed.scheme === "canvas") {
      const board = await this.canvasService.getBoard(project, parsed.boardId, { readOnly: true });
      const el = board.elements.find((e) => e.id === parsed.elementId);
      if (!el) {
        throw new Error(`找不到画布节点 ${uri}`);
      }
      const bytes = await this.#readCanvasElementBytesOrThrow(project, el, uri);
      const sha256 = computeSha256Hex(bytes);
      const ext = inferExtFromBytesOrPath(el.workspaceBinding?.relativePath ?? null, bytes);
      const sampling =
        el.type === "image" && el.presentation.sampling === "nearest" ? "nearest" : "linear";
      return {
        uri,
        bytes,
        sha256,
        ext,
        mimeType: MIME_BY_EXT[ext] ?? "application/octet-stream",
        sampling,
        ...(el.type === "image"
          ? {
              width: el.media.naturalWidth,
              height: el.media.naturalHeight,
              ...(el.media.frameGrid ? { frameGrid: el.media.frameGrid } : {}),
            }
          : {}),
      };
    }

    if (parsed.scheme === "cas") {
      const raw = await this.cas.readBytes(parsed.sha256).catch(() => null);
      if (!raw) throw new Error(`CAS 池中找不到对象 ${uri}`);
      const bytes = Buffer.from(raw);
      const ext = inferExtFromBytesOrPath(null, bytes);
      return {
        uri,
        bytes,
        sha256: parsed.sha256,
        ext,
        mimeType: MIME_BY_EXT[ext] ?? "application/octet-stream",
        sampling: "linear",
      };
    }

    if (parsed.scheme === "workspace") {
      const { targetFullPath: realFull } = await assertRealPathInsideWorkspace(
        project.workspacePath,
        parsed.relativePath,
      );
      const info = await stat(realFull).catch(() => null);
      if (!info?.isFile()) {
        throw new Error(`工作区文件不存在：${uri}`);
      }
      const bytes = await readFile(realFull);
      const sha256 = computeSha256Hex(bytes);
      const ext = inferExtFromBytesOrPath(realFull, bytes);
      return {
        uri,
        bytes,
        sha256,
        ext,
        mimeType: MIME_BY_EXT[ext] ?? "application/octet-stream",
        sampling: "linear",
      };
    }

    // capture://<assetId>[/<subPath>] —— 严格校验目标语种录屏目录，严禁缺英文录屏时静默回退中文！
    const captureLocale = overlay?.localeChannels.captureLocale ?? locale;
    const captureBase = path.join(this.videoLocalWorkDirAbsolute(project, slug), "captures");
    const targetCaptureDir = path.join(captureBase, captureLocale, parsed.assetId);
    let chosenDir = targetCaptureDir;
    if (!existsSync(chosenDir)) {
      if (captureLocale !== defaultLocale && !overlay?.localeChannels.allowOriginalUiNotice) {
        throw new Error(
          `跨语种防泄露拦截：缺少目标语种 "${captureLocale}" 的录屏资产 "${parsed.assetId}"，严禁静默回退默认语种 "${defaultLocale}"。请先录制 "${captureLocale}" 版本或在覆盖包显式声明 allowOriginalUiNotice=true。`,
        );
      }
      chosenDir = path.join(captureBase, defaultLocale, parsed.assetId);
    }
    const targetFile = path.resolve(chosenDir, parsed.subPath ?? "telemetry.json");
    if (!targetFile.startsWith(path.resolve(chosenDir) + path.sep) && targetFile !== path.resolve(chosenDir)) {
      throw new Error(`非法录屏资产路径越界：${uri}`);
    }
    if (!existsSync(targetFile)) {
      throw new Error(`录屏资产文件不存在：${uri}`);
    }
    const bytes = await readFile(targetFile);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const ext = inferExtFromBytesOrPath(targetFile, bytes);
    return {
      uri,
      bytes,
      sha256,
      ext,
      mimeType: MIME_BY_EXT[ext] ?? "application/octet-stream",
      sampling: "linear",
    };
  }

  async #readCanvasElementBytesOrThrow(
    project: ProjectState,
    el: CanonicalCanvasElement,
    uri: string,
  ): Promise<Buffer> {
    if (el.localCasSha256) {
      const blob = await this.cas.readBytes(el.localCasSha256).catch(() => null);
      if (blob) return Buffer.from(blob);
    }
    const rel = el.workspaceBinding?.relativePath;
    if (rel) {
      const { targetFullPath: full } = await assertRealPathInsideWorkspace(project.workspacePath, rel);
      if (existsSync(full)) return readFile(full);
    }
    throw new Error(`画布节点 ${uri} 尚未物化至本地 CAS 或工作区文件`);
  }

  async #detectStaleAssets(
    project: ProjectState,
    slots: SlotRegistryDocument,
    performance: PerformanceSpecDocument,
  ): Promise<
    ReadonlyArray<{
      readonly uri: string;
      readonly pinnedSha256: string;
      readonly currentSha256: string;
    }>
  > {
    const pairs: Array<{ uri: string; pinnedSha256: string }> = [];
    for (const slot of Object.values(slots.slots)) {
      if (slot.sourceUri && slot.pinnedSha256) {
        pairs.push({ uri: slot.sourceUri, pinnedSha256: slot.pinnedSha256 });
      }
    }
    for (const profile of Object.values(performance.profiles)) {
      if (profile.kind === "stage") {
        for (const layer of profile.layers) {
          if (layer.pinnedSha256) {
            pairs.push({ uri: layer.sourceUri, pinnedSha256: layer.pinnedSha256 });
          }
        }
      } else if (profile.pinnedSha256) {
        pairs.push({ uri: profile.sourceUri, pinnedSha256: profile.pinnedSha256 });
      }
    }

    const stale: Array<{ uri: string; pinnedSha256: string; currentSha256: string }> = [];
    for (const pair of pairs) {
      try {
        const parsed = parseVideoAssetUri(pair.uri);
        let currentHash: string | null = null;
        if (parsed.scheme === "canvas") {
          const board = await this.canvasService.getBoard(project, parsed.boardId, { readOnly: true });
          const el = board.elements.find((e) => e.id === parsed.elementId);
          if (el?.localCasSha256) {
            currentHash = el.localCasSha256;
          } else if (el?.workspaceBinding?.relativePath) {
            const { targetFullPath: full } = await assertRealPathInsideWorkspace(
              project.workspacePath,
              el.workspaceBinding.relativePath,
            );
            currentHash = computeSha256Hex(await readFile(full));
          }
        } else if (parsed.scheme === "workspace") {
          const { targetFullPath: full } = await assertRealPathInsideWorkspace(
            project.workspacePath,
            parsed.relativePath,
          );
          currentHash = computeSha256Hex(await readFile(full));
        }
        if (currentHash && currentHash !== pair.pinnedSha256) {
          stale.push({ uri: pair.uri, pinnedSha256: pair.pinnedSha256, currentSha256: currentHash });
        }
      } catch {
        // 忽略已删除资产的检查异常
      }
    }
    return stale;
  }

  /** 将已生成的本地文件复制到显式导出目录（用于用户显式导出成品） */
  async copyDeliveryFile(srcAbsPath: string, destAbsPath: string): Promise<void> {
    await mkdir(path.dirname(destAbsPath), { recursive: true });
    await copyFile(srcAbsPath, destAbsPath);
  }
}
