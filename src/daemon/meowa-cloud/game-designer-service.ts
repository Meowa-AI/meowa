// 策划 Agent（立项）云端代理服务
// 复用 meowart-server /api/v2/game-designer/* 异步管线：
//   POST /api/v2/game-designer/runs（202 + Idempotency-Key）→ GET /runs/{jobId}/events 游标轮询 → 终态后拉取设计文档
// 本地只保存「本机项目 ↔ 云端策划项目/会话」绑定与由事件重建的对话记录（存于守护进程数据目录，不进工作区快照），
// 设计文档在每轮结束后经 WorkspaceWriteCoordinator 镜像到工作区 design/kickoff/，已被用户手改的文件绝不静默覆盖。

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  GAME_DESIGNER_ERROR_CODES,
  GAME_DESIGNER_WORKSPACE_DIR,
  type GameDesignerAskOption,
  type GameDesignerDocContent,
  type GameDesignerDocSummary,
  type GameDesignerMessage,
  type GameDesignerState,
  type GameDesignerSubmitRequest,
  type GameDesignerThreadInfo,
} from "../../shared/game-designer-contract.js";
import { resolveProjectCloudId, type ProjectState } from "../../shared/contracts.js";
import {
  computeSha256Hex,
  type AtomicFileWriteSpec,
  type WorkspaceWriteCoordinator,
} from "../workspace/write-coordinator.js";
import type { MeowaCloudAuthManager } from "./pkce-auth.js";

/** 带稳定错误码的业务异常，路由层据此返回给渲染层做双语展示 */
export class GameDesignerError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly httpStatus = 409,
  ) {
    super(message);
    this.name = "GameDesignerError";
  }
}

/** 持久化的绑定与对话记录（严格分离聊天消息 server_seq 游标与单次运行事件 lastSeq 游标） */
interface GameDesignerBinding {
  cloudProjectId?: string;
  threadId?: string;
  threads?: GameDesignerThreadInfo[];
  activeJobId?: string;
  /** 当前运行任务已消费到的事件序号游标（/runs/{jobId}/events） */
  lastSeq: number;
  /** 当前会话线程已水合到的持久化聊天消息序号游标（/threads/{tid}/messages） */
  lastMessageServerSeq?: number;
  activity?: string;
  messages: GameDesignerMessage[];
  docs: GameDesignerDocSummary[];
  /** 每个云端文档路径最近一次镜像到本地的修订号与写入内容哈希（用于检测用户手改） */
  synced: Record<string, { revision: number; sha256: string }>;
  syncConflicts: string[];
}

/** 云端任务终态（兼容 v1 success/failure 与 v2 succeeded/failed 两套命名） */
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

/** 默认运行设置，与网页端策划 Agent 保持一致（自动执行工具、单轮预算上限 200 积分） */
const DEFAULT_AGENT_SETTINGS = {
  agent_profile: "game_designer",
  quality: "standard",
  budget_cap_credits: 200,
  auto_execute_tools: true,
  confirm_paid_tools: false,
} as const;

/** 单次轮询最多拉取的事件条数 */
const EVENTS_PAGE_LIMIT = 200;

export interface GameDesignerServiceOptions {
  readonly dataDirectory: string;
  readonly cloudAuth: MeowaCloudAuthManager;
  readonly coordinator: WorkspaceWriteCoordinator;
  /** 可选注入：首次立项创建专属云项目后同步写回 ProjectState.cloudBinding，确保策划与画布共享同一云 Project */
  readonly onCloudProjectBound?: (
    project: ProjectState,
    cloudProjectId: string,
  ) => Promise<void>;
  /** 设计文档镜像写入工作区后的回调（记录修订并广播 workspace.changed） */
  readonly onWorkspaceWritten: (
    project: ProjectState,
    writtenPaths: readonly string[],
  ) => Promise<void>;
}

export class GameDesignerService {
  readonly #options: GameDesignerServiceOptions;
  /** 按项目串行化状态读写，避免并发轮询互相覆盖游标 */
  readonly #locks = new Map<string, Promise<unknown>>();

  constructor(options: GameDesignerServiceOptions) {
    this.#options = options;
  }

  /** 读取当前状态快照（不访问云端） */
  async getState(project: ProjectState): Promise<GameDesignerState> {
    return this.#withLock(project.id, async () => toState(await this.#load(project.id)));
  }

