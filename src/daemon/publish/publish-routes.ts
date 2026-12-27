// M6 游戏导出打包、独立沙箱域名发布、社区广场、Remix 二创导入及玩家票据/云存档/排行榜 REST 路由
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type {
  ExportTargetKind,
  PublishProjectRequest,
} from "../../shared/publish-contract.js";
import { extractBearerToken, isAllowedGameSdkCorsOrigin } from "../access.js";
import type { ConversationService } from "../agent/conversation-service.js";
import type { MeowaCloudAuthManager } from "../meowa-cloud/pkce-auth.js";
import type { ProjectRegistry } from "../workspace/projects.js";
import type { GameExportPackager } from "./exporter.js";
import {
  RateLimitHttpError,
  VersionConflictHttpError,
  type GameDataAndPublishService,
} from "./game-data-service.js";

export interface RegisterPublishRoutesOptions {
  readonly projects: ProjectRegistry;
  readonly conversations: ConversationService;
  readonly cloudAuth: MeowaCloudAuthManager;
  readonly exporter: GameExportPackager;
  readonly gameData: GameDataAndPublishService;
  readonly allowedOrigins?: ReadonlySet<string>;
}

/** 仅对受信任回环预览页与独立无凭证游戏沙箱子域回显精确 CORS Origin（彻底移除通配 ACAO: *） */
function applyScopedGameCors(
  request: FastifyRequest,
  reply: FastifyReply,
  allowedOrigins?: ReadonlySet<string>,
): boolean {
  const origin = request.headers.origin;
  if (!origin) return true;
  if (!isAllowedGameSdkCorsOrigin(origin, allowedOrigins)) {
    return false;
  }
  reply.header("Access-Control-Allow-Origin", origin);
  reply.header("Vary", "Origin");
  return true;
}

