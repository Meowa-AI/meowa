// 本地守护进程透明云网关与内容寻址物化桥（AssetMaterializer）
// 核心职责：
// 1. 基于 SHA-256 避免同一本地贴图重复上传 /api/v2/assets/upload（绑定当前 cloudBaseUrl 隔离环境）；
// 2. 持久化正在执行中的 V2 异步任务（pending-v2-jobs.json），客户端重启后自动续接 /wait 并落盘产物；
// 3. 经 /api/v2/media/access 签名下载并强校验 Content-Type 白名单后，通过 WorkspaceWriteCoordinator 原子落盘到工程目录；
// 4. 为前端 <img>/<audio>/<video> 提供免自定义 Header 的本地鉴权缓存代理流（/cloud-media/:assetId）。

import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  AssetLinkRecord,
  MeowaV2JobOutputProjection,
  MeowaV2WorkflowKind,
  TrackedV2JobRecord,
} from "../../shared/cloud-v2-contract.js";
import { PROJECT_PATHS } from "../../shared/project-layout.js";
import {
  assertRealPathInsideWorkspace,
  computeSha256Hex,
  type WorkspaceWriteCoordinator,
} from "../workspace/write-coordinator.js";
import type { SqliteHarnessLedger } from "../infra/sqlite-ledger.js";
import type { MeowaCloudAuthManager } from "./pkce-auth.js";
import { CloudHttpError, type MeowaCloudV2Client } from "./v2-client.js";

const MIME_TO_EXT: Readonly<Record<string, string>> = {
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/jpeg": ".jpg",
  "audio/ogg": ".ogg",
  "audio/wav": ".wav",
  "audio/mpeg": ".mp3",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "application/zip": ".zip",
};

function guessInputMime(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".webp") return "image/webp";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".gif") return "image/gif";
  if (ext === ".wav") return "audio/wav";
  if (ext === ".ogg") return "audio/ogg";
  if (ext === ".mp3") return "audio/mpeg";
  return "image/png";
}

interface StoredUploadCache {
  readonly version: 1;
  /** 键格式为 `${cloudOrigin}::${sha256}` -> cloudAssetId */
  readonly uploads: Record<string, string>;
}

interface StoredTrackedJobs {
  readonly version: 1;
  readonly jobs: readonly TrackedV2JobRecord[];
}

export class AssetMaterializer {
  readonly #uploadCachePath: string;
  readonly #jobsPath: string;
  readonly #mediaCacheDir: string;
  #uploads: Record<string, string> = {};
  #jobs: TrackedV2JobRecord[] = [];
  #ledger: SqliteHarnessLedger | null = null;
  #casIngestHook:
    | ((params: {
        readonly bytes: Buffer;
        readonly mimeType: string;
        readonly cloudAssetId?: string;
        readonly cloudUrl?: string;
      }) => Promise<string>)
    | null = null;
  /** 进程内活跃计费请求去重锁（同指纹请求并发触发时直接复用在途 Promise，杜绝并发双发扣费） */
  readonly #inFlightSubmissions = new Map<string, Promise<readonly AssetLinkRecord[]>>();

  constructor(
    private readonly dataDirectory: string,
    private readonly auth: MeowaCloudAuthManager,
    private readonly client: MeowaCloudV2Client,
    private readonly coordinator: WorkspaceWriteCoordinator,
    private readonly onJobMaterialized?: (
      projectId: string,
      files: readonly AssetLinkRecord[],
      workspacePath: string,
    ) => Promise<void> | void,
  ) {
    this.#uploadCachePath = path.join(dataDirectory, "v2-upload-sha256-cache.json");
    this.#jobsPath = path.join(dataDirectory, "v2-tracked-jobs.json");
    this.#mediaCacheDir = path.join(dataDirectory, "cloud-media-cache");
  }

