// 全局 projectCommitSeq 提交与四步可恢复 Undo 协调器（CommitAndUndoCoordinator）
// 严格兑现 game-harness-spec.md §2.1.4 & §2.4：
// 1. 阶段 0 全客户端（InfiniteCanvas / 全部子工坊 / 外部已连桥 Godot）绑定当前 projectCommitSeq 的 dirty/suspend ACK 收集与未连桥 Godot 枚举阻断；
// 2. 主工作区带外并发修改零覆盖铁律（采入 out_of_band_capture CAS；纯文本脚本支持限 1 次无重叠三方合并重验，受保护/二进制文件直接转 conflict）；
// 3. 可组合单步句柄置换 + 成对 depsTreeDigest 切换 + T_post 四项完整终审复核（写集后像 + 备份前像 + 非写集输入 + 二次进程/POSIX 目录链）；
// 4. 全类别后继修订拦截的四步 Undo Saga（clients_suspended -> disk_restored -> session_rewound -> engine_synced | engine_sync_pending）。

import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import ignore, { type Ignore } from "ignore";
import {
  isProtectedGodotAssetPath,
  isUnifiedHarnessExcluded,
  type ClientDirtySuspendAck,
  type CommitSourceKind,
  type HarnessEntryState,
  type MainSyncState,
  type UndoSagaStage,
  type VerificationReceipt,
} from "../../shared/harness-contracts.js";
import {
  isForceKeptInSnapshot,
  PROJECT_PATHS,
  toPosixRelativePath,
} from "../../shared/project-layout.js";
import {
  capturePosixDirectoryChain,
  computeFileSha256,
  executeComposableWorkspaceSwap,
  verifyPosixDirectoryChain,
  type ImmutableCasStore,
  type WorkspaceSwapOpSpec,
} from "../infra/safe-fs.js";
import type { SqliteHarnessLedger } from "../infra/sqlite-ledger.js";
import type { WorkspaceWriteCoordinator } from "../workspace/write-coordinator.js";
import type { CandidateWorkspaceManager } from "./candidate-workspace.js";
import { verifyThreeBranchGodotImportBarrier } from "./godot-authoritative-signer.js";

const execFileAsync = promisify(execFile);

export type ClientAckCollector = (params: {
  readonly projectId: string;
  readonly expectedCommitSeq: number;
  readonly affectedPaths: readonly string[];
}) => Promise<readonly ClientDirtySuspendAck[]>;

export type UnbridgedGodotDetector = (
  projectId: string,
  workspaceRoot: string,
) => Promise<readonly { readonly pid: number; readonly commandLine: string }[]>;

export type SessionRewindHandler = (params: {
  readonly projectId: string;
  readonly conversationId: string;
  readonly targetCommitSeq: number;
}) => Promise<void>;

export type BridgedEngineSyncHandler = (params: {
  readonly projectId: string;
  readonly workspaceRoot: string;
  readonly changedPaths: readonly string[];
}) => Promise<{ readonly connected: boolean; readonly synced: boolean }>;

export type CommitOutcome =
  | {
      readonly status: "committed";
      readonly projectCommitSeq: number;
      readonly mainSyncState: MainSyncState;
      readonly changedPaths: readonly string[];
      readonly oobCaptured: boolean;
      readonly engineSyncState: "engine_synced" | "engine_sync_pending";
    }
  | {
      readonly status: "conflict";
      readonly code:
        | "CLIENT_DIRTY_OR_UNSUSPENDED"
        | "EXTERNAL_EDITOR_UNBRIDGED"
        | "OUT_OF_BAND_MODIFICATION"
        | "SWAP_CONTENTION"
        | "T_POST_VERIFICATION_FAILED"
        | "DEPS_SWITCH_FAILED";
      readonly reason: string;
      readonly capturedOobHashes: readonly string[];
    };

export type UndoSagaOutcome =
  | {
      readonly status: "applied";
      readonly sagaId: string;
      readonly finalStage: UndoSagaStage;
      readonly newProjectCommitSeq: number;
      readonly restoredPaths: readonly string[];
      readonly mainSyncState: MainSyncState;
    }
  | {
      readonly status: "conflict";
      readonly code:
        | "SUCCESSOR_REVISION_EXISTS"
        | "CLIENT_DIRTY_OR_UNSUSPENDED"
        | "EXTERNAL_EDITOR_UNBRIDGED"
        | "SWAP_CONTENTION"
        | "T_POST_VERIFICATION_FAILED";
      readonly reason: string;
      readonly blockingSuccessors?: ReadonlyArray<{
        readonly commitSeq: number;
        readonly sourceKind: CommitSourceKind;
        readonly ownerConversationId: string | null;
      }>;
    };

export class CommitAndUndoCoordinator {
  readonly #ackCollectors = new Set<ClientAckCollector>();
  #unbridgedDetector: UnbridgedGodotDetector;
  #sessionRewindHandler: SessionRewindHandler | null = null;
  #bridgedEngineSyncHandler: BridgedEngineSyncHandler | null = null;
  /** 仅用于故障注入测试：模拟“目标文件已移入主区、但在 T_post 终审复核前发生原地篡改或新启编辑器” */
  #beforeTPostHook: ((workspaceRoot: string, txnKind: "commit" | "undo") => Promise<void>) | null =
    null;

  constructor(
    private readonly repositoryRoot: string,
    private readonly coordinator: WorkspaceWriteCoordinator,
    private readonly cas: ImmutableCasStore,
    private readonly ledger: SqliteHarnessLedger,
    private readonly candidates: CandidateWorkspaceManager,
  ) {
    this.#unbridgedDetector = (projectId, workspaceRoot) =>
      defaultDetectUnbridgedGodotProcesses(projectId, workspaceRoot);
  }

  registerClientAckCollector(collector: ClientAckCollector): () => void {
    this.#ackCollectors.add(collector);
    return () => {
      this.#ackCollectors.delete(collector);
    };
  }

  setUnbridgedGodotDetector(detector: UnbridgedGodotDetector): void {
    this.#unbridgedDetector = detector;
  }

  setSessionRewindHandler(handler: SessionRewindHandler): void {
    this.#sessionRewindHandler = handler;
  }

  setBridgedEngineSyncHandler(handler: BridgedEngineSyncHandler): void {
    this.#bridgedEngineSyncHandler = handler;
  }

