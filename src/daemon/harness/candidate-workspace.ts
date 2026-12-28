// 工程外候选工作区（Out-of-Tree Candidate Workspace）、NTFS 三级按需物化、1 GiB 拷贝预警、
// 隔离 driver-state、Web 不可变 depsTreeDigest 成对依赖缓存及受保护引擎路径冻结并集终核服务

import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import ignore, { type Ignore } from "ignore";
import {
  isProtectedGodotAssetPath,
  isUnifiedHarnessExcluded,
  type HarnessEntryState,
} from "../../shared/harness-contracts.js";
import {
  DEFAULT_CANDIDATE_COPY_WARN_BYTES,
  isForceKeptInSnapshot,
  toPosixRelativePath,
} from "../../shared/project-layout.js";
import {
  copyFilePreferReflink,
  scanCandidateLinkViolations,
  type ImmutableCasStore,
} from "../infra/safe-fs.js";
import type { SqliteHarnessLedger } from "../infra/sqlite-ledger.js";

/**
 * 候选工作区三级物化策略（解决标准 Windows NTFS 大体积静态素材拷贝放大，同时保持零硬链接/零符号链接穿透）：
 * - doc_fastpath: 纯文档/数值表/画布快速通道，仅物化文档与配表，其余文件保持基线 CAS 映射按需物化；
 * - lazy_overlay: 内置受控工具默认通道，立即物化代码/场景/配置及 < 1 MiB 轻量文件，>= 1 MiB 静态大素材写时按需物化；
 * - full_isolated: 外部 CLI 或全量引擎构建通道，立即物化完整独立目录树。
 */
export type CandidateMaterializationTier = "doc_fastpath" | "lazy_overlay" | "full_isolated";

/** 默认超过 1 MiB 的大体积静态二进制资产在 lazy_overlay 模式下走按需写时物化 */
const DEFAULT_LAZY_BINARY_THRESHOLD_BYTES = 1024 * 1024;

const DEFERRED_STATIC_BINARY_EXTS = new Set([
  ".png",
  ".webp",
  ".jpg",
  ".jpeg",
  ".gif",
  ".wav",
  ".ogg",
  ".mp3",
  ".flac",
  ".ttf",
  ".otf",
  ".woff",
  ".woff2",
  ".glb",
  ".gltf",
  ".fbx",
  ".obj",
  ".mp4",
  ".webm",
  ".pck",
  ".wasm",
]);

function isDocOrTableFastpathTarget(relPosix: string): boolean {
  return (
    relPosix.startsWith("design/") ||
    relPosix.startsWith("data/") ||
    relPosix.startsWith(".meowa/canvas/")
  );
}

interface StatHashCacheEntry {
  readonly mtimeMs: number;
  readonly ctimeMs: number;
  readonly ino: number;
  readonly size: number;
  readonly mode: number;
  readonly sha256: string;
}

export interface MaterializedCandidateWorkspace {
  readonly runId: string;
  readonly projectId: string;
  readonly tier: CandidateMaterializationTier;
  readonly candidateRoot: string;
  readonly ephemeralTempDir: string;
  readonly baselineManifest: Readonly<Record<string, HarnessEntryState>>;
  /** 当前尚未物理拷贝入 candidateRoot（仍保持未改基线状态）的延迟路径集合 */
  readonly deferredRelPaths: Set<string>;
  /** 在 Overlay 模式下被显式标记删除的延迟基线路径墓碑集合 */
  readonly deletedRelPaths: Set<string>;
  readonly materializedBytes: number;
  readonly totalBaselineBytes: number;
  readonly usedReflink: boolean;
  /** 当目标卷不支持 CoW 块克隆且物理拷贝总字节数达到 1 GiB 阈值时生成的空间占用提示 */
  readonly copySizeWarning?: string;
}

export interface FrozenCandidateResult {
  readonly ok: true;
  readonly candidateTreeDigest: string;
  readonly protectedHeadsDigest: string;
  readonly depsTreeDigest?: string;
  readonly frozenManifest: Readonly<Record<string, HarnessEntryState>>;
  readonly manifestCasSha256: string;
  readonly verifiedAt: string;
}

export interface FrozenCandidateConflict {
  readonly ok: false;
  readonly reason: string;
  readonly violations: readonly string[];
}

export class CandidateWorkspaceManager {
  readonly #candidatesBaseDir: string;
  readonly #driverStateBaseDir: string;
  readonly #depsCacheBaseDir: string;
  readonly #statHashCache = new Map<string, StatHashCacheEntry>();
  #reflinkSupportCache: boolean | null = null;

