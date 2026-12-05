// Meowa Studio 主工作台界面（全局导航 + 项目内三栏分屏与 [⛶ 一键铺满 85%] + 流式对话与安全 Undo）
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Compass,
  FolderOpen,
  FolderPlus,
  Gamepad2,
  Languages,
  LayoutTemplate,
  MessageSquarePlus,
  Moon,
  RotateCcw,
  Send,
  Settings,
  ShieldAlert,
  Square,
  Sun,
  SunDim,
  UploadCloud,
  Wrench,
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
import { studioApi } from "./api.js";
import { CommunityShowcaseView } from "./components/CommunityShowcaseView.js";
import { ExportPublishModal } from "./components/ExportPublishModal.js";
import { ProviderSettingsModal } from "./components/ProviderSettingsModal.js";
import { TemplateGalleryView } from "./components/TemplateGalleryView.js";
import { TrustGateModal } from "./components/TrustGateModal.js";
import { UndoConfirmModal } from "./components/UndoConfirmModal.js";
import { WorkbenchPanel, type WorkbenchTabId } from "./components/WorkbenchPanel.js";
import { useStudioPreferences } from "./i18n.js";

type GlobalNavSection = "projects" | "templates" | "community";

export function StudioApp(): React.ReactElement {
  const { dict, theme, setTheme, toggleLocale } = useStudioPreferences();

  const [navSection, setNavSection] = useState<GlobalNavSection>("projects");
  const [providersOpen, setProvidersOpen] = useState(false);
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
  const [newProjectName, setNewProjectName] = useState("");
  const [importPanelOpen, setImportPanelOpen] = useState(false);
  const [importWorkspacePath, setImportWorkspacePath] = useState("");
  const [importError, setImportError] = useState<string | null>(null);

  const [conversations, setConversations] = useState<readonly ConversationSummary[]>([]);
  const [activeConversation, setActiveConversation] = useState<ConversationDetail | null>(null);

  const [promptInput, setPromptInput] = useState("");
  const [promptMode, setPromptMode] = useState<PromptMode>("default");
  const [chatError, setChatError] = useState<string | null>(null);
  const [workbenchMaximized, setWorkbenchMaximized] = useState(false);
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

  const refreshProjects = useCallback(async () => {
    const res = await studioApi.listProjects();
    setProjects(res.projects);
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

  const openProjectWorkspace = useCallback(async (project: ProjectState) => {
    setActiveProject(project);
    setNavSection("projects");
    const listRes = await studioApi.listConversations(project.id);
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

  const handleCreateBlankProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await studioApi.createProject({
      name: newProjectName.trim() || undefined,
    });
    setNewProjectName("");
    await refreshProjects();
    setActiveProject(res.project);
    setConversations([res.initialConversation]);
    setActiveConversation(res.initialConversation);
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

  const cycleTheme = () => {
    const order: readonly UiThemeMode[] = ["dark", "light", "eyecare"];
    const next = order[(order.indexOf(theme) + 1) % order.length] ?? "dark";
    setTheme(next);
  };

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
    <div className="flex h-screen w-screen overflow-hidden">
      {/* 1. 全局最左侧导航窄栏 */}
      <aside
        className="flex w-14 shrink-0 flex-col items-center justify-between border-r py-3"
        style={{
          backgroundColor: "var(--ui-bg-surface)",
          borderColor: "var(--ui-border)",
        }}
      >
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setActiveProject(null);
              setNavSection("projects");
            }}
            className="flex h-9 w-9 items-center justify-center rounded-md font-bold"
            style={{
              backgroundColor: "var(--ui-accent)",
              color: "var(--ui-accent-fg)",
            }}
            title={dict.appName}
          >
            M
          </button>

          <RailIconButton
            active={navSection === "projects"}
            onClick={() => setNavSection("projects")}
            title={dict.nav.projects}
            icon={<Gamepad2 className="h-4 w-4" />}
          />
          <RailIconButton
            active={navSection === "templates"}
            onClick={() => {
              setActiveProject(null);
              setNavSection("templates");
            }}
            title={dict.nav.templates}
            icon={<LayoutTemplate className="h-4 w-4" />}
          />
          <RailIconButton
            active={navSection === "community"}
            onClick={() => {
              setActiveProject(null);
              setNavSection("community");
            }}
            title={dict.nav.community}
            icon={<Compass className="h-4 w-4" />}
          />
        </div>

        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={cycleTheme}
            className="flex h-8 w-8 items-center justify-center rounded text-xs"
            style={{ color: "var(--ui-text-secondary)" }}
            title={dict.theme[theme]}
          >
            {theme === "dark" ? (
              <Moon className="h-4 w-4" />
            ) : theme === "light" ? (
              <Sun className="h-4 w-4" />
            ) : (
              <SunDim className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={toggleLocale}
            className="flex h-8 w-8 items-center justify-center rounded text-[11px] font-semibold"
            style={{ color: "var(--ui-text-secondary)" }}
            title={dict.locale.switchLabel}
          >
            <Languages className="h-4 w-4" />
          </button>

          <RailIconButton
            active={providersOpen}
            onClick={() => setProvidersOpen(true)}
            title={dict.nav.settings}
            icon={<Settings className="h-4 w-4" />}
          />
        </div>
      </aside>

      {/* 2. 主内容视图：项目外导航页 vs 项目内三栏创作工作台 */}
      {!activeProject || navSection !== "projects" ? (
        <main className="flex-1 overflow-y-auto p-8">
          {navSection === "projects" ? (
            <div className="mx-auto max-w-4xl space-y-8">
              <div>
                <h1 className="text-2xl font-bold">{dict.home.welcomeTitle}</h1>
                <p className="mt-1.5 text-sm" style={{ color: "var(--ui-text-secondary)" }}>
                  {dict.home.welcomeSubtitle}
                </p>
              </div>

              <form onSubmit={handleCreateBlankProject} className="flex flex-wrap gap-2.5">
                <input
                  type="text"
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                  placeholder={dict.home.projectNamePlaceholder}
                  className="min-w-[260px] flex-1 rounded-md border px-3.5 py-2 text-sm outline-none"
                  style={{
                    backgroundColor: "var(--ui-bg-surface)",
                    borderColor: "var(--ui-border-strong)",
                    color: "var(--ui-text-primary)",
                  }}
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-md px-4 py-2 text-sm font-medium"
                  style={{
                    backgroundColor: "var(--ui-accent)",
                    color: "var(--ui-accent-fg)",
                  }}
                >
                  <FolderPlus className="h-4 w-4" />
                  <span>{dict.home.createButton}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleOpenLocalFolder()}
                  className="inline-flex items-center gap-1.5 rounded-md border px-4 py-2 text-sm font-medium"
                  style={{
                    backgroundColor: "var(--ui-bg-surface)",
                    borderColor: "var(--ui-border-strong)",
                    color: "var(--ui-text-primary)",
                  }}
                >
                  <FolderOpen className="h-4 w-4" />
                  <span>{dict.nav.openFolder}</span>
                </button>
              </form>

              {importPanelOpen ? (
                <form
                  onSubmit={(e) => void handleSubmitImportPath(e)}
                  className="flex flex-wrap gap-2.5"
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
              ) : null}

              {importError ? (
                <div
                  className="rounded-md border px-3.5 py-2 text-xs"
                  style={{
                    backgroundColor: "var(--ui-bg-surface)",
                    borderColor: "var(--ui-danger)",
                    color: "var(--ui-danger)",
                  }}
                >
                  {importError}
                </div>
              ) : null}

              <section className="space-y-3">
                <h2 className="text-sm font-semibold" style={{ color: "var(--ui-text-secondary)" }}>
                  {dict.home.recentProjects}
                </h2>
                {projects.length === 0 ? (
                  <div
                    className="rounded-lg border p-8 text-center text-xs"
                    style={{
                      backgroundColor: "var(--ui-bg-surface)",
                      borderColor: "var(--ui-border)",
                      color: "var(--ui-text-muted)",
                    }}
                  >
                    {dict.home.emptyProjects}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {projects.map((proj) => (
                      <button
                        key={proj.id}
                        type="button"
                        onClick={() => void openProjectWorkspace(proj)}
                        className="flex flex-col items-start rounded-lg border p-4 text-left transition-colors"
                        style={{
                          backgroundColor: "var(--ui-bg-surface)",
                          borderColor: "var(--ui-border)",
                        }}
                      >
                        <div className="flex w-full items-center justify-between">
                          <span className="text-sm font-semibold">{proj.name}</span>
                          <span
                            className="rounded px-2 py-0.5 text-[11px]"
                            style={{
                              backgroundColor: "var(--ui-bg-elevated)",
                              color: "var(--ui-text-secondary)",
                            }}
                          >
                            {proj.engineKind === "godot"
                              ? dict.home.engineGodot
                              : proj.engineKind === "web"
                                ? dict.home.engineWeb
                                : dict.home.engineHybrid}
                          </span>
                        </div>
                        <span
                          className="mt-1.5 w-full truncate font-mono text-[11px]"
                          style={{ color: "var(--ui-text-muted)" }}
                        >
                          {proj.workspacePath}
                        </span>
                        <span
                          className="mt-2 text-[11px]"
                          style={{
                            color: isProjectTrustedToRun(proj)
                              ? "var(--ui-success)"
                              : "var(--ui-warning)",
                          }}
                        >
                          {isProjectTrustedToRun(proj)
                            ? dict.home.trustedBadge
                            : dict.home.untrustedBadge}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            </div>
          ) : navSection === "templates" ? (
            <TemplateGalleryView
              onCreatedProject={(proj, initialConv) => {
                void refreshProjects();
                setActiveProject(proj);
                setConversations([initialConv]);
                setActiveConversation(initialConv);
                setNavSection("projects");
              }}
            />
          ) : (
            <CommunityShowcaseView
              onRemixedProject={(proj, initialConv) => {
                void refreshProjects();
                setActiveProject(proj);
                setConversations([initialConv]);
                setActiveConversation(initialConv);
                setNavSection("projects");
              }}
            />
          )}
        </main>
      ) : (
        /* 项目内三栏主工作台（支持右侧工作台一键展开至可视区 85%） */
        <div className="flex flex-1 overflow-hidden">
          {!workbenchMaximized ? (
            <aside
              className="flex w-52 shrink-0 flex-col border-r"
              style={{
                backgroundColor: "var(--ui-bg-muted)",
                borderColor: "var(--ui-border)",
              }}
            >
              <div
                className="flex h-11 items-center justify-between border-b px-3"
                style={{ borderColor: "var(--ui-border)" }}
              >
                <span className="truncate text-xs font-semibold">{activeProject.name}</span>
                <button
                  type="button"
                  onClick={() => void handleNewConversation()}
                  className="rounded p-1 hover:opacity-80"
                  title={dict.chat.newConversation}
                >
                  <MessageSquarePlus className="h-4 w-4" />
                </button>
              </div>
              <div className="flex-1 space-y-1 overflow-y-auto p-2">
                {conversations.map((conv) => {
                  const isCurrent = activeConversation?.id === conv.id;
                  return (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() => {
                        void studioApi
                          .getConversation(activeProject.id, conv.id)
                          .then((res) => setActiveConversation(res.conversation));
                      }}
                      className="flex w-full items-center justify-between rounded px-2.5 py-2 text-left text-xs transition-colors"
                      style={{
                        backgroundColor: isCurrent ? "var(--ui-bg-elevated)" : "transparent",
                        color: isCurrent ? "var(--ui-text-primary)" : "var(--ui-text-secondary)",
                      }}
                    >
                      <span className="truncate">{conv.title}</span>
                    </button>
                  );
                })}
              </div>
            </aside>
          ) : null}

          {/* 中区：多模型流式对话栏（右侧最大化时自动收敛至 15% 窄栏保活） */}
          <section
            className="flex flex-col overflow-hidden"
            style={{
              width: workbenchMaximized ? "15%" : "42%",
              minWidth: workbenchMaximized ? "220px" : "340px",
            }}
          >
            <header
              className="flex h-11 items-center justify-between border-b px-3.5"
              style={{
                backgroundColor: "var(--ui-bg-surface)",
                borderColor: "var(--ui-border)",
              }}
            >
              <span className="truncate text-xs font-semibold">
                {activeConversation?.title ?? dict.chat.conversationsTitle}
              </span>
              <div className="flex items-center gap-2">
                {!isProjectTrustedToRun(activeProject) ? (
                  <button
                    type="button"
                    onClick={() => setTrustModalOpen(true)}
                    className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium"
                    style={{
                      borderColor: "var(--ui-warning)",
                      color: "var(--ui-warning)",
                    }}
                  >
                    <ShieldAlert className="h-3 w-3" />
                    <span>{dict.trustGate.reviewAndTrustBtn}</span>
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={() => setPublishOpen(true)}
                  className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium"
                  style={{
                    borderColor: "var(--ui-border-strong)",
                    backgroundColor: "var(--ui-bg-elevated)",
                    color: "var(--ui-text-primary)",
                  }}
                >
                  <UploadCloud className="h-3 w-3" />
                  <span>{dict.publishModal.openBtn}</span>
                </button>

                {activeConversation?.status === "running" ? (
                  <span className="text-[11px]" style={{ color: "var(--ui-accent)" }}>
                    {dict.chat.runningStatus}
                  </span>
                ) : null}
              </div>
            </header>

            {!isProjectTrustedToRun(activeProject) ? (
              <div
                className="flex items-center justify-between gap-2 border-b px-3.5 py-2 text-[11px]"
                style={{
                  backgroundColor: "var(--ui-bg-elevated)",
                  borderColor: "var(--ui-warning)",
                  color: "var(--ui-warning)",
                }}
              >
                <span className="leading-snug">{dict.trustGate.bannerWarning}</span>
                <button
                  type="button"
                  onClick={() => setTrustModalOpen(true)}
                  className="shrink-0 rounded border px-2.5 py-1 font-medium"
                  style={{ borderColor: "var(--ui-warning)" }}
                >
                  {dict.trustGate.reviewAndTrustBtn}
                </button>
              </div>
            ) : null}

            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {!activeConversation || activeConversation.items.length === 0 ? (
                <div
                  className="flex h-full items-center justify-center p-6 text-center text-xs leading-relaxed"
                  style={{ color: "var(--ui-text-muted)" }}
                >
                  {dict.chat.emptyTimeline}
                </div>
              ) : (
                activeConversation.items.map((item) => {
                  if (item.type === "userMessage") {
                    return (
                      <div key={item.id} className="flex justify-end">
                        <div
                          className="max-w-[86%] whitespace-pre-wrap rounded-lg px-3.5 py-2 text-xs leading-relaxed"
                          style={{
                            backgroundColor: "var(--ui-accent)",
                            color: "var(--ui-accent-fg)",
                          }}
                        >
                          {item.mode === "plan" ? (
                            <div className="mb-1 text-[10px] font-semibold opacity-85">
                              [{dict.chat.modePlan}]
                            </div>
                          ) : null}
                          {item.text}
                        </div>
                      </div>
                    );
                  }

                  if (item.type === "toolCall") {
                    return (
                      <div
                        key={item.id}
                        className="flex items-center gap-2 rounded border px-3 py-1.5 font-mono text-[11px]"
                        style={{
                          backgroundColor: "var(--ui-bg-muted)",
                          borderColor: "var(--ui-border)",
                          color: "var(--ui-text-secondary)",
                        }}
                      >
                        <Wrench className="h-3 w-3 shrink-0" />
                        <span className="font-semibold">{item.toolName}</span>
                        <span className="truncate opacity-80">{item.inputSummary}</span>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={item.id}
                      className="space-y-2 rounded-lg border p-3.5 text-xs leading-relaxed"
                      style={{
                        backgroundColor: "var(--ui-bg-surface)",
                        borderColor: "var(--ui-border)",
                      }}
                    >
                      {item.thinking ? (
                        <details className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                          <summary className="cursor-pointer font-medium">
                            {dict.chat.thinkingLabel}
                          </summary>
                          <div className="mt-1.5 whitespace-pre-wrap pl-2">{item.thinking}</div>
                        </details>
                      ) : null}

                      <div className="whitespace-pre-wrap">{item.text}</div>

                      {item.errorMessage ? (
                        <div
                          className="rounded border px-2.5 py-1.5 text-[11px]"
                          style={{
                            borderColor: "var(--ui-danger)",
                            color: "var(--ui-danger)",
                          }}
                        >
                          {item.errorMessage}
                        </div>
                      ) : null}

                      {item.usageTelemetry ? (
                        <div
                          className="inline-flex items-center gap-2 rounded px-2 py-0.5 font-mono text-[10px]"
                          style={{
                            backgroundColor: "var(--ui-bg-muted)",
                            color: "var(--ui-text-secondary)",
                          }}
                        >
                          <span>
                            {dict.chat.cacheHitBadge}:{" "}
                            {Math.round(item.usageTelemetry.cacheHitRate * 100)}%
                          </span>
                          <span>
                            (in:{item.usageTelemetry.inputTokens} · cached:
                            {item.usageTelemetry.cacheReadTokens} · out:
                            {item.usageTelemetry.outputTokens})
                          </span>
                        </div>
                      ) : null}

                      {item.checkpoint && item.checkpoint.files.length > 0 ? (
                        <div
                          className="mt-2 flex items-center justify-between rounded border px-2.5 py-1.5 text-[11px]"
                          style={{
                            backgroundColor: "var(--ui-bg-elevated)",
                            borderColor: "var(--ui-border)",
                          }}
                        >
                          <span>
                            {dict.chat.filesChanged}: {item.checkpoint.files.length}
                          </span>
                          {item.checkpoint.undone ? (
                            <span style={{ color: "var(--ui-text-muted)" }}>
                              {dict.chat.undoneLabel}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleRequestUndo(item.checkpoint!)}
                              className="inline-flex items-center gap-1 rounded border px-2 py-0.5 font-medium"
                              style={{
                                borderColor: "var(--ui-border-strong)",
                                color: "var(--ui-text-primary)",
                              }}
                            >
                              <RotateCcw className="h-3 w-3" />
                              <span>{dict.chat.undoButton}</span>
                            </button>
                          )}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>

            {/* 对话输入与模型/Plan 模式控制栏 */}
            <footer
              className="space-y-2 border-t p-3"
              style={{
                backgroundColor: "var(--ui-bg-surface)",
                borderColor: "var(--ui-border)",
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
                className="w-full resize-none rounded border p-2.5 text-xs outline-none"
                style={{
                  backgroundColor: "var(--ui-bg-elevated)",
                  borderColor: "var(--ui-border)",
                  color: "var(--ui-text-primary)",
                }}
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {models.length > 0 ? (
                    <select
                      value={selectedModelKey}
                      onChange={(e) => setSelectedModelKey(e.target.value)}
                      className="max-w-[180px] rounded border px-2 py-1 text-xs outline-none"
                      style={{
                        backgroundColor: "var(--ui-bg-elevated)",
                        borderColor: "var(--ui-border)",
                        color: "var(--ui-text-primary)",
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
                      className="rounded border px-2.5 py-1 text-xs"
                      style={{
                        borderColor: "var(--ui-warning)",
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
                    className="rounded border px-2 py-1 text-xs font-medium"
                    style={{
                      borderColor: "var(--ui-border-strong)",
                      backgroundColor:
                        promptMode === "plan" ? "var(--ui-accent)" : "var(--ui-bg-elevated)",
                      color:
                        promptMode === "plan" ? "var(--ui-accent-fg)" : "var(--ui-text-secondary)",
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
                    className="inline-flex items-center gap-1 rounded px-3 py-1 text-xs font-medium text-white"
                    style={{ backgroundColor: "var(--ui-danger)" }}
                  >
                    <Square className="h-3 w-3" />
                    <span>{dict.chat.cancel}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!promptInput.trim()}
                    onClick={() => void handleSendPrompt()}
                    className="inline-flex items-center gap-1 rounded px-3 py-1 text-xs font-medium disabled:opacity-50"
                    style={{
                      backgroundColor: "var(--ui-accent)",
                      color: "var(--ui-accent-fg)",
                    }}
                  >
                    <Send className="h-3 w-3" />
                    <span>{dict.chat.send}</span>
                  </button>
                )}
              </div>
            </footer>
          </section>

          {/* 右区：多 Tab 游戏创作工作台（默认自适应剩余宽度，点击最大化扩展至 85%） */}
          <div className="flex-1 overflow-hidden">
            <WorkbenchPanel
              project={activeProject}
              activeConversationId={activeConversation?.id ?? ""}
              workspaceRevision={workspaceRevision}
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
              onInsertChatMention={(token) => {
                setPromptInput((prev) =>
                  prev.trim().length > 0 ? `${prev.trimEnd()} ${token} ` : `${token} `,
                );
              }}
            />
          </div>
        </div>
      )}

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

function RailIconButton(props: {
  readonly active: boolean;
  readonly onClick: () => void;
  readonly title: string;
  readonly icon: React.ReactNode;
}): React.ReactElement {
  return (
    <button
      type="button"
      onClick={props.onClick}
      title={props.title}
      className="flex h-9 w-9 items-center justify-center rounded-md transition-colors"
      style={{
        backgroundColor: props.active ? "var(--ui-bg-elevated)" : "transparent",
        color: props.active ? "var(--ui-text-primary)" : "var(--ui-text-muted)",
      }}
    >
      {props.icon}
    </button>
  );
}
