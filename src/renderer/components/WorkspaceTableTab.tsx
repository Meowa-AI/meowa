// 右侧工作台一等公民结构化数值策划表标签页（权威源 data/*.table.json + 单向 CSV 导出 + TSV 粘贴导入）
import React, { useCallback, useEffect, useId, useState } from "react";
import { AtSign, Plus, RefreshCw, Save, Table2, Trash2 } from "lucide-react";
import type {
  GameDataTableColumn,
  GameDataTableDocument,
  GameDataTableRow,
} from "../../shared/canvas-contract.js";
import type { ProjectState } from "../../shared/contracts.js";
import { studioApi } from "../api.js";
import { useStudioPreferences } from "../i18n.js";

export interface WorkspaceTableTabProps {
  readonly project: ProjectState;
  readonly relativePath: string;
  readonly active: boolean;
  readonly workspaceRevision: number;
  readonly onSaved?: () => void;
  readonly onInsertChatMention?: (mentionToken: string) => void;
}

/** 将 TSV / CSV 剪贴板文本解析为结构化数值表列与行 */
function parseDelimitedClipboard(raw: string): GameDataTableDocument | null {
  const lines = raw
    .replace(/\r\n/gu, "\n")
    .split("\n")
    .filter((l) => l.trim().length > 0);
  if (lines.length === 0) return null;
  const delimiter = lines[0]!.includes("\t") ? "\t" : ",";
  const headers = lines[0]!.split(delimiter).map((c) => c.trim());
  const rowsRaw = lines.slice(1).map((l) => l.split(delimiter).map((c) => c.trim()));
  const columns: GameDataTableColumn[] = headers.map((name, idx) => {
    const samples = rowsRaw.map((r) => r[idx] ?? "").filter(Boolean);
    const isBool = samples.length > 0 && samples.every((v) => v === "true" || v === "false");
    const isNum = samples.length > 0 && samples.every((v) => !Number.isNaN(Number(v)));
    return {
      id: `col_${idx}_${name.toLowerCase().replace(/[^a-z0-9]+/gu, "_") || idx}`,
      name: name || `col_${idx + 1}`,
      valueType: isBool ? "boolean" : isNum ? "number" : "text",
    };
  });
  const rows: GameDataTableRow[] = rowsRaw.map((r, rIdx) => {
    const cells: Record<string, string | number | boolean | null> = {};
    columns.forEach((col, cIdx) => {
      const val = r[cIdx] ?? "";
      if (!val) cells[col.id] = null;
      else if (col.valueType === "number") cells[col.id] = Number(val);
      else if (col.valueType === "boolean") cells[col.id] = val === "true";
      else cells[col.id] = val;
    });
    return { id: `row_${rIdx + 1}`, cells };
  });
  return {
    format: "meowa-game-table",
    schemaVersion: 1,
    revision: 1,
    title: "Imported Table",
    columns,
    rows,
  };
}

