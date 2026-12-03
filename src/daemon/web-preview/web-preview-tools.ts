// 面向内置 Pi 与全部 BYOS CLI 统一暴露的 Web / WebGL 预览控制与 game_use 自动化试玩工具集
import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { ProjectState } from "../../shared/contracts.js";
import type { WebPlaytestStep } from "../../shared/web-preview.js";
import type { RegisteredMeowaTool } from "../mcp/mcp-hub.js";
import type { WebPreviewManager } from "./web-preview-service.js";

const webStepSchema = Type.Object({
  kind: Type.Union([
    Type.Literal("click"),
    Type.Literal("key"),
    Type.Literal("type"),
    Type.Literal("wait"),
    Type.Literal("evaluate"),
  ]),
  selector: Type.Optional(
    Type.String({ description: "Optional CSS selector for click or type." }),
  ),
  x: Type.Optional(Type.Number({ description: "Viewport X coordinate for click." })),
  y: Type.Optional(Type.Number({ description: "Viewport Y coordinate for click." })),
  key: Type.Optional(
    Type.String({ description: "Key identifier when kind is 'key', e.g. 'Space', 'ArrowRight'." }),
  ),
  text: Type.Optional(Type.String({ description: "Text value when kind is 'type'." })),
  durationMs: Type.Optional(
    Type.Number({
      minimum: 0,
      maximum: 15_000,
      description: "Duration in milliseconds for wait or key hold.",
    }),
  ),
  expression: Type.Optional(
    Type.String({
      description: "JavaScript expression evaluated inside the game page when kind is 'evaluate'.",
    }),
  ),
});

function jsonResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
    details: payload,
  };
}

export function createWebPreviewRegisteredTools(
  project: ProjectState,
  webPreviews: WebPreviewManager,
): RegisteredMeowaTool[] {
  return [
    {
      readOnlySafe: false,
      definition: defineTool({
        name: "web_preview_start",
        label: "Start Web / WebGL Preview",
        description:
          "Start or restart the local loopback Web / HTML5 / Godot WebGL preview server and diagnostic proxy for this project.",
        parameters: Type.Object({
          directory: Type.Optional(
            Type.String({
              description:
                "Optional relative static folder to serve (e.g. 'build/web' for Godot WebGL exports).",
            }),
          ),
          coopCoep: Type.Optional(
            Type.Boolean({
              description:
                "Enable Cross-Origin-Opener-Policy / Cross-Origin-Embedder-Policy headers (only needed for multi-threaded SharedArrayBuffer builds; default false).",
            }),
          ),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          const status = await webPreviews.startPreview(project, {
            ...(input.directory ? { directory: input.directory } : {}),
            coopCoep: input.coopCoep === true,
          });
          return jsonResult(status);
        },
      }),
    },
    {
      readOnlySafe: false,
      definition: defineTool({
        name: "web_preview_stop",
        label: "Stop Web Preview",
        description: "Stop the running Web / WebGL preview server for this project.",
        parameters: Type.Object({}),
        execute: async (_callId, _input, signal) => {
          signal?.throwIfAborted();
          return jsonResult(await webPreviews.stopPreview(project.id));
        },
      }),
    },
    {
      readOnlySafe: true,
      definition: defineTool({
        name: "web_preview_diagnostics",
        label: "Read Web Preview Diagnostics",
        description:
          "Read captured browser console.error, uncaught runtime exceptions, HTTP load failures, and build stderr from the Web preview.",
        parameters: Type.Object({
          limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          return jsonResult({
            status: webPreviews.getStatus(project.id),
            diagnostics: webPreviews.getDiagnostics(project.id, input.limit ?? 80),
          });
        },
      }),
    },
    {
      readOnlySafe: false,
      definition: defineTool({
        name: "game_use",
        label: "Playtest Web Game (game_use)",
        description:
          "Automate interactive playtesting of a Web / Canvas / Three.js / Godot WebGL game: dispatch clicks, key presses, text input, waits, or JS state inspection, verify zero runtime/console errors, and capture a PNG frame.",
        parameters: Type.Object({
          steps: Type.Optional(
            Type.Array(webStepSchema, {
              maxItems: 48,
              description: "Ordered playtest steps to run inside the previewed web game.",
            }),
          ),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          const normalizedSteps: WebPlaytestStep[] = (input.steps ?? []).map((s) => {
            switch (s.kind) {
              case "click":
                return {
                  kind: "click",
                  ...(s.selector ? { selector: s.selector } : {}),
                  ...(s.x !== undefined ? { x: s.x } : {}),
                  ...(s.y !== undefined ? { y: s.y } : {}),
                };
              case "key":
                return {
                  kind: "key",
                  key: s.key ?? "Space",
                  ...(s.durationMs !== undefined ? { durationMs: s.durationMs } : {}),
                };
              case "type":
                return {
                  kind: "type",
                  ...(s.selector ? { selector: s.selector } : {}),
                  text: s.text ?? "",
                };
              case "wait":
                return {
                  kind: "wait",
                  durationMs: s.durationMs ?? 150,
                };
              case "evaluate":
                return {
                  kind: "evaluate",
                  expression: s.expression ?? "document.title",
                };
            }
          });

          const result = await webPreviews.runPlaytest(project, normalizedSteps);
          const { screenshotPngBase64, ...summary } = result;
          if (screenshotPngBase64) {
            return {
              content: [
                { type: "text" as const, text: JSON.stringify(summary, null, 2) },
                { type: "image" as const, data: screenshotPngBase64, mimeType: "image/png" },
              ],
              details: summary,
            };
          }
          return jsonResult(summary);
        },
      }),
    },
  ];
}
