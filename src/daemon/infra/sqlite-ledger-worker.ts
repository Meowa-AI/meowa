// 专用单写者线程 node:sqlite WAL 持久账本执行器（Worker Thread Entry）
// 严格遵循架构规范 §2.3：
// 1. 独立运行于 node:worker_threads，彻底避免同步 SQLite 阻塞 Fastify 主事件循环；
// 2. 关键持久事务在 BEGIN IMMEDIATE 之前（事务外）切换 PRAGMA synchronous = FULL，提交确认后再切回 NORMAL；
// 3. 强制单列绑定值 <= 32 KiB（大清单统一写不可变 CAS 并以 SHA-256 哈希列引用）。

import { DatabaseSync } from "node:sqlite";
import { parentPort, workerData } from "node:worker_threads";

const MAX_COLUMN_BIND_BYTES = 32 * 1024;

interface WorkerInitData {
  readonly dbFilePath: string;
}

export interface SqliteWorkerRequest {
  readonly requestId: string;
  readonly action:
    | "ping"
    | "close"
    | "open_turn_run"
    | "transition_turn_run"
    | "get_turn_run"
    | "reconcile_startup"
    | "record_command_intent"
    | "complete_command_receipt"
    | "seed_protected_baseline"
    | "advance_authorized_head"
    | "list_authorized_heads"
    | "save_verification_receipt"
    | "get_verification_receipt"
    | "prepare_txn_manifest"
    | "finalize_commit_revision"
    | "finalize_undo_disk_restored"
    | "mark_txn_conflict"
    | "get_latest_project_revision"
    | "list_project_revisions_after"
    | "get_project_revision"
    | "open_undo_saga"
    | "advance_undo_saga"
    | "record_cloud_outbox_intent"
    | "update_cloud_outbox"
    | "acquire_fencing_lease"
    | "verify_fencing_lease"
    | "release_fencing_lease"
    | "append_event"
    | "list_events_after"
    | "save_candidate_overlay"
    | "get_candidate_overlay";
  readonly payload?: Record<string, unknown>;
}

export interface SqliteWorkerResponse {
  readonly requestId: string;
  readonly ok: boolean;
  readonly result?: unknown;
  readonly error?: string;
}

/** 强制校验单列绑定长度不超过 32 KiB 红线 */
function assertBindSize(value: unknown, label: string): void {
  if (typeof value === "string" && Buffer.byteLength(value, "utf8") > MAX_COLUMN_BIND_BYTES) {
    throw new Error(`SQLite column bind size exceeded 32 KiB limit on "${label}"`);
  }
  if (value instanceof Uint8Array && value.byteLength > MAX_COLUMN_BIND_BYTES) {
    throw new Error(`SQLite binary bind size exceeded 32 KiB limit on "${label}"`);
  }
}

/** 将 node:sqlite 返回的无原型行对象归一化为标准普通对象，保证跨线程结构化克隆稳定 */
function toPlainRow<T = Record<string, unknown>>(row: unknown): T | null {
  if (!row || typeof row !== "object") return null;
  return { ...(row as Record<string, unknown>) } as T;
}

function toPlainRows<T = Record<string, unknown>>(rows: readonly unknown[]): T[] {
  return rows
    .map((r) => toPlainRow<T>(r))
    .filter((r): r is T => r !== null);
}

const init = workerData as WorkerInitData;
const db = new DatabaseSync(init.dbFilePath);