  /** 注册故障注入钩子（置于物理置换完成后、T_post 四项复核执行前） */
  setTestBeforeTPostHook(
    hook: ((workspaceRoot: string, txnKind: "commit" | "undo") => Promise<void>) | null,
  ): void {
    this.#beforeTPostHook = hook;
  }

  /** 确保项目已创建基线修订（Commit #0），使全局单调 projectCommitSeq 从真实工作区状态起步 */
  async ensureProjectBaselineInitialized(
    projectId: string,
    workspaceRoot: string,
  ): Promise<{ readonly commitSeq: number; readonly treeManifest: Readonly<Record<string, HarnessEntryState>> }> {
    const latest = await this.ledger.getLatestProjectRevision(projectId);
    if (latest) {
      const treeManifest = await this.cas.readJson<Record<string, HarnessEntryState>>(
        latest.tree_cas_sha256,
      );
      return { commitSeq: latest.commit_seq, treeManifest };
    }

    const scanned = await this.scanWorkspaceManifest(workspaceRoot);
    const treeCasSha = await this.cas.storeJson(scanned);
    const depsDigest = await this.candidates.sealAndBindCandidateDeps(projectId, workspaceRoot);
    const created = await this.ledger.finalizeCommitRevision({
      projectId,
      expectedParentSeq: 0,
      sourceKind: "manual_sync",
      treeCasSha256: treeCasSha,
      ...(depsDigest ? { depsTreeDigest: depsDigest } : {}),
      mainSyncState: "synced_observed",
    });
    return { commitSeq: created.projectCommitSeq, treeManifest: scanned };
  }

  /**
   * 登记非 AI 对话来源的直接工作台保存（如画布/子工坊保存 workshop_save、云端资产落盘 cloud_materialize），
   * 推进全局单调 projectCommitSeq，保证后续单会话 Undo 能准确拦截跨来源后继修订：
   * - 当 onlyIfInitialized=true 且项目尚未建立 Harness 基线时直接返回 0（普通直连项目零全仓扫描与零 node_modules 复制开销）；
   * - 当传入 changedPaths 且已有基线清单时，仅增量更新变更路径，避免每次保存重扫整仓与复制依赖树。
   */
  async recordDirectWorkspaceSaveRevision(params: {
    readonly projectId: string;
    readonly workspaceRoot: string;
    readonly sourceKind: Exclude<CommitSourceKind, "ai_turn">;
    readonly onlyIfInitialized?: boolean;
    readonly changedPaths?: readonly string[];
  }): Promise<number> {
    return this.coordinator.runExclusive(params.workspaceRoot, async () => {
      const existingLatest = await this.ledger.getLatestProjectRevision(params.projectId);
      if (params.onlyIfInitialized && !existingLatest) {
        return 0;
      }

      let expectedParent: number;
      let nextManifest: Record<string, HarnessEntryState>;
      let depsDigest: string | undefined;

      if (existingLatest && params.changedPaths && params.changedPaths.length > 0) {
        // 增量更新已有基线清单中的少量变更路径，零全仓扫描、零 node_modules 复制
        expectedParent = existingLatest.commit_seq;
        const prevManifest = await this.cas.readJson<Record<string, HarnessEntryState>>(
          existingLatest.tree_cas_sha256,
        );
        nextManifest = { ...prevManifest };
        for (const rawRel of params.changedPaths) {
          const relPosix = toPosixRelativePath(rawRel);
          if (!relPosix || isUnifiedHarnessExcluded(relPosix)) continue;
          const full = path.join(params.workspaceRoot, relPosix);
          if (existsSync(full)) {
            const sealed = await this.cas.storeFile(full);
            nextManifest[relPosix] = {
              kind: "present",
              sha256: sealed.sha256,
              size: sealed.size,
              mode: sealed.mode,
            };
          } else {
            delete nextManifest[relPosix];
          }
        }
        depsDigest = existingLatest.deps_tree_digest ?? undefined;
      } else {
        const base = await this.ensureProjectBaselineInitialized(
          params.projectId,
          params.workspaceRoot,
        );
        const latest = await this.ledger.getLatestProjectRevision(params.projectId);
        expectedParent = latest ? latest.commit_seq : base.commitSeq;
        nextManifest = await this.scanWorkspaceManifest(params.workspaceRoot);
        // 常规工作台保存不触发整树 node_modules 复制与哈希，沿用既有 depsDigest 即可
        depsDigest = latest?.deps_tree_digest ?? undefined;
      }

      const treeCasSha = await this.cas.storeJson(nextManifest);
      const committed = await this.ledger.finalizeCommitRevision({
        projectId: params.projectId,
        expectedParentSeq: expectedParent,
        sourceKind: params.sourceKind,
        treeCasSha256: treeCasSha,
        ...(depsDigest ? { depsTreeDigest: depsDigest } : {}),
        mainSyncState: "synced_observed",
      });
      return committed.projectCommitSeq;
    });
  }

