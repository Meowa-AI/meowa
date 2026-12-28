// 交互式对话直连工作区、轻量预算快照、.gitignore 统一尊重、瞬时取消、残留 streaming 自愈与 Codex 协议修复回归测试

import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runNativeCliTurn } from "../src/daemon/agent-runtimes/drivers.js";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import { WorkspaceCheckpointStore } from "../src/daemon/workspace/checkpoints.js";
import { WorkspaceWriteCoordinator } from "../src/daemon/workspace/write-coordinator.js";

let activeApp: MeowaDaemonApp | null = null;
const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  if (activeApp) {
    await activeApp.close();
    activeApp = null;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

/** 构造一个本地 mock codex app-server 脚本：记录收到的 RPC 参数并回传标准增量流与完成事件 */
async function createMockCodexAppServerScript(dir: string): Promise<{
  readonly scriptPath: string;
  readonly logPath: string;
}> {
  const scriptPath = path.join(dir, "mock-codex.mjs");
  const logPath = path.join(dir, "mock-codex-log.json");
  const script = `
import readline from "node:readline";
import { writeFileSync } from "node:fs";

const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log("codex-cli 0.180.0");
  process.exit(0);
}
if (args[0] === "login" && args[1] === "status") {
  console.log("Logged in using ChatGPT");
  process.exit(0);
}

const recorded = { cwd: process.cwd(), rpcs: [] };
const flush = () => writeFileSync(${JSON.stringify(logPath)}, JSON.stringify(recorded, null, 2), "utf8");
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return;
  const msg = JSON.parse(trimmed);
  recorded.rpcs.push(msg);
  flush();

  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { userAgent: "mock-codex" } });
  } else if (msg.method === "model/list") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { data: [{ id: "gpt-6.3-astra", displayName: "GPT-6.3-Astra" }] },
    });
  } else if (msg.method === "account/read") {
    send({ jsonrpc: "2.0", id: msg.id, result: { account: { type: "chatgpt", planType: "pro" } } });
  } else if (msg.method === "config/read") {
    send({ jsonrpc: "2.0", id: msg.id, result: { config: {} } });
  } else if (msg.method === "thread/start") {
    send({ jsonrpc: "2.0", id: msg.id, result: { thread: { id: "thr_mock_001" } } });
  } else if (msg.method === "turn/start") {
    send({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: "turn_mock_001" } } });
    send({
      jsonrpc: "2.0",
      method: "item/agentMessage/delta",
      params: { threadId: "thr_mock_001", turnId: "turn_mock_001", itemId: "item_1", delta: "ok from mock codex" },
    });
    send({
      jsonrpc: "2.0",
      method: "turn/completed",
      params: { threadId: "thr_mock_001", turn: { id: "turn_mock_001", status: "completed" } },
    });
  }
});
`;
  await writeFile(scriptPath, script, "utf8");
  return { scriptPath, logPath };
}

describe("交互式直连工作区、轻量预算快照、瞬时取消与 Codex 协议健壮性", () => {
  it("轻量预算快照：超阈值大型仓库毫秒级短路返回 null 且零落盘，AbortSignal 可实时中断", async () => {
    const ws = await makeTempDir("meowa-budget-ws-");
    const storage = await makeTempDir("meowa-budget-store-");
    const store = new WorkspaceCheckpointStore(new WorkspaceWriteCoordinator());

    await writeFile(path.join(ws, "a.ts"), "export const a = 1;\n", "utf8");
    await writeFile(path.join(ws, "b.ts"), "export const b = 2;\n", "utf8");
    await writeFile(path.join(ws, "c.ts"), "export const c = 3;\n", "utf8");

    // 1. 超过文件数预算时立即返回 null 且不写任何 checkpoints 目录
    const overFiles = await store.createTurnSnapshotIfWithinBudget(storage, ws, {
      maxFiles: 2,
      maxTotalBytes: 10 * 1024 * 1024,
    });
    expect(overFiles).toBeNull();
    expect(existsSync(path.join(storage, "checkpoints"))).toBe(false);

    // 2. 超过字节预算时立即返回 null 且零落盘
    const overBytes = await store.createTurnSnapshotIfWithinBudget(storage, ws, {
      maxFiles: 100,
      maxTotalBytes: 10,
    });
    expect(overBytes).toBeNull();
    expect(existsSync(path.join(storage, "checkpoints"))).toBe(false);

    // 3. 预算内正常生成快照，且第二次调用命中增量缓存仍返回完整清单
    const snap1 = await store.createTurnSnapshotIfWithinBudget(storage, ws, {
      maxFiles: 100,
      maxTotalBytes: 1024 * 1024,
    });
    expect(typeof snap1).toBe("string");
    const snap2 = await store.createTurnSnapshotIfWithinBudget(storage, ws, {
      maxFiles: 100,
      maxTotalBytes: 1024 * 1024,
    });
    expect(typeof snap2).toBe("string");
    const diff = await store.diffSnapshots(storage, snap1!, snap2!);
    expect(diff).toHaveLength(0);

    // 4. 已中止信号直接拒绝，不执行任何目录遍历或写盘
    const ac = new AbortController();
    ac.abort(new Error("user clicked stop"));
    await expect(
      store.createTurnSnapshotIfWithinBudget(storage, ws, { signal: ac.signal }),
    ).rejects.toThrow(/user clicked stop/u);
  });

  it("Harness 基线扫描与候选区物化统一尊重根 .gitignore（跳过大体积忽略目录，保留 .meowa/canvas）", async () => {
    const dataDir = await makeTempDir("meowa-ign-data-");
    const wsDir = await makeTempDir("meowa-ign-ws-");

    await writeFile(path.join(wsDir, ".gitignore"), "scratch/\n.meowa/\n", "utf8");
    await mkdir(path.join(wsDir, "scratch", "huge"), { recursive: true });
    await mkdir(path.join(wsDir, ".meowa", "canvas"), { recursive: true });
    await mkdir(path.join(wsDir, "src"), { recursive: true });
    await writeFile(path.join(wsDir, "scratch", "huge", "dump.bin"), "ignored-huge-data", "utf8");
    await writeFile(path.join(wsDir, ".meowa", "canvas", "main.json"), '{"elements":[]}', "utf8");
    await writeFile(path.join(wsDir, "src", "game.ts"), "export const ok = true;\n", "utf8");

    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: "gitignore-harness-high-entropy-token-12345678",
    });
    const opened = await activeApp.projects.createOrOpenProject({
      name: "GitignoreHarnessGame",
      workspacePath: wsDir,
      engineKind: "web",
    });
    const project = await activeApp.projects.grantWorkspaceTrust(opened.id);
    const conv = await activeApp.conversations.createConversation(project.id);

    const manifest = await activeApp.commitUndoCoordinator.scanWorkspaceManifest(wsDir);
    expect(manifest["src/game.ts"]).toBeDefined();
    expect(manifest[".meowa/canvas/main.json"]).toBeDefined();
    expect(manifest["scratch/huge/dump.bin"]).toBeUndefined();

    const turn = await activeApp.turnOrchestrator.beginCandidateTurn({
      project,
      conversationId: conv.id,
      driverKind: "codex-cli",
    });
    expect(existsSync(path.join(turn.candidate.candidateRoot, "src", "game.ts"))).toBe(true);
    expect(existsSync(path.join(turn.candidate.candidateRoot, ".meowa", "canvas", "main.json"))).toBe(
      true,
    );
    expect(existsSync(path.join(turn.candidate.candidateRoot, "scratch"))).toBe(false);
    await activeApp.turnOrchestrator.discardCandidateTurn(turn.runId, "cancelled");
  });

  it("启动加载会话自动自愈残留 streaming/running 状态，且前置阶段点击停止可毫秒级取消", async () => {
    const dataDir = await makeTempDir("meowa-recover-data-");
    const wsDir = await makeTempDir("meowa-recover-ws-");
    await writeFile(path.join(wsDir, "index.html"), "<h1>Test</h1>", "utf8");

    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: "recover-cancel-high-entropy-token-1234567890",
    });
    const opened = await activeApp.projects.createOrOpenProject({
      name: "RecoverCancelGame",
      workspacePath: wsDir,
      engineKind: "web",
    });
    const project = await activeApp.projects.grantWorkspaceTrust(opened.id);

    // 1. 模拟上次进程异常强退后磁盘遗留一条 status="streaming" 与一条 status="running" 的脏会话
    const convDir = path.join(project.storagePath, "conversations");
    await mkdir(convDir, { recursive: true });
    const staleConvId = "stale-conv-0001";
    await writeFile(
      path.join(convDir, `${staleConvId}.json`),
      JSON.stringify({
        id: staleConvId,
        projectId: project.id,
        title: "Stale Turn",
        reasoningLevel: "medium",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        items: [
          { id: "u1", type: "userMessage", text: "1", mode: "default", timestamp: 1000 },
          {
            id: "t1",
            type: "toolCall",
            toolCallId: "tc1",
            toolName: "bash",
            status: "running",
            inputSummary: "echo hi",
            timestamp: 1001,
          },
          {
            id: "a1",
            type: "assistantMessage",
            text: "",
            status: "streaming",
            timestamp: 1002,
          },
        ],
      }),
      "utf8",
    );

    const recovered = await activeApp.conversations.getConversation(project.id, staleConvId);
    expect(recovered.status).toBe("idle");
    const assistantItem = recovered.items.find((i) => i.id === "a1");
    const toolItem = recovered.items.find((i) => i.id === "t1");
    expect(assistantItem?.type === "assistantMessage" && assistantItem.status).toBe("cancelled");
    expect(toolItem?.type === "toolCall" && toolItem.status).toBe("error");

    // 2. 模拟慢速代理探测前置钩子，点击 cancelTurn 必须在 500ms 内终止并回到 idle（不再死等前置步骤）
    const conv2 = await activeApp.conversations.createConversation(project.id);
    await activeApp.models.saveCustomProvider({
      name: "Mock Cancel Provider",
      baseUrl: "http://127.0.0.1:59999/v1",
      protocol: "openai-completions",
      apiKey: "sk-cancel-test",
      modelIds: ["mock-fast"],
    });
    const avail = await activeApp.models.listAvailableModels();
    const mockModel = avail.models.find((m) => m.id === "mock-fast")!;
    expect(mockModel).toBeDefined();

    let slowTimer: ReturnType<typeof setTimeout> | undefined;
    activeApp.conversations.setBeforeNetworkTurnHook(
      () =>
        new Promise<void>((resolve) => {
          slowTimer = setTimeout(resolve, 10_000);
          slowTimer.unref?.();
        }),
    );

    const idlePromise = new Promise<void>((resolve) => {
      const off = activeApp!.events.subscribe(({ event: evt }) => {
        if (
          evt.type === "conversation.updated" &&
          evt.conversationId === conv2.id &&
          evt.status === "idle"
        ) {
          off();
          resolve();
        }
      });
    });

    const t0 = Date.now();
    await activeApp.conversations.submitPrompt({
      projectId: project.id,
      conversationId: conv2.id,
      prompt: "hello",
      modelOverride: { provider: mockModel.provider, id: mockModel.id },
    });
    expect(activeApp.conversations.cancelTurn(conv2.id)).toBe(true);
    await idlePromise;
    const elapsedMs = Date.now() - t0;
    if (slowTimer) clearTimeout(slowTimer);

    expect(elapsedMs).toBeLessThan(2000);
    const afterCancel = await activeApp.conversations.getConversation(project.id, conv2.id);
    expect(afterCancel.status).toBe("idle");
    const cancelledMsg = afterCancel.items.find((i) => i.type === "assistantMessage");
    expect(cancelledMsg?.type === "assistantMessage" && cancelledMsg.status).toBe("cancelled");
    // 确认交互式回合绝未创建工程外 candidates 目录
    expect(existsSync(path.join(dataDir, "candidates", project.id))).toBe(false);
  });

  it("Codex 驱动：支持在真实工作区直连运行、预检已中止信号、且默认模式不发非法 collaborationMode.settings.model=null", async () => {
    const workDir = await makeTempDir("meowa-codex-proto-");
    const wsDir = await makeTempDir("meowa-codex-ws-");
    const { scriptPath, logPath } = await createMockCodexAppServerScript(workDir);

    const fakeProject = {
      id: "proj-codex-direct",
      name: "DirectCodexGame",
      workspacePath: wsDir,
      storagePath: workDir,
      engineKind: "web" as const,
      origin: "opened" as const,
      trustedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    // 1. 已中止信号必须直接短路返回，不拉起任何子进程
    const preAborted = new AbortController();
    preAborted.abort();
    const abortedRes = await runNativeCliTurn({
      runtimeId: "codex-cli",
      executable: {
        command: process.execPath,
        prefixArgs: [scriptPath],
        displayPath: scriptPath,
        source: "manual",
        version: "0.180.0",
      },
      project: fakeProject,
      prompt: "should not run",
      mode: "full-access",
      modelId: "default",
      mcpHttpEndpoint: "http://127.0.0.1:43210/mcp/session/test",
      mcpSessionToken: "test-token",
      signal: preAborted.signal,
      onTextDelta: () => {},
      onThinkingDelta: () => {},
      onToolStart: () => {},
      onToolEnd: () => {},
    });
    expect(abortedRes.externalSessionId).toBeUndefined();
    expect(existsSync(logPath)).toBe(false);

    // 2. 常规模式 + modelId="default"：验证直接以 wsDir 作为 cwd，且 turn/start 不传 collaborationMode（避免 model: null）
    let receivedText = "";
    const normalRes = await runNativeCliTurn({
      runtimeId: "codex-cli",
      executable: {
        command: process.execPath,
        prefixArgs: [scriptPath],
        displayPath: scriptPath,
        source: "manual",
        version: "0.180.0",
      },
      project: fakeProject,
      cwdOverride: wsDir,
      prompt: "hi",
      developerInstructions: "Custom Meowa instructions",
      mode: "full-access",
      modelId: "default",
      mcpHttpEndpoint: "http://127.0.0.1:43210/mcp/session/test",
      mcpSessionToken: "test-token",
      signal: new AbortController().signal,
      onTextDelta: (d) => {
        receivedText += d;
      },
      onThinkingDelta: () => {},
      onToolStart: () => {},
      onToolEnd: () => {},
    });
    expect(receivedText).toBe("ok from mock codex");
    expect(normalRes.externalSessionId).toBe("thr_mock_001");

    const normalLog = JSON.parse(await readFile(logPath, "utf8")) as {
      cwd: string;
      rpcs: Array<{ method?: string; params?: Record<string, unknown> }>;
    };
    expect(path.resolve(normalLog.cwd).toLowerCase()).toBe(path.resolve(wsDir).toLowerCase());
    const turnStartNormal = normalLog.rpcs.find((r) => r.method === "turn/start");
    expect(turnStartNormal?.params?.collaborationMode).toBeUndefined();

    // 3. Plan 模式 + 显式模型名：验证正确下发 collaborationMode 且保留 developer_instructions
    await runNativeCliTurn({
      runtimeId: "codex-cli",
      executable: {
        command: process.execPath,
        prefixArgs: [scriptPath],
        displayPath: scriptPath,
        source: "manual",
        version: "0.180.0",
      },
      project: fakeProject,
      cwdOverride: wsDir,
      prompt: "plan this",
      developerInstructions: "Custom Meowa instructions",
      mode: "plan",
      modelId: "gpt-6.3-astra",
      mcpHttpEndpoint: "http://127.0.0.1:43210/mcp/session/test",
      mcpSessionToken: "test-token",
      signal: new AbortController().signal,
      onTextDelta: () => {},
      onThinkingDelta: () => {},
      onToolStart: () => {},
      onToolEnd: () => {},
    });

    const planLog = JSON.parse(await readFile(logPath, "utf8")) as {
      rpcs: Array<{ method?: string; params?: Record<string, unknown> }>;
    };
    const turnStartPlan = planLog.rpcs.find((r) => r.method === "turn/start");
    expect(turnStartPlan?.params?.collaborationMode).toEqual({
      mode: "plan",
      settings: {
        model: "gpt-6.3-astra",
        reasoning_effort: null,
        developer_instructions: "Custom Meowa instructions",
      },
    });
  });
});
