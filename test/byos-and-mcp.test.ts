// M1b 单元测试与集成测试：验证四大本地 BYOS CLI 发现（含多版本优选最新版）、每回合隔离 MCP 会话桥以及 stdio-http-relay 转发闭环
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import readline from "node:readline";
import { afterEach, describe, expect, it } from "vitest";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import { compareSemverStrings } from "../src/daemon/agent-runtimes/discovery.js";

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
});
