// 右侧动态多标签创作工作台（对齐 Codex 客户端新建标签页体验：支持多画布、多策划文档、数值表、智能游戏预览、策划立项 Agent 与按需变更审阅）
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AtSign,
  BookmarkCheck,
  BookmarkPlus,
  Check,
  ClipboardList,
  Cloud,
  CloudDownload,
  CloudOff,
  Code2,
  ExternalLink,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  Gamepad2,
  GitBranch,
  Globe,
  History,
  Images,
  LayoutDashboard,
  LayoutGrid,
  Link2,
  List,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  PanelRightClose,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Table2,
  Terminal as TerminalIcon,
  Trash2,
  X,
} from "lucide-react";
import {
  CanvasWorkbench,
  findNonOverlappingPlacement,
  loadCanvasViewportPreferences,
  type CanonicalCanvasBoard,
  type CanonicalCanvasElement,
  type CanvasCreationModeId,
  type CanvasPendingPlace,
  type CanvasRuntimeAdapter,
  type CanvasThemeId,
} from "@meowa/canvas-workbench";
import type {
  CloudCanvasProjectSummary,
  MeowaV2WorkflowKind,
} from "../../shared/cloud-v2-contract.js";
import {
  isProjectTrustedToRun,
  resolveProjectCloudId,
  type ProjectEngineKind,
  type ProjectState,
  type WorkspaceFileNode,
} from "../../shared/contracts.js";
import type { CommitSourceKind } from "../../shared/harness-contracts.js";
import type { ProjectPreviewAnalysis } from "../../shared/preview-analysis.js";
import {
  buildCloudMediaProxyUrl,
  buildLocalCasMediaUrl,
  buildWorkspaceMediaUrl,
  studioApi,
} from "../api.js";
import { useStudioPreferences } from "../i18n.js";
import {
  CanvasCreationPanel,
  getCreationModeMeta,
  type CanvasCreationPanelExternalCommand,
} from "./CanvasCreationPanel.js";
import { flattenWorkspaceFiles } from "./ComposerOverlays.js";
import { EmbeddedTerminalPanel } from "./EmbeddedTerminalPanel.js";
import { GameDesignerView } from "./GameDesignerView.js";
import { GitChangesPanel } from "./GitChangesPanel.js";
import { LivePreviewPanel } from "./LivePreviewPanel.js";
import { PopoverMenu, PopoverMenuItem, PopoverMenuSeparator } from "./PopoverMenu.js";
import type { ProviderSettingsTab } from "./ProviderSettingsModal.js";
import {
  isGameDataTablePath,
  isMarkdownDocPath,
  WorkbenchNewTabView,
} from "./WorkbenchNewTabView.js";
import { WorkspaceDocumentTab } from "./WorkspaceDocumentTab.js";
import { WorkspaceTableTab } from "./WorkspaceTableTab.js";
import {
  basenameOfPath,
  closeOtherWorkbenchTabs,
  closeWorkbenchTab,
  closeWorkbenchTabsToRight,
  createEmptyNewTabState,
  formatPreviewUrlLabel,
  loadPersistedProjectTabs,
  nextWorkbenchTabId,
  openNewLauncherTab,
  openOrFocusWorkbenchTab,
  patchWorkbenchTab,
  reconcileCanvasTabsWithDiskBoards,
  reorderWorkbenchTabs,
  savePersistedProjectTabs,
  type PreviewModePreference,
  type ProjectWorkbenchTabsState,
  type WorkbenchPageId,
  type WorkbenchTab,
} from "./workbench-tabs.js";

/** 副屏弹出窗口与初始默认页签标识 */
export type WorkbenchTabId = "new-tab" | "canvas" | "preview" | "planner" | "changes";

/** 外部向右侧多标签工作台下发的打开或聚焦指令（nonce 递增保证重复点击同一项也生效） */
export type WorkbenchOpenRequest =
  | { readonly kind: "new-tab"; readonly nonce: number }
  | {
      readonly kind: "canvas";
      readonly boardId?: string;
      readonly title?: string;
      readonly nonce: number;
    }
  | {
      readonly kind: "preview";
      readonly modePreference?: PreviewModePreference;
      readonly customUrl?: string;
      readonly nonce: number;
    }
  | { readonly kind: "planner"; readonly nonce: number }
  | {
      readonly kind: "document";
      readonly relativePath: string;
      readonly title?: string;
      readonly nonce: number;
    }
  | {
      readonly kind: "table";
      readonly relativePath: string;
      readonly title?: string;
      readonly nonce: number;
    }
  | {
      readonly kind: "changes";
      readonly subTab?: "changes" | "source" | "revisions";
      readonly nonce: number;
    }
  | {
      readonly kind: "page";
      readonly pageId: WorkbenchPageId;
      readonly nonce: number;
    };

interface WorkbenchPanelProps {
  readonly project: ProjectState;
  readonly activeConversationId?: string;
  readonly workspaceRevision: number;
  /** 宿主层是否可见（切到导航页或收起工作台时为 false，用于隐藏原生 Godot 嵌入窗口）；默认 true */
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
  /** 项目元数据（如懒绑定、恢复云绑定、策划立项切换引擎）变更后刷新外层 activeProject */
  readonly onProjectUpdated?: (nextProject: ProjectState) => void;
  readonly onRequestCloudSignIn?: () => void;
  /** 打开全局设置中心（可指定直达某个设置页签，如 skills / cloud） */
  readonly onOpenSettings?: (tab?: ProviderSettingsTab) => void;
  /** 策划立项页点击「基于此策划开发游戏」完成挂载后的外层联动 */
  readonly onStartedGameDev?: (result: {
    readonly project: ProjectState;
    readonly engineKind: ProjectEngineKind;
  }) => void;
  /** 渲染按需打开的功能页面标签内容（模板库 / 资产库） */
  readonly renderPageTab?: (pageId: WorkbenchPageId) => React.ReactNode;
  /** 外部打开/聚焦标签页指令 */
  readonly openRequest?: WorkbenchOpenRequest | null;
  /** 外部（如点击聊天面板变更文件）请求直达指定路径的 Git Diff */
  readonly focusDiffFile?: { readonly path: string; readonly nonce: number } | null;
  /** 底部内嵌终端抽屉显隐（受控时由外层 app.tsx 支持 Ctrl+` 全局切换） */
  readonly terminalOpen?: boolean;
  readonly onToggleTerminal?: () => void;
  /** 收起右侧工作台面板（独立副屏弹出窗口时不传） */
  readonly onCollapse?: () => void;
  /** 请求展开右侧工作台（例如悬浮预览点击「收回面板」时展开宿主） */
  readonly onRequestOpen?: () => void;
  /** 实时预览悬浮窗形态变化回调，供宿主在收起右侧栏时保活悬浮窗 */
  readonly onPreviewFloatingChange?: (floating: boolean) => void;
}

