// 对接 meowart-server 真实 /api/v2/* 异步管线的强类型客户端
// 严格遵循：202 异步提交 + Idempotency-Key + /jobs/{id}/wait 长轮询 + /media/access 短期签名下载 + Content-Type 白名单校验

import { randomUUID } from "node:crypto";
import {
  isAllowedDownloadContentType,
  MEOWA_V2_ENDPOINTS,
  type MeowaV2JobOutputProjection,
  type MeowaV2JobStatus,
  type MeowaV2JobView,
  type MeowaV2WorkflowKind,
} from "../../shared/cloud-v2-contract.js";
import type { MeowaCloudAuthManager } from "./pkce-auth.js";

function mapWorkflowToEndpoint(workflow: MeowaV2WorkflowKind): string {
  switch (workflow) {
    case "pixelate":
      return MEOWA_V2_ENDPOINTS.pixelate;
    case "pixel-exact-generate":
      return MEOWA_V2_ENDPOINTS.pixelExactSize;
    case "remove-background":
      return MEOWA_V2_ENDPOINTS.removeBackground;
    case "spine-template":
      return MEOWA_V2_ENDPOINTS.spineTemplateGenerate;
    case "spine-reskin":
      return MEOWA_V2_ENDPOINTS.spineFullReskin;
    case "sfx-generate":
      return MEOWA_V2_ENDPOINTS.generateSfx;
    case "music-generate":
      return MEOWA_V2_ENDPOINTS.generateMusic;
    case "tts-generate":
      return MEOWA_V2_ENDPOINTS.generateTts;
  }
}

/** 将服务端蛇形或驼峰响应统一归一化为标准 MeowaV2JobView */
function normalizeJobView(raw: Record<string, unknown>, fallbackJobId?: string): MeowaV2JobView {
  const inner =
    raw.data && typeof raw.data === "object" ? (raw.data as Record<string, unknown>) : raw;
  const jobId = String(inner.jobId ?? inner.job_id ?? inner.id ?? fallbackJobId ?? "");
  const rawStatus = String(inner.status ?? "queued").toLowerCase();
  const status: MeowaV2JobStatus =
    rawStatus === "running" || rawStatus === "processing"
      ? "running"
      : rawStatus === "succeeded" || rawStatus === "completed" || rawStatus === "done"
        ? "succeeded"
        : rawStatus === "failed" || rawStatus === "error"
          ? "failed"
          : rawStatus === "cancelled" || rawStatus === "canceled"
            ? "cancelled"
            : "queued";

  const rawOutputs = Array.isArray(inner.outputs) ? inner.outputs : [];
  const outputs: MeowaV2JobOutputProjection[] = rawOutputs
    .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === "object"))
    .map((o, idx) => ({
      outputKey: String(o.outputKey ?? o.output_key ?? `out_${idx}`),
      role:
        o.role === "spritesheet" || o.role === "archive" || o.role === "preview"
          ? o.role
          : "primary",
      mediaType:
        o.mediaType === "audio" ||
        o.mediaType === "video" ||
        o.mediaType === "spine" ||
        o.mediaType === "ui-package"
          ? o.mediaType
          : "image",
      mimeType: String(o.mimeType ?? o.mime_type ?? "image/png"),
      ...(o.renderingMode === "pixelated" || o.rendering_mode === "pixelated"
        ? { renderingMode: "pixelated" as const }
        : o.renderingMode === "smooth" || o.rendering_mode === "smooth"
          ? { renderingMode: "smooth" as const }
          : {}),
      ...(typeof (o.assetId ?? o.asset_id) === "string"
        ? { assetId: String(o.assetId ?? o.asset_id) }
        : {}),
      downloadPath: String(o.downloadPath ?? o.download_path ?? o.url ?? ""),
    }));

  return {
    jobId,
    status,
    ...(typeof (inner.progressPercent ?? inner.progress_percent) === "number"
      ? { progressPercent: Number(inner.progressPercent ?? inner.progress_percent) }
      : {}),
    ...(typeof (inner.errorCode ?? inner.error_code) === "string"
      ? { errorCode: String(inner.errorCode ?? inner.error_code) }
      : {}),
    ...(typeof (inner.errorMessage ?? inner.error_message ?? inner.error) === "string"
      ? { errorMessage: String(inner.errorMessage ?? inner.error_message ?? inner.error) }
      : {}),
    outputs,
  };
}

export class MeowaCloudV2Client {
  constructor(private readonly auth: MeowaCloudAuthManager) {}

