// 对接 meowart-server 真实 /api/v2/* 异步管线的强类型客户端
// 严格遵循：202 异步提交 + Idempotency-Key + /jobs/{id}/wait 长轮询 + /media/access 短期签名下载 + Content-Type 白名单校验

import { randomUUID } from "node:crypto";
import {
  isAllowedDownloadContentType,
  MEOWA_V2_ENDPOINTS,
  type CloudCreativeMessagePartView,
  type CloudCreativeMessageView,
  type CloudCreativeThreadSummary,
  type MeowaV2JobOutputProjection,
  type MeowaV2JobStatus,
  type MeowaV2JobView,
  type MeowaV2WorkflowKind,
} from "../../shared/cloud-v2-contract.js";
import type { MeowaCloudAuthManager } from "./pkce-auth.js";

/** 删除云端项目时存在运行中活跃任务（如策划 Agent）的 409 专用错误 */
export class CloudProjectDeleteActiveRunError extends Error {
  constructor(
    message: string,
    public readonly activeJobId?: string,
    public readonly errorCode = "game_designer_run_active",
  ) {
    super(message);
    this.name = "CloudProjectDeleteActiveRunError";
  }
}

/** 带 HTTP 状态码与业务错误码的云端接口异常（供 Outbox 区分确定性拒绝与未知网络超时） */
export class CloudHttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly errorCode?: string,
  ) {
    super(message);
    this.name = "CloudHttpError";
  }

  /** 判断是否为明确未扣费的确定性客户端拒绝（如 400/401/402/403/404/422），允许修复条件后安全重试 */
  isDeterministicClientRejection(): boolean {
    return (
      this.status === 400 ||
      this.status === 401 ||
      this.status === 402 ||
      this.status === 403 ||
      this.status === 404 ||
      this.status === 422
    );
  }
}

/** 校验非同源云端签名下载地址，阻断指向本机回环或私网/元数据 IP 的 SSRF 请求 */
export function assertSafeExternalMediaUrl(parsed: URL): void {
  if (parsed.protocol !== "https:") {
    throw new Error("安全阻断：非同源媒体下载必须使用 HTTPS 协议");
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/gu, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "0.0.0.0" ||
    host === "::" ||
    host === "::1" ||
    /^127\./u.test(host) ||
    /^10\./u.test(host) ||
    /^192\.168\./u.test(host) ||
    /^169\.254\./u.test(host) ||
    /^172\.(?:1[6-9]|2\d|3[01])\./u.test(host) ||
    /^f[cd][0-9a-f]{2}:/u.test(host) ||
    /^fe[89ab][0-9a-f]:/u.test(host) ||
    /^::ffff:(?:127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.)/u.test(host)
  ) {
    throw new Error(`安全阻断：拒绝向回环或内网地址 (${host}) 发起媒体下载请求`);
  }
}

/** 识别 meowart-server 扁平错误信封（error_code + detail + error_id）并向下兼容历史嵌套结构 */
function extractCloudErrorCode(rawText: string): string | undefined {
  try {
    const parsed = JSON.parse(rawText) as {
      error_code?: unknown;
      error?: { code?: unknown } | string;
      code?: unknown;
    };
    if (typeof parsed.error_code === "string" && parsed.error_code.trim()) {
      return parsed.error_code.trim();
    }
    if (parsed.error && typeof parsed.error === "object" && typeof parsed.error.code === "string") {
      return parsed.error.code.trim();
    }
    if (typeof parsed.code === "string" && parsed.code.trim()) return parsed.code.trim();
  } catch {
    // 非 JSON 响应体忽略
  }
  return undefined;
}

/** 从云端扁平或嵌套错误响应体中提取可读错误摘要 */
function extractCloudErrorMessage(rawText: string): string {
  try {
    const parsed = JSON.parse(rawText) as {
      detail?: unknown;
      error?: { message?: unknown } | string;
      message?: unknown;
    };
    if (typeof parsed.detail === "string" && parsed.detail.trim()) return parsed.detail.trim();
    if (parsed.detail && typeof parsed.detail === "object") {
      const msg = (parsed.detail as { message?: unknown }).message;
      if (typeof msg === "string" && msg.trim()) return msg.trim();
    }
    if (parsed.error && typeof parsed.error === "object" && typeof parsed.error.message === "string") {
      return parsed.error.message.trim();
    }
    if (typeof parsed.error === "string" && parsed.error.trim()) return parsed.error.trim();
    if (typeof parsed.message === "string" && parsed.message.trim()) return parsed.message.trim();
  } catch {
    // 非 JSON 响应体退回原文片段
  }
  return rawText.slice(0, 300);
}

/** 判定服务端 402 积分不足相关业务错误码（对齐 V2 生图/加工与策划 Agent 真实错误码） */
function isCreditsInsufficientCode(code: string | undefined): boolean {
  return (
    code === "insufficient_credits" ||
    code === "credit_type_mismatch" ||
    code === "game_designer_credits_exhausted" ||
    code === "credits_exhausted"
  );
}

function mapWorkflowToEndpoint(workflow: MeowaV2WorkflowKind): string {
  switch (workflow) {
    case "image-generate":
      return MEOWA_V2_ENDPOINTS.generateImage;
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

/** 将服务端蛇形或驼峰响应统一归一化为标准 MeowaV2JobView（完全对齐线上 success/failure、progress.percent 与 outputs[].url） */
function normalizeJobView(raw: Record<string, unknown>, fallbackJobId?: string): MeowaV2JobView {
  const inner =
    raw.data && typeof raw.data === "object" ? (raw.data as Record<string, unknown>) : raw;
  const jobId = String(inner.jobId ?? inner.job_id ?? inner.id ?? fallbackJobId ?? "");
  const rawStatus = String(inner.status ?? "queued").toLowerCase();
  const status: MeowaV2JobStatus =
    rawStatus === "running" || rawStatus === "processing"
      ? "running"
      : rawStatus === "success" ||
          rawStatus === "succeeded" ||
          rawStatus === "completed" ||
          rawStatus === "done"
        ? "succeeded"
        : rawStatus === "failure" || rawStatus === "failed" || rawStatus === "error"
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
        o.mediaType === "ui-package" ||
        o.media_type === "audio" ||
        o.media_type === "video" ||
        o.media_type === "spine" ||
        o.media_type === "ui-package"
          ? ((o.mediaType ?? o.media_type) as MeowaV2JobOutputProjection["mediaType"])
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
      // 优先读取线上真实的 outputs[].url，向下兼容历史 download_path / downloadPath
      downloadPath: String(o.url ?? o.downloadPath ?? o.download_path ?? ""),
    }));

  // 线上进度字段为 progress: { label, percent }，同时兼容扁平 progress_percent / progressPercent
  const nestedProgressPercent =
    inner.progress &&
    typeof inner.progress === "object" &&
    typeof (inner.progress as { percent?: unknown }).percent === "number"
      ? (inner.progress as { percent: number }).percent
      : undefined;
  const resolvedPercent =
    nestedProgressPercent ??
    (typeof inner.progressPercent === "number"
      ? inner.progressPercent
      : typeof inner.progress_percent === "number"
        ? inner.progress_percent
        : undefined);

  const rawErrMsg = inner.error ?? inner.errorMessage ?? inner.error_message ?? inner.detail;

  return {
    jobId,
    status,
    ...(resolvedPercent !== undefined ? { progressPercent: resolvedPercent } : {}),
    ...(typeof (inner.errorCode ?? inner.error_code) === "string"
      ? { errorCode: String(inner.errorCode ?? inner.error_code) }
      : {}),
    ...(typeof rawErrMsg === "string" && rawErrMsg.trim() ? { errorMessage: rawErrMsg } : {}),
    outputs,
  };
}

