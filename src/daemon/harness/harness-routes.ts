// 游戏研发专属 Harness 管理与可恢复事件流 REST 路由族
import type { FastifyInstance } from "fastify";
import type { SqliteHarnessLedger } from "../infra/sqlite-ledger.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import type { CommitAndUndoCoordinator } from "./commit-and-undo-coordinator.js";
import type { GameTurnOrchestrator } from "./game-turn-orchestrator.js";

export function registerHarnessRoutes(
  fastify: FastifyInstance,
  deps: {
    readonly projects: ProjectRegistry;
    readonly ledger: SqliteHarnessLedger;
    readonly commitUndo: CommitAndUndoCoordinator;
    readonly turnOrchestrator: GameTurnOrchestrator;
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
}
