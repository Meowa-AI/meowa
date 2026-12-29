// 主画布 V2 生图同步写入云端 ChatThread 与原子闭合 ProjectCanvasJobOutput 账本的七步断点可恢复协调器
// 严格遵循 Claude Opus 交叉复审 v2.0 架构铁律：
// 1. 作用域硬隔离：仅 `boardId === "main"`（且当前账号为 owner、syncState === "active"）写云端聊天记录与账本；
//    非 main 子画布任务保持 `project_id = null` 纯本地执行，绝不污染网页端主画布恢复账本；
// 2. 终态消息单一职责：客户端仅幂等写 `role = "user"` 请求消息，终态 `role = "model"` 回复 100% 交由后端 TerminalMessageOutbox 自动生成；
// 3. 零重复资产与原子闭账本：产物字节仅下载封存入本地 CAS（绝不二次调 `/api/project-assets` 上传），
//    直接调 `POST /api/projects/:id/canvas/outputs/materialize` 一步原子完成「追加云画布节点 + 账本置 materialized」，
//    并按 `(jobId, outputKey)` 收敛服务端返回的权威节点 ID，彻底杜绝双份资产与双份节点；
// 4. 全步骤持久化状态机：`planned -> inputs_ready -> message_posted -> submitted -> terminal -> cached -> materialized`，
//    任意步骤强杀重启 Daemon 均可从断点幂等续跑收敛。

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  CanonicalCanvasBoard,
  CanonicalCanvasElement,
} from "../../shared/canvas-contract.js";
import type {
  AssetLinkRecord,
  CanvasV2OperationRecord,
  CloudCreativeMessageView,
  CloudCreativeThreadSummary,
  MeowaV2WorkflowKind,
} from "../../shared/cloud-v2-contract.js";
import { resolveProjectCloudId, type ProjectState } from "../../shared/contracts.js";
import type { RuntimeEventBus } from "../../shared/events.js";
import type { CanvasWorkspaceService } from "../canvas/canvas-service.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import {
  computeSha256Hex,
  type WorkspaceWriteCoordinator,
} from "../workspace/write-coordinator.js";
import type { AssetMaterializer } from "./asset-materializer.js";
import { normalizeWebCanvasToCanonical } from "./cloud-canvas-normalizer.js";
import type { LocalFirstCloudSyncEngine } from "./local-first-sync.js";
import type { MeowaCloudAuthManager } from "./pkce-auth.js";
import { CloudHttpError, type MeowaCloudV2Client } from "./v2-client.js";

const MIME_TO_EXT: Readonly<Record<string, string>> = {
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/jpeg": ".jpg",
  "audio/ogg": ".ogg",
  "audio/wav": ".wav",
  "audio/mpeg": ".mp3",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "application/zip": ".zip",
};

const WORKFLOW_DEFAULT_PROMPT_LABELS: Readonly<Record<MeowaV2WorkflowKind, string>> = {
  "image-generate": "Generate game art asset",
  "pixel-template": "Generate pixel art from template",
  "pixel-general": "Generate pixel art scene or sprite",
  "pixel-asset-pack": "Generate pixel art asset pack",
  pixelate: "Convert image to crisp pixel art",
  "pixel-exact-generate": "Generate exact-size pixel sprite",
  "hd-template": "Generate HD character or prop",
  "image-edit": "Edit selected image",
  "image-layer-split": "Split image into editable layers",
  "character-multi-view": "Generate character multi-view turnaround",
  "asset-clone": "Generate consistent style variant",
  "remove-background": "Remove background from sprite",
  "normal-map": "Generate 2D normal map",
  "seamless-loop": "Make seamless looping texture",
  "ui-generate": "Generate game UI layout or assets",
  "map-tileset": "Generate seamless terrain tileset",
  "map-texture": "Generate seamless tileable texture",
  "map-isometric": "Generate pixel isometric tiles",
  "map-hd-isometric": "Generate HD isometric tiles",
  "image-expand": "Expand canvas image seamlessly",
  "animate-v1": "Generate sprite frame animation",
  "spine-template": "Generate 2D skeletal character",
  "spine-reskin": "Reskin 2D skeletal character",
  "sfx-generate": "Generate sound effect",
  "music-generate": "Generate background music",
  "tts-generate": "Generate voice line",
};

interface PersistedCanvasV2OperationsFile {
  readonly version: 1;
  readonly operations: readonly CanvasV2OperationRecord[];
  /** 用户在任务尚未完成物化前已在本地主动删除的占位/目标元素 ID 集合 */
  readonly deletedTargetElementIds: readonly string[];
}

export interface RunCanvasV2WorkflowInput {
  readonly projectId: string;
  readonly boardId?: string;
  readonly workflow: MeowaV2WorkflowKind;
  readonly payload?: Record<string, unknown>;
  readonly promptText?: string;
  readonly localInputPath?: string;
  /** 从当前画布拖拽或勾选的参考图片节点 ID（主图自动映射为 source_asset_id 或全部映射为 reference_asset_ids） */
  readonly referenceElementIds?: readonly string[];
  readonly targetSubdir?: string;
  readonly baseFilename?: string;
  readonly worldX?: number;
  readonly worldY?: number;
  /** 可选由调用方传入稳定幂等 operationId，未传时自动生成 */
  readonly operationId?: string;
  readonly signal?: AbortSignal;
}

export interface RunCanvasV2WorkflowResult {
  readonly mode: "cloud-synced-main" | "local-only-subboard";
  readonly operationId: string;
  readonly jobId?: string;
  readonly requestMessageId?: string;
  readonly threadId?: string;
  readonly files: readonly AssetLinkRecord[];
  readonly board: CanonicalCanvasBoard;
}

