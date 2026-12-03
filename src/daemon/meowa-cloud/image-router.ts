// 零原生 C++ (无 sharp) 多源底图生成路由器
// 支持在 Meowa Cloud、Gemini (Nano Banana)、GPT Image2 (BYOK) 与本地 Codex 订阅凭证之间路由生成初始原画，
// 原始候选先落盘 .meowa/raw/（快照忽略），采纳产物经 WorkspaceWriteCoordinator 原子写入工程目录

import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { BaseImageSourceKind } from "../../shared/cloud-v2-contract.js";
import { PROJECT_PATHS } from "../../shared/project-layout.js";
import type { ModelCatalogService } from "../agent/model-service.js";
import {
  computeSha256Hex,
  type WorkspaceWriteCoordinator,
} from "../workspace/write-coordinator.js";
import type { AssetMaterializer } from "./asset-materializer.js";
import type { MeowaCloudAuthManager } from "./pkce-auth.js";

export interface DecodedImageMeta {
  readonly mimeType: "image/png" | "image/jpeg" | "image/webp";
  readonly extension: ".png" | ".jpg" | ".webp";
  readonly width: number;
  readonly height: number;
}

/** 纯 JS 解析 PNG / JPEG / WebP 魔数与宽高尺寸（零 sharp 原生编译依赖） */
export function inspectImageHeaderPureJs(bytes: Buffer): DecodedImageMeta {
  // 1. PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR (width @ 16, height @ 20)
  if (
    bytes.byteLength >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return {
      mimeType: "image/png",
      extension: ".png",
      width: bytes.readUInt32BE(16),
      height: bytes.readUInt32BE(20),
    };
  }

  // 2. WebP: "RIFF" .... "WEBP"
  if (
    bytes.byteLength >= 30 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  ) {
    const chunkType = bytes.toString("ascii", 12, 16);
    if (chunkType === "VP8X") {
      const w = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
      const h = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
      return { mimeType: "image/webp", extension: ".webp", width: w, height: h };
    }
    return { mimeType: "image/webp", extension: ".webp", width: 512, height: 512 };
  }

  // 3. JPEG: FF D8 ... SOF0/SOF2
  if (bytes.byteLength >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.byteLength) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = bytes[offset + 1]!;
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        const height = bytes.readUInt16BE(offset + 5);
        const width = bytes.readUInt16BE(offset + 7);
        return { mimeType: "image/jpeg", extension: ".jpg", width, height };
      }
      if (marker === 0xd8 || marker === 0xd9) {
        offset += 2;
        continue;
      }
      const segLen = bytes.readUInt16BE(offset + 2);
      if (segLen < 2) break;
      offset += 2 + segLen;
    }
    return { mimeType: "image/jpeg", extension: ".jpg", width: 512, height: 512 };
  }

  throw new Error("生成的图像字节不是合法的 PNG、WebP 或 JPEG 格式");
}

async function readCodexSubscriptionBearer(): Promise<string | null> {
  const codexHome = process.env.CODEX_HOME?.trim() || path.join(os.homedir(), ".codex");
  try {
    const raw = JSON.parse(await readFile(path.join(codexHome, "auth.json"), "utf8")) as {
      OPENAI_API_KEY?: string;
      tokens?: { access_token?: string };
    };
    const key = raw.OPENAI_API_KEY?.trim() || raw.tokens?.access_token?.trim();
    return key || null;
  } catch {
    return null;
  }
}

export interface GenerateBaseImageRequest {
  readonly workspacePath: string;
  readonly projectId: string;
  readonly prompt: string;
  readonly source?: BaseImageSourceKind;
  readonly targetRelativePath?: string;
  readonly size?: "1024x1024" | "1536x1024" | "1024x1536";
}

export interface GenerateBaseImageResult {
  readonly sourceUsed: Exclude<BaseImageSourceKind, "auto">;
  readonly relativePath: string;
  readonly rawBackupPath: string;
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
  readonly mimeType: string;
}

export class MultiSourceImageRouter {
  constructor(
    private readonly models: ModelCatalogService,
    private readonly cloudAuth: MeowaCloudAuthManager,
    private readonly materializer: AssetMaterializer,
    private readonly coordinator: WorkspaceWriteCoordinator,
  ) {}

