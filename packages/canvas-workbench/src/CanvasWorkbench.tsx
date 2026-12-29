// @meowa/canvas-workbench 顶层工作台组件（整合无限画布、双向策划案/数值表编辑器、端侧零延迟去背/像素化/VFX工坊、美术/音频/UI/地图工坊与云画布同步）
import React, { useCallback, useEffect, useRef, useState } from "react";
import { CloudDownload, X } from "lucide-react";
import {
  CanvasWorkbenchProvider,
  useCanvasWorkbench,
} from "./context/CanvasWorkbenchContext.js";
import { DataTableEditorModal } from "./editors/DataTableEditorModal.js";
import { DocumentEditorModal } from "./editors/DocumentEditorModal.js";
import type { CanvasCreationModeId } from "./core/canvasFeatureCatalog.js";
import type { CanvasPendingPlace } from "./core/canvasLayout.js";
import type { CanvasThemeId } from "./core/canvasShortcuts.js";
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
  /** 指定当前画布标签页绑定的画布板 ID（允许同时打开多个不同画布板的独立标签页） */
  readonly boardId?: string;
  /** 当用户在画布内切换其它画布板时由宿主决定是否在新标签页打开 */
  readonly onSelectBoardTab?: (boardId: string, title: string) => void;
  /** 当用户双击策划文档卡片时优先在宿主标签页中打开，省略则沿用内置弹窗 */
  readonly onOpenDocumentTab?: (relativePath: string, title?: string) => void;
  /** 当用户双击数值表卡片时优先在宿主标签页中打开，省略则沿用内置弹窗 */
  readonly onOpenTableTab?: (relativePath: string, title?: string) => void;
  /** 停靠在无限画布右侧的内嵌浮层/抽屉插槽（如网页版同款「小美 Agent」侧边面板） */
  readonly rightOverlay?: React.ReactNode;
  /** 请求画布平移聚焦并选中指定节点（如点击小美结果卡片上的「画布定位」） */
  readonly focusElementRequest?: { readonly id: string; readonly nonce: number } | null;
  /** 当前画布标签页内嵌小美/统一创作面板是否处于展开状态 */
  readonly xiaomeiOpen?: boolean;
  /** 当前画布标签页创作任务是否处于生成运行中 */
  readonly xiaomeiRunning?: boolean;
  /** 当前右侧创作面板激活的创作模式（用于高亮左侧 L1 领域轨与 L0 启动台模式胶囊） */
  readonly activeCreationMode?: CanvasCreationModeId;
  /** 当前创作模式在 L0 启动台左侧显示的精简标签 */
  readonly activeCreationModeLabel?: string;
  /** 云账号当前总积分余额（展示在画布右上角极简胶囊） */
  readonly cloudCredits?: number | null;
  /** 点击总积分胶囊时的回调 */
  readonly onClickCloudCredits?: () => void;
  /** 画布上在途的可拖拽 AI 生成占位卡列表 */
  readonly pendingPlaces?: readonly CanvasPendingPlace[];
  readonly onMovePendingPlace?: (
    id: string,
    nextPos: { readonly x: number; readonly y: number },
  ) => void;
  readonly onDismissPendingPlace?: (id: string) => void;
  /** 当画布节点变更时即时同步给外层宿主（保证右侧创作面板随时拿到最新画布图片列表） */
  readonly onBoardSnapshotChange?: (board: CanonicalCanvasBoard) => void;
  /** 当明确绑定的 boardId 在磁盘画布列表中不存在时通知宿主对账清理，避免静默回退篡改主画布 */
  readonly onBoardMissing?: (
    missingBoardId: string,
    latestBoards: readonly CanonicalCanvasBoard[],
  ) => void;
  /** 悬浮内嵌在画布左上角的自定义插槽（如网页版同款内嵌多画布/工作台标签胶囊） */
  readonly topLeftOverlay?: React.ReactNode;
  /** 悬浮内嵌在画布右上角（积分胶囊旁）的附加工具胶囊插槽 */
  readonly topRightExtra?: React.ReactNode;
  /** 画布独立主题切换时同步通知宿主右侧创作面板 */
  readonly onCanvasThemeChange?: (theme: CanvasThemeId) => void;
  /** 请求打开「全部功能」搜索面板的递增序号 */
  readonly openAllFeaturesRequest?: number | null;
}

