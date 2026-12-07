// Meowa Studio 主工作台界面（自绘多项目标签栏 + 全局导航 + 项目内三栏分屏与 [⛶ 一键铺满 85%] + 流式对话与安全 Undo）
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ChevronRight,
  ClipboardList,
  Compass,
  FolderOpen,
  Gamepad2,
  Images,
  LayoutDashboard,
  Store,
  ShieldAlert,
  Square,
  UploadCloud,
} from "lucide-react";
import {
  isProjectTrustedToRun,
  type AgentModelRef,
  type AgentModelSummary,
  type ConversationDetail,
  type ConversationSummary,
  type ModelProviderSummary,
  type ProjectState,
  type PromptMode,
  type TurnCheckpointInfo,
  type UiThemeMode,
  type UndoDirtyHazard,
} from "../shared/contracts.js";
import { MEOWA_COMMUNITY_CHANNELS, MEOWA_HELP_LINKS, MEOWA_WEB_PAGES } from "../shared/brand.js";
import { studioApi } from "./api.js";
import { AppTitleBar } from "./components/AppTitleBar.js";
import { HelpButton, openExternalLink } from "./components/HelpButton.js";
import { HomeView } from "./components/HomeView.js";
import { NewProjectDialog } from "./components/NewProjectDialog.js";
import { canSignInWithMeowaAccount, signInWithMeowaAccount } from "./meowa-account.js";
import { GameDesignerView } from "./components/GameDesignerView.js";
import { CommunityShowcaseView } from "./components/CommunityShowcaseView.js";
import { ExportPublishModal } from "./components/ExportPublishModal.js";
import { ProviderSettingsModal } from "./components/ProviderSettingsModal.js";
import { TemplateGalleryView } from "./components/TemplateGalleryView.js";
import { TrustGateModal } from "./components/TrustGateModal.js";
import { UndoConfirmModal } from "./components/UndoConfirmModal.js";
import { ChatTimeline } from "./components/ChatTimeline.js";
import {
  WorkbenchPanel,
  type WorkbenchFocusRequest,
  type WorkbenchPageTab,
  type WorkbenchTabId,
} from "./components/WorkbenchPanel.js";
import { ProjectRail, type ProjectRailItemId } from "./components/ProjectRail.js";
import { ProjectConversationList } from "./components/ProjectConversationList.js";
import { ComingSoonPage } from "./components/ComingSoonPage.js";
import { useStudioPreferences } from "./i18n.js";