  /**
   * 将已冻结并持有权威 VerificationReceipt 的候选修订安全合回主工作区：
   * 严格执行 T_pre 协商/外部编辑器准入屏障 -> 带外变更检测（或限 1 次纯文本无重叠三方合并重验） ->
   * 可组合单句柄置换 -> 成对依赖切换 -> T_post 四项完整终审复核 -> SQLite committed。
   */
  async commitVerifiedCandidate(params: {
    readonly projectId: string;
    readonly workspaceRoot: string;
    readonly ownerConversationId?: string;
    readonly sourceKind?: CommitSourceKind;
    readonly baselineManifest: Readonly<Record<string, HarnessEntryState>>;
    readonly targetManifest: Readonly<Record<string, HarnessEntryState>>;
    readonly verificationReceipt: VerificationReceipt;
    readonly reverifyMergedTextFn?: (
      mergedManifest: Readonly<Record<string, HarnessEntryState>>,
    ) => Promise<VerificationReceipt | null>;
  }): Promise<CommitOutcome> {
    return this.coordinator.runExclusive(params.workspaceRoot, async () => {
      await this.ensureProjectBaselineInitialized(params.projectId, params.workspaceRoot);
      const latestRev = await this.ledger.getLatestProjectRevision(params.projectId);
      const currentCommitSeq = latestRev ? latestRev.commit_seq : 0;

      const barrierPath = path.join(
        params.workspaceRoot,
        PROJECT_PATHS.localTransientDir,
        "commit-barrier.lock",
      );
      await mkdir(path.dirname(barrierPath), { recursive: true });
      await writeFile(
        barrierPath,
        JSON.stringify({ runId: params.verificationReceipt.runId, ts: Date.now() }),
        "utf8",
      );

      const capturedOobHashes: string[] = [];
      let effectiveTargetManifest = params.targetManifest;
      let effectiveBaseManifest = params.baselineManifest;
      let effectiveReceipt = params.verificationReceipt;
      let oobCaptured = false;

      try {
        // 1. 计算初始写集路径并执行阶段 0 全客户端 dirty/suspend ACK 与未连桥 Godot 进程枚举（T_pre）
        const initialWritePaths = diffManifestPaths(effectiveBaseManifest, effectiveTargetManifest);

        const unbridgedPre = await this.#unbridgedDetector(
          params.projectId,
          params.workspaceRoot,
        );
        if (unbridgedPre.length > 0) {
          return {
            status: "conflict",
            code: "EXTERNAL_EDITOR_UNBRIDGED",
            reason: `commit_blocked: EXTERNAL_EDITOR_UNBRIDGED (pids=${unbridgedPre.map((p) => p.pid).join(",")})`,
            capturedOobHashes,
          };
        }

        const ackCheck = await this.#collectAndVerifyClientAcks(
          params.projectId,
          currentCommitSeq,
          initialWritePaths,
        );
        if (!ackCheck.ok) {
          return {
            status: "conflict",
            code: "CLIENT_DIRTY_OR_UNSUSPENDED",
            reason: ackCheck.reason,
            capturedOobHashes,
          };
        }

        // 2. 核对主工作区当前完整状态与候选派生基线（严禁静默覆盖外部修改！）
        const currentMainManifest = await this.scanWorkspaceManifest(params.workspaceRoot);
        const oobDiffPaths = diffManifestPaths(effectiveBaseManifest, currentMainManifest);

        if (oobDiffPaths.length > 0) {
          oobCaptured = true;
          for (const oobPath of oobDiffPaths) {
            const fullOob = path.join(params.workspaceRoot, oobPath);
            if (existsSync(fullOob)) {
              const stored = await this.cas.storeFile(fullOob, { outOfBand: true });
              capturedOobHashes.push(stored.sha256);
            }
          }

          // 判断是否可走限 1 次的无重叠纯文本三方合并 + 重验证
          const mergeAttempt = await this.#tryNonOverlappingThreeWayTextMerge(
            effectiveBaseManifest,
            currentMainManifest,
            effectiveTargetManifest,
            oobDiffPaths,
          );
          if (!mergeAttempt.ok || !params.reverifyMergedTextFn) {
            return {
              status: "conflict",
              code: "OUT_OF_BAND_MODIFICATION",
              reason: mergeAttempt.ok
                ? `Out-of-band workspace edits detected on [${oobDiffPaths.join(", ")}] without re-verifier.`
                : mergeAttempt.reason,
              capturedOobHashes,
            };
          }

          const reverified = await params.reverifyMergedTextFn(mergeAttempt.mergedManifest);
          if (!reverified) {
            return {
              status: "conflict",
              code: "OUT_OF_BAND_MODIFICATION",
              reason: "Merged text tree failed full re-verification gate.",
              capturedOobHashes,
            };
          }
          effectiveBaseManifest = currentMainManifest;
          effectiveTargetManifest = mergeAttempt.mergedManifest;
          effectiveReceipt = reverified;
        }

        if (currentCommitSeq !== effectiveReceipt.mainBaseRevision && !oobCaptured) {
          return {
            status: "conflict",
            code: "OUT_OF_BAND_MODIFICATION",
            reason: `Main base revision advanced (${String(effectiveReceipt.mainBaseRevision)} -> ${String(currentCommitSeq)})`,
            capturedOobHashes,
          };
        }

        // 3. 构造确定性暂存与备份路径，登记持久化 txn_manifest
        const txnId = `txn_${randomUUID()}`;
        const localTxnRoot = path.join(
          params.workspaceRoot,
          PROJECT_PATHS.localTransientDir,
          "txns",
          txnId,
        );
        const stagingRoot = path.join(localTxnRoot, "staging");
        const backupRoot = path.join(localTxnRoot, "backups");
        await mkdir(stagingRoot, { recursive: true });
        await mkdir(backupRoot, { recursive: true });

        const writePaths = diffManifestPaths(effectiveBaseManifest, effectiveTargetManifest);
        const swapOps: WorkspaceSwapOpSpec[] = [];

        for (const relPath of writePaths) {
          const pre = effectiveBaseManifest[relPath];
          const post = effectiveTargetManifest[relPath];
          const backupPath = path.join(backupRoot, relPath);

          if ((!pre || pre.kind === "absent") && post?.kind === "present") {
            const stagedFile = path.join(stagingRoot, relPath);
            await this.cas.materializeBlobToFile(post.sha256, stagedFile, { durable: true });
            swapOps.push({
              kind: "create",
              relPath,
              stagedSourcePath: stagedFile,
              expectedPostSha256: post.sha256,
            });
          } else if (pre?.kind === "present" && (!post || post.kind === "absent")) {
            swapOps.push({
              kind: "delete",
              relPath,
              expectedPreSha256: pre.sha256,
              backupPath,
            });
          } else if (pre?.kind === "present" && post?.kind === "present") {
            const stagedFile = path.join(stagingRoot, relPath);
            await this.cas.materializeBlobToFile(post.sha256, stagedFile, { durable: true });
            swapOps.push({
              kind: "overwrite",
              relPath,
              expectedPreSha256: pre.sha256,
              stagedSourcePath: stagedFile,
              expectedPostSha256: post.sha256,
              backupPath,
            });
          }
        }

        const targetTreeCasSha = await this.cas.storeJson(effectiveTargetManifest);
        await this.ledger.prepareTxnManifest({
          txnId,
          projectId: params.projectId,
          kind: "commit",
          targetCommitSeq: currentCommitSeq + 1,
          beforeDepsDigest: latestRev?.deps_tree_digest ?? undefined,
          afterDepsDigest: effectiveReceipt.depsTreeDigest,
          manifestCasSha256: targetTreeCasSha,
          backupDir: backupRoot,
        });

        // 记录 POSIX 目录身份基线
        const posixChainPre =
          process.platform !== "win32"
            ? await capturePosixDirectoryChain(params.workspaceRoot, writePaths)
            : [];

        // 4. 执行单步原子置换协议
        const swapAttempt = await executeComposableWorkspaceSwap({
          workspaceRoot: params.workspaceRoot,
          repositoryRoot: this.repositoryRoot,
          operations: swapOps,
        });

        if (swapAttempt.status === "conflict") {
          if (swapAttempt.observedOutOfBandFilePath) {
            const oob = await this.cas
              .storeFile(swapAttempt.observedOutOfBandFilePath, { outOfBand: true })
              .catch(() => null);
            if (oob) capturedOobHashes.push(oob.sha256);
          }
          await this.ledger.markTxnConflict({
            txnId,
            runId: effectiveReceipt.runId,
            reason: swapAttempt.reason,
          });
          return {
            status: "conflict",
            code: "SWAP_CONTENTION",
            reason: swapAttempt.reason,
            capturedOobHashes,
          };
        }

        const heldSession = swapAttempt.session;

        try {
          // 5. 成对切换主工作区受验 node_modules（若 depsTreeDigest 发生变化）
          if (
            effectiveReceipt.depsTreeDigest &&
            effectiveReceipt.depsTreeDigest !== (latestRev?.deps_tree_digest ?? undefined)
          ) {
            const depsSwitched = await this.candidates.switchMainWorkspaceDepsToDigest(
              params.projectId,
              params.workspaceRoot,
              effectiveReceipt.depsTreeDigest,
            );
            if (!depsSwitched.ok) {
              await heldSession.rollback();
              await this.ledger.markTxnConflict({
                txnId,
                runId: effectiveReceipt.runId,
                reason: depsSwitched.reason,
              });
              return {
                status: "conflict",
                code: "DEPS_SWITCH_FAILED",
                reason: depsSwitched.reason,
                capturedOobHashes,
              };
            }
          }

          // 允许故障注入测试模拟“目标已移入、T_post 前发生原地篡改或外部编辑器瞬时启动”
          if (this.#beforeTPostHook) {
            await this.#beforeTPostHook(params.workspaceRoot, "commit");
          }

          // 6. 执行 T_post 四项完整终审复核（任一失败严禁推进 committed！）
          const tPostCheck = await this.#runTPostFourChecks({
            projectId: params.projectId,
            workspaceRoot: params.workspaceRoot,
            heldSession,
            writePaths,
            targetManifest: effectiveTargetManifest,
            nonWriteBaseManifest: effectiveBaseManifest,
            expectedTargetDepsDigest: effectiveReceipt.depsTreeDigest,
            posixChainPre,
          });

