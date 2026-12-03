// 面向内置 Pi 与全部 BYOS CLI 统一暴露的 Meowa V2 云端资产管线与多源底图生成 MCP 工具集
import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type {
  BaseImageSourceKind,
  MeowaV2WorkflowKind,
} from "../../shared/cloud-v2-contract.js";
import type { ProjectState } from "../../shared/contracts.js";
import type { RegisteredMeowaTool } from "../mcp/mcp-hub.js";
import type { AssetMaterializer } from "./asset-materializer.js";
import type { MultiSourceImageRouter } from "./image-router.js";
import type { MeowaCloudAuthManager } from "./pkce-auth.js";

function jsonResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
    details: payload,
  };
}

export function createMeowaCloudRegisteredTools(
  project: ProjectState,
  deps: {
    readonly auth: MeowaCloudAuthManager;
    readonly materializer: AssetMaterializer;
    readonly imageRouter: MultiSourceImageRouter;
  },
): RegisteredMeowaTool[] {
  return [
    {
      readOnlySafe: true,
      definition: defineTool({
        name: "meowa_cloud_status",
        label: "Check Meowa Cloud Status & Credits",
        description:
          "Inspect Meowa Cloud connection state, remaining account credits, and recent V2 async asset jobs for this project.",
        parameters: Type.Object({}),
        execute: async (_callId, _input, signal) => {
          signal?.throwIfAborted();
          const account = await deps.auth.getStatus(false);
          const recentJobs = deps.materializer.listJobs(project.id).slice(0, 15);
          return jsonResult({ account, recentJobs });
        },
      }),
    },
    {
      readOnlySafe: false,
      definition: defineTool({
        name: "meowa_generate_base_image",
        label: "Generate Game Base Image",
        description:
          "Generate a concept sprite, icon, or background image via Meowa Cloud, Gemini (Nano Banana), GPT Image2, or Codex subscription, and write it into the project workspace.",
        parameters: Type.Object({
          prompt: Type.String({
            minLength: 2,
            description: "Detailed visual prompt for the game sprite, character, UI element, or background.",
          }),
          source: Type.Optional(
            Type.Union([
              Type.Literal("auto"),
              Type.Literal("meowa-cloud"),
              Type.Literal("byok-gemini"),
              Type.Literal("byok-openai"),
              Type.Literal("codex-subscription"),
            ]),
          ),
          targetRelativePath: Type.Optional(
            Type.String({
              description: "Optional relative path in workspace, e.g. 'assets/sprites/hero_raw.png'.",
            }),
          ),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          const res = await deps.imageRouter.generateBaseImage({
            projectId: project.id,
            workspacePath: project.workspacePath,
            prompt: input.prompt,
            source: (input.source ?? "auto") as BaseImageSourceKind,
            ...(input.targetRelativePath ? { targetRelativePath: input.targetRelativePath } : {}),
          });
          return jsonResult(res);
        },
      }),
    },
    {
      readOnlySafe: false,
      definition: defineTool({
        name: "meowa_process_v2_asset",
        label: "Run Meowa Cloud V2 Asset Pipeline",
        description:
          "Submit and materialize a Meowa Cloud V2 game asset workflow (pixelate, pixel-exact-generate, remove-background, spine-template, spine-reskin, sfx-generate, music-generate, tts-generate). Automatically uploads local input images via SHA-256 cache, waits for completion, verifies Content-Type, and writes final assets into the project workspace.",
        parameters: Type.Object({
          workflow: Type.Union([
            Type.Literal("pixelate"),
            Type.Literal("pixel-exact-generate"),
            Type.Literal("remove-background"),
            Type.Literal("spine-template"),
            Type.Literal("spine-reskin"),
            Type.Literal("sfx-generate"),
            Type.Literal("music-generate"),
            Type.Literal("tts-generate"),
          ]),
          localInputPath: Type.Optional(
            Type.String({
              description:
                "Optional workspace-relative input image path (e.g. 'assets/sprites/hero_raw.png') to upload and process.",
            }),
          ),
          prompt: Type.Optional(
            Type.String({
              description: "Prompt or text description for generation/reskin/audio/TTS workflows.",
            }),
          ),
          targetSubdir: Type.Optional(
            Type.String({
              description: "Target workspace subfolder (defaults to assets/sprites, assets/audio, or assets/spine).",
            }),
          ),
          baseFilename: Type.Optional(
            Type.String({
              description: "Base output filename without extension, e.g. 'hero_pixel'.",
            }),
          ),
          extraParams: Type.Optional(
            Type.Record(Type.String(), Type.Unknown(), {
              description: "Additional V2 endpoint parameters (e.g. gridSize, durationSeconds, templateId).",
            }),
          ),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          const payload: Record<string, unknown> = {
            ...(input.extraParams ?? {}),
            ...(input.prompt ? { prompt: input.prompt, text: input.prompt } : {}),
          };
          const materialized = await deps.materializer.runAndMaterializeV2Workflow({
            projectId: project.id,
            workspacePath: project.workspacePath,
            workflow: input.workflow as MeowaV2WorkflowKind,
            ...(input.localInputPath ? { localInputPath: input.localInputPath } : {}),
            payload,
            ...(input.targetSubdir ? { targetSubdir: input.targetSubdir } : {}),
            ...(input.baseFilename ? { baseFilename: input.baseFilename } : {}),
            signal,
          });
          return jsonResult({
            ok: true,
            workflow: input.workflow,
            files: materialized,
          });
        },
      }),
    },
  ];
}