export function StudioApp(): React.ReactElement {
  const { dict, theme, setTheme, locale } = useStudioPreferences();

  // 导航页（首页 / 全部项目 / 模板 / 游戏广场 / 资产库等），仅在没有激活项目标签时展示
  const [navSection, setNavSection] = useState<StudioNavSection>("home");
  // 已打开的项目标签（按打开顺序，持久化）与当前激活标签；null 表示停留在导航页
  const [openTabIds, setOpenTabIds] = useState<readonly string[]>(readInitialOpenTabs);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  // 首页新建项目进行中 / 失败提示
  const [creatingProject, setCreatingProject] = useState(false);
  const [homeError, setHomeError] = useState<string | null>(null);
  // 新建项目向导弹窗（连接本地工程 / 立项 / 原型 / 模板）
  const [newProjectDialogOpen, setNewProjectDialogOpen] = useState(false);
  // 打开了立项视图（策划 Agent）的项目 ID 集合；按项目记忆，切换标签后回来仍停留在立项视图
  const [plannerOpenIds, setPlannerOpenIds] = useState<ReadonlySet<string>>(() => new Set());
  const setPlannerOpen = useCallback((projectId: string, open: boolean) => {
    setPlannerOpenIds((prev) => {
      if (prev.has(projectId) === open) return prev;
      const next = new Set(prev);
      if (open) next.add(projectId);
      else next.delete(projectId);
      return next;
    });
  }, []);
  const [providersOpen, setProvidersOpen] = useState(false);
  // Version B 侧栏折叠状态（240px ↔ 56px）
  // 项目内左侧图标栏：默认收起为 60px 纯图标，展开状态持久化
  const [railExpanded, setRailExpanded] = useState<boolean>(readInitialRailExpanded);
  // 由图标栏在右侧工作台打开的页面 Tab（按打开顺序）与外部切换请求
  const [openPageTabs, setOpenPageTabs] = useState<readonly ProjectPageTabId[]>([]);
  const [workbenchFocus, setWorkbenchFocus] = useState<WorkbenchFocusRequest | null>(null);
  // 云端账号展示名（取邮箱前缀；未登录为 null），用于图标栏底部账号入口
  const [accountName, setAccountName] = useState<string | null>(null);
  // 图标栏账号按钮发起的 Meowa 账号登录是否进行中
  const [accountSigningIn, setAccountSigningIn] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [trustModalOpen, setTrustModalOpen] = useState(false);

  // 解析是否处于独立副屏弹出窗口模式 (?popoutProject=<id>&tab=<tab>)
  const popoutParams = useRef<{ projectId: string | null; tab: WorkbenchTabId }>({
    projectId:
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("popoutProject")
        : null,
    tab:
      (typeof window !== "undefined"
        ? (new URLSearchParams(window.location.search).get("tab") as WorkbenchTabId | null)
        : null) ?? "canvas",
  });

  const [providers, setProviders] = useState<readonly ModelProviderSummary[]>([]);
  const [models, setModels] = useState<readonly AgentModelSummary[]>([]);
  const [selectedModelKey, setSelectedModelKey] = useState<string>("");

  const [projects, setProjects] = useState<readonly ProjectState[]>([]);
  const [activeProject, setActiveProject] = useState<ProjectState | null>(null);
  const [importPanelOpen, setImportPanelOpen] = useState(false);
  const [importWorkspacePath, setImportWorkspacePath] = useState("");
  const [importError, setImportError] = useState<string | null>(null);

  const [conversations, setConversations] = useState<readonly ConversationSummary[]>([]);
  const [activeConversation, setActiveConversation] = useState<ConversationDetail | null>(null);

  const [promptInput, setPromptInput] = useState("");
  const [promptMode, setPromptMode] = useState<PromptMode>("default");
  const [chatError, setChatError] = useState<string | null>(null);
  const [workbenchMaximized, setWorkbenchMaximized] = useState(false);
  // 对话栏宽度（可拖拽分隔条调整，持久化到 localStorage）
  const [chatWidth, setChatWidth] = useState<number>(readInitialChatWidth);
  const [resizingChat, setResizingChat] = useState(false);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(CHAT_WIDTH_STORAGE_KEY, String(chatWidth));
    } catch {
      // 忽略受限环境写入异常
    }
  }, [chatWidth]);

  // 按下分隔条后跟随指针调整对话栏宽度；左右两侧各保留最小可用宽度
  const handleChatResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    const container = splitContainerRef.current;
    if (!container || workbenchMaximized) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const left = container.getBoundingClientRect().left;
    const maxWidth = Math.max(CHAT_MIN_WIDTH, container.clientWidth - WORKBENCH_MIN_WIDTH);
    setResizingChat(true);
    const onMove = (ev: PointerEvent) => {
      setChatWidth(clampNumber(Math.round(ev.clientX - left), CHAT_MIN_WIDTH, maxWidth));
    };
    const onUp = () => {
      setResizingChat(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };
  const [workspaceRevision, setWorkspaceRevision] = useState(0);

  // 安全 Undo 冲突确认弹窗状态
  const [pendingUndo, setPendingUndo] = useState<{
    readonly checkpoint: TurnCheckpointInfo;
    readonly hazards: readonly UndoDirtyHazard[];
  } | null>(null);

  const activeConvRef = useRef<{ projectId: string; conversationId: string } | null>(null);
  activeConvRef.current =
    activeProject && activeConversation
      ? { projectId: activeProject.id, conversationId: activeConversation.id }
      : null;

  const refreshCatalog = useCallback(async () => {
    const [provRes, modelRes] = await Promise.all([
      studioApi.listProviders(),
      studioApi.listModels(),
    ]);
    setProviders(provRes.providers);
    setModels(modelRes.models);
    if (modelRes.defaultModel) {
      setSelectedModelKey(`${modelRes.defaultModel.provider}::${modelRes.defaultModel.id}`);
    } else if (modelRes.models[0]) {
      setSelectedModelKey(`${modelRes.models[0].provider}::${modelRes.models[0].id}`);
    } else {
      setSelectedModelKey("");
    }
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(OPEN_TABS_STORAGE_KEY, JSON.stringify(openTabIds));
    } catch {
      // 忽略受限环境写入异常
    }
  }, [openTabIds]);

  const refreshProjects = useCallback(async () => {
    const res = await studioApi.listProjects();
    setProjects(res.projects);
    // 剔除已不存在（被删除 / 移出列表）的项目标签
    const existing = new Set(res.projects.map((p) => p.id));
    setOpenTabIds((prev) => {
      const next = prev.filter((id) => existing.has(id));
      return next.length === prev.length ? prev : next;
    });
    if (popoutParams.current.projectId) {
      const target = res.projects.find((p) => p.id === popoutParams.current.projectId);
      if (target) {
        setActiveProject(target);
      }
    }
  }, []);

  useEffect(() => {
    void refreshCatalog();
    void refreshProjects();
  }, [refreshCatalog, refreshProjects]);

  // 订阅守护进程实时 SSE 事件流（流式文本增量、回合终态与工作区文件变更）
  useEffect(() => {
    return studioApi.subscribeEvents((evt) => {
      const current = activeConvRef.current;
      if (evt.type === "workspace.changed") {
        if (current && evt.projectId === current.projectId) {
          setWorkspaceRevision((r) => r + 1);
        }
        return;
      }

      if (evt.type === "conversation.delta") {
        if (
          !current ||
          evt.projectId !== current.projectId ||
          evt.conversationId !== current.conversationId
        ) {
          return;
        }
        setActiveConversation((prev) => {
          if (!prev || prev.id !== evt.conversationId) return prev;
          return {
            ...prev,
            status: "running",
            items: prev.items.map((item) => {
              if (item.id !== evt.itemId || item.type !== "assistantMessage") return item;
              if (evt.deltaKind === "text") {
                return { ...item, text: item.text + evt.delta };
              }
              return { ...item, thinking: (item.thinking ?? "") + evt.delta };
            }),
          };
        });
        return;
      }

      if (evt.type === "conversation.updated") {
        if (!current || evt.projectId !== current.projectId) return;
        void studioApi.listConversations(current.projectId).then((res) => {
          setConversations(res.conversations);
        });
        if (evt.conversationId === current.conversationId && evt.status === "idle") {
          void studioApi
            .getConversation(current.projectId, current.conversationId)
            .then((res) => {
              setActiveConversation(res.conversation);
            });
        }
      }
    });
  }, []);

  // 打开（或切换到）项目标签：标签不存在则追加；切换到不同项目时重新加载其对话
  const activeProjectIdRef = useRef<string | null>(null);
  activeProjectIdRef.current = activeProject?.id ?? null;
  const openProjectWorkspace = useCallback(async (project: ProjectState) => {
    setOpenTabIds((prev) => (prev.includes(project.id) ? prev : [...prev, project.id]));
    setActiveTabId(project.id);
    if (activeProjectIdRef.current === project.id) return;
    activeProjectIdRef.current = project.id;
    setActiveProject(project);
    setActiveConversation(null);
    setConversations([]);
    setChatError(null);
    const listRes = await studioApi.listConversations(project.id);
    // 加载期间用户已切到别的项目：丢弃过期结果
    if (activeProjectIdRef.current !== project.id) return;
    setConversations(listRes.conversations);
    if (listRes.conversations[0]) {
      const detail = await studioApi.getConversation(project.id, listRes.conversations[0].id);
      setActiveConversation(detail.conversation);
    } else {
      const created = await studioApi.createConversation(project.id);
      setConversations([created.conversation]);
      setActiveConversation(created.conversation);
    }
  }, []);

  // 打开刚创建（新建 / 模板 / Remix）的项目：追加标签并直接使用其初始对话
  const openCreatedProject = useCallback(
    (project: ProjectState, initialConversation: ConversationDetail) => {
      void refreshProjects();
      setOpenTabIds((prev) => (prev.includes(project.id) ? prev : [...prev, project.id]));
      setActiveTabId(project.id);
      activeProjectIdRef.current = project.id;
      setActiveProject(project);
      setConversations([initialConversation]);
      setActiveConversation(initialConversation);
      setChatError(null);
    },
    [refreshProjects],
  );

  // 关闭项目标签：若关闭的是当前标签，则切到右侧（无则左侧）标签，全部关闭后回到导航页
  const handleCloseTab = useCallback(
    (projectId: string) => {
      const index = openTabIds.indexOf(projectId);
      if (index < 0) return;
      const remaining = openTabIds.filter((id) => id !== projectId);
      setOpenTabIds(remaining);
      const unmountWorkbench = () => {
        activeProjectIdRef.current = null;
        setActiveProject(null);
        setActiveConversation(null);
        setConversations([]);
      };
      if (activeTabId !== projectId) {
        // 关闭的是后台标签：若它正是导航页下隐藏挂载的工作台项目，一并卸载
        if (activeTabId === null && activeProject?.id === projectId) unmountWorkbench();
        return;
      }
      const nextId = remaining[index] ?? remaining[index - 1] ?? null;
      const nextProject = nextId ? projects.find((p) => p.id === nextId) : undefined;
      if (nextProject) {
        void openProjectWorkspace(nextProject);
        return;
      }
      setActiveTabId(null);
      unmountWorkbench();
    },
    [openTabIds, activeTabId, activeProject, projects, openProjectWorkspace],
  );

  // 新建项目向导 →「立项」：新建空白项目并直接进入策划 Agent 立项视图
  const handleStartPlanning = async () => {
    if (creatingProject) return;
    setCreatingProject(true);
    setHomeError(null);
    try {
      const res = await studioApi.createProject({});
      setPlannerOpen(res.project.id, true);
      openCreatedProject(res.project, res.initialConversation);
      setNewProjectDialogOpen(false);
    } catch (err) {
      setNewProjectDialogOpen(false);
      setActiveTabId(null);
      setNavSection("home");
      setHomeError(err instanceof Error ? err.message : dict.homeView.createFailed);
    } finally {
      setCreatingProject(false);
    }
  };

  // 按指定本地绝对路径导入已有工程目录（桌面端原生选目录与浏览器手动路径输入共用）
  const importExistingWorkspacePath = async (rawPath: string) => {
    const trimmed = rawPath.trim();
    if (!trimmed) {
      setImportError(dict.home.importPathEmptyError);
      return;
    }
    setImportError(null);
    try {
      const res = await studioApi.createProject({
        workspacePath: trimmed,
        mustExist: true,
      });
      setImportWorkspacePath("");
      setImportPanelOpen(false);
      await refreshProjects();
      await openProjectWorkspace(res.project);
    } catch (err) {
      // 导入失败时回到首页展示错误（错误提示栏位于首页）
      setActiveTabId(null);
      setNavSection("home");
      setImportError(err instanceof Error ? err.message : dict.home.importFailedFallback);
    }
  };

  const handleOpenLocalFolder = async () => {
    setImportError(null);
    if (window.meowaDesktop) {
      const pickedPath = await window.meowaDesktop.pickDirectory();
      if (!pickedPath) return;
      await importExistingWorkspacePath(pickedPath);
      return;
    }
    // 浏览器开发调试模式（无 Electron 宿主桥）：优先由本机 Daemon 弹出系统原生选择框，
    // 仅当 Daemon 无法提供（非开发模式或系统无对话框）时才退回手动路径导入栏
    try {
      const { path: pickedPath } = await studioApi.pickDirectoryViaDaemon();
      if (!pickedPath) return;
      await importExistingWorkspacePath(pickedPath);
    } catch {
      // 手动路径导入栏位于首页：先切回首页再展开
      setActiveTabId(null);
      setNavSection("home");
      setImportPanelOpen((prev) => !prev);
    }
  };

  const handleSubmitImportPath = async (e: React.FormEvent) => {
    e.preventDefault();
    await importExistingWorkspacePath(importWorkspacePath);
  };

  const handleNewConversation = async () => {
    if (!activeProject) return;
    const res = await studioApi.createConversation(activeProject.id);
    const listRes = await studioApi.listConversations(activeProject.id);
    setConversations(listRes.conversations);
    setActiveConversation(res.conversation);
  };

  const parseSelectedModel = (): AgentModelRef | undefined => {
    if (!selectedModelKey.includes("::")) return undefined;
    const [provider, id] = selectedModelKey.split("::");
    return provider && id ? { provider, id } : undefined;
  };

  // 首页创意输入：新建项目并把这句创意作为第一条消息发给 Agent（未配置模型时先打开模型设置）
  const handleSubmitIdea = async (idea: string) => {
    if (creatingProject) return;
    const modelRef = parseSelectedModel();
    if (!modelRef) {
      setProvidersOpen(true);
      return;
    }
    setCreatingProject(true);
    setHomeError(null);
    let createdProject = false;
    try {
      const res = await studioApi.createProject({});
      createdProject = true;
      openCreatedProject(res.project, res.initialConversation);
      const turn = await studioApi.submitTurn(res.project.id, res.initialConversation.id, {
        prompt: idea,
        mode: promptMode,
        model: modelRef,
      });
      setActiveConversation(turn.conversation);
    } catch (err) {
      const message = err instanceof Error ? err.message : dict.homeView.createFailed;
      if (createdProject) {
        // 项目已建好但发送失败：把创意留在输入框并在对话栏展示原因，便于直接重试
        setPromptInput(idea);
        setChatError(message);
      } else {
        setHomeError(message);
      }
    } finally {
      setCreatingProject(false);
    }
  };

  const handleSendPrompt = async () => {
    if (!activeProject || !activeConversation) return;
    const text = promptInput.trim();
    if (!text) return;

    const modelRef = parseSelectedModel();
    if (!modelRef) {
      setProvidersOpen(true);
      return;
    }

    setChatError(null);
    setPromptInput("");
    try {
      const res = await studioApi.submitTurn(activeProject.id, activeConversation.id, {
        prompt: text,
        mode: promptMode,
        model: modelRef,
      });
      setActiveConversation(res.conversation);
    } catch (err) {
      // 提交被拦截或失败时恢复用户输入并清晰展示原因，绝不静默吞错
      setPromptInput(text);
      setChatError(err instanceof Error ? err.message : dict.chat.sendFailedFallback);
    }
  };

  const handleRequestUndo = async (checkpoint: TurnCheckpointInfo, forceOverwrite = false) => {
    if (!activeProject || !activeConversation) return;

    // 优先走 Phase 1 权威单调 projectCommitSeq 四步可恢复 Undo Saga
    if (checkpoint.projectCommitSeq !== undefined) {
      const res = await studioApi.undoHarnessRevision(activeProject.id, {
        conversationId: activeConversation.id,
        targetUndoCommitSeq: checkpoint.projectCommitSeq,
        cascadeAllSuccessors: forceOverwrite,
      });

      if (res.status === "conflict") {
        const mappedHazards: UndoDirtyHazard[] =
          res.blockingSuccessors && res.blockingSuccessors.length > 0
            ? res.blockingSuccessors.map((s) => ({
                source: "disk-conflict" as const,
                targetPath: `revision #${String(s.commitSeq)} (${s.sourceKind})`,
                description: res.reason,
              }))
            : [
                {
                  source:
                    res.code === "EXTERNAL_EDITOR_UNBRIDGED"
                      ? ("external-godot-scene" as const)
                      : ("workshop-draft" as const),
                  targetPath: res.code,
                  description: res.reason,
                },
              ];
        setPendingUndo({ checkpoint, hazards: mappedHazards });
        return;
      }

      setPendingUndo(null);
      const detail = await studioApi.getConversation(activeProject.id, activeConversation.id);
      setActiveConversation(detail.conversation);
      setWorkspaceRevision((r) => r + 1);
      return;
    }

    const res = await studioApi.undoTurn(activeProject.id, activeConversation.id, {
      beforeCommitId: checkpoint.beforeCommitId,
      afterCommitId: checkpoint.afterCommitId,
      forceOverwrite,
    });

    if (res.status === "requires-confirmation") {
      setPendingUndo({ checkpoint, hazards: res.hazards });
      return;
    }

    setPendingUndo(null);
    const detail = await studioApi.getConversation(activeProject.id, activeConversation.id);
    setActiveConversation(detail.conversation);
    setWorkspaceRevision((r) => r + 1);
  };

  // 是否展示项目外导航页（首页 / 项目 / 模板 / 游戏广场 / 资产库等）；为 true 时项目工作台隐藏但保持挂载
  const showNavPage = activeTabId === null || !activeProject;
  // 当前项目是否处于立项视图（此时对话栏与工作台隐藏但保持挂载）
  const showPlanner = !showNavPage && activeProject !== null && plannerOpenIds.has(activeProject.id);

  // 持久化图标栏展开状态
  useEffect(() => {
    try {
      window.localStorage.setItem(RAIL_EXPANDED_STORAGE_KEY, railExpanded ? "1" : "0");
    } catch {
      // 忽略受限环境写入异常
    }
  }, [railExpanded]);

  // 读取云端账号展示名（设置弹窗关闭后刷新一次，以便登录 / 退出后同步）
  useEffect(() => {
    if (providersOpen) return;
    let cancelled = false;
    studioApi
      .getCloudAccount(false)
      .then((status) => {
        if (cancelled) return;
        // 已连接但无邮箱（手动绑定 API Key）时以品牌名占位，仍视为已登录
        setAccountName(status.connected ? (status.email?.split("@")[0] || "Meowa") : null);
      })
      .catch(() => {
        if (!cancelled) setAccountName(null);
      });
    return () => {
      cancelled = true;
    };
  }, [providersOpen]);

  // 账号按钮：未登录时弹出 Meowa 网页账号登录窗口；已登录（或非桌面宿主）时打开设置
  const handleAccountClick = () => {
    if (accountName || !canSignInWithMeowaAccount()) {
      setProvidersOpen(true);
      return;
    }
    if (accountSigningIn) return;
    setAccountSigningIn(true);
    void signInWithMeowaAccount(locale)
      .then((status) => {
        if (status?.connected) setAccountName(status.email?.split("@")[0] || "Meowa");
      })
      .catch(() => {
        // 登录失败时打开设置弹窗，便于查看错误或改用 API Key 绑定
        setProvidersOpen(true);
      })
      .finally(() => setAccountSigningIn(false));
  };

  // 在右侧工作台打开（或聚焦）页面 Tab
  const openPageTab = (id: ProjectPageTabId) => {
    setOpenPageTabs((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setWorkbenchFocus((prev) => ({ tab: `page:${id}`, nonce: (prev?.nonce ?? 0) + 1 }));
  };
  const focusWorkbenchTab = (tab: WorkbenchTabId) => {
    setWorkbenchFocus((prev) => ({ tab, nonce: (prev?.nonce ?? 0) + 1 }));
  };

  // 图标栏点击分发：导航页内切换导航页面；项目内切换中栏 / 右侧开 Tab；外链经系统浏览器打开
  const handleRailSelect = (item: ProjectRailItemId) => {
    // 外链类条目在任意页面行为一致
    switch (item) {
      case "workflows":
      case "tutorials":
      case "inviteRewards":
      case "latestEvents":
        openExternalLink(MEOWA_WEB_PAGES[item]);
        return;
      case "discord":
      case "qqGroup":
        openExternalLink(MEOWA_COMMUNITY_CHANNELS[item]);
        return;
      default:
        break;
    }

    if (showNavPage || !activeProject) {
      // 导航页：无项目可承载工作台 Tab
      switch (item) {
        case "project":
          setNavSection("projects");
          return;
        case "templates":
          setNavSection("templates");
          return;
        case "gamePlaza":
          setNavSection("community");
          return;
        case "assetLibrary":
        case "materialMarket":
        case "featureGuide":
          setNavSection(item);
          return;
        case "canvas":
        case "skills":
        case "designer": {
          // 需要项目的入口：回到最近打开的项目标签；没有已打开项目时弹出新建项目向导
          const recent = activeProject ?? projects.find((p) => openTabIds.includes(p.id)) ?? null;
          if (!recent) {
            setNewProjectDialogOpen(true);
            return;
          }
          void openProjectWorkspace(recent);
          setPlannerOpen(recent.id, item === "designer");
          if (item === "canvas") focusWorkbenchTab("canvas");
          if (item === "skills") focusWorkbenchTab("harness");
          return;
        }
        default:
          return;
      }
    }

    switch (item) {
      case "project":
        setPlannerOpen(activeProject.id, false);
        return;
      case "designer":
        setPlannerOpen(activeProject.id, true);
        return;
      case "canvas":
        setPlannerOpen(activeProject.id, false);
        focusWorkbenchTab("canvas");
        return;
      case "skills":
        // Skill 管理位于工作台「研发管线」页签
        setPlannerOpen(activeProject.id, false);
        focusWorkbenchTab("harness");
        return;
      case "assetLibrary":
      case "materialMarket":
      case "featureGuide":
      case "gamePlaza":
      case "templates":
        setPlannerOpen(activeProject.id, false);
        openPageTab(item);
        return;
      default:
        return;
    }
  };

  // 导航页对应的图标栏高亮项（首页无高亮，由顶部标签栏的首页按钮体现）
  const navRailActive: Record<StudioNavSection, ProjectRailItemId | null> = {
    home: null,
    projects: "project",
    templates: "templates",
    community: "gamePlaza",
    assetLibrary: "assetLibrary",
    materialMarket: "materialMarket",
    featureGuide: "featureGuide",
  };

  // 页面 Tab 的标题、图标与内容
  const pageTabIconCls = "h-3.5 w-3.5";
  const comingSoonIconCls = "h-6 w-6";
  const workbenchPageTabs: WorkbenchPageTab[] = openPageTabs.map((id) => {
    const label = dict.projectRail[id];
    switch (id) {
      case "templates":
        return {
          id,
          label,
          icon: <LayoutDashboard className={pageTabIconCls} strokeWidth={1.5} />,
          content: (
            <div className="p-6">
              <TemplateGalleryView onCreatedProject={openCreatedProject} />
            </div>
          ),
        };
      case "gamePlaza":
        return {
          id,
          label,
          icon: <Gamepad2 className={pageTabIconCls} strokeWidth={1.5} />,
          content: (
            <div className="p-6">
              <CommunityShowcaseView onRemixedProject={openCreatedProject} />
            </div>
          ),
        };
      case "assetLibrary":
        return {
          id,
          label,
          icon: <Images className={pageTabIconCls} strokeWidth={1.5} />,
          content: (
            <ComingSoonPage
              icon={<Images className={comingSoonIconCls} strokeWidth={1.5} />}
              title={label}
              description={dict.projectRail.assetLibraryDesc}
            />
          ),
        };
      case "materialMarket":
        return {
          id,
          label,
          icon: <Store className={pageTabIconCls} strokeWidth={1.5} />,
          content: (
            <ComingSoonPage
              icon={<Store className={comingSoonIconCls} strokeWidth={1.5} />}
              title={label}
              description={dict.projectRail.materialMarketDesc}
            />
          ),
        };
      case "featureGuide":
        return {
          id,
          label,
          icon: <Compass className={pageTabIconCls} strokeWidth={1.5} />,
          content: (
            <ComingSoonPage
              icon={<Compass className={comingSoonIconCls} strokeWidth={1.5} />}
              title={label}
              description={dict.projectRail.featureGuideDesc}
            />
          ),
        };
    }
  });

  const cycleTheme = () => {
    const order: readonly UiThemeMode[] = ["light", "dark", "eyecare"];
    const next = order[(order.indexOf(theme) + 1) % order.length] ?? "light";
    setTheme(next);
  };


  // 标签栏数据：名称取最新项目列表；当前项目有运行中回合时显示呼吸圆点
  const titleBarTabs = openTabIds.map((id) => {
    const proj =
      projects.find((p) => p.id === id) ?? (activeProject?.id === id ? activeProject : null);
    return {
      id,
      name: proj?.name ?? id,
      running: activeProject?.id === id && activeConversation?.status === "running",
    };
  });

  const selectTab = (id: string) => {
    const proj = projects.find((p) => p.id === id);
    if (proj) void openProjectWorkspace(proj);
  };

  // 切换到相邻标签（Ctrl+Tab / Ctrl+Shift+Tab）：导航页视为第 0 个标签
  const cycleTab = (direction: 1 | -1) => {
    const order: (string | null)[] = [null, ...openTabIds];
    const current = Math.max(0, order.indexOf(activeTabId));
    const next = order[(current + direction + order.length) % order.length] ?? null;
    if (next === null) setActiveTabId(null);
    else selectTab(next);
  };

  // 全局快捷键：通过 ref 始终调用最新闭包，避免监听器随每次渲染重绑
  const shortcutHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  shortcutHandlerRef.current = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === "n" && !e.shiftKey) {
      e.preventDefault();
      setNewProjectDialogOpen(true);
    } else if (key === "o" && !e.shiftKey) {
      e.preventDefault();
      void handleOpenLocalFolder();
    } else if (key === "w" && !e.shiftKey) {
      e.preventDefault();
      if (activeTabId) handleCloseTab(activeTabId);
    } else if (key === "tab") {
      e.preventDefault();
      cycleTab(e.shiftKey ? -1 : 1);
    }
  };
  useEffect(() => {
    if (popoutParams.current.projectId) return undefined;
    const onKeyDown = (e: KeyboardEvent) => shortcutHandlerRef.current(e);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  if (popoutParams.current.projectId && activeProject) {
    return (
      <div className="h-screen w-screen overflow-hidden">
        <WorkbenchPanel
          project={activeProject}
          workspaceRevision={workspaceRevision}
          maximized={true}
          isPopout={true}
          initialTab={popoutParams.current.tab}
          onToggleMaximize={() => {}}
          onWorkspaceChanged={() => setWorkspaceRevision((r) => r + 1)}
        />
      </div>
    );
  }

  return (
    <div
      className="flex h-screen w-screen flex-col overflow-hidden"
      style={{ backgroundColor: "var(--ui-bg-app)" }}
    >
      {/* 0. 自绘多项目标签栏（替代系统标题栏与菜单栏） */}
      <AppTitleBar
        tabs={titleBarTabs}
        activeTabId={showNavPage ? null : activeTabId}
        onSelectHome={() => {
          setActiveTabId(null);
          setNavSection("home");
        }}
        onSelectTab={selectTab}
        onCloseTab={handleCloseTab}
        onNewProject={() => setNewProjectDialogOpen(true)}
        onOpenProject={() => void handleOpenLocalFolder()}
        onFeedback={() => openExternalLink(MEOWA_HELP_LINKS.feedback)}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
      {/* 1. 左侧栏：导航页与项目内共用图标栏；项目内额外显示对话列表（工作台最大化时收起图标栏并隐藏对话列表） */}
      <ProjectRail
        expanded={railExpanded && !workbenchMaximized}
        onToggleExpanded={() => {
          if (workbenchMaximized) setWorkbenchMaximized(false);
          setRailExpanded((v) => !v);
        }}
        activeItem={showNavPage ? navRailActive[navSection] : showPlanner ? "designer" : "project"}
        projectRunning={!showNavPage && conversations.some((c) => c.status === "running")}
        onSelect={handleRailSelect}
        settingsOpen={providersOpen}
        onOpenSettings={() => setProvidersOpen(true)}
        onCycleTheme={cycleTheme}
        accountName={accountName}
        signingIn={accountSigningIn}
        onAccountClick={handleAccountClick}
      />
      {/* 中栏对话列表：仅项目内显示，立项视图或工作台最大化时隐藏 */}
      {!showNavPage && activeProject && !showPlanner && !workbenchMaximized ? (
        <ProjectConversationList
          conversations={conversations}
          activeConversationId={activeConversation?.id ?? null}
          onSelectConversation={(conv) => {
            void studioApi
              .getConversation(activeProject.id, conv.id)
              .then((res) => setActiveConversation(res.conversation));
          }}
          onNewConversation={() => void handleNewConversation()}
        />
      ) : null}

      {/* 2. 主内容视图：项目外导航页 vs 项目内三栏创作工作台 */}
      {showNavPage ? (
        <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="min-h-0 flex-1 overflow-y-auto">
            {navSection === "home" || navSection === "projects" ? (
              <HomeView
                mode={navSection === "home" ? "home" : "all"}
                projects={projects}
                busy={creatingProject}
                error={homeError ?? importError}
                onNewProject={() => setNewProjectDialogOpen(true)}
                onImportProject={() => void handleOpenLocalFolder()}
                onOpenProject={(proj) => void openProjectWorkspace(proj)}
                onSubmitIdea={(idea) => void handleSubmitIdea(idea)}
                onViewAllProjects={() => setNavSection("projects")}
                importSlot={
                  importPanelOpen ? (
                    <form
                      onSubmit={(e) => void handleSubmitImportPath(e)}
                      className="mt-3 flex flex-wrap gap-2.5"
                    >
                      <input
                        type="text"
                        value={importWorkspacePath}
                        onChange={(e) => {
                          setImportWorkspacePath(e.target.value);
                          if (importError) setImportError(null);
                        }}
                        placeholder={dict.home.importPathPlaceholder}
                        className="min-w-[260px] flex-1 rounded-md border px-3.5 py-2 font-mono text-sm outline-none"
                        style={{
                          backgroundColor: "var(--ui-bg-surface)",
                          borderColor: "var(--ui-border-strong)",
                          color: "var(--ui-text-primary)",
                        }}
                        autoFocus
                      />
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1.5 rounded-md border px-4 py-2 text-sm font-medium"
                        style={{
                          backgroundColor: "var(--ui-bg-elevated)",
                          borderColor: "var(--ui-border-strong)",
                          color: "var(--ui-text-primary)",
                        }}
                      >
                        <FolderOpen className="h-4 w-4" />
                        <span>{dict.home.importButton}</span>
                      </button>
                    </form>
                  ) : null
                }
              />
            ) : navSection === "templates" ? (
              <div className="p-8">
                <TemplateGalleryView onCreatedProject={openCreatedProject} />
              </div>
            ) : navSection === "assetLibrary" ? (
              <ComingSoonPage
                icon={<Images className="h-6 w-6" strokeWidth={1.5} />}
                title={dict.projectRail.assetLibrary}
                description={dict.projectRail.assetLibraryDesc}
              />
            ) : navSection === "materialMarket" ? (
              <ComingSoonPage
                icon={<Store className="h-6 w-6" strokeWidth={1.5} />}
                title={dict.projectRail.materialMarket}
                description={dict.projectRail.materialMarketDesc}
              />
            ) : navSection === "featureGuide" ? (
              <ComingSoonPage
                icon={<Compass className="h-6 w-6" strokeWidth={1.5} />}
                title={dict.projectRail.featureGuide}
                description={dict.projectRail.featureGuideDesc}
              />
            ) : (
              <div className="p-8">
                <CommunityShowcaseView onRemixedProject={openCreatedProject} />
              </div>
            )}
          </div>
          {navSection === "home" ? <HelpButton /> : null}
        </main>
      ) : null}
      {activeProject ? (
        /* 项目内三栏主工作台（支持右侧工作台一键展开至可视区 85%）；
           切到模板库/游戏广场等导航页时仅 CSS 隐藏而不卸载，保持运行中的游戏预览与原生嵌入窗口挂载，
           并通过 hostVisible=false 让原生 Godot 子窗口同步隐藏，避免其浮在其它界面之上 */
        <div
          ref={splitContainerRef}
          className={showNavPage || showPlanner ? "hidden" : "flex flex-1 overflow-hidden"}
          style={{ cursor: resizingChat ? "col-resize" : undefined }}
        >
          {/* 中区：多模型流式对话栏（右侧最大化时自动收敛至 15% 窄栏保活） */}
          <section
            className="flex shrink-0 flex-col overflow-hidden"
            style={{
              width: workbenchMaximized ? "15%" : `${chatWidth}px`,
              minWidth: workbenchMaximized ? "220px" : `${CHAT_MIN_WIDTH}px`,
              backgroundColor: "var(--ui-bg-app)",
              borderColor: "var(--ui-border)",
            }}
          >
            <header className="flex h-11 shrink-0 items-center justify-between gap-2 px-6">
              {/* 面包屑：项目 / 当前对话 */}
              <div className="flex min-w-0 items-center gap-1 text-[13px]">
                <span className="truncate" style={{ color: "var(--ui-text-muted)" }}>
                  {activeProject.name}
                </span>
                <ChevronRight
                  className="h-3 w-3 shrink-0"
                  strokeWidth={1.5}
                  style={{ color: "var(--ui-text-muted)" }}
                />
                <span className="truncate font-medium">
                  {activeConversation?.title ?? dict.chat.conversationsTitle}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {/* 进入立项视图（策划 Agent） */}
                <button
                  type="button"
                  onClick={() => setPlannerOpen(activeProject.id, true)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium"
                  style={{
                    backgroundColor: "var(--ui-bg-elevated)",
                    color: "var(--ui-text-secondary)",
                  }}
                >
                  <ClipboardList className="h-3 w-3" strokeWidth={1.5} />
                  <span>{dict.gameDesigner.openPlanner}</span>
                </button>
                {!isProjectTrustedToRun(activeProject) ? (
                  <button
                    type="button"
                    onClick={() => setTrustModalOpen(true)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium"
                    style={{
                      backgroundColor: "var(--ui-bg-elevated)",
                      color: "var(--ui-warning)",
                    }}
                  >
                    <ShieldAlert className="h-3 w-3" strokeWidth={1.5} />
                    <span>{dict.trustGate.reviewAndTrustBtn}</span>
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={() => setPublishOpen(true)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium"
                  style={{
                    backgroundColor: "var(--ui-accent)",
                    color: "var(--ui-accent-fg)",
                  }}
                >
                  <UploadCloud className="h-3 w-3" strokeWidth={1.5} />
                  <span>{dict.publishModal.openBtn}</span>
                </button>

                {activeConversation?.status === "running" ? (
                  <span
                    className="inline-block h-2 w-2 shrink-0 animate-pulse rounded-full"
                    style={{ backgroundColor: "var(--ui-accent)" }}
                    title={dict.chat.runningStatus}
                  />
                ) : null}
              </div>
            </header>

            {!isProjectTrustedToRun(activeProject) ? (
              <div
                className="mx-6 mb-1 flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[12px]"
                style={{
                  backgroundColor: "var(--ui-bg-surface)",
                  borderColor: "var(--ui-border)",
                  color: "var(--ui-warning)",
                }}
              >
                <span className="leading-snug">{dict.trustGate.bannerWarning}</span>
                <button
                  type="button"
                  onClick={() => setTrustModalOpen(true)}
                  className="shrink-0 rounded-md px-2.5 py-1 font-medium"
                  style={{ backgroundColor: "var(--ui-bg-elevated)" }}
                >
                  {dict.trustGate.reviewAndTrustBtn}
                </button>
              </div>
            ) : null}

            <div className="flex-1 space-y-6 overflow-y-auto px-6 py-4">
              {!activeConversation || activeConversation.items.length === 0 ? (
                <div
                  className="flex h-full items-center justify-center p-6 text-center text-[13px] leading-relaxed"
                  style={{ color: "var(--ui-text-muted)" }}
                >
                  {dict.chat.emptyTimeline}
                </div>
              ) : (
                <ChatTimeline
                  items={activeConversation.items}
                  onRequestUndo={(checkpoint) => void handleRequestUndo(checkpoint)}
                />
              )}
            </div>

            {/* 对话输入与模型/Plan 模式控制栏 */}
            <footer className="shrink-0 space-y-2 px-4 pb-4 pt-1">
              {chatError ? (
                <div
                  className="flex items-start justify-between gap-2 rounded-lg border px-3 py-2 text-[12px] leading-relaxed"
                  style={{
                    borderColor: "var(--ui-border)",
                    color: "var(--ui-danger)",
                    backgroundColor: "var(--ui-bg-surface)",
                  }}
                >
                  <span className="flex-1">{chatError}</span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {!isProjectTrustedToRun(activeProject) ? (
                      <button
                        type="button"
                        onClick={() => setTrustModalOpen(true)}
                        className="rounded border px-1.5 py-0.5 font-medium"
                        style={{
                          borderColor: "var(--ui-warning)",
                          color: "var(--ui-warning)",
                        }}
                      >
                        {dict.trustGate.reviewAndTrustBtn}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setChatError(null)}
                      className="opacity-70 hover:opacity-100"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ) : null}

              {/* 输入大卡：文本域与底部控制行同处一张 20px 圆角卡片 */}
              <div
                className="ui-composer rounded-[20px] border p-3"
                style={{
                  backgroundColor: "var(--ui-bg-surface)",
                  borderColor: "var(--ui-border-strong)",
                  boxShadow: "var(--ui-shadow-sm)",
                }}
              >
              <textarea
                rows={3}
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void handleSendPrompt();
                  }
                }}
                placeholder={dict.chat.inputPlaceholder}
                className="ui-composer-input w-full resize-none bg-transparent px-1 text-[14px] leading-[1.6] outline-none"
                style={{ color: "var(--ui-text-primary)" }}
              />

              <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {models.length > 0 ? (
                    <select
                      value={selectedModelKey}
                      onChange={(e) => setSelectedModelKey(e.target.value)}
                      className="max-w-[180px] rounded-full border-0 px-2.5 py-1 text-[12px] outline-none"
                      style={{
                        backgroundColor: "var(--ui-bg-elevated)",
                        color: "var(--ui-text-secondary)",
                      }}
                    >
                      {models.map((m) => {
                        const key = `${m.provider}::${m.id}`;
                        return (
                          <option key={key} value={key}>
                            {m.providerName} · {m.name}
                          </option>
                        );
                      })}
                    </select>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setProvidersOpen(true)}
                      className="rounded-full px-2.5 py-1 text-[12px]"
                      style={{
                        backgroundColor: "var(--ui-bg-elevated)",
                        color: "var(--ui-warning)",
                      }}
                    >
                      {dict.chat.noModelConfigured}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      setPromptMode((prev) => (prev === "default" ? "plan" : "default"))
                    }
                    className="rounded-full px-2.5 py-1 text-[12px] font-medium"
                    style={{
                      backgroundColor:
                        promptMode === "plan" ? "var(--ui-accent-soft)" : "var(--ui-bg-elevated)",
                      color:
                        promptMode === "plan" ? "var(--ui-accent)" : "var(--ui-text-secondary)",
                    }}
                  >
                    {promptMode === "plan" ? dict.chat.modePlan : dict.chat.modeDefault}
                  </button>
                </div>

                {activeConversation?.status === "running" ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (activeProject && activeConversation) {
                        void studioApi.cancelTurn(activeProject.id, activeConversation.id);
                      }
                    }}
                    title={dict.chat.cancel}
                    className="inline-grid h-8 w-8 place-items-center rounded-full"
                    style={{ backgroundColor: "var(--ui-send)", color: "var(--ui-send-fg)" }}
                  >
                    <Square className="h-3 w-3" fill="currentColor" strokeWidth={1.5} />
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!promptInput.trim()}
                    onClick={() => void handleSendPrompt()}
                    title={dict.chat.send}
                    className="inline-grid h-8 w-8 place-items-center rounded-full disabled:opacity-30"
                    style={{
                      backgroundColor: "var(--ui-send)",
                      color: "var(--ui-send-fg)",
                    }}
                  >
                    <ArrowUp className="h-4 w-4" strokeWidth={2} />
                  </button>
                )}
              </div>
              </div>
            </footer>
          </section>

          {/* 对话栏 / 工作台分隔条：1px 细线，悬停或拖拽时加粗为品牌紫；双击恢复默认宽度 */}
          <div
            role="separator"
            aria-orientation="vertical"
            onPointerDown={handleChatResizeStart}
            onDoubleClick={() => setChatWidth(CHAT_DEFAULT_WIDTH)}
            className="group relative z-10 w-px shrink-0"
            style={{
              backgroundColor: "var(--ui-border)",
              cursor: workbenchMaximized ? "default" : "col-resize",
            }}
          >
            {/* 扩大命中区域到 9px，避免 1px 线难以抓取 */}
            <div className="absolute inset-y-0 -left-1 -right-1" />
            {!workbenchMaximized ? (
              <div
                className="pointer-events-none absolute inset-y-0 -left-px -right-px opacity-0 transition-opacity group-hover:opacity-100"
                style={{
                  backgroundColor: "var(--ui-accent)",
                  opacity: resizingChat ? 1 : undefined,
                }}
              />
            ) : null}
          </div>

          {/* 右区：多 Tab 游戏创作工作台（默认自适应剩余宽度，点击最大化扩展至 85%）；
              拖拽期间屏蔽指针，防止 iframe / 嵌入预览吞掉 pointermove 事件 */}
          <div
            className="flex-1 overflow-hidden"
            style={{ pointerEvents: resizingChat ? "none" : undefined }}
          >
            <WorkbenchPanel
              project={activeProject}
              activeConversationId={activeConversation?.id ?? ""}
              workspaceRevision={workspaceRevision}
              hostVisible={!showNavPage && !showPlanner}
              maximized={workbenchMaximized}
              onToggleMaximize={() => setWorkbenchMaximized((v) => !v)}
              onWorkspaceChanged={() => {
                setWorkspaceRevision((r) => r + 1);
                if (activeConversation) {
                  void studioApi
                    .getConversation(activeProject.id, activeConversation.id)
                    .then((res) => setActiveConversation(res.conversation));
                }
              }}
              pageTabs={workbenchPageTabs}
              focusRequest={workbenchFocus}
              onClosePageTab={(id) =>
                setOpenPageTabs((prev) => prev.filter((tabId) => tabId !== id))
              }
              onInsertChatMention={(token) => {
                setPromptInput((prev) =>
                  prev.trim().length > 0 ? `${prev.trimEnd()} ${token} ` : `${token} `,
                );
              }}
            />
          </div>
        </div>
      ) : null}
      {showPlanner && activeProject ? (
        <GameDesignerView
          key={activeProject.id}
          project={activeProject}
          onClose={() => setPlannerOpen(activeProject.id, false)}
          onOpenSettings={() => setProvidersOpen(true)}
        />
      ) : null}

      </div>

      {/* 新建项目向导弹窗 */}
      <NewProjectDialog
        open={newProjectDialogOpen}
        busy={creatingProject}
        onClose={() => setNewProjectDialogOpen(false)}
        onConnectLocal={() => {
          setNewProjectDialogOpen(false);
          void handleOpenLocalFolder();
        }}
        onStartPlanning={() => void handleStartPlanning()}
      />

      {/* 模型服务商配置弹窗 */}
      <ProviderSettingsModal
        open={providersOpen}
        providers={providers}
        onClose={() => setProvidersOpen(false)}
        onUpdated={(nextProviders) => {
          setProviders(nextProviders);
          void refreshCatalog();
        }}
      />

      {/* 导出打包与社区发布弹窗 */}
      {activeProject ? (
        <ExportPublishModal
          open={publishOpen}
          project={activeProject}
          onClose={() => setPublishOpen(false)}
        />
      ) : null}

      {/* 外部 / Remix 工程执行安全审查弹窗 */}
      {activeProject ? (
        <TrustGateModal
          open={trustModalOpen}
          project={activeProject}
          onClose={() => setTrustModalOpen(false)}
          onTrusted={(updated) => {
            setActiveProject(updated);
            void refreshProjects();
          }}
        />
      ) : null}

      {/* 安全 Undo 脏状态确认弹窗 */}
      <UndoConfirmModal
        hazards={pendingUndo?.hazards ?? []}
        onCancel={() => setPendingUndo(null)}
        onConfirmForce={() => {
          if (pendingUndo) {
            void handleRequestUndo(pendingUndo.checkpoint, true);
          }
        }}
      />
    </div>
  );
}

