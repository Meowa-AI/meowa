// 结构化数值策划表双向编辑器（权威源 data/*.table.json + 单向派生 CSV + TSV 剪贴板导入）
import React, { useCallback, useEffect, useId, useState } from "react";
import { Plus, Save, Table2, Trash2, X } from "lucide-react";
import { useCanvasWorkbench } from "../context/CanvasWorkbenchContext.js";
import type {
  CanvasTableNode,
  GameDataTableColumn,
  GameDataTableDocument,
  GameDataTableRow,
} from "../types.js";

export interface DataTableEditorModalProps {
  readonly boardId: string;
  readonly node: CanvasTableNode;
  readonly onSaved: () => void;
  readonly onClose: () => void;
}

function parseClipboardMatrix(raw: string): GameDataTableDocument | null {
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

export function DataTableEditorModal(props: DataTableEditorModalProps): React.ReactElement {
  const { boardId, node, onSaved, onClose } = props;
  const { adapter, copy } = useCanvasWorkbench();
  const draftId = useId();
  const relativePath = node.workspaceBinding.relativePath;

  const [tableDoc, setTableDoc] = useState<GameDataTableDocument | null>(null);
  const [derivedCsvPath, setDerivedCsvPath] = useState(node.table.derivedCsvPath ?? "");
  const [sha256, setSha256] = useState<string | undefined>(undefined);
  const [pasteBuffer, setPasteBuffer] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void adapter
      .readBoundTable(relativePath)
      .then((res) => {
        if (cancelled) return;
        setTableDoc(res.table);
        setSha256(res.sha256 || undefined);
        setDirty(false);
      })
      .catch((err) => {
        if (!cancelled) setErrorMsg(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
      void adapter.setDraftStatus(draftId, false);
    };
  }, [adapter, draftId, relativePath]);

  useEffect(() => {
    void adapter.setDraftStatus(draftId, dirty, {
      kind: "canvas-draft",
      targetPath: relativePath,
      description: `Unsaved Data Table draft: ${relativePath}`,
    });
  }, [adapter, dirty, draftId, relativePath]);

  const handleSave = useCallback(async () => {
    if (!tableDoc) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await adapter.writeBoundTable({
        relativePath,
        table: tableDoc,
        derivedCsvPath: derivedCsvPath.trim() || undefined,
        expectedSha256: sha256,
        boardId,
      });
      setSha256(res.sha256);
      setDirty(false);
      onSaved();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }, [adapter, boardId, derivedCsvPath, onSaved, relativePath, sha256, tableDoc]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave]);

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
    <div
      role="dialog"
      aria-modal="true"
      aria-label={copy.tableModalTitle}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(31,28,24,0.32)] backdrop-blur-[2px] p-6"
    >
      <div
        className="flex h-[84vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border shadow-2xl"
        style={{
          backgroundColor: "var(--ui-bg-surface)",
          borderColor: "var(--ui-border-strong)",
          color: "var(--ui-text-primary)",
        }}
      >
        <header
          className="flex items-center justify-between border-b px-4 py-3"
          style={{ borderColor: "var(--ui-border)" }}
        >
          <div className="flex items-center gap-2">
            <Table2 className="h-4 w-4" style={{ color: "var(--ui-accent)" }} />
            <span className="text-sm font-semibold">{copy.tableModalTitle}</span>
            <span
              className="rounded px-2 py-0.5 font-mono text-[11px]"
              style={{
                backgroundColor: "var(--ui-bg-elevated)",
                color: "var(--ui-text-secondary)",
              }}
            >
              {relativePath}
            </span>
            <span
              className="rounded px-2 py-0.5 text-[11px]"
              style={{
                backgroundColor: "var(--ui-bg-muted)",
                color: dirty ? "var(--ui-warning)" : "var(--ui-success)",
              }}
            >
              {dirty ? copy.unsavedBadge : copy.syncedBadge}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving || !tableDoc}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium disabled:opacity-50"
              style={{
                backgroundColor: "var(--ui-accent)",
                color: "var(--ui-accent-fg)",
              }}
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? copy.savingBtn : copy.saveBtn}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1.5 hover:opacity-80"
              title={copy.closeBtn}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {errorMsg ? (
          <div
            className="border-b px-4 py-2 text-xs"
            style={{ borderColor: "var(--ui-danger)", color: "var(--ui-danger)" }}
          >
            {errorMsg}
          </div>
        ) : null}

        {/* 工具栏与单向 CSV 配置 */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs"
          style={{ borderColor: "var(--ui-border)", backgroundColor: "var(--ui-bg-muted)" }}
        >
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={addRow}
              className="inline-flex items-center gap-1 rounded border px-2.5 py-1"
              style={{ borderColor: "var(--ui-border-strong)" }}
            >
              <Plus className="h-3 w-3" />
              <span>{copy.addRowBtn}</span>
            </button>
            <button
              type="button"
              onClick={addColumn}
              className="inline-flex items-center gap-1 rounded border px-2.5 py-1"
              style={{ borderColor: "var(--ui-border-strong)" }}
            >
              <Plus className="h-3 w-3" />
              <span>{copy.addColBtn}</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <span style={{ color: "var(--ui-text-secondary)" }}>{copy.derivedCsvLabel}</span>
            <input
              type="text"
              value={derivedCsvPath}
              onChange={(e) => {
                setDerivedCsvPath(e.target.value);
                setDirty(true);
              }}
              placeholder="data/balance.csv"
              className="w-44 rounded border px-2 py-1 font-mono text-xs outline-none"
              style={{
                backgroundColor: "var(--ui-bg-surface)",
                borderColor: "var(--ui-border)",
              }}
            />
          </div>
        </div>

        {/* 表格主网格 */}
        <div className="flex-1 overflow-auto p-4">
          {tableDoc ? (
            <table
              className="w-full border-collapse text-xs"
              style={{ borderColor: "var(--ui-border)" }}
            >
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
                  <th
                    className="w-10 border p-2"
                    style={{ borderColor: "var(--ui-border)" }}
                  />
                </tr>
              </thead>
              <tbody>
                {tableDoc.rows.map((row) => (
                  <tr key={row.id}>
                    {tableDoc.columns.map((col) => {
                      const val = row.cells[col.id];
                      return (
                        <td
                          key={col.id}
                          className="border p-1"
                          style={{ borderColor: "var(--ui-border)" }}
                        >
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
                    <td
                      className="border p-1 text-center"
                      style={{ borderColor: "var(--ui-border)" }}
                    >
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

        {/* 底部剪贴板批量 TSV/CSV 导入区 */}
        <footer
          className="flex items-center gap-2 border-t px-4 py-2.5"
          style={{ borderColor: "var(--ui-border)", backgroundColor: "var(--ui-bg-muted)" }}
        >
          <input
            type="text"
            value={pasteBuffer}
            onChange={(e) => setPasteBuffer(e.target.value)}
            placeholder={copy.pasteTsvPlaceholder}
            className="flex-1 rounded border px-2.5 py-1.5 font-mono text-xs outline-none"
            style={{
              backgroundColor: "var(--ui-bg-surface)",
              borderColor: "var(--ui-border)",
            }}
          />
          <button
            type="button"
            disabled={!pasteBuffer.trim()}
            onClick={() => {
              const imported = parseClipboardMatrix(pasteBuffer);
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
            className="rounded border px-3 py-1.5 text-xs font-medium disabled:opacity-50"
            style={{ borderColor: "var(--ui-border-strong)" }}
          >
            {copy.applyTsvBtn}
          </button>
        </footer>
      </div>
    </div>
  );
}
