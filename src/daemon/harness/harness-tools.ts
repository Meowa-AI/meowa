// 面向内置 Pi 与全部外部 CLI 的权威游戏引擎事务 MCP 工具集（godot_scene_txn / godot_import_scan）
import { randomUUID } from "node:crypto";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { ProjectState } from "../../shared/contracts.js";
import type { GodotAuthoritativeSceneOp } from "../../shared/harness-contracts.js";
import type { RegisteredMeowaTool } from "../mcp/mcp-hub.js";
import type { GameTurnOrchestrator } from "./game-turn-orchestrator.js";

function jsonToolResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
    details: payload,
  };
}

export function createHarnessRegisteredTools(
  project: ProjectState,
  orchestrator: GameTurnOrchestrator,
): RegisteredMeowaTool[] {
  return [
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

          if (input.runId) {
            const signed = await orchestrator.executeSceneTxnInTurn({
              runId: input.runId,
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
          if (input.runId) {
            const signed = await orchestrator.executeImportScanInTurn({
              runId: input.runId,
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
  ];
}
