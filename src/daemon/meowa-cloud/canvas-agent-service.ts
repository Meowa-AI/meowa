// 画布内嵌「小美 Agent（asset_creator）」云端代理与自动上画布闭环服务
// 核心职责：
// 1. 按 (localProjectId, boardId) 隔离管理每个画布页签上的小美 Agent 线程与对话时间线（存于守护进程数据目录，不污染工作区快照）；
// 2. 自动为未绑定的主画布或子画布解析/创建独立的云端画布与 kind="agent" 线程，实现任意画布标签页即开即问小美；
// 3. 支持附带当前画布选中图片节点作为参考图（自动 SHA-256 去重上传到云端 ProjectMediaAsset）；
// 4. 轮询增量事件（含 tool_call / tool_result / ask_user / assistant_message / finish），自动将小美产出的图片/音频/视频
//    预热固化入本地不可变 CAS（0ms 直读）、物化到工作区 assets/ 目录，并无重叠自动排版落盘到当前画布（随后经 Write-Behind 同步上云）。

import { randomUUID } from "node:crypto";
import { readFile, mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  DEFAULT_CANVAS_AGENT_SETTINGS,
  type CanvasAgentAskOption,
  type CanvasAgentMediaPart,
  type CanvasAgentMessage,
  type CanvasAgentPollResponse,
  type CanvasAgentSettings,
  type CanvasAgentState,
  type CanvasAgentSubmitRequest,
  type CanvasAgentThreadInfo,
} from "../../shared/canvas-agent-contract.js";
import type {
  CanonicalCanvasBoard,
  CanonicalCanvasElement,
  CanvasImageNode,
} from "../../shared/canvas-contract.js";
import {
  isProjectTrustedToRun,
  resolveProjectCloudId,
  type ProjectState,
} from "../../shared/contracts.js";
import type { CanvasWorkspaceService } from "../canvas/canvas-service.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import {
  computeSha256Hex,
  type WorkspaceWriteCoordinator,
} from "../workspace/write-coordinator.js";
import { isFetchableCloudMediaUrl } from "./cloud-canvas-normalizer.js";
import type { LocalFirstCloudSyncEngine } from "./local-first-sync.js";
import type { MeowaCloudAuthManager } from "./pkce-auth.js";
import type { MeowaCloudV2Client } from "./v2-client.js";

/** 终态集合（兼容 v1 success/failure 与 v2 succeeded/failed 命名） */
const TERMINAL_JOB_STATUSES = new Set([
  "success",
  "succeeded",
  "completed",
  "failure",
  "failed",
  "error",
  "cancelled",
  "canceled",
]);

const MIME_TO_EXT: Readonly<Record<string, string>> = {
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/jpeg": ".jpg",
  "audio/wav": ".wav",
  "audio/ogg": ".ogg",
  "audio/mpeg": ".mp3",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
};

interface PersistedCanvasAgentBinding {
  cloudProjectId?: string;
  threadId?: string;
  threads: CanvasAgentThreadInfo[];
  activeJobId?: string;
  lastSeq: number;
  activity?: string;
  settings: CanvasAgentSettings;
  messages: CanvasAgentMessage[];
  /** 已自动放置到画布的媒体去重键 `${jobId}::${assetId || url}` -> elementId */
  placedMediaMap: Record<string, string>;
}

export interface CanvasAgentServiceOptions {
  readonly dataDirectory: string;
  readonly projects: ProjectRegistry;
  readonly auth: MeowaCloudAuthManager;
  readonly cloudClient: MeowaCloudV2Client;
  readonly localFirstSync: LocalFirstCloudSyncEngine;
  readonly canvasService: CanvasWorkspaceService;
  readonly coordinator: WorkspaceWriteCoordinator;
  readonly onWorkspaceMutated?: (
    projectId: string,
    changedPaths: readonly string[],
    workspacePath: string,
  ) => Promise<void> | void;
}

export class CanvasAgentService {
  readonly #locks = new Map<string, Promise<unknown>>();

  constructor(private readonly opts: CanvasAgentServiceOptions) {}

