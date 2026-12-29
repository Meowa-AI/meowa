// Meowa Studio 主工作台界面（自绘多项目标签栏 + 全局导航 + 项目内三栏分屏与 [⛶ 一键铺满 85%] + 流式对话与安全 Undo）
import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ChevronRight,
  FileText,
  FolderOpen,
  GitBranch,
  Loader2,
  PanelRightOpen,
  Plus,
  ShieldAlert,
  Square,
  X,
} from "lucide-react";
import {
  isAgentAccessMode,
  isAgentReasoningLevel,
  isProjectTrustedToRun,
  resolveProjectCloudId,
  type AgentAccessMode,
  type AgentApprovalDecision,
  type AgentModelRef,
  type AgentModelSummary,
  type AgentReasoningLevel,
  type ConversationDetail,
  type ConversationSummary,
  type ModelProviderSummary,
  type ProjectState,
  type PromptMode,
  type TurnCheckpointInfo,
  type UiThemeMode,
  type UndoDirtyHazard,
  type UserPromptAttachment,
} from "../shared/contracts.js";
import type { CloudCanvasProjectSummary } from "../shared/cloud-v2-contract.js";
import {
  classifyPromptAttachment,
  estimateBase64ByteSize,
  formatAttachmentSize,
  MAX_PROMPT_ATTACHMENT_BYTES,
  MAX_PROMPT_ATTACHMENTS,
  MAX_PROMPT_ATTACHMENTS_TOTAL_BYTES,
} from "../shared/prompt-attachments.js";
import {
  MEOWA_COMMUNITY_CHANNELS,
  MEOWA_WEB_PAGES,
  resolveCommunitySupportUrl,
} from "../shared/brand.js";
import { studioApi } from "./api.js";
import { AppTitleBar } from "./components/AppTitleBar.js";
import { AssetLibraryView } from "./components/AssetLibraryView.js";
import { HelpButton, openExternalLink } from "./components/HelpButton.js";
import { HomeView } from "./components/HomeView.js";
import { NewProjectDialog } from "./components/NewProjectDialog.js";
import {
  ProjectDeleteModal,
  type ProjectDeleteTarget,
} from "./components/ProjectDeleteModal.js";
import { canSignInWithMeowaAccount, signInWithMeowaAccount } from "./meowa-account.js";
import type { ProviderSettingsTab } from "./components/ProviderSettingsModal.js";
import type {
  WorkbenchOpenRequest,
  WorkbenchTabId,
} from "./components/WorkbenchPanel.js";
import type { WorkbenchPageId } from "./components/workbench-tabs.js";
import { ChatTimeline } from "./components/ChatTimeline.js";
import {
  buildSlashCommands,
  ComposerAutocompletePopover,
  detectAtMentionQuery,
  detectSlashCommandQuery,
  filterWorkspaceFiles,
  flattenWorkspaceFiles,
  type SlashCommandOption,
} from "./components/ComposerOverlays.js";
import { AccessModeSelector } from "./components/AccessModeSelector.js";
import { ApprovalRequestCard } from "./components/ApprovalRequestCard.js";
import {
  buildModelKey,
  getSelectableReasoningLevels,
  ModelEffortSelector,
} from "./components/ModelEffortSelector.js";
import { UndoConfirmModal } from "./components/UndoConfirmModal.js";