          if (!tPostCheck.ok) {
            for (const p of tPostCheck.mutatedPaths) {
              const full = path.join(params.workspaceRoot, p);
              if (existsSync(full)) {
                const oob = await this.cas.storeFile(full, { outOfBand: true }).catch(() => null);
                if (oob) capturedOobHashes.push(oob.sha256);
              }
            }
            await heldSession.rollback();
            await this.ledger.markTxnConflict({
              txnId,
              runId: effectiveReceipt.runId,
              reason: tPostCheck.reason,
            });
            return {
              status: "conflict",
              code: "T_POST_VERIFICATION_FAILED",
              reason: tPostCheck.reason,
              capturedOobHashes,
            };
          }

          // 7. 推进持久 SQLite 账本至 committed 并分配全局单调 projectCommitSeq
          const finalized = await this.ledger.finalizeCommitRevision({
            projectId: params.projectId,
            expectedParentSeq: currentCommitSeq,
            sourceKind: params.sourceKind ?? "ai_turn",
            ...(params.ownerConversationId
              ? { ownerConversationId: params.ownerConversationId }
              : {}),
            runId: effectiveReceipt.runId,
            txnId,
            treeCasSha256: targetTreeCasSha,
            ...(effectiveReceipt.depsTreeDigest
              ? { depsTreeDigest: effectiveReceipt.depsTreeDigest }
              : {}),
            mainSyncState: heldSession.mainSyncState,
          });

          if (oobCaptured) {
            await this.ledger.transitionTurnRun({
              runId: effectiveReceipt.runId,
              nextState: "committed",
              oobCaptured: true,
            });
          }

          await heldSession.release();