  /** 读取指定画布当前缓存的小美 Agent 状态快照（不触发网络请求） */
  async getState(project: ProjectState, boardId: string): Promise<CanvasAgentState> {
    const safeBoardId = sanitizeBoardId(boardId);
    return this.#withLock(`${project.id}::${safeBoardId}`, async () => {
      const binding = await this.#load(project.id, safeBoardId);
      return toPublicState(safeBoardId, binding, []);
    });
  }

  /**
   * 从云端水合该画布的小美 Agent 线程列表、历史消息与在途任务（支持新建线程或切换历史线程）。
   * 若当前画布尚未绑定云端或未登录，直接返回本地缓存状态而不报错。
   */
  async hydrate(
    project: ProjectState,
    boardId: string,
    options?: { readonly threadId?: string; readonly newThread?: boolean },
  ): Promise<CanvasAgentState> {
    const safeBoardId = sanitizeBoardId(boardId);
    return this.#withLock(`${project.id}::${safeBoardId}`, async () => {
      const binding = await this.#load(project.id, safeBoardId);
      if (!this.opts.auth.getAccessToken()) {
        return toPublicState(safeBoardId, binding, []);
      }

      const board = await this.opts.canvasService
        .getBoard(project, safeBoardId, { readOnly: true })
        .catch(() => null);
      const cloudProjectId =
        board?.cloudProjectId?.trim() ||
        (safeBoardId === "main" ? resolveProjectCloudId(project) : undefined) ||
        binding.cloudProjectId;

      if (!cloudProjectId) {
        return toPublicState(safeBoardId, binding, []);
      }
      binding.cloudProjectId = cloudProjectId;

      if (options?.newThread) {
        const created = await this.opts.cloudClient.createCloudProjectThread(cloudProjectId, {
          title: "小美 · 资产创作",
          kind: "agent",
        });
        binding.threadId = created.id;
        binding.activeJobId = undefined;
        binding.lastSeq = 0;
        binding.activity = undefined;
        binding.messages = [];
        binding.threads = [
          { id: created.id, title: created.title, lastMessageAt: created.lastMessageAt ?? null },
          ...binding.threads.filter((t) => t.id !== created.id),
        ];
        await this.#save(project.id, safeBoardId, binding);
        return toPublicState(safeBoardId, binding, []);
      }

      const detail = await this.opts.cloudClient
        .getCloudCanvasProjectDetail(cloudProjectId)
        .catch(() => null);
      if (!detail) {
        return toPublicState(safeBoardId, binding, []);
      }

      const agentThreads: CanvasAgentThreadInfo[] = detail.threads
        .filter((t) => t.kind === "agent" && !t.archived)
        .sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0))
        .map((t) => ({
          id: t.id,
          title: t.title || "小美 · 资产创作",
          lastMessageAt: t.lastMessageAt ?? null,
        }));
      binding.threads = agentThreads;

      const requestedTid = options?.threadId?.trim();
      const targetThreadId =
        (requestedTid && agentThreads.some((t) => t.id === requestedTid) ? requestedTid : undefined) ??
        (binding.threadId && agentThreads.some((t) => t.id === binding.threadId)
          ? binding.threadId
          : undefined) ??
        agentThreads[0]?.id;

      if (!targetThreadId) {
        await this.#save(project.id, safeBoardId, binding);
        return toPublicState(safeBoardId, binding, []);
      }

      const switched = binding.threadId !== targetThreadId;
      binding.threadId = targetThreadId;
      if (switched) {
        binding.activeJobId = undefined;
        binding.lastSeq = 0;
        binding.activity = undefined;
      }

      // 拉取持久化消息并重建时间线（包含 ask_user 选择题卡片与媒体预览）
      const msgRes = await this.opts.cloudClient
        .listCloudThreadMessages(cloudProjectId, targetThreadId, { afterSeq: 0, limit: 200 })
        .catch(() => null);
      if (msgRes) {
        binding.messages = rebuildMessagesFromCloudThread(
          msgRes.rawItems,
          binding.placedMediaMap,
          (key) => this.opts.localFirstSync.lookupLocalCasSha256(key),
        );
      }

      // 探测该线程是否已有在途运行任务（如在网页端刚触发的任务），无缝接力轮询
      const evtRes = await this.opts.cloudClient
        .getCloudAgentEvents(cloudProjectId, targetThreadId, { afterSeq: 0, limit: 50 })
        .catch(() => null);
      if (evtRes?.job) {
        const jobStatus = String(evtRes.job.status ?? "").toLowerCase();
        const jobId = String(evtRes.job.jobId ?? "").trim();
        if (jobId && !TERMINAL_JOB_STATUSES.has(jobStatus)) {
          binding.activeJobId = jobId;
          binding.lastSeq = 0;
          binding.activity = formatActivityFromStage(String(evtRes.job.stage ?? "running"));
        }
      }

      await this.#save(project.id, safeBoardId, binding);
      return toPublicState(safeBoardId, binding, []);
    });
  }

  /**
   * 向画布上的小美 Agent 发送创作指令或回答 ask_user 选择题：
   * 1. 若项目或当前子画布尚未绑定云端，自动懒绑定项目并在所属 Game 下为其创建独立云画布；
   * 2. 自动解析并上传当前画布引用的参考图节点，附带在请求 parts 中；
   * 3. 提交 POST /api/projects/:cloudId/threads/:tid/agent/messages（agentProfile="asset_creator"）。
   */
  async submit(
    project: ProjectState,
    boardId: string,
    input: CanvasAgentSubmitRequest,
  ): Promise<CanvasAgentState> {
    const safeBoardId = sanitizeBoardId(boardId);
    return this.#withLock(`${project.id}::${safeBoardId}`, async () => {
      if (!this.opts.auth.getAccessToken()) {
        throw new Error("请先登录 Meowa 云账号后再使用小美 Agent。");
      }

      const binding = await this.#load(project.id, safeBoardId);
      if (binding.activeJobId) {
        throw new Error("小美正在处理上一条任务，请等待完成或先点击停止后再发送。");
      }

      // 合并最新运行设置
      const nextSettings: CanvasAgentSettings = {
        ...binding.settings,
        ...(input.settings ?? {}),
        ...(input.language ? { responseLocale: input.language } : {}),
      };
      binding.settings = nextSettings;

      // 1. 解析或按需自动绑定当前画布的云端 Project ID
      const { cloudProjectId, latestProject, board } = await this.#ensureBoardCloudProject(
        project,
        safeBoardId,
      );
      binding.cloudProjectId = cloudProjectId;

      // 2. 解析或创建该云画布下的 agent 线程
      if (!binding.threadId) {
        const detail = await this.opts.cloudClient
          .getCloudCanvasProjectDetail(cloudProjectId)
          .catch(() => null);
        const existingAgent = detail?.threads.find((t) => t.kind === "agent" && !t.archived);
        if (existingAgent) {
          binding.threadId = existingAgent.id;
        } else {
          const created = await this.opts.cloudClient.createCloudProjectThread(cloudProjectId, {
            title: "小美 · 资产创作",
            kind: "agent",
          });
          binding.threadId = created.id;
          binding.threads = [
            { id: created.id, title: created.title, lastMessageAt: created.lastMessageAt ?? null },
            ...binding.threads.filter((t) => t.id !== created.id),
          ];
        }
      }

      const threadId = binding.threadId;
      const clientId = `desk_xm_${randomUUID().replace(/-/gu, "")}`;
      const agentSettingsPayload = {
        agentProfile: "asset_creator",
        qualityMode: nextSettings.qualityMode,
        budgetCapCredits: nextSettings.budgetCapCredits,
        autoExecuteTools: nextSettings.autoExecuteTools,
        confirmPaidTools: nextSettings.confirmPaidTools,
        generationSpeed: nextSettings.generationSpeed,
        responseLocale: nextSettings.responseLocale,
      };

      let requestBody: Record<string, unknown>;
      let userText: string;
      let userAttachments: Array<{
        readonly elementId?: string;
        readonly label: string;
        readonly previewUrl?: string;
        readonly localCasSha256?: string;
      }> = [];

      if (input.kind === "user_message") {
        const prompt = input.prompt.trim();
        if (!prompt) throw new Error("请输入你想让小美生成的资产需求。");
        userText = prompt;

        // 解析画布选中的参考图节点并确保已存在云端 assetId/URL
        const parts: Array<Record<string, unknown>> = [];
        const refIds = [...new Set(input.referenceElementIds ?? [])].slice(0, 6);
        for (const elId of refIds) {
          const el = board.elements.find((e) => e.id === elId);
          if (!el || el.type !== "image") continue;
          const uploadedRef = await this.#ensureReferenceImageOnCloud(
            latestProject,
            cloudProjectId,
            el,
          ).catch(() => null);
          if (uploadedRef) {
            parts.push({
              type: "image",
              content: uploadedRef.url,
              mimeType: uploadedRef.mimeType,
              isExternal: true,
              assetId: uploadedRef.assetId,
              downloadUrl: uploadedRef.url,
            });
            userAttachments.push({
              elementId: el.id,
              label: el.title || el.id,
              previewUrl: uploadedRef.url,
              ...(el.localCasSha256 ? { localCasSha256: el.localCasSha256 } : {}),
            });
          }
        }
        parts.push({ type: "text", content: prompt });

        requestBody = {
          clientId,
          kind: "user_message",
          text: prompt,
          parts,
          supersede: false,
          settings: agentSettingsPayload,
        };
      } else {
        const ask = binding.messages.find(
          (m): m is Extract<CanvasAgentMessage, { role: "ask" }> =>
            m.role === "ask" && m.id === input.askMessageId,
        );
        if (!ask || ask.answered) {
          throw new Error("该交互问题已过期或已提交。");
        }
        const selectedIds = input.selectedOptionIds.map((s) => s.trim()).filter(Boolean);
        const freeText = input.freeText?.trim() ?? "";
        if (selectedIds.length === 0 && !freeText) {
          throw new Error("请至少选择一个选项或填写补充说明。");
        }
        const labels = ask.options
          .filter((o) => selectedIds.includes(o.id))
          .map((o) => o.label);
        userText = [...labels, freeText].filter(Boolean).join("\n");
        requestBody = {
          clientId,
          kind: "ask_user_submission",
          sourceMessageId: ask.sourceMessageId,
          selectedOptionIds: selectedIds,
          ...(freeText ? { freeText } : {}),
          supersede: false,
          settings: agentSettingsPayload,
        };
      }

      const accepted = await this.opts.cloudClient.sendCloudAgentMessage(
        cloudProjectId,
        threadId,
        requestBody,
      );
      const jobId = String(accepted.job?.jobId ?? "").trim();
      if (!jobId) {
        throw new Error("云端小美 Agent 未返回有效任务 ID。");
      }

      binding.activeJobId = jobId;
      binding.lastSeq = 0;
      binding.activity = nextSettings.responseLocale === "en" ? "Thinking..." : "小美正在构思方案...";
      // 新回合开始后将历史未答选择题置为已结束
      binding.messages = binding.messages.map((m) =>
        m.role === "ask" && !m.answered ? { ...m, answered: true } : m,
      );
      binding.messages.push({
        id: accepted.acceptedMessageId || `xm_user_${randomUUID()}`,
        role: "user",
        text: userText,
        ...(userAttachments.length > 0 ? { attachments: userAttachments } : {}),
        createdAt: Date.now(),
      });

      await this.#save(project.id, safeBoardId, binding);
      return toPublicState(safeBoardId, binding, []);
    });
  }

  /**
   * 增量轮询小美 Agent 运行事件，并将新生成的图片/音频/视频自动下载入本地 CAS、落盘工作区并摆放到当前画布。
   */
  async poll(project: ProjectState, boardId: string): Promise<CanvasAgentPollResponse> {
    const safeBoardId = sanitizeBoardId(boardId);
    return this.#withLock(`${project.id}::${safeBoardId}`, async () => {
      const binding = await this.#load(project.id, safeBoardId);
      const jobId = binding.activeJobId;
      const cloudProjectId = binding.cloudProjectId;
      const threadId = binding.threadId;
      if (!jobId || !cloudProjectId || !threadId) {
        return {
          state: toPublicState(safeBoardId, binding, []),
          newlyPlacedElementIds: [],
        };
      }

      let terminal = false;
      let terminalStatus = "";
      let jobErrorText = "";
      let needsAskSourceLookup = false;
      const discoveredMedia: CanvasAgentMediaPart[] = [];

      for (let page = 0; page < 8; page += 1) {
        const res = await this.opts.cloudClient.getCloudAgentEvents(cloudProjectId, threadId, {
          jobId,
          afterSeq: binding.lastSeq,
          limit: 200,
        });

        for (const evt of res.events) {
          const outcome = applyAgentEventToBinding(binding, evt, jobId);
          if (outcome.needsAskSourceLookup) needsAskSourceLookup = true;
          if (outcome.media.length > 0) discoveredMedia.push(...outcome.media);
        }

        if (res.nextAfterSeq > binding.lastSeq) {
          binding.lastSeq = res.nextAfterSeq;
        }

        const job = res.job;
        terminalStatus = String(job?.status ?? "").toLowerCase();
        terminal = TERMINAL_JOB_STATUSES.has(terminalStatus);
        if (typeof job?.error === "string" && job.error.trim()) {
          jobErrorText = job.error.trim();
        }
        if (res.events.length < 200) break;
      }

      // 若本次出现 ask_user 事件，向持久化线程消息查出服务端权威 sourceMessageId（避免提交回答时 409 ask_user_expired）
      if (needsAskSourceLookup || (terminal && terminalStatus === "success")) {
        const msgRes = await this.opts.cloudClient
          .listCloudThreadMessages(cloudProjectId, threadId, { afterSeq: 0, limit: 200 })
          .catch(() => null);
        if (msgRes) {
          const latestAskMsgId = findLatestAskUserServerMessageId(msgRes.rawItems, jobId);
          if (latestAskMsgId) {
            binding.messages = binding.messages.map((m) =>
              m.role === "ask" && !m.answered ? { ...m, sourceMessageId: latestAskMsgId } : m,
            );
          }
          // 终态补齐任意仅投影在持久化 assistant 消息上的媒体输出
          if (terminal && (terminalStatus === "success" || terminalStatus === "succeeded")) {
            const latestMedia = extractLatestJobMediaFromThreadMessages(msgRes.rawItems, jobId);
            for (const m of latestMedia) {
              if (!discoveredMedia.some((d) => d.url === m.url && d.assetId === m.assetId)) {
                discoveredMedia.push(m);
              }
            }
          }
        }
      }

      // 将新产出的资产预热入本地 CAS + 物化工作区 + 无重叠放置到当前画布
      const newlyPlacedElementIds: string[] = [];
      let updatedBoardRevision: number | undefined;
      if (discoveredMedia.length > 0) {
        const placed = await this.#materializeAndPlaceMediaBatch(
          project,
          safeBoardId,
          binding,
          jobId,
          discoveredMedia,
        );
        newlyPlacedElementIds.push(...placed.placedElementIds);
        updatedBoardRevision = placed.boardRevision;
      }

      if (terminal) {
        binding.activeJobId = undefined;
        binding.activity = undefined;
        if (
          (terminalStatus === "failure" || terminalStatus === "failed" || terminalStatus === "error") &&
          jobErrorText
        ) {
          const last = binding.messages.at(-1);
          if (!(last?.role === "status" && last.kind === "error")) {
            binding.messages.push({
              id: `xm_err_${randomUUID()}`,
              role: "status",
              kind: "error",
              text: jobErrorText,
              createdAt: Date.now(),
            });
          }
        }
      }

      await this.#save(project.id, safeBoardId, binding);
      return {
        state: toPublicState(safeBoardId, binding, newlyPlacedElementIds),
        ...(updatedBoardRevision !== undefined ? { updatedBoardRevision } : {}),
        newlyPlacedElementIds,
      };
    });
  }

  /** 请求取消正在运行的小美 Agent 任务 */
  async cancel(project: ProjectState, boardId: string): Promise<CanvasAgentState> {
    const safeBoardId = sanitizeBoardId(boardId);
    return this.#withLock(`${project.id}::${safeBoardId}`, async () => {
      const binding = await this.#load(project.id, safeBoardId);
      if (binding.activeJobId && binding.cloudProjectId && binding.threadId) {
        await this.opts.cloudClient
          .cancelCloudAgentRun(binding.cloudProjectId, binding.threadId, binding.activeJobId)
          .catch(() => undefined);
      }
      return toPublicState(safeBoardId, binding, []);
    });
  }

  /** 手动将历史对话中的某个小美产出媒体再次放置到当前画布 */
  async placeMediaOnBoard(
    project: ProjectState,
    boardId: string,
    media: CanvasAgentMediaPart,
  ): Promise<{ readonly board: CanonicalCanvasBoard; readonly elementId: string }> {
    const safeBoardId = sanitizeBoardId(boardId);
    return this.#withLock(`${project.id}::${safeBoardId}`, async () => {
      const binding = await this.#load(project.id, safeBoardId);
      const placed = await this.#materializeAndPlaceMediaBatch(
        project,
        safeBoardId,
        binding,
        `manual_${Date.now().toString(36)}`,
        [media],
        true,
      );
      await this.#save(project.id, safeBoardId, binding);
      const latestBoard = await this.opts.canvasService.getBoard(project, safeBoardId);
      return {
        board: latestBoard,
        elementId: placed.placedElementIds[0] ?? "",
      };
    });
  }

  // ---------------------------------------------------------------------------
  // 内部辅助方法
  // ---------------------------------------------------------------------------

  async #ensureBoardCloudProject(
    project: ProjectState,
    boardId: string,
  ): Promise<{
    readonly cloudProjectId: string;
    readonly latestProject: ProjectState;
    readonly board: CanonicalCanvasBoard;
  }> {
    let latestProject = this.opts.projects.get(project.id) ?? project;
    if (!resolveProjectCloudId(latestProject)) {
      latestProject = await this.opts.localFirstSync.ensureLazyCloudProjectBinding(
        latestProject.id,
      );
    }
    let board = await this.opts.canvasService.getBoard(latestProject, boardId);
    if (boardId === "main") {
      const mainCloudId = board.cloudProjectId ?? resolveProjectCloudId(latestProject);
      if (!mainCloudId) throw new Error("主画布未能完成云端项目绑定。");
      return { cloudProjectId: mainCloudId, latestProject, board };
    }

    if (board.cloudProjectId && board.cloudGameId) {
      return { cloudProjectId: board.cloudProjectId, latestProject, board };
    }

    // 尚未绑定独立云画布的本地子画布：自动在所属 Game 下创建独立云画布并回写
    const created = await this.opts.localFirstSync.createCloudCanvasForProject(
      latestProject,
      board.title || boardId,
    );
    if (!created) {
      throw new Error("当前项目处于只读或离线状态，无法为子画布创建云端小美会话。");
    }
    const saved = await this.opts.canvasService.saveBoard(
      latestProject,
      {
        ...board,
        cloudGameId: created.cloudGameId,
        cloudProjectId: created.cloudProjectId,
        cloudRevision: 0,
        cloudSyncState: "synced",
      },
      "__internal_sync__",
    );
    board = saved.board;
    latestProject = this.opts.projects.get(project.id) ?? latestProject;
    return { cloudProjectId: created.cloudProjectId, latestProject, board };
  }

  async #ensureReferenceImageOnCloud(
    project: ProjectState,
    cloudProjectId: string,
    el: CanvasImageNode,
  ): Promise<{ readonly assetId: string; readonly url: string; readonly mimeType: string } | null> {
    if (el.media.cloudAssetId) {
      return {
        assetId: el.media.cloudAssetId,
        url:
          el.cloudMediaUrl ??
          `/api/project-assets/${encodeURIComponent(el.media.cloudAssetId)}/download`,
        mimeType: "image/png",
      };
    }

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
      const fullPath = path.join(project.workspacePath, el.workspaceBinding.relativePath);
      bytes = await readFile(fullPath).catch(() => null);
      if (el.workspaceBinding.relativePath.endsWith(".webp")) mimeType = "image/webp";
      else if (el.workspaceBinding.relativePath.endsWith(".jpg")) mimeType = "image/jpeg";
    }
    if (!bytes) return null;

    const sha256 = computeSha256Hex(bytes);
    const dedup = await this.opts.cloudClient
      .checkExistingAssetsBySha256({
        projectId: cloudProjectId,
        items: [{ sha256, kind: "image" }],
      })
      .catch(() => ({} as Record<string, { assetId: string; url?: string; mimeType?: string }>));
    const hit = dedup[sha256.toLowerCase()];
    if (hit) {
      return {
        assetId: hit.assetId,
        url: hit.url ?? `/api/project-assets/${encodeURIComponent(hit.assetId)}/download`,
        mimeType: hit.mimeType ?? mimeType,
      };
    }

    const uploaded = await this.opts.cloudClient.uploadProjectCanvasAsset({
      projectId: cloudProjectId,
      bytes,
      filename: `${el.id}.png`,
      mimeType,
      sha256,
      sourceKind: "user_upload",
    });
    return {
      assetId: uploaded.assetId,
      url: uploaded.url ?? `/api/project-assets/${encodeURIComponent(uploaded.assetId)}/download`,
      mimeType,
    };
  }

  async #materializeAndPlaceMediaBatch(
    project: ProjectState,
    boardId: string,
    binding: PersistedCanvasAgentBinding,
    jobId: string,
    mediaList: readonly CanvasAgentMediaPart[],
    allowDuplicate = false,
  ): Promise<{ readonly placedElementIds: readonly string[]; readonly boardRevision?: number }> {
    const board = await this.opts.canvasService.getBoard(project, boardId);
    const addedNodes: CanonicalCanvasElement[] = [];
    const placedElementIds: string[] = [];
    const writtenRelPaths: string[] = [];

    // 计算无重叠落点：放置在现有画布所有节点最下方一行横向排开
    let baseX = 80;
    let baseY = 80;
    if (board.elements.length > 0) {
      const minX = Math.min(...board.elements.map((e) => e.x));
      const maxBottom = Math.max(...board.elements.map((e) => e.y + e.height));
      baseX = Math.round(minX / 8) * 8;
      baseY = Math.round((maxBottom + 48) / 8) * 8;
    }

    let cursorX = baseX;
    for (let idx = 0; idx < mediaList.length; idx += 1) {
      const media = mediaList[idx]!;
      const dedupKey = `${jobId}::${media.assetId || media.url}`;
      if (!allowDuplicate && binding.placedMediaMap[dedupKey]) {
        continue;
      }

      const fetchTarget = media.downloadUrl || media.url;
      let localCasSha256 =
        media.localCasSha256 ||
        (media.assetId ? this.opts.localFirstSync.lookupLocalCasSha256(media.assetId) : undefined) ||
        this.opts.localFirstSync.lookupLocalCasSha256(fetchTarget);
      let downloadedBytes: Buffer | undefined;
      let resolvedMime = media.mimeType;

      if (isFetchableCloudMediaUrl(fetchTarget)) {
        const fetched = await this.opts.localFirstSync
          .resolveOrFetchCloudMedia(fetchTarget)
          .catch(() => null);
        if (fetched) {
          localCasSha256 = fetched.sha256;
          downloadedBytes = fetched.bytes;
          resolvedMime = fetched.mimeType || resolvedMime;
        }
      }

      // 将下载的资产同时物化写入本地工作区，供游戏引擎与 Coding Agent 直接调用
      let workspaceRelPath: string | undefined;
      if (downloadedBytes && isProjectTrustedToRun(project)) {
        const ext = MIME_TO_EXT[resolvedMime] ?? (media.kind === "audio" ? ".mp3" : media.kind === "video" ? ".mp4" : ".png");
        const subdir = media.kind === "audio" ? "assets/audio" : "assets/sprites";
        const safeLabel =
          (media.label || `xiaomei_${media.kind}`)
            .replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5]+/gu, "_")
            .replace(/^_+|_+$/gu, "")
            .slice(0, 36) || `xiaomei_${media.kind}`;
        workspaceRelPath = `${subdir}/${safeLabel}_${Date.now().toString(36).slice(-4)}_${idx}${ext}`;
        await this.opts.coordinator.writeBatchAtomically(project.workspacePath, [
          { relativePath: workspaceRelPath, content: downloadedBytes },
        ]);
        writtenRelPaths.push(workspaceRelPath);
      }

      const elId = `xm_${media.kind}_${Date.now().toString(36)}_${randomUUID().slice(0, 4)}`;
      if (media.kind === "image") {
        const dims = downloadedBytes ? sniffImageDimensions(downloadedBytes) : null;
        const natW = dims?.width ?? 256;
        const natH = dims?.height ?? 256;
        const maxSide = 280;
        const scale = Math.min(1, maxSide / Math.max(natW, natH));
        const dispW = Math.max(140, Math.round((natW * scale) / 8) * 8);
        const dispH = Math.max(140, Math.round((natH * scale) / 8) * 8);
        const isPixel = media.renderingMode === "pixelated";
        const imgNode: CanvasImageNode = {
          id: elId,
          type: "image",
          title: media.label || "小美生成图片",
          x: cursorX,
          y: baseY,
          width: dispW,
          height: dispH,
          ...(localCasSha256 ? { localCasSha256 } : {}),
          cloudMediaUrl: fetchTarget,
          media: {
            kind: resolvedMime === "image/gif" ? "animated-image" : "static-image",
            ...(media.assetId ? { cloudAssetId: media.assetId } : {}),
            revision: 1,
            naturalWidth: natW,
            naturalHeight: natH,
          },
          presentation: { sampling: isPixel ? "nearest" : "linear" },
          ...(workspaceRelPath
            ? { workspaceBinding: { schemaVersion: 1, relativePath: workspaceRelPath } }
            : {}),
        };
        addedNodes.push(imgNode);
        cursorX += dispW + 24;
      } else if (media.kind === "audio") {
        addedNodes.push({
          id: elId,
          type: "audio",
          title: media.label || "小美生成音效",
          x: cursorX,
          y: baseY,
          width: 240,
          height: 112,
          ...(localCasSha256 ? { localCasSha256 } : {}),
          cloudMediaUrl: fetchTarget,
          payload: {
            mimeType: resolvedMime,
            audioUrl: fetchTarget,
            downloadUrl: fetchTarget,
            ...(media.assetId ? { assetId: media.assetId } : {}),
            ...(media.durationSeconds !== undefined ? { durationSeconds: media.durationSeconds } : {}),
          },
          ...(workspaceRelPath
            ? { workspaceBinding: { schemaVersion: 1, relativePath: workspaceRelPath } }
            : {}),
        });
        cursorX += 264;
      } else {
        addedNodes.push({
          id: elId,
          type: "video",
          title: media.label || "小美生成视频",
          x: cursorX,
          y: baseY,
          width: 320,
          height: 200,
          ...(localCasSha256 ? { localCasSha256 } : {}),
          cloudMediaUrl: fetchTarget,
          payload: {
            mimeType: resolvedMime,
            videoUrl: fetchTarget,
            downloadUrl: fetchTarget,
            ...(media.assetId ? { assetId: media.assetId } : {}),
          },
          ...(workspaceRelPath
            ? { workspaceBinding: { schemaVersion: 1, relativePath: workspaceRelPath } }
            : {}),
        });
        cursorX += 344;
      }

      binding.placedMediaMap[dedupKey] = elId;
      placedElementIds.push(elId);

      // 回填时间线中对应媒体条目的 localCasSha256 与 placedElementId
      binding.messages = binding.messages.map((msg) => {
        if ((msg.role !== "assistant" && msg.role !== "tool") || !msg.media) return msg;
        let touched = false;
        const nextMedia = msg.media.map((part) => {
          if (part.url === media.url || (media.assetId && part.assetId === media.assetId)) {
            touched = true;
            return {
              ...part,
              ...(localCasSha256 ? { localCasSha256 } : {}),
              ...(workspaceRelPath ? { workspaceRelativePath: workspaceRelPath } : {}),
              placedElementId: elId,
            };
          }
          return part;
        });
        return touched ? { ...msg, media: nextMedia } : msg;
      });
    }

    if (addedNodes.length === 0) {
      return { placedElementIds: [] };
    }

    const saved = await this.opts.canvasService.saveBoard(project, {
      ...board,
      elements: [...board.elements, ...addedNodes],
    });
    if (writtenRelPaths.length > 0) {
      await this.opts.onWorkspaceMutated?.(project.id, writtenRelPaths, project.workspacePath);
    }
    return {
      placedElementIds,
      boardRevision: saved.board.revision,
    };
  }

  #storePath(projectId: string, boardId: string): string {
    const safeProj = projectId.replace(/[^a-zA-Z0-9_-]/gu, "_");
    const safeBoard = sanitizeBoardId(boardId);
    return path.join(this.opts.dataDirectory, "canvas-agent", safeProj, `${safeBoard}.json`);
  }

  async #load(projectId: string, boardId: string): Promise<PersistedCanvasAgentBinding> {
    try {
      const raw = JSON.parse(
        await readFile(this.#storePath(projectId, boardId), "utf8"),
      ) as Partial<PersistedCanvasAgentBinding>;
      return {
        ...(raw.cloudProjectId ? { cloudProjectId: raw.cloudProjectId } : {}),
        ...(raw.threadId ? { threadId: raw.threadId } : {}),
        threads: Array.isArray(raw.threads) ? raw.threads : [],
        ...(raw.activeJobId ? { activeJobId: raw.activeJobId } : {}),
        lastSeq: typeof raw.lastSeq === "number" ? raw.lastSeq : 0,
        ...(raw.activity ? { activity: raw.activity } : {}),
        settings: { ...DEFAULT_CANVAS_AGENT_SETTINGS, ...(raw.settings ?? {}) },
        messages: Array.isArray(raw.messages) ? raw.messages : [],
        placedMediaMap:
          raw.placedMediaMap && typeof raw.placedMediaMap === "object"
            ? { ...raw.placedMediaMap }
            : {},
      };
    } catch {
      return {
        threads: [],
        lastSeq: 0,
        settings: { ...DEFAULT_CANVAS_AGENT_SETTINGS },
        messages: [],
        placedMediaMap: {},
      };
    }
  }

  async #save(
    projectId: string,
    boardId: string,
    binding: PersistedCanvasAgentBinding,
  ): Promise<void> {
    const target = this.#storePath(projectId, boardId);
    await mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(binding, null, 2), "utf8");
    await rename(tmp, target);
  }

  #withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.#locks.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    const tail = next.then(
      () => undefined,
      () => undefined,
    );
    this.#locks.set(key, tail);
    void tail.finally(() => {
      if (this.#locks.get(key) === tail) this.#locks.delete(key);
    });
    return next;
  }
}

