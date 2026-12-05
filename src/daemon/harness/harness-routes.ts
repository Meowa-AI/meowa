// 游戏研发专属 Harness 管理与可恢复事件流 REST 路由族
import type { FastifyInstance } from "fastify";
import type { GameTuningDocument } from "../../shared/game-tuning.js";
import type { MeowaDaemonApp } from "../app.js";
import type { SqliteHarnessLedger } from "../infra/sqlite-ledger.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import type { CommitAndUndoCoordinator } from "./commit-and-undo-coordinator.js";
import type { GameContextGraphService } from "./game-context-graph.js";
import { runStandardGameHarnessEvalSuite } from "./game-eval-suite.js";
import type { GameTuningService } from "./game-tuning-service.js";
import type { GameTurnOrchestrator } from "./game-turn-orchestrator.js";

export function registerHarnessRoutes(
  fastify: FastifyInstance,
  deps: {
    readonly projects: ProjectRegistry;
    readonly ledger: SqliteHarnessLedger;
    readonly commitUndo: CommitAndUndoCoordinator;
    readonly turnOrchestrator: GameTurnOrchestrator;
    readonly contextGraph: GameContextGraphService;
    readonly tuningService: GameTuningService;
    readonly getApp: () => MeowaDaemonApp;
  },
): void {
  // 查询工程当前全局单调 projectCommitSeq 与后继修订历史
  fastify.get<{ Params: { projectId: string } }>(
    "/projects/:projectId/harness/revisions",
    async (request) => {
      const project = deps.projects.require(request.params.projectId);
      await deps.commitUndo.ensureProjectBaselineInitialized(project.id, project.workspacePath);
      const latest = await deps.ledger.getLatestProjectRevision(project.id);
      const history = await deps.ledger.listProjectRevisionsAfter(project.id, 0);
      return {
        latestCommitSeq: latest?.commit_seq ?? 0,
        latestRevision: latest,
        revisions: history,
      };
    },
  );

  // 执行基于全局单调 projectCommitSeq 的四步可恢复 Undo Saga
  fastify.post<{
    Params: { projectId: string };
    Body: {
      conversationId: string;
      targetUndoCommitSeq: number;
      cascadeAllSuccessors?: boolean;
    };
  }>("/projects/:projectId/harness/undo", async (request, reply) => {
    const project = deps.projects.require(request.params.projectId);
    const outcome = await deps.turnOrchestrator.undoProjectRevision({
      project,
      conversationId: request.body.conversationId,
      targetUndoCommitSeq: request.body.targetUndoCommitSeq,
      cascadeAllSuccessors: request.body.cascadeAllSuccessors,
    });
    if (outcome.status === "conflict") {
      return reply.code(409).send(outcome);
    }
    return outcome;
  });

  // 按 seq 增量拉取持久 SQLite 事件流（统一信封：{ type, version, seq, generation, occurredAt, payload }）
  fastify.get<{
    Params: { projectId: string };
    Querystring: { afterSeq?: string; limit?: string };
  }>("/projects/:projectId/harness/events", async (request) => {
    const project = deps.projects.require(request.params.projectId);
    const afterSeq = Math.max(0, Number(request.query.afterSeq ?? 0) || 0);
    const limit = Math.min(500, Math.max(1, Number(request.query.limit ?? 100) || 100));
    const rows = await deps.ledger.listEventsAfter(afterSeq, limit);
    const events = rows
      .filter((r) => r.project_id === project.id)
      .map((r) => ({
        type: String(r.event_type),
        version: Number(r.version ?? 1),
        seq: Number(r.seq),
        generation: Number(r.generation ?? 1),
        occurredAt: String(r.occurred_at),
        payload:
          typeof r.payload_json === "string"
            ? (JSON.parse(r.payload_json) as unknown)
            : r.payload_json,
      }));
    return { events };
  });

  // 查询工程语义血缘图谱（GDD <-> 数值配表 <-> 场景 <-> 脚本 <-> 美术音效）与断链诊断
  fastify.get<{
    Params: { projectId: string };
    Querystring: { query?: string; limit?: string };
  }>("/projects/:projectId/harness/context-graph", async (request) => {
    const project = deps.projects.require(request.params.projectId);
    const query = (request.query.query ?? "").trim();
    if (!query) {
      return deps.contextGraph.buildGraph(project.workspacePath);
    }
    const limit = Math.min(50, Math.max(1, Number(request.query.limit ?? 12) || 12));
    return deps.contextGraph.queryContextNeighborhood(project.workspacePath, query, limit);
  });

  // 读取当前工程实时手感调参配置与未保存草稿状态
  fastify.get<{ Params: { projectId: string } }>(
    "/projects/:projectId/harness/tuning",
    async (request) => {
      const project = deps.projects.require(request.params.projectId);
      return deps.tuningService.getTuningState(project);
    },
  );

  // 实时拖动滑块热推（仅推送至右侧 "main" 预览作用域，零重启、零 Token 消耗）
  fastify.patch<{
    Params: { projectId: string };
    Body: { values: Record<string, number | boolean> };
  }>("/projects/:projectId/harness/tuning/live", async (request) => {
    const project = deps.projects.require(request.params.projectId);
    return deps.tuningService.pushLiveDraftUpdate(project, request.body?.values ?? {});
  });

  // 一键原子固化手感参数至磁盘并记入单调 projectCommitSeq (workshop_save)
  fastify.post<{
    Params: { projectId: string };
    Body?: { replaceDocument?: GameTuningDocument };
  }>("/projects/:projectId/harness/tuning/save", async (request, reply) => {
    const project = deps.projects.require(request.params.projectId);
    try {
      return await deps.tuningService.saveTuningToDisk({
        project,
        replaceDocument: request.body?.replaceDocument,
      });
    } catch (err) {
      return reply.code(409).send({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 丢弃未保存的手感调参草稿并恢复磁盘基准值
  fastify.delete<{ Params: { projectId: string } }>(
    "/projects/:projectId/harness/tuning/draft",
    async (request) => {
      const project = deps.projects.require(request.params.projectId);
      return deps.tuningService.discardDraft(project);
    },
  );

  // 运行 20 任务确定性游戏研发基准评测套件
  fastify.post("/harness/eval-suite", async () => {
    return runStandardGameHarnessEvalSuite(deps.getApp());
  });
}
