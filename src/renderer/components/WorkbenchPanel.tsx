// 右侧游戏创作多 Tab 工作台面板（挂载同源 InfiniteCanvas、双引擎实时预览与安全文件树审阅）
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AtSign,
  BookmarkCheck,
  BookmarkPlus,
  Cloud,
  CloudOff,
  Code2,
  ExternalLink,
  FileText,
  Folder,
  FolderOpen,
  Gamepad2,
  GitBranch,
  History,
  LayoutGrid,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Terminal as TerminalIcon,
  Workflow,
  X,
} from "lucide-react";
import {
  CanvasWorkbench,
  type CanonicalCanvasElement,
  type CanvasRuntimeAdapter,
} from "@meowa/canvas-workbench";
import type {
  CloudCanvasProjectSummary,
  MeowaV2WorkflowKind,
} from "../../shared/cloud-v2-contract.js";
import {
  resolveProjectCloudId,
  type ProjectState,
  type WorkspaceFileNode,
} from "../../shared/contracts.js";
import type { CommitSourceKind } from "../../shared/harness-contracts.js";
import {
  buildCloudMediaProxyUrl,
  buildLocalCasMediaUrl,
  buildWorkspaceMediaUrl,
  studioApi,
} from "../api.js";
import { useStudioPreferences } from "../i18n.js";
import { EmbeddedTerminalPanel } from "./EmbeddedTerminalPanel.js";
import { GitChangesPanel } from "./GitChangesPanel.js";
import { HarnessPipelineAndSkillsPanel } from "./HarnessPipelineAndSkillsPanel.js";
import { LivePreviewPanel } from "./LivePreviewPanel.js";

export type WorkbenchTabId = "canvas" | "preview" | "harness" | "code";

/** 由外部（项目内图标栏）按需打开的页面 Tab：模板库、游戏广场、资产库等，可关闭 */
export interface WorkbenchPageTab {
  readonly id: string;
  readonly label: string;
  readonly icon: React.ReactNode;
  readonly content: React.ReactNode;
}

/** 外部请求切换到某个 Tab；nonce 递增保证重复点击同一项也能再次生效 */
export interface WorkbenchFocusRequest {
  readonly tab: WorkbenchTabId | `page:${string}`;
  readonly nonce: number;
}

interface WorkbenchPanelProps {
  readonly project: ProjectState;
  readonly activeConversationId?: string;
  readonly workspaceRevision: number;
  /** 宿主层是否可见（切到模板库等导航页时为 false，用于隐藏原生 Godot 嵌入窗口）；默认 true */
  readonly hostVisible?: boolean;
  readonly maximized: boolean;
  readonly isPopout?: boolean;
  readonly initialTab?: WorkbenchTabId;
  readonly onToggleMaximize: () => void;
  readonly onWorkspaceChanged?: () => void;
  readonly onRequestTrustProject?: () => void;
  readonly onInsertChatMention?: (mentionToken: string) => void;
  /** 云账号是否已连接（控制开启云同步横幅与画布 V2 云生图入口） */
  readonly cloudConnected?: boolean;
  /** 若当前工程绑定了云端项目，对应的 sync-manifest 实时摘要（用于识别 readOnly 等状态） */
  readonly linkedCloudSummary?: CloudCanvasProjectSummary | null;
  /** 项目元数据（如懒绑定、恢复云绑定）变更后刷新外层 activeProject */
  readonly onProjectUpdated?: (nextProject: ProjectState) => void;
  readonly onRequestCloudSignIn?: () => void;
  /** 额外打开的页面 Tab（追加在内置 Tab 之后） */
  readonly pageTabs?: readonly WorkbenchPageTab[];
  /** 外部切换 Tab 请求（图标栏点击画布 / Skill / 页面 Tab 时下发） */
  readonly focusRequest?: WorkbenchFocusRequest | null;
  /** 关闭页面 Tab */
  readonly onClosePageTab?: (id: string) => void;
  /** 外部（如点击聊天面板变更文件）请求直达指定路径的 Git Diff */
  readonly focusDiffFile?: { readonly path: string; readonly nonce: number } | null;
  /** 底部内嵌终端抽屉显隐（受控时由外层 app.tsx 支持 Ctrl+` 全局切换） */
  readonly terminalOpen?: boolean;
  readonly onToggleTerminal?: () => void;
}