// ---------------------------------------------------------------------------
// 纯函数：事件解析、媒体提取与轻量图片尺寸探针
// ---------------------------------------------------------------------------

function sanitizeBoardId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/gu, "") || "main";
}

function toPublicState(
  boardId: string,
  binding: PersistedCanvasAgentBinding,
  lastPlacedElementIds: readonly string[],
): CanvasAgentState {
  return {
    boardId,
    cloudProjectId: binding.cloudProjectId ?? null,
    threadId: binding.threadId ?? null,
    threads: binding.threads,
    activeJobId: binding.activeJobId ?? null,
    running: Boolean(binding.activeJobId),
    activity: binding.activity ?? null,
    settings: binding.settings,
    messages: binding.messages,
    lastPlacedElementIds,
  };
}

function extractMediaFromPayload(payload: Record<string, unknown>): CanvasAgentMediaPart[] {
  const out: CanvasAgentMediaPart[] = [];
  const rawImages = Array.isArray(payload.images) ? payload.images : [];
  for (const item of rawImages) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const url = String(rec.downloadUrl ?? rec.imageUrl ?? rec.url ?? "").trim();
    if (!url) continue;
    out.push({
      kind: "image",
      ...(typeof rec.assetId === "string" && rec.assetId.trim() ? { assetId: rec.assetId.trim() } : {}),
      url,
      ...(typeof rec.downloadUrl === "string" && rec.downloadUrl.trim()
        ? { downloadUrl: rec.downloadUrl.trim() }
        : {}),
      mimeType: String(rec.mimeType ?? "image/png"),
      ...(rec.renderingMode === "pixelated" || rec.renderingMode === "smooth"
        ? { renderingMode: rec.renderingMode }
        : {}),
      ...(typeof (rec.label ?? rec.name) === "string"
        ? { label: String(rec.label ?? rec.name).trim() }
        : {}),
    });
  }

  const rawAudios = Array.isArray(payload.audios) ? payload.audios : [];
  for (const item of rawAudios) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const url = String(rec.downloadUrl ?? rec.audioUrl ?? rec.url ?? "").trim();
    if (!url) continue;
    out.push({
      kind: "audio",
      ...(typeof rec.assetId === "string" && rec.assetId.trim() ? { assetId: rec.assetId.trim() } : {}),
      url,
      ...(typeof rec.downloadUrl === "string" && rec.downloadUrl.trim()
        ? { downloadUrl: rec.downloadUrl.trim() }
        : {}),
      mimeType: String(rec.mimeType ?? "audio/mpeg"),
      ...(typeof (rec.label ?? rec.name) === "string"
        ? { label: String(rec.label ?? rec.name).trim() }
        : {}),
      ...(typeof rec.durationSeconds === "number" ? { durationSeconds: rec.durationSeconds } : {}),
    });
  }

  const rawVideos = Array.isArray(payload.videos) ? payload.videos : [];
  for (const item of rawVideos) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const url = String(rec.downloadUrl ?? rec.videoUrl ?? rec.url ?? "").trim();
    if (!url) continue;
    out.push({
      kind: "video",
      ...(typeof rec.assetId === "string" && rec.assetId.trim() ? { assetId: rec.assetId.trim() } : {}),
      url,
      ...(typeof rec.downloadUrl === "string" && rec.downloadUrl.trim()
        ? { downloadUrl: rec.downloadUrl.trim() }
        : {}),
      mimeType: String(rec.mimeType ?? "video/mp4"),
      ...(typeof (rec.label ?? rec.name) === "string"
        ? { label: String(rec.label ?? rec.name).trim() }
        : {}),
    });
  }
  return out;
}