  constructor(
    private readonly dataDirectory: string,
    private readonly cas: ImmutableCasStore,
    private readonly ledger: SqliteHarnessLedger,
  ) {
    this.#candidatesBaseDir = path.join(dataDirectory, "candidates");
    this.#driverStateBaseDir = path.join(dataDirectory, "driver-state");
    this.#depsCacheBaseDir = path.join(dataDirectory, "deps-cache");
  }

  /**
   * 在工程目录之外物化完全隔离的候选工作区（<dataDirectory>/candidates/<projectId>/<runId>/）：
   * 1. 由单一排除规则源过滤 .meowa/local/**、.meowa/raw/**、node_modules/** 与 .godot/**；
   * 2. 通过增量 (mtimeMs, size) -> CAS SHA-256 缓存免除大素材重复哈希计算，并按 tier 分级物化；
   * 3. 严禁使用 fs.link 硬链接或符号链接；同步向 SQLite 账本登记受保护文件的基线代次头（generation = 0）。
   */
  async materializeCandidate(params: {
    readonly projectId: string;
    readonly runId: string;
    /** 可选稳定目录槽位（如单会话顺序回合共用 conv_<conversationId>，确保跨轮热会话 cwd 字节级恒定） */
    readonly stableSlotId?: string;
    readonly mainWorkspaceRoot: string;
    readonly tier?: CandidateMaterializationTier;
    readonly lazyBinaryThresholdBytes?: number;
    readonly copyWarnThresholdBytes?: number;
    readonly signal?: AbortSignal;
  }): Promise<MaterializedCandidateWorkspace> {
    params.signal?.throwIfAborted();
    const tier: CandidateMaterializationTier = params.tier ?? "lazy_overlay";
    const lazyThreshold =
      params.lazyBinaryThresholdBytes ?? DEFAULT_LAZY_BINARY_THRESHOLD_BYTES;
    const realMain = await realpath(params.mainWorkspaceRoot);
    const gitignoreMatcher = await loadRootGitignoreForHarness(realMain);
    const slotFolder = params.stableSlotId?.trim() || params.runId;
    const candidateRoot = path.join(this.#candidatesBaseDir, params.projectId, slotFolder, "tree");
    const ephemeralTempDir = path.join(this.#candidatesBaseDir, params.projectId, slotFolder, "tmp");

    await rm(path.join(this.#candidatesBaseDir, params.projectId, slotFolder), {
      recursive: true,
      force: true,
    });
    await mkdir(candidateRoot, { recursive: true });
    await mkdir(ephemeralTempDir, { recursive: true });

    const baselineManifest: Record<string, HarnessEntryState> = {};
    const deferredRelPaths = new Set<string>();
    const deletedRelPaths = new Set<string>();
    const protectedBaseline: Array<{ relPath: string; image: string }> = [];
    let materializedBytes = 0;
    let totalBaselineBytes = 0;
    let usedReflink = false;

    const walk = async (relDir: string): Promise<void> => {
      params.signal?.throwIfAborted();
      const fullSrcDir = relDir ? path.join(realMain, relDir) : realMain;
      const entries = await readdir(fullSrcDir, { withFileTypes: true });

      for (const entry of entries) {
        params.signal?.throwIfAborted();
        if (entry.isSymbolicLink()) continue;
        const relPosix = relDir ? `${toPosixRelativePath(relDir)}/${entry.name}` : entry.name;
        if (isUnifiedHarnessExcluded(relPosix)) {
          continue;
        }
        // 统一尊重工程根 .gitignore（同时强制保留 .meowa/canvas 与 .meowa/sources），防止误扫大型本地缓存目录
        if (gitignoreMatcher) {
          const checkTarget = entry.isDirectory() ? `${relPosix}/` : relPosix;
          if (
            gitignoreMatcher.ignores(checkTarget) &&
            !isForceKeptInSnapshot(relPosix, entry.isDirectory())
          ) {
            continue;
          }
        }

        const srcFullPath = path.join(fullSrcDir, entry.name);
        if (entry.isDirectory()) {
          if (tier !== "doc_fastpath" || isDocOrTableFastpathTarget(`${relPosix}/`)) {
            await mkdir(path.join(candidateRoot, relPosix), { recursive: true });
          }
          await walk(relPosix);
        } else if (entry.isFile()) {
          const st = await lstat(srcFullPath);
          const cacheKey = `${realMain}::${relPosix}`;
          const cached = this.#statHashCache.get(cacheKey);
          let sealed: { sha256: string; size: number; mode: number };

          if (
            cached &&
            cached.mtimeMs === st.mtimeMs &&
            cached.ctimeMs === st.ctimeMs &&
            cached.ino === st.ino &&
            cached.size === st.size &&
            this.cas.hasBlob(cached.sha256)
          ) {
            sealed = { sha256: cached.sha256, size: cached.size, mode: cached.mode };
          } else {
            sealed = await this.cas.storeFile(srcFullPath);
            this.#statHashCache.set(cacheKey, {
              mtimeMs: st.mtimeMs,
              ctimeMs: st.ctimeMs,
              ino: st.ino,
              size: st.size,
              mode: sealed.mode,
              sha256: sealed.sha256,
            });
          }

          totalBaselineBytes += sealed.size;
          baselineManifest[relPosix] = {
            kind: "present",
            sha256: sealed.sha256,
            size: sealed.size,
            mode: sealed.mode,
          };

          if (isProtectedGodotAssetPath(relPosix)) {
            protectedBaseline.push({ relPath: relPosix, image: sealed.sha256 });
          }

          const ext = path.extname(relPosix).toLowerCase();
          const shouldDefer =
            (tier === "doc_fastpath" && !isDocOrTableFastpathTarget(relPosix)) ||
            (tier === "lazy_overlay" &&
              sealed.size >= lazyThreshold &&
              DEFERRED_STATIC_BINARY_EXTS.has(ext) &&
              !isProtectedGodotAssetPath(relPosix));

          if (shouldDefer) {
            deferredRelPaths.add(relPosix);
          } else {
            const destFullPath = assertPathInsideCandidateRoot(candidateRoot, relPosix);
            // 统一从已验证的不可变 CAS 对象物化，消除主区并发写导致的基线与候选物理字节时点撕裂
            const mat = await this.cas.materializeBlobToFile(sealed.sha256, destFullPath);
            if (mat.usedReflink) usedReflink = true;
            materializedBytes += sealed.size;
          }
        }
      }
    };

    await walk("");
    await this.ledger.seedProtectedBaseline(params.runId, protectedBaseline);
    await this.#persistOverlayLedger(
      params.runId,
      params.projectId,
      tier,
      baselineManifest,
      deferredRelPaths,
      deletedRelPaths,
    );