  /** 绑定 SQLite 持久 outbox 账本，确保提交计费任务前先落盘确定性 Idempotency-Key */
  setLedger(ledger: SqliteHarnessLedger): void {
    this.#ledger = ledger;
  }

  /** 绑定 Local-First 全局 CAS 入库钩子：所有 V2 生成的云资产下载落地瞬间自动封存入本机永久 CAS，永不二次下载 */
  setCasIngestHook(
    hook: (params: {
      readonly bytes: Buffer;
      readonly mimeType: string;
      readonly cloudAssetId?: string;
      readonly cloudUrl?: string;
    }) => Promise<string>,
  ): void {
    this.#casIngestHook = hook;
  }

  async load(): Promise<void> {
    await mkdir(this.#mediaCacheDir, { recursive: true });
    try {
      const rawCache = JSON.parse(
        await readFile(this.#uploadCachePath, "utf8"),
      ) as Partial<StoredUploadCache>;
      if (rawCache.version === 1 && rawCache.uploads) {
        this.#uploads = { ...rawCache.uploads };
      }
    } catch {
      // 首次启动无缓存
    }

    try {
      const rawJobs = JSON.parse(
        await readFile(this.#jobsPath, "utf8"),
      ) as Partial<StoredTrackedJobs>;
      if (rawJobs.version === 1 && Array.isArray(rawJobs.jobs)) {
        this.#jobs = [...rawJobs.jobs];
      }
    } catch {
      // 首次启动无历史任务
    }
  }

  listJobs(projectId?: string): readonly TrackedV2JobRecord[] {
    const filtered = projectId
      ? this.#jobs.filter((j) => j.projectId === projectId)
      : this.#jobs;
    return [...filtered].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /**
   * 守护进程启动后自动扫描未终结的 V2 任务并在后台恢复 /wait 轮询与落盘物化
   */
  recoverPendingJobsInBackground(): void {
    if (!this.auth.getAccessToken()) return;
    const pending = this.#jobs.filter((j) => j.status === "queued" || j.status === "running");
    for (const record of pending) {
      void this.#waitAndMaterializeTrackedJob(record).catch(() => undefined);
    }
  }

  /**
   * 将任意本地工程文件（如手绘草图、Codex/BYOK 生成原图）幂等转换为云端 V2 asset_id：
   * 缓存键严格按 `(cloudOrigin, accountId, cloudProjectId, sha256)` 四元组隔离，杜绝跨账号或跨项目 pfile_* 越权引用。
   */
  async ensureCloudInputAssetId(
    workspacePath: string,
    relativeOrFullPath: string,
    options?: {
      readonly cloudProjectId?: string;
      readonly forceReupload?: boolean;
    },
  ): Promise<{ readonly assetId: string; readonly sha256: string; readonly mimeType: string }> {
    const relInput = path.isAbsolute(relativeOrFullPath)
      ? path.relative(workspacePath, relativeOrFullPath)
      : relativeOrFullPath;
    const { targetFullPath: safePath } = await assertRealPathInsideWorkspace(
      workspacePath,
      relInput,
    );
    const bytes = await readFile(safePath);
    const sha256 = computeSha256Hex(bytes);
    const mimeType = guessInputMime(safePath);
    const accountKey = this.auth.getAccountIdentityKey() ?? "anon";
    const projScope = options?.cloudProjectId?.trim() || "null";
    const cacheKey = `${this.auth.getCloudBaseUrl()}::${accountKey}::${projScope}::${sha256}`;

    if (!options?.forceReupload) {
      const cachedAssetId = this.#uploads[cacheKey];
      if (cachedAssetId) {
        return { assetId: cachedAssetId, sha256, mimeType };
      }
    }

    const uploaded = await this.client.uploadInputAsset({
      bytes,
      filename: path.basename(safePath),
      mimeType,
      sha256,
      ...(options?.cloudProjectId ? { projectId: options.cloudProjectId } : {}),
    });
    this.#uploads[cacheKey] = uploaded.assetId;
    await this.#persistUploadCache();
    return { assetId: uploaded.assetId, sha256, mimeType };
  }

  /**
   * 直接将内存字节（如本地 CAS 或云画布已缓存图片）幂等上传为云端 V2 输入资产（pfile_*），
   * 按 `(cloudOrigin, accountId, cloudProjectId, sha256)` 隔离缓存，支撑画布节点一键引用到 V2 改图/去背/多视图。
   */
  async ensureCloudInputAssetFromBytes(params: {
    readonly bytes: Buffer;
    readonly filename: string;
    readonly mimeType: string;
    readonly cloudProjectId?: string;
    readonly forceReupload?: boolean;
  }): Promise<{ readonly assetId: string; readonly sha256: string; readonly mimeType: string }> {
    const sha256 = computeSha256Hex(params.bytes);
    const accountKey = this.auth.getAccountIdentityKey() ?? "anon";
    const projScope = params.cloudProjectId?.trim() || "null";
    const cacheKey = `${this.auth.getCloudBaseUrl()}::${accountKey}::${projScope}::${sha256}`;
    if (!params.forceReupload) {
      const cached = this.#uploads[cacheKey];
      if (cached) {
        return { assetId: cached, sha256, mimeType: params.mimeType };
      }
    }
    const uploaded = await this.client.uploadInputAsset({
      bytes: params.bytes,
      filename: params.filename,
      mimeType: params.mimeType,
      sha256,
      ...(params.cloudProjectId ? { projectId: params.cloudProjectId } : {}),
    });
    this.#uploads[cacheKey] = uploaded.assetId;
    await this.#persistUploadCache();
    return { assetId: uploaded.assetId, sha256, mimeType: params.mimeType };
  }

  /**
   * 端到端提交 V2 异步资产工序、持久化任务状态、长轮询完成并将最终产物投影安全写入工程目录
   */
  async runAndMaterializeV2Workflow(params: {
    readonly projectId: string;
    readonly workspacePath: string;
    readonly workflow: MeowaV2WorkflowKind;
    readonly localInputPath?: string;
    readonly payload?: Record<string, unknown>;
    readonly targetSubdir?: string;
    readonly baseFilename?: string;
    readonly signal?: AbortSignal;
  }): Promise<readonly AssetLinkRecord[]> {
    const mergedPayload: Record<string, unknown> = { ...(params.payload ?? {}) };
    if (params.localInputPath) {
      const { assetId } = await this.ensureCloudInputAssetId(
        params.workspacePath,
        params.localInputPath,
      );
      // 后端所有 /api/v2/* 均开启 Pydantic extra="forbid"，严格按各端点真实输入字段写入，严禁塞入多别名触发 422
      if (
        params.workflow === "pixelate" ||
        params.workflow === "remove-background" ||
        params.workflow === "spine-reskin" ||
        params.workflow === "image-edit" ||
        params.workflow === "image-layer-split" ||
        params.workflow === "character-multi-view" ||
        params.workflow === "normal-map" ||
        params.workflow === "seamless-loop" ||
        params.workflow === "image-expand" ||
        params.workflow === "animate-v1"
      ) {
        mergedPayload.source_asset_id = assetId;
      } else if (
        params.workflow === "image-generate" ||
        params.workflow === "pixel-template" ||
        params.workflow === "pixel-general" ||
        params.workflow === "pixel-asset-pack" ||
        params.workflow === "pixel-exact-generate" ||
        params.workflow === "hd-template" ||
        params.workflow === "asset-clone" ||
        params.workflow === "ui-generate" ||
        params.workflow === "map-tileset" ||
        params.workflow === "map-texture" ||
        params.workflow === "map-isometric" ||
        params.workflow === "map-hd-isometric" ||
        params.workflow === "spine-template" ||
        params.workflow === "music-generate"
      ) {
        const existingRefs = Array.isArray(mergedPayload.reference_asset_ids)
          ? (mergedPayload.reference_asset_ids as unknown[]).filter(
              (v): v is string => typeof v === "string" && v.trim().length > 0,
            )
          : [];
        if (!existingRefs.includes(assetId)) {
          existingRefs.push(assetId);
        }
        mergedPayload.reference_asset_ids = existingRefs;
      } else {
        throw new Error(
          `工作流 ${params.workflow} 不支持附带本地输入文件参数（请勿传入 localInputPath）`,
        );
      }
    }

    const defaultSubdir =
      params.workflow === "sfx-generate" ||
      params.workflow === "music-generate" ||
      params.workflow === "tts-generate"
        ? "assets/audio"
        : params.workflow === "spine-template" || params.workflow === "spine-reskin"
          ? "assets/spine"
          : "assets/sprites";

    const cleanSubdir = (params.targetSubdir ?? defaultSubdir)
      .replace(/\\/gu, "/")
      .replace(/^\/+|\/+$/gu, "");
    const cleanBase = (params.baseFilename ?? `${params.workflow}_${Date.now().toString(36)}`)
      .replace(/[^a-zA-Z0-9_-]+/gu, "_")
      .replace(/^_+|_+$/gu, "");

    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify({
          projectId: params.projectId,
          workflow: params.workflow,
          payload: mergedPayload,
          targetSubdir: cleanSubdir,
          baseFilename: cleanBase,
        }),
        "utf8",
      )
      .digest("hex");

    const activeRun = this.#inFlightSubmissions.get(fingerprint);
    if (activeRun) {
      return activeRun;
    }

    const executeFlow = async (): Promise<readonly AssetLinkRecord[]> => {
      // 事先将确定性 intentId/idempotencyKey 写入持久 SQLite outbox，崩溃重连时严禁随机换键重发扣费请求！
      const intentId = `v2_intent_${fingerprint.slice(0, 32)}`;
      const idempotencyKey = `meowa-v2-${fingerprint.slice(0, 40)}`;

      if (this.#ledger) {
        const existingIntent = await this.#ledger.recordCloudOutboxIntent({
          intentId,
          projectId: params.projectId,
          idempotencyKey,
          workflow: params.workflow,
        });
        if (existingIntent.state === "outcome_unknown") {
          throw new Error(
            `Cloud V2 outbox intent "${intentId}" is in OUTCOME_UNKNOWN state after an interrupted submission; refusing blind re-billing without manual verification.`,
          );
        }
        if (existingIntent.job_id) {
          const boundRecord = this.#jobs.find((j) => j.jobId === existingIntent.job_id);
          if (boundRecord) {
            return this.#waitAndMaterializeTrackedJob(boundRecord, params.signal);
          }
        }
      }

      let initialView;
      try {
        initialView = await this.client.submitWorkflowJob(
          params.workflow,
          mergedPayload,
          idempotencyKey,
        );
      } catch (err) {
        if (this.#ledger) {
          // 明确未扣费的 4xx 客户端拒绝（如 401 登录过期 / 402 积分不足 / 400 参数错）标为 failed 允许用户修复后重试；
          // 仅网络中断/超时/5xx 等结果未明错误才标为 outcome_unknown 以阻止盲目重复扣费
          const nextState =
            err instanceof CloudHttpError && err.isDeterministicClientRejection()
              ? "failed"
              : "outcome_unknown";
          await this.#ledger
            .updateCloudOutbox({ intentId, state: nextState })
            .catch(() => undefined);
        }
        throw err;
      }

      if (this.#ledger) {
        await this.#ledger.updateCloudOutbox({
          intentId,
          state: "job_bound",
          jobId: initialView.jobId,
        });
      }

      const nowIso = new Date().toISOString();
      const tracked: TrackedV2JobRecord = {
        jobId: initialView.jobId,
        projectId: params.projectId,
        workspacePath: params.workspacePath,
        workflow: params.workflow,
        targetSubdir: cleanSubdir,
        baseFilename: cleanBase || "asset",
        status: initialView.status,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await this.#upsertJobRecord(tracked);

      const res = await this.#waitAndMaterializeTrackedJob(tracked, params.signal);
      if (this.#ledger) {
        await this.#ledger
          .updateCloudOutbox({ intentId, state: "completed", jobId: initialView.jobId })
          .catch(() => undefined);
      }
      return res;
    };

    const promise = executeFlow().finally(() => {
      this.#inFlightSubmissions.delete(fingerprint);
    });
    this.#inFlightSubmissions.set(fingerprint, promise);
    return promise;
  }

