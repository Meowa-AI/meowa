// M5 网页端高阶 Canonical 节点（animation-node / local-animation-node / image-expansion-node / workflow-node）参数工坊弹窗
import React, { useState } from "react";
import { Save, Sparkles, X } from "lucide-react";
import { useCanvasWorkbench } from "../context/CanvasWorkbenchContext.js";
import type { CanvasStandardWebNode } from "../types.js";

export interface AdvancedWebNodeModalProps {
  readonly node: CanvasStandardWebNode;
  readonly onSavePayload: (nextPayload: Record<string, unknown>) => void;
  readonly onClose: () => void;
}

export function AdvancedWebNodeModal(props: AdvancedWebNodeModalProps): React.ReactElement {
  const { node, onSavePayload, onClose } = props;
  const { copy } = useCanvasWorkbench();

  const [fps, setFps] = useState<number>(
    typeof node.payload.fps === "number" ? node.payload.fps : 12,
  );
  const [motionPrompt, setMotionPrompt] = useState<string>(
    typeof node.payload.motionPrompt === "string" ? node.payload.motionPrompt : "idle_breathing",
  );
  const [expandPaddingPx, setExpandPaddingPx] = useState<number>(
    typeof node.payload.expandPaddingPx === "number" ? node.payload.expandPaddingPx : 64,
  );
  const [workflowSteps, setWorkflowSteps] = useState<string>(
    typeof node.payload.stepsCsv === "string"
      ? node.payload.stepsCsv
      : "generate-base,remove-bg,pixelate",
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
      <div
        className="flex w-full max-w-lg flex-col overflow-hidden rounded-xl border shadow-2xl"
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
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Sparkles className="h-4 w-4" style={{ color: "var(--ui-accent)" }} />
            <span>
              {node.title ?? node.id} ({node.type})
            </span>
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 hover:opacity-80">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="space-y-3.5 p-4 text-xs">
          {node.type === "animation-node" || node.type === "local-animation-node" ? (
            <>
              <label className="block space-y-1">
                <span className="font-medium">Keyframe / Region Motion Tag</span>
                <input
                  type="text"
                  value={motionPrompt}
                  onChange={(e) => setMotionPrompt(e.target.value)}
                  className="w-full rounded border px-2.5 py-1.5 font-mono"
                  style={{
                    backgroundColor: "var(--ui-bg-muted)",
                    borderColor: "var(--ui-border)",
                  }}
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium">Target FPS: {fps}</span>
                <input
                  type="range"
                  min={4}
                  max={30}
                  value={fps}
                  onChange={(e) => setFps(Number(e.target.value))}
                  className="w-full"
                />
              </label>
            </>
          ) : node.type === "image-expansion-node" ? (
            <label className="block space-y-1">
              <span className="font-medium">Outpaint Margin (px): {expandPaddingPx}</span>
              <input
                type="range"
                min={16}
                max={256}
                step={16}
                value={expandPaddingPx}
                onChange={(e) => setExpandPaddingPx(Number(e.target.value))}
                className="w-full"
              />
            </label>
          ) : (
            <label className="block space-y-1">
              <span className="font-medium">V2 Pipeline DAG Steps</span>
              <input
                type="text"
                value={workflowSteps}
                onChange={(e) => setWorkflowSteps(e.target.value)}
                className="w-full rounded border px-2.5 py-1.5 font-mono"
                style={{
                  backgroundColor: "var(--ui-bg-muted)",
                  borderColor: "var(--ui-border)",
                }}
              />
            </label>
          )}

          <div className="flex justify-end pt-2">
            <button
              type="button"
              onClick={() => {
                onSavePayload({
                  ...node.payload,
                  fps,
                  motionPrompt,
                  expandPaddingPx,
                  stepsCsv: workflowSteps,
                });
                onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded px-3.5 py-1.5 font-medium"
              style={{
                backgroundColor: "var(--ui-accent)",
                color: "var(--ui-accent-fg)",
              }}
            >
              <Save className="h-3.5 w-3.5" />
              <span>{copy.saveBtn}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