/** 对话栏宽度持久化键与尺寸边界 */
const CHAT_WIDTH_STORAGE_KEY = "meowa.studio.chatWidth";
const CHAT_DEFAULT_WIDTH = 420;
const CHAT_MIN_WIDTH = 320;
const WORKBENCH_MIN_WIDTH = 360;

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 读取上次保存的对话栏宽度，非法值回退默认 420px */
function readInitialChatWidth(): number {
  try {
    const saved = Number(window.localStorage.getItem(CHAT_WIDTH_STORAGE_KEY));
    if (Number.isFinite(saved) && saved >= CHAT_MIN_WIDTH) return Math.round(saved);
  } catch {
    // 忽略受限环境读取异常
  }
  return CHAT_DEFAULT_WIDTH;
}


/** 项目外导航页分区 */
type StudioNavSection =
  | "home"
  | "projects"
  | "templates"
  | "community"
  | "assetLibrary"
  | "materialMarket"
  | "featureGuide";

/** 图标栏可在右侧工作台打开的页面 Tab */
type ProjectPageTabId = "assetLibrary" | "materialMarket" | "featureGuide" | "gamePlaza" | "templates";

/** 项目内图标栏展开状态持久化键（默认收起） */
const RAIL_EXPANDED_STORAGE_KEY = "meowa.studio.projectRailExpanded";

function readInitialRailExpanded(): boolean {
  try {
    return window.localStorage.getItem(RAIL_EXPANDED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** 已打开项目标签持久化键 */
const OPEN_TABS_STORAGE_KEY = "meowa.studio.openTabs";

/** 读取上次打开的项目标签 ID 列表（非法数据回退为空） */
function readInitialOpenTabs(): readonly string[] {
  try {
    const raw = window.localStorage.getItem(OPEN_TABS_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) {
      return parsed.filter((v): v is string => typeof v === "string" && v.length > 0);
    }
  } catch {
    // 忽略受限环境读取异常或损坏数据
  }
  return [];
}
