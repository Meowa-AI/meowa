// 持久化异步视频任务调度器（VideoJobScheduler）与流式画布成片回写服务
// 严格遵循 v2.0 架构与对抗验收标准：
// 1. 持久化 Job 队列（单重型渲染并发上限，防挤爆普通用户机器），立即返回 jobId 杜绝 MCP 超时；
// 2. 启动前执行磁盘剩余空间预检（>= 256MiB），子进程纳入 registerProjectProcess 整树回收；
// 3. 同一交付批次中英文渲染共用冻结快照，发布前二次校验未取消与修订代次（防 Undo 后过期任务覆盖当前交付）；
// 4. 专用 video_attach_to_canvas 流式入 CAS + FFmpeg 抽封面缩略图，绕开 32MB 图音拖入接口。

import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, stat, statfs, writeFile } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import {
  assertSafeVideoSlug,
  formatSrtFromTracks,
  type RenderManifest,
  type VideoJobKind,
  type VideoJobRecord,
  type VideoLocaleDeliveryOutput,
  type VideoQualityPreset,
} from "@meowa/video-core";
import type { CanvasStandardWebNode } from "../../shared/canvas-contract.js";
import type { ProjectState } from "../../shared/contracts.js";
import type { RuntimeEventBus } from "../../shared/events.js";
import type { CanvasWorkspaceService } from "../canvas/canvas-service.js";
import type { ImmutableCasStore } from "../infra/safe-fs.js";
import { writeStoredAsync } from "../infra/stored.js";
import type { ModuleManager } from "../modules/module-manager.js";
import { registerProjectProcess, terminateProjectProcess } from "../process-lifecycle.js";
import { runLayeredVideoAudit } from "./auditor.js";
import type { VideoProjectService } from "./project-service.js";
import { buildIsolatedVideoWorkerEnv, resolveVideoRuntimePaths } from "./runtime-resolver.js";

const MIN_FREE_DISK_BYTES = 256 * 1024 * 1024;
const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));

export interface StartVideoJobInput {
  readonly slug: string;
  readonly kind: VideoJobKind;
  readonly locales?: readonly string[];
  readonly quality?: VideoQualityPreset;
  readonly alsoClean?: boolean;
  readonly audit?: boolean;
  readonly concurrency?: number;
}

export interface VideoJobSchedulerOptions {
  readonly dataDirectory: string;
  readonly repositoryRoot: string;
  readonly videoProjects: VideoProjectService;
  readonly canvasService: CanvasWorkspaceService;
  readonly cas: ImmutableCasStore;
  readonly modules: ModuleManager;
  readonly events: RuntimeEventBus;
  readonly getProjectCommitSeq?: (projectId: string) => Promise<number>;
  /** 可选注入自定义渲染执行器（供单元测试离线验证全链路，无需真起浏览器） */
  readonly renderExecutorOverride?: (params: {
    readonly manifest: RenderManifest;
    readonly inputBundleDir: string;
    readonly outputVideoPath: string;
    readonly signal: AbortSignal;
    readonly onProgress: (pct: number, phase: string) => void;
  }) => Promise<void>;
}

export class VideoJobScheduler {
  readonly #jobsDir: string;
  readonly #jobsById = new Map<string, VideoJobRecord>();
  readonly #activeControllers = new Map<string, AbortController>();
  readonly #activeChildren = new Map<string, ChildProcess>();
  /** 单重型渲染串行锁，防止并行多路无头浏览器打满 CPU 与内存 */
  #renderChain: Promise<void> = Promise.resolve();

  constructor(private readonly opts: VideoJobSchedulerOptions) {
    this.#jobsDir = path.join(opts.dataDirectory, "video-jobs");
  }

  /** 启动时恢复历史任务记录（异常退出遗留的 running/queued 任务诚实标为 failed 便于重启续跑） */
  async load(): Promise<void> {
    await mkdir(this.#jobsDir, { recursive: true });
    const indexPath = path.join(this.#jobsDir, "jobs-index.json");
    if (!existsSync(indexPath)) return;
    try {
      const raw = JSON.parse(await readFile(indexPath, "utf8")) as {
        jobs?: readonly VideoJobRecord[];
      };
      let mutated = false;
      for (const job of raw.jobs ?? []) {
        if (job.state === "running" || job.state === "queued") {
          mutated = true;
          this.#jobsById.set(job.jobId, {
            ...job,
            state: "failed",
            phase: "interrupted",
            error: "应用重启导致上次视频任务中断，可重新发起任务继续。",
            updatedAt: new Date().toISOString(),
            finishedAt: new Date().toISOString(),
          });
        } else {
          this.#jobsById.set(job.jobId, job);
        }
      }
      if (mutated) {
        await this.#persistAll();
      }
    } catch {
      // 忽略损坏历史索引
    }
  }