export function CanvasWorkbench(props: CanvasWorkbenchProps): React.ReactElement {
  return (
    <CanvasWorkbenchProvider
      adapter={props.adapter}
      locale={props.locale}
      copyOverride={props.copyOverride}
    >
      <CanvasWorkbenchInner
        workspaceRevision={props.workspaceRevision ?? 0}
        boardId={props.boardId}
        onSelectBoardTab={props.onSelectBoardTab}
        onOpenDocumentTab={props.onOpenDocumentTab}
        onOpenTableTab={props.onOpenTableTab}
        rightOverlay={props.rightOverlay}
        focusElementRequest={props.focusElementRequest}
        xiaomeiOpen={props.xiaomeiOpen}
        xiaomeiRunning={props.xiaomeiRunning}
        activeCreationMode={props.activeCreationMode}
        activeCreationModeLabel={props.activeCreationModeLabel}
        cloudCredits={props.cloudCredits}
        onClickCloudCredits={props.onClickCloudCredits}
        pendingPlaces={props.pendingPlaces}
        onMovePendingPlace={props.onMovePendingPlace}
        onDismissPendingPlace={props.onDismissPendingPlace}
        onBoardSnapshotChange={props.onBoardSnapshotChange}
        onBoardMissing={props.onBoardMissing}
        topLeftOverlay={props.topLeftOverlay}
        topRightExtra={props.topRightExtra}
        onCanvasThemeChange={props.onCanvasThemeChange}
        openAllFeaturesRequest={props.openAllFeaturesRequest}
      />
    </CanvasWorkbenchProvider>
  );
}

