// Local-First 全局内容寻址资产池（CAS Vault）与 Write-Behind 后台异步云同步引擎
// 核心设计目标：
// 1. 0ms 本地第一真相源：无论是 Meowa 云端生成的资产、网页版历史项目拉取的 1080P 大图/音频，还是本地工坊编辑产物，
//    落地瞬间全部唯一存入 ImmutableCasStore (.data/harness-cas/blobs/)，后续任何画布与游戏工程 100% 磁盘直读，永不重复下载；
// 2. 非阻塞 Write-Behind 异步同步：本地编辑 <10ms 即刻返回，上云退居后台异步队列；
// 3. SHA-256 秒传去重：上传前先调 POST /api/v2/assets/check-sha256，云端已存在的资产 0 字节秒绑；
// 4. 增量项目清单与跨项目资产库：对比 sync-manifest 的 canvasRevision，未变更项目零重复拉取，支撑左侧栏「资产库」与 Agent 跨项目秒查。

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CanonicalCanvasBoard } from "../../shared/canvas-contract.js";
import type {
  CloudAssetLibraryItem,
  CloudCanvasProjectSummary,
} from "../../shared/cloud-v2-contract.js";
import {
  resolveProjectCloudId,
  type ProjectCloudBinding,
  type ProjectEngineKind,
  type ProjectState,
} from "../../shared/contracts.js";
import type { RuntimeEventBus } from "../../shared/events.js";
import type { ImmutableCasStore } from "../infra/safe-fs.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import { computeSha256Hex } from "../workspace/write-coordinator.js";
import {
  extractAssetLibraryItemsFromBoard,
  isFetchableCloudMediaUrl,
  normalizeWebCanvasToCanonical,
  projectCanonicalBoardToWebElements,
  type ExtractedCloudMediaRef,
} from "./cloud-canvas-normalizer.js";
import type { MeowaCloudAuthManager } from "./pkce-auth.js";
import {
  CloudHttpError,
  resolveProjectMediaAssetKind,
  type MeowaCloudV2Client,
} from "./v2-client.js";

interface CasAssetMetaRecord {
  readonly sha256: string;
  readonly mimeType: string;
  readonly byteSize: number;
  /** `${cloudOrigin}` -> 绑定的远端 assetId */
  readonly cloudAssetIdByOrigin: Record<string, string>;
  /** `${cloudOrigin}` -> 绑定的远端规范媒体路径 */
  readonly cloudUrlByOrigin: Record<string, string>;
}

interface CachedCloudBoardSnapshot {
  readonly cloudProjectId: string;
  readonly title: string;
  readonly cloudRevision: number;
  readonly lastModified: number;
  readonly board: CanonicalCanvasBoard;
  readonly rawExtraCanvasData: Record<string, unknown>;
  readonly elementCounts: NonNullable<CloudCanvasProjectSummary["elementCounts"]>;
}

interface PersistedLocalFirstIndex {
  readonly version: 1;
  readonly accountScopeKey: string;
  readonly casMetaBySha256: Record<string, CasAssetMetaRecord>;
  /** `${cloudOrigin}::${urlOrAssetId}` -> sha256 */
  readonly sha256ByCloudKey: Record<string, string>;
  readonly projectSummaries: readonly CloudCanvasProjectSummary[];
  readonly cachedBoardsByProjectId: Record<string, CachedCloudBoardSnapshot>;
}

const MIME_TO_DEFAULT_FILENAME: Readonly<Record<string, string>> = {
  "image/png": "asset.png",
  "image/webp": "asset.webp",
  "image/gif": "asset.gif",
  "image/jpeg": "asset.jpg",
  "audio/wav": "audio.wav",
  "audio/ogg": "audio.ogg",
  "audio/mpeg": "audio.mp3",
  "video/mp4": "video.mp4",
  "video/webm": "video.webm",
  "application/zip": "bundle.zip",
};