  /** 提交一轮用户消息或选择题回答，返回最新状态 */
  async submit(
    project: ProjectState,
    input: GameDesignerSubmitRequest,
  ): Promise<GameDesignerState> {
    return this.#withLock(project.id, async () => {
      const binding = await this.#load(project.id);
      if (binding.activeJobId) {
        throw new GameDesignerError(
          GAME_DESIGNER_ERROR_CODES.alreadyRunning,
          "Game designer is still working on the previous message.",
        );
      }

      // 若本地工程尚未绑定云端项目，先复用工程绑定的云项目或调用 POST /api/projects 创建独立普通云项目，
      // 严禁省略 project_id 导致多个本地工程落入共享隐藏的 api_game_designer 项目并互相串线程！
      if (!binding.cloudProjectId) {
        const existingCloudId = resolveProjectCloudId(project);
        if (existingCloudId) {
          binding.cloudProjectId = existingCloudId;
        } else {
          const createdId = await this.#ensureDedicatedCloudProject(project);
          if (createdId) {
            binding.cloudProjectId = createdId;
            await this.#options.onCloudProjectBound?.(project, createdId).catch(() => undefined);
          }
        }
      }

      const body: Record<string, unknown> = {
        kind: input.kind,
        language: input.language,
        agent_settings: { ...DEFAULT_AGENT_SETTINGS, language: input.language },
        client_operation_id: randomUUID(),
        ...(binding.cloudProjectId ? { project_id: binding.cloudProjectId } : {}),
        ...(binding.threadId ? { thread_id: binding.threadId } : {}),
      };

      let userText: string;
      if (input.kind === "user_message") {
        userText = input.prompt.trim();
        if (!userText) throw new GameDesignerError("INVALID_PROMPT", "Prompt is required.", 400);
        body.prompt = userText;
      } else {
        const ask = binding.messages.find(
          (m): m is Extract<GameDesignerMessage, { role: "ask" }> =>
            m.role === "ask" && m.id === input.askMessageId,
        );
        if (!ask || ask.answered) {
          throw new GameDesignerError(
            GAME_DESIGNER_ERROR_CODES.askExpired,
            "This question has expired.",
          );
        }
        const freeText = input.freeText?.trim() ?? "";
        body.source_message_id = ask.sourceMessageId;
        body.selected_option_ids = [...input.selectedOptionIds];
        if (freeText) body.free_text = freeText;
        // 用户侧气泡展示所选项文本与补充说明
        const labels = ask.options
          .filter((o) => input.selectedOptionIds.includes(o.id))
          .map((o) => o.label);
        userText = [...labels, freeText].filter(Boolean).join("\n");
      }

      let raw: Record<string, unknown>;
      try {
        raw = await this.#cloudFetch("/api/v2/game-designer/runs", {
          method: "POST",
          headers: { "Idempotency-Key": String(body.client_operation_id) },
          body: JSON.stringify(body),
        });
      } catch (err) {
        // 若选择题在网页端已被抢先回答导致过期冲突，立即重新水合云端线程消息刷新本地状态
        if (
          err instanceof GameDesignerError &&
          err.code === GAME_DESIGNER_ERROR_CODES.askExpired &&
          binding.cloudProjectId
        ) {
          await this.#hydrateFromRemoteBinding(project, binding, { forceMessages: true }).catch(
            () => undefined,
          );
          await this.#save(project.id, binding);
        }
        throw err;
      }

      const jobId = readString(raw, "job_id") ?? readString(raw, "run_id");
      if (!jobId) throw new Error("Cloud game designer run did not return a job id.");
      binding.cloudProjectId = readString(raw, "project_id") ?? binding.cloudProjectId;
      binding.threadId = readString(raw, "thread_id") ?? binding.threadId;
      binding.activeJobId = jobId;
      binding.lastSeq = 0;
      binding.activity = undefined;
      // 新一轮开始后，此前所有未作答的选择题全部失效
      binding.messages = binding.messages.map((m) =>
        m.role === "ask" && !m.answered ? { ...m, answered: true } : m,
      );
      binding.messages.push({
        id: `user_${randomUUID()}`,
        role: "user",
        text: userText,
        createdAt: Date.now(),
      });
      await this.#save(project.id, binding);
      return toState(binding);
    });
  }

  /** 增量拉取运行事件；进入终态后刷新文档树并镜像到工作区 */
  async poll(project: ProjectState): Promise<GameDesignerState> {
    return this.#withLock(project.id, async () => {
      const binding = await this.#load(project.id);
      const jobId = binding.activeJobId;
      if (!jobId) return toState(binding);

      let terminal = false;
      // 一次轮询内把积压事件全部追平（每页最多 200 条）
      for (let page = 0; page < 10; page += 1) {
        const raw = await this.#cloudFetch(
          `/api/v2/game-designer/runs/${encodeURIComponent(jobId)}/events?after_seq=${binding.lastSeq}&limit=${EVENTS_PAGE_LIMIT}`,
        );
        const items = Array.isArray(raw.items) ? raw.items : [];
        for (const item of items) {
          if (item && typeof item === "object") {
            applyEvent(binding, item as Record<string, unknown>);
          }
        }
        const nextSeq = Number(raw.next_after_seq);
        if (Number.isFinite(nextSeq) && nextSeq > binding.lastSeq) binding.lastSeq = nextSeq;

        const job = raw.job && typeof raw.job === "object" ? (raw.job as Record<string, unknown>) : null;
        const status = String(job?.status ?? "").toLowerCase();
        terminal = TERMINAL_JOB_STATUSES.has(status);
        if (terminal && (status === "failure" || status === "failed" || status === "error")) {
          const lastStatus = binding.messages.at(-1);
          if (!(lastStatus?.role === "status" && lastStatus.kind === "error")) {
            binding.messages.push({
              id: `status_${randomUUID()}`,
              role: "status",
              kind: "error",
              text: String(job?.error ?? "Game designer run failed."),
              createdAt: Date.now(),
            });
          }
        }
        if (items.length < EVENTS_PAGE_LIMIT) break;
      }

      if (terminal) {
        binding.activeJobId = undefined;
        binding.activity = undefined;
        await this.#save(project.id, binding);
        // 文档同步失败不影响对话结果，下轮结束时会重试
        await this.#syncDocs(project, binding).catch(() => undefined);
      }
      await this.#save(project.id, binding);
      return toState(binding);
    });
  }

  /** 请求取消当前运行（走 v2 统一任务取消接口，Agent 会优雅收尾并产出 cancelled 事件） */
  async cancel(project: ProjectState): Promise<GameDesignerState> {
    return this.#withLock(project.id, async () => {
      const binding = await this.#load(project.id);
      if (binding.activeJobId) {
        await this.#cloudFetch(
          `/api/v2/jobs/${encodeURIComponent(binding.activeJobId)}/cancel`,
          { method: "POST", body: "{}" },
        );
      }
      return toState(binding);
    });
  }

  /** 手动刷新文档树并镜像到工作区 */
  async syncDocs(project: ProjectState): Promise<GameDesignerState> {
    return this.#withLock(project.id, async () => {
      const binding = await this.#load(project.id);
      if (!binding.cloudProjectId) {
        const boundId = resolveProjectCloudId(project);
        if (boundId) binding.cloudProjectId = boundId;
      }
      await this.#syncDocs(project, binding);
      await this.#save(project.id, binding);
      return toState(binding);
    });
  }

  /**
   * 零云端写入副作用水合（Hydrate）：
   * 从网页端已有的策划项目完整拉取全部策划线程、分页重建聊天记录（含权威 ask_user sourceMessageId）、
   * 探测并无缝接力网页端正在运行的 active-run 事件流，以及带双向哈希冲突保护地镜像 ProjectDesignDoc 至 design/kickoff/。
   * 铁律：水合过程绝不修改 main.json 画布或调用 PUT /canvas，保证云端 canvasRevision 与 previewKind 100% 零变化！
   */
  async hydrateFromCloudProject(
    project: ProjectState,
    options?: {
      readonly cloudProjectId?: string;
      readonly threadId?: string;
      readonly forceMessages?: boolean;
    },
  ): Promise<GameDesignerState> {
    return this.#withLock(project.id, async () => {
      const binding = await this.#load(project.id);
      const targetCloudId =
        options?.cloudProjectId?.trim() ||
        binding.cloudProjectId ||
        resolveProjectCloudId(project);
      if (!targetCloudId || !this.#options.cloudAuth.getAccessToken()) {
        return toState(binding);
      }
      binding.cloudProjectId = targetCloudId;
      await this.#hydrateFromRemoteBinding(project, binding, {
        ...(options?.threadId ? { preferredThreadId: options.threadId } : {}),
        forceMessages: options?.forceMessages ?? binding.messages.length === 0,
      });
      await this.#save(project.id, binding);
      return toState(binding);
    });
  }

  /**
   * 解决本地 design/kickoff/*.md 与云端 ProjectDesignDoc 的双端并发编辑冲突：
   * - `"adopt-cloud"`：用云端最新版本覆盖本地文件并清除冲突标记；
   * - `"keep-local"`：将本地磁盘修改推送回云端 `PUT /api/v2/game-designer/projects/:id/docs/file` 并更新同步基线。
   */
  async resolveDocConflict(
    project: ProjectState,
    docPath: string,
    strategy: "adopt-cloud" | "keep-local",
  ): Promise<GameDesignerState> {
    return this.#withLock(project.id, async () => {
      const binding = await this.#load(project.id);
      if (!binding.cloudProjectId) {
        throw new GameDesignerError("GAME_DESIGNER_NOT_BOUND", "No bound cloud project.", 404);
      }
      const normalizedCloudDocPath = docPath
        .replace(/\\/gu, "/")
        .replace(/^\/+/u, "")
        .replace(/^design\/kickoff\//u, "");
      const relTarget = toWorkspaceDocPath(normalizedCloudDocPath);
      if (!relTarget) {
        throw new GameDesignerError("INVALID_DOC_PATH", "Invalid design document path.", 400);
      }
      const fullLocalPath = path.join(project.workspacePath, relTarget);

      if (strategy === "adopt-cloud") {
        const file = await this.#cloudFetch(
          `/api/v2/game-designer/projects/${encodeURIComponent(binding.cloudProjectId)}/docs/file?path=${encodeURIComponent(normalizedCloudDocPath)}`,
        );
        const content = typeof file.content === "string" ? file.content : "";
        const revision = Number(file.revision ?? 0);
        const result = await this.#options.coordinator.writeBatchAtomically(
          project.workspacePath,
          [{ relativePath: relTarget, content }],
        );
        binding.synced[normalizedCloudDocPath] = { revision, sha256: computeSha256Hex(content) };
        binding.syncConflicts = binding.syncConflicts.filter(
          (p) => p !== relTarget && p !== normalizedCloudDocPath,
        );
        await this.#options.onWorkspaceWritten(project, result.writtenPaths);
      } else {
        const localContent = await readFile(fullLocalPath, "utf8");
        const updated = await this.#cloudFetch(
          `/api/v2/game-designer/projects/${encodeURIComponent(binding.cloudProjectId)}/docs/file`,
          {
            method: "PUT",
            body: JSON.stringify({
              path: normalizedCloudDocPath,
              content: localContent,
            }),
          },
        );
        const nextRev = Number(
          updated.revision ?? (binding.synced[normalizedCloudDocPath]?.revision ?? 0) + 1,
        );
        binding.synced[normalizedCloudDocPath] = {
          revision: nextRev,
          sha256: computeSha256Hex(localContent),
        };
        binding.syncConflicts = binding.syncConflicts.filter(
          (p) => p !== relTarget && p !== normalizedCloudDocPath,
        );
      }

      await this.#syncDocs(project, binding).catch(() => undefined);
      await this.#save(project.id, binding);
      return toState(binding);
    });
  }

  /** 读取单个云端设计文档正文 */
  async readDoc(project: ProjectState, docPath: string): Promise<GameDesignerDocContent> {
    const binding = await this.#withLock(project.id, () => this.#load(project.id));
    if (!binding.cloudProjectId) {
      throw new GameDesignerError("GAME_DESIGNER_NOT_BOUND", "No design documents yet.", 404);
    }
    const raw = await this.#cloudFetch(
      `/api/v2/game-designer/projects/${encodeURIComponent(binding.cloudProjectId)}/docs/file?path=${encodeURIComponent(docPath)}`,
    );
    return {
      path: readString(raw, "path") ?? docPath,
      label: readString(raw, "label") ?? docPath,
      revision: Number(raw.revision ?? 0),
      content: typeof raw.content === "string" ? raw.content : "",
    };
  }

  // ---------------------------------------------------------------------------

  /** 拉取云端文档树，把有新修订的文档写入 design/kickoff/（跳过被用户手改的文件） */
  async #syncDocs(project: ProjectState, binding: GameDesignerBinding): Promise<void> {
    if (!binding.cloudProjectId) return;
    const cloudProjectId = binding.cloudProjectId;
    const tree = await this.#cloudFetch(
      `/api/v2/game-designer/projects/${encodeURIComponent(cloudProjectId)}/docs`,
    );
    const items = (Array.isArray(tree.items) ? tree.items : []).filter(
      (i): i is Record<string, unknown> => Boolean(i && typeof i === "object"),
    );

    const docs: GameDesignerDocSummary[] = [];
    const writes: AtomicFileWriteSpec[] = [];
    const pendingSynced: Record<string, { revision: number; sha256: string }> = {};
    const conflicts: string[] = [];

    for (const item of items) {
      const docPath = readString(item, "path");
      if (!docPath) continue;
      const revision = Number(item.revision ?? 0);
      const relTarget = toWorkspaceDocPath(docPath);
      const lineCount = Number(item.line_count ?? 0);
      docs.push({
        path: docPath,
        label: readString(item, "label") ?? docPath,
        role: item.role === "analysis" ? "analysis" : "design",
        ...(readString(item, "phase_label") ? { phaseLabel: readString(item, "phase_label") } : {}),
        lineCount: Number.isFinite(lineCount) ? lineCount : 0,
        revision,
        ...(relTarget ? { workspacePath: relTarget } : {}),
      });
      // 空文档或非法路径不落盘
      if (!relTarget || lineCount <= 0) continue;

      const previous = binding.synced[docPath];
      const diskSha = await readFileSha(path.join(project.workspacePath, relTarget));
      if (previous && previous.revision === revision && diskSha !== null) continue;
      // 磁盘已有文件但与上次写入的内容不同（或从未由本服务写过）：视为用户手改，拒绝覆盖
      if (diskSha !== null && diskSha !== previous?.sha256) {
        conflicts.push(relTarget);
        continue;
      }

      const file = await this.#cloudFetch(
        `/api/v2/game-designer/projects/${encodeURIComponent(cloudProjectId)}/docs/file?path=${encodeURIComponent(docPath)}`,
      );
      const content = typeof file.content === "string" ? file.content : "";
      if (!content) continue;
      writes.push({ relativePath: relTarget, content, expectedSha256: diskSha });
      pendingSynced[docPath] = { revision, sha256: computeSha256Hex(content) };
    }

    binding.docs = docs;
    binding.syncConflicts = conflicts;
    if (writes.length === 0) return;

    const result = await this.#options.coordinator.writeBatchAtomically(
      project.workspacePath,
      writes,
    );
    Object.assign(binding.synced, pendingSynced);
    await this.#options.onWorkspaceWritten(project, result.writtenPaths);
  }

  /**
   * 内部只读水合：分页拉取策划会话消息、探测接力网页端 active-run、同步设计文档树（零云画布副作用）
   */
  async #hydrateFromRemoteBinding(
    project: ProjectState,
    binding: GameDesignerBinding,
    opts?: { readonly preferredThreadId?: string; readonly forceMessages?: boolean },
  ): Promise<void> {
    const cloudProjectId = binding.cloudProjectId;
    if (!cloudProjectId) return;

    // 1. 拉取项目 Manifest 解析全部策划线程（支持多轮续接线程切换）
    const manifest = await this.#cloudFetch(
      `/api/projects/${encodeURIComponent(cloudProjectId)}`,
    ).catch(() => ({} as Record<string, unknown>));
    let rawThreads: unknown[] = Array.isArray(manifest.threads) ? manifest.threads : [];
    if (!Array.isArray(manifest.threads)) {
      const threadsRes = await this.#cloudFetch(
        `/api/projects/${encodeURIComponent(cloudProjectId)}/threads`,
      ).catch(() => null);
      if (threadsRes) {
        if (Array.isArray(threadsRes.items)) rawThreads = threadsRes.items;
        else if (Array.isArray(threadsRes.threads)) rawThreads = threadsRes.threads;
      }
    }
    const gdThreads: GameDesignerThreadInfo[] = rawThreads
      .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === "object"))
      .filter((t) => {
        if (t.archived === true) return false;
        const kind = String(t.kind ?? "").toLowerCase();
        const title = String(t.title ?? "");
        return (
          kind === "agent" ||
          kind === "game-designer" ||
          kind === "game_designer" ||
          title === "Game Designer" ||
          /^game design/iu.test(title.trim())
        );
      })
      .map((t) => ({
        id: String(t.id ?? ""),
        title: String(t.title ?? "Game Designer"),
        lastMessageAt: typeof t.lastMessageAt === "number" ? t.lastMessageAt : null,
      }))
      .filter((t) => t.id.length > 0);

    if (gdThreads.length > 0) {
      binding.threads = gdThreads;
    }

    const nextThreadId =
      opts?.preferredThreadId?.trim() ||
      (binding.threadId && gdThreads.some((t) => t.id === binding.threadId)
        ? binding.threadId
        : gdThreads[0]?.id ?? binding.threadId);

    const switchedThread = Boolean(nextThreadId && nextThreadId !== binding.threadId);
    if (nextThreadId) {
      binding.threadId = nextThreadId;
    }

    // 2. 分页拉取持久化聊天消息并重建对话（与事件游标 lastSeq 独立保存 lastMessageServerSeq）
    if (binding.threadId && (opts?.forceMessages || switchedThread || binding.messages.length === 0)) {
      const allRawMsgs: Record<string, unknown>[] = [];
      let cursor = 0;
      for (let page = 0; page < 10; page += 1) {
        const pageRes = await this.#cloudFetch(
          `/api/projects/${encodeURIComponent(cloudProjectId)}/threads/${encodeURIComponent(binding.threadId)}/messages?after_seq=${String(cursor)}&limit=200`,
        ).catch(() => null);
        if (!pageRes) break;
        const items = (Array.isArray(pageRes.items) ? pageRes.items : []).filter(
          (m): m is Record<string, unknown> => Boolean(m && typeof m === "object"),
        );
        allRawMsgs.push(...items);
        const nextAfter = Number(pageRes.nextAfterSeq);
        if (!Number.isFinite(nextAfter) || nextAfter <= cursor || items.length < 200) {
          if (items.length > 0) {
            const maxSeq = Math.max(
              cursor,
              ...items.map((m) => Number(m.serverSeq ?? 0) || 0),
            );
            cursor = maxSeq;
          }
          break;
        }
        cursor = nextAfter;
      }

      if (allRawMsgs.length > 0) {
        binding.messages = reconstructGameDesignerMessagesFromChatHistory(allRawMsgs);
        binding.lastMessageServerSeq = cursor;
      } else if (switchedThread) {
        binding.messages = [];
        binding.lastMessageServerSeq = 0;
      }
    }

    // 3. 探测网页端是否正在运行活跃策划任务（GET /api/v2/game-designer/active-run?project_id=...）并无缝接力
    if (!binding.activeJobId) {
      const activeRes = await this.#cloudFetch(
        `/api/v2/game-designer/active-run?project_id=${encodeURIComponent(cloudProjectId)}`,
      ).catch(() => null);
      if (activeRes) {
        const jobObj =
          activeRes.job && typeof activeRes.job === "object"
            ? (activeRes.job as Record<string, unknown>)
            : activeRes.run && typeof activeRes.run === "object"
              ? (activeRes.run as Record<string, unknown>)
              : null;
        const activeProjId =
          readString(activeRes, "project_id") ??
          readString(activeRes, "projectId") ??
          (jobObj ? (readString(jobObj, "project_id") ?? readString(jobObj, "projectId")) : undefined);
        const activeThread =
          readString(activeRes, "thread_id") ??
          readString(activeRes, "threadId") ??
          (jobObj ? (readString(jobObj, "thread_id") ?? readString(jobObj, "threadId")) : undefined);
        const activeJobId =
          (jobObj ? (readString(jobObj, "job_id") ?? readString(jobObj, "jobId") ?? readString(jobObj, "id")) : undefined) ??
          readString(activeRes, "job_id");
        const activeStatus = String(jobObj?.status ?? "").toLowerCase();
        if (
          activeJobId &&
          (!activeProjId || activeProjId === cloudProjectId) &&
          !TERMINAL_JOB_STATUSES.has(activeStatus)
        ) {
          binding.activeJobId = activeJobId;
          if (activeThread) binding.threadId = activeThread;
          binding.lastSeq = 0;
          await this.#catchUpActiveJobEventsDeduplicated(binding, activeJobId).catch(
            () => undefined,
          );
        }
      }
    }

    // 4. 镜像同步设计文档树到 design/kickoff/（保留双向哈希冲突检测，零云端写入）
    await this.#syncDocs(project, binding).catch(() => undefined);
  }

  /** 接力网页端发起的运行中任务时，从 after_seq=0 读取事件并按已水合消息 ID / 投影键去重 */
  async #catchUpActiveJobEventsDeduplicated(
    binding: GameDesignerBinding,
    jobId: string,
  ): Promise<void> {
    const existingIds = new Set(binding.messages.map((m) => m.id));
    const existingSourceIds = new Set(
      binding.messages
        .filter((m): m is Extract<GameDesignerMessage, { role: "ask" }> => m.role === "ask")
        .map((m) => m.sourceMessageId),
    );

    const raw = await this.#cloudFetch(
      `/api/v2/game-designer/runs/${encodeURIComponent(jobId)}/events?after_seq=0&limit=${EVENTS_PAGE_LIMIT}`,
    );
    const items = Array.isArray(raw.items) ? raw.items : [];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const ev = item as Record<string, unknown>;
      const evId = String(ev.id ?? "");
      if (evId && (existingIds.has(evId) || existingSourceIds.has(`${evId}:projection`))) {
        continue;
      }
      applyEvent(binding, ev);
    }
    const nextSeq = Number(raw.next_after_seq);
    if (Number.isFinite(nextSeq) && nextSeq > binding.lastSeq) {
      binding.lastSeq = nextSeq;
    }
    const job = raw.job && typeof raw.job === "object" ? (raw.job as Record<string, unknown>) : null;
    const status = String(job?.status ?? "").toLowerCase();
    if (TERMINAL_JOB_STATUSES.has(status)) {
      binding.activeJobId = undefined;
      binding.activity = undefined;
    }
  }

  /** 首次立项前为当前本地工程创建专属普通云项目（POST /api/projects），防多本地工程落入隐藏系统项目串线 */
  async #ensureDedicatedCloudProject(project: ProjectState): Promise<string | undefined> {
    try {
      const created = await this.#cloudFetch("/api/projects", {
        method: "POST",
        body: JSON.stringify({
          title: (project.name?.trim() || "Meowa Game Project").slice(0, 120),
        }),
      });
      const nested =
        created.data && typeof created.data === "object"
          ? (created.data as Record<string, unknown>)
          : undefined;
      return (
        readString(created, "id") ??
        readString(created, "project_id") ??
        (nested ? (readString(nested, "id") ?? readString(nested, "project_id")) : undefined)
      );
    } catch (err) {
      // 鉴权失败/余额或并发限制必须立即上抛；仅老旧桩未提供 POST /api/projects (404/405) 时容错回退
      if (err instanceof GameDesignerError) throw err;
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("(404)") || msg.includes("(405)")) {
        return undefined;
      }
      throw err;
    }
  }

  /** 带账号凭证请求云端 v2 接口，统一处理未登录、额度耗尽、全账号单并发限制(429)等错误 */
  async #cloudFetch(
    endpoint: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string },
  ): Promise<Record<string, unknown>> {
    const token = this.#options.cloudAuth.getAccessToken();
    if (!token) {
      throw new GameDesignerError(
        GAME_DESIGNER_ERROR_CODES.cloudNotConnected,
        "Meowa cloud account is not connected.",
        401,
      );
    }
    const baseUrl = this.#options.cloudAuth.getCloudBaseUrl().replace(/\/+$/u, "");
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method: init?.method ?? "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init?.body ? { "content-type": "application/json" } : {}),
        ...init?.headers,
      },
      ...(init?.body ? { body: init.body } : {}),
      signal: AbortSignal.timeout(30_000),
    });

    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      const value: unknown = text ? JSON.parse(text) : {};
      if (value && typeof value === "object") parsed = value as Record<string, unknown>;
    } catch {
      // 非 JSON 响应按原文本报错
    }
    if (!res.ok) {
      const errorCode = readString(parsed, "error_code");
      const detail = describeCloudError(parsed) ?? text.slice(0, 300);
      if (res.status === 401 || errorCode === "authentication_required") {
        throw new GameDesignerError(GAME_DESIGNER_ERROR_CODES.cloudNotConnected, detail, 401);
      }
      if (
        res.status === 402 ||
        errorCode === "game_designer_credits_exhausted" ||
        errorCode === "insufficient_credits" ||
        errorCode === "credit_type_mismatch" ||
        detail.includes("credits_exhausted") ||
        detail.includes("insufficient_credits")
      ) {
        throw new GameDesignerError(GAME_DESIGNER_ERROR_CODES.creditsExhausted, detail, 402);
      }
      // 线上单账号全局（网页+桌面）同一时刻仅允许 1 个活跃策划运行，超出返 429 game_designer_run_already_active（detail 为 dict）
      if (res.status === 429 || errorCode === "game_designer_run_already_active") {
        throw new GameDesignerError(GAME_DESIGNER_ERROR_CODES.alreadyRunning, detail, 429);
      }
      if (errorCode === "ask_user_expired" || detail.includes("ask_user_expired")) {
        throw new GameDesignerError(GAME_DESIGNER_ERROR_CODES.askExpired, detail);
      }
      throw new Error(`Cloud game designer request failed (${res.status}): ${detail}`);
    }
    return parsed;
  }

  #bindingFile(projectId: string): string {
    // 项目 id 只保留安全字符，防止路径穿越
    const safeId = projectId.replace(/[^A-Za-z0-9_-]/gu, "_");
    return path.join(this.#options.dataDirectory, "game-designer", `${safeId}.json`);
  }

  async #load(projectId: string): Promise<GameDesignerBinding> {
    try {
      const raw = JSON.parse(await readFile(this.#bindingFile(projectId), "utf8")) as Partial<GameDesignerBinding>;
      return {
        ...(raw.cloudProjectId ? { cloudProjectId: raw.cloudProjectId } : {}),
        ...(raw.threadId ? { threadId: raw.threadId } : {}),
        ...(Array.isArray(raw.threads) ? { threads: raw.threads } : {}),
        ...(raw.activeJobId ? { activeJobId: raw.activeJobId } : {}),
        lastSeq: Number(raw.lastSeq ?? 0) || 0,
        ...(typeof raw.lastMessageServerSeq === "number"
          ? { lastMessageServerSeq: raw.lastMessageServerSeq }
          : {}),
        ...(raw.activity ? { activity: raw.activity } : {}),
        messages: Array.isArray(raw.messages) ? raw.messages : [],
        docs: Array.isArray(raw.docs) ? raw.docs : [],
        synced: raw.synced && typeof raw.synced === "object" ? raw.synced : {},
        syncConflicts: Array.isArray(raw.syncConflicts) ? raw.syncConflicts : [],
      };
    } catch {
      return { lastSeq: 0, messages: [], docs: [], synced: {}, syncConflicts: [] };
    }
  }

  async #save(projectId: string, binding: GameDesignerBinding): Promise<void> {
    const file = this.#bindingFile(projectId);
    await mkdir(path.dirname(file), { recursive: true });
    // 先写临时文件再原子替换，避免崩溃留下半截 JSON
    const temp = `${file}.${randomUUID()}.tmp`;
    await writeFile(temp, JSON.stringify(binding, null, 2), "utf8");
    await rename(temp, file);
  }

  async #withLock<T>(projectId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.#locks.get(projectId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(task);
    this.#locks.set(
      projectId,
      next.catch(() => undefined),
    );
    return next;
  }
}

