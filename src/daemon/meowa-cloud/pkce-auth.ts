// 桌面端 RFC 8252 本地回环 + PKCE (S256) 授权管理器与本地高强度加密凭证保险箱
// 保证云端访问凭证绝不以明文落盘，且绝不注入任何第三方 CLI Agent 子进程环境变量

import {
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
  scryptSync,
} from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { ENV_KEYS } from "../../shared/brand.js";
import {
  DEFAULT_MEOWA_CLOUD_BASE_URL,
  DESKTOP_TOKEN_SCOPES,
  MEOWA_V2_ENDPOINTS,
  type DesktopTokenExchangeResponse,
  type DesktopTokenScope,
  type MeowaCloudAccountStatus,
} from "../../shared/cloud-v2-contract.js";
import {
  InMemoryCredentialVault,
  saveAndVerifyVaultSecret,
  type CredentialVaultProvider,
} from "../../shared/credential-vault.js";
import { constantTimeTokenEquals } from "../access.js";

const CLOUD_ACCESS_TOKEN_VAULT_KEY = "meowa-cloud:access-token";

interface SealedAccountFile {
  readonly version: 1 | 2;
  readonly cloudBaseUrl: string;
  readonly authMode: "pkce" | "api-key" | null;
  readonly userId?: number;
  readonly email?: string;
  readonly keyPrefix?: string;
  readonly scopes?: readonly DesktopTokenScope[];
  /** 仅用于兼容读取 v1 历史静态盐加密文件，迁移入 safeStorage 后立即从磁盘移除 */
  readonly ivHex?: string;
  readonly tagHex?: string;
  readonly ciphertextHex?: string;
}

interface PendingPkceSession {
  readonly state: string;
  readonly codeVerifier: string;
  readonly redirectUri: string;
  readonly authorizeUrl: string;
  readonly server: Server;
  readonly timer: NodeJS.Timeout;
}

