// UI 布局工坊与 Dual-Grid 双网格瓦片地图工坊（支持独立源工程保存与按需烘焙 Godot 4 Control .tscn / 像素瓦片贴图）
import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { Grid, LayoutTemplate, Package, Plus, Save, Trash2, X } from "lucide-react";
import {
  decodeBase64Bytes,
  encodeBase64Bytes,
  encodeRgbaToPngBytes,
  type MeowaUiWidgetKind,
  type MeowaUiWidgetSpec,
} from "@meowa/godot-exporters";
import { useCanvasWorkbench } from "../context/CanvasWorkbenchContext.js";

export interface UiWorkshopModalProps {
  readonly assetId: string;
  readonly onCompiled: (compiledFiles: readonly string[], widgetCount: number) => void;
  readonly onClose: () => void;
}

export function UiWorkshopModal(props: UiWorkshopModalProps): React.ReactElement {
  const { assetId, onCompiled, onClose } = props;
  const { adapter, copy } = useCanvasWorkbench();
  const draftId = useId();

  const [widgets, setWidgets] = useState<readonly MeowaUiWidgetSpec[]>([
    {
      id: "w_panel",
      name: "TopBarPanel",
      kind: "panel",
      x: 16,
      y: 16,
      width: 320,
      height: 54,
      bgColorHex: "#1e2436",
      cornerRadius: 8,
    },
    {
      id: "w_hp",
      name: "HealthBar",
      kind: "progress-bar",
      x: 28,
      y: 28,
      width: 180,
      height: 24,
      value: 80,
      maxValue: 100,
    },
    {
      id: "w_btn",
      name: "PauseButton",
      kind: "button",
      x: 230,
      y: 26,
      width: 92,
      height: 28,
      text: "PAUSE",
    },
  ]);
  const [selectedId, setSelectedId] = useState("w_panel");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [baking, setBaking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const dragStateRef = useRef<{
    id: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void adapter.readSplitSource(assetId).then((loaded) => {
      if (cancelled || !loaded || loaded.manifest.format !== "ui-split") return;
      setWidgets(loaded.manifest.layout.widgets);
      if (loaded.manifest.layout.widgets[0]) {
        setSelectedId(loaded.manifest.layout.widgets[0].id);
      }
      setDirty(false);
    });
    return () => {
      cancelled = true;
      void adapter.setDraftStatus(draftId, false);
    };
  }, [adapter, assetId, draftId]);

  useEffect(() => {
    void adapter.setDraftStatus(draftId, dirty, {
      kind: "workshop-draft",
      targetPath: `.meowa/sources/${assetId}/manifest.json`,
      description: `Unsaved UI Layout draft: ${assetId}`,
    });
  }, [adapter, assetId, dirty, draftId]);

  // 组装 UI 布局源工程载荷，供「仅保存」与「烘焙 Godot 资源」复用
  const buildUiPayload = useCallback(
    () => ({
      assetId,
      manifest: {
        format: "ui-split" as const,
        schemaVersion: 1 as const,
        layout: {
          format: "meowa-ui-layout" as const,
          schemaVersion: 1 as const,
          canvasWidth: 640,
          canvasHeight: 360,
          widgets,
        },
      },
    }),
    [assetId, widgets],
  );

  // 仅保存 UI 布局源工程，不烘焙 Godot 场景
  const handleSave = useCallback(async () => {
    if (saving || baking) return;
    setSaving(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const res = await adapter.saveSplitSource(buildUiPayload());
      setDirty(false);
      setNotice(`${copy.savedSourceNoticePrefix} ${res.sourceDir}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }, [adapter, baking, buildUiPayload, copy.savedSourceNoticePrefix, saving]);

  // 烘焙 Godot Control .tscn 场景资源
  const handleBakeGodot = useCallback(async () => {
    if (saving || baking) return;
    setBaking(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const res = await adapter.saveSplitSourceAndCompile(buildUiPayload());
      setDirty(false);
      setNotice(`${copy.compiledNoticePrefix} ${res.compiledFiles.join(", ")}`);
      onCompiled(res.compiledFiles, widgets.length);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBaking(false);
    }
  }, [adapter, baking, buildUiPayload, copy.compiledNoticePrefix, onCompiled, saving, widgets.length]);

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

  const selected = widgets.find((w) => w.id === selectedId);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={copy.uiModalTitle}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(31,28,24,0.32)] backdrop-blur-[2px] p-6"
    >
      <div
        className="flex h-[80vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border shadow-2xl"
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
            <LayoutTemplate className="h-4 w-4" style={{ color: "var(--ui-accent)" }} />
            <span className="text-sm font-semibold">{copy.uiModalTitle}</span>
            <span className="font-mono text-xs opacity-75">{assetId}</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving || baking}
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
              disabled={saving || baking}
              onClick={() => void handleBakeGodot()}
              className="inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-medium disabled:opacity-50"
              style={{
                borderColor: "var(--ui-border-strong)",
                backgroundColor: "var(--ui-bg-elevated)",
                color: "var(--ui-text-primary)",
              }}
            >
              <Package className="h-3.5 w-3.5" />
              <span>{baking ? copy.bakingGodotBtn : copy.compileGodotBtn}</span>
            </button>
            <button type="button" onClick={onClose} className="rounded p-1.5 hover:opacity-80">
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {errorMsg ? (
          <div className="border-b px-4 py-1.5 text-xs" style={{ color: "var(--ui-danger)" }}>
            {errorMsg}
          </div>
        ) : null}
        {notice ? (
          <div className="border-b px-4 py-1.5 text-xs" style={{ color: "var(--ui-success)" }}>
            {notice}
          </div>
        ) : null}

        <div className="flex flex-1 overflow-hidden">
          <aside
            className="flex w-52 shrink-0 flex-col gap-2 border-r p-3 text-xs"
            style={{ borderColor: "var(--ui-border)", backgroundColor: "var(--ui-bg-muted)" }}
          >
            <div className="grid grid-cols-2 gap-1">
              {(
                ["panel", "label", "button", "progress-bar", "texture-rect"] as readonly MeowaUiWidgetKind[]
              ).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => {
                      const id = `w_${Date.now().toString(36)}`;
                      setWidgets((prev) => [
                        ...prev,
                        {
                          id,
                          name: `${kind}_${prev.length + 1}`,
                          kind,
                          x: 40,
                          y: 90 + prev.length * 24,
                          width: 140,
                          height: 32,
                          text: kind === "label" || kind === "button" ? kind.toUpperCase() : undefined,
                          value: kind === "progress-bar" ? 65 : undefined,
                          maxValue: kind === "progress-bar" ? 100 : undefined,
                        },
                      ]);
                      setSelectedId(id);
                      setDirty(true);
                    }}
                    className="inline-flex items-center justify-center gap-1 rounded border py-1 text-[11px]"
                    style={{
                      borderColor: "var(--ui-border)",
                      backgroundColor: "var(--ui-bg-surface)",
                    }}
                  >
                    <Plus className="h-3 w-3" />
                    <span>{kind}</span>
                  </button>
                ),
              )}
            </div>

            <div className="mt-2 flex-1 space-y-1 overflow-y-auto">
              {widgets.map((w) => (
                <div
                  key={w.id}
                  onClick={() => setSelectedId(w.id)}
                  className="flex cursor-pointer items-center justify-between rounded border px-2 py-1.5"
                  style={{
                    borderColor: w.id === selectedId ? "var(--ui-accent)" : "var(--ui-border)",
                    backgroundColor:
                      w.id === selectedId ? "var(--ui-bg-elevated)" : "var(--ui-bg-surface)",
                  }}
                >
                  <span className="truncate font-mono">{w.name}</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setWidgets((prev) => prev.filter((item) => item.id !== w.id));
                      setDirty(true);
                    }}
                    style={{ color: "var(--ui-danger)" }}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          </aside>

          {/* 640×360 HUD 实时画布预览 */}
          <div
            className="flex flex-1 items-center justify-center p-4"
            style={{ backgroundColor: "var(--ui-bg-app)" }}
          >
            <div
              onPointerMove={(e) => {
                const drag = dragStateRef.current;
                if (!drag) return;
                const dx = e.clientX - drag.startClientX;
                const dy = e.clientY - drag.startClientY;
                const snappedX = Math.max(0, Math.min(620, Math.round((drag.origX + dx) / 4) * 4));
                const snappedY = Math.max(0, Math.min(340, Math.round((drag.origY + dy) / 4) * 4));
                setWidgets((prev) =>
                  prev.map((item) =>
                    item.id === drag.id ? { ...item, x: snappedX, y: snappedY } : item,
                  ),
                );
                setDirty(true);
              }}
              onPointerUp={() => {
                dragStateRef.current = null;
              }}
              onPointerLeave={() => {
                dragStateRef.current = null;
              }}
              className="relative select-none overflow-hidden rounded border shadow-xl"
              style={{
                width: "640px",
                height: "360px",
                borderColor: "var(--ui-border-strong)",
                backgroundColor: "#141824",
              }}
            >
              {widgets.map((w) => (
                <div
                  key={w.id}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelectedId(w.id);
                    dragStateRef.current = {
                      id: w.id,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origX: w.x,
                      origY: w.y,
                    };
                  }}
                  style={{
                    position: "absolute",
                    left: `${w.x}px`,
                    top: `${w.y}px`,
                    width: `${w.width}px`,
                    height: `${w.height}px`,
                    backgroundColor:
                      w.kind === "panel"
                        ? w.bgColorHex ?? "#1e2436"
                        : w.kind === "button"
                          ? "#3b5dc9"
                          : w.kind === "progress-bar"
                            ? "#257179"
                            : w.kind === "texture-rect"
                              ? "#41a6f6"
                              : "transparent",
                    borderRadius: `${w.cornerRadius ?? 4}px`,
                    outline: w.id === selectedId ? "2px solid #ffcd75" : "none",
                  }}
                  className="flex cursor-move items-center justify-center text-xs font-semibold text-white"
                >
                  {w.kind === "progress-bar"
                    ? `${w.value ?? 75}/${w.maxValue ?? 100}`
                    : w.kind === "texture-rect"
                      ? "[TEX]"
                      : w.text ?? ""}
                </div>
              ))}
            </div>
          </div>

          {selected ? (
            <aside
              className="flex w-56 shrink-0 flex-col gap-2.5 border-l p-3 text-xs"
              style={{ borderColor: "var(--ui-border)", backgroundColor: "var(--ui-bg-muted)" }}
            >
              <div className="font-semibold">{selected.name}</div>
              {(["x", "y", "width", "height"] as const).map((field) => (
                <label key={field} className="flex items-center justify-between">
                  <span className="font-mono">{field}</span>
                  <input
                    type="number"
                    value={selected[field]}
                    onChange={(e) => {
                      const val = Number(e.target.value) || 0;
                      setWidgets((prev) =>
                        prev.map((w) => (w.id === selected.id ? { ...w, [field]: val } : w)),
                      );
                      setDirty(true);
                    }}
                    className="w-24 rounded border px-2 py-1 font-mono"
                    style={{
                      backgroundColor: "var(--ui-bg-surface)",
                      borderColor: "var(--ui-border)",
                    }}
                  />
                </label>
              ))}
              {selected.kind === "label" || selected.kind === "button" ? (
                <label className="space-y-1">
                  <span>{copy.uiTextLabel}</span>
                  <input
                    type="text"
                    value={selected.text ?? ""}
                    onChange={(e) => {
                      setWidgets((prev) =>
                        prev.map((w) =>
                          w.id === selected.id ? { ...w, text: e.target.value } : w,
                        ),
                      );
                      setDirty(true);
                    }}
                    className="w-full rounded border px-2 py-1"
                    style={{
                      backgroundColor: "var(--ui-bg-surface)",
                      borderColor: "var(--ui-border)",
                    }}
                  />
                </label>
              ) : null}
              {selected.kind === "progress-bar" ? (
                <label className="space-y-1">
                  <span>
                    {copy.uiValueLabel}: {selected.value ?? 75}
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={selected.maxValue ?? 100}
                    value={selected.value ?? 75}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setWidgets((prev) =>
                        prev.map((w) => (w.id === selected.id ? { ...w, value: val } : w)),
                      );
                      setDirty(true);
                    }}
                    className="w-full"
                  />
                </label>
              ) : null}
              {selected.kind === "panel" ? (
                <label className="flex items-center justify-between">
                  <span>{copy.uiColorLabel}</span>
                  <input
                    type="color"
                    value={selected.bgColorHex ?? "#1e2436"}
                    onChange={(e) => {
                      setWidgets((prev) =>
                        prev.map((w) =>
                          w.id === selected.id ? { ...w, bgColorHex: e.target.value } : w,
                        ),
                      );
                      setDirty(true);
                    }}
                  />
                </label>
              ) : null}
            </aside>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export interface MapWorkshopModalProps {
  readonly assetId: string;
  readonly onSaved?: (cols: number, rows: number, primaryCasSha256?: string) => void;
  readonly onCompiled: (
    compiledFiles: readonly string[],
    cols: number,
    rows: number,
    primaryCasSha256?: string,
  ) => void;
  readonly onClose: () => void;
}

const TERRAIN_COLORS: Readonly<Record<number, [number, number, number]>> = {
  0: [37, 113, 121], // Water
  1: [56, 183, 100], // Grass
  2: [239, 125, 87], // Dirt Path
  3: [86, 108, 134], // Stone Wall
};

export function MapWorkshopModal(props: MapWorkshopModalProps): React.ReactElement {
  const { assetId, onSaved, onCompiled, onClose } = props;
  const { adapter, copy } = useCanvasWorkbench();
  const cols = 16;
  const rows = 12;
  const tilePx = 8;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [grid, setGrid] = useState<Uint8Array>(() => {
    const g = new Uint8Array(cols * rows);
    g.fill(1);
    for (let x = 0; x < cols; x += 1) {
      g[x] = 3;
      g[(rows - 1) * cols + x] = 3;
    }
    return g;
  });
  const [brushTerrain, setBrushTerrain] = useState<number>(2);
  const [fillMode, setFillMode] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [baking, setBaking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const mapDraftId = useId();
  const isPaintingRef = useRef(false);

  // 打开地图工坊时自动从分层源工程恢复已保存的地形网格，避免重开重置丢失上次绘制内容
  useEffect(() => {
    let cancelled = false;
    void adapter.readSplitSource(assetId).then((loaded) => {
      if (cancelled || !loaded) return;
      const gridB64 = loaded.companionFilesBase64?.["map_grid.json"];
      if (!gridB64) return;
      try {
        const text = new TextDecoder().decode(decodeBase64Bytes(gridB64));
        const parsed = JSON.parse(text) as { cols?: number; rows?: number; cells?: unknown };
        if (
          parsed.cols === cols &&
          parsed.rows === rows &&
          Array.isArray(parsed.cells) &&
          parsed.cells.length === cols * rows
        ) {
          const restored = new Uint8Array(cols * rows);
          for (let i = 0; i < restored.length; i += 1) {
            const v = Number(parsed.cells[i]);
            restored[i] = Number.isFinite(v) && v >= 0 && v <= 3 ? v : 1;
          }
          setGrid(restored);
          setDirty(false);
        }
      } catch {
        // 忽略格式异常的网格缓存
      }
    });
    return () => {
      cancelled = true;
    };
  }, [adapter, assetId, cols, rows]);

  useEffect(() => {
    void adapter.setDraftStatus(mapDraftId, dirty, {
      kind: "workshop-draft",
      targetPath: `.meowa/sources/${assetId}/manifest.json`,
      description: `Unsaved Tilemap draft: ${assetId}`,
    });
    return () => {
      void adapter.setDraftStatus(mapDraftId, false);
    };
  }, [adapter, assetId, dirty, mapDraftId]);

  const applyMapStroke = useCallback(
    (tx: number, ty: number) => {
      if (tx < 0 || ty < 0 || tx >= cols || ty >= rows) return;
      setGrid((prev) => {
        const next = new Uint8Array(prev);
        const startIdx = ty * cols + tx;
        const targetOld = next[startIdx]!;
        if (targetOld === brushTerrain) return prev;

        if (!fillMode) {
          next[startIdx] = brushTerrain;
          return next;
        }

        // BFS 4 连通油漆桶填充
        const queue: number[] = [startIdx];
        next[startIdx] = brushTerrain;
        while (queue.length > 0) {
          const cur = queue.shift()!;
          const cx = cur % cols;
          const cy = Math.floor(cur / cols);
          const neighbors: Array<[number, number]> = [
            [cx - 1, cy],
            [cx + 1, cy],
            [cx, cy - 1],
            [cx, cy + 1],
          ];
          for (const [nx, ny] of neighbors) {
            if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
            const nIdx = ny * cols + nx;
            if (next[nIdx] === targetOld) {
              next[nIdx] = brushTerrain;
              queue.push(nIdx);
            }
          }
        }
        return next;
      });
      setDirty(true);
    },
    [brushTerrain, cols, fillMode, rows],
  );

  const buildMapRgba = useCallback((): Uint8Array => {
    const w = cols * tilePx;
    const h = rows * tilePx;
    const rgba = new Uint8Array(w * h * 4);
    for (let ty = 0; ty < rows; ty += 1) {
      for (let tx = 0; tx < cols; tx += 1) {
        const terrain = grid[ty * cols + tx] ?? 1;
        const [r, g, b] = TERRAIN_COLORS[terrain] ?? [56, 183, 100];
        for (let py = 0; py < tilePx; py += 1) {
          for (let px = 0; px < tilePx; px += 1) {
            const idx = ((ty * tilePx + py) * w + (tx * tilePx + px)) * 4;
            const edge = px === 0 || py === 0 ? -14 : 0;
            rgba[idx] = Math.max(0, r + edge);
            rgba[idx + 1] = Math.max(0, g + edge);
            rgba[idx + 2] = Math.max(0, b + edge);
            rgba[idx + 3] = 255;
          }
        }
      }
    }
    return rgba;
  }, [cols, grid, rows, tilePx]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    const rgba = buildMapRgba();
    ctx.putImageData(
      new ImageData(new Uint8ClampedArray(rgba), cols * tilePx, rows * tilePx),
      0,
      0,
    );
  }, [buildMapRgba, cols, rows, tilePx]);

  // 组装瓦片地图分层源工程载荷，供「仅保存」与「烘焙 Godot 资源」复用
  const buildMapPayload = useCallback(async () => {
    const w = cols * tilePx;
    const h = rows * tilePx;
    const pngBytes = await encodeRgbaToPngBytes(buildMapRgba(), w, h);
    const gridJsonBytes = new TextEncoder().encode(
      JSON.stringify({ cols, rows, cells: Array.from(grid) }),
    );
    return {
      assetId,
      manifest: {
        format: "pixel-forge-split" as const,
        schemaVersion: 1 as const,
        width: w,
        height: h,
        frames: [
          {
            durationMs: 100,
            layers: [
              {
                id: "map_layer",
                name: "DualGridMap",
                visible: true,
                opacity: 1,
                pngFile: "map_frame0.png",
              },
            ],
          },
        ],
        godotOptions: { sampling: "nearest" as const, anchor: "top-left" as const },
      },
      companionFilesBase64: {
        "map_frame0.png": encodeBase64Bytes(pngBytes),
        "map_grid.json": encodeBase64Bytes(gridJsonBytes),
      },
    };
  }, [assetId, buildMapRgba, cols, grid, rows, tilePx]);

  // 仅保存地图源工程并刷新画布卡片预览，不烘焙 Godot 资源
  const handleSaveMap = useCallback(async () => {
    if (saving || baking) return;
    setSaving(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const res = await adapter.saveSplitSource(await buildMapPayload());
      setDirty(false);
      setNotice(`${copy.savedSourceNoticePrefix} ${res.sourceDir}`);
      onSaved?.(cols, rows, res.primaryCasSha256);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }, [adapter, baking, buildMapPayload, cols, copy.savedSourceNoticePrefix, onSaved, rows, saving]);

  // 烘焙 Godot 瓦片地图贴图与场景资源
  const handleBakeMapGodot = useCallback(async () => {
    if (saving || baking) return;
    setBaking(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const res = await adapter.saveSplitSourceAndCompile(await buildMapPayload());
      setDirty(false);
      setNotice(`${copy.compiledNoticePrefix} ${res.compiledFiles.join(", ")}`);
      onCompiled(res.compiledFiles, cols, rows, res.primaryCasSha256);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBaking(false);
    }
  }, [adapter, baking, buildMapPayload, cols, copy.compiledNoticePrefix, onCompiled, rows, saving]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSaveMap();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSaveMap]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={copy.mapModalTitle}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(31,28,24,0.32)] backdrop-blur-[2px] p-6"
    >
      <div
        className="flex w-full max-w-3xl flex-col overflow-hidden rounded-xl border shadow-2xl"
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
            <Grid className="h-4 w-4" style={{ color: "var(--ui-accent)" }} />
            <span className="text-sm font-semibold">{copy.mapModalTitle}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving || baking}
              onClick={() => void handleSaveMap()}
              className="inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium disabled:opacity-50"
              style={{ backgroundColor: "var(--ui-accent)", color: "var(--ui-accent-fg)" }}
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? copy.savingBtn : copy.saveBtn}</span>
            </button>
            <button
              type="button"
              disabled={saving || baking}
              onClick={() => void handleBakeMapGodot()}
              className="inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-medium disabled:opacity-50"
              style={{
                borderColor: "var(--ui-border-strong)",
                backgroundColor: "var(--ui-bg-elevated)",
                color: "var(--ui-text-primary)",
              }}
            >
              <Package className="h-3.5 w-3.5" />
              <span>{baking ? copy.bakingGodotBtn : copy.compileGodotBtn}</span>
            </button>
            <button type="button" onClick={onClose} className="rounded p-1.5 hover:opacity-80">
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {errorMsg ? (
          <div className="border-b px-4 py-1.5 text-xs" style={{ color: "var(--ui-danger)" }}>
            {errorMsg}
          </div>
        ) : null}
        {notice ? (
          <div className="border-b px-4 py-1.5 text-xs" style={{ color: "var(--ui-success)" }}>
            {notice}
          </div>
        ) : null}

        <div className="flex flex-col items-center gap-4 p-5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                [0, copy.mapWaterLabel],
                [1, copy.mapGrassLabel],
                [2, copy.mapPathLabel],
                [3, copy.mapWallLabel],
              ] as const
            ).map(([tId, label]) => (
              <button
                key={tId}
                type="button"
                onClick={() => setBrushTerrain(tId)}
                className="rounded border px-3 py-1 font-medium"
                style={{
                  borderColor: brushTerrain === tId ? "var(--ui-accent)" : "var(--ui-border)",
                  backgroundColor:
                    brushTerrain === tId ? "var(--ui-accent)" : "var(--ui-bg-elevated)",
                  color:
                    brushTerrain === tId ? "var(--ui-accent-fg)" : "var(--ui-text-primary)",
                }}
              >
                {label}
              </button>
            ))}

            <label className="ml-2 inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={fillMode}
                onChange={(e) => setFillMode(e.target.checked)}
              />
              <span>{copy.mapFillModeLabel}</span>
            </label>
          </div>

          <canvas
            ref={canvasRef}
            width={cols * tilePx}
            height={rows * tilePx}
            onPointerDown={(e) => {
              isPaintingRef.current = true;
              const rect = e.currentTarget.getBoundingClientRect();
              const tx = Math.floor(((e.clientX - rect.left) / rect.width) * cols);
              const ty = Math.floor(((e.clientY - rect.top) / rect.height) * rows);
              applyMapStroke(tx, ty);
            }}
            onPointerMove={(e) => {
              if (!isPaintingRef.current || fillMode) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const tx = Math.floor(((e.clientX - rect.left) / rect.width) * cols);
              const ty = Math.floor(((e.clientY - rect.top) / rect.height) * rows);
              applyMapStroke(tx, ty);
            }}
            onPointerUp={() => {
              isPaintingRef.current = false;
            }}
            onPointerLeave={() => {
              isPaintingRef.current = false;
            }}
            className="cursor-crosshair border shadow-lg"
            style={{
              width: "512px",
              height: "384px",
              imageRendering: "pixelated",
              borderColor: "var(--ui-border-strong)",
            }}
          />
        </div>
      </div>
    </div>
  );
}