/** 解析上传资产响应（兼容 /api/v2/assets 与 /api/project-assets 蛇形/驼峰及嵌套 data 字段） */
function parseUploadedAssetResponse(
  raw: unknown,
  endpointLabel: string,
): { readonly assetId: string; readonly url?: string; readonly thumbUrl?: string } {
  const body = (raw && typeof raw === "object" ? raw : {}) as {
    assetId?: string;
    asset_id?: string;
    id?: string;
    url?: string;
    thumbUrl?: string;
    thumb_url?: string;
    data?: {
      assetId?: string;
      asset_id?: string;
      id?: string;
      url?: string;
      thumbUrl?: string;
      thumb_url?: string;
    };
  };
  const assetId =
    body.assetId ??
    body.asset_id ??
    body.id ??
    body.data?.assetId ??
    body.data?.asset_id ??
    body.data?.id;
  if (!assetId) {
    throw new Error(`云端 ${endpointLabel} 未返回有效 asset_id`);
  }
  const url =
    typeof body.url === "string" && body.url.trim()
      ? body.url.trim()
      : typeof body.data?.url === "string" && body.data.url.trim()
        ? body.data.url.trim()
        : undefined;
  const rawThumb =
    body.thumb_url ?? body.thumbUrl ?? body.data?.thumb_url ?? body.data?.thumbUrl;
  const thumbUrl = typeof rawThumb === "string" && rawThumb.trim() ? rawThumb.trim() : undefined;
  return {
    assetId,
    ...(url ? { url } : {}),
    ...(thumbUrl ? { thumbUrl } : {}),
  };
}

/**
 * 将 MIME 归类为线上 POST /api/project-assets 白名单允许的 asset_kind（仅支持 "image" | "audio" | "video"）。
 * 非这三类媒体返回 undefined，避免误传非法 asset_kind 触发 422。
 */
