// Spine 2D 骨骼绑定与姿态调优工坊（支持正向运动学实时骨架预览、独立源保存与按需烘焙原版 Godot 4.6 SpriteFrames 资源）
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Bone, Package, Save, X } from "lucide-react";
import {
  encodeBase64Bytes,
  encodeRgbaToPngBytes,
  materializeSpineBoneTransforms,
  readSpineBoneTransform,
  type SpineBoneTransform,
  type SpineGodotTargetRuntime,
  type SpineSkeletonDocument,
} from "@meowa/godot-exporters";
import { useCanvasWorkbench } from "../context/CanvasWorkbenchContext.js";

export interface SpineWorkshopModalProps {
  readonly assetId: string;
  readonly onCompiled: (compiledFiles: readonly string[], runtime: SpineGodotTargetRuntime) => void;
  readonly onClose: () => void;
}

function createStarterSkeleton(): SpineSkeletonDocument {
  return {
    skeleton: { spine: "4.2.0", width: 64, height: 64 },
    bones: [
      { name: "root", x: 0, y: -20, rotation: 0 },
      { name: "torso", parent: "root", length: 18, x: 0, y: 8, rotation: 90 },
      { name: "head", parent: "torso", length: 12, x: 18, y: 0, rotation: 0 },
      { name: "weapon_arm", parent: "torso", length: 15, x: 14, y: 4, rotation: -35 },
    ],
    slots: [{ name: "body_slot", bone: "torso", attachment: "body" }],
    skins: [{ name: "default", attachments: { body_slot: { body: { width: 32, height: 32 } } } }],
    animations: { idle: {}, attack: {} },
  };
}

function createStarterAtlasPngRgba(size = 32): Uint8Array {
  const rgba = new Uint8Array(size * size * 4);
  for (let y = 4; y < size - 4; y += 1) {
    for (let x = 6; x < size - 6; x += 1) {
      const idx = (y * size + x) * 4;
      rgba[idx] = 239;
      rgba[idx + 1] = 125;
      rgba[idx + 2] = 87;
      rgba[idx + 3] = 255;
    }
  }
  return rgba;
}