function applyAgentEventToBinding(
  binding: PersistedCanvasAgentBinding,
  evt: Record<string, unknown>,
  jobId: string,
): { readonly media: readonly CanvasAgentMediaPart[]; readonly needsAskSourceLookup: boolean } {
  const kind = String(evt.kind ?? "").trim().toLowerCase();
  const payload =
    evt.payload && typeof evt.payload === "object"
      ? (evt.payload as Record<string, unknown>)
      : {};
  const createdAt = typeof evt.createdAt === "number" ? evt.createdAt : Date.now();
  const eventId = String(evt.id ?? `evt_${randomUUID()}`);

  if (kind === "tool_call") {
    const toolCallId = String(payload.toolCallId ?? payload.callId ?? eventId);
    const toolName = String(payload.toolName ?? payload.name ?? "tool");
    binding.activity = `正在调用工具：${toolName}`;
    const existingIdx = binding.messages.findIndex(
      (m) => m.role === "tool" && m.toolCallId === toolCallId,
    );
    if (existingIdx < 0) {
      binding.messages.push({
        id: `tool_${toolCallId}`,
        role: "tool",
        toolCallId,
        toolName,
        status: "running",
        createdAt,
      });
    }
    return { media: [], needsAskSourceLookup: false };
  }

  if (kind === "tool_result") {
    const toolCallId = String(payload.toolCallId ?? payload.callId ?? eventId);
    const toolName = String(payload.toolName ?? payload.name ?? "tool");
    const ok = payload.ok !== false;
    const summary =
      typeof payload.summary === "string" && payload.summary.trim()
        ? payload.summary.trim()
        : typeof (payload.error as { message?: unknown } | undefined)?.message === "string"
          ? String((payload.error as { message: string }).message)
          : undefined;
    const media = extractMediaFromPayload(payload);
    const existingIdx = binding.messages.findIndex(
      (m) => m.role === "tool" && m.toolCallId === toolCallId,
    );
    const nextCard: CanvasAgentMessage = {
      id: `tool_${toolCallId}`,
      role: "tool",
      toolCallId,
      toolName,
      status: ok ? "completed" : "error",
      ...(summary ? { summary } : {}),
      ...(media.length > 0 ? { media } : {}),
      createdAt,
    };
    if (existingIdx >= 0) {
      binding.messages[existingIdx] = nextCard;
    } else {
      binding.messages.push(nextCard);
    }
    binding.activity = ok ? `${toolName} 已完成` : `${toolName} 执行失败`;
    return { media, needsAskSourceLookup: false };
  }

  if (kind === "assistant_message" || kind === "finish") {
    const text =
      String(payload.text ?? payload.summary ?? payload.message ?? "").trim() ||
      (kind === "finish" ? "资产生成已完成。" : "");
    const media = extractMediaFromPayload(payload);
    if (!binding.messages.some((m) => m.id === eventId) && (text || media.length > 0)) {
      binding.messages.push({
        id: eventId,
        role: "assistant",
        text,
        ...(media.length > 0 ? { media } : {}),
        jobId,
        createdAt,
      });
    }
    return { media, needsAskSourceLookup: false };
  }

  if (kind === "ask_user") {
    const prompt = String(payload.prompt ?? payload.question ?? payload.text ?? "").trim();
    const rawOpts = Array.isArray(payload.options) ? payload.options : [];
    const options: CanvasAgentAskOption[] = rawOpts
      .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === "object"))
      .map((o) => ({
        id: String(o.id ?? "").trim(),
        label: String(o.label ?? o.id ?? "").trim(),
        ...(typeof o.description === "string" && o.description.trim()
          ? { description: o.description.trim() }
          : {}),
      }))
      .filter((o) => o.id.length > 0 && o.label.length > 0);
    const sourceMessageId = String(payload.messageId ?? payload.sourceMessageId ?? eventId);
    if (!binding.messages.some((m) => m.id === eventId)) {
      binding.messages.push({
        id: eventId,
        role: "ask",
        sourceMessageId,
        prompt: prompt || "请确认创作方向：",
        options,
        multiSelect: Boolean(payload.multiSelect),
        allowFreeText: payload.allowFreeText !== false,
        answered: false,
        createdAt,
      });
    }
    binding.activity = undefined;
    return { media: [], needsAskSourceLookup: true };
  }

  if (kind === "error") {
    const text = String(payload.message ?? "小美 Agent 运行出错。");
    binding.messages.push({
      id: eventId,
      role: "status",
      kind: "error",
      text,
      createdAt,
    });
    return { media: [], needsAskSourceLookup: false };
  }

  if (kind === "cancelled") {
    binding.messages.push({
      id: eventId,
      role: "status",
      kind: "cancelled",
      text: "已取消本次生成任务。",
      createdAt,
    });
    return { media: [], needsAskSourceLookup: false };
  }

  if (kind === "status" || kind === "thinking" || kind === "plan") {
    const msg = String(payload.message ?? payload.text ?? payload.stage ?? "").trim();
    if (msg) binding.activity = msg;
  }

  return { media: [], needsAskSourceLookup: false };
}

