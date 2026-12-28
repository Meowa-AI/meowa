// 守护进程侧非阻塞 SQLite 持久账本宿主客户端（管理专用单写者 Worker 线程生命周期）
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import type {
  CommitSourceKind,
  GamePipelineRoleId,
  GameTurnLifecycleState,
  MainSyncState,
  ResourceFencingLease,
  UndoSagaStage,
} from "../../shared/harness-contracts.js";
import type { SqliteWorkerRequest, SqliteWorkerResponse } from "./sqlite-ledger-worker.js";

function resolveSqliteWorkerScript(): {
  readonly scriptPath: string;
  readonly execArgv?: string[];
} {
  const selfPath = fileURLToPath(import.meta.url);
  const isTsSource = selfPath.endsWith(".ts");
  const rawScriptPath = path.join(
    path.dirname(selfPath),
    isTsSource ? "sqlite-ledger-worker.ts" : "sqlite-ledger-worker.js",
  );
  // 若运行在 Electron app.asar 归档内，自动映射至 asarUnpack 解出的真实物理路径供 node:worker_threads 加载
  const scriptPath = rawScriptPath.replace(/([\\/])app\.asar([\\/])/u, "$1app.asar.unpacked$2");
  // 在纯 Node 开发模式（--import tsx）且非 Bun 运行时下，为 Worker 注入 tsx 加载器
  const isBunRuntime = Boolean((process.versions as Record<string, string | undefined>).bun);
  if (isTsSource && !isBunRuntime) {
    return { scriptPath, execArgv: ["--import", "tsx"] };
  }
  return { scriptPath };
}

export interface StartupReconciliationSummary {
  readonly danglingCommandCount: number;
  readonly openRunsReconciled: number;
  readonly pendingTxns: ReadonlyArray<Record<string, unknown>>;
}

export class SqliteHarnessLedger {
  readonly #dbFilePath: string;
  #worker: Worker | null = null;
  #closed = false;
  readonly #pending = new Map<
    string,
    {
      readonly resolve: (val: unknown) => void;
      readonly reject: (err: Error) => void;
    }
  >();

  constructor(dataDirectory: string) {
    this.#dbFilePath = path.join(dataDirectory, "harness-ledger.sqlite");
  }

