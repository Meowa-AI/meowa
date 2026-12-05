// 进程级 `--permission` 隔离的游戏批量编排脚本沙箱（GamePtcRuntime / run_game_script）
// 核心安全与防假成功设计：
// 1. 彻底摒弃易发生构造器原型链逃逸的进程内 node:vm，改用独立子进程 + Node 24 原生 `--permission`（仅放行读取只读 worker 脚本本身，零工程文件/网络/子进程权限，零环境变量凭据）；
// 2. 强制限制单次执行时长（默认 5000ms）、V8 堆上限（64MiB）与最大工具调用次数（默认 50 次）；
// 3. 实装宿主侧“吞错显影器”（tool_errors_since）：独立记录脚本内部每一次 RPC 工具调用成败，即便脚本用 try/catch 静默吞错，宿主仍在返回结果中显式暴露全部失败调用！

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import type { GameDataTableDocument } from "../../shared/canvas-contract.js";
import { isProjectTrustedToRun, type ProjectState } from "../../shared/contracts.js";
import type { GodotAuthoritativeSceneOp } from "../../shared/harness-contracts.js";
import type { CanvasWorkspaceService } from "../canvas/canvas-service.js";
import type { GodotPreviewManager } from "../godot/godot-service.js";
import { terminateProjectProcess } from "../process-lifecycle.js";
import type { GameContextGraphService } from "./game-context-graph.js";
import type { GameTuningService } from "./game-tuning-service.js";
import type { GameTurnOrchestrator } from "./game-turn-orchestrator.js";

function resolvePtcWorkerMjsPath(repositoryRoot?: string): string {
  const selfDir = path.dirname(fileURLToPath(import.meta.url));
  const adjacent = path.join(selfDir, "game-ptc-worker.mjs");
  if (existsSync(adjacent)) return adjacent;
  const relResources = path.resolve(selfDir, "../../../resources/harness/game-ptc-worker.mjs");
  if (existsSync(relResources)) return relResources;
  if (repositoryRoot) {
    const resFallback = path.join(repositoryRoot, "resources", "harness", "game-ptc-worker.mjs");
    if (existsSync(resFallback)) return resFallback;
    const srcFallback = path.join(repositoryRoot, "src", "daemon", "harness", "game-ptc-worker.mjs");
    if (existsSync(srcFallback)) return srcFallback;
  }
  throw new Error("Unable to locate game-ptc-worker.mjs for sandboxed PTC execution.");
}

/**
 * 解析纯标准 Node.js 可执行文件以承载 --permission 沙箱：
 * 若当前宿主为 Electron（ELECTRON_RUN_AS_NODE），同样传入 ELECTRON_RUN_AS_NODE=1；若在 Bun 测试池下运行则调用系统 node。
 */
function resolveNodePermissionBinary(): {
  readonly command: string;
  readonly env: Record<string, string>;
} {
  const isBun = Boolean((process.versions as Record<string, string | undefined>).bun);
  if (isBun) {
    return { command: process.platform === "win32" ? "node.exe" : "node", env: {} };
  }
  return {
    command: process.execPath,
    env: process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {},
  };
}

export interface PtcToolCallErrorRecord {
  readonly callIndex: number;
  readonly method: string;
  readonly error: string;
}

export interface GamePtcExecutionResult {
  readonly ok: boolean;
  readonly returnValue: unknown;
  readonly logs: readonly string[];
  readonly toolCallsExecuted: number;
  /** 宿主独立捕获的内部失败工具调用明细（防止模型脚本 try/catch 静默吞没报错谎报成功！） */
  readonly toolErrorsSinceStart: readonly PtcToolCallErrorRecord[];
  readonly error?: string;
}

export class GamePtcRuntime {
  constructor(
    private readonly deps: {
      readonly repositoryRoot?: string;
      readonly turnOrchestrator: GameTurnOrchestrator;
      readonly godotPreviews: GodotPreviewManager;
      readonly canvasService: CanvasWorkspaceService;
      readonly contextGraph: GameContextGraphService;
      readonly tuningService: GameTuningService;
    },
  ) {}