export function WorkbenchPanel(props: WorkbenchPanelProps): React.ReactElement {
  const {
    project,
    activeConversationId = "",
    workspaceRevision,
    hostVisible = true,
    maximized,
    isPopout = false,
    initialTab = "canvas",
    onToggleMaximize,
    onWorkspaceChanged,
    onRequestTrustProject,
    onInsertChatMention,
    cloudConnected = false,
    linkedCloudSummary = null,
    onProjectUpdated,
    onRequestCloudSignIn,
    pageTabs = [],
    focusRequest = null,
    onClosePageTab,
    focusDiffFile = null,
    terminalOpen: controlledTerminalOpen,
    onToggleTerminal,
  } = props;
  const { dict, locale } = useStudioPreferences();
  const [localTerminalOpen, setLocalTerminalOpen] = useState(false);
  const terminalVisible = controlledTerminalOpen ?? localTerminalOpen;
  const toggleTerminal = onToggleTerminal ?? (() => setLocalTerminalOpen((v) => !v));

  // 画布云端 V2 AI 生图弹窗状态与云绑定治理忙碌状态
  const [cloudGenTarget, setCloudGenTarget] = useState<{
    readonly boardId: string;
    readonly isMainBoard: boolean;
    readonly selectedNode?: CanonicalCanvasElement;
    readonly worldX: number;
    readonly worldY: number;
  } | null>(null);
  const [cloudGenWorkflow, setCloudGenWorkflow] =
    useState<MeowaV2WorkflowKind>("image-generate");
  const [cloudGenPrompt, setCloudGenPrompt] = useState("");
  const [cloudGenPixelSize, setCloudGenPixelSize] = useState<32 | 64 | 128>(64);
  const [cloudGenBusy, setCloudGenBusy] = useState(false);
  const [cloudGenError, setCloudGenError] = useState<string | null>(null);
  const [bindingBusy, setBindingBusy] = useState(false);
  const [bindingError, setBindingError] = useState<string | null>(null);

  const boundCloudId = resolveProjectCloudId(project);
  const syncState = project.cloudBinding?.syncState;
  const isCloudReadOnly = Boolean(linkedCloudSummary?.readOnly);

  const [activeTab, setActiveTab] = useState<WorkbenchTabId | `page:${string}`>(initialTab);
  // 响应外部切换请求（仅在 nonce 变化时生效，避免覆盖用户随后的手动切换）
  useEffect(() => {
    if (focusRequest) setActiveTab(focusRequest.tab);
  }, [focusRequest]);
  // 当前激活的页面 Tab 被关闭后回退到画布
  const activePageTab = activeTab.startsWith("page:")
    ? (pageTabs.find((t) => `page:${t.id}` === activeTab) ?? null)
    : null;
  useEffect(() => {
    if (activeTab.startsWith("page:") && !activePageTab) setActiveTab("canvas");
  }, [activeTab, activePageTab]);
  // 预览是否处于悬浮窗形态：悬浮时切到其它页签也要保持预览挂载且可见
  const [previewFloating, setPreviewFloating] = useState(false);
  const [codeSubTab, setCodeSubTab] = useState<"changes" | "source" | "revisions">("changes");
  const [tree, setTree] = useState<readonly WorkspaceFileNode[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<string>("");
  const [fileTruncated, setFileTruncated] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [savingFileToLib, setSavingFileToLib] = useState(false);
  const [savedFileToLibPath, setSavedFileToLibPath] = useState<string | null>(null);

  // 点击聊天变更文件时直达「变更与文件 -> Git 变更审阅」
  useEffect(() => {
    if (!focusDiffFile?.path) return;
    setActiveTab("code");
    setCodeSubTab("changes");
  }, [focusDiffFile]);

  // 单调修订序列状态（按需加载，不触发全仓扫描）
  const [revisions, setRevisions] = useState<
    ReadonlyArray<{
      readonly commit_seq: number;
      readonly parent_commit_seq: number;
      readonly source_kind: CommitSourceKind;
      readonly owner_conversation_id: string | null;
      readonly tree_cas_sha256: string;
    }>
  >([]);

  const loadFiles = useCallback(async () => {
    try {
      const res = await studioApi.listProjectFiles(project.id);
      setTree(res.tree);
    } catch {
      // 忽略瞬时刷新异常
    }
  }, [project.id]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles, workspaceRevision]);

  const loadRevisions = useCallback(async () => {
    try {
      const rRes = await studioApi.getHarnessRevisions(project.id);
      setRevisions([...rRes.revisions].sort((a, b) => b.commit_seq - a.commit_seq));
    } catch {
      // 忽略瞬时刷新异常
    }
  }, [project.id]);

  useEffect(() => {
    if (activeTab === "code" && codeSubTab === "revisions") {
      void loadRevisions();
    }
  }, [activeTab, codeSubTab, loadRevisions, workspaceRevision]);

  const handleSelectFile = useCallback(
    async (relPath: string) => {
      setSelectedPath(relPath);
      setFileError(null);
      try {
        const res = await studioApi.readProjectFile(project.id, relPath);
        setFileContent(res.content);
        setFileTruncated(res.truncated);
      } catch (err) {
        setFileContent("");
        setFileError(err instanceof Error ? err.message : String(err));
      }
    },
    [project.id],
  );

  // 工作区变更时同步刷新当前已选中的文件内容
  useEffect(() => {
    if (selectedPath) {
      void handleSelectFile(selectedPath);
    }
  }, [workspaceRevision, selectedPath, handleSelectFile]);

  // 为当前游戏工程创建实例级隔离的画布宿主运行期适配器（杜绝全局单例污染）
  const canvasAdapter = useMemo<CanvasRuntimeAdapter>(
    () => ({
      listBoards: async () => (await studioApi.listCanvasBoards(project.id)).boards,
      getBoard: async (boardId) => (await studioApi.getCanvasBoard(project.id, boardId)).board,
      saveBoard: (board, expectedSha256) =>
        studioApi.saveCanvasBoard(project.id, board, expectedSha256),
      readBoundDocument: (relativePath) =>
        studioApi.readCanvasDocument(project.id, relativePath),
      writeBoundDocument: (params) => studioApi.writeCanvasDocument(project.id, params),
      readBoundTable: (relativePath) => studioApi.readCanvasTable(project.id, relativePath),
      writeBoundTable: (params) => studioApi.writeCanvasTable(project.id, params),
      readSplitSource: (assetId) => studioApi.readSplitSource(project.id, assetId),
      saveSplitSourceAndCompile: (params) =>
        studioApi.compileSplitSource(project.id, params.assetId, {
          manifest: params.manifest,
          companionFilesBase64: params.companionFilesBase64,
        }),
      checkOrFixPixelArt: (params) => studioApi.checkOrFixPixelArt(project.id, params),
      listCloudProjects: async () =>
        (await studioApi.listCloudProjects())
          .projects as unknown as readonly Record<string, unknown>[],
      importCloudProject: async (cloudProjectId) =>
        (await studioApi.importCloudCanvasProject(project.id, cloudProjectId)).board,
      syncBoardToCloud:
        !isCloudReadOnly && syncState !== "unavailable" && syncState !== "paused"
          ? async (boardId) =>
              (await studioApi.syncCanvasBoardToCloud(project.id, boardId)).board
          : undefined,
      pullBoardFromCloud:
        syncState !== "unavailable" && syncState !== "paused"
          ? async (boardId) =>
              (await studioApi.pullCanvasBoardFromCloud(project.id, boardId)).board
          : undefined,
      resolveCloudMediaUrl: (cloudAssetIdOrUrl) => buildCloudMediaProxyUrl(cloudAssetIdOrUrl),
      resolveLocalCasMediaUrl: (sha256) => buildLocalCasMediaUrl(sha256),
      resolveWorkspaceFileUrl: (relativePath) => buildWorkspaceMediaUrl(project.id, relativePath),
      hydrateCloudNodeSource: async (boardId, elementId) =>
        studioApi.hydrateCloudCanvasNode(project.id, boardId, elementId),
      saveElementToPersonalLibrary: async (boardId, elementId) => {
        await studioApi.ingestCanvasElementToLibrary({
          projectId: project.id,
          boardId,
          elementId,
        });
      },
      dropPersonalLibraryItem: async ({ itemId, boardId, worldX, worldY }) => {
        if (!project.trustedAt) {
          onRequestTrustProject?.();
          throw new Error("Project is untrusted");
        }
        try {
          const res = await studioApi.materializeLibraryItemToProject(project.id, {
            itemId,
            placeOnBoard: true,
            boardId,
            worldX,
            worldY,
          });
          onWorkspaceChanged?.();
          const latestBoard =
            res.board ?? (await studioApi.getCanvasBoard(project.id, boardId)).board;
          return {
            board: latestBoard,
            ...(res.addedElementId ? { addedElementId: res.addedElementId } : {}),
          };
        } catch (err) {
          if ((err as { code?: string }).code === "PROJECT_UNTRUSTED") {
            onRequestTrustProject?.();
          }
          throw err;
        }
      },
      setDraftStatus: async (draftId, active, meta) => {
        await studioApi
          .setCanvasDraftState(project.id, {
            draftId,
            active,
            ...(meta?.kind ? { kind: meta.kind } : {}),
            ...(meta?.targetPath ? { targetPath: meta.targetPath } : {}),
            ...(meta?.description ? { description: meta.description } : {}),
          })
          .catch(() => undefined);
      },
      onInsertChatMention,
      onElementsDeleted: async (_boardId, elementIds) => {
        await Promise.all(
          elementIds.map((id) =>
            studioApi.markPendingCanvasElementDeleted(project.id, id).catch(() => undefined),
          ),
        );
      },
      onOpenCloudGenerate: (req) => {
        setCloudGenError(null);
        setCloudGenWorkflow(
          req.selectedNode?.type === "image" && req.selectedNode.workspaceBinding?.relativePath
            ? "pixelate"
            : "image-generate",
        );
        setCloudGenTarget(req);
      },
      onJumpToSceneEntry: (engine, targetPath) => {
        setActiveTab("preview");
        if (engine === "godot") {
          void studioApi.startGodotPreview(project.id, { scenePath: targetPath }).catch(() => undefined);
        } else {
          void studioApi.startWebPreview(project.id, {}).catch(() => undefined);
        }
      },
    }),
    [
      isCloudReadOnly,
      onInsertChatMention,
      onRequestTrustProject,
      onWorkspaceChanged,
      project.id,
      project.trustedAt,
      syncState,
    ],
  );

  const handleEnableCloudSync = async () => {
    if (bindingBusy) return;
    setBindingBusy(true);
    setBindingError(null);
    try {
      const res = await studioApi.lazyBindProjectToCloud(project.id);
      onProjectUpdated?.(res.project);
      onWorkspaceChanged?.();
    } catch (err) {
      setBindingError(err instanceof Error ? err.message : String(err));
    } finally {
      setBindingBusy(false);
    }
  };

  const handleRecoverBinding = async (action: "convert-to-local" | "recreate-cloud") => {
    if (bindingBusy) return;
    setBindingBusy(true);
    setBindingError(null);
    try {
      const res = await studioApi.recoverProjectCloudBinding(project.id, action);
      onProjectUpdated?.(res.project);
      onWorkspaceChanged?.();
    } catch (err) {
      setBindingError(err instanceof Error ? err.message : String(err));
    } finally {
      setBindingBusy(false);
    }
  };

  const handleSubmitCloudGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cloudGenTarget || cloudGenBusy) return;
    if (!cloudConnected) {
      onRequestCloudSignIn?.();
      return;
    }

    const needsSourceImage =
      cloudGenWorkflow === "pixelate" || cloudGenWorkflow === "remove-background";
    const sourceRelPath =
      cloudGenTarget.selectedNode?.type === "image"
        ? cloudGenTarget.selectedNode.workspaceBinding?.relativePath
        : undefined;

    if (needsSourceImage && !sourceRelPath) {
      setCloudGenError(dict.canvasCloudGenerate.noSelectedImageError);
      return;
    }

    const trimmedPrompt = cloudGenPrompt.trim();
    const payload: Record<string, unknown> = {};
    if (cloudGenWorkflow === "image-generate") {
      payload.prompt = trimmedPrompt || "Game art sprite";
      payload.resolution = "1K";
      payload.aspect_ratio = "1:1";
    } else if (cloudGenWorkflow === "pixel-exact-generate") {
      payload.prompt = trimmedPrompt || "Crisp pixel art sprite";
      payload.width = cloudGenPixelSize;
      payload.height = cloudGenPixelSize;
    } else if (cloudGenWorkflow === "sfx-generate" || cloudGenWorkflow === "music-generate") {
      payload.prompt = trimmedPrompt || "Retro arcade game sound";
    }

    setCloudGenBusy(true);
    setCloudGenError(null);
    try {
      await studioApi.runCanvasBoardV2Workflow(project.id, cloudGenTarget.boardId, {
        workflow: cloudGenWorkflow,
        ...(trimmedPrompt ? { promptText: trimmedPrompt } : {}),
        ...(needsSourceImage && sourceRelPath ? { localInputPath: sourceRelPath } : {}),
        payload,
        targetSubdir:
          cloudGenWorkflow === "sfx-generate" || cloudGenWorkflow === "music-generate"
            ? "assets/audio"
            : "assets/sprites",
        worldX: cloudGenTarget.worldX,
        worldY: cloudGenTarget.worldY,
      });
      // 若主画布生图触发了首次懒绑定云项目，同步刷新上层 activeProject
      if (!boundCloudId && cloudGenTarget.isMainBoard) {
        const list = await studioApi.listProjects().catch(() => null);
        const refreshed = list?.projects.find((p) => p.id === project.id);
        if (refreshed) onProjectUpdated?.(refreshed);
      }
      setCloudGenTarget(null);
      setCloudGenPrompt("");
      onWorkspaceChanged?.();
    } catch (err) {
      setCloudGenError(err instanceof Error ? err.message : String(err));
    } finally {
      setCloudGenBusy(false);
    }
  };

  return (
    <section
      className="flex h-full flex-col"
      style={{ backgroundColor: "var(--ui-bg-surface)" }}
    >
      {/* 右侧工作台顶栏：多 Tab 切换 + [⛶ 一键铺满 85%] 控制按钮 */}
      <header
        className="flex h-12 shrink-0 items-center justify-between border-b px-4"
        style={{ borderColor: "var(--ui-border)" }}
      >
        {/* Version B 分段控件：浅灰轨道 + 白色滑块 */}
        <div
          className="flex min-w-0 items-center gap-0.5 overflow-x-auto rounded-[10px] p-[3px]"
          style={{ backgroundColor: "var(--ui-bg-hover)" }}
        >
          <TabButton
            active={activeTab === "canvas"}
            onClick={() => setActiveTab("canvas")}
            icon={<LayoutGrid className="h-3.5 w-3.5" strokeWidth={1.5} />}
            label={dict.workbench.tabCanvas}
          />
          <TabButton
            active={activeTab === "preview"}
            onClick={() => setActiveTab("preview")}
            icon={<Gamepad2 className="h-3.5 w-3.5" strokeWidth={1.5} />}
            label={dict.workbench.tabPreview}
          />
          <TabButton
            active={activeTab === "harness"}
            onClick={() => setActiveTab("harness")}
            icon={<Workflow className="h-3.5 w-3.5" strokeWidth={1.5} />}
            label={dict.workbench.tabHarness}
          />
          <TabButton
            active={activeTab === "code"}
            onClick={() => setActiveTab("code")}
            icon={<Code2 className="h-3.5 w-3.5" strokeWidth={1.5} />}
            label={dict.workbench.tabCode}
          />
          {pageTabs.map((tab) => (
            <TabButton
              key={tab.id}
              active={activeTab === `page:${tab.id}`}
              onClick={() => setActiveTab(`page:${tab.id}`)}
              icon={tab.icon}
              label={tab.label}
              onClose={onClosePageTab ? () => onClosePageTab(tab.id) : undefined}
              closeLabel={dict.workbench.closeTab}
            />
          ))}
        </div>

        <div className="flex items-center gap-1">
          {/* 内嵌终端快捷开关（Ctrl+`） */}
          <button
            type="button"
            onClick={toggleTerminal}
            className="inline-grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--ui-bg-elevated)]"
            style={{
              backgroundColor: terminalVisible ? "var(--ui-accent-soft)" : undefined,
              color: terminalVisible ? "var(--ui-accent)" : "var(--ui-text-secondary)",
            }}
            title={dict.workbench.toggleTerminal}
          >
            <TerminalIcon className="h-3.5 w-3.5" />
          </button>

          {/* 桌面宿主快捷入口：外部 IDE 打开、资源管理器定位 */}
          {window.meowaDesktop?.openInExternalEditor ? (
            <button
              type="button"
              onClick={() =>
                void window.meowaDesktop?.openInExternalEditor(project.workspacePath)
              }
              className="inline-grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--ui-bg-elevated)]"
              style={{ color: "var(--ui-text-secondary)" }}
              title={dict.workbench.openInEditor}
            >
              <Code2 className="h-3.5 w-3.5" />
            </button>
          ) : null}

          {window.meowaDesktop?.openExternalPath ? (
            <button
              type="button"
              onClick={() => void window.meowaDesktop?.openExternalPath(project.workspacePath)}
              className="inline-grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--ui-bg-elevated)]"
              style={{ color: "var(--ui-text-secondary)" }}
              title={dict.workbench.openInExplorer}
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </button>
          ) : null}

          {activeTab === "code" ? (
            <button
              type="button"
              onClick={() => {
                void loadFiles();
                if (codeSubTab === "revisions") void loadRevisions();
                onWorkspaceChanged?.();
              }}
              className="inline-grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--ui-bg-elevated)]"
              style={{ color: "var(--ui-text-secondary)" }}
              title={dict.workbench.refreshFiles}
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          ) : null}

          {!isPopout ? (
            <>
              <button
                type="button"
                onClick={() => {
                  const popUrl = `${window.location.origin}${window.location.pathname}?popoutProject=${encodeURIComponent(project.id)}&tab=${encodeURIComponent(activeTab.startsWith("page:") ? "canvas" : activeTab)}`;
                  window.open(popUrl, "meowa-workbench-popout", "width=1200,height=800");
                }}
                className="inline-grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--ui-bg-elevated)]"
                style={{ color: "var(--ui-text-secondary)" }}
                title={dict.workbench.popoutWindow}
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={onToggleMaximize}
                className="inline-grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--ui-bg-elevated)]"
                style={{
                  backgroundColor: maximized ? "var(--ui-accent-soft)" : undefined,
                  color: maximized ? "var(--ui-accent)" : "var(--ui-text-secondary)",
                }}
                title={maximized ? dict.workbench.restoreWidth : dict.workbench.maximize}
              >
                {maximized ? (
                  <Minimize2 className="h-3.5 w-3.5" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" />
                )}
              </button>
            </>
          ) : null}
        </div>
      </header>

      {/* 工作台主体内容区（保持 LivePreviewPanel 常驻挂载，切换页签时不中断运行中的游戏预览进程） */}
      <div className="relative flex-1 overflow-hidden">
        {/* 非预览页签时：未悬浮则 display:none 隐藏；悬浮中则折叠为 0 尺寸（不用 display:none），
            让 position:fixed 的悬浮窗依旧可见 */}
        <div
          className={
            activeTab === "preview"
              ? "h-full w-full"
              : previewFloating
                ? "absolute h-0 w-0 overflow-hidden"
                : "hidden"
          }
        >
          <LivePreviewPanel
            project={project}
            visible={hostVisible && (activeTab === "preview" || previewFloating)}
            workspaceRevision={workspaceRevision}
            onFloatingChange={setPreviewFloating}
          />
        </div>

        {activeTab === "harness" ? (
          <HarnessPipelineAndSkillsPanel
            project={project}
            activeConversationId={activeConversationId}
            workspaceRevision={workspaceRevision}
            onWorkspaceChanged={() => onWorkspaceChanged?.()}
          />
        ) : activeTab === "code" ? (
          <div className="flex h-full flex-col overflow-hidden text-xs">
            {/* 精简二级切换栏：默认原生 Git 变更审阅，辅以轻量只读文件浏览与修订记录 */}
            <div
              className="flex items-center gap-1.5 border-b px-3 py-1.5"
              style={{
                backgroundColor: "var(--ui-bg-muted)",
                borderColor: "var(--ui-border)",
              }}
            >
              <button
                type="button"
                onClick={() => setCodeSubTab("changes")}
                className="inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium"
                style={{
                  backgroundColor: codeSubTab === "changes" ? "var(--ui-accent)" : "transparent",
                  color:
                    codeSubTab === "changes" ? "var(--ui-accent-fg)" : "var(--ui-text-secondary)",
                }}
              >
                <GitBranch className="h-3 w-3" />
                <span>{dict.workbench.subTabChanges}</span>
              </button>
              <button
                type="button"
                onClick={() => setCodeSubTab("source")}
                className="inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium"
                style={{
                  backgroundColor: codeSubTab === "source" ? "var(--ui-accent)" : "transparent",
                  color:
                    codeSubTab === "source" ? "var(--ui-accent-fg)" : "var(--ui-text-secondary)",
                }}
              >
                <FileText className="h-3 w-3" />
                <span>{dict.workbench.subTabSource}</span>
              </button>
              <button
                type="button"
                onClick={() => setCodeSubTab("revisions")}
                className="inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium"
                style={{
                  backgroundColor: codeSubTab === "revisions" ? "var(--ui-accent)" : "transparent",
                  color:
                    codeSubTab === "revisions"
                      ? "var(--ui-accent-fg)"
                      : "var(--ui-text-secondary)",
                }}
              >
                <History className="h-3 w-3" />
                <span>{dict.workbench.subTabRevisions}</span>
              </button>
            </div>

            {codeSubTab === "changes" ? (
              <div className="min-h-0 flex-1 overflow-hidden">
                <GitChangesPanel
                  project={project}
                  workspaceRevision={workspaceRevision}
                  focusFilePath={focusDiffFile}
                  onWorkspaceChanged={onWorkspaceChanged}
                  onInsertChatMention={onInsertChatMention}
                />
              </div>
            ) : codeSubTab === "source" ? (
              <div className="flex flex-1 overflow-hidden">
                <aside
                  className="w-56 shrink-0 overflow-y-auto border-r p-2 text-xs"
                  style={{
                    backgroundColor: "var(--ui-bg-muted)",
                    borderColor: "var(--ui-border)",
                  }}
                >
                  {tree.map((node) => (
                    <FileTreeBranch
                      key={node.relativePath}
                      node={node}
                      depth={0}
                      selectedPath={selectedPath}
                      onSelect={handleSelectFile}
                    />
                  ))}
                </aside>
                <div className="flex flex-1 flex-col overflow-hidden">
                  {selectedPath ? (
                    <>
                      <div
                        className="flex items-center justify-between border-b px-3 py-1.5 font-mono text-xs"
                        style={{
                          borderColor: "var(--ui-border)",
                          color: "var(--ui-text-secondary)",
                        }}
                      >
                        <span className="truncate">{selectedPath}</span>
                        <div className="flex items-center gap-1.5">
                          {onInsertChatMention ? (
                            <button
                              type="button"
                              onClick={() => onInsertChatMention(`@${selectedPath}`)}
                              title={dict.workbench.insertMentionBtn}
                              className="inline-grid h-6 w-6 place-items-center rounded hover:bg-[var(--ui-bg-hover)]"
                              style={{ color: "var(--ui-text-secondary)" }}
                            >
                              <AtSign className="h-3.5 w-3.5" />
                            </button>
                          ) : null}
                          {window.meowaDesktop?.openInExternalEditor ? (
                            <button
                              type="button"
                              onClick={() => {
                                const sep = project.workspacePath.includes("\\") ? "\\" : "/";
                                const full = `${project.workspacePath.replace(/[\\/]+$/u, "")}${sep}${selectedPath.replace(/\//gu, sep)}`;
                                void window.meowaDesktop?.openInExternalEditor(full);
                              }}
                              title={dict.workbench.openInEditor}
                              className="inline-grid h-6 w-6 place-items-center rounded hover:bg-[var(--ui-bg-hover)]"
                              style={{ color: "var(--ui-text-secondary)" }}
                            >
                              <Code2 className="h-3.5 w-3.5" />
                            </button>
                          ) : null}
                          {window.meowaDesktop?.openExternalPath ? (
                            <button
                              type="button"
                              onClick={() => {
                                const sep = project.workspacePath.includes("\\") ? "\\" : "/";
                                const full = `${project.workspacePath.replace(/[\\/]+$/u, "")}${sep}${selectedPath.replace(/\//gu, sep)}`;
                                void window.meowaDesktop?.openExternalPath(full);
                              }}
                              title={dict.workbench.openInExplorer}
                              className="inline-grid h-6 w-6 place-items-center rounded hover:bg-[var(--ui-bg-hover)]"
                              style={{ color: "var(--ui-text-secondary)" }}
                            >
                              <FolderOpen className="h-3.5 w-3.5" />
                            </button>
                          ) : null}
                          {/\.(png|webp|gif|jpe?g|wav|ogg|mp3)$/iu.test(selectedPath) ? (
                            <button
                              type="button"
                              disabled={savingFileToLib}
                              onClick={() => {
                                setSavingFileToLib(true);
                                void studioApi
                                  .ingestWorkspaceFilesToLibrary({
                                    projectId: project.id,
                                    relativePaths: [selectedPath],
                                  })
                                  .then(() => {
                                    setSavedFileToLibPath(selectedPath);
                                    window.setTimeout(() => {
                                      setSavedFileToLibPath((cur) =>
                                        cur === selectedPath ? null : cur,
                                      );
                                    }, 2200);
                                  })
                                  .catch(() => undefined)
                                  .finally(() => setSavingFileToLib(false));
                              }}
                              className="inline-flex items-center gap-1 rounded border px-2 py-0.5 font-sans text-[11px] font-medium disabled:opacity-50"
                              style={{
                                borderColor:
                                  savedFileToLibPath === selectedPath
                                    ? "var(--ui-success)"
                                    : "var(--ui-border-strong)",
                                color:
                                  savedFileToLibPath === selectedPath
                                    ? "var(--ui-success)"
                                    : "var(--ui-text-primary)",
                              }}
                            >
                              {savedFileToLibPath === selectedPath ? (
                                <BookmarkCheck className="h-3 w-3" />
                              ) : (
                                <BookmarkPlus className="h-3 w-3" />
                              )}
                              <span>
                                {savedFileToLibPath === selectedPath
                                  ? dict.workbench.savedFileToLibraryBtn
                                  : dict.workbench.saveFileToLibraryBtn}
                              </span>
                            </button>
                          ) : null}
                          {fileTruncated ? (
                            <span style={{ color: "var(--ui-warning)" }}>
                              {dict.workbench.truncatedNotice}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <pre
                        className="flex-1 overflow-auto p-3.5 font-mono text-xs leading-relaxed"
                        style={{ color: "var(--ui-text-primary)" }}
                      >
                        {fileError ? fileError : fileContent}
                      </pre>
                    </>
                  ) : (
                    <div
                      className="flex h-full items-center justify-center p-6 text-center text-xs"
                      style={{ color: "var(--ui-text-muted)" }}
                    >
                      {dict.workbench.emptyFileSelect}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              /* 单调递增 projectCommitSeq 历史与精准回滚视图 */
              <div className="flex-1 space-y-2 overflow-y-auto p-4">
                {revisions.length === 0 ? (
                  <div
                    className="rounded border p-6 text-center"
                    style={{
                      borderColor: "var(--ui-border)",
                      color: "var(--ui-text-muted)",
                    }}
                  >
                    {dict.workbench.revisionsEmpty}
                  </div>
                ) : (
                  revisions.map((rev) => (
                    <div
                      key={rev.commit_seq}
                      className="flex items-center justify-between rounded border p-3"
                      style={{
                        backgroundColor: "var(--ui-bg-surface)",
                        borderColor: "var(--ui-border)",
                      }}
                    >
                      <div className="font-mono">
                        <span className="font-semibold">#{rev.commit_seq}</span>{" "}
                        <span style={{ color: "var(--ui-text-secondary)" }}>
                          [{rev.source_kind}]
                        </span>{" "}
                        <span className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                          tree: {rev.tree_cas_sha256.slice(0, 12)}…
                        </span>
                      </div>
                      {rev.commit_seq > 1 ? (
                        <button
                          type="button"
                          onClick={() => {
                            void studioApi
                              .undoHarnessRevision(project.id, {
                                conversationId:
                                  rev.owner_conversation_id ?? activeConversationId ?? "rev_panel",
                                targetUndoCommitSeq: rev.commit_seq,
                                cascadeAllSuccessors: true,
                              })
                              .then((out) => {
                                if (out.status === "applied") {
                                  void loadRevisions();
                                  void loadFiles();
                                  onWorkspaceChanged?.();
                                }
                              });
                          }}
                          className="inline-flex items-center gap-1 rounded border px-2.5 py-1 text-[11px]"
                          style={{
                            borderColor: "var(--ui-border-strong)",
                            color: "var(--ui-text-primary)",
                          }}
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>{dict.workbench.revisionUndoBtn}</span>
                        </button>
                      ) : null}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        ) : activeTab === "canvas" ? (
          <div className="flex h-full w-full flex-col overflow-hidden">
            {/* 云端项目绑定状态横幅（只读保护 / 远端 404 恢复 / 切号暂停 / 本地工程显式开启云同步） */}
            {syncState === "unavailable" ? (
              <div
                className="flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2 text-xs"
                style={{
                  backgroundColor: "var(--ui-bg-elevated)",
                  borderColor: "var(--ui-warning)",
                  color: "var(--ui-warning)",
                }}
              >
                <div className="flex items-center gap-1.5">
                  <CloudOff className="h-3.5 w-3.5 shrink-0" />
                  <span>{dict.cloudBindingBanner.unavailableNotice}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={bindingBusy}
                    onClick={() => void handleRecoverBinding("convert-to-local")}
                    className="rounded border px-2.5 py-1 text-[11px] font-medium disabled:opacity-40"
                    style={{
                      borderColor: "var(--ui-border-strong)",
                      color: "var(--ui-text-primary)",
                      backgroundColor: "var(--ui-bg-surface)",
                    }}
                  >
                    {dict.cloudBindingBanner.convertToLocalBtn}
                  </button>
                  <button
                    type="button"
                    disabled={bindingBusy}
                    onClick={() => void handleRecoverBinding("recreate-cloud")}
                    className="rounded px-2.5 py-1 text-[11px] font-semibold disabled:opacity-40"
                    style={{
                      backgroundColor: "var(--ui-accent)",
                      color: "var(--ui-accent-fg)",
                    }}
                  >
                    {dict.cloudBindingBanner.recreateCloudBtn}
                  </button>
                </div>
              </div>
            ) : syncState === "paused" ? (
              <div
                className="flex items-center gap-2 border-b px-3.5 py-1.5 text-xs"
                style={{
                  backgroundColor: "var(--ui-bg-elevated)",
                  borderColor: "var(--ui-border)",
                  color: "var(--ui-text-secondary)",
                }}
              >
                <CloudOff className="h-3.5 w-3.5 shrink-0" />
                <span>{dict.cloudBindingBanner.pausedAccountMismatch}</span>
              </div>
            ) : isCloudReadOnly ? (
              <div
                className="flex items-center gap-2 border-b px-3.5 py-1.5 text-xs"
                style={{
                  backgroundColor: "var(--ui-bg-elevated)",
                  borderColor: "var(--ui-border)",
                  color: "var(--ui-text-secondary)",
                }}
              >
                <Lock className="h-3.5 w-3.5 shrink-0" />
                <span>{dict.cloudBindingBanner.readOnlyNotice}</span>
              </div>
            ) : !boundCloudId && cloudConnected ? (
              <div
                className="flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-1.5 text-xs"
                style={{
                  backgroundColor: "var(--ui-bg-muted)",
                  borderColor: "var(--ui-border)",
                  color: "var(--ui-text-secondary)",
                }}
              >
                <div className="flex items-center gap-1.5">
                  <Cloud className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--ui-accent)" }} />
                  <span>{dict.cloudBindingBanner.enableCloudSyncHint}</span>
                </div>
                <button
                  type="button"
                  disabled={bindingBusy}
                  onClick={() => void handleEnableCloudSync()}
                  className="inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold disabled:opacity-40"
                  style={{
                    backgroundColor: "var(--ui-accent)",
                    color: "var(--ui-accent-fg)",
                  }}
                >
                  {bindingBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                  <span>
                    {bindingBusy
                      ? dict.cloudBindingBanner.enablingCloudSyncBtn
                      : dict.cloudBindingBanner.enableCloudSyncBtn}
                  </span>
                </button>
              </div>
            ) : null}

            {bindingError ? (
              <div
                className="border-b px-3.5 py-1.5 text-xs"
                style={{
                  borderColor: "var(--ui-danger)",
                  color: "var(--ui-danger)",
                  backgroundColor: "var(--ui-bg-surface)",
                }}
              >
                {bindingError}
              </div>
            ) : null}

            <div className="min-h-0 flex-1 overflow-hidden">
              <CanvasWorkbench
                adapter={canvasAdapter}
                locale={locale}
                workspaceRevision={workspaceRevision}
              />
            </div>

            {/* 画布云端 V2 AI 生图与加工弹窗（主画布自动同步写云端 ChatThread 与 outputs/materialize，子画布保持本地隔离） */}
            {cloudGenTarget ? (
              <div
                role="dialog"
                aria-modal="true"
                aria-label={dict.canvasCloudGenerate.modalTitle}
                className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
                onClick={() => {
                  if (!cloudGenBusy) setCloudGenTarget(null);
                }}
              >
                <div
                  className="w-full max-w-[460px] rounded-2xl border p-5 shadow-2xl"
                  style={{
                    backgroundColor: "var(--ui-bg-surface)",
                    borderColor: "var(--ui-border-strong)",
                    color: "var(--ui-text-primary)",
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4" style={{ color: "var(--ui-accent)" }} />
                      <h3 className="text-[15px] font-semibold">
                        {dict.canvasCloudGenerate.modalTitle}
                      </h3>
                    </div>
                    <button
                      type="button"
                      disabled={cloudGenBusy}
                      onClick={() => setCloudGenTarget(null)}
                      className="inline-grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)]"
                      style={{ color: "var(--ui-text-muted)" }}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div
                    className="mt-3 rounded-lg border px-3 py-2 text-[11.5px] font-medium"
                    style={{
                      backgroundColor: "var(--ui-bg-elevated)",
                      borderColor: cloudGenTarget.isMainBoard
                        ? "var(--ui-accent)"
                        : "var(--ui-border)",
                      color: cloudGenTarget.isMainBoard
                        ? "var(--ui-accent)"
                        : "var(--ui-text-secondary)",
                    }}
                  >
                    {cloudGenTarget.isMainBoard
                      ? dict.canvasCloudGenerate.mainBoardSyncBadge
                      : dict.canvasCloudGenerate.subBoardLocalBadge}
                  </div>

                  <form className="mt-3.5 space-y-3 text-[12.5px]" onSubmit={(e) => void handleSubmitCloudGenerate(e)}>
                    <div>
                      <label className="mb-1 block font-medium">
                        {dict.canvasCloudGenerate.workflowLabel}
                      </label>
                      <select
                        value={cloudGenWorkflow}
                        disabled={cloudGenBusy}
                        onChange={(e) =>
                          setCloudGenWorkflow(e.target.value as MeowaV2WorkflowKind)
                        }
                        className="w-full rounded-lg border px-3 py-2 outline-none"
                        style={{
                          backgroundColor: "var(--ui-bg-elevated)",
                          borderColor: "var(--ui-border-strong)",
                          color: "var(--ui-text-primary)",
                        }}
                      >
                        <option value="image-generate">
                          {dict.canvasCloudGenerate.wfImageGenerate}
                        </option>
                        <option value="pixel-exact-generate">
                          {dict.canvasCloudGenerate.wfPixelExact}
                        </option>
                        <option value="pixelate">
                          {dict.canvasCloudGenerate.wfPixelate}
                        </option>
                        <option value="remove-background">
                          {dict.canvasCloudGenerate.wfRemoveBg}
                        </option>
                        <option value="sfx-generate">
                          {dict.canvasCloudGenerate.wfSfx}
                        </option>
                        <option value="music-generate">
                          {dict.canvasCloudGenerate.wfMusic}
                        </option>
                      </select>
                    </div>

                    {cloudGenWorkflow === "pixel-exact-generate" ? (
                      <div>
                        <label className="mb-1 block font-medium">
                          {dict.canvasCloudGenerate.pixelSizeLabel}
                        </label>
                        <div className="flex gap-2">
                          {([32, 64, 128] as const).map((sz) => (
                            <button
                              key={sz}
                              type="button"
                              onClick={() => setCloudGenPixelSize(sz)}
                              className="rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold"
                              style={{
                                borderColor:
                                  cloudGenPixelSize === sz
                                    ? "var(--ui-accent)"
                                    : "var(--ui-border)",
                                backgroundColor:
                                  cloudGenPixelSize === sz
                                    ? "var(--ui-accent-soft)"
                                    : "var(--ui-bg-elevated)",
                              }}
                            >
                              {sz}×{sz}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {cloudGenWorkflow === "pixelate" ||
                    cloudGenWorkflow === "remove-background" ? (
                      <div
                        className="rounded-lg border px-3 py-2 text-[12px]"
                        style={{
                          borderColor: "var(--ui-border)",
                          backgroundColor: "var(--ui-bg-elevated)",
                          color: "var(--ui-text-secondary)",
                        }}
                      >
                        {cloudGenTarget.selectedNode?.type === "image" &&
                        cloudGenTarget.selectedNode.workspaceBinding?.relativePath ? (
                          <span>
                            {dict.canvasCloudGenerate.selectedSourceLabel}{" "}
                            <code className="font-mono">
                              {cloudGenTarget.selectedNode.workspaceBinding.relativePath}
                            </code>
                          </span>
                        ) : (
                          <span style={{ color: "var(--ui-warning)" }}>
                            {dict.canvasCloudGenerate.noSelectedImageError}
                          </span>
                        )}
                      </div>
                    ) : (
                      <div>
                        <label className="mb-1 block font-medium">
                          {dict.canvasCloudGenerate.promptLabel}
                        </label>
                        <textarea
                          rows={3}
                          value={cloudGenPrompt}
                          disabled={cloudGenBusy}
                          onChange={(e) => setCloudGenPrompt(e.target.value)}
                          placeholder={dict.canvasCloudGenerate.promptPlaceholder}
                          className="w-full resize-none rounded-lg border px-3 py-2 outline-none"
                          style={{
                            backgroundColor: "var(--ui-bg-elevated)",
                            borderColor: "var(--ui-border-strong)",
                            color: "var(--ui-text-primary)",
                          }}
                        />
                      </div>
                    )}

                    {cloudGenError ? (
                      <div className="text-[12px]" style={{ color: "var(--ui-danger)" }}>
                        {cloudGenError}
                      </div>
                    ) : null}

                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        disabled={cloudGenBusy}
                        onClick={() => setCloudGenTarget(null)}
                        className="rounded-lg border px-3.5 py-1.5 font-medium"
                        style={{
                          borderColor: "var(--ui-border)",
                          color: "var(--ui-text-secondary)",
                        }}
                      >
                        {dict.canvasCloudGenerate.cancelBtn}
                      </button>
                      <button
                        type="submit"
                        disabled={cloudGenBusy}
                        className="inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 font-semibold disabled:opacity-40"
                        style={{
                          backgroundColor: "var(--ui-accent)",
                          color: "var(--ui-accent-fg)",
                        }}
                      >
                        {cloudGenBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                        <span>
                          {cloudGenBusy
                            ? dict.canvasCloudGenerate.submittingBtn
                            : dict.canvasCloudGenerate.submitBtn}
                        </span>
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            ) : null}
          </div>
        ) : activePageTab ? (
          <div className="h-full w-full overflow-y-auto">{activePageTab.content}</div>
        ) : null}
      </div>

      {/* 底部纯 JS/TS 内嵌终端抽屉（可在画布/预览/Git Diff 任意页签下随开随用） */}
      <EmbeddedTerminalPanel
        project={project}
        visible={terminalVisible}
        onClose={toggleTerminal}
        onRequestTrustProject={onRequestTrustProject}
      />
    </section>
  );
}

function TabButton(props: {
  readonly active: boolean;
  readonly onClick: () => void;
  readonly icon: React.ReactNode;
  readonly label: string;
  /** 提供时在标签右侧显示关闭按钮（仅页面 Tab 使用） */
  readonly onClose?: () => void;
  readonly closeLabel?: string;
}): React.ReactElement {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className="group inline-flex h-7 items-center gap-1.5 rounded-[8px] px-3 text-[12px] font-medium"
      style={{
        backgroundColor: props.active ? "var(--ui-bg-surface)" : "transparent",
        color: props.active ? "var(--ui-text-primary)" : "var(--ui-text-secondary)",
        boxShadow: props.active ? "var(--ui-shadow-sm)" : "none",
        paddingRight: props.onClose ? 6 : undefined,
      }}
    >
      {props.icon}
      <span className="whitespace-nowrap">{props.label}</span>
      {props.onClose ? (
        <span
          role="button"
          tabIndex={0}
          aria-label={props.closeLabel}
          title={props.closeLabel}
          onClick={(e) => {
            // 阻止冒泡，避免关闭的同时又激活该 Tab
            e.stopPropagation();
            props.onClose?.();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              e.stopPropagation();
              props.onClose?.();
            }
          }}
          className="inline-grid h-4 w-4 place-items-center rounded opacity-60 hover:bg-[var(--ui-bg-hover)] hover:opacity-100"
        >
          <X className="h-3 w-3" strokeWidth={1.8} />
        </span>
      ) : null}
    </button>
  );
}

function FileTreeBranch(props: {
  readonly node: WorkspaceFileNode;
  readonly depth: number;
  readonly selectedPath: string | null;
  readonly onSelect: (relPath: string) => void;
}): React.ReactElement {
  const { node, depth, selectedPath, onSelect } = props;
  // 仅默认展开顶层目录，避免大型工程一打开就展开数千节点拖慢渲染
  const [expanded, setExpanded] = useState(depth === 0);

  if (node.kind === "directory") {
    return (
      <div className="select-none">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left hover:opacity-80"
          style={{ color: "var(--ui-text-secondary)" }}
        >
          <Folder className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate font-medium">{node.name}</span>
        </button>
        {expanded && node.children && node.children.length > 0 ? (
          <div className="ml-3 border-l pl-1.5" style={{ borderColor: "var(--ui-border)" }}>
            {node.children.map((child) => (
              <FileTreeBranch
                key={child.relativePath}
                node={child}
                depth={depth + 1}
                selectedPath={selectedPath}
                onSelect={onSelect}
              />
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  const isSelected = selectedPath === node.relativePath;
  return (
    <button
      type="button"
      onClick={() => onSelect(node.relativePath)}
      className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left transition-colors"
      style={{
        backgroundColor: isSelected ? "var(--ui-accent)" : "transparent",
        color: isSelected ? "var(--ui-accent-fg)" : "var(--ui-text-primary)",
      }}
    >
      <FileText className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">{node.name}</span>
    </button>
  );
}