export class CanvasV2TaskCoordinator {
  readonly #storePath: string;
  #operations = new Map<string, CanvasV2OperationRecord>();
  #deletedTargetElementIds = new Set<string>();
  readonly #inFlightOps = new Map<string, Promise<RunCanvasV2WorkflowResult>>();
  /** 按本地项目串行化首次建项与解析 global 线程，防止并发批量生图创建重复云项目或重复线程 */
  readonly #planningLocks = new Map<string, Promise<unknown>>();
  /** 串行化本地操作账本写盘队列，避免 Windows 下并发删元素触发 rename EPERM 并遗留 .tmp 文件 */
  #persistQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly opts: {
      readonly dataDirectory: string;
      readonly projects: ProjectRegistry;
      readonly auth: MeowaCloudAuthManager;
      readonly cloudClient: MeowaCloudV2Client;
      readonly localFirstSync: LocalFirstCloudSyncEngine;
      readonly materializer: AssetMaterializer;
      readonly canvasService: CanvasWorkspaceService;
      readonly coordinator: WorkspaceWriteCoordinator;
      readonly events: RuntimeEventBus;
      readonly onWorkspaceMutated?: (
        projectId: string,
        writtenPaths: readonly string[],
      ) => Promise<void> | void;
    },
  ) {
    this.#storePath = path.join(opts.dataDirectory, "canvas-v2-operations.json");
  }

  async load(): Promise<void> {
    try {
      const raw = JSON.parse(
        await readFile(this.#storePath, "utf8"),
      ) as Partial<PersistedCanvasV2OperationsFile>;
      if (raw.version !== 1) return;
      for (const op of raw.operations ?? []) {
        if (op && typeof op.operationId === "string") {
          this.#operations.set(op.operationId, op);
        }
      }
      for (const delId of raw.deletedTargetElementIds ?? []) {
        if (typeof delId === "string" && delId.trim()) {
          this.#deletedTargetElementIds.add(delId.trim());
        }
      }
    } catch {
      // 首次启动尚无持久化状态文件
    }
  }

  listOperations(localProjectId?: string): readonly CanvasV2OperationRecord[] {
    const all = [...this.#operations.values()];
    const filtered = localProjectId
      ? all.filter((o) => o.localProjectId === localProjectId)
      : all;
    return filtered.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** 当用户在画布上删除了一个正在生成中的目标节点时记录该 ID，使任务终态后推进账本至 deleted 而非复活上画布 */
  async markPendingTargetElementDeleted(elementId: string): Promise<void> {
    const clean = elementId.trim();
    if (!clean) return;
    this.#deletedTargetElementIds.add(clean);
    await this.#persist();
  }

  /** 守护进程启动或重连账号后，自动扫描未终结的主画布 V2 操作并从持久化断点幂等续跑 */
  recoverInFlightOperationsInBackground(): void {
    if (!this.opts.auth.getAccessToken()) return;
    for (const op of this.#operations.values()) {
      if (
        op.stage === "materialized" ||
        op.stage === "deleted" ||
        op.stage === "failed"
      ) {
        continue;
      }
      if (this.#inFlightOps.has(op.operationId)) continue;
      if (
        op.cloudOrigin.replace(/\/+$/u, "") !==
          this.opts.auth.getCloudBaseUrl().replace(/\/+$/u, "") ||
        !this.opts.auth.matchesAccountIdentity(op.accountId)
      ) {
        continue;
      }
      const project = this.opts.projects.get(op.localProjectId);
      if (!project) continue;
      void this.#resumePersistedOperation(project, op).catch(() => undefined);
    }
  }

  /**
   * 从画布发起 V2 AI 生图/加工任务：
   * - `boardId !== "main"`：走本地隔离模式，不传 `project_id`，不写云端 `ChatThread`；
   * - `boardId === "main"`：执行七步持久化状态机，同步写入云端 `ChatThread` 并通过 `outputs/materialize` 原子闭合账本。
   */
  async runCanvasV2Workflow(input: RunCanvasV2WorkflowInput): Promise<RunCanvasV2WorkflowResult> {
    const boardId = (input.boardId ?? "main").replace(/[^a-zA-Z0-9_-]/gu, "") || "main";
    const operationId = (input.operationId?.trim() || `cv2_${randomUUID().replace(/-/gu, "")}`).slice(
      0,
      96,
    );

    const existingFlight = this.#inFlightOps.get(operationId);
    if (existingFlight) return existingFlight;

    const project = this.opts.projects.require(input.projectId);

    // 分支 A：非 main 子画布 —— 严格保持 local-only，不传 project_id/thread_id，不写云端聊天记录
    if (boardId !== "main") {
      const localTask = this.#runLocalOnlySubBoardWorkflow(project, boardId, operationId, input);
      this.#inFlightOps.set(operationId, localTask);
      return localTask.finally(() => {
        this.#inFlightOps.delete(operationId);
      });
    }

    // 分支 B：main 主画布 —— 执行七步可恢复云端协同状态机
    const cloudTask = (async (): Promise<RunCanvasV2WorkflowResult> => {
      let op = this.#operations.get(operationId);
      if (!op) {
        op = await this.#planMainBoardOperation(project, operationId, input);
      }
      const latestProj = this.opts.projects.require(project.id);
      return this.#resumePersistedOperation(latestProj, op, input);
    })();

    this.#inFlightOps.set(operationId, cloudTask);
    return cloudTask.finally(() => {
      this.#inFlightOps.delete(operationId);
    });
  }

  /**
   * 读取绑定云项目的只读创作线程与消息记录（供双轨会话面板「云画布记录」展示，自动关联本地 CAS 0ms 缩略图）
   */
  async listCloudCreativeRecords(
    project: ProjectState,
    options?: { readonly threadId?: string; readonly afterSeq?: number; readonly limit?: number },
  ): Promise<{
    readonly cloudProjectId: string | null;
    readonly threads: readonly CloudCreativeThreadSummary[];
    readonly activeThreadId: string | null;
    readonly messages: readonly CloudCreativeMessageView[];
    readonly nextAfterSeq: number | null;
  }> {
    const cloudProjectId = resolveProjectCloudId(project);
    if (!cloudProjectId || !this.opts.auth.getAccessToken()) {
      return {
        cloudProjectId: cloudProjectId ?? null,
        threads: [],
        activeThreadId: null,
        messages: [],
        nextAfterSeq: null,
      };
    }
    if (
      project.cloudBinding &&
      (project.cloudBinding.cloudOrigin.replace(/\/+$/u, "") !==
        this.opts.auth.getCloudBaseUrl().replace(/\/+$/u, "") ||
        !this.opts.auth.matchesAccountIdentity(project.cloudBinding.accountId))
    ) {
      return {
        cloudProjectId,
        threads: [],
        activeThreadId: null,
        messages: [],
        nextAfterSeq: null,
      };
    }

    const detail = await this.opts.cloudClient.getCloudCanvasProjectDetail(cloudProjectId);
    const creativeThreads = detail.threads.filter((t) => t.kind !== "agent" && !t.archived);
    const targetThreadId =
      options?.threadId?.trim() ||
      (detail.activeThreadId && creativeThreads.some((t) => t.id === detail.activeThreadId)
        ? detail.activeThreadId
        : creativeThreads[0]?.id ?? detail.threads[0]?.id ?? null);

    if (!targetThreadId) {
      return {
        cloudProjectId,
        threads: creativeThreads,
        activeThreadId: null,
        messages: [],
        nextAfterSeq: null,
      };
    }

    const msgRes = await this.opts.cloudClient.listCloudThreadMessages(
      cloudProjectId,
      targetThreadId,
      options,
    );

    // 为已驻留本地 CAS 的缩略图/原图补上 localCasSha256，实现 0ms 本地直出
    const enrichedMessages: CloudCreativeMessageView[] = msgRes.items.map((msg) => ({
      ...msg,
      parts: msg.parts.map((part) => {
        const localSha =
          (part.assetId ? this.opts.localFirstSync.lookupLocalCasSha256(part.assetId) : undefined) ??
          (part.mediaUrl ? this.opts.localFirstSync.lookupLocalCasSha256(part.mediaUrl) : undefined) ??
          (part.thumbUrl ? this.opts.localFirstSync.lookupLocalCasSha256(part.thumbUrl) : undefined);
        return localSha ? { ...part, localCasSha256: localSha } : part;
      }),
    }));

    return {
      cloudProjectId,
      threads: creativeThreads,
      activeThreadId: targetThreadId,
      messages: enrichedMessages,
      nextAfterSeq: msgRes.nextAfterSeq,
    };
  }

  // ---------------------------------------------------------------------------
  // 内部实现：步骤 1 规划与预检 + 步骤 2~7 断点续跑状态机
  // ---------------------------------------------------------------------------

  async #planMainBoardOperation(
    initialProject: ProjectState,
    operationId: string,
    input: RunCanvasV2WorkflowInput,
  ): Promise<CanvasV2OperationRecord> {
    return this.#withPlanningLock(initialProject.id, async () => {
      const token = this.opts.auth.getAccessToken();
      const accountId = this.opts.auth.getAccountIdentityKey();
      if (!token || !accountId) {
        throw new Error("尚未登录 Meowa 云账号，请先在设置中心完成账号授权。");
      }

      // 1. 按需串行懒绑定（仅从未绑定过的项目自动创建云项目；unavailable 项目严禁静默新建）
      const boundProject = await this.opts.localFirstSync.ensureLazyCloudProjectBinding(
        initialProject.id,
      );
      const cloudProjectId = resolveProjectCloudId(boundProject);
      if (!cloudProjectId) {
        throw new Error("无法解析有效的云端项目绑定 ID。");
      }
      if (boundProject.cloudBinding && boundProject.cloudBinding.syncState !== "active") {
        throw new Error(
          `当前项目的云端同步处于 ${boundProject.cloudBinding.syncState} 状态，已阻止写入云端聊天记录。`,
        );
      }
      const cloudOrigin = this.opts.auth.getCloudBaseUrl();
      if (
        boundProject.cloudBinding &&
        (boundProject.cloudBinding.cloudOrigin.replace(/\/+$/u, "") !==
          cloudOrigin.replace(/\/+$/u, "") ||
          !this.opts.auth.matchesAccountIdentity(boundProject.cloudBinding.accountId))
      ) {
        throw new Error("当前登录的 Meowa 账号或站点与项目绑定不一致，已暂停云同步写入。");
      }

      // 2. 从服务端读取项目详情，校验当前账号为 owner 且非只读，并解析未归档的 global 线程
      const detail = await this.opts.cloudClient.getCloudCanvasProjectDetail(cloudProjectId);
      if (detail.readOnly || detail.accessRole !== "owner") {
        throw new Error("首版仅支持在本人拥有（owner）的非只读云项目主画布上写入云端生成记录。");
      }

      const preferredGlobal =
        detail.activeThreadId
          ? detail.threads.find(
              (t) => t.id === detail.activeThreadId && !t.archived && t.kind === "global",
            )
          : undefined;
      const fallbackGlobal = detail.threads.find((t) => !t.archived && t.kind === "global");
      let resolvedThreadId = preferredGlobal?.id ?? fallbackGlobal?.id;

      if (!resolvedThreadId) {
        const createdThread = await this.opts.cloudClient.createCloudProjectThread(cloudProjectId, {
          title: "Main Thread",
          kind: "global",
        });
        resolvedThreadId = createdThread.id;
      }

      // 3. 在写入请求消息前先做参数与价格预检，杜绝参数错误或余额不足留下孤立用户请求消息
      const basePayload: Record<string, unknown> = { ...(input.payload ?? {}) };
      const rawPrompt =
        input.promptText?.trim() ||
        (typeof basePayload.prompt === "string" ? basePayload.prompt.trim() : "") ||
        (typeof basePayload.text === "string" ? basePayload.text.trim() : "") ||
        WORKFLOW_DEFAULT_PROMPT_LABELS[input.workflow];

      await this.opts.cloudClient.precheckWorkflowPricing(input.workflow, basePayload);

      const now = new Date().toISOString();
      const planned: CanvasV2OperationRecord = {
        operationId,
        localProjectId: boundProject.id,
        boardId: "main",
        cloudOrigin,
        accountId,
        cloudProjectId,
        threadId: resolvedThreadId,
        workflow: input.workflow,
        promptText: rawPrompt,
        payload: basePayload,
        ...(input.localInputPath ? { localInputPath: input.localInputPath } : {}),
        ...(input.referenceElementIds && input.referenceElementIds.length > 0
          ? { referenceElementIds: [...new Set(input.referenceElementIds)].slice(0, 8) }
          : {}),
        targetElementId: `el_${operationId.slice(0, 20)}`,
        stage: "planned",
        createdAt: now,
        updatedAt: now,
      };
      await this.#saveOp(planned);
      return planned;
    });
  }

  async #resumePersistedOperation(
    project: ProjectState,
    initialOp: CanvasV2OperationRecord,
    liveInput?: RunCanvasV2WorkflowInput,
  ): Promise<RunCanvasV2WorkflowResult> {
    let op = initialOp;

    // ── 步骤 2：inputs_ready（按 (origin, accountId, cloudProjectId, sha256) 作用域准备输入资产） ──
    const resolvedInputRefs: Array<{ readonly assetId: string; readonly mimeType: string }> = [];
    if (op.stage === "planned") {
      const nextPayload: Record<string, unknown> = { ...op.payload };
      let resolvedInputAssetId = op.inputAssetId;
      const resolvedInputIds: string[] = [];

      if (op.localInputPath) {
        const uploaded = await this.opts.materializer.ensureCloudInputAssetId(
          project.workspacePath,
          op.localInputPath,
          { cloudProjectId: op.cloudProjectId },
        );
        resolvedInputAssetId = uploaded.assetId;
        resolvedInputIds.push(uploaded.assetId);
        resolvedInputRefs.push({ assetId: uploaded.assetId, mimeType: uploaded.mimeType });
        attachWorkflowInputAssetField(op.workflow, nextPayload, uploaded.assetId);
      }

      if (op.referenceElementIds && op.referenceElementIds.length > 0) {
        const board = await this.opts.canvasService.getBoard(project, op.boardId);
        const uploadedRefs = await this.#uploadCanvasElementInputs(
          project,
          board,
          op.referenceElementIds,
          op.cloudProjectId,
        );
        for (const ref of uploadedRefs) {
          if (!resolvedInputAssetId) resolvedInputAssetId = ref.assetId;
          resolvedInputIds.push(ref.assetId);
          resolvedInputRefs.push({ assetId: ref.assetId, mimeType: ref.mimeType });
          attachWorkflowInputAssetField(op.workflow, nextPayload, ref.assetId);
        }
      }

      op = await this.#saveOp({
        ...op,
        payload: nextPayload,
        ...(resolvedInputAssetId ? { inputAssetId: resolvedInputAssetId } : {}),
        ...(resolvedInputIds.length > 0 ? { inputAssetIds: resolvedInputIds } : {}),
        stage: "inputs_ready",
        updatedAt: new Date().toISOString(),
      });
    }

    // ── 步骤 3：message_posted（幂等写入纯净 role="user" 请求消息，严禁夹带本机路径） ──
    if (op.stage === "inputs_ready") {
      const fallbackRefs =
        resolvedInputRefs.length > 0
          ? resolvedInputRefs
          : (op.inputAssetIds ?? (op.inputAssetId ? [op.inputAssetId] : [])).map((assetId) => ({
              assetId,
              mimeType: "image/png",
            }));
      const msg = await this.opts.cloudClient.postCloudUserRequestMessage({
        cloudProjectId: op.cloudProjectId,
        threadId: op.threadId,
        clientId: `desk-req:${op.operationId}`,
        promptText: op.promptText,
        ...(fallbackRefs.length > 0 ? { inputAssetRefs: fallbackRefs } : {}),
      });
      op = await this.#saveOp({
        ...op,
        requestMessageId: msg.id,
        stage: "message_posted",
        updatedAt: new Date().toISOString(),
      });
    }

    // ── 步骤 4：submitted（幂等提交带 project_id / thread_id / source_message_id 的 V2 任务） ──
    if (op.stage === "message_posted") {
      // 后端校验 Idempotency-Key 请求头与请求体 client_operation_id 必须完全一致，否则返回 400 冲突
      const idemKey = op.operationId;
      const submitBody: Record<string, unknown> = {
        ...op.payload,
        project_id: op.cloudProjectId,
        thread_id: op.threadId,
        source_message_id: op.requestMessageId,
        client_operation_id: idemKey,
      };
      try {
        const view = await this.opts.cloudClient.submitWorkflowJob(
          op.workflow,
          submitBody,
          idemKey,
          { requestMessageId: op.requestMessageId },
        );
        op = await this.#saveOp({
          ...op,
          jobId: view.jobId,
          stage: "submitted",
          updatedAt: new Date().toISOString(),
        });
      } catch (err) {
        // 若因输入资产作用域失效被拒（403/404）且持有本地源文件，仅允许强制同项目重传一次重试（绝不降级为无 project_id！）
        if (
          op.localInputPath &&
          err instanceof CloudHttpError &&
          (err.status === 403 || err.status === 404)
        ) {
          const reuploaded = await this.opts.materializer.ensureCloudInputAssetId(
            project.workspacePath,
            op.localInputPath,
            { cloudProjectId: op.cloudProjectId, forceReupload: true },
          );
          const retryPayload: Record<string, unknown> = { ...op.payload };
          attachWorkflowInputAssetField(op.workflow, retryPayload, reuploaded.assetId);
          const retryView = await this.opts.cloudClient.submitWorkflowJob(
            op.workflow,
            {
              ...retryPayload,
              project_id: op.cloudProjectId,
              thread_id: op.threadId,
              source_message_id: op.requestMessageId,
              client_operation_id: idemKey,
            },
            idemKey,
            { requestMessageId: op.requestMessageId },
          );
          op = await this.#saveOp({
            ...op,
            payload: retryPayload,
            inputAssetId: reuploaded.assetId,
            jobId: retryView.jobId,
            stage: "submitted",
            updatedAt: new Date().toISOString(),
          });
        } else if (err instanceof CloudHttpError && err.isDeterministicClientRejection()) {
          await this.#saveOp({
            ...op,
            stage: "failed",
            errorMessage: err.message,
            updatedAt: new Date().toISOString(),
          });
          throw err;
        } else {
          // 网络超时/5xx 保持 message_posted 状态，以便重启后用同一 operationId + idemKey 安全重放不产生第二条消息
          throw err;
        }
      }
    }

    // ── 步骤 5：terminal（等待任务终态；终态 model 消息完全由后端 TerminalMessageOutbox 自动写入） ──
    if (op.stage === "submitted") {
      if (!op.jobId) {
        throw new Error(`Operation ${op.operationId} missing jobId in submitted stage.`);
      }
      const finalView = await this.opts.cloudClient.waitForJobCompletion(op.jobId, {
        signal: liveInput?.signal,
      });
      if (finalView.status !== "succeeded") {
        const errMsg =
          finalView.errorMessage ?? `Cloud V2 job ${op.jobId} ended with ${finalView.status}`;
        await this.#saveOp({
          ...op,
          stage: "failed",
          errorMessage: errMsg,
          updatedAt: new Date().toISOString(),
        });
        throw new Error(errMsg);
      }

      const defaultPixel =
        op.workflow === "pixelate" ||
        op.workflow === "pixel-exact-generate" ||
        op.workflow === "pixel-template" ||
        op.workflow === "pixel-general" ||
        op.workflow === "pixel-asset-pack" ||
        op.workflow === "map-tileset" ||
        op.workflow === "map-texture" ||
        op.workflow === "map-isometric";
      const mappedOutputs = finalView.outputs.map((out, idx) => ({
        outputKey: out.outputKey || `output:${String(idx)}`,
        mediaType: out.mediaType,
        mimeType: out.mimeType,
        renderingMode: out.renderingMode ?? (defaultPixel ? "pixelated" : "smooth"),
        ...(out.assetId ? { assetId: out.assetId } : {}),
        downloadPath: out.downloadPath,
        elementId: idx === 0 ? op.targetElementId : `${op.targetElementId}_${String(idx)}`,
      }));

      op = await this.#saveOp({
        ...op,
        outputs: mappedOutputs,
        stage: "terminal",
        updatedAt: new Date().toISOString(),
      });
    }

    // ── 步骤 6：cached（下载产物字节落入本机不可变 CAS + 写入工作区文件，绝不重新上传 /api/project-assets） ──
    const defaultSubdir =
      op.workflow === "sfx-generate" ||
      op.workflow === "music-generate" ||
      op.workflow === "tts-generate"
        ? "assets/audio"
        : op.workflow === "spine-template" || op.workflow === "spine-reskin"
          ? "assets/spine"
          : "assets/sprites";
    const cleanSubdir = (liveInput?.targetSubdir ?? defaultSubdir)
      .replace(/\\/gu, "/")
      .replace(/^\/+|\/+$/gu, "");
    const cleanBase = (
      liveInput?.baseFilename ?? `${op.workflow}_${op.operationId.slice(-8)}`
    )
      .replace(/[^a-zA-Z0-9_-]+/gu, "_")
      .replace(/^_+|_+$/gu, "");

    if (op.stage === "terminal") {
      const outs = op.outputs ?? [];
      const cachedOuts: NonNullable<CanvasV2OperationRecord["outputs"]>[number][] = [];
      const diskWrites: Array<{ relativePath: string; content: Buffer }> = [];

      for (let idx = 0; idx < outs.length; idx += 1) {
        const out = outs[idx]!;
        const downloaded = await this.opts.cloudClient.downloadSignedMedia({
          assetId: out.assetId,
          downloadPath: out.downloadPath,
        });
        const ingested = await this.opts.localFirstSync.ingestBytesToCas({
          bytes: downloaded.bytes,
          mimeType: downloaded.mimeType,
          ...(out.assetId ? { cloudAssetId: out.assetId } : {}),
          ...(out.downloadPath ? { cloudUrl: out.downloadPath } : {}),
        });
        const ext = MIME_TO_EXT[downloaded.mimeType] ?? ".png";
        const suffix = outs.length === 1 ? "" : `_${String(idx)}`;
        const relPath = `${cleanSubdir}/${cleanBase}${suffix}${ext}`;
        diskWrites.push({ relativePath: relPath, content: downloaded.bytes });
        cachedOuts.push({
          ...out,
          mimeType: downloaded.mimeType,
          localCasSha256: ingested.sha256,
          workspaceRelativePath: relPath,
        });
      }

      if (diskWrites.length > 0) {
        const writeRes = await this.opts.coordinator.writeBatchAtomically(
          project.workspacePath,
          diskWrites,
        );
        await this.opts.onWorkspaceMutated?.(project.id, writeRes.writtenPaths);
      }

      op = await this.#saveOp({
        ...op,
        outputs: cachedOuts,
        stage: "cached",
        updatedAt: new Date().toISOString(),
      });
    }

    // ── 步骤 7：materialized 或 deleted（原子闭合云端 ProjectCanvasJobOutput 账本并收敛本地 main 画布） ──
    let currentBoard = await this.opts.canvasService.getBoard(project, "main");
    if (op.stage === "cached" && op.jobId) {
      const outs = op.outputs ?? [];
      const isTargetDeletedByUser = this.#deletedTargetElementIds.has(op.targetElementId);

      if (isTargetDeletedByUser) {
        // 用户在账本闭合前已在本地删除该节点：通过 PATCH /canvas/elements 推进云账本至 deleted
        const suppressedKeys = outs.map((o) => `${op.jobId!}:${o.outputKey}`);
        const delIds = outs.map((o) => o.elementId);
        const baseRev = currentBoard.cloudRevision ?? 0;
        await this.#patchDeletedOutputWithRetry({
          cloudProjectId: op.cloudProjectId,
          operationId: `del_${op.operationId}`,
          baseRevision: baseRev,
          deletedElementIds: delIds,
          suppressedJobOutputKeys: suppressedKeys,
        });
        op = await this.#saveOp({
          ...op,
          stage: "deleted",
          updatedAt: new Date().toISOString(),
        });
      } else {
        const baseX = liveInput?.worldX ?? 160 + (currentBoard.elements.length % 5) * 44;
        const baseY = liveInput?.worldY ?? 140 + (currentBoard.elements.length % 5) * 44;
        let workingRevision = currentBoard.cloudRevision;
        if (workingRevision === undefined) {
          const snap = await this.opts.localFirstSync.fetchOrLoadNormalizedCloudBoard(
            op.cloudProjectId,
            { forceRemote: true, warmAllMedia: false },
          );
          workingRevision = snap.cloudRevision;
        }

        let latestRawCanvasData: Record<string, unknown> | null = null;
        let materializedViaServer = false;

        for (let idx = 0; idx < outs.length; idx += 1) {
          const out = outs[idx]!;
          const webEl = buildWebMaterializeElementPayload({
            jobId: op.jobId,
            output: out,
            title: op.promptText.slice(0, 60),
            x: baseX + idx * 280,
            y: baseY,
          });
          const matRes = await this.#materializeSingleOutputWithRetry({
            cloudProjectId: op.cloudProjectId,
            operationId: `mat_${op.operationId}_${String(idx)}`,
            baseRevision: workingRevision,
            jobId: op.jobId,
            outputKey: out.outputKey,
            elements: [webEl],
          });
          if (matRes) {
            workingRevision = matRes.revision;
            latestRawCanvasData = matRes.rawCanvasData;
            materializedViaServer = true;
          }
        }

        if (materializedViaServer && latestRawCanvasData) {
          // 从服务端返回的权威画布按 (jobId, outputKey) 收敛节点（若网页端已先物化，直接采用网页端节点 ID，零重复！）
          const rawWebEls = Array.isArray(latestRawCanvasData.canvasElements)
            ? (latestRawCanvasData.canvasElements as Record<string, unknown>[])
            : [];
          const rawDesktopEls = Array.isArray(latestRawCanvasData.desktopElements)
            ? (latestRawCanvasData.desktopElements as Record<string, unknown>[])
            : undefined;
          const normalized = normalizeWebCanvasToCanonical({
            cloudProjectId: op.cloudProjectId,
            title: currentBoard.title,
            cloudRevision: workingRevision,
            rawElements: rawWebEls,
            rawDesktopElements: rawDesktopEls,
            lookupLocalCasSha256: (k) => this.opts.localFirstSync.lookupLocalCasSha256(k),
            boardIdOverride: "main",
          });

          // 保留本地独有扩展节点，并将刚缓存的 localCasSha256 与 workspaceBinding 精准绑回服务端权威输出节点
          const outByKey = new Map(outs.map((o) => [o.outputKey, o]));
          const outByElId = new Map(outs.map((o) => [o.elementId, o]));
          const remoteIds = new Set(normalized.board.elements.map((e) => e.id));
          const localExtras = currentBoard.elements.filter(
            (e) =>
              !remoteIds.has(e.id) &&
              !outByElId.has(e.id) &&
              (e.type === "document" || e.type === "table" || e.type === "scene-entry"),
          );

          const convergedElements = normalized.board.elements.map((el) => {
            const payloadRec = "payload" in el ? el.payload : undefined;
            const elJobId =
              typeof payloadRec?.jobId === "string"
                ? payloadRec.jobId
                : outByElId.has(el.id)
                  ? op.jobId
                  : undefined;
            const elOutKey =
              typeof payloadRec?.jobOutputKey === "string" ? payloadRec.jobOutputKey : undefined;
            const matchedOut =
              outByElId.get(el.id) ??
              (elJobId === op.jobId && elOutKey ? outByKey.get(elOutKey) : undefined);
            if (!matchedOut) return el;
            return {
              ...el,
              ...(matchedOut.localCasSha256 ? { localCasSha256: matchedOut.localCasSha256 } : {}),
              ...(matchedOut.workspaceRelativePath
                ? {
                    workspaceBinding: {
                      schemaVersion: 1 as const,
                      relativePath: matchedOut.workspaceRelativePath,
                    },
                  }
                : {}),
            };
          });

          currentBoard = await this.opts.canvasService.saveBoardFromCloudSync(project, {
            ...normalized.board,
            id: "main",
            title: currentBoard.title,
            cloudProjectId: op.cloudProjectId,
            cloudRevision: workingRevision,
            cloudSyncState: "synced",
            elements: [...convergedElements, ...localExtras],
          });
        } else {
          // 兼容未实现 /canvas/outputs/materialize 的轻量离线仿真桩：直接在本地落节点
          const fallbackNodes = outs.map((out, idx) =>
            buildLocalCanonicalElementFromOutput({
              output: out,
              title: op.promptText.slice(0, 60),
              x: baseX + idx * 280,
              y: baseY,
            }),
          );
          const existingIds = new Set(currentBoard.elements.map((e) => e.id));
          const deduped = fallbackNodes.filter((n) => !existingIds.has(n.id));
          const saved = await this.opts.canvasService.saveBoard(project, {
            ...currentBoard,
            elements: [...currentBoard.elements, ...deduped],
          });
          currentBoard = saved.board;
        }

        op = await this.#saveOp({
          ...op,
          stage: "materialized",
          updatedAt: new Date().toISOString(),
        });
      }
    }

    const files: AssetLinkRecord[] = (op.outputs ?? [])
      .filter((o) => Boolean(o.localCasSha256 && o.workspaceRelativePath))
      .map((o) => ({
        sha256: o.localCasSha256!,
        ...(o.assetId ? { cloudAssetId: o.assetId } : {}),
        workspaceRelativePath: o.workspaceRelativePath!,
        mimeType: o.mimeType,
        renderingMode: o.renderingMode,
        ...(op.jobId ? { jobId: op.jobId } : {}),
      }));

    return {
      mode: "cloud-synced-main",
      operationId: op.operationId,
      ...(op.jobId ? { jobId: op.jobId } : {}),
      ...(op.requestMessageId ? { requestMessageId: op.requestMessageId } : {}),
      threadId: op.threadId,
      files,
      board: currentBoard,
    };
  }

  async #runLocalOnlySubBoardWorkflow(
    project: ProjectState,
    boardId: string,
    operationId: string,
    input: RunCanvasV2WorkflowInput,
  ): Promise<RunCanvasV2WorkflowResult> {
    const mergedPayload: Record<string, unknown> = { ...(input.payload ?? {}) };
    if (input.referenceElementIds && input.referenceElementIds.length > 0) {
      const existingBoard = await this.opts.canvasService.getBoard(project, boardId).catch(() => null);
      if (existingBoard) {
        const uploadedRefs = await this.#uploadCanvasElementInputs(
          project,
          existingBoard,
          input.referenceElementIds,
          undefined,
        );
        for (const ref of uploadedRefs) {
          attachWorkflowInputAssetField(input.workflow, mergedPayload, ref.assetId);
        }
      }
    }
    const files = await this.opts.materializer.runAndMaterializeV2Workflow({
      projectId: project.id,
      workspacePath: project.workspacePath,
      workflow: input.workflow,
      ...(input.localInputPath ? { localInputPath: input.localInputPath } : {}),
      payload: mergedPayload,
      ...(input.targetSubdir ? { targetSubdir: input.targetSubdir } : {}),
      ...(input.baseFilename ? { baseFilename: input.baseFilename } : {}),
      ...(input.signal ? { signal: input.signal } : {}),
    });

    const board = await this.opts.canvasService.getBoard(project, boardId).catch(
      (): CanonicalCanvasBoard => ({
        format: "meowa-canonical-canvas",
        schemaVersion: 1,
        id: boardId,
        title: boardId,
        revision: 0,
        cloudSyncState: "local-only",
        elements: [],
      }),
    );
    const baseX = input.worldX ?? 140 + (board.elements.length % 5) * 40;
    const baseY = input.worldY ?? 140 + (board.elements.length % 5) * 40;
    const promptTitle =
      input.promptText?.trim().slice(0, 60) || WORKFLOW_DEFAULT_PROMPT_LABELS[input.workflow];

    const newNodes: CanonicalCanvasElement[] = files.map((file, idx) =>
      buildLocalCanonicalElementFromOutput({
        output: {
          outputKey: `output:${String(idx)}`,
          mediaType: file.mimeType.startsWith("audio/")
            ? "audio"
            : file.mimeType.startsWith("video/")
              ? "video"
              : "image",
          mimeType: file.mimeType,
          renderingMode: file.renderingMode,
          ...(file.cloudAssetId ? { assetId: file.cloudAssetId } : {}),
          downloadPath: "",
          localCasSha256: file.sha256,
          workspaceRelativePath: file.workspaceRelativePath,
          elementId: `el_sub_${operationId.slice(0, 14)}_${String(idx)}`,
        },
        title: promptTitle,
        x: baseX + idx * 260,
        y: baseY,
      }),
    );

    const saved = await this.opts.canvasService.saveBoard(project, {
      ...board,
      elements: [...board.elements, ...newNodes],
    });

    return {
      mode: "local-only-subboard",
      operationId,
      ...(files[0]?.jobId ? { jobId: files[0].jobId } : {}),
      files,
      board: saved.board,
    };
  }

  async #materializeSingleOutputWithRetry(params: {
    readonly cloudProjectId: string;
    readonly operationId: string;
    readonly baseRevision: number;
    readonly jobId: string;
    readonly outputKey: string;
    readonly elements: readonly Record<string, unknown>[];
  }): Promise<{
    readonly revision: number;
    readonly rawCanvasData: Record<string, unknown>;
  } | null> {
    let rev = params.baseRevision;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const res = await this.opts.cloudClient.materializeCloudCanvasJobOutput({
          ...params,
          baseRevision: rev,
        });
        return { revision: res.revision, rawCanvasData: res.rawCanvasData };
      } catch (err) {
        if (err instanceof CloudHttpError && (err.status === 404 || err.status === 405)) {
          return null;
        }
        if (err instanceof Error && err.message.startsWith("CLOUD_REVISION_CONFLICT")) {
          const expectedPart = err.message.split(":")[1];
          if (expectedPart && Number.isFinite(Number(expectedPart))) {
            rev = Number(expectedPart);
          } else {
            const remote = await this.opts.localFirstSync.fetchOrLoadNormalizedCloudBoard(
              params.cloudProjectId,
              { forceRemote: true, warmAllMedia: false },
            );
            rev = remote.cloudRevision;
          }
          continue;
        }
        throw err;
      }
    }
    throw new Error(`物化任务产物 ${params.jobId}:${params.outputKey} 连续发生画布版本冲突`);
  }

  async #patchDeletedOutputWithRetry(params: {
    readonly cloudProjectId: string;
    readonly operationId: string;
    readonly baseRevision: number;
    readonly deletedElementIds: readonly string[];
    readonly suppressedJobOutputKeys: readonly string[];
  }): Promise<void> {
    let rev = params.baseRevision;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await this.opts.cloudClient.patchDeleteCloudCanvasElements({
          ...params,
          baseRevision: rev,
        });
        return;
      } catch (err) {
        if (err instanceof CloudHttpError && (err.status === 404 || err.status === 405)) {
          return;
        }
        if (err instanceof Error && err.message.startsWith("CLOUD_REVISION_CONFLICT")) {
          const remote = await this.opts.localFirstSync.fetchOrLoadNormalizedCloudBoard(
            params.cloudProjectId,
            { forceRemote: true, warmAllMedia: false },
          );
          rev = remote.cloudRevision;
          continue;
        }
        throw err;
      }
    }
  }

  async #saveOp(record: CanvasV2OperationRecord): Promise<CanvasV2OperationRecord> {
    this.#operations.set(record.operationId, record);
    // 只保留最近 200 条操作记录防文件无限膨胀
    if (this.#operations.size > 200) {
      const oldest = [...this.#operations.values()]
        .filter(
          (o) =>
            o.stage === "materialized" || o.stage === "deleted" || o.stage === "failed",
        )
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      for (const item of oldest.slice(0, this.#operations.size - 200)) {
        this.#operations.delete(item.operationId);
      }
    }
    await this.#persist();
    return record;
  }

  async #persist(): Promise<void> {
    const task = this.#persistQueue.then(async () => {
      await mkdir(path.dirname(this.#storePath), { recursive: true });
      const data: PersistedCanvasV2OperationsFile = {
        version: 1,
        operations: [...this.#operations.values()],
        deletedTargetElementIds: [...this.#deletedTargetElementIds].slice(-500),
      };
      const tmp = `${this.#storePath}.${randomUUID()}.tmp`;
      const serialized = JSON.stringify(data, null, 2);
      await writeFile(tmp, serialized, "utf8");
      try {
        // Windows 下杀毒软件或短时文件锁可能导致 rename 偶发 EPERM/EBUSY，进行有限次短暂退避重试
        let lastErr: unknown;
        for (let attempt = 0; attempt < 5; attempt += 1) {
          try {
            await rename(tmp, this.#storePath);
            return;
          } catch (err) {
            const code = (err as NodeJS.ErrnoException | null)?.code;
            if ((code === "EPERM" || code === "EBUSY") && attempt < 4) {
              lastErr = err;
              await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
              continue;
            }
            throw err;
          }
        }
        if (lastErr) throw lastErr;
      } catch (err) {
        await unlink(tmp).catch(() => undefined);
        throw err;
      }
    });
    // 队列尾吞掉单次异常以免后续写入永久卡死，同时将本次异常原样抛给调用方
    this.#persistQueue = task.catch(() => undefined);
    return task;
  }

  /** 将画布选中的图片节点（优先本地 CAS、其次工作区文件、最后云媒体）安全上传为 V2 输入资产（pfile_*） */
  async #uploadCanvasElementInputs(
    project: ProjectState,
    board: CanonicalCanvasBoard,
    elementIds: readonly string[],
    cloudProjectId?: string,
  ): Promise<Array<{ readonly assetId: string; readonly mimeType: string }>> {
    const out: Array<{ readonly assetId: string; readonly mimeType: string }> = [];
    for (const elId of [...new Set(elementIds)].slice(0, 8)) {
      const el = board.elements.find((e) => e.id === elId);
      if (!el || el.type !== "image") continue;

      let bytes: Buffer | null = null;
      let mimeType = "image/png";
      if (el.localCasSha256) {
        const casMedia = await this.opts.localFirstSync
          .readCasMedia(el.localCasSha256)
          .catch(() => null);
        if (casMedia) {
          bytes = casMedia.bytes;
          mimeType = casMedia.mimeType;
        }
      }
      if (!bytes && el.workspaceBinding?.relativePath) {
        const uploaded = await this.opts.materializer
          .ensureCloudInputAssetId(project.workspacePath, el.workspaceBinding.relativePath, {
            ...(cloudProjectId ? { cloudProjectId } : {}),
          })
          .catch(() => null);
        if (uploaded) {
          out.push({ assetId: uploaded.assetId, mimeType: uploaded.mimeType });
          continue;
        }
      }
      if (!bytes && (el.cloudMediaUrl || el.media.cloudAssetId)) {
        const fetched = await this.opts.localFirstSync
          .resolveOrFetchCloudMedia(el.cloudMediaUrl || el.media.cloudAssetId!)
          .catch(() => null);
        if (fetched) {
          bytes = fetched.bytes;
          mimeType = fetched.mimeType;
        }
      }
      if (!bytes) continue;

      const uploaded = await this.opts.materializer.ensureCloudInputAssetFromBytes({
        bytes,
        filename: `${el.id}.png`,
        mimeType,
        ...(cloudProjectId ? { cloudProjectId } : {}),
      });
      out.push({ assetId: uploaded.assetId, mimeType: uploaded.mimeType });
    }
    return out;
  }

  async #withPlanningLock<T>(localProjectId: string, task: () => Promise<T>): Promise<T> {
    const prev = this.#planningLocks.get(localProjectId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(task);
    this.#planningLocks.set(
      localProjectId,
      next.catch(() => undefined),
    );
    return next;
  }
}