/** 把单个云端事件折叠进本地对话记录 */
function applyEvent(binding: GameDesignerBinding, event: Record<string, unknown>): void {
  const kind = String(event.kind ?? "");
  const payload =
    event.payload && typeof event.payload === "object"
      ? (event.payload as Record<string, unknown>)
      : {};
  const eventId = String(event.id ?? randomUUID());
  const createdAt = Number(event.created_at ?? Date.now()) || Date.now();

  switch (kind) {
    case "assistant_message": {
      const text = typeof payload.text === "string" ? payload.text.trim() : "";
      if (text) binding.messages.push({ id: eventId, role: "assistant", text, createdAt });
      return;
    }
    case "tool_call": {
      const toolName = typeof payload.toolName === "string" ? payload.toolName : undefined;
      if (toolName) binding.activity = toolName;
      return;
    }
    case "ask_user": {
      const prompt = typeof payload.prompt === "string" ? payload.prompt : "";
      binding.messages.push({
        id: eventId,
        role: "ask",
        prompt,
        options: normalizeOptions(payload.options),
        allowFreeText: payload.allowFreeText !== false,
        // 云端把 ask_user 事件投影成聊天消息，其 client_id 固定为 `<eventId>:projection`
        sourceMessageId: `${eventId}:projection`,
        answered: false,
        createdAt,
      });
      return;
    }
    case "finish": {
      const cancelled = payload.finishStatus === "cancelled";
      const summary = typeof payload.summary === "string" ? payload.summary.trim() : "";
      if (summary || cancelled) {
        binding.messages.push({
          id: eventId,
          role: "status",
          kind: cancelled ? "cancelled" : "finish",
          text: summary,
          createdAt,
        });
      }
      return;
    }
    case "cancelled": {
      binding.messages.push({ id: eventId, role: "status", kind: "cancelled", text: "", createdAt });
      return;
    }
    case "error": {
      const message = typeof payload.message === "string" ? payload.message : "";
      const details = typeof payload.details === "string" ? payload.details : "";
      binding.messages.push({
        id: eventId,
        role: "status",
        kind: "error",
        text: [message, details].filter(Boolean).join(": "),
        createdAt,
      });
      return;
    }
    default:
      // 线上还会推送 run_started / model_call / tool_result 等内部运行事件，客户端安全忽略不报错
      return;
  }
}

