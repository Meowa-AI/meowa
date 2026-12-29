// M1b 单元测试与集成测试：验证四大本地 BYOS CLI 发现（含多版本优选最新版）、OAuth 凭据保险箱持久化、直接文件写入 Godot 合回签章以及 stdio-http-relay 转发闭环
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import readline from "node:readline";
import { afterEach, describe, expect, it } from "vitest";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import { ModelCatalogService } from "../src/daemon/agent/model-service.js";
import {
  compareSemverStrings,
  resolveAntigravityFallbackCandidates,
} from "../src/daemon/agent-runtimes/discovery.js";
import { InMemoryCredentialVault } from "../src/shared/credential-vault.js";

let activeApp: MeowaDaemonApp | null = null;
const tempDirs: string[] = [];

afterEach(async () => {
  if (activeApp) {
    await activeApp.close();
    activeApp = null;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("BYOS CLI 探测与每回合隔离 MCP 会话桥 (M1b)", () => {
  it("语义化版本号比较确保如 Codex 0.171.0 优先于旧版 0.130.0", () => {
    expect(compareSemverStrings("0.171.0-alpha.13.2", "0.130.0-alpha.5")).toBeGreaterThan(0);
    expect(compareSemverStrings("2.1.333", "2.1.123")).toBeGreaterThan(0);
  });

  it("Antigravity CLI Windows 兜底候选列表包含官方默认安装目录 %LOCALAPPDATA%\\agy\\bin\\agy.exe", () => {
    const winCandidates = resolveAntigravityFallbackCandidates("win32", {
      LOCALAPPDATA: "C:\\Users\\Tester\\AppData\\Local",
    });
    expect(winCandidates).toEqual([
      {
        filePath: "C:\\Users\\Tester\\AppData\\Local\\agy\\bin\\agy.exe",
        source: "user-local",
      },
      {
        filePath: "C:\\Users\\Tester\\AppData\\Local\\Programs\\Antigravity\\bin\\agy.exe",
        source: "bundled-app",
      },
    ]);

    const macCandidates = resolveAntigravityFallbackCandidates("darwin", {});
    expect(macCandidates).toEqual([
      {
        filePath: "/Applications/Antigravity.app/Contents/Resources/app/bin/agy",
        source: "bundled-app",
      },
    ]);
  });

  it("真实探测本机四大 BYOS CLI 状态，并在启用后将 CLI 模型合入 /models 目录", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "meowa-m1b-"));
    tempDirs.push(dataDir);

    const token = "m1b-high-entropy-daemon-token-1234567890";
    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: token,
      development: false,
    });
    const baseUrl = await activeApp.listen({ host: "127.0.0.1", port: 0 });
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    const rtRes = await fetch(`${baseUrl}/agent-runtimes`, { headers });
    expect(rtRes.status).toBe(200);
    const rtJson = (await rtRes.json()) as {
      runtimes: Array<{ id: string; detected: boolean; version: string | null }>;
    };
    expect(rtJson.runtimes.map((r) => r.id)).toEqual([
      "claude-code-cli",
      "codex-cli",
      "antigravity-cli",
      "opencode-cli",
    ]);

    // 若本机已安装 Claude 或 Codex，启用它并确认其模型出现在 /models
    const detectedOne = rtJson.runtimes.find((r) => r.detected);
    if (detectedOne) {
      const patchRes = await fetch(`${baseUrl}/agent-runtimes/${detectedOne.id}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ enabled: true }),
      });
      expect(patchRes.status).toBe(200);

      const modelsRes = await fetch(`${baseUrl}/models`, { headers });
      const modelsJson = (await modelsRes.json()) as {
        models: Array<{ provider: string; runtimeId?: string }>;
      };
      expect(modelsJson.models.some((m) => m.runtimeId === detectedOne.id)).toBe(true);
    }
  });

  it("通过纯 Node stdio-http-relay 端到端桥接隔离的 /mcp/session/:id 执行 tools/list 与 tools/call", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "meowa-relay-"));
    tempDirs.push(dataDir);

    const token = "m1b-relay-daemon-token-abcdef0123456789";
    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: token,
      development: false,
    });
    const baseUrl = await activeApp.listen({ host: "127.0.0.1", port: 0 });
    const project = await activeApp.projects.createOrOpenProject({ name: "MCP Bridge Game" });

    // 签发隔离的 CLI 回合 MCP 租约
    const lease = activeApp.mcpHub.openCliSessionLease({
      project,
      mode: "default",
    });

    const endpoint = `${baseUrl}/mcp/session/${lease.sessionId}`;
    const relayScript = path.resolve("src/daemon/mcp/stdio-http-relay.ts");

    const child = spawn(process.execPath, ["--import", "tsx", relayScript, endpoint], {
      env: { ...process.env, MEOWA_MCP_SESSION_TOKEN: lease.token },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    const responses: Array<Record<string, unknown>> = [];
    const rl = readline.createInterface({ input: child.stdout });

    const donePromise = new Promise<void>((resolve) => {
      rl.on("line", (line) => {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        responses.push(parsed);
        if (responses.length === 3) {
          resolve();
        }
      });
    });

    child.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })}\n`,
    );
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })}\n`,
    );
    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "meowa_workspace_info", arguments: {} },
      })}\n`,
    );

    await donePromise;
    rl.close();
    child.kill();
    lease.close();

    expect((responses[0]?.result as { serverInfo?: { name?: string } })?.serverInfo?.name).toBe(
      "meowa",
    );
    const listedTools = (responses[1]?.result as { tools?: Array<{ name: string }> })?.tools ?? [];
    expect(listedTools.some((t) => t.name === "meowa_workspace_info")).toBe(true);

    const callContent =
      (responses[2]?.result as { content?: Array<{ text: string }> })?.content?.[0]?.text ?? "";
    expect(callContent).toContain("MCP Bridge Game");

    // 租约关闭后再次请求必须立即返回 401 拒绝
    const afterClosed = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${lease.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "ping" }),
    });
    expect(afterClosed.status).toBe(401);
  });

  it("内置模型服务商（如 openai-codex）OAuth 凭据通过保险箱加密持久化，重启后自动恢复且磁盘零 auth.json 明文", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "meowa-oauth-vault-"));
    tempDirs.push(dataDir);
    const piDir = path.join(dataDir, "pi-agent");
    const sharedVault = new InMemoryCredentialVault();

    // 模拟历史或 OAuth 登录产出的结构化 OAuth 凭据迁移与保险箱恢复闭环
    await mkdir(piDir, { recursive: true });
    await writeFile(
      path.join(piDir, "auth.json"),
      JSON.stringify({
        "openai-codex": {
          type: "oauth",
          access: "test-oauth-access-token",
          refresh: "test-oauth-refresh-token",
          expires: Date.now() + 3600_000,
        },
      }),
      "utf8",
    );

    const svc1 = new ModelCatalogService(dataDir, piDir, sharedVault);
    await svc1.initialize();
    // 迁移后磁盘明文 auth.json 必须被彻底擦除
    expect(existsSync(path.join(piDir, "auth.json"))).toBe(false);
    const avail1 = await svc1.listAvailableModels();
    expect(avail1.models.some((m) => m.provider === "openai-codex")).toBe(true);
    svc1.dispose();

    // 全新实例从同一加密保险箱启动，必须无损恢复 OAuth 登录状态与模型目录
    const svc2 = new ModelCatalogService(dataDir, piDir, sharedVault);
    const providers2 = await svc2.listProviders();
    const codexOauthProv = providers2.find((p) => p.id === "openai-codex");
    expect(codexOauthProv?.configured).toBe(true);
    expect(codexOauthProv?.authMethods.some((m) => m.type === "oauth")).toBe(true);
    svc2.dispose();
  });

  it("AI 对话候选回合直接创建 project.godot、main.tscn 与贴图时自动补齐 .import 并签章合回主工作区", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "meowa-direct-godot-"));
    tempDirs.push(dataDir);

    const token = "m1b-direct-godot-commit-token-1234567890";
    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: token,
      development: false,
    });

    const project = await activeApp.projects.createOrOpenProject({
      name: "Direct Agent Godot Game",
      engineKind: "godot",
    });
    const conv = await activeApp.conversations.createConversation(project.id);

    const turn = await activeApp.turnOrchestrator.beginCandidateTurn({
      project,
      conversationId: conv.id,
      driverKind: "codex-cli",
    });

    // 模拟 Codex CLI 或内置 write 工具直接在候选工作区新建完整 Godot 工程文件与 SVG 图标（未手动写 .import）
    await mkdir(path.join(turn.candidate.candidateRoot, "scripts"), { recursive: true });
    await writeFile(
      path.join(turn.candidate.candidateRoot, "project.godot"),
      '; Engine configuration file.\nconfig_version=5\n\n[application]\nconfig/name="DirectGame"\nrun/main_scene="res://main.tscn"\n',
      "utf8",
    );
    await writeFile(
      path.join(turn.candidate.candidateRoot, "main.tscn"),
      '[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://scripts/main.gd" id="1_main"]\n\n[node name="Main" type="Node2D"]\nscript = ExtResource("1_main")\n',
      "utf8",
    );
    await writeFile(
      path.join(turn.candidate.candidateRoot, "scripts", "main.gd"),
      "extends Node2D\nfunc _ready() -> void:\n\tpass\n",
      "utf8",
    );
    await writeFile(
      path.join(turn.candidate.candidateRoot, "icon.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#4f46e5"/></svg>\n',
      "utf8",
    );
    // 模拟 Godot 4.4+ / 4.6 --headless --import 在候选区写入桥接插件与单行 uid:// 伴生文件
    const bridgeCandDir = path.join(turn.candidate.candidateRoot, "addons", "meowa_bridge");
    await mkdir(bridgeCandDir, { recursive: true });
    await writeFile(path.join(bridgeCandDir, "plugin.gd.uid"), "uid://d2abc12345ef\n", "utf8");
    await writeFile(
      path.join(bridgeCandDir, "playtest_probe.gd.uid"),
      "uid://c9def67890ab\r\n",
      "utf8",
    );

    // 验证 findActiveTurnByCandidatePath 可准确识别当前活跃候选目录
    const matchedTurn = activeApp.turnOrchestrator.findActiveTurnByCandidatePath(
      project.id,
      turn.candidate.candidateRoot,
    );
    expect(matchedTurn?.runId).toBe(turn.runId);

    const committed = await activeApp.turnOrchestrator.freezeVerifyAndCommitTurn({
      project,
      runId: turn.runId,
      reconcileDirectAgentWrites: true,
    });
    expect(committed.status).toBe("committed");
    expect(existsSync(path.join(project.workspacePath, "project.godot"))).toBe(true);
    expect(existsSync(path.join(project.workspacePath, "main.tscn"))).toBe(true);
    expect(existsSync(path.join(project.workspacePath, "scripts", "main.gd"))).toBe(true);
    expect(existsSync(path.join(project.workspacePath, "icon.svg"))).toBe(true);
    expect(existsSync(path.join(project.workspacePath, "icon.svg.import"))).toBe(true);
  });
});
