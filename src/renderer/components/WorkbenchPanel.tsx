// 右侧游戏创作多 Tab 工作台面板（支持 [⛶ 一键铺满 85% / 还原] 切换与实时安全文件树审阅）
import React, { useCallback, useEffect, useState } from "react";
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
import type { ProjectState, WorkspaceFileNode } from "../../shared/contracts.js";
import { studioApi } from "../api.js";
import { useStudioPreferences } from "../i18n.js";

export type WorkbenchTabId = "canvas" | "preview" | "code";

interface WorkbenchPanelProps {
  readonly project: ProjectState;
  readonly workspaceRevision: number;
  readonly maximized: boolean;
  readonly onToggleMaximize: () => void;
}

export function WorkbenchPanel(props: WorkbenchPanelProps): React.ReactElement {
  const { project, workspaceRevision, maximized, onToggleMaximize } = props;
  const { dict } = useStudioPreferences();

  const [activeTab, setActiveTab] = useState<WorkbenchTabId>("code");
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

      {/* 工作台主体内容区 */}
      <div className="flex-1 overflow-hidden">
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
          <div className="flex h-full flex-col items-center justify-center p-8 text-center">
            <LayoutGrid className="h-8 w-8" style={{ color: "var(--ui-text-muted)" }} />
            <h3 className="mt-3 text-sm font-semibold">{dict.workbench.canvasReadyTitle}</h3>
            <p
              className="mt-1.5 max-w-md text-xs leading-relaxed"
              style={{ color: "var(--ui-text-secondary)" }}
            >
              {dict.workbench.canvasReadyDesc}
            </p>
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center p-8 text-center">
            <Gamepad2 className="h-8 w-8" style={{ color: "var(--ui-text-muted)" }} />
            <h3 className="mt-3 text-sm font-semibold">{dict.workbench.previewReadyTitle}</h3>
            <p
              className="mt-1.5 max-w-md text-xs leading-relaxed"
              style={{ color: "var(--ui-text-secondary)" }}
            >
              {dict.workbench.previewReadyDesc}
            </p>
          </div>
        )}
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
