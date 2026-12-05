// 有界五工种游戏研发自治流水线编排器（RolePipelineOrchestrator）与单调 fencingToken 并发探索协调器
// 严格遵循架构规范 Phase 3：
// 1. 角色顺序与严密职责隔离：designer -> asset_smith -> scene_assembler -> gameplay_coder -> qa_playtester；
// 2. 路径与工具最小权限：designer 仅可写 design/** / data/** / .meowa/canvas/**；qa_playtester 零工作区写权限；越权改动在提交前直接拒绝；
// 3. 结构化交接包（GameRoleHandoffPacket）全程落库至 SQLite event_stream 与项目持久状态文件；
// 4. 硬性预算熔断器：限制全流程总 Token、单角色 Token、云端 V2 积分与最大返工轮次；
// 5. 阶段级精准局部回滚：支持基于单调 projectCommitSeq 回退至任意前置工种里程碑重跑，无需推倒重来；
// 6. 多候选并发探索锁：按 Scene / Resource / Table 粒度申请单调递增 fencingToken，合回前复验租约有效性，彻底阻断过期慢写者覆盖！

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { isProjectTrustedToRun, type ProjectState } from "../../shared/contracts.js";
import type {
  GamePipelineRoleId,
  GameRoleHandoffPacket,
  ResourceFencingLease,
} from "../../shared/harness-contracts.js";
import { toPosixRelativePath } from "../../shared/project-layout.js";
import type { SqliteHarnessLedger } from "../infra/sqlite-ledger.js";
import type { CandidateMaterializationTier } from "./candidate-workspace.js";
import type { GameTurnOrchestrator } from "./game-turn-orchestrator.js";

export const PIPELINE_ROLE_ORDER: readonly GamePipelineRoleId[] = [
  "designer",
  "asset_smith",
  "scene_assembler",
  "gameplay_coder",
  "qa_playtester",
] as const;

export interface RoleCapabilityPolicy {
  readonly role: GamePipelineRoleId;
  readonly defaultTier: CandidateMaterializationTier;
  readonly allowedWritePrefixes: readonly string[];
  readonly allowedExactFiles: readonly string[];
  readonly allowedTools: readonly string[];
}

export const ROLE_CAPABILITY_POLICIES: Readonly<Record<GamePipelineRoleId, RoleCapabilityPolicy>> = {
  designer: {
    role: "designer",
    defaultTier: "lazy_overlay",
    allowedWritePrefixes: ["design/", "data/", ".meowa/canvas/"],
    allowedExactFiles: [],
    allowedTools: [
      "read",
      "grep",
      "find",
      "ls",
      "meowa_workspace_info",
      "meowa_query_context_graph",
      "canvas_read_board",
      "canvas_upsert_elements",
      "canvas_read_document",
      "canvas_write_document",
      "canvas_read_table",
      "canvas_write_table",
    ],
  },
  asset_smith: {
    role: "asset_smith",
    defaultTier: "lazy_overlay",
    allowedWritePrefixes: ["assets/", ".meowa/sources/", ".meowa/canvas/", "data/"],
    allowedExactFiles: [],
    allowedTools: [
      "read",
      "grep",
      "find",
      "ls",
      "meowa_workspace_info",
      "meowa_query_context_graph",
      "meowa_generate_base_image",
      "meowa_process_v2_asset",
      "meowa_check_pixel_art",
      "meowa_fix_pixel_art",
      "meowa_synth_retro_sfx",
      "godot_import_scan",
      "canvas_read_board",
      "canvas_upsert_elements",
    ],
  },
  scene_assembler: {
    role: "scene_assembler",
    defaultTier: "lazy_overlay",
    allowedWritePrefixes: ["scenes/", "assets/", ".meowa/canvas/"],
    allowedExactFiles: [],
    allowedTools: [
      "read",
      "grep",
      "find",
      "ls",
      "meowa_workspace_info",
      "meowa_query_context_graph",
      "godot_inspect_scene",
      "godot_scene_txn",
      "godot_mutate_scene",
      "godot_import_scan",
      "run_game_script",
      "canvas_read_board",
      "canvas_upsert_elements",
    ],
  },
  gameplay_coder: {
    role: "gameplay_coder",
    defaultTier: "lazy_overlay",
    allowedWritePrefixes: [
      "scripts/",
      "src/",
      "scenes/",
      "data/",
      "public/",
      "sdk/",
      "addons/meowa_sdk/",
    ],
    allowedExactFiles: ["index.html", "tuning.json"],
    allowedTools: [
      "read",
      "grep",
      "find",
      "ls",
      "write",
      "edit",
      "meowa_workspace_info",
      "meowa_query_context_graph",
      "godot_inspect_scene",
      "godot_scene_txn",
      "run_game_script",
      "game_sdk_setup",
    ],
  },
  qa_playtester: {
    role: "qa_playtester",
    defaultTier: "doc_fastpath",
    // QA 试玩员严格零工作区写权限：只允许运行确定性验证并输出验收结论与缺陷归因
    allowedWritePrefixes: [],
    allowedExactFiles: [],
    allowedTools: [
      "read",
      "grep",
      "find",
      "ls",
      "meowa_workspace_info",
      "meowa_query_context_graph",
      "godot_inspect_scene",
      "godot_run_headless_check",
      "godot_assert_playtest",
      "godot_get_diagnostics",
      "game_use",
      "web_preview_diagnostics",
      "meowa_check_pixel_art",
      "recall_image",
      "meowa_read_spilled_output",
    ],
  },
};

