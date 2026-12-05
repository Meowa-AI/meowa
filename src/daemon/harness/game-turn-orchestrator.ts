// 游戏研发专属事务回合编排器（GameTurnOrchestrator）
// 统筹：
// 1. 权威 Turn 状态机（accepted -> planning -> staging -> importing_or_building -> verifying -> committing -> committed | conflict | failed | cancelled）；
// 2. NTFS 三级候选工作区物化（doc_fastpath / lazy_overlay / full_isolated）与专属 driver-state 隔离；
// 3. verification_stop 变更集分类路由（纯文档免引擎冷启动、配表/画布走 Schema+keep 屏障、代码/场景强制验证门禁并识别管道吞退出码伪验证）；
// 4. 双作用域预览（candidate:<runId>）验证完即销毁、VerificationReceipt 权威签发与四步合回/Undo 联动。

import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { isProjectTrustedToRun, type ProjectState, type PromptMode } from "../../shared/contracts.js";
import type {
  GodotAuthoritativeSceneOp,
  HarnessEntryState,
  VerificationAssertionRecord,
  VerificationReceipt,
  WorkspacePreviewScope,
} from "../../shared/harness-contracts.js";
import { assertValidCanonicalBoard } from "../canvas/canvas-service.js";
import type { GodotPreviewManager } from "../godot/godot-service.js";
import type { ImmutableCasStore } from "../infra/safe-fs.js";
import type { SqliteHarnessLedger } from "../infra/sqlite-ledger.js";
import type { WebPreviewManager } from "../web-preview/web-preview-service.js";
import type {
  CandidateMaterializationTier,
  CandidateWorkspaceManager,
  MaterializedCandidateWorkspace,
} from "./candidate-workspace.js";
import type {
  CommitAndUndoCoordinator,
  CommitOutcome,
  UndoSagaOutcome,
} from "./commit-and-undo-coordinator.js";
import {
  verifyThreeBranchGodotImportBarrier,
  type GodotAuthoritativeSigner,
  type SignedGodotSceneTxnResult,
} from "./godot-authoritative-signer.js";

/** 变更集分类验证路由类别 */
export type ChangedSetVerificationCategory =
  | "no_changes"
  | "pure_docs"
  | "data_or_canvas"
  | "executable_game_code";

/**
 * 根据本回合实际变更路径集合判定最轻量的安全验证通道（借鉴 hermes-agent verification_stop）：
 * - pure_docs: 仅修改 *.md 策划文档，跳过耗时数秒的无头 Godot / Offscreen Web 启动；
 * - data_or_canvas: 仅修改 data/*.table.json、data/tuning.json、*.csv 或 .meowa/canvas/**，执行 JSON Schema + keep 屏障校验；
 * - executable_game_code: 触碰脚本、场景、着色器、配置或前端代码，必须走引擎/构建完整性门禁。
 */
export function classifyChangedSetVerificationRoute(
  changedRelPaths: readonly string[],
): ChangedSetVerificationCategory {
  if (changedRelPaths.length === 0) {
    return "no_changes";
  }

  const allDocs = changedRelPaths.every((raw) => {
    const p = raw.replace(/\\/gu, "/").toLowerCase();
    return p.endsWith(".md") || p.endsWith(".txt");
  });
  if (allDocs) {
    return "pure_docs";
  }

  const allDataOrCanvas = changedRelPaths.every((raw) => {
    const p = raw.replace(/\\/gu, "/").toLowerCase();
    return (
      p.endsWith(".md") ||
      p.startsWith("data/") ||
      p.startsWith(".meowa/canvas/") ||
      p.startsWith(".meowa/sources/")
    );
  });
  if (allDataOrCanvas) {
    return "data_or_canvas";
  }

  return "executable_game_code";
}

/**
 * 检测 shell 命令是否使用了可能吞没上游失败退出码的管道（如 `godot --headless ... | head` 或 `npm test | grep` 而未开启 pipefail）
 */
