// 分级安全项目删除弹窗：支持本地工程（受管回收站 vs 外部目录仅移出列表）、绑定的云端项目（含仅删云端保本地）及纯云项目安全删除
// 严格遵循安全红线：默认不勾选删云项目、支持 projects:delete Scope 在线升级、409 云端活跃任务保护、桌面端二次原生确认票据
import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Cloud, FolderOpen, KeyRound, Loader2, Trash2, X } from "lucide-react";
import {
  DESKTOP_DELETE_PROJECT_SCOPE,
  type CloudCanvasProjectSummary,
} from "../../shared/cloud-v2-contract.js";
import type {
  ProjectDeleteCheckResponse,
  ProjectDeleteHazard,
  ProjectState,
} from "../../shared/contracts.js";
import { studioApi } from "../api.js";
import { useStudioPreferences } from "../i18n.js";
import { signInWithMeowaAccount } from "../meowa-account.js";

export type ProjectDeleteTarget =
  | { readonly kind: "local"; readonly project: ProjectState }
  | { readonly kind: "cloud-only"; readonly cloudProject: CloudCanvasProjectSummary };

export interface ProjectDeleteModalProps {
  readonly target: ProjectDeleteTarget | null;
  readonly onClose: () => void;
  readonly onDeleted: (outcome: {
    readonly target: ProjectDeleteTarget;
    readonly localRemovedFromList: boolean;
    readonly cloudDeleted: boolean;
  }) => void;
}

