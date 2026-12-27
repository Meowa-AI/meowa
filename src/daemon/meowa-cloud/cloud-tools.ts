// 面向内置 Pi 与全部 BYOS CLI 统一暴露的 Meowa V2 云端资产管线、跨项目网页版历史画布资产检索/看图与一键入游戏编译 MCP 工具集
import { defineTool } from "@earendil-works/pi-coding-agent";
import {
  compileRgbaFramesToGodotResFiles,
  computeOpaqueBoundsRgba,
  decodePngBytesToRgba,
  encodeRgbaToPngBytes,
  pixelateLocalRgba,
  type OpaquePixelBounds,
  type RgbaAnimationFrame,
} from "@meowa/godot-exporters";
import { Type } from "typebox";
import type { CanonicalCanvasElement } from "../../shared/canvas-contract.js";
import type {
  BaseImageSourceKind,
  MeowaV2WorkflowKind,
} from "../../shared/cloud-v2-contract.js";
import type { ProjectState } from "../../shared/contracts.js";
import type { CanvasWorkspaceService } from "../canvas/canvas-service.js";
import type { RegisteredMeowaTool } from "../mcp/mcp-hub.js";
import type {
  AtomicFileWriteSpec,
  WorkspaceWriteCoordinator,
} from "../workspace/write-coordinator.js";
import type { AssetMaterializer } from "./asset-materializer.js";
import { isFetchableCloudMediaUrl } from "./cloud-canvas-normalizer.js";
import type { MultiSourceImageRouter } from "./image-router.js";
import type { LocalFirstCloudSyncEngine } from "./local-first-sync.js";
import type { MeowaCloudAuthManager } from "./pkce-auth.js";

function jsonResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
    details: payload,
  };
}

/** 生成 Godot 4.6 音频伴生 .import 循环控制配置，确保 BGM 无缝循环、SFX 绝不无限鬼畜重复 */
function buildGodotAudioLoopImportHint(mimeType: string, loop: boolean): string {
  const importer =
    mimeType === "audio/ogg"
      ? "oggvorbisstr"
      : mimeType === "audio/mpeg"
        ? "mp3"
        : "wav";
  if (importer === "wav") {
    return `[remap]\n\nimporter="wav"\ntype="AudioStreamWAV"\n\n[params]\n\nedit/loop_mode=${loop ? 1 : 0}\n`;
  }
  return `[remap]\n\nimporter="${importer}"\ntype="${importer === "mp3" ? "AudioStreamMP3" : "AudioStreamOggVorbis"}"\n\n[params]\n\nloop=${loop ? "true" : "false"}\n`;
}

