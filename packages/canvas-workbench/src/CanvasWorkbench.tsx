// @meowa/canvas-workbench 顶层工作台组件（整合无限画布、双向策划案/数值表编辑器、端侧零延迟去背/像素化/VFX工坊、美术/音频/UI/地图工坊与云画布同步）
import React, { useCallback, useEffect, useRef, useState } from "react";
import { CloudDownload, X } from "lucide-react";
import {
  CanvasWorkbenchProvider,
  useCanvasWorkbench,
} from "./context/CanvasWorkbenchContext.js";
import { DataTableEditorModal } from "./editors/DataTableEditorModal.js";
import { DocumentEditorModal } from "./editors/DocumentEditorModal.js";
import type {
  CanonicalCanvasBoard,
  CanvasRuntimeAdapter,
  CanvasWorkbenchCopy,
} from "./types.js";
import { InfiniteCanvas, type OpenWorkshopRequest } from "./viewport/InfiniteCanvas.js";
import { AdvancedWebNodeModal } from "./workshops/AdvancedWebNodeModal.js";
import { AudioStudioModal } from "./workshops/AudioStudioModal.js";
import { LocalToolkitAndVfxModal } from "./workshops/LocalToolkitAndVfxModal.js";
import { PixelEditorModal } from "./workshops/PixelEditorModal.js";
import { SpineWorkshopModal } from "./workshops/SpineWorkshopModal.js";
import { SpriteAnimationWorkshopModal } from "./workshops/SpriteAnimationWorkshopModal.js";
import { MapWorkshopModal, UiWorkshopModal } from "./workshops/UiAndMapWorkshops.js";

export interface CanvasWorkbenchProps {
  readonly adapter: CanvasRuntimeAdapter;
  readonly locale?: "zh-CN" | "en";
  readonly copyOverride?: Partial<CanvasWorkbenchCopy>;
  readonly workspaceRevision?: number;
}

export function CanvasWorkbench(props: CanvasWorkbenchProps): React.ReactElement {
  return (
    <CanvasWorkbenchProvider
      adapter={props.adapter}
      locale={props.locale}
      copyOverride={props.copyOverride}
    >
      <CanvasWorkbenchInner workspaceRevision={props.workspaceRevision ?? 0} />
    </CanvasWorkbenchProvider>
  );
}