  #requireAuthHeaders(extra?: Record<string, string>): Record<string, string> {
    const token = this.auth.getAccessToken();
    if (!token) {
      throw new Error(
        "尚未连接 Meowa 云账号，请先在设置中心通过浏览器一键授权或绑定 ma_live_ API Key。",
      );
    }
    return {
      Authorization: `Bearer ${token}`,
      "X-API-Key": token,
      ...extra,
    };
  }

  /** 上传本地输入资产至 POST /api/v2/assets/upload 换取绑定当前账号的 asset_id */
  async uploadInputAsset(params: {
    readonly bytes: Buffer;
    readonly filename: string;
    readonly mimeType: string;
    readonly sha256: string;
  }): Promise<{ readonly assetId: string }> {
    const baseUrl = this.auth.getCloudBaseUrl();
    const form = new FormData();
    const blob = new Blob([new Uint8Array(params.bytes)], { type: params.mimeType });
    form.append("file", blob, params.filename);
    form.append("sha256", params.sha256);

    const res = await fetch(`${baseUrl}${MEOWA_V2_ENDPOINTS.uploadInputAsset}`, {
      method: "POST",
      headers: this.#requireAuthHeaders({
        "Idempotency-Key": `upload-${params.sha256}`,
      }),
      body: form,
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(`上传输入资产失败 (${res.status}): ${detail.slice(0, 300)}`);
    }

    const body = (await res.json()) as {
      assetId?: string;
      asset_id?: string;
      id?: string;
      data?: { assetId?: string; asset_id?: string; id?: string };
    };
    const assetId =
      body.assetId ??
      body.asset_id ??
      body.id ??
      body.data?.assetId ??
      body.data?.asset_id ??
      body.data?.id;
    if (!assetId) {
      throw new Error("云端 /api/v2/assets/upload 未返回有效 asset_id");
    }
    return { assetId };
  }

  /** 提交 V2 异步资产加工或生成任务（202 Accepted），返回初始 MeowaV2JobView */
  async submitWorkflowJob(
    workflow: MeowaV2WorkflowKind,
    payload: Record<string, unknown>,
    idempotencyKey: string = randomUUID(),
  ): Promise<MeowaV2JobView> {
    const baseUrl = this.auth.getCloudBaseUrl();
    const endpoint = mapWorkflowToEndpoint(workflow);
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method: "POST",
      headers: this.#requireAuthHeaders({
        "content-type": "application/json",
        "Idempotency-Key": idempotencyKey,
      }),
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(`提交云端任务 ${workflow} 失败 (${res.status}): ${detail.slice(0, 300)}`);
    }

    const raw = (await res.json()) as Record<string, unknown>;
    const view = normalizeJobView(raw);
    if (!view.jobId) {
      throw new Error(`云端任务 ${workflow} 未返回有效 jobId`);
    }
    return view;
  }

  /** 查询单次任务快照或调用 /api/v2/jobs/{id}/wait 长轮询直至任务进入终态 */
  async waitForJobCompletion(
    jobId: string,
    options?: {
      readonly maxWaitMs?: number;
      readonly pollTimeoutSec?: number;
      readonly signal?: AbortSignal;
    },
  ): Promise<MeowaV2JobView> {
    const baseUrl = this.auth.getCloudBaseUrl();
    const deadline = Date.now() + (options?.maxWaitMs ?? 180_000);
    const waitSec = Math.max(1, Math.min(30, options?.pollTimeoutSec ?? 20));
    let backoffMs = 400;

    while (Date.now() < deadline) {
      options?.signal?.throwIfAborted();
      try {
        const res = await fetch(
          `${baseUrl}${MEOWA_V2_ENDPOINTS.jobWait(jobId)}?timeout=${waitSec}`,
          {
            method: "GET",
            headers: this.#requireAuthHeaders(),
            signal: options?.signal,
          },
        );
        if (res.ok) {
          const view = normalizeJobView((await res.json()) as Record<string, unknown>, jobId);
          if (
            view.status === "succeeded" ||
            view.status === "failed" ||
            view.status === "cancelled"
          ) {
            return view;
          }
          backoffMs = 400;
          continue;
        }
        if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
          const detail = await res.text().catch(() => "");
          throw new Error(`查询任务 ${jobId} 失败 (${res.status}): ${detail.slice(0, 240)}`);
        }
      } catch (err) {
        if (options?.signal?.aborted) throw err;
        if (err instanceof Error && err.message.startsWith("查询任务")) throw err;
      }

      await new Promise((r) => setTimeout(r, backoffMs));
      backoffMs = Math.min(4000, backoffMs * 2);
    }

    throw new Error(`等待云端异步任务 ${jobId} 超时`);
  }

  /**
   * 通过 POST /api/v2/media/access 换取短期签名 URL 并安全下载最终媒体字节：
   * 强制校验响应 Content-Type 在 ALLOWED_DOWNLOAD_MEDIA_TYPES 白名单内，严防将错误 JSON/HTML 写入游戏目录。
   */
  async downloadSignedMedia(target: {
    readonly assetId?: string;
    readonly downloadPath?: string;
  }): Promise<{ readonly bytes: Buffer; readonly mimeType: string }> {
    const baseUrl = this.auth.getCloudBaseUrl();
    let finalDownloadUrl = "";

    if (target.assetId || (target.downloadPath && !/^https?:\/\//iu.test(target.downloadPath))) {
      // 优先请求 /api/v2/media/access 签发短期免 Header 下载地址
      const signRes = await fetch(`${baseUrl}${MEOWA_V2_ENDPOINTS.mediaAccessSign}`, {
        method: "POST",
        headers: this.#requireAuthHeaders({ "content-type": "application/json" }),
        body: JSON.stringify({
          ...(target.assetId ? { asset_id: target.assetId, assetId: target.assetId } : {}),
          ...(target.downloadPath
            ? { download_path: target.downloadPath, path: target.downloadPath }
            : {}),
        }),
      });

      if (signRes.ok) {
        const signedBody = (await signRes.json()) as {
          url?: string;
          signedUrl?: string;
          signed_url?: string;
          data?: { url?: string; signedUrl?: string; signed_url?: string };
        };
        const signed =
          signedBody.url ??
          signedBody.signedUrl ??
          signedBody.signed_url ??
          signedBody.data?.url ??
          signedBody.data?.signed_url;
        if (signed) {
          finalDownloadUrl = /^https?:\/\//iu.test(signed) ? signed : `${baseUrl}${signed}`;
        }
      }
    }

    if (!finalDownloadUrl && target.downloadPath) {
      finalDownloadUrl = /^https?:\/\//iu.test(target.downloadPath)
        ? target.downloadPath
        : `${baseUrl}${target.downloadPath.startsWith("/") ? "" : "/"}${target.downloadPath}`;
    }

    if (!finalDownloadUrl) {
      throw new Error("无法解析有效的云端媒体下载地址");
    }

    const isSameCloudOrigin = new URL(finalDownloadUrl).origin === new URL(baseUrl).origin;
    const dlRes = await fetch(finalDownloadUrl, {
      method: "GET",
      headers: isSameCloudOrigin ? this.#requireAuthHeaders() : {},
    });

    if (!dlRes.ok) {
      throw new Error(`下载云端产物失败 (HTTP ${dlRes.status})`);
    }

    const contentType = dlRes.headers.get("content-type");
    if (!isAllowedDownloadContentType(contentType)) {
      throw new Error(
        `安全阻断：远端下载响应类型 (${String(contentType)}) 不在受信任媒体白名单内，拒绝落盘`,
      );
    }

    const cleanMime = contentType!.split(";")[0]!.trim().toLowerCase();
    const bytes = Buffer.from(await dlRes.arrayBuffer());
    return { bytes, mimeType: cleanMime };
  }

  /** 拉取老用户在网页端创建的云端画布项目列表（GET /api/projects） */
  async listCloudCanvasProjects(): Promise<readonly Record<string, unknown>[]> {
    const baseUrl = this.auth.getCloudBaseUrl();
    const res = await fetch(`${baseUrl}${MEOWA_V2_ENDPOINTS.projectsList}`, {
      method: "GET",
      headers: this.#requireAuthHeaders(),
    });
    if (!res.ok) {
      throw new Error(`读取云端项目列表失败 (${res.status})`);
    }
    const body = (await res.json()) as unknown;
    if (Array.isArray(body)) return body as Record<string, unknown>[];
    if (body && typeof body === "object" && Array.isArray((body as { items?: unknown }).items)) {
      return (body as { items: Record<string, unknown>[] }).items;
    }
    if (body && typeof body === "object" && Array.isArray((body as { data?: unknown }).data)) {
      return (body as { data: Record<string, unknown>[] }).data;
    }
    return [];
  }

  /** 读取单个云端画布项目的 Canonical CanvasElement 数据（GET /api/projects/:id） */
  async getCloudCanvasProjectDetail(cloudProjectId: string): Promise<Record<string, unknown>> {
    const baseUrl = this.auth.getCloudBaseUrl();
    const res = await fetch(`${baseUrl}${MEOWA_V2_ENDPOINTS.projectDetail(cloudProjectId)}`, {
      method: "GET",
      headers: this.#requireAuthHeaders(),
    });
    if (!res.ok) {
      throw new Error(`读取云端画布详情失败 (${res.status})`);
    }
    return (await res.json()) as Record<string, unknown>;
  }
}