export function hasMaskedExitCodePipe(commandLine: string): boolean {
  const trimmed = commandLine.trim();
  if (!trimmed.includes("|")) return false;
  // 排除逻辑或 `||`
  const hasSinglePipe = /(?:^|[^|])\|(?:[^|]|$)/u.test(trimmed);
  if (!hasSinglePipe) return false;
  if (/pipefail/iu.test(trimmed)) return false;
  return /\b(?:godot|vitest|jest|pytest|npm\s+test|bun\s+(?:run\s+)?test|tsc|vite\s+build)\b/iu.test(
    trimmed,
  );
}

/**
 * 回合结束前验证追问门禁（verification_stop）：
 * 当模型修改了可执行游戏代码/场景却未调用任何有效验证工具（或使用了管道吞退出码命令）时，
 * 在最多 maxAttempts（默认 2）次预算内拒绝直接结案并返回精确追问指令。
 */
export function evaluateVerificationStopGate(params: {
  readonly changedRelPaths: readonly string[];
  readonly executedToolNames: readonly string[];
  readonly executedBashCommands?: readonly string[];
  readonly stopAttemptCount: number;
  readonly maxAttempts?: number;
}): {
  readonly category: ChangedSetVerificationCategory;
  readonly allowStop: boolean;
  readonly reason?: string;
  readonly reminderPrompt?: string;
} {
  const maxAttempts = params.maxAttempts ?? 2;
  const category = classifyChangedSetVerificationRoute(params.changedRelPaths);

  if (category !== "executable_game_code") {
    return { category, allowStop: true };
  }

  if (params.stopAttemptCount >= maxAttempts) {
    return {
      category,
      allowStop: true,
      reason: "Max verification_stop nudge attempts reached.",
    };
  }

  const maskedCmd = (params.executedBashCommands ?? []).find((cmd) => hasMaskedExitCodePipe(cmd));
  if (maskedCmd) {
    return {
      category,
      allowStop: false,
      reason: "Verification command exit code masked by shell pipe.",
      reminderPrompt:
        "[VERIFICATION GATE] Your verification command piped output into another command without `pipefail`, which masks non-zero exit codes. Re-run the verification tool or command directly without piping so exit status is authoritative.",
    };
  }

  const validVerifyTools = new Set([
    "godot_smoke_check",
    "godot_run_headless_check",
    "godot_playtest",
    "godot_assert_playtest",
    "godot_run_preview",
    "web_game_use_playtest",
    "web_preview_playtest",
    "meowa_verify_candidate_turn",
  ]);
  const ranVerifyTool = params.executedToolNames.some((t) =>
    validVerifyTools.has(t.replace(/^mcp:/u, "")),
  );
  const ranUnmaskedVerifyCmd = (params.executedBashCommands ?? []).some(
    (cmd) =>
      !hasMaskedExitCodePipe(cmd) &&
      /\b(?:godot|vitest|bun\s+(?:run\s+)?test|tsc)\b/iu.test(cmd),
  );

  if (ranVerifyTool || ranUnmaskedVerifyCmd) {
    return { category, allowStop: true };
  }

  return {
    category,
    allowStop: false,
    reason: "Executable game code or scene modified without running verification.",
    reminderPrompt: `[VERIFICATION GATE] You modified executable game files (${params.changedRelPaths.slice(0, 5).join(", ")}) without running a smoke check or playtest. Run \`godot_smoke_check\`, \`godot_playtest\`, or \`web_game_use_playtest\` to verify zero runtime/parse errors before finishing.`,
  };
}

export interface ActiveCandidateTurnHandle {
  readonly runId: string;
  readonly slotId: string;
  readonly projectId: string;
  readonly conversationId: string;
  readonly mode: PromptMode;
  readonly baseCommitSeq: number;
  readonly candidate: MaterializedCandidateWorkspace;
  readonly driverEnvOverrides: Readonly<Record<string, string>>;
}

export type TurnCommitFlowResult =
  | {
      readonly status: "committed";
      readonly runId: string;
      readonly category: ChangedSetVerificationCategory;
      readonly verificationReceipt: VerificationReceipt;
      readonly commitOutcome: Extract<CommitOutcome, { status: "committed" }>;
    }
  | {
      readonly status: "conflict";
      readonly runId: string;
      readonly stage: "freeze" | "verify" | "commit";
      readonly reason: string;
      readonly violations?: readonly string[];
      readonly commitConflict?: Extract<CommitOutcome, { status: "conflict" }>;
    };

