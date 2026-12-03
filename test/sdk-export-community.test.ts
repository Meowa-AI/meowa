// M6 全链路集成测试：@meowa/game-sdk 乐观锁云存档、游客合并、限流排行榜、Service Worker 打包阻断、独立沙箱域名强制隔离与 Remix 信任门禁
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createMeowaGameSdk,
  GameSaveVersionConflictError,
} from "@meowa/game-sdk";
import { isProjectTrustedToRun } from "../src/shared/contracts.js";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import { auditPublishEntries } from "../src/daemon/publish/exporter.js";
import { buildZipArchiveBytes, extractZipArchiveBytes } from "../src/daemon/publish/zip-writer.js";

const TEST_TOKEN = "m6-sdk-export-community-secret-token-55667788";

describe("M6 @meowa/game-sdk, Export Packager, Sandbox Isolation & Community Remix", () => {
  const tempDirs: string[] = [];
  const openApps: Array<{ close: () => Promise<unknown> }> = [];

  afterEach(async () => {
    while (openApps.length > 0) {
      const a = openApps.pop();
      if (a) await a.close();
    }
    while (tempDirs.length > 0) {
      const d = tempDirs.pop();
      if (d) await rm(d, { recursive: true, force: true });
    }
  });

  it("enforces publish manifest security (blocks Service Workers, allows .wasm/.pck) and lossless ZIP roundtrip", () => {
    // 1. 合法 Godot WebGL (.wasm + .pck) 文件通过审计并无损打包解压
    const validEntries = [
      { relativePath: "index.html", content: Buffer.from("<h1>Game</h1>", "utf8") },
      { relativePath: "engine.wasm", content: new Uint8Array([0x00, 0x61, 0x73, 0x6d]) },
      { relativePath: "game.pck", content: new Uint8Array([0x47, 0x44, 0x50, 0x43]) },
    ];
    expect(() => auditPublishEntries(validEntries)).not.toThrow();

    const zip = buildZipArchiveBytes(validEntries);
    const extracted = extractZipArchiveBytes(zip);
    expect(extracted.map((e) => e.relativePath)).toEqual([
      "index.html",
      "engine.wasm",
      "game.pck",
    ]);
    expect(Array.from(extracted[1]!.content)).toEqual([0x00, 0x61, 0x73, 0x6d]);

    // 2. 携带 Service Worker 脚本或注册调用必须立即阻断
    expect(() =>
      auditPublishEntries([
        {
          relativePath: "sw.js",
          content: Buffer.from("self.addEventListener('fetch', ()=>{});", "utf8"),
        },
      ]),
    ).toThrow(/Service Worker/iu);

    expect(() =>
      auditPublishEntries([
        {
          relativePath: "main.js",
          content: Buffer.from("navigator.serviceWorker.register('/evil.js');", "utf8"),
        },
      ]),
    ).toThrow(/serviceWorker/iu);
  });

  it("runs @meowa/game-sdk ifVersion saves, guest merge, rate-limited leaderboards, isolated sandbox publishing & untrusted Remix guard", async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-m6-daemon-"));
    tempDirs.push(dataDir);

    const daemon: MeowaDaemonApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: TEST_TOKEN,
      development: true,
    });
    openApps.push(daemon);
    const daemonUrl = await daemon.listen({ host: "127.0.0.1", port: 0 });
    const headers = {
      Authorization: `Bearer ${TEST_TOKEN}`,
      "Content-Type": "application/json",
    };

    // 1. 基于 Web 卡牌模板创建工程并测试 game_sdk_setup 工具已注册进 MCP Hub
    const created = await (
      await fetch(`${daemonUrl}/templates/web-roguelike-deckbuilder/create`, {
        method: "POST",
        headers,
        body: JSON.stringify({ projectName: "Spire Publish Test" }),
      })
    ).json();
    const projectId = created.project.id as string;

    const lease = daemon.mcpHub.openCliSessionLease({
      project: created.project,
      mode: "default",
    });
    const toolsRpc = await daemon.mcpHub.handleCliRpcRequest(lease.sessionId, lease.token, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
    });
    const toolNames = (
      (toolsRpc.payload as { result: { tools: Array<{ name: string }> } }).result.tools
    ).map((t) => t.name);
    expect(toolNames).toContain("game_sdk_setup");
    expect(toolNames).toContain("game_export_package");

    await daemon.mcpHub.handleCliRpcRequest(lease.sessionId, lease.token, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "game_sdk_setup", arguments: { target: "godot" } },
    });
    expect(
      existsSync(path.join(created.project.workspacePath, "addons/meowa_sdk/MeowaSDK.gd")),
    ).toBe(true);
    lease.close();

    // 2. 严禁将游戏发布至受保护主站同域（如 https://evil.meowa.ai/），必须 400 阻断
    const blockedSameSite = await fetch(`${daemonUrl}/projects/${projectId}/publish`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: "Same-Site Attempt",
        _testOverrideSandboxUrl: "https://sub.meowa.ai/",
      }),
    });
    expect(blockedSameSite.status).toBe(400);

    // 3. 正常发布至独立无凭证沙箱域 https://<buildHash32>.meowaplay.com/
    const pubRes = await (
      await fetch(`${daemonUrl}/projects/${projectId}/publish`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          title: "Spire Championship",
          summary: "Published Web Card Battler",
          remixAllowed: true,
        }),
      })
    ).json();
    expect(pubRes.listing.sandboxPlayUrl).toMatch(
      /^https:\/\/[a-f0-9]{32}\.meowaplay\.com\/$/u,
    );
    expect(existsSync(pubRes.exportResult.archivePath)).toBe(true);

    const gameId = pubRes.listing.id as string;

    // 4. 使用 @meowa/game-sdk 客户端测试游客票据、ifVersion 乐观锁冲突、账号合并与排行榜
    const guestSdk = createMeowaGameSdk({
      gameId,
      apiBaseUrl: daemonUrl,
    });
    const guestTicket = await guestSdk.acquirePlayerTicket();
    expect(guestTicket.isGuest).toBe(true);

    const saveV1 = await guestSdk.storage.putSave("run_slot_1", { floor: 3, gold: 95 });
    expect(saveV1.version).toBe(1);

    const saveV2 = await guestSdk.storage.putSave(
      "run_slot_1",
      { floor: 4, gold: 140 },
      { ifVersion: 1 },
    );
    expect(saveV2.version).toBe(2);

    // 携带过期 ifVersion: 1 必须抛出 GameSaveVersionConflictError (HTTP 409)
    await expect(
      guestSdk.storage.putSave("run_slot_1", { floor: 99 }, { ifVersion: 1 }),
    ).rejects.toBeInstanceOf(GameSaveVersionConflictError);

    // 模拟玩家登录后通过宿主签发正式票据，并将刚才的游客存档无损合并至正式账号
    const accountTicket = daemon.gameData.issuePlayerTicket({
      gameId,
      playerId: "user_888",
      playerName: "CaptainCat",
      isGuest: false,
    });
    const accountSdk = createMeowaGameSdk({
      gameId,
      apiBaseUrl: daemonUrl,
      initialTicket: accountTicket.ticket,
    });
    const mergeRes = await accountSdk.storage.mergeGuestSavesToAccount(guestTicket.playerId);
    expect(mergeRes.mergedCount).toBe(1);
    const mergedSlot = await accountSdk.storage.getSave<{ floor: number; gold: number }>(
      "run_slot_1",
    );
    expect(mergedSlot?.data.gold).toBe(140);

    // 上报排行榜分数并查询排名
    await guestSdk.leaderboard.submitScore("highscores", 420, { playerName: "GuestHero" });
    await accountSdk.leaderboard.submitScore("highscores", 950, { playerName: "CaptainCat" });
    const topScores = await accountSdk.leaderboard.listTopScores("highscores", 5);
    expect(topScores[0]?.playerName).toBe("CaptainCat");
    expect(topScores[0]?.score).toBe(950);
    expect(topScores[0]?.rank).toBe(1);
    expect(topScores[1]?.score).toBe(420);

    // 5. 从社区广场一键 Remix 二创导入工程：验证 origin="imported" 默认处于未受信任门禁态，直至显式调用 /trust
    const remixRes = await (
      await fetch(`${daemonUrl}/community/games/${gameId}/remix`, {
        method: "POST",
        headers,
        body: JSON.stringify({}),
      })
    ).json();
    expect(remixRes.project.origin).toBe("imported");
    expect(isProjectTrustedToRun(remixRes.project)).toBe(false);
    expect(existsSync(path.join(remixRes.project.workspacePath, "index.html"))).toBe(true);

    const trustedRes = await (
      await fetch(`${daemonUrl}/projects/${remixRes.project.id}/trust`, {
        method: "POST",
        headers,
        body: JSON.stringify({}),
      })
    ).json();
    expect(isProjectTrustedToRun(trustedRes.project)).toBe(true);
  });
});