function attachWorkflowInputAssetField(
  workflow: MeowaV2WorkflowKind,
  targetPayload: Record<string, unknown>,
  assetId: string,
): void {
  const sourceFirstWorkflows = new Set<MeowaV2WorkflowKind>([
    "pixelate",
    "remove-background",
    "spine-reskin",
    "image-edit",
    "image-layer-split",
    "character-multi-view",
    "normal-map",
    "seamless-loop",
    "image-expand",
    "animate-v1",
  ]);
  if (sourceFirstWorkflows.has(workflow)) {
    // image-edit 等支持首张做 source_asset_id、其余追加到 reference_asset_ids
    if (!targetPayload.source_asset_id) {
      targetPayload.source_asset_id = assetId;
      return;
    }
    if (workflow === "image-edit") {
      const refs = Array.isArray(targetPayload.reference_asset_ids)
        ? (targetPayload.reference_asset_ids as unknown[]).filter(
            (v): v is string => typeof v === "string" && v.trim().length > 0,
          )
        : [];
      if (!refs.includes(assetId)) refs.push(assetId);
      targetPayload.reference_asset_ids = refs;
    }
    return;
  }
  const refArrayWorkflows = new Set<MeowaV2WorkflowKind>([
    "image-generate",
    "pixel-template",
    "pixel-general",
    "pixel-asset-pack",
    "pixel-exact-generate",
    "hd-template",
    "asset-clone",
    "ui-generate",
    "map-tileset",
    "map-texture",
    "map-isometric",
    "map-hd-isometric",
    "spine-template",
    "music-generate",
  ]);
  if (refArrayWorkflows.has(workflow)) {
    const refs = Array.isArray(targetPayload.reference_asset_ids)
      ? (targetPayload.reference_asset_ids as unknown[]).filter(
          (v): v is string => typeof v === "string" && v.trim().length > 0,
        )
      : [];
    if (!refs.includes(assetId)) refs.push(assetId);
    targetPayload.reference_asset_ids = refs;
    return;
  }
  throw new Error(`工作流 ${workflow} 不支持附带输入文件参数`);
}