  async generateBaseImage(req: GenerateBaseImageRequest): Promise<GenerateBaseImageResult> {
    const chosen = await this.#selectSource(req.source ?? "auto");

    if (chosen === "meowa-cloud") {
      const baseName = req.targetRelativePath
        ? path.basename(req.targetRelativePath, path.extname(req.targetRelativePath))
        : `sprite_${randomUUID().slice(0, 8)}`;
      const targetSubdir = req.targetRelativePath
        ? path.posix.dirname(req.targetRelativePath.replace(/\\/gu, "/"))
        : "assets/sprites";
      const records = await this.materializer.runAndMaterializeV2Workflow({
        projectId: req.projectId,
        workspacePath: req.workspacePath,
        workflow: "pixel-exact-generate",
        payload: {
          prompt: req.prompt,
          width: 64,
          height: 64,
        },
        targetSubdir,
        baseFilename: baseName,
      });
      const first = records[0];
      if (!first) {
        throw new Error("Meowa Cloud 未返回生成的图像文件");
      }
      const writtenBytes = await readFile(path.join(req.workspacePath, first.workspaceRelativePath));
      const meta = inspectImageHeaderPureJs(writtenBytes);
      return {
        sourceUsed: "meowa-cloud",
        relativePath: first.workspaceRelativePath,
        rawBackupPath: first.workspaceRelativePath,
        sha256: first.sha256,
        width: meta.width,
        height: meta.height,
        mimeType: meta.mimeType,
      };
    }

    let imageBytes: Buffer;
    if (chosen === "byok-gemini") {
      imageBytes = await this.#generateViaGemini(req.prompt);
    } else if (chosen === "byok-openai") {
      const cred = await this.models.resolveImageGatewayCredential("openai");
      if (!cred) throw new Error("尚未配置 GPT Image2 兼容网关凭证");
      imageBytes = await this.#generateViaOpenAiImages(
        cred.baseUrl,
        cred.apiKey,
        req.prompt,
        req.size ?? "1024x1024",
      );
    } else {
      const codexToken = await readCodexSubscriptionBearer();
      if (!codexToken) {
        throw new Error("未检测到本机 Codex CLI 登录凭证 (~/.codex/auth.json)");
      }
      imageBytes = await this.#generateViaOpenAiImages(
        "https://api.openai.com/v1",
        codexToken,
        req.prompt,
        req.size ?? "1024x1024",
      );
    }

    const meta = inspectImageHeaderPureJs(imageBytes);
    const sha256 = computeSha256Hex(imageBytes);

    // 1. 写入 .meowa/raw/ 保留原始候选（不纳入每轮对话快照，防体积膨胀）
    const rawRel = `${PROJECT_PATHS.rawCandidatesDir}/${sha256.slice(0, 16)}${meta.extension}`;
    const rawFull = path.join(req.workspacePath, rawRel);
    await mkdir(path.dirname(rawFull), { recursive: true });
    await writeFile(rawFull, imageBytes);

    // 2. 经协调器原子落盘至工程目标目录
    const normalizedTarget = req.targetRelativePath
      ? req.targetRelativePath.replace(/\\/gu, "/").replace(/^\/+/u, "")
      : `assets/sprites/gen_${sha256.slice(0, 10)}${meta.extension}`;

    await this.coordinator.writeBatchAtomically(req.workspacePath, [
      { relativePath: normalizedTarget, content: imageBytes },
    ]);

    return {
      sourceUsed: chosen,
      relativePath: normalizedTarget,
      rawBackupPath: rawRel,
      sha256,
      width: meta.width,
      height: meta.height,
      mimeType: meta.mimeType,
    };
  }

  async #selectSource(
    requested: BaseImageSourceKind,
  ): Promise<Exclude<BaseImageSourceKind, "auto">> {
    if (requested !== "auto") return requested;
    if (this.cloudAuth.getAccessToken()) return "meowa-cloud";
    if (await this.models.resolveImageGatewayCredential("google")) return "byok-gemini";
    if (await this.models.resolveImageGatewayCredential("openai")) return "byok-openai";
    if (await readCodexSubscriptionBearer()) return "codex-subscription";
    throw new Error(
      "尚未配置可用的生图渠道：请先连接 Meowa 云账号、配置 Gemini / GPT Image2 API Key，或登录 Codex CLI。",
    );
  }

  async #generateViaGemini(prompt: string): Promise<Buffer> {
    const cred = await this.models.resolveImageGatewayCredential("google");
    if (!cred) {
      throw new Error("尚未配置 Gemini (Nano Banana) API Key");
    }
    const base = cred.baseUrl.replace(/\/+$/u, "");
    const url = `${base}/models/gemini-2.5-flash-image:generateContent?key=${encodeURIComponent(cred.apiKey)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(`Gemini 生图请求失败 (${res.status}): ${detail.slice(0, 240)}`);
    }
    const data = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }>;
        };
      }>;
    };
    for (const cand of data.candidates ?? []) {
      for (const part of cand.content?.parts ?? []) {
        if (part.inlineData?.data) {
          return Buffer.from(part.inlineData.data, "base64");
        }
      }
    }
    throw new Error("Gemini 响应中未包含图像数据");
  }

  async #generateViaOpenAiImages(
    baseUrl: string,
    apiKey: string,
    prompt: string,
    size: string,
  ): Promise<Buffer> {
    const res = await fetch(`${baseUrl.replace(/\/+$/u, "")}/images/generations`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-image-1",
        prompt,
        size,
        n: 1,
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(`GPT Image2 请求失败 (${res.status}): ${detail.slice(0, 240)}`);
    }
    const body = (await res.json()) as {
      data?: Array<{ b64_json?: string; url?: string }>;
    };
    const first = body.data?.[0];
    if (first?.b64_json) {
      return Buffer.from(first.b64_json, "base64");
    }
    if (first?.url) {
      const dl = await fetch(first.url);
      if (!dl.ok) throw new Error(`下载生成图像失败 (${dl.status})`);
      return Buffer.from(await dl.arrayBuffer());
    }
    throw new Error("图像接口未返回有效 b64_json 或 url");
  }
}