  listJobs(projectId: string, videoSlug?: string): readonly VideoJobRecord[] {
    return [...this.#jobsById.values()]
      .filter((j) => j.projectId === projectId && (!videoSlug || j.videoSlug === videoSlug))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getJob(jobId: string): VideoJobRecord | null {
    return this.#jobsById.get(jobId) ?? null;
  }

  /** 取消进行中任务并回收整棵子进程树 */
  async cancelJob(jobId: string): Promise<VideoJobRecord | null> {
    const job = this.#jobsById.get(jobId);
    if (!job) return null;
    if (job.state === "succeeded" || job.state === "failed" || job.state === "cancelled") {
      return job;
    }
    this.#activeControllers.get(jobId)?.abort();
    const child = this.#activeChildren.get(jobId);
    if (child) {
      await terminateProjectProcess(child).catch(() => undefined);
      this.#activeChildren.delete(jobId);
    }
    const updated: VideoJobRecord = {
      ...job,
      state: "cancelled",
      phase: "cancelled",
      error: "任务已被用户取消",
      updatedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
    };
    await this.#updateJob(updated);
    return updated;
  }

  /** 立即入队持久化异步视频任务并返回 jobId（杜绝长渲染触发 MCP 超时） */
  async startJob(project: ProjectState, input: StartVideoJobInput): Promise<VideoJobRecord> {
    const slug = assertSafeVideoSlug(input.slug);
    const loaded = await this.opts.videoProjects.loadVideoProject(project, slug);
    const quality: VideoQualityPreset = input.quality ?? "720p";
    const locales =
      input.locales && input.locales.length > 0
        ? [...input.locales]
        : [...loaded.project.locales];

    // 磁盘空间预检（T17：空间不足时立即安全中止，绝不损坏已有交付物）
    await this.#assertSufficientDiskSpace(project.workspacePath);

    const baseProjectCommitSeq = (await this.opts.getProjectCommitSeq?.(project.id)) ?? 0;
    const now = new Date().toISOString();
    const jobId = `vjob_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
    const record: VideoJobRecord = {
      jobId,
      projectId: project.id,
      videoSlug: slug,
      kind: input.kind,
      state: "queued",
      progress: 0,
      phase: "queued",
      locales,
      quality,
      baseRevision: loaded.project.revision,
      baseProjectCommitSeq,
      outputs: [],
      createdAt: now,
      updatedAt: now,
    };

    await this.#updateJob(record);

    const controller = new AbortController();
    this.#activeControllers.set(jobId, controller);

    const taskPromise = this.#renderChain
      .catch(() => undefined)
      .then(() =>
        this.#executeJob(project, record, {
          alsoClean: input.alsoClean === true,
          audit: input.audit !== false,
          concurrency: input.concurrency,
          signal: controller.signal,
        }),
      );
    this.#renderChain = taskPromise.catch(() => undefined);

    return record;
  }

  /** 等待指定任务完成（供单元测试或内部同步等待复用） */
  async waitForJob(jobId: string, timeoutMs = 120_000): Promise<VideoJobRecord> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const job = this.#jobsById.get(jobId);
      if (!job) throw new Error(`找不到视频任务 ${jobId}`);
      if (job.state === "succeeded" || job.state === "failed" || job.state === "cancelled") {
        return job;
      }
      await new Promise((r) => setTimeout(r, 80));
    }
    throw new Error(`等待视频任务 ${jobId} 超时 (${timeoutMs}ms)`);
  }

  /**
   * 专用成片回写画布接口（video_attach_to_canvas）：
   * 流式写入 CAS（不经 Base64 / 32MB 拖入限制）+ FFmpeg 抽首帧缩略图 + 原子上画布 video 节点。
   */
  async attachDeliveryToCanvas(params: {
    readonly project: ProjectState;
    readonly slug: string;
    readonly locale?: string;
    readonly boardId?: string;
    readonly revisionId?: string;
  }): Promise<{
    readonly boardId: string;
    readonly elementId: string;
    readonly videoCasSha256: string;
    readonly posterCasSha256?: string;
    readonly delivery: VideoLocaleDeliveryOutput;
  }> {
    const slug = assertSafeVideoSlug(params.slug);
    const matchingJob = this.listJobs(params.project.id, slug).find(
      (j) =>
        j.state === "succeeded" &&
        j.outputs.some(
          (o) =>
            (!params.locale || o.locale === params.locale) &&
            (!params.revisionId || o.revisionId === params.revisionId),
        ),
    );
    if (!matchingJob) {
      throw new Error(`视频工程 "${slug}" 尚无已完成的可上画布交付成片`);
    }
    const delivery = matchingJob.outputs.find(
      (o) =>
        (!params.locale || o.locale === params.locale) &&
        (!params.revisionId || o.revisionId === params.revisionId),
    )!;

    const absVideoPath = path.join(params.project.workspacePath, delivery.videoRelativePath);
    if (!existsSync(absVideoPath)) {
      throw new Error(`交付视频文件不存在：${delivery.videoRelativePath}`);
    }

    // 流式分块封存入不可变 CAS
    const storedVideo = await this.opts.cas.storeFile(absVideoPath, { durable: true });

    // 尝试提取第 1 帧作为画布视频节点封面图并入 CAS
    let posterCasSha256: string | undefined;
    const runtime = resolveVideoRuntimePaths({
      repositoryRoot: this.opts.repositoryRoot,
      ffmpegManagedDirs: this.opts.modules.getManagedInstallDirs("ffmpeg-runtime"),
    });
    if (runtime.ffmpegPath) {
      const posterTmp = path.join(path.dirname(absVideoPath), `poster_${delivery.locale}.png`);
      await this.#extractPosterFrame(runtime.ffmpegPath, absVideoPath, posterTmp).catch(() => undefined);
      if (existsSync(posterTmp)) {
        const storedPoster = await this.opts.cas.storeFile(posterTmp).catch(() => null);
        posterCasSha256 = storedPoster?.sha256;
      }
    }

    const boardId = params.boardId?.trim() || "main";
    const board = await this.opts.canvasService.getBoard(params.project, boardId, { readOnly: true });
    const maxX = board.elements.reduce((acc, el) => Math.max(acc, el.x + el.width), 80);
    const elementId = `vid_${slug}_${delivery.locale}_${delivery.revisionId.slice(-6)}`;
    const existingIdx = board.elements.findIndex((e) => e.id === elementId);

    const videoNode: CanvasStandardWebNode = {
      id: elementId,
      type: "video",
      title: `${slug} (${delivery.locale} · ${delivery.quality})`,
      x: existingIdx >= 0 ? board.elements[existingIdx]!.x : maxX + 64,
      y: existingIdx >= 0 ? board.elements[existingIdx]!.y : 120,
      width: 480,
      height: 270,
      localCasSha256: storedVideo.sha256,
      workspaceBinding: {
        schemaVersion: 1,
        relativePath: delivery.videoRelativePath,
        syncedSha256: storedVideo.sha256,
      },
      payload: {
        videoSlug: slug,
        locale: delivery.locale,
        quality: delivery.quality,
        revisionId: delivery.revisionId,
        manifestSha256: delivery.manifestSha256,
        durationFrames: delivery.durationFrames,
        fps: delivery.fps,
        ...(posterCasSha256 ? { posterCasSha256 } : {}),
      },
    };

    const nextElements = [...board.elements];
    if (existingIdx >= 0) nextElements[existingIdx] = videoNode;
    else nextElements.push(videoNode);

    await this.opts.canvasService.saveBoard(params.project, {
      ...board,
      elements: nextElements,
    });

    return {
      boardId,
      elementId,
      videoCasSha256: storedVideo.sha256,
      ...(posterCasSha256 ? { posterCasSha256 } : {}),
      delivery,
    };
  }

  async dispose(): Promise<void> {
    for (const ctrl of this.#activeControllers.values()) {
      ctrl.abort();
    }
    await Promise.allSettled(
      [...this.#activeChildren.values()].map((c) => terminateProjectProcess(c)),
    );
    this.#activeControllers.clear();
    this.#activeChildren.clear();
  }

  async #executeJob(
    project: ProjectState,
    initial: VideoJobRecord,
    options: {
      readonly alsoClean: boolean;
      readonly audit: boolean;
      readonly concurrency?: number;
      readonly signal: AbortSignal;
    },
  ): Promise<void> {
    let current: VideoJobRecord = {
      ...initial,
      state: "running",
      progress: 2,
      phase: "preparing-manifests",
      updatedAt: new Date().toISOString(),
    };
    await this.#updateJob(current);

    try {
      const loaded = await this.opts.videoProjects.loadVideoProject(project, initial.videoSlug);
      const runtime = resolveVideoRuntimePaths({
        repositoryRoot: this.opts.repositoryRoot,
        ffmpegManagedDirs: this.opts.modules.getManagedInstallDirs("ffmpeg-runtime"),
        renderManagedDirs: this.opts.modules.getManagedInstallDirs("video-render-runtime"),
      });

      const outputs: VideoLocaleDeliveryOutput[] = [];
      const totalLocales = Math.max(1, initial.locales.length);

      for (let i = 0; i < initial.locales.length; i += 1) {
        if (options.signal.aborted) {
          throw new Error("任务已取消");
        }
        const locale = initial.locales[i]!;
        const basePct = Math.round((i / totalLocales) * 90);
        current = {
          ...current,
          progress: Math.max(5, basePct),
          phase: `freezing:${locale}`,
          updatedAt: new Date().toISOString(),
        };
        await this.#updateJob(current);

        // 1. 冻结不可变输入包（RenderManifest）
        const { manifest, inputBundleDir } = await this.opts.videoProjects.freezeRenderManifest(
          project,
          {
            slug: initial.videoSlug,
            locale,
            quality: initial.quality,
            showCaptions: true,
            baseProjectCommitSeq: initial.baseProjectCommitSeq,
          },
        );

        const deliveryDirAbs = path.join(
          this.opts.videoProjects.videoLocalWorkDirAbsolute(project, initial.videoSlug),
          "deliveries",
          manifest.revisionId,
        );
        await mkdir(deliveryDirAbs, { recursive: true });

        const suffix = locale === loaded.project.defaultLocale ? "" : `-${locale}`;
        const videoAbsPath = path.join(deliveryDirAbs, `final${suffix}.mp4`);
        const srtAbsPath = path.join(deliveryDirAbs, `subtitles${suffix}.srt`);
        const gridAbsPath = path.join(deliveryDirAbs, `${locale.replace(/[^a-zA-Z0-9_-]/gu, "_")}_grid.png`);
        const auditAbsPath = path.join(deliveryDirAbs, `audit${suffix}.json`);

        // 写入 SRT 字幕文件
        const srtBody = formatSrtFromTracks(manifest.tracks, manifest.fps);
        await writeFile(srtAbsPath, srtBody, "utf8");

        // 2. 执行隔离渲染（audit 单独运行模式跳过重新渲染）
        if (initial.kind === "render") {
          const onLocaleProgress = (pct: number, phase: string) => {
            const globalPct = Math.min(95, Math.round(basePct + (pct / 100) * (88 / totalLocales)));
            current = {
              ...current,
              progress: globalPct,
              phase: `${locale}:${phase}`,
              updatedAt: new Date().toISOString(),
            };
            void this.#updateJob(current);
          };

          if (this.opts.renderExecutorOverride) {
            await this.opts.renderExecutorOverride({
              manifest,
              inputBundleDir,
              outputVideoPath: videoAbsPath,
              signal: options.signal,
              onProgress: onLocaleProgress,
            });
          } else {
            await this.#spawnIsolatedRenderWorker({
              projectId: project.id,
              jobId: initial.jobId,
              inputBundleDir,
              outputVideoPath: videoAbsPath,
              runtime,
              concurrency: options.concurrency,
              signal: options.signal,
              onProgress: onLocaleProgress,
            });
          }
        }

        // 3. 四态分层质检 + 九宫格抽帧审校图
        let auditReport;
        if (options.audit || initial.kind === "audit") {
          const overlay =
            locale === loaded.project.defaultLocale ? null : loaded.overlays[locale] ?? null;
          auditReport = await runLayeredVideoAudit({
            project: loaded.project,
            overlay,
            manifest,
            videoPath: videoAbsPath,
            ffmpegPath: runtime.ffmpegPath,
            proofGridPath: existsSync(videoAbsPath) ? gridAbsPath : undefined,
          });
          await writeFile(auditAbsPath, `${JSON.stringify(auditReport, null, 2)}\n`, "utf8");
        }

        // T07 防护：发布前二次核对任务未取消且工程未被 Undo 回滚至更旧/不同版本
        if (options.signal.aborted) {
          throw new Error("任务已取消");
        }
        const latestBundle = await this.opts.videoProjects.loadVideoProject(project, initial.videoSlug);
        if (latestBundle.project.revision !== initial.baseRevision) {
          throw new Error(
            `过期任务拒绝发布：视频工程已变更或回滚（任务基线 revision=${initial.baseRevision}，当前 revision=${latestBundle.project.revision}）。`,
          );
        }

        const toRel = (abs: string) => path.relative(project.workspacePath, abs).replace(/\\/gu, "/");
        outputs.push({
          locale,
          quality: initial.quality,
          revisionId: manifest.revisionId,
          manifestSha256: manifest.manifestSha256,
          scriptHash: manifest.scriptHash,
          videoRelativePath: toRel(videoAbsPath),
          srtRelativePath: toRel(srtAbsPath),
          ...(auditReport?.proofGridPath && existsSync(auditReport.proofGridPath)
            ? { proofGridRelativePath: toRel(auditReport.proofGridPath) }
            : {}),
          durationFrames: manifest.durationFrames,
          fps: manifest.fps,
          ...(auditReport ? { auditReport } : {}),
          generatedAt: new Date().toISOString(),
        });
      }

      current = {
        ...current,
        state: "succeeded",
        progress: 100,
        phase: "completed",
        outputs,
        updatedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
      };
      await this.#updateJob(current);
    } catch (err) {
      const latest = this.#jobsById.get(initial.jobId);
      if (latest?.state === "cancelled") return;
      current = {
        ...current,
        state: options.signal.aborted ? "cancelled" : "failed",
        phase: options.signal.aborted ? "cancelled" : "failed",
        error: err instanceof Error ? err.message : String(err),
        updatedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
      };
      await this.#updateJob(current);
    } finally {
      this.#activeControllers.delete(initial.jobId);
      this.#activeChildren.delete(initial.jobId);
    }
  }

  async #spawnIsolatedRenderWorker(params: {
    readonly projectId: string;
    readonly jobId: string;
    readonly inputBundleDir: string;
    readonly outputVideoPath: string;
    readonly runtime: ReturnType<typeof resolveVideoRuntimePaths>;
    readonly concurrency?: number;
    readonly signal: AbortSignal;
    readonly onProgress: (pct: number, phase: string) => void;
  }): Promise<void> {
    if (!params.runtime.compositionsBundleDir) {
      throw new Error(
        "未找到预编译视频模板包 resources/video-compositions/。请先执行 bun run build:video。",
      );
    }
    if (!params.runtime.browserExecutable) {
      throw new Error(
        "未检测到可用 Chromium/Chrome/Edge 浏览器。请先安装「Meowa 视频渲染运行时」可选模块或安装 Chrome/Edge。",
      );
    }

    const configPath = path.join(params.inputBundleDir, `worker-cfg-${params.jobId}.json`);
    const rendererPkgDir = path.join(this.opts.repositoryRoot, "packages", "video-compositions");
    await writeFile(
      configPath,
      JSON.stringify(
        {
          inputBundleDir: params.inputBundleDir,
          compositionsBundleDir: params.runtime.compositionsBundleDir,
          outputVideoPath: params.outputVideoPath,
          browserExecutable: params.runtime.browserExecutable,
          binariesDirectory: params.runtime.binariesDirectory,
          rendererPackageDir: existsSync(path.join(rendererPkgDir, "package.json"))
            ? rendererPkgDir
            : null,
          concurrency: params.concurrency ?? 2,
        },
        null,
        2,
      ),
      "utf8",
    );

    const compiledJsWorker = path
      .join(THIS_DIR, "render-worker.js")
      .replace(/([\\/])app\.asar([\\/])/u, "$1app.asar.unpacked$2");
    const tsWorker = path.join(THIS_DIR, "render-worker.ts");
    const isBunRuntime = Boolean((process.versions as Record<string, string | undefined>).bun);
    const useTsSource = !existsSync(compiledJsWorker) && existsSync(tsWorker);
    const workerExec =
      useTsSource && isBunRuntime ? process.execPath : process.execPath;
    const args = useTsSource
      ? isBunRuntime
        ? ["--conditions=meowa-source", tsWorker, configPath]
        : ["--conditions=meowa-source", "--import", "tsx", tsWorker, configPath]
      : [compiledJsWorker, configPath];

    await new Promise<void>((resolve, reject) => {
      const child = spawn(workerExec, args, {
        cwd: this.opts.repositoryRoot,
        stdio: ["ignore", "pipe", "pipe"],
        // 最小白名单隔离环境（绝不传入 Daemon Token、云端密钥或 IPC 凭据）
        env: buildIsolatedVideoWorkerEnv({
          ELECTRON_RUN_AS_NODE: "1",
          NODE_ENV: "production",
        }),
      });
      this.#activeChildren.set(params.jobId, child);
      registerProjectProcess(child);

      let workerError = "";
      let stderrTail = "";
      const rl = readline.createInterface({ input: child.stdout });
      rl.on("line", (line) => {
        try {
          const msg = JSON.parse(line) as {
            type?: string;
            progress?: number;
            phase?: string;
            error?: string;
          };
          if (msg.type === "progress" && typeof msg.progress === "number") {
            params.onProgress(msg.progress, msg.phase ?? "rendering");
          } else if (msg.type === "error" && msg.error) {
            workerError = msg.error;
          }
        } catch {
          // 忽略非 JSON 日志行
        }
      });
      child.stderr.on("data", (d: Buffer) => {
        stderrTail = `${stderrTail}${d.toString("utf8")}`.slice(-1800);
      });

      const onAbort = () => {
        void terminateProjectProcess(child).catch(() => undefined);
      };
      params.signal.addEventListener("abort", onAbort, { once: true });

      child.once("error", (err) => {
        params.signal.removeEventListener("abort", onAbort);
        rl.close();
        reject(err);
      });
      child.once("exit", (code) => {
        params.signal.removeEventListener("abort", onAbort);
        rl.close();
        if (code === 0) resolve();
        else reject(new Error(workerError || `渲染子进程异常退出 (code ${code}): ${stderrTail}`));
      });
    });
  }

  async #extractPosterFrame(
    ffmpegPath: string,
    videoPath: string,
    outPngPath: string,
  ): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        ffmpegPath,
        ["-y", "-v", "error", "-i", videoPath, "-frames:v", "1", outPngPath],
        { stdio: ["ignore", "ignore", "pipe"], env: buildIsolatedVideoWorkerEnv() },
      );
      child.once("error", reject);
      child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`poster exit ${code}`))));
    });
  }

  async #assertSufficientDiskSpace(workspacePath: string): Promise<void> {
    try {
      const fsStat = await statfs(workspacePath);
      const availBytes = Number(fsStat.bavail) * Number(fsStat.bsize);
      if (Number.isFinite(availBytes) && availBytes < MIN_FREE_DISK_BYTES) {
        throw new Error(
          `磁盘可用空间不足（仅剩 ${Math.round(availBytes / (1024 * 1024))} MiB，至少需 256 MiB），已中止视频任务以保护现有工程文件。`,
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes("磁盘可用空间不足")) {
        throw err;
      }
      // 某些虚拟文件系统不支持 statfs 时安全跳过
    }
  }

  async #updateJob(job: VideoJobRecord): Promise<void> {
    this.#jobsById.set(job.jobId, job);
    this.opts.events.publish({
      type: "video.job.updated",
      projectId: job.projectId,
      videoSlug: job.videoSlug,
      jobId: job.jobId,
      kind: job.kind,
      state: job.state,
      progress: job.progress,
      phase: job.phase,
      ...(job.error ? { error: job.error } : {}),
      timestamp: Date.now(),
    });
    await this.#persistAll();
  }

  async #persistAll(): Promise<void> {
    await mkdir(this.#jobsDir, { recursive: true });
    const recent = [...this.#jobsById.values()]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 120);
    await writeStoredAsync(path.join(this.#jobsDir, "jobs-index.json"), {
      version: 1,
      jobs: recent,
    });
  }

  /** 安全解析允许前端流式播放的视频交付文件路径（严格限定在 .meowa/local/video/<slug>/deliveries/<rev>/） */
  async resolveSafeDeliveryFile(
    project: ProjectState,
    rawSlug: string,
    revisionId: string,
    fileName: string,
  ): Promise<string | null> {
    const slug = assertSafeVideoSlug(rawSlug);
    if (!/^[A-Za-z0-9_-]{1,80}$/u.test(revisionId)) return null;
    if (!/^[A-Za-z0-9_.-]{1,120}$/u.test(fileName) || fileName.includes("..")) return null;
    const baseDir = path.join(
      this.opts.videoProjects.videoLocalWorkDirAbsolute(project, slug),
      "deliveries",
      revisionId,
    );
    const full = path.resolve(baseDir, fileName);
    if (!full.startsWith(path.resolve(baseDir) + path.sep)) return null;
    const info = await stat(full).catch(() => null);
    return info?.isFile() ? full : null;
  }
}