function CanvasWorkbenchInner(props: { readonly workspaceRevision: number }): React.ReactElement {
  const { adapter, copy } = useCanvasWorkbench();
  const [boards, setBoards] = useState<readonly CanonicalCanvasBoard[]>([]);
  const [activeBoard, setActiveBoard] = useState<CanonicalCanvasBoard | null>(null);
  const [activeWorkshop, setActiveWorkshop] = useState<OpenWorkshopRequest | null>(null);
  const [cloudImportOpen, setCloudImportOpen] = useState(false);
  const [cloudProjects, setCloudProjects] = useState<readonly Record<string, unknown>[]>([]);
  const [cloudImportingId, setCloudImportingId] = useState<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  const reloadBoards = useCallback(
    async (preferBoardId?: string) => {
      const list = await adapter.listBoards();
      setBoards(list);
      const targetId = preferBoardId ?? activeBoard?.id ?? list[0]?.id;
      const picked = list.find((b) => b.id === targetId) ?? list[0] ?? null;
      setActiveBoard(picked);
    },
    [activeBoard?.id, adapter],
  );

  useEffect(() => {
    void reloadBoards();
  }, [props.workspaceRevision, reloadBoards]);

  const handleBoardEdited = useCallback(
    (nextBoard: CanonicalCanvasBoard) => {
      setActiveBoard(nextBoard);
      setBoards((prev) => prev.map((b) => (b.id === nextBoard.id ? nextBoard : b)));
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        void adapter.saveBoard(nextBoard).then((res) => {
          setActiveBoard((cur) => (cur && cur.id === res.board.id ? res.board : cur));
        });
      }, 280);
    },
    [adapter],
  );

  const openCloudImportModal = async () => {
    setCloudImportOpen(true);
    try {
      const list = await adapter.listCloudProjects();
      setCloudProjects(list);
    } catch {
      setCloudProjects([]);
    }
  };

  // 打开工坊前，若该节点来自网页版云画布且尚未在本地 .meowa/sources/<id>/ 建源，自动从本地 CAS / 云端按需水合无损源
  const handleRequestOpenWorkshop = useCallback(
    async (req: OpenWorkshopRequest) => {
      if (
        activeBoard &&
        adapter.hydrateCloudNodeSource &&
        (req.kind === "pixel" ||
          req.kind === "anim" ||
          req.kind === "local-fx" ||
          req.kind === "audio") &&
        (req.node.cloudMediaUrl ||
          req.node.localCasSha256 ||
          (req.node.type === "image" && req.node.media.cloudAssetId))
      ) {
        await adapter.hydrateCloudNodeSource(activeBoard.id, req.node.id).catch(() => undefined);
      }
      setActiveWorkshop(req);
    },
    [activeBoard, adapter],
  );

  if (!activeBoard) {
    return <div className="flex h-full items-center justify-center text-xs opacity-60">...</div>;
  }

  return (
    <div className="relative h-full w-full overflow-hidden">
      <InfiniteCanvas
        board={activeBoard}
        boards={boards}
        onSelectBoard={(boardId) => {
          void adapter.getBoard(boardId).then((b) => setActiveBoard(b));
        }}
        onChangeBoard={handleBoardEdited}
        onExternalBoardReplaced={(nextBoard) => {
          setActiveBoard(nextBoard);
          setBoards((prev) => prev.map((b) => (b.id === nextBoard.id ? nextBoard : b)));
        }}
        onOpenWorkshop={(req) => void handleRequestOpenWorkshop(req)}
        onOpenCloudImport={() => void openCloudImportModal()}
        onSyncToCloud={
          adapter.syncBoardToCloud && activeBoard.cloudProjectId
            ? async () => {
                const synced = await adapter.syncBoardToCloud!(activeBoard.id);
                setActiveBoard(synced);
                setBoards((prev) => prev.map((b) => (b.id === synced.id ? synced : b)));
              }
            : undefined
        }
        onPullFromCloud={
          adapter.pullBoardFromCloud && activeBoard.cloudProjectId
            ? async () => {
                const pulled = await adapter.pullBoardFromCloud!(activeBoard.id);
                setActiveBoard(pulled);
                setBoards((prev) => prev.map((b) => (b.id === pulled.id ? pulled : b)));
              }
            : undefined
        }
      />

      {/* 双向 GDD 与数值表弹窗 */}
      {activeWorkshop?.kind === "document" && activeWorkshop.node.type === "document" ? (
        <DocumentEditorModal
          boardId={activeBoard.id}
          node={activeWorkshop.node}
          onSaved={() => void reloadBoards(activeBoard.id)}
          onClose={() => setActiveWorkshop(null)}
        />
      ) : null}

      {activeWorkshop?.kind === "table" && activeWorkshop.node.type === "table" ? (
        <DataTableEditorModal
          boardId={activeBoard.id}
          node={activeWorkshop.node}
          onSaved={() => void reloadBoards(activeBoard.id)}
          onClose={() => setActiveWorkshop(null)}
        />
      ) : null}

      {/* 端侧零延迟去背景、像素化、战斗特效 VFX、2D 法线与自动拆件工坊 */}
      {activeWorkshop?.kind === "local-fx" && activeWorkshop.node.type === "image" ? (
        <LocalToolkitAndVfxModal
          node={activeWorkshop.node}
          sourceImageUrl={
            activeWorkshop.node.localCasSha256 && adapter.resolveLocalCasMediaUrl
              ? adapter.resolveLocalCasMediaUrl(activeWorkshop.node.localCasSha256)
              : activeWorkshop.node.workspaceBinding?.relativePath &&
                  adapter.resolveWorkspaceFileUrl &&
                  /\.(png|webp|gif|jpe?g)$/iu.test(activeWorkshop.node.workspaceBinding.relativePath)
                ? adapter.resolveWorkspaceFileUrl(activeWorkshop.node.workspaceBinding.relativePath)
                : activeWorkshop.node.cloudMediaUrl
                  ? adapter.resolveCloudMediaUrl(activeWorkshop.node.cloudMediaUrl)
                  : activeWorkshop.node.media.cloudAssetId
                    ? adapter.resolveCloudMediaUrl(activeWorkshop.node.media.cloudAssetId)
                    : null
          }
          onAppliedSingle={(res) => {
            const targetNode = activeWorkshop.node;
            if (targetNode.type !== "image") return;
            const isMultiFrame = res.frameCount > 1;
            const cols = isMultiFrame ? Math.max(1, Math.ceil(Math.sqrt(res.frameCount))) : 1;
            const rows = isMultiFrame ? Math.max(1, Math.ceil(res.frameCount / cols)) : 1;
            handleBoardEdited({
              ...activeBoard,
              elements: activeBoard.elements.map((el) =>
                el.id === targetNode.id && el.type === "image"
                  ? {
                      ...el,
                      ...(res.primaryCasSha256 ? { localCasSha256: res.primaryCasSha256 } : {}),
                      media: {
                        ...el.media,
                        kind: isMultiFrame ? "animated-image" : "static-image",
                        naturalWidth: res.width,
                        naturalHeight: res.height,
                        revision: el.media.revision + 1,
                        ...(isMultiFrame
                          ? {
                              frameGrid: {
                                rows,
                                columns: cols,
                                frameCount: res.frameCount,
                                fps: res.fps,
                              },
                            }
                          : {}),
                      },
                      workspaceBinding: res.compiledFiles[0]
                        ? { schemaVersion: 1, relativePath: res.compiledFiles[0] }
                        : el.workspaceBinding,
                    }
                  : el,
              ),
            });
          }}
          onAppliedSplitComponents={(parts) => {
            const targetNode = activeWorkshop.node;
            const newNodes = parts.map((p, idx) => ({
              id: `${targetNode.id}_split_${Date.now().toString(36).slice(-4)}_${idx}`,
              type: "image" as const,
              title: p.title,
              x: targetNode.x + targetNode.width + 40 + (idx % 4) * 160,
              y: targetNode.y + Math.floor(idx / 4) * 160,
              width: 144,
              height: 152,
              ...(p.primaryCasSha256 ? { localCasSha256: p.primaryCasSha256 } : {}),
              media: {
                kind: "static-image" as const,
                revision: 1,
                naturalWidth: p.width,
                naturalHeight: p.height,
              },
              presentation: {
                sampling:
                  targetNode.type === "image" ? targetNode.presentation.sampling : ("nearest" as const),
              },
              workspaceBinding: {
                schemaVersion: 1 as const,
                relativePath: p.compiledPath,
              },
            }));
            handleBoardEdited({
              ...activeBoard,
              elements: [...activeBoard.elements, ...newNodes],
            });
          }}
          onClose={() => setActiveWorkshop(null)}
        />
      ) : null}

      {/* 像素精修、序列帧动画、Spine 骨骼、8-bit 音频、UI 与瓦片地图创意工坊 */}
      {activeWorkshop?.kind === "pixel" ? (
        <PixelEditorModal
          assetId={activeWorkshop.node.id}
          onCompiled={(files, w, h) => {
            if (activeWorkshop.node.type === "image") {
              handleBoardEdited({
                ...activeBoard,
                elements: activeBoard.elements.map((el) =>
                  el.id === activeWorkshop.node.id && el.type === "image"
                    ? {
                        ...el,
                        media: {
                          ...el.media,
                          naturalWidth: w,
                          naturalHeight: h,
                          revision: el.media.revision + 1,
                        },
                        workspaceBinding: files[0]
                          ? { schemaVersion: 1, relativePath: files[0] }
                          : el.workspaceBinding,
                      }
                    : el,
                ),
              });
            }
          }}
          onClose={() => setActiveWorkshop(null)}
        />
      ) : null}

      {activeWorkshop?.kind === "anim" ? (
        <SpriteAnimationWorkshopModal
          assetId={activeWorkshop.node.id}
          onCompiled={(files, frameCount, fps) => {
            if (activeWorkshop.node.type === "image") {
              const cols = Math.max(1, Math.ceil(Math.sqrt(frameCount)));
              const rows = Math.max(1, Math.ceil(frameCount / cols));
              handleBoardEdited({
                ...activeBoard,
                elements: activeBoard.elements.map((el) =>
                  el.id === activeWorkshop.node.id && el.type === "image"
                    ? {
                        ...el,
                        media: {
                          ...el.media,
                          kind: "animated-image",
                          revision: el.media.revision + 1,
                          frameGrid: { rows, columns: cols, frameCount, fps },
                        },
                        workspaceBinding: files[0]
                          ? { schemaVersion: 1, relativePath: files[0] }
                          : el.workspaceBinding,
                      }
                    : el,
                ),
              });
            }
          }}
          onClose={() => setActiveWorkshop(null)}
        />
      ) : null}

      {activeWorkshop?.kind === "spine" ? (
        <SpineWorkshopModal
          assetId={activeWorkshop.node.id}
          onCompiled={(files) => {
            if (files[0]) {
              handleBoardEdited({
                ...activeBoard,
                elements: activeBoard.elements.map((el) =>
                  el.id === activeWorkshop.node.id
                    ? {
                        ...el,
                        workspaceBinding: { schemaVersion: 1, relativePath: files[0]! },
                      }
                    : el,
                ),
              });
            }
          }}
          onClose={() => setActiveWorkshop(null)}
        />
      ) : null}

      {activeWorkshop?.kind === "audio" ? (
        <AudioStudioModal
          assetId={activeWorkshop.node.id}
          hasExternalAudio={Boolean(
            activeWorkshop.node.cloudMediaUrl || activeWorkshop.node.localCasSha256,
          )}
          onCompiled={(files) => {
            if (files[0]) {
              handleBoardEdited({
                ...activeBoard,
                elements: activeBoard.elements.map((el) =>
                  el.id === activeWorkshop.node.id
                    ? {
                        ...el,
                        workspaceBinding: { schemaVersion: 1, relativePath: files[0]! },
                      }
                    : el,
                ),
              });
            }
          }}
          onClose={() => setActiveWorkshop(null)}
        />
      ) : null}

      {activeWorkshop?.kind === "ui" ? (
        <UiWorkshopModal
          assetId={activeWorkshop.node.id}
          onCompiled={(files) => {
            if (files[0]) {
              handleBoardEdited({
                ...activeBoard,
                elements: activeBoard.elements.map((el) =>
                  el.id === activeWorkshop.node.id
                    ? {
                        ...el,
                        workspaceBinding: { schemaVersion: 1, relativePath: files[0]! },
                      }
                    : el,
                ),
              });
            }
          }}
          onClose={() => setActiveWorkshop(null)}
        />
      ) : null}

      {activeWorkshop?.kind === "map" ? (
        <MapWorkshopModal
          assetId={activeWorkshop.node.id}
          onCompiled={(files) => {
            if (files[0]) {
              handleBoardEdited({
                ...activeBoard,
                elements: activeBoard.elements.map((el) =>
                  el.id === activeWorkshop.node.id
                    ? {
                        ...el,
                        workspaceBinding: { schemaVersion: 1, relativePath: files[0]! },
                      }
                    : el,
                ),
              });
            }
          }}
          onClose={() => setActiveWorkshop(null)}
        />
      ) : null}

      {activeWorkshop?.kind === "web-node" &&
      activeWorkshop.node.type !== "image" &&
      activeWorkshop.node.type !== "document" &&
      activeWorkshop.node.type !== "table" &&
      activeWorkshop.node.type !== "scene-entry" ? (
        <AdvancedWebNodeModal
          node={activeWorkshop.node}
          onSavePayload={(nextPayload) => {
            handleBoardEdited({
              ...activeBoard,
              elements: activeBoard.elements.map((el) =>
                el.id === activeWorkshop.node.id && "payload" in el
                  ? { ...el, payload: nextPayload }
                  : el,
              ),
            });
          }}
          onClose={() => setActiveWorkshop(null)}
        />
      ) : null}

      {/* 云端老用户画布导入弹窗 */}
      {cloudImportOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={copy.cloudImportTitle}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(31,28,24,0.32)] p-6 backdrop-blur-[2px]"
        >
          <div
            className="flex max-h-[75vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border shadow-2xl"
            style={{
              backgroundColor: "var(--ui-bg-surface)",
              borderColor: "var(--ui-border-strong)",
              color: "var(--ui-text-primary)",
            }}
          >
            <header
              className="flex items-center justify-between border-b px-4 py-3"
              style={{ borderColor: "var(--ui-border)" }}
            >
              <div className="flex items-center gap-2 text-sm font-semibold">
                <CloudDownload className="h-4 w-4" style={{ color: "var(--ui-accent)" }} />
                <span>{copy.cloudImportTitle}</span>
              </div>
              <button
                type="button"
                onClick={() => setCloudImportOpen(false)}
                className="rounded p-1 hover:opacity-80"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            <div className="flex-1 space-y-2 overflow-y-auto p-4 text-xs">
              {cloudProjects.length === 0 ? (
                <div className="py-8 text-center opacity-70">{copy.cloudImportEmpty}</div>
              ) : (
                cloudProjects.map((proj, idx) => {
                  const pid = String(proj.id ?? proj.project_id ?? idx);
                  const pname = String(proj.title ?? proj.name ?? pid);
                  return (
                    <div
                      key={pid}
                      className="flex items-center justify-between rounded border px-3 py-2"
                      style={{ borderColor: "var(--ui-border)" }}
                    >
                      <div>
                        <div className="font-semibold">{pname}</div>
                        <div className="font-mono text-[10px] opacity-65">{pid}</div>
                      </div>
                      <button
                        type="button"
                        disabled={cloudImportingId === pid}
                        onClick={() => {
                          setCloudImportingId(pid);
                          void adapter
                            .importCloudProject(pid)
                            .then(async (imported) => {
                              await reloadBoards(imported.id);
                              setCloudImportOpen(false);
                            })
                            .finally(() => setCloudImportingId(null));
                        }}
                        className="rounded px-2.5 py-1 font-medium"
                        style={{
                          backgroundColor: "var(--ui-accent)",
                          color: "var(--ui-accent-fg)",
                        }}
                      >
                        {copy.cloudImportAction}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
