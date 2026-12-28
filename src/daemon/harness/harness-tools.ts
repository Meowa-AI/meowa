// 面向内置 Pi 与全部外部 CLI 的权威游戏引擎事务 MCP 工具集（godot_scene_txn / godot_import_scan）
import { randomUUID } from "node:crypto";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { ProjectState } from "../../shared/contracts.js";
import type { GodotAuthoritativeSceneOp } from "../../shared/harness-contracts.js";
import type { RegisteredMeowaTool } from "../mcp/mcp-hub.js";
import type { GameContextGraphService } from "./game-context-graph.js";
import type { GamePtcRuntime } from "./game-ptc-runtime.js";
import type { GameTurnOrchestrator } from "./game-turn-orchestrator.js";
import {
  HysteresisImageOffloader,
  ToolOutputSpillManager,
} from "./multimodal-context-engine.js";
import type { ProjectSkillCurator } from "./skills-guard-curator.js";

function jsonToolResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
    details: payload,
  };
}

export function createHarnessRegisteredTools(
  project: ProjectState,
  orchestrator: GameTurnOrchestrator,
  contextServices?: {
    readonly spillManager: ToolOutputSpillManager;
    readonly imageOffloader: HysteresisImageOffloader;
    readonly contextGraph?: GameContextGraphService;
    readonly ptcRuntime?: GamePtcRuntime;
    readonly skillCurator?: ProjectSkillCurator;
  },
): RegisteredMeowaTool[] {
  return [
    // 纯 Web 工程不注入 Godot 场景事务与资产导入扫描工具，精简模型工具上下文
    ...(project.engineKind !== "web"
      ? [
          {
            readOnlySafe: false,
            definition: defineTool({
              name: "godot_scene_txn",
        label: "Godot Authoritative Scene Transaction",
        description:
          "Execute an atomic, CST-verified batch of Godot 4.6 scene operations (13 operations including add_node, create_inherited_scene, instance_scene, set_property, attach_script, connect_signal, delete_scene_file, rename_or_move_resource) without str_to_var or arbitrary @tool execution.",
        parameters: Type.Object({
          scenePath: Type.String({
            description: "Scene relative path inside the project, e.g. scenes/level_1.tscn",
          }),
          commandId: Type.Optional(
            Type.String({ description: "Optional deterministic idempotency key" }),
          ),
          runId: Type.Optional(
            Type.String({
              description:
                "Optional active candidate runId; omit to execute an immediate atomic verified commit.",
            }),
          ),
          operations: Type.Array(Type.Record(Type.String(), Type.Unknown()), {
            minItems: 1,
            description:
              "Ordered array of GodotAuthoritativeSceneOp objects (op: add_node | create_inherited_scene | remove_node | delete_scene_file | rename_or_move_resource | reparent_node | set_property | attach_script | instance_scene | upsert_sub_resource | remove_sub_resource | connect_signal | disconnect_signal).",
          }),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          const operations = input.operations as unknown as GodotAuthoritativeSceneOp[];
          const implicitTurn = !input.runId
            ? orchestrator.findActiveTurnByCandidatePath(project.id, project.workspacePath)
            : undefined;
          const targetRunId = input.runId ?? implicitTurn?.runId;

          if (targetRunId) {
            const signed = await orchestrator.executeSceneTxnInTurn({
              runId: targetRunId,
              commandId: input.commandId,
              sceneRelPath: input.scenePath,
              operations,
            });
            return jsonToolResult(signed);
          }

          const turn = await orchestrator.beginCandidateTurn({
            project,
            conversationId: `mcp_direct_${randomUUID().slice(0, 8)}`,
            tier: "lazy_overlay",
          });
          const signed = await orchestrator.executeSceneTxnInTurn({
            runId: turn.runId,
            commandId: input.commandId,
            sceneRelPath: input.scenePath,
            operations,
          });
          const committed = await orchestrator.freezeVerifyAndCommitTurn({
            project,
            runId: turn.runId,
          });
          if (committed.status === "conflict") {
            throw new Error(
              `godot_scene_txn commit blocked (${committed.stage}): ${committed.reason}`,
            );
          }
          return jsonToolResult({
            signed,
            projectCommitSeq: committed.commitOutcome.projectCommitSeq,
            mainSyncState: committed.commitOutcome.mainSyncState,
          });
        },
      }),
    },
    {
      readOnlySafe: false,
      definition: defineTool({
        name: "godot_import_scan",
        label: "Godot Authorized Asset Import Scan",
        description:
          'Register newly generated sprite, audio, model, or CSV assets with authoritative .import metadata (including importer="keep" for balance CSVs) and advance protected authorizedHead generation.',
        parameters: Type.Object({
          assetPaths: Type.Array(Type.String(), {
            minItems: 1,
            description: "Workspace-relative paths of new or updated assets to register.",
          }),
          commandId: Type.Optional(Type.String()),
          runId: Type.Optional(Type.String()),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          const implicitTurn = !input.runId
            ? orchestrator.findActiveTurnByCandidatePath(project.id, project.workspacePath)
            : undefined;
          const targetRunId = input.runId ?? implicitTurn?.runId;

          if (targetRunId) {
            const signed = await orchestrator.executeImportScanInTurn({
              runId: targetRunId,
              commandId: input.commandId,
              assetRelPaths: input.assetPaths,
            });
            return jsonToolResult(signed);
          }

          const turn = await orchestrator.beginCandidateTurn({
            project,
            conversationId: `mcp_scan_${randomUUID().slice(0, 8)}`,
            tier: "lazy_overlay",
          });
          const signed = await orchestrator.executeImportScanInTurn({
            runId: turn.runId,
            commandId: input.commandId,
            assetRelPaths: input.assetPaths,
          });
          const committed = await orchestrator.freezeVerifyAndCommitTurn({
            project,
            runId: turn.runId,
          });
          if (committed.status === "conflict") {
            throw new Error(
              `godot_import_scan commit blocked (${committed.stage}): ${committed.reason}`,
            );
          }
          return jsonToolResult({
            signed,
            projectCommitSeq: committed.commitOutcome.projectCommitSeq,
          });
        },
      }),
    },
        ]
      : []),
    ...(contextServices
      ? [
          {
            readOnlySafe: true,
            definition: defineTool({
              name: "meowa_read_spilled_output",
              label: "Read Spilled Tool Output",
              description:
                "Read a specific line range from an oversized command or log output that was spilled to disk.",
              parameters: Type.Object({
                spillId: Type.String({ description: "Spill identifier returned in tool output." }),
                startLine: Type.Optional(Type.Number({ minimum: 1 })),
                endLine: Type.Optional(Type.Number({ minimum: 1 })),
              }),
              execute: async (_callId, input, signal) => {
                signal?.throwIfAborted();
                const text = await contextServices.spillManager.readSpilledRange({
                  projectStoragePath: project.storagePath,
                  spillId: input.spillId,
                  startLine: input.startLine,
                  endLine: input.endLine,
                });
                return { content: [{ type: "text" as const, text }], details: { spillId: input.spillId } };
              },
            }),
          },
          {
            readOnlySafe: true,
            definition: defineTool({
              name: "recall_image",
              label: "Recall Offloaded Playtest Image",
              description:
                "Recall a historical playtest screenshot that was batch-offloaded by the hysteresis image budget manager.",
              parameters: Type.Object({
                conversationId: Type.String({ description: "Active conversation ID." }),
                imageId: Type.String({ description: "Image ID from the offloaded placeholder." }),
                branchEpoch: Type.Optional(Type.Number({ minimum: 1 })),
              }),
              execute: async (_callId, input, signal) => {
                signal?.throwIfAborted();
                const recalled = await contextServices.imageOffloader.recallAuthorizedImage({
                  projectStoragePath: project.storagePath,
                  conversationId: input.conversationId,
                  branchEpoch: input.branchEpoch,
                  imageId: input.imageId,
                });
                return {
                  content: [
                    {
                      type: "text" as const,
                      text: `Recalled image ${input.imageId} (${String(recalled.byteLength)} bytes, ${recalled.mimeType}).`,
                    },
                    {
                      type: "image" as const,
                      data: recalled.base64Data,
                      mimeType: recalled.mimeType,
                    },
                  ],
                  details: { imageId: input.imageId, byteLength: recalled.byteLength },
                };
              },
            }),
          },
        ]
      : []),
    ...(contextServices?.contextGraph
      ? [
          {
            readOnlySafe: true,
            definition: defineTool({
              name: "meowa_query_context_graph",
              label: "Query Game Context Lineage Graph",
              description:
                "Query cross-file game lineage (GDD <-> Data Tables <-> Scenes <-> GDScript/TS Scripts <-> Assets) and broken reference diagnostics.",
              parameters: Type.Object({
                query: Type.String({
                  description:
                    "Keyword, file path, node name, or resource path to inspect upstream/downstream edges.",
                }),
                limit: Type.Optional(Type.Number({ minimum: 1, maximum: 50 })),
              }),
              execute: async (_callId, input, signal) => {
                signal?.throwIfAborted();
                const res = await contextServices.contextGraph!.queryContextNeighborhood(
                  project.workspacePath,
                  input.query,
                  input.limit,
                );
                return jsonToolResult(res);
              },
            }),
          },
        ]
      : []),
    ...(contextServices?.ptcRuntime
      ? [
          {
            readOnlySafe: false,
            definition: defineTool({
              name: "run_game_script",
              label: "Run Sandboxed Game Batch Script (PTC)",
              description:
                "Execute a short JavaScript batch script inside an isolated `--permission` process with access only to `ctx.inspectScene`, `ctx.sceneTxn`, `ctx.readTable`, `ctx.writeTable`, `ctx.queryGraph`, `ctx.checkPixelArt`, and `ctx.getTuning`.",
              parameters: Type.Object({
                code: Type.String({
                  description:
                    "Async JS body using `ctx.*` methods (e.g. `await ctx.sceneTxn('scenes/level.tscn', ops); return { ok: true };`).",
                }),
                runId: Type.Optional(Type.String()),
                timeoutMs: Type.Optional(Type.Number({ minimum: 200, maximum: 20000 })),
                maxToolCalls: Type.Optional(Type.Number({ minimum: 1, maximum: 200 })),
              }),
              execute: async (_callId, input, signal) => {
                signal?.throwIfAborted();
                const out = await contextServices.ptcRuntime!.executeGameScript({
                  project,
                  code: input.code,
                  runId: input.runId,
                  timeoutMs: input.timeoutMs,
                  maxToolCalls: input.maxToolCalls,
                });
                if (!out.ok) {
                  throw new Error(out.error ?? "Sandboxed PTC game script failed.");
                }
                return jsonToolResult(out);
              },
            }),
          },
        ]
      : []),
    ...(contextServices?.skillCurator
      ? [
          {
            readOnlySafe: true,
            definition: defineTool({
              name: "meowa_list_learned_skills",
              label: "List Project Learned Skills",
              description:
                "List project-scoped learned skills (`<projectStoragePath>/learned-skills/`) without mutating static system prompts.",
              parameters: Type.Object({
                includeArchived: Type.Optional(Type.Boolean()),
              }),
              execute: async (_callId, input, signal) => {
                signal?.throwIfAborted();
                const skills = await contextServices.skillCurator!.listLearnedSkills(project, {
                  includeArchived: input.includeArchived,
                });
                return jsonToolResult({ skills });
              },
            }),
          },
          {
            readOnlySafe: true,
            definition: defineTool({
              name: "meowa_load_learned_skill",
              label: "Load Project Learned Skill On Demand",
              description:
                "Read the full SKILL.md content of a verified project learned skill on demand and increment its usage counter.",
              parameters: Type.Object({
                slug: Type.String({ description: "Learned skill slug identifier." }),
              }),
              execute: async (_callId, input, signal) => {
                signal?.throwIfAborted();
                return jsonToolResult(
                  await contextServices.skillCurator!.loadLearnedSkill(project, input.slug),
                );
              },
            }),
          },
          {
            readOnlySafe: false,
            definition: defineTool({
              name: "meowa_curate_learned_skill",
              label: "Curate Verified Project Skill (SkillsGuard)",
              description:
                "Audit and save a project-scoped learned skill after explicit user diff approval bound to contentSha256 and scannerVersion.",
              parameters: Type.Object({
                slug: Type.String(),
                content: Type.String(),
                pinned: Type.Optional(Type.Boolean()),
                userApprovedDiff: Type.Boolean(),
                approvedContentSha256: Type.String(),
                approvedScannerVersion: Type.String(),
              }),
              execute: async (_callId, input, signal) => {
                signal?.throwIfAborted();
                return jsonToolResult(
                  await contextServices.skillCurator!.curateLearnedSkill({
                    project,
                    slug: input.slug,
                    content: input.content,
                    origin: "agent",
                    pinned: input.pinned,
                    approval: {
                      userApprovedDiff: input.userApprovedDiff,
                      approvedContentSha256: input.approvedContentSha256,
                      approvedScannerVersion: input.approvedScannerVersion,
                    },
                  }),
                );
              },
            }),
          },
        ]
      : []),
  ];
}