// 初始化 WAL 模式与全量 Harness 权威表结构
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS turn_runs (
    run_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    state TEXT NOT NULL,
    mode TEXT NOT NULL,
    base_commit_seq INTEGER NOT NULL,
    candidate_root TEXT NOT NULL,
    driver_kind TEXT NOT NULL,
    lease_epoch INTEGER NOT NULL DEFAULT 1,
    oob_captured INTEGER NOT NULL DEFAULT 0,
    error_detail TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS command_receipts (
    command_id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    status TEXT NOT NULL,
    input_digest TEXT NOT NULL,
    receipt_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS protected_authorized_heads (
    run_id TEXT NOT NULL,
    rel_path TEXT NOT NULL,
    generation INTEGER NOT NULL,
    image TEXT NOT NULL,
    baseline_image TEXT NOT NULL,
    last_command_id TEXT,
    PRIMARY KEY (run_id, rel_path)
  );

  CREATE TABLE IF NOT EXISTS verification_receipts (
    receipt_id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    candidate_tree_digest TEXT NOT NULL,
    protected_heads_digest TEXT NOT NULL,
    deps_tree_digest TEXT,
    main_base_revision INTEGER NOT NULL,
    manifest_cas_sha256 TEXT NOT NULL,
    receipt_json TEXT NOT NULL,
    verified_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS project_revisions (
    project_id TEXT NOT NULL,
    commit_seq INTEGER NOT NULL,
    parent_commit_seq INTEGER NOT NULL,
    source_kind TEXT NOT NULL,
    owner_conversation_id TEXT,
    run_id TEXT,
    tree_cas_sha256 TEXT NOT NULL,
    deps_tree_digest TEXT,
    main_sync_state TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (project_id, commit_seq)
  );

  CREATE TABLE IF NOT EXISTS txn_manifests (
    txn_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    target_commit_seq INTEGER NOT NULL,
    state TEXT NOT NULL,
    before_deps_digest TEXT,
    after_deps_digest TEXT,
    manifest_cas_sha256 TEXT NOT NULL,
    backup_dir TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS undo_sagas (
    saga_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    from_commit_seq INTEGER NOT NULL,
    to_commit_seq INTEGER NOT NULL,
    stage TEXT NOT NULL,
    txn_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS cloud_outbox (
    intent_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    run_id TEXT,
    idempotency_key TEXT NOT NULL UNIQUE,
    workflow TEXT NOT NULL,
    state TEXT NOT NULL,
    job_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS resource_leases (
    project_id TEXT NOT NULL,
    resource_key TEXT NOT NULL,
    holder_run_id TEXT NOT NULL,
    role TEXT NOT NULL,
    fencing_token INTEGER NOT NULL,
    expires_epoch_ms INTEGER NOT NULL,
    PRIMARY KEY (project_id, resource_key)
  );

  CREATE TABLE IF NOT EXISTS fencing_counters (
    project_id TEXT PRIMARY KEY,
    last_token INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS event_stream (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    version INTEGER NOT NULL,
    generation INTEGER NOT NULL,
    occurred_at TEXT NOT NULL,
    payload_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS candidate_overlays (
    run_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    tier TEXT NOT NULL,
    baseline_cas_sha256 TEXT NOT NULL,
    deferred_cas_sha256 TEXT NOT NULL,
    deleted_cas_sha256 TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

/**
 * 执行带掉电持久屏障的即时独占事务：
 * 严格在 BEGIN IMMEDIATE 开启前（事务外）将 synchronous 提升为 FULL，提交完成后恢复为 NORMAL。
 */
function runDurableImmediateTransaction<T>(fn: () => T): T {
  db.exec("PRAGMA synchronous = FULL;");
  try {
    db.exec("BEGIN IMMEDIATE;");
    try {
      const out = fn();
      db.exec("COMMIT;");
      return out;
    } catch (err) {
      try {
        db.exec("ROLLBACK;");
      } catch {
        // 忽略已自动回滚状态
      }
      throw err;
    }
  } finally {
    try {
      db.exec("PRAGMA synchronous = NORMAL;");
    } catch {
      // 关闭期忽略
    }
  }
}

let closed = false;

function handleRequest(req: SqliteWorkerRequest): unknown {
  const p = req.payload ?? {};

  switch (req.action) {
    case "ping":
      return { ready: true };

    case "close": {
      if (!closed) {
        closed = true;
        db.close();
      }
      return { closed: true };
    }

    case "open_turn_run": {
      const now = new Date().toISOString();
      return runDurableImmediateTransaction(() => {
        db.prepare(
          `INSERT INTO turn_runs (
            run_id, project_id, conversation_id, state, mode, base_commit_seq,
            candidate_root, driver_kind, lease_epoch, oob_captured, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)`,
        ).run(
          String(p.runId),
          String(p.projectId),
          String(p.conversationId),
          String(p.state ?? "accepted"),
          String(p.mode ?? "default"),
          Number(p.baseCommitSeq ?? 0),
          String(p.candidateRoot),
          String(p.driverKind ?? "pi"),
          now,
          now,
        );
        return toPlainRow(
          db.prepare("SELECT * FROM turn_runs WHERE run_id = ?").get(String(p.runId)),
        );
      });
    }

    case "transition_turn_run": {
      const now = new Date().toISOString();
      const bumpLease = Boolean(p.revokeLease);
      const oobCaptured = p.oobCaptured === true ? 1 : 0;
      const errText = p.errorDetail !== undefined ? String(p.errorDetail).slice(0, 8000) : null;
      assertBindSize(errText, "error_detail");
      return runDurableImmediateTransaction(() => {
        db.prepare(
          `UPDATE turn_runs
           SET state = ?,
               lease_epoch = lease_epoch + ?,
               oob_captured = CASE WHEN ? = 1 THEN 1 ELSE oob_captured END,
               error_detail = COALESCE(?, error_detail),
               updated_at = ?
           WHERE run_id = ?`,
        ).run(
          String(p.nextState),
          bumpLease ? 1 : 0,
          oobCaptured,
          errText,
          now,
          String(p.runId),
        );
        return toPlainRow(
          db.prepare("SELECT * FROM turn_runs WHERE run_id = ?").get(String(p.runId)),
        );
      });
    }

    case "get_turn_run": {
      return toPlainRow(
        db.prepare("SELECT * FROM turn_runs WHERE run_id = ?").get(String(p.runId)),
      );
    }

    case "reconcile_startup": {
      const now = new Date().toISOString();
      return runDurableImmediateTransaction(() => {
        // 1. 将崩溃时尚未落定的 started 命令标记为 outcome_unknown，严禁盲目重放副作用工具
        const danglingCmds = toPlainRows(
          db.prepare("SELECT * FROM command_receipts WHERE status = 'started'").all(),
        );
        db.prepare(
          "UPDATE command_receipts SET status = 'outcome_unknown', updated_at = ? WHERE status = 'started'",
        ).run(now);

        // 2. 将未进入终态的活跃运行统一转入 outcome_unknown 等待安全对账
        const openRuns = toPlainRows(
          db
            .prepare(
              `SELECT * FROM turn_runs
               WHERE state IN ('accepted', 'planning', 'staging', 'importing_or_building', 'verifying', 'committing')`,
            )
            .all(),
        );
        db.prepare(
          `UPDATE turn_runs
           SET state = 'outcome_unknown', lease_epoch = lease_epoch + 1, updated_at = ?
           WHERE state IN ('accepted', 'planning', 'staging', 'importing_or_building', 'verifying', 'committing')`,
        ).run(now);

        // 3. 将丢失 jobId 的 Cloud V2 待发送计费意图置为 outcome_unknown，禁止自动重发扣费请求
        db.prepare(
          "UPDATE cloud_outbox SET state = 'outcome_unknown', updated_at = ? WHERE state = 'pending_send' AND job_id IS NULL",
        ).run(now);

        // 4. 返回最近待对账的 txn_manifests（含未结案 prepared/swapping 与最近结案记录供主区对账）
        const pendingTxns = toPlainRows(
          db
            .prepare(
              "SELECT * FROM txn_manifests WHERE state IN ('prepared', 'swapping') ORDER BY created_at ASC",
            )
            .all(),
        );
        return {
          danglingCommandCount: danglingCmds.length,
          openRunsReconciled: openRuns.length,
          pendingTxns,
        };
      });
    }

    case "record_command_intent": {
      const commandId = String(p.commandId);
      const now = new Date().toISOString();
      return runDurableImmediateTransaction(() => {
        const existing = toPlainRow<{
          status: string;
          input_digest: string;
          receipt_json: string | null;
        }>(db.prepare("SELECT * FROM command_receipts WHERE command_id = ?").get(commandId));
        // EventSink commandId 幂等：校验 input_digest 完全一致后返回原回执；若参数变化则拒绝复用
        if (existing) {
          if (existing.input_digest !== String(p.inputDigest)) {
            throw new Error(
              `COMMAND_ID_REUSE_CONFLICT: commandId "${commandId}" reused with different inputDigest.`,
            );
          }
          return {
            alreadyExists: true,
            status: existing.status,
            receipt: existing.receipt_json ? JSON.parse(existing.receipt_json) : null,
          };
        }
        db.prepare(
          `INSERT INTO command_receipts (
            command_id, run_id, project_id, tool_name, status, input_digest, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'started', ?, ?, ?)`,
        ).run(
          commandId,
          String(p.runId),
          String(p.projectId),
          String(p.toolName),
          String(p.inputDigest),
          now,
          now,
        );
        return { alreadyExists: false, status: "started", receipt: null };
      });
    }

    case "complete_command_receipt": {
      const receiptJson = JSON.stringify(p.receipt ?? {});
      assertBindSize(receiptJson, "receipt_json");
      const now = new Date().toISOString();
      return runDurableImmediateTransaction(() => {
        db.prepare(
          `UPDATE command_receipts
           SET status = ?, receipt_json = ?, updated_at = ?
           WHERE command_id = ?`,
        ).run(String(p.status ?? "completed"), receiptJson, now, String(p.commandId));
        return { ok: true };
      });
    }

    case "seed_protected_baseline": {
      const runId = String(p.runId);
      const entries = (p.entries ?? []) as ReadonlyArray<{
        readonly relPath: string;
        readonly image: string;
      }>;
      return runDurableImmediateTransaction(() => {
        const stmt = db.prepare(
          `INSERT OR REPLACE INTO protected_authorized_heads (
            run_id, rel_path, generation, image, baseline_image, last_command_id
          ) VALUES (?, ?, 0, ?, ?, NULL)`,
        );
        for (const item of entries) {
          stmt.run(runId, item.relPath, item.image, item.image);
        }
        return { seeded: entries.length };
      });
    }

    case "advance_authorized_head": {
      const runId = String(p.runId);
      const commandId = String(p.commandId);
      const updates = (p.updates ?? []) as ReadonlyArray<{
        readonly relPath: string;
        readonly expectedGeneration: number;
        readonly expectedImage: string;
        readonly nextImage: string;
      }>;
      const receiptJson = JSON.stringify(p.receipt ?? {});
      assertBindSize(receiptJson, "authorized_receipt_json");

      return runDurableImmediateTransaction(() => {
        // 同 commandId 重试直接幂等返回已签发回执（强制核验 input_digest 一致性防串用）
        const existingCmd = toPlainRow<{
          status: string;
          input_digest: string;
          receipt_json: string | null;
        }>(db.prepare("SELECT * FROM command_receipts WHERE command_id = ?").get(commandId));
        if (existingCmd) {
          if (p.inputDigest && existingCmd.input_digest !== String(p.inputDigest)) {
            throw new Error(
              `COMMAND_ID_REUSE_CONFLICT: commandId "${commandId}" reused with mismatched inputDigest.`,
            );
          }
          if (existingCmd.status === "completed" && existingCmd.receipt_json) {
            return {
              idempotentHit: true,
              receipt: JSON.parse(existingCmd.receipt_json),
            };
          }
        }

        const getHeadStmt = db.prepare(
          "SELECT * FROM protected_authorized_heads WHERE run_id = ? AND rel_path = ?",
        );
        const upsertHeadStmt = db.prepare(
          `INSERT INTO protected_authorized_heads (
            run_id, rel_path, generation, image, baseline_image, last_command_id
          ) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(run_id, rel_path) DO UPDATE SET
            generation = excluded.generation,
            image = excluded.image,
            last_command_id = excluded.last_command_id`,
        );

        const advanced: Array<{ relPath: string; generation: number; image: string }> = [];
        for (const u of updates) {
          const cur = toPlainRow<{
            generation: number;
            image: string;
            baseline_image: string;
          }>(getHeadStmt.get(runId, u.relPath));

          const curGen = cur ? Number(cur.generation) : 0;
          const curImg = cur ? String(cur.image) : "absent";
          const baseImg = cur ? String(cur.baseline_image) : "absent";

          if (curGen !== u.expectedGeneration || curImg !== u.expectedImage) {
            throw new Error(
              `AuthorizedHead CAS mismatch on "${u.relPath}": expected (gen=${String(u.expectedGeneration)}, img=${u.expectedImage}), actual (gen=${String(curGen)}, img=${curImg})`,
            );
          }

          const nextGen = curGen + 1;
          upsertHeadStmt.run(runId, u.relPath, nextGen, u.nextImage, baseImg, commandId);
          advanced.push({ relPath: u.relPath, generation: nextGen, image: u.nextImage });
        }

        const now = new Date().toISOString();
        db.prepare(
          `INSERT INTO command_receipts (
            command_id, run_id, project_id, tool_name, status, input_digest, receipt_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'completed', ?, ?, ?, ?)
          ON CONFLICT(command_id) DO UPDATE SET
            status = 'completed',
            receipt_json = excluded.receipt_json,
            updated_at = excluded.updated_at`,
        ).run(
          commandId,
          runId,
          String(p.projectId),
          String(p.toolName ?? "godot_scene_txn"),
          String(p.inputDigest ?? ""),
          receiptJson,
          now,
          now,
        );

        return { idempotentHit: false, advanced };
      });
    }

    case "list_authorized_heads": {
      return toPlainRows(
        db
          .prepare(
            "SELECT rel_path, generation, image, baseline_image, last_command_id FROM protected_authorized_heads WHERE run_id = ? ORDER BY rel_path ASC",
          )
          .all(String(p.runId)),
      );
    }

    case "save_verification_receipt": {
      const receiptJson = String(p.receiptJson);
      assertBindSize(receiptJson, "verification_receipt_json");
      return runDurableImmediateTransaction(() => {
        db.prepare(
          `INSERT INTO verification_receipts (
            receipt_id, run_id, project_id, candidate_tree_digest, protected_heads_digest,
            deps_tree_digest, main_base_revision, manifest_cas_sha256, receipt_json, verified_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          String(p.receiptId),
          String(p.runId),
          String(p.projectId),
          String(p.candidateTreeDigest),
          String(p.protectedHeadsDigest),
          p.depsTreeDigest ? String(p.depsTreeDigest) : null,
          Number(p.mainBaseRevision),
          String(p.manifestCasSha256),
          receiptJson,
          String(p.verifiedAt),
        );
        return { saved: true };
      });
    }

    case "get_verification_receipt": {
      return toPlainRow(
        db
          .prepare("SELECT * FROM verification_receipts WHERE receipt_id = ?")
          .get(String(p.receiptId)),
      );
    }

    case "prepare_txn_manifest": {
      const now = new Date().toISOString();
      return runDurableImmediateTransaction(() => {
        db.prepare(
          `INSERT INTO txn_manifests (
            txn_id, project_id, kind, target_commit_seq, state,
            before_deps_digest, after_deps_digest, manifest_cas_sha256, backup_dir, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'prepared', ?, ?, ?, ?, ?, ?)`,
        ).run(
          String(p.txnId),
          String(p.projectId),
          String(p.kind),
          Number(p.targetCommitSeq),
          p.beforeDepsDigest ? String(p.beforeDepsDigest) : null,
          p.afterDepsDigest ? String(p.afterDepsDigest) : null,
          String(p.manifestCasSha256),
          String(p.backupDir),
          now,
          now,
        );
        return { txnId: String(p.txnId) };
      });
    }

    case "finalize_commit_revision": {
      const now = new Date().toISOString();
      return runDurableImmediateTransaction(() => {
        const projectId = String(p.projectId);
        const expectedParentSeq = Number(p.expectedParentSeq);
        const latest = toPlainRow<{ commit_seq: number }>(
          db
            .prepare(
              "SELECT commit_seq FROM project_revisions WHERE project_id = ? ORDER BY commit_seq DESC LIMIT 1",
            )
            .get(projectId),
        );
        const currentSeq = latest ? Number(latest.commit_seq) : 0;
        if (currentSeq !== expectedParentSeq) {
          throw new Error(
            `ProjectRevision conflict: expected parent seq ${String(expectedParentSeq)}, actual ${String(currentSeq)}`,
          );
        }
        const nextSeq = currentSeq + 1;

        db.prepare(
          `INSERT INTO project_revisions (
            project_id, commit_seq, parent_commit_seq, source_kind, owner_conversation_id,
            run_id, tree_cas_sha256, deps_tree_digest, main_sync_state, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          projectId,
          nextSeq,
          currentSeq,
          String(p.sourceKind),
          p.ownerConversationId ? String(p.ownerConversationId) : null,
          p.runId ? String(p.runId) : null,
          String(p.treeCasSha256),
          p.depsTreeDigest ? String(p.depsTreeDigest) : null,
          String(p.mainSyncState),
          now,
        );

        if (p.txnId) {
          db.prepare(
            "UPDATE txn_manifests SET state = 'committed', target_commit_seq = ?, updated_at = ? WHERE txn_id = ?",
          ).run(nextSeq, now, String(p.txnId));
        }

        if (p.runId) {
          db.prepare(
            "UPDATE turn_runs SET state = 'committed', updated_at = ? WHERE run_id = ?",
          ).run(now, String(p.runId));
        }

        return {
          projectCommitSeq: nextSeq,
          parentProjectRevision: currentSeq,
          createdAt: now,
        };
      });
    }

    case "finalize_undo_disk_restored": {
      const now = new Date().toISOString();
      return runDurableImmediateTransaction(() => {
        const projectId = String(p.projectId);
        const latest = toPlainRow<{ commit_seq: number }>(
          db
            .prepare(
              "SELECT commit_seq FROM project_revisions WHERE project_id = ? ORDER BY commit_seq DESC LIMIT 1",
            )
            .get(projectId),
        );
        const currentSeq = latest ? Number(latest.commit_seq) : 0;
        const nextSeq = currentSeq + 1;

        db.prepare(
          `INSERT INTO project_revisions (
            project_id, commit_seq, parent_commit_seq, source_kind, owner_conversation_id,
            run_id, tree_cas_sha256, deps_tree_digest, main_sync_state, created_at
          ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
        ).run(
          projectId,
          nextSeq,
          currentSeq,
          String(p.sourceKind ?? "ai_turn"),
          p.ownerConversationId ? String(p.ownerConversationId) : null,
          String(p.treeCasSha256),
          p.depsTreeDigest ? String(p.depsTreeDigest) : null,
          String(p.mainSyncState),
          now,
        );

        db.prepare(
          "UPDATE txn_manifests SET state = 'disk_restored', target_commit_seq = ?, updated_at = ? WHERE txn_id = ?",
        ).run(nextSeq, now, String(p.txnId));

        db.prepare(
          "UPDATE undo_sagas SET stage = 'disk_restored', updated_at = ? WHERE saga_id = ?",
        ).run(now, String(p.sagaId));

        return { projectCommitSeq: nextSeq };
      });
    }

    case "mark_txn_conflict": {
      const now = new Date().toISOString();
      return runDurableImmediateTransaction(() => {
        db.prepare("UPDATE txn_manifests SET state = 'conflict', updated_at = ? WHERE txn_id = ?").run(
          now,
          String(p.txnId),
        );
        if (p.runId) {
          db.prepare(
            "UPDATE turn_runs SET state = 'conflict', error_detail = ?, updated_at = ? WHERE run_id = ?",
          ).run(String(p.reason ?? "Workspace conflict").slice(0, 4000), now, String(p.runId));
        }
        return { conflictMarked: true };
      });
    }

    case "get_latest_project_revision": {
      return toPlainRow(
        db
          .prepare(
            "SELECT * FROM project_revisions WHERE project_id = ? ORDER BY commit_seq DESC LIMIT 1",
          )
          .get(String(p.projectId)),
      );
    }

    case "get_project_revision": {
      return toPlainRow(
        db
          .prepare("SELECT * FROM project_revisions WHERE project_id = ? AND commit_seq = ?")
          .get(String(p.projectId), Number(p.commitSeq)),
      );
    }

    case "list_project_revisions_after": {
      return toPlainRows(
        db
          .prepare(
            "SELECT * FROM project_revisions WHERE project_id = ? AND commit_seq > ? ORDER BY commit_seq ASC",
          )
          .all(String(p.projectId), Number(p.afterCommitSeq)),
      );
    }

    case "open_undo_saga": {
      const now = new Date().toISOString();
      return runDurableImmediateTransaction(() => {
        db.prepare(
          `INSERT INTO undo_sagas (
            saga_id, project_id, conversation_id, from_commit_seq, to_commit_seq, stage, txn_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'clients_suspended', ?, ?, ?)`,
        ).run(
          String(p.sagaId),
          String(p.projectId),
          String(p.conversationId),
          Number(p.fromCommitSeq),
          Number(p.toCommitSeq),
          String(p.txnId),
          now,
          now,
        );
        return { sagaId: String(p.sagaId) };
      });
    }

    case "advance_undo_saga": {
      const now = new Date().toISOString();
      return runDurableImmediateTransaction(() => {
        db.prepare("UPDATE undo_sagas SET stage = ?, updated_at = ? WHERE saga_id = ?").run(
          String(p.stage),
          now,
          String(p.sagaId),
        );
        return toPlainRow(
          db.prepare("SELECT * FROM undo_sagas WHERE saga_id = ?").get(String(p.sagaId)),
        );
      });
    }

    case "record_cloud_outbox_intent": {
      const now = new Date().toISOString();
      return runDurableImmediateTransaction(() => {
        const existing = toPlainRow(
          db
            .prepare("SELECT * FROM cloud_outbox WHERE idempotency_key = ?")
            .get(String(p.idempotencyKey)),
        );
        if (existing) return existing;
        db.prepare(
          `INSERT INTO cloud_outbox (
            intent_id, project_id, run_id, idempotency_key, workflow, state, job_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'pending_send', NULL, ?, ?)`,
        ).run(
          String(p.intentId),
          String(p.projectId),
          p.runId ? String(p.runId) : null,
          String(p.idempotencyKey),
          String(p.workflow),
          now,
          now,
        );
        return toPlainRow(
          db.prepare("SELECT * FROM cloud_outbox WHERE intent_id = ?").get(String(p.intentId)),
        );
      });
    }

    case "update_cloud_outbox": {
      const now = new Date().toISOString();
      return runDurableImmediateTransaction(() => {
        db.prepare(
          "UPDATE cloud_outbox SET state = ?, job_id = COALESCE(?, job_id), updated_at = ? WHERE intent_id = ?",
        ).run(
          String(p.state),
          p.jobId ? String(p.jobId) : null,
          now,
          String(p.intentId),
        );
        return { updated: true };
      });
    }

    case "acquire_fencing_lease": {
      const projectId = String(p.projectId);
      const resourceKey = String(p.resourceKey);
      const holderRunId = String(p.holderRunId);
      const role = String(p.role);
      const ttlMs = Math.max(1000, Number(p.ttlMs ?? 60_000));
      const nowMs = Date.now();

      return runDurableImmediateTransaction(() => {
        const existing = toPlainRow<{
          holder_run_id: string;
          fencing_token: number;
          expires_epoch_ms: number;
        }>(
          db
            .prepare(
              "SELECT * FROM resource_leases WHERE project_id = ? AND resource_key = ?",
            )
            .get(projectId, resourceKey),
        );

        if (
          existing &&
          existing.holder_run_id !== holderRunId &&
          Number(existing.expires_epoch_ms) > nowMs
        ) {
          return {
            acquired: false,
            conflictHolderRunId: existing.holder_run_id,
            currentFencingToken: Number(existing.fencing_token),
          };
        }

        const counterRow = toPlainRow<{ last_token: number }>(
          db.prepare("SELECT last_token FROM fencing_counters WHERE project_id = ?").get(projectId),
        );
        const nextToken = (counterRow ? Number(counterRow.last_token) : 0) + 1;
        db.prepare(
          `INSERT INTO fencing_counters (project_id, last_token) VALUES (?, ?)
           ON CONFLICT(project_id) DO UPDATE SET last_token = excluded.last_token`,
        ).run(projectId, nextToken);

        const expiresEpochMs = nowMs + ttlMs;
        db.prepare(
          `INSERT INTO resource_leases (
            project_id, resource_key, holder_run_id, role, fencing_token, expires_epoch_ms
          ) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(project_id, resource_key) DO UPDATE SET
            holder_run_id = excluded.holder_run_id,
            role = excluded.role,
            fencing_token = excluded.fencing_token,
            expires_epoch_ms = excluded.expires_epoch_ms`,
        ).run(projectId, resourceKey, holderRunId, role, nextToken, expiresEpochMs);

        return {
          acquired: true,
          lease: {
            projectId,
            resourceKey,
            holderRunId,
            role,
            fencingToken: nextToken,
            expiresEpochMs,
          },
        };
      });
    }

    case "release_fencing_lease": {
      return runDurableImmediateTransaction(() => {
        const info = db
          .prepare(
            "DELETE FROM resource_leases WHERE project_id = ? AND resource_key = ? AND holder_run_id = ? AND fencing_token = ?",
          )
          .run(
            String(p.projectId),
            String(p.resourceKey),
            String(p.holderRunId),
            Number(p.fencingToken),
          );
        return { released: Number(info.changes) > 0 };
      });
    }

    case "verify_fencing_lease": {
      const projectId = String(p.projectId);
      const resourceKey = String(p.resourceKey);
      const holderRunId = String(p.holderRunId);
      const expectedToken = Number(p.fencingToken);
      const nowMs = Date.now();
      const row = toPlainRow<{
        holder_run_id: string;
        fencing_token: number;
        expires_epoch_ms: number;
      }>(
        db
          .prepare(
            "SELECT * FROM resource_leases WHERE project_id = ? AND resource_key = ?",
          )
          .get(projectId, resourceKey),
      );
      if (!row) {
        return { valid: false, reason: `Lease on "${resourceKey}" no longer exists.` };
      }
      if (Number(row.fencing_token) !== expectedToken || row.holder_run_id !== holderRunId) {
        return {
          valid: false,
          reason: `STALE_FENCING_TOKEN on "${resourceKey}": expected token=${String(expectedToken)} (${holderRunId}), active token=${String(row.fencing_token)} (${row.holder_run_id}).`,
          activeToken: Number(row.fencing_token),
        };
      }
      if (Number(row.expires_epoch_ms) <= nowMs) {
        return {
          valid: false,
          reason: `EXPIRED_FENCING_LEASE on "${resourceKey}" (token=${String(expectedToken)}).`,
        };
      }
      return { valid: true, activeToken: Number(row.fencing_token) };
    }

    case "append_event": {
      const payloadJson = JSON.stringify(p.payload ?? {});
      assertBindSize(payloadJson, "event_payload_json");
      const now = new Date().toISOString();
      const info = db
        .prepare(
          `INSERT INTO event_stream (
            project_id, event_type, version, generation, occurred_at, payload_json
          ) VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          String(p.projectId ?? "*"),
          String(p.eventType),
          Number(p.version ?? 1),
          Number(p.generation ?? 1),
          now,
          payloadJson,
        );
      return { seq: Number(info.lastInsertRowid), occurredAt: now };
    }

    case "list_events_after": {
      return toPlainRows(
        db
          .prepare(
            "SELECT * FROM event_stream WHERE seq > ? ORDER BY seq ASC LIMIT ?",
          )
          .all(Number(p.afterSeq ?? 0), Math.min(500, Math.max(1, Number(p.limit ?? 200)))),
      );
    }

    case "save_candidate_overlay": {
      const now = new Date().toISOString();
      return runDurableImmediateTransaction(() => {
        db.prepare(
          `INSERT INTO candidate_overlays (
            run_id, project_id, tier, baseline_cas_sha256, deferred_cas_sha256, deleted_cas_sha256, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(run_id) DO UPDATE SET
            tier = excluded.tier,
            baseline_cas_sha256 = excluded.baseline_cas_sha256,
            deferred_cas_sha256 = excluded.deferred_cas_sha256,
            deleted_cas_sha256 = excluded.deleted_cas_sha256,
            updated_at = excluded.updated_at`,
        ).run(
          String(p.runId),
          String(p.projectId),
          String(p.tier),
          String(p.baselineCasSha256),
          String(p.deferredCasSha256),
          String(p.deletedCasSha256),
          now,
        );
        return { ok: true };
      });
    }

    case "get_candidate_overlay": {
      return toPlainRow(
        db.prepare("SELECT * FROM candidate_overlays WHERE run_id = ?").get(String(p.runId)),
      );
    }
  }
}

parentPort?.on("message", (req: SqliteWorkerRequest) => {
  try {
    const result = handleRequest(req);
    parentPort?.postMessage({
      requestId: req.requestId,
      ok: true,
      result,
    } satisfies SqliteWorkerResponse);
  } catch (err) {
    parentPort?.postMessage({
      requestId: req.requestId,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    } satisfies SqliteWorkerResponse);
  }
});
