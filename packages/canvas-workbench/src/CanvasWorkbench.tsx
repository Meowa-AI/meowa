// @meowa/canvas-workbench 顶层工作台组件（整合无限画布、双向策划案/数值表编辑器、美术/音频/UI/地图工坊与云画布导入）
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
        onOpenWorkshop={(req) => setActiveWorkshop(req)}
        onOpenCloudImport={() => void openCloudImportModal()}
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(31,28,24,0.32)] backdrop-blur-[2px] p-6">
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
                  const pname = String(proj.name ?? proj.title ?? pid);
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