function findLatestAskUserServerMessageId(
  rawMessages: readonly Record<string, unknown>[],
  jobId: string,
): string | null {
  for (let i = rawMessages.length - 1; i >= 0; i -= 1) {
    const msg = rawMessages[i]!;
    const parts = Array.isArray(msg.parts) ? msg.parts : [];
    for (const part of parts) {
      if (!part || typeof part !== "object") continue;
      const p = part as Record<string, unknown>;
      if (p.type !== "hidden" || !p.content || typeof p.content !== "object") continue;
      const content = p.content as Record<string, unknown>;
      if (content.kind === "ask_user") {
        const partJobId = String(content.jobId ?? "").trim();
        if (!partJobId || partJobId === jobId) {
          const id = String(msg.id ?? "").trim();
          if (id) return id;
        }
      }
    }
  }
  return null;
}

function extractLatestJobMediaFromThreadMessages(
  rawMessages: readonly Record<string, unknown>[],
  jobId: string,
): CanvasAgentMediaPart[] {
  const out: CanvasAgentMediaPart[] = [];
  for (const msg of rawMessages) {
    if (msg.role === "user") continue;
    const parts = Array.isArray(msg.parts) ? msg.parts : [];
    const projPart = parts.find(
      (p) =>
        p &&
        typeof p === "object" &&
        (p as Record<string, unknown>).type === "hidden" &&
        ((p as { content?: { kind?: unknown } }).content?.kind === "agent_projection"),
    ) as { content?: { jobId?: unknown } } | undefined;
    const msgJobId = String(projPart?.content?.jobId ?? msg.jobId ?? "").trim();
    if (msgJobId && msgJobId !== jobId) continue;

    for (const part of parts) {
      if (!part || typeof part !== "object") continue;
      const p = part as Record<string, unknown>;
      if (p.type !== "image" && p.type !== "audio" && p.type !== "video") continue;
      const url = String(p.downloadUrl ?? p.content ?? "").trim();
      if (!url) continue;
      out.push({
        kind: p.type,
        ...(typeof p.assetId === "string" && p.assetId.trim() ? { assetId: p.assetId.trim() } : {}),
        url,
        ...(typeof p.downloadUrl === "string" && p.downloadUrl.trim()
          ? { downloadUrl: p.downloadUrl.trim() }
          : {}),
        mimeType: String(p.mimeType ?? (p.type === "audio" ? "audio/mpeg" : p.type === "video" ? "video/mp4" : "image/png")),
        ...(p.renderingMode === "pixelated" || p.renderingMode === "smooth"
          ? { renderingMode: p.renderingMode }
          : {}),
        ...(typeof p.label === "string" && p.label.trim() ? { label: p.label.trim() } : {}),
        ...(typeof p.durationSeconds === "number" ? { durationSeconds: p.durationSeconds } : {}),
      });
    }
  }
  return out;
}

