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
import type { RolePipelineOrchestrator, PipelineBudgetSpec } from "./role-pipeline-orchestrator.js";
import type {
  ProjectSkillCurator,
  SkillDiffApprovalToken,
} from "./skills-guard-curator.js";
import type { GamePipelineRoleId } from "../../shared/harness-contracts.js";

export function registerHarnessRoutes(
  fastify: FastifyInstance,
  deps: {
    readonly projects: ProjectRegistry;
    readonly ledger: SqliteHarnessLedger;
    readonly commitUndo: CommitAndUndoCoordinator;
    readonly turnOrchestrator: GameTurnOrchestrator;
    readonly contextGraph: GameContextGraphService;
    readonly tuningService: GameTuningService;
    readonly skillCurator: ProjectSkillCurator;
    readonly rolePipeline: RolePipelineOrchestrator;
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
    deps.getApp().events.publish({
      type: "workspace.changed",
      projectId: project.id,
      reason: "undo",
      paths: [...outcome.restoredPaths],
      timestamp: Date.now(),
    });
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

  // 查询项目累计多轮对话的 Prompt Cache 命中率遥测指标
  fastify.get<{ Params: { projectId: string } }>(
    "/projects/:projectId/harness/cache-metrics",
    async (request) => {
      const project = deps.projects.require(request.params.projectId);
      return deps.getApp().conversations.getProjectCacheMetrics(project.id);
    },
  );

  // Phase 3：预扫描候选自进化技能 Markdown 并生成哈希绑定审批令牌元数据
  fastify.post<{
    Params: { projectId: string };
    Body: { content: string };
  }>("/projects/:projectId/harness/skills/scan", async (request) => {
    deps.projects.require(request.params.projectId);
    return deps.skillCurator.previewSkillScan(request.body?.content ?? "");
  });

  // Phase 3：列出项目级自进化技能目录
  fastify.get<{
    Params: { projectId: string };
    Querystring: { includeArchived?: string };
  }>("/projects/:projectId/harness/skills", async (request) => {
    const project = deps.projects.require(request.params.projectId);
    const skills = await deps.skillCurator.listLearnedSkills(project, {
      includeArchived: request.query.includeArchived === "1",
    });
    return { skills };
  });

  // Phase 3：按需读取项目级自进化技能正文
  fastify.get<{ Params: { projectId: string; slug: string } }>(
    "/projects/:projectId/harness/skills/:slug",
    async (request) => {
      const project = deps.projects.require(request.params.projectId);
      return deps.skillCurator.loadLearnedSkill(project, request.params.slug);
    },
  );

  // Phase 3：经 SkillsGuard + 用户 Diff 审批后落盘固化自进化技能
  fastify.post<{
    Params: { projectId: string };
    Body: {
      slug: string;
      content: string;
      origin?: "agent" | "user";
      pinned?: boolean;
      approval: SkillDiffApprovalToken;
    };
  }>("/projects/:projectId/harness/skills", async (request, reply) => {
    const project = deps.projects.require(request.params.projectId);
    try {
      return await deps.skillCurator.curateLearnedSkill({
        project,
        slug: request.body.slug,
        content: request.body.content,
        origin: request.body.origin,
        pinned: request.body.pinned,
        approval: request.body.approval,
      });
    } catch (err) {
      return reply.code(409).send({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // Phase 3：非破坏性归档长期零命中的 Agent 技能（豁免 pinned 与 user 技能）
  fastify.post<{
    Params: { projectId: string };
    Body?: { staleAfterMs?: number };
  }>("/projects/:projectId/harness/skills/archive-stale", async (request) => {
    const project = deps.projects.require(request.params.projectId);
    return deps.skillCurator.archiveStaleSkills({
      project,
      staleAfterMs: request.body?.staleAfterMs,
    });
  });

  // Phase 3：恢复已归档的项目级自进化技能
  fastify.post<{ Params: { projectId: string; slug: string } }>(
    "/projects/:projectId/harness/skills/:slug/restore",
    async (request) => {
      const project = deps.projects.require(request.params.projectId);
      return {
        record: await deps.skillCurator.restoreArchivedSkill(project, request.params.slug),
      };
    },
  );

  // Phase 3：切换项目自进化技能置顶状态
  fastify.patch<{
    Params: { projectId: string; slug: string };
    Body: { pinned: boolean };
  }>("/projects/:projectId/harness/skills/:slug", async (request, reply) => {
    const project = deps.projects.require(request.params.projectId);
    try {
      const record = await deps.skillCurator.setSkillPinned(
        project,
        request.params.slug,
        Boolean(request.body?.pinned),
      );
      return { record };
    } catch (err) {
      return reply.code(409).send({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 预览候选技能相对当前已固化版本的逐行 Diff（复用带预算上限的 lineDiff）
  fastify.post<{
    Params: { projectId: string; slug: string };
    Body: { content: string };
  }>("/projects/:projectId/harness/skills/:slug/diff", async (request) => {
    const project = deps.projects.require(request.params.projectId);
    return deps.skillCurator.previewSkillDiff(
      project,
      request.params.slug,
      request.body?.content ?? "",
    );
  });

  // Phase 3：列出当前项目下的全部五工种流水线运行记录
  fastify.get<{ Params: { projectId: string } }>(
    "/projects/:projectId/harness/pipelines",
    async (request) => {
      const project = deps.projects.require(request.params.projectId);
      return {
        pipelines: await deps.rolePipeline.listPipelineRuns(project),
      };
    },
  );

  // Phase 3：启动或断点续跑有界五工种自治流水线
  fastify.post<{
    Params: { projectId: string };
    Body: {
      conversationId: string;
      goal: string;
      rolesToRun?: readonly GamePipelineRoleId[];
      budget?: Partial<PipelineBudgetSpec>;
      existingPipelineRunId?: string;
    };
  }>("/projects/:projectId/harness/pipelines", async (request, reply) => {
    const project = deps.projects.require(request.params.projectId);
    const goal = (request.body?.goal ?? "").trim();
    if (!goal) {
      return reply.code(400).send({ error: "Pipeline goal cannot be empty." });
    }
    try {
      const workers = deps.rolePipeline.createDefaultStageWorkers({
        contextGraph: deps.contextGraph,
        goal,
      });
      const pipeline = await deps.rolePipeline.executePipeline({
        project,
        conversationId: request.body.conversationId || "pipeline_ui",
        goal,
        rolesToRun: request.body.rolesToRun,
        budget: request.body.budget,
        existingPipelineRunId: request.body.existingPipelineRunId,
        workers,
      });
      const touchedAll = pipeline.stages.flatMap((s) => s.touchedPaths);
      if (touchedAll.length > 0) {
        deps.getApp().events.publish({
          type: "workspace.changed",
          projectId: project.id,
          reason: "coordinator-write",
          paths: touchedAll,
          timestamp: Date.now(),
        });
      }
      return { pipeline };
    } catch (err) {
      return reply.code(409).send({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // Phase 3：查询五工种流水线运行状态与交接包链
  fastify.get<{ Params: { projectId: string; pipelineRunId: string } }>(
    "/projects/:projectId/harness/pipelines/:pipelineRunId",
    async (request, reply) => {
      const project = deps.projects.require(request.params.projectId);
      const run = await deps.rolePipeline.getPipelineRun(project, request.params.pipelineRunId);
      if (!run) {
        return reply.code(404).send({ error: "Pipeline run not found" });
      }
      return { pipeline: run };
    },
  );

  // Phase 3：将五工种流水线局部回滚至指定前置工种里程碑
  fastify.post<{
    Params: { projectId: string; pipelineRunId: string };
    Body: { rollbackFromRole: GamePipelineRoleId };
  }>("/projects/:projectId/harness/pipelines/:pipelineRunId/rollback", async (request, reply) => {
    const project = deps.projects.require(request.params.projectId);
    try {
      const updated = await deps.rolePipeline.rollbackPipelineFromRole({
        project,
        pipelineRunId: request.params.pipelineRunId,
        rollbackFromRole: request.body.rollbackFromRole,
      });
      deps.getApp().events.publish({
        type: "workspace.changed",
        projectId: project.id,
        reason: "undo",
        paths: [],
        timestamp: Date.now(),
      });
      return { pipeline: updated };
    } catch (err) {
      return reply.code(409).send({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}