function buildWebMaterializeElementPayload(params: {
  readonly jobId: string;
  readonly output: NonNullable<CanvasV2OperationRecord["outputs"]>[number];
  readonly title: string;
  readonly x: number;
  readonly y: number;
}): Record<string, unknown> {
  const { jobId, output } = params;
  const nodeType =
    output.mediaType === "audio"
      ? "audio"
      : output.mediaType === "video"
        ? "video"
        : output.mediaType === "spine"
          ? "spine"
          : "image";
  const width = nodeType === "audio" ? 192 : 256;
  const height = nodeType === "audio" ? 36 : 256;

  return {
    id: output.elementId,
    type: nodeType,
    name: params.title || "Generated Asset",
    x: Math.round(params.x),
    y: Math.round(params.y),
    width,
    height,
    naturalWidth: width,
    naturalHeight: height,
    mimeType: output.mimeType,
    content: output.downloadPath,
    downloadUrl: output.downloadPath,
    ...(nodeType === "audio" ? { audioUrl: output.downloadPath } : {}),
    ...(nodeType === "video" ? { videoUrl: output.downloadPath } : {}),
    ...(output.assetId ? { assetId: output.assetId } : {}),
    jobId,
    sourceJobId: jobId,
    jobOutputKey: output.outputKey,
    renderingMode: output.renderingMode,
    mediaKind: output.mimeType === "image/gif" ? "animated-image" : "static-image",
  };
}