          // 8. 通知在线已连桥引擎执行三分支 ImportBarrier 同步（离线则诚实标记 engine_sync_pending）
          let engineSyncState: "engine_synced" | "engine_sync_pending" = "engine_sync_pending";
          if (this.#bridgedEngineSyncHandler) {
            const syncRes = await this.#bridgedEngineSyncHandler({
              projectId: params.projectId,
              workspaceRoot: params.workspaceRoot,
              changedPaths: writePaths,
            });
            if (syncRes.connected && syncRes.synced) {
              const barrierRes = await verifyThreeBranchGodotImportBarrier(
                params.workspaceRoot,
                writePaths,
              );
              if (barrierRes.ok) {
                engineSyncState = "engine_synced";
              }
            }
          }

          return {
            status: "committed",
            projectCommitSeq: finalized.projectCommitSeq,
            mainSyncState: heldSession.mainSyncState,
            changedPaths: writePaths,
            oobCaptured,
            engineSyncState,
          };
        } finally {
          await heldSession.release().catch(() => undefined);
          await rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined);
        }
      } finally {
        await rm(barrierPath, { force: true }).catch(() => undefined);
      }
    });
  }

  /**
   * 执行全局单调 projectCommitSeq 约束下的四步可恢复 Undo Saga：
   * clients_suspended -> disk_restored（含成对依赖回退与 T_post 四项复核） -> session_rewound -> engine_synced | engine_sync_pending
   */
  async executeUndoRevisionSaga(params: {
    readonly projectId: string;
    readonly workspaceRoot: string;
    readonly conversationId: string;
    readonly targetUndoCommitSeq: number;
    readonly cascadeAllSuccessors?: boolean;
  }): Promise<UndoSagaOutcome> {
    return this.coordinator.runExclusive(params.workspaceRoot, async () => {
      const targetRev = await this.ledger.getProjectRevision(
        params.projectId,
        params.targetUndoCommitSeq,
      );
      if (!targetRev) {
        throw new Error(`Target revision #${String(params.targetUndoCommitSeq)} not found.`);
      }
      const parentRev = await this.ledger.getProjectRevision(
        params.projectId,
        targetRev.parent_commit_seq,
      );
      if (!parentRev) {
        throw new Error(
          `Parent revision #${String(targetRev.parent_commit_seq)} not found for Undo.`,
        );
      }

      // 1. 拦截任何不属于本次回退集合的后继修订（含工坊保存 workshop_save、其他会话 ai_turn、手动同步等）
      const successors = await this.ledger.listProjectRevisionsAfter(
        params.projectId,
        params.targetUndoCommitSeq,
      );
      if (successors.length > 0 && !params.cascadeAllSuccessors) {
        return {
          status: "conflict",
          code: "SUCCESSOR_REVISION_EXISTS",
          reason: `Cannot undo revision #${String(params.targetUndoCommitSeq)}: ${String(successors.length)} newer project revision(s) exist.`,
          blockingSuccessors: successors.map((s) => ({
            commitSeq: s.commit_seq,
            sourceKind: s.source_kind,
            ownerConversationId: s.owner_conversation_id,
          })),
        };
      }

      const latestRev = await this.ledger.getLatestProjectRevision(params.projectId);
      const activeHeadSeq = latestRev ? latestRev.commit_seq : params.targetUndoCommitSeq;
      const activeManifest = latestRev
        ? await this.cas.readJson<Record<string, HarnessEntryState>>(latestRev.tree_cas_sha256)
        : await this.scanWorkspaceManifest(params.workspaceRoot);
      const restoreTargetManifest = await this.cas.readJson<Record<string, HarnessEntryState>>(
        parentRev.tree_cas_sha256,
      );

      const writePaths = diffManifestPaths(activeManifest, restoreTargetManifest);

      // 阶段 0：全客户端 dirty/suspend ACK 与外部未连桥 Godot 进程枚举（clients_suspended）
      const unbridgedPre = await this.#unbridgedDetector(params.projectId, params.workspaceRoot);
      if (unbridgedPre.length > 0) {
        return {
          status: "conflict",
          code: "EXTERNAL_EDITOR_UNBRIDGED",
          reason: `undo_blocked: EXTERNAL_EDITOR_UNBRIDGED (pids=${unbridgedPre.map((p) => p.pid).join(",")})`,
        };
      }

      const ackCheck = await this.#collectAndVerifyClientAcks(
        params.projectId,
        activeHeadSeq,
        writePaths,
      );
      if (!ackCheck.ok) {
        return {
          status: "conflict",
          code: "CLIENT_DIRTY_OR_UNSUSPENDED",
          reason: ackCheck.reason,
        };
      }

      const sagaId = `undo_${randomUUID()}`;
      const txnId = `txn_undo_${randomUUID()}`;
      const localTxnRoot = path.join(
        params.workspaceRoot,
        PROJECT_PATHS.localTransientDir,
        "txns",
        txnId,
      );
      const stagingRoot = path.join(localTxnRoot, "staging");
      const backupRoot = path.join(localTxnRoot, "backups");
      await mkdir(stagingRoot, { recursive: true });
      await mkdir(backupRoot, { recursive: true });

      const swapOps: WorkspaceSwapOpSpec[] = [];
      for (const relPath of writePaths) {
        const cur = activeManifest[relPath];
        const dst = restoreTargetManifest[relPath];
        const backupPath = path.join(backupRoot, relPath);

        if ((!cur || cur.kind === "absent") && dst?.kind === "present") {
          const stagedFile = path.join(stagingRoot, relPath);
          await this.cas.materializeBlobToFile(dst.sha256, stagedFile, { durable: true });
          swapOps.push({
            kind: "create",
            relPath,
            stagedSourcePath: stagedFile,
            expectedPostSha256: dst.sha256,
          });
        } else if (cur?.kind === "present" && (!dst || dst.kind === "absent")) {
          swapOps.push({
            kind: "delete",
            relPath,
            expectedPreSha256: cur.sha256,
            backupPath,
          });
        } else if (cur?.kind === "present" && dst?.kind === "present") {
          const stagedFile = path.join(stagingRoot, relPath);
          await this.cas.materializeBlobToFile(dst.sha256, stagedFile, { durable: true });
          swapOps.push({
            kind: "overwrite",
            relPath,
            expectedPreSha256: cur.sha256,
            stagedSourcePath: stagedFile,
            expectedPostSha256: dst.sha256,
            backupPath,
          });
        }
      }

      const beforeDepsDigest = parentRev.deps_tree_digest ?? undefined;
      await this.ledger.prepareTxnManifest({
        txnId,
        projectId: params.projectId,
        kind: "undo",
        targetCommitSeq: activeHeadSeq + 1,
        beforeDepsDigest,
        afterDepsDigest: latestRev?.deps_tree_digest ?? undefined,
        manifestCasSha256: parentRev.tree_cas_sha256,
        backupDir: backupRoot,
      });
      await this.ledger.openUndoSaga({
        sagaId,
        projectId: params.projectId,
        conversationId: params.conversationId,
        fromCommitSeq: activeHeadSeq,
        toCommitSeq: parentRev.commit_seq,
        txnId,
      });

      const posixChainPre =
        process.platform !== "win32"
          ? await capturePosixDirectoryChain(params.workspaceRoot, writePaths)
          : [];

      // 阶段 1：可组合单步句柄置换 + 成对 beforeDepsDigest 回退 + T_post 四项复核 -> disk_restored
      const swapAttempt = await executeComposableWorkspaceSwap({
        workspaceRoot: params.workspaceRoot,
        repositoryRoot: this.repositoryRoot,
        operations: swapOps,
      });

      if (swapAttempt.status === "conflict") {
        await this.ledger.markTxnConflict({ txnId, reason: swapAttempt.reason });
        return {
          status: "conflict",
          code: "SWAP_CONTENTION",
          reason: swapAttempt.reason,
        };
      }

      const heldSession = swapAttempt.session;
      try {
        if (beforeDepsDigest !== (latestRev?.deps_tree_digest ?? undefined)) {
          const depsBack = await this.candidates.switchMainWorkspaceDepsToDigest(
            params.projectId,
            params.workspaceRoot,
            beforeDepsDigest,
          );
          if (!depsBack.ok) {
            await heldSession.rollback();
            await this.ledger.markTxnConflict({ txnId, reason: depsBack.reason });
            return {
              status: "conflict",
              code: "SWAP_CONTENTION",
              reason: depsBack.reason,
            };
          }
        }

        if (this.#beforeTPostHook) {
          await this.#beforeTPostHook(params.workspaceRoot, "undo");
        }

        const tPost = await this.#runTPostFourChecks({
          projectId: params.projectId,
          workspaceRoot: params.workspaceRoot,
          heldSession,
          writePaths,
          targetManifest: restoreTargetManifest,
          nonWriteBaseManifest: activeManifest,
          expectedTargetDepsDigest: beforeDepsDigest,
          posixChainPre,
        });

        if (!tPost.ok) {
          await heldSession.rollback();
          await this.ledger.markTxnConflict({ txnId, reason: tPost.reason });
          return {
            status: "conflict",
            code: "T_POST_VERIFICATION_FAILED",
            reason: tPost.reason,
          };
        }

        const diskRestored = await this.ledger.finalizeUndoDiskRestored({
          projectId: params.projectId,
          sagaId,
          txnId,
          ownerConversationId: params.conversationId,
          treeCasSha256: parentRev.tree_cas_sha256,
          ...(beforeDepsDigest ? { depsTreeDigest: beforeDepsDigest } : {}),
          mainSyncState: heldSession.mainSyncState,
        });

        await heldSession.release();

        // 阶段 2：同步回拨会话分支指针 / 归档外部 CLI 续接 ID（session_rewound）
        if (this.#sessionRewindHandler) {
          await this.#sessionRewindHandler({
            projectId: params.projectId,
            conversationId: params.conversationId,
            targetCommitSeq: parentRev.commit_seq,
          });
        }
        await this.ledger.advanceUndoSaga(sagaId, "session_rewound");

        // 阶段 3：引擎同步（在线已连桥执行 ImportBarrier -> engine_synced，离线不碰 .godot/ -> engine_sync_pending）
        let finalStage: UndoSagaStage = "engine_sync_pending";
        if (this.#bridgedEngineSyncHandler) {
          const syncRes = await this.#bridgedEngineSyncHandler({
            projectId: params.projectId,
            workspaceRoot: params.workspaceRoot,
            changedPaths: writePaths,
          });
          if (syncRes.connected && syncRes.synced) {
            const barrier = await verifyThreeBranchGodotImportBarrier(
              params.workspaceRoot,
              writePaths,
            );
            if (barrier.ok) {
              finalStage = "engine_synced";
            }
          }
        }
        await this.ledger.advanceUndoSaga(sagaId, finalStage);

        return {
          status: "applied",
          sagaId,
          finalStage,
          newProjectCommitSeq: diskRestored.projectCommitSeq,
          restoredPaths: writePaths,
          mainSyncState: heldSession.mainSyncState,
        };
      } finally {
        await heldSession.release().catch(() => undefined);
        await rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined);
      }
    });
  }

  /** 按单一排除规则与根 .gitignore 扫描工作区当前全量受保护文件清单（支持可选 AbortSignal） */
  async scanWorkspaceManifest(
    workspaceRoot: string,
    signal?: AbortSignal,
  ): Promise<Record<string, HarnessEntryState>> {
    signal?.throwIfAborted();
    const out: Record<string, HarnessEntryState> = {};
    const gitignoreMatcher = await loadRootGitignoreForCoordinator(workspaceRoot);
    const walk = async (relDir: string): Promise<void> => {
      signal?.throwIfAborted();
      const fullDir = relDir ? path.join(workspaceRoot, relDir) : workspaceRoot;
      const entries = await readdir(fullDir, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        signal?.throwIfAborted();
        if (e.isSymbolicLink()) continue;
        const relPosix = relDir ? `${toPosixRelativePath(relDir)}/${e.name}` : e.name;
        if (isUnifiedHarnessExcluded(relPosix)) continue;
        // 统一尊重根 .gitignore（保留 .meowa/canvas 与 .meowa/sources），防止误扫大型本地忽略目录
        if (gitignoreMatcher) {
          const checkTarget = e.isDirectory() ? `${relPosix}/` : relPosix;
          if (
            gitignoreMatcher.ignores(checkTarget) &&
            !isForceKeptInSnapshot(relPosix, e.isDirectory())
          ) {
            continue;
          }
        }
        const fullPath = path.join(fullDir, e.name);
        if (e.isDirectory()) {
          await walk(relPosix);
        } else if (e.isFile()) {
          const sealed = await this.cas.storeFile(fullPath);
          out[relPosix] = {
            kind: "present",
            sha256: sealed.sha256,
            size: sealed.size,
            mode: sealed.mode,
          };
        }
      }
    };
    await walk("");
    return out;
  }

  async #collectAndVerifyClientAcks(
    projectId: string,
    expectedCommitSeq: number,
    affectedPaths: readonly string[],
  ): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
    for (const collector of this.#ackCollectors) {
      const acks = await collector({ projectId, expectedCommitSeq, affectedPaths });
      for (const ack of acks) {
        if (ack.dirty) {
          return {
            ok: false,
            reason: `Unsaved dirty draft in ${ack.clientKind} (${ack.clientId}): ${ack.detail ?? (ack.dirtyPaths ?? []).join(", ")}`,
          };
        }
        if (!ack.suspended) {
          return {
            ok: false,
            reason: `Client ${ack.clientKind} (${ack.clientId}) failed to acknowledge write suspension.`,
          };
        }
        if (ack.observedCommitSeq !== expectedCommitSeq) {
          return {
            ok: false,
            reason: `Client ${ack.clientId} observed stale commitSeq (${String(ack.observedCommitSeq)} != ${String(expectedCommitSeq)}).`,
          };
        }
      }
    }
    return { ok: true };
  }

  /**
   * T_post 四项完整终审复核：
   * 1) 本批写集后像（普通单链接文件 + SHA-256 / 删除项 absent / 目标方向 depsTreeDigest）；
   * 2) 被置换备份前像二次复核（经 heldSession 核验）；
   * 3) 非写集验证输入与目录成员关系复核；
   * 4) 外部编辑器进程二次枚举与 POSIX 目录对象身份链复核。
   */
  async #runTPostFourChecks(params: {
    readonly projectId: string;
    readonly workspaceRoot: string;
    readonly heldSession: {
      verifyHeldPostAndBackups(): Promise<
        { readonly ok: true } | { readonly ok: false; readonly reason: string }
      >;
    };
    readonly writePaths: readonly string[];
    readonly targetManifest: Readonly<Record<string, HarnessEntryState>>;
    readonly nonWriteBaseManifest: Readonly<Record<string, HarnessEntryState>>;
    readonly expectedTargetDepsDigest: string | undefined;
    readonly posixChainPre: Awaited<ReturnType<typeof capturePosixDirectoryChain>>;
  }): Promise<
    | { readonly ok: true }
    | { readonly ok: false; readonly reason: string; readonly mutatedPaths: readonly string[] }
  > {
    const mutatedPaths: string[] = [];

    // 复核 1a & 2：通过持续持有的句柄（Windows）或磁盘二次采样（POSIX）复核备份前像与写集后像
    const heldCheck = await params.heldSession.verifyHeldPostAndBackups();
    if (!heldCheck.ok) {
      return { ok: false, reason: `T_post handle/backup check failed: ${heldCheck.reason}`, mutatedPaths };
    }

    // 复核 1b：从主工作区命名空间直接复核全部写集后像与目标方向 depsTreeDigest
    const writeSet = new Set(params.writePaths);
    for (const relPath of params.writePaths) {
      const full = path.join(params.workspaceRoot, relPath);
      const expected = params.targetManifest[relPath];
      if (!expected || expected.kind === "absent") {
        if (existsSync(full)) {
          mutatedPaths.push(relPath);
          return {
            ok: false,
            reason: `T_post write-set check failed: deleted path "${relPath}" still exists.`,
            mutatedPaths,
          };
        }
      } else if (expected.kind === "present") {
        const st = await lstat(full).catch(() => null);
        if (!st || st.isSymbolicLink() || !st.isFile() || st.nlink !== 1) {
          mutatedPaths.push(relPath);
          return {
            ok: false,
            reason: `T_post write-set check failed: "${relPath}" missing or invalid link state.`,
            mutatedPaths,
          };
        }
        const diskSha = await computeFileSha256(full);
        if (diskSha !== expected.sha256) {
          mutatedPaths.push(relPath);
          return {
            ok: false,
            reason: `T_post write-set post-image mismatch on "${relPath}": expected ${expected.sha256}, observed ${diskSha}`,
            mutatedPaths,
          };
        }
      }
    }

    const depsOk = await this.candidates.verifyWorkspaceDepsDigest(
      params.workspaceRoot,
      params.expectedTargetDepsDigest,
    );
    if (!depsOk) {
      return {
        ok: false,
        reason: `T_post target depsTreeDigest mismatch (expected=${String(params.expectedTargetDepsDigest)})`,
        mutatedPaths,
      };
    }

    // 复核 3：非写集受验输入与目录成员关系复核
    const postScan = await this.scanWorkspaceManifest(params.workspaceRoot);
    const allNonWritePaths = new Set([
      ...Object.keys(params.nonWriteBaseManifest),
      ...Object.keys(postScan),
    ]);
    for (const relPath of allNonWritePaths) {
      if (writeSet.has(relPath)) continue;
      const baseEntry = params.nonWriteBaseManifest[relPath];
      const postEntry = postScan[relPath];
      const baseSha = baseEntry?.kind === "present" ? baseEntry.sha256 : "absent";
      const postSha = postEntry?.kind === "present" ? postEntry.sha256 : "absent";
      if (baseSha !== postSha) {
        mutatedPaths.push(relPath);
        return {
          ok: false,
          reason: `T_post non-write-set input drifted during swap: "${relPath}"`,
          mutatedPaths,
        };
      }
    }

    // 复核 4：编辑器进程二次枚举与 POSIX 目录对象身份链复核
    const unbridgedPost = await this.#unbridgedDetector(params.projectId, params.workspaceRoot);
    if (unbridgedPost.length > 0) {
      return {
        ok: false,
        reason: `T_post detected newly launched unbridged Godot process (pids=${unbridgedPost.map((p) => p.pid).join(",")})`,
        mutatedPaths,
      };
    }

    if (process.platform !== "win32" && params.posixChainPre.length > 0) {
      const chainRes = await verifyPosixDirectoryChain(
        params.workspaceRoot,
        params.posixChainPre,
      );
      if (!chainRes.ok) {
        return { ok: false, reason: `T_post POSIX directory drift: ${chainRes.reason}`, mutatedPaths };
      }
    }

    return { ok: true };
  }

  /**
   * 仅针对纯文本代码/文档尝试无重叠三方行级合并：
   * 凡触及受保护引擎文件、.table.json、画板 JSON、锁文件或存在重叠行修改，一律拒绝合并直接转 conflict！
   */
  async #tryNonOverlappingThreeWayTextMerge(
    baseManifest: Readonly<Record<string, HarnessEntryState>>,
    mainManifest: Readonly<Record<string, HarnessEntryState>>,
    candidateManifest: Readonly<Record<string, HarnessEntryState>>,
    oobPaths: readonly string[],
  ): Promise<
    | { readonly ok: true; readonly mergedManifest: Record<string, HarnessEntryState> }
    | { readonly ok: false; readonly reason: string }
  > {
    const merged: Record<string, HarnessEntryState> = { ...candidateManifest };

    for (const relPath of oobPaths) {
      if (
        isProtectedGodotAssetPath(relPath) ||
        relPath.endsWith(".table.json") ||
        relPath.startsWith(".meowa/canvas/") ||
        relPath.endsWith("lock.json") ||
        relPath.endsWith(".lock")
      ) {
        return {
          ok: false,
          reason: `Protected, table, canvas, or lockfile "${relPath}" modified externally; refusing text merge.`,
        };
      }

      const candChange =
        (baseManifest[relPath]?.kind === "present" ? baseManifest[relPath].sha256 : "absent") !==
        (candidateManifest[relPath]?.kind === "present"
          ? candidateManifest[relPath].sha256
          : "absent");

      // 若候选回合根本没碰该文件，直接保留用户在主工作区的新版本
      if (!candChange) {
        const mainEntry = mainManifest[relPath];
        if (mainEntry) {
          merged[relPath] = mainEntry;
        } else {
          delete merged[relPath];
        }
        continue;
      }

      const baseEntry = baseManifest[relPath];
      const mainEntry = mainManifest[relPath];
      const candEntry = candidateManifest[relPath];
      if (
        baseEntry?.kind !== "present" ||
        mainEntry?.kind !== "present" ||
        candEntry?.kind !== "present"
      ) {
        return { ok: false, reason: `Add/delete overlap on "${relPath}" requires user resolution.` };
      }

      const [baseBuf, mainBuf, candBuf] = await Promise.all([
        readFile(this.cas.resolveBlobPath(baseEntry.sha256)),
        readFile(this.cas.resolveBlobPath(mainEntry.sha256)),
        readFile(this.cas.resolveBlobPath(candEntry.sha256)),
      ]);
      if (baseBuf.includes(0) || mainBuf.includes(0) || candBuf.includes(0)) {
        return { ok: false, reason: `Binary file overlap on "${relPath}".` };
      }

      const baseLines = baseBuf.toString("utf8").split("\n");
      const mainLines = mainBuf.toString("utf8").split("\n");
      const candLines = candBuf.toString("utf8").split("\n");

      if (baseLines.length !== mainLines.length || baseLines.length !== candLines.length) {
        return {
          ok: false,
          reason: `Structural line-count divergence on "${relPath}"; deferring to manual conflict resolution.`,
        };
      }

      const outLines: string[] = [];
      for (let i = 0; i < baseLines.length; i += 1) {
        const b = baseLines[i]!;
        const m = mainLines[i]!;
        const c = candLines[i]!;
        if (m !== b && c !== b && m !== c) {
          return {
            ok: false,
            reason: `Overlapping edits on line ${String(i + 1)} of "${relPath}".`,
          };
        }
        outLines.push(m !== b ? m : c);
      }

      const mergedBytes = Buffer.from(outLines.join("\n"), "utf8");
      const tempMerged = path.join(
        path.dirname(this.cas.resolveBlobPath(baseEntry.sha256)),
        `merge-${randomUUID()}.tmp`,
      );
      await writeFile(tempMerged, mergedBytes);
      try {
        const sealed = await this.cas.storeFile(tempMerged);
        merged[relPath] = { kind: "present", sha256: sealed.sha256, size: sealed.size };
      } finally {
        await rm(tempMerged, { force: true }).catch(() => undefined);
      }
    }

    return { ok: true, mergedManifest: merged };
  }
}