  /** 启动专用单写者 SQLite Worker 线程并执行启动崩溃恢复对账 */
  async initialize(): Promise<StartupReconciliationSummary> {
    if (this.#worker) {
      return this.#call<StartupReconciliationSummary>("reconcile_startup");
    }

    await mkdir(path.dirname(this.#dbFilePath), { recursive: true });
    const resolved = resolveSqliteWorkerScript();
    const worker = new Worker(resolved.scriptPath, {
      workerData: { dbFilePath: this.#dbFilePath },
      ...(resolved.execArgv ? { execArgv: resolved.execArgv } : {}),
    });

    worker.on("message", (msg: SqliteWorkerResponse) => {
      const waiter = this.#pending.get(msg.requestId);
      if (!waiter) return;
      this.#pending.delete(msg.requestId);
      if (msg.ok) {
        waiter.resolve(msg.result);
      } else {
        waiter.reject(new Error(msg.error ?? "SQLite worker operation failed"));
      }
    });

    worker.on("error", (err) => {
      if (this.#worker === worker) {
        this.#worker = null;
      }
      for (const waiter of this.#pending.values()) {
        waiter.reject(err);
      }
      this.#pending.clear();
    });

    worker.on("exit", (code) => {
      if (this.#worker === worker) {
        this.#worker = null;
      }
      if (!this.#closed && code !== 0) {
        const err = new Error(`SQLite ledger worker exited unexpectedly (code=${String(code)})`);
        for (const waiter of this.#pending.values()) {
          waiter.reject(err);
        }
        this.#pending.clear();
      }
    });

    this.#worker = worker;
    await this.#call("ping");
    return this.#call<StartupReconciliationSummary>("reconcile_startup");
  }

  async openTurnRun(params: {
    readonly runId: string;
    readonly projectId: string;
    readonly conversationId: string;
    readonly mode: string;
    readonly baseCommitSeq: number;
    readonly candidateRoot: string;
    readonly driverKind: string;
  }): Promise<Record<string, unknown>> {
    return this.#call("open_turn_run", params);
  }

  async transitionTurnRun(params: {
    readonly runId: string;
    readonly nextState: GameTurnLifecycleState;
    readonly revokeLease?: boolean;
    readonly oobCaptured?: boolean;
    readonly errorDetail?: string;
  }): Promise<Record<string, unknown>> {
    return this.#call("transition_turn_run", params);
  }

  async getTurnRun(runId: string): Promise<Record<string, unknown> | null> {
    return this.#call("get_turn_run", { runId });
  }

  async recordCommandIntent(params: {
    readonly commandId: string;
    readonly runId: string;
    readonly projectId: string;
    readonly toolName: string;
    readonly inputDigest: string;
  }): Promise<{
    readonly alreadyExists: boolean;
    readonly status: string;
    readonly receipt: unknown;
  }> {
    return this.#call("record_command_intent", params);
  }

  async completeCommandReceipt(params: {
    readonly commandId: string;
    readonly status?: "completed" | "failed" | "outcome_unknown";
    readonly receipt: unknown;
  }): Promise<void> {
    await this.#call("complete_command_receipt", params);
  }

  async seedProtectedBaseline(
    runId: string,
    entries: ReadonlyArray<{ readonly relPath: string; readonly image: string }>,
  ): Promise<void> {
    await this.#call("seed_protected_baseline", { runId, entries });
  }

  async advanceAuthorizedHead(params: {
    readonly runId: string;
    readonly projectId: string;
    readonly commandId: string;
    readonly toolName?: string;
    readonly inputDigest?: string;
    readonly updates: ReadonlyArray<{
      readonly relPath: string;
      readonly expectedGeneration: number;
      readonly expectedImage: string;
      readonly nextImage: string;
    }>;
    readonly receipt: unknown;
  }): Promise<{
    readonly idempotentHit: boolean;
    readonly advanced?: ReadonlyArray<{ relPath: string; generation: number; image: string }>;
    readonly receipt?: unknown;
  }> {
    return this.#call("advance_authorized_head", params);
  }

  async listAuthorizedHeads(runId: string): Promise<
    ReadonlyArray<{
      readonly rel_path: string;
      readonly generation: number;
      readonly image: string;
      readonly baseline_image: string;
      readonly last_command_id: string | null;
    }>
  > {
    return this.#call("list_authorized_heads", { runId });
  }

  async saveVerificationReceipt(params: {
    readonly receiptId: string;
    readonly runId: string;
    readonly projectId: string;
    readonly candidateTreeDigest: string;
    readonly protectedHeadsDigest: string;
    readonly depsTreeDigest?: string;
    readonly mainBaseRevision: number;
    readonly manifestCasSha256: string;
    readonly receiptJson: string;
    readonly verifiedAt: string;
  }): Promise<void> {
    await this.#call("save_verification_receipt", params);
  }

  async getVerificationReceipt(receiptId: string): Promise<Record<string, unknown> | null> {
    return this.#call("get_verification_receipt", { receiptId });
  }

  async prepareTxnManifest(params: {
    readonly txnId: string;
    readonly projectId: string;
    readonly kind: "commit" | "undo";
    readonly targetCommitSeq: number;
    readonly beforeDepsDigest?: string;
    readonly afterDepsDigest?: string;
    readonly manifestCasSha256: string;
    readonly backupDir: string;
  }): Promise<void> {
    await this.#call("prepare_txn_manifest", params);
  }

  async finalizeCommitRevision(params: {
    readonly projectId: string;
    readonly expectedParentSeq: number;
    readonly sourceKind: CommitSourceKind;
    readonly ownerConversationId?: string;
    readonly runId?: string;
    readonly txnId?: string;
    readonly treeCasSha256: string;
    readonly depsTreeDigest?: string;
    readonly mainSyncState: MainSyncState;
  }): Promise<{ readonly projectCommitSeq: number; readonly parentProjectRevision: number }> {
    return this.#call("finalize_commit_revision", params);
  }

  async finalizeUndoDiskRestored(params: {
    readonly projectId: string;
    readonly sagaId: string;
    readonly txnId: string;
    readonly ownerConversationId?: string;
    readonly treeCasSha256: string;
    readonly depsTreeDigest?: string;
    readonly mainSyncState: MainSyncState;
  }): Promise<{ readonly projectCommitSeq: number }> {
    return this.#call("finalize_undo_disk_restored", params);
  }

  async markTxnConflict(params: {
    readonly txnId: string;
    readonly runId?: string;
    readonly reason: string;
  }): Promise<void> {
    await this.#call("mark_txn_conflict", params);
  }

  async getLatestProjectRevision(projectId: string): Promise<{
    readonly commit_seq: number;
    readonly parent_commit_seq: number;
    readonly source_kind: CommitSourceKind;
    readonly owner_conversation_id: string | null;
    readonly run_id: string | null;
    readonly tree_cas_sha256: string;
    readonly deps_tree_digest: string | null;
    readonly main_sync_state: MainSyncState;
    readonly created_at: string;
  } | null> {
    return this.#call("get_latest_project_revision", { projectId });
  }

  async getProjectRevision(
    projectId: string,
    commitSeq: number,
  ): Promise<{
    readonly commit_seq: number;
    readonly parent_commit_seq: number;
    readonly source_kind: CommitSourceKind;
    readonly owner_conversation_id: string | null;
    readonly run_id: string | null;
    readonly tree_cas_sha256: string;
    readonly deps_tree_digest: string | null;
    readonly main_sync_state: MainSyncState;
    readonly created_at: string;
  } | null> {
    return this.#call("get_project_revision", { projectId, commitSeq });
  }

  async listProjectRevisionsAfter(
    projectId: string,
    afterCommitSeq: number,
  ): Promise<
    ReadonlyArray<{
      readonly commit_seq: number;
      readonly parent_commit_seq: number;
      readonly source_kind: CommitSourceKind;
      readonly owner_conversation_id: string | null;
      readonly run_id: string | null;
      readonly tree_cas_sha256: string;
      readonly deps_tree_digest: string | null;
    }>
  > {
    return this.#call("list_project_revisions_after", { projectId, afterCommitSeq });
  }

  async openUndoSaga(params: {
    readonly sagaId: string;
    readonly projectId: string;
    readonly conversationId: string;
    readonly fromCommitSeq: number;
    readonly toCommitSeq: number;
    readonly txnId: string;
  }): Promise<void> {
    await this.#call("open_undo_saga", params);
  }

  async advanceUndoSaga(sagaId: string, stage: UndoSagaStage): Promise<void> {
    await this.#call("advance_undo_saga", { sagaId, stage });
  }

  async recordCloudOutboxIntent(params: {
    readonly intentId: string;
    readonly projectId: string;
    readonly runId?: string;
    readonly idempotencyKey: string;
    readonly workflow: string;
  }): Promise<{ readonly intent_id: string; readonly state: string; readonly job_id: string | null }> {
    return this.#call("record_cloud_outbox_intent", params);
  }

  async updateCloudOutbox(params: {
    readonly intentId: string;
    readonly state: "job_bound" | "completed" | "failed" | "outcome_unknown";
    readonly jobId?: string;
  }): Promise<void> {
    await this.#call("update_cloud_outbox", params);
  }

  async acquireFencingLease(params: {
    readonly projectId: string;
    readonly resourceKey: string;
    readonly holderRunId: string;
    readonly role: GamePipelineRoleId;
    readonly ttlMs?: number;
  }): Promise<
    | { readonly acquired: true; readonly lease: ResourceFencingLease }
    | {
        readonly acquired: false;
        readonly conflictHolderRunId: string;
        readonly currentFencingToken: number;
      }
  > {
    return this.#call("acquire_fencing_lease", params);
  }

  async releaseFencingLease(params: {
    readonly projectId: string;
    readonly resourceKey: string;
    readonly holderRunId: string;
    readonly fencingToken: number;
  }): Promise<boolean> {
    const res = await this.#call<{ released: boolean }>("release_fencing_lease", params);
    return res.released;
  }

  async verifyFencingLease(params: {
    readonly projectId: string;
    readonly resourceKey: string;
    readonly holderRunId: string;
    readonly fencingToken: number;
  }): Promise<{
    readonly valid: boolean;
    readonly reason?: string;
    readonly activeToken?: number;
  }> {
    return this.#call("verify_fencing_lease", params);
  }

  async appendEvent(params: {
    readonly projectId: string;
    readonly eventType: string;
    readonly version?: number;
    readonly generation?: number;
    readonly payload: unknown;
  }): Promise<{ readonly seq: number; readonly occurredAt: string }> {
    return this.#call("append_event", params);
  }

  async listEventsAfter(
    afterSeq: number,
    limit = 200,
  ): Promise<ReadonlyArray<Record<string, unknown>>> {
    return this.#call("list_events_after", { afterSeq, limit });
  }

  /** 将候选工作区三级物化的延迟路径集与删除墓碑集持久写入 SQLite（防内存丢失导致冻结误删大资产） */
  async saveCandidateOverlay(params: {
    readonly runId: string;
    readonly projectId: string;
    readonly tier: string;
    readonly baselineCasSha256: string;
    readonly deferredCasSha256: string;
    readonly deletedCasSha256: string;
  }): Promise<void> {
    await this.#call("save_candidate_overlay", params);
  }

  async getCandidateOverlay(runId: string): Promise<{
    readonly run_id: string;
    readonly project_id: string;
    readonly tier: string;
    readonly baseline_cas_sha256: string;
    readonly deferred_cas_sha256: string;
    readonly deleted_cas_sha256: string;
    readonly updated_at: string;
  } | null> {
    return this.#call("get_candidate_overlay", { runId });
  }

  async close(): Promise<void> {
    this.#closed = true;
    const worker = this.#worker;
    this.#worker = null;
    if (!worker) return;
    await this.#callWithWorker(worker, "close").catch(() => undefined);
    await worker.terminate().catch(() => undefined);
  }

  async #call<T>(
    action: SqliteWorkerRequest["action"],
    payload?: Record<string, unknown>,
  ): Promise<T> {
    if (this.#closed) {
      throw new Error("SqliteHarnessLedger has been closed.");
    }
    // 若 Worker 因异常退出被清空，按需自动重启恢复而不是永久挂死
    if (!this.#worker) {
      await this.initialize();
    }
    if (!this.#worker) {
      throw new Error("SqliteHarnessLedger has not been initialized.");
    }
    return this.#callWithWorker<T>(this.#worker, action, payload);
  }

  #callWithWorker<T>(
    worker: Worker,
    action: SqliteWorkerRequest["action"],
    payload?: Record<string, unknown>,
  ): Promise<T> {
    const requestId = randomUUID();
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.#pending.delete(requestId)) {
          reject(new Error(`SQLite ledger worker call "${action}" timed out after 15000ms`));
        }
      }, 15_000);
      timer.unref?.();
      this.#pending.set(requestId, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val as T);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      worker.postMessage({
        requestId,
        action,
        ...(payload ? { payload } : {}),
      } satisfies SqliteWorkerRequest);
    });
  }
}