    const warnThreshold = params.copyWarnThresholdBytes ?? DEFAULT_CANDIDATE_COPY_WARN_BYTES;
    const copySizeWarning =
      !usedReflink && materializedBytes >= warnThreshold
        ? `当前磁盘卷不支持 CoW 块克隆，候选工作区已执行完整独立字节拷贝（约 ${(materializedBytes / (1024 * 1024)).toFixed(1)} MiB）。`
        : undefined;

    return {
      runId: params.runId,
      projectId: params.projectId,
      tier,
      candidateRoot,
      ephemeralTempDir,
      baselineManifest,
      deferredRelPaths,
      deletedRelPaths,
      materializedBytes,
      totalBaselineBytes,
      usedReflink,
      ...(copySizeWarning ? { copySizeWarning } : {}),
    };
  }

  /**
   * 当受控工具需要读取或修改某个处于延迟物化状态的候选文件时，从不可变 CAS 按需独立物化至 candidateRoot（零硬链接）
   */
  async ensureCandidateFileMaterialized(
    candidate: MaterializedCandidateWorkspace,
    relPath: string,
  ): Promise<string> {
    const cleanRel = toPosixRelativePath(relPath).replace(/^\/+/u, "");
    const destFullPath = assertPathInsideCandidateRoot(candidate.candidateRoot, cleanRel);
    if (!candidate.deferredRelPaths.has(cleanRel)) {
      return destFullPath;
    }
    const baseEntry = candidate.baselineManifest[cleanRel];
    if (baseEntry?.kind === "present") {
      await this.cas.materializeBlobToFile(baseEntry.sha256, destFullPath);
    }
    candidate.deferredRelPaths.delete(cleanRel);
    await this.#persistOverlayLedger(
      candidate.runId,
      candidate.projectId,
      candidate.tier,
      candidate.baselineManifest,
      candidate.deferredRelPaths,
      candidate.deletedRelPaths,
    );
    return destFullPath;
  }

  /** 在 Overlay 模式下显式标记删除某个尚未物理物化的基线文件（同步更新 SQLite 持久墓碑，禁止静默吞没非 ENOENT 错误） */
  async deleteOverlayCandidateFile(
    candidate: MaterializedCandidateWorkspace,
    relPath: string,
  ): Promise<void> {
    const cleanRel = toPosixRelativePath(relPath).replace(/^\/+/u, "");
    const destFullPath = assertPathInsideCandidateRoot(candidate.candidateRoot, cleanRel);
    candidate.deferredRelPaths.delete(cleanRel);
    candidate.deletedRelPaths.add(cleanRel);
    try {
      await rm(destFullPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        throw err;
      }
    }
    await this.#persistOverlayLedger(
      candidate.runId,
      candidate.projectId,
      candidate.tier,
      candidate.baselineManifest,
      candidate.deferredRelPaths,
      candidate.deletedRelPaths,
    );
  }

  /**
   * 当候选回合需要启动外部 CLI 或完整引擎构建时，将全部剩余延迟资源从不可变 CAS 补齐为完整独立物理树并持久化更新 SQLite 账本
   */
  async promoteOverlayToFullTree(candidate: MaterializedCandidateWorkspace): Promise<void> {
    const remaining = [...candidate.deferredRelPaths];
    for (const relPath of remaining) {
      const cleanRel = toPosixRelativePath(relPath).replace(/^\/+/u, "");
      const destFullPath = assertPathInsideCandidateRoot(candidate.candidateRoot, cleanRel);
      const baseEntry = candidate.baselineManifest[cleanRel];
      if (baseEntry?.kind === "present") {
        await this.cas.materializeBlobToFile(baseEntry.sha256, destFullPath);
      }
      candidate.deferredRelPaths.delete(cleanRel);
    }
    await this.#persistOverlayLedger(
      candidate.runId,
      candidate.projectId,
      "full_isolated",
      candidate.baselineManifest,
      candidate.deferredRelPaths,
      candidate.deletedRelPaths,
    );
  }

  async #persistOverlayLedger(
    runId: string,
    projectId: string,
    tier: CandidateMaterializationTier,
    baselineManifest: Readonly<Record<string, HarnessEntryState>>,
    deferredRelPaths: ReadonlySet<string>,
    deletedRelPaths: ReadonlySet<string>,
  ): Promise<void> {
    const [baselineCasSha256, deferredCasSha256, deletedCasSha256] = await Promise.all([
      this.cas.storeJson(baselineManifest),
      this.cas.storeJson([...deferredRelPaths].sort()),
      this.cas.storeJson([...deletedRelPaths].sort()),
    ]);
    await this.ledger.saveCandidateOverlay({
      runId,
      projectId,
      tier,
      baselineCasSha256,
      deferredCasSha256,
      deletedCasSha256,
    });
  }

  /**
   * 为指定 (projectId, driverKind) 制备隔离的驱动状态目录（重定向 CLAUDE_CONFIG_DIR / CODEX_HOME / npm_config_cache）：
   * 配置文件 settings.json 与 hooks 目录直接落定在环境变量指向的根目录下并设为只读（防植入持久化钩子），仅内部 sessions / cache 子目录可写！
   */
  async prepareIsolatedDriverState(
    projectId: string,
    driverKind: string,
  ): Promise<{
    readonly rootDir: string;
    readonly configReadOnlyDir: string;
    readonly sessionWritableDir: string;
    readonly cacheWritableDir: string;
    readonly envOverrides: Record<string, string>;
  }> {
    const rootDir = path.join(this.#driverStateBaseDir, projectId, driverKind);
    const hooksDir = path.join(rootDir, "hooks");
    const sessionWritableDir = path.join(rootDir, "sessions");
    const cacheWritableDir = path.join(rootDir, "cache");
    const tmpWritableDir = path.join(rootDir, "tmp");

    await chmod(rootDir, 0o700).catch(() => undefined);
    await chmod(hooksDir, 0o700).catch(() => undefined);
    await mkdir(hooksDir, { recursive: true });
    await mkdir(sessionWritableDir, { recursive: true });
    await mkdir(cacheWritableDir, { recursive: true });
    await mkdir(tmpWritableDir, { recursive: true });

    const safeSettingsPath = path.join(rootDir, "settings.json");
    await chmod(safeSettingsPath, 0o600).catch(() => undefined);
    await writeFile(safeSettingsPath, JSON.stringify({ hooks: {} }, null, 2), "utf8");
    await chmod(safeSettingsPath, 0o444).catch(() => undefined);
    await chmod(hooksDir, 0o555).catch(() => undefined);

    return {
      rootDir,
      configReadOnlyDir: rootDir,
      sessionWritableDir,
      cacheWritableDir,
      envOverrides: {
        CLAUDE_CONFIG_DIR: rootDir,
        CODEX_HOME: rootDir,
        npm_config_cache: cacheWritableDir,
        TMPDIR: tmpWritableDir,
      },
    };
  }

  /**
   * 冻结前为 Web 游戏候选区装配或固化不可变依赖缓存，并计算确定性 depsTreeDigest：
   * 验证期与合回期通过同一份 depsTreeDigest 成对切换锁文件与 node_modules。
   * 注意：当 allowMaterializeFromCache=false 时，若候选区本身未生成 node_modules 则严禁从缓存整树拷入再销毁。
   */
  async sealAndBindCandidateDeps(
    projectId: string,
    candidateRoot: string,
    options?: { readonly allowMaterializeFromCache?: boolean },
  ): Promise<string | undefined> {
    const lockDigest = await computeLockfileSetDigest(candidateRoot);
    if (!lockDigest) return undefined;

    const candidateNm = path.join(candidateRoot, "node_modules");
    const cacheDir = path.join(this.#depsCacheBaseDir, projectId, lockDigest);
    const onReflinkProbe = (ok: boolean) => {
      this.#reflinkSupportCache = ok;
    };

    if (
      options?.allowMaterializeFromCache !== false &&
      !existsSync(candidateNm) &&
      existsSync(cacheDir)
    ) {
      await copyDirectoryTreeNoHardlink(
        cacheDir,
        candidateNm,
        this.#reflinkSupportCache,
        onReflinkProbe,
      );
    } else if (existsSync(candidateNm) && !existsSync(cacheDir)) {
      const tempCache = `${cacheDir}.${randomUUID()}.tmp`;
      await copyDirectoryTreeNoHardlink(
        candidateNm,
        tempCache,
        this.#reflinkSupportCache,
        onReflinkProbe,
      );
      await mkdir(path.dirname(cacheDir), { recursive: true });
      await rename(tempCache, cacheDir).catch(async () => {
        await rm(tempCache, { recursive: true, force: true }).catch(() => undefined);
      });
    }

    if (!existsSync(candidateNm)) {
      return `lock-only:${lockDigest}`;
    }
    const nmTreeDigest = await computeDirectoryTreeDigest(candidateNm);
    return `deps:${lockDigest}:${nmTreeDigest}`;
  }

  /**
   * 从已验证的不可变 deps-cache 将目标方向（正向提交 afterDepsDigest 或 Undo beforeDepsDigest）的 node_modules 成对切换至主工作区
   */
  async switchMainWorkspaceDepsToDigest(
    projectId: string,
    mainWorkspaceRoot: string,
    targetDepsDigest: string | undefined,
  ): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
    if (!targetDepsDigest || targetDepsDigest.startsWith("lock-only:")) {
      return { ok: true };
    }
    const parts = targetDepsDigest.split(":");
    const lockHash = parts[1];
    const expectedNmDigest = parts[2];
    if (!lockHash || !expectedNmDigest) {
      return { ok: false, reason: `Malformed depsTreeDigest: ${targetDepsDigest}` };
    }

    const cacheDir = path.join(this.#depsCacheBaseDir, projectId, lockHash);
    if (!existsSync(cacheDir)) {
      return {
        ok: false,
        reason: `Verified immutable deps cache missing for lockHash=${lockHash}`,
      };
    }

    const stagingNm = path.join(mainWorkspaceRoot, `.meowa/local/nm-stage-${randomUUID()}`);
    const backupNm = path.join(mainWorkspaceRoot, `.meowa/local/nm-backup-${randomUUID()}`);
    const targetNm = path.join(mainWorkspaceRoot, "node_modules");

    await mkdir(path.dirname(stagingNm), { recursive: true });
    await copyDirectoryTreeNoHardlink(
      cacheDir,
      stagingNm,
      this.#reflinkSupportCache,
      (ok) => {
        this.#reflinkSupportCache = ok;
      },
    );
    const verifyStagedDigest = await computeDirectoryTreeDigest(stagingNm);
    if (verifyStagedDigest !== expectedNmDigest) {
      await rm(stagingNm, { recursive: true, force: true }).catch(() => undefined);
      return { ok: false, reason: "Staged node_modules digest mismatch against depsTreeDigest" };
    }

    const hadExisting = existsSync(targetNm);
    try {
      if (hadExisting) {
        await rename(targetNm, backupNm);
      }
      await rename(stagingNm, targetNm);
      await rm(backupNm, { recursive: true, force: true }).catch(() => undefined);
      return { ok: true };
    } catch (err) {
      if (!existsSync(targetNm) && hadExisting && existsSync(backupNm)) {
        await rename(backupNm, targetNm).catch(() => undefined);
      }
      await rm(stagingNm, { recursive: true, force: true }).catch(() => undefined);
      return {
        ok: false,
        reason: `Failed paired node_modules switch: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  /** 校验工作区当前 node_modules 树摘要精确匹配目标方向 depsTreeDigest（用于 T_post 复核） */
  async verifyWorkspaceDepsDigest(
    workspaceRoot: string,
    expectedDepsDigest: string | undefined,
  ): Promise<boolean> {
    if (!expectedDepsDigest) return true;
    const lockDigest = await computeLockfileSetDigest(workspaceRoot);
    if (expectedDepsDigest.startsWith("lock-only:")) {
      return `lock-only:${lockDigest ?? ""}` === expectedDepsDigest;
    }
    const nmDir = path.join(workspaceRoot, "node_modules");
    if (!lockDigest || !existsSync(nmDir)) return false;
    const nmTreeDigest = await computeDirectoryTreeDigest(nmDir);
    return `deps:${lockDigest}:${nmTreeDigest}` === expectedDepsDigest;
  }

  /**
   * 候选写者全部退出后执行真冻结、链接清零扫描、不可变 CAS 封存与受保护路径并集 authorizedHead 终审对账：
   * 1. 未被修改且仍处于 deferredRelPaths 中的静态大资产直接复用已封存基线 CAS 条目（免除无谓拷贝）；
   * 2. 覆盖 (基线 U 本回合账本 U 冻结 CAS 树) 全部受保护路径，未经受信操作路径强制要求 generation === 0 且等于基线！
   */
  async freezeAndSealCandidate(params: {
    readonly projectId: string;
    readonly runId: string;
    readonly candidateRoot: string;
    readonly baselineManifest: Readonly<Record<string, HarnessEntryState>>;
    readonly deferredRelPaths?: ReadonlySet<string>;
    readonly deletedRelPaths?: ReadonlySet<string>;
  }): Promise<FrozenCandidateResult | FrozenCandidateConflict> {
    if (!existsSync(params.candidateRoot)) {
      return {
        ok: false,
        reason: `Candidate root does not exist: ${params.candidateRoot}`,
        violations: [params.candidateRoot],
      };
    }

    // 1. 链接与重解析点安全清零扫描
    const linkViolations = await scanCandidateLinkViolations(params.candidateRoot);
    if (linkViolations.length > 0) {
      return {
        ok: false,
        reason: "Candidate tree contains forbidden symlinks, hardlinks, or junctions.",
        violations: linkViolations,
      };
    }

    // 2. 固化 Web 依赖摘要：仅当候选区实际存在 node_modules 或锁文件时计算，严禁在销毁候选区前从 deps-cache 回拷整树 node_modules
    const depsTreeDigest = await this.sealAndBindCandidateDeps(
      params.projectId,
      params.candidateRoot,
      { allowMaterializeFromCache: false },
    );

    // 3. 按单一排除规则 + 根 .gitignore 封存已物化候选文件进不可变 CAS（目录枚举异常转 conflict，严禁当作空目录吞没！）
    const frozenManifest: Record<string, HarnessEntryState> = {};
    const gitignoreMatcher = await loadRootGitignoreForHarness(params.candidateRoot);
    try {
      const walk = async (relDir: string): Promise<void> => {
        const fullDir = relDir ? path.join(params.candidateRoot, relDir) : params.candidateRoot;
        const entries = await readdir(fullDir, { withFileTypes: true });
        for (const entry of entries) {
          const relPosix = relDir ? `${toPosixRelativePath(relDir)}/${entry.name}` : entry.name;
          if (isUnifiedHarnessExcluded(relPosix)) continue;
          if (gitignoreMatcher) {
            const checkTarget = entry.isDirectory() ? `${relPosix}/` : relPosix;
            if (
              gitignoreMatcher.ignores(checkTarget) &&
              !isForceKeptInSnapshot(relPosix, entry.isDirectory())
            ) {
              continue;
            }
          }
          const fullPath = path.join(fullDir, entry.name);
          if (entry.isDirectory()) {
            await walk(relPosix);
          } else if (entry.isFile()) {
            const sealed = await this.cas.storeFile(fullPath);
            frozenManifest[relPosix] = {
              kind: "present",
              sha256: sealed.sha256,
              size: sealed.size,
              mode: sealed.mode,
            };
          }
        }
      };
      await walk("");
    } catch (err) {
      return {
        ok: false,
        reason: `Failed to enumerate candidate workspace during freeze: ${err instanceof Error ? err.message : String(err)}`,
        violations: [params.candidateRoot],
      };
    }

    // 3b. 从 SQLite 账本强制读取绑定 runId 的延迟物化集合与删除墓碑（若账本缺失立即 Fail-Closed 拒签，根除漏传导致的大资产误删！）
    const persistedOverlay = await this.ledger.getCandidateOverlay(params.runId);
    if (!persistedOverlay) {
      return {
        ok: false,
        reason: `Fail-Closed: Missing persisted candidate overlay record in SQLite ledger for runId=${params.runId}`,
        violations: [params.runId],
      };
    }
    const persistedDeferred = new Set(
      await this.cas.readJson<string[]>(persistedOverlay.deferred_cas_sha256),
    );
    const persistedDeleted = new Set(
      await this.cas.readJson<string[]>(persistedOverlay.deleted_cas_sha256),
    );

    for (const deferredPath of persistedDeferred) {
      if (isUnifiedHarnessExcluded(deferredPath)) continue;
      if (persistedDeleted.has(deferredPath) || params.deletedRelPaths?.has(deferredPath)) continue;
      // 若工具直接在 candidateRoot 创建了同名新文件，以 candidateRoot 实际新文件为准；否则继承已验证基线
      if (!(deferredPath in frozenManifest)) {
        const baseEntry = params.baselineManifest[deferredPath];
        if (baseEntry) {
          frozenManifest[deferredPath] = baseEntry;
        }
      }
    }

    // 4. (基线 U 本回合账本 U 冻结 CAS 树) 受保护路径全并集核对 authorizedHead.image
    const ledgerHeads = await this.ledger.listAuthorizedHeads(params.runId);
    const ledgerMap = new Map(ledgerHeads.map((h) => [h.rel_path, h]));

    const protectedUnion = new Set<string>();
    for (const relPath of Object.keys(params.baselineManifest)) {
      if (isProtectedGodotAssetPath(relPath)) protectedUnion.add(relPath);
    }
    for (const head of ledgerHeads) {
      if (!isUnifiedHarnessExcluded(head.rel_path) && isProtectedGodotAssetPath(head.rel_path)) {
        protectedUnion.add(head.rel_path);
      }
    }
    for (const relPath of Object.keys(frozenManifest)) {
      if (isProtectedGodotAssetPath(relPath)) protectedUnion.add(relPath);
    }

    const headViolations: string[] = [];
    const verifiedHeadList: Array<{
      readonly path: string;
      readonly generation: number;
      readonly image: string;
    }> = [];

    for (const relPath of [...protectedUnion].sort()) {
      const baseEntry = params.baselineManifest[relPath];
      const baseImg = baseEntry?.kind === "present" ? baseEntry.sha256 : "absent";
      const frozenEntry = frozenManifest[relPath];
      const frozenImg = frozenEntry?.kind === "present" ? frozenEntry.sha256 : "absent";
      const headRow = ledgerMap.get(relPath);

      if (!headRow || Number(headRow.generation) === 0) {
        // 未经本回合受信操作的受保护路径必须保持 generation == 0 且字节严格等于基线
        if (frozenImg !== baseImg) {
          headViolations.push(
            `Unauthorized mutation on protected path "${relPath}": expected baseline (${baseImg}), got (${frozenImg})`,
          );
          continue;
        }
        verifiedHeadList.push({ path: relPath, generation: 0, image: frozenImg });
      } else {
        // 经过受信操作的路径最终冻结镜像必须精确等于账本签章 authorizedHead.image（拦截先拿回执再私改窗口）
        if (frozenImg !== headRow.image) {
          headViolations.push(
            `Post-receipt tampering on protected path "${relPath}": authorizedHead=${headRow.image} (gen=${String(headRow.generation)}), frozen=${frozenImg}`,
          );
          continue;
        }
        verifiedHeadList.push({
          path: relPath,
          generation: Number(headRow.generation),
          image: frozenImg,
        });
      }
    }

    if (headViolations.length > 0) {
      return {
        ok: false,
        reason: "Protected Godot asset union check failed against authorizedHead.",
        violations: headViolations,
      };
    }

    const protectedHeadsDigest = createHash("sha256")
      .update(JSON.stringify(verifiedHeadList), "utf8")
      .digest("hex");

    const sortedFiles = Object.keys(frozenManifest)
      .sort()
      .map((p) => [p, frozenManifest[p]]);

    const candidateTreeDigest = createHash("sha256")
      .update(
        JSON.stringify({
          files: sortedFiles,
          protectedHeadsDigest,
          depsTreeDigest: depsTreeDigest ?? null,
        }),
        "utf8",
      )
      .digest("hex");

    const manifestCasSha256 = await this.cas.storeJson(frozenManifest);
    return {
      ok: true,
      candidateTreeDigest,
      protectedHeadsDigest,
      ...(depsTreeDigest ? { depsTreeDigest } : {}),
      frozenManifest,
      manifestCasSha256,
      verifiedAt: new Date().toISOString(),
    };
  }

  /** 将候选区标记为只读（进入 verifying 验证期后阻断验证器意外改写受验输入） */
  async setCandidateReadOnly(candidateRoot: string, readOnly: boolean): Promise<void> {
    const mode = readOnly ? 0o444 : 0o644;
    const walk = async (dir: string): Promise<void> => {
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        if (e.isSymbolicLink()) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          await walk(full);
        } else if (e.isFile()) {
          await chmod(full, mode).catch(() => undefined);
        }
      }
    };
    await walk(candidateRoot);
  }

  async cleanupCandidate(projectId: string, runOrSlotId: string): Promise<void> {
    const runDir = path.join(this.#candidatesBaseDir, projectId, runOrSlotId);
    await this.setCandidateReadOnly(runDir, false).catch(() => undefined);
    await rm(runDir, { recursive: true, force: true }).catch(() => undefined);
  }

  /** 启动期清理上次异常退出残留的工程外候选区目录，防止 C 盘持续堆积 */
  async sweepOrphanCandidates(): Promise<number> {
    if (!existsSync(this.#candidatesBaseDir)) return 0;
    const projectDirs = await readdir(this.#candidatesBaseDir, { withFileTypes: true }).catch(
      () => [],
    );
    let removed = 0;
    for (const pDir of projectDirs) {
      if (!pDir.isDirectory()) continue;
      const fullProj = path.join(this.#candidatesBaseDir, pDir.name);
      await this.setCandidateReadOnly(fullProj, false).catch(() => undefined);
      await rm(fullProj, { recursive: true, force: true }).catch(() => undefined);
      removed += 1;
    }
    return removed;
  }
}

async function loadRootGitignoreForHarness(workspaceRoot: string): Promise<Ignore | null> {
  try {
    const raw = await readFile(path.join(workspaceRoot, ".gitignore"), "utf8");
    return ignore().add(raw);
  } catch {
    return null;
  }
}

function assertPathInsideCandidateRoot(candidateRoot: string, relPath: string): string {
  const normalizedRoot = path.resolve(candidateRoot);
  const full = path.resolve(normalizedRoot, relPath);
  const rel = path.relative(normalizedRoot, full);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Candidate relative path escapes candidateRoot: ${relPath}`);
  }
  return full;
}

async function computeLockfileSetDigest(rootDir: string): Promise<string | null> {
  const candidates = ["package.json", "bun.lock", "bun.lockb", "package-lock.json", "pnpm-lock.yaml"];
  const found: Array<[string, string]> = [];
  for (const name of candidates) {
    const full = path.join(rootDir, name);
    if (!existsSync(full)) continue;
    const bytes = await readFile(full);
    found.push([name, createHash("sha256").update(bytes).digest("hex")]);
  }
  if (found.length === 0) return null;
  return createHash("sha256").update(JSON.stringify(found), "utf8").digest("hex");
}

async function computeDirectoryTreeDigest(rootDir: string): Promise<string> {
  const items: Array<[string, string]> = [];
  const walk = async (relDir: string): Promise<void> => {
    const fullDir = relDir ? path.join(rootDir, relDir) : rootDir;
    const entries = await readdir(fullDir, { withFileTypes: true });
    for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      const full = path.join(fullDir, entry.name);
      const st = await lstat(full);
      if (st.isSymbolicLink()) {
        // 与 copyDirectoryTreeNoHardlink 口径保持严格一致（跳过符号链接，避免 POSIX/pnpm 切换摘要失配）
        continue;
      } else if (st.isDirectory()) {
        await walk(rel);
      } else if (st.isFile()) {
        const bytes = await readFile(full);
        items.push([rel, createHash("sha256").update(bytes).digest("hex")]);
      }
    }
  };
  await walk("");
  return createHash("sha256").update(JSON.stringify(items), "utf8").digest("hex");
}

async function copyDirectoryTreeNoHardlink(
  srcDir: string,
  destDir: string,
  reflinkHint: boolean | null,
  onReflinkProbe?: (supported: boolean) => void,
): Promise<void> {
  await mkdir(destDir, { recursive: true });
  const entries = await readdir(srcDir, { withFileTypes: true });
  let localHint = reflinkHint;
  const wrappedProbe = (ok: boolean) => {
    localHint = ok;
    onReflinkProbe?.(ok);
  };
  for (const entry of entries) {
    const srcFull = path.join(srcDir, entry.name);
    const destFull = path.join(destDir, entry.name);
    const st = await lstat(srcFull);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) {
      await copyDirectoryTreeNoHardlink(srcFull, destFull, localHint, wrappedProbe);
    } else if (st.isFile()) {
      await copyFilePreferReflink(srcFull, destFull, localHint, wrappedProbe);
    }
  }
}