/** 兼容字符串数组与 {id,label,description} 两种选项格式 */
function normalizeOptions(raw: unknown): GameDesignerAskOption[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((opt, idx): GameDesignerAskOption[] => {
    if (typeof opt === "string") return [{ id: String(idx), label: opt }];
    if (!opt || typeof opt !== "object") return [];
    const record = opt as Record<string, unknown>;
    const label = String(record.label ?? record.title ?? record.text ?? "");
    if (!label) return [];
    const description = typeof record.description === "string" ? record.description : "";
    return [
      {
        id: String(record.id ?? idx),
        label,
        ...(description ? { description } : {}),
      },
    ];
  });
}

/** 云端文档路径映射到工作区 design/kickoff/ 下；拒绝绝对路径、穿越与非 Markdown 文件 */
export function toWorkspaceDocPath(docPath: string): string | null {
  const normalized = docPath.replace(/\\/gu, "/").replace(/^\/+/u, "");
  if (!normalized.toLowerCase().endsWith(".md")) return null;
  const segments = normalized.split("/");
  if (segments.some((s) => s === "" || s === "." || s === ".." || s.includes(":"))) return null;
  return `${GAME_DESIGNER_WORKSPACE_DIR}/${normalized}`;
}

async function readFileSha(fullPath: string): Promise<string | null> {
  try {
    return computeSha256Hex(await readFile(fullPath));
  } catch {
    return null;
  }
}

