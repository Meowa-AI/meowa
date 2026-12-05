// M6 短期玩家票据、ifVersion 乐观锁云存档、游客合并、滑动窗口限流排行榜与独立沙箱域名社区广场服务
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  GameSaveRecord,
  LeaderboardEntry,
  PlayerSessionTicket,
} from "@meowa/game-sdk";
import { assertIsolatedGameSandboxOrigin } from "../../shared/cloud-v2-contract.js";
import type { ProjectState } from "../../shared/contracts.js";
import {
  DEFAULT_GAME_SANDBOX_DOMAIN,
  type CommunityGameListing,
  type ExportTargetKind,
  type PublishProjectRequest,
  type PublishProjectResponse,
  type RemixCommunityGameResponse,
} from "../../shared/publish-contract.js";
import type { MeowaCloudAuthManager } from "../meowa-cloud/pkce-auth.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import type { WorkspaceWriteCoordinator } from "../workspace/write-coordinator.js";
import type { GameExportPackager } from "./exporter.js";
import { extractZipArchiveBytes } from "./zip-writer.js";

interface StoredTicketRecord extends PlayerSessionTicket {
  readonly expiresEpochMs: number;
}

interface StoredShowcaseState {
  readonly version: 1;
  readonly listings: CommunityGameListing[];
  readonly archivePathsById: Record<string, string>;
  readonly saves: Record<string, GameSaveRecord>;
  readonly leaderboards: Record<string, LeaderboardEntry[]>;
}

export class VersionConflictHttpError extends Error {
  readonly currentVersion: number;
  constructor(message: string, currentVersion: number) {
    super(message);
    this.currentVersion = currentVersion;
  }
}

export class RateLimitHttpError extends Error {}

const SEEDED_COMMUNITY_GAMES: readonly CommunityGameListing[] = [
  {
    id: "comm_pixel_survivor_01",
    title: "Starlight Survivor DX",
    authorName: "Meowa Studio Team",
    summary: "Fast-paced 2D pixel arena roguelike built with Godot 4.6 & Meowa Pixel Workshop.",
    engineKind: "godot",
    buildHash32: "a1b2c3d4e5f60718293a4b5c6d7e8f90",
    sandboxPlayUrl: "https://a1b2c3d4e5f60718293a4b5c6d7e8f90.meowaplay.com/",
    localPlayableHtml: `<!doctype html><html><body style="margin:0;background:#0f1422;color:#f4f4f4;font-family:system-ui;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh"><h3>Starlight Survivor DX</h3><p>Sandbox Isolated Build · Score Attack</p><button id="scoreBtn" style="padding:10px 18px;background:#41a6f6;border:none;border-radius:6px;color:#fff;font-weight:700;cursor:pointer">Trigger Combo (+100)</button><p id="pts">Score: 0</p><script>let s=0;document.getElementById("scoreBtn").onclick=()=>{s+=100;document.getElementById("pts").textContent="Score: "+s;};</script></body></html>`,
    remixAllowed: true,
    playsCount: 1420,
    publishedAt: "2026-11-15T10:00:00.000Z",
  },
  {
    id: "comm_card_spire_02",
    title: "Arcane Deck Tactics",
    authorName: "IndieCat",
    summary: "Tactical roguelike card battler featuring @meowa/game-sdk cloud saves and daily leaderboard.",
    engineKind: "web",
    buildHash32: "f0e1d2c3b4a5968778695a4b3c2d1e0f",
    sandboxPlayUrl: "https://f0e1d2c3b4a5968778695a4b3c2d1e0f.meowaplay.com/",
    localPlayableHtml: `<!doctype html><html><body style="margin:0;background:#181425;color:#f4f4f4;font-family:system-ui;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh"><h3>Arcane Deck Tactics</h3><p>Turn-based Card Roguelike</p></body></html>`,
    remixAllowed: true,
    playsCount: 980,
    publishedAt: "2026-11-20T14:30:00.000Z",
  },
];

export class GameDataAndPublishService {
  readonly #stateFile: string;
  readonly #tickets = new Map<string, StoredTicketRecord>();
  /** `${gameId}:${playerId}` -> 最近 60 秒提交时间戳队列 */
  readonly #scoreRateWindows = new Map<string, number[]>();
  /** `${gameId}` -> 最近 60 秒游客票据签发时间戳队列（阻断无限刷票据） */
  readonly #guestTicketRateWindows = new Map<string, number[]>();
  #listings: CommunityGameListing[] = [...SEEDED_COMMUNITY_GAMES];
  #archivePathsById: Record<string, string> = {};
  #saves: Record<string, GameSaveRecord> = {};
  #leaderboards: Record<string, LeaderboardEntry[]> = {};

