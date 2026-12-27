// 面向内置 Pi 与全部 BYOS CLI 统一暴露的个人素材库检索与项目物化投放 MCP 工具集
// 隐私与安全红线：
// 1. meowa_library_search 仅返回脱敏元数据（不含本机绝对路径），在只读与 Plan 模式下可用；
// 2. meowa_library_materialize 仅在已信任项目开放（readOnlySafe: false），写入走 WorkspaceWriteCoordinator 并自动计入当前回合 Checkpoint。

import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { ProjectState } from "../../shared/contracts.js";
import type { RegisteredMeowaTool } from "../mcp/mcp-hub.js";
import type { PersonalLibraryService } from "./library-service.js";

function jsonResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
    details: payload,
  };
}

export function createPersonalLibraryRegisteredTools(
  project: ProjectState,
  libraryService: PersonalLibraryService,
): RegisteredMeowaTool[] {
  return [
    {
      readOnlySafe: true,
      definition: defineTool({
        name: "meowa_library_search",
        label: "Search Personal Asset Library",
        description:
          "Search the user's local-first Personal Asset Library for reusable sprites, animated sprite-frames, music, and SFX across projects. Returns metadata only.",
        parameters: Type.Object({
          query: Type.Optional(
            Type.String({
              description: "Optional keyword matching title, tags, source project, or prompt.",
            }),
          ),
          kind: Type.Optional(
            Type.Union(
              [
                Type.Literal("all"),
                Type.Literal("image"),
                Type.Literal("sprite-frames"),
                Type.Literal("audio"),
              ],
              { description: "Optional asset kind filter (defaults to 'all')." },
            ),
          ),
          tag: Type.Optional(Type.String({ description: "Optional exact tag filter." })),
          limit: Type.Optional(
            Type.Number({
              minimum: 1,
              maximum: 100,
              description: "Maximum number of items to return (defaults to 30).",
            }),
          ),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          const max = Math.min(100, Math.max(1, Math.round(input.limit ?? 30)));
          const items = libraryService.store
            .listItems({
              kind: input.kind ?? "all",
              query: input.query,
              tag: input.tag,
            })
            .slice(0, max)
            .map((item) => ({
              id: item.id,
              kind: item.kind,
              title: item.title,
              tags: item.tags,
              revision: item.revision,
              meta: item.meta,
              origin: item.provenance.origin,
              ...(item.provenance.sourceProjectName
                ? { sourceProjectName: item.provenance.sourceProjectName }
                : {}),
              ...(item.provenance.promptExcerpt
                ? { promptExcerpt: item.provenance.promptExcerpt }
                : {}),
            }));

          return jsonResult({
            count: items.length,
            items,
          });
        },
      }),
    },
    {
      readOnlySafe: false,
      definition: defineTool({
        name: "meowa_library_materialize",
        label: "Materialize Personal Library Asset into Project",
        description:
          "Copy an asset (image, sprite-frames with Godot 4.6 SpriteFrames .tres, or audio) from the Personal Asset Library into the current game project workspace (and optionally onto the InfiniteCanvas).",
        parameters: Type.Object({
          itemId: Type.String({
            description: "Library item ID returned by meowa_library_search.",
          }),
          targetSubdir: Type.Optional(
            Type.String({
              description:
                "Optional workspace subdirectory (defaults to 'assets/sprites' or 'assets/audio').",
            }),
          ),
          placeOnBoard: Type.Optional(
            Type.Boolean({
              description: "Whether to also place a bound node on the InfiniteCanvas board.",
            }),
          ),
          boardId: Type.Optional(
            Type.String({ description: "Canvas board ID when placeOnBoard is true (default 'main')." }),
          ),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          const res = await libraryService.materializeToProject(
            project.id,
            {
              itemId: input.itemId,
              targetSubdir: input.targetSubdir,
              placeOnBoard: input.placeOnBoard,
              boardId: input.boardId,
            },
            {
              // 在 Agent 回合内调用时，由对话回合前后的快照捕获即可，不额外切分独立直接保存修订
              recordDirectRevision: false,
            },
          );
          return jsonResult({
            ok: true,
            itemId: res.item.id,
            kind: res.item.kind,
            title: res.item.title,
            primaryRelativePath: res.primaryRelativePath,
            materializedPaths: res.materializedPaths,
            deduplicated: res.deduplicated,
            ...(res.addedElementId ? { addedCanvasElementId: res.addedElementId } : {}),
          });
        },
      }),
    },
  ];
}