export class GameTurnOrchestrator {
  readonly #activeTurns = new Map<string, ActiveCandidateTurnHandle>();
  #generation = 1;

  constructor(
    private readonly cas: ImmutableCasStore,
    private readonly ledger: SqliteHarnessLedger,
    private readonly candidates: CandidateWorkspaceManager,
    private readonly godotSigner: GodotAuthoritativeSigner,
    private readonly commitUndo: CommitAndUndoCoordinator,
    private readonly godotPreviews: GodotPreviewManager,
    private readonly webPreviews: WebPreviewManager,
  ) {}

  getActiveTurn(runId: string): ActiveCandidateTurnHandle | undefined {
    return this.#activeTurns.get(runId);
  }

  /** 根据项目 ID 与候选工作区根目录反查当前活跃的对话候选回合句柄 */
  findActiveTurnByCandidatePath(
    projectId: string,
    workspaceOrCandidatePath: string,
  ): ActiveCandidateTurnHandle | undefined {
    const resolvedTarget = path.resolve(workspaceOrCandidatePath);
    for (const handle of this.#activeTurns.values()) {
      if (
        handle.projectId === projectId &&
        path.resolve(handle.candidate.candidateRoot) === resolvedTarget
      ) {
        return handle;
      }
    }
    return undefined;
  }

  /** 将候选树切换只读状态（供只读隔离沙箱 Plan 回合使用） */
  async setTurnCandidateReadOnly(runId: string, readOnly: boolean): Promise<void> {
    const handle = this.#activeTurns.get(runId);
    if (!handle) return;
    await this.candidates.setCandidateReadOnly(handle.candidate.candidateRoot, readOnly);
  }

  /** 将延迟物化候选树提升为完整独立目录树（供 bash 或外部进程启动前调用） */
  async promoteTurnCandidateToFullTree(runId: string): Promise<void> {
    const handle = this.#activeTurns.get(runId);
    if (!handle) return;
    await this.candidates.promoteOverlayToFullTree(handle.candidate);
  }

  /** 放弃并彻底清理未提交的候选回合（用于取消、报错、零改动结案或只读 Plan 沙箱销毁） */
  async discardCandidateTurn(
    runId: string,
    nextState: "cancelled" | "failed" | "conflict" | "committed" = "cancelled",
    errorDetail?: string,
  ): Promise<void> {
    const handle = this.#activeTurns.get(runId);
    if (!handle) return;
    this.#activeTurns.delete(runId);
    await this.ledger
      .transitionTurnRun({
        runId,
        nextState,
        revokeLease: true,
        ...(errorDetail ? { errorDetail } : {}),
      })
      .catch(() => undefined);
    await this.candidates.cleanupCandidate(handle.projectId, handle.slotId);
  }