export function resolveProjectMediaAssetKind(
  mimeType: string | undefined,
): "image" | "audio" | "video" | undefined {
  const clean = (mimeType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (clean.startsWith("image/")) return "image";
  if (clean.startsWith("audio/")) return "audio";
  if (clean.startsWith("video/")) return "video";
  return undefined;
}

export class MeowaCloudV2Client {
  constructor(private readonly auth: MeowaCloudAuthManager) {}

  /** 统一仅发送标准 Authorization: Bearer 头，避免与服务端 CORS 白名单及双头歧义冲突 */
  #requireAuthHeaders(extra?: Record<string, string>): Record<string, string> {
    const token = this.auth.getAccessToken();
    if (!token) {
      throw new Error(
        "尚未连接 Meowa 云账号，请先在设置中心通过浏览器一键授权或绑定 ma_live_ API Key。",
      );
    }
    return {
      Authorization: `Bearer ${token}`,
      ...extra,
    };
  }

  /**
   * 上传本地非画布输入文件至现有 POST /api/v2/assets（落 ProjectFileAsset，返回 pfile_*），
   * 供 /api/v2/pixel/*、/api/v2/tools/*、/api/v2/spine/* 等工作流直接使用，不破坏 ProjectMediaAsset 协作者隔离。
   */
  async uploadInputAsset(params: {
    readonly bytes: Buffer;
    readonly filename: string;
    readonly mimeType: string;
    readonly sha256: string;
    readonly projectId?: string;
  }): Promise<{ readonly assetId: string; readonly url?: string; readonly thumbUrl?: string }> {
    const baseUrl = this.auth.getCloudBaseUrl();
    const form = new FormData();
    const blob = new Blob([new Uint8Array(params.bytes)], { type: params.mimeType });
    form.append("file", blob, params.filename);
    form.append("sha256", params.sha256);
    if (params.projectId) {
      form.append("project_id", params.projectId);
    }

    const idemKey = params.projectId
      ? `upload-${params.projectId}-${params.sha256}`
      : `upload-${params.sha256}`;
    const res = await fetch(`${baseUrl}${MEOWA_V2_ENDPOINTS.uploadInputAsset}`, {
      method: "POST",
      headers: this.#requireAuthHeaders({
        "Idempotency-Key": idemKey,
      }),
      body: form,
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new CloudHttpError(
        res.status,
        `上传 V2 输入资产失败 (${res.status}): ${extractCloudErrorMessage(detail)}`,
        extractCloudErrorCode(detail),
      );
    }

    return parseUploadedAssetResponse(await res.json(), "/api/v2/assets");
  }

  /**
   * 上传画布同步资产至现有永久保留端点 POST /api/project-assets（落 ProjectMediaAsset，返回 camelCase ProjectAssetResponse），
   * 严格携带 project_id、白名单 source_kind="user_upload" 与 asset_kind ("image"|"audio"|"video")、sha256。
   */
  async uploadProjectCanvasAsset(params: {
    readonly projectId: string;
    readonly bytes: Buffer;
    readonly filename: string;
    readonly mimeType: string;
    readonly sha256: string;
    readonly sourceKind?: "user_upload" | "canvas_drop";
  }): Promise<{ readonly assetId: string; readonly url?: string; readonly thumbUrl?: string }> {
    const assetKind = resolveProjectMediaAssetKind(params.mimeType);
    if (!assetKind) {
      throw new Error(
        `POST /api/project-assets 仅支持 image/audio/video 媒体，不支持上传 ${params.mimeType}`,
      );
    }
    const baseUrl = this.auth.getCloudBaseUrl();
    const form = new FormData();
    const blob = new Blob([new Uint8Array(params.bytes)], { type: params.mimeType });
    form.append("file", blob, params.filename);
    form.append("project_id", params.projectId);
    form.append("source_kind", params.sourceKind ?? "user_upload");
    form.append("asset_kind", assetKind);
    form.append("sha256", params.sha256);

    const res = await fetch(`${baseUrl}${MEOWA_V2_ENDPOINTS.uploadProjectAsset}`, {
      method: "POST",
      headers: this.#requireAuthHeaders({
        "Idempotency-Key": `proj-upload-${params.projectId}-${params.sha256}`,
      }),
      body: form,
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new CloudHttpError(
        res.status,
        `上传项目画布资产失败 (${res.status}): ${extractCloudErrorMessage(detail)}`,
        extractCloudErrorCode(detail),
      );
    }

    return parseUploadedAssetResponse(await res.json(), "/api/project-assets");
  }

  /** 创建普通云项目（POST /api/projects），供桌面立项前独立绑定与本地工程首次上云使用 */
  async createCloudProject(title: string): Promise<{
    readonly id: string;
    readonly title: string;
    readonly canvasRevision: number;
  }> {
    const baseUrl = this.auth.getCloudBaseUrl();
    const cleanTitle = title.trim().slice(0, 120) || "Meowa Game Project";
    const res = await fetch(`${baseUrl}${MEOWA_V2_ENDPOINTS.projectsList}`, {
      method: "POST",
      headers: this.#requireAuthHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({ title: cleanTitle }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new CloudHttpError(
        res.status,
        `创建云端项目失败 (${res.status}): ${extractCloudErrorMessage(detail)}`,
        extractCloudErrorCode(detail),
      );
    }
    const raw = (await res.json()) as {
      id?: string;
      project_id?: string;
      title?: string;
      name?: string;
      canvasRevision?: number;
      revision?: number;
      data?: { id?: string; project_id?: string; title?: string; canvasRevision?: number };
    };
    const id = raw.id ?? raw.project_id ?? raw.data?.id ?? raw.data?.project_id;
    if (!id) {
      throw new Error("云端 POST /api/projects 未返回有效项目 ID");
    }
    return {
      id,
      title: String(raw.title ?? raw.name ?? raw.data?.title ?? cleanTitle),
      canvasRevision: Number(raw.canvasRevision ?? raw.revision ?? raw.data?.canvasRevision ?? 0) || 0,
    };
  }

  /** 提交 V2 异步资产加工或生成任务（202 Accepted），返回初始 MeowaV2JobView */
  async submitWorkflowJob(
    workflow: MeowaV2WorkflowKind,
    payload: Record<string, unknown>,
    idempotencyKey: string = randomUUID(),
    options?: {
      /** 关联的云项目 ChatThread 用户请求消息 ID（与请求体 source_message_id 严格保持一致） */
      readonly requestMessageId?: string;
    },
  ): Promise<MeowaV2JobView> {
    const baseUrl = this.auth.getCloudBaseUrl();
    const endpoint = mapWorkflowToEndpoint(workflow);
    const extraHeaders: Record<string, string> = {
      "content-type": "application/json",
      "Idempotency-Key": idempotencyKey,
    };
    if (options?.requestMessageId) {
      extraHeaders["X-Meowa-Request-Message-Id"] = options.requestMessageId;
    }
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method: "POST",
      headers: this.#requireAuthHeaders(extraHeaders),
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      const code = extractCloudErrorCode(detail);
      if (
        res.status === 402 ||
        isCreditsInsufficientCode(code) ||
        detail.includes("insufficient_credits") ||
        detail.includes("credits_exhausted")
      ) {
        const message =
          code === "credit_type_mismatch"
            ? "当前试用积分不适用于该任务类型，请前往官网充值标准积分后再试。"
            : "Meowa 云账号积分余额不足，请前往官网充值后再试。";
        throw new CloudHttpError(402, message, code ?? "insufficient_credits");
      }
      if (res.status === 401) {
        throw new CloudHttpError(
          401,
          "Meowa 云账号登录凭证已失效或过期，请在设置中心重新登录。",
          code ?? "invalid_token",
        );
      }
      if (res.status === 403) {
        throw new CloudHttpError(
          403,
          `Meowa 云账号当前凭证权限不足 (${code ?? "insufficient_scope"})，请重新授权登录。`,
          code ?? "insufficient_scope",
        );
      }
      throw new CloudHttpError(
        res.status,
        `提交云端任务 ${workflow} 失败 (${res.status}): ${extractCloudErrorMessage(detail)}`,
        code,
      );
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
   * - 严格对齐 meowart-server V2MediaAccessRequest 契约 `{ url, version: 2, prefer_original: true }`；
   * - 识别线上直连 delivery (`"oss" | "cdn" | "gcs"`) 与 `url` 字段，兼容 HTTP 202 缩略图生成中短退避重试；
   * - 当返回 `{ delivery: "proxy" }`（无 `url` 字段）时自动走带 Bearer 凭证的同源流式回退；
   * - 强制校验响应 Content-Type 在 ALLOWED_DOWNLOAD_MEDIA_TYPES 白名单内，严防错误 JSON/HTML 写入游戏目录。
   */
  async downloadSignedMedia(target: {
    readonly assetId?: string;
    readonly downloadPath?: string;
    readonly preferOriginal?: boolean;
  }): Promise<{ readonly bytes: Buffer; readonly mimeType: string }> {
    const baseUrl = this.auth.getCloudBaseUrl();
    // 注意：GET /api/project-assets/{id} 返回 JSON 元数据，真实二进制下载路径必须带 /download
    const candidateUrl =
      target.downloadPath?.trim() ||
      (target.assetId?.trim()
        ? `/api/project-assets/${encodeURIComponent(target.assetId.trim())}/download`
        : "");
    let finalDownloadUrl = "";

    if (candidateUrl && !/^https?:\/\//iu.test(candidateUrl)) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const signRes = await fetch(`${baseUrl}${MEOWA_V2_ENDPOINTS.mediaAccessSign}`, {
          method: "POST",
          headers: this.#requireAuthHeaders({ "content-type": "application/json" }),
          body: JSON.stringify({
            url: candidateUrl,
            version: 2,
            prefer_original: target.preferOriginal !== false,
          }),
        });

        // 缩略图异步生成中服务端可能返回 HTTP 202 {"status":"pending"} + Retry-After，短暂等待后重试
        if (signRes.status === 202 && attempt < 2) {
          const retrySec = Number(signRes.headers.get("retry-after") ?? "1");
          const waitMs = Math.max(300, Math.min(2000, (Number.isFinite(retrySec) ? retrySec : 1) * 1000));
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }

        if (signRes.ok) {
          const signedBody = (await signRes.json()) as {
            delivery?: string;
            url?: string;
            signedUrl?: string;
            signed_url?: string;
            data?: { url?: string; signedUrl?: string; signed_url?: string };
          };
          if (signedBody.delivery !== "proxy") {
            const signed =
              signedBody.url ??
              signedBody.signed_url ??
              signedBody.signedUrl ??
              signedBody.data?.url ??
              signedBody.data?.signed_url;
            if (signed) {
              finalDownloadUrl = /^https?:\/\//iu.test(signed)
                ? signed
                : `${baseUrl}${signed.startsWith("/") ? "" : "/"}${signed}`;
            }
          }
        }
        break;
      }
    }

    if (!finalDownloadUrl && candidateUrl) {
      finalDownloadUrl = /^https?:\/\//iu.test(candidateUrl)
        ? candidateUrl
        : `${baseUrl}${candidateUrl.startsWith("/") ? "" : "/"}${candidateUrl}`;
    }

    if (!finalDownloadUrl) {
      throw new Error("无法解析有效的云端媒体下载地址");
    }

    return this.downloadFromPreSignedUrl(finalDownloadUrl);
  }

  /** 直接使用已知短期签名地址（或同源云路径）下载媒体并强制校验目标安全边界与 Content-Type 白名单 */
  async downloadFromPreSignedUrl(
    finalDownloadUrl: string,
  ): Promise<{ readonly bytes: Buffer; readonly mimeType: string }> {
    const baseUrl = this.auth.getCloudBaseUrl();
    const parsedTarget = new URL(finalDownloadUrl);
    const isSameCloudOrigin = parsedTarget.origin === new URL(baseUrl).origin;

    // 防护 SSRF：非当前受信任云服务同源地址时，强制要求 https 且拒绝回环/内网/链路本地 IP
    if (!isSameCloudOrigin) {
      assertSafeExternalMediaUrl(parsedTarget);
    }

    const dlRes = await fetch(finalDownloadUrl, {
      method: "GET",
      headers: isSameCloudOrigin ? this.#requireAuthHeaders() : {},
    });

    if (!dlRes.ok) {
      throw new CloudHttpError(dlRes.status, `下载云端产物失败 (HTTP ${dlRes.status})`);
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

  /**
   * 批量请求 POST /api/v2/media/access/batch 签发最多 100 个媒体 URL（自动路由国内 OSS 镜像或海外 GCS 直连），
   * 打开大型网页版历史画布项目时一次性批量预签，彻底消除逐张串行请求卡顿。
   */
  async batchSignMediaUrls(
    urls: readonly string[],
    preferOriginal = true,
  ): Promise<ReadonlyMap<string, { readonly url: string; readonly delivery: "direct" | "proxy" }>> {
    const baseUrl = this.auth.getCloudBaseUrl();
    const unique = [...new Set(urls.map((u) => u.trim()).filter(Boolean))].slice(0, 100);
    const out = new Map<string, { readonly url: string; readonly delivery: "direct" | "proxy" }>();
    if (unique.length === 0) return out;

    try {
      const res = await fetch(`${baseUrl}${MEOWA_V2_ENDPOINTS.mediaAccessBatch}`, {
        method: "POST",
        headers: this.#requireAuthHeaders({ "content-type": "application/json" }),
        body: JSON.stringify({
          version: 2,
          items: unique.map((u) => ({ url: u, prefer_original: preferOriginal })),
        }),
      });
      if (res.ok) {
        const body = (await res.json()) as {
          results?: Record<
            string,
            { url?: string; signed_url?: string; delivery?: string; status?: string }
          >;
          items?: Array<{
            source_url?: string;
            url?: string;
            signed_url?: string;
            delivery?: string;
            status?: string;
            code?: number;
          }>;
        };
        if (Array.isArray(body.items)) {
          for (const item of body.items) {
            // 单项鉴权失败或缩略图生成中（pending）时跳过，交由外层单条签名/重试逻辑安全处理
            if (item.status === "error" || item.status === "pending") continue;
            const src = item.source_url ?? (item.signed_url ? item.url : undefined) ?? "";
            if (!src) continue;
            const isProxy = item.delivery === "proxy";
            // 线上直连 delivery 为 "oss" | "cdn" | "gcs"，签名地址在 url 字段
            const resolved = isProxy ? src : (item.signed_url ?? item.url ?? src);
            out.set(src, {
              url: /^https?:\/\//iu.test(resolved)
                ? resolved
                : `${baseUrl}${resolved.startsWith("/") ? "" : "/"}${resolved}`,
              delivery: isProxy ? "proxy" : "direct",
            });
          }
        } else if (body.results && typeof body.results === "object") {
          for (const [src, val] of Object.entries(body.results)) {
            if (val?.status === "error" || val?.status === "pending") continue;
            const isProxy = val?.delivery === "proxy";
            const resolved = isProxy ? src : (val?.signed_url ?? val?.url ?? src);
            out.set(src, {
              url: /^https?:\/\//iu.test(resolved)
                ? resolved
                : `${baseUrl}${resolved.startsWith("/") ? "" : "/"}${resolved}`,
              delivery: isProxy ? "proxy" : "direct",
            });
          }
        }
      }
    } catch {
      // 远端不支持批量签名时自动降级为单条代理路径
    }

    for (const src of unique) {
      if (!out.has(src)) {
        out.set(src, {
          url: /^https?:\/\//iu.test(src)
            ? src
            : `${baseUrl}${src.startsWith("/") ? "" : "/"}${src}`,
          delivery: "proxy",
        });
      }
    }
    return out;
  }

  /**
   * 批量预检云端是否已存在相同 SHA-256 的资产（POST /api/v2/assets/check-sha256），
   * 命中时直接 0 字节秒传复用已有 asset_id，消除本地大图/音频重复上传。
   */
  async checkExistingAssetsBySha256(params: {
    readonly projectId?: string;
    readonly items: ReadonlyArray<{ readonly sha256: string; readonly kind?: string }>;
  }): Promise<
    Readonly<
      Record<
        string,
        {
          readonly assetId: string;
          readonly url?: string;
          readonly thumbUrl?: string;
          readonly mimeType?: string;
        }
      >
    >
  > {
    if (params.items.length === 0) return {};
    const baseUrl = this.auth.getCloudBaseUrl();
    try {
      const res = await fetch(`${baseUrl}${MEOWA_V2_ENDPOINTS.checkAssetSha256}`, {
        method: "POST",
        headers: this.#requireAuthHeaders({ "content-type": "application/json" }),
        body: JSON.stringify({
          ...(params.projectId ? { project_id: params.projectId } : {}),
          items: params.items.slice(0, 100).map((i) => ({
            sha256: i.sha256.toLowerCase(),
            ...(i.kind ? { kind: i.kind } : {}),
          })),
        }),
      });
      if (!res.ok) return {};
      const body = (await res.json()) as {
        matches?: Record<
          string,
          {
            asset_id?: string;
            assetId?: string;
            url?: string;
            thumb_url?: string;
            thumbUrl?: string;
            mime_type?: string;
            mimeType?: string;
          }
        >;
      };
      const out: Record<
        string,
        { assetId: string; url?: string; thumbUrl?: string; mimeType?: string }
      > = {};
      for (const [sha, item] of Object.entries(body.matches ?? {})) {
        const aid = item?.asset_id ?? item?.assetId;
        if (aid) {
          const thumb = item.thumb_url ?? item.thumbUrl;
          const mime = item.mime_type ?? item.mimeType;
          out[sha.toLowerCase()] = {
            assetId: aid,
            ...(typeof item.url === "string" ? { url: item.url } : {}),
            ...(typeof thumb === "string" ? { thumbUrl: thumb } : {}),
            ...(typeof mime === "string" ? { mimeType: mime } : {}),
          };
        }
      }
      return out;
    } catch {
      return {};
    }
  }

  /**
   * 拉取轻量云画布同步版本号清单（优先走 GET /api/projects/sync-manifest，旧服务无缝回落 GET /api/projects）
   */
  async listCloudCanvasProjects(options?: {
    readonly limit?: number;
    readonly offset?: number;
  }): Promise<readonly Record<string, unknown>[]> {
    const baseUrl = this.auth.getCloudBaseUrl();
    const limit = Math.max(1, Math.min(100, options?.limit ?? 60));
    const offset = Math.max(0, options?.offset ?? 0);

    // 优先尝试带 canvasRevision 的轻量 sync-manifest 路由
    const manifestRes = await fetch(
      `${baseUrl}${MEOWA_V2_ENDPOINTS.projectsSyncManifest}?limit=${limit}&offset=${offset}`,
      {
        method: "GET",
        headers: this.#requireAuthHeaders(),
      },
    ).catch(() => null);

    if (manifestRes && manifestRes.ok) {
      const mBody = (await manifestRes.json()) as { items?: Record<string, unknown>[] };
      if (Array.isArray(mBody.items)) {
        return mBody.items;
      }
    }

    const res = await fetch(
      `${baseUrl}${MEOWA_V2_ENDPOINTS.projectsList}?limit=${limit}&offset=${offset}`,
      {
        method: "GET",
        headers: this.#requireAuthHeaders(),
      },
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new CloudHttpError(
        res.status,
        `读取云端项目列表失败 (${res.status}): ${extractCloudErrorMessage(detail)}`,
        extractCloudErrorCode(detail),
      );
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

  /**
   * 读取单个云端画布项目的 Manifest + 真实 Canvas 快照（GET /api/projects/:id + GET /api/projects/:id/canvas）
   * 同时分离读取正交存储的桌面扩展节点 `data.desktopElements`
   */
  async getCloudCanvasProjectDetail(cloudProjectId: string): Promise<{
    readonly projectId: string;
    readonly title: string;
    readonly revision: number;
    readonly lastModified: number;
    readonly readOnly: boolean;
    readonly accessRole: "owner" | "editor" | "viewer" | "developer";
    readonly projectTitleSource: "default" | "manual" | "ai";
    readonly pinnedAt: number | null;
    readonly activeThreadId: string | null;
    readonly threads: readonly CloudCreativeThreadSummary[];
    readonly rawCanvasData: Record<string, unknown>;
    readonly canvasElements: readonly Record<string, unknown>[];
    readonly desktopElements: readonly Record<string, unknown>[];
  }> {
    const baseUrl = this.auth.getCloudBaseUrl();
    const [manifestRes, canvasRes] = await Promise.all([
      fetch(`${baseUrl}${MEOWA_V2_ENDPOINTS.projectDetail(cloudProjectId)}`, {
        method: "GET",
        headers: this.#requireAuthHeaders(),
      }),
      fetch(`${baseUrl}${MEOWA_V2_ENDPOINTS.projectCanvas(cloudProjectId)}`, {
        method: "GET",
        headers: this.#requireAuthHeaders(),
      }).catch(() => null),
    ]);

    if (manifestRes.status === 401 || canvasRes?.status === 401) {
      throw new CloudHttpError(
        401,
        "Meowa 云账号登录凭证已失效或过期，请在设置中心重新登录。",
        "invalid_token",
      );
    }
    if (!manifestRes.ok && (!canvasRes || !canvasRes.ok)) {
      const detail = await manifestRes.text().catch(() => "");
      throw new CloudHttpError(
        manifestRes.status,
        `读取云端画布详情失败 (${manifestRes.status}): ${extractCloudErrorMessage(detail)}`,
        extractCloudErrorCode(detail),
      );
    }

    const manifestJson = manifestRes.ok
      ? ((await manifestRes.json()) as Record<string, unknown>)
      : {};
    const manifestInner =
      manifestJson.data && typeof manifestJson.data === "object"
        ? (manifestJson.data as Record<string, unknown>)
        : manifestJson;

    let revision = Number(manifestInner.canvasRevision ?? manifestInner.revision ?? 0) || 0;
    let lastModified = Number(manifestInner.lastModified ?? Date.now()) || Date.now();
    let rawCanvasData: Record<string, unknown> = {};
    let canvasElements: Record<string, unknown>[] = [];
    let desktopElements: Record<string, unknown>[] = [];

    if (canvasRes && canvasRes.ok) {
      const canvasPayload = (await canvasRes.json()) as {
        revision?: number;
        lastModified?: number;
        data?: Record<string, unknown> | null;
      };
      if (typeof canvasPayload.revision === "number") revision = canvasPayload.revision;
      if (typeof canvasPayload.lastModified === "number") lastModified = canvasPayload.lastModified;
      if (canvasPayload.data && typeof canvasPayload.data === "object") {
        rawCanvasData = canvasPayload.data;
        if (Array.isArray(rawCanvasData.canvasElements)) {
          canvasElements = rawCanvasData.canvasElements as Record<string, unknown>[];
        } else if (Array.isArray(rawCanvasData.elements)) {
          canvasElements = rawCanvasData.elements as Record<string, unknown>[];
        }
        if (Array.isArray(rawCanvasData.desktopElements)) {
          desktopElements = rawCanvasData.desktopElements.filter(
            (e): e is Record<string, unknown> => Boolean(e && typeof e === "object"),
          );
        }
      }
    } else {
      // 向下兼容旧版单路由测试仿真桩（直接在 /api/projects/:id 返回 elements）
      const fallbackEls = Array.isArray(manifestInner.canvasElements)
        ? manifestInner.canvasElements
        : Array.isArray(manifestInner.elements)
          ? manifestInner.elements
          : Array.isArray((manifestInner.canvas_data as { elements?: unknown })?.elements)
            ? (manifestInner.canvas_data as { elements: unknown[] }).elements
            : [];
      canvasElements = fallbackEls.filter(
        (e): e is Record<string, unknown> => Boolean(e && typeof e === "object"),
      );
    }

    const title = String(
      manifestInner.title ?? manifestInner.name ?? `Cloud Canvas ${cloudProjectId}`,
    );
    const readOnly = Boolean(manifestInner.readOnly);
    const rawRole = String(manifestInner.accessRole ?? (readOnly ? "viewer" : "owner"));
    const accessRole: "owner" | "editor" | "viewer" | "developer" =
      rawRole === "editor" || rawRole === "viewer" || rawRole === "developer" ? rawRole : "owner";
    const rawTitleSrc = String(manifestInner.projectTitleSource ?? "manual");
    const projectTitleSource: "default" | "manual" | "ai" =
      rawTitleSrc === "default" || rawTitleSrc === "ai" ? rawTitleSrc : "manual";
    const pinnedAt =
      typeof manifestInner.pinnedAt === "number" && Number.isFinite(manifestInner.pinnedAt)
        ? manifestInner.pinnedAt
        : null;
    const activeThreadId =
      typeof manifestInner.activeThreadId === "string" && manifestInner.activeThreadId.trim()
        ? manifestInner.activeThreadId.trim()
        : null;
    let rawThreads: unknown[] = Array.isArray(manifestInner.threads)
      ? manifestInner.threads
      : [];
    if (!Array.isArray(manifestInner.threads) && manifestRes.ok) {
      const threadsRes = await fetch(
        `${baseUrl}${MEOWA_V2_ENDPOINTS.projectThreads(cloudProjectId)}`,
        {
          method: "GET",
          headers: this.#requireAuthHeaders(),
        },
      ).catch(() => null);
      if (threadsRes?.ok) {
        const threadsBody = (await threadsRes.json().catch(() => ({}))) as {
          items?: unknown[];
          threads?: unknown[];
        };
        if (Array.isArray(threadsBody.items)) rawThreads = threadsBody.items;
        else if (Array.isArray(threadsBody.threads)) rawThreads = threadsBody.threads;
      }
    }
    const threads: CloudCreativeThreadSummary[] = rawThreads
      .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === "object"))
      .map((t) => ({
        id: String(t.id ?? ""),
        projectId: String(t.projectId ?? cloudProjectId),
        title: String(t.title ?? "Thread"),
        kind: String(t.kind ?? "global"),
        archived: Boolean(t.archived),
        lastMessageAt: typeof t.lastMessageAt === "number" ? t.lastMessageAt : null,
      }))
      .filter((t) => t.id.length > 0);

    return {
      projectId: cloudProjectId,
      title,
      revision,
      lastModified,
      readOnly,
      accessRole,
      projectTitleSource,
      pinnedAt,
      activeThreadId,
      threads,
      rawCanvasData,
      canvasElements,
      desktopElements,
    };
  }

  /**
   * 将本地画布快照写回网页版云端项目（PUT /api/projects/:id/canvas，携带 baseRevision 乐观锁）
   * 桌面扩展节点（document/table/scene-entry）统一写入正交顶层键 `data.desktopElements`，避免网页端裂图；
   * 兼容服务端在未发生合并修正时返回 `{ data: null, dataOmitted: true }`。
   */
  async putCloudProjectCanvas(params: {
    readonly cloudProjectId: string;
    readonly canvasElements: readonly Record<string, unknown>[];
    readonly desktopElements?: readonly Record<string, unknown>[];
    readonly extraCanvasData?: Record<string, unknown>;
    readonly baseRevision?: number;
  }): Promise<{ readonly revision: number; readonly lastModified: number }> {
    const baseUrl = this.auth.getCloudBaseUrl();
    const res = await fetch(
      `${baseUrl}${MEOWA_V2_ENDPOINTS.projectCanvas(params.cloudProjectId)}`,
      {
        method: "PUT",
        headers: this.#requireAuthHeaders({ "content-type": "application/json" }),
        body: JSON.stringify({
          ...(params.baseRevision !== undefined ? { baseRevision: params.baseRevision } : {}),
          data: {
            ...(params.extraCanvasData ?? {}),
            canvasElements: params.canvasElements,
            ...(params.desktopElements !== undefined
              ? { desktopElements: params.desktopElements }
              : {}),
          },
        }),
      },
    );

    if (res.status === 409) {
      const conflict = (await res.json().catch(() => ({}))) as {
        detail?: { expectedRevision?: number; message?: string } | string;
        error_code?: string;
        error_id?: string;
      };
      const expected =
        conflict.detail && typeof conflict.detail === "object"
          ? conflict.detail.expectedRevision
          : undefined;
      throw new Error(
        `CLOUD_REVISION_CONFLICT${expected !== undefined ? `:${String(expected)}` : ""}`,
      );
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new CloudHttpError(
        res.status,
        `同步画布至云端失败 (${res.status}): ${extractCloudErrorMessage(detail)}`,
        extractCloudErrorCode(detail),
      );
    }

    const body = (await res.json()) as {
      revision?: number;
      lastModified?: number;
      data?: Record<string, unknown> | null;
      dataOmitted?: boolean;
    };
    return {
      revision: typeof body.revision === "number" ? body.revision : (params.baseRevision ?? 0) + 1,
      lastModified: typeof body.lastModified === "number" ? body.lastModified : Date.now(),
    };
  }

  /**
   * 幂等删除云画布 `data.canvasElements` 中的节点并写入服务端墓碑表（PATCH /api/projects/:id/canvas/elements），
   * 彻底防止本地删掉的网页节点在后续 PUT /canvas 合并时被服务端插回复活。
   * 注意：桌面正交数组 `data.desktopElements` 不走墓碑表，直接由 PUT /canvas 覆盖更新。
   */
  async patchDeleteCloudCanvasElements(params: {
    readonly cloudProjectId: string;
    readonly operationId: string;
    readonly baseRevision: number;
    readonly deletedElementIds: readonly string[];
    readonly suppressedJobOutputKeys?: readonly string[];
  }): Promise<{
    readonly revision: number;
    readonly lastModified: number;
    readonly rawCanvasData?: Record<string, unknown>;
  }> {
    const cleanIds = [
      ...new Set(
        params.deletedElementIds
          .map((id) => id.trim())
          .filter((id) => id.length > 0 && id.length <= 512),
      ),
    ].slice(0, 2000);
    const cleanSuppressed = [
      ...new Set(
        (params.suppressedJobOutputKeys ?? [])
          .map((k) => k.trim())
          .filter((k) => k.length > 0 && k.length <= 512),
      ),
    ].slice(0, 512);
    if (cleanIds.length === 0 && cleanSuppressed.length === 0) {
      return { revision: params.baseRevision, lastModified: Date.now() };
    }

    const baseUrl = this.auth.getCloudBaseUrl();
    const res = await fetch(
      `${baseUrl}${MEOWA_V2_ENDPOINTS.projectCanvasElements(params.cloudProjectId)}`,
      {
        method: "PATCH",
        headers: this.#requireAuthHeaders({ "content-type": "application/json" }),
        body: JSON.stringify({
          operationId: params.operationId.slice(0, 255),
          baseRevision: Math.max(0, Math.floor(params.baseRevision)),
          deletedElementIds: cleanIds,
          ...(cleanSuppressed.length > 0 ? { suppressedJobOutputKeys: cleanSuppressed } : {}),
        }),
      },
    );

    if (res.status === 409) {
      const conflict = (await res.json().catch(() => ({}))) as {
        detail?: { expectedRevision?: number; message?: string } | string;
        error_code?: string;
        error_id?: string;
      };
      const expected =
        conflict.detail && typeof conflict.detail === "object"
          ? conflict.detail.expectedRevision
          : undefined;
      throw new Error(
        `CLOUD_REVISION_CONFLICT${expected !== undefined ? `:${String(expected)}` : ""}`,
      );
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new CloudHttpError(
        res.status,
        `删除云画布节点失败 (${res.status}): ${extractCloudErrorMessage(detail)}`,
        extractCloudErrorCode(detail),
      );
    }

    const body = (await res.json()) as {
      revision?: number;
      lastModified?: number;
      data?: Record<string, unknown> | null;
      dataOmitted?: boolean;
    };
    return {
      revision: typeof body.revision === "number" ? body.revision : params.baseRevision + 1,
      lastModified: typeof body.lastModified === "number" ? body.lastModified : Date.now(),
      ...(body.data && typeof body.data === "object" ? { rawCanvasData: body.data } : {}),
    };
  }

  /**
   * 更新云端项目轻量元数据（PATCH /api/projects/:id）：支持重命名（含 projectTitleSource）与置顶（pinnedAt）
   */
  async patchCloudProjectMeta(
    cloudProjectId: string,
    patch: {
      readonly title?: string;
      readonly projectTitleSource?: "default" | "manual" | "ai";
      readonly expectedProjectTitleSource?: "default" | "manual" | "ai";
      readonly activeThreadId?: string;
      readonly pinnedAt?: number | null;
    },
  ): Promise<{
    readonly id: string;
    readonly title: string;
    readonly pinnedAt: number | null;
    readonly lastModified: number;
  }> {
    const baseUrl = this.auth.getCloudBaseUrl();
    const bodyPayload: Record<string, unknown> = {};
    if (patch.title !== undefined) {
      bodyPayload.title = patch.title.trim().slice(0, 512) || "Untitled";
    }
    if (patch.projectTitleSource !== undefined) {
      bodyPayload.projectTitleSource = patch.projectTitleSource;
    }
    if (patch.expectedProjectTitleSource !== undefined) {
      bodyPayload.expectedProjectTitleSource = patch.expectedProjectTitleSource;
    }
    if (patch.activeThreadId !== undefined) {
      bodyPayload.activeThreadId = patch.activeThreadId;
    }
    if (patch.pinnedAt !== undefined) {
      bodyPayload.pinnedAt = patch.pinnedAt;
    }

    const res = await fetch(`${baseUrl}${MEOWA_V2_ENDPOINTS.projectDetail(cloudProjectId)}`, {
      method: "PATCH",
      headers: this.#requireAuthHeaders({ "content-type": "application/json" }),
      body: JSON.stringify(bodyPayload),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new CloudHttpError(
        res.status,
        `更新云端项目信息失败 (${res.status}): ${extractCloudErrorMessage(detail)}`,
        extractCloudErrorCode(detail),
      );
    }
    const raw = (await res.json()) as {
      id?: string;
      title?: string;
      pinnedAt?: number | null;
      lastModified?: number;
    };
    return {
      id: raw.id ?? cloudProjectId,
      title: raw.title ?? patch.title ?? cloudProjectId,
      pinnedAt: typeof raw.pinnedAt === "number" ? raw.pinnedAt : null,
      lastModified: typeof raw.lastModified === "number" ? raw.lastModified : Date.now(),
    };
  }

  /**
   * 删除当前用户作为 owner 的云端项目（DELETE /api/projects/:id，需 projects:delete 显式授权）：
   * - 404 视为已删除（幂等成功）；
   * - 409 活跃任务阻塞时抛出 CloudProjectDeleteActiveRunError 供前端无损恢复提示。
   */
  async deleteCloudProject(cloudProjectId: string): Promise<{ readonly alreadyGone: boolean }> {
    const baseUrl = this.auth.getCloudBaseUrl();
    const res = await fetch(`${baseUrl}${MEOWA_V2_ENDPOINTS.projectDetail(cloudProjectId)}`, {
      method: "DELETE",
      headers: this.#requireAuthHeaders(),
    });
    if (res.status === 404) {
      return { alreadyGone: true };
    }
    if (res.status === 409) {
      const rawText = await res.text().catch(() => "");
      let activeJobId: string | undefined;
      let code = extractCloudErrorCode(rawText) ?? "game_designer_run_active";
      let msg = extractCloudErrorMessage(rawText) || "该项目存在正在运行的云端任务，请等待完成后再删除。";
      try {
        const parsed = JSON.parse(rawText) as {
          job_id?: string;
          jobId?: string;
          detail?: { job_id?: string; jobId?: string; error_code?: string; message?: string };
        };
        activeJobId =
          parsed.job_id ?? parsed.jobId ?? parsed.detail?.job_id ?? parsed.detail?.jobId;
        if (parsed.detail?.error_code) code = parsed.detail.error_code;
        if (parsed.detail?.message) msg = parsed.detail.message;
      } catch {
        // 保持文本提取结果
      }
      throw new CloudProjectDeleteActiveRunError(msg, activeJobId, code);
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new CloudHttpError(
        res.status,
        `删除云端项目失败 (${res.status}): ${extractCloudErrorMessage(detail)}`,
        extractCloudErrorCode(detail),
      );
    }
    return { alreadyGone: false };
  }

  /** 在云项目下新建会话线程（POST /api/projects/:id/threads） */
  async createCloudProjectThread(
    cloudProjectId: string,
    input: {
      readonly id?: string;
      readonly title: string;
      readonly kind?: "global" | "selection" | "asset" | "style" | "history" | "agent";
    },
  ): Promise<CloudCreativeThreadSummary> {
    const baseUrl = this.auth.getCloudBaseUrl();
    const res = await fetch(`${baseUrl}${MEOWA_V2_ENDPOINTS.projectThreads(cloudProjectId)}`, {
      method: "POST",
      headers: this.#requireAuthHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({
        ...(input.id ? { id: input.id } : {}),
        title: input.title.trim().slice(0, 200) || "Main Thread",
        kind: input.kind ?? "global",
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new CloudHttpError(
        res.status,
        `创建云项目会话线程失败 (${res.status}): ${extractCloudErrorMessage(detail)}`,
        extractCloudErrorCode(detail),
      );
    }
    const raw = (await res.json()) as Record<string, unknown>;
    return {
      id: String(raw.id ?? ""),
      projectId: String(raw.projectId ?? cloudProjectId),
      title: String(raw.title ?? input.title),
      kind: String(raw.kind ?? input.kind ?? "global"),
      archived: Boolean(raw.archived),
      lastMessageAt: typeof raw.lastMessageAt === "number" ? raw.lastMessageAt : null,
    };
  }

  /** 分页读取云项目指定线程的消息历史（GET /api/projects/:id/threads/:tid/messages） */
  async listCloudThreadMessages(
    cloudProjectId: string,
    threadId: string,
    options?: { readonly afterSeq?: number; readonly limit?: number },
  ): Promise<{
    readonly items: readonly CloudCreativeMessageView[];
    readonly rawItems: readonly Record<string, unknown>[];
    readonly nextAfterSeq: number | null;
  }> {
    const baseUrl = this.auth.getCloudBaseUrl();
    const afterSeq = Math.max(0, Math.floor(options?.afterSeq ?? 0));
    const limit = Math.max(1, Math.min(200, Math.floor(options?.limit ?? 100)));
    const url = `${baseUrl}${MEOWA_V2_ENDPOINTS.projectThreadMessages(cloudProjectId, threadId)}?after_seq=${String(afterSeq)}&limit=${String(limit)}`;
    const res = await fetch(url, {
      method: "GET",
      headers: this.#requireAuthHeaders(),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new CloudHttpError(
        res.status,
        `读取云端会话消息失败 (${res.status}): ${extractCloudErrorMessage(detail)}`,
        extractCloudErrorCode(detail),
      );
    }
    const body = (await res.json()) as {
      items?: unknown[];
      nextAfterSeq?: number | null;
    };
    const rawItems = (Array.isArray(body.items) ? body.items : []).filter(
      (i): i is Record<string, unknown> => Boolean(i && typeof i === "object"),
    );
    const items: CloudCreativeMessageView[] = rawItems.map((msg) => {
      const rawParts = Array.isArray(msg.parts) ? msg.parts : [];
      const parts: CloudCreativeMessagePartView[] = rawParts
        .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === "object"))
        .filter((p) => p.type !== "hidden")
        .map((p) => {
          const pType = String(p.type ?? "other");
          const normType: CloudCreativeMessagePartView["type"] =
            pType === "text" || pType === "image" || pType === "audio" || pType === "video"
              ? pType
              : "other";
          const mediaUrl =
            typeof p.downloadUrl === "string" && p.downloadUrl.trim()
              ? p.downloadUrl.trim()
              : typeof p.content === "string" &&
                  (p.content.startsWith("/api/") || /^https?:\/\//iu.test(p.content))
                ? p.content.trim()
                : typeof p.assetId === "string" && p.assetId.trim()
                  ? `/api/project-assets/${encodeURIComponent(p.assetId.trim())}/download`
                  : undefined;
          const thumbUrl =
            typeof p.thumbUrl === "string" && p.thumbUrl.trim()
              ? p.thumbUrl.trim()
              : typeof p.thumbAssetId === "string" && p.thumbAssetId.trim()
                ? `/api/project-assets/${encodeURIComponent(p.thumbAssetId.trim())}/thumbnail`
                : mediaUrl;
          return {
            type: normType,
            ...(normType === "text" && typeof p.content === "string" ? { text: p.content } : {}),
            ...(mediaUrl ? { mediaUrl } : {}),
            ...(thumbUrl ? { thumbUrl } : {}),
            ...(typeof p.assetId === "string" ? { assetId: p.assetId } : {}),
            ...(typeof (p.jobId ?? p.sourceJobId) === "string"
              ? { jobId: String(p.jobId ?? p.sourceJobId) }
              : {}),
            ...(typeof p.jobOutputKey === "string" ? { jobOutputKey: p.jobOutputKey } : {}),
            ...(p.renderingMode === "pixelated" || p.renderingMode === "smooth"
              ? { renderingMode: p.renderingMode }
              : {}),
            ...(typeof p.mimeType === "string" ? { mimeType: p.mimeType } : {}),
          };
        });
      return {
        id: String(msg.id ?? ""),
        threadId: String(msg.threadId ?? threadId),
        role: msg.role === "user" ? "user" : "model",
        status: String(msg.status ?? "completed"),
        serverSeq: Number(msg.serverSeq ?? 0) || 0,
        createdAt: Number(msg.createdAt ?? Date.now()) || Date.now(),
        jobId: typeof msg.jobId === "string" ? msg.jobId : null,
        replyToMessageId: typeof msg.replyToMessageId === "string" ? msg.replyToMessageId : null,
        parts,
      };
    });
    return {
      items,
      rawItems,
      nextAfterSeq: typeof body.nextAfterSeq === "number" ? body.nextAfterSeq : null,
    };
  }

  /**
   * 遵循 ADR 0006 在提交 V2 生图任务前向云端 ChatThread 幂等追加一条 role="user" 请求消息：
   * 严禁携带任何本机路径或 Coding Agent 上下文，严禁传 jobId（终态 model 回复仅由后端 TerminalMessageOutbox 写入）。
   */
  async postCloudUserRequestMessage(params: {
    readonly cloudProjectId: string;
    readonly threadId: string;
    readonly clientId: string;
    readonly promptText: string;
    readonly inputAssetRefs?: ReadonlyArray<{
      readonly assetId: string;
      readonly mimeType: string;
    }>;
  }): Promise<{ readonly id: string; readonly serverSeq: number }> {
    const baseUrl = this.auth.getCloudBaseUrl();
    const parts: Array<Record<string, unknown>> = [];
    for (const ref of params.inputAssetRefs ?? []) {
      const major = ref.mimeType.startsWith("audio/")
        ? "audio"
        : ref.mimeType.startsWith("video/")
          ? "video"
          : "image";
      parts.push({
        type: major,
        content: "",
        mimeType: ref.mimeType,
        inputAssetId: ref.assetId,
      });
    }
    parts.push({
      type: "text",
      content: params.promptText.trim().slice(0, 4000) || "Generate game asset",
    });

    const res = await fetch(
      `${baseUrl}${MEOWA_V2_ENDPOINTS.projectThreadMessages(params.cloudProjectId, params.threadId)}`,
      {
        method: "POST",
        headers: this.#requireAuthHeaders({ "content-type": "application/json" }),
        body: JSON.stringify({
          clientId: params.clientId.slice(0, 255),
          idempotencyKey: params.clientId.slice(0, 255),
          role: "user",
          status: "completed",
          parts,
        }),
      },
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new CloudHttpError(
        res.status,
        `写入云端生成请求消息失败 (${res.status}): ${extractCloudErrorMessage(detail)}`,
        extractCloudErrorCode(detail),
      );
    }
    const raw = (await res.json()) as { id?: string; serverSeq?: number };
    if (!raw.id) {
      throw new Error("云端 POST /messages 未返回有效消息 ID");
    }
    return {
      id: raw.id,
      serverSeq: Number(raw.serverSeq ?? 0) || 0,
    };
  }

  /**
   * 原子将已终态的 V2 任务产物挂载上云端主画布并闭合 ProjectCanvasJobOutput 账本（POST /api/projects/:id/canvas/outputs/materialize）：
   * - 服务端内部持有 ProjectCanvas + ProjectCanvasJobOutput 双 FOR UPDATE 行锁，一步追加节点并置 state="materialized"；
   * - 若网页端已抢先物化，服务端幂等返回 200 及最新画布数据；
   * - 若 baseRevision 过期返回 409 expectedRevision，抛出 CLOUD_REVISION_CONFLICT:<rev> 供调用方刷新重试。
   */
  async materializeCloudCanvasJobOutput(params: {
    readonly cloudProjectId: string;
    readonly operationId: string;
    readonly baseRevision: number;
    readonly jobId: string;
    readonly outputKey: string;
    readonly elements: readonly Record<string, unknown>[];
  }): Promise<{
    readonly revision: number;
    readonly lastModified: number;
    readonly rawCanvasData: Record<string, unknown>;
  }> {
    const baseUrl = this.auth.getCloudBaseUrl();
    const res = await fetch(
      `${baseUrl}${MEOWA_V2_ENDPOINTS.projectCanvasOutputsMaterialize(params.cloudProjectId)}`,
      {
        method: "POST",
        headers: this.#requireAuthHeaders({ "content-type": "application/json" }),
        body: JSON.stringify({
          operationId: params.operationId.slice(0, 255),
          baseRevision: Math.max(0, Math.floor(params.baseRevision)),
          jobId: params.jobId,
          outputKey: params.outputKey,
          elements: params.elements,
        }),
      },
    );
    if (res.status === 409) {
      const conflict = (await res.json().catch(() => ({}))) as {
        detail?: { expectedRevision?: number } | string;
      };
      const expected =
        conflict.detail && typeof conflict.detail === "object"
          ? conflict.detail.expectedRevision
          : undefined;
      throw new Error(
        `CLOUD_REVISION_CONFLICT${expected !== undefined ? `:${String(expected)}` : ""}`,
      );
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new CloudHttpError(
        res.status,
        `物化任务产物至云画布账本失败 (${res.status}): ${extractCloudErrorMessage(detail)}`,
        extractCloudErrorCode(detail),
      );
    }
    const body = (await res.json()) as {
      revision?: number;
      lastModified?: number;
      data?: Record<string, unknown> | null;
      canvas?: {
        revision?: number;
        lastModified?: number;
        data?: Record<string, unknown> | null;
      };
    };
    const resolvedRevision =
      typeof body.revision === "number"
        ? body.revision
        : typeof body.canvas?.revision === "number"
          ? body.canvas.revision
          : params.baseRevision + 1;
    const resolvedLastModified =
      typeof body.lastModified === "number"
        ? body.lastModified
        : typeof body.canvas?.lastModified === "number"
          ? body.canvas.lastModified
          : Date.now();
    const resolvedCanvasData =
      body.data && typeof body.data === "object"
        ? body.data
        : body.canvas?.data && typeof body.canvas.data === "object"
          ? body.canvas.data
          : {};
    return {
      revision: resolvedRevision,
      lastModified: resolvedLastModified,
      rawCanvasData: resolvedCanvasData,
    };
  }

  /**
   * 写请求消息前的轻量价格与余额预检（POST /api/v2/pricing/estimate）：
   * - 若服务端返回确定性 400/402/422 参数或余额拒绝，在写入孤立聊天请求消息前直接拦截；
   * - 若本地测试仿真桩未实现 /api/v2/pricing/estimate（404），安全跳过不阻塞。
   */
  async precheckWorkflowPricing(
    workflow: MeowaV2WorkflowKind,
    payload: Record<string, unknown>,
  ): Promise<{ readonly estimatedCredits?: number }> {
    const baseUrl = this.auth.getCloudBaseUrl();
    const res = await fetch(`${baseUrl}${MEOWA_V2_ENDPOINTS.pricingEstimate}`, {
      method: "POST",
      headers: this.#requireAuthHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({
        endpoint: mapWorkflowToEndpoint(workflow),
        workflow,
        params: payload,
      }),
    }).catch(() => null);
    if (!res || res.status === 404 || res.status === 405) {
      return {};
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      const code = extractCloudErrorCode(detail);
      if (res.status === 400 || res.status === 402 || res.status === 422) {
        throw new CloudHttpError(
          res.status,
          `生图任务预检未通过 (${res.status}): ${extractCloudErrorMessage(detail)}`,
          code,
        );
      }
      return {};
    }
    const raw = (await res.json().catch(() => ({}))) as {
      credits?: number;
      estimated_credits?: number;
      total_credits?: number;
    };
    const est = raw.estimated_credits ?? raw.credits ?? raw.total_credits;
    return typeof est === "number" ? { estimatedCredits: est } : {};
  }
}