function buildLocalCanonicalElementFromOutput(params: {
  readonly output: NonNullable<CanvasV2OperationRecord["outputs"]>[number];
  readonly title: string;
  readonly x: number;
  readonly y: number;
}): CanonicalCanvasElement {
  const { output } = params;
  if (output.mediaType === "audio") {
    return {
      id: output.elementId,
      type: "audio",
      title: params.title,
      x: Math.round(params.x),
      y: Math.round(params.y),
      width: 192,
      height: 42,
      ...(output.localCasSha256 ? { localCasSha256: output.localCasSha256 } : {}),
      ...(output.downloadPath ? { cloudMediaUrl: output.downloadPath } : {}),
      ...(output.workspaceRelativePath
        ? {
            workspaceBinding: {
              schemaVersion: 1,
              relativePath: output.workspaceRelativePath,
            },
          }
        : {}),
      payload: {
        mimeType: output.mimeType,
        ...(output.assetId ? { assetId: output.assetId } : {}),
      },
    };
  }

  return {
    id: output.elementId,
    type: "image",
    title: params.title,
    x: Math.round(params.x),
    y: Math.round(params.y),
    width: 240,
    height: 240,
    ...(output.localCasSha256 ? { localCasSha256: output.localCasSha256 } : {}),
    ...(output.downloadPath ? { cloudMediaUrl: output.downloadPath } : {}),
    ...(output.workspaceRelativePath
      ? {
          workspaceBinding: {
            schemaVersion: 1,
            relativePath: output.workspaceRelativePath,
          },
        }
      : {}),
    media: {
      kind: output.mimeType === "image/gif" ? "animated-image" : "static-image",
      ...(output.assetId ? { cloudAssetId: output.assetId } : {}),
      revision: 1,
      naturalWidth: 256,
      naturalHeight: 256,
    },
    presentation: {
      sampling: output.renderingMode === "pixelated" ? "nearest" : "linear",
    },
  };
}

export { computeSha256Hex };