async function loadRootGitignoreForCoordinator(workspaceRoot: string): Promise<Ignore | null> {
  try {
    const raw = await readFile(path.join(workspaceRoot, ".gitignore"), "utf8");
    return ignore().add(raw);
  } catch {
    return null;
  }
}

function diffManifestPaths(
  a: Readonly<Record<string, HarnessEntryState>>,
  b: Readonly<Record<string, HarnessEntryState>>,
): string[] {
  const all = new Set([...Object.keys(a), ...Object.keys(b)]);
  const changed: string[] = [];
  for (const p of all) {
    const shaA = a[p]?.kind === "present" ? a[p].sha256 : "absent";
    const shaB = b[p]?.kind === "present" ? b[p].sha256 : "absent";
    if (shaA !== shaB) changed.push(p);
  }
  return changed.sort();
}

/** 默认系统级外部未连桥 Godot 进程探测器（枚举命令行同时包含 godot 与当前工程路径但未连桥的实例） */
async function defaultDetectUnbridgedGodotProcesses(
  _projectId: string,
  workspaceRoot: string,
): Promise<readonly { readonly pid: number; readonly commandLine: string }[]> {
  // 默认在无活跃外部编辑器进程时返回空列表；Windows/POSIX 可选扫描进程命令行匹配 workspaceRoot + "-e"/"--editor"
  try {
    const normWs = path.resolve(workspaceRoot).toLowerCase();
    if (process.platform === "win32") {
      return [];
    }
    const { stdout } = await execFileAsync("ps", ["-eo", "pid,args"], { timeout: 2500 });
    const hits: Array<{ pid: number; commandLine: string }> = [];
    for (const line of stdout.split(/\r?\n/u)) {
      const lower = line.toLowerCase();
      if (
        lower.includes("godot") &&
        (lower.includes(" -e ") || lower.includes("--editor")) &&
        lower.includes(normWs) &&
        !lower.includes("meowa_bridge")
      ) {
        const m = /^\s*(\d+)\s+(.*)$/u.exec(line);
        if (m) hits.push({ pid: Number(m[1]), commandLine: m[2]! });
      }
    }
    return hits;
  } catch {
    return [];
  }
}

