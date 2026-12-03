// M6 社区游戏广场视图（受限 sandbox iframe 试玩 + postMessage 短期玩家票据下发 + 实时排行榜 + Remix 安全导入）
import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, GitFork, Play, ShieldCheck, Trophy } from "lucide-react";
import type { LeaderboardEntry } from "@meowa/game-sdk";
import type { ConversationDetail, ProjectState } from "../../shared/contracts.js";
import type { CommunityGameListing } from "../../shared/publish-contract.js";
import { getRuntimeConnection, studioApi } from "../api.js";
import { useStudioPreferences } from "../i18n.js";

export interface CommunityShowcaseViewProps {
  readonly onRemixedProject: (
    project: ProjectState,
    initialConversation: ConversationDetail,
  ) => void;
}

export function CommunityShowcaseView(props: CommunityShowcaseViewProps): React.ReactElement {
  const { dict } = useStudioPreferences();
  const [games, setGames] = useState<readonly CommunityGameListing[]>([]);
  const [playingGame, setPlayingGame] = useState<CommunityGameListing | null>(null);
  const [scores, setScores] = useState<readonly LeaderboardEntry[]>([]);
  const [remixingId, setRemixingId] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    void studioApi.listCommunityGames().then((res) => setGames(res.games));
  }, []);

  useEffect(() => {
    if (!playingGame) return;
    void studioApi
      .listGameLeaderboard(playingGame.id, "highscores", 10)
      .then((res) => setScores(res.entries))
      .catch(() => setScores([]));
  }, [playingGame]);

  // 监听受控沙箱 iframe 发来的 meowa:game:request-ticket 请求，校验来源后签发单游戏短期玩家票据
  useEffect(() => {
    if (!playingGame) return;
    const expectedSandboxOrigin = new URL(playingGame.sandboxPlayUrl).origin;

    const onMessage = (evt: MessageEvent) => {
      if (evt.source !== iframeRef.current?.contentWindow) return;
      if (
        evt.origin !== expectedSandboxOrigin &&
        evt.origin !== window.location.origin &&
        evt.origin !== "null"
      ) {
        return;
      }
      const data = evt.data as Record<string, unknown> | null;
      if (!data || data.type !== "meowa:game:request-ticket") return;

      void studioApi.issueGamePlayerTicket(playingGame.id).then((ticket) => {
        const { baseUrl } = getRuntimeConnection();
        const apiBaseUrl = baseUrl.startsWith("http")
          ? baseUrl
          : `${window.location.origin}${baseUrl}`;
        iframeRef.current?.contentWindow?.postMessage(
          {
            type: "meowa:game:player-ticket",
            ...ticket,
            apiBaseUrl,
          },
          evt.origin === "null" ? "*" : evt.origin,
        );
      });
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [playingGame]);

  const handleRemix = async (gameId: string) => {
    setRemixingId(gameId);
    try {
      const res = await studioApi.remixCommunityGame(gameId);
      props.onRemixedProject(res.project, res.initialConversation);
    } finally {
      setRemixingId(null);
    }
  };

  if (playingGame) {
    return (
      <div className="mx-auto flex h-full max-w-6xl flex-col gap-4">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setPlayingGame(null)}
            className="inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-medium"
            style={{ borderColor: "var(--ui-border-strong)" }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{dict.communityPage.closePlayerBtn}</span>
          </button>

          <div className="flex items-center gap-2 text-xs">
            <span className="font-semibold">{playingGame.title}</span>
            <span
              className="inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[11px]"
              style={{
                backgroundColor: "var(--ui-bg-elevated)",
                color: "var(--ui-success)",
              }}
            >
              <ShieldCheck className="h-3 w-3" />
              <span>{playingGame.sandboxPlayUrl}</span>
            </span>
          </div>

          {playingGame.remixAllowed ? (
            <button
              type="button"
              onClick={() => void handleRemix(playingGame.id)}
              className="inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-semibold"
              style={{
                backgroundColor: "var(--ui-accent)",
                color: "var(--ui-accent-fg)",
              }}
            >
              <GitFork className="h-3.5 w-3.5" />
              <span>{dict.communityPage.remixBtn}</span>
            </button>
          ) : null}
        </div>

        <div className="flex flex-1 gap-4 overflow-hidden">
          {/* 严格沙箱隔离试玩舞台 */}
          <div
            className="flex-1 overflow-hidden rounded-xl border"
            style={{ borderColor: "var(--ui-border-strong)", backgroundColor: "#0a0d16" }}
          >
            <iframe
              ref={iframeRef}
              title={playingGame.title}
              sandbox="allow-scripts allow-pointer-lock"
              srcDoc={playingGame.localPlayableHtml}
              src={playingGame.localPlayableHtml ? undefined : playingGame.sandboxPlayUrl}
              className="h-full w-full border-0"
            />
          </div>

          {/* 右侧实时街机排行榜侧栏 */}
          <aside
            className="flex w-64 shrink-0 flex-col rounded-xl border p-4 text-xs"
            style={{
              backgroundColor: "var(--ui-bg-surface)",
              borderColor: "var(--ui-border)",
            }}
          >
            <div className="mb-3 flex items-center gap-1.5 font-semibold">
              <Trophy className="h-4 w-4" style={{ color: "var(--ui-warning)" }} />
              <span>{dict.communityPage.leaderboardTitle}</span>
            </div>

            {scores.length === 0 ? (
              <div className="py-8 text-center opacity-65">
                {dict.communityPage.leaderboardEmpty}
              </div>
            ) : (
              <div className="space-y-2 overflow-y-auto">
                {scores.map((entry) => (
                  <div
                    key={entry.playerId}
                    className="flex items-center justify-between rounded border px-2.5 py-1.5"
                    style={{ borderColor: "var(--ui-border)" }}
                  >
                    <span className="truncate font-medium">
                      #{entry.rank} {entry.playerName}
                    </span>
                    <span className="font-mono font-bold" style={{ color: "var(--ui-accent)" }}>
                      {entry.score}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </aside>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="space-y-1.5">
        <h1 className="text-2xl font-bold">{dict.communityPage.title}</h1>
        <p className="text-sm" style={{ color: "var(--ui-text-secondary)" }}>
          {dict.communityPage.subtitle}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {games.map((game) => (
          <div
            key={game.id}
            className="flex flex-col justify-between rounded-xl border p-5"
            style={{
              backgroundColor: "var(--ui-bg-surface)",
              borderColor: "var(--ui-border)",
            }}
          >
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span
                  className="inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium"
                  style={{
                    backgroundColor: "var(--ui-bg-elevated)",
                    color: "var(--ui-success)",
                  }}
                >
                  <ShieldCheck className="h-3 w-3" />
                  <span>{dict.communityPage.sandboxBadge}</span>
                </span>
                <span className="font-mono opacity-65">by {game.authorName}</span>
              </div>

              <h3 className="text-base font-bold">{game.title}</h3>
              <p
                className="text-xs leading-relaxed"
                style={{ color: "var(--ui-text-secondary)" }}
              >
                {game.summary}
              </p>
              <div className="truncate font-mono text-[10px] opacity-60">
                {game.sandboxPlayUrl}
              </div>
            </div>

            <div
              className="mt-4 flex items-center justify-end gap-2 border-t pt-3.5 text-xs"
              style={{ borderColor: "var(--ui-border)" }}
            >
              {game.remixAllowed ? (
                <button
                  type="button"
                  disabled={remixingId !== null}
                  onClick={() => void handleRemix(game.id)}
                  className="inline-flex items-center gap-1.5 rounded border px-3 py-1.5 font-medium"
                  style={{ borderColor: "var(--ui-border-strong)" }}
                >
                  <GitFork className="h-3.5 w-3.5" />
                  <span>
                    {remixingId === game.id
                      ? dict.communityPage.remixingBtn
                      : dict.communityPage.remixBtn}
                  </span>
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => setPlayingGame(game)}
                className="inline-flex items-center gap-1.5 rounded px-3.5 py-1.5 font-semibold"
                style={{
                  backgroundColor: "var(--ui-accent)",
                  color: "var(--ui-accent-fg)",
                }}
              >
                <Play className="h-3.5 w-3.5" />
                <span>{dict.communityPage.playBtn}</span>
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