function readString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" && value ? value : undefined;
}

/** 从后端统一扁平错误信封（{error_code, detail, error_id}）或历史嵌套体中提取可读描述 */
function describeCloudError(body: Record<string, unknown>): string | undefined {
  const errorCode = readString(body, "error_code");
  const detail = body.detail;
  const detailText =
    typeof detail === "string" && detail.trim()
      ? detail.trim()
      : detail && typeof detail === "object"
        ? JSON.stringify(detail).slice(0, 300)
        : undefined;
  if (errorCode || detailText) {
    return [errorCode, detailText].filter(Boolean).join(": ");
  }
  const error = body.error;
  if (error && typeof error === "object") {
    const e = error as Record<string, unknown>;
    return [e.code, e.message].filter((v) => typeof v === "string").join(": ") || undefined;
  }
  if (typeof error === "string") return error;
  return undefined;
}

function toState(binding: GameDesignerBinding): GameDesignerState {
  return {
    bound: Boolean(binding.cloudProjectId),
    ...(binding.cloudProjectId ? { cloudProjectId: binding.cloudProjectId } : {}),
    ...(binding.threadId ? { threadId: binding.threadId } : {}),
    ...(binding.threads && binding.threads.length > 0 ? { threads: binding.threads } : {}),
    running: Boolean(binding.activeJobId),
    ...(binding.activity ? { activity: binding.activity } : {}),
    messages: binding.messages,
    docs: binding.docs,
    syncConflicts: binding.syncConflicts,
  };
}