export function registerPublishRoutes(
  app: FastifyInstance,
  options: RegisterPublishRoutesOptions,
): void {
  const { projects, conversations, cloudAuth, exporter, gameData, allowedOrigins } = options;

  // ==================== 1. 受主访问令牌保护的工作台管理路由 ====================

  app.post<{
    Params: { projectId: string };
    Body: { target?: ExportTargetKind };
  }>("/projects/:projectId/export", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      const target =
        request.body?.target ?? (project.engineKind === "godot" ? "godot-web" : "web-zip");
      return await exporter.exportProjectPackage(project, target);
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{
    Params: { projectId: string };
    Body: PublishProjectRequest & { _testOverrideSandboxUrl?: string };
  }>("/projects/:projectId/publish", async (request, reply) => {
    const project = projects.get(request.params.projectId);
    if (!project) return reply.code(404).send({ error: "Project not found" });
    try {
      // 生产态彻底忽略 _testOverrideSandboxUrl，仅在自动化单测环境放行隔离断言测试
      const allowTestOverride =
        process.env.VITEST === "true" || process.env.NODE_ENV === "test";
      const overrideUrl = allowTestOverride ? request.body?._testOverrideSandboxUrl : undefined;
      return await gameData.publishProjectToShowcase(
        project,
        request.body ?? {},
        overrideUrl,
      );
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get("/community/games", async () => ({
    games: gameData.listCommunityGames(),
  }));

  app.post<{ Params: { gameId: string } }>(
    "/community/games/:gameId/remix",
    async (request, reply) => {
      try {
        const remixed = await gameData.remixCommunityGame(request.params.gameId);
        const initialConversation = await conversations.createConversation(remixed.project.id);
        return {
          ...remixed,
          initialConversation,
        };
      } catch (err) {
        return reply
          .code(400)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  // 由外层受信任广场宿主为当前登录云账号（或本地创作者）签发单游戏短期玩家票据（通过受控 postMessage 下发给沙箱 iframe）
  app.post<{ Body: { gameId: string } }>("/api/v2/game-auth/ticket", async (request) => {
    const status = await cloudAuth.getStatus(false);
    return gameData.issuePlayerTicket({
      gameId: request.body.gameId,
      playerId: status.userId ? `user_${status.userId}` : undefined,
      playerName: status.email ? status.email.split("@")[0] : "Studio Player",
      isGuest: !status.connected,
    });
  });

  // ==================== 2. 面向沙箱游戏客户端的独立短期票据路由（绝不暴露主访问令牌） ====================

  app.post<{ Body: { gameId: string } }>(
    "/api/v2/game-auth/guest-ticket",
    async (request, reply) => {
      if (!applyScopedGameCors(request, reply, allowedOrigins)) {
        return reply.code(403).send({ error: "Disallowed Origin for guest ticket" });
      }
      if (!request.body?.gameId) {
        return reply.code(400).send({ error: "gameId is required" });
      }
      try {
        return gameData.issuePlayerTicket({
          gameId: request.body.gameId,
          isGuest: true,
        });
      } catch (err) {
        if (err instanceof RateLimitHttpError) {
          return reply.code(429).send({ error: err.message });
        }
        return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  app.get<{ Params: { gameId: string; key: string } }>(
    "/v1/games/:gameId/saves/:key",
    async (request, reply) => {
      if (!applyScopedGameCors(request, reply, allowedOrigins)) {
        return reply.code(403).send({ error: "Disallowed Origin" });
      }
      try {
        const session = gameData.verifyPlayerTicket(
          extractBearerToken(request.headers.authorization),
          request.params.gameId,
        );
        const save = gameData.getSave(
          request.params.gameId,
          session.playerId,
          request.params.key,
        );
        if (!save) return reply.code(404).send({ error: "Save slot empty" });
        return save;
      } catch (err) {
        return reply
          .code(401)
          .send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  app.put<{
    Params: { gameId: string; key: string };
    Body: { data: unknown; ifVersion?: number };
  }>("/v1/games/:gameId/saves/:key", async (request, reply) => {
    if (!applyScopedGameCors(request, reply, allowedOrigins)) {
      return reply.code(403).send({ error: "Disallowed Origin" });
    }
    try {
      const session = gameData.verifyPlayerTicket(
        extractBearerToken(request.headers.authorization),
        request.params.gameId,
      );
      return await gameData.putSave({
        gameId: request.params.gameId,
        playerId: session.playerId,
        key: request.params.key,
        data: request.body?.data ?? null,
        ...(request.body?.ifVersion !== undefined
          ? { ifVersion: request.body.ifVersion }
          : {}),
      });
    } catch (err) {
      if (err instanceof VersionConflictHttpError) {
        return reply.code(409).send({
          error: err.message,
          currentVersion: err.currentVersion,
        });
      }
      return reply
        .code(401)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{
    Params: { gameId: string };
    Body: { guestPlayerId: string; guestTicket?: string };
  }>("/v1/games/:gameId/saves/merge-guest", async (request, reply) => {
    if (!applyScopedGameCors(request, reply, allowedOrigins)) {
      return reply.code(403).send({ error: "Disallowed Origin" });
    }
    try {
      const session = gameData.verifyPlayerTicket(
        extractBearerToken(request.headers.authorization),
        request.params.gameId,
      );
      if (session.isGuest) {
        return reply.code(403).send({ error: "Target session must be a signed-in account." });
      }
      return await gameData.mergeGuestSaves({
        gameId: request.params.gameId,
        guestPlayerId: request.body.guestPlayerId,
        ...(request.body.guestTicket ? { guestTicket: request.body.guestTicket } : {}),
        targetPlayerId: session.playerId,
      });
    } catch (err) {
      return reply
        .code(401)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{
    Params: { gameId: string; board: string };
    Body: { score: number; playerName?: string; metadata?: Record<string, unknown> };
  }>("/v1/games/:gameId/leaderboards/:board/scores", async (request, reply) => {
    if (!applyScopedGameCors(request, reply, allowedOrigins)) {
      return reply.code(403).send({ error: "Disallowed Origin" });
    }
    try {
      const session = gameData.verifyPlayerTicket(
        extractBearerToken(request.headers.authorization),
        request.params.gameId,
      );
      return await gameData.submitLeaderboardScore({
        gameId: request.params.gameId,
        board: request.params.board,
        playerId: session.playerId,
        playerName: request.body?.playerName?.trim() || session.playerName,
        score: Number(request.body?.score ?? 0),
        metadata: request.body?.metadata,
      });
    } catch (err) {
      if (err instanceof RateLimitHttpError) {
        return reply.code(429).send({ error: err.message });
      }
      return reply
        .code(401)
        .send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get<{
    Params: { gameId: string; board: string };
    Querystring: { limit?: string };
  }>("/v1/games/:gameId/leaderboards/:board/scores", async (request, reply) => {
    if (!applyScopedGameCors(request, reply, allowedOrigins)) {
      return reply.code(403).send({ error: "Disallowed Origin" });
    }
    const limit = Number(request.query.limit ?? 20) || 20;
    return {
      entries: gameData.listLeaderboardScores(
        request.params.gameId,
        request.params.board,
        limit,
      ),
    };
  });
}
