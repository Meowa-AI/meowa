// 面向内置 Pi 与全部 BYOS CLI 统一暴露的同源画布读写、像素质检修复与无头 Godot 资源烘焙 MCP 工具集
import { readFile } from "node:fs/promises";
import path from "node:path";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
  bakeLocalVfxFrames,
  compileRgbaFramesToGodotResFiles,
  computeOpaqueBoundsRgba,
  decodePngBytesToRgba,
  encodeRgbaToPngBytes,
  generateNormalMapRgba,
  removeBackgroundLocalRgba,
  splitSpriteComponentsRgba,
  type LocalRemoveBgMode,
  type LocalVfxPresetKind,
  type SfxSynthPreset,
} from "@meowa/godot-exporters";
import type {
  CanonicalCanvasElement,
  GameDataTableDocument,
} from "../../shared/canvas-contract.js";
import type { ProjectState } from "../../shared/contracts.js";
import type { RegisteredMeowaTool } from "../mcp/mcp-hub.js";
import {
  assertRealPathInsideWorkspace,
  type WorkspaceWriteCoordinator,
} from "../workspace/write-coordinator.js";
import type { CanvasWorkspaceService } from "./canvas-service.js";

function jsonResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
    details: payload,
  };
}

export function createCanvasRegisteredTools(
  project: ProjectState,
  canvasService: CanvasWorkspaceService,
  coordinator?: WorkspaceWriteCoordinator,
): RegisteredMeowaTool[] {
  return [
    {
      readOnlySafe: true,
      definition: defineTool({
        name: "canvas_read_board",
        label: "Read Infinite Canvas Board",
        description:
          "Read the Canonical InfiniteCanvas board (.meowa/canvas/boards/<boardId>.json), including placed GDD document cards, balance data tables, sprites, audio, UI layouts, and scene entry cards.",
        parameters: Type.Object({
          boardId: Type.Optional(Type.String({ description: "Board ID (defaults to 'main')." })),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          const board = await canvasService.getBoard(project, input.boardId ?? "main", {
            readOnly: true,
          });
          return jsonResult(board);
        },
      }),
    },
    {
      readOnlySafe: true,
      definition: defineTool({
        name: "canvas_read_document",
        label: "Read Bound GDD Markdown Document",
        description:
          "Read a workspace-bound Markdown game design document (such as 'design/gdd.md') along with its SHA-256 revision.",
        parameters: Type.Object({
          relativePath: Type.String({
            description: "Workspace-relative Markdown path, e.g. 'design/gdd.md'.",
          }),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          return jsonResult(await canvasService.readBoundDocument(project, input.relativePath));
        },
      }),
    },
    {
      readOnlySafe: false,
      definition: defineTool({
        name: "canvas_write_document",
        label: "Write Bound GDD Markdown Document",
        description:
          "Atomically write a workspace-bound Markdown game design document and synchronize its InfiniteCanvas preview excerpt.",
        parameters: Type.Object({
          relativePath: Type.String({
            description: "Workspace-relative Markdown path, e.g. 'design/gdd.md'.",
          }),
          content: Type.String({ description: "Full Markdown text." }),
          expectedSha256: Type.Optional(Type.String()),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          return jsonResult(
            await canvasService.writeBoundDocument({
              project,
              relativePath: input.relativePath,
              content: input.content,
              expectedSha256: input.expectedSha256,
            }),
          );
        },
      }),
    },
    {
      readOnlySafe: true,
      definition: defineTool({
        name: "canvas_read_table",
        label: "Read Bound Game Balance Table",
        description:
          "Read a structured game balance data table ('data/*.table.json') and its SHA-256 hash.",
        parameters: Type.Object({
          relativePath: Type.String({
            description: "Workspace-relative table path, e.g. 'data/enemies.table.json'.",
          }),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          return jsonResult(await canvasService.readBoundTable(project, input.relativePath));
        },
      }),
    },
    {
      readOnlySafe: false,
      definition: defineTool({
        name: "canvas_write_table",
        label: "Write Bound Game Balance Table & Derived CSV",
        description:
          "Atomically write a structured game balance table ('data/*.table.json') and optionally export its Godot keep-CSV companion.",
        parameters: Type.Object({
          relativePath: Type.String({
            description: "Workspace-relative table path, e.g. 'data/enemies.table.json'.",
          }),
          table: Type.Record(Type.String(), Type.Unknown()),
          derivedCsvPath: Type.Optional(Type.String()),
          expectedSha256: Type.Optional(Type.String()),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          return jsonResult(
            await canvasService.writeBoundTable({
              project,
              relativePath: input.relativePath,
              table: input.table as unknown as GameDataTableDocument,
              derivedCsvPath: input.derivedCsvPath,
              expectedSha256: input.expectedSha256,
            }),
          );
        },
      }),
    },
    {
      readOnlySafe: false,
      definition: defineTool({
        name: "canvas_upsert_elements",
        label: "Upsert Canvas Elements",
        description:
          "Add or update Canonical elements (image, document, table, scene-entry, audio, spine, ui, map, group) on the project's InfiniteCanvas board.",
        parameters: Type.Object({
          boardId: Type.Optional(Type.String({ description: "Board ID (defaults to 'main')." })),
          elements: Type.Array(Type.Record(Type.String(), Type.Unknown()), {
            minItems: 1,
            maxItems: 64,
          }),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          const board = await canvasService.getBoard(project, input.boardId ?? "main");
          const byId = new Map(board.elements.map((e) => [e.id, e]));
          for (const rawEl of input.elements) {
            const typed = rawEl as unknown as CanonicalCanvasElement;
            byId.set(typed.id, typed);
          }
          const saved = await canvasService.saveBoard(project, {
            ...board,
            elements: [...byId.values()],
          });
          return jsonResult({
            boardId: saved.board.id,
            revision: saved.board.revision,
            elementCount: saved.board.elements.length,
          });
        },
      }),
    },
    {
      readOnlySafe: false,
      definition: defineTool({
        name: "meowa_synth_retro_sfx",
        label: "Synthesize Retro 8-bit Game SFX",
        description:
          "Synthesize a lossless 16-bit PCM WAV game sound effect (jump, laser, coin, explosion, hit, powerup) via @meowa/godot-exporters and compile its Godot AudioStreamPlayer .tscn.",
        parameters: Type.Object({
          assetId: Type.String({ description: "Identifier such as 'sfx_jump' or 'sfx_coin'." }),
          preset: Type.Union([
            Type.Literal("jump"),
            Type.Literal("laser"),
            Type.Literal("explosion"),
            Type.Literal("coin"),
            Type.Literal("hit"),
            Type.Literal("powerup"),
          ]),
          seed: Type.Optional(Type.Integer()),
          durationMs: Type.Optional(Type.Integer({ minimum: 40, maximum: 5000 })),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          const res = await canvasService.saveSplitSourceAndCompile({
            project,
            assetId: input.assetId,
            manifest: {
              format: "audio-split",
              schemaVersion: 1,
              audioDoc: {
                format: "meowa-audio",
                version: 1,
                kind: "sfx",
                sourceMode: "synth",
                synth: {
                  preset: input.preset as SfxSynthPreset,
                  ...(input.seed !== undefined ? { seed: input.seed } : {}),
                  ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
                },
              },
            },
          });
          return jsonResult(res);
        },
      }),
    },
    {
      readOnlySafe: true,
      definition: defineTool({
        name: "meowa_check_pixel_art",
        label: "Check Pixel Art Grid & Quality",
        description:
          "Inspect a workspace PNG sprite for semi-transparent stray pixels, palette color count, isolated noise ratio, and baseline row alignment.",
        parameters: Type.Object({
          relativePath: Type.String({ description: "Workspace-relative PNG path, e.g. 'assets/sprites/hero.png'." }),
          expectedWidth: Type.Optional(Type.Integer()),
          expectedHeight: Type.Optional(Type.Integer()),
          maxColors: Type.Optional(Type.Integer()),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          return jsonResult(
            await canvasService.checkOrFixWorkspacePixelArt({
              project,
              relativePath: input.relativePath,
              applyFix: false,
              expectations: {
                ...(input.expectedWidth ? { width: input.expectedWidth } : {}),
                ...(input.expectedHeight ? { height: input.expectedHeight } : {}),
                ...(input.maxColors ? { maxColors: input.maxColors } : {}),
              },
            }),
          );
        },
      }),
    },
    {
      readOnlySafe: false,
      definition: defineTool({
        name: "meowa_fix_pixel_art",
        label: "Snap & Clean Pseudo-Pixel Art PNG",
        description:
          "Automatically detect pixel grid via 2D FFT + Sobel edge snapping, eliminate semi-transparent fringes, merge noisy near-colors, and write the clean pixel-perfect PNG.",
        parameters: Type.Object({
          relativePath: Type.String({ description: "Workspace-relative PNG path to clean in-place." }),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          return jsonResult(
            await canvasService.checkOrFixWorkspacePixelArt({
              project,
              relativePath: input.relativePath,
              applyFix: true,
            }),
          );
        },
      }),
    },
    {
      readOnlySafe: false,
      definition: defineTool({
        name: "meowa_local_remove_background",
        label: "Instant Local Background Removal (0 Credits)",
        description:
          "Remove solid, green-screen, magenta, or noisy alpha backgrounds from a workspace PNG locally in milliseconds with zero network latency or credit cost. Protects interior highlights in 'auto-edge-flood' mode and returns exact non-transparent collision bounds.",
        parameters: Type.Object({
          relativePath: Type.String({
            description: "Input workspace PNG path, e.g. 'assets/sprites/hero_raw.png'.",
          }),
          outputRelativePath: Type.Optional(
            Type.String({
              description: "Optional output PNG path (defaults to overwriting relativePath in-place).",
            }),
          ),
          mode: Type.Optional(
            Type.Union([
              Type.Literal("auto-edge-flood"),
              Type.Literal("chroma-key"),
              Type.Literal("alpha-clean"),
            ]),
          ),
          keyColorHex: Type.Optional(
            Type.String({
              description: "Optional target background hex color such as '#ffffff' or '#00b140'.",
            }),
          ),
          tolerance: Type.Optional(Type.Number({ minimum: 1, maximum: 180 })),
          feather: Type.Optional(Type.Number({ minimum: 0, maximum: 60 })),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          if (!coordinator) throw new Error("Workspace coordinator unavailable");
          const cleanIn = input.relativePath.replace(/\\/gu, "/").replace(/^\/+/u, "");
          const cleanOut = (input.outputRelativePath ?? cleanIn)
            .replace(/\\/gu, "/")
            .replace(/^\/+/u, "");
          const { targetFullPath } = await assertRealPathInsideWorkspace(
            project.workspacePath,
            cleanIn,
          );
          const decoded = await decodePngBytesToRgba(await readFile(targetFullPath));
          const removed = removeBackgroundLocalRgba(
            decoded.rgba,
            decoded.width,
            decoded.height,
            {
              mode: (input.mode ?? "auto-edge-flood") as LocalRemoveBgMode,
              ...(input.keyColorHex ? { keyColorHex: input.keyColorHex } : {}),
              ...(input.tolerance !== undefined ? { tolerance: input.tolerance } : {}),
              ...(input.feather !== undefined ? { feather: input.feather } : {}),
            },
          );
          const outPng = await encodeRgbaToPngBytes(removed.rgba, decoded.width, decoded.height);
          await coordinator.writeBatchAtomically(project.workspacePath, [
            { relativePath: cleanOut, content: outPng },
          ]);
          const opaqueBounds = computeOpaqueBoundsRgba(
            removed.rgba,
            decoded.width,
            decoded.height,
          );
          return jsonResult({
            ok: true,
            outputRelativePath: cleanOut,
            detectedBgHex: removed.detectedBgHex,
            removedPixels: removed.removedPixels,
            opaqueBounds,
          });
        },
      }),
    },
    {
      readOnlySafe: false,
      definition: defineTool({
        name: "meowa_local_split_sprite_components",
        label: "Instant Local Connected-Component Sprite Splitter",
        description:
          "Split a multi-item PNG sheet (icons, props, equipment, UI slices, projectiles) into standalone transparent PNG files locally via 8-connected component bounding boxes.",
        parameters: Type.Object({
          relativePath: Type.String({
            description: "Input transparent PNG sheet path, e.g. 'assets/sprites/items_sheet.png'.",
          }),
          targetSubdir: Type.Optional(
            Type.String({
              description: "Output folder for split PNGs (defaults to '<stem>_parts' next to input).",
            }),
          ),
          minPixelArea: Type.Optional(Type.Integer({ minimum: 4, maximum: 4096 })),
          gapMergePx: Type.Optional(Type.Integer({ minimum: 0, maximum: 32 })),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          if (!coordinator) throw new Error("Workspace coordinator unavailable");
          const cleanIn = input.relativePath.replace(/\\/gu, "/").replace(/^\/+/u, "");
          const { targetFullPath } = await assertRealPathInsideWorkspace(
            project.workspacePath,
            cleanIn,
          );
          const decoded = await decodePngBytesToRgba(await readFile(targetFullPath));
          const parts = splitSpriteComponentsRgba(decoded.rgba, decoded.width, decoded.height, {
            minPixelArea: input.minPixelArea ?? 24,
            gapMergePx: input.gapMergePx ?? 3,
          });
          const stem = path.basename(cleanIn, path.extname(cleanIn));
          const outDir = (
            input.targetSubdir ?? `${path.posix.dirname(cleanIn)}/${stem}_parts`
          )
            .replace(/\\/gu, "/")
            .replace(/^\.\/+|^\/+|\/+$/gu, "");

          const writes = [];
          const items = [];
          for (const part of parts) {
            const rel = `${outDir}/${stem}_${String(part.index + 1).padStart(2, "0")}.png`;
            const png = await encodeRgbaToPngBytes(part.rgba, part.width, part.height);
            writes.push({ relativePath: rel, content: png });
            items.push({
              index: part.index,
              relativePath: rel,
              resPath: `res://${rel}`,
              width: part.width,
              height: part.height,
              sourceBbox: part.bbox,
            });
          }
          if (writes.length > 0) {
            await coordinator.writeBatchAtomically(project.workspacePath, writes);
          }
          return jsonResult({
            ok: true,
            componentCount: items.length,
            items,
          });
        },
      }),
    },
    {
      readOnlySafe: false,
      definition: defineTool({
        name: "meowa_local_bake_combat_vfx",
        label: "Instant Local Combat VFX & 2D Normal Map Baker",
        description:
          "Locally synthesize combat VFX frame animations (sword-slash, hit-flash, afterimage, outline-glow, dissolve) into Godot 4.6 SpriteFrames (.tres) + PNG strip, or generate a tangent-space 2D normal map (_n.png) with zero cloud latency.",
        parameters: Type.Object({
          relativePath: Type.String({
            description: "Source workspace PNG sprite path.",
          }),
          effect: Type.Union([
            Type.Literal("sword-slash"),
            Type.Literal("hit-flash"),
            Type.Literal("afterimage"),
            Type.Literal("outline-glow"),
            Type.Literal("dissolve"),
            Type.Literal("normal-map"),
          ]),
          tintHex: Type.Optional(
            Type.String({ description: "Optional hex color tint such as '#38bdf8' or '#ef4444'." }),
          ),
          frameCount: Type.Optional(Type.Integer({ minimum: 4, maximum: 16 })),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          if (!coordinator) throw new Error("Workspace coordinator unavailable");
          const cleanIn = input.relativePath.replace(/\\/gu, "/").replace(/^\/+/u, "");
          const { targetFullPath } = await assertRealPathInsideWorkspace(
            project.workspacePath,
            cleanIn,
          );
          const decoded = await decodePngBytesToRgba(await readFile(targetFullPath));
          const stem = path.basename(cleanIn, path.extname(cleanIn));
          const parentDir = path.posix.dirname(cleanIn).replace(/^\.$/u, "assets/sprites");

          if (input.effect === "normal-map") {
            const normalRgba = generateNormalMapRgba(decoded.rgba, decoded.width, decoded.height);
            const normalPng = await encodeRgbaToPngBytes(normalRgba, decoded.width, decoded.height);
            const outRel = `${parentDir}/${stem}_n.png`;
            await coordinator.writeBatchAtomically(project.workspacePath, [
              { relativePath: outRel, content: normalPng },
            ]);
            return jsonResult({
              ok: true,
              effect: "normal-map",
              normalMapPath: outRel,
              resPath: `res://${outRel}`,
            });
          }

          const bakedFrames = bakeLocalVfxFrames(
            [{ width: decoded.width, height: decoded.height, durationMs: 75, rgba: decoded.rgba }],
            {
              preset: input.effect as LocalVfxPresetKind,
              ...(input.tintHex ? { tintHex: input.tintHex } : {}),
              frameCount: input.frameCount ?? 6,
            },
          );
          const animStem = `${stem}_${input.effect.replace(/-/gu, "_")}`;
          const compiled = await compileRgbaFramesToGodotResFiles({
            assetId: animStem,
            targetSubdir: parentDir,
            frames: bakedFrames,
            animated: true,
            sampling: "nearest",
            options: {
              animationName: "default",
              timingMode: "uniform",
              fps: 13,
              loop: input.effect === "outline-glow" || input.effect === "afterimage",
              autoplay: true,
              anchor: "center",
            },
          });
          await coordinator.writeBatchAtomically(
            project.workspacePath,
            compiled.map((o) => ({
              relativePath: o.relativeResPath.replace(/^res:\/\//iu, "").replace(/^\/+/u, ""),
              content: o.content,
            })),
          );
          return jsonResult({
            ok: true,
            effect: input.effect,
            frameCount: bakedFrames.length,
            compiledResPaths: compiled.map((c) => c.relativeResPath),
          });
        },
      }),
    },
  ];
}