export function WorkbenchPanel(props: WorkbenchPanelProps): React.ReactElement {
  const {
    project,
    activeConversationId = "",
    workspaceRevision,
    hostVisible = true,
    maximized,
    isPopout = false,
    initialTab = "new-tab",
    onToggleMaximize,
    onWorkspaceChanged,
    onRequestTrustProject,
    onInsertChatMention,
    cloudConnected = false,
    linkedCloudSummary = null,
    onProjectUpdated,
    onRequestCloudSignIn,
    onOpenSettings,
    onStartedGameDev,
    renderPageTab,
    openRequest = null,
    focusDiffFile = null,
    terminalOpen: controlledTerminalOpen,
    onToggleTerminal,
    onCollapse,
    onRequestOpen,
    onPreviewFloatingChange,
  } = props;
  const { dict, locale } = useStudioPreferences();
  const [localTerminalOpen, setLocalTerminalOpen] = useState(false);
  const terminalVisible = controlledTerminalOpen ?? localTerminalOpen;
  const toggleTerminal = onToggleTerminal ?? (() => setLocalTerminalOpen((v) => !v));

  const buildInitialTabsForProject = useCallback((): ProjectWorkbenchTabsState => {
    if (initialTab === "canvas") {
      const t: WorkbenchTab = {
        id: nextWorkbenchTabId("canvas"),
        kind: "canvas",
        boardId: "main",
        title: dict.workbench.tabCanvas,
      };
      return { tabs: [t], activeTabId: t.id };
    }
    if (initialTab === "preview") {
      const t: WorkbenchTab = {
        id: nextWorkbenchTabId("preview"),
        kind: "preview",
        title: dict.workbench.tabPreview,
        modePreference: "auto",
      };
      return { tabs: [t], activeTabId: t.id };
    }
    if (initialTab === "planner") {
      const t: WorkbenchTab = {
        id: nextWorkbenchTabId("planner"),
        kind: "planner",
        title: dict.workbench.tabPlanner,
      };
      return { tabs: [t], activeTabId: t.id };
    }
    if (initialTab === "changes") {
      const t: WorkbenchTab = {
        id: nextWorkbenchTabId("changes"),
        kind: "changes",
        title: dict.workbench.tabCode,
        initialSubTab: "changes",
      };
      return { tabs: [t], activeTabId: t.id };
    }
    return createEmptyNewTabState();
  }, [
    dict.workbench.tabCanvas,
    dict.workbench.tabCode,
    dict.workbench.tabPlanner,
    dict.workbench.tabPreview,
    initialTab,
  ]);

  // 按项目隔离记忆已打开的右侧工作台标签组并持久化至 localStorage，切换项目或重启客户端不丢失标签布局
  const tabsByProjectRef = useRef<Record<string, ProjectWorkbenchTabsState>>({});
  const resolveTabsForProject = useCallback(
    (targetProjectId: string): ProjectWorkbenchTabsState => {
      const cached = tabsByProjectRef.current[targetProjectId];
      if (cached) return cached;
      const restored =
        (!isPopout ? loadPersistedProjectTabs(targetProjectId) : null) ??
        buildInitialTabsForProject();
      tabsByProjectRef.current[targetProjectId] = restored;
      return restored;
    },
    [buildInitialTabsForProject, isPopout],
  );

  const [tabsBundle, setTabsBundle] = useState<{
    readonly projectId: string;
    readonly state: ProjectWorkbenchTabsState;
  }>(() => ({
    projectId: project.id,
    state: resolveTabsForProject(project.id),
  }));

  // 切换项目瞬间同步解析目标项目的标签组，绝不把上一个项目的旧画布标签带入新项目的首帧渲染
  const tabsState =
    tabsBundle.projectId === project.id ? tabsBundle.state : resolveTabsForProject(project.id);

  const currentProjectIdRef = useRef(project.id);
  currentProjectIdRef.current = project.id;
  const tabsStateRef = useRef(tabsState);
  tabsStateRef.current = tabsState;

  const updateProjectTabs = useCallback(
    (updater: (prev: ProjectWorkbenchTabsState) => ProjectWorkbenchTabsState) => {
      const ownerProjectId = project.id;
      // 丢弃旧项目异步闭包回写，防止跨项目污染 localStorage 中的标签布局
      if (currentProjectIdRef.current !== ownerProjectId) return;
      setTabsBundle((bundle) => {
        const baseState =
          bundle.projectId === ownerProjectId
            ? bundle.state
            : resolveTabsForProject(ownerProjectId);
        const next = updater(baseState);
        if (next === baseState && bundle.projectId === ownerProjectId) {
          return bundle;
        }
        tabsByProjectRef.current[ownerProjectId] = next;
        if (!isPopout) {
          savePersistedProjectTabs(ownerProjectId, next);
        }
        return { projectId: ownerProjectId, state: next };
      });
    },
    [isPopout, project.id, resolveTabsForProject],
  );

  // 解析画布动作对应的真实标签 boardId：兜底保护避免画布回调与当前激活画布标签失配导致「与 AI 对话」无反应
  const resolveCreationTargetBoardId = useCallback((requestedBoardId: string): string => {
    const curTabs = tabsStateRef.current;
    if (curTabs.tabs.some((t) => t.kind === "canvas" && t.boardId === requestedBoardId)) {
      return requestedBoardId;
    }
    const curActive = curTabs.tabs.find((t) => t.id === curTabs.activeTabId);
    if (curActive?.kind === "canvas") {
      return curActive.boardId;
    }
    return requestedBoardId;
  }, []);

  // 切换项目时同步重置该项目的瞬态工作台状态
  const lastProjectIdRef = useRef(project.id);
  useEffect(() => {
    if (lastProjectIdRef.current === project.id) return;
    lastProjectIdRef.current = project.id;
    const restored = resolveTabsForProject(project.id);
    setTabsBundle({ projectId: project.id, state: restored });
    setBoards([]);
    setFloatingPreviewTabIds(new Set());
    setPreviewAnalysis(null);
    setPreviewAnalysisLoading(true);
    setNewTabNotice(null);
    setRenamingTabId(null);
    setTabContextMenu(null);
    setTabListOpen(false);
    setXiaomeiOpenByBoard({});
    setXiaomeiRunningByBoard({});
    setXiaomeiPendingRefsByBoard({});
    setCreationModeByBoard({});
    setCreationLabelByBoard({});
    setCreationCmdByBoard({});
    setPendingPlacesByBoard({});
    setFocusElementByBoard({});
  }, [project.id, resolveTabsForProject]);

  // LibTV 风格标签栏交互状态：双击内联重命名画布、拖拽重排、右键菜单与 ☰ 全部标签总览弹层
  const tabStripRef = useRef<HTMLDivElement | null>(null);
  const tabListAnchorRef = useRef<HTMLDivElement | null>(null);
  const tabContextAnchorRef = useRef<HTMLDivElement | null>(null);
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null);
  const [dropIndicator, setDropIndicator] = useState<{
    readonly tabId: string;
    readonly position: "before" | "after";
  } | null>(null);
  const [tabContextMenu, setTabContextMenu] = useState<{
    readonly tabId: string;
    readonly x: number;
    readonly y: number;
  } | null>(null);
  const [tabListOpen, setTabListOpen] = useState(false);
  const [tabListQuery, setTabListQuery] = useState("");
  const [syncingGameCanvases, setSyncingGameCanvases] = useState(false);

  // 每个画布标签页独立的统一创作面板状态、当前创作模式、待附加参考图、可拖拽画布占位卡与定位请求
  const [xiaomeiOpenByBoard, setXiaomeiOpenByBoard] = useState<Readonly<Record<string, boolean>>>(
    {},
  );
  const [xiaomeiRunningByBoard, setXiaomeiRunningByBoard] = useState<
    Readonly<Record<string, boolean>>
  >({});
  const [xiaomeiPendingRefsByBoard, setXiaomeiPendingRefsByBoard] = useState<
    Readonly<Record<string, readonly string[]>>
  >({});
  const [creationModeByBoard, setCreationModeByBoard] = useState<
    Readonly<Record<string, CanvasCreationModeId>>
  >({});
  const [creationLabelByBoard, setCreationLabelByBoard] = useState<
    Readonly<Record<string, string>>
  >({});
  const [cloudCredits, setCloudCredits] = useState<number | null>(null);
  const [canvasTheme, setCanvasTheme] = useState<CanvasThemeId>(
    () => loadCanvasViewportPreferences().canvasTheme,
  );
  const [openAllFeaturesNonce, setOpenAllFeaturesNonce] = useState<number | null>(null);
  const [creationCmdByBoard, setCreationCmdByBoard] = useState<
    Readonly<Record<string, CanvasCreationPanelExternalCommand>>
  >({});

  // 拉取并按需刷新云账号总积分，展示于无限画布右上角 Quiet Horizon 极简积分胶囊
  const refreshCloudCredits = useCallback(
    async (forceRefresh = false) => {
      if (!cloudConnected) {
        setCloudCredits(null);
        return;
      }
      try {
        const account = await studioApi.getCloudAccount(forceRefresh);
        setCloudCredits(
          account.connected && typeof account.credits === "number" ? account.credits : null,
        );
      } catch {
        // 离线或弱网时静默容错，不影响本地画布创作
      }
    },
    [cloudConnected],
  );

  useEffect(() => {
    void refreshCloudCredits(false);
  }, [refreshCloudCredits]);
  const [pendingPlacesByBoard, setPendingPlacesByBoard] = useState<
    Readonly<Record<string, readonly CanvasPendingPlace[]>>
  >({});
  const pendingPlacesRef = useRef(pendingPlacesByBoard);
  pendingPlacesRef.current = pendingPlacesByBoard;
  const [focusElementByBoard, setFocusElementByBoard] = useState<
    Readonly<Record<string, { readonly id: string; readonly nonce: number }>>
  >({});

  // 项目元数据缓存：画布板列表、文件树、扁平文件路径与自动预览分析快照
  const [boards, setBoards] = useState<readonly CanonicalCanvasBoard[]>([]);
  const [tree, setTree] = useState<readonly WorkspaceFileNode[]>([]);
  const [previewAnalysis, setPreviewAnalysis] = useState<ProjectPreviewAnalysis | null>(null);
  const [previewAnalysisLoading, setPreviewAnalysisLoading] = useState<boolean>(true);
  const [creatingTabItem, setCreatingTabItem] = useState(false);
  const [newTabNotice, setNewTabNotice] = useState<string | null>(null);

  const flatFiles = useMemo(() => flattenWorkspaceFiles(tree), [tree]);

  const overviewSeqRef = useRef(0);
  const loadWorkspaceOverview = useCallback(async () => {
    const reqProjectId = project.id;
    const seq = ++overviewSeqRef.current;
    const [filesRes, boardsRes, analysisRes] = await Promise.all([
      studioApi.listProjectFiles(reqProjectId).catch(() => null),
      studioApi.listCanvasBoards(reqProjectId).catch(() => null),
      studioApi.getPreviewAnalysis(reqProjectId).catch(() => null),
    ]);
    // 丢弃切走项目后或被新刷新超越的过期异步响应
    if (currentProjectIdRef.current !== reqProjectId || overviewSeqRef.current !== seq) {
      return;
    }
    if (filesRes) setTree(filesRes.tree);
    if (boardsRes) {
      setBoards(boardsRes.boards);
      // 将已打开的画布标签与磁盘最新画布列表对齐：同步最新标题并自动剔除磁盘已不存在的失效幽灵标签
      updateProjectTabs((prev) => reconcileCanvasTabsWithDiskBoards(prev, boardsRes.boards));
    }
    setPreviewAnalysis(analysisRes);
    setPreviewAnalysisLoading(false);
  }, [project.id, updateProjectTabs]);

  useEffect(() => {
    void loadWorkspaceOverview();
  }, [loadWorkspaceOverview, workspaceRevision]);

  // 记录正在悬浮窗中显示的预览标签 ID 集合（支持任意预览标签悬浮保活）
  const [floatingPreviewTabIds, setFloatingPreviewTabIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const previewFloating = floatingPreviewTabIds.size > 0;
  const onPreviewFloatingChangeRef = useRef(onPreviewFloatingChange);
  onPreviewFloatingChangeRef.current = onPreviewFloatingChange;
  useEffect(() => {
    onPreviewFloatingChangeRef.current?.(previewFloating);
  }, [previewFloating]);
  useEffect(() => () => onPreviewFloatingChangeRef.current?.(false), []);

  // 云绑定治理忙碌状态
  const [bindingBusy, setBindingBusy] = useState(false);
  const [bindingError, setBindingError] = useState<string | null>(null);

  const boundCloudId = resolveProjectCloudId(project);
  const syncState = project.cloudBinding?.syncState;
  const isCloudReadOnly = Boolean(linkedCloudSummary?.readOnly);

  // 「变更与文件」按需标签页内部状态
  const [codeSubTab, setCodeSubTab] = useState<"changes" | "source" | "revisions">("changes");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<string>("");
  const [fileTruncated, setFileTruncated] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [savingFileToLib, setSavingFileToLib] = useState(false);
  const [savedFileToLibPath, setSavedFileToLibPath] = useState<string | null>(null);

  const [revisions, setRevisions] = useState<
    ReadonlyArray<{
      readonly commit_seq: number;
      readonly parent_commit_seq: number;
      readonly source_kind: CommitSourceKind;
      readonly owner_conversation_id: string | null;
      readonly tree_cas_sha256: string;
    }>
  >([]);

  const loadRevisions = useCallback(async () => {
    try {
      const rRes = await studioApi.getHarnessRevisions(project.id);
      setRevisions([...rRes.revisions].sort((a, b) => b.commit_seq - a.commit_seq));
    } catch {
      // 忽略瞬时刷新异常
    }
  }, [project.id]);

  const activeTab =
    tabsState.tabs.find((t) => t.id === tabsState.activeTabId) ?? tabsState.tabs[0] ?? null;

  useEffect(() => {
    if (activeTab?.kind === "changes" && codeSubTab === "revisions") {
      void loadRevisions();
    }
  }, [activeTab?.kind, codeSubTab, loadRevisions, workspaceRevision]);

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

  useEffect(() => {
    if (selectedPath) {
      void handleSelectFile(selectedPath);
    }
  }, [workspaceRevision, selectedPath, handleSelectFile]);

  // 便捷打开各类标签页
  const openCanvasTab = useCallback(
    (boardId: string, title?: string) => {
      const resolvedTitle =
        title?.trim() ||
        boards.find((b) => b.id === boardId)?.title ||
        (boardId === "main" ? dict.workbench.tabCanvas : boardId);
      updateProjectTabs((prev) =>
        openOrFocusWorkbenchTab(prev, {
          id: nextWorkbenchTabId("canvas"),
          kind: "canvas",
          boardId,
          title: resolvedTitle,
        }),
      );
    },
    [boards, dict.workbench.tabCanvas, updateProjectTabs],
  );

  const openDocumentTab = useCallback(
    (relativePath: string, title?: string) => {
      const cleanPath = relativePath.replace(/\\/gu, "/");
      updateProjectTabs((prev) =>
        openOrFocusWorkbenchTab(prev, {
          id: nextWorkbenchTabId("document"),
          kind: "document",
          relativePath: cleanPath,
          title: title?.trim() || basenameOfPath(cleanPath),
        }),
      );
    },
    [updateProjectTabs],
  );

  const openTableTab = useCallback(
    (relativePath: string, title?: string) => {
      const cleanPath = relativePath.replace(/\\/gu, "/");
      updateProjectTabs((prev) =>
        openOrFocusWorkbenchTab(prev, {
          id: nextWorkbenchTabId("table"),
          kind: "table",
          relativePath: cleanPath,
          title: title?.trim() || basenameOfPath(cleanPath),
        }),
      );
    },
    [updateProjectTabs],
  );

  const openFileTab = useCallback(
    (relativePath: string) => {
      const cleanPath = relativePath.replace(/\\/gu, "/");
      if (isMarkdownDocPath(cleanPath)) {
        openDocumentTab(cleanPath);
        return;
      }
      if (isGameDataTablePath(cleanPath)) {
        openTableTab(cleanPath);
        return;
      }
      updateProjectTabs((prev) =>
        openOrFocusWorkbenchTab(prev, {
          id: nextWorkbenchTabId("file"),
          kind: "file",
          relativePath: cleanPath,
          title: basenameOfPath(cleanPath),
        }),
      );
    },
    [openDocumentTab, openTableTab, updateProjectTabs],
  );

  const openPreviewTab = useCallback(
    (options?: {
      readonly modePreference?: PreviewModePreference;
      readonly customUrl?: string;
      readonly allowDuplicate?: boolean;
    }) => {
      const pref = options?.modePreference ?? "auto";
      const url = options?.customUrl;
      const title =
        pref === "url" && url ? formatPreviewUrlLabel(url) : dict.workbench.tabPreview;
      updateProjectTabs((prev) =>
        openOrFocusWorkbenchTab(
          prev,
          {
            id: nextWorkbenchTabId("preview"),
            kind: "preview",
            title,
            modePreference: pref,
            ...(url ? { customUrl: url } : {}),
          },
          { allowDuplicate: options?.allowDuplicate },
        ),
      );
    },
    [dict.workbench.tabPreview, updateProjectTabs],
  );

  const openPlannerTab = useCallback(() => {
    updateProjectTabs((prev) =>
      openOrFocusWorkbenchTab(prev, {
        id: nextWorkbenchTabId("planner"),
        kind: "planner",
        title: dict.workbench.tabPlanner,
      }),
    );
  }, [dict.workbench.tabPlanner, updateProjectTabs]);

  const openChangesTab = useCallback(
    (subTab?: "changes" | "source" | "revisions") => {
      if (subTab) setCodeSubTab(subTab);
      updateProjectTabs((prev) =>
        openOrFocusWorkbenchTab(prev, {
          id: nextWorkbenchTabId("changes"),
          kind: "changes",
          title: dict.workbench.tabCode,
          ...(subTab ? { initialSubTab: subTab } : {}),
        }),
      );
    },
    [dict.workbench.tabCode, updateProjectTabs],
  );

  const openBuiltInPageTab = useCallback(
    (pageId: WorkbenchPageId) => {
      const label = dict.projectRail[pageId];
      updateProjectTabs((prev) =>
        openOrFocusWorkbenchTab(prev, {
          id: nextWorkbenchTabId("page"),
          kind: "page",
          pageId,
          title: label,
        }),
      );
    },
    [dict.projectRail, updateProjectTabs],
  );

  // 新建一个画布板并在标签页打开（若工程已绑定云端 Game，同步在云端创建同项目子画布，实现单项目多画布云互通）
  const handleCreateNewCanvasBoard = useCallback(async () => {
    if (creatingTabItem) return;
    if (!isProjectTrustedToRun(project)) {
      setNewTabNotice(dict.workbench.untrustedCreateNotice);
      onRequestTrustProject?.();
      return;
    }
    setCreatingTabItem(true);
    setNewTabNotice(null);
    try {
      const existing = (await studioApi.listCanvasBoards(project.id)).boards;
      const nextIndex = existing.length + 1;
      const title = `${dict.workbench.newBoardDefaultTitle} ${String(nextIndex)}`;
      const created = await studioApi.createCanvasBoard(project.id, { title });
      setBoards((prev) => [...prev.filter((b) => b.id !== created.board.id), created.board]);
      openCanvasTab(created.board.id, created.board.title);
      onWorkspaceChanged?.();
    } catch (err) {
      setNewTabNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingTabItem(false);
    }
  }, [
    creatingTabItem,
    dict.workbench.newBoardDefaultTitle,
    dict.workbench.untrustedCreateNotice,
    onRequestTrustProject,
    onWorkspaceChanged,
    openCanvasTab,
    project,
  ]);

  // 主动拉取当前项目所属云端 Game 下的全部多画布并补齐本地缺失画布
  const handleSyncGameCanvases = useCallback(async () => {
    if (syncingGameCanvases || !cloudConnected) return;
    setSyncingGameCanvases(true);
    try {
      const res = await studioApi.syncGameCanvases(project.id);
      setBoards(res.boards);
      onProjectUpdated?.(res.project);
      onWorkspaceChanged?.();
    } catch (err) {
      setBindingError(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncingGameCanvases(false);
    }
  }, [cloudConnected, onProjectUpdated, onWorkspaceChanged, project.id, syncingGameCanvases]);

  // 删除非主画布的子画布板（本地与云端联动删除，主画布受保护不可删除）
  const handleDeleteCanvasBoard = useCallback(
    async (tab: Extract<WorkbenchTab, { kind: "canvas" }>) => {
      if (tab.boardId === "main" || boards.length <= 1) return;
      if (!isProjectTrustedToRun(project)) {
        onRequestTrustProject?.();
        return;
      }
      const confirmMsg = dict.workbench.tabDeleteCanvasConfirm.replace("{title}", tab.title);
      if (!window.confirm(confirmMsg)) return;
      try {
        const res = await studioApi.deleteCanvasBoard(project.id, tab.boardId);
        setBoards(res.boards);
        setXiaomeiOpenByBoard((prev) => {
          const next = { ...prev };
          delete next[tab.boardId];
          return next;
        });
        setXiaomeiRunningByBoard((prev) => {
          const next = { ...prev };
          delete next[tab.boardId];
          return next;
        });
        setXiaomeiPendingRefsByBoard((prev) => {
          const next = { ...prev };
          delete next[tab.boardId];
          return next;
        });
        setFloatingPreviewTabIds((prev) => prev);
        updateProjectTabs((prev) => closeWorkbenchTab(prev, tab.id));
        onWorkspaceChanged?.();
      } catch (err) {
        setBindingError(err instanceof Error ? err.message : String(err));
      }
    },
    [
      boards.length,
      dict.workbench.tabDeleteCanvasConfirm,
      onRequestTrustProject,
      onWorkspaceChanged,
      project,
      updateProjectTabs,
    ],
  );

  // 新建一个 Markdown 策划文档并在文档标签页打开
  const handleCreateNewDocument = useCallback(async () => {
    if (creatingTabItem) return;
    if (!isProjectTrustedToRun(project)) {
      setNewTabNotice(dict.workbench.untrustedCreateNotice);
      onRequestTrustProject?.();
      return;
    }
    setCreatingTabItem(true);
    setNewTabNotice(null);
    try {
      const existingSet = new Set(flatFiles.map((p) => p.toLowerCase()));
      for (const t of tabsState.tabs) {
        if (t.kind === "document") existingSet.add(t.relativePath.toLowerCase());
      }
      let candidate = "design/gdd.md";
      if (existingSet.has(candidate)) {
        const stamp = new Date().toISOString().slice(11, 19).replace(/:/gu, "");
        candidate = `design/doc_${stamp}.md`;
        let suffix = 2;
        while (existingSet.has(candidate.toLowerCase())) {
          candidate = `design/doc_${stamp}_${String(suffix)}.md`;
          suffix += 1;
        }
      }
      const initialContent =
        locale === "zh-CN"
          ? `# 新策划文档\n\n## 核心目标\n\n- \n`
          : `# New Design Document\n\n## Core Goals\n\n- \n`;
      await studioApi.writeCanvasDocument(project.id, {
        relativePath: candidate,
        content: initialContent,
      });
      await loadWorkspaceOverview();
      openDocumentTab(candidate);
      onWorkspaceChanged?.();
    } catch (err) {
      setNewTabNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingTabItem(false);
    }
  }, [
    creatingTabItem,
    dict.workbench.untrustedCreateNotice,
    flatFiles,
    loadWorkspaceOverview,
    locale,
    onRequestTrustProject,
    onWorkspaceChanged,
    openDocumentTab,
    project,
    tabsState.tabs,
  ]);

  // 响应外部下发的打开/聚焦请求（仅当 nonce 变更时触发）
  const lastHandledNonceRef = useRef<number>(-1);
  useEffect(() => {
    if (!openRequest || openRequest.nonce === lastHandledNonceRef.current) return;
    lastHandledNonceRef.current = openRequest.nonce;
    switch (openRequest.kind) {
      case "new-tab":
        updateProjectTabs(openNewLauncherTab);
        return;
      case "canvas":
        openCanvasTab(openRequest.boardId ?? "main", openRequest.title);
        return;
      case "preview":
        openPreviewTab({
          modePreference: openRequest.modePreference ?? "auto",
          customUrl: openRequest.customUrl,
        });
        return;
      case "planner":
        openPlannerTab();
        return;
      case "document":
        openDocumentTab(openRequest.relativePath, openRequest.title);
        return;
      case "table":
        openTableTab(openRequest.relativePath, openRequest.title);
        return;
      case "changes":
        openChangesTab(openRequest.subTab);
        return;
      case "page":
        openBuiltInPageTab(openRequest.pageId);
        return;
    }
  }, [
    openBuiltInPageTab,
    openCanvasTab,
    openChangesTab,
    openDocumentTab,
    openPlannerTab,
    openPreviewTab,
    openRequest,
    openTableTab,
    updateProjectTabs,
  ]);

  // 点击聊天面板中的变更文件时，按需打开「变更与文件」标签页并定位 Diff
  const lastDiffNonceRef = useRef<number>(-1);
  useEffect(() => {
    if (!focusDiffFile?.path || focusDiffFile.nonce === lastDiffNonceRef.current) return;
    lastDiffNonceRef.current = focusDiffFile.nonce;
    openChangesTab("changes");
  }, [focusDiffFile, openChangesTab]);

  // 关闭标签页（若关闭的是正在悬浮的预览标签，同步释放悬浮标记）
  const handleCloseTab = useCallback(
    (tabId: string) => {
      setFloatingPreviewTabIds((prev) => {
        if (!prev.has(tabId)) return prev;
        const next = new Set(prev);
        next.delete(tabId);
        return next;
      });
      if (renamingTabId === tabId) setRenamingTabId(null);
      updateProjectTabs((prev) => closeWorkbenchTab(prev, tabId));
    },
    [renamingTabId, updateProjectTabs],
  );

  // 批量关闭其他或右侧标签页时同步清理被关掉的悬浮预览状态
  const syncFloatingAfterBulkTabs = useCallback(
    (nextTabs: readonly WorkbenchTab[]) => {
      const aliveIds = new Set(nextTabs.map((t) => t.id));
      setFloatingPreviewTabIds((prev) => {
        let changed = false;
        const next = new Set<string>();
        for (const id of prev) {
          if (aliveIds.has(id)) next.add(id);
          else changed = true;
        }
        return changed ? next : prev;
      });
    },
    [],
  );

  // 双击画布标签页内联重命名并持久化回 .meowa/canvas/boards/<boardId>.json
  const handleStartRenameTab = useCallback((tab: WorkbenchTab) => {
    if (tab.kind !== "canvas") return;
    setRenamingTabId(tab.id);
    setRenameDraft(tab.title);
  }, []);

  const handleCommitRenameTab = useCallback(
    async (tab: WorkbenchTab) => {
      if (tab.kind !== "canvas") {
        setRenamingTabId(null);
        return;
      }
      const trimmed = renameDraft.trim();
      setRenamingTabId(null);
      if (!trimmed || trimmed === tab.title) return;
      updateProjectTabs((prev) =>
        patchWorkbenchTab(prev, tab.id, (cur) =>
          cur.kind === "canvas" ? { ...cur, title: trimmed } : cur,
        ),
      );
      setBoards((prev) =>
        prev.map((b) => (b.id === tab.boardId ? { ...b, title: trimmed } : b)),
      );
      if (!isProjectTrustedToRun(project)) return;
      try {
        const renamed = await studioApi.renameCanvasBoard(project.id, tab.boardId, trimmed);
        setBoards((prev) =>
          prev.map((b) => (b.id === renamed.board.id ? renamed.board : b)),
        );
        onWorkspaceChanged?.();
      } catch {
        // 写盘或云端改名失败时下一次刷新会自动对齐磁盘标题
      }
    },
    [onWorkspaceChanged, project, renameDraft, updateProjectTabs],
  );

  // 为当前游戏工程创建实例级隔离的画布宿主运行期适配器（杜绝全局单例污染）
  const canvasAdapter = useMemo<CanvasRuntimeAdapter>(
    () => ({
      listBoards: async () => (await studioApi.listCanvasBoards(project.id)).boards,
      getBoard: async (boardId) => (await studioApi.getCanvasBoard(project.id, boardId)).board,
      saveBoard: async (board, expectedSha256) => {
        const res = await studioApi.saveCanvasBoard(project.id, board, expectedSha256);
        setBoards((prev) => prev.map((b) => (b.id === res.board.id ? res.board : b)));
        return res;
      },
      readBoundDocument: (relativePath) =>
        studioApi.readCanvasDocument(project.id, relativePath),
      writeBoundDocument: (params) => studioApi.writeCanvasDocument(project.id, params),
      readBoundTable: (relativePath) => studioApi.readCanvasTable(project.id, relativePath),
      writeBoundTable: (params) => studioApi.writeCanvasTable(project.id, params),
      readSplitSource: (assetId) => studioApi.readSplitSource(project.id, assetId),
      saveSplitSource: (params) =>
        studioApi.saveSplitSource(project.id, params.assetId, {
          manifest: params.manifest,
          companionFilesBase64: params.companionFilesBase64,
        }),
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
        const targetBoardId = resolveCreationTargetBoardId(req.boardId);
        setXiaomeiOpenByBoard((prev) => ({ ...prev, [targetBoardId]: true }));
        setCreationModeByBoard((prev) => ({
          ...prev,
          [targetBoardId]: req.selectedNode?.type === "image" ? "image-edit" : "perfect-pixel",
        }));
        setCreationCmdByBoard((prev) => ({
          ...prev,
          [targetBoardId]: {
            nonce: Date.now(),
            kind: "launch-mode",
            mode: req.selectedNode?.type === "image" ? "image-edit" : "perfect-pixel",
            openSettings: true,
            ...(req.selectedNode?.type === "image"
              ? { referenceElementIds: [req.selectedNode.id] }
              : {}),
            worldAnchor: { x: req.worldX, y: req.worldY },
          },
        }));
      },
      onLaunchCreationMode: ({
        boardId,
        mode,
        workflow,
        openSettings,
        referenceElementIds,
        prefillPrompt,
        worldAnchor,
      }) => {
        const targetBoardId = resolveCreationTargetBoardId(boardId);
        setXiaomeiOpenByBoard((prev) => ({ ...prev, [targetBoardId]: true }));
        setCreationModeByBoard((prev) => ({ ...prev, [targetBoardId]: mode }));
        setCreationCmdByBoard((prev) => ({
          ...prev,
          [targetBoardId]: {
            nonce: Date.now(),
            kind: "launch-mode",
            mode,
            ...(workflow ? { workflow: workflow as MeowaV2WorkflowKind } : {}),
            ...(openSettings ? { openSettings } : {}),
            ...(referenceElementIds?.length ? { referenceElementIds } : {}),
            ...(prefillPrompt ? { prompt: prefillPrompt } : {}),
            ...(worldAnchor ? { worldAnchor } : {}),
          },
        }));
      },
      onSubmitLaunchpadPrompt: ({ boardId, prompt, worldAnchor }) => {
        const targetBoardId = resolveCreationTargetBoardId(boardId);
        setXiaomeiOpenByBoard((prev) => ({ ...prev, [targetBoardId]: true }));
        setCreationCmdByBoard((prev) => ({
          ...prev,
          [targetBoardId]: {
            nonce: Date.now(),
            kind: "submit-prompt",
            prompt,
            worldAnchor,
          },
        }));
      },
      onRunImageTool: ({ boardId, tool, element, worldAnchor }) => {
        const targetBoardId = resolveCreationTargetBoardId(boardId);
        setXiaomeiOpenByBoard((prev) => ({ ...prev, [targetBoardId]: true }));
        setCreationModeByBoard((prev) => ({ ...prev, [targetBoardId]: "image-edit" }));
        setCreationCmdByBoard((prev) => ({
          ...prev,
          [targetBoardId]: {
            nonce: Date.now(),
            kind: "run-tool",
            mode: "image-edit",
            workflow: tool as MeowaV2WorkflowKind,
            referenceElementIds: [element.id],
            worldAnchor,
          },
        }));
      },
      onJumpToSceneEntry: (engine, targetPath) => {
        openPreviewTab({ modePreference: engine === "godot" ? "godot" : "web" });
        if (engine === "godot") {
          void studioApi.startGodotPreview(project.id, { scenePath: targetPath }).catch(() => undefined);
        } else {
          void studioApi.startWebPreview(project.id, {}).catch(() => undefined);
        }
      },
      importDroppedMedia: async (params) => {
        if (!project.trustedAt) {
          onRequestTrustProject?.();
          throw new Error("Project is untrusted");
        }
        const res = await studioApi.importCanvasDroppedMedia(project.id, params.boardId, {
          filename: params.filename,
          mimeType: params.mimeType,
          base64Data: params.base64Data,
          worldX: params.worldX,
          worldY: params.worldY,
          ...(params.width !== undefined ? { width: params.width } : {}),
          ...(params.height !== undefined ? { height: params.height } : {}),
        });
        setBoards((prev) => prev.map((b) => (b.id === res.board.id ? res.board : b)));
        onWorkspaceChanged?.();
        return res;
      },
      onOpenXiaomeiAgent: ({ boardId, referenceElementIds, toggleIfNoRefs }) => {
        const targetBoardId = resolveCreationTargetBoardId(boardId);
        const hasRefs = Boolean(referenceElementIds && referenceElementIds.length > 0);
        if (hasRefs && referenceElementIds) {
          setXiaomeiPendingRefsByBoard((prev) => ({
            ...prev,
            [targetBoardId]: [...new Set([...(prev[targetBoardId] ?? []), ...referenceElementIds])],
          }));
          setXiaomeiOpenByBoard((prev) => ({ ...prev, [targetBoardId]: true }));
          return;
        }
        setXiaomeiOpenByBoard((prev) => ({
          ...prev,
          [targetBoardId]: toggleIfNoRefs ? !prev[targetBoardId] : true,
        }));
      },
    }),
    [
      isCloudReadOnly,
      onInsertChatMention,
      onRequestTrustProject,
      onWorkspaceChanged,
      openPreviewTab,
      project.id,
      project.trustedAt,
      resolveCreationTargetBoardId,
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

  const hasMainBoardOpen = tabsState.tabs.some(
    (t) => t.kind === "canvas" && t.boardId === "main",
  );

  // 为每个动态标签解析展示图标与标签文本
  const renderTabMeta = (tab: WorkbenchTab): { icon: React.ReactNode; label: string } => {
    switch (tab.kind) {
      case "new-tab":
        return {
          icon: <Plus className="h-3.5 w-3.5" strokeWidth={1.7} />,
          label: dict.workbench.newTab,
        };
      case "canvas":
        return {
          icon: <LayoutGrid className="h-3.5 w-3.5" strokeWidth={1.6} />,
          label: tab.title,
        };
      case "document":
        return {
          icon: <FileText className="h-3.5 w-3.5" strokeWidth={1.6} />,
          label: tab.title,
        };
      case "table":
        return {
          icon: <Table2 className="h-3.5 w-3.5" strokeWidth={1.6} />,
          label: tab.title,
        };
      case "file":
        return {
          icon: <Code2 className="h-3.5 w-3.5" strokeWidth={1.6} />,
          label: tab.title,
        };
      case "preview":
        return {
          icon:
            tab.modePreference === "url" ? (
              <Link2 className="h-3.5 w-3.5" strokeWidth={1.6} />
            ) : tab.modePreference === "godot" ||
              (tab.modePreference === "auto" && previewAnalysis?.recommendedType === "godot") ? (
              <Gamepad2 className="h-3.5 w-3.5" strokeWidth={1.6} />
            ) : (
              <Globe className="h-3.5 w-3.5" strokeWidth={1.6} />
            ),
          label: tab.title,
        };
      case "planner":
        return {
          icon: <ClipboardList className="h-3.5 w-3.5" strokeWidth={1.6} />,
          label: tab.title,
        };
      case "changes":
        return {
          icon: <GitBranch className="h-3.5 w-3.5" strokeWidth={1.6} />,
          label: tab.title,
        };
      case "page":
        return {
          icon:
            tab.pageId === "templates" ? (
              <LayoutDashboard className="h-3.5 w-3.5" strokeWidth={1.6} />
            ) : (
              <Images className="h-3.5 w-3.5" strokeWidth={1.6} />
            ),
          label: tab.title,
        };
    }
  };

  // 计算副屏弹出时应携带的 tab 参数
  const popoutTabParam: WorkbenchTabId =
    activeTab?.kind === "canvas"
      ? "canvas"
      : activeTab?.kind === "preview"
        ? "preview"
        : activeTab?.kind === "planner"
          ? "planner"
          : activeTab?.kind === "changes"
            ? "changes"
            : "new-tab";

  // 当前激活标签是否为无限画布：画布模式下整个工作台区域 100% 全屏出血承载画布，顶部标签与工具胶囊内嵌悬浮于画布之上，右侧创作面板通顶到底（对齐网页版布局）
  const isCanvasTabActive = activeTab?.kind === "canvas";

  // 渲染可复用的多标签胶囊列表（floatingInCanvas=true 时采用 Quiet Horizon 单色内嵌悬浮胶囊样式）
  const renderTabsStripContent = (floatingInCanvas: boolean) => (
    <div
      className={
        floatingInCanvas
          ? "inline-flex h-9 max-w-full items-center gap-0.5 rounded-[12px] border p-[3px] backdrop-blur-md"
          : "flex min-w-0 flex-1 items-center gap-0.5"
      }
      style={
        floatingInCanvas
          ? {
              backgroundColor: "var(--qh-surface)",
              borderColor: "var(--qh-line)",
              color: "var(--qh-muted)",
              boxShadow: "var(--qh-elevation-bar)",
            }
          : undefined
      }
    >
      <div
        ref={tabStripRef}
        onWheel={(e) => {
          const el = tabStripRef.current;
          if (!el || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
          if (el.scrollWidth > el.clientWidth) {
            el.scrollLeft += e.deltaY;
          }
        }}
        className={`flex min-w-0 items-center overflow-x-auto ${floatingInCanvas ? "gap-0.5" : "py-1"}`}
        style={{ scrollbarWidth: "none" }}
      >
        {tabsState.tabs.map((tabItem, index) => {
          const meta = renderTabMeta(tabItem);
          const isTabItemActive = tabItem.id === activeTab?.id;
          const prevActive = index > 0 && tabsState.tabs[index - 1]?.id === activeTab?.id;
          const showLeftDivider =
            !floatingInCanvas && index > 0 && !isTabItemActive && !prevActive;
          const isRenaming = renamingTabId === tabItem.id;
          const dropSide =
            dropIndicator?.tabId === tabItem.id ? dropIndicator.position : null;

          return (
            <DynamicTabPill
              key={tabItem.id}
              quietHorizon={floatingInCanvas}
              active={isTabItemActive}
              showLeftDivider={showLeftDivider}
              canRename={tabItem.kind === "canvas"}
              isRenaming={isRenaming}
              renameDraft={isRenaming ? renameDraft : ""}
              onRenameDraftChange={setRenameDraft}
              onStartRename={() => handleStartRenameTab(tabItem)}
              onCommitRename={() => void handleCommitRenameTab(tabItem)}
              onCancelRename={() => setRenamingTabId(null)}
              isDragging={draggedTabId === tabItem.id}
              dropSide={dropSide}
              onDragStart={() => setDraggedTabId(tabItem.id)}
              onDragOver={(position) => {
                if (!draggedTabId || draggedTabId === tabItem.id) return;
                setDropIndicator((cur) =>
                  cur?.tabId === tabItem.id && cur.position === position
                    ? cur
                    : { tabId: tabItem.id, position },
                );
              }}
              onDragEnd={() => {
                setDraggedTabId(null);
                setDropIndicator(null);
              }}
              onDrop={(position) => {
                if (draggedTabId && draggedTabId !== tabItem.id) {
                  const reordered = reorderWorkbenchTabs(
                    tabsState,
                    draggedTabId,
                    tabItem.id,
                    position,
                  );
                  updateProjectTabs(() => reordered);
                  const openCanvasOrder = reordered.tabs
                    .filter(
                      (t): t is Extract<WorkbenchTab, { kind: "canvas" }> =>
                        t.kind === "canvas",
                    )
                    .map((t) => t.boardId);
                  const openSet = new Set(openCanvasOrder);
                  const fullBoardOrder = [
                    ...openCanvasOrder,
                    ...boards.map((b) => b.id).filter((id) => !openSet.has(id)),
                  ];
                  if (fullBoardOrder.length > 1 && isProjectTrustedToRun(project)) {
                    void studioApi
                      .reorderCanvasBoards(project.id, fullBoardOrder)
                      .then((res) => setBoards(res.boards))
                      .catch(() => undefined);
                  }
                }
                setDraggedTabId(null);
                setDropIndicator(null);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setTabContextMenu({
                  tabId: tabItem.id,
                  x: Math.min(e.clientX, window.innerWidth - 210),
                  y: Math.min(e.clientY, window.innerHeight - 220),
                });
              }}
              icon={floatingInCanvas && tabItem.kind === "canvas" ? null : meta.icon}
              label={meta.label}
              tooltip={
                tabItem.kind === "canvas"
                  ? `${meta.label} · ${dict.workbench.tabRenameDoubleClickHint}`
                  : meta.label
              }
              closeLabel={dict.workbench.closeTab}
              onSelect={() =>
                updateProjectTabs((prev) => ({ ...prev, activeTabId: tabItem.id }))
              }
              onClose={() => handleCloseTab(tabItem.id)}
            />
          );
        })}
      </div>

      {/* 全部标签与未打开画布总览弹层按钮（内嵌画布胶囊中采用网页同款 ••• 图标 + 竖向细分隔线 + 右侧 + 按钮） */}
      <div ref={tabListAnchorRef} className="relative shrink-0">
        <button
          type="button"
          onClick={() => {
            setTabListQuery("");
            setTabListOpen((v) => !v);
          }}
          title={dict.workbench.tabListTooltip}
          aria-label={dict.workbench.tabListTooltip}
          aria-haspopup="menu"
          aria-expanded={tabListOpen}
          className={
            floatingInCanvas
              ? "inline-grid h-[26px] w-[26px] place-items-center rounded-[7px] transition-colors hover:bg-[var(--qh-raised)] hover:text-[var(--qh-text)]"
              : "inline-grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)]"
          }
          style={
            floatingInCanvas
              ? {
                  backgroundColor: tabListOpen ? "var(--qh-raised)" : undefined,
                  color: tabListOpen ? "var(--qh-text)" : "var(--qh-muted)",
                }
              : {
                  backgroundColor: tabListOpen ? "var(--ui-bg-hover)" : undefined,
                  color: tabListOpen ? "var(--ui-text-primary)" : "var(--ui-text-secondary)",
                }
          }
        >
          {floatingInCanvas ? (
            <MoreHorizontal className="h-3.5 w-3.5" strokeWidth={1.8} />
          ) : (
            <List className="h-3.5 w-3.5" strokeWidth={1.8} />
          )}
        </button>

        {tabListOpen ? (
          <PopoverMenu
            anchorRef={tabListAnchorRef}
            onClose={() => setTabListOpen(false)}
            className="left-0 top-9 w-[290px] p-2"
          >
            <div
              className="mb-2 flex items-center gap-1.5 rounded-lg border px-2 py-1.5"
              style={{
                backgroundColor: floatingInCanvas ? "var(--qh-raised)" : "var(--ui-bg-elevated)",
                borderColor: floatingInCanvas ? "var(--qh-line)" : "var(--ui-border)",
              }}
            >
              <Search
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: floatingInCanvas ? "var(--qh-muted)" : "var(--ui-text-muted)" }}
              />
              <input
                type="text"
                autoFocus
                value={tabListQuery}
                onChange={(e) => setTabListQuery(e.target.value)}
                placeholder={dict.workbench.tabListSearchPlaceholder}
                className="min-w-0 flex-1 bg-transparent text-xs outline-none"
                style={{ color: floatingInCanvas ? "var(--qh-text)" : "var(--ui-text-primary)" }}
              />
            </div>

            <div className="max-h-[240px] space-y-0.5 overflow-y-auto">
              <div
                className="px-2 pb-1 pt-0.5 text-[10.5px] font-medium"
                style={{ color: floatingInCanvas ? "var(--qh-muted)" : "var(--ui-text-muted)" }}
              >
                {dict.workbench.tabListOpenSection} ({tabsState.tabs.length})
              </div>
              {tabsState.tabs
                .filter((t) => {
                  const q = tabListQuery.trim().toLowerCase();
                  if (!q) return true;
                  return renderTabMeta(t).label.toLowerCase().includes(q);
                })
                .map((t) => {
                  const meta = renderTabMeta(t);
                  const isCur = t.id === activeTab?.id;
                  return (
                    <div
                      key={t.id}
                      className="group flex items-center gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-[var(--ui-bg-hover)]"
                      style={{
                        backgroundColor: isCur
                          ? floatingInCanvas
                            ? "var(--qh-control)"
                            : "var(--ui-bg-elevated)"
                          : undefined,
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          updateProjectTabs((prev) => ({ ...prev, activeTabId: t.id }));
                          setTabListOpen(false);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <span
                          style={{
                            color: isCur
                              ? floatingInCanvas
                                ? "var(--qh-text)"
                                : "var(--ui-accent)"
                              : floatingInCanvas
                                ? "var(--qh-muted)"
                                : "var(--ui-text-muted)",
                          }}
                        >
                          {meta.icon}
                        </span>
                        <span
                          className="min-w-0 flex-1 truncate"
                          style={{
                            color: isCur
                              ? floatingInCanvas
                                ? "var(--qh-text)"
                                : "var(--ui-text-primary)"
                              : floatingInCanvas
                                ? "var(--qh-muted)"
                                : "var(--ui-text-secondary)",
                            fontWeight: isCur ? 600 : 400,
                          }}
                        >
                          {meta.label}
                        </span>
                        {isCur ? (
                          <Check
                            className="h-3.5 w-3.5 shrink-0"
                            style={{
                              color: floatingInCanvas ? "var(--qh-text)" : "var(--ui-accent)",
                            }}
                          />
                        ) : null}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCloseTab(t.id)}
                        title={dict.workbench.closeTab}
                        className="inline-grid h-5 w-5 shrink-0 place-items-center rounded opacity-55 hover:opacity-100"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}

              {(() => {
                const openBoardIds = new Set(
                  tabsState.tabs
                    .filter(
                      (t): t is Extract<WorkbenchTab, { kind: "canvas" }> =>
                        t.kind === "canvas",
                    )
                    .map((t) => t.boardId),
                );
                const q = tabListQuery.trim().toLowerCase();
                const closedBoards = boards.filter(
                  (b) =>
                    !openBoardIds.has(b.id) &&
                    (!q || b.title.toLowerCase().includes(q) || b.id.toLowerCase().includes(q)),
                );
                if (closedBoards.length === 0) return null;
                return (
                  <>
                    <div
                      className="mt-2 px-2 pb-1 pt-1 text-[10.5px] font-medium"
                      style={{ color: "var(--ui-text-muted)" }}
                    >
                      {dict.workbench.tabListClosedBoardsSection}
                    </div>
                    {closedBoards.map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => {
                          openCanvasTab(b.id, b.title);
                          setTabListOpen(false);
                        }}
                        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-[var(--ui-bg-hover)]"
                        style={{ color: "var(--ui-text-secondary)" }}
                      >
                        <LayoutGrid className="h-3.5 w-3.5 shrink-0 opacity-70" />
                        <span className="min-w-0 flex-1 truncate">{b.title}</span>
                      </button>
                    ))}
                  </>
                );
              })()}
            </div>

            <div
              className="mt-2 border-t pt-2"
              style={{ borderColor: "var(--ui-border)" }}
            >
              {boundCloudId && cloudConnected ? (
                <button
                  type="button"
                  disabled={syncingGameCanvases}
                  onClick={() => {
                    setTabListOpen(false);
                    void handleSyncGameCanvases();
                  }}
                  className="mb-2 flex w-full items-center justify-center gap-1.5 rounded-md border py-1.5 text-[11px] font-medium hover:bg-[var(--ui-bg-hover)] disabled:opacity-45"
                  style={{
                    borderColor: "var(--ui-border)",
                    color: "var(--ui-text-primary)",
                  }}
                >
                  <CloudDownload
                    className={`h-3.5 w-3.5 ${syncingGameCanvases ? "animate-pulse" : ""}`}
                  />
                  <span>{dict.workbench.tabMenuSyncCloudCanvases}</span>
                </button>
              ) : null}
              <div
                className="mb-1.5 px-1 text-[10.5px] font-medium"
                style={{ color: "var(--ui-text-muted)" }}
              >
                {dict.workbench.tabListQuickCreate}
              </div>
              <div className="grid grid-cols-4 gap-1">
                <button
                  type="button"
                  disabled={creatingTabItem}
                  onClick={() => {
                    setTabListOpen(false);
                    void handleCreateNewCanvasBoard();
                  }}
                  className="flex flex-col items-center gap-1 rounded-md border py-1.5 text-[11px] hover:bg-[var(--ui-bg-hover)] disabled:opacity-45"
                  style={{
                    borderColor: "var(--ui-border)",
                    color: "var(--ui-text-primary)",
                  }}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  <span>{dict.workbench.tabQuickCanvas}</span>
                </button>
                <button
                  type="button"
                  disabled={creatingTabItem}
                  onClick={() => {
                    setTabListOpen(false);
                    void handleCreateNewDocument();
                  }}
                  className="flex flex-col items-center gap-1 rounded-md border py-1.5 text-[11px] hover:bg-[var(--ui-bg-hover)] disabled:opacity-45"
                  style={{
                    borderColor: "var(--ui-border)",
                    color: "var(--ui-text-primary)",
                  }}
                >
                  <FilePlus2 className="h-3.5 w-3.5" />
                  <span>{dict.workbench.tabQuickDoc}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTabListOpen(false);
                    openPreviewTab({ modePreference: "auto", allowDuplicate: true });
                  }}
                  className="flex flex-col items-center gap-1 rounded-md border py-1.5 text-[11px] hover:bg-[var(--ui-bg-hover)]"
                  style={{
                    borderColor: "var(--ui-border)",
                    color: "var(--ui-text-primary)",
                  }}
                >
                  <Globe className="h-3.5 w-3.5" />
                  <span>{dict.workbench.tabQuickPreview}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTabListOpen(false);
                    openPlannerTab();
                  }}
                  className="flex flex-col items-center gap-1 rounded-md border py-1.5 text-[11px] hover:bg-[var(--ui-bg-hover)]"
                  style={{
                    borderColor: "var(--ui-border)",
                    color: "var(--ui-text-primary)",
                  }}
                >
                  <ClipboardList className="h-3.5 w-3.5" />
                  <span>{dict.workbench.tabQuickPlanner}</span>
                </button>
              </div>
            </div>
          </PopoverMenu>
        ) : null}
      </div>

      {floatingInCanvas ? (
        <span
          aria-hidden="true"
          className="mx-0.5 h-3.5 w-px shrink-0"
          style={{ backgroundColor: "var(--qh-line)" }}
        />
      ) : null}

      {/* 新建画布 / 新标签页按钮（内嵌画布模式下点击直接新建画布标签，与网页版 [+] 行为对齐；非画布顶栏打开功能启动页） */}
      <button
        type="button"
        disabled={floatingInCanvas && creatingTabItem}
        onClick={() => {
          if (floatingInCanvas) {
            void handleCreateNewCanvasBoard();
          } else {
            updateProjectTabs(openNewLauncherTab);
          }
        }}
        title={
          floatingInCanvas ? dict.workbench.tabQuickCanvas : dict.workbench.newTabTooltip
        }
        aria-label={
          floatingInCanvas ? dict.workbench.tabQuickCanvas : dict.workbench.newTabTooltip
        }
        className={
          floatingInCanvas
            ? "inline-grid h-[26px] w-[26px] shrink-0 place-items-center rounded-[7px] transition-colors hover:bg-[var(--qh-raised)] hover:text-[var(--qh-text)] disabled:opacity-45"
            : "ml-0.5 inline-grid h-7 w-7 shrink-0 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)]"
        }
        style={{
          color: floatingInCanvas ? "var(--qh-muted)" : "var(--ui-text-secondary)",
        }}
      >
        <Plus className="h-3.5 w-3.5" strokeWidth={1.8} />
      </button>
    </div>
  );

  // 渲染工作台右侧快捷工具动作组（floatingInCanvas=true 时凝聚为画布右上角单色极简悬浮胶囊）
  const renderUtilityActions = (floatingInCanvas: boolean) => {
    const btnCls = floatingInCanvas
      ? "inline-grid h-7 w-7 place-items-center rounded-[8px] transition-colors hover:bg-[var(--qh-raised)] hover:text-[var(--qh-text)]"
      : "inline-grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--ui-bg-elevated)]";
    const baseColor = floatingInCanvas ? "var(--qh-muted)" : "var(--ui-text-secondary)";
    const activeBg = floatingInCanvas ? "var(--qh-control)" : "var(--ui-accent-soft)";
    const activeColor = floatingInCanvas ? "var(--qh-text)" : "var(--ui-accent)";

    return (
      <div
        className={
          floatingInCanvas
            ? "inline-flex h-9 shrink-0 items-center gap-0.5 rounded-[12px] border px-1 backdrop-blur-md"
            : "flex shrink-0 items-center gap-0.5 border-l pl-2"
        }
        style={
          floatingInCanvas
            ? {
                backgroundColor: "var(--qh-surface)",
                borderColor: "var(--qh-line)",
                boxShadow: "var(--qh-elevation-bar)",
              }
            : { borderColor: "var(--ui-border)" }
        }
      >
        <button
          type="button"
          onClick={() => {
            if (activeTab?.kind === "changes") {
              handleCloseTab(activeTab.id);
            } else {
              openChangesTab();
            }
          }}
          className={btnCls}
          style={{
            backgroundColor: activeTab?.kind === "changes" ? activeBg : undefined,
            color: activeTab?.kind === "changes" ? activeColor : baseColor,
          }}
          title={dict.workbench.openChangesBtn}
          aria-label={dict.workbench.openChangesBtn}
        >
          <GitBranch className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={toggleTerminal}
          className={btnCls}
          style={{
            backgroundColor: terminalVisible ? activeBg : undefined,
            color: terminalVisible ? activeColor : baseColor,
          }}
          title={dict.workbench.toggleTerminal}
        >
          <TerminalIcon className="h-3.5 w-3.5" />
        </button>

        {window.meowaDesktop?.openInExternalEditor ? (
          <button
            type="button"
            onClick={() =>
              void window.meowaDesktop?.openInExternalEditor(project.workspacePath)
            }
            className={btnCls}
            style={{ color: baseColor }}
            title={dict.workbench.openInEditor}
          >
            <Code2 className="h-3.5 w-3.5" />
          </button>
        ) : null}

        {window.meowaDesktop?.openExternalPath ? (
          <button
            type="button"
            onClick={() => void window.meowaDesktop?.openExternalPath(project.workspacePath)}
            className={btnCls}
            style={{ color: baseColor }}
            title={dict.workbench.openInExplorer}
          >
            <FolderOpen className="h-3.5 w-3.5" />
          </button>
        ) : null}

        {activeTab?.kind === "changes" ? (
          <button
            type="button"
            onClick={() => {
              void loadWorkspaceOverview();
              if (codeSubTab === "revisions") void loadRevisions();
              onWorkspaceChanged?.();
            }}
            className={btnCls}
            style={{ color: baseColor }}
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
                const popUrl = `${window.location.origin}${window.location.pathname}?popoutProject=${encodeURIComponent(project.id)}&tab=${encodeURIComponent(popoutTabParam)}`;
                window.open(popUrl, "meowa-workbench-popout", "width=1200,height=800");
              }}
              className={btnCls}
              style={{ color: baseColor }}
              title={dict.workbench.popoutWindow}
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={onToggleMaximize}
              className={btnCls}
              style={{
                backgroundColor: maximized ? activeBg : undefined,
                color: maximized ? activeColor : baseColor,
              }}
              title={maximized ? dict.workbench.restoreWidth : dict.workbench.maximize}
            >
              {maximized ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>

            {onCollapse ? (
              <button
                type="button"
                onClick={onCollapse}
                className={btnCls}
                style={{ color: baseColor }}
                title={dict.workbench.collapsePanel}
                aria-label={dict.workbench.collapsePanel}
                aria-expanded={true}
              >
                <PanelRightClose className="h-3.5 w-3.5" strokeWidth={1.7} />
              </button>
            ) : null}
          </>
        ) : null}
      </div>
    );
  };

  return (
    <section
      className="flex h-full flex-col"
      style={{ backgroundColor: "var(--ui-bg-surface)" }}
    >
      {/* 非画布标签（文档/数值表/预览/Git 审阅）显示标准静态顶栏；画布标签模式下整个红框 100% 为全屏画布，顶栏全部作为悬浮胶囊内嵌进画布 */}
      {!isCanvasTabActive ? (
        <header
          className="flex h-11 shrink-0 items-center justify-between gap-2 border-b px-2.5"
          style={{
            backgroundColor: "var(--ui-bg-app)",
            borderColor: "var(--ui-border)",
          }}
        >
          {renderTabsStripContent(false)}
          {renderUtilityActions(false)}
        </header>
      ) : null}

      {/* 工作台主体内容区：保持已打开的标签挂载，切页不丢失画布视口、编辑草稿、策划轮询或运行中的游戏预览 */}
      <div className="relative flex-1 overflow-hidden">
        {tabsState.tabs.map((tab) => {
          const isActive = tab.id === activeTab?.id;

          if (tab.kind === "preview") {
            const isTabFloating = floatingPreviewTabIds.has(tab.id);
            return (
              <div
                key={tab.id}
                className={
                  isActive
                    ? "h-full w-full"
                    : isTabFloating
                      ? "absolute h-0 w-0 overflow-hidden"
                      : "hidden"
                }
              >
                <LivePreviewPanel
                  project={project}
                  visible={hostVisible && (isActive || isTabFloating)}
                  workspaceRevision={workspaceRevision}
                  initialModePreference={tab.modePreference}
                  initialCustomUrl={tab.customUrl}
                  analysisOverride={previewAnalysis}
                  analysisLoading={previewAnalysisLoading}
                  onMetaChange={(meta) => {
                    updateProjectTabs((prev) =>
                      patchWorkbenchTab(prev, tab.id, (cur) => {
                        if (cur.kind !== "preview") return cur;
                        const nextTitle = meta.label ?? cur.title;
                        if (
                          cur.title === nextTitle &&
                          cur.modePreference === meta.modePreference &&
                          (cur.customUrl ?? "") === (meta.customUrl ?? "")
                        ) {
                          return cur;
                        }
                        return {
                          ...cur,
                          title: nextTitle,
                          modePreference: meta.modePreference,
                          ...(meta.customUrl ? { customUrl: meta.customUrl } : {}),
                        };
                      }),
                    );
                  }}
                  onFloatingChange={(isFloat) => {
                    setFloatingPreviewTabIds((prev) => {
                      const has = prev.has(tab.id);
                      if (has === isFloat) return prev;
                      const next = new Set(prev);
                      if (isFloat) next.add(tab.id);
                      else next.delete(tab.id);
                      return next;
                    });
                  }}
                  onDockToWorkbench={() => {
                    updateProjectTabs((prev) => ({ ...prev, activeTabId: tab.id }));
                    onRequestOpen?.();
                  }}
                />
              </div>
            );
          }

          if (tab.kind === "new-tab") {
            return (
              <div key={tab.id} className={isActive ? "h-full w-full" : "hidden"}>
                <WorkbenchNewTabView
                  boards={boards}
                  flatFiles={flatFiles}
                  previewAnalysis={previewAnalysis}
                  hasMainBoardOpen={hasMainBoardOpen}
                  creatingItem={creatingTabItem}
                  notice={newTabNotice}
                  onOpenCanvasBoard={(boardId, title) => openCanvasTab(boardId, title)}
                  onCreateNewCanvasBoard={() => void handleCreateNewCanvasBoard()}
                  onOpenPreview={(opts) =>
                    openPreviewTab({
                      modePreference: opts?.modePreference ?? "auto",
                      customUrl: opts?.customUrl,
                      allowDuplicate: opts?.modePreference === "url",
                    })
                  }
                  onOpenPlanner={openPlannerTab}
                  onCreateNewDocument={() => void handleCreateNewDocument()}
                  onOpenDocument={(relPath) => openDocumentTab(relPath)}
                  onOpenTable={(relPath) => openTableTab(relPath)}
                  onOpenFile={(relPath) => openFileTab(relPath)}
                  onOpenChanges={() => openChangesTab("changes")}
                  onOpenSkills={onOpenSettings ? () => onOpenSettings("skills") : undefined}
                  onOpenPage={(pageId) => openBuiltInPageTab(pageId)}
                />
              </div>
            );
          }

          if (tab.kind === "canvas") {
            const isMainBoard = tab.boardId === "main";
            const floatingCloudStatusPill =
              isMainBoard && syncState === "unavailable" ? (
                <div
                  className="inline-flex h-9 items-center gap-1.5 rounded-[12px] border px-2.5 text-[11.5px] backdrop-blur-md"
                  style={{
                    backgroundColor: "var(--qh-surface)",
                    borderColor: "rgba(245, 158, 11, 0.45)",
                    color: "#fbbf24",
                    boxShadow: "var(--qh-elevation-bar)",
                  }}
                >
                  <CloudOff className="h-3.5 w-3.5 shrink-0" />
                  <button
                    type="button"
                    disabled={bindingBusy}
                    onClick={() => void handleRecoverBinding("convert-to-local")}
                    className="rounded px-1.5 py-0.5 hover:bg-[var(--qh-raised)] disabled:opacity-40"
                  >
                    {dict.cloudBindingBanner.convertToLocalBtn}
                  </button>
                  <button
                    type="button"
                    disabled={bindingBusy}
                    onClick={() => void handleRecoverBinding("recreate-cloud")}
                    className="rounded px-1.5 py-0.5 font-semibold hover:bg-[var(--qh-raised)] disabled:opacity-40"
                    style={{ color: "var(--qh-text)" }}
                  >
                    {dict.cloudBindingBanner.recreateCloudBtn}
                  </button>
                </div>
              ) : isMainBoard && syncState === "paused" ? (
                <div
                  className="inline-flex h-9 items-center gap-1.5 rounded-[12px] border px-2.5 text-[11.5px] backdrop-blur-md"
                  style={{
                    backgroundColor: "var(--qh-surface)",
                    borderColor: "var(--qh-line)",
                    color: "var(--qh-muted)",
                    boxShadow: "var(--qh-elevation-bar)",
                  }}
                  title={dict.cloudBindingBanner.pausedAccountMismatch}
                >
                  <CloudOff className="h-3.5 w-3.5 shrink-0" />
                  <span className="max-w-[160px] truncate">
                    {dict.cloudBindingBanner.pausedAccountMismatch}
                  </span>
                </div>
              ) : isMainBoard && isCloudReadOnly ? (
                <div
                  className="inline-flex h-9 items-center gap-1.5 rounded-[12px] border px-2.5 text-[11.5px] backdrop-blur-md"
                  style={{
                    backgroundColor: "var(--qh-surface)",
                    borderColor: "var(--qh-line)",
                    color: "var(--qh-muted)",
                    boxShadow: "var(--qh-elevation-bar)",
                  }}
                >
                  <Lock className="h-3.5 w-3.5 shrink-0" />
                  <span>{locale === "en" ? "Read-only" : "只读"}</span>
                </div>
              ) : isMainBoard && !boundCloudId && cloudConnected ? (
                <button
                  type="button"
                  disabled={bindingBusy}
                  onClick={() => void handleEnableCloudSync()}
                  title={dict.cloudBindingBanner.enableCloudSyncHint}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[12px] border px-2.5 text-[12px] font-medium backdrop-blur-md transition-colors hover:border-[var(--qh-line-strong)] hover:bg-[var(--qh-raised)] disabled:opacity-45"
                  style={{
                    backgroundColor: "var(--qh-surface)",
                    borderColor: "var(--qh-line)",
                    color: "var(--qh-text)",
                    boxShadow: "var(--qh-elevation-bar)",
                  }}
                >
                  {bindingBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Cloud className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>
                    {bindingBusy
                      ? dict.cloudBindingBanner.enablingCloudSyncBtn
                      : dict.cloudBindingBanner.enableCloudSyncBtn}
                  </span>
                </button>
              ) : null;

            return (
              <div
                key={tab.id}
                className={isActive ? "relative flex h-full w-full flex-col overflow-hidden" : "hidden"}
              >
                {isMainBoard && bindingError ? (
                  <div
                    className="absolute top-[56px] right-3 z-40 rounded-xl border px-3 py-1.5 text-xs shadow-lg"
                    style={{
                      borderColor: "#ef4444",
                      color: "#fca5a5",
                      backgroundColor: "rgba(24, 24, 27, 0.94)",
                    }}
                  >
                    {bindingError}
                  </div>
                ) : null}

                <div className="min-h-0 flex-1 overflow-hidden">
                  {(() => {
                    const boardMode: CanvasCreationModeId =
                      creationModeByBoard[tab.boardId] ?? "perfect-pixel";
                    const modeMeta = getCreationModeMeta(boardMode);
                    const resolvedModeLabel =
                      creationLabelByBoard[tab.boardId] ??
                      (boardMode === "perfect-pixel"
                        ? locale === "en"
                          ? "64px · Fantasy Character"
                          : "64px · 精致奇幻角色"
                        : locale === "en"
                          ? modeMeta.labelEn
                          : modeMeta.labelZh);
                    const boardPendingPlaces = pendingPlacesByBoard[tab.boardId] ?? [];
                    const currentBoard = boards.find((b) => b.id === tab.boardId) ?? null;
                    return (
                      <CanvasWorkbench
                        key={`${project.id}:${tab.boardId}`}
                        adapter={canvasAdapter}
                        locale={locale}
                        workspaceRevision={workspaceRevision}
                        boardId={tab.boardId}
                        onBoardMissing={(_missingBoardId, latestBoards) => {
                          setBoards(latestBoards);
                          updateProjectTabs((prev) =>
                            reconcileCanvasTabsWithDiskBoards(prev, latestBoards),
                          );
                        }}
                        xiaomeiOpen={Boolean(xiaomeiOpenByBoard[tab.boardId])}
                        xiaomeiRunning={Boolean(xiaomeiRunningByBoard[tab.boardId])}
                        activeCreationMode={boardMode}
                        activeCreationModeLabel={resolvedModeLabel}
                        cloudCredits={cloudCredits}
                        onClickCloudCredits={
                          onOpenSettings
                            ? () => onOpenSettings("cloud")
                            : onRequestCloudSignIn
                        }
                        topLeftOverlay={isActive ? renderTabsStripContent(true) : null}
                        topRightExtra={
                          isActive ? (
                            <>
                              {floatingCloudStatusPill}
                              {renderUtilityActions(true)}
                            </>
                          ) : null
                        }
                        onCanvasThemeChange={setCanvasTheme}
                        openAllFeaturesRequest={isActive ? openAllFeaturesNonce : null}
                        pendingPlaces={boardPendingPlaces}
                        onMovePendingPlace={(placeId, nextPos) =>
                          setPendingPlacesByBoard((prev) => ({
                            ...prev,
                            [tab.boardId]: (prev[tab.boardId] ?? []).map((p) =>
                              p.id === placeId
                                ? { ...p, rect: { ...p.rect, x: nextPos.x, y: nextPos.y } }
                                : p,
                            ),
                          }))
                        }
                        onDismissPendingPlace={(placeId) => {
                          setPendingPlacesByBoard((prev) => ({
                            ...prev,
                            [tab.boardId]: (prev[tab.boardId] ?? []).filter(
                              (p) => p.id !== placeId,
                            ),
                          }));
                          void studioApi
                            .markPendingCanvasElementDeleted(project.id, placeId)
                            .catch(() => undefined);
                        }}
                        onBoardSnapshotChange={(latest) =>
                          setBoards((prev) =>
                            prev.map((b) => (b.id === latest.id ? latest : b)),
                          )
                        }
                        focusElementRequest={focusElementByBoard[tab.boardId] ?? null}
                        onSelectBoardTab={(nextBoardId, nextTitle) =>
                          openCanvasTab(nextBoardId, nextTitle)
                        }
                        onOpenDocumentTab={(relPath, docTitle) =>
                          openDocumentTab(relPath, docTitle)
                        }
                        onOpenTableTab={(relPath, tblTitle) => openTableTab(relPath, tblTitle)}
                        rightOverlay={
                          xiaomeiOpenByBoard[tab.boardId] ? (
                            <CanvasCreationPanel
                              projectId={project.id}
                              boardId={tab.boardId}
                              board={currentBoard}
                              cloudConnected={cloudConnected}
                              canvasTheme={canvasTheme}
                              activeMode={boardMode}
                              onOpenAllFeatures={() => setOpenAllFeaturesNonce(Date.now())}
                              onChangeMode={(nextMode) =>
                                setCreationModeByBoard((prev) => ({
                                  ...prev,
                                  [tab.boardId]: nextMode,
                                }))
                              }
                              externalCommand={creationCmdByBoard[tab.boardId] ?? null}
                              pendingReferenceIds={xiaomeiPendingRefsByBoard[tab.boardId]}
                              onConsumePendingReferenceIds={() =>
                                setXiaomeiPendingRefsByBoard((prev) => {
                                  if (!prev[tab.boardId]?.length) return prev;
                                  const next = { ...prev };
                                  delete next[tab.boardId];
                                  return next;
                                })
                              }
                              onRequestCloudSignIn={onRequestCloudSignIn}
                              onCreatePendingPlace={({ id, label, detail, worldAnchor }) => {
                                const existingRects = [
                                  ...(currentBoard?.elements ?? []).map((e) => ({
                                    x: e.x,
                                    y: e.y,
                                    width: e.width,
                                    height: e.height,
                                  })),
                                  ...(pendingPlacesRef.current[tab.boardId] ?? []).map(
                                    (p) => p.rect,
                                  ),
                                ];
                                const rect = findNonOverlappingPlacement({
                                  existingRects,
                                  width: 240,
                                  height: 240,
                                  preferredAnchor: worldAnchor,
                                });
                                const nextPlace: CanvasPendingPlace = {
                                  id,
                                  boardId: tab.boardId,
                                  label,
                                  ...(detail ? { detail } : {}),
                                  phase: "running",
                                  rect,
                                  createdAt: Date.now(),
                                };
                                setPendingPlacesByBoard((prev) => ({
                                  ...prev,
                                  [tab.boardId]: [...(prev[tab.boardId] ?? []), nextPlace],
                                }));
                                return { x: rect.x, y: rect.y };
                              }}
                              onGetPendingPlacePos={(placeId) => {
                                const found = (
                                  pendingPlacesRef.current[tab.boardId] ?? []
                                ).find((p) => p.id === placeId);
                                return found ? { x: found.rect.x, y: found.rect.y } : null;
                              }}
                              onRemovePendingPlace={(placeId) =>
                                setPendingPlacesByBoard((prev) => ({
                                  ...prev,
                                  [tab.boardId]: (prev[tab.boardId] ?? []).filter(
                                    (p) => p.id !== placeId,
                                  ),
                                }))
                              }
                              onBoardAssetsPlaced={(_ids, latestBoard) => {
                                if (latestBoard) {
                                  setBoards((prev) =>
                                    prev.map((b) =>
                                      b.id === latestBoard.id ? latestBoard : b,
                                    ),
                                  );
                                }
                                void loadWorkspaceOverview();
                                onWorkspaceChanged?.();
                              }}
                              onFocusCanvasElement={(elementId) =>
                                setFocusElementByBoard((prev) => ({
                                  ...prev,
                                  [tab.boardId]: { id: elementId, nonce: Date.now() },
                                }))
                              }
                              onRunningStateChange={(running) =>
                                setXiaomeiRunningByBoard((prev) =>
                                  prev[tab.boardId] === running
                                    ? prev
                                    : { ...prev, [tab.boardId]: running },
                                )
                              }
                              onActiveModeLabelChange={(label) =>
                                setCreationLabelByBoard((prev) =>
                                  prev[tab.boardId] === label
                                    ? prev
                                    : { ...prev, [tab.boardId]: label },
                                )
                              }
                              onCreditsMayHaveChanged={() => void refreshCloudCredits(true)}
                              onClose={() =>
                                setXiaomeiOpenByBoard((prev) => ({
                                  ...prev,
                                  [tab.boardId]: false,
                                }))
                              }
                            />
                          ) : null
                        }
                      />
                    );
                  })()}
                </div>
              </div>
            );
          }

          if (tab.kind === "document") {
            return (
              <div key={tab.id} className={isActive ? "h-full w-full" : "hidden"}>
                <WorkspaceDocumentTab
                  project={project}
                  relativePath={tab.relativePath}
                  active={isActive && hostVisible}
                  workspaceRevision={workspaceRevision}
                  onSaved={() => onWorkspaceChanged?.()}
                  onInsertChatMention={onInsertChatMention}
                />
              </div>
            );
          }

          if (tab.kind === "table") {
            return (
              <div key={tab.id} className={isActive ? "h-full w-full" : "hidden"}>
                <WorkspaceTableTab
                  project={project}
                  relativePath={tab.relativePath}
                  active={isActive && hostVisible}
                  workspaceRevision={workspaceRevision}
                  onSaved={() => onWorkspaceChanged?.()}
                  onInsertChatMention={onInsertChatMention}
                />
              </div>
            );
          }

          if (tab.kind === "file") {
            return (
              <div key={tab.id} className={isActive ? "h-full w-full" : "hidden"}>
                <WorkspaceReadonlyFileTab
                  project={project}
                  relativePath={tab.relativePath}
                  workspaceRevision={workspaceRevision}
                  onInsertChatMention={onInsertChatMention}
                />
              </div>
            );
          }

          if (tab.kind === "planner") {
            return (
              <div key={tab.id} className={isActive ? "h-full w-full" : "hidden"}>
                <GameDesignerView
                  key={project.id}
                  project={project}
                  embeddedInTab={true}
                  onOpenDocInTab={(relPath, docTitle) => openDocumentTab(relPath, docTitle)}
                  onOpenSettings={() => onOpenSettings?.("cloud")}
                  onStartedGameDev={(res) => {
                    onStartedGameDev?.(res);
                    openCanvasTab("main");
                  }}
                />
              </div>
            );
          }

          if (tab.kind === "changes") {
            return (
              <div
                key={tab.id}
                className={isActive ? "flex h-full flex-col overflow-hidden text-xs" : "hidden"}
              >
                {/* 按需打开的变更与文件视图：Git 变更审阅 / 工程文件 / 单调修订序列 */}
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
                        codeSubTab === "changes"
                          ? "var(--ui-accent-fg)"
                          : "var(--ui-text-secondary)",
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
                        codeSubTab === "source"
                          ? "var(--ui-accent-fg)"
                          : "var(--ui-text-secondary)",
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
                      backgroundColor:
                        codeSubTab === "revisions" ? "var(--ui-accent)" : "transparent",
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
                              {isMarkdownDocPath(selectedPath) ||
                              isGameDataTablePath(selectedPath) ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    isMarkdownDocPath(selectedPath)
                                      ? openDocumentTab(selectedPath)
                                      : openTableTab(selectedPath)
                                  }
                                  className="inline-flex items-center gap-1 rounded border px-2 py-0.5 font-sans text-[11px] font-medium hover:bg-[var(--ui-bg-hover)]"
                                  style={{
                                    borderColor: "var(--ui-border-strong)",
                                    color: "var(--ui-text-primary)",
                                  }}
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  <span>{dict.workbench.openInNewTabBtn}</span>
                                </button>
                              ) : null}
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
                                      rev.owner_conversation_id ??
                                      activeConversationId ??
                                      "rev_panel",
                                    targetUndoCommitSeq: rev.commit_seq,
                                    cascadeAllSuccessors: true,
                                  })
                                  .then((out) => {
                                    if (out.status === "applied") {
                                      void loadRevisions();
                                      void loadWorkspaceOverview();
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
            );
          }

          if (tab.kind === "page") {
            return (
              <div
                key={tab.id}
                className={isActive ? "h-full w-full overflow-y-auto" : "hidden"}
              >
                {renderPageTab?.(tab.pageId) ?? null}
              </div>
            );
          }

          return null;
        })}
      </div>

      {/* 标签页右键上下文菜单（重命名画布 / 新建画布 / 关闭 / 关闭其他 / 关闭右侧） */}
      {tabContextMenu
        ? (() => {
            const targetIdx = tabsState.tabs.findIndex((t) => t.id === tabContextMenu.tabId);
            const targetTab = targetIdx >= 0 ? tabsState.tabs[targetIdx] : null;
            if (!targetTab) return null;
            const hasOthers = tabsState.tabs.length > 1;
            const hasRight = targetIdx < tabsState.tabs.length - 1;
            return (
              <div
                ref={tabContextAnchorRef}
                className="fixed z-50"
                style={{ left: tabContextMenu.x, top: tabContextMenu.y }}
              >
                <PopoverMenu
                  anchorRef={tabContextAnchorRef}
                  onClose={() => setTabContextMenu(null)}
                  className="left-0 top-0 w-[192px]"
                >
                  {targetTab.kind === "canvas" ? (
                    <PopoverMenuItem
                      icon={<Pencil className="h-3.5 w-3.5" />}
                      label={dict.workbench.tabMenuRename}
                      onClick={() => {
                        setTabContextMenu(null);
                        handleStartRenameTab(targetTab);
                      }}
                    />
                  ) : null}
                  <PopoverMenuItem
                    icon={<Plus className="h-3.5 w-3.5" />}
                    label={dict.workbench.tabMenuNewCanvas}
                    onClick={() => {
                      setTabContextMenu(null);
                      void handleCreateNewCanvasBoard();
                    }}
                  />
                  {boundCloudId && cloudConnected ? (
                    <PopoverMenuItem
                      icon={<CloudDownload className="h-3.5 w-3.5" />}
                      label={dict.workbench.tabMenuSyncCloudCanvases}
                      disabled={syncingGameCanvases}
                      onClick={() => {
                        setTabContextMenu(null);
                        void handleSyncGameCanvases();
                      }}
                    />
                  ) : null}
                  {targetTab.kind === "canvas" &&
                  targetTab.boardId !== "main" &&
                  boards.length > 1 ? (
                    <PopoverMenuItem
                      icon={<Trash2 className="h-3.5 w-3.5" />}
                      label={dict.workbench.tabMenuDeleteCanvas}
                      onClick={() => {
                        setTabContextMenu(null);
                        void handleDeleteCanvasBoard(targetTab);
                      }}
                    />
                  ) : null}
                  <PopoverMenuSeparator />
                  <PopoverMenuItem
                    icon={<X className="h-3.5 w-3.5" />}
                    label={dict.workbench.tabMenuClose}
                    onClick={() => {
                      setTabContextMenu(null);
                      handleCloseTab(targetTab.id);
                    }}
                  />
                  <PopoverMenuItem
                    label={dict.workbench.tabMenuCloseOthers}
                    disabled={!hasOthers}
                    onClick={() => {
                      setTabContextMenu(null);
                      updateProjectTabs((prev) => {
                        const next = closeOtherWorkbenchTabs(prev, targetTab.id);
                        syncFloatingAfterBulkTabs(next.tabs);
                        return next;
                      });
                    }}
                  />
                  <PopoverMenuItem
                    label={dict.workbench.tabMenuCloseRight}
                    disabled={!hasRight}
                    onClick={() => {
                      setTabContextMenu(null);
                      updateProjectTabs((prev) => {
                        const next = closeWorkbenchTabsToRight(prev, targetTab.id);
                        syncFloatingAfterBulkTabs(next.tabs);
                        return next;
                      });
                    }}
                  />
                </PopoverMenu>
              </div>
            );
          })()
        : null}

      {/* 底部纯 JS/TS 内嵌终端抽屉（可在任意工作台标签下随开随用） */}
      <EmbeddedTerminalPanel
        project={project}
        visible={terminalVisible}
        onClose={toggleTerminal}
        onRequestTrustProject={onRequestTrustProject}
      />
    </section>
  );
}