/** 校验某工种是否被允许修改指定工程相对路径 */
export function isPathAllowedForRole(role: GamePipelineRoleId, relativePath: string): boolean {
  const clean = toPosixRelativePath(relativePath).replace(/^\/+/u, "");
  const policy = ROLE_CAPABILITY_POLICIES[role];
  if (policy.allowedExactFiles.includes(clean)) {
    return true;
  }
  return policy.allowedWritePrefixes.some((prefix) => clean.startsWith(prefix));
}

/** 校验某工种是否被允许调用指定工具 */
export function isToolAllowedForRole(role: GamePipelineRoleId, toolName: string): boolean {
  return ROLE_CAPABILITY_POLICIES[role].allowedTools.includes(toolName);
}

export interface PipelineBudgetSpec {
  readonly maxTotalTokens: number;
  readonly maxTokensPerRole: number;
  readonly maxCloudCredits: number;
  readonly maxRepairRoundsPerRole: number;
}

export const DEFAULT_PIPELINE_BUDGET: PipelineBudgetSpec = {
  maxTotalTokens: 400_000,
  maxTokensPerRole: 120_000,
  maxCloudCredits: 50,
  maxRepairRoundsPerRole: 2,
};

export interface PipelineStageExecutionContext {
  readonly pipelineRunId: string;
  readonly role: GamePipelineRoleId;
  readonly project: ProjectState;
  readonly candidateRoot: string;
  readonly runId: string;
  readonly incomingHandoffs: readonly GameRoleHandoffPacket[];
  readonly policy: RoleCapabilityPolicy;
  assertToolAllowed(toolName: string): void;
}

export interface PipelineStageWorkOutput {
  readonly summary: string;
  readonly acceptanceCriteria: readonly string[];
  readonly tokensUsed?: number;
  readonly cloudCreditsUsed?: number;
  readonly qaPassed?: boolean;
  readonly failureReason?: string;
}

export type RoleStageWorker = (
  ctx: PipelineStageExecutionContext,
) => Promise<PipelineStageWorkOutput>;

export interface PipelineStageRecord {
  readonly role: GamePipelineRoleId;
  readonly status: "completed" | "failed" | "rolled_back" | "circuit_broken";
  readonly attempts: number;
  readonly startCommitSeq: number;
  readonly committedSeq: number;
  readonly tokensSpent: number;
  readonly cloudCreditsSpent: number;
  readonly touchedPaths: readonly string[];
  readonly handoffPacket?: GameRoleHandoffPacket;
  readonly error?: string;
}

