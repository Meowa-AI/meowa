// 右侧游戏创作多 Tab 工作台面板（挂载同源 InfiniteCanvas、双引擎实时预览与安全文件树审阅）
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Code2,
  ExternalLink,
  FileText,
  Folder,
  Gamepad2,
  GitBranch,
  History,
  LayoutGrid,
  Maximize2,
  Minimize2,
  RefreshCw,
  RotateCcw,
  Workflow,
  X,
} from "lucide-react";
import { CanvasWorkbench, type CanvasRuntimeAdapter } from "@meowa/canvas-workbench";
import type { ProjectState, WorkspaceFileNode } from "../../shared/contracts.js";
import type { CommitSourceKind, GameContextGraphView } from "../../shared/harness-contracts.js";
import { buildCloudMediaProxyUrl, studioApi } from "../api.js";
import { useStudioPreferences } from "../i18n.js";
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
  readonly onInsertChatMention?: (mentionToken: string) => void;
  /** 额外打开的页面 Tab（追加在内置 Tab 之后） */
  readonly pageTabs?: readonly WorkbenchPageTab[];
  /** 外部切换 Tab 请求（图标栏点击画布 / Skill / 页面 Tab 时下发） */
  readonly focusRequest?: WorkbenchFocusRequest | null;
  /** 关闭页面 Tab */
  readonly onClosePageTab?: (id: string) => void;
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
    onInsertChatMention,
    pageTabs = [],
    focusRequest = null,
    onClosePageTab,
  } = props;
  const { dict, locale } = useStudioPreferences();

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
  const [codeSubTab, setCodeSubTab] = useState<"source" | "graph" | "revisions">("source");
  const [tree, setTree] = useState<readonly WorkspaceFileNode[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<string>("");
  const [fileTruncated, setFileTruncated] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  // 语义血缘图谱与单调修订序列状态
  const [graphQuery, setGraphQuery] = useState("");
  const [graphData, setGraphData] = useState<GameContextGraphView | null>(null);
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

  const loadGraphAndRevisions = useCallback(async () => {
    try {
      const [gRes, rRes] = await Promise.all([
        studioApi.getContextGraph(project.id, graphQuery),
        studioApi.getHarnessRevisions(project.id),
      ]);
      setGraphData(gRes);
      setRevisions([...rRes.revisions].sort((a, b) => b.commit_seq - a.commit_seq));
    } catch {
      // 忽略瞬时刷新异常
    }
  }, [graphQuery, project.id]);

  useEffect(() => {
    if (activeTab === "code" && codeSubTab !== "source") {
      void loadGraphAndRevisions();
    }
  }, [activeTab, codeSubTab, loadGraphAndRevisions, workspaceRevision]);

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
      listCloudProjects: async () => (await studioApi.listCloudProjects()).projects,
      importCloudProject: async (cloudProjectId) =>
        (await studioApi.importCloudCanvasProject(project.id, cloudProjectId)).board,
      resolveCloudMediaUrl: (cloudAssetId) => buildCloudMediaProxyUrl(cloudAssetId),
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
      onJumpToSceneEntry: (engine, targetPath) => {
        setActiveTab("preview");
        if (engine === "godot") {
          void studioApi.startGodotPreview(project.id, { scenePath: targetPath }).catch(() => undefined);
        } else {
          void studioApi.startWebPreview(project.id, {}).catch(() => undefined);
        }
      },
    }),
    [onInsertChatMention, project.id],
  );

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

        <div className="flex items-center gap-1.5">
          {activeTab === "code" ? (
            <button
              type="button"
              onClick={() => {
                void loadFiles();
                void loadGraphAndRevisions();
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
            {/* 文件源码 / 语义血缘图谱 / 单调修订序列 二级切换栏 */}
            <div
              className="flex items-center gap-1.5 border-b px-3 py-1.5"
              style={{
                backgroundColor: "var(--ui-bg-muted)",
                borderColor: "var(--ui-border)",
              }}
            >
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
                <Code2 className="h-3 w-3" />
                <span>{dict.workbench.subTabSource}</span>
              </button>
              <button
                type="button"
                onClick={() => setCodeSubTab("graph")}
                className="inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium"
                style={{
                  backgroundColor: codeSubTab === "graph" ? "var(--ui-accent)" : "transparent",
                  color:
                    codeSubTab === "graph" ? "var(--ui-accent-fg)" : "var(--ui-text-secondary)",
                }}
              >
                <GitBranch className="h-3 w-3" />
                <span>{dict.workbench.subTabGraph}</span>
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

            {codeSubTab === "source" ? (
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
                        <span>{selectedPath}</span>
                        {fileTruncated ? (
                          <span style={{ color: "var(--ui-warning)" }}>
                            {dict.workbench.truncatedNotice}
                          </span>
                        ) : null}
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
            ) : codeSubTab === "graph" ? (
              <div className="flex-1 space-y-3 overflow-y-auto p-4">
                <input
                  type="text"
                  value={graphQuery}
                  onChange={(e) => setGraphQuery(e.target.value)}
                  placeholder={dict.workbench.graphSearchPlaceholder}
                  className="w-full rounded border px-3 py-1.5 outline-none"
                  style={{
                    backgroundColor: "var(--ui-bg-elevated)",
                    borderColor: "var(--ui-border-strong)",
                    color: "var(--ui-text-primary)",
                  }}
                />

                {graphData ? (
                  <>
                    <div className="flex items-center gap-4 font-mono text-[11px]" style={{ color: "var(--ui-text-secondary)" }}>
                      <span>
                        {dict.workbench.graphNodesCount}{" "}
                        {(graphData.nodes ?? graphData.matchedNodes ?? []).length}
                      </span>
                      <span>
                        {dict.workbench.graphEdgesCount}{" "}
                        {(
                          graphData.edges ?? [
                            ...(graphData.upstreamEdges ?? []),
                            ...(graphData.downstreamEdges ?? []),
                          ]
                        ).length}
                      </span>
                    </div>

                    {/* 断链诊断提示 */}
                    <div
                      className="rounded border p-3"
                      style={{
                        backgroundColor: "var(--ui-bg-muted)",
                        borderColor: "var(--ui-border)",
                      }}
                    >
                      <div className="mb-1.5 font-semibold">{dict.workbench.graphDiagnosticsTitle}</div>
                      {graphData.diagnostics.length === 0 ? (
                        <div style={{ color: "var(--ui-success)" }}>
                          {dict.workbench.graphNoDiagnostics}
                        </div>
                      ) : (
                        <div className="space-y-1 font-mono text-[11px]">
                          {graphData.diagnostics.map((d, idx) => (
                            <div
                              key={`${d.sourcePath}-${d.targetPath}-${idx}`}
                              className="flex items-start gap-1.5"
                              style={{ color: "var(--ui-danger)" }}
                            >
                              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>{d.message}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* 节点点击直达源码 */}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {(graphData.nodes ?? graphData.matchedNodes ?? []).map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            setCodeSubTab("source");
                            void handleSelectFile(n.relativePath);
                          }}
                          className="flex flex-col items-start rounded border p-2.5 text-left transition-colors hover:opacity-85"
                          style={{
                            backgroundColor: "var(--ui-bg-surface)",
                            borderColor: "var(--ui-border)",
                          }}
                        >
                          <div className="flex w-full items-center justify-between">
                            <span className="font-semibold">{n.title}</span>
                            <span
                              className="rounded px-1.5 py-0.5 font-mono text-[10px]"
                              style={{
                                backgroundColor: "var(--ui-bg-elevated)",
                                color: "var(--ui-text-secondary)",
                              }}
                            >
                              {n.kind}
                            </span>
                          </div>
                          <span
                            className="mt-1 w-full truncate font-mono text-[11px]"
                            style={{ color: "var(--ui-text-muted)" }}
                          >
                            {n.relativePath}
                          </span>
                        </button>
                      ))}
                    </div>
                  </>
                ) : null}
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
                                  void loadGraphAndRevisions();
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
          <CanvasWorkbench
            adapter={canvasAdapter}
            locale={locale}
            workspaceRevision={workspaceRevision}
          />
        ) : activePageTab ? (
          <div className="h-full w-full overflow-y-auto">{activePageTab.content}</div>
        ) : null}
      </div>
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
  readonly selectedPath: string | null;
  readonly onSelect: (relPath: string) => void;
}): React.ReactElement {
  const { node, selectedPath, onSelect } = props;
  const [expanded, setExpanded] = useState(true);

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