/** LibTV 风格动态多标签项：支持竖向细分隔线、拖拽重排落点线、双击内联重命名画布、右键菜单与中键关闭 */
function DynamicTabPill(props: {
  readonly quietHorizon?: boolean;
  readonly active: boolean;
  readonly showLeftDivider: boolean;
  readonly canRename: boolean;
  readonly isRenaming: boolean;
  readonly renameDraft: string;
  readonly onRenameDraftChange: (value: string) => void;
  readonly onStartRename: () => void;
  readonly onCommitRename: () => void;
  readonly onCancelRename: () => void;
  readonly isDragging: boolean;
  readonly dropSide: "before" | "after" | null;
  readonly onDragStart: () => void;
  readonly onDragOver: (position: "before" | "after") => void;
  readonly onDragEnd: () => void;
  readonly onDrop: (position: "before" | "after") => void;
  readonly onContextMenu: (e: React.MouseEvent<HTMLDivElement>) => void;
  readonly icon: React.ReactNode | null;
  readonly label: string;
  readonly tooltip: string;
  readonly closeLabel: string;
  readonly onSelect: () => void;
  readonly onClose: () => void;
}): React.ReactElement {
  const qh = Boolean(props.quietHorizon);
  const resolveDropPos = (e: React.DragEvent<HTMLDivElement>): "before" | "after" => {
    const rect = e.currentTarget.getBoundingClientRect();
    return e.clientX - rect.left < rect.width / 2 ? "before" : "after";
  };

  return (
    <div
      role="tab"
      aria-selected={props.active}
      tabIndex={0}
      draggable={!props.isRenaming}
      title={props.tooltip}
      onClick={props.onSelect}
      onDoubleClick={(e) => {
        if (!props.canRename) return;
        e.stopPropagation();
        props.onStartRename();
      }}
      onContextMenu={props.onContextMenu}
      onKeyDown={(e) => {
        if (props.isRenaming) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          props.onSelect();
        }
      }}
      onAuxClick={(e) => {
        if (e.button === 1) {
          e.preventDefault();
          props.onClose();
        }
      }}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", props.label);
        props.onDragStart();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        props.onDragOver(resolveDropPos(e));
      }}
      onDrop={(e) => {
        e.preventDefault();
        props.onDrop(resolveDropPos(e));
      }}
      onDragEnd={props.onDragEnd}
      className={
        qh
          ? `group relative inline-flex h-[28px] max-w-[168px] shrink-0 cursor-pointer items-center gap-1.5 rounded-[8px] px-2.5 text-[12.5px] transition-colors ${
              props.active
                ? "min-w-[104px] font-semibold"
                : "font-normal hover:bg-[var(--qh-raised)] hover:text-[var(--qh-text)]"
            }`
          : "group relative inline-flex h-8 max-w-[188px] min-w-[92px] shrink-0 cursor-default items-center gap-1.5 rounded-[8px] pl-2.5 pr-1.5 text-[12px] font-medium transition-colors hover:bg-[var(--ui-bg-hover)]"
      }
      style={
        qh
          ? {
              backgroundColor: props.active ? "var(--qh-control)" : undefined,
              color: props.active ? "var(--qh-text)" : "var(--qh-muted)",
              opacity: props.isDragging ? 0.45 : 1,
            }
          : {
              backgroundColor: props.active ? "var(--ui-bg-surface)" : undefined,
              color: props.active ? "var(--ui-text-primary)" : "var(--ui-text-secondary)",
              boxShadow: props.active ? "var(--ui-shadow-sm)" : "none",
              opacity: props.isDragging ? 0.45 : 1,
            }
      }
    >
      {/* 非激活相邻标签之间的 1px 竖向细分隔线 */}
      {props.showLeftDivider ? (
        <span
          className="pointer-events-none absolute left-0 top-[9px] h-3.5 w-px"
          style={{ backgroundColor: "var(--ui-border-strong)" }}
        />
      ) : null}

      {/* 拖拽重排目标落点指示线 */}
      {props.dropSide ? (
        <span
          className={`pointer-events-none absolute bottom-1 top-1 w-[2px] rounded-full ${
            props.dropSide === "before" ? "left-0" : "right-0"
          }`}
          style={{ backgroundColor: qh ? "var(--qh-text)" : "var(--ui-accent)" }}
        />
      ) : null}

      {props.icon ? (
        <span
          className="shrink-0"
          style={{
            color: qh
              ? props.active
                ? "var(--qh-text)"
                : "var(--qh-muted)"
              : props.active
                ? "var(--ui-accent)"
                : "var(--ui-text-muted)",
          }}
        >
          {props.icon}
        </span>
      ) : null}

      {props.isRenaming ? (
        <input
          type="text"
          autoFocus
          value={props.renameDraft}
          onClick={(e) => e.stopPropagation()}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => props.onRenameDraftChange(e.target.value)}
          onBlur={props.onCommitRename}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              e.preventDefault();
              props.onCommitRename();
            } else if (e.key === "Escape") {
              e.preventDefault();
              props.onCancelRename();
            }
          }}
          className="min-w-[60px] flex-1 rounded border bg-transparent px-1.5 py-px text-[12px] outline-none"
          style={{
            borderColor: qh ? "var(--qh-line-strong)" : "var(--ui-accent)",
            backgroundColor: qh ? "var(--qh-input)" : undefined,
            color: qh ? "var(--qh-text)" : "var(--ui-text-primary)",
          }}
        />
      ) : (
        <span className="min-w-0 flex-1 truncate">{props.label}</span>
      )}

      <button
        type="button"
        aria-label={props.closeLabel}
        title={props.closeLabel}
        onClick={(e) => {
          e.stopPropagation();
          props.onClose();
        }}
        className={`inline-grid h-4 w-4 shrink-0 place-items-center rounded group-hover:opacity-100 ${
          qh ? "hover:bg-[var(--qh-raised)]" : "hover:bg-[var(--ui-bg-hover)]"
        }`}
        style={{ opacity: props.active ? 0.72 : 0 }}
      >
        <X className="h-3 w-3" strokeWidth={1.8} />
      </button>
    </div>
  );
}