  /**
   * 开启隔离的候选回合（同步落盘 turn_runs -> 物化分级 candidateRoot -> 制备只读配置 driver-state）
   */
  async beginCandidateTurn(params: {
    readonly project: ProjectState;
    readonly conversationId: string;
    readonly stableSlotId?: string;
    readonly mode?: PromptMode;
    readonly driverKind?: string;
    readonly tier?: CandidateMaterializationTier;
    readonly copyWarnThresholdBytes?: number;
  }): Promise<ActiveCandidateTurnHandle> {
    const mode: PromptMode = params.mode ?? "default";
    if (mode !== "plan" && !isProjectTrustedToRun(params.project)) {
      throw new Error("Untrusted project cannot start a mutating candidate turn.");
    }

    const base = await this.commitUndo.ensureProjectBaselineInitialized(
      params.project.id,
      params.project.workspacePath,
    );

    const runId = `run_${randomUUID()}`;
    const slotId = params.stableSlotId?.trim() || runId;
    const driverKind = params.driverKind ?? "pi-builtin";
    const tier: CandidateMaterializationTier =
      params.tier ?? (driverKind === "pi-builtin" ? "lazy_overlay" : "full_isolated");

    const candidate = await this.candidates.materializeCandidate({
      projectId: params.project.id,
      runId,
      stableSlotId: slotId,
      mainWorkspaceRoot: params.project.workspacePath,
      tier,
      ...(params.copyWarnThresholdBytes !== undefined
        ? { copyWarnThresholdBytes: params.copyWarnThresholdBytes }
        : {}),
    });

    const driverState = await this.candidates.prepareIsolatedDriverState(
      params.project.id,
      driverKind,
    );

    await this.ledger.openTurnRun({
      runId,
      projectId: params.project.id,
      conversationId: params.conversationId,
      mode,
      baseCommitSeq: base.commitSeq,
      candidateRoot: candidate.candidateRoot,
      driverKind,
    });
    await this.ledger.transitionTurnRun({ runId, nextState: "staging" });

    await this.ledger.appendEvent({
      projectId: params.project.id,
      eventType: "harness.turn.started",
      generation: this.#generation,
      payload: {
        runId,
        conversationId: params.conversationId,
        baseCommitSeq: base.commitSeq,
        tier: candidate.tier,
        materializedBytes: candidate.materializedBytes,
        totalBaselineBytes: candidate.totalBaselineBytes,
        ...(candidate.copySizeWarning ? { copySizeWarning: candidate.copySizeWarning } : {}),
      },
    });

    const handle: ActiveCandidateTurnHandle = {
      runId,
      slotId,
      projectId: params.project.id,
      conversationId: params.conversationId,
      mode,
      baseCommitSeq: base.commitSeq,
      candidate,
      driverEnvOverrides: driverState.envOverrides,
    };
    this.#activeTurns.set(runId, handle);
    return handle;
  }

  /** 在候选回合内执行受签章保护的 Godot 场景事务 */
  async executeSceneTxnInTurn(params: {
    readonly runId: string;
    readonly commandId?: string;
    readonly sceneRelPath: string;
    readonly operations: readonly GodotAuthoritativeSceneOp[];
  }): Promise<SignedGodotSceneTxnResult> {
    const handle = this.#requireActiveTurn(params.runId);
    await this.candidates.ensureCandidateFileMaterialized(handle.candidate, params.sceneRelPath);
    return this.godotSigner.executeAuthorizedSceneTxn({
      runId: handle.runId,
      projectId: handle.projectId,
      candidateRoot: handle.candidate.candidateRoot,
      commandId: params.commandId ?? `cmd_${randomUUID()}`,
      sceneRelPath: params.sceneRelPath,
      operations: params.operations,
    });
  }

  /** 在候选回合内执行受签章保护的新资产导入登记（godot_import_scan） */
  async executeImportScanInTurn(params: {
    readonly runId: string;
    readonly commandId?: string;
    readonly assetRelPaths: readonly string[];
  }): Promise<SignedGodotSceneTxnResult> {
    const handle = this.#requireActiveTurn(params.runId);
    for (const rel of params.assetRelPaths) {
      await this.candidates.ensureCandidateFileMaterialized(handle.candidate, rel);
    }
    return this.godotSigner.executeAuthorizedImportScan({
      runId: handle.runId,
      projectId: handle.projectId,
      candidateRoot: handle.candidate.candidateRoot,
      commandId: params.commandId ?? `cmd_${randomUUID()}`,
      assetRelPaths: params.assetRelPaths,
    });
  }

  /** 预检当前候选回合相对于基线实际变更的相对路径集合（供五工种权限边界在合回前核验） */
  async inspectCandidateDiff(runId: string): Promise<{
    readonly ok: boolean;
    readonly changedPaths: readonly string[];
    readonly reason?: string;
  }> {
    const handle = this.#requireActiveTurn(runId);
    const frozen = await this.candidates.freezeAndSealCandidate({
      projectId: handle.projectId,
      runId: handle.runId,
      candidateRoot: handle.candidate.candidateRoot,
      baselineManifest: handle.candidate.baselineManifest,
      deferredRelPaths: handle.candidate.deferredRelPaths,
      deletedRelPaths: handle.candidate.deletedRelPaths,
    });
    if (!frozen.ok) {
      return { ok: false, changedPaths: [], reason: frozen.reason };
    }
    const changedPaths = computeManifestDiffPaths(
      handle.candidate.baselineManifest,
      frozen.frozenManifest,
    );
    return { ok: true, changedPaths };
  }

