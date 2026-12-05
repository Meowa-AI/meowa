// 安全 Undo 脏状态与后续文件冲突确认弹窗（展示具体冲突路径与来源，杜绝静默覆盖）
import React from "react";
import { AlertTriangle } from "lucide-react";
import type { UndoDirtyHazard } from "../../shared/contracts.js";
import { useStudioPreferences } from "../i18n.js";

interface UndoConfirmModalProps {
  readonly hazards: readonly UndoDirtyHazard[];
  readonly onCancel: () => void;
  readonly onConfirmForce: () => void;
}

export function UndoConfirmModal(props: UndoConfirmModalProps): React.ReactElement | null {
  const { hazards, onCancel, onConfirmForce } = props;
  const { dict, theme } = useStudioPreferences();

  if (hazards.length === 0) return null;

  return (
    <div
      data-ui-theme={theme}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(31,28,24,0.32)] backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-md rounded-lg border p-5 shadow-xl"
        style={{
          backgroundColor: "var(--ui-bg-surface)",
          borderColor: "var(--ui-border-strong)",
          color: "var(--ui-text-primary)",
        }}
      >
        <div className="flex items-center gap-2 text-sm font-semibold">
          <AlertTriangle className="h-4 w-4" style={{ color: "var(--ui-warning)" }} />
          <span>{dict.undoModal.title}</span>
        </div>
        <p className="mt-2 text-xs" style={{ color: "var(--ui-text-secondary)" }}>
          {dict.undoModal.subtitle}
        </p>
        <ul
          className="mt-3 max-h-48 space-y-1.5 overflow-y-auto rounded border p-2.5 text-xs"
          style={{
            backgroundColor: "var(--ui-bg-elevated)",
            borderColor: "var(--ui-border)",
          }}
        >
          {hazards.map((item, idx) => (
            <li key={`${item.targetPath}-${idx}`} className="font-mono">
              [{item.source}] {item.targetPath} — {item.description}
            </li>
          ))}
        </ul>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded border px-3 py-1.5 text-xs font-medium"
            style={{
              borderColor: "var(--ui-border-strong)",
              color: "var(--ui-text-primary)",
            }}
          >
            {dict.undoModal.cancel}
          </button>
          <button
            type="button"
            onClick={onConfirmForce}
            className="rounded px-3 py-1.5 text-xs font-medium text-white"
            style={{ backgroundColor: "var(--ui-danger)" }}
          >
            {dict.undoModal.confirmOverwrite}
          </button>
        </div>
      </div>
    </div>
  );
}