function toBase64Url(buf: Buffer): string {
  return buf
    .toString("base64")
    .replace(/\+/gu, "-")
    .replace(/\//gu, "_")
    .replace(/=+$/gu, "");
}

/** 计算 RFC 7636 PKCE S256 code_challenge */
export function computePkceS256Challenge(codeVerifier: string): string {
  return toBase64Url(createHash("sha256").update(codeVerifier, "ascii").digest());
}

/** 仅用于一次性解密并迁移旧版 v1 本地密封文件至 safeStorage 凭据保险箱 */
function deriveLegacyV1SealKey(dataDirectory: string): Buffer {
  const material = `meowa-cloud-seal::${os.userInfo().username}::${os.hostname()}::${path.resolve(dataDirectory)}`;
  return scryptSync(material, "meowa-v2-credential-salt", 32);
}

export class MeowaCloudAuthManager {
  readonly #storePath: string;
  readonly #vault: CredentialVaultProvider;
  #cloudBaseUrl: string;
  #accessToken: string | null = null;
  #authMode: "pkce" | "api-key" | null = null;
  #userId: number | undefined;
  #email: string | undefined;
  #keyPrefix: string | undefined;
  #scopes: readonly DesktopTokenScope[] | undefined;
  #cachedCredits: number | undefined;
  #lastCheckedAt: string | undefined;
  #lastError: string | undefined;
  #pendingPkce: PendingPkceSession | null = null;

  constructor(
    private readonly dataDirectory: string,
    vault: CredentialVaultProvider = new InMemoryCredentialVault(),
  ) {
    this.#storePath = path.join(dataDirectory, "meowa-cloud-account.sealed.json");
    this.#vault = vault;
    this.#cloudBaseUrl = (
      process.env[ENV_KEYS.cloudBaseUrl]?.trim() || DEFAULT_MEOWA_CLOUD_BASE_URL
    ).replace(/\/+$/u, "");
  }

  async load(): Promise<void> {
    try {
      const raw = await readFile(this.#storePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<SealedAccountFile>;
      if (parsed.version !== 1 && parsed.version !== 2) return;
      if (typeof parsed.cloudBaseUrl === "string" && parsed.cloudBaseUrl.trim()) {
        this.#cloudBaseUrl = parsed.cloudBaseUrl.trim().replace(/\/+$/u, "");
      }
      this.#authMode = parsed.authMode ?? null;
      this.#userId = parsed.userId;
      this.#email = parsed.email;
      this.#keyPrefix = parsed.keyPrefix;
      this.#scopes = parsed.scopes;

      // 若检测到旧版 v1 静态盐密文，执行一次性解密并迁入主进程 safeStorage 保险箱，随后擦除磁盘密文字段
      if (parsed.version === 1 && parsed.ivHex && parsed.tagHex && parsed.ciphertextHex) {
        const legacyKey = deriveLegacyV1SealKey(this.dataDirectory);
        const decipher = createDecipheriv(
          "aes-256-gcm",
          legacyKey,
          Buffer.from(parsed.ivHex, "hex"),
        );
        decipher.setAuthTag(Buffer.from(parsed.tagHex, "hex"));
        const plain = Buffer.concat([
          decipher.update(Buffer.from(parsed.ciphertextHex, "hex")),
          decipher.final(),
        ]).toString("utf8");
        this.#accessToken = plain || null;
        if (this.#accessToken) {
          await saveAndVerifyVaultSecret(
            this.#vault,
            CLOUD_ACCESS_TOKEN_VAULT_KEY,
            this.#accessToken,
          );
        }
        await this.#persist();
        return;
      }

      const storedSecret = await this.#vault.readSecret(CLOUD_ACCESS_TOKEN_VAULT_KEY);
      this.#accessToken = storedSecret?.trim() || null;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        this.#lastError = err instanceof Error ? err.message : String(err);
      }
    }
  }

  getCloudBaseUrl(): string {
    return this.#cloudBaseUrl;
  }

  getAccessToken(): string | null {
    return this.#accessToken;
  }

  async setCloudBaseUrl(nextBaseUrl: string): Promise<MeowaCloudAccountStatus> {
    const parsed = new URL(nextBaseUrl.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("Meowa Cloud 服务地址必须使用 http 或 https 协议");
    }
    this.#cloudBaseUrl = parsed.origin;
    await this.#persist();
    return this.getStatus(false);
  }

  /** 启动 RFC 8252 本地回环 127.0.0.1:0 临时回调监听并生成 PKCE S256 浏览器授权链接 */
  async startPkceSignInFlow(deviceName?: string): Promise<{
    readonly authorizeUrl: string;
    readonly redirectUri: string;
  }> {
    this.#closePendingPkce();

    const codeVerifier = toBase64Url(randomBytes(32));
    const codeChallenge = computePkceS256Challenge(codeVerifier);
    const state = toBase64Url(randomBytes(24));

    const server = createServer((req, res) => {
      void (async () => {
        const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
        if (reqUrl.pathname !== "/auth/callback") {
          res.writeHead(404).end("Not found");
          return;
        }
        const returnedState = reqUrl.searchParams.get("state") ?? "";
        const code = reqUrl.searchParams.get("code") ?? "";
        const errParam = reqUrl.searchParams.get("error");

        if (errParam) {
          this.#lastError = `Authorization denied: ${errParam}`;
          res
            .writeHead(400, { "content-type": "text/html; charset=utf-8" })
            .end("<html><body><h3>Authorization cancelled. You may close this tab.</h3></body></html>");
          this.#closePendingPkce();
          return;
        }

        if (!code || !constantTimeTokenEquals(returnedState, state)) {
          this.#lastError = "PKCE state mismatch or missing authorization code.";
          res
            .writeHead(400, { "content-type": "text/html; charset=utf-8" })
            .end("<html><body><h3>Invalid state parameter.</h3></body></html>");
          this.#closePendingPkce();
          return;
        }

        try {
          await this.#exchangePkceCode({
            code,
            codeVerifier,
            redirectUri: this.#pendingPkce?.redirectUri ?? "",
          });
          res
            .writeHead(200, { "content-type": "text/html; charset=utf-8" })
            .end(
              "<!doctype html><html><body style='font-family:system-ui;padding:40px;text-align:center;background:#0f172a;color:#f8fafc'><h2>Meowa Studio 已成功连接云账号</h2><p>Connected! You may return to Meowa Studio and close this tab.</p></body></html>",
            );
        } catch (err) {
          this.#lastError = err instanceof Error ? err.message : String(err);
          res
            .writeHead(500, { "content-type": "text/html; charset=utf-8" })
            .end("<html><body><h3>Token exchange failed. Check Meowa Studio.</h3></body></html>");
        } finally {
          this.#closePendingPkce();
        }
      })();
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });

    const port = (server.address() as AddressInfo).port;
    const redirectUri = `http://127.0.0.1:${port}/auth/callback`;
    const authUrl = new URL(MEOWA_V2_ENDPOINTS.desktopAuthorize, this.#cloudBaseUrl);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("device_name", deviceName?.trim() || os.hostname() || "Meowa Desktop");
    authUrl.searchParams.set("scope", DESKTOP_TOKEN_SCOPES.join(" "));

    const timer = setTimeout(() => {
      this.#closePendingPkce();
    }, 5 * 60 * 1000);
    timer.unref?.();

    this.#pendingPkce = {
      state,
      codeVerifier,
      redirectUri,
      authorizeUrl: authUrl.toString(),
      server,
      timer,
    };

    return {
      authorizeUrl: authUrl.toString(),
      redirectUri,
    };
  }

  async #exchangePkceCode(params: {
    readonly code: string;
    readonly codeVerifier: string;
    readonly redirectUri: string;
  }): Promise<void> {
    const res = await fetch(`${this.#cloudBaseUrl}${MEOWA_V2_ENDPOINTS.desktopTokenExchange}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        code: params.code,
        code_verifier: params.codeVerifier,
        redirect_uri: params.redirectUri,
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      throw new Error(`PKCE token exchange failed (${res.status}): ${errBody.slice(0, 240)}`);
    }
    const data = (await res.json()) as Partial<DesktopTokenExchangeResponse> & {
      access_token?: string;
      key_prefix?: string;
      user_id?: number;
    };
    const token = (data.accessToken ?? data.access_token ?? "").trim();
    if (!token) {
      throw new Error("Server returned empty desktop access token");
    }

    this.#accessToken = token;
    this.#authMode = "pkce";
    this.#userId = data.userId ?? data.user_id;
    this.#email = data.email;
    this.#keyPrefix = data.keyPrefix ?? data.key_prefix ?? token.slice(0, 12);
    this.#scopes = data.scopes ?? DESKTOP_TOKEN_SCOPES;
    this.#lastError = undefined;
    await this.#persist();
    await this.refreshCredits().catch(() => undefined);
  }

  /** 手动绑定用户从网页端复制的受限 API Key（如 ma_live_...），并立即向 /api/v2/account/credits 发起连通核验 */
  async connectManualApiKey(
    rawKey: string,
    cloudBaseUrl?: string,
    /** 经网页账号登录签发时附带的账号邮箱（积分接口不返回邮箱，需由登录流程提供以便展示账号名） */
    accountEmail?: string,
  ): Promise<MeowaCloudAccountStatus> {
    const trimmed = rawKey.trim();
    if (!trimmed) {
      throw new Error("API Key 不能为空");
    }
    if (cloudBaseUrl?.trim()) {
      const parsed = new URL(cloudBaseUrl.trim());
      this.#cloudBaseUrl = parsed.origin;
    }

    this.#accessToken = trimmed;
    this.#authMode = "api-key";
    this.#keyPrefix = `${trimmed.slice(0, Math.min(12, trimmed.length))}...`;
    // 切换账号时先清除旧账号的展示信息，避免沿用上一个账号的邮箱
    this.#userId = undefined;
    this.#email = accountEmail?.trim() || undefined;
    this.#lastError = undefined;

    await this.refreshCredits();
    await this.#persist();
    return this.getStatus(false);
  }

  /** 查询 /api/v2/account/credits 实时刷新积分余额与账号信息 */
  async refreshCredits(): Promise<number | undefined> {
    if (!this.#accessToken) return undefined;
    const res = await fetch(`${this.#cloudBaseUrl}${MEOWA_V2_ENDPOINTS.accountCredits}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${this.#accessToken}`,
        "X-API-Key": this.#accessToken,
      },
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      this.#lastError = `Credits check failed (${res.status}): ${detail.slice(0, 200)}`;
      throw new Error(this.#lastError);
    }
    const body = (await res.json()) as {
      credits?: number;
      balance?: number;
      data?: { credits?: number; balance?: number; email?: string; user_id?: number };
      email?: string;
      user_id?: number;
    };
    const credits =
      body.credits ?? body.balance ?? body.data?.credits ?? body.data?.balance ?? 0;
    this.#cachedCredits = typeof credits === "number" ? credits : 0;
    if (body.email ?? body.data?.email) {
      this.#email = body.email ?? body.data?.email;
    }
    if (body.user_id ?? body.data?.user_id) {
      this.#userId = body.user_id ?? body.data?.user_id;
    }
    this.#lastCheckedAt = new Date().toISOString();
    this.#lastError = undefined;
    return this.#cachedCredits;
  }

  async disconnect(): Promise<MeowaCloudAccountStatus> {
    this.#closePendingPkce();
    this.#accessToken = null;
    this.#authMode = null;
    this.#userId = undefined;
    this.#email = undefined;
    this.#keyPrefix = undefined;
    this.#scopes = undefined;
    this.#cachedCredits = undefined;
    this.#lastError = undefined;
    await this.#vault.deleteSecret(CLOUD_ACCESS_TOKEN_VAULT_KEY).catch(() => undefined);
    await rm(this.#storePath, { force: true }).catch(() => undefined);
    return this.getStatus(false);
  }

  async getStatus(refreshRemote = false): Promise<MeowaCloudAccountStatus> {
    if (refreshRemote && this.#accessToken) {
      await this.refreshCredits().catch(() => undefined);
    }
    return {
      connected: Boolean(this.#accessToken),
      authMode: this.#authMode,
      cloudBaseUrl: this.#cloudBaseUrl,
      ...(this.#userId !== undefined ? { userId: this.#userId } : {}),
      ...(this.#email ? { email: this.#email } : {}),
      ...(this.#keyPrefix ? { keyPrefix: this.#keyPrefix } : {}),
      ...(this.#cachedCredits !== undefined ? { credits: this.#cachedCredits } : {}),
      ...(this.#scopes ? { scopes: this.#scopes } : {}),
      ...(this.#pendingPkce ? { pendingPkceAuthorizeUrl: this.#pendingPkce.authorizeUrl } : {}),
      ...(this.#lastCheckedAt ? { lastCheckedAt: this.#lastCheckedAt } : {}),
      ...(this.#lastError ? { lastError: this.#lastError } : {}),
    };
  }

  #closePendingPkce(): void {
    const pending = this.#pendingPkce;
    if (!pending) return;
    this.#pendingPkce = null;
    clearTimeout(pending.timer);
    pending.server.closeAllConnections?.();
    pending.server.close();
  }

  async #persist(): Promise<void> {
    await mkdir(path.dirname(this.#storePath), { recursive: true });

    if (this.#accessToken) {
      await saveAndVerifyVaultSecret(
        this.#vault,
        CLOUD_ACCESS_TOKEN_VAULT_KEY,
        this.#accessToken,
      );
    } else {
      await this.#vault.deleteSecret(CLOUD_ACCESS_TOKEN_VAULT_KEY);
    }

    // 磁盘文件仅保存非敏感账号展示元数据（v2），真实访问令牌完全由系统级 safeStorage 保险箱托管
    const payload: SealedAccountFile = {
      version: 2,
      cloudBaseUrl: this.#cloudBaseUrl,
      authMode: this.#authMode,
      ...(this.#userId !== undefined ? { userId: this.#userId } : {}),
      ...(this.#email ? { email: this.#email } : {}),
      ...(this.#keyPrefix ? { keyPrefix: this.#keyPrefix } : {}),
      ...(this.#scopes ? { scopes: this.#scopes } : {}),
    };

    const tempPath = `${this.#storePath}.${randomUUID()}.tmp`;
    await writeFile(tempPath, JSON.stringify(payload, null, 2), "utf8");
    await rename(tempPath, this.#storePath);
  }

  dispose(): void {
    this.#closePendingPkce();
  }
}