export interface PipelineRunRecord {
  readonly pipelineRunId: string;
  readonly projectId: string;
  readonly conversationId: string;
  readonly goal: string;
  readonly status: "running" | "completed" | "failed" | "circuit_broken" | "rolled_back";
  readonly initialBaseCommitSeq: number;
  readonly latestCommitSeq: number;
  readonly totalTokensSpent: number;
  readonly totalCloudCreditsSpent: number;
  readonly budget: PipelineBudgetSpec;
  readonly breakerReason?:
    | "TOKEN_BUDGET_EXCEEDED"
    | "ROLE_TOKEN_BUDGET_EXCEEDED"
    | "CLOUD_CREDIT_BUDGET_EXCEEDED"
    | "MAX_REPAIR_ROUNDS_EXCEEDED";
  readonly stages: readonly PipelineStageRecord[];
  readonly handoffPackets: readonly GameRoleHandoffPacket[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export class RolePipelineOrchestrator {
  constructor(
    private readonly deps: {
      readonly ledger: SqliteHarnessLedger;
      readonly turnOrchestrator: GameTurnOrchestrator;
    },
  ) {}

  #pipelineFilePath(project: ProjectState, pipelineRunId: string): string {
    const safeId = pipelineRunId.replace(/[^a-zA-Z0-9_-]/gu, "");
    return path.join(project.storagePath, "pipelines", `${safeId}.json`);
  }

  async #savePipelineRecord(project: ProjectState, record: PipelineRunRecord): Promise<void> {
    const target = this.#pipelineFilePath(project, record.pipelineRunId);
    await mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp`;
    await writeFile(tmp, `${JSON.stringify(record, null, 2)}\n`, "utf8");
    await rename(tmp, target);
  }

  async getPipelineRun(
    project: ProjectState,
    pipelineRunId: string,
  ): Promise<PipelineRunRecord | null> {
    const target = this.#pipelineFilePath(project, pipelineRunId);
    if (!existsSync(target)) return null;
    return JSON.parse(await readFile(target, "utf8")) as PipelineRunRecord;
  }

  /**
   * 运行有界五工种流水线（支持从初始状态启动，或在局部回滚后从指定 startFromRole 续跑）
   */
  async executePipeline(params: {
    readonly project: ProjectState;
    readonly conversationId: string;
    readonly goal: string;
    readonly rolesToRun?: readonly GamePipelineRoleId[];
    readonly budget?: Partial<PipelineBudgetSpec>;
    readonly existingPipelineRunId?: string;
    readonly workers: Partial<Record<GamePipelineRoleId, RoleStageWorker>>;
  }): Promise<PipelineRunRecord> {
    if (!isProjectTrustedToRun(params.project)) {
      throw new Error("Untrusted project cannot execute multi-role pipeline.");
    }

    const budget: PipelineBudgetSpec = {
      ...DEFAULT_PIPELINE_BUDGET,
      ...(params.budget ?? {}),
    };

    const existing = params.existingPipelineRunId
      ? await this.getPipelineRun(params.project, params.existingPipelineRunId)
      : null;

    const latestRev = await this.deps.ledger.getLatestProjectRevision(params.project.id);
    const initialBaseSeq = existing?.initialBaseCommitSeq ?? (latestRev?.commit_seq ?? 0);
    const pipelineRunId = existing?.pipelineRunId ?? `pipe_${randomUUID().slice(0, 12)}`;
    const roles = params.rolesToRun ?? PIPELINE_ROLE_ORDER;

    let totalTokensSpent = existing
      ? existing.stages
          .filter((s) => s.status === "completed")
          .reduce((acc, s) => acc + s.tokensSpent, 0)
      : 0;
    let totalCloudCreditsSpent = existing
      ? existing.stages
          .filter((s) => s.status === "completed")
          .reduce((acc, s) => acc + s.cloudCreditsSpent, 0)
      : 0;

    const stages: PipelineStageRecord[] = existing
      ? existing.stages.filter((s) => s.status === "completed")
      : [];
    const handoffPackets: GameRoleHandoffPacket[] = existing
      ? existing.handoffPackets.filter((h) =>
          stages.some((s) => s.role === h.fromRole && s.status === "completed"),
        )
      : [];

    let currentCommitSeq =
      (await this.deps.ledger.getLatestProjectRevision(params.project.id))?.commit_seq ??
      initialBaseSeq;
    let finalStatus: PipelineRunRecord["status"] = "running";
    let breakerReason: PipelineRunRecord["breakerReason"] | undefined;
    const createdAt = existing?.createdAt ?? new Date().toISOString();

    for (let rIdx = 0; rIdx < roles.length; rIdx += 1) {
      const role = roles[rIdx]!;
      if (stages.some((s) => s.role === role && s.status === "completed")) {
        continue;
      }

      const nextRole: GamePipelineRoleId =
        roles[rIdx + 1] ?? PIPELINE_ROLE_ORDER[Math.min(PIPELINE_ROLE_ORDER.indexOf(role) + 1, 4)]!;
      const policy = ROLE_CAPABILITY_POLICIES[role];
      const worker = params.workers[role];
      if (!worker) {
        throw new Error(`No stage worker provided for pipeline role "${role}".`);
      }

      const stageStartSeq = currentCommitSeq;
      let roleTokens = 0;
      let roleCredits = 0;
      let attempts = 0;
      let stageCompleted = false;
      let lastStageErr = "";

      while (attempts <= budget.maxRepairRoundsPerRole) {
        attempts += 1;

        if (totalTokensSpent > budget.maxTotalTokens) {
          finalStatus = "circuit_broken";
          breakerReason = "TOKEN_BUDGET_EXCEEDED";
          break;
        }

        const turn = await this.deps.turnOrchestrator.beginCandidateTurn({
          project: params.project,
          conversationId: params.conversationId,
          tier: policy.defaultTier,
        });

        try {
          const out = await worker({
            pipelineRunId,
            role,
            project: params.project,
            candidateRoot: turn.candidate.candidateRoot,
            runId: turn.runId,
            incomingHandoffs: [...handoffPackets],
            policy,
            assertToolAllowed: (toolName: string) => {
              if (!isToolAllowedForRole(role, toolName)) {
                throw new Error(
                  `ROLE_TOOL_BOUNDARY_VIOLATION: Role "${role}" is not permitted to invoke tool "${toolName}".`,
                );
              }
            },
          });

          const stepTokens = Math.max(0, out.tokensUsed ?? 0);
          const stepCredits = Math.max(0, out.cloudCreditsUsed ?? 0);
          roleTokens += stepTokens;
          roleCredits += stepCredits;
          totalTokensSpent += stepTokens;
          totalCloudCreditsSpent += stepCredits;

          // 熔断预算核验（超限立即废弃当前候选回合，绝不越界烧钱或污染主区！）
          if (roleTokens > budget.maxTokensPerRole) {
            await this.deps.turnOrchestrator.discardCandidateTurn(
              turn.runId,
              "cancelled",
              "Role token budget exceeded.",
            );
            finalStatus = "circuit_broken";
            breakerReason = "ROLE_TOKEN_BUDGET_EXCEEDED";
            lastStageErr = `Role "${role}" exceeded maxTokensPerRole (${String(roleTokens)} > ${String(budget.maxTokensPerRole)}).`;
            break;
          }
          if (totalTokensSpent > budget.maxTotalTokens) {
            await this.deps.turnOrchestrator.discardCandidateTurn(
              turn.runId,
              "cancelled",
              "Total pipeline token budget exceeded.",
            );
            finalStatus = "circuit_broken";
            breakerReason = "TOKEN_BUDGET_EXCEEDED";
            lastStageErr = `Pipeline exceeded maxTotalTokens (${String(totalTokensSpent)} > ${String(budget.maxTotalTokens)}).`;
            break;
          }
          if (totalCloudCreditsSpent > budget.maxCloudCredits) {
            await this.deps.turnOrchestrator.discardCandidateTurn(
              turn.runId,
              "cancelled",
              "Cloud V2 credit budget exceeded.",
            );
            finalStatus = "circuit_broken";
            breakerReason = "CLOUD_CREDIT_BUDGET_EXCEEDED";
            lastStageErr = `Pipeline exceeded maxCloudCredits (${String(totalCloudCreditsSpent)} > ${String(budget.maxCloudCredits)}).`;
            break;
          }

          if (!out.summary.trim() || out.acceptanceCriteria.length === 0) {
            throw new Error(
              `INVALID_HANDOFF_PACKET: Role "${role}" must provide non-empty summary and acceptanceCriteria.`,
            );
          }

          if (role === "qa_playtester" && out.qaPassed === false) {
            await this.deps.turnOrchestrator.discardCandidateTurn(
              turn.runId,
              "failed",
              out.failureReason ?? "QA playtester rejected build.",
            );
            lastStageErr = out.failureReason ?? "QA playtester reported verification failure.";
            if (attempts > budget.maxRepairRoundsPerRole) {
              finalStatus = "circuit_broken";
              breakerReason = "MAX_REPAIR_ROUNDS_EXCEEDED";
              break;
            }
            continue;
          }

          // 在合回主工作区前先冻结计算写集，严格核验角色路径白名单！
          const inspection = await this.deps.turnOrchestrator.inspectCandidateDiff(turn.runId);
          if (!inspection.ok) {
            await this.deps.turnOrchestrator.discardCandidateTurn(
              turn.runId,
              "failed",
              inspection.reason,
            );
            throw new Error(inspection.reason ?? "Candidate freeze inspection failed.");
          }
          for (const changedPath of inspection.changedPaths) {
            if (!isPathAllowedForRole(role, changedPath)) {
              await this.deps.turnOrchestrator.discardCandidateTurn(
                turn.runId,
                "failed",
                `ROLE_PATH_BOUNDARY_VIOLATION on ${changedPath}`,
              );
              throw new Error(
                `ROLE_PATH_BOUNDARY_VIOLATION: Role "${role}" modified disallowed path "${changedPath}".`,
              );
            }
          }

          let committedSeq = currentCommitSeq;
          let receiptId: string | undefined;
          if (inspection.changedPaths.length === 0) {
            // 如 qa_playtester 零文件改动回合，直接干净关闭候选区
            await this.deps.turnOrchestrator.discardCandidateTurn(turn.runId, "committed");
          } else {
            const committed = await this.deps.turnOrchestrator.freezeVerifyAndCommitTurn({
              project: params.project,
              runId: turn.runId,
            });
            if (committed.status !== "committed") {
              lastStageErr = `Commit conflict (${committed.stage}): ${committed.reason}`;
              if (attempts > budget.maxRepairRoundsPerRole) {
                finalStatus = "circuit_broken";
                breakerReason = "MAX_REPAIR_ROUNDS_EXCEEDED";
                break;
              }
              continue;
            }
            committedSeq = committed.commitOutcome.projectCommitSeq;
            receiptId = committed.verificationReceipt.receiptId;
          }

          currentCommitSeq = committedSeq;
          const packet: GameRoleHandoffPacket = {
            packetId: `ho_${randomUUID().slice(0, 12)}`,
            pipelineRunId,
            fromRole: role,
            toRole: nextRole,
            baseCommitSeq: committedSeq,
            summary: out.summary.trim(),
            touchedPaths: inspection.changedPaths,
            acceptanceCriteria: [...out.acceptanceCriteria],
            ...(receiptId ? { verificationReceiptId: receiptId } : {}),
            tokenSpent: roleTokens,
            createdAt: new Date().toISOString(),
          };
          handoffPackets.push(packet);

          await this.deps.ledger.appendEvent({
            projectId: params.project.id,
            eventType: "pipeline.handoff",
            payload: packet,
          });

          stages.push({
            role,
            status: "completed",
            attempts,
            startCommitSeq: stageStartSeq,
            committedSeq,
            tokensSpent: roleTokens,
            cloudCreditsSpent: roleCredits,
            touchedPaths: inspection.changedPaths,
            handoffPacket: packet,
          });
          stageCompleted = true;
          break;
        } catch (err) {
          await this.deps.turnOrchestrator
            .discardCandidateTurn(turn.runId, "failed")
            .catch(() => undefined);
          lastStageErr = err instanceof Error ? err.message : String(err);
          // 权限边界越界属确定性契约违规，不盲目消耗重试轮次直接终止
          if (
            lastStageErr.includes("ROLE_PATH_BOUNDARY_VIOLATION") ||
            lastStageErr.includes("ROLE_TOOL_BOUNDARY_VIOLATION") ||
            lastStageErr.includes("INVALID_HANDOFF_PACKET")
          ) {
            finalStatus = "failed";
            break;
          }
          if (attempts > budget.maxRepairRoundsPerRole) {
            finalStatus = "circuit_broken";
            breakerReason = "MAX_REPAIR_ROUNDS_EXCEEDED";
            break;
          }
        }
      }

      if (!stageCompleted) {
        stages.push({
          role,
          status: finalStatus === "circuit_broken" ? "circuit_broken" : "failed",
          attempts,
          startCommitSeq: stageStartSeq,
          committedSeq: currentCommitSeq,
          tokensSpent: roleTokens,
          cloudCreditsSpent: roleCredits,
          touchedPaths: [],
          error: lastStageErr,
        });
        if (finalStatus === "running") {
          finalStatus = "failed";
        }
        break;
      }
    }

    if (finalStatus === "running") {
      finalStatus = "completed";
    }

    const record: PipelineRunRecord = {
      pipelineRunId,
      projectId: params.project.id,
      conversationId: params.conversationId,
      goal: params.goal,
      status: finalStatus,
      initialBaseCommitSeq: initialBaseSeq,
      latestCommitSeq: currentCommitSeq,
      totalTokensSpent,
      totalCloudCreditsSpent,
      budget,
      ...(breakerReason ? { breakerReason } : {}),
      stages,
      handoffPackets,
      createdAt,
      updatedAt: new Date().toISOString(),
    };

    await this.#savePipelineRecord(params.project, record);
    await this.deps.ledger.appendEvent({
      projectId: params.project.id,
      eventType: `pipeline.${record.status}`,
      payload: {
        pipelineRunId: record.pipelineRunId,
        status: record.status,
        latestCommitSeq: record.latestCommitSeq,
        breakerReason: record.breakerReason ?? null,
      },
    });
    return record;
  }

  /**
   * 局部回滚至指定前置工种完成态（或回滚该工种及其全部后续工种的修订），无需推倒整条流水线！
   * `rollbackFromRole` 及其之后所有已产生提交的阶段将通过单调 projectCommitSeq 级联安全撤回。
   */
  async rollbackPipelineFromRole(params: {
    readonly project: ProjectState;
    readonly pipelineRunId: string;
    readonly rollbackFromRole: GamePipelineRoleId;
  }): Promise<PipelineRunRecord> {
    const existing = await this.getPipelineRun(params.project, params.pipelineRunId);
    if (!existing) {
      throw new Error(`Pipeline run "${params.pipelineRunId}" not found.`);
    }

    const roleIdx = PIPELINE_ROLE_ORDER.indexOf(params.rollbackFromRole);
    if (roleIdx < 0) {
      throw new Error(`Unknown pipeline role "${params.rollbackFromRole}".`);
    }

    const stagesToRollback = existing.stages.filter(
      (s) => s.status === "completed" && PIPELINE_ROLE_ORDER.indexOf(s.role) >= roleIdx,
    );

    const mutatingStages = stagesToRollback.filter((s) => s.committedSeq > s.startCommitSeq);
    if (mutatingStages.length > 0) {
      const earliestMutated = mutatingStages.reduce((min, s) =>
        s.committedSeq < min.committedSeq ? s : min,
      );
      const undoRes = await this.deps.turnOrchestrator.undoProjectRevision({
        project: params.project,
        conversationId: existing.conversationId,
        targetUndoCommitSeq: earliestMutated.committedSeq,
        cascadeAllSuccessors: true,
      });
      if (undoRes.status === "conflict") {
        throw new Error(`Pipeline partial rollback blocked: ${undoRes.reason}`);
      }
    }

    const latestRev = await this.deps.ledger.getLatestProjectRevision(params.project.id);
    const updatedStages = existing.stages.map((s) =>
      PIPELINE_ROLE_ORDER.indexOf(s.role) >= roleIdx && s.status === "completed"
        ? { ...s, status: "rolled_back" as const }
        : s,
    );
    const keptHandoffs = existing.handoffPackets.filter(
      (h) => PIPELINE_ROLE_ORDER.indexOf(h.fromRole) < roleIdx,
    );

    const updatedRecord: PipelineRunRecord = {
      ...existing,
      status: "rolled_back",
      latestCommitSeq: latestRev?.commit_seq ?? existing.initialBaseCommitSeq,
      stages: updatedStages,
      handoffPackets: keptHandoffs,
      updatedAt: new Date().toISOString(),
    };

    await this.#savePipelineRecord(params.project, updatedRecord);
    await this.deps.ledger.appendEvent({
      projectId: params.project.id,
      eventType: "pipeline.partial_rollback",
      payload: {
        pipelineRunId: existing.pipelineRunId,
        rollbackFromRole: params.rollbackFromRole,
        latestCommitSeq: updatedRecord.latestCommitSeq,
      },
    });
    return updatedRecord;
  }

  /**
   * 带单调递增 `fencingToken` 租约校检的细粒度资源受保护候选回合执行器：
   * 1. 按字典序锁定所需 `resourceKeys`（如 `scene:scenes/boss.tscn`, `table:data/weapons.table.json`）防止死锁；
   * 2. 在候选区完成工作后、进入主工作区合回**紧邻前**逐把复验 `verifyFencingLease`；
   * 3. 若租约在慢执行期间过期并被新写者抢占推进了 `fencingToken`，立即以 `STALE_FENCING_TOKEN` 拒绝合回！
   */
  async executeFencedCandidateTask(params: {
    readonly project: ProjectState;
    readonly conversationId: string;
    readonly role: GamePipelineRoleId;
    readonly resourceKeys: readonly string[];
    readonly leaseTtlMs?: number;
    readonly work: (ctx: {
      readonly runId: string;
      readonly candidateRoot: string;
      readonly leases: readonly ResourceFencingLease[];
    }) => Promise<void>;
  }): Promise<
    | {
        readonly status: "committed";
        readonly projectCommitSeq: number;
        readonly leases: readonly ResourceFencingLease[];
      }
    | {
        readonly status: "lease_conflict" | "stale_fencing_token" | "commit_conflict";
        readonly reason: string;
      }
  > {
    if (!isProjectTrustedToRun(params.project)) {
      throw new Error("Untrusted project cannot acquire fencing leases.");
    }

    const sortedKeys = [...new Set(params.resourceKeys)].sort();
    const turn = await this.deps.turnOrchestrator.beginCandidateTurn({
      project: params.project,
      conversationId: params.conversationId,
      tier: ROLE_CAPABILITY_POLICIES[params.role].defaultTier,
    });

    const acquiredLeases: ResourceFencingLease[] = [];
    try {
      for (const resourceKey of sortedKeys) {
        const acq = await this.deps.ledger.acquireFencingLease({
          projectId: params.project.id,
          resourceKey,
          holderRunId: turn.runId,
          role: params.role,
          ttlMs: params.leaseTtlMs ?? 60_000,
        });
        if (!acq.acquired) {
          await this.deps.turnOrchestrator.discardCandidateTurn(
            turn.runId,
            "conflict",
            `Resource "${resourceKey}" locked by ${acq.conflictHolderRunId}`,
          );
          return {
            status: "lease_conflict",
            reason: `RESOURCE_LEASE_CONTENTION on "${resourceKey}" (held by ${acq.conflictHolderRunId}, fencingToken=${String(acq.currentFencingToken)}).`,
          };
        }
        acquiredLeases.push(acq.lease);
      }

      await params.work({
        runId: turn.runId,
        candidateRoot: turn.candidate.candidateRoot,
        leases: acquiredLeases,
      });

      const diff = await this.deps.turnOrchestrator.inspectCandidateDiff(turn.runId);
      for (const p of diff.changedPaths) {
        if (!isPathAllowedForRole(params.role, p)) {
          await this.deps.turnOrchestrator.discardCandidateTurn(turn.runId, "failed");
          return {
            status: "commit_conflict",
            reason: `ROLE_PATH_BOUNDARY_VIOLATION: Role "${params.role}" modified "${p}".`,
          };
        }
      }

      // 合回紧邻前逐把核验单调递增 fencingToken，防止 GC/I-O 卡顿过期慢写者冲掉新写者成果！
      for (const lease of acquiredLeases) {
        const check = await this.deps.ledger.verifyFencingLease({
          projectId: params.project.id,
          resourceKey: lease.resourceKey,
          holderRunId: turn.runId,
          fencingToken: lease.fencingToken,
        });
        if (!check.valid) {
          await this.deps.turnOrchestrator.discardCandidateTurn(
            turn.runId,
            "conflict",
            check.reason,
          );
          return {
            status: "stale_fencing_token",
            reason: check.reason ?? "Stale or expired fencing lease.",
          };
        }
      }

      const committed = await this.deps.turnOrchestrator.freezeVerifyAndCommitTurn({
        project: params.project,
        runId: turn.runId,
      });
      if (committed.status !== "committed") {
        return {
          status: "commit_conflict",
          reason: `${committed.stage}: ${committed.reason}`,
        };
      }

      return {
        status: "committed",
        projectCommitSeq: committed.commitOutcome.projectCommitSeq,
        leases: acquiredLeases,
      };
    } finally {
      for (const lease of acquiredLeases) {
        await this.deps.ledger
          .releaseFencingLease({
            projectId: params.project.id,
            resourceKey: lease.resourceKey,
            holderRunId: turn.runId,
            fencingToken: lease.fencingToken,
          })
          .catch(() => undefined);
      }
    }
  }
}