export function WorkspaceTableTab(props: WorkspaceTableTabProps): React.ReactElement {
  const { project, relativePath, active, workspaceRevision, onSaved, onInsertChatMention } = props;
  const { dict, locale } = useStudioPreferences();
  const w = dict.workbench;
  const draftId = useId();
  const isZh = locale === "zh-CN";

  const [tableDoc, setTableDoc] = useState<GameDataTableDocument | null>(null);
  const [derivedCsvPath, setDerivedCsvPath] = useState("");
  const [sha256, setSha256] = useState<string | undefined>(undefined);
  const [pasteBuffer, setPasteBuffer] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [externalChanged, setExternalChanged] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadFromDisk = useCallback(async () => {
    setErrorMsg(null);
    try {
      const res = await studioApi.readCanvasTable(project.id, relativePath);
      setTableDoc(res.table);
      setSha256(res.sha256 || undefined);
      setDirty(false);
      setExternalChanged(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }, [project.id, relativePath]);

  useEffect(() => {
    void loadFromDisk();
    return () => {
      void studioApi.setCanvasDraftState(project.id, { draftId, active: false }).catch(() => undefined);
    };
  }, [draftId, loadFromDisk, project.id]);

  useEffect(() => {
    void studioApi
      .setCanvasDraftState(project.id, {
        draftId,
        active: dirty,
        kind: "canvas-draft",
        targetPath: relativePath,
        description: `Unsaved game data table draft: ${relativePath}`,
      })
      .catch(() => undefined);
  }, [dirty, draftId, project.id, relativePath]);

  useEffect(() => {
    if (workspaceRevision === 0) return;
    let cancelled = false;
    void studioApi
      .readCanvasTable(project.id, relativePath)
      .then((res) => {
        if (cancelled) return;
        const diskSha = res.sha256 || undefined;
        if (diskSha === sha256) return;
        if (!dirty) {
          setTableDoc(res.table);
          setSha256(diskSha);
          setExternalChanged(false);
        } else {
          setExternalChanged(true);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [dirty, project.id, relativePath, sha256, workspaceRevision]);

  const handleSave = useCallback(async () => {
    if (!tableDoc || saving) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await studioApi.writeCanvasTable(project.id, {
        relativePath,
        table: tableDoc,
        derivedCsvPath: derivedCsvPath.trim() || undefined,
        expectedSha256: sha256,
      });
      setSha256(res.sha256);
      setDirty(false);
      setExternalChanged(false);
      onSaved?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }, [derivedCsvPath, onSaved, project.id, relativePath, saving, sha256, tableDoc]);

  useEffect(() => {
    if (!active) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, handleSave]);

  const updateCell = (rowId: string, col: GameDataTableColumn, rawVal: string) => {
    if (!tableDoc) return;
    let parsed: string | number | boolean | null = rawVal;
    if (col.valueType === "number") {
      parsed = rawVal.trim() === "" ? null : Number(rawVal);
    } else if (col.valueType === "boolean") {
      parsed = rawVal === "true";
    }
    setTableDoc({
      ...tableDoc,
      rows: tableDoc.rows.map((r) =>
        r.id === rowId ? { ...r, cells: { ...r.cells, [col.id]: parsed } } : r,
      ),
    });
    setDirty(true);
  };

  const addRow = () => {
    if (!tableDoc) return;
    const cells: Record<string, string | number | boolean | null> = {};
    for (const col of tableDoc.columns) {
      cells[col.id] = col.valueType === "number" ? 0 : col.valueType === "boolean" ? false : "";
    }
    setTableDoc({
      ...tableDoc,
      rows: [...tableDoc.rows, { id: `row_${Date.now().toString(36)}`, cells }],
    });
    setDirty(true);
  };

  const addColumn = () => {
    if (!tableDoc) return;
    const idx = tableDoc.columns.length + 1;
    const newCol: GameDataTableColumn = {
      id: `col_${Date.now().toString(36)}`,
      name: `field_${idx}`,
      valueType: "number",
    };
    setTableDoc({
      ...tableDoc,
      columns: [...tableDoc.columns, newCol],
    });
    setDirty(true);
  };

  return (
    <div className="flex h-full flex-col overflow-hidden text-xs">
      <header
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2"
        style={{ backgroundColor: "var(--ui-bg-muted)", borderColor: "var(--ui-border)" }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <Table2 className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--ui-accent)" }} />
          <span
            className="truncate rounded px-2 py-0.5 font-mono text-[11px]"
            style={{
              backgroundColor: "var(--ui-bg-elevated)",
              color: "var(--ui-text-secondary)",
            }}
          >
            {relativePath}
          </span>
          <span
            className="shrink-0 rounded px-1.5 py-0.5 text-[10.5px] font-medium"
            style={{
              backgroundColor: "var(--ui-bg-surface)",
              color: dirty ? "var(--ui-warning)" : "var(--ui-success)",
            }}
          >
            {dirty ? w.docUnsavedBadge : w.docSyncedBadge}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={addRow}
            className="inline-flex h-7 items-center gap-1 rounded-md border px-2 hover:bg-[var(--ui-bg-hover)]"
            style={{ borderColor: "var(--ui-border-strong)" }}
          >
            <Plus className="h-3 w-3" />
            <span>{isZh ? "新增行" : "Add Row"}</span>
          </button>
          <button
            type="button"
            onClick={addColumn}
            className="inline-flex h-7 items-center gap-1 rounded-md border px-2 hover:bg-[var(--ui-bg-hover)]"
            style={{ borderColor: "var(--ui-border-strong)" }}
          >
            <Plus className="h-3 w-3" />
            <span>{isZh ? "新增列" : "Add Col"}</span>
          </button>

          {onInsertChatMention ? (
            <button
              type="button"
              onClick={() => onInsertChatMention(`@${relativePath}`)}
              title={w.insertMentionBtn}
              className="inline-grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)]"
              style={{ color: "var(--ui-text-secondary)" }}
            >
              <AtSign className="h-3.5 w-3.5" />
            </button>
          ) : null}

          <button
            type="button"
            disabled={saving || !dirty || !tableDoc}
            onClick={() => void handleSave()}
            className="inline-flex h-7 items-center gap-1 rounded-md px-2.5 font-medium disabled:opacity-45"
            style={{
              backgroundColor: "var(--ui-accent)",
              color: "var(--ui-accent-fg)",
            }}
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? w.docSavingBtn : w.docSaveBtn}</span>
          </button>
        </div>
      </header>

      {externalChanged ? (
        <div
          className="flex items-center justify-between gap-2 border-b px-3.5 py-1.5"
          style={{
            borderColor: "var(--ui-warning)",
            color: "var(--ui-warning)",
            backgroundColor: "var(--ui-bg-elevated)",
          }}
        >
          <span>{w.docExternalUpdatedNotice}</span>
          <button
            type="button"
            onClick={() => void loadFromDisk()}
            className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium"
            style={{ borderColor: "var(--ui-border-strong)", color: "var(--ui-text-primary)" }}
          >
            <RefreshCw className="h-3 w-3" />
            <span>{w.docReloadLatestBtn}</span>
          </button>
        </div>
      ) : null}

      {errorMsg ? (
        <div
          className="border-b px-3.5 py-1.5"
          style={{ borderColor: "var(--ui-danger)", color: "var(--ui-danger)" }}
        >
          {errorMsg}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-auto p-4">
        {tableDoc ? (
          <table className="w-full border-collapse text-xs" style={{ borderColor: "var(--ui-border)" }}>
            <thead>
              <tr style={{ backgroundColor: "var(--ui-bg-elevated)" }}>
                {tableDoc.columns.map((col) => (
                  <th
                    key={col.id}
                    className="border p-2 text-left"
                    style={{ borderColor: "var(--ui-border)" }}
                  >
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={col.name}
                        onChange={(e) => {
                          setTableDoc({
                            ...tableDoc,
                            columns: tableDoc.columns.map((c) =>
                              c.id === col.id ? { ...c, name: e.target.value } : c,
                            ),
                          });
                          setDirty(true);
                        }}
                        className="w-24 rounded border px-1.5 py-0.5 font-semibold outline-none"
                        style={{
                          backgroundColor: "var(--ui-bg-surface)",
                          borderColor: "var(--ui-border)",
                        }}
                      />
                      <select
                        value={col.valueType}
                        onChange={(e) => {
                          const valueType = e.target.value as "text" | "number" | "boolean";
                          setTableDoc({
                            ...tableDoc,
                            columns: tableDoc.columns.map((c) =>
                              c.id === col.id ? { ...c, valueType } : c,
                            ),
                          });
                          setDirty(true);
                        }}
                        className="rounded border px-1 py-0.5 text-[10px]"
                        style={{
                          backgroundColor: "var(--ui-bg-surface)",
                          borderColor: "var(--ui-border)",
                        }}
                      >
                        <option value="text">text</option>
                        <option value="number">num</option>
                        <option value="boolean">bool</option>
                      </select>
                    </div>
                  </th>
                ))}
                <th className="w-10 border p-2" style={{ borderColor: "var(--ui-border)" }} />
              </tr>
            </thead>
            <tbody>
              {tableDoc.rows.map((row) => (
                <tr key={row.id}>
                  {tableDoc.columns.map((col) => {
                    const val = row.cells[col.id];
                    return (
                      <td key={col.id} className="border p-1" style={{ borderColor: "var(--ui-border)" }}>
                        {col.valueType === "boolean" ? (
                          <select
                            value={val === true ? "true" : "false"}
                            onChange={(e) => updateCell(row.id, col, e.target.value)}
                            className="w-full rounded px-2 py-1 outline-none"
                            style={{ backgroundColor: "var(--ui-bg-surface)" }}
                          >
                            <option value="false">false</option>
                            <option value="true">true</option>
                          </select>
                        ) : (
                          <input
                            type={col.valueType === "number" ? "number" : "text"}
                            value={val === null || val === undefined ? "" : String(val)}
                            onChange={(e) => updateCell(row.id, col, e.target.value)}
                            className="w-full rounded px-2 py-1 font-mono outline-none"
                            style={{ backgroundColor: "var(--ui-bg-surface)" }}
                          />
                        )}
                      </td>
                    );
                  })}
                  <td className="border p-1 text-center" style={{ borderColor: "var(--ui-border)" }}>
                    <button
                      type="button"
                      onClick={() => {
                        setTableDoc({
                          ...tableDoc,
                          rows: tableDoc.rows.filter((r) => r.id !== row.id),
                        });
                        setDirty(true);
                      }}
                      className="rounded p-1 hover:opacity-80"
                      style={{ color: "var(--ui-danger)" }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div>

      {/* 底部派生 CSV 与剪贴板批量导入条 */}
      <footer
        className="flex flex-wrap items-center gap-2 border-t px-3.5 py-2"
        style={{ borderColor: "var(--ui-border)", backgroundColor: "var(--ui-bg-muted)" }}
      >
        <input
          type="text"
          value={derivedCsvPath}
          onChange={(e) => {
            setDerivedCsvPath(e.target.value);
            setDirty(true);
          }}
          placeholder={isZh ? "可选派生 CSV（如 data/balance.csv）" : "Optional CSV (data/balance.csv)"}
          className="w-48 rounded border px-2 py-1 font-mono text-[11px] outline-none"
          style={{
            backgroundColor: "var(--ui-bg-surface)",
            borderColor: "var(--ui-border)",
          }}
        />
        <input
          type="text"
          value={pasteBuffer}
          onChange={(e) => setPasteBuffer(e.target.value)}
          placeholder={isZh ? "粘贴 Excel / TSV / CSV 批量导入..." : "Paste TSV / CSV rows to import..."}
          className="min-w-[160px] flex-1 rounded border px-2 py-1 font-mono text-[11px] outline-none"
          style={{
            backgroundColor: "var(--ui-bg-surface)",
            borderColor: "var(--ui-border)",
          }}
        />
        <button
          type="button"
          disabled={!pasteBuffer.trim()}
          onClick={() => {
            const imported = parseDelimitedClipboard(pasteBuffer);
            if (imported && tableDoc) {
              setTableDoc({
                ...imported,
                title: tableDoc.title,
                revision: tableDoc.revision,
              });
              setPasteBuffer("");
              setDirty(true);
            }
          }}
          className="rounded border px-2.5 py-1 text-[11px] font-medium disabled:opacity-45"
          style={{ borderColor: "var(--ui-border-strong)" }}
        >
          {isZh ? "导入粘贴数据" : "Import Pasted"}
        </button>
      </footer>
    </div>
  );
}