  async executeGameScript(params: {
    readonly project: ProjectState;
    readonly code: string;
    readonly runId?: string;
    readonly timeoutMs?: number;
    readonly maxToolCalls?: number;
  }): Promise<GamePtcExecutionResult> {
    if (!isProjectTrustedToRun(params.project)) {
      throw new Error("Untrusted project cannot execute run_game_script.");
    }

    const timeoutMs = Math.max(200, Math.min(20_000, params.timeoutMs ?? 5_000));
    const maxToolCalls = Math.max(1, Math.min(200, params.maxToolCalls ?? 50));
    const workerMjs = resolvePtcWorkerMjsPath(this.deps.repositoryRoot);
    const nodeRuntime = resolveNodePermissionBinary();

    // 若调用方未提供活跃候选回合，则自动包裹在单次原子事务回合内执行，脚本报错或内部吞错时自动放弃合回！
    const ownedTurn = params.runId
      ? null
      : await this.deps.turnOrchestrator.beginCandidateTurn({
          project: params.project,
          conversationId: "ptc_atomic_batch",
          tier: "lazy_overlay",
        });

    const activeRunId = params.runId ?? ownedTurn!.runId;
    const activeTurn = this.deps.turnOrchestrator.getActiveTurn(activeRunId);
    const effectiveProject: ProjectState = activeTurn
      ? { ...params.project, workspacePath: activeTurn.candidate.candidateRoot }
      : params.project;

    const toolErrorsSinceStart: PtcToolCallErrorRecord[] = [];
    let toolCallsExecuted = 0;

    try {
      const childOutcome = await new Promise<{
        readonly ok: boolean;
        readonly returnValue: unknown;
        readonly logs: readonly string[];
        readonly error?: string;
      }>((resolve) => {
        const child = spawn(
          nodeRuntime.command,
          [
            "--permission",
            `--allow-fs-read=${workerMjs}`,
            "--max-old-space-size=64",
            workerMjs,
          ],
          {
            // 空环境隔离：零守护进程主令牌、零云端凭据、零 Vault IPC 句柄
            env: { ...nodeRuntime.env },
            stdio: ["pipe", "pipe", "pipe"],
            windowsHide: true,
          },
        );

        let settled = false;
        let stderrTail = "";
        child.stderr.on("data", (buf: Buffer) => {
          stderrTail = `${stderrTail}${buf.toString("utf8")}`.slice(-1200);
        });

        const finish = (res: {
          readonly ok: boolean;
          readonly returnValue: unknown;
          readonly logs: readonly string[];
          readonly error?: string;
        }) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          rl.close();
          void terminateProjectProcess(child).catch(() => undefined);
          resolve(res);
        };

        const timer = setTimeout(() => {
          finish({
            ok: false,
            returnValue: null,
            logs: [],
            error: `PTC script timed out after ${String(timeoutMs)}ms.`,
          });
        }, timeoutMs);

        const rl = readline.createInterface({ input: child.stdout, terminal: false });
        rl.on("line", async (line) => {
          let msg: Record<string, unknown>;
          try {
            msg = JSON.parse(line) as Record<string, unknown>;
          } catch {
            return;
          }

          if (msg.kind === "rpc_call") {
            const rpcId = Number(msg.id);
            const method = String(msg.method ?? "");
            const rpcParams = (msg.params ?? {}) as Record<string, unknown>;
            toolCallsExecuted += 1;
            const callIdx = toolCallsExecuted;

            if (toolCallsExecuted > maxToolCalls) {
              const limitErr = `Exceeded maxToolCalls budget (${String(maxToolCalls)}).`;
              toolErrorsSinceStart.push({ callIndex: callIdx, method, error: limitErr });
              child.stdin.write(
                `${JSON.stringify({ kind: "rpc_reply", id: rpcId, ok: false, error: limitErr })}\n`,
              );
              return;
            }

            try {
              const result = await this.#dispatchWhitelistedHostMethod(
                effectiveProject,
                activeRunId,
                method,
                rpcParams,
              );
              child.stdin.write(
                `${JSON.stringify({ kind: "rpc_reply", id: rpcId, ok: true, result })}\n`,
              );
            } catch (err) {
              const errMsg = err instanceof Error ? err.message : String(err);
              toolErrorsSinceStart.push({ callIndex: callIdx, method, error: errMsg });
              child.stdin.write(
                `${JSON.stringify({ kind: "rpc_reply", id: rpcId, ok: false, error: errMsg })}\n`,
              );
            }
            return;
          }

          if (msg.kind === "script_done") {
            finish({
              ok: Boolean(msg.ok),
              returnValue: msg.returnValue ?? null,
              logs: Array.isArray(msg.logs) ? msg.logs.map(String) : [],
              ...(msg.error ? { error: String(msg.error) } : {}),
            });
          }
        });

        child.once("error", (err) => {
          finish({ ok: false, returnValue: null, logs: [], error: err.message });
        });

        child.once("close", (code) => {
          if (!settled) {
            finish({
              ok: false,
              returnValue: null,
              logs: [],
              error:
                stderrTail.trim() ||
                `Sandboxed PTC worker exited unexpectedly (code=${String(code)})`,
            });
          }
        });

        child.stdin.write(
          `${JSON.stringify({ kind: "execute_script", code: params.code })}\n`,
          "utf8",
        );
      });

