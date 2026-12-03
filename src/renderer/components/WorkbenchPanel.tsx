// 右侧游戏创作多 Tab 工作台面板（挂载同源 InfiniteCanvas、双引擎实时预览与安全文件树审阅）
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Code2,
  FileText,
  Folder,
  Gamepad2,
  LayoutGrid,
  Maximize2,
  Minimize2,
  RefreshCw,
} from "lucide-react";
import { CanvasWorkbench, type CanvasRuntimeAdapter } from "@meowa/canvas-workbench";
import type { ProjectState, WorkspaceFileNode } from "../../shared/contracts.js";
import { buildCloudMediaProxyUrl, studioApi } from "../api.js";
import { useStudioPreferences } from "../i18n.js";
import { LivePreviewPanel } from "./LivePreviewPanel.js";

export type WorkbenchTabId = "canvas" | "preview" | "code";

interface WorkbenchPanelProps {
  readonly project: ProjectState;
  readonly workspaceRevision: number;
  readonly maximized: boolean;
  readonly onToggleMaximize: () => void;
  readonly onInsertChatMention?: (mentionToken: string) => void;
}

export function WorkbenchPanel(props: WorkbenchPanelProps): React.ReactElement {
  const {
    project,
    workspaceRevision,
    maximized,
    onToggleMaximize,
    onInsertChatMention,
  } = props;
  const { dict, locale } = useStudioPreferences();

  const [activeTab, setActiveTab] = useState<WorkbenchTabId>("canvas");
  const [tree, setTree] = useState<readonly WorkspaceFileNode[]>([]);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<string>("");
  const [fileTruncated, setFileTruncated] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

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
      className="flex h-full flex-col border-l"
      style={{
        backgroundColor: "var(--ui-bg-surface)",
        borderColor: "var(--ui-border)",
      }}
    >
      {/* 右侧工作台顶栏：多 Tab 切换 + [⛶ 一键铺满 85%] 控制按钮 */}
      <header
        className="flex h-11 items-center justify-between border-b px-3"
        style={{ borderColor: "var(--ui-border)" }}
      >
        <div className="flex items-center gap-1">
          <TabButton
            active={activeTab === "canvas"}
            onClick={() => setActiveTab("canvas")}
            icon={<LayoutGrid className="h-3.5 w-3.5" />}
            label={dict.workbench.tabCanvas}
          />
          <TabButton
            active={activeTab === "preview"}
            onClick={() => setActiveTab("preview")}
            icon={<Gamepad2 className="h-3.5 w-3.5" />}
            label={dict.workbench.tabPreview}
          />
          <TabButton
            active={activeTab === "code"}
            onClick={() => setActiveTab("code")}
            icon={<Code2 className="h-3.5 w-3.5" />}
            label={dict.workbench.tabCode}
          />
        </div>

        <div className="flex items-center gap-1.5">
          {activeTab === "code" ? (
            <button
              type="button"
              onClick={() => void loadFiles()}
              className="rounded p-1.5 text-xs transition-colors hover:opacity-80"
              style={{ color: "var(--ui-text-secondary)" }}
              title={dict.workbench.refreshFiles}
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={onToggleMaximize}
            className="inline-flex items-center gap-1 rounded border px-2 py-1 text-xs font-medium transition-colors"
            style={{
              borderColor: "var(--ui-border-strong)",
              backgroundColor: maximized ? "var(--ui-accent)" : "var(--ui-bg-elevated)",
              color: maximized ? "var(--ui-accent-fg)" : "var(--ui-text-primary)",
            }}
            title={maximized ? dict.workbench.restoreWidth : dict.workbench.maximize}
          >
            {maximized ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </header>

      {/* 工作台主体内容区（保持 LivePreviewPanel 常驻挂载，切换页签时不中断运行中的游戏预览进程） */}
      <div className="relative flex-1 overflow-hidden">
        <div className={activeTab === "preview" ? "h-full w-full" : "hidden"}>
          <LivePreviewPanel
            project={project}
            visible={activeTab === "preview"}
            workspaceRevision={workspaceRevision}
          />
        </div>

        {activeTab === "code" ? (
          <div className="flex h-full">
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
        ) : activeTab === "canvas" ? (
          <CanvasWorkbench
            adapter={canvasAdapter}
            locale={locale}
            workspaceRevision={workspaceRevision}
          />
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
}): React.ReactElement {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className="inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium transition-colors"
      style={{
        backgroundColor: props.active ? "var(--ui-bg-elevated)" : "transparent",
        color: props.active ? "var(--ui-text-primary)" : "var(--ui-text-muted)",
      }}
    >
      {props.icon}
      <span>{props.label}</span>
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