function CanvasWorkbenchInner(props: {
  readonly workspaceRevision: number;
  readonly boardId?: string;
  readonly onSelectBoardTab?: (boardId: string, title: string) => void;
  readonly onOpenDocumentTab?: (relativePath: string, title?: string) => void;
  readonly onOpenTableTab?: (relativePath: string, title?: string) => void;
  readonly rightOverlay?: React.ReactNode;
  readonly focusElementRequest?: { readonly id: string; readonly nonce: number } | null;
  readonly xiaomeiOpen?: boolean;
  readonly xiaomeiRunning?: boolean;
  readonly activeCreationMode?: CanvasCreationModeId;
  readonly activeCreationModeLabel?: string;
  readonly cloudCredits?: number | null;
  readonly onClickCloudCredits?: () => void;
  readonly pendingPlaces?: readonly CanvasPendingPlace[];
  readonly onMovePendingPlace?: (
    id: string,
    nextPos: { readonly x: number; readonly y: number },
  ) => void;
  readonly onDismissPendingPlace?: (id: string) => void;
  readonly onBoardSnapshotChange?: (board: CanonicalCanvasBoard) => void;
  readonly onBoardMissing?: (
    missingBoardId: string,
    latestBoards: readonly CanonicalCanvasBoard[],
  ) => void;
  readonly topLeftOverlay?: React.ReactNode;
  readonly topRightExtra?: React.ReactNode;
  readonly onCanvasThemeChange?: (theme: CanvasThemeId) => void;
  readonly openAllFeaturesRequest?: number | null;
}): React.ReactElement {
  const { adapter, copy } = useCanvasWorkbench();
  const [boards, setBoards] = useState<readonly CanonicalCanvasBoard[]>([]);
  const [activeBoard, setActiveBoard] = useState<CanonicalCanvasBoard | null>(null);
  const [activeWorkshop, setActiveWorkshop] = useState<OpenWorkshopRequest | null>(null);
  const [cloudImportOpen, setCloudImportOpen] = useState(false);
  const [cloudProjects, setCloudProjects] = useState<readonly Record<string, unknown>[]>([]);
  const [cloudImportingId, setCloudImportingId] = useState<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const reloadSeqRef = useRef(0);
  const activeBoardIdRef = useRef<string | undefined>(undefined);
  activeBoardIdRef.current = activeBoard?.id;
  const onBoardMissingRef = useRef(props.onBoardMissing);
  onBoardMissingRef.current = props.onBoardMissing;

  const reloadBoards = useCallback(
    async (preferBoardId?: string) => {
      const seq = ++reloadSeqRef.current;
      const list = await adapter.listBoards();
      // 丢弃已过期的并发加载响应，避免快速切换项目或标签时旧结果反写覆盖
      if (seq !== reloadSeqRef.current) return;
      setBoards(list);

      const pinnedBoardId = preferBoardId ?? props.boardId;
      if (pinnedBoardId) {
        const matched = list.find((b) => b.id === pinnedBoardId) ?? null;
        if (!matched) {
          // 明确绑定了 boardId 但在磁盘画布列表中不存在时，严禁静默回退到 list[0]（main），
          // 避免幽灵标签篡改主画布数据并导致 board.id 与宿主 tab.boardId 错位致使「与 AI 对话」无响应
          setActiveBoard(null);
          if (list.length > 0) {
            onBoardMissingRef.current?.(pinnedBoardId, list);
          }
          return;
        }
        setActiveBoard(matched);
        return;
      }

      const targetId = activeBoardIdRef.current ?? list[0]?.id;
      const picked = list.find((b) => b.id === targetId) ?? list[0] ?? null;
      setActiveBoard(picked);
    },
    [adapter, props.boardId],
  );

  useEffect(() => {
    void reloadBoards(props.boardId);
  }, [props.boardId, props.workspaceRevision, reloadBoards]);

  const onBoardSnapshotChangeRef = useRef(props.onBoardSnapshotChange);
  onBoardSnapshotChangeRef.current = props.onBoardSnapshotChange;

  const handleBoardEdited = useCallback(
    (nextBoard: CanonicalCanvasBoard) => {
      setActiveBoard(nextBoard);
      setBoards((prev) => prev.map((b) => (b.id === nextBoard.id ? nextBoard : b)));
      onBoardSnapshotChangeRef.current?.(nextBoard);
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        void adapter.saveBoard(nextBoard).then((res) => {
          setActiveBoard((cur) => (cur && cur.id === res.board.id ? res.board : cur));
          onBoardSnapshotChangeRef.current?.(res.board);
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
      if (req.kind === "document" && req.node.type === "document" && props.onOpenDocumentTab) {
        props.onOpenDocumentTab(req.node.workspaceBinding.relativePath, req.node.title);
        return;
      }
      if (req.kind === "table" && req.node.type === "table" && props.onOpenTableTab) {
        props.onOpenTableTab(req.node.workspaceBinding.relativePath, req.node.title);
        return;
      }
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
    [activeBoard, adapter, props],
  );

  if (!activeBoard) {
    return <div className="flex h-full items-center justify-center text-xs opacity-60">...</div>;
  }

  return (
    <div className="relative flex h-full w-full overflow-hidden">
      <div className="relative min-w-0 flex-1 overflow-hidden">
        <InfiniteCanvas
          board={activeBoard}
          boards={boards}
          focusElementRequest={props.focusElementRequest}
          xiaomeiOpen={props.xiaomeiOpen}
          xiaomeiRunning={props.xiaomeiRunning}
          activeCreationMode={props.activeCreationMode}
          activeCreationModeLabel={props.activeCreationModeLabel}
          cloudCredits={props.cloudCredits}
          onClickCloudCredits={props.onClickCloudCredits}
          pendingPlaces={props.pendingPlaces}
          onMovePendingPlace={props.onMovePendingPlace}
          onDismissPendingPlace={props.onDismissPendingPlace}
          topLeftOverlay={props.topLeftOverlay}
          topRightExtra={props.topRightExtra}
          onCanvasThemeChange={props.onCanvasThemeChange}
          openAllFeaturesRequest={props.openAllFeaturesRequest}
          onSelectBoard={(boardId) => {
            if (props.onSelectBoardTab) {
              const target = boards.find((b) => b.id === boardId);
              props.onSelectBoardTab(boardId, target?.title ?? boardId);
              return;
            }
            void adapter.getBoard(boardId).then((b) => setActiveBoard(b));
          }}
          onChangeBoard={handleBoardEdited}
          onExternalBoardReplaced={(nextBoard) => {
            setActiveBoard(nextBoard);
            setBoards((prev) => prev.map((b) => (b.id === nextBoard.id ? nextBoard : b)));
            onBoardSnapshotChangeRef.current?.(nextBoard);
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
      </div>

      {/* 停靠在画布右侧的内嵌小美 Agent 侧边抽屉（打开后自动挤压画布视口，对齐网页版 RightChatPanel 体验） */}
      {props.rightOverlay}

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
          initialTab={activeWorkshop.initialTab}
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
          onSaved={(w, h, primaryCasSha256) => {
            if (activeWorkshop.node.type === "image") {
              handleBoardEdited({
                ...activeBoard,
                elements: activeBoard.elements.map((el) =>
                  el.id === activeWorkshop.node.id && el.type === "image"
                    ? {
                        ...el,
                        ...(primaryCasSha256 ? { localCasSha256: primaryCasSha256 } : {}),
                        media: {
                          ...el.media,
                          naturalWidth: w,
                          naturalHeight: h,
                          revision: el.media.revision + 1,
                        },
                      }
                    : el,
                ),
              });
            }
          }}
          onCompiled={(files, w, h, primaryCasSha256) => {
            if (activeWorkshop.node.type === "image") {
              handleBoardEdited({
                ...activeBoard,
                elements: activeBoard.elements.map((el) =>
                  el.id === activeWorkshop.node.id && el.type === "image"
                    ? {
                        ...el,
                        ...(primaryCasSha256 ? { localCasSha256: primaryCasSha256 } : {}),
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
          onSaved={(frameCount, fps, primaryCasSha256) => {
            if (activeWorkshop.node.type === "image") {
              const cols = Math.max(1, Math.ceil(Math.sqrt(frameCount)));
              const rows = Math.max(1, Math.ceil(frameCount / cols));
              handleBoardEdited({
                ...activeBoard,
                elements: activeBoard.elements.map((el) =>
                  el.id === activeWorkshop.node.id && el.type === "image"
                    ? {
                        ...el,
                        ...(primaryCasSha256 ? { localCasSha256: primaryCasSha256 } : {}),
                        media: {
                          ...el.media,
                          kind: "animated-image",
                          revision: el.media.revision + 1,
                          frameGrid: { rows, columns: cols, frameCount, fps },
                        },
                      }
                    : el,
                ),
              });
            }
          }}
          onCompiled={(files, frameCount, fps, primaryCasSha256) => {
            if (activeWorkshop.node.type === "image") {
              const cols = Math.max(1, Math.ceil(Math.sqrt(frameCount)));
              const rows = Math.max(1, Math.ceil(frameCount / cols));
              handleBoardEdited({
                ...activeBoard,
                elements: activeBoard.elements.map((el) =>
                  el.id === activeWorkshop.node.id && el.type === "image"
                    ? {
                        ...el,
                        ...(primaryCasSha256 ? { localCasSha256: primaryCasSha256 } : {}),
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
          onSaved={(_preset, primaryCasSha256) => {
            if (primaryCasSha256) {
              handleBoardEdited({
                ...activeBoard,
                elements: activeBoard.elements.map((el) =>
                  el.id === activeWorkshop.node.id
                    ? {
                        ...el,
                        localCasSha256: primaryCasSha256,
                      }
                    : el,
                ),
              });
            }
          }}
          onCompiled={(files, _preset, primaryCasSha256) => {
            if (files[0] || primaryCasSha256) {
              handleBoardEdited({
                ...activeBoard,
                elements: activeBoard.elements.map((el) =>
                  el.id === activeWorkshop.node.id
                    ? {
                        ...el,
                        ...(primaryCasSha256 ? { localCasSha256: primaryCasSha256 } : {}),
                        ...(files[0]
                          ? { workspaceBinding: { schemaVersion: 1, relativePath: files[0]! } }
                          : {}),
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
          onSaved={(_cols, _rows, primaryCasSha256) => {
            if (primaryCasSha256) {
              handleBoardEdited({
                ...activeBoard,
                elements: activeBoard.elements.map((el) =>
                  el.id === activeWorkshop.node.id
                    ? {
                        ...el,
                        localCasSha256: primaryCasSha256,
                      }
                    : el,
                ),
              });
            }
          }}
          onCompiled={(files, _cols, _rows, primaryCasSha256) => {
            if (files[0] || primaryCasSha256) {
              handleBoardEdited({
                ...activeBoard,
                elements: activeBoard.elements.map((el) =>
                  el.id === activeWorkshop.node.id
                    ? {
                        ...el,
                        ...(primaryCasSha256 ? { localCasSha256: primaryCasSha256 } : {}),
                        ...(files[0]
                          ? { workspaceBinding: { schemaVersion: 1, relativePath: files[0]! } }
                          : {}),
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
                              setCloudImportOpen(false);
                              if (props.onSelectBoardTab) {
                                props.onSelectBoardTab(imported.id, imported.title);
                                return;
                              }
                              await reloadBoards(imported.id);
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
