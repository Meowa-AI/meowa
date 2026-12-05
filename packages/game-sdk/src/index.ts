// @meowa/game-sdk：独立沙箱域名游戏客户端 SDK（短期玩家票据 postMessage 握手、ifVersion 乐观锁云存档、游客合并与限流排行榜）
// 严禁读取宿主 Cookie；在 https://<buildHash32>.meowaplay.com 沙箱内通过严格校验 event.origin 的 postMessage 获取单游戏票据

export interface GameSaveRecord<T = unknown> {
  readonly gameId: string;
  readonly playerId: string;
  readonly key: string;
  readonly version: number;
  readonly data: T;
  readonly updatedAt: string;
}

export interface LeaderboardEntry {
  readonly rank: number;
  readonly playerId: string;
  readonly playerName: string;
  readonly score: number;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly submittedAt: string;
}

export interface PlayerSessionTicket {
  readonly ticket: string;
  readonly gameId: string;
  readonly playerId: string;
  readonly playerName: string;
  readonly isGuest: boolean;
  readonly expiresAt: string;
  readonly apiBaseUrl?: string;
}

export class GameSaveVersionConflictError extends Error {
  readonly currentVersion: number;

  constructor(message: string, currentVersion: number) {
    super(message);
    this.name = "GameSaveVersionConflictError";
    this.currentVersion = currentVersion;
  }
}

export interface MeowaGameSdkConfig {
  readonly gameId: string;
  readonly apiBaseUrl: string;
  /** 嵌入沙箱 iframe 时允许下发玩家票据的父级宿主 Origin（如 https://meowa.ai） */
  readonly expectedParentOrigin?: string;
  /** 可选预设票据（用于单元测试、Node 环境或本地预览直连） */
  readonly initialTicket?: string;
  readonly fetchImpl?: typeof fetch;
}

export interface MeowaGameSdk {
  readonly gameId: string;
  acquirePlayerTicket(timeoutMs?: number): Promise<PlayerSessionTicket>;
  setTicket(ticket: string, playerId?: string): void;
  readonly storage: {
    getSave<T = unknown>(key: string): Promise<GameSaveRecord<T> | null>;
    putSave<T = unknown>(
      key: string,
      data: T,
      options?: { readonly ifVersion?: number },
    ): Promise<GameSaveRecord<T>>;
    mergeGuestSavesToAccount(guestTicketOrId: string): Promise<{ readonly mergedCount: number }>;
  };
  readonly leaderboard: {
    submitScore(
      board: string,
      score: number,
      options?: {
        readonly playerName?: string;
        readonly metadata?: Readonly<Record<string, unknown>>;
      },
    ): Promise<LeaderboardEntry>;
    listTopScores(board: string, limit?: number): Promise<readonly LeaderboardEntry[]>;
  };
}

