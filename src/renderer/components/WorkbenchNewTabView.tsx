// 右侧工作台「新标签页」启动面板（对标 Codex 客户端新标签页：搜索文件/输入 URL + 四大核心创作卡片 + 项目画布/策划文档推荐列表）
import React, { useMemo, useState } from "react";
import {
  BookOpen,
  ClipboardList,
  Code2,
  FilePlus2,
  FileText,
  Gamepad2,
  GitBranch,
  Globe,
  Images,
  LayoutDashboard,
  LayoutGrid,
  Link2,
  Plus,
  Search,
  Table2,
} from "lucide-react";
import type { CanonicalCanvasBoard } from "@meowa/canvas-workbench";
import type { ProjectPreviewAnalysis } from "../../shared/preview-analysis.js";
import { useStudioPreferences } from "../i18n.js";
import {
  basenameOfPath,
  normalizePreviewUrl,
  type PreviewModePreference,
  type WorkbenchPageId,
} from "./workbench-tabs.js";

export interface WorkbenchNewTabViewProps {
  readonly boards: readonly CanonicalCanvasBoard[];
  readonly flatFiles: readonly string[];
  readonly previewAnalysis: ProjectPreviewAnalysis | null;
  /** 主画布是否已在标签栏打开（打开时快捷卡片转为「新建画布」以便开启多个画布标签） */
  readonly hasMainBoardOpen: boolean;
  readonly creatingItem?: boolean;
  readonly notice?: string | null;
  readonly onOpenCanvasBoard: (boardId: string, title: string) => void;
  readonly onCreateNewCanvasBoard: () => void;
  readonly onOpenPreview: (options?: {
    readonly modePreference?: PreviewModePreference;
    readonly customUrl?: string;
  }) => void;
  readonly onOpenPlanner: () => void;
  readonly onCreateNewDocument: () => void;
  readonly onOpenDocument: (relativePath: string) => void;
  readonly onOpenTable: (relativePath: string) => void;
  readonly onOpenFile: (relativePath: string) => void;
  readonly onOpenChanges: () => void;
  readonly onOpenSkills?: () => void;
  readonly onOpenPage: (pageId: WorkbenchPageId) => void;
}

type SearchMatchItem =
  | { readonly kind: "url"; readonly url: string }
  | { readonly kind: "board"; readonly boardId: string; readonly title: string; readonly count: number }
  | { readonly kind: "document"; readonly path: string; readonly title: string }
  | { readonly kind: "table"; readonly path: string; readonly title: string }
  | { readonly kind: "file"; readonly path: string; readonly title: string };

/** 判断工作区路径是否为可编辑的 Markdown 策划文档 */
export function isMarkdownDocPath(relPath: string): boolean {
  return /\.(?:md|markdown)$/iu.test(relPath);
}

/** 判断工作区路径是否为结构化数值表 */
export function isGameDataTablePath(relPath: string): boolean {
  return /\.table\.json$/iu.test(relPath);
}

/** 为项目推荐列表排序文档：design/kickoff/* > design/* > 顶层 *.md > 其余 */
function docPriority(relPath: string): number {
  const lower = relPath.toLowerCase();
  if (lower.startsWith("design/kickoff/")) return 0;
  if (lower.startsWith("design/")) return 1;
  if (!lower.includes("/")) return 2;
  return 3;
}