// 非首屏重型工作台与设置面板按需懒加载，显著减小首屏 JS 体积并加快冷启动首帧渲染
const ProviderSettingsModal = lazy(() =>
  import("./components/ProviderSettingsModal.js").then((m) => ({
    default: m.ProviderSettingsModal,
  })),
);
const TemplateGalleryView = lazy(() =>
  import("./components/TemplateGalleryView.js").then((m) => ({ default: m.TemplateGalleryView })),
);
const WorkbenchPanel = lazy(() =>
  import("./components/WorkbenchPanel.js").then((m) => ({ default: m.WorkbenchPanel })),
);
import { ProjectRail, type ProjectRailItemId } from "./components/ProjectRail.js";
import { ProjectConversationList } from "./components/ProjectConversationList.js";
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
  const [providersOpen, setProvidersOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<ProviderSettingsTab>("agents");
  const openSettingsModal = useCallback((tab: ProviderSettingsTab = "agents") => {
    setSettingsInitialTab(tab);
    setProvidersOpen(true);
  }, []);
  // 项目内左侧图标栏：默认收起为 60px 纯图标，展开状态持久化
  const [railExpanded, setRailExpanded] = useState<boolean>(readInitialRailExpanded);
  // 向右侧动态多标签工作台下发的打开/聚焦请求（画布 / 预览 / 策划立项 / 变更 / 页面）
  const [workbenchOpenRequest, setWorkbenchOpenRequest] = useState<WorkbenchOpenRequest | null>(
    null,
  );
  const workbenchReqNonceRef = useRef(0);
  // 云端账号展示名（取邮箱前缀；未登录为 null），用于图标栏底部账号入口
  const [accountName, setAccountName] = useState<string | null>(null);
  // 图标栏账号按钮发起的 Meowa 账号登录是否进行中
  const [accountSigningIn, setAccountSigningIn] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ProjectDeleteTarget | null>(null);
  // 本地守护进程运行健康状态（崩溃或断开时显示一键重启恢复横幅，并在重启就绪后重建 SSE 连接）
  const [daemonDownError, setDaemonDownError] = useState<string | null>(null);
  const [restartingDaemon, setRestartingDaemon] = useState(false);
  const [runtimeGeneration, setRuntimeGeneration] = useState(0);
  // 主进程推送的新版本更新提示
  const [updateNotice, setUpdateNotice] = useState<{
    readonly latestVersion: string;
    readonly downloadUrl: string;
  } | null>(null);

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
  const [modelEfforts, setModelEfforts] = useState<Readonly<Record<string, AgentReasoningLevel>>>(
    readInitialModelEfforts,
  );
  const [reasoningLevel, setReasoningLevel] = useState<AgentReasoningLevel>("medium");

  const [projects, setProjects] = useState<readonly ProjectState[]>([]);
  const [cloudProjects, setCloudProjects] = useState<readonly CloudCanvasProjectSummary[]>([]);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [activeProject, setActiveProject] = useState<ProjectState | null>(null);
  const [importPanelOpen, setImportPanelOpen] = useState(false);
  const [importWorkspacePath, setImportWorkspacePath] = useState("");
  const [importError, setImportError] = useState<string | null>(null);

  const [conversations, setConversations] = useState<readonly ConversationSummary[]>([]);
  const [activeConversation, setActiveConversation] = useState<ConversationDetail | null>(null);

  const [promptInput, setPromptInput] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<readonly UserPromptAttachment[]>([]);
  const pendingAttachmentsRef = useRef(pendingAttachments);
  pendingAttachmentsRef.current = pendingAttachments;
  const [cancellingTurn, setCancellingTurn] = useState(false);
  const [compactingThread, setCompactingThread] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [focusDiffFile, setFocusDiffFile] = useState<{
    readonly path: string;
    readonly nonce: number;
  } | null>(null);
  const [workspaceFlatFiles, setWorkspaceFlatFiles] = useState<readonly string[]>([]);
  const [autocompleteIndex, setAutocompleteIndex] = useState(0);
  // 按会话 ID 隔离保存未发送草稿，切换会话或项目标签时不串文本
  const draftsByConvRef = useRef<Record<string, string>>({});
  const lastDraftConvIdRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  // 访问权限模式：仅保留「请求审查」与「完全访问」，默认请求审查并持久化用户偏好
  const [accessMode, setAccessMode] = useState<AgentAccessMode>(readInitialAccessMode);
  const [chatError, setChatError] = useState<string | null>(null);
  // 右侧工作台默认收起，可点击顶部按钮或按 Ctrl+\ 展开/收起；首次展开后保持挂载以保活预览与终端
  const [workbenchOpen, setWorkbenchOpen] = useState(false);
  const [workbenchEverOpened, setWorkbenchEverOpened] = useState(false);
  const [workbenchMaximized, setWorkbenchMaximized] = useState(false);
  // 实时预览处于悬浮窗形态时，收起右侧工作台仍保持悬浮窗可见
  const [previewFloating, setPreviewFloating] = useState(false);
  const workbenchOpenRef = useRef(workbenchOpen);
  workbenchOpenRef.current = workbenchOpen;

  const openWorkbench = useCallback(() => {
    setWorkbenchOpen(true);
    setWorkbenchEverOpened(true);
  }, []);

  // 统一向右侧动态多标签工作台派发打开/聚焦指令，并自动展开右侧面板
  const dispatchWorkbenchRequest = useCallback(
    (
      req:
        | { readonly kind: "new-tab" }
        | { readonly kind: "canvas"; readonly boardId?: string; readonly title?: string }
        | { readonly kind: "preview" }
        | { readonly kind: "planner" }
        | { readonly kind: "changes"; readonly subTab?: "changes" | "source" | "revisions" }
        | { readonly kind: "page"; readonly pageId: WorkbenchPageId },
    ) => {
      openWorkbench();
      workbenchReqNonceRef.current += 1;
      setWorkbenchOpenRequest({ ...req, nonce: workbenchReqNonceRef.current });
    },
    [openWorkbench],
  );

  const closeWorkbench = useCallback(() => {
    setWorkbenchOpen(false);
    setWorkbenchMaximized(false);
  }, []);

  const toggleWorkbench = useCallback(() => {
    if (workbenchOpenRef.current) {
      closeWorkbench();
    } else {
      openWorkbench();
    }
  }, [closeWorkbench, openWorkbench]);

  // 切换底部内嵌终端：右侧工作台收起时自动先展开工作台并打开终端，避免在不可见面板内静默切换
  const toggleEmbeddedTerminal = useCallback(() => {
    if (!workbenchOpenRef.current) {
      openWorkbench();
      setTerminalOpen(true);
      return;
    }
    setTerminalOpen((v) => !v);
  }, [openWorkbench]);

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
    if (!container || !workbenchOpen || workbenchMaximized) return;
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

  useEffect(() => {
    try {
      window.localStorage.setItem(ACCESS_MODE_STORAGE_KEY, accessMode);
    } catch {
      // 忽略受限环境写入异常
    }
  }, [accessMode]);

  useEffect(() => {
    try {
      window.localStorage.setItem(MODEL_EFFORTS_STORAGE_KEY, JSON.stringify(modelEfforts));
    } catch {
      // 忽略受限环境写入异常
    }
  }, [modelEfforts]);

  /** 解析指定模型应采用的思考强度（优先本地记忆 -> 模型推荐默认值 -> 中等档位 -> 首个可用档位） */
  const resolveModelEffort = useCallback(
    (model: AgentModelSummary, overrides?: Readonly<Record<string, AgentReasoningLevel>>): AgentReasoningLevel => {
      const levels = getSelectableReasoningLevels(model);
      if (levels.length === 0) return "off";
      const map = overrides ?? modelEfforts;
      const remembered = map[buildModelKey(model.provider, model.id)];
      if (remembered && levels.includes(remembered)) return remembered;
      if (model.defaultReasoningLevel && levels.includes(model.defaultReasoningLevel)) {
        return model.defaultReasoningLevel;
      }
      if (levels.includes("medium")) return "medium";
      return levels[0] ?? "medium";
    },
    [modelEfforts],
  );

  const selectedModelKeyRef = useRef(selectedModelKey);
  selectedModelKeyRef.current = selectedModelKey;

  const refreshCatalog = useCallback(
    async (forceRescan = false) => {
      const [provRes, modelRes] = await Promise.all([
        studioApi.listProviders(),
        studioApi.listModels(forceRescan),
      ]);
      setProviders(provRes.providers);
      setModels(modelRes.models);

      const currentKey = selectedModelKeyRef.current;
      const keepCurrent =
        currentKey &&
        modelRes.models.some((m) => buildModelKey(m.provider, m.id) === currentKey);
      const nextKey = keepCurrent
        ? currentKey
        : modelRes.defaultModel &&
            modelRes.models.some(
              (m) =>
                m.provider === modelRes.defaultModel!.provider &&
                m.id === modelRes.defaultModel!.id,
            )
          ? buildModelKey(modelRes.defaultModel.provider, modelRes.defaultModel.id)
          : modelRes.models[0]
            ? buildModelKey(modelRes.models[0].provider, modelRes.models[0].id)
            : "";

      setSelectedModelKey(nextKey);
      const nextModel = modelRes.models.find((m) => buildModelKey(m.provider, m.id) === nextKey);
      if (nextModel) {
        setReasoningLevel((prev) => {
          const levels = getSelectableReasoningLevels(nextModel);
          if (levels.length === 0) return "off";
          return keepCurrent && levels.includes(prev) ? prev : resolveModelEffort(nextModel);
        });
      }
    },
    [resolveModelEffort],
  );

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

  const refreshCloudProjects = useCallback(async (force = false) => {
    setCloudLoading(true);
    try {
      const res = await studioApi.listCloudProjects(force);
      setCloudProjects(res.projects);
    } catch {
      setCloudProjects([]);
    } finally {
      setCloudLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshCatalog().catch(() => undefined);
    void refreshProjects().catch(() => undefined);
  }, [refreshCatalog, refreshProjects, runtimeGeneration]);

  // 监听 Electron 主进程推送的本地守护进程健康状态变化，发生意外退出时提示一键重启恢复
  useEffect(() => {
    const desktop = typeof window !== "undefined" ? window.meowaDesktop : undefined;
    if (!desktop?.onRuntimeStateChanged) return undefined;
    return desktop.onRuntimeStateChanged((state) => {
      if (state.status === "crashed" || state.status === "stopped") {
        setDaemonDownError(state.error ?? dict.help.daemonDisconnected);
        setRestartingDaemon(false);
      } else if (state.status === "starting") {
        setRestartingDaemon(true);
      } else if (state.status === "ready") {
        setDaemonDownError(null);
        setRestartingDaemon(false);
        setRuntimeGeneration((g) => g + 1);
      }
    });
  }, [dict.help.daemonDisconnected]);

  // 监听主进程推送的新版本更新提示（来自 latest.yml）
  useEffect(() => {
    const desktop = typeof window !== "undefined" ? window.meowaDesktop : undefined;
    if (!desktop?.onUpdateAvailable) return undefined;
    return desktop.onUpdateAvailable((notice) => {
      setUpdateNotice({
        latestVersion: notice.latestVersion,
        downloadUrl: notice.downloadUrl,
      });
    });
  }, []);

  const handleRestartDaemon = async () => {
    const desktop = typeof window !== "undefined" ? window.meowaDesktop : undefined;
    if (!desktop?.restartRuntime || restartingDaemon) return;
    setRestartingDaemon(true);
    try {
      const next = await desktop.restartRuntime();
      if (next.status === "ready") {
        setDaemonDownError(null);
        setRuntimeGeneration((g) => g + 1);
      }
    } catch (err) {
      setDaemonDownError(err instanceof Error ? err.message : dict.help.daemonDisconnected);
    } finally {
      setRestartingDaemon(false);
    }
  };

  useEffect(() => {
    if (accountName) {
      void refreshCloudProjects(false);
    } else {
      setCloudProjects([]);
    }
  }, [accountName, refreshCloudProjects]);

  // 订阅守护进程实时 SSE 事件流（单例复用，含断线续传、实时工具/stdout 流、审批卡片与工作区变更）
  useEffect(() => {
    let sawInitialReady = false;
    return studioApi.subscribeEvents((evt) => {
      const current = activeConvRef.current;
      const currentProjId = activeProjectIdRef.current;

      if (evt.type === "ready") {
        // 断线重连后若当前会话仍停留在 running，主动对齐一次最新状态防止丢终态
        if (sawInitialReady && current) {
          void studioApi
            .getConversation(current.projectId, current.conversationId)
            .then((res) => {
              setActiveConversation(res.conversation);
              if (res.conversation.status === "idle") setCancellingTurn(false);
            })
            .catch(() => undefined);
        }
        sawInitialReady = true;
        return;
      }

      if (evt.type === "cloud.account.updated") {
        setAccountName(evt.connected ? (evt.email?.split("@")[0] || "Meowa") : null);
        return;
      }
      if (evt.type === "cloud.sync.updated") {
        if (currentProjId && evt.localProjectId === currentProjId && evt.state === "synced") {
          setWorkspaceRevision((r) => r + 1);
        }
        if (
          evt.state === "unavailable" ||
          evt.state === "paused" ||
          evt.state === "read-only"
        ) {
          void studioApi.listProjects().then((res) => {
            setProjects(res.projects);
            setActiveProject((cur) =>
              cur ? (res.projects.find((p) => p.id === cur.id) ?? cur) : null,
            );
          });
        }
        return;
      }
      if (evt.type === "workspace.changed") {
        if (currentProjId && evt.projectId === currentProjId) {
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

      if (evt.type === "conversation.tool") {
        if (
          !current ||
          evt.projectId !== current.projectId ||
          evt.conversationId !== current.conversationId
        ) {
          return;
        }
        setActiveConversation((prev) => {
          if (!prev || prev.id !== evt.conversationId) return prev;
          if (evt.phase === "start") {
            const exists = prev.items.some(
              (item) => item.type === "toolCall" && item.toolCallId === evt.toolCallId,
            );
            if (exists) return prev;
            return {
              ...prev,
              status: "running",
              items: [
                ...prev.items,
                {
                  id: `${evt.toolCallId}-item`,
                  type: "toolCall",
                  toolCallId: evt.toolCallId,
                  toolName: evt.toolName ?? "tool",
                  status: "running",
                  inputSummary: evt.inputSummary ?? "",
                  timestamp: evt.timestamp,
                },
              ],
            };
          }
          if (evt.phase === "delta") {
            return {
              ...prev,
              items: prev.items.map((item) => {
                if (item.type !== "toolCall" || item.toolCallId !== evt.toolCallId) return item;
                const nextOut =
                  evt.outputPreview !== undefined
                    ? evt.outputPreview
                    : `${item.outputPreview ?? ""}${evt.outputDelta ?? ""}`.slice(-12_000);
                return { ...item, outputPreview: nextOut };
              }),
            };
          }
          // phase === "end"
          return {
            ...prev,
            items: prev.items.map((item) => {
              if (item.type !== "toolCall" || item.toolCallId !== evt.toolCallId) return item;
              return {
                ...item,
                status: evt.isError ? "error" : "completed",
                ...(evt.outputPreview !== undefined ? { outputPreview: evt.outputPreview } : {}),
              };
            }),
          };
        });
        return;
      }

      if (evt.type === "conversation.approval") {
        if (
          !current ||
          evt.projectId !== current.projectId ||
          evt.conversationId !== current.conversationId
        ) {
          return;
        }
        setActiveConversation((prev) => {
          if (!prev || prev.id !== evt.conversationId) return prev;
          const existing = prev.pendingApprovals ?? [];
          if (evt.action === "requested") {
            const exists = existing.some((a) => a.approvalId === evt.approval.approvalId);
            return exists
              ? prev
              : { ...prev, pendingApprovals: [...existing, evt.approval] };
          }
          return {
            ...prev,
            pendingApprovals: existing.filter((a) => a.approvalId !== evt.approval.approvalId),
          };
        });
        return;
      }

      if (evt.type === "conversation.updated") {
        if (!current || evt.projectId !== current.projectId) return;
        // 仅在回合结束或状态变为 idle 时刷新会话列表，避免工具高频运行期重复拉取列表
        if (evt.status === "idle") {
          void studioApi.listConversations(current.projectId).then((res) => {
            setConversations(res.conversations);
          });
          if (evt.conversationId === current.conversationId) {
            setCancellingTurn(false);
            void studioApi
              .getConversation(current.projectId, current.conversationId)
              .then((res) => {
                setActiveConversation(res.conversation);
              });
          }
        } else if (evt.conversationId === current.conversationId) {
          // 运行中状态变更（如 steer / queue 入队）仅同步当前会话详情
          void studioApi
            .getConversation(current.projectId, current.conversationId)
            .then((res) => {
              setActiveConversation((prev) => {
                if (!prev || prev.id !== res.conversation.id) return res.conversation;
                // 避免用略旧的 HTTP 快照覆盖已到达前端的更长流式正文
                return {
                  ...res.conversation,
                  items: res.conversation.items.map((srvItem) => {
                    if (srvItem.type !== "assistantMessage") return srvItem;
                    const localItem = prev.items.find(
                      (li) => li.type === "assistantMessage" && li.id === srvItem.id,
                    );
                    if (
                      localItem?.type === "assistantMessage" &&
                      localItem.text.length > srvItem.text.length
                    ) {
                      return { ...srvItem, text: localItem.text, thinking: localItem.thinking };
                    }
                    return srvItem;
                  }),
                };
              });
            })
            .catch(() => undefined);
        }
      }
    });
  }, [runtimeGeneration]);

  // 切换会话时自动隔离并恢复各自草稿，切换会话时清空待发图片附件与停止中标记
  const activeConvId = activeConversation?.id ?? null;
  useEffect(() => {
    const prevId = lastDraftConvIdRef.current;
    if (prevId === activeConvId) return;
    if (prevId) {
      draftsByConvRef.current[prevId] = promptInput;
    }
    lastDraftConvIdRef.current = activeConvId;
    setPromptInput(activeConvId ? (draftsByConvRef.current[activeConvId] ?? "") : "");
    setPendingAttachments([]);
    setCancellingTurn(false);
  }, [activeConvId]);

  // 聊天时间线自动滚底（用户手动上滑查看历史时暂停自动滚动，回到底部附近恢复跟随）
  const timelineItemCount = activeConversation?.items.length ?? 0;
  const lastTimelineTextLen = (() => {
    const last = activeConversation?.items.at(-1);
    if (!last) return 0;
    if (last.type === "assistantMessage") return last.text.length + (last.thinking?.length ?? 0);
    if (last.type === "toolCall") return last.outputPreview?.length ?? 0;
    return last.text.length;
  })();
  useEffect(() => {
    if (!stickToBottomRef.current) return;
    const el = timelineScrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [activeConvId, timelineItemCount, lastTimelineTextLen]);

  // 当用户显式点击「信任此工程」时向守护进程授予运行信任（遵循安全红线，绝不打开即静默自动放行）
  const ensureProjectTrusted = useCallback(async (project: ProjectState): Promise<ProjectState> => {
    if (isProjectTrustedToRun(project)) return project;
    try {
      const res = await studioApi.grantProjectTrust(project.id);
      setProjects((prev) => prev.map((p) => (p.id === res.project.id ? res.project : p)));
      setActiveProject((cur) => (cur?.id === res.project.id ? res.project : cur));
      return res.project;
    } catch {
      return project;
    }
  }, []);

  // 加载当前激活工程的扁平化文件列表，供输入框 @file 模糊补全即时检索
  useEffect(() => {
    if (!activeProject) {
      setWorkspaceFlatFiles([]);
      return;
    }
    let alive = true;
    void studioApi
      .listProjectFiles(activeProject.id)
      .then((res) => {
        if (alive) setWorkspaceFlatFiles(flattenWorkspaceFiles(res.tree));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [activeProject?.id, workspaceRevision]);

  // 打开（或切换到）项目标签：标签不存在则追加；外部导入工程保留受限态直至用户显式确认信任
  const activeProjectIdRef = useRef<string | null>(null);
  activeProjectIdRef.current = activeProject?.id ?? null;
  const openProjectWorkspace = useCallback(
    async (project: ProjectState) => {
      setOpenTabIds((prev) => (prev.includes(project.id) ? prev : [...prev, project.id]));
      setActiveTabId(project.id);
      if (activeProjectIdRef.current === project.id) return;
      activeProjectIdRef.current = project.id;
      const readyProject = project;
      setActiveProject(readyProject);
      setActiveConversation(null);
      setConversations([]);
      setChatError(null);
      const [listRes, routeHint] = await Promise.all([
        studioApi.listConversations(readyProject.id),
        studioApi.getProjectOpenRouteHint(readyProject.id).catch(() => null),
      ]);
      // 加载期间用户已切到别的项目：丢弃过期结果
      if (activeProjectIdRef.current !== readyProject.id) return;
      if (routeHint) {
        if (routeHint.recommendedView === "planner") {
          dispatchWorkbenchRequest({ kind: "planner" });
          if (!routeHint.hasEngineFiles) setWorkbenchMaximized(true);
        } else if (routeHint.recommendedView === "canvas" && !routeHint.hasEngineFiles) {
          dispatchWorkbenchRequest({ kind: "canvas", boardId: "main" });
          setWorkbenchMaximized(true);
        }
      }
      setConversations(listRes.conversations);
      if (listRes.conversations[0]) {
        const detail = await studioApi.getConversation(readyProject.id, listRes.conversations[0].id);
        setActiveConversation(detail.conversation);
        syncComposerRef.current(detail.conversation);
      } else {
        const created = await studioApi.createConversation(readyProject.id, {
          model: parseSelectedModelRef.current(),
          reasoningLevel: reasoningLevelRef.current,
          accessMode: accessModeRef.current,
        });
        setConversations([created.conversation]);
        setActiveConversation(created.conversation);
      }
    },
    [dispatchWorkbenchRequest, ensureProjectTrusted],
  );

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
      if (!isProjectTrustedToRun(project)) {
        void ensureProjectTrusted(project);
      }
    },
    [refreshProjects, ensureProjectTrusted],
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
        setWorkbenchOpen(false);
        setWorkbenchEverOpened(false);
        setWorkbenchMaximized(false);
        setPreviewFloating(false);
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

  // 新建项目向导 →「空白 Godot / Web 工程」：直接创建对应引擎的本地空白工程并打开工作台
  const handleCreateBlankProject = async (engineKind: "godot" | "web") => {
    if (creatingProject) return;
    setCreatingProject(true);
    setHomeError(null);
    try {
      const res = await studioApi.createProject({ engineKind });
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

  // 新建项目向导 →「立项」：新建空白项目并在右侧工作台标签页直接打开策划 Agent 立项页
  const handleStartPlanning = async () => {
    if (creatingProject) return;
    setCreatingProject(true);
    setHomeError(null);
    try {
      const res = await studioApi.createProject({});
      openCreatedProject(res.project, res.initialConversation);
      dispatchWorkbenchRequest({ kind: "planner" });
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
    const res = await studioApi.createConversation(activeProject.id, {
      model: parseSelectedModel(),
      reasoningLevel,
      accessMode,
    });
    const listRes = await studioApi.listConversations(activeProject.id);
    setConversations(listRes.conversations);
    setActiveConversation(res.conversation);
  };

  /** 切换会话时同步会话已保存的模型、思考强度与权限模式到输入框控制栏 */
  const syncComposerFromConversation = useCallback(
    (conv: ConversationDetail) => {
      if (conv.accessMode && isAgentAccessMode(conv.accessMode) && conv.items.length > 0) {
        setAccessMode(conv.accessMode);
      }
      if (conv.model) {
        const key = buildModelKey(conv.model.provider, conv.model.id);
        const matched = models.find((m) => buildModelKey(m.provider, m.id) === key);
        if (matched) {
          setSelectedModelKey(key);
          const levels = getSelectableReasoningLevels(matched);
          if (levels.length === 0) {
            setReasoningLevel("off");
          } else if (levels.includes(conv.reasoningLevel)) {
            setReasoningLevel(conv.reasoningLevel);
          } else {
            setReasoningLevel(resolveModelEffort(matched));
          }
          return;
        }
      }
      if (isAgentReasoningLevel(conv.reasoningLevel)) {
        const currentModel = models.find(
          (m) => buildModelKey(m.provider, m.id) === selectedModelKeyRef.current,
        );
        const levels = currentModel ? getSelectableReasoningLevels(currentModel) : [];
        if (levels.length === 0 || levels.includes(conv.reasoningLevel)) {
          setReasoningLevel(conv.reasoningLevel);
        }
      }
    },
    [models, resolveModelEffort],
  );
  const syncComposerRef = useRef(syncComposerFromConversation);
  syncComposerRef.current = syncComposerFromConversation;

  const accessModeRef = useRef(accessMode);
  accessModeRef.current = accessMode;
  const reasoningLevelRef = useRef(reasoningLevel);
  reasoningLevelRef.current = reasoningLevel;
  const parseSelectedModelRef = useRef<() => AgentModelRef | undefined>(() => undefined);

  const handleSelectModelAndEffort = useCallback(
    (model: AgentModelSummary, effort: AgentReasoningLevel) => {
      const key = buildModelKey(model.provider, model.id);
      const levels = getSelectableReasoningLevels(model);
      const normalizedEffort: AgentReasoningLevel =
        levels.length === 0 ? "off" : levels.includes(effort) ? effort : resolveModelEffort(model);

      setSelectedModelKey(key);
      setReasoningLevel(normalizedEffort);
      setModelEfforts((prev) => ({ ...prev, [key]: normalizedEffort }));

      if (activeProject && activeConversation && activeConversation.status !== "running") {
        void studioApi
          .updateConversation(activeProject.id, activeConversation.id, {
            model: { provider: model.provider, id: model.id },
            reasoningLevel: normalizedEffort,
          })
          .then((res) => setActiveConversation(res.conversation))
          .catch(() => undefined);
      }
    },
    [activeConversation, activeProject, resolveModelEffort],
  );

  const handleChangeAccessMode = useCallback(
    (nextMode: AgentAccessMode) => {
      setAccessMode(nextMode);
      if (activeProject && activeConversation && activeConversation.status !== "running") {
        void studioApi
          .updateConversation(activeProject.id, activeConversation.id, {
            accessMode: nextMode,
          })
          .then((res) => setActiveConversation(res.conversation))
          .catch(() => undefined);
      }
    },
    [activeConversation, activeProject],
  );

  const handleRespondApproval = useCallback(
    async (approvalId: string, decision: AgentApprovalDecision) => {
      if (!activeProject || !activeConversation) return;
      await studioApi.respondApproval(
        activeProject.id,
        activeConversation.id,
        approvalId,
        decision,
      );
      setActiveConversation((prev) =>
        prev
          ? {
              ...prev,
              pendingApprovals: (prev.pendingApprovals ?? []).filter(
                (a) => a.approvalId !== approvalId,
              ),
            }
          : prev,
      );
    },
    [activeConversation, activeProject],
  );

  const parseSelectedModel = (): AgentModelRef | undefined => {
    if (!selectedModelKey.includes("::")) return undefined;
    const [provider, id] = selectedModelKey.split("::");
    return provider && id ? { provider, id } : undefined;
  };
  parseSelectedModelRef.current = parseSelectedModel;

  // 首页创意输入：新建项目并把这句创意作为第一条消息发给 Agent（未配置模型时先打开模型设置）
  const handleSubmitIdea = async (idea: string) => {
    if (creatingProject) return;
    const modelRef = parseSelectedModel();
    if (!modelRef) {
      openSettingsModal("agents");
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
        mode: accessMode,
        model: modelRef,
        reasoningLevel,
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

  /** 将选择框、拖放或粘贴板中的任意文件（含图片）读取为 Base64 附件（单文件 <= 20 MiB，总计 <= 36 MiB，最多 8 个） */
  const addFilesToAttachments = useCallback(
    async (files: readonly File[]) => {
      if (files.length === 0) return;
      const existing = pendingAttachmentsRef.current;
      let remainingSlots = Math.max(0, MAX_PROMPT_ATTACHMENTS - existing.length);
      let accumulatedBytes = existing.reduce(
        (sum, att) => sum + (att.sizeBytes ?? estimateBase64ByteSize(att.base64Data)),
        0,
      );

      const loaded: UserPromptAttachment[] = [];
      const oversizedNames: string[] = [];
      const unreadableNames: string[] = [];
      let hitCountLimit = false;

      for (const file of files) {
        if (remainingSlots <= 0) {
          hitCountLimit = true;
          break;
        }
        if (
          file.size > MAX_PROMPT_ATTACHMENT_BYTES ||
          accumulatedBytes + file.size > MAX_PROMPT_ATTACHMENTS_TOTAL_BYTES
        ) {
          oversizedNames.push(file.name || "file");
          continue;
        }

        // 0 字节空文件直接返回空 Base64，避免浏览器 FileReader.readAsDataURL 返回无逗号 "data:" 导致误跳过
        let base64Data: string | null = "";
        if (file.size > 0) {
          base64Data = await new Promise<string | null>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => {
              if (typeof reader.result !== "string") {
                resolve(null);
                return;
              }
              const commaIdx = reader.result.indexOf(",");
              resolve(commaIdx >= 0 ? reader.result.slice(commaIdx + 1) : null);
            };
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(file);
          });
        }

        if (base64Data === null) {
          unreadableNames.push(file.name || "file");
          continue;
        }

        const classified = classifyPromptAttachment(file.name, file.type);
        loaded.push({
          id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          kind: classified.kind,
          name: classified.name,
          mimeType: classified.mimeType,
          sizeBytes: file.size,
          base64Data,
        });
        accumulatedBytes += file.size;
        remainingSlots -= 1;
      }

      if (loaded.length > 0) {
        setPendingAttachments((prev) => [...prev, ...loaded].slice(0, MAX_PROMPT_ATTACHMENTS));
      }

      const notices: string[] = [];
      if (oversizedNames.length > 0) {
        notices.push(dict.chat.attachmentTooLarge.replace("{names}", oversizedNames.join(", ")));
      }
      if (unreadableNames.length > 0) {
        notices.push(
          dict.chat.attachmentReadFailed.replace("{names}", unreadableNames.join(", ")),
        );
      }
      if (hitCountLimit) {
        notices.push(
          dict.chat.attachmentLimitReached.replace("{max}", String(MAX_PROMPT_ATTACHMENTS)),
        );
      }
      if (notices.length > 0) {
        setChatError(notices.join(" "));
      }
    },
    [
      dict.chat.attachmentLimitReached,
      dict.chat.attachmentReadFailed,
      dict.chat.attachmentTooLarge,
    ],
  );

  const handleCancelTurn = useCallback(async () => {
    if (!activeProject || !activeConversation || cancellingTurn) return;
    setCancellingTurn(true);
    try {
      await studioApi.cancelTurn(activeProject.id, activeConversation.id);
    } catch (err) {
      setCancellingTurn(false);
      setChatError(err instanceof Error ? err.message : dict.chat.sendFailedFallback);
    }
  }, [activeProject, activeConversation, cancellingTurn, dict.chat.sendFailedFallback]);

  const handleCompactConversation = useCallback(async () => {
    if (!activeProject || !activeConversation || compactingThread) return;
    setCompactingThread(true);
    setChatError(null);
    try {
      const res = await studioApi.compactConversation(activeProject.id, activeConversation.id);
      setActiveConversation(res.conversation);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : dict.chat.sendFailedFallback);
    } finally {
      setCompactingThread(false);
    }
  }, [activeConversation, activeProject, compactingThread, dict.chat.sendFailedFallback]);

  const handleRenameConversation = useCallback(
    async (conv: ConversationSummary, nextTitle: string) => {
      if (!activeProject) return;
      try {
        const res = await studioApi.updateConversation(activeProject.id, conv.id, {
          title: nextTitle,
        });
        setConversations((prev) =>
          prev.map((c) => (c.id === conv.id ? { ...c, title: res.conversation.title } : c)),
        );
        if (activeConversation?.id === conv.id) {
          setActiveConversation(res.conversation);
        }
      } catch (err) {
        setChatError(err instanceof Error ? err.message : dict.chat.sendFailedFallback);
      }
    },
    [activeConversation?.id, activeProject, dict.chat.sendFailedFallback],
  );

  const handleDeleteConversation = useCallback(
    async (conv: ConversationSummary) => {
      if (!activeProject) return;
      const msg = dict.chat.deleteThreadConfirm.replace("{title}", conv.title);
      if (!window.confirm(msg)) return;
      try {
        await studioApi.deleteConversation(activeProject.id, conv.id);
        delete draftsByConvRef.current[conv.id];
        const listRes = await studioApi.listConversations(activeProject.id);
        setConversations(listRes.conversations);
        if (activeConversation?.id === conv.id) {
          if (listRes.conversations[0]) {
            const detail = await studioApi.getConversation(
              activeProject.id,
              listRes.conversations[0].id,
            );
            setActiveConversation(detail.conversation);
            syncComposerFromConversation(detail.conversation);
          } else {
            const created = await studioApi.createConversation(activeProject.id, {
              model: parseSelectedModel(),
              reasoningLevel,
              accessMode,
            });
            setConversations([created.conversation]);
            setActiveConversation(created.conversation);
          }
        }
      } catch (err) {
        setChatError(err instanceof Error ? err.message : dict.chat.sendFailedFallback);
      }
    },
    [
      accessMode,
      activeConversation?.id,
      activeProject,
      dict.chat.deleteThreadConfirm,
      dict.chat.sendFailedFallback,
      reasoningLevel,
      syncComposerFromConversation,
    ],
  );

  const handleSendPrompt = async (explicitText?: string) => {
    if (!activeProject || !activeConversation) return;
    const text = (explicitText ?? promptInput).trim();
    const attachmentsToSend = explicitText === undefined ? pendingAttachments : [];
    if (!text && attachmentsToSend.length === 0) return;

    // 解析内置快捷斜杠命令（/compact, /clear, /review, /full, /terminal, /plan <prompt>）
    if (text === "/compact") {
      setPromptInput("");
      draftsByConvRef.current[activeConversation.id] = "";
      await handleCompactConversation();
      return;
    }
    if (text === "/clear") {
      setPromptInput("");
      draftsByConvRef.current[activeConversation.id] = "";
      await handleNewConversation();
      return;
    }
    if (text === "/review") {
      setPromptInput("");
      draftsByConvRef.current[activeConversation.id] = "";
      handleChangeAccessMode("review");
      return;
    }
    if (text === "/full") {
      setPromptInput("");
      draftsByConvRef.current[activeConversation.id] = "";
      handleChangeAccessMode("full-access");
      return;
    }
    if (text === "/terminal") {
      setPromptInput("");
      draftsByConvRef.current[activeConversation.id] = "";
      toggleEmbeddedTerminal();
      return;
    }

    let submitMode: PromptMode = accessMode;
    let promptBody = text;
    if (text.startsWith("/plan ")) {
      submitMode = "plan";
      promptBody = text.slice(6).trim();
      if (!promptBody) return;
    }

    const modelRef = parseSelectedModel();
    if (!modelRef) {
      openSettingsModal("agents");
      return;
    }

    setChatError(null);
    setPromptInput("");
    setPendingAttachments([]);
    draftsByConvRef.current[activeConversation.id] = "";
    stickToBottomRef.current = true;
    try {
      const res = await studioApi.submitTurn(activeProject.id, activeConversation.id, {
        prompt: promptBody,
        ...(attachmentsToSend.length > 0 ? { attachments: attachmentsToSend } : {}),
        mode: submitMode,
        model: modelRef,
        reasoningLevel,
      });
      setActiveConversation(res.conversation);
    } catch (err) {
      // 提交被拦截或失败时恢复用户输入与图片附件并清晰展示原因，绝不静默吞错
      setPromptInput(text);
      setPendingAttachments(attachmentsToSend);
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

  // 持久化图标栏展开状态
  useEffect(() => {
    try {
      window.localStorage.setItem(RAIL_EXPANDED_STORAGE_KEY, railExpanded ? "1" : "0");
    } catch {
      // 忽略受限环境写入异常
    }
  }, [railExpanded]);

  // 读取云端账号展示名与积分余额（首次冷启动主动刷新一次远端余额与有效性，避免余额长期显示 --）
  const didInitialCloudRefreshRef = useRef(false);
  useEffect(() => {
    if (providersOpen) return;
    let cancelled = false;
    const shouldRefreshRemote = !didInitialCloudRefreshRef.current;
    didInitialCloudRefreshRef.current = true;
    studioApi
      .getCloudAccount(shouldRefreshRemote)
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
  }, [providersOpen, runtimeGeneration]);

  // 直接在客户端以三优先级智能打开路由打开某个网页版云项目（纯策划项目直达策划立项零云画布写入副作用；画布项目直达无限画布；或以此画布立项建 Godot 游戏）
  const handleOpenCloudCanvasProject = async (
    cloudProjectId: string,
    mode: "canvas-direct" | "godot-game" = "canvas-direct",
  ) => {
    if (creatingProject) return;
    setCreatingProject(true);
    setHomeError(null);
    try {
      if (mode === "godot-game") {
        const created = await studioApi.createProject({
          engineKind: "godot",
        });
        await studioApi.importCloudCanvasProject(created.project.id, cloudProjectId);
        openCreatedProject(created.project, created.initialConversation);
        setWorkbenchMaximized(false);
        dispatchWorkbenchRequest({ kind: "canvas", boardId: "main" });
        setWorkspaceRevision((r) => r + 1);
      } else {
        const opened = await studioApi.openCloudProjectWorkspace(cloudProjectId, {
          engineKind: "hybrid",
        });
        const routeHint = await studioApi
          .getProjectOpenRouteHint(opened.project.id)
          .catch(() => null);
        openCreatedProject(opened.project, opened.initialConversation);
        if (routeHint?.recommendedView === "planner") {
          setWorkbenchMaximized(!routeHint.hasEngineFiles);
          dispatchWorkbenchRequest({ kind: "planner" });
        } else {
          setWorkbenchMaximized(routeHint ? !routeHint.hasEngineFiles : true);
          dispatchWorkbenchRequest({ kind: "canvas", boardId: "main" });
        }
      }
    } catch (err) {
      setHomeError(err instanceof Error ? err.message : dict.homeView.createFailed);
    } finally {
      setCreatingProject(false);
    }
  };

  // 项目卡片置顶、重命名与删除治理回调
  const handleTogglePinProject = async (proj: ProjectState) => {
    const res = await studioApi.updateProjectMeta(proj.id, {
      pinnedAt: proj.pinnedAt ? null : Date.now(),
    });
    if (activeProject?.id === proj.id) setActiveProject(res.project);
    await refreshProjects();
    if (accountName) void refreshCloudProjects(false);
  };

  const handleTogglePinCloudProject = async (cp: CloudCanvasProjectSummary) => {
    await studioApi.updateUnopenedCloudProject(cp.id, {
      pinnedAt: cp.pinnedAt ? null : Date.now(),
    });
    await refreshCloudProjects(true);
  };

  const handleRenameProject = async (
    proj: ProjectState,
    nextName: string,
    forceTitleOverwrite?: boolean,
  ) => {
    const res = await studioApi.updateProjectMeta(proj.id, {
      name: nextName,
      ...(forceTitleOverwrite ? { forceTitleOverwrite: true } : {}),
    });
    if (activeProject?.id === proj.id) setActiveProject(res.project);
    await refreshProjects();
    if (accountName) void refreshCloudProjects(false);
  };

  const handleRenameCloudProject = async (
    cp: CloudCanvasProjectSummary,
    nextTitle: string,
  ) => {
    await studioApi.updateUnopenedCloudProject(cp.id, { title: nextTitle });
    await refreshCloudProjects(true);
  };

  // 账号按钮：未登录时发起 Meowa 账号登录（优先系统浏览器 PKCE S256）；已登录时打开设置
  const handleAccountClick = () => {
    if (accountName || !canSignInWithMeowaAccount()) {
      openSettingsModal("cloud");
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
        openSettingsModal("cloud");
      })
      .finally(() => setAccountSigningIn(false));
  };

  // 图标栏点击分发：导航页内切换导航页面；项目内在右侧工作台打开对应标签页；技能管家统一收归设置中心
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
      case "skills":
        // 技能管家移出右侧工作台标签栏，统一在设置中心「技能管家」页签管理（首页与项目内均可直接打开）
        openSettingsModal("skills");
        return;
      default:
        break;
    }

    if (showNavPage || !activeProject) {
      switch (item) {
        case "project":
          setNavSection("projects");
          return;
        case "templates":
          setNavSection("templates");
          return;
        case "assetLibrary":
          setNavSection("assetLibrary");
          return;
        case "canvas":
        case "designer": {
          // 需要项目的入口：回到最近打开的项目标签并在右侧打开对应标签；没有已打开项目时弹出新建项目向导
          const recent = activeProject ?? projects.find((p) => openTabIds.includes(p.id)) ?? null;
          if (!recent) {
            setNewProjectDialogOpen(true);
            return;
          }
          void openProjectWorkspace(recent);
          dispatchWorkbenchRequest(
            item === "designer" ? { kind: "planner" } : { kind: "canvas", boardId: "main" },
          );
          return;
        }
        default:
          return;
      }
    }

    switch (item) {
      case "project":
        void studioApi
          .updateProjectMeta(activeProject.id, { preferredView: "workbench" })
          .catch(() => undefined);
        return;
      case "designer":
        dispatchWorkbenchRequest({ kind: "planner" });
        void studioApi
          .updateProjectMeta(activeProject.id, { preferredView: "planner" })
          .catch(() => undefined);
        return;
      case "canvas":
        dispatchWorkbenchRequest({ kind: "canvas", boardId: "main" });
        void studioApi
          .updateProjectMeta(activeProject.id, { preferredView: "canvas" })
          .catch(() => undefined);
        return;
      case "assetLibrary":
      case "templates":
        dispatchWorkbenchRequest({ kind: "page", pageId: item });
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
    assetLibrary: "assetLibrary",
  };

  // 按需渲染右侧工作台内置功能页（模板库 / 资产库）
  const renderWorkbenchPageTab = (pageId: WorkbenchPageId): React.ReactNode => {
    if (pageId === "templates") {
      return (
        <div className="p-6">
          <TemplateGalleryView onCreatedProject={openCreatedProject} />
        </div>
      );
    }
    return (
      <AssetLibraryView
        connected={Boolean(accountName)}
        signingIn={accountSigningIn}
        onRequestSignIn={handleAccountClick}
        activeProject={activeProject}
        workspaceRevision={workspaceRevision}
        onProjectWorkspaceMutated={() => setWorkspaceRevision((r) => r + 1)}
        onRequestTrustProject={() => {
          if (activeProject) void ensureProjectTrusted(activeProject);
        }}
        onInsertChatMention={(token) =>
          setPromptInput((prev) => (prev ? `${prev} ${token} ` : `${token} `))
        }
      />
    );
  };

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
    } else if (e.code === "Backslash" && !e.shiftKey && activeProject && !showNavPage) {
      e.preventDefault();
      toggleWorkbench();
    } else if (e.code === "Backquote" && activeProject && !showNavPage) {
      e.preventDefault();
      toggleEmbeddedTerminal();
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
        <Suspense fallback={null}>
          <WorkbenchPanel
            project={activeProject}
            workspaceRevision={workspaceRevision}
            maximized={true}
            isPopout={true}
            initialTab={popoutParams.current.tab}
            cloudConnected={Boolean(accountName)}
            onOpenSettings={openSettingsModal}
            renderPageTab={renderWorkbenchPageTab}
            onToggleMaximize={() => {}}
            onWorkspaceChanged={() => setWorkspaceRevision((r) => r + 1)}
          />
        </Suspense>
      </div>
    );
  }

  return (
    <Suspense fallback={null}>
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
        onFeedback={() => openExternalLink(resolveCommunitySupportUrl(locale))}
      />

      {/* 发现远端新版本时在顶部展示可关闭的轻量更新横幅 */}
      {updateNotice ? (
        <div
          className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-1.5 text-xs"
          style={{
            backgroundColor: "var(--ui-accent-soft)",
            borderColor: "var(--ui-border)",
            color: "var(--ui-text-primary)",
          }}
        >
          <span>
            {dict.help.updateAvailablePrefix} v{updateNotice.latestVersion}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openExternalLink(updateNotice.downloadUrl)}
              className="rounded px-2.5 py-0.5 font-semibold"
              style={{
                backgroundColor: "var(--ui-accent)",
                color: "var(--ui-accent-fg)",
              }}
            >
              {dict.help.updateDownloadBtn}
            </button>
            <button
              type="button"
              onClick={() => setUpdateNotice(null)}
              className="px-1 opacity-70 hover:opacity-100"
              title={dict.help.close}
            >
              ✕
            </button>
          </div>
        </div>
      ) : null}

      {/* 本地守护进程异常断开时展示一键重启恢复横幅，避免前端静默失效 */}
      {daemonDownError ? (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2 text-xs"
          style={{
            backgroundColor: "var(--ui-bg-elevated)",
            borderColor: "var(--ui-danger)",
            color: "var(--ui-danger)",
          }}
        >
          <span className="truncate">
            {dict.help.daemonDisconnected} ({daemonDownError})
          </span>
          <button
            type="button"
            disabled={restartingDaemon}
            onClick={() => void handleRestartDaemon()}
            className="shrink-0 rounded px-3 py-1 font-semibold disabled:opacity-60"
            style={{
              backgroundColor: "var(--ui-accent)",
              color: "var(--ui-accent-fg)",
            }}
          >
            {restartingDaemon ? dict.help.daemonRestarting : dict.help.daemonRestartBtn}
          </button>
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 overflow-hidden">
      {/* 1. 左侧栏：导航页与项目内共用图标栏；项目内额外显示对话列表（工作台最大化时收起图标栏并隐藏对话列表） */}
      <ProjectRail
        expanded={railExpanded && !(workbenchOpen && workbenchMaximized)}
        onToggleExpanded={() => {
          if (workbenchMaximized) setWorkbenchMaximized(false);
          setRailExpanded((v) => !v);
        }}
        activeItem={showNavPage ? navRailActive[navSection] : "project"}
        projectRunning={!showNavPage && conversations.some((c) => c.status === "running")}
        onSelect={handleRailSelect}
        settingsOpen={providersOpen}
        onOpenSettings={() => openSettingsModal("agents")}
        onCycleTheme={cycleTheme}
        accountName={accountName}
        signingIn={accountSigningIn}
        onAccountClick={handleAccountClick}
      />
      {/* 中栏对话列表（双轨：本地研发对话 + 只读云画布记录）：仅项目内显示，工作台最大化时隐藏 */}
      {!showNavPage && activeProject && !(workbenchOpen && workbenchMaximized) ? (
        <ProjectConversationList
          project={activeProject}
          cloudConnected={Boolean(accountName)}
          workspaceRevision={workspaceRevision}
          conversations={conversations}
          activeConversationId={activeConversation?.id ?? null}
          onSelectConversation={(conv) => {
            void studioApi
              .getConversation(activeProject.id, conv.id)
              .then((res) => {
                setActiveConversation(res.conversation);
                syncComposerFromConversation(res.conversation);
              });
          }}
          onNewConversation={() => void handleNewConversation()}
          onRenameConversation={(conv, title) => void handleRenameConversation(conv, title)}
          onDeleteConversation={(conv) => void handleDeleteConversation(conv)}
          onFocusCanvas={() => dispatchWorkbenchRequest({ kind: "canvas", boardId: "main" })}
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
                cloudProjects={cloudProjects}
                cloudConnected={Boolean(accountName)}
                cloudSigningIn={accountSigningIn}
                cloudLoading={cloudLoading}
                busy={creatingProject}
                error={homeError ?? importError}
                onNewProject={() => setNewProjectDialogOpen(true)}
                onImportProject={() => void handleOpenLocalFolder()}
                onOpenProject={(proj) => void openProjectWorkspace(proj)}
                onOpenCloudProject={(cp) => void handleOpenCloudCanvasProject(cp.id, "canvas-direct")}
                onCreateGameFromCloudProject={(cp) =>
                  void handleOpenCloudCanvasProject(cp.id, "godot-game")
                }
                onTogglePinProject={handleTogglePinProject}
                onTogglePinCloudProject={handleTogglePinCloudProject}
                onRenameProject={handleRenameProject}
                onRenameCloudProject={handleRenameCloudProject}
                onDeleteProject={(proj) => setDeleteTarget({ kind: "local", project: proj })}
                onDeleteCloudProject={(cp) =>
                  setDeleteTarget({ kind: "cloud-only", cloudProject: cp })
                }
                onRequestCloudSignIn={handleAccountClick}
                onRefreshCloudProjects={() => void refreshCloudProjects(true)}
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
            ) : (
              <AssetLibraryView
                connected={Boolean(accountName)}
                signingIn={accountSigningIn}
                onRequestSignIn={handleAccountClick}
                onOpenCloudProject={(cloudId) =>
                  void handleOpenCloudCanvasProject(cloudId, "canvas-direct")
                }
              />
            )}
          </div>
          <HelpButton />
        </main>
      ) : null}
      {activeProject ? (
        /* 项目内三栏主工作台（右侧工作台默认收起，可点击顶部按钮或按 Ctrl+\ 展开，并支持一键铺满至可视区 85%）；
           切到模板库/游戏广场等导航页或收起右侧栏时仅 CSS 隐藏而不卸载，保持运行中的游戏预览与原生嵌入窗口挂载，
           并通过 hostVisible=false 让原生 Godot 子窗口同步隐藏，避免其浮在其它界面之上 */
        <div
          ref={splitContainerRef}
          className={showNavPage ? "hidden" : "relative flex flex-1 overflow-hidden"}
          style={{ cursor: resizingChat ? "col-resize" : undefined }}
        >
          {/* 中区：多模型流式对话栏（右侧收起时占满剩余宽度并居中排版；展开时按 chatWidth 分屏；右侧最大化时收敛至 15% 窄栏保活） */}
          <section
            className={
              workbenchOpen
                ? "flex shrink-0 flex-col overflow-hidden"
                : "flex min-w-0 flex-1 flex-col overflow-hidden"
            }
            style={{
              ...(workbenchOpen
                ? {
                    width: workbenchMaximized ? "15%" : `${chatWidth}px`,
                    minWidth: workbenchMaximized ? "220px" : `${CHAT_MIN_WIDTH}px`,
                    maxWidth: workbenchMaximized
                      ? undefined
                      : `calc(100% - ${WORKBENCH_MIN_WIDTH}px)`,
                  }
                : {}),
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
              {activeConversation?.status === "running" || !workbenchOpen ? (
                <div className="flex items-center gap-2">
                  {activeConversation?.status === "running" ? (
                    <span
                      className="inline-block h-2 w-2 shrink-0 animate-pulse rounded-full"
                      style={{ backgroundColor: "var(--ui-accent)" }}
                      title={dict.chat.runningStatus}
                    />
                  ) : null}

                  {/* 右侧工作台收起时在右上角提供变更快捷图标与展开工作台入口（快捷键 Ctrl+\） */}
                  {!workbenchOpen ? (
                    <>
                      <button
                        type="button"
                        onClick={() => dispatchWorkbenchRequest({ kind: "changes", subTab: "changes" })}
                        title={dict.workbench.openChangesBtn}
                        aria-label={dict.workbench.openChangesBtn}
                        className="inline-grid h-7 w-7 shrink-0 place-items-center rounded-full border transition-colors hover:bg-[var(--ui-bg-hover)]"
                        style={{
                          backgroundColor: "var(--ui-bg-elevated)",
                          borderColor: "var(--ui-border)",
                          color: "var(--ui-text-secondary)",
                        }}
                      >
                        <GitBranch className="h-3.5 w-3.5" strokeWidth={1.7} />
                      </button>
                      <button
                        type="button"
                        onClick={openWorkbench}
                        title={dict.workbench.expandPanel}
                        aria-label={dict.workbench.expandPanel}
                        aria-expanded={false}
                        className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors hover:bg-[var(--ui-bg-hover)]"
                        style={{
                          backgroundColor: "var(--ui-bg-elevated)",
                          borderColor: "var(--ui-border)",
                          color: "var(--ui-text-primary)",
                        }}
                      >
                        <PanelRightOpen className="h-3.5 w-3.5" strokeWidth={1.7} />
                        <span>{dict.workbench.openPanelBtn}</span>
                      </button>
                    </>
                  ) : null}
                </div>
              ) : null}
            </header>

            <div
              ref={timelineScrollRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
              }}
              className="flex-1 overflow-y-auto px-6 py-4"
            >
              {!activeConversation || activeConversation.items.length === 0 ? (
                <div
                  className="mx-auto flex h-full max-w-[820px] items-center justify-center p-6 text-center text-[13px] leading-relaxed"
                  style={{ color: "var(--ui-text-muted)" }}
                >
                  {dict.chat.emptyTimeline}
                </div>
              ) : (
                <div
                  className={
                    workbenchOpen ? "space-y-6" : "mx-auto w-full max-w-[820px] space-y-6"
                  }
                >
                  <ChatTimeline
                    projectId={activeProject?.id}
                    items={activeConversation.items}
                    onRequestUndo={(checkpoint) => void handleRequestUndo(checkpoint)}
                    onOpenFileDiff={(relPath) => {
                      openWorkbench();
                      setFocusDiffFile((prev) => ({ path: relPath, nonce: (prev?.nonce ?? 0) + 1 }));
                    }}
                    onInsertChatPrompt={(text) =>
                      setPromptInput((prev) => (prev.trim() ? `${prev.trimEnd()}\n${text}` : text))
                    }
                  />
                </div>
              )}
            </div>

            {/* 对话输入与模型/思考强度/访问权限控制栏 */}
            <footer className="shrink-0 px-4 pb-4 pt-1">
              <div
                className={
                  workbenchOpen ? "space-y-2" : "mx-auto w-full max-w-[820px] space-y-2"
                }
              >
              {/* 外部导入工程尚未确认信任时展示清晰内联信任横幅（遵循安全红线，禁止打开即静默执行） */}
              {activeProject && !isProjectTrustedToRun(activeProject) ? (
                <div
                  className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[12px]"
                  style={{
                    borderColor: "var(--ui-warning)",
                    backgroundColor: "var(--ui-bg-surface)",
                    color: "var(--ui-text-primary)",
                  }}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <ShieldAlert
                      className="h-4 w-4 shrink-0"
                      style={{ color: "var(--ui-warning)" }}
                    />
                    <span className="leading-snug">{dict.chat.untrustedBanner}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void ensureProjectTrusted(activeProject)}
                    className="shrink-0 rounded-md px-2.5 py-1 text-[11.5px] font-semibold"
                    style={{
                      backgroundColor: "var(--ui-accent)",
                      color: "var(--ui-accent-fg)",
                    }}
                  >
                    {dict.chat.trustProjectBtn}
                  </button>
                </div>
              ) : null}

              {activeConversation?.pendingApprovals &&
              activeConversation.pendingApprovals.length > 0 ? (
                <ApprovalRequestCard
                  approvals={activeConversation.pendingApprovals}
                  onDecide={handleRespondApproval}
                />
              ) : null}

              {activeConversation?.queuedPrompts && activeConversation.queuedPrompts.length > 0 ? (
                <div
                  className="rounded-lg border px-3 py-1.5 text-[12px]"
                  style={{
                    borderColor: "var(--ui-border)",
                    backgroundColor: "var(--ui-bg-surface)",
                    color: "var(--ui-text-secondary)",
                  }}
                >
                  <div className="font-medium" style={{ color: "var(--ui-accent)" }}>
                    {dict.chat.queuedLabel.replace(
                      "{count}",
                      String(activeConversation.queuedPrompts.length),
                    )}
                  </div>
                  <div className="mt-0.5 truncate opacity-80">
                    {activeConversation.queuedPrompts[0]?.text}
                  </div>
                </div>
              ) : null}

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

              {/* @file 与 /斜杠命令 智能补全浮层 */}
              {(() => {
                const slashQuery = detectSlashCommandQuery(promptInput);
                const atMatch = slashQuery === null ? detectAtMentionQuery(promptInput) : null;
                const allSlash = buildSlashCommands(dict);
                const slashMatches: readonly SlashCommandOption[] =
                  slashQuery !== null
                    ? allSlash.filter((o) => o.command.slice(1).startsWith(slashQuery))
                    : [];
                const fileMatches = atMatch
                  ? filterWorkspaceFiles(workspaceFlatFiles, atMatch.query)
                  : [];
                const showSlash = slashQuery !== null && slashMatches.length > 0;
                const showFiles = atMatch !== null;
                if (!showSlash && !showFiles) return null;

                const applyFile = (relPath: string) => {
                  if (!atMatch) return;
                  const next = `${promptInput.slice(0, atMatch.startIndex)}@${relPath} `;
                  setPromptInput(next);
                  if (activeConversation?.id) draftsByConvRef.current[activeConversation.id] = next;
                  setAutocompleteIndex(0);
                };
                const applySlash = (cmd: SlashCommandOption["command"]) => {
                  setAutocompleteIndex(0);
                  if (cmd === "/plan") {
                    const next = "/plan ";
                    setPromptInput(next);
                    if (activeConversation?.id) draftsByConvRef.current[activeConversation.id] = next;
                  } else {
                    void handleSendPrompt(cmd);
                  }
                };
                return (
                  <ComposerAutocompletePopover
                    kind={showSlash ? "slash" : "file"}
                    fileMatches={fileMatches}
                    slashMatches={slashMatches}
                    activeIndex={autocompleteIndex}
                    onSelectFile={applyFile}
                    onSelectSlash={applySlash}
                  />
                );
              })()}

              {/* 输入大卡：支持添加/粘贴/拖放任意文件与图片附件、@file 引用、斜杠命令、运行中排队/纠偏与 Esc 停止 */}
              <div
                onDragOver={(e) => {
                  if (e.dataTransfer?.types?.includes("Files")) {
                    e.preventDefault();
                  }
                }}
                onDrop={(e) => {
                  if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
                    e.preventDefault();
                    void addFilesToAttachments(Array.from(e.dataTransfer.files));
                  }
                }}
                className="ui-composer rounded-[20px] border p-3"
                style={{
                  backgroundColor: "var(--ui-bg-surface)",
                  borderColor: "var(--ui-border-strong)",
                  boxShadow: "var(--ui-shadow-sm)",
                }}
              >
              {pendingAttachments.length > 0 ? (
                <div className="mb-2 flex flex-wrap gap-2 px-1">
                  {pendingAttachments.map((att) =>
                    att.kind === "image" ? (
                      <div
                        key={att.id}
                        title={att.name}
                        className="relative overflow-hidden rounded-lg border"
                        style={{ borderColor: "var(--ui-border)" }}
                      >
                        <img
                          src={`data:${att.mimeType};base64,${att.base64Data}`}
                          alt={att.name}
                          className="h-14 w-14 object-cover"
                        />
                        <button
                          type="button"
                          title={dict.chat.removeAttachment}
                          aria-label={dict.chat.removeAttachment}
                          onClick={() =>
                            setPendingAttachments((prev) =>
                              prev.filter((item) => item.id !== att.id),
                            )
                          }
                          className="absolute right-0.5 top-0.5 inline-grid h-4 w-4 place-items-center rounded-full bg-black/70 text-white"
                        >
                          <X className="h-2.5 w-2.5" strokeWidth={2} />
                        </button>
                      </div>
                    ) : (
                      <div
                        key={att.id}
                        title={att.name}
                        className="relative flex h-14 max-w-[210px] items-center gap-2 rounded-lg border pl-2.5 pr-6"
                        style={{
                          backgroundColor: "var(--ui-bg-elevated)",
                          borderColor: "var(--ui-border)",
                          color: "var(--ui-text-primary)",
                        }}
                      >
                        <FileText
                          className="h-4 w-4 shrink-0"
                          strokeWidth={1.6}
                          style={{ color: "var(--ui-text-secondary)" }}
                        />
                        <div className="min-w-0">
                          <div className="truncate text-[12px] font-medium leading-tight">
                            {att.name}
                          </div>
                          {att.sizeBytes !== undefined ? (
                            <div
                              className="mt-0.5 text-[10.5px] leading-tight tabular-nums"
                              style={{ color: "var(--ui-text-muted)" }}
                            >
                              {formatAttachmentSize(att.sizeBytes)}
                            </div>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          title={dict.chat.removeAttachment}
                          aria-label={dict.chat.removeAttachment}
                          onClick={() =>
                            setPendingAttachments((prev) =>
                              prev.filter((item) => item.id !== att.id),
                            )
                          }
                          className="absolute right-1 top-1 inline-grid h-4 w-4 place-items-center rounded-full hover:bg-black/20"
                          style={{ color: "var(--ui-text-muted)" }}
                        >
                          <X className="h-2.5 w-2.5" strokeWidth={2} />
                        </button>
                      </div>
                    ),
                  )}
                </div>
              ) : null}

              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  const files = e.target.files ? Array.from(e.target.files) : [];
                  e.target.value = "";
                  void addFilesToAttachments(files);
                }}
              />

              <textarea
                rows={3}
                value={promptInput}
                onChange={(e) => {
                  setPromptInput(e.target.value);
                  setAutocompleteIndex(0);
                  if (activeConversation?.id) {
                    draftsByConvRef.current[activeConversation.id] = e.target.value;
                  }
                }}
                onPaste={(e) => {
                  const items = Array.from(e.clipboardData?.items ?? []);
                  const pastedFiles = items
                    .filter((item) => item.kind === "file")
                    .map((item) => item.getAsFile())
                    .filter((f): f is File => f !== null);
                  if (pastedFiles.length > 0) {
                    e.preventDefault();
                    void addFilesToAttachments(pastedFiles);
                  }
                }}
                onKeyDown={(e) => {
                  // 优先处理 @file 与 /斜杠命令 浮层的键盘上下选择与确认
                  const slashQuery = detectSlashCommandQuery(promptInput);
                  const atMatch = slashQuery === null ? detectAtMentionQuery(promptInput) : null;
                  const slashMatches =
                    slashQuery !== null
                      ? buildSlashCommands(dict).filter((o) =>
                          o.command.slice(1).startsWith(slashQuery),
                        )
                      : [];
                  const fileMatches = atMatch
                    ? filterWorkspaceFiles(workspaceFlatFiles, atMatch.query)
                    : [];
                  const activeCount =
                    slashQuery !== null ? slashMatches.length : atMatch ? fileMatches.length : 0;

                  if (activeCount > 0 && !e.nativeEvent.isComposing) {
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setAutocompleteIndex((i) => (i + 1) % activeCount);
                      return;
                    }
                    if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setAutocompleteIndex((i) => (i - 1 + activeCount) % activeCount);
                      return;
                    }
                    if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
                      e.preventDefault();
                      const idx = Math.min(autocompleteIndex, activeCount - 1);
                      if (slashQuery !== null && slashMatches[idx]) {
                        const chosen = slashMatches[idx]!.command;
                        setAutocompleteIndex(0);
                        if (chosen === "/plan") {
                          setPromptInput("/plan ");
                        } else {
                          void handleSendPrompt(chosen);
                        }
                        return;
                      }
                      if (atMatch && fileMatches[idx]) {
                        const next = `${promptInput.slice(0, atMatch.startIndex)}@${fileMatches[idx]} `;
                        setPromptInput(next);
                        if (activeConversation?.id) {
                          draftsByConvRef.current[activeConversation.id] = next;
                        }
                        setAutocompleteIndex(0);
                        return;
                      }
                    }
                    if (e.key === "Escape") {
                      e.preventDefault();
                      setPromptInput((prev) => `${prev} `);
                      return;
                    }
                  }

                  if (e.key === "Escape" && activeConversation?.status === "running") {
                    e.preventDefault();
                    void handleCancelTurn();
                    return;
                  }
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void handleSendPrompt();
                  }
                }}
                placeholder={
                  activeConversation?.status === "running"
                    ? dict.chat.queuePlaceholder
                    : dict.chat.inputPlaceholder
                }
                className="ui-composer-input w-full resize-none bg-transparent px-1 text-[14px] leading-[1.6] outline-none"
                style={{ color: "var(--ui-text-primary)" }}
              />

              <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title={dict.chat.attachFile}
                    aria-label={dict.chat.attachFile}
                    className="inline-grid h-7 w-7 place-items-center rounded-full hover:opacity-80"
                    style={{
                      backgroundColor: "var(--ui-bg-elevated)",
                      color: "var(--ui-text-secondary)",
                    }}
                  >
                    <Plus className="h-4 w-4" strokeWidth={1.8} />
                  </button>

                  <ModelEffortSelector
                    models={models}
                    selectedModelKey={selectedModelKey}
                    reasoningLevel={reasoningLevel}
                    resolveModelEffort={resolveModelEffort}
                    disabled={activeConversation?.status === "running"}
                    onSelect={handleSelectModelAndEffort}
                    onRefreshModels={() => refreshCatalog(true)}
                    onOpenSettings={() => openSettingsModal("agents")}
                  />

                  <AccessModeSelector
                    value={accessMode}
                    disabled={activeConversation?.status === "running"}
                    onChange={handleChangeAccessMode}
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  {activeConversation?.status === "running" &&
                  (promptInput.trim() || pendingAttachments.length > 0) ? (
                    <button
                      type="button"
                      onClick={() => void handleSendPrompt()}
                      title={dict.chat.send}
                      className="inline-grid h-8 w-8 place-items-center rounded-full"
                      style={{
                        backgroundColor: "var(--ui-bg-elevated)",
                        color: "var(--ui-text-primary)",
                      }}
                    >
                      <ArrowUp className="h-4 w-4" strokeWidth={2} />
                    </button>
                  ) : null}

                  {activeConversation?.status === "running" ? (
                    <button
                      type="button"
                      disabled={cancellingTurn}
                      onClick={() => void handleCancelTurn()}
                      title={cancellingTurn ? dict.chat.cancellingLabel : dict.chat.cancel}
                      className="inline-grid h-8 w-8 place-items-center rounded-full disabled:opacity-60"
                      style={{ backgroundColor: "var(--ui-send)", color: "var(--ui-send-fg)" }}
                    >
                      {cancellingTurn ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                      ) : (
                        <Square className="h-3 w-3" fill="currentColor" strokeWidth={1.5} />
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!promptInput.trim() && pendingAttachments.length === 0}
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
              </div>
              </div>
            </footer>
          </section>

          {/* 对话栏 / 工作台分隔条：仅右侧工作台展开时渲染；1px 细线，悬停或拖拽时加粗为品牌紫；双击恢复默认宽度 */}
          {workbenchOpen ? (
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
          ) : null}

          {/* 右区：多 Tab 游戏创作工作台（默认收起，首次展开后挂载并保活；点击最大化扩展至 85%）；
              拖拽期间屏蔽指针，防止 iframe / 嵌入预览吞掉 pointermove 事件；
              独立局部 Suspense 防止首次懒加载工作台时触发顶层回退白屏 */}
          {workbenchEverOpened ? (
            <div
              className={
                workbenchOpen
                  ? "min-w-0 flex-1 overflow-hidden"
                  : previewFloating
                    ? "absolute h-0 w-0 overflow-hidden"
                    : "hidden"
              }
              style={{ pointerEvents: resizingChat ? "none" : undefined }}
            >
              <Suspense
                fallback={
                  <div
                    className="grid h-full w-full place-items-center"
                    style={{
                      backgroundColor: "var(--ui-bg-surface)",
                      color: "var(--ui-text-muted)",
                    }}
                  >
                    <Loader2 className="h-5 w-5 animate-spin" />
                  </div>
                }
              >
                <WorkbenchPanel
                  project={activeProject}
                  activeConversationId={activeConversation?.id ?? ""}
                  workspaceRevision={workspaceRevision}
                  hostVisible={!showNavPage && (workbenchOpen || previewFloating)}
                  maximized={workbenchMaximized}
                  onToggleMaximize={() => setWorkbenchMaximized((v) => !v)}
                  onCollapse={closeWorkbench}
                  onRequestOpen={openWorkbench}
                  onPreviewFloatingChange={setPreviewFloating}
                  onRequestTrustProject={() => {
                    if (activeProject) void ensureProjectTrusted(activeProject);
                  }}
                  cloudConnected={Boolean(accountName)}
                  linkedCloudSummary={
                    (() => {
                      const cid = resolveProjectCloudId(activeProject);
                      return cid ? (cloudProjects.find((c) => c.id === cid) ?? null) : null;
                    })()
                  }
                  onProjectUpdated={(updated) => {
                    setActiveProject(updated);
                    void refreshProjects();
                    if (accountName) void refreshCloudProjects(true);
                  }}
                  onRequestCloudSignIn={handleAccountClick}
                  onOpenSettings={openSettingsModal}
                  onStartedGameDev={({ project: updatedProj }) => {
                    setActiveProject(updatedProj);
                    setWorkbenchMaximized(false);
                    setWorkspaceRevision((r) => r + 1);
                    void refreshProjects();
                  }}
                  onWorkspaceChanged={() => {
                    setWorkspaceRevision((r) => r + 1);
                    if (activeConversation) {
                      void studioApi
                        .getConversation(activeProject.id, activeConversation.id)
                        .then((res) => setActiveConversation(res.conversation));
                    }
                  }}
                  renderPageTab={renderWorkbenchPageTab}
                  openRequest={workbenchOpenRequest}
                  focusDiffFile={focusDiffFile}
                  terminalOpen={terminalOpen}
                  onToggleTerminal={toggleEmbeddedTerminal}
                  onInsertChatMention={(token) => {
                    setPromptInput((prev) =>
                      prev.trim().length > 0 ? `${prev.trimEnd()} ${token} ` : `${token} `,
                    );
                  }}
                />
              </Suspense>
            </div>
          ) : null}
        </div>
      ) : null}

      </div>

      {/* 新建项目向导弹窗 */}
      <NewProjectDialog
        open={newProjectDialogOpen}
        busy={creatingProject}
        onClose={() => setNewProjectDialogOpen(false)}
        onCreateBlankGodot={() => void handleCreateBlankProject("godot")}
        onCreateBlankWeb={() => void handleCreateBlankProject("web")}
        onChooseTemplate={() => {
          setNewProjectDialogOpen(false);
          if (showNavPage || !activeProject) {
            setNavSection("templates");
          } else {
            dispatchWorkbenchRequest({ kind: "page", pageId: "templates" });
          }
        }}
        onConnectLocal={() => {
          setNewProjectDialogOpen(false);
          void handleOpenLocalFolder();
        }}
        onStartPlanning={() => void handleStartPlanning()}
      />

      {/* 模型服务商、技能管家与按需引擎模块配置弹窗（仅打开时加载） */}
      {providersOpen ? (
        <ProviderSettingsModal
          open={providersOpen}
          providers={providers}
          initialTab={settingsInitialTab}
          activeProject={activeProject}
          workspaceRevision={workspaceRevision}
          onWorkspaceChanged={() => setWorkspaceRevision((r) => r + 1)}
          onClose={() => setProvidersOpen(false)}
          onUpdated={(nextProviders) => {
            setProviders(nextProviders);
            void refreshCatalog();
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

      {/* 分级安全项目删除弹窗（受管回收站 / 外部目录保护 / 可选删云项目与 projects:delete 升级授权） */}
      <ProjectDeleteModal
        target={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onDeleted={({ target: deletedTarget, localRemovedFromList, cloudDeleted }) => {
          setDeleteTarget(null);
          if (deletedTarget.kind === "local") {
            if (localRemovedFromList) {
              handleCloseTab(deletedTarget.project.id);
            } else {
              // 仅删除云端并保留本地工程：刷新当前 activeProject
              void studioApi.listProjects().then((res) => {
                const latest = res.projects.find((p) => p.id === deletedTarget.project.id);
                if (latest && activeProject?.id === latest.id) {
                  setActiveProject(latest);
                }
              });
              setWorkspaceRevision((r) => r + 1);
            }
          }
          void refreshProjects();
          if (cloudDeleted || accountName) {
            void refreshCloudProjects(true);
          }
        }}
      />
    </div>
    </Suspense>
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


/** 项目外导航页分区（Beta 版仅保留已完整落地的入口） */
type StudioNavSection = "home" | "projects" | "templates" | "assetLibrary";

/** 项目内图标栏展开状态持久化键（默认收起） */
const RAIL_EXPANDED_STORAGE_KEY = "meowa.studio.projectRailExpanded";

function readInitialRailExpanded(): boolean {
  try {
    return window.localStorage.getItem(RAIL_EXPANDED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** 权限访问模式持久化键（默认请求审查） */
const ACCESS_MODE_STORAGE_KEY = "meowa.studio.accessMode";

function readInitialAccessMode(): AgentAccessMode {
  try {
    const saved = window.localStorage.getItem(ACCESS_MODE_STORAGE_KEY);
    if (isAgentAccessMode(saved)) return saved;
  } catch {
    // 忽略受限环境读取异常
  }
  return "review";
}

/** 按模型记忆思考强度的持久化键 */
const MODEL_EFFORTS_STORAGE_KEY = "meowa.studio.modelEfforts";

function readInitialModelEfforts(): Readonly<Record<string, AgentReasoningLevel>> {
  try {
    const raw = window.localStorage.getItem(MODEL_EFFORTS_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const cleaned: Record<string, AgentReasoningLevel> = {};
      for (const [key, val] of Object.entries(parsed)) {
        if (isAgentReasoningLevel(val)) {
          cleaned[key] = val;
        }
      }
      return cleaned;
    }
  } catch {
    // 忽略受限环境读取异常或损坏数据
  }
  return {};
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