export function createMeowaCloudRegisteredTools(
  project: ProjectState,
  deps: {
    readonly auth: MeowaCloudAuthManager;
    readonly materializer: AssetMaterializer;
    readonly imageRouter: MultiSourceImageRouter;
    readonly localFirstSync?: LocalFirstCloudSyncEngine;
    readonly canvasService?: CanvasWorkspaceService;
    readonly coordinator?: WorkspaceWriteCoordinator;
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
      readOnlySafe: true,
      definition: defineTool({
        name: "meowa_list_cloud_projects",
        label: "List User's Meowa Web Canvas Projects",
        description:
          "List the signed-in user's historical Meowa Web Canvas projects (with Local-First revision index and asset category counts) so you can reuse existing characters, sprites, animations, music, and SFX.",
        parameters: Type.Object({
          query: Type.Optional(
            Type.String({
              description: "Optional case-insensitive keyword to filter project titles.",
            }),
          ),
          refreshRemote: Type.Optional(
            Type.Boolean({
              description: "Force a remote sync-manifest check (defaults to false for 0ms local cache).",
            }),
          ),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          if (!deps.localFirstSync) {
            return jsonResult({ connected: false, projects: [] });
          }
          const list = await deps.localFirstSync.listCloudProjectsLocalFirst({
            forceRefresh: input.refreshRemote === true,
          });
          const kw = input.query?.trim().toLowerCase() ?? "";
          const filtered = kw
            ? list.filter((p) => p.title.toLowerCase().includes(kw) || p.id.toLowerCase().includes(kw))
            : list;
          return jsonResult({
            count: filtered.length,
            projects: filtered,
          });
        },
      }),
    },
    {
      readOnlySafe: true,
      definition: defineTool({
        name: "meowa_inspect_cloud_project",
        label: "Inspect Web Canvas Project Assets",
        description:
          "Read the structured asset inventory of a Meowa Web Canvas project, including sprites, frameGrid animations, character-reskin action packs, layered backgrounds, music/SFX durations, prompts, and group organization.",
        parameters: Type.Object({
          cloudProjectId: Type.String({
            minLength: 1,
            description: "Target cloud project ID from meowa_list_cloud_projects.",
          }),
          keyword: Type.Optional(
            Type.String({
              description: "Optional keyword filter matching element titles, groups, or prompts.",
            }),
          ),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          if (!deps.localFirstSync) {
            throw new Error("Local-First cloud sync engine is not active.");
          }
          const snap = await deps.localFirstSync.fetchOrLoadNormalizedCloudBoard(
            input.cloudProjectId,
            { warmAllMedia: false },
          );
          const groupTitleById = new Map<string, string>();
          for (const el of snap.board.elements) {
            if (el.type === "group" && el.title) {
              groupTitleById.set(el.id, el.title);
            }
          }

          const kw = input.keyword?.trim().toLowerCase() ?? "";
          const elementsSummary = snap.board.elements
            .filter((el) => el.type !== "group")
            .map((el) => {
              const groupTitle = el.parentGroupId ? groupTitleById.get(el.parentGroupId) : undefined;
              const baseInfo = {
                elementId: el.id,
                type: el.type,
                title: el.title ?? el.id,
                ...(groupTitle ? { groupTitle } : {}),
                ...(el.promptExcerpt ? { promptExcerpt: el.promptExcerpt } : {}),
                cachedInLocalCas: Boolean(el.localCasSha256),
              };
              if (el.type === "image") {
                return {
                  ...baseInfo,
                  mediaKind: el.media.kind,
                  width: el.media.naturalWidth,
                  height: el.media.naturalHeight,
                  sampling: el.presentation.sampling,
                  ...(el.media.frameGrid ? { frameGrid: el.media.frameGrid } : {}),
                };
              }
              if (el.type === "character-reskin-node") {
                const cr = el.payload.characterReskin as
                  | { actions?: Record<string, unknown> }
                  | undefined;
                return {
                  ...baseInfo,
                  actionNames: cr?.actions ? Object.keys(cr.actions) : [],
                };
              }
              if (el.type === "layered-image-node") {
                const li = el.payload.layeredImage as
                  | { layers?: Array<{ id?: string; name?: string; role?: string; visible?: boolean }> }
                  | undefined;
                return {
                  ...baseInfo,
                  layers: (li?.layers ?? []).map((l) => ({
                    id: l.id,
                    name: l.name,
                    role: l.role,
                    visible: l.visible,
                  })),
                };
              }
              if (el.type === "audio") {
                return {
                  ...baseInfo,
                  durationSeconds: el.payload.durationSeconds,
                  mimeType: el.payload.mimeType,
                };
              }
              return baseInfo;
            })
            .filter((item) => {
              if (!kw) return true;
              return JSON.stringify(item).toLowerCase().includes(kw);
            });

          return jsonResult({
            cloudProjectId: snap.cloudProjectId,
            title: snap.title,
            cloudRevision: snap.cloudRevision,
            elementCounts: snap.elementCounts,
            elements: elementsSummary,
          });
        },
      }),
    },
    {
      readOnlySafe: true,
      definition: defineTool({
        name: "meowa_preview_cloud_asset",
        label: "Visually Preview Web Canvas Sprite",
        description:
          "Fetch a sprite or image from a Meowa Web Canvas project (0ms from Local CAS if cached), compute its exact non-transparent hitbox (opaqueBounds), and return a compact visual preview image so you can verify facing direction, frame order, and background transparency.",
        parameters: Type.Object({
          cloudProjectId: Type.String({ minLength: 1 }),
          elementId: Type.String({ minLength: 1 }),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          if (!deps.localFirstSync) {
            throw new Error("Local-First cloud sync engine is not active.");
          }
          const snap = await deps.localFirstSync.fetchOrLoadNormalizedCloudBoard(
            input.cloudProjectId,
            { warmAllMedia: false },
          );
          const el = snap.board.elements.find((e) => e.id === input.elementId);
          if (!el) {
            throw new Error(`Element "${input.elementId}" not found in project "${input.cloudProjectId}".`);
          }
          const key =
            el.localCasSha256 ??
            el.cloudMediaUrl ??
            el.cloudThumbUrl ??
            (el.type === "image" ? el.media.cloudAssetId : undefined);
          if (!key) {
            throw new Error(`Element "${input.elementId}" has no visual media reference.`);
          }

          const media = await deps.localFirstSync.resolveOrFetchCloudMedia(key);
          if (media.mimeType !== "image/png") {
            return jsonResult({
              elementId: el.id,
              mimeType: media.mimeType,
              byteSize: media.bytes.byteLength,
              localCasSha256: media.sha256,
              note: "Non-PNG asset cached in Local CAS; use meowa_import_cloud_assets_to_game to materialize.",
            });
          }

          const decoded = await decodePngBytesToRgba(media.bytes);
          const opaqueBounds = computeOpaqueBoundsRgba(
            decoded.rgba,
            decoded.width,
            decoded.height,
          );
          // 对超过 256px 的大图缩略后再送入视觉模型上下文，严格保护 Token 与 20MiB 图像水位预算
          let previewPng = media.bytes;
          if (decoded.width > 256 || decoded.height > 256) {
            const shrunk = pixelateLocalRgba(decoded.rgba, decoded.width, decoded.height, {
              targetWidth: Math.min(256, decoded.width),
            });
            previewPng = Buffer.from(
              await encodeRgbaToPngBytes(shrunk.rgba, shrunk.width, shrunk.height),
            );
          }

          const metaSummary = {
            elementId: el.id,
            title: el.title ?? el.id,
            naturalWidth: decoded.width,
            naturalHeight: decoded.height,
            opaqueBounds,
            localCasSha256: media.sha256,
          };

          return {
            content: [
              { type: "text" as const, text: JSON.stringify(metaSummary, null, 2) },
              {
                type: "image" as const,
                mimeType: "image/png",
                data: previewPng.toString("base64"),
              },
            ],
            details: metaSummary,
          };
        },
      }),
    },
    {
      readOnlySafe: false,
      definition: defineTool({
        name: "meowa_import_cloud_assets_to_game",
        label: "Import Web Canvas Assets into Game Project",
        description:
          "Materialize sprites, spritesheets, character-reskin action packs, layered images, music (BGM), or SFX from any Meowa Web Canvas project into the active game workspace (0ms from Local CAS when cached). Automatically computes opaque collision bounds, compiles Godot 4.6 SpriteFrames (.tres) for frameGrid animations, and writes loop-safe Godot audio .import files.",
        parameters: Type.Object({
          items: Type.Array(
            Type.Object({
              cloudProjectId: Type.String({
                minLength: 1,
                description: "Source cloud canvas project ID.",
              }),
              elementId: Type.String({
                minLength: 1,
                description: "Element ID inside the cloud project.",
              }),
              targetSubdir: Type.Optional(
                Type.String({
                  description: "Optional workspace subfolder, e.g. 'assets/sprites/hero' or 'assets/audio'.",
                }),
              ),
              baseFilename: Type.Optional(
                Type.String({
                  description: "Optional clean filename stem without extension, e.g. 'player_idle'.",
                }),
              ),
              audioLoop: Type.Optional(
                Type.Boolean({
                  description: "For audio assets: true for BGM loops, false (default) for one-shot SFX.",
                }),
              ),
              compileForEngine: Type.Optional(
                Type.Union([Type.Literal("auto"), Type.Literal("raw")]),
              ),
            }),
            { minItems: 1, maxItems: 32 },
          ),
          alsoMountToCanvas: Type.Optional(
            Type.Boolean({
              description: "Also add imported asset cards onto the current project's main InfiniteCanvas (default true).",
            }),
          ),
        }),
        execute: async (_callId, input, signal) => {
          signal?.throwIfAborted();
          if (!deps.localFirstSync || !deps.coordinator) {
            throw new Error("Local-First sync or write coordinator is unavailable.");
          }

          const batchWrites: AtomicFileWriteSpec[] = [];
          const importedReport: Array<{
            readonly elementId: string;
            readonly title: string;
            readonly nodeType: string;
            readonly writtenPaths: readonly string[];
            readonly resPaths: readonly string[];
            readonly opaqueBounds?: OpaquePixelBounds;
            readonly localCasSha256?: string;
          }> = [];
          const canvasAdditions: CanonicalCanvasElement[] = [];

          for (const reqItem of input.items) {
            signal?.throwIfAborted();
            const snap = await deps.localFirstSync.fetchOrLoadNormalizedCloudBoard(
              reqItem.cloudProjectId,
              { warmAllMedia: false },
            );
            const el = snap.board.elements.find((e) => e.id === reqItem.elementId);
            if (!el) {
              throw new Error(
                `Element "${reqItem.elementId}" not found in cloud project "${reqItem.cloudProjectId}".`,
              );
            }

            const cleanBase =
              (reqItem.baseFilename ?? el.title ?? el.id)
                .replace(/[^a-zA-Z0-9_-]+/gu, "_")
                .replace(/^_+|_+$/gu, "")
                .slice(0, 48) || el.id;

            // 特判 1：网页版最新 character-reskin-node（一键将该角色全部动作槽位成套导入游戏目录！）
            if (el.type === "character-reskin-node") {
              const cr = el.payload.characterReskin as
                | {
                    actions?: Record<
                      string,
                      {
                        activeVersionIndex?: number;
                        versions?: Array<{ url?: string; assetUrl?: string }>;
                      }
                    >;
                  }
                | undefined;
              const subdir = (reqItem.targetSubdir ?? `assets/sprites/${cleanBase}`)
                .replace(/\\/gu, "/")
                .replace(/^\/+|\/+$/gu, "");
              const actionPaths: string[] = [];

              for (const [actionKey, slot] of Object.entries(cr?.actions ?? {})) {
                const versions = Array.isArray(slot?.versions) ? slot.versions : [];
                const idx = Math.max(
                  0,
                  Math.min(versions.length - 1, slot?.activeVersionIndex ?? versions.length - 1),
                );
                const ver = versions[idx];
                const url = ver?.url ?? ver?.assetUrl;
                if (!isFetchableCloudMediaUrl(url)) continue;
                const media = await deps.localFirstSync.resolveOrFetchCloudMedia(url);
                const ext = media.mimeType === "image/webp" ? ".webp" : ".png";
                const safeAction =
                  actionKey.replace(/[^a-zA-Z0-9_-]+/gu, "_").toLowerCase() || "action";
                const rel = `${subdir}/${cleanBase}_${safeAction}${ext}`;
                batchWrites.push({ relativePath: rel, content: media.bytes });
                actionPaths.push(rel);
              }

              importedReport.push({
                elementId: el.id,
                title: el.title ?? cleanBase,
                nodeType: el.type,
                writtenPaths: actionPaths,
                resPaths: actionPaths.map((p) => `res://${p}`),
              });
              continue;
            }

            // 特判 2：网页版 layered-image-node（一键将该多层场景的所有可见图层按序导入工程！）
            if (el.type === "layered-image-node") {
              const li = el.payload.layeredImage as
                | {
                    layers?: Array<{
                      id?: string;
                      name?: string;
                      visible?: boolean;
                      asset?: { url?: string };
                    }>;
                  }
                | undefined;
              const subdir = (reqItem.targetSubdir ?? `assets/sprites/${cleanBase}_layers`)
                .replace(/\\/gu, "/")
                .replace(/^\/+|\/+$/gu, "");
              const layerPaths: string[] = [];
              const visibleLayers = (li?.layers ?? []).filter((l) => l.visible !== false);

              for (let lIdx = 0; lIdx < visibleLayers.length; lIdx += 1) {
                const layer = visibleLayers[lIdx]!;
                const url = layer.asset?.url;
                if (!isFetchableCloudMediaUrl(url)) continue;
                const media = await deps.localFirstSync.resolveOrFetchCloudMedia(url);
                const ext = media.mimeType === "image/webp" ? ".webp" : ".png";
                const layerStem =
                  (layer.name ?? layer.id ?? `layer_${lIdx}`)
                    .replace(/[^a-zA-Z0-9_-]+/gu, "_")
                    .toLowerCase() || `layer_${lIdx}`;
                const rel = `${subdir}/${String(lIdx).padStart(2, "0")}_${layerStem}${ext}`;
                batchWrites.push({ relativePath: rel, content: media.bytes });
                layerPaths.push(rel);
              }

              importedReport.push({
                elementId: el.id,
                title: el.title ?? cleanBase,
                nodeType: el.type,
                writtenPaths: layerPaths,
                resPaths: layerPaths.map((p) => `res://${p}`),
              });
              continue;
            }

            // 常规单资产节点（image / audio / spine / animation-node 等）
            const mediaKey =
              el.localCasSha256 ??
              el.cloudMediaUrl ??
              (el.type === "image" ? el.media.cloudAssetId : undefined);
            if (!mediaKey) {
              throw new Error(`Element "${el.id}" does not carry a downloadable media reference.`);
            }

            const media = await deps.localFirstSync.resolveOrFetchCloudMedia(mediaKey);
            const compileAuto = (reqItem.compileForEngine ?? "auto") === "auto";
            const defaultSubdir =
              el.type === "audio"
                ? "assets/audio"
                : el.type === "spine"
                  ? "assets/spine"
                  : "assets/sprites";
            const subdir = (reqItem.targetSubdir ?? defaultSubdir)
              .replace(/\\/gu, "/")
              .replace(/^\/+|\/+$/gu, "");

            const ext =
              media.mimeType === "audio/wav"
                ? ".wav"
                : media.mimeType === "audio/ogg"
                  ? ".ogg"
                  : media.mimeType === "audio/mpeg"
                    ? ".mp3"
                    : media.mimeType === "image/webp"
                      ? ".webp"
                      : media.mimeType === "image/gif"
                        ? ".gif"
                        : media.mimeType === "application/zip"
                          ? ".zip"
                          : ".png";

            const primaryRel = `${subdir}/${cleanBase}${ext}`;
            const itemWritten: string[] = [primaryRel];
            batchWrites.push({ relativePath: primaryRel, content: media.bytes });

            let opaqueBounds: OpaquePixelBounds | undefined;

            // Godot / Web 引擎最后一公里自动编译适配
            if (el.type === "image" && media.mimeType === "image/png") {
              const decoded = await decodePngBytesToRgba(media.bytes);
              opaqueBounds = computeOpaqueBoundsRgba(decoded.rgba, decoded.width, decoded.height);

              if (
                compileAuto &&
                project.engineKind === "godot" &&
                el.media.frameGrid &&
                el.media.frameGrid.frameCount > 1 &&
                (el.media.frameGrid.columns > 1 || el.media.frameGrid.rows > 1)
              ) {
                // 自动切分精灵表并生成原版 Godot 4.6 原生 SpriteFrames (.tres)，Agent 直接挂载 AnimatedSprite2D 即可播放！
                const grid = el.media.frameGrid;
                const fw = Math.max(1, Math.floor(decoded.width / grid.columns));
                const fh = Math.max(1, Math.floor(decoded.height / grid.rows));
                const frames: RgbaAnimationFrame[] = [];
                const totalF = Math.min(grid.frameCount, grid.columns * grid.rows, 64);
                const durMs = Math.round(1000 / Math.max(1, grid.fps ?? 10));

                for (let f = 0; f < totalF; f += 1) {
                  const col = f % grid.columns;
                  const row = Math.floor(f / grid.columns);
                  const sub = new Uint8Array(fw * fh * 4);
                  for (let y = 0; y < fh; y += 1) {
                    const sStart = ((row * fh + y) * decoded.width + col * fw) * 4;
                    sub.set(decoded.rgba.subarray(sStart, sStart + fw * 4), y * fw * 4);
                  }
                  frames.push({ width: fw, height: fh, durationMs: durMs, rgba: sub });
                }

                const compiledGodot = await compileRgbaFramesToGodotResFiles({
                  assetId: cleanBase,
                  targetSubdir: subdir,
                  frames,
                  animated: true,
                  sampling: el.presentation.sampling === "linear" ? "linear" : "nearest",
                  options: {
                    animationName: "default",
                    timingMode: "uniform",
                    fps: grid.fps ?? 10,
                    loop: true,
                    autoplay: true,
                    anchor: "center",
                  },
                });
                for (const out of compiledGodot) {
                  const cleanOutRel = out.relativeResPath
                    .replace(/^res:\/\//iu, "")
                    .replace(/^\/+/u, "");
                  batchWrites.push({ relativePath: cleanOutRel, content: out.content });
                  if (!itemWritten.includes(cleanOutRel)) {
                    itemWritten.push(cleanOutRel);
                  }
                }
              }
            } else if (el.type === "audio" && compileAuto && project.engineKind === "godot") {
              const isLoop =
                reqItem.audioLoop ??
                Boolean(
                  el.title?.toLowerCase().includes("bgm") ||
                    el.title?.toLowerCase().includes("music"),
                );
              const importRel = `${primaryRel}.import`;
              batchWrites.push({
                relativePath: importRel,
                content: buildGodotAudioLoopImportHint(media.mimeType, isLoop),
              });
            }

            importedReport.push({
              elementId: el.id,
              title: el.title ?? cleanBase,
              nodeType: el.type,
              writtenPaths: itemWritten,
              resPaths: itemWritten.map((p) => `res://${p}`),
              ...(opaqueBounds ? { opaqueBounds } : {}),
              localCasSha256: media.sha256,
            });

            canvasAdditions.push({
              ...el,
              id: `imported_${el.id}_${Date.now().toString(36).slice(-4)}`,
              localCasSha256: media.sha256,
              workspaceBinding: {
                schemaVersion: 1,
                relativePath: primaryRel,
              },
            });
          }

          if (batchWrites.length > 0) {
            await deps.coordinator.writeBatchAtomically(project.workspacePath, batchWrites);
          }

          if (input.alsoMountToCanvas !== false && deps.canvasService && canvasAdditions.length > 0) {
            const mainBoard = await deps.canvasService.getBoard(project, "main");
            await deps.canvasService.saveBoard(project, {
              ...mainBoard,
              elements: [
                ...mainBoard.elements,
                ...canvasAdditions.map((c, idx) => ({
                  ...c,
                  x: 120 + ((mainBoard.elements.length + idx) % 5) * 240,
                  y: 380 + Math.floor((mainBoard.elements.length + idx) / 5) * 230,
                })),
              ],
            });
          }

          return jsonResult({
            ok: true,
            engineKind: project.engineKind,
            importedCount: importedReport.length,
            assets: importedReport,
          });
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
          // 严格对齐后端 extra="forbid" 契约：tts-generate 使用 text 字段，其余生成类端点使用 prompt 字段，严禁混传双字段
          const payload: Record<string, unknown> = {
            ...(input.extraParams ?? {}),
            ...(input.prompt
              ? input.workflow === "tts-generate"
                ? { text: input.prompt }
                : { prompt: input.prompt }
              : {}),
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