export function WorkbenchNewTabView(props: WorkbenchNewTabViewProps): React.ReactElement {
  const {
    boards,
    flatFiles,
    previewAnalysis,
    hasMainBoardOpen,
    creatingItem = false,
    notice = null,
    onOpenCanvasBoard,
    onCreateNewCanvasBoard,
    onOpenPreview,
    onOpenPlanner,
    onCreateNewDocument,
    onOpenDocument,
    onOpenTable,
    onOpenFile,
    onOpenChanges,
    onOpenSkills,
    onOpenPage,
  } = props;
  const { dict } = useStudioPreferences();
  const w = dict.workbench;

  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);

  const normalizedUrlQuery = useMemo(() => normalizePreviewUrl(query), [query]);

  // 汇总项目内的 Markdown 策划文档与数值表，供「项目内容」与搜索复用
  const recommendedDocsAndTables = useMemo(() => {
    const docs = flatFiles
      .filter((p) => isMarkdownDocPath(p))
      .sort((a, b) => {
        const diff = docPriority(a) - docPriority(b);
        return diff !== 0 ? diff : a.localeCompare(b);
      })
      .slice(0, 12)
      .map((path) => ({
        kind: "document" as const,
        path,
        title: basenameOfPath(path),
      }));

    const tables = flatFiles
      .filter((p) => isGameDataTablePath(p))
      .sort((a, b) => a.localeCompare(b))
      .slice(0, 6)
      .map((path) => ({
        kind: "table" as const,
        path,
        title: basenameOfPath(path),
      }));

    return [...docs, ...tables];
  }, [flatFiles]);

  // 实时搜索匹配（支持输入 URL 直接进入游戏预览，或检索画布板 / 策划文档 / 数值表 / 代码文件）
  const searchResults = useMemo<readonly SearchMatchItem[]>(() => {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const items: SearchMatchItem[] = [];
    if (normalizedUrlQuery) {
      items.push({ kind: "url", url: normalizedUrlQuery });
    }
    const lower = trimmed.toLowerCase();
    for (const b of boards) {
      if (b.title.toLowerCase().includes(lower) || b.id.toLowerCase().includes(lower)) {
        items.push({
          kind: "board",
          boardId: b.id,
          title: b.title,
          count: b.elements.length,
        });
      }
    }
    let fileMatches = 0;
    for (const relPath of flatFiles) {
      if (!relPath.toLowerCase().includes(lower)) continue;
      if (isMarkdownDocPath(relPath)) {
        items.push({ kind: "document", path: relPath, title: basenameOfPath(relPath) });
      } else if (isGameDataTablePath(relPath)) {
        items.push({ kind: "table", path: relPath, title: basenameOfPath(relPath) });
      } else {
        items.push({ kind: "file", path: relPath, title: basenameOfPath(relPath) });
      }
      fileMatches += 1;
      if (fileMatches >= 18) break;
    }
    return items;
  }, [boards, flatFiles, normalizedUrlQuery, query]);

  const executeSearchItem = (item: SearchMatchItem) => {
    switch (item.kind) {
      case "url":
        onOpenPreview({ modePreference: "url", customUrl: item.url });
        return;
      case "board":
        onOpenCanvasBoard(item.boardId, item.title);
        return;
      case "document":
        onOpenDocument(item.path);
        return;
      case "table":
        onOpenTable(item.path);
        return;
      case "file":
        onOpenFile(item.path);
        return;
    }
  };

  // 动态构建「游戏预览」快捷卡的图标与自动分析说明
  const previewCardMeta = useMemo(() => {
    if (!previewAnalysis || previewAnalysis.recommendedType === "none") {
      return {
        icon: <Globe className="h-4 w-4" strokeWidth={1.6} />,
        desc: w.newTabCardPreviewManualDesc,
      };
    }
    if (previewAnalysis.recommendedType === "godot") {
      return {
        icon: <Gamepad2 className="h-4 w-4" strokeWidth={1.6} />,
        desc: `${w.newTabCardPreviewAutoPrefix}${dict.preview.typeGodot}`,
      };
    }
    const webLabel = previewAnalysis.web.frameworkLabel
      ? `Web · ${previewAnalysis.web.frameworkLabel}`
      : dict.preview.typeWeb;
    return {
      icon: <Globe className="h-4 w-4" strokeWidth={1.6} />,
      desc: `${w.newTabCardPreviewAutoPrefix}${webLabel}`,
    };
  }, [dict.preview.typeGodot, dict.preview.typeWeb, previewAnalysis, w]);

  const mainBoard = boards.find((b) => b.id === "main") ?? boards[0] ?? null;

  return (
    <div className="flex h-full w-full flex-col overflow-y-auto px-6 py-8">
      <div className="mx-auto flex w-full max-w-[580px] flex-1 flex-col justify-center gap-7">
        {/* 顶部搜索文件 / 输入 URL 框（对齐 Codex 客户端新标签页交互） */}
        <div className="space-y-2">
          <div
            className="flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 transition-colors focus-within:border-[var(--ui-accent)]"
            style={{
              backgroundColor: "var(--ui-bg-elevated)",
              borderColor: "var(--ui-border-strong)",
            }}
          >
            <Search className="h-4 w-4 shrink-0" style={{ color: "var(--ui-text-muted)" }} />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setSelectedIdx(0);
              }}
              onKeyDown={(e) => {
                if (searchResults.length === 0) return;
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setSelectedIdx((i) => (i + 1) % searchResults.length);
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setSelectedIdx((i) => (i - 1 + searchResults.length) % searchResults.length);
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  const picked = searchResults[Math.min(selectedIdx, searchResults.length - 1)];
                  if (picked) executeSearchItem(picked);
                }
              }}
              placeholder={w.newTabSearchPlaceholder}
              className="min-w-0 flex-1 bg-transparent text-[13px] outline-none"
              style={{ color: "var(--ui-text-primary)" }}
            />
          </div>

          {notice ? (
            <div
              className="rounded-lg border px-3 py-2 text-xs"
              style={{
                borderColor: "var(--ui-warning)",
                color: "var(--ui-warning)",
                backgroundColor: "var(--ui-bg-elevated)",
              }}
            >
              {notice}
            </div>
          ) : null}
        </div>

        {/* 有搜索关键词时直接呈现匹配结果列表 */}
        {query.trim().length > 0 ? (
          <div
            className="overflow-hidden rounded-xl border"
            style={{
              backgroundColor: "var(--ui-bg-surface)",
              borderColor: "var(--ui-border)",
            }}
          >
            {searchResults.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs" style={{ color: "var(--ui-text-muted)" }}>
                {w.newTabNoSearchMatches}
              </div>
            ) : (
              <div className="divide-y" style={{ borderColor: "var(--ui-border)" }}>
                {searchResults.map((item, idx) => {
                  const active = idx === Math.min(selectedIdx, searchResults.length - 1);
                  return (
                    <button
                      key={
                        item.kind === "url"
                          ? `url:${item.url}`
                          : item.kind === "board"
                            ? `board:${item.boardId}`
                            : `${item.kind}:${item.path}`
                      }
                      type="button"
                      onMouseEnter={() => setSelectedIdx(idx)}
                      onClick={() => executeSearchItem(item)}
                      className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left text-xs transition-colors"
                      style={{
                        backgroundColor: active ? "var(--ui-bg-hover)" : "transparent",
                      }}
                    >
                      <span style={{ color: "var(--ui-accent)" }}>
                        {item.kind === "url" ? (
                          <Link2 className="h-4 w-4" />
                        ) : item.kind === "board" ? (
                          <LayoutGrid className="h-4 w-4" />
                        ) : item.kind === "document" ? (
                          <FileText className="h-4 w-4" />
                        ) : item.kind === "table" ? (
                          <Table2 className="h-4 w-4" />
                        ) : (
                          <Code2 className="h-4 w-4" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span
                          className="block truncate font-medium"
                          style={{ color: "var(--ui-text-primary)" }}
                        >
                          {item.kind === "url"
                            ? `${w.newTabOpenUrlPrefix} ${item.url}`
                            : item.title}
                        </span>
                        <span
                          className="block truncate font-mono text-[11px]"
                          style={{ color: "var(--ui-text-muted)" }}
                        >
                          {item.kind === "url"
                            ? dict.preview.typeUrl
                            : item.kind === "board"
                              ? `${w.newTabBoardsLabel} · ${item.boardId}`
                              : item.path}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <>
            {/* 打开：4 张核心创作入口卡片 */}
            <section className="space-y-2.5">
              <div
                className="text-[12px] font-medium"
                style={{ color: "var(--ui-text-muted)" }}
              >
                {w.newTabSectionOpen}
              </div>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <QuickOpenCard
                  disabled={creatingItem}
                  icon={<LayoutGrid className="h-4 w-4" strokeWidth={1.6} />}
                  title={hasMainBoardOpen ? w.newTabCardCanvasNew : w.newTabCardCanvas}
                  subtitle={hasMainBoardOpen ? w.newTabCardCanvasNewDesc : w.newTabCardCanvasDesc}
                  onClick={() => {
                    if (hasMainBoardOpen || !mainBoard) {
                      onCreateNewCanvasBoard();
                    } else {
                      onOpenCanvasBoard(mainBoard.id, mainBoard.title);
                    }
                  }}
                />
                <QuickOpenCard
                  icon={previewCardMeta.icon}
                  title={w.newTabCardPreview}
                  subtitle={previewCardMeta.desc}
                  onClick={() => onOpenPreview({ modePreference: "auto" })}
                />
                <QuickOpenCard
                  icon={<ClipboardList className="h-4 w-4" strokeWidth={1.6} />}
                  title={w.newTabCardPlanner}
                  subtitle={w.newTabCardPlannerDesc}
                  onClick={onOpenPlanner}
                />
                <QuickOpenCard
                  disabled={creatingItem}
                  icon={<FilePlus2 className="h-4 w-4" strokeWidth={1.6} />}
                  title={w.newTabCardDoc}
                  subtitle={w.newTabCardDocDesc}
                  onClick={onCreateNewDocument}
                />
              </div>
            </section>

            {/* 项目内容（推荐列表）：画布板 + 策划文档 + 数值表 */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium" style={{ color: "var(--ui-text-muted)" }}>
                  {w.newTabSectionRecommended}
                </span>
                <button
                  type="button"
                  disabled={creatingItem}
                  onClick={onCreateNewCanvasBoard}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] hover:bg-[var(--ui-bg-hover)] disabled:opacity-40"
                  style={{ color: "var(--ui-text-secondary)" }}
                >
                  <Plus className="h-3 w-3" />
                  <span>{w.newTabNewBoardBtn}</span>
                </button>
              </div>

              <div className="space-y-1">
                {boards.map((board) => (
                  <button
                    key={board.id}
                    type="button"
                    onClick={() => onOpenCanvasBoard(board.id, board.title)}
                    className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--ui-bg-hover)]"
                  >
                    <LayoutGrid
                      className="h-4 w-4 shrink-0"
                      strokeWidth={1.6}
                      style={{ color: "var(--ui-accent)" }}
                    />
                    <span className="min-w-0 flex-1">
                      <span
                        className="block truncate text-[13px] font-medium"
                        style={{ color: "var(--ui-text-primary)" }}
                      >
                        {board.title}
                      </span>
                      <span className="block text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                        {w.newTabBoardsLabel} · {board.elements.length}
                      </span>
                    </span>
                  </button>
                ))}

                {recommendedDocsAndTables.map((entry) => (
                  <button
                    key={`${entry.kind}:${entry.path}`}
                    type="button"
                    onClick={() => {
                      if (entry.kind === "document") onOpenDocument(entry.path);
                      else onOpenTable(entry.path);
                    }}
                    className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--ui-bg-hover)]"
                  >
                    {entry.kind === "document" ? (
                      <FileText
                        className="h-4 w-4 shrink-0"
                        strokeWidth={1.6}
                        style={{ color: "var(--ui-text-secondary)" }}
                      />
                    ) : (
                      <Table2
                        className="h-4 w-4 shrink-0"
                        strokeWidth={1.6}
                        style={{ color: "var(--ui-text-secondary)" }}
                      />
                    )}
                    <span className="min-w-0 flex-1">
                      <span
                        className="block truncate text-[13px] font-medium"
                        style={{ color: "var(--ui-text-primary)" }}
                      >
                        {entry.title}
                      </span>
                      <span
                        className="block truncate font-mono text-[11px]"
                        style={{ color: "var(--ui-text-muted)" }}
                      >
                        {entry.kind === "document" ? w.newTabDocLabel : w.newTabTableLabel} ·{" "}
                        {entry.path}
                      </span>
                    </span>
                  </button>
                ))}

                {boards.length === 0 && recommendedDocsAndTables.length === 0 ? (
                  <p className="px-2 py-3 text-xs" style={{ color: "var(--ui-text-muted)" }}>
                    {w.newTabEmptyRecommended}
                  </p>
                ) : null}
              </div>
            </section>

            {/* 低频工程工具轻量入口（变更与文件 / 技能管家 / 模板 / 资产库） */}
            <section
              className="flex flex-wrap items-center gap-1.5 border-t pt-4"
              style={{ borderColor: "var(--ui-border)" }}
            >
              <span className="mr-1 text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                {w.newTabSectionMore}
              </span>
              <SecondaryToolPill
                icon={<GitBranch className="h-3 w-3" />}
                label={w.newTabOpenChanges}
                onClick={onOpenChanges}
              />
              {onOpenSkills ? (
                <SecondaryToolPill
                  icon={<BookOpen className="h-3 w-3" />}
                  label={w.newTabOpenSkills}
                  onClick={onOpenSkills}
                />
              ) : null}
              <SecondaryToolPill
                icon={<LayoutDashboard className="h-3 w-3" />}
                label={w.newTabOpenTemplates}
                onClick={() => onOpenPage("templates")}
              />
              <SecondaryToolPill
                icon={<Images className="h-3 w-3" />}
                label={w.newTabOpenAssets}
                onClick={() => onOpenPage("assetLibrary")}
              />
            </section>
          </>
        )}
      </div>
    </div>
  );
}

/** 快捷打开大卡片（视觉参考 Codex 客户端四列圆角卡片） */
function QuickOpenCard(props: {
  readonly icon: React.ReactNode;
  readonly title: string;
  readonly subtitle: string;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      disabled={props.disabled}
      onClick={props.onClick}
      className="flex flex-col items-start gap-2 rounded-xl border p-3.5 text-left transition-colors hover:bg-[var(--ui-bg-hover)] disabled:opacity-50"
      style={{
        backgroundColor: "var(--ui-bg-elevated)",
        borderColor: "var(--ui-border)",
      }}
    >
      <span
        className="inline-grid h-7 w-7 place-items-center rounded-lg"
        style={{
          backgroundColor: "var(--ui-bg-surface)",
          color: "var(--ui-text-primary)",
        }}
      >
        {props.icon}
      </span>
      <span className="min-w-0 w-full">
        <span
          className="block truncate text-[12.5px] font-medium"
          style={{ color: "var(--ui-text-primary)" }}
        >
          {props.title}
        </span>
        <span
          className="mt-0.5 line-clamp-2 block text-[11px] leading-snug"
          style={{ color: "var(--ui-text-muted)" }}
        >
          {props.subtitle}
        </span>
      </span>
    </button>
  );
}

/** 低频工具轻量胶囊按钮 */
function SecondaryToolPill(props: {
  readonly icon: React.ReactNode;
  readonly label: string;
  readonly onClick: () => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] transition-colors hover:bg-[var(--ui-bg-hover)]"
      style={{
        borderColor: "var(--ui-border)",
        color: "var(--ui-text-secondary)",
      }}
    >
      {props.icon}
      <span>{props.label}</span>
    </button>
  );
}
