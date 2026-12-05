// 外部导入或社区 Remix 游戏工程执行安全审查弹窗（展示 @tool / GDExtension / CLI 钩子 / npm 脚本静态扫描结果）
import React, { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, ShieldAlert, ShieldCheck } from "lucide-react";
import type { ProjectState } from "../../shared/contracts.js";
import { studioApi } from "../api.js";
import { useStudioPreferences } from "../i18n.js";

export interface TrustGateModalProps {
  readonly open: boolean;
  readonly project: ProjectState;
  readonly onClose: () => void;
  readonly onTrusted: (updatedProject: ProjectState) => void;
}

export function TrustGateModal(props: TrustGateModalProps): React.ReactElement | null {
  const { open, project, onClose, onTrusted } = props;
  const { dict, theme } = useStudioPreferences();

  const [hazards, setHazards] = useState<readonly string[]>([]);
  const [loading, setLoading] = useState(false);
  const [granting, setGranting] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    void studioApi
      .scanProjectTrust(project.id)
      .then((res) => {
        if (!cancelled) setHazards(res.hazards);
      })
      .catch(() => {
        if (!cancelled) setHazards([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, project.id]);

  if (!open) return null;

  const handleConfirm = async () => {
    setGranting(true);
    try {
      const res = await studioApi.grantProjectTrust(project.id);
      onTrusted(res.project);
      onClose();
    } finally {
      setGranting(false);
    }
  };

  return (
    <div
      data-ui-theme={theme}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(31,28,24,0.32)] backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-lg rounded-xl border p-5 shadow-2xl"
        style={{
          backgroundColor: "var(--ui-bg-surface)",
          borderColor: "var(--ui-border-strong)",
          color: "var(--ui-text-primary)",
        }}
      >
        <div className="flex items-center gap-2 text-sm font-semibold">
          <ShieldAlert className="h-4 w-4" style={{ color: "var(--ui-warning)" }} />
          <span>{dict.trustGate.modalTitle}</span>
        </div>

        <p className="mt-1.5 font-mono text-xs" style={{ color: "var(--ui-text-muted)" }}>
          {project.workspacePath}
        </p>

        <p className="mt-2 text-xs leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
          {dict.trustGate.modalSubtitle}
        </p>

        <div
          className="mt-3 max-h-52 overflow-y-auto rounded-lg border p-3 text-xs"
          style={{
            backgroundColor: "var(--ui-bg-muted)",
            borderColor: "var(--ui-border)",
          }}
        >
          {loading ? (
            <span style={{ color: "var(--ui-text-muted)" }}>...</span>
          ) : hazards.length === 0 ? (
            <div className="flex items-center gap-2" style={{ color: "var(--ui-success)" }}>
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{dict.trustGate.noHazardsFound}</span>
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="font-medium" style={{ color: "var(--ui-warning)" }}>
                {dict.trustGate.hazardsFoundTitle}
              </div>
              <ul className="space-y-1 font-mono text-[11px]">
                {hazards.map((item, idx) => (
                  <li key={`${idx}-${item.slice(0, 24)}`} className="flex items-start gap-1.5">
                    <AlertTriangle
                      className="mt-0.5 h-3.5 w-3.5 shrink-0"
                      style={{ color: "var(--ui-warning)" }}
                    />
                    <span className="break-all">{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            disabled={granting}
            onClick={onClose}
            className="rounded border px-3.5 py-1.5 text-xs font-medium"
            style={{
              borderColor: "var(--ui-border-strong)",
              color: "var(--ui-text-primary)",
            }}
          >
            {dict.trustGate.stayReadOnlyBtn}
          </button>
          <button
            type="button"
            disabled={granting || loading}
            onClick={() => void handleConfirm()}
            className="inline-flex items-center gap-1.5 rounded px-3.5 py-1.5 text-xs font-medium disabled:opacity-50"
            style={{
              backgroundColor: "var(--ui-accent)",
              color: "var(--ui-accent-fg)",
            }}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>{dict.trustGate.confirmTrustBtn}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