/** 独立只读源码/文本文件审阅标签页（从新标签页搜索任意工程文件时打开） */
function WorkspaceReadonlyFileTab(props: {
  readonly project: ProjectState;
  readonly relativePath: string;
  readonly workspaceRevision: number;
  readonly onInsertChatMention?: (mentionToken: string) => void;
}): React.ReactElement {
  const { project, relativePath, workspaceRevision, onInsertChatMention } = props;
  const { dict } = useStudioPreferences();
  const [content, setContent] = useState("");
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void studioApi
      .readProjectFile(project.id, relativePath)
      .then((res) => {
        if (cancelled) return;
        setContent(res.content);
        setTruncated(res.truncated);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setContent("");
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [project.id, relativePath, workspaceRevision]);

  const resolveFullPath = () => {
    const sep = project.workspacePath.includes("\\") ? "\\" : "/";
    return `${project.workspacePath.replace(/[\\/]+$/u, "")}${sep}${relativePath.replace(/\//gu, sep)}`;
  };

  return (
    <div className="flex h-full flex-col overflow-hidden text-xs">
      <div
        className="flex items-center justify-between border-b px-3.5 py-2 font-mono"
        style={{
          backgroundColor: "var(--ui-bg-muted)",
          borderColor: "var(--ui-border)",
          color: "var(--ui-text-secondary)",
        }}
      >
        <span className="truncate">{relativePath}</span>
        <div className="flex shrink-0 items-center gap-1.5">
          {truncated ? (
            <span className="font-sans text-[11px]" style={{ color: "var(--ui-warning)" }}>
              {dict.workbench.truncatedNotice}
            </span>
          ) : null}
          {onInsertChatMention ? (
            <button
              type="button"
              onClick={() => onInsertChatMention(`@${relativePath}`)}
              title={dict.workbench.insertMentionBtn}
              className="inline-grid h-6 w-6 place-items-center rounded hover:bg-[var(--ui-bg-hover)]"
            >
              <AtSign className="h-3.5 w-3.5" />
            </button>
          ) : null}
          {window.meowaDesktop?.openInExternalEditor ? (
            <button
              type="button"
              onClick={() => void window.meowaDesktop?.openInExternalEditor(resolveFullPath())}
              title={dict.workbench.openInEditor}
              className="inline-grid h-6 w-6 place-items-center rounded hover:bg-[var(--ui-bg-hover)]"
            >
              <Code2 className="h-3.5 w-3.5" />
            </button>
          ) : null}
          {window.meowaDesktop?.openExternalPath ? (
            <button
              type="button"
              onClick={() => void window.meowaDesktop?.openExternalPath(resolveFullPath())}
              title={dict.workbench.openInExplorer}
              className="inline-grid h-6 w-6 place-items-center rounded hover:bg-[var(--ui-bg-hover)]"
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      </div>
      <pre
        className="flex-1 overflow-auto p-4 font-mono text-xs leading-relaxed"
        style={{ color: "var(--ui-text-primary)" }}
      >
        {error ?? content}
      </pre>
    </div>
  );
}

function FileTreeBranch(props: {
  readonly node: WorkspaceFileNode;
  readonly depth: number;
  readonly selectedPath: string | null;
  readonly onSelect: (relPath: string) => void;
}): React.ReactElement {
  const { node, depth, selectedPath, onSelect } = props;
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
