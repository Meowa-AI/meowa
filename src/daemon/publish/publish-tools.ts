// M6 面向内置 Pi 与全部 BYOS CLI 暴露的客户端云存档排行榜 SDK 注入（game_sdk_setup）与本地打包（game_export_package）MCP 工具
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { ProjectState } from "../../shared/contracts.js";
import type { ExportTargetKind } from "../../shared/publish-contract.js";
import type { RegisteredMeowaTool } from "../mcp/mcp-hub.js";
import { resolveBundledResourcePath } from "../infra/resource-paths.js";
import type { WorkspaceWriteCoordinator } from "../workspace/write-coordinator.js";
import type { GameExportPackager } from "./exporter.js";

export function createPublishAndSdkRegisteredTools(
  project: ProjectState,
  deps: {
    readonly repositoryRoot: string;
    readonly coordinator: WorkspaceWriteCoordinator;
    readonly exporter: GameExportPackager;
  },
): RegisteredMeowaTool[] {
  return [
    {
      readOnlySafe: false,
      definition: defineTool({
        name: "game_sdk_setup",
        label: "Install Meowa Game SDK (Cloud Saves & Leaderboards)",
        description:
          "Install @meowa/game-sdk (for Web games) or addons/meowa_sdk/MeowaSDK.gd (for Godot 4.6 games) into the project workspace to enable player tickets, optimistic-concurrency cloud saves (ifVersion), and arcade leaderboards.",
        parameters: Type.Object({
          target: Type.Optional(
            Type.Union([Type.Literal("auto"), Type.Literal("web"), Type.Literal("godot")]),
          ),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          const mode =
            input.target && input.target !== "auto"
              ? input.target
              : project.engineKind === "web"
                ? "web"
                : "godot";

          const written: string[] = [];
          if (mode === "godot") {
            const addonDir = resolveBundledResourcePath(
              deps.repositoryRoot,
              "godot-addon",
              "meowa_sdk",
            );
            const cfg = await readFile(path.join(addonDir, "plugin.cfg"), "utf8");
            const gd = await readFile(path.join(addonDir, "MeowaSDK.gd"), "utf8");
            const res = await deps.coordinator.writeBatchAtomically(project.workspacePath, [
              { relativePath: "addons/meowa_sdk/plugin.cfg", content: cfg },
              { relativePath: "addons/meowa_sdk/MeowaSDK.gd", content: gd },
            ]);
            written.push(...res.writtenPaths);
          } else {
            const sdkSrcPath = path.join(
              deps.repositoryRoot,
              "packages",
              "game-sdk",
              "dist",
              "index.js",
            );
            const fallbackTsPath = path.join(
              deps.repositoryRoot,
              "packages",
              "game-sdk",
              "src",
              "index.ts",
            );
            const sourceText = existsSync(sdkSrcPath)
              ? await readFile(sdkSrcPath, "utf8")
              : await readFile(fallbackTsPath, "utf8");
            const targetRel = existsSync(sdkSrcPath)
              ? "sdk/meowa-game-sdk.js"
              : "sdk/meowa-game-sdk.ts";
            const res = await deps.coordinator.writeBatchAtomically(project.workspacePath, [
              { relativePath: targetRel, content: sourceText },
            ]);
            written.push(...res.writtenPaths);
          }

          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify({ ok: true, mode, writtenPaths: written }, null, 2),
              },
            ],
            details: { writtenPaths: written },
          };
        },
      }),
    },
    {
      readOnlySafe: false,
      definition: defineTool({
        name: "game_export_package",
        label: "Export & Audit Game Release Archive",
        description:
          "Audit project files against the security allowlist (blocking Service Workers, allowing .wasm/.pck) and build a deterministic release ZIP package.",
        parameters: Type.Object({
          target: Type.Union([
            Type.Literal("web-zip"),
            Type.Literal("godot-web"),
            Type.Literal("godot-desktop"),
          ]),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          const result = await deps.exporter.exportProjectPackage(
            project,
            input.target as ExportTargetKind,
          );
          return {
            content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
            details: result,
          };
        },
      }),
    },
  ];
}