export function SpineWorkshopModal(props: SpineWorkshopModalProps): React.ReactElement {
  const { assetId, onCompiled, onClose } = props;
  const { adapter, copy } = useCanvasWorkbench();
  const draftId = useId();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [skeleton, setSkeleton] = useState<SpineSkeletonDocument>(() => createStarterSkeleton());
  const [boneTransforms, setBoneTransforms] = useState<
    Record<string, Partial<SpineBoneTransform>>
  >({});
  const [selectedBoneName, setSelectedBoneName] = useState("torso");
  const [targetRuntime, setTargetRuntime] =
    useState<SpineGodotTargetRuntime>("stock-spriteframes");
  // 记录已存在的图集描述与贴图文件名列表，保存时保留用户真实贴图，严禁以 32x32 橙色占位图覆盖已有资产
  const [existingSpineMeta, setExistingSpineMeta] = useState<{
    readonly atlasText: string;
    readonly textureFiles: readonly string[];
    readonly defaultAnimation: string;
    readonly defaultSkin: string;
    readonly hasCompanionTextures: boolean;
  } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [baking, setBaking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void adapter.readSplitSource(assetId).then((loaded) => {
      if (cancelled || !loaded || loaded.manifest.format !== "spine-split") return;
      const m = loaded.manifest;
      setSkeleton(m.skeleton);
      setBoneTransforms({ ...(m.boneTransforms ?? {}) });
      setTargetRuntime(m.targetRuntime ?? "stock-spriteframes");
      const companionKeys = Object.keys(loaded.companionFilesBase64 ?? {});
      setExistingSpineMeta({
        atlasText: m.atlasText,
        textureFiles: m.textureFiles,
        defaultAnimation: m.defaultAnimation ?? "idle",
        defaultSkin: m.defaultSkin ?? "default",
        hasCompanionTextures:
          m.textureFiles.length > 0 &&
          m.textureFiles.every((tex) => companionKeys.includes(tex)),
      });
      if (m.skeleton.bones[0]) {
        setSelectedBoneName(m.skeleton.bones[0].name);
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
      description: `Unsaved Spine Workshop draft: ${assetId}`,
    });
  }, [adapter, assetId, dirty, draftId]);

  const previewDoc = useMemo(
    () => materializeSpineBoneTransforms(skeleton, boneTransforms),
    [boneTransforms, skeleton],
  );

  // 在 Canvas 上绘制 2D 正向运动学骨骼树线框预览
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, el.width, el.height);
    const originX = el.width / 2;
    const originY = el.height * 0.68;

    const worldMap = new Map<
      string,
      { wx: number; wy: number; worldRotDeg: number; length: number }
    >();

    for (const bone of previewDoc.bones) {
      const tf = readSpineBoneTransform(bone);
      const len = typeof bone.length === "number" ? bone.length * 3.2 : 0;
      if (!bone.parent || !worldMap.has(bone.parent)) {
        worldMap.set(bone.name, {
          wx: originX + tf.x * 3,
          wy: originY - tf.y * 3,
          worldRotDeg: tf.rotation,
          length: len,
        });
      } else {
        const parent = worldMap.get(bone.parent)!;
        const rad = (parent.worldRotDeg * Math.PI) / 180;
        const wx = parent.wx + (tf.x * Math.cos(rad) - tf.y * Math.sin(rad)) * 3;
        const wy = parent.wy - (tf.x * Math.sin(rad) + tf.y * Math.cos(rad)) * 3;
        worldMap.set(bone.name, {
          wx,
          wy,
          worldRotDeg: parent.worldRotDeg + tf.rotation,
          length: len,
        });
      }
    }

    for (const bone of previewDoc.bones) {
      const node = worldMap.get(bone.name);
      if (!node) continue;
      const isSel = bone.name === selectedBoneName;
      const rad = (node.worldRotDeg * Math.PI) / 180;
      const tipX = node.wx + Math.cos(rad) * Math.max(14, node.length);
      const tipY = node.wy - Math.sin(rad) * Math.max(14, node.length);

      ctx.strokeStyle = isSel ? "#41a6f6" : "#94b0c2";
      ctx.lineWidth = isSel ? 3 : 2;
      ctx.beginPath();
      ctx.moveTo(node.wx, node.wy);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();

      ctx.fillStyle = isSel ? "#ffcd75" : "#f4f4f4";
      ctx.beginPath();
      ctx.arc(node.wx, node.wy, isSel ? 5 : 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [previewDoc, selectedBoneName]);

  const currentBone = previewDoc.bones.find((b) => b.name === selectedBoneName);
  const currentTransform = readSpineBoneTransform(currentBone);

  const updateField = (field: keyof SpineBoneTransform, val: number) => {
    setBoneTransforms((prev) => ({
      ...prev,
      [selectedBoneName]: {
        ...currentTransform,
        ...prev[selectedBoneName],
        [field]: val,
      },
    }));
    setDirty(true);
  };

  // 组装 Spine 分层源工程载荷，供「仅保存」与「烘焙 Godot 资源」复用
  const buildSplitSourcePayload = useCallback(async () => {
    const preserveExisting = Boolean(existingSpineMeta?.hasCompanionTextures);
    const texFile = "page0.png";
    const fallbackAtlasText = `${texFile}\nsize: 32,32\nformat: RGBA8888\nfilter: Nearest,Nearest\nrepeat: none\nbody\n  rotate: false\n  xy: 0, 0\n  size: 32, 32\n  orig: 32, 32\n  offset: 0, 0\n  index: -1\n`;

    const companionFilesBase64 = preserveExisting
      ? undefined
      : {
          [texFile]: encodeBase64Bytes(
            await encodeRgbaToPngBytes(createStarterAtlasPngRgba(32), 32, 32),
          ),
        };

    return {
      assetId,
      manifest: {
        format: "spine-split" as const,
        schemaVersion: 1 as const,
        targetRuntime,
        skeleton,
        boneTransforms,
        atlasText: preserveExisting ? existingSpineMeta!.atlasText : fallbackAtlasText,
        textureFiles: preserveExisting ? [...existingSpineMeta!.textureFiles] : [texFile],
        defaultAnimation: existingSpineMeta?.defaultAnimation ?? "idle",
        defaultSkin: existingSpineMeta?.defaultSkin ?? "default",
      },
      ...(companionFilesBase64 ? { companionFilesBase64 } : {}),
    };
  }, [assetId, boneTransforms, existingSpineMeta, skeleton, targetRuntime]);

  // 仅保存 Spine 源工程，不烘焙 Godot 资源
  const handleSave = useCallback(async () => {
    if (saving || baking) return;
    setSaving(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const payload = await buildSplitSourcePayload();
      const res = await adapter.saveSplitSource(payload);
      setDirty(false);
      setNotice(`${copy.savedSourceNoticePrefix} ${res.sourceDir}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }, [adapter, baking, buildSplitSourcePayload, copy.savedSourceNoticePrefix, saving]);

  // 烘焙 Godot 骨骼 / SpriteFrames 资源
  const handleBakeGodot = useCallback(async () => {
    if (saving || baking) return;
    setBaking(true);
    setNotice(null);
    setErrorMsg(null);
    try {
      const payload = await buildSplitSourcePayload();
      const res = await adapter.saveSplitSourceAndCompile(payload);
      setDirty(false);
      setNotice(`${copy.compiledNoticePrefix} ${res.compiledFiles.join(", ")}`);
      onCompiled(res.compiledFiles, targetRuntime);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBaking(false);
    }
  }, [
    adapter,
    baking,
    buildSplitSourcePayload,
    copy.compiledNoticePrefix,
    onCompiled,
    saving,
    targetRuntime,
  ]);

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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={copy.spineModalTitle}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(31,28,24,0.32)] backdrop-blur-[2px] p-6"
    >
      <div
        className="flex h-[80vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border shadow-2xl"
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
            <Bone className="h-4 w-4" style={{ color: "var(--ui-accent)" }} />
            <span className="text-sm font-semibold">{copy.spineModalTitle}</span>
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
          {/* 左侧骨骼层级列表 */}
          <aside
            className="w-52 shrink-0 space-y-1.5 overflow-y-auto border-r p-3 text-xs"
            style={{ borderColor: "var(--ui-border)", backgroundColor: "var(--ui-bg-muted)" }}
          >
            {previewDoc.bones.map((b) => {
              const active = b.name === selectedBoneName;
              return (
                <button
                  key={b.name}
                  type="button"
                  onClick={() => setSelectedBoneName(b.name)}
                  className="flex w-full items-center justify-between rounded border px-2.5 py-1.5 text-left font-mono"
                  style={{
                    borderColor: active ? "var(--ui-accent)" : "var(--ui-border)",
                    backgroundColor: active
                      ? "var(--ui-bg-elevated)"
                      : "var(--ui-bg-surface)",
                  }}
                >
                  <span>{b.name}</span>
                  {b.parent ? (
                    <span className="text-[10px] opacity-60">← {b.parent}</span>
                  ) : null}
                </button>
              );
            })}
          </aside>

          {/* 中央骨骼运动学视口 */}
          <div
            className="flex flex-1 items-center justify-center p-4"
            style={{ backgroundColor: "var(--ui-bg-app)" }}
          >
            <canvas
              ref={canvasRef}
              width={360}
              height={320}
              className="rounded border"
              style={{ borderColor: "var(--ui-border)" }}
            />
          </div>

          {/* 右侧变换参数滑杆与目标运行时选择 */}
          <aside
            className="flex w-64 shrink-0 flex-col gap-3 border-l p-3.5 text-xs"
            style={{ borderColor: "var(--ui-border)", backgroundColor: "var(--ui-bg-muted)" }}
          >
            <div className="font-semibold">Bone: {selectedBoneName}</div>
            {(
              [
                ["rotation", -180, 180, 1],
                ["x", -64, 64, 1],
                ["y", -64, 64, 1],
                ["scaleX", 0.2, 2.5, 0.05],
                ["scaleY", 0.2, 2.5, 0.05],
              ] as const
            ).map(([field, min, max, step]) => (
              <label key={field} className="space-y-1">
                <div className="flex justify-between font-mono text-[11px]">
                  <span>{field}</span>
                  <span>{currentTransform[field]}</span>
                </div>
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={step}
                  value={currentTransform[field]}
                  onChange={(e) => updateField(field, Number(e.target.value))}
                  className="w-full"
                />
              </label>
            ))}

            <div className="mt-auto space-y-1.5 border-t pt-3" style={{ borderColor: "var(--ui-border)" }}>
              <div className="font-medium">Godot Target Runtime</div>
              <select
                value={targetRuntime}
                onChange={(e) => {
                  setTargetRuntime(e.target.value as SpineGodotTargetRuntime);
                  setDirty(true);
                }}
                className="w-full rounded border px-2 py-1.5 text-[11px]"
                style={{
                  backgroundColor: "var(--ui-bg-surface)",
                  borderColor: "var(--ui-border)",
                }}
              >
                <option value="stock-spriteframes">{copy.spineRuntimeStock}</option>
                <option value="godot-spine-extension">{copy.spineRuntimeExtension}</option>
              </select>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
