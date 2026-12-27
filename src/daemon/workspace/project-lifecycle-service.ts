// 项目生命周期治理与七步分级安全删除协调器（ProjectLifecycleService）
// 核心安全与一致性保障（对齐 Claude Opus 独立复审 v2.0 规范）：
// 1. 绝不向任何 MCP / CLI Agent 暴露删除能力；仅接受前端经单次预检确认令牌（及桌面端主进程原生确认签名票据）发起的请求；
// 2. 重命名携带 lastSyncedTitle 基准校验防离线旧标题盲目覆盖；置顶（pinnedAt）双向同步；
// 3. 七步安全删除顺序：预检五类脏状态 -> （仅删云保留本地时）预热画布媒体入本地 CAS -> 置 syncState="deleting" 并递增代次停同步 ->
//    **先调用云端 DELETE（遇 409 活跃任务无损恢复，不丢本地入口；遇缺少 projects:delete Scope 引导升级授权）** ->
//    解除本机关联绑定 -> 停止预览释放句柄 -> 严格 realpath 校验受管目录移入系统回收站（Windows 占用失败时保留列表条目，严禁降级 rm -rf）。

import { execFile } from "node:child_process";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, realpath, rename } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { DESKTOP_DELETE_PROJECT_SCOPE } from "../../shared/cloud-v2-contract.js";
import {
  resolveProjectCloudId,
  type ProjectDeleteCheckResponse,
  type ProjectDeleteHazard,
  type ProjectDeleteRequest,
  type ProjectDeleteResponse,
  type ProjectPreferredView,
  type ProjectState,
} from "../../shared/contracts.js";
import type { ConversationService } from "../agent/conversation-service.js";
import type { CanvasWorkspaceService } from "../canvas/canvas-service.js";
import type { GodotPreviewManager } from "../godot/godot-service.js";
import type { GameDesignerService } from "../meowa-cloud/game-designer-service.js";
import type { LocalFirstCloudSyncEngine } from "../meowa-cloud/local-first-sync.js";
import type { MeowaCloudAuthManager } from "../meowa-cloud/pkce-auth.js";
import {
  CloudHttpError,
  CloudProjectDeleteActiveRunError,
  type MeowaCloudV2Client,
} from "../meowa-cloud/v2-client.js";
import type { WebPreviewManager } from "../web-preview/web-preview-service.js";
import type { ProjectRegistry } from "./projects.js";

const execFileAsync = promisify(execFile);
const DELETE_CONFIRMATION_TTL_MS = 2 * 60 * 1000;

export class ProjectLifecycleError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode: number,
    public readonly extra?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.name = "ProjectLifecycleError";
  }
}

interface PendingDeleteConfirmation {
  readonly token: string;
  readonly projectId: string;
  readonly expiresAt: number;
}

/** 验证由 Electron 主进程原生确认框使用一次性共享密钥签发的删除授权票据 */
export function verifyElectronDeleteTicket(params: {
  readonly ticket: string;
  readonly secret: string;
  readonly expectedProjectId: string;
  readonly expectedDeleteCloud: boolean;
  readonly expectedMoveLocalToTrash: boolean;
}): boolean {
  const parts = params.ticket.split(".");
  if (parts.length !== 2) return false;
  const [payloadB64, sigHex] = parts;
  if (!payloadB64 || !sigHex) return false;

  const expectedSig = createHmac("sha256", params.secret).update(payloadB64, "ascii").digest("hex");
  const actualBuf = Buffer.from(sigHex, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    return false;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
      projectId?: string;
      deleteCloud?: boolean;
      moveLocalToTrash?: boolean;
      exp?: number;
    };
    if (typeof parsed.exp !== "number" || Date.now() > parsed.exp) return false;
    if (parsed.projectId !== params.expectedProjectId) return false;
    if (Boolean(parsed.deleteCloud) !== params.expectedDeleteCloud) return false;
    if (Boolean(parsed.moveLocalToTrash) !== params.expectedMoveLocalToTrash) return false;
    return true;
  } catch {
    return false;
  }
}