function rebuildMessagesFromCloudThread(
  rawMessages: readonly Record<string, unknown>[],
  placedMediaMap: Readonly<Record<string, string>>,
  lookupCas: (key: string) => string | undefined,
): CanvasAgentMessage[] {
  const out: CanvasAgentMessage[] = [];
  const answeredAskIds = new Set<string>();

  for (const msg of rawMessages) {
    const parts = Array.isArray(msg.parts) ? msg.parts : [];
    for (const p of parts) {
      if (p && typeof p === "object" && (p as Record<string, unknown>).type === "hidden") {
        const c = (p as { content?: Record<string, unknown> }).content;
        if (c?.kind === "ask_user_submission" && typeof c.sourceMessageId === "string") {
          answeredAskIds.add(c.sourceMessageId);
        }
      }
    }
  }

  for (const msg of rawMessages) {
    const id = String(msg.id ?? `msg_${randomUUID()}`);
    const role = String(msg.role ?? "assistant");
    const createdAt = typeof msg.createdAt === "number" ? msg.createdAt : Date.now();
    const parts = Array.isArray(msg.parts) ? msg.parts : [];

    const textChunks: string[] = [];
    const media: CanvasAgentMediaPart[] = [];
    let askPayload: Record<string, unknown> | null = null;
    let msgJobId: string | undefined;

    for (const rawPart of parts) {
      if (!rawPart || typeof rawPart !== "object") continue;
      const p = rawPart as Record<string, unknown>;
      if (p.type === "text" && typeof p.content === "string" && p.content.trim()) {
        textChunks.push(p.content.trim());
      } else if (p.type === "image" || p.type === "audio" || p.type === "video") {
        const url = String(p.downloadUrl ?? p.content ?? "").trim();
        if (!url) continue;
        const assetId = typeof p.assetId === "string" && p.assetId.trim() ? p.assetId.trim() : undefined;
        const localCas = (assetId ? lookupCas(assetId) : undefined) ?? lookupCas(url);
        const placedId = Object.entries(placedMediaMap).find(
          ([k]) => (assetId && k.endsWith(`::${assetId}`)) || k.endsWith(`::${url}`),
        )?.[1];
        media.push({
          kind: p.type,
          ...(assetId ? { assetId } : {}),
          url,
          ...(typeof p.downloadUrl === "string" ? { downloadUrl: p.downloadUrl } : {}),
          mimeType: String(p.mimeType ?? (p.type === "audio" ? "audio/mpeg" : "image/png")),
          ...(p.renderingMode === "pixelated" || p.renderingMode === "smooth"
            ? { renderingMode: p.renderingMode }
            : {}),
          ...(typeof p.label === "string" ? { label: p.label } : {}),
          ...(typeof p.durationSeconds === "number" ? { durationSeconds: p.durationSeconds } : {}),
          ...(localCas ? { localCasSha256: localCas } : {}),
          ...(placedId ? { placedElementId: placedId } : {}),
        });
      } else if (p.type === "hidden" && p.content && typeof p.content === "object") {
        const c = p.content as Record<string, unknown>;
        if (c.kind === "ask_user") askPayload = c;
        if (c.kind === "agent_projection" && typeof c.jobId === "string") msgJobId = c.jobId;
      }
    }

    if (role === "user") {
      const attachments = media
        .filter((m) => m.kind === "image")
        .map((m, idx) => ({
          label: m.label || `参考图 ${idx + 1}`,
          previewUrl: m.url,
          ...(m.localCasSha256 ? { localCasSha256: m.localCasSha256 } : {}),
        }));
      out.push({
        id,
        role: "user",
        text: textChunks.join("\n") || (attachments.length > 0 ? "参考图片" : ""),
        ...(attachments.length > 0 ? { attachments } : {}),
        createdAt,
      });
    } else if (askPayload) {
      const rawOpts = Array.isArray(askPayload.options) ? askPayload.options : [];
      const options: CanvasAgentAskOption[] = rawOpts
        .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === "object"))
        .map((o) => ({
          id: String(o.id ?? "").trim(),
          label: String(o.label ?? o.id ?? "").trim(),
          ...(typeof o.description === "string" && o.description.trim()
            ? { description: o.description.trim() }
            : {}),
        }))
        .filter((o) => o.id && o.label);
      out.push({
        id,
        role: "ask",
        sourceMessageId: id,
        prompt: String(askPayload.prompt ?? textChunks.join("\n") ?? "").trim(),
        options,
        multiSelect: Boolean(askPayload.multiSelect),
        allowFreeText: askPayload.allowFreeText !== false,
        answered: answeredAskIds.has(id),
        createdAt,
      });
    } else if (textChunks.length > 0 || media.length > 0) {
      out.push({
        id,
        role: "assistant",
        text: textChunks.join("\n"),
        ...(media.length > 0 ? { media } : {}),
        ...(msgJobId ? { jobId: msgJobId } : {}),
        createdAt,
      });
    }
  }

  return out;
}

function formatActivityFromStage(stage: string): string {
  const s = stage.trim().toLowerCase();
  if (s === "queued") return "小美任务排队中...";
  if (s === "running") return "小美正在生成资产...";
  return `小美处理中 (${stage})`;
}

/** 轻量读取 PNG / GIF / JPEG 头部真实像素尺寸（零第三方原生依赖） */
function sniffImageDimensions(bytes: Buffer): { readonly width: number; readonly height: number } | null {
  if (bytes.byteLength < 24) return null;
  // PNG: 89 50 4E 47 ... IHDR width @16, height @20 (uint32 BE)
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    if (width > 0 && height > 0 && width <= 16384 && height <= 16384) {
      return { width, height };
    }
  }
  // GIF: 47 49 46 38 ... width @6, height @8 (uint16 LE)
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    const width = bytes.readUInt16LE(6);
    const height = bytes.readUInt16LE(8);
    if (width > 0 && height > 0) return { width, height };
  }
  return null;
}