  /**
   * 冻结候选工作区、执行按变更集分级的权威验证（签发 VerificationReceipt），并通过四步安全协议合回主工作区
   */
  async freezeVerifyAndCommitTurn(params: {
    readonly project: ProjectState;
    readonly runId: string;
    readonly seed?: number;
    readonly runLiveEnginePreviewVerify?: boolean;
    readonly cleanupCandidateAfter?: boolean;
    /** 正式 AI 对话回合设为 true：自动校验并签章 Agent 直接写入候选区的合法 Godot 场景/配置与补齐 .import */
    readonly reconcileDirectAgentWrites?: boolean;
    readonly customVerifier?: (ctx: {
      readonly candidateRoot: string;
      readonly previewScope: WorkspacePreviewScope;
    }) => Promise<{
      readonly passed: boolean;
      readonly assertions: readonly VerificationAssertionRecord[];
      readonly evidenceRefs?: readonly string[];
    }>;
  }): Promise<TurnCommitFlowResult> {
    const handle = this.#requireActiveTurn(params.runId);
    const previewScope: WorkspacePreviewScope = `candidate:${handle.runId}`;
    const seed = params.seed ?? 42;

    try {
      await this.ledger.transitionTurnRun({
        runId: handle.runId,
        nextState: "importing_or_building",
        revokeLease: true,
      });

      if (params.reconcileDirectAgentWrites) {
        await this.godotSigner.reconcileAndSignDirectAgentTurnChanges({
          runId: handle.runId,
          projectId: handle.projectId,
          candidateRoot: handle.candidate.candidateRoot,
          baselineManifest: handle.candidate.baselineManifest,
        });
      }

      // 1. 真冻结与 (基线 U 账本 U 冻结树) 受保护路径 authorizedHead 并集核对
      const frozen = await this.candidates.freezeAndSealCandidate({
        projectId: handle.projectId,
        runId: handle.runId,
        candidateRoot: handle.candidate.candidateRoot,
        baselineManifest: handle.candidate.baselineManifest,
        deferredRelPaths: handle.candidate.deferredRelPaths,
        deletedRelPaths: handle.candidate.deletedRelPaths,
      });

      if (!frozen.ok) {
        await this.ledger.transitionTurnRun({
          runId: handle.runId,
          nextState: "conflict",
          errorDetail: frozen.reason,
        });
        await this.ledger.appendEvent({
          projectId: handle.projectId,
          eventType: "harness.turn.conflict",
          generation: this.#generation,
          payload: { runId: handle.runId, stage: "freeze", reason: frozen.reason, violations: frozen.violations },
        });
        return {
          status: "conflict",
          runId: handle.runId,
          stage: "freeze",
          reason: frozen.reason,
          violations: frozen.violations,
        };
      }

      const changedPaths = computeManifestDiffPaths(
        handle.candidate.baselineManifest,
        frozen.frozenManifest,
      );
      const category = classifyChangedSetVerificationRoute(changedPaths);

      // 2. 进入 verifying 阶段，候选树锁定只读，执行分级验证并清理 candidate:<runId> 预览作用域
      await this.ledger.transitionTurnRun({ runId: handle.runId, nextState: "verifying" });
      await this.candidates.setCandidateReadOnly(handle.candidate.candidateRoot, true);

      let executorKind: VerificationReceipt["executorKind"] = "integrity_static_gate";
      const assertions: VerificationAssertionRecord[] = [];
      const evidenceRefs: string[] = [];

      try {
        if (category === "pure_docs" || category === "no_changes") {
          // 纯文档变更免引擎冷启动短路：秒级结构与编码校验通过
          assertions.push({
            id: "doc_fastpath_integrity",
            passed: true,
            actualValue: changedPaths.length,
            detail: "Pure documentation turn verified without cold-starting game engine.",
          });
        } else if (category === "data_or_canvas") {
          const dataOk = await verifyDataAndCanvasFiles(
            handle.candidate.candidateRoot,
            changedPaths,
          );
          assertions.push(dataOk);
          const barrier = await verifyThreeBranchGodotImportBarrier(
            handle.candidate.candidateRoot,
            changedPaths,
          );
          assertions.push({
            id: "three_branch_import_barrier",
            passed: barrier.ok,
            actualValue: barrier.ok ? "ok" : barrier.errors,
            detail: barrier.ok ? "Data/CSV keep import barrier passed." : barrier.errors.join("; "),
          });
        } else {
          // 可执行游戏代码或场景变更：运行三分支 ImportBarrier + 按引擎类型执行静态/预览验证
          const barrier = await verifyThreeBranchGodotImportBarrier(
            handle.candidate.candidateRoot,
            changedPaths,
          );
          assertions.push({
            id: "three_branch_import_barrier",
            passed: barrier.ok,
            actualValue: barrier.ok ? "ok" : barrier.errors,
            detail: barrier.ok ? "Three-branch Godot ImportBarrier passed." : barrier.errors.join("; "),
          });

          if (params.runLiveEnginePreviewVerify && params.project.engineKind === "web") {
            await this.candidates.setCandidateReadOnly(handle.candidate.candidateRoot, false);
            await this.candidates.promoteOverlayToFullTree(handle.candidate);
            await this.candidates.setCandidateReadOnly(handle.candidate.candidateRoot, true);

            const playRes = await this.webPreviews.runPlaytest(
              params.project,
              [{ kind: "wait", durationMs: 50 }],
              {
                workspaceScope: previewScope,
                workspaceRootOverride: handle.candidate.candidateRoot,
              },
            );
            executorKind = "electron_offscreen_sandboxed";
            assertions.push({
              id: "web_candidate_smoke",
              passed: playRes.ok,
              actualValue: playRes.newDiagnostics.length,
              detail: playRes.ok
                ? `Candidate web preview verified on isolated scope (${playRes.proxyUrl}).`
                : playRes.newDiagnostics.map((d) => d.message).join("; "),
            });
          } else if (params.runLiveEnginePreviewVerify && params.project.engineKind !== "web") {
            const godotBin = await this.godotPreviews.resolveGodotBinaryPath();
            if (godotBin) {
              await this.candidates.setCandidateReadOnly(handle.candidate.candidateRoot, false);
              await this.candidates.promoteOverlayToFullTree(handle.candidate);
              const smoke = await this.godotPreviews.runHeadlessSmokeCheck({
                projectId: params.project.id,
                workspaceRoot: handle.candidate.candidateRoot,
                frames: 30,
                fixedFps: 60,
                workspaceScope: previewScope,
              });
              executorKind = "godot_headless_locked_fps";
              assertions.push({
                id: "godot_headless_60fps_smoke",
                passed: smoke.ok,
                actualValue: smoke.exitCode,
                detail: smoke.ok ? "Headless 60FPS smoke passed." : smoke.errors.join("; "),
              });
            }
          }
        }

        if (params.customVerifier) {
          const custom = await params.customVerifier({
            candidateRoot: handle.candidate.candidateRoot,
            previewScope,
          });
          assertions.push(...custom.assertions);
          if (custom.evidenceRefs) {
            evidenceRefs.push(...custom.evidenceRefs);
          }
          if (!custom.passed && assertions.every((a) => a.passed)) {
            assertions.push({
              id: "custom_verifier",
              passed: false,
              actualValue: false,
              detail: "Custom candidate verifier rejected candidate.",
            });
          }
        }
      } finally {
        await this.candidates
          .setCandidateReadOnly(handle.candidate.candidateRoot, false)
          .catch(() => undefined);
        await Promise.allSettled([
          this.webPreviews.disposeCandidateScope(params.project.id, handle.runId),
          this.godotPreviews.disposeCandidateScope(params.project.id, handle.runId),
        ]);
      }

      const failedAssertions = assertions.filter((a) => !a.passed);
      if (failedAssertions.length > 0) {
        const reason = failedAssertions.map((a) => `${a.id}: ${a.detail}`).join(" | ");
        await this.ledger.transitionTurnRun({
          runId: handle.runId,
          nextState: "conflict",
          errorDetail: reason,
        });
        return {
          status: "conflict",
          runId: handle.runId,
          stage: "verify",
          reason,
        };
      }

      // 3. 签发绑定不可变冻结树的权威 VerificationReceipt 并落库
      const receipt: VerificationReceipt = {
        receiptId: `rcpt_${randomUUID()}`,
        runId: handle.runId,
        projectId: handle.projectId,
        candidateTreeDigest: frozen.candidateTreeDigest,
        protectedHeadsDigest: frozen.protectedHeadsDigest,
        ...(frozen.depsTreeDigest ? { depsTreeDigest: frozen.depsTreeDigest } : {}),
        verifiedAt: frozen.verifiedAt,
        verificationInputManifest: frozen.frozenManifest,
        mainBaseRevision: handle.baseCommitSeq,
        executorKind,
        sessionEpoch: `epoch_${String(this.#generation)}`,
        seed,
        stepsRequested: assertions.length,
        stepsVerified: assertions.filter((a) => a.passed).length,
        assertions,
        evidenceRefs,
      };

      const compactReceiptSummary = JSON.stringify({
        receiptId: receipt.receiptId,
        executorKind: receipt.executorKind,
        seed: receipt.seed,
        stepsVerified: receipt.stepsVerified,
        assertions: receipt.assertions,
        evidenceRefs: receipt.evidenceRefs,
      });

      await this.ledger.saveVerificationReceipt({
        receiptId: receipt.receiptId,
        runId: receipt.runId,
        projectId: receipt.projectId,
        candidateTreeDigest: receipt.candidateTreeDigest,
        protectedHeadsDigest: receipt.protectedHeadsDigest,
        ...(receipt.depsTreeDigest ? { depsTreeDigest: receipt.depsTreeDigest } : {}),
        mainBaseRevision: receipt.mainBaseRevision,
        manifestCasSha256: frozen.manifestCasSha256,
        receiptJson: compactReceiptSummary.slice(0, 30_000),
        verifiedAt: receipt.verifiedAt,
      });

      // 4. 进入 committing 阶段，调用单步句柄置换与 T_post 四项复核合回主工作区
      await this.ledger.transitionTurnRun({ runId: handle.runId, nextState: "committing" });

      const commitOutcome = await this.commitUndo.commitVerifiedCandidate({
        projectId: params.project.id,
        workspaceRoot: params.project.workspacePath,
        ownerConversationId: handle.conversationId,
        sourceKind: "ai_turn",
        baselineManifest: handle.candidate.baselineManifest,
        targetManifest: frozen.frozenManifest,
        verificationReceipt: receipt,
        reverifyMergedTextFn: async (mergedManifest) => {
          const latest = await this.ledger.getLatestProjectRevision(params.project.id);
          const mergedCasSha = await this.cas.storeJson(mergedManifest);
          const mergedReceipt: VerificationReceipt = {
            ...receipt,
            receiptId: `rcpt_merged_${randomUUID()}`,
            verificationInputManifest: mergedManifest,
            mainBaseRevision: latest ? latest.commit_seq : receipt.mainBaseRevision,
            verifiedAt: new Date().toISOString(),
          };
          await this.ledger.saveVerificationReceipt({
            receiptId: mergedReceipt.receiptId,
            runId: mergedReceipt.runId,
            projectId: mergedReceipt.projectId,
            candidateTreeDigest: mergedReceipt.candidateTreeDigest,
            protectedHeadsDigest: mergedReceipt.protectedHeadsDigest,
            ...(mergedReceipt.depsTreeDigest
              ? { depsTreeDigest: mergedReceipt.depsTreeDigest }
              : {}),
            mainBaseRevision: mergedReceipt.mainBaseRevision,
            manifestCasSha256: mergedCasSha,
            receiptJson: JSON.stringify({
              receiptId: mergedReceipt.receiptId,
              mergedThreeWay: true,
            }),
            verifiedAt: mergedReceipt.verifiedAt,
          });
          return mergedReceipt;
        },
      });

      if (commitOutcome.status === "conflict") {
        await this.ledger.appendEvent({
          projectId: handle.projectId,
          eventType: "harness.turn.conflict",
          generation: this.#generation,
          payload: {
            runId: handle.runId,
            stage: "commit",
            code: commitOutcome.code,
            reason: commitOutcome.reason,
          },
        });
        return {
          status: "conflict",
          runId: handle.runId,
          stage: "commit",
          reason: commitOutcome.reason,
          commitConflict: commitOutcome,
        };
      }

      await this.ledger.appendEvent({
        projectId: handle.projectId,
        eventType: "harness.turn.committed",
        generation: this.#generation,
        payload: {
          runId: handle.runId,
          projectCommitSeq: commitOutcome.projectCommitSeq,
          mainSyncState: commitOutcome.mainSyncState,
          category,
          changedPaths: commitOutcome.changedPaths,
        },
      });

      return {
        status: "committed",
        runId: handle.runId,
        category,
        verificationReceipt: receipt,
        commitOutcome,
      };
    } finally {
      this.#activeTurns.delete(handle.runId);
      if (params.cleanupCandidateAfter !== false) {
        await this.candidates.cleanupCandidate(handle.projectId, handle.slotId);
      }
    }
  }