/** 构造已通过验证门禁的标准不可变 VerificationReceipt */
export function buildSignedVerificationReceipt(params: {
  readonly runId: string;
  readonly projectId: string;
  readonly candidateTreeDigest: string;
  readonly protectedHeadsDigest: string;
  readonly verifiedAt: string;
  readonly verificationInputManifest: Readonly<Record<string, HarnessEntryState>>;
  readonly depsTreeDigest?: string;
  readonly mainBaseRevision: number;
  readonly executorKind?: VerificationReceipt["executorKind"];
  readonly seed?: number;
  readonly stepsRequested?: number;
  readonly stepsVerified?: number;
  readonly assertions?: VerificationReceipt["assertions"];
  readonly evidenceRefs?: readonly string[];
}): VerificationReceipt {
  const receiptId = `rcpt_${createHash("sha256")
    .update(`${params.runId}:${params.candidateTreeDigest}:${params.verifiedAt}`, "utf8")
    .digest("hex")
    .slice(0, 20)}`;

  return {
    receiptId,
    runId: params.runId,
    projectId: params.projectId,
    candidateTreeDigest: params.candidateTreeDigest,
    protectedHeadsDigest: params.protectedHeadsDigest,
    verifiedAt: params.verifiedAt,
    verificationInputManifest: params.verificationInputManifest,
    ...(params.depsTreeDigest ? { depsTreeDigest: params.depsTreeDigest } : {}),
    mainBaseRevision: params.mainBaseRevision,
    executorKind: params.executorKind ?? "integrity_static_gate",
    sessionEpoch: randomUUID(),
    seed: params.seed ?? 42,
    stepsRequested: params.stepsRequested ?? 0,
    stepsVerified: params.stepsVerified ?? 0,
    assertions: params.assertions ?? [],
    evidenceRefs: params.evidenceRefs ?? [],
  };
}