export function createMeowaGameSdk(config: MeowaGameSdkConfig): MeowaGameSdk {
  const fetchFn = config.fetchImpl ?? fetch;
  let apiBaseUrl = config.apiBaseUrl.replace(/\/+$/u, "");
  let currentTicket: string | null = config.initialTicket ?? null;
  let currentPlayerId = "guest_local";

  const authHeaders = (): Record<string, string> => ({
    "Content-Type": "application/json",
    ...(currentTicket ? { Authorization: `Bearer ${currentTicket}` } : {}),
  });

  const acquirePlayerTicket = async (timeoutMs = 2500): Promise<PlayerSessionTicket> => {
    // 1. 若处于受控社区广场父窗口 iframe 内，优先通过双向 Origin 校验的 postMessage 请求短期玩家票据
    const parentOrigin = config.expectedParentOrigin;
    if (
      typeof window !== "undefined" &&
      window.parent &&
      window.parent !== window &&
      parentOrigin
    ) {
      const parentTicket = await new Promise<PlayerSessionTicket | null>((resolve) => {
        const timer = window.setTimeout(() => {
          window.removeEventListener("message", onMsg);
          resolve(null);
        }, timeoutMs);

        const onMsg = (evt: MessageEvent) => {
          // 严格校验消息来源 Origin，防止跨站伪造票据注入
          if (evt.origin !== parentOrigin) return;
          const payload = evt.data as Record<string, unknown> | null;
          if (
            !payload ||
            payload.type !== "meowa:game:player-ticket" ||
            payload.gameId !== config.gameId ||
            typeof payload.ticket !== "string"
          ) {
            return;
          }
          window.clearTimeout(timer);
          window.removeEventListener("message", onMsg);
          resolve({
            ticket: payload.ticket,
            gameId: config.gameId,
            playerId: String(payload.playerId ?? "player"),
            playerName: String(payload.playerName ?? "Player"),
            isGuest: Boolean(payload.isGuest),
            expiresAt: String(payload.expiresAt ?? new Date(Date.now() + 900_000).toISOString()),
            ...(typeof payload.apiBaseUrl === "string" ? { apiBaseUrl: payload.apiBaseUrl } : {}),
          });
        };

        window.addEventListener("message", onMsg);
        window.parent.postMessage(
          { type: "meowa:game:request-ticket", gameId: config.gameId },
          parentOrigin,
        );
      });

      if (parentTicket) {
        currentTicket = parentTicket.ticket;
        currentPlayerId = parentTicket.playerId;
        if (parentTicket.apiBaseUrl) {
          apiBaseUrl = parentTicket.apiBaseUrl.replace(/\/+$/u, "");
        }
        return parentTicket;
      }
    }

    // 2. 本地预览或独立窗口运行回退：向 API 申请单游戏绑定的短期游客票据
    const res = await fetchFn(`${apiBaseUrl}/api/v2/game-auth/guest-ticket`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gameId: config.gameId }),
    });
    if (!res.ok) {
      throw new Error(`Failed to acquire guest player ticket (${res.status})`);
    }
    const issued = (await res.json()) as PlayerSessionTicket;
    currentTicket = issued.ticket;
    currentPlayerId = issued.playerId;
    return issued;
  };

  const ensureTicket = async (): Promise<void> => {
    if (!currentTicket) {
      await acquirePlayerTicket();
    }
  };

  return {
    gameId: config.gameId,
    acquirePlayerTicket,
    setTicket(ticket: string, playerId?: string) {
      currentTicket = ticket;
      if (playerId) currentPlayerId = playerId;
    },
    storage: {
      async getSave<T = unknown>(key: string): Promise<GameSaveRecord<T> | null> {
        await ensureTicket();
        const res = await fetchFn(
          `${apiBaseUrl}/v1/games/${encodeURIComponent(config.gameId)}/saves/${encodeURIComponent(key)}`,
          { method: "GET", headers: authHeaders() },
        );
        if (res.status === 404) return null;
        if (!res.ok) {
          throw new Error(`getSave failed (${res.status})`);
        }
        return (await res.json()) as GameSaveRecord<T>;
      },

      async putSave<T = unknown>(
        key: string,
        data: T,
        options?: { readonly ifVersion?: number },
      ): Promise<GameSaveRecord<T>> {
        await ensureTicket();
        const res = await fetchFn(
          `${apiBaseUrl}/v1/games/${encodeURIComponent(config.gameId)}/saves/${encodeURIComponent(key)}`,
          {
            method: "PUT",
            headers: authHeaders(),
            body: JSON.stringify({
              data,
              ...(options?.ifVersion !== undefined ? { ifVersion: options.ifVersion } : {}),
            }),
          },
        );
        if (res.status === 409) {
          const body = (await res.json().catch(() => ({}))) as {
            error?: string;
            currentVersion?: number;
          };
          throw new GameSaveVersionConflictError(
            body.error ?? "Save version conflict (ifVersion mismatch)",
            body.currentVersion ?? 0,
          );
        }
        if (!res.ok) {
          throw new Error(`putSave failed (${res.status})`);
        }
        return (await res.json()) as GameSaveRecord<T>;
      },

      async mergeGuestSavesToAccount(
        guestTicketOrPlayerId: string,
      ): Promise<{ readonly mergedCount: number }> {
        await ensureTicket();
        const looksLikeTicket = guestTicketOrPlayerId.startsWith("mgt_");
        const res = await fetchFn(
          `${apiBaseUrl}/v1/games/${encodeURIComponent(config.gameId)}/saves/merge-guest`,
          {
            method: "POST",
            headers: authHeaders(),
            body: JSON.stringify({
              guestPlayerId: looksLikeTicket ? "" : guestTicketOrPlayerId,
              ...(looksLikeTicket ? { guestTicket: guestTicketOrPlayerId } : {}),
              targetPlayerId: currentPlayerId,
            }),
          },
        );
        if (!res.ok) {
          throw new Error(`mergeGuestSavesToAccount failed (${res.status})`);
        }
        return (await res.json()) as { readonly mergedCount: number };
      },
    },
    leaderboard: {
      async submitScore(
        board: string,
        score: number,
        options?: {
          readonly playerName?: string;
          readonly metadata?: Readonly<Record<string, unknown>>;
        },
      ): Promise<LeaderboardEntry> {
        await ensureTicket();
        const res = await fetchFn(
          `${apiBaseUrl}/v1/games/${encodeURIComponent(config.gameId)}/leaderboards/${encodeURIComponent(board)}/scores`,
          {
            method: "POST",
            headers: authHeaders(),
            body: JSON.stringify({
              score,
              ...(options?.playerName ? { playerName: options.playerName } : {}),
              ...(options?.metadata ? { metadata: options.metadata } : {}),
            }),
          },
        );
        if (!res.ok) {
          throw new Error(`submitScore failed (${res.status})`);
        }
        return (await res.json()) as LeaderboardEntry;
      },

      async listTopScores(board: string, limit = 20): Promise<readonly LeaderboardEntry[]> {
        const res = await fetchFn(
          `${apiBaseUrl}/v1/games/${encodeURIComponent(config.gameId)}/leaderboards/${encodeURIComponent(board)}/scores?limit=${limit}`,
          { method: "GET" },
        );
        if (!res.ok) {
          throw new Error(`listTopScores failed (${res.status})`);
        }
        const payload = (await res.json()) as { entries: readonly LeaderboardEntry[] };
        return payload.entries;
      },
    },
  };
}
