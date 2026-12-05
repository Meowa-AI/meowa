// 面向内置 Pi 与全部 BYOS CLI（Claude Code / Codex / Antigravity / OpenCode）统一注册的 Godot 4.6 工具集
import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { isProjectTrustedToRun, type ProjectState } from "../../shared/contracts.js";
import type {
  GodotPlaytestAssertion,
  GodotPlaytestStep,
  SceneNodeOperation,
} from "../../shared/godot.js";
import type { RegisteredMeowaTool } from "../mcp/mcp-hub.js";
import type { GameTurnOrchestrator } from "../harness/game-turn-orchestrator.js";
import type { GodotPreviewManager } from "./godot-service.js";

/** 只读型 Godot 工具集合（允许在 Plan 只读模式下探查场景结构与日志） */
export const GODOT_READONLY_TOOL_NAMES = new Set([
  "godot_inspect_scene",
  "godot_get_diagnostics",
]);

const scalarSchema = Type.Union([Type.String(), Type.Number(), Type.Boolean()]);

const sceneOperationSchema = Type.Object({
  op: Type.Union([
    Type.Literal("add_node"),
    Type.Literal("remove_node"),
    Type.Literal("set_property"),
    Type.Literal("attach_script"),
  ]),
  parent_path: Type.Optional(
    Type.String({ description: "Parent node path for add_node (defaults to '.')." }),
  ),
  node_name: Type.Optional(Type.String({ description: "Node name for add_node." })),
  node_type: Type.Optional(
    Type.String({ description: "Godot 4 class name for add_node, e.g. CharacterBody2D." }),
  ),
  properties: Type.Optional(Type.Record(Type.String(), scalarSchema)),
  node_path: Type.Optional(
    Type.String({
      description: "Target node path for remove_node, set_property, or attach_script.",
    }),
  ),
  property: Type.Optional(Type.String({ description: "Property name for set_property." })),
  value: Type.Optional(scalarSchema),
  script_path: Type.Optional(
    Type.String({ description: "res:// script path for attach_script." }),
  ),
});

const playtestStepSchema = Type.Object({
  kind: Type.Union([
    Type.Literal("action"),
    Type.Literal("key"),
    Type.Literal("mouse_click"),
    Type.Literal("wait"),
  ]),
  action: Type.Optional(
    Type.String({
      description: "Godot InputMap action name when kind is 'action', e.g. 'ui_right'.",
    }),
  ),
  keycode: Type.Optional(
    Type.String({
      description: "Godot key identifier when kind is 'key', e.g. 'Space', 'W', 'Escape'.",
    }),
  ),
  pressed: Type.Optional(
    Type.Boolean({ description: "Whether the action/key is pressed (defaults to true)." }),
  ),
  durationMs: Type.Optional(
    Type.Number({
      minimum: 0,
      maximum: 15_000,
      description: "Hold or wait duration in milliseconds.",
    }),
  ),
  x: Type.Optional(Type.Number({ description: "Viewport X coordinate for mouse_click." })),
  y: Type.Optional(Type.Number({ description: "Viewport Y coordinate for mouse_click." })),
  button: Type.Optional(
    Type.Union([Type.Literal("left"), Type.Literal("right"), Type.Literal("middle")]),
  ),
});

const playtestAssertionSchema = Type.Object({
  nodePath: Type.String({
    description:
      "Scene-relative node path (e.g. 'Player' or '.') or '$custom' for get_meowa_playtest_snapshot().",
  }),
  property: Type.String({
    description:
      "Property to assert, e.g. 'globalPosition.x', 'velocity.y', 'visible', 'currentAnimation', or script export name.",
  }),
  operator: Type.Union([
    Type.Literal("=="),
    Type.Literal("!="),
    Type.Literal(">"),
    Type.Literal(">="),
    Type.Literal("<"),
    Type.Literal("<="),
  ]),
  expected: scalarSchema,
});

function jsonTextResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
    details: payload,
  };
}

