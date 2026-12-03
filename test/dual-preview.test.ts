// M2 单元测试与端到端联调套件：Godot 4.6 .tscn 解析修改、双通道防冲突路由、WebGL (.pck + COOP/COEP) 预览代理与 MCP 工具集校验
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import { ensureBridgeEntriesInProjectGodot } from "../src/daemon/godot/godot-service.js";
import { resolveSceneMutationRoute } from "../src/daemon/godot/scene-conflict-router.js";
import {
  applyOfflineTscnOperations,
  parseTscnSceneTree,
} from "../src/daemon/godot/tscn-parser.js";

const tempDirs: string[] = [];
const activeDaemons: MeowaDaemonApp[] = [];

afterEach(async () => {
  for (const d of activeDaemons.splice(0, activeDaemons.length)) {
    await d.close();
  }
  for (const dir of tempDirs.splice(0, tempDirs.length)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("M2: Godot 4.6 .tscn AST 与双通道冲突路由", () => {
  it("准确解析并离线原子修改 .tscn 节点树，同时保留原有 sub_resource 段落", () => {
    const original = `[gd_scene load_steps=2 format=3]

[sub_resource type="RectangleShape2D" id="RectangleShape2D_1"]
size = Vector2(32, 32)

[node name="Main" type="Node2D"]

[node name="Player" type="CharacterBody2D" parent="."]
position = Vector2(100, 120)
`;

    const mutated = applyOfflineTscnOperations(original, [
      {
        op: "add_node",
        parent_path: "Player",
        node_name: "Hitbox",
        node_type: "CollisionShape2D",
        properties: {
          shape: 'SubResource("RectangleShape2D_1")',
          disabled: false,
        },
      },
      {
        op: "set_property",
        node_path: "Player",
        property: "position",
        value: "Vector2(240, 180)",
      },
      {
        op: "attach_script",
        node_path: "Player",
        script_path: "res://scripts/player.gd",
      },
    ]);

    expect(mutated).toContain('[sub_resource type="RectangleShape2D" id="RectangleShape2D_1"]');
    const parsed = parseTscnSceneTree(mutated);
    expect(parsed.extResources).toHaveLength(1);
    expect(parsed.extResources[0]?.path).toBe("res://scripts/player.gd");
    const playerNode = parsed.nodes.find((n) => n.path === "Player");
    expect(playerNode?.properties.position).toBe("Vector2(240, 180)");
    expect(playerNode?.scriptExtId).toBeTruthy();
    const hitboxNode = parsed.nodes.find((n) => n.path === "Player/Hitbox");
    expect(hitboxNode?.type).toBe("CollisionShape2D");
  });

  it("双通道路由器与 project.godot 幂等桥接注入符合契约", () => {
    expect(
      resolveSceneMutationRoute("res://main.tscn", {
        connected: true,
        openScenePaths: ["res://main.tscn"],
      }),
    ).toBe("plugin-memory-undoredo");

    expect(
      resolveSceneMutationRoute("res://level2.tscn", {
        connected: true,
        openScenePaths: ["res://main.tscn"],
      }),
    ).toBe("disk-tscn-direct");

    const rawCfg = `; Engine configuration file.\nconfig_version=5\n\n[application]\nconfig/name="Demo"\n`;
    const once = ensureBridgeEntriesInProjectGodot(rawCfg);
    const twice = ensureBridgeEntriesInProjectGodot(once);
    expect(once).toContain("res://addons/meowa_bridge/plugin.cfg");
    expect(once).toContain("MeowaRuntimeBridge=");
    expect(twice).toBe(once);
  });
});

describe("M2: Web / Godot WebGL 预览代理、.pck/COOP-COEP 与 MCP 工具统一暴露", () => {
  it("支持 .pck/.wasm HTTP 206 范围请求、按需开启 COOP/COEP 隔离头、注入诊断桥并向 MCP 暴露全套双引擎工具", async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "meowa-m2-data-"));
    const wsDir = await mkdtemp(path.join(os.tmpdir(), "meowa-m2-ws-"));
    tempDirs.push(dataDir, wsDir);

    await writeFile(
      path.join(wsDir, "index.html"),
      `<!doctype html><html><head><title>Survivor WebGL</title></head><body><canvas id="game"></canvas><h1>Ready</h1></body></html>`,
      "utf8",
    );
    await writeFile(path.join(wsDir, "game.pck"), Buffer.from("GDPC_MOCK_PACK_BINARY_DATA"));
    await writeFile(path.join(wsDir, "engine.wasm"), Buffer.from([0x00, 0x61, 0x73, 0x6d]));

    const token = "meowa-m2-test-production-token-1234567890";
    const daemon = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: token,
    });
    activeDaemons.push(daemon);
    const daemonBaseUrl = await daemon.listen({ host: "127.0.0.1", port: 0 });
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    // 1. 创建工程并初始化 Godot 起步工程
    const createRes = await fetch(`${daemonBaseUrl}/projects`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        name: "DualEngineDemo",
        workspacePath: wsDir,
        engineKind: "hybrid",
      }),
    });
    expect(createRes.status).toBe(200);
    const { project } = (await createRes.json()) as { project: { id: string } };

    const initGodotRes = await fetch(`${daemonBaseUrl}/projects/${project.id}/godot/init`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({}),
    });
    expect(initGodotRes.status).toBe(200);

    // 2. 启动默认单线程模式 Web 预览（不强制注入 COOP/COEP，确保外链媒体自由加载）
    const startDefaultRes = await fetch(
      `${daemonBaseUrl}/projects/${project.id}/web-preview/start`,
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ coopCoep: false }),
      },
    );
    expect(startDefaultRes.status).toBe(200);
    const defaultStatus = (await startDefaultRes.json()) as {
      proxyUrl: string;
      coopCoep: boolean;
    };
    expect(defaultStatus.coopCoep).toBe(false);

    const htmlDefault = await fetch(defaultStatus.proxyUrl);
    expect(htmlDefault.headers.get("cross-origin-opener-policy")).toBeNull();
    const htmlBody = await htmlDefault.text();
    expect(htmlBody).toContain("/__meowa_preview_bridge__.js");

    // 校验 .pck MIME 与 HTTP 206 字节范围请求
    const pckRangeRes = await fetch(`${defaultStatus.proxyUrl}/game.pck`, {
      headers: { Range: "bytes=0-3" },
    });
    expect(pckRangeRes.status).toBe(206);
    expect(pckRangeRes.headers.get("content-type")).toBe("application/octet-stream");
    expect(await pckRangeRes.text()).toBe("GDPC");

    // 校验 .meowa 隐藏目录被 403 阻断
    const forbiddenRes = await fetch(`${defaultStatus.proxyUrl}/.meowa/local/godot-bridge.json`);
    expect(forbiddenRes.status).toBe(403);

    // 3. 切换开启 COOP/COEP 多线程跨源隔离模式
    const startIsolatedRes = await fetch(
      `${daemonBaseUrl}/projects/${project.id}/web-preview/start`,
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ coopCoep: true }),
      },
    );
    const isolatedStatus = (await startIsolatedRes.json()) as { proxyUrl: string };
    const htmlIsolated = await fetch(isolatedStatus.proxyUrl);
    expect(htmlIsolated.headers.get("cross-origin-opener-policy")).toBe("same-origin");
    expect(htmlIsolated.headers.get("cross-origin-embedder-policy")).toBe("credentialless");

    // 4. 执行 game_use 自动化试玩接口
    const playtestRes = await fetch(
      `${daemonBaseUrl}/projects/${project.id}/web-preview/playtest`,
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          steps: [{ kind: "wait", durationMs: 20 }],
        }),
      },
    );
    expect(playtestRes.status).toBe(200);
    const playtestBody = (await playtestRes.json()) as {
      ok: boolean;
      title: string;
      domSummary: { canvasCount: number };
    };
    expect(playtestBody.ok).toBe(true);
    expect(playtestBody.title).toBe("Survivor WebGL");
    expect(playtestBody.domSummary.canvasCount).toBe(1);

    // 5. 校验 MeowaMcpHub 同时暴露全部 Godot 4.6 与 Web/game_use 工具，且在 Plan 模式下严格过滤写工具
    const fullProject = daemon.projects.require(project.id);
    const defaultTools = await daemon.mcpHub.collectProjectTools(fullProject, "default");
    const defaultToolNames = defaultTools.map((t) => t.name);
    expect(defaultToolNames).toContain("godot_run_preview");
    expect(defaultToolNames).toContain("godot_mutate_scene");
    expect(defaultToolNames).toContain("godot_assert_playtest");
    expect(defaultToolNames).toContain("web_preview_start");
    expect(defaultToolNames).toContain("game_use");

    const planTools = await daemon.mcpHub.collectProjectTools(fullProject, "plan");
    const planToolNames = planTools.map((t) => t.name);
    expect(planToolNames).toContain("godot_inspect_scene");
    expect(planToolNames).toContain("godot_get_diagnostics");
    expect(planToolNames).toContain("web_preview_diagnostics");
    expect(planToolNames).not.toContain("godot_mutate_scene");
    expect(planToolNames).not.toContain("game_use");
  });
});