/**
 * 从云端持久化的 ChatMessage[] 重建策划 Agent 对话记录：
 * - 准确识别选择题（ask_user），保留服务端权威消息 ID / clientId 作为 sourceMessageId；
 * - 仅当选择题之后没有任何用户回复消息时才标记为 `answered: false`（防止网页端已作答的问题在桌面端重复可点）。
 */
export function reconstructGameDesignerMessagesFromChatHistory(
  rawMessages: readonly Record<string, unknown>[],
): GameDesignerMessage[] {
  const out: GameDesignerMessage[] = [];
  for (let idx = 0; idx < rawMessages.length; idx += 1) {
    const msg = rawMessages[idx]!;
    const msgId = readString(msg, "id") ?? `msg_${String(idx)}`;
    const clientId = readString(msg, "clientId") ?? msgId;
    const role = String(msg.role ?? "").toLowerCase();
    const createdAt = Number(msg.createdAt ?? Date.now()) || Date.now();
    const parts = (Array.isArray(msg.parts) ? msg.parts : []).filter(
      (p): p is Record<string, unknown> => Boolean(p && typeof p === "object"),
    );

    const hasSubsequentUserReply = rawMessages
      .slice(idx + 1)
      .some((later) => String(later.role ?? "").toLowerCase() === "user");

    if (role === "user") {
      const texts = parts
        .filter((p) => p.type === "text")
        .map((p) =>
          typeof p.content === "string"
            ? p.content.trim()
            : typeof p.text === "string"
              ? p.text.trim()
              : "",
        )
        .filter(Boolean);
      if (texts.length > 0) {
        out.push({
          id: msgId,
          role: "user",
          text: texts.join("\n"),
          createdAt,
        });
      }
      continue;
    }

    // 检查是否包含 ask_user 选择题载荷（兼容 hidden/ui JSON part 与文本并存）
    let parsedAsk: {
      prompt: string;
      options: GameDesignerAskOption[];
      allowFreeText: boolean;
    } | null = null;
    const textChunks: string[] = [];

    for (const part of parts) {
      const pType = String(part.type ?? "");
      const content = part.content;
      if (
        (pType === "ui" || pType === "hidden" || pType === "ask_user") &&
        content &&
        typeof content === "object"
      ) {
        const rec = content as Record<string, unknown>;
        const nestedAsk =
          rec.askUser && typeof rec.askUser === "object"
            ? (rec.askUser as Record<string, unknown>)
            : rec.kind === "ask_user" && rec.payload && typeof rec.payload === "object"
              ? (rec.payload as Record<string, unknown>)
              : Array.isArray(rec.options)
                ? rec
                : null;
        if (nestedAsk) {
          parsedAsk = {
            prompt: typeof nestedAsk.prompt === "string" ? nestedAsk.prompt : "",
            options: normalizeOptions(nestedAsk.options),
            allowFreeText: nestedAsk.allowFreeText !== false,
          };
          continue;
        }
      }
      const rawPartText =
        typeof content === "string"
          ? content
          : typeof part.text === "string"
            ? part.text
            : "";
      if (pType === "text" && rawPartText.trim()) {
        textChunks.push(rawPartText.trim());
      }
    }

    if (parsedAsk && (parsedAsk.options.length > 0 || parsedAsk.prompt)) {
      if (textChunks.length > 0 && textChunks.join("\n") !== parsedAsk.prompt) {
        out.push({
          id: `${msgId}_intro`,
          role: "assistant",
          text: textChunks.join("\n"),
          createdAt,
        });
      }
      // 后端 submit ask_user_submission 接受服务端消息 id 或投影 client_id
      const authoritativeSourceId = clientId.endsWith(":projection") ? clientId : msgId;
      out.push({
        id: msgId,
        role: "ask",
        prompt: parsedAsk.prompt || textChunks.join("\n"),
        options: parsedAsk.options,
        allowFreeText: parsedAsk.allowFreeText,
        sourceMessageId: authoritativeSourceId,
        answered: hasSubsequentUserReply,
        createdAt,
      });
      continue;
    }

    if (textChunks.length > 0) {
      out.push({
        id: msgId,
        role: "assistant",
        text: textChunks.join("\n"),
        createdAt,
      });
    }
  }
  return out;
}