      // 关键防伪成门禁：若脚本自身报错，或宿主侧记录到未被妥善修复的工具错误，拒绝提交半成品候选！
      const effectiveOk = childOutcome.ok && toolErrorsSinceStart.length === 0;

      if (ownedTurn) {
        if (!effectiveOk) {
          await this.deps.turnOrchestrator.discardCandidateTurn(
            ownedTurn.runId,
            "failed",
            childOutcome.error ?? "Swallowed tool errors detected in PTC script.",
          );
        } else {
          const committed = await this.deps.turnOrchestrator.freezeVerifyAndCommitTurn({
            project: params.project,
            runId: ownedTurn.runId,
          });
          if (committed.status === "conflict") {
            return {
              ok: false,
              returnValue: childOutcome.returnValue,
              logs: childOutcome.logs,
              toolCallsExecuted,
              toolErrorsSinceStart,
              error: `PTC atomic commit blocked (${committed.stage}): ${committed.reason}`,
            };
          }
        }
      }

      return {
        ok: effectiveOk,
        returnValue: childOutcome.returnValue,
        logs: childOutcome.logs,
        toolCallsExecuted,
        toolErrorsSinceStart,
        ...(childOutcome.error
          ? { error: childOutcome.error }
          : toolErrorsSinceStart.length > 0
            ? {
                error: `PTC script swallowed ${String(toolErrorsSinceStart.length)} tool error(s): ${toolErrorsSinceStart.map((e) => `${e.method}: ${e.error}`).join("; ")}`,
              }
            : {}),
      };
    } catch (err) {
      if (ownedTurn) {
        await this.deps.turnOrchestrator
          .discardCandidateTurn(ownedTurn.runId, "failed")
          .catch(() => undefined);
      }
      throw err;
    }
  }

  async #dispatchWhitelistedHostMethod(
    project: ProjectState,
    runId: string,
    method: string,
    rpcParams: Record<string, unknown>,
  ): Promise<unknown> {
    switch (method) {
      case "inspectScene": {
        return this.deps.godotPreviews.inspectSceneTree({
          workspaceRoot: project.workspacePath,
          scenePath: String(rpcParams.scenePath ?? ""),
        });
      }
      case "sceneTxn": {
        return this.deps.turnOrchestrator.executeSceneTxnInTurn({
          runId,
          sceneRelPath: String(rpcParams.scenePath ?? ""),
          operations: (rpcParams.operations ?? []) as GodotAuthoritativeSceneOp[],
        });
      }
      case "readTable": {
        return this.deps.canvasService.readBoundTable(
          project,
          String(rpcParams.relativePath ?? ""),
        );
      }
      case "writeTable": {
        return this.deps.canvasService.writeBoundTable({
          project,
          relativePath: String(rpcParams.relativePath ?? ""),
          table: rpcParams.table as GameDataTableDocument,
          ...(typeof rpcParams.derivedCsvPath === "string"
            ? { derivedCsvPath: rpcParams.derivedCsvPath }
            : {}),
        });
      }
      case "queryGraph": {
        return this.deps.contextGraph.queryContextNeighborhood(
          project.workspacePath,
          typeof rpcParams.query === "string" ? rpcParams.query : undefined,
        );
      }
      case "checkPixelArt": {
        return this.deps.canvasService.checkOrFixWorkspacePixelArt({
          project,
          relativePath: String(rpcParams.relativePath ?? ""),
          applyFix: false,
          expectations: (rpcParams.expectations as Record<string, unknown>) ?? {},
        });
      }
      case "getTuning": {
        return this.deps.tuningService.getTuningState(project);
      }
      default:
        throw new Error(`Disallowed PTC host method: "${method}"`);
    }
  }
}
