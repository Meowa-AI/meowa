// M5 集成测试：官方热门游戏类型起步模板、SKILL.md 自动注入、双源 SHA-256 校验与 UI/Map 工坊烘焙
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { isProjectTrustedToRun } from "../src/shared/contracts.js";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import { fetchAndVerifyRemoteMirrorBytes } from "../src/daemon/workspace/templates.js";

const TEST_TOKEN = "m5-templates-skills-secret-token-11223344";

describe("M5 Starter Templates, SKILL.md Injection, Dual-Mirror SHA-256 & UI Export", () => {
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

  it("instantiates Godot & Web genre templates with SKILL.md packs, derived CSVs, Canonical boards, and live Web preview", async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-m5-daemon-"));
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

    // 1. 查询 4 套官方精选游戏模板
    const listRes = await (await fetch(`${daemonUrl}/templates`, { headers })).json();
    expect(listRes.templates.length).toBe(4);

    // 2. 一键创建 Godot 像素割草幸存者工程
    const survivorRes = await (
      await fetch(`${daemonUrl}/templates/godot-2d-survivor/create`, {
        method: "POST",
        headers,
        body: JSON.stringify({ projectName: "My Pixel Survivor" }),
      })
    ).json();
    expect(survivorRes.project.engineKind).toBe("godot");
    expect(isProjectTrustedToRun(survivorRes.project)).toBe(true);
    expect(survivorRes.installedSkills).toEqual([
      "godot-game",
      "meowa-v2-assets",
      "game-sdk",
    ]);

    const survivorWs = survivorRes.project.workspacePath as string;
    expect(existsSync(path.join(survivorWs, "project.godot"))).toBe(true);
    expect(existsSync(path.join(survivorWs, "scripts/arena_controller.gd"))).toBe(true);
    expect(existsSync(path.join(survivorWs, "data/enemies.csv"))).toBe(true);
    expect(existsSync(path.join(survivorWs, ".meowa/skills/godot-game/SKILL.md"))).toBe(true);
    expect(existsSync(path.join(survivorWs, "AGENTS.md"))).toBe(true);

    // 触发画布上的 UI 节点无头烘焙为原版 Godot Control .tscn
    const uiCompile = await (
      await fetch(
        `${daemonUrl}/projects/${survivorRes.project.id}/canvas/sources/node_hud_layout/compile`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            manifest: {
              format: "ui-split",
              schemaVersion: 1,
              layout: {
                format: "meowa-ui-layout",
                schemaVersion: 1,
                canvasWidth: 640,
                canvasHeight: 360,
                widgets: [
                  {
                    id: "hp",
                    name: "PlayerHpBar",
                    kind: "progress-bar",
                    x: 16,
                    y: 16,
                    width: 180,
                    height: 20,
                    value: 100,
                    maxValue: 100,
                  },
                ],
              },
            },
          }),
        },
      )
    ).json();
    expect(uiCompile.compiledFiles[0]).toContain("node_hud_layout.tscn");
    const tscnContent = await readFile(
      path.join(survivorWs, "meowa/ui/node_hud_layout/node_hud_layout.tscn"),
      "utf8",
    );
    expect(tscnContent).toContain('[node name="PlayerHpBar" type="ProgressBar"');

    // 3. 一键创建 Web 卡牌构筑肉鸽并立即启动 WebPreviewManager 验证可玩入口
    const deckRes = await (
      await fetch(`${daemonUrl}/templates/web-roguelike-deckbuilder/create`, {
        method: "POST",
        headers,
        body: JSON.stringify({ projectName: "Card Spire" }),
      })
    ).json();
    const previewRes = await (
      await fetch(`${daemonUrl}/projects/${deckRes.project.id}/web-preview/start`, {
        method: "POST",
        headers,
        body: JSON.stringify({}),
      })
    ).json();
    expect(previewRes.state).toBe("running");
    const html = await (await fetch(previewRes.proxyUrl)).text();
    expect(html).toContain("Dungeon Card Deckbuilder");
    expect(html).toContain("__meowa_preview_bridge__.js");
  });

  it("verifies dual-origin OSS -> GCS fallback and rejects tampered SHA-256 remote template archives", async () => {
    const mirrorServer = Fastify();
    openApps.push(mirrorServer);

    const validPayload = JSON.stringify({
      files: { "index.html": "<h1>Verified Remote Pack</h1>" },
    });
    const validSha = createHash("sha256").update(validPayload).digest("hex");

    mirrorServer.get("/oss-broken.json", async (_req, reply) => {
      return reply.code(503).send("OSS Maintenance");
    });
    mirrorServer.get("/gcs-ok.json", async () => validPayload);
    const mirrorBase = await mirrorServer.listen({ host: "127.0.0.1", port: 0 });

    // OSS 故障时自动回退至 GCS 并通过 SHA-256 校验
    const bytes = await fetchAndVerifyRemoteMirrorBytes({
      ossUrl: `${mirrorBase}/oss-broken.json`,
      gcsUrl: `${mirrorBase}/gcs-ok.json`,
      sha256: validSha,
    });
    expect(Buffer.from(bytes).toString("utf8")).toContain("Verified Remote Pack");

    // 篡改预期哈希必须立即拒绝
    await expect(
      fetchAndVerifyRemoteMirrorBytes({
        ossUrl: `${mirrorBase}/gcs-ok.json`,
        gcsUrl: `${mirrorBase}/gcs-ok.json`,
        sha256: "0".repeat(64),
      }),
    ).rejects.toThrow(/SHA-256 mismatch/iu);
  });
});