/** 供 Electron 主进程签发一次性删除授权票据的对称构造函数 */
export function signElectronDeleteTicket(params: {
  readonly secret: string;
  readonly projectId: string;
  readonly deleteCloud: boolean;
  readonly moveLocalToTrash: boolean;
  readonly ttlMs?: number;
}): string {
  const payload = {
    projectId: params.projectId,
    deleteCloud: params.deleteCloud,
    moveLocalToTrash: params.moveLocalToTrash,
    exp: Date.now() + (params.ttlMs ?? 60_000),
    nonce: randomBytes(8).toString("hex"),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sigHex = createHmac("sha256", params.secret).update(payloadB64, "ascii").digest("hex");
  return `${payloadB64}.${sigHex}`;
}

export class ProjectLifecycleService {
  readonly #pendingConfirmations = new Map<string, PendingDeleteConfirmation>();
  readonly #fallbackTrashDir: string;

  constructor(
    private readonly opts: {
      readonly dataDirectory: string;
      readonly projects: ProjectRegistry;
      readonly auth: MeowaCloudAuthManager;
      readonly cloudClient: MeowaCloudV2Client;
      readonly localFirstSync: LocalFirstCloudSyncEngine;
      readonly canvasService: CanvasWorkspaceService;
      readonly conversations: ConversationService;
      readonly gameDesigner: GameDesignerService;
      readonly godotPreviews: GodotPreviewManager;
      readonly webPreviews: WebPreviewManager;
      /** 若由 Electron 主进程注入了一次性票据签名密钥，非开发态强制要求 electronTicket */
      readonly electronDeleteTicketSecret?: string;
      /** 将受管工作区目录安全移入操作系统回收站的回调（默认在非 Electron 无头模式下迁入隔离 .trash 目录，绝不 rm -rf） */
      readonly moveDirectoryToOsTrash?: (realDirPath: string) => Promise<void>;
    },
  ) {
    this.#fallbackTrashDir = path.join(opts.dataDirectory, ".trash");
  }

  /**
   * 更新本地项目名称、置顶或视图偏好，并在已绑定且非只读时双向同步至云端 PATCH /api/projects/:id
   */
  async updateProjectMetadata(
    projectId: string,
    patch: {
      readonly name?: string;
      readonly pinnedAt?: number | null;
      readonly preferredView?: ProjectPreferredView;
      readonly forceTitleOverwrite?: boolean;
    },
  ): Promise<{ readonly project: ProjectState; readonly cloudSynced: boolean }> {
    const project = this.opts.projects.require(projectId);
    const cleanName = patch.name !== undefined ? patch.name.trim().slice(0, 200) : undefined;
    if (patch.name !== undefined && !cleanName) {
      throw new ProjectLifecycleError("INVALID_PROJECT_NAME", "项目名称不能为空。", 400);
    }

    const cloudProjectId = resolveProjectCloudId(project);
    let nextBinding = project.cloudBinding;
    let cloudSynced = false;

    const canSyncToCloud =
      Boolean(cloudProjectId) &&
      Boolean(this.opts.auth.getAccessToken()) &&
      (!project.cloudBinding ||
        (project.cloudBinding.syncState === "active" &&
          project.cloudBinding.cloudOrigin.replace(/\/+$/u, "") ===
            this.opts.auth.getCloudBaseUrl().replace(/\/+$/u, "") &&
          this.opts.auth.matchesAccountIdentity(project.cloudBinding.accountId)));

    if (canSyncToCloud && cloudProjectId && (cleanName !== undefined || patch.pinnedAt !== undefined)) {
      const confirmed = this.opts.localFirstSync.getConfirmedRemoteAccess(cloudProjectId);
      if (!confirmed?.readOnly) {
        // 重命名冲突保护：若保存过 lastSyncedTitle，检查网页端是否已被改成了另一个新名字
        if (
          cleanName !== undefined &&
          cleanName !== project.name &&
          project.cloudBinding?.lastSyncedTitle &&
          !patch.forceTitleOverwrite
        ) {
          const detail = await this.opts.cloudClient
            .getCloudCanvasProjectDetail(cloudProjectId)
            .catch(() => null);
          if (
            detail &&
            !detail.readOnly &&
            detail.title !== project.cloudBinding.lastSyncedTitle &&
            detail.title !== cleanName
          ) {
            throw new ProjectLifecycleError(
              "REMOTE_TITLE_CONFLICT",
              `云端项目标题已在网页端更新为「${detail.title}」，请确认是否覆盖。`,
              409,
              { remoteTitle: detail.title },
            );
          }
          if (detail?.readOnly) {
            // 远端只读时只改本地显示名，不发 PATCH
          } else {
            await this.opts.cloudClient.patchCloudProjectMeta(cloudProjectId, {
              ...(cleanName !== undefined
                ? { title: cleanName, projectTitleSource: "manual" as const }
                : {}),
              ...(patch.pinnedAt !== undefined ? { pinnedAt: patch.pinnedAt } : {}),
            });
            cloudSynced = true;
          }
        } else {
          await this.opts.cloudClient
            .patchCloudProjectMeta(cloudProjectId, {
              ...(cleanName !== undefined
                ? { title: cleanName, projectTitleSource: "manual" as const }
                : {}),
              ...(patch.pinnedAt !== undefined ? { pinnedAt: patch.pinnedAt } : {}),
            })
            .then(() => {
              cloudSynced = true;
            })
            .catch((err) => {
              // 403 只读或离线时不阻断本地元数据修改
              if (err instanceof CloudHttpError && (err.status === 403 || err.status === 404)) {
                return;
              }
              throw err;
            });
        }

        if (cloudSynced && cleanName !== undefined && nextBinding) {
          nextBinding = {
            ...nextBinding,
            lastSyncedTitle: cleanName,
          };
        }
      }
    }

    const updated = await this.opts.projects.updateProject(project.id, {
      ...(cleanName !== undefined ? { name: cleanName } : {}),
      ...(patch.pinnedAt !== undefined ? { pinnedAt: patch.pinnedAt } : {}),
      ...(patch.preferredView !== undefined ? { preferredView: patch.preferredView } : {}),
      ...(nextBinding ? { cloudBinding: nextBinding } : {}),
    });

    if (cloudSynced) {
      void this.opts.localFirstSync
        .listCloudProjectsLocalFirst({ forceRefresh: true })
        .catch(() => undefined);
    }

    return { project: updated, cloudSynced };
  }

  /**
   * 针对首页尚未在本地打开为工作区的纯云项目：支持重命名与置顶（PATCH /api/projects/:cloudProjectId）
   */
  async updateUnopenedCloudProjectMeta(
    cloudProjectId: string,
    patch: { readonly title?: string; readonly pinnedAt?: number | null },
  ): Promise<{ readonly id: string; readonly title: string; readonly pinnedAt: number | null }> {
    const res = await this.opts.cloudClient.patchCloudProjectMeta(cloudProjectId, {
      ...(patch.title !== undefined
        ? { title: patch.title, projectTitleSource: "manual" as const }
        : {}),
      ...(patch.pinnedAt !== undefined ? { pinnedAt: patch.pinnedAt } : {}),
    });
    await this.opts.localFirstSync
      .listCloudProjectsLocalFirst({ forceRefresh: true })
      .catch(() => undefined);
    return res;
  }

  /**
   * 针对首页尚未在本地打开的纯云项目执行安全删除（同样校验 projects:delete Scope 与 409 活跃任务保护）
   */
  async deleteUnopenedCloudProject(cloudProjectId: string): Promise<{ readonly deleted: true }> {
    if (!this.opts.auth.hasScope(DESKTOP_DELETE_PROJECT_SCOPE)) {
      throw new ProjectLifecycleError(
        "DELETE_SCOPE_UPGRADE_REQUIRED",
        "当前桌面登录凭证尚未授予删除云端项目权限（projects:delete），请重新授权升级后再试。",
        403,
      );
    }
    try {
      await this.opts.cloudClient.deleteCloudProject(cloudProjectId);
    } catch (err) {
      if (err instanceof CloudProjectDeleteActiveRunError) {
        throw new ProjectLifecycleError("CLOUD_ACTIVE_RUN", err.message, 409, {
          ...(err.activeJobId ? { activeJobId: err.activeJobId } : {}),
        });
      }
      throw err;
    }
    await this.opts.projects.unbindCloudProjectFromAll(
      cloudProjectId,
      this.opts.auth.getCloudBaseUrl(),
    );
    await this.opts.localFirstSync.purgeDeletedCloudProjectCache(cloudProjectId);
    return { deleted: true };
  }

  /**
   * 步骤 1：删除前五维脏状态预检、受管路径校验与签发短效单次确认令牌
   */
  async prepareProjectDeleteCheck(projectId: string): Promise<ProjectDeleteCheckResponse> {
    this.#gcExpiredTokens();
    const project = this.opts.projects.require(projectId);
    const [isManagedWorkspace, hazards] = await Promise.all([
      this.opts.projects.isManagedWorkspacePath(project.workspacePath),
      this.#collectDeleteHazards(project),
    ]);

    const cloudProjectId = resolveProjectCloudId(project);
    let canDeleteCloud = false;
    let requiresDeleteScopeUpgrade = false;

    if (cloudProjectId && this.opts.auth.getAccessToken()) {
      const bindingMatchesAccount =
        !project.cloudBinding ||
        (project.cloudBinding.cloudOrigin.replace(/\/+$/u, "") ===
          this.opts.auth.getCloudBaseUrl().replace(/\/+$/u, "") &&
          this.opts.auth.matchesAccountIdentity(project.cloudBinding.accountId) &&
          project.cloudBinding.syncState !== "unavailable");

      if (bindingMatchesAccount) {
        let confirmed = this.opts.localFirstSync.getConfirmedRemoteAccess(cloudProjectId);
        if (!confirmed) {
          await this.opts.localFirstSync
            .fetchOrLoadNormalizedCloudBoard(cloudProjectId, {
              forceRemote: true,
              warmAllMedia: false,
            })
            .catch(() => null);
          confirmed = this.opts.localFirstSync.getConfirmedRemoteAccess(cloudProjectId);
        }
        canDeleteCloud = confirmed ? confirmed.accessRole === "owner" : true;
        if (canDeleteCloud && !this.opts.auth.hasScope(DESKTOP_DELETE_PROJECT_SCOPE)) {
          requiresDeleteScopeUpgrade = true;
        }
      }
    }

    const token = `del_${randomBytes(24).toString("base64url")}`;
    this.#pendingConfirmations.set(token, {
      token,
      projectId: project.id,
      expiresAt: Date.now() + DELETE_CONFIRMATION_TTL_MS,
    });

    return {
      projectId: project.id,
      projectName: project.name,
      origin: project.origin,
      isManagedWorkspace: project.origin !== "opened" && isManagedWorkspace,
      workspacePath: project.workspacePath,
      ...(cloudProjectId ? { cloudProjectId } : {}),
      canDeleteCloud,
      requiresDeleteScopeUpgrade,
      hazards,
      confirmationToken: token,
    };
  }

  /**
   * 步骤 2~7：执行分级安全删除编排（先删云端保 409 可恢复性，再安全移入回收站或仅移除列表）
   */
  async executeSafeProjectDelete(
    projectId: string,
    req: ProjectDeleteRequest,
  ): Promise<ProjectDeleteResponse> {
    this.#gcExpiredTokens();
    const project = this.opts.projects.require(projectId);

    const pending = this.#pendingConfirmations.get(req.confirmationToken);
    if (!pending || pending.projectId !== project.id || Date.now() > pending.expiresAt) {
      throw new ProjectLifecycleError(
        "INVALID_CONFIRMATION_TOKEN",
        "删除确认凭证无效或已过期，请重新发起删除确认。",
        403,
      );
    }

    if (this.opts.electronDeleteTicketSecret) {
      if (
        !req.electronTicket ||
        !verifyElectronDeleteTicket({
          ticket: req.electronTicket,
          secret: this.opts.electronDeleteTicketSecret,
          expectedProjectId: project.id,
          expectedDeleteCloud: req.deleteCloud,
          expectedMoveLocalToTrash: req.moveLocalToTrash,
        })
      ) {
        throw new ProjectLifecycleError(
          "INVALID_ELECTRON_DELETE_TICKET",
          "缺少桌面宿主主进程签发的原生删除授权票据。",
          403,
        );
      }
    }

    if (!req.forceDirty) {
      const latestHazards = await this.#collectDeleteHazards(project);
      if (latestHazards.length > 0) {
        throw new ProjectLifecycleError(
          "DELETE_DIRTY_HAZARDS",
          "检测到未保存的修改或运行中的任务，请先保存/停止或确认强制继续。",
          409,
          { hazards: latestHazards },
        );
      }
    }

    const cloudProjectId = resolveProjectCloudId(project);
    const previousBinding = project.cloudBinding;
    let cloudDeleted = false;

    // 若用户选择「仅删云端、保留本地工程」，先将主画布引用的全部云端媒体下载固化至本地 CAS，防止删云后缺图
    if (req.deleteCloud && req.keepLocalProject && cloudProjectId) {
      await this.opts.localFirstSync.ensureBoardMediaCachedLocally(project, "main");
    }

    // 持久化 syncState="deleting" 并递增同步代次，立即中止待发定时器并等待在途请求收敛
    if (cloudProjectId) {
      if (previousBinding) {
        await this.opts.projects.updateProject(project.id, {
          cloudBinding: { ...previousBinding, syncState: "deleting" },
          silentTimestamp: true,
        });
      }
      await this.opts.localFirstSync.cancelAndAwaitInFlightSync(project.id);
    }

    // 先执行云端删除（若遇 409 活跃任务或缺少 Scope，本地目录完好无损，直接恢复状态并提示用户）
    if (req.deleteCloud && cloudProjectId) {
      if (!this.opts.auth.hasScope(DESKTOP_DELETE_PROJECT_SCOPE)) {
        if (previousBinding) {
          await this.opts.projects.updateProject(project.id, {
            cloudBinding: previousBinding,
            silentTimestamp: true,
          });
        }
        throw new ProjectLifecycleError(
          "DELETE_SCOPE_UPGRADE_REQUIRED",
          "当前桌面登录凭证尚未包含删除云项目权限（projects:delete），请重新授权后再试。",
          403,
        );
      }

      try {
        await this.opts.cloudClient.deleteCloudProject(cloudProjectId);
        cloudDeleted = true;
      } catch (err) {
        if (err instanceof CloudProjectDeleteActiveRunError) {
          if (previousBinding) {
            await this.opts.projects.updateProject(project.id, {
              cloudBinding: previousBinding,
              silentTimestamp: true,
            });
          }
          throw new ProjectLifecycleError("CLOUD_ACTIVE_RUN", err.message, 409, {
            ...(err.activeJobId ? { activeJobId: err.activeJobId } : {}),
          });
        }
        // 网络超时或 5xx 时保持 syncState="deleting"，不删本地文件，允许用户稍后用新确认票据重试
        throw err;
      }

      await this.opts.projects.unbindCloudProjectFromAll(
        cloudProjectId,
        this.opts.auth.getCloudBaseUrl(),
      );
      await this.opts.localFirstSync.purgeDeletedCloudProjectCache(cloudProjectId);
    }

    // 确认消费单次令牌
    this.#pendingConfirmations.delete(req.confirmationToken);

    // 若用户仅删除云项目并保留本地工程：剥离 main.json 上的云绑定字段并直接返回
    if (req.keepLocalProject) {
      const latestProj = this.opts.projects.require(project.id);
      const mainBoard = await this.opts.canvasService.getBoard(latestProj, "main");
      const {
        cloudProjectId: _cid,
        cloudRevision: _crev,
        ...cleanMain
      } = mainBoard;
      await this.opts.canvasService.saveBoard(
        latestProj,
        { ...cleanMain, cloudSyncState: "local-only" },
        "__internal_sync__",
      );
      return {
        ok: true,
        cloudDeleted,
        localRemovedFromList: false,
        localMovedToTrash: false,
      };
    }

    // 停止该项目可能正在运行的 Godot / Web 预览子进程，释放 Windows 目录文件句柄
    await Promise.allSettled([
      this.opts.godotPreviews.stopPreview(project.id),
      this.opts.webPreviews.stopPreview(project.id),
    ]);

    const isManaged =
      project.origin !== "opened" &&
      (await this.opts.projects.isManagedWorkspacePath(project.workspacePath));
    let localMovedToTrash = false;

    if (isManaged && req.moveLocalToTrash && existsSync(project.workspacePath)) {
      const realWorkspace = await realpath(project.workspacePath);
      try {
        if (this.opts.moveDirectoryToOsTrash) {
          await this.opts.moveDirectoryToOsTrash(realWorkspace);
        } else {
          await mkdir(this.#fallbackTrashDir, { recursive: true });
          const trashDest = path.join(
            this.#fallbackTrashDir,
            `${path.basename(realWorkspace)}_${Date.now().toString(36)}`,
          );
          await rename(realWorkspace, trashDest);
        }
        localMovedToTrash = true;
      } catch (err) {
        // Windows 文件被外部 Godot 编辑器等占用时保留本地项目列表条目，绝不降级为 rm -rf 物理强删！
        throw new ProjectLifecycleError(
          "LOCAL_TRASH_BUSY",
          `无法将工作区移入回收站（可能正被外部编辑器或进程占用）：${err instanceof Error ? err.message : String(err)}`,
          409,
        );
      }
    }

    await this.opts.projects.removeProjectRecord(project.id);
    return {
      ok: true,
      cloudDeleted,
      localRemovedFromList: true,
      localMovedToTrash,
    };
  }

  /** 将已处于 unavailable 状态的绑定项目显式解绑转为纯本地项目，或重新创建并绑定新云项目 */
  async recoverUnavailableCloudBinding(
    projectId: string,
    action: "convert-to-local" | "recreate-cloud",
  ): Promise<ProjectState> {
    const project = this.opts.projects.require(projectId);
    await this.opts.localFirstSync.cancelAndAwaitInFlightSync(project.id);
    const updatedLocal = await this.opts.projects.updateProject(project.id, {
      cloudBinding: null,
    });
    const mainBoard = await this.opts.canvasService.getBoard(updatedLocal, "main");
    const { cloudProjectId: _oldId, cloudRevision: _oldRev, ...cleanBoard } = mainBoard;
    await this.opts.canvasService.saveBoard(
      updatedLocal,
      { ...cleanBoard, cloudSyncState: "local-only" },
      "__internal_sync__",
    );

    if (action === "convert-to-local") {
      return updatedLocal;
    }

    const rebound = await this.opts.localFirstSync.ensureLazyCloudProjectBinding(updatedLocal.id);
    await this.opts.localFirstSync.syncBoardToCloudNow(rebound, "main");
    return this.opts.projects.require(rebound.id);
  }

  async #collectDeleteHazards(project: ProjectState): Promise<readonly ProjectDeleteHazard[]> {
    const hazards: ProjectDeleteHazard[] = [];

    for (const draft of this.opts.canvasService.listActiveDrafts(project.id)) {
      hazards.push({
        kind: draft.kind,
        detail: `${draft.targetPath}: ${draft.description}`,
      });
    }

    const convs = await this.opts.conversations.listConversations(project.id).catch(() => []);
    for (const c of convs) {
      if (c.status === "running") {
        hazards.push({
          kind: "active-agent-turn",
          detail: `本地编程对话「${c.title}」正在执行中`,
        });
      }
    }

    const gdState = await this.opts.gameDesigner.getState(project).catch(() => null);
    if (gdState?.running) {
      hazards.push({
        kind: "active-planner-run",
        detail: "策划 Agent 正在运行中",
      });
    }

    if (existsSync(path.join(project.workspacePath, ".git"))) {
      try {
        const { stdout } = await execFileAsync(
          "git",
          ["-C", project.workspacePath, "status", "--porcelain"],
          { timeout: 2_500, windowsHide: true },
        );
        const lines = stdout
          .split(/\r?\n/u)
          .map((l) => l.trim())
          .filter(Boolean);
        if (lines.length > 0) {
          hazards.push({
            kind: "git-uncommitted",
            detail: `工作区存在 ${String(lines.length)} 处未提交的 Git 修改`,
          });
        }
      } catch {
        // 本机未装 git 或非标准仓库时静默跳过
      }
    }

    return hazards;
  }

  #gcExpiredTokens(): void {
    const now = Date.now();
    for (const [k, item] of this.#pendingConfirmations.entries()) {
      if (now > item.expiresAt) {
        this.#pendingConfirmations.delete(k);
      }
    }
  }
}