export class LocalFirstCloudSyncEngine {
  readonly #indexPath: string;
  readonly #managedCloudWorkspacesDir: string;
  #casMeta = new Map<string, CasAssetMetaRecord>();
  #sha256ByCloudKey = new Map<string, string>();
  #projectSummaries: CloudCanvasProjectSummary[] = [];
  #cachedBoards = new Map<string, CachedCloudBoardSnapshot>();
  #accountScopeKey = "";
  readonly #inFlightFetches = new Map<
    string,
    Promise<{ readonly sha256: string; readonly bytes: Buffer; readonly mimeType: string }>
  >();
  readonly #writeBehindTimers = new Map<string, NodeJS.Timeout>();
  readonly #activeSyncRuns = new Map<string, Promise<CanonicalCanvasBoard>>();
  /** 每个本地项目的云同步代次（暂停、解绑、删除或切号时递增，使在途定时器与写入立即失效中止） */
  readonly #syncGenerations = new Map<string, number>();
  /** 本次会话已从服务端确认过的云项目权限快照（key: `${origin}::${accountKey}::${cloudProjectId}`），权限未确认前禁止后台写入 */
  readonly #confirmedRemoteAccess = new Map<
    string,
    {
      readonly accessRole: "owner" | "editor" | "viewer" | "developer";
      readonly readOnly: boolean;
    }
  >();
  /** 按本地项目串行化首次懒绑定操作，防止并发生图或立项建出多个重复云项目 */
  readonly #lazyBindLocks = new Map<string, Promise<ProjectState>>();
  /** 串行化本地索引落盘队列，根治 Windows 下登录/切换回调并发 rename 同一索引文件触发 EPERM 竞态 */
  #persistQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly opts: {
      readonly dataDirectory: string;
      readonly cas: ImmutableCasStore;
      readonly auth: MeowaCloudAuthManager;
      readonly cloudClient: MeowaCloudV2Client;
      readonly projects: ProjectRegistry;
      readonly events: RuntimeEventBus;
      readonly readLocalBoard: (
        project: ProjectState,
        boardId: string,
      ) => Promise<CanonicalCanvasBoard>;
      readonly writeLocalBoardDirect: (
        project: ProjectState,
        board: CanonicalCanvasBoard,
      ) => Promise<CanonicalCanvasBoard>;
    },
  ) {
    this.#indexPath = path.join(opts.dataDirectory, "local-first-cloud-index.json");
    this.#managedCloudWorkspacesDir = path.join(opts.dataDirectory, "workspaces");
  }

  async load(): Promise<void> {
    await mkdir(this.#managedCloudWorkspacesDir, { recursive: true });
    try {
      const raw = JSON.parse(await readFile(this.#indexPath, "utf8")) as Partial<PersistedLocalFirstIndex>;
      if (raw.version !== 1) return;
      this.#accountScopeKey = raw.accountScopeKey ?? "";
      for (const [sha, meta] of Object.entries(raw.casMetaBySha256 ?? {})) {
        this.#casMeta.set(sha, meta);
      }
      for (const [k, sha] of Object.entries(raw.sha256ByCloudKey ?? {})) {
        this.#sha256ByCloudKey.set(k, sha);
      }
      if (Array.isArray(raw.projectSummaries)) {
        this.#projectSummaries = [...raw.projectSummaries];
      }
      for (const [pid, snap] of Object.entries(raw.cachedBoardsByProjectId ?? {})) {
        this.#cachedBoards.set(pid, snap);
      }
    } catch {
      // 首次启动尚无索引文件
    }
  }

  /** 当账号切换或退出登录时，立即清理前一个账号的项目列表与画布元数据缓存，严防跨账号信息残留 */
  async handleAccountStatusChanged(): Promise<void> {
    const status = await this.opts.auth.getStatus(false);
    const nextScope = status.connected
      ? `${status.cloudBaseUrl}::${String(status.userId ?? status.email ?? status.keyPrefix ?? "connected")}`
      : "";
    if (!status.connected || (this.#accountScopeKey && this.#accountScopeKey !== nextScope)) {
      this.#projectSummaries = [];
      this.#cachedBoards.clear();
      this.#confirmedRemoteAccess.clear();
      // 账号登出或切换时立即清空所有待执行的后台上云定时器并递增代次，严防跨账号写入
      for (const [key, timer] of this.#writeBehindTimers.entries()) {
        clearTimeout(timer);
        const localProjId = key.split("::")[0];
        if (localProjId) {
          this.#syncGenerations.set(
            localProjId,
            (this.#syncGenerations.get(localProjId) ?? 0) + 1,
          );
        }
      }
      this.#writeBehindTimers.clear();
    }
    this.#accountScopeKey = nextScope;

    // 同步校准本地已绑定项目的 syncState：切号/登出时将 active 暂停为 paused，切回原账号时从 paused 自动恢复为 active（绝不覆盖 unavailable / deleting）
    const currentOrigin = this.opts.auth.getCloudBaseUrl().replace(/\/+$/u, "");
    for (const proj of this.opts.projects.list()) {
      const binding = proj.cloudBinding;
      if (!binding) continue;
      const matchesCurrent =
        status.connected &&
        binding.cloudOrigin.replace(/\/+$/u, "") === currentOrigin &&
        this.opts.auth.matchesAccountIdentity(binding.accountId);
      if (!matchesCurrent && binding.syncState === "active") {
        await this.opts.projects.updateProject(proj.id, {
          cloudBinding: { ...binding, syncState: "paused" },
          silentTimestamp: true,
        });
        this.opts.events.publish({
          type: "cloud.sync.updated",
          cloudProjectId: binding.cloudProjectId,
          localProjectId: proj.id,
          boardId: "main",
          state: "paused",
          pendingUploads: 0,
          timestamp: Date.now(),
        });
      } else if (matchesCurrent && binding.syncState === "paused") {
        await this.opts.projects.updateProject(proj.id, {
          cloudBinding: { ...binding, syncState: "active" },
          silentTimestamp: true,
        });
      }
    }

    await this.#persistIndex();
  }

  /** 读取本地项目当前同步代次 */
  getSyncGeneration(localProjectId: string): number {
    return this.#syncGenerations.get(localProjectId) ?? 0;
  }

  /** 递增同步代次、取消待发 Write-Behind 定时器，并等待当前在途同步请求收敛（供安全删除与暂停使用） */
  async cancelAndAwaitInFlightSync(localProjectId: string): Promise<number> {
    const nextGen = (this.#syncGenerations.get(localProjectId) ?? 0) + 1;
    this.#syncGenerations.set(localProjectId, nextGen);
    for (const [key, timer] of this.#writeBehindTimers.entries()) {
      if (key.startsWith(`${localProjectId}::`)) {
        clearTimeout(timer);
        this.#writeBehindTimers.delete(key);
      }
    }
    const activePromises: Promise<unknown>[] = [];
    for (const [key, run] of this.#activeSyncRuns.entries()) {
      if (key.startsWith(`${localProjectId}::`)) {
        activePromises.push(run.catch(() => undefined));
      }
    }
    if (activePromises.length > 0) {
      await Promise.allSettled(activePromises);
    }
    return nextGen;
  }

  /** 查询当前会话已确认的云项目远端权限（未确认时返回 undefined） */
  getConfirmedRemoteAccess(cloudProjectId: string):
    | {
        readonly accessRole: "owner" | "editor" | "viewer" | "developer";
        readonly readOnly: boolean;
      }
    | undefined {
    const origin = this.opts.auth.getCloudBaseUrl();
    const accountKey = this.opts.auth.getAccountIdentityKey();
    if (!accountKey) return undefined;
    return this.#confirmedRemoteAccess.get(`${origin}::${accountKey}::${cloudProjectId}`);
  }

  /** 当某个云项目已被确认删除时，清理本地云列表与画布快照缓存 */
  async purgeDeletedCloudProjectCache(cloudProjectId: string): Promise<void> {
    const clean = cloudProjectId.trim();
    if (!clean) return;
    this.#projectSummaries = this.#projectSummaries.filter((s) => s.id !== clean);
    this.#cachedBoards.delete(clean);
    for (const key of this.#confirmedRemoteAccess.keys()) {
      if (key.endsWith(`::${clean}`)) {
        this.#confirmedRemoteAccess.delete(key);
      }
    }
    await this.#persistIndex();
  }

  /**
   * 按需懒绑定：仅当本地项目**从未绑定过任何云项目**（`!project.cloudBinding && !project.boundCloudProjectId`）时，
   * 串行调用 `POST /api/projects` 创建同名云端项目并写入 `cloudBinding`。
   * 铁律：若该项目曾绑定过云项目但当前处于 `unavailable` / `paused` / `deleting`，严禁自动新建云项目！
   */
  async ensureLazyCloudProjectBinding(localProjectId: string): Promise<ProjectState> {
    const existingLock = this.#lazyBindLocks.get(localProjectId);
    if (existingLock) return existingLock;

    const task = (async (): Promise<ProjectState> => {
      const current = this.opts.projects.require(localProjectId);
      if (current.cloudBinding || current.boundCloudProjectId) {
        if (current.cloudBinding?.syncState === "unavailable") {
          throw new Error(
            "该项目绑定的云端项目当前不可访问（可能已被删除或无权限），请在顶栏手动选择重新创建云项目或转为纯本地项目。",
          );
        }
        return current;
      }
      const token = this.opts.auth.getAccessToken();
      const accountId = this.opts.auth.getAccountIdentityKey();
      if (!token || !accountId) {
        throw new Error("尚未登录 Meowa 云账号，无法自动创建并绑定云端项目。");
      }
      const origin = this.opts.auth.getCloudBaseUrl();
      const created = await this.opts.cloudClient.createCloudProject(current.name);
      this.#confirmedRemoteAccess.set(`${origin}::${accountId}::${created.id}`, {
        accessRole: "owner",
        readOnly: false,
      });
      const binding: ProjectCloudBinding = {
        cloudOrigin: origin,
        accountId,
        cloudProjectId: created.id,
        syncState: "active",
        lastSyncedTitle: created.title,
      };
      const updatedProject = await this.opts.projects.updateProject(localProjectId, {
        cloudBinding: binding,
      });
      // 将 main 主画布标记上 cloudProjectId（不改变用户现有节点）
      const mainBoard = await this.opts.readLocalBoard(updatedProject, "main");
      await this.opts.writeLocalBoardDirect(updatedProject, {
        ...mainBoard,
        cloudProjectId: created.id,
        cloudRevision: created.canvasRevision,
        cloudSyncState: "synced",
      });
      return updatedProject;
    })().finally(() => {
      this.#lazyBindLocks.delete(localProjectId);
    });

    this.#lazyBindLocks.set(localProjectId, task);
    return task;
  }

  /** 在仅删除云端项目而保留本地工程前，将画布引用的全部云端媒体下载固化入本地 CAS，防止删云后缺图 */
  async ensureBoardMediaCachedLocally(
    project: ProjectState,
    boardId = "main",
  ): Promise<void> {
    const board = await this.opts.readLocalBoard(project, boardId);
    const urls: string[] = [];
    for (const el of board.elements) {
      if (el.localCasSha256 && this.opts.cas.hasBlob(el.localCasSha256)) continue;
      if (el.cloudMediaUrl && isFetchableCloudMediaUrl(el.cloudMediaUrl)) {
        urls.push(el.cloudMediaUrl);
      } else if (el.type === "image" && el.media.cloudAssetId) {
        urls.push(`/api/project-assets/${encodeURIComponent(el.media.cloudAssetId)}/download`);
      }
      if (el.cloudThumbUrl && isFetchableCloudMediaUrl(el.cloudThumbUrl)) {
        urls.push(el.cloudThumbUrl);
      }
    }
    if (urls.length > 0) {
      await this.#warmUrlsInBackground(urls);
    }
  }

  /** 查询某个云端 assetId 或规范媒体 URL 是否已驻留本地 CAS，命中返回 64 位 SHA-256 */
  lookupLocalCasSha256(cloudUrlOrAssetId: string): string | undefined {
    const clean = cloudUrlOrAssetId.trim();
    if (!clean) return undefined;
    const origin = this.opts.auth.getCloudBaseUrl();
    const sha = this.#sha256ByCloudKey.get(`${origin}::${clean}`);
    if (sha && this.opts.cas.hasBlob(sha)) {
      return sha;
    }
    return undefined;
  }

  /** 将任意二进制媒体立即封存入本地不可变 CAS，并绑定可选云端身份（0ms 永久可用） */
  async ingestBytesToCas(params: {
    readonly bytes: Uint8Array;
    readonly mimeType: string;
    readonly cloudAssetId?: string;
    readonly cloudUrl?: string;
  }): Promise<{ readonly sha256: string; readonly byteSize: number }> {
    const stored = await this.opts.cas.storeBytes(params.bytes);
    const origin = this.opts.auth.getCloudBaseUrl();
    const prev = this.#casMeta.get(stored.sha256);
    const nextMeta: CasAssetMetaRecord = {
      sha256: stored.sha256,
      mimeType: params.mimeType || prev?.mimeType || "application/octet-stream",
      byteSize: stored.size,
      cloudAssetIdByOrigin: {
        ...(prev?.cloudAssetIdByOrigin ?? {}),
        ...(params.cloudAssetId ? { [origin]: params.cloudAssetId } : {}),
      },
      cloudUrlByOrigin: {
        ...(prev?.cloudUrlByOrigin ?? {}),
        ...(params.cloudUrl ? { [origin]: params.cloudUrl } : {}),
      },
    };
    this.#casMeta.set(stored.sha256, nextMeta);
    if (params.cloudAssetId) {
      this.#sha256ByCloudKey.set(`${origin}::${params.cloudAssetId}`, stored.sha256);
      this.#sha256ByCloudKey.set(
        `${origin}::/api/project-assets/${encodeURIComponent(params.cloudAssetId)}/download`,
        stored.sha256,
      );
      this.#sha256ByCloudKey.set(
        `${origin}::/api/project-assets/${encodeURIComponent(params.cloudAssetId)}`,
        stored.sha256,
      );
    }
    if (params.cloudUrl) {
      this.#sha256ByCloudKey.set(`${origin}::${params.cloudUrl}`, stored.sha256);
    }
    await this.#persistIndex();
    return { sha256: stored.sha256, byteSize: stored.size };
  }

  /** 直接从本地 CAS 0ms 读取已驻留资产（完全不经过网络） */
  async readCasMedia(sha256: string): Promise<{ readonly bytes: Buffer; readonly mimeType: string }> {
    const cleanSha = sha256.trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/u.test(cleanSha) || !this.opts.cas.hasBlob(cleanSha)) {
      throw new Error(`Local CAS blob not found: ${cleanSha}`);
    }
    const blobPath = this.opts.cas.resolveBlobPath(cleanSha);
    const bytes = await readFile(blobPath);
    const meta = this.#casMeta.get(cleanSha);
    return {
      bytes,
      mimeType: meta?.mimeType ?? sniffMimeFromMagicBytes(bytes),
    };
  }

  /**
   * Local-First 透明媒体解析：
   * 1. 若传入本身就是 64 位本地 CAS SHA-256 且在盘，直接 0ms 返回；
   * 2. 若该云端 assetId 或 URL 曾经下载/生成过，直接命中本地 CAS 0ms 返回（永不二次下载！）；
   * 3. 首次未命中时，通过 #inFlightFetches 单飞去重下载一次（支持复用批量预签直连 URL）并立即封存入本地 CAS。
   */
  async resolveOrFetchCloudMedia(
    keyOrUrl: string,
    preSignedDirectUrl?: string,
  ): Promise<{ readonly sha256: string; readonly bytes: Buffer; readonly mimeType: string }> {
    const trimmed = keyOrUrl.trim();
    if (!trimmed) {
      throw new Error("Empty media reference");
    }

    if (/^[a-f0-9]{64}$/iu.test(trimmed) && this.opts.cas.hasBlob(trimmed.toLowerCase())) {
      const local = await this.readCasMedia(trimmed.toLowerCase());
      return { sha256: trimmed.toLowerCase(), ...local };
    }

    const hitSha = this.lookupLocalCasSha256(trimmed);
    if (hitSha) {
      const local = await this.readCasMedia(hitSha);
      return { sha256: hitSha, ...local };
    }

    const origin = this.opts.auth.getCloudBaseUrl();
    const flightKey = `${origin}::${trimmed}`;
    const inFlight = this.#inFlightFetches.get(flightKey);
    if (inFlight) return inFlight;

    const task = (async () => {
      const isPathOrUrl =
        trimmed.startsWith("/") || trimmed.startsWith("https://") || trimmed.startsWith("http://");
      // 若已持有批量预签的直连地址，优先直接拉取字节；直连失败时回落单条签名/代理下载
      const downloaded =
        preSignedDirectUrl && /^https?:\/\//iu.test(preSignedDirectUrl)
          ? await this.opts.cloudClient
              .downloadFromPreSignedUrl(preSignedDirectUrl)
              .catch(() =>
                this.opts.cloudClient.downloadSignedMedia(
                  isPathOrUrl ? { downloadPath: trimmed } : { assetId: trimmed },
                ),
              )
          : await this.opts.cloudClient.downloadSignedMedia(
              isPathOrUrl ? { downloadPath: trimmed } : { assetId: trimmed },
            );
      const ingested = await this.ingestBytesToCas({
        bytes: downloaded.bytes,
        mimeType: downloaded.mimeType,
        ...(isPathOrUrl ? { cloudUrl: trimmed } : { cloudAssetId: trimmed }),
      });
      return {
        sha256: ingested.sha256,
        bytes: downloaded.bytes,
        mimeType: downloaded.mimeType,
      };
    })().finally(() => {
      this.#inFlightFetches.delete(flightKey);
    });

    this.#inFlightFetches.set(flightKey, task);
    return task;
  }

  /**
   * Local-First 拉取用户的网页版历史 Canvas 项目列表：
   * - 离线或弱网失败时直接返回本地已缓存的历史项目清单，绝不白屏报错；
   * - 在线时走轻量 sync-manifest，自动附带本地已缓存封面 `localCoverCasSha256`、资产分类统计与已绑定的本地工作区 ID。
   */
  async listCloudProjectsLocalFirst(options?: {
    readonly forceRefresh?: boolean;
  }): Promise<readonly CloudCanvasProjectSummary[]> {
    if (!this.opts.auth.getAccessToken()) {
      return [];
    }
    if (!options?.forceRefresh && this.#projectSummaries.length > 0) {
      // 先同步刷新一下最新的本地工作区绑定关系，后台静默更新远端清单
      void this.#refreshProjectSummariesFromRemote().catch(() => undefined);
      return this.#enrichSummariesWithLocalState(this.#projectSummaries);
    }
    try {
      const fresh = await this.#refreshProjectSummariesFromRemote();
      return this.#enrichSummariesWithLocalState(fresh);
    } catch {
      return this.#enrichSummariesWithLocalState(this.#projectSummaries);
    }
  }

  async #refreshProjectSummariesFromRemote(): Promise<readonly CloudCanvasProjectSummary[]> {
    const rawList = await this.opts.cloudClient.listCloudCanvasProjects({ limit: 80 });
    const origin = this.opts.auth.getCloudBaseUrl();
    const accountKey = this.opts.auth.getAccountIdentityKey();
    const next: CloudCanvasProjectSummary[] = [];
    const thumbRefsToWarm: string[] = [];

    for (const item of rawList) {
      const id = String(item.id ?? item.project_id ?? "").trim();
      if (!id) continue;
      const title = String(item.title ?? item.name ?? id);
      const canvasRevision = Number(item.canvasRevision ?? item.revision ?? 0) || 0;
      const lastModified = Number(item.lastModified ?? item.updated_at ?? Date.now()) || Date.now();
      const coverAssetId =
        typeof item.coverAssetId === "string" && item.coverAssetId.trim()
          ? item.coverAssetId.trim()
          : null;
      const coverThumbUrl =
        typeof item.coverThumbUrl === "string" && item.coverThumbUrl.trim()
          ? item.coverThumbUrl.trim()
          : coverAssetId
            ? `/api/project-assets/${encodeURIComponent(coverAssetId)}/thumbnail`
            : null;
      const rawKind = String(item.previewKind ?? "empty");
      const previewKind: CloudCanvasProjectSummary["previewKind"] =
        rawKind === "image" ||
        rawKind === "game-designer" ||
        rawKind === "sound" ||
        rawKind === "error"
          ? rawKind
          : coverThumbUrl
            ? "image"
            : "empty";
      const readOnly = Boolean(item.readOnly);
      const rawRole = String(item.accessRole ?? (readOnly ? "viewer" : "owner"));
      const accessRole: NonNullable<CloudCanvasProjectSummary["accessRole"]> =
        rawRole === "editor" || rawRole === "viewer" || rawRole === "developer"
          ? rawRole
          : "owner";
      const rawTitleSrc = String(item.projectTitleSource ?? "manual");
      const projectTitleSource: NonNullable<CloudCanvasProjectSummary["projectTitleSource"]> =
        rawTitleSrc === "default" || rawTitleSrc === "ai" ? rawTitleSrc : "manual";
      const pinnedAt =
        typeof item.pinnedAt === "number" && Number.isFinite(item.pinnedAt)
          ? item.pinnedAt
          : null;
      const activeThreadId =
        typeof item.activeThreadId === "string" && item.activeThreadId.trim()
          ? item.activeThreadId.trim()
          : null;
      const lastMessageAt =
        typeof item.lastMessageAt === "number" && Number.isFinite(item.lastMessageAt)
          ? item.lastMessageAt
          : null;
      const coverRenderingMode: CloudCanvasProjectSummary["coverRenderingMode"] =
        item.coverRenderingMode === "pixelated"
          ? "pixelated"
          : item.coverRenderingMode === "smooth"
            ? "smooth"
            : undefined;

      if (accountKey) {
        this.#confirmedRemoteAccess.set(`${origin}::${accountKey}::${id}`, {
          accessRole,
          readOnly,
        });
      }

      if (coverThumbUrl && !this.lookupLocalCasSha256(coverThumbUrl)) {
        thumbRefsToWarm.push(coverThumbUrl);
      }

      const cachedBoard = this.#cachedBoards.get(id);
      const rawGameId =
        typeof item.gameId === "string" && item.gameId.trim() ? item.gameId.trim() : null;
      const rawCanvasTitle =
        typeof item.canvasTitle === "string" && item.canvasTitle.trim()
          ? item.canvasTitle.trim()
          : null;
      const rawCanvasSortOrder =
        typeof item.canvasSortOrder === "number" && Number.isFinite(item.canvasSortOrder)
          ? Math.max(0, Math.floor(item.canvasSortOrder))
          : 0;
      next.push({
        id,
        gameId: rawGameId,
        canvasTitle: rawCanvasTitle,
        canvasSortOrder: rawCanvasSortOrder,
        title,
        canvasRevision,
        lastModified,
        lastCanvasModifiedAt:
          typeof item.lastCanvasModifiedAt === "number" ? item.lastCanvasModifiedAt : null,
        coverAssetId,
        coverThumbUrl,
        previewKind,
        hasGameDesignerThread: Boolean(item.hasGameDesignerThread),
        readOnly,
        accessRole,
        projectTitleSource,
        pinnedAt,
        activeThreadId,
        lastMessageAt,
        ...(coverRenderingMode ? { coverRenderingMode } : {}),
        ...(cachedBoard ? { elementCounts: cachedBoard.elementCounts } : {}),
      });
    }

    this.#projectSummaries = next;
    await this.#persistIndex();

    // 后台静默将首页未缓存的封面缩略图预热进本地 CAS，下次打开首页 0ms 秒出图
    if (thumbRefsToWarm.length > 0) {
      void this.#warmUrlsInBackground(thumbRefsToWarm.slice(0, 24)).catch(() => undefined);
    }

    return next;
  }

  #enrichSummariesWithLocalState(
    list: readonly CloudCanvasProjectSummary[],
  ): readonly CloudCanvasProjectSummary[] {
    return list.map((item) => {
      const boundProj = this.opts.projects.findByBoundCloudProjectId(item.id);
      const localCoverSha =
        (item.coverThumbUrl ? this.lookupLocalCasSha256(item.coverThumbUrl) : undefined) ??
        (item.coverAssetId ? this.lookupLocalCasSha256(item.coverAssetId) : undefined);
      const cached = this.#cachedBoards.get(item.id);
      return {
        ...item,
        ...(localCoverSha ? { localCoverCasSha256: localCoverSha } : {}),
        ...(boundProj ? { boundLocalProjectId: boundProj.id } : {}),
        ...(cached?.elementCounts ? { elementCounts: cached.elementCounts } : {}),
      };
    });
  }

  /**
   * 获取指定网页版云画布的归一化快照（Local-First 版本比对：若远端 canvasRevision 未变则 0 网络开销直接返回本地缓存；
   * 若有更新或首次打开，则拉取并启动后台批量媒体预热入本地 CAS）。
   */
  async fetchOrLoadNormalizedCloudBoard(
    cloudProjectId: string,
    options?: {
      readonly expectedMinRevision?: number;
      readonly forceRemote?: boolean;
      readonly boardIdOverride?: string;
      readonly warmAllMedia?: boolean;
    },
  ): Promise<CachedCloudBoardSnapshot> {
    const cached = this.#cachedBoards.get(cloudProjectId);
    if (
      cached &&
      !options?.forceRemote &&
      (options?.expectedMinRevision === undefined ||
        cached.cloudRevision >= options.expectedMinRevision)
    ) {
      const reboundElements = cached.board.elements.map((el) => {
        if (el.localCasSha256 && this.opts.cas.hasBlob(el.localCasSha256)) return el;
        const sha =
          (el.type === "image" && el.media.cloudAssetId
            ? this.lookupLocalCasSha256(el.media.cloudAssetId)
            : undefined) ??
          (el.cloudMediaUrl ? this.lookupLocalCasSha256(el.cloudMediaUrl) : undefined);
        return sha ? { ...el, localCasSha256: sha } : el;
      });
      const boardWithId: CanonicalCanvasBoard = {
        ...cached.board,
        ...(options?.boardIdOverride ? { id: options.boardIdOverride } : {}),
        elements: reboundElements,
      };
      return { ...cached, board: boardWithId };
    }

    const detail = await this.opts.cloudClient.getCloudCanvasProjectDetail(cloudProjectId);
    const origin = this.opts.auth.getCloudBaseUrl();
    const accountKey = this.opts.auth.getAccountIdentityKey();
    if (accountKey) {
      this.#confirmedRemoteAccess.set(`${origin}::${accountKey}::${cloudProjectId}`, {
        accessRole: detail.accessRole,
        readOnly: detail.readOnly,
      });
    }
    const {
      canvasElements: _ignoredEls,
      elements: _ignoredLegacy,
      desktopElements: _ignoredDesktop,
      ...rawExtraCanvasData
    } = detail.rawCanvasData;

    const normalized = normalizeWebCanvasToCanonical({
      cloudProjectId,
      title: detail.title,
      cloudRevision: detail.revision,
      rawElements: detail.canvasElements,
      rawDesktopElements: detail.desktopElements,
      lookupLocalCasSha256: (key) => this.lookupLocalCasSha256(key),
      ...(options?.boardIdOverride ? { boardIdOverride: options.boardIdOverride } : {}),
    });

    const snap: CachedCloudBoardSnapshot = {
      cloudProjectId,
      title: detail.title,
      cloudRevision: detail.revision,
      lastModified: detail.lastModified,
      board: normalized.board,
      rawExtraCanvasData,
      elementCounts: normalized.elementCounts,
    };
    this.#cachedBoards.set(cloudProjectId, snap);
    await this.#persistIndex();

    if (options?.warmAllMedia !== false && normalized.mediaRefs.length > 0) {
      void this.#warmExtractedRefsInBackground(cloudProjectId, normalized.mediaRefs).catch(
        () => undefined,
      );
    }

    return snap;
  }

  /**
   * 一键在客户端直接打开网页版历史 Canvas 项目（无需事先创建庞大的 Godot 工程）：
   * 若已存在绑定工作区则复用并按需增量同步；否则自动在受管目录创建轻量云画布工作区并写入 `main` 主画布。
   */
  async openCloudProjectAsWorkspace(
    cloudProjectId: string,
    options?: { readonly engineKind?: ProjectEngineKind; readonly customName?: string },
  ): Promise<{ readonly project: ProjectState; readonly board: CanonicalCanvasBoard }> {
    const snap = await this.fetchOrLoadNormalizedCloudBoard(cloudProjectId, {
      forceRemote: true,
      boardIdOverride: "main",
      warmAllMedia: true,
    });

    const origin = this.opts.auth.getCloudBaseUrl();
    const accountId = this.opts.auth.getAccountIdentityKey() ?? "connected";
    const summaryMeta = this.#projectSummaries.find((s) => s.id === cloudProjectId);
    const hasPixelSample = snap.board.elements.some(
      (e) => e.type === "image" && e.presentation.sampling === "nearest",
    );
    const coverRenderingMode =
      summaryMeta?.coverRenderingMode ?? (hasPixelSample ? "pixelated" : undefined);
    const nextBinding: ProjectCloudBinding = {
      cloudOrigin: origin,
      accountId,
      cloudProjectId,
      syncState: "active",
      lastSyncedTitle: snap.title,
    };

    let project = this.opts.projects.findByBoundCloudProjectId(cloudProjectId, origin);
    if (!project) {
      const safeSlug = cloudProjectId.replace(/[^a-zA-Z0-9_-]/gu, "").slice(0, 32) || randomUUID();
      const targetDir = path.join(this.#managedCloudWorkspacesDir, `cloud-canvas-${safeSlug}`);
      project = await this.opts.projects.createOrOpenProject({
        name: options?.customName?.trim() || snap.title,
        workspacePath: targetDir,
        engineKind: options?.engineKind ?? "hybrid",
        origin: "created",
        cloudBinding: nextBinding,
        boundCloudProjectId: cloudProjectId,
        ...(summaryMeta?.pinnedAt !== undefined ? { pinnedAt: summaryMeta.pinnedAt } : {}),
        ...(coverRenderingMode ? { coverRenderingMode } : {}),
      });
    } else {
      project = await this.opts.projects.updateProject(project.id, {
        cloudBinding: nextBinding,
        ...(summaryMeta?.pinnedAt !== undefined && project.pinnedAt === undefined
          ? { pinnedAt: summaryMeta.pinnedAt }
          : {}),
        ...(coverRenderingMode ? { coverRenderingMode } : {}),
        silentTimestamp: true,
      });
    }

    const mainBoard: CanonicalCanvasBoard = {
      ...snap.board,
      id: "main",
      title: snap.title,
      sortOrder: 0,
      cloudProjectId,
      cloudRevision: snap.cloudRevision,
      cloudSyncState: "synced",
    };
    let savedBoard = await this.opts.writeLocalBoardDirect(project, mainBoard);
    // 自动拉取同一云端 Game 下的全部兄弟画布标签（若远端支持 /api/games/by-canvas），开箱即呈现完整多画布标签页
    const syncedGame = await this.syncGameCanvasesForProject(project).catch(() => null);
    if (syncedGame) {
      const updatedMain = syncedGame.boards.find((b) => b.id === "main");
      if (updatedMain) savedBoard = updatedMain;
      project = syncedGame.project;
    }
    return { project, board: savedBoard };
  }

  /**
   * 解析并缓存本地项目所属的云端 Game ID（调用 GET /api/games/by-canvas/:mainCloudProjectId 并回填 cloudBinding.cloudGameId）。
   */
  async ensureProjectCloudGameId(project: ProjectState): Promise<{
    readonly project: ProjectState;
    readonly gameId: string;
    readonly readOnly: boolean;
  } | null> {
    const latest = this.opts.projects.get(project.id) ?? project;
    const mainCloudId = resolveProjectCloudId(latest);
    if (!mainCloudId || !this.opts.auth.getAccessToken()) return null;
    try {
      const detail = await this.opts.cloudClient.getCloudGameByCanvas(mainCloudId);
      if (!detail.id) return null;
      let nextProject = latest;
      if (latest.cloudBinding && latest.cloudBinding.cloudGameId !== detail.id) {
        nextProject = await this.opts.projects.updateProject(latest.id, {
          cloudBinding: { ...latest.cloudBinding, cloudGameId: detail.id },
          silentTimestamp: true,
        });
      }
      return { project: nextProject, gameId: detail.id, readOnly: detail.readOnly };
    } catch {
      return null;
    }
  }

  /**
   * 同步同一云端 Game 下的全部多画布标签页到本地 .meowa/canvas/boards/*.json：
   * - main 保留映射主画布，兄弟画布以 `canvas_<shortId>` 落盘并绑定独立 `cloudProjectId` 与 `cloudGameId`；
   * - 按云端 `canvases` 顺序写入 `sortOrder`，实现网页版 ↔ 客户端多画布开箱一致。
   */
  async syncGameCanvasesForProject(project: ProjectState): Promise<{
    readonly project: ProjectState;
    readonly gameId: string;
    readonly boards: readonly CanonicalCanvasBoard[];
  } | null> {
    const latest = this.opts.projects.get(project.id) ?? project;
    const mainCloudId = resolveProjectCloudId(latest);
    if (!mainCloudId || !this.opts.auth.getAccessToken()) return null;

    const detail = await this.opts.cloudClient.getCloudGameByCanvas(mainCloudId);
    if (!detail.id || detail.canvases.length === 0) return null;

    let updatedProject = latest;
    if (latest.cloudBinding && latest.cloudBinding.cloudGameId !== detail.id) {
      updatedProject = await this.opts.projects.updateProject(latest.id, {
        cloudBinding: { ...latest.cloudBinding, cloudGameId: detail.id },
        silentTimestamp: true,
      });
    }

    const syncedBoards: CanonicalCanvasBoard[] = [];
    for (let idx = 0; idx < detail.canvases.length; idx += 1) {
      const c = detail.canvases[idx]!;
      const isMain = c.id === mainCloudId;
      const slug = c.id.replace(/[^a-zA-Z0-9_-]/gu, "").slice(-20) || String(idx + 1);
      const localBoardId = isMain ? "main" : `canvas_${slug}`;
      const existingLocal = await this.opts
        .readLocalBoard(updatedProject, localBoardId)
        .catch(() => null);
      const resolvedTitle = c.title?.trim() || (isMain ? detail.title || "画布 1" : `画布 ${idx + 1}`);

      if (existingLocal && existingLocal.cloudProjectId === c.id) {
        const patched: CanonicalCanvasBoard = {
          ...existingLocal,
          title: resolvedTitle,
          cloudGameId: detail.id,
          sortOrder: idx,
        };
        syncedBoards.push(await this.opts.writeLocalBoardDirect(updatedProject, patched));
        continue;
      }

      const snap = await this.fetchOrLoadNormalizedCloudBoard(c.id, {
        forceRemote: true,
        boardIdOverride: localBoardId,
        warmAllMedia: true,
      });
      const nextBoard: CanonicalCanvasBoard = {
        ...snap.board,
        id: localBoardId,
        title: resolvedTitle,
        cloudProjectId: c.id,
        cloudGameId: detail.id,
        sortOrder: idx,
        cloudRevision: snap.cloudRevision,
        cloudSyncState: "synced",
      };
      syncedBoards.push(await this.opts.writeLocalBoardDirect(updatedProject, nextBoard));
    }

    return { project: updatedProject, gameId: detail.id, boards: syncedBoards };
  }

  /** 为已绑定云端的工程在所属 Game 下新建一块云端画布，供 CanvasWorkspaceService.createBoard 调用 */
  async createCloudCanvasForProject(
    project: ProjectState,
    title: string,
  ): Promise<{ readonly cloudGameId: string; readonly cloudProjectId: string } | null> {
    const resolved = await this.ensureProjectCloudGameId(project);
    if (!resolved || resolved.readOnly) return null;
    const created = await this.opts.cloudClient.createCloudGameCanvas(resolved.gameId, title);
    const origin = this.opts.auth.getCloudBaseUrl();
    const accountKey = this.opts.auth.getAccountIdentityKey();
    if (accountKey) {
      this.#confirmedRemoteAccess.set(`${origin}::${accountKey}::${created.id}`, {
        accessRole: "owner",
        readOnly: false,
      });
    }
    return { cloudGameId: resolved.gameId, cloudProjectId: created.id };
  }

  /** 同步单个画布板的标题重命名到所属云端 Game */
  async renameCloudCanvasForBoard(
    project: ProjectState,
    board: CanonicalCanvasBoard,
    nextTitle: string,
  ): Promise<void> {
    const canvasId = board.cloudProjectId?.trim();
    if (!canvasId || !this.opts.auth.getAccessToken()) return;
    const gameId =
      board.cloudGameId?.trim() ||
      (await this.ensureProjectCloudGameId(project))?.gameId;
    if (!gameId) return;
    await this.opts.cloudClient.renameCloudGameCanvas(gameId, canvasId, nextTitle);
  }

  /** 同步已绑定云画布的标签页排序到 PUT /api/games/:gameId/canvases/order */
  async reorderCloudCanvasesForProject(
    project: ProjectState,
    orderedBoards: readonly CanonicalCanvasBoard[],
  ): Promise<void> {
    const resolved = await this.ensureProjectCloudGameId(project);
    if (!resolved || resolved.readOnly) return;
    const detail = await this.opts.cloudClient.getCloudGameByCanvas(
      resolveProjectCloudId(resolved.project) ?? "",
    );
    const remoteSet = new Set(detail.canvases.map((c) => c.id));
    const orderedRemoteIds: string[] = [];
    for (const b of orderedBoards) {
      if (b.cloudProjectId && remoteSet.has(b.cloudProjectId) && !orderedRemoteIds.includes(b.cloudProjectId)) {
        orderedRemoteIds.push(b.cloudProjectId);
      }
    }
    for (const c of detail.canvases) {
      if (!orderedRemoteIds.includes(c.id)) orderedRemoteIds.push(c.id);
    }
    if (orderedRemoteIds.length === detail.canvases.length && orderedRemoteIds.length > 1) {
      await this.opts.cloudClient.reorderCloudGameCanvases(resolved.gameId, orderedRemoteIds);
    }
  }

  /** 删除云端多画布中的单个画布（优先走 V2 空画布安全删，若非空且持 projects:delete 权限则走全量删除） */
  async deleteCloudCanvasForBoard(
    project: ProjectState,
    board: CanonicalCanvasBoard,
  ): Promise<void> {
    const canvasId = board.cloudProjectId?.trim();
    const gameId =
      board.cloudGameId?.trim() ||
      (await this.ensureProjectCloudGameId(project))?.gameId;
    if (!canvasId || !gameId || !this.opts.auth.getAccessToken()) return;
    try {
      await this.opts.cloudClient.deleteCloudGameCanvas(gameId, canvasId, { emptyOnly: true });
    } catch (err) {
      if (
        err instanceof CloudHttpError &&
        err.status === 409 &&
        err.errorCode === "canvas_not_empty" &&
        this.opts.auth.hasScope("projects:delete")
      ) {
        await this.opts.cloudClient.deleteCloudGameCanvas(gameId, canvasId, { emptyOnly: false });
      } else {
        throw err;
      }
    }
    await this.purgeDeletedCloudProjectCache(canvasId);
  }

  /**
   * 跨项目聚合查询用户的云端资产库（供左侧栏「资产库 AssetLibraryView」与 Agent `meowa_inspect_cloud_project` 使用）：
   * 自动为尚未缓存画布 JSON 的最近活跃项目并发补齐轻量画布结构索引（不阻塞等待大图下载）。
   */
  async listAggregatedAssetLibrary(options?: {
    readonly category?: CloudAssetLibraryItem["category"] | "all";
    readonly query?: string;
    readonly cloudProjectId?: string;
    readonly hydrateTopCount?: number;
  }): Promise<readonly CloudAssetLibraryItem[]> {
    if (!this.opts.auth.getAccessToken()) return [];

    if (options?.cloudProjectId) {
      const snap = await this.fetchOrLoadNormalizedCloudBoard(options.cloudProjectId, {
        warmAllMedia: false,
      });
      return this.#filterLibraryItems(
        extractAssetLibraryItemsFromBoard({
          cloudProjectId: snap.cloudProjectId,
          cloudProjectTitle: snap.title,
          board: snap.board,
          updatedAtMs: snap.lastModified,
        }),
        options,
      );
    }

    const summaries = await this.listCloudProjectsLocalFirst();
    const topToHydrate = summaries
      .filter((s) => !s.hasGameDesignerThread)
      .slice(0, Math.max(1, Math.min(20, options?.hydrateTopCount ?? 12)));

    await Promise.all(
      topToHydrate.map((s) =>
        this.fetchOrLoadNormalizedCloudBoard(s.id, {
          expectedMinRevision: s.canvasRevision,
          warmAllMedia: false,
        }).catch(() => null),
      ),
    );

    const allItems: CloudAssetLibraryItem[] = [];
    for (const summary of summaries) {
      const snap = this.#cachedBoards.get(summary.id);
      if (!snap) continue;
      // 动态刷入最新已驻留的本地 CAS SHA-256
      const items = extractAssetLibraryItemsFromBoard({
        cloudProjectId: snap.cloudProjectId,
        cloudProjectTitle: summary.title || snap.title,
        board: snap.board,
        updatedAtMs: summary.lastModified || snap.lastModified,
      }).map((item) => {
        if (item.localCasSha256 && this.opts.cas.hasBlob(item.localCasSha256)) return item;
        const sha =
          (item.cloudMediaUrl ? this.lookupLocalCasSha256(item.cloudMediaUrl) : undefined) ??
          (item.cloudThumbUrl ? this.lookupLocalCasSha256(item.cloudThumbUrl) : undefined);
        return sha ? { ...item, localCasSha256: sha } : item;
      });
      allItems.push(...items);
    }

    allItems.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    return this.#filterLibraryItems(allItems, options);
  }

  #filterLibraryItems(
    items: readonly CloudAssetLibraryItem[],
    options?: {
      readonly category?: CloudAssetLibraryItem["category"] | "all";
      readonly query?: string;
    },
  ): readonly CloudAssetLibraryItem[] {
    const cat = options?.category && options.category !== "all" ? options.category : null;
    const kw = options?.query?.trim().toLowerCase() ?? "";
    return items.filter((item) => {
      if (cat && item.category !== cat) return false;
      if (!kw) return true;
      return (
        item.title.toLowerCase().includes(kw) ||
        item.cloudProjectTitle.toLowerCase().includes(kw) ||
        (item.promptExcerpt?.toLowerCase().includes(kw) ?? false) ||
        (item.groupTitle?.toLowerCase().includes(kw) ?? false) ||
        item.nodeType.toLowerCase().includes(kw)
      );
    });
  }

  /**
   * 校验当前项目与画布是否允许执行云端写同步（五重硬门禁，支持 Game 1:N 独立多画布）：
   * 1. 允许 `boardId === "main"` 主画布，以及持有独立 `cloudGameId + cloudProjectId (!== mainCloudId)` 的多画布子板；
   *    未纳入云端 Game 的本地草稿子画布始终 0 云端写请求；
   * 2. 登录有效且 `cloudBinding.syncState === "active"`；
   * 3. 当前 `(cloudOrigin, accountId)` 与绑定记录一致（切号/切站时静默暂停，绝不触发 404 误判）；
   * 4. 若当前会话已确认 `readOnly === true`，立即拦截，0 云端写请求。
   */
  #canProjectWriteToCloud(
    latestProject: ProjectState | undefined,
    boardId: string,
    board?: CanonicalCanvasBoard,
  ):
    | { readonly allowed: true; readonly cloudProjectId: string }
    | {
        readonly allowed: false;
        readonly reason: "not-main-board" | "unauthenticated" | "not-bound" | "paused" | "account-mismatch" | "read-only";
        readonly cloudProjectId?: string;
      } {
    if (!latestProject) {
      return { allowed: false, reason: "not-bound" };
    }
    if (!this.opts.auth.getAccessToken()) {
      return { allowed: false, reason: "unauthenticated" };
    }
    const mainCloudProjectId = resolveProjectCloudId(latestProject);
    let targetCloudProjectId: string | undefined;
    if (boardId === "main") {
      targetCloudProjectId = mainCloudProjectId;
    } else if (
      board?.cloudGameId &&
      board?.cloudProjectId &&
      board.cloudProjectId !== mainCloudProjectId
    ) {
      targetCloudProjectId = board.cloudProjectId;
    } else {
      return { allowed: false, reason: "not-main-board" };
    }
    if (!targetCloudProjectId) {
      return { allowed: false, reason: "not-bound" };
    }
    const binding = latestProject.cloudBinding;
    if (binding) {
      if (binding.syncState !== "active") {
        return { allowed: false, reason: "paused", cloudProjectId: targetCloudProjectId };
      }
      const currentOrigin = this.opts.auth.getCloudBaseUrl().replace(/\/+$/u, "");
      if (binding.cloudOrigin.replace(/\/+$/u, "") !== currentOrigin) {
        return { allowed: false, reason: "account-mismatch", cloudProjectId: targetCloudProjectId };
      }
      if (!this.opts.auth.matchesAccountIdentity(binding.accountId)) {
        return { allowed: false, reason: "account-mismatch", cloudProjectId: targetCloudProjectId };
      }
    }
    const confirmed = this.getConfirmedRemoteAccess(targetCloudProjectId);
    if (confirmed?.readOnly) {
      return { allowed: false, reason: "read-only", cloudProjectId: targetCloudProjectId };
    }
    return { allowed: true, cloudProjectId: targetCloudProjectId };
  }

  /**
   * 触发非阻塞 Write-Behind 后台异步云同步（本地画布编辑保存后延迟 1.2s 自动静默合并上云，完全不阻塞 UI）
   */
  scheduleWriteBehindBoardSync(project: ProjectState, boardId: string): void {
    const latest = this.opts.projects.get(project.id) ?? project;
    const expectedGen = this.getSyncGeneration(latest.id);
    const key = `${latest.id}::${boardId}`;
    const prev = this.#writeBehindTimers.get(key);
    if (prev) clearTimeout(prev);

    const timer = setTimeout(() => {
      this.#writeBehindTimers.delete(key);
      if (this.getSyncGeneration(latest.id) !== expectedGen) return;
      const freshProj = this.opts.projects.get(latest.id);
      if (!freshProj) return;
      void this.syncBoardToCloudNow(freshProj, boardId).catch(() => undefined);
    }, 1200);
    timer.unref?.();
    this.#writeBehindTimers.set(key, timer);
  }

  /**
   * 立即执行一次本地画布 -> 网页版云端同步（支持 main 主画布及绑定了独立云 ID 的 Game 多画布子板）：
   * 0. 执行五重门禁复核，并在首次写入前确保已向服务端确认 `!readOnly`（遇同账号 404 自动转为 `unavailable`，绝不复活新建）；
   * 1. 找出带 `localCasSha256` 的新本地资产，先调 `POST /api/project-assets/check-sha256` 批量秒传去重（0 字节绑定）；
   * 2. 对未命中的新资产从本地 CAS 上传换取 `asset_id`；
   * 3. 调 `PUT /api/projects/:cloudProjectId/canvas`（遇 409 冲突自动拉取远端做节点级无损合并重试）；
   * 4. 更新本地画布 `cloudRevision` 与 `cloudSyncState: "synced"` 并广播 SSE。
   */
  async syncBoardToCloudNow(
    project: ProjectState,
    boardId: string,
  ): Promise<CanonicalCanvasBoard> {
    const runKey = `${project.id}::${boardId}`;
    const active = this.#activeSyncRuns.get(runKey);
    if (active) return active;

    const expectedGen = this.getSyncGeneration(project.id);
    const run = (async (): Promise<CanonicalCanvasBoard> => {
      const latestProject = this.opts.projects.get(project.id) ?? project;
      let board = await this.opts.readLocalBoard(latestProject, boardId);
      const gate = this.#canProjectWriteToCloud(latestProject, boardId, board);
      if (!gate.allowed) {
        if (gate.reason === "read-only" && gate.cloudProjectId) {
          this.opts.events.publish({
            type: "cloud.sync.updated",
            cloudProjectId: gate.cloudProjectId,
            localProjectId: latestProject.id,
            boardId,
            state: "read-only",
            pendingUploads: 0,
            timestamp: Date.now(),
          });
        }
        return board;
      }
      const cloudProjectId = gate.cloudProjectId;
      const origin = this.opts.auth.getCloudBaseUrl();
      const accountKey = this.opts.auth.getAccountIdentityKey();

      // 若当前会话尚未向服务端确认该云项目的读写权限，或旧版项目尚未迁移出结构化 cloudBinding / cloudRevision，
      // 先执行一次只读探测：确认非只读、识别远端 404 (unavailable)，并在无版本号时预合并远端画布防旧本地盲目覆写！
      let confirmed = this.getConfirmedRemoteAccess(cloudProjectId);
      if (!confirmed || board.cloudRevision === undefined) {
        try {
          const remoteSnap = await this.fetchOrLoadNormalizedCloudBoard(cloudProjectId, {
            forceRemote: true,
            warmAllMedia: false,
          });
          confirmed = this.getConfirmedRemoteAccess(cloudProjectId);
          // 自动补齐历史 boundCloudProjectId 项目的结构化 cloudBinding
          if (!latestProject.cloudBinding && accountKey) {
            await this.opts.projects.updateProject(latestProject.id, {
              cloudBinding: {
                cloudOrigin: origin,
                accountId: accountKey,
                cloudProjectId,
                syncState: "active",
                lastSyncedTitle: remoteSnap.title,
              },
              silentTimestamp: true,
            });
          }
          if (confirmed?.readOnly) {
            this.opts.events.publish({
              type: "cloud.sync.updated",
              cloudProjectId,
              localProjectId: latestProject.id,
              boardId,
              state: "read-only",
              cloudRevision: remoteSnap.cloudRevision,
              pendingUploads: 0,
              timestamp: Date.now(),
            });
            return board;
          }
          // 升级后首次无版本号同步保护：先无损保留远端已有节点，再叠加本地编辑，防止旧状态直接冲掉网页端内容
          if (board.cloudRevision === undefined && remoteSnap.cloudRevision > 0) {
            const mergedById = new Map(remoteSnap.board.elements.map((e) => [e.id, e]));
            for (const localEl of board.elements) {
              mergedById.set(localEl.id, localEl);
            }
            board = {
              ...board,
              cloudProjectId,
              cloudRevision: remoteSnap.cloudRevision,
              elements: [...mergedById.values()],
            };
          }
        } catch (err) {
          if (err instanceof CloudHttpError && err.status === 404) {
            // 同账号下远端返回 404：标记为 unavailable 停止后台重试，绝不自动重建云项目
            const fallbackAcc =
              latestProject.cloudBinding?.accountId ?? accountKey ?? "connected";
            await this.opts.projects.updateProject(latestProject.id, {
              cloudBinding: {
                cloudOrigin: latestProject.cloudBinding?.cloudOrigin ?? origin,
                accountId: fallbackAcc,
                cloudProjectId,
                syncState: "unavailable",
                ...(latestProject.cloudBinding?.lastSyncedTitle
                  ? { lastSyncedTitle: latestProject.cloudBinding.lastSyncedTitle }
                  : {}),
              },
              silentTimestamp: true,
            });
            this.opts.events.publish({
              type: "cloud.sync.updated",
              cloudProjectId,
              localProjectId: latestProject.id,
              boardId,
              state: "unavailable",
              pendingUploads: 0,
              error: "Cloud project is unavailable (404)",
              timestamp: Date.now(),
            });
            return board;
          }
          throw err;
        }
      }

      if (this.getSyncGeneration(latestProject.id) !== expectedGen) {
        return board;
      }
      // 1. 收集所有具备 localCasSha256 但尚无云端 assetId 的节点
      const pendingShas = new Set<string>();
      for (const el of board.elements) {
        if (!el.localCasSha256 || !this.opts.cas.hasBlob(el.localCasSha256)) continue;
        const hasCloudRef =
          (el.type === "image" && Boolean(el.media.cloudAssetId)) ||
          isFetchableCloudMediaUrl(el.cloudMediaUrl);
        if (!hasCloudRef) {
          pendingShas.add(el.localCasSha256);
        }
      }

      this.opts.events.publish({
        type: "cloud.sync.updated",
        cloudProjectId,
        localProjectId: project.id,
        boardId,
        state: "syncing",
        ...(board.cloudRevision !== undefined ? { cloudRevision: board.cloudRevision } : {}),
        pendingUploads: pendingShas.size,
        timestamp: Date.now(),
      });

      const resolvedBySha = new Map<
        string,
        { readonly assetId: string; readonly url?: string; readonly mimeType?: string }
      >();

      if (pendingShas.size > 0) {
        // 先查进程内已知映射，并严格按 POST /api/project-assets 白名单筛选 image/audio/video 媒体
        const needRemoteCheck: Array<{ sha256: string; kind?: string }> = [];
        for (const sha of pendingShas) {
          const meta = this.#casMeta.get(sha);
          const knownAid = meta?.cloudAssetIdByOrigin[origin];
          if (knownAid) {
            resolvedBySha.set(sha, {
              assetId: knownAid,
              ...(meta?.cloudUrlByOrigin[origin] ? { url: meta.cloudUrlByOrigin[origin] } : {}),
              ...(meta?.mimeType ? { mimeType: meta.mimeType } : {}),
            });
          } else {
            const assetKind = resolveProjectMediaAssetKind(meta?.mimeType);
            if (assetKind) {
              needRemoteCheck.push({ sha256: sha, kind: assetKind });
            }
          }
        }

        // 批量请求后端 POST /api/project-assets/check-sha256 秒传去重（按 user_id + project_id + asset_kind 隔离）
        if (needRemoteCheck.length > 0) {
          const dedupMatches = await this.opts.cloudClient.checkExistingAssetsBySha256({
            projectId: cloudProjectId,
            items: needRemoteCheck,
          });
          for (const { sha256 } of needRemoteCheck) {
            const hit = dedupMatches[sha256.toLowerCase()];
            if (hit) {
              resolvedBySha.set(sha256, hit);
              const existingMeta = this.#casMeta.get(sha256);
              if (existingMeta) {
                this.#casMeta.set(sha256, {
                  ...existingMeta,
                  cloudAssetIdByOrigin: {
                    ...existingMeta.cloudAssetIdByOrigin,
                    [origin]: hit.assetId,
                  },
                  ...(hit.url
                    ? {
                        cloudUrlByOrigin: {
                          ...existingMeta.cloudUrlByOrigin,
                          [origin]: hit.url,
                        },
                      }
                    : {}),
                });
              }
            }
          }
        }

        // 仅对云端确实不存在的新 image/audio/video 资产从本地 CAS 上传至 POST /api/project-assets（落 ProjectMediaAsset）
        for (const sha of pendingShas) {
          if (resolvedBySha.has(sha)) continue;
          const casMedia = await this.readCasMedia(sha);
          if (!resolveProjectMediaAssetKind(casMedia.mimeType)) continue;
          const filename = MIME_TO_DEFAULT_FILENAME[casMedia.mimeType] ?? `${sha.slice(0, 12)}.png`;
          const uploaded = await this.opts.cloudClient.uploadProjectCanvasAsset({
            projectId: cloudProjectId,
            bytes: casMedia.bytes,
            filename,
            mimeType: casMedia.mimeType,
            sha256: sha,
            sourceKind: "user_upload",
          });
          const canonicalUrl =
            uploaded.url ?? `/api/project-assets/${encodeURIComponent(uploaded.assetId)}/download`;
          resolvedBySha.set(sha, {
            assetId: uploaded.assetId,
            url: canonicalUrl,
            mimeType: casMedia.mimeType,
          });
          await this.ingestBytesToCas({
            bytes: casMedia.bytes,
            mimeType: casMedia.mimeType,
            cloudAssetId: uploaded.assetId,
            cloudUrl: canonicalUrl,
          });
        }
      }

      // 将上传获得的 assetId 回填到本地节点，彻底固化双向身份
      const upgradedElements = board.elements.map((el) => {
        if (!el.localCasSha256) return el;
        const resolved = resolvedBySha.get(el.localCasSha256);
        if (!resolved) return el;
        const mediaUrl =
          resolved.url ?? `/api/project-assets/${encodeURIComponent(resolved.assetId)}/download`;
        if (el.type === "image") {
          return {
            ...el,
            cloudMediaUrl: el.cloudMediaUrl ?? mediaUrl,
            media: {
              ...el.media,
              cloudAssetId: el.media.cloudAssetId ?? resolved.assetId,
            },
          };
        }
        if ("payload" in el) {
          return {
            ...el,
            cloudMediaUrl: el.cloudMediaUrl ?? mediaUrl,
            payload: {
              ...el.payload,
              assetId: resolved.assetId,
            },
          };
        }
        return {
          ...el,
          cloudMediaUrl: el.cloudMediaUrl ?? mediaUrl,
        };
      });

      const boardReady: CanonicalCanvasBoard = {
        ...board,
        cloudProjectId,
        elements: upgradedElements,
      };
      const projected = projectCanonicalBoardToWebElements(boardReady, resolvedBySha);
      const cachedSnap = this.#cachedBoards.get(cloudProjectId);
      let workingExtraCanvasData: Record<string, unknown> = {
        ...(cachedSnap?.rawExtraCanvasData ?? {}),
      };
      let workingRevision: number | undefined =
        boardReady.cloudRevision ?? cachedSnap?.cloudRevision;

      // 识别相对上次云端同步快照已在桌面端删除的网页节点 ID（桌面正交节点 document/table/scene-entry 不走墓碑表）
      const currentElementIds = new Set(boardReady.elements.map((e) => e.id));
      const deletedWebElementIds = (cachedSnap?.board.elements ?? [])
        .filter(
          (prevEl) =>
            prevEl.type !== "document" &&
            prevEl.type !== "table" &&
            prevEl.type !== "scene-entry" &&
            !currentElementIds.has(prevEl.id),
        )
        .map((prevEl) => prevEl.id);
      const deletedWebElementIdSet = new Set(deletedWebElementIds);

      if (this.getSyncGeneration(project.id) !== expectedGen) {
        return board;
      }

      // 如有删除的网页节点，先经 PATCH /api/projects/:id/canvas/elements 幂等写墓碑，防止 PUT /canvas 将省略节点插回复活
      if (deletedWebElementIds.length > 0) {
        const patchResult = await this.#applyDeletedWebElementsWithTombstone({
          cloudProjectId,
          deletedElementIds: deletedWebElementIds,
          baseRevision: workingRevision ?? 0,
        });
        if (patchResult) {
          workingRevision = patchResult.revision;
          if (patchResult.extraCanvasData) {
            workingExtraCanvasData = {
              ...workingExtraCanvasData,
              ...patchResult.extraCanvasData,
            };
          }
        }
      }

      if (this.getSyncGeneration(project.id) !== expectedGen) {
        return board;
      }

      let putRes: { readonly revision: number; readonly lastModified: number };
      let finalElements = boardReady.elements;

      try {
        putRes = await this.opts.cloudClient.putCloudProjectCanvas({
          cloudProjectId,
          canvasElements: projected.webElements,
          desktopElements: projected.desktopElements,
          extraCanvasData: workingExtraCanvasData,
          ...(workingRevision !== undefined ? { baseRevision: workingRevision } : {}),
        });
      } catch (err) {
        if (err instanceof Error && err.message.startsWith("CLOUD_REVISION_CONFLICT")) {
          // 自动三方节点级无损合并：拉取云端最新画布，保留远端新增节点（剔除本次已显式删除的网页节点），本地节点覆盖同 ID 布局与编辑
          const remoteSnap = await this.fetchOrLoadNormalizedCloudBoard(cloudProjectId, {
            forceRemote: true,
            warmAllMedia: false,
          });
          let mergeRevision = remoteSnap.cloudRevision;
          let mergeExtra: Record<string, unknown> = { ...remoteSnap.rawExtraCanvasData };

          // 若冲突发生时远端仍残留本次待删节点，基于最新 revision 补一次幂等墓碑删除
          const stillRemovable = deletedWebElementIds.filter((id) =>
            remoteSnap.board.elements.some((e) => e.id === id),
          );
          if (stillRemovable.length > 0) {
            const retryPatch = await this.#applyDeletedWebElementsWithTombstone({
              cloudProjectId,
              deletedElementIds: stillRemovable,
              baseRevision: mergeRevision,
            });
            if (retryPatch) {
              mergeRevision = retryPatch.revision;
              if (retryPatch.extraCanvasData) {
                mergeExtra = { ...mergeExtra, ...retryPatch.extraCanvasData };
              }
            }
          }

          const mergedMap = new Map(
            remoteSnap.board.elements
              .filter((e) => !deletedWebElementIdSet.has(e.id))
              .map((e) => [e.id, e]),
          );
          for (const localEl of boardReady.elements) {
            mergedMap.set(localEl.id, localEl);
          }
          finalElements = [...mergedMap.values()];
          const reProjected = projectCanonicalBoardToWebElements(
            { ...boardReady, elements: finalElements },
            resolvedBySha,
          );
          putRes = await this.opts.cloudClient.putCloudProjectCanvas({
            cloudProjectId,
            canvasElements: reProjected.webElements,
            desktopElements: reProjected.desktopElements,
            extraCanvasData: mergeExtra,
            baseRevision: mergeRevision,
          });
          workingExtraCanvasData = mergeExtra;
        } else {
          this.opts.events.publish({
            type: "cloud.sync.updated",
            cloudProjectId,
            localProjectId: project.id,
            boardId,
            state: "error",
            pendingUploads: 0,
            error: err instanceof Error ? err.message : String(err),
            timestamp: Date.now(),
          });
          throw err;
        }
      }

      const syncedBoard: CanonicalCanvasBoard = {
        ...boardReady,
        elements: finalElements,
        cloudRevision: putRes.revision,
        cloudSyncState: "synced",
      };
      const saved = await this.opts.writeLocalBoardDirect(project, syncedBoard);

      const prevSnap = this.#cachedBoards.get(cloudProjectId);
      if (prevSnap) {
        this.#cachedBoards.set(cloudProjectId, {
          ...prevSnap,
          cloudRevision: putRes.revision,
          lastModified: putRes.lastModified,
          rawExtraCanvasData: workingExtraCanvasData,
          board: saved,
        });
        await this.#persistIndex();
      }

      this.opts.events.publish({
        type: "cloud.sync.updated",
        cloudProjectId,
        localProjectId: project.id,
        boardId,
        state: "synced",
        cloudRevision: putRes.revision,
        pendingUploads: 0,
        timestamp: Date.now(),
      });
      return saved;
    })().finally(() => {
      this.#activeSyncRuns.delete(runKey);
    });

    this.#activeSyncRuns.set(runKey, run);
    return run;
  }

  /**
   * 通过 PATCH /api/projects/:id/canvas/elements 对已删网页节点写入墓碑（按 2000 条分片），
   * 遇 409 乐观锁冲突时自动拉取最新云端版本号重试一次；仅当旧桩未实现该接口（404/405）时安全跳过。
   */
  async #applyDeletedWebElementsWithTombstone(params: {
    readonly cloudProjectId: string;
    readonly deletedElementIds: readonly string[];
    readonly baseRevision: number;
  }): Promise<{
    readonly revision: number;
    readonly extraCanvasData?: Record<string, unknown>;
  } | null> {
    let currentRevision = Math.max(0, Math.floor(params.baseRevision));
    let latestExtra: Record<string, unknown> | undefined;

    for (let offset = 0; offset < params.deletedElementIds.length; offset += 2000) {
      const chunk = params.deletedElementIds.slice(offset, offset + 2000);
      const sortedKey = [...chunk].sort().join(",");
      const opHash = computeSha256Hex(
        `${params.cloudProjectId}:${currentRevision}:${sortedKey}`,
      ).slice(0, 24);
      const operationId = `desk_del_${opHash}`;

      try {
        const res = await this.opts.cloudClient.patchDeleteCloudCanvasElements({
          cloudProjectId: params.cloudProjectId,
          operationId,
          baseRevision: currentRevision,
          deletedElementIds: chunk,
        });
        currentRevision = res.revision;
        if (res.rawCanvasData) {
          const {
            canvasElements: _c,
            elements: _e,
            desktopElements: _d,
            ...rest
          } = res.rawCanvasData;
          latestExtra = { ...(latestExtra ?? {}), ...rest };
        }
      } catch (err) {
        if (err instanceof CloudHttpError && (err.status === 404 || err.status === 405)) {
          return null;
        }
        if (err instanceof Error && err.message.startsWith("CLOUD_REVISION_CONFLICT")) {
          const remoteSnap = await this.fetchOrLoadNormalizedCloudBoard(params.cloudProjectId, {
            forceRemote: true,
            warmAllMedia: false,
          });
          currentRevision = remoteSnap.cloudRevision;
          const remainingChunk = chunk.filter((id) =>
            remoteSnap.board.elements.some((e) => e.id === id),
          );
          if (remainingChunk.length === 0) {
            latestExtra = { ...(latestExtra ?? {}), ...remoteSnap.rawExtraCanvasData };
            continue;
          }
          const retryHash = computeSha256Hex(
            `${params.cloudProjectId}:${currentRevision}:${[...remainingChunk].sort().join(",")}`,
          ).slice(0, 24);
          const retryRes = await this.opts.cloudClient.patchDeleteCloudCanvasElements({
            cloudProjectId: params.cloudProjectId,
            operationId: `desk_del_${retryHash}`,
            baseRevision: currentRevision,
            deletedElementIds: remainingChunk,
          });
          currentRevision = retryRes.revision;
          if (retryRes.rawCanvasData) {
            const {
              canvasElements: _c,
              elements: _e,
              desktopElements: _d,
              ...rest
            } = retryRes.rawCanvasData;
            latestExtra = { ...(latestExtra ?? {}), ...rest };
          }
          continue;
        }
        throw err;
      }
    }

    return {
      revision: currentRevision,
      ...(latestExtra ? { extraCanvasData: latestExtra } : {}),
    };
  }

  /** 从云端增量拉取最新画布节点并与当前本地画布合并 */
  async pullBoardFromCloud(
    project: ProjectState,
    boardId: string,
  ): Promise<CanonicalCanvasBoard> {
    const localBoard = await this.opts.readLocalBoard(project, boardId);
    const cloudProjectId =
      boardId === "main"
        ? (localBoard.cloudProjectId ?? resolveProjectCloudId(project))
        : localBoard.cloudProjectId;
    if (!cloudProjectId) {
      throw new Error("当前画布尚未关联网页版云端画布");
    }
    const remoteSnap = await this.fetchOrLoadNormalizedCloudBoard(cloudProjectId, {
      forceRemote: true,
      boardIdOverride: boardId,
      warmAllMedia: true,
    });
    // 保留本地独有的桌面扩展节点（如工程绑定的 GDD document / table / scene-entry）
    const remoteIds = new Set(remoteSnap.board.elements.map((e) => e.id));
    const localDesktopExtras = localBoard.elements.filter(
      (e) =>
        !remoteIds.has(e.id) &&
        (e.type === "document" || e.type === "table" || e.type === "scene-entry"),
    );
    const merged: CanonicalCanvasBoard = {
      ...remoteSnap.board,
      id: boardId,
      ...(localBoard.cloudGameId ? { cloudGameId: localBoard.cloudGameId } : {}),
      ...(localBoard.sortOrder !== undefined ? { sortOrder: localBoard.sortOrder } : {}),
      cloudProjectId,
      cloudRevision: remoteSnap.cloudRevision,
      cloudSyncState: "synced",
      elements: [...remoteSnap.board.elements, ...localDesktopExtras],
    };
    return this.opts.writeLocalBoardDirect(project, merged);
  }

  async #warmExtractedRefsInBackground(
    cloudProjectId: string,
    refs: readonly ExtractedCloudMediaRef[],
  ): Promise<void> {
    // 缩略图排前面优先预热，原图紧随其后静默落入本地 CAS
    const orderedUrls = [
      ...refs.filter((r) => r.isThumbnail).map((r) => r.url),
      ...refs.filter((r) => !r.isThumbnail).map((r) => r.url),
    ];
    await this.#warmUrlsInBackground(orderedUrls);

    // 预热完成后刷新缓存快照中的 localCasSha256 引用
    const snap = this.#cachedBoards.get(cloudProjectId);
    if (snap) {
      let updated = false;
      const nextElements = snap.board.elements.map((el) => {
        if (el.localCasSha256 && this.opts.cas.hasBlob(el.localCasSha256)) return el;
        const sha =
          (el.type === "image" && el.media.cloudAssetId
            ? this.lookupLocalCasSha256(el.media.cloudAssetId)
            : undefined) ??
          (el.cloudMediaUrl ? this.lookupLocalCasSha256(el.cloudMediaUrl) : undefined);
        if (sha) {
          updated = true;
          return { ...el, localCasSha256: sha };
        }
        return el;
      });
      if (updated) {
        this.#cachedBoards.set(cloudProjectId, {
          ...snap,
          board: { ...snap.board, elements: nextElements },
        });
        await this.#persistIndex();
      }
    }
  }

  async #warmUrlsInBackground(urls: readonly string[]): Promise<void> {
    const origin = this.opts.auth.getCloudBaseUrl();
    // 同时过滤已命中本地 CAS 与已在途单飞下载的 URL，避免列表预热与画布打开并发重下同一资源
    const missing = [...new Set(urls.map((u) => u.trim()).filter(Boolean))].filter(
      (u) => !this.lookupLocalCasSha256(u) && !this.#inFlightFetches.has(`${origin}::${u}`),
    );
    if (missing.length === 0) return;

    // 批量预签并经 resolveOrFetchCloudMedia 单飞通道复用返回的短期签名直连地址
    const preSignedMap = await this.opts.cloudClient
      .batchSignMediaUrls(missing.slice(0, 80))
      .catch(() => new Map<string, { readonly url: string; readonly delivery: "direct" | "proxy" }>());

    const concurrency = 3;
    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, missing.length) }, async () => {
      while (cursor < missing.length) {
        const idx = cursor++;
        const url = missing[idx];
        if (!url) continue;
        const signed = preSignedMap.get(url);
        const directUrl =
          signed && signed.delivery === "direct" && /^https?:\/\//iu.test(signed.url)
            ? signed.url
            : undefined;
        await this.resolveOrFetchCloudMedia(url, directUrl).catch(() => undefined);
      }
    });
    await Promise.all(workers);
  }

  async #persistIndex(): Promise<void> {
    const run = async (): Promise<void> => {
      const data: PersistedLocalFirstIndex = {
        version: 1,
        accountScopeKey: this.#accountScopeKey,
        casMetaBySha256: Object.fromEntries(this.#casMeta.entries()),
        sha256ByCloudKey: Object.fromEntries(this.#sha256ByCloudKey.entries()),
        projectSummaries: this.#projectSummaries,
        cachedBoardsByProjectId: Object.fromEntries(this.#cachedBoards.entries()),
      };
      const tmp = `${this.#indexPath}.${randomUUID()}.tmp`;
      try {
        await writeFile(tmp, JSON.stringify(data), "utf8");
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            await rename(tmp, this.#indexPath);
            return;
          } catch (err) {
            const code = (err as NodeJS.ErrnoException).code;
            if (attempt < 2 && (code === "EPERM" || code === "EBUSY" || code === "EACCES")) {
              await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
              continue;
            }
            throw err;
          }
        }
      } catch (err) {
        await rm(tmp, { force: true }).catch(() => undefined);
        throw err;
      }
    };
    const next = this.#persistQueue.then(run, run);
    this.#persistQueue = next.catch(() => undefined);
    await next;
  }

  dispose(): void {
    for (const timer of this.#writeBehindTimers.values()) {
      clearTimeout(timer);
    }
    this.#writeBehindTimers.clear();
  }
}

/** 纯 JS 魔数嗅探常见媒体 MIME，零外部依赖 */
function sniffMimeFromMagicBytes(bytes: Buffer): string {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  if (
    bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WAVE"
  ) {
    return "audio/wav";
  }
  if (bytes.length >= 4 && bytes.toString("ascii", 0, 4) === "OggS") {
    return "audio/ogg";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes.length >= 4 && bytes.toString("ascii", 0, 4) === "GIF8") {
    return "image/gif";
  }
  if (
    (bytes.length >= 3 && bytes.toString("ascii", 0, 3) === "ID3") ||
    (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0)
  ) {
    return "audio/mpeg";
  }
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    return "application/zip";
  }
  return "application/octet-stream";
}

export { computeSha256Hex };