/** 构建可挂载至 MeowaMcpHub 的 Godot 4.6 工具提供方 */
export function createGodotRegisteredTools(
  project: ProjectState,
  godotManager: GodotPreviewManager,
  turnHooks?: {
    readonly orchestrator?: GameTurnOrchestrator;
    readonly onDeferredMainPreviewRequested?: (opts: {
      readonly projectId: string;
      readonly projectRoot?: string;
      readonly scenePath?: string;
      readonly detached?: boolean;
    }) => void;
  },
): RegisteredMeowaTool[] {
  const definitions = [
    defineTool({
      name: "godot_run_preview",
      label: "Run Godot Preview",
      description:
        "Launch or restart the Godot 4.6 game preview in Meowa Studio's live viewport (runs a pre-launch --headless --import guard and connects the runtime playtest probe without stealing OS focus).",
      parameters: Type.Object({
        projectRoot: Type.Optional(
          Type.String({
            description:
              "Optional subfolder containing project.godot; defaults to the project workspace.",
          }),
        ),
        scenePath: Type.Optional(
          Type.String({
            description: "Optional res:// scene path to launch instead of run/main_scene.",
          }),
        ),
        detached: Type.Optional(
          Type.Boolean({
            description:
              "Launch in a standalone floating OS window instead of the embedded viewport.",
          }),
        ),
      }),
      execute: async (_toolCallId, input, signal) => {
        signal?.throwIfAborted();
        if (!isProjectTrustedToRun(project)) {
          throw new Error(
            "Security block: Untrusted workspace cannot launch Godot preview (@tool / GDExtension protection).",
          );
        }

        // 若当前处于隔离候选工作区回合内：先补齐延迟资源并执行无头预检，通过后登记在合回真实主工作区时立即启动主预览
        const activeTurn = turnHooks?.orchestrator?.findActiveTurnByCandidatePath(
          project.id,
          project.workspacePath,
        );
        if (activeTurn) {
          await turnHooks!.orchestrator!.promoteTurnCandidateToFullTree(activeTurn.runId);
          const godotBin = await godotManager.resolveGodotBinaryPath();
          if (godotBin) {
            const precheck = await godotManager.runHeadlessSmokeCheck({
              projectId: project.id,
              workspaceRoot: project.workspacePath,
              ...(input.projectRoot ? { projectRoot: input.projectRoot } : {}),
              ...(input.scenePath ? { scenePath: input.scenePath } : {}),
              frames: 20,
              workspaceScope: `candidate:${activeTurn.runId}`,
            });
            if (!precheck.ok) {
              return jsonTextResult({
                started: false,
                error: "Godot preview preflight failed with runtime/parse errors. Fix these before finishing:",
                errors: precheck.errors,
                output: precheck.output,
              });
            }
          }
          turnHooks?.onDeferredMainPreviewRequested?.({
            projectId: project.id,
            ...(input.projectRoot ? { projectRoot: input.projectRoot } : {}),
            ...(input.scenePath ? { scenePath: input.scenePath } : {}),
            detached: input.detached === true,
          });
          return jsonTextResult({
            started: true,
            stagedForMainViewport: true,
            detail:
              "Candidate scene passed Godot preflight and will launch automatically in the live studio viewport as soon as this turn commits.",
          });
        }

        const status = await godotManager.startPreview({
          projectId: project.id,
          workspaceRoot: project.workspacePath,
          ...(input.projectRoot ? { projectRoot: input.projectRoot } : {}),
          ...(input.scenePath ? { scenePath: input.scenePath } : {}),
          detached: input.detached === true,
        });
        return jsonTextResult(status);
      },
    }),

    defineTool({
      name: "godot_stop_preview",
      label: "Stop Godot Preview",
      description: "Stop the running Godot 4.6 game preview child process for this project.",
      parameters: Type.Object({}),
      execute: async (_toolCallId, _input, signal) => {
        signal?.throwIfAborted();
        const status = await godotManager.stopPreview(project.id);
        return jsonTextResult(status);
      },
    }),

    defineTool({
      name: "godot_run_headless_check",
      label: "Run Godot Headless Check",
      description:
        "Run a fast windowless Godot 4.6 smoke check (--headless --quit-after N frames) to catch GDScript parse errors, missing UIDs, or _ready() null references without flashing windows.",
      parameters: Type.Object({
        projectRoot: Type.Optional(
          Type.String({
            description:
              "Optional folder containing project.godot; defaults to the project workspace.",
          }),
        ),
        scenePath: Type.Optional(
          Type.String({ description: "Optional res:// scene path to smoke-test." }),
        ),
        frames: Type.Optional(
          Type.Integer({
            minimum: 1,
            maximum: 600,
            description: "Frames to simulate before quitting (default 60).",
          }),
        ),
      }),
      execute: async (_toolCallId, input, signal) => {
        signal?.throwIfAborted();
        if (!isProjectTrustedToRun(project)) {
          throw new Error(
            "Security block: Untrusted workspace cannot run Godot headless check (@tool / GDExtension protection).",
          );
        }
        const activeTurn = turnHooks?.orchestrator?.findActiveTurnByCandidatePath(
          project.id,
          project.workspacePath,
        );
        if (activeTurn) {
          await turnHooks!.orchestrator!.promoteTurnCandidateToFullTree(activeTurn.runId);
        }
        const result = await godotManager.runHeadlessSmokeCheck({
          projectId: project.id,
          workspaceRoot: project.workspacePath,
          ...(input.projectRoot ? { projectRoot: input.projectRoot } : {}),
          ...(input.scenePath ? { scenePath: input.scenePath } : {}),
          frames: input.frames ?? 60,
          ...(activeTurn ? { workspaceScope: `candidate:${activeTurn.runId}` } : {}),
        });
        return jsonTextResult(result);
      },
    }),

    defineTool({
      name: "godot_capture_frame",
      label: "Capture Godot Frame",
      description:
        "Capture a lossless PNG screenshot directly from the running Godot 4.6 preview viewport via the runtime probe.",
      parameters: Type.Object({}),
      execute: async (_toolCallId, _input, signal) => {
        signal?.throwIfAborted();
        const pngBase64 = await godotManager.capturePreviewFramePngBase64(project.id);
        if (!pngBase64) {
          return jsonTextResult({
            captured: false,
            reason: "No active Godot preview frame available. Call godot_run_preview first.",
          });
        }
        return {
          content: [
            { type: "text" as const, text: "Captured Godot 4.6 preview frame." },
            { type: "image" as const, data: pngBase64, mimeType: "image/png" },
          ],
          details: { captured: true },
        };
      },
    }),

    defineTool({
      name: "godot_inspect_scene",
      label: "Inspect Godot Scene",
      description:
        "Parse a Godot 4 .tscn scene file (ext_resources, node hierarchy, types, attached scripts, properties), or set runtime=true to inspect live scene-tree node positions, velocities, animations, and script properties.",
      parameters: Type.Object({
        scenePath: Type.Optional(
          Type.String({
            description:
              "Scene path such as 'res://main.tscn' when inspecting a .tscn file (defaults to 'res://main.tscn').",
          }),
        ),
        projectRoot: Type.Optional(
          Type.String({
            description:
              "Optional folder containing project.godot; defaults to the project workspace.",
          }),
        ),
        runtime: Type.Optional(
          Type.Boolean({
            description:
              "When true, inspect live runtime nodes from the running Godot preview instead of parsing disk .tscn.",
          }),
        ),
        nodePath: Type.Optional(
          Type.String({ description: "Optional scene-relative node path when runtime=true." }),
        ),
        maxDepth: Type.Optional(
          Type.Integer({
            minimum: 1,
            maximum: 12,
            description: "Maximum hierarchy depth when runtime=true (default 4).",
          }),
        ),
      }),
      execute: async (_toolCallId, input, signal) => {
        signal?.throwIfAborted();
        if (input.runtime) {
          const snapshot = await godotManager.inspectRuntimeState({
            projectId: project.id,
            ...(input.nodePath ? { nodePath: input.nodePath } : {}),
            ...(input.maxDepth !== undefined ? { maxDepth: input.maxDepth } : {}),
          });
          return jsonTextResult(snapshot);
        }
        const parsed = await godotManager.inspectSceneTree({
          workspaceRoot: project.workspacePath,
          ...(input.projectRoot ? { projectRoot: input.projectRoot } : {}),
          scenePath: input.scenePath ?? "res://main.tscn",
        });
        return jsonTextResult(parsed);
      },
    }),

    defineTool({
      name: "godot_mutate_scene",
      label: "Mutate Godot Scene",
      description:
        "Safely mutate a Godot 4 .tscn scene (add_node, remove_node, set_property, attach_script) with dual-channel conflict routing: applies via external Godot EditorUndoRedoManager in memory if open, or writes atomically to disk.",
      parameters: Type.Object({
        scenePath: Type.String({
          minLength: 1,
          description: "Target scene path such as 'res://main.tscn'.",
        }),
        projectRoot: Type.Optional(
          Type.String({
            description:
              "Optional folder containing project.godot; defaults to the project workspace.",
          }),
        ),
        operations: Type.Array(sceneOperationSchema, {
          minItems: 1,
          maxItems: 100,
          description: "Ordered scene node operations.",
        }),
      }),
      execute: async (_toolCallId, input, signal) => {
        signal?.throwIfAborted();
        const normalizedOps: SceneNodeOperation[] = input.operations.map((op) => {
          switch (op.op) {
            case "add_node":
              return {
                op: "add_node",
                ...(op.parent_path ? { parent_path: op.parent_path } : {}),
                node_name: op.node_name ?? "NewNode",
                node_type: op.node_type ?? "Node2D",
                ...(op.properties ? { properties: op.properties } : {}),
              };
            case "remove_node":
              return {
                op: "remove_node",
                node_path: op.node_path ?? "",
              };
            case "set_property":
              return {
                op: "set_property",
                node_path: op.node_path ?? ".",
                property: op.property ?? "",
                value: op.value ?? "",
              };
            case "attach_script":
              return {
                op: "attach_script",
                node_path: op.node_path ?? ".",
                script_path: op.script_path ?? "",
              };
          }
        });
        const result = await godotManager.mutateScene({
          projectId: project.id,
          workspaceRoot: project.workspacePath,
          ...(input.projectRoot ? { projectRoot: input.projectRoot } : {}),
          scenePath: input.scenePath,
          operations: normalizedOps,
        });
        return jsonTextResult(result);
      },
    }),

    defineTool({
      name: "godot_assert_playtest",
      label: "Playtest & Assert Godot Game",
      description:
        "Execute gameplay input steps (actions, keys, mouse clicks, timed waits) inside the running Godot 4.6 preview without stealing OS focus, auto-release held keys, evaluate runtime node assertions, check for zero new errors, and capture a PNG frame.",
      parameters: Type.Object({
        steps: Type.Array(playtestStepSchema, {
          minItems: 1,
          maxItems: 64,
        }),
        assertions: Type.Optional(
          Type.Array(playtestAssertionSchema, {
            maxItems: 32,
          }),
        ),
        captureFrameAfter: Type.Optional(
          Type.Boolean({
            description: "Attach a lossless PNG screenshot after steps finish (default true).",
          }),
        ),
      }),
      execute: async (_toolCallId, input, signal) => {
        signal?.throwIfAborted();
        const normalizedSteps: GodotPlaytestStep[] = input.steps.map((step) => {
          switch (step.kind) {
            case "action":
              return {
                kind: "action",
                action: step.action ?? "",
                ...(step.pressed !== undefined ? { pressed: step.pressed } : {}),
                ...(step.durationMs !== undefined ? { durationMs: step.durationMs } : {}),
              };
            case "key":
              return {
                kind: "key",
                keycode: step.keycode ?? "",
                ...(step.pressed !== undefined ? { pressed: step.pressed } : {}),
                ...(step.durationMs !== undefined ? { durationMs: step.durationMs } : {}),
              };
            case "mouse_click":
              return {
                kind: "mouse_click",
                x: step.x ?? 0,
                y: step.y ?? 0,
                ...(step.button ? { button: step.button } : {}),
                ...(step.durationMs !== undefined ? { durationMs: step.durationMs } : {}),
              };
            case "wait":
              return {
                kind: "wait",
                durationMs: step.durationMs ?? 100,
              };
          }
        });
        const assertions = (input.assertions ?? []) as readonly GodotPlaytestAssertion[];
        const activeTurn = turnHooks?.orchestrator?.findActiveTurnByCandidatePath(
          project.id,
          project.workspacePath,
        );
        const scope = activeTurn ? (`candidate:${activeTurn.runId}` as const) : ("main" as const);
        let autoStartedCandidatePreview = false;

        if (activeTurn) {
          await turnHooks!.orchestrator!.promoteTurnCandidateToFullTree(activeTurn.runId);
          const curStatus = await godotManager.getStatus(project.id, scope);
          if (!curStatus.playtestBridgeConnected && curStatus.godotBinaryAvailable) {
            await godotManager.startPreview({
              projectId: project.id,
              workspaceRoot: project.workspacePath,
              mode: "stream",
              workspaceScope: scope,
            });
            autoStartedCandidatePreview = true;
          }
        }

        try {
          const result = await godotManager.runPlaytestSteps({
            projectId: project.id,
            steps: normalizedSteps,
            assertions,
            captureFrameAfter: input.captureFrameAfter !== false,
            workspaceScope: scope,
          });
          const { capturedFramePngBase64, ...summary } = result;
          if (capturedFramePngBase64) {
            return {
              content: [
                { type: "text" as const, text: JSON.stringify(summary, null, 2) },
                { type: "image" as const, data: capturedFramePngBase64, mimeType: "image/png" },
              ],
              details: summary,
            };
          }
          return jsonTextResult(summary);
        } finally {
          if (autoStartedCandidatePreview && activeTurn) {
            await godotManager.disposeCandidateScope(project.id, activeTurn.runId).catch(() => undefined);
          }
        }
      },
    }),

    defineTool({
      name: "godot_get_diagnostics",
      label: "Read Godot Diagnostics",
      description:
        "Read recent Godot 4.6 stdout, stderr, and GDScript stack traces from this project's session.",
      parameters: Type.Object({
        limit: Type.Optional(
          Type.Integer({
            minimum: 1,
            maximum: 500,
            description: "Maximum diagnostic entries to return (default 80).",
          }),
        ),
      }),
      execute: async (_toolCallId, input, signal) => {
        signal?.throwIfAborted();
        const entries = godotManager.getDiagnostics(project.id, input.limit ?? 80);
        return jsonTextResult({ entries });
      },
    }),
  ];

  return definitions.map((definition) => ({
    definition,
    readOnlySafe: GODOT_READONLY_TOOL_NAMES.has(definition.name),
  }));
}