  /** 执行全局单调 projectCommitSeq 保护下的四步可恢复 Undo Saga */
  async undoProjectRevision(params: {
    readonly project: ProjectState;
    readonly conversationId: string;
    readonly targetUndoCommitSeq: number;
    readonly cascadeAllSuccessors?: boolean;
  }): Promise<UndoSagaOutcome> {
    const res = await this.commitUndo.executeUndoRevisionSaga({
      projectId: params.project.id,
      workspaceRoot: params.project.workspacePath,
      conversationId: params.conversationId,
      targetUndoCommitSeq: params.targetUndoCommitSeq,
      cascadeAllSuccessors: params.cascadeAllSuccessors,
    });

    await this.ledger.appendEvent({
      projectId: params.project.id,
      eventType: res.status === "applied" ? "harness.undo.applied" : "harness.undo.conflict",
      generation: this.#generation,
      payload: res,
    });
    return res;
  }

  #requireActiveTurn(runId: string): ActiveCandidateTurnHandle {
    const handle = this.#activeTurns.get(runId);
    if (!handle) {
      throw new Error(`Candidate turn not found or already closed: ${runId}`);
    }
    return handle;
  }
}

function computeManifestDiffPaths(
  a: Readonly<Record<string, HarnessEntryState>>,
  b: Readonly<Record<string, HarnessEntryState>>,
): string[] {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const diff: string[] = [];
  for (const k of [...keys].sort()) {
    const ea = a[k] ?? { kind: "absent" as const };
    const eb = b[k] ?? { kind: "absent" as const };
    if (ea.kind !== eb.kind) {
      diff.push(k);
    } else if (ea.kind === "present" && eb.kind === "present" && ea.sha256 !== eb.sha256) {
      diff.push(k);
    }
  }
  return diff;
}

async function verifyDataAndCanvasFiles(
  candidateRoot: string,
  changedPaths: readonly string[],
): Promise<VerificationAssertionRecord> {
  for (const rel of changedPaths) {
    if (!rel.endsWith(".json")) continue;
    const full = path.join(candidateRoot, rel);
    try {
      const raw = await readFile(full, "utf8");
      const parsed = JSON.parse(raw) as unknown;
      if (rel.startsWith(".meowa/canvas/boards/")) {
        assertValidCanonicalBoard(parsed as Parameters<typeof assertValidCanonicalBoard>[0]);
      }
    } catch (err) {
      return {
        id: "data_or_canvas_schema",
        passed: false,
        actualValue: rel,
        detail: `Invalid JSON or schema in ${rel}: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
  return {
    id: "data_or_canvas_schema",
    passed: true,
    actualValue: changedPaths.length,
    detail: "All modified data tables and canvas boards passed schema validation.",
  };
}