  constructor(
    dataDirectory: string,
    private readonly projects: ProjectRegistry,
    private readonly coordinator: WorkspaceWriteCoordinator,
    private readonly exporter: GameExportPackager,
    private readonly cloudAuth: MeowaCloudAuthManager,
  ) {
    this.#stateFile = path.join(dataDirectory, "game-showcase-state.json");
  }

  async load(): Promise<void> {
    if (!existsSync(this.#stateFile)) return;
    try {
      const parsed = JSON.parse(await readFile(this.#stateFile, "utf8")) as StoredShowcaseState;
      if (parsed.version === 1) {
        this.#listings = parsed.listings.length > 0 ? parsed.listings : [...SEEDED_COMMUNITY_GAMES];
        this.#archivePathsById = parsed.archivePathsById ?? {};
        this.#saves = parsed.saves ?? {};
        this.#leaderboards = parsed.leaderboards ?? {};
      }
    } catch {
      // 忽略损坏缓存，回退至种子广场数据
    }
  }

  async #persist(): Promise<void> {
    await mkdir(path.dirname(this.#stateFile), { recursive: true });
    const state: StoredShowcaseState = {
      version: 1,
      listings: this.#listings,
      archivePathsById: this.#archivePathsById,
      saves: this.#saves,
      leaderboards: this.#leaderboards,
    };
    const tmp = `${this.#stateFile}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(state, null, 2), "utf8");
    await rename(tmp, this.#stateFile);
  }

  /** 签发绑定单个 gameId、15 分钟自动过期的短期玩家票据 */
  issuePlayerTicket(params: {
    readonly gameId: string;
    readonly playerId?: string;
    readonly playerName?: string;
    readonly isGuest: boolean;
  }): PlayerSessionTicket {
    if (params.isGuest) {
      const now = Date.now();
      const recent = (this.#guestTicketRateWindows.get(params.gameId) ?? []).filter(
        (ts) => now - ts < 60_000,
      );
      if (recent.length >= 30) {
        throw new RateLimitHttpError("Guest ticket rate limit exceeded (max 30 per minute).");
      }
      recent.push(now);
      this.#guestTicketRateWindows.set(params.gameId, recent);
    }

    const ticket = `mgt_${randomBytes(24).toString("base64url")}`;
    const expiresEpochMs = Date.now() + 15 * 60 * 1000;
    const playerId = params.playerId ?? `guest_${randomUUID().slice(0, 10)}`;
    const record: StoredTicketRecord = {
      ticket,
      gameId: params.gameId,
      playerId,
      playerName: params.playerName ?? (params.isGuest ? "Guest Player" : "Meowa Player"),
      isGuest: params.isGuest,
      expiresAt: new Date(expiresEpochMs).toISOString(),
      expiresEpochMs,
    };
    this.#tickets.set(ticket, record);
    return {
      ticket: record.ticket,
      gameId: record.gameId,
      playerId: record.playerId,
      playerName: record.playerName,
      isGuest: record.isGuest,
      expiresAt: record.expiresAt,
    };
  }

  /** 校验短期玩家票据合法性及单游戏作用域绑定 */
  verifyPlayerTicket(
    bearerToken: string | null | undefined,
    requiredGameId: string,
  ): StoredTicketRecord {
    if (!bearerToken) {
      throw new Error("Missing player session ticket.");
    }
    const found = this.#tickets.get(bearerToken);
    if (!found || found.expiresEpochMs < Date.now()) {
      this.#tickets.delete(bearerToken);
      throw new Error("Expired or invalid player session ticket.");
    }
    if (found.gameId !== requiredGameId) {
      throw new Error(
        `Player ticket scope mismatch: bound to "${found.gameId}", cannot access "${requiredGameId}".`,
      );
    }
    return found;
  }

  getSave(gameId: string, playerId: string, key: string): GameSaveRecord | null {
    return this.#saves[`${gameId}::${playerId}::${key}`] ?? null;
  }

  /** 带 ifVersion 乐观并发锁保存云存档 */
  async putSave(params: {
    readonly gameId: string;
    readonly playerId: string;
    readonly key: string;
    readonly data: unknown;
    readonly ifVersion?: number;
  }): Promise<GameSaveRecord> {
    const composite = `${params.gameId}::${params.playerId}::${params.key}`;
    const existing = this.#saves[composite];
    const currentVersion = existing?.version ?? 0;

    if (params.ifVersion !== undefined && params.ifVersion !== currentVersion) {
      throw new VersionConflictHttpError(
        `Save conflict on "${params.key}": expected version ${params.ifVersion}, actual is ${currentVersion}`,
        currentVersion,
      );
    }

    const updated: GameSaveRecord = {
      gameId: params.gameId,
      playerId: params.playerId,
      key: params.key,
      version: currentVersion + 1,
      data: params.data,
      updatedAt: new Date().toISOString(),
    };
    this.#saves[composite] = updated;
    await this.#persist();
    return updated;
  }

  /**
   * 将游客存档无损合并至登录玩家账号下：
   * 1. 强制校验源游客票据或同游戏有效已签发游客会话归属；
   * 2. 先构造包含目标账号存档的新快照并原子落盘，确认成功后再移除源游客槽位，绝不先删后写。
   */
  async mergeGuestSaves(params: {
    readonly gameId: string;
    readonly guestPlayerId: string;
    readonly guestTicket?: string;
    readonly targetPlayerId: string;
  }): Promise<{ readonly mergedCount: number }> {
    let resolvedGuestId = params.guestPlayerId.trim();

    if (params.guestTicket?.trim()) {
      const guestSession = this.verifyPlayerTicket(params.guestTicket.trim(), params.gameId);
      if (!guestSession.isGuest) {
        throw new Error("Provided source ticket is not a guest session.");
      }
      resolvedGuestId = guestSession.playerId;
    } else {
      if (!resolvedGuestId.startsWith("guest_")) {
        throw new Error("Invalid source guestPlayerId.");
      }
      const now = Date.now();
      const hasValidIssuedGuest = [...this.#tickets.values()].some(
        (rec) =>
          rec.isGuest &&
          rec.gameId === params.gameId &&
          rec.playerId === resolvedGuestId &&
          rec.expiresEpochMs >= now,
      );
      if (!hasValidIssuedGuest) {
        throw new Error("Source guest session not found or expired; valid guest proof required.");
      }
    }

    if (resolvedGuestId === params.targetPlayerId) {
      return { mergedCount: 0 };
    }

    const prefix = `${params.gameId}::${resolvedGuestId}::`;
    const nextSaves: Record<string, GameSaveRecord> = { ...this.#saves };
    const keysToRemove: string[] = [];
    let mergedCount = 0;

    for (const [k, guestRec] of Object.entries(this.#saves)) {
      if (!k.startsWith(prefix)) continue;
      const targetKey = `${params.gameId}::${params.targetPlayerId}::${guestRec.key}`;
      if (!nextSaves[targetKey]) {
        nextSaves[targetKey] = {
          ...guestRec,
          playerId: params.targetPlayerId,
          updatedAt: new Date().toISOString(),
        };
        mergedCount += 1;
      }
      keysToRemove.push(k);
    }

    if (keysToRemove.length === 0) {
      return { mergedCount: 0 };
    }

    for (const k of keysToRemove) {
      delete nextSaves[k];
    }

    const previousSaves = this.#saves;
    this.#saves = nextSaves;
    try {
      await this.#persist();
    } catch (err) {
      this.#saves = previousSaves;
      throw err;
    }

    return { mergedCount };
  }

  /** 带每玩家滑动窗口限流（10 次/60s）的非权威街机排行榜分数上报 */
  async submitLeaderboardScore(params: {
    readonly gameId: string;
    readonly board: string;
    readonly playerId: string;
    readonly playerName: string;
    readonly score: number;
    readonly metadata?: Readonly<Record<string, unknown>>;
  }): Promise<LeaderboardEntry> {
    const now = Date.now();
    const rateKey = `${params.gameId}::${params.playerId}`;
    const recent = (this.#scoreRateWindows.get(rateKey) ?? []).filter((ts) => now - ts < 60_000);
    if (recent.length >= 10) {
      throw new RateLimitHttpError("Score submission rate limit exceeded (max 10 per minute).");
    }
    recent.push(now);
    this.#scoreRateWindows.set(rateKey, recent);

    const boardKey = `${params.gameId}::${params.board}`;
    const list = [...(this.#leaderboards[boardKey] ?? [])];
    const existingIdx = list.findIndex((e) => e.playerId === params.playerId);

    const candidate: LeaderboardEntry = {
      rank: 1,
      playerId: params.playerId,
      playerName: params.playerName,
      score: params.score,
      ...(params.metadata ? { metadata: params.metadata } : {}),
      submittedAt: new Date(now).toISOString(),
    };

    if (existingIdx >= 0) {
      // ON CONFLICT 仅保留最高分
      if (params.score > list[existingIdx]!.score) {
        list[existingIdx] = candidate;
      }
    } else {
      list.push(candidate);
    }

    list.sort((a, b) => b.score - a.score);
    const ranked = list.slice(0, 100).map((item, idx) => ({ ...item, rank: idx + 1 }));
    this.#leaderboards[boardKey] = ranked;
    await this.#persist();

    return ranked.find((r) => r.playerId === params.playerId) ?? candidate;
  }

  listLeaderboardScores(gameId: string, board: string, limit = 20): readonly LeaderboardEntry[] {
    const list = this.#leaderboards[`${gameId}::${board}`] ?? [];
    return list.slice(0, Math.max(1, Math.min(100, limit)));
  }

  /** 返回经独立无凭证沙箱域名校验后的社区广场作品列表 */
  listCommunityGames(): readonly CommunityGameListing[] {
    const protectedOrigins = this.#protectedOrigins();
    return this.#listings.filter((item) => {
      try {
        assertIsolatedGameSandboxOrigin(item.sandboxPlayUrl, protectedOrigins);
        return true;
      } catch {
        return false;
      }
    });
  }

  /**
   * 打包并发布当前工程至独立无凭证沙箱域（https://<buildHash32>.meowaplay.com/）：
   * 严格执行 assertIsolatedGameSandboxOrigin 阻断任何 *.meowa.ai 同域渲染！
   */
  async publishProjectToShowcase(
    project: ProjectState,
    req: PublishProjectRequest = {},
    overrideSandboxUrlForTest?: string,
  ): Promise<PublishProjectResponse> {
    const exportTarget: ExportTargetKind =
      project.engineKind === "godot" ? "godot-web" : "web-zip";
    const exportResult = await this.exporter.exportProjectPackage(project, exportTarget);

    const sandboxPlayUrl =
      overrideSandboxUrlForTest ??
      `https://${exportResult.buildHash32}.${DEFAULT_GAME_SANDBOX_DOMAIN}/`;

    // P0 安全硬断言：绝不允许沙箱托管域与主站 meowa.ai 共享可注册根域名
    assertIsolatedGameSandboxOrigin(sandboxPlayUrl, this.#protectedOrigins());

    let localPlayableHtml: string | undefined;
    const indexPath = path.join(project.workspacePath, "index.html");
    if (existsSync(indexPath)) {
      localPlayableHtml = await readFile(indexPath, "utf8");
    }

    const gameId = `game_${exportResult.buildHash32.slice(0, 12)}`;
    const listing: CommunityGameListing = {
      id: gameId,
      title: req.title?.trim() || project.name,
      authorName: req.authorName?.trim() || "Meowa Creator",
      summary:
        req.summary?.trim() ||
        `Published from Meowa Desktop Studio (${project.engineKind.toUpperCase()})`,
      engineKind: project.engineKind,
      buildHash32: exportResult.buildHash32,
      sandboxPlayUrl,
      ...(localPlayableHtml ? { localPlayableHtml } : {}),
      remixAllowed: req.remixAllowed !== false,
      playsCount: 1,
      publishedAt: new Date().toISOString(),
    };

    this.#listings = [listing, ...this.#listings.filter((l) => l.id !== listing.id)];
    this.#archivePathsById[gameId] = exportResult.archivePath;
    await this.#persist();

    return { listing, exportResult };
  }

  /**
   * 从社区广场一键 Remix 二创导入游戏工程：
   * 严格遵循架构方案 §4.1 第 4 道安全边界，强制标记 origin: "imported"（未设置 engagedAt），
   * 在用户首次显式点击确认信任前绝不自动执行任何外部构建脚本！
   */
  async remixCommunityGame(gameId: string): Promise<RemixCommunityGameResponse> {
    const listing = this.#listings.find((l) => l.id === gameId);
    if (!listing) {
      throw new Error(`Community game not found: ${gameId}`);
    }
    if (!listing.remixAllowed) {
      throw new Error("This community game does not allow Remix.");
    }

    const project = await this.projects.createOrOpenProject({
      name: `${listing.title} (Remix)`,
      engineKind: listing.engineKind,
      origin: "imported",
    });

    const archivePath = this.#archivePathsById[gameId];
    if (archivePath && existsSync(archivePath)) {
      const zipBytes = await readFile(archivePath);
      const extracted = extractZipArchiveBytes(zipBytes);
      await this.coordinator.writeBatchAtomically(
        project.workspacePath,
        extracted.map((e) => ({ relativePath: e.relativePath, content: e.content })),
      );
    } else if (listing.localPlayableHtml) {
      await this.coordinator.writeBatchAtomically(project.workspacePath, [
        { relativePath: "index.html", content: listing.localPlayableHtml },
        {
          relativePath: "design/gdd.md",
          content: `# ${listing.title} (Remix)\n\n${listing.summary}\n`,
        },
      ]);
    }

    return { project, sourceListing: listing };
  }

  #protectedOrigins(): readonly string[] {
    return [
      "https://meowa.ai",
      "https://api.meowa.ai",
      this.cloudAuth.getCloudBaseUrl(),
    ];
  }
}