export function ProjectDeleteModal(props: ProjectDeleteModalProps): React.ReactElement | null {
  const { target, onClose, onDeleted } = props;
  const { dict, locale } = useStudioPreferences();
  const t = dict.projectDeleteModal;

  const [loadingCheck, setLoadingCheck] = useState(false);
  const [checkData, setCheckData] = useState<ProjectDeleteCheckResponse | null>(null);
  const [extraHazards, setExtraHazards] = useState<readonly ProjectDeleteHazard[]>([]);
  const [moveLocalToTrash, setMoveLocalToTrash] = useState(true);
  const [deleteCloud, setDeleteCloud] = useState(false);
  const [keepLocalProject, setKeepLocalProject] = useState(false);
  const [forceDirty, setForceDirty] = useState(false);
  const [scopeUpgradeRequired, setScopeUpgradeRequired] = useState(false);
  const [upgradingScope, setUpgradingScope] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPrecheck = useCallback(async (currentTarget: ProjectDeleteTarget) => {
    setError(null);
    setExtraHazards([]);
    if (currentTarget.kind === "local") {
      setLoadingCheck(true);
      try {
        const res = await studioApi.prepareProjectDeleteCheck(currentTarget.project.id);
        setCheckData(res);
        setMoveLocalToTrash(res.isManagedWorkspace);
        setScopeUpgradeRequired(res.requiresDeleteScopeUpgrade);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoadingCheck(false);
      }
      return;
    }

    // 纯云端未打开项目：检查当前桌面凭证是否已具备 projects:delete Scope
    setCheckData(null);
    setDeleteCloud(true);
    setMoveLocalToTrash(false);
    setKeepLocalProject(false);
    try {
      const account = await studioApi.getCloudAccount(false);
      const needsUpgrade =
        Boolean(account.scopes && account.scopes.length > 0) &&
        !account.scopes!.includes(DESKTOP_DELETE_PROJECT_SCOPE);
      setScopeUpgradeRequired(needsUpgrade);
    } catch {
      setScopeUpgradeRequired(false);
    }
  }, []);

  useEffect(() => {
    if (!target) return;
    setDeleteCloud(target.kind === "cloud-only");
    setKeepLocalProject(false);
    setForceDirty(false);
    setSubmitting(false);
    setUpgradingScope(false);
    void loadPrecheck(target);
  }, [target, loadPrecheck]);

  if (!target) return null;

  const projectName =
    target.kind === "local" ? target.project.name : target.cloudProject.title;
  const hazards =
    extraHazards.length > 0 ? extraHazards : (checkData?.hazards ?? []);
  const needsScopeNow =
    (target.kind === "cloud-only" || deleteCloud) && scopeUpgradeRequired;
  const effectiveMoveToTrash =
    target.kind === "local" &&
    Boolean(checkData?.isManagedWorkspace) &&
    !keepLocalProject &&
    moveLocalToTrash;

  const handleUpgradeScope = async () => {
    if (upgradingScope) return;
    setUpgradingScope(true);
    setError(null);
    try {
      const updatedAccount = await signInWithMeowaAccount(locale);
      if (updatedAccount?.connected) {
        await loadPrecheck(target);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setUpgradingScope(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (submitting || loadingCheck) return;
    setSubmitting(true);
    setError(null);

    try {
      const desktopBridge = typeof window !== "undefined" ? window.meowaDesktop : undefined;

      if (target.kind === "cloud-only") {
        if (desktopBridge?.confirmProjectDeletion) {
          const nativeConfirm = await desktopBridge.confirmProjectDeletion({
            projectId: target.cloudProject.id,
            projectName: target.cloudProject.title,
            deleteCloud: true,
            moveLocalToTrash: false,
            title: t.nativeDialogTitle,
            message: target.cloudProject.title,
            detail: t.nativeDialogDetailCloudOnly,
            confirmLabel: t.confirmDeleteBtn,
            cancelLabel: t.cancelBtn,
          });
          if (!nativeConfirm.confirmed) {
            setSubmitting(false);
            return;
          }
        }
        await studioApi.deleteUnopenedCloudProject(target.cloudProject.id);
        onDeleted({
          target,
          localRemovedFromList: false,
          cloudDeleted: true,
        });
        return;
      }

      if (!checkData) {
        setSubmitting(false);
        return;
      }

      const detailCopy =
        deleteCloud && effectiveMoveToTrash
          ? t.nativeDialogDetailCloudAndTrash
          : deleteCloud
            ? t.nativeDialogDetailCloudOnly
            : effectiveMoveToTrash
              ? t.nativeDialogDetailTrashOnly
              : t.nativeDialogDetailRemoveOnly;

      let electronTicket: string | undefined;
      if (desktopBridge?.confirmProjectDeletion) {
        const nativeConfirm = await desktopBridge.confirmProjectDeletion({
          projectId: target.project.id,
          projectName: target.project.name,
          deleteCloud,
          moveLocalToTrash: effectiveMoveToTrash,
          title: t.nativeDialogTitle,
          message: target.project.name,
          detail: detailCopy,
          confirmLabel:
            !deleteCloud && !effectiveMoveToTrash
              ? t.confirmRemoveListBtn
              : t.confirmDeleteBtn,
          cancelLabel: t.cancelBtn,
        });
        if (!nativeConfirm.confirmed) {
          setSubmitting(false);
          return;
        }
        electronTicket = nativeConfirm.electronTicket;
      }

      const res = await studioApi.deleteProject(target.project.id, {
        confirmationToken: checkData.confirmationToken,
        ...(electronTicket ? { electronTicket } : {}),
        deleteCloud,
        moveLocalToTrash: effectiveMoveToTrash,
        keepLocalProject: deleteCloud && keepLocalProject,
        forceDirty,
      });

      onDeleted({
        target,
        localRemovedFromList: res.localRemovedFromList,
        cloudDeleted: res.cloudDeleted,
      });
    } catch (err) {
      const typedErr = err as Error & {
        code?: string;
        hazards?: readonly ProjectDeleteHazard[];
      };
      if (typedErr.code === "DELETE_SCOPE_UPGRADE_REQUIRED") {
        setScopeUpgradeRequired(true);
      } else if (typedErr.code === "CLOUD_ACTIVE_RUN") {
        setError(t.activeCloudRunError);
      } else if (typedErr.code === "DELETE_DIRTY_HAZARDS" && Array.isArray(typedErr.hazards)) {
        setExtraHazards(typedErr.hazards);
        setError(typedErr.message);
      } else {
        setError(typedErr.message || String(err));
      }
      // 单次确认令牌在首次请求已被消费，异常中断后自动重新签发新令牌以便用户重试
      if (target.kind === "local") {
        const refreshed = await studioApi
          .prepareProjectDeleteCheck(target.project.id)
          .catch(() => null);
        if (refreshed) {
          setCheckData(refreshed);
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const canSubmit =
    !loadingCheck &&
    !submitting &&
    !needsScopeNow &&
    (target.kind === "cloud-only" || Boolean(checkData)) &&
    (hazards.length === 0 || forceDirty);

  const primaryActionLabel = submitting
    ? t.deletingBtn
    : target.kind === "local" && !deleteCloud && !effectiveMoveToTrash && !keepLocalProject
      ? t.confirmRemoveListBtn
      : t.confirmDeleteBtn;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={target.kind === "cloud-only" ? t.titleCloudOnly : t.titleLocal}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className="w-full max-w-[520px] rounded-2xl border p-5 shadow-2xl"
        style={{
          backgroundColor: "var(--ui-bg-surface)",
          borderColor: "var(--ui-border-strong)",
          color: "var(--ui-text-primary)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className="inline-grid h-9 w-9 shrink-0 place-items-center rounded-xl"
              style={{
                backgroundColor: "rgba(239,68,68,0.14)",
                color: "var(--ui-danger)",
              }}
            >
              <Trash2 className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-[15px] font-semibold">
                {target.kind === "cloud-only" ? t.titleCloudOnly : t.titleLocal}
              </h3>
              <p
                className="max-w-[380px] truncate text-[12.5px]"
                style={{ color: "var(--ui-text-secondary)" }}
                title={projectName}
              >
                {projectName}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="inline-grid h-7 w-7 place-items-center rounded-md hover:bg-[var(--ui-bg-hover)] disabled:opacity-40"
            style={{ color: "var(--ui-text-muted)" }}
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="mt-4 space-y-3 text-[13px]">
          {loadingCheck ? (
            <div
              className="flex items-center gap-2 rounded-xl border px-3.5 py-3 text-[12.5px]"
              style={{
                borderColor: "var(--ui-border)",
                color: "var(--ui-text-muted)",
              }}
            >
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{t.loadingCheck}</span>
            </div>
          ) : null}

          {target.kind === "cloud-only" ? (
            <div
              className="rounded-xl border px-3.5 py-3 text-[12.5px] leading-relaxed"
              style={{
                backgroundColor: "var(--ui-bg-elevated)",
                borderColor: "var(--ui-border)",
                color: "var(--ui-text-secondary)",
              }}
            >
              {t.nativeDialogDetailCloudOnly}
            </div>
          ) : null}

          {target.kind === "local" && checkData ? (
            <>
              {/* 本地文件分级安全策略：外部连接目录绝不物理删除，受管目录可选移入系统回收站 */}
              {!checkData.isManagedWorkspace ? (
                <div
                  className="rounded-xl border px-3.5 py-3 text-[12.5px] leading-relaxed"
                  style={{
                    backgroundColor: "var(--ui-bg-elevated)",
                    borderColor: "var(--ui-border)",
                  }}
                >
                  <div className="flex items-center gap-1.5 font-medium">
                    <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                    <span>{t.externalFolderSafeNotice}</span>
                  </div>
                  <div
                    className="mt-1.5 break-all font-mono text-[11.5px]"
                    style={{ color: "var(--ui-text-muted)" }}
                  >
                    {checkData.workspacePath}
                  </div>
                </div>
              ) : !keepLocalProject ? (
                <label
                  className="flex cursor-pointer items-start gap-2.5 rounded-xl border px-3.5 py-3"
                  style={{
                    backgroundColor: "var(--ui-bg-elevated)",
                    borderColor: "var(--ui-border)",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={moveLocalToTrash}
                    onChange={(e) => setMoveLocalToTrash(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium">{t.managedTrashCheckbox}</div>
                    <div
                      className="mt-0.5 break-all font-mono text-[11px]"
                      style={{ color: "var(--ui-text-muted)" }}
                    >
                      {checkData.workspacePath}
                    </div>
                    <div
                      className="mt-1 text-[11.5px]"
                      style={{ color: "var(--ui-text-muted)" }}
                    >
                      {t.managedKeepOnDiskHint}
                    </div>
                  </div>
                </label>
              ) : null}

              {/* 云项目关联选项：默认绝不勾选删云端；若仅只读协作者则明确提示不删源云项目 */}
              {checkData.cloudProjectId ? (
                checkData.canDeleteCloud ? (
                  <div
                    className="space-y-2.5 rounded-xl border px-3.5 py-3"
                    style={{
                      backgroundColor: "var(--ui-bg-elevated)",
                      borderColor: deleteCloud ? "var(--ui-danger)" : "var(--ui-border)",
                    }}
                  >
                    <label className="flex cursor-pointer items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={deleteCloud}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setDeleteCloud(checked);
                          if (!checked) setKeepLocalProject(false);
                        }}
                        className="mt-0.5 h-4 w-4 shrink-0"
                      />
                      <span className="text-[12.5px] font-medium leading-snug">
                        {t.deleteCloudCheckbox}
                      </span>
                    </label>

                    {deleteCloud ? (
                      <label className="ml-6 flex cursor-pointer items-start gap-2 pt-1 text-[12px]">
                        <input
                          type="checkbox"
                          checked={keepLocalProject}
                          onChange={(e) => setKeepLocalProject(e.target.checked)}
                          className="mt-0.5 h-3.5 w-3.5 shrink-0"
                        />
                        <span style={{ color: "var(--ui-text-secondary)" }}>
                          {t.keepLocalOnlyCloudCheckbox}
                        </span>
                      </label>
                    ) : null}
                  </div>
                ) : (
                  <div
                    className="flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-[12px]"
                    style={{
                      borderColor: "var(--ui-border)",
                      color: "var(--ui-text-muted)",
                    }}
                  >
                    <Cloud className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{t.cloudReadOnlyNoDeleteHint}</span>
                  </div>
                )
              ) : null}
            </>
          ) : null}

          {/* 缺少 projects:delete 权限时的显式 PKCE 升级引导 */}
          {needsScopeNow ? (
            <div
              className="space-y-2.5 rounded-xl border px-3.5 py-3 text-[12.5px]"
              style={{
                borderColor: "var(--ui-warning)",
                backgroundColor: "var(--ui-bg-elevated)",
              }}
            >
              <div className="flex items-start gap-2" style={{ color: "var(--ui-warning)" }}>
                <KeyRound className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{t.scopeUpgradeNotice}</span>
              </div>
              <button
                type="button"
                disabled={upgradingScope}
                onClick={() => void handleUpgradeScope()}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: "var(--ui-accent)",
                  color: "var(--ui-accent-fg)",
                }}
              >
                {upgradingScope ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                <span>{upgradingScope ? t.scopeUpgradingBtn : t.scopeUpgradeBtn}</span>
              </button>
            </div>
          ) : null}

          {/* 五维未保存草稿 / 运行中任务 / 未提交 Git 改动拦截提示 */}
          {hazards.length > 0 ? (
            <div
              className="space-y-2 rounded-xl border px-3.5 py-3 text-[12px]"
              style={{
                borderColor: "var(--ui-warning)",
                backgroundColor: "var(--ui-bg-elevated)",
              }}
            >
              <div
                className="flex items-center gap-1.5 font-semibold"
                style={{ color: "var(--ui-warning)" }}
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{t.hazardsWarningTitle}</span>
              </div>
              <ul
                className="max-h-28 list-disc space-y-1 overflow-y-auto pl-4 font-mono text-[11px]"
                style={{ color: "var(--ui-text-secondary)" }}
              >
                {hazards.map((h, idx) => (
                  <li key={`${h.kind}-${idx}`}>{h.detail}</li>
                ))}
              </ul>
              <label className="flex cursor-pointer items-center gap-2 pt-1 font-medium">
                <input
                  type="checkbox"
                  checked={forceDirty}
                  onChange={(e) => setForceDirty(e.target.checked)}
                  className="h-3.5 w-3.5"
                />
                <span>{t.forceDirtyCheckbox}</span>
              </label>
            </div>
          ) : null}

          {error ? (
            <div
              className="rounded-xl border px-3.5 py-2.5 text-[12px] leading-relaxed"
              style={{
                borderColor: "var(--ui-danger)",
                color: "var(--ui-danger)",
                backgroundColor: "var(--ui-bg-elevated)",
              }}
            >
              {error}
            </div>
          ) : null}
        </div>

        <footer className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="rounded-lg border px-3.5 py-1.5 text-[12.5px] font-medium hover:bg-[var(--ui-bg-hover)] disabled:opacity-40"
            style={{
              borderColor: "var(--ui-border)",
              color: "var(--ui-text-secondary)",
            }}
          >
            {t.cancelBtn}
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => void handleConfirmDelete()}
            className="inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-[12.5px] font-semibold text-white disabled:opacity-40"
            style={{ backgroundColor: "var(--ui-danger)" }}
          >
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>{primaryActionLabel}</span>
          </button>
        </footer>
      </div>
    </div>
  );
}