  async #waitAndMaterializeTrackedJob(
    record: TrackedV2JobRecord,
    signal?: AbortSignal,
  ): Promise<readonly AssetLinkRecord[]> {
    const finalView = await this.client.waitForJobCompletion(record.jobId, { signal });
    if (finalView.status !== "succeeded") {
      const errMsg =
        finalView.errorMessage ?? `Cloud V2 job ${record.jobId} ended with ${finalView.status}`;
      await this.#upsertJobRecord({
        ...record,
        status: finalView.status,
        updatedAt: new Date().toISOString(),
        errorMessage: errMsg,
      });
      throw new Error(errMsg);
    }

    const materialized = await this.#downloadAndWriteProjections(record, finalView.outputs);
    await this.#upsertJobRecord({
      ...record,
      status: "succeeded",
      updatedAt: new Date().toISOString(),
      materializedFiles: materialized,
    });
    await this.onJobMaterialized?.(record.projectId, materialized, record.workspacePath);
    return materialized;
  }

  async #downloadAndWriteProjections(
    record: TrackedV2JobRecord,
    outputs: readonly MeowaV2JobOutputProjection[],
  ): Promise<readonly AssetLinkRecord[]> {
    const batchWrites: Array<{ relativePath: string; content: Buffer }> = [];
    const linkRecords: AssetLinkRecord[] = [];

    for (let idx = 0; idx < outputs.length; idx += 1) {
      const out = outputs[idx]!;
      const downloaded = await this.client.downloadSignedMedia({
        assetId: out.assetId,
        downloadPath: out.downloadPath,
      });
      const ext = MIME_TO_EXT[downloaded.mimeType] ?? ".bin";
      const suffix = outputs.length === 1 ? "" : `_${out.outputKey || idx}`;
      const relPath = `${record.targetSubdir}/${record.baseFilename}${suffix}${ext}`;
      const sha256 = computeSha256Hex(downloaded.bytes);

      // 同步写入本地云媒体展示缓存与全局 Local-First CAS 资产池，加速画布与跨项目复用 0ms 秒开
      if (this.#casIngestHook) {
        await this.#casIngestHook({
          bytes: downloaded.bytes,
          mimeType: downloaded.mimeType,
          ...(out.assetId ? { cloudAssetId: out.assetId } : {}),
          ...(out.downloadPath ? { cloudUrl: out.downloadPath } : {}),
        }).catch(() => undefined);
      }
      if (out.assetId) {
        const cacheMetaPath = path.join(this.#mediaCacheDir, `${out.assetId}.meta.json`);
        const cacheBinPath = path.join(this.#mediaCacheDir, `${out.assetId}.bin`);
        await writeFile(cacheBinPath, downloaded.bytes);
        await writeFile(
          cacheMetaPath,
          JSON.stringify({ mimeType: downloaded.mimeType, sha256 }),
          "utf8",
        );
      }

      const defaultPixel =
        record.workflow === "pixelate" || record.workflow === "pixel-exact-generate";
      batchWrites.push({ relativePath: relPath, content: downloaded.bytes });
      linkRecords.push({
        sha256,
        ...(out.assetId ? { cloudAssetId: out.assetId } : {}),
        workspaceRelativePath: relPath,
        mimeType: downloaded.mimeType,
        renderingMode: out.renderingMode ?? (defaultPixel ? "pixelated" : "smooth"),
        jobId: record.jobId,
      });
    }

    if (batchWrites.length > 0) {
      await this.coordinator.writeBatchAtomically(record.workspacePath, batchWrites);
      await this.#appendWorkspaceAssetLinks(record.workspacePath, linkRecords);
    }

    return linkRecords;
  }

  /**
   * 为本地前端 <img>/<audio>/<video> 代理读取云端 asset_id 媒体（优先命中磁盘缓存，未命中时自动换取短期签名并缓存）
   */
  async readCachedOrRemoteCloudMedia(
    assetId: string,
  ): Promise<{ readonly bytes: Buffer; readonly mimeType: string }> {
    const safeId = assetId.replace(/[^a-zA-Z0-9_-]/gu, "");
    if (!safeId) {
      throw new Error("Invalid cloud asset ID");
    }
    const cacheMetaPath = path.join(this.#mediaCacheDir, `${safeId}.meta.json`);
    const cacheBinPath = path.join(this.#mediaCacheDir, `${safeId}.bin`);

    if (existsSync(cacheMetaPath) && existsSync(cacheBinPath)) {
      const [metaRaw, bytes] = await Promise.all([
        readFile(cacheMetaPath, "utf8"),
        readFile(cacheBinPath),
      ]);
      const meta = JSON.parse(metaRaw) as { mimeType?: string };
      return { bytes, mimeType: meta.mimeType ?? "application/octet-stream" };
    }

    const downloaded = await this.client.downloadSignedMedia({ assetId: safeId });
    await writeFile(cacheBinPath, downloaded.bytes);
    await writeFile(
      cacheMetaPath,
      JSON.stringify({
        mimeType: downloaded.mimeType,
        sha256: computeSha256Hex(downloaded.bytes),
      }),
      "utf8",
    );
    return downloaded;
  }

  async #appendWorkspaceAssetLinks(
    workspacePath: string,
    records: readonly AssetLinkRecord[],
  ): Promise<void> {
    const localDir = path.join(workspacePath, PROJECT_PATHS.localTransientDir);
    await mkdir(localDir, { recursive: true });
    const linksFile = path.join(localDir, "asset-links.json");
    let existing: AssetLinkRecord[] = [];
    try {
      const parsed = JSON.parse(await readFile(linksFile, "utf8")) as unknown;
      if (Array.isArray(parsed)) existing = parsed as AssetLinkRecord[];
    } catch {
      // 忽略首次不存在
    }
    const byPath = new Map(existing.map((r) => [r.workspaceRelativePath, r]));
    for (const rec of records) {
      byPath.set(rec.workspaceRelativePath, rec);
    }
    const temp = `${linksFile}.tmp`;
    await writeFile(temp, JSON.stringify([...byPath.values()], null, 2), "utf8");
    await rename(temp, linksFile);
  }

  async #persistUploadCache(): Promise<void> {
    const temp = `${this.#uploadCachePath}.tmp`;
    const data: StoredUploadCache = { version: 1, uploads: this.#uploads };
    await writeFile(temp, JSON.stringify(data, null, 2), "utf8");
    await rename(temp, this.#uploadCachePath);
  }

  async #upsertJobRecord(nextRecord: TrackedV2JobRecord): Promise<void> {
    this.#jobs = [
      ...this.#jobs.filter((j) => j.jobId !== nextRecord.jobId).slice(-99),
      nextRecord,
    ];
    const temp = `${this.#jobsPath}.tmp`;
    const data: StoredTrackedJobs = { version: 1, jobs: this.#jobs };
    await writeFile(temp, JSON.stringify(data, null, 2), "utf8");
    await rename(temp, this.#jobsPath);
  }
}
