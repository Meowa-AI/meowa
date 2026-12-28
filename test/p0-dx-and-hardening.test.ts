// P0 精简化与 DX/安全加固全链路回归测试：
// 覆盖 Warm Codex App Server 池与 turn/steer、Claude 真流式去重与审批免重复、review 模式 tool_call 穿透、
// 轻量按需 Harness 保存与快照 GC、只读修订路由、移除生产 eval-suite 路由，以及 WebPreview 快速失败与端口探测。

import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  disposeAllWarmCodexSessions,
  disposeWarmCodexSession,
  runNativeCliTurn,
  steerActiveCodexTurn,
} from "../src/daemon/agent-runtimes/drivers.js";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import {
  findGodotBinary,
  invalidateGodotBinaryCache,
} from "../src/daemon/godot/find-godot-binary.js";
import { WebPreviewManager } from "../src/daemon/web-preview/web-preview-service.js";
import { WorkspaceCheckpointStore } from "../src/daemon/workspace/checkpoints.js";
import { WorkspaceWriteCoordinator } from "../src/daemon/workspace/write-coordinator.js";

let activeApp: MeowaDaemonApp | null = null;
const activePreviewManagers: WebPreviewManager[] = [];
const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await disposeAllWarmCodexSessions().catch(() => undefined);
  while (activePreviewManagers.length > 0) {
    const mgr = activePreviewManagers.pop();
    if (mgr) await mgr.dispose().catch(() => undefined);
  }
  if (activeApp) {
    await activeApp.close();
    activeApp = null;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

/** 构造支持多回合常驻、outputDelta 流式输出与 turn/steer 的 Mock Codex App Server */
async function createWarmMockCodexScript(dir: string): Promise<{
  readonly scriptPath: string;
  readonly logPath: string;
}> {
  const scriptPath = path.join(dir, "mock-warm-codex.mjs");
  const logPath = path.join(dir, "mock-warm-codex-log.json");
  const script = `
import readline from "node:readline";
import { writeFileSync } from "node:fs";

const recorded = {
  pid: process.pid,
  initializeCount: 0,
  threadStartCount: 0,
  threadResumeCount: 0,
  turnStartCount: 0,
  turnSteers: [],
  turnStartInputs: [],
};
const flush = () => writeFileSync(${JSON.stringify(logPath)}, JSON.stringify(recorded, null, 2), "utf8");
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");

let activeTurnId = null;

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return;
  const msg = JSON.parse(trimmed);

  if (msg.method === "initialize") {
    recorded.initializeCount += 1;
    flush();
    send({ jsonrpc: "2.0", id: msg.id, result: { userAgent: "mock-warm-codex" } });
  } else if (msg.method === "config/read") {
    send({ jsonrpc: "2.0", id: msg.id, result: { config: {} } });
  } else if (msg.method === "thread/settings/update") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} });
  } else if (msg.method === "thread/start") {
    recorded.threadStartCount += 1;
    flush();
    send({ jsonrpc: "2.0", id: msg.id, result: { thread: { id: "thr_warm_001" } } });
  } else if (msg.method === "thread/resume") {
    recorded.threadResumeCount += 1;
    flush();
    send({ jsonrpc: "2.0", id: msg.id, result: { thread: { id: "thr_warm_001" } } });
  } else if (msg.method === "turn/start") {
    recorded.turnStartCount += 1;
    recorded.turnStartInputs.push(msg.params?.input ?? []);
    flush();
    const turnId = "turn_warm_" + String(recorded.turnStartCount);
    activeTurnId = turnId;
    send({ jsonrpc: "2.0", id: msg.id, result: { turn: { id: turnId } } });

    const firstText = String(msg.params?.input?.[0]?.text ?? "");
    if (firstText.includes("WAIT_FOR_STEER")) {
      // 等待 turn/steer 到来后再结束该回合
      return;
    }

    send({
      jsonrpc: "2.0",
      method: "item/started",
      params: {
        threadId: "thr_warm_001",
        turnId,
        item: { id: "cmd_" + turnId, type: "commandExecution", command: "echo build" },
      },
    });
    send({
      jsonrpc: "2.0",
      method: "item/commandExecution/outputDelta",
      params: { threadId: "thr_warm_001", turnId, itemId: "cmd_" + turnId, delta: "compiling...\\n" },
    });
    send({
      jsonrpc: "2.0",
      method: "item/completed",
      params: {
        threadId: "thr_warm_001",
        turnId,
        item: { id: "cmd_" + turnId, type: "commandExecution", status: "completed", aggregatedOutput: "compiling...\\ndone\\n" },
      },
    });
    send({
      jsonrpc: "2.0",
      method: "item/agentMessage/delta",
      params: { threadId: "thr_warm_001", turnId, itemId: "msg_" + turnId, delta: "reply-" + String(recorded.turnStartCount) },
    });
    send({
      jsonrpc: "2.0",
      method: "turn/completed",
      params: { threadId: "thr_warm_001", turn: { id: turnId, status: "completed" } },
    });
  } else if (msg.method === "turn/steer") {
    recorded.turnSteers.push(msg.params);
    flush();
    send({ jsonrpc: "2.0", id: msg.id, result: { turnId: activeTurnId } });
    send({
      jsonrpc: "2.0",
      method: "item/agentMessage/delta",
      params: { threadId: "thr_warm_001", turnId: activeTurnId, itemId: "msg_steered", delta: "steered-ok" },
    });
    send({
      jsonrpc: "2.0",
      method: "turn/completed",
      params: { threadId: "thr_warm_001", turn: { id: activeTurnId, status: "completed" } },
    });
  }
});
`;
  await writeFile(scriptPath, script, "utf8");
  return { scriptPath, logPath };
}

/** 构造输出 --include-partial-messages 真流式分片与 usage 统计的 Mock Claude CLI */
async function createMockClaudeStreamingScript(dir: string): Promise<{
  readonly scriptPath: string;
  readonly argvLogPath: string;
}> {
  const scriptPath = path.join(dir, "mock-claude.mjs");
  const argvLogPath = path.join(dir, "mock-claude-argv.json");
  const script = `
import { writeFileSync } from "node:fs";

writeFileSync(${JSON.stringify(argvLogPath)}, JSON.stringify(process.argv.slice(2)), "utf8");
const emit = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");

emit({ type: "system", subtype: "init", session_id: "claude_sess_001" });
emit({
  type: "stream_event",
  event: {
    type: "content_block_delta",
    index: 0,
    delta: { type: "thinking_delta", thinking: "plan step 1" },
  },
});
emit({
  type: "stream_event",
  event: {
    type: "content_block_delta",
    index: 1,
    delta: { type: "text_delta", text: "Hello " },
  },
});
emit({
  type: "stream_event",
  event: {
    type: "content_block_delta",
    index: 1,
    delta: { type: "text_delta", text: "World!" },
  },
});
// 终态 assistant 重复完整文本，驱动必须去重不再二次推送
emit({
  type: "assistant",
  message: {
    content: [
      { type: "thinking", thinking: "plan step 1" },
      { type: "text", text: "Hello World!" },
    ],
  },
});
emit({
  type: "result",
  subtype: "success",
  session_id: "claude_sess_001",
  result: "Hello World!",
  usage: {
    input_tokens: 120,
    output_tokens: 45,
    cache_read_input_tokens: 80,
    cache_creation_input_tokens: 10,
  },
});
`;
  await writeFile(scriptPath, script, "utf8");
  return { scriptPath, argvLogPath };
}

describe("P0 精简化、温热 CLI 池、安全审查加固与预览快速失败回归验证", () => {
  it("Codex 常驻温池：同会话多回合复用子进程与热线程、透传命令输出流、支持图片附件与原生 turn/steer", async () => {
    const workDir = await makeTempDir("meowa-warm-codex-");
    const wsDir = await makeTempDir("meowa-warm-ws-");
    const { scriptPath, logPath } = await createWarmMockCodexScript(workDir);

    const fakeProject = {
      id: "proj-warm-codex",
      name: "WarmCodexGame",
      workspacePath: wsDir,
      storagePath: workDir,
      engineKind: "web" as const,
      origin: "opened" as const,
      trustedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const executable = {
      command: process.execPath,
      prefixArgs: [scriptPath],
      displayPath: scriptPath,
      source: "manual" as const,
      version: "0.180.0",
    };

    const convId = "conv-warm-codex-1";
    const toolDeltas: string[] = [];
    let turn1Text = "";
    const res1 = await runNativeCliTurn({
      runtimeId: "codex-cli",
      executable,
      project: fakeProject,
      conversationId: convId,
      prompt: "turn 1 prompt",
      mode: "full-access",
      modelId: "gpt-6.3-astra",
      mcpHttpEndpoint: "http://127.0.0.1:43210/mcp/session/test",
      mcpSessionToken: "test-token",
      signal: new AbortController().signal,
      onTextDelta: (d) => {
        turn1Text += d;
      },
      onThinkingDelta: () => {},
      onToolStart: () => {},
      onToolOutputDelta: (_id, delta) => {
        toolDeltas.push(delta);
      },
      onToolEnd: () => {},
    });
    expect(res1.externalSessionId).toBe("thr_warm_001");
    expect(turn1Text).toBe("reply-1");
    expect(toolDeltas).toContain("compiling...\n");

    // 回合 2：传入同一 conversationId 与 externalSessionId + 图片附件，应直接命中常驻热进程与热线程
    const tinyPngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    let turn2Text = "";
    const res2 = await runNativeCliTurn({
      runtimeId: "codex-cli",
      executable,
      project: fakeProject,
      conversationId: convId,
      resumeSessionId: res1.externalSessionId,
      prompt: "turn 2 with image",
      attachments: [
        {
          id: "att-1",
          kind: "image",
          name: "pixel.png",
          mimeType: "image/png",
          base64Data: tinyPngBase64,
        },
      ],
      mode: "full-access",
      modelId: "gpt-6.3-astra",
      mcpHttpEndpoint: "http://127.0.0.1:43210/mcp/session/test",
      mcpSessionToken: "test-token",
      signal: new AbortController().signal,
      onTextDelta: (d) => {
        turn2Text += d;
      },
      onThinkingDelta: () => {},
      onToolStart: () => {},
      onToolEnd: () => {},
    });
    expect(res2.externalSessionId).toBe("thr_warm_001");
    expect(turn2Text).toBe("reply-2");

    // 回合 3：发起挂起回合，验证中途原生 turn/steer 纠偏生效
    let turn3Text = "";
    const turn3Promise = runNativeCliTurn({
      runtimeId: "codex-cli",
      executable,
      project: fakeProject,
      conversationId: convId,
      resumeSessionId: res2.externalSessionId,
      prompt: "WAIT_FOR_STEER",
      mode: "full-access",
      modelId: "gpt-6.3-astra",
      mcpHttpEndpoint: "http://127.0.0.1:43210/mcp/session/test",
      mcpSessionToken: "test-token",
      signal: new AbortController().signal,
      onTextDelta: (d) => {
        turn3Text += d;
      },
      onThinkingDelta: () => {},
      onToolStart: () => {},
      onToolEnd: () => {},
    });

    // 轮询短窗口等待回合 3 记录 activeTurnId 后发送 turn/steer
    let steered = false;
    for (let i = 0; i < 40; i += 1) {
      steered = await steerActiveCodexTurn(convId, "pivot to boss arena");
      if (steered) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(steered).toBe(true);
    await turn3Promise;
    expect(turn3Text).toBe("steered-ok");

    const log = JSON.parse(await readFile(logPath, "utf8")) as {
      initializeCount: number;
      threadStartCount: number;
      threadResumeCount: number;
      turnStartCount: number;
      turnSteers: Array<{ threadId: string; expectedTurnId: string; input: Array<{ text?: string }> }>;
      turnStartInputs: Array<Array<{ type: string; path?: string }>>;
    };
    // 整个三回合只初始化了一次子进程、只建了一次线程、零次冷 resume
    expect(log.initializeCount).toBe(1);
    expect(log.threadStartCount).toBe(1);
    expect(log.threadResumeCount).toBe(0);
    expect(log.turnStartCount).toBe(3);
    expect(log.turnStartInputs[1]?.some((item) => item.type === "localImage")).toBe(true);
    expect(log.turnSteers).toHaveLength(1);
    expect(log.turnSteers[0]?.threadId).toBe("thr_warm_001");
    expect(log.turnSteers[0]?.input?.[0]?.text).toBe("pivot to boss arena");

    await disposeWarmCodexSession(convId);
  });

  it("Claude Code 驱动：启用 --include-partial-messages 真流式分片、去重终态块并准确提取 usage", async () => {
    const workDir = await makeTempDir("meowa-claude-stream-");
    const wsDir = await makeTempDir("meowa-claude-ws-");
    const { scriptPath, argvLogPath } = await createMockClaudeStreamingScript(workDir);

    const fakeProject = {
      id: "proj-claude-stream",
      name: "ClaudeStreamGame",
      workspacePath: wsDir,
      storagePath: workDir,
      engineKind: "web" as const,
      origin: "opened" as const,
      trustedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const textChunks: string[] = [];
    const thinkingChunks: string[] = [];
    const res = await runNativeCliTurn({
      runtimeId: "claude-code-cli",
      executable: {
        command: process.execPath,
        prefixArgs: [scriptPath],
        displayPath: scriptPath,
        source: "manual",
        version: "1.0.0",
      },
      project: fakeProject,
      prompt: "say hello",
      mode: "full-access",
      modelId: "default",
      mcpHttpEndpoint: "http://127.0.0.1:43210/mcp/session/test",
      mcpSessionToken: "test-token",
      signal: new AbortController().signal,
      onTextDelta: (d) => textChunks.push(d),
      onThinkingDelta: (d) => thinkingChunks.push(d),
      onToolStart: () => {},
      onToolEnd: () => {},
    });

    const argv = JSON.parse(await readFile(argvLogPath, "utf8")) as string[];
    expect(argv).toContain("--include-partial-messages");
    expect(textChunks).toEqual(["Hello ", "World!"]);
    expect(thinkingChunks).toEqual(["plan step 1"]);
    expect(res.externalSessionId).toBe("claude_sess_001");
    expect(res.usage).toEqual({
      inputTokens: 120,
      outputTokens: 45,
      cacheReadTokens: 80,
      cacheWriteTokens: 10,
    });
  });

  it("MCP 桥加固：tool_call 渐进桥穿透 review/plan 拦截、markPreApprovedTool 免二次弹窗且 tools/list 不含 alwaysLoad", async () => {
    const dataDir = await makeTempDir("meowa-mcp-harden-data-");
    const wsDir = await makeTempDir("meowa-mcp-harden-ws-");
    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: "mcp-harden-high-entropy-token-1234567890",
    });
    const opened = await activeApp.projects.createOrOpenProject({
      name: "McpHardenGame",
      workspacePath: wsDir,
      engineKind: "godot",
    });
    const project = await activeApp.projects.grantWorkspaceTrust(opened.id);

    const asked: string[] = [];
    const reviewLease = activeApp.mcpHub.openCliSessionLease({
      project,
      mode: "review",
      onRequestApproval: async (req) => {
        asked.push(req.toolName ?? req.title);
        return "deny";
      },
    });

    // 1. tools/list 不再强制注入 _meta["anthropic/alwaysLoad"]
    const listResp = await activeApp.mcpHub.handleCliRpcRequest(
      reviewLease.sessionId,
      reviewLease.token,
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
    );
    const listedTools = (
      listResp.payload as { result?: { tools?: Array<{ _meta?: Record<string, unknown> }> } }
    )?.result?.tools;
    expect(Array.isArray(listedTools) && listedTools.length > 0).toBe(true);
    expect(listedTools?.some((t) => Boolean(t._meta?.["anthropic/alwaysLoad"]))).toBe(false);

    // 2. review 模式下通过 tool_call 间接调用变更工具必须穿透审批拦截
    const indirectWrite = await activeApp.mcpHub.handleCliRpcRequest(
      reviewLease.sessionId,
      reviewLease.token,
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "tool_call",
          arguments: {
            calls: [{ name: "godot_scene_txn", arguments: { scenePath: "main.tscn", operations: [] } }],
          },
        },
      },
    );
    const indirectRes = (
      indirectWrite.payload as { result?: { isError?: boolean; content?: Array<{ text: string }> } }
    )?.result;
    expect(indirectRes?.isError).toBe(true);
    expect(indirectRes?.content?.[0]?.text).toContain("USER_REVIEW_DENIED");
    expect(asked).toEqual(["godot_scene_txn"]);

    // 3. CLI 端预先审批通过后登记一次性免重复审批凭证，首次执行免弹二次弹窗，第二次再次触发
    reviewLease.markPreApprovedTool("godot_scene_txn");
    const preApprovedCall = await activeApp.mcpHub.handleCliRpcRequest(
      reviewLease.sessionId,
      reviewLease.token,
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "godot_scene_txn",
          arguments: { scenePath: "scenes/missing.tscn", operations: [] },
        },
      },
    );
    const preApprovedText =
      (preApprovedCall.payload as { result?: { content?: Array<{ text: string }> } })?.result
        ?.content?.[0]?.text ?? "";
    expect(preApprovedText).not.toContain("USER_REVIEW_DENIED");
    expect(asked).toEqual(["godot_scene_txn"]);

    const secondCall = await activeApp.mcpHub.handleCliRpcRequest(
      reviewLease.sessionId,
      reviewLease.token,
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "godot_scene_txn",
          arguments: { scenePath: "scenes/missing.tscn", operations: [] },
        },
      },
    );
    expect(
      (secondCall.payload as { result?: { content?: Array<{ text: string }> } })?.result
        ?.content?.[0]?.text,
    ).toContain("USER_REVIEW_DENIED");
    expect(asked).toEqual(["godot_scene_txn", "godot_scene_txn"]);
    reviewLease.close();

    // 4. plan 模式下 tool_call 间接调用变更工具必须返回 PLAN_MODE_READ_ONLY
    const planLease = activeApp.mcpHub.openCliSessionLease({ project, mode: "plan" });
    const planIndirect = await activeApp.mcpHub.handleCliRpcRequest(
      planLease.sessionId,
      planLease.token,
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: {
          name: "tool_call",
          arguments: {
            calls: [{ name: "godot_scene_txn", arguments: {} }],
          },
        },
      },
    );
    expect(
      (planIndirect.payload as { result?: { content?: Array<{ text: string }> } })?.result
        ?.content?.[0]?.text,
    ).toContain("PLAN_MODE_READ_ONLY");
    planLease.close();
  });

  it("Harness 轻量按需解耦、只读修订路由、移除生产 eval-suite 与快照 GC 清理孤儿 Blob", async () => {
    const dataDir = await makeTempDir("meowa-light-harness-data-");
    const wsDir = await makeTempDir("meowa-light-harness-ws-");
    await writeFile(path.join(wsDir, "index.html"), "<h1>Hi</h1>", "utf8");

    const token = "light-harness-high-entropy-token-1234567890";
    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: token,
    });
    const addr = await activeApp.listen({ host: "127.0.0.1", port: 0 });
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    const project = await activeApp.projects.createOrOpenProject({
      name: "LightHarnessGame",
      workspacePath: wsDir,
      engineKind: "web",
    });

    // 1. GET /harness/revisions 严格只读，不会私自初始化基线账本
    const revRes = await fetch(`${addr}/projects/${project.id}/harness/revisions`, { headers });
    expect(revRes.status).toBe(200);
    const revBody = (await revRes.json()) as { revisions: unknown[]; latestRevision: unknown };
    expect(revBody.revisions).toHaveLength(0);
    expect(revBody.latestRevision).toBeNull();
    expect(await activeApp.ledger.getLatestProjectRevision(project.id)).toBeNull();

    // 2. 常规保存钩子在未初始化基线时直接 0ms 短路返回 0
    const seq = await activeApp.commitUndoCoordinator.recordDirectWorkspaceSaveRevision({
      projectId: project.id,
      workspaceRoot: wsDir,
      sourceKind: "workshop_save",
      onlyIfInitialized: true,
      changedPaths: ["index.html"],
    });
    expect(seq).toBe(0);
    expect(await activeApp.ledger.getLatestProjectRevision(project.id)).toBeNull();

    // 3. 生产路由不再暴露 POST /harness/eval-suite
    const evalRes = await fetch(`${addr}/harness/eval-suite`, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    expect(evalRes.status).toBe(404);

    // 4. WorkspaceCheckpointStore.pruneOldSnapshots 清理超额旧提交与未引用孤儿 Blob
    const cpWs = await makeTempDir("meowa-gc-ws-");
    const cpStoreDir = await makeTempDir("meowa-gc-store-");
    const cpStore = new WorkspaceCheckpointStore(new WorkspaceWriteCoordinator());

    await writeFile(path.join(cpWs, "shared.txt"), "stays across all commits\n", "utf8");
    const commitIds: string[] = [];
    for (let i = 1; i <= 4; i += 1) {
      await writeFile(path.join(cpWs, "state.txt"), `unique-version-${i}\n`, "utf8");
      const id = await cpStore.createTurnSnapshotIfWithinBudget(cpStoreDir, cpWs);
      expect(id).toBeTruthy();
      commitIds.push(id!);
      // 确保每个快照提交文件的 mtime 递增可排序
      await new Promise((r) => setTimeout(r, 15));
    }

    const blobsDir = path.join(cpStoreDir, "checkpoints", "blobs");
    const commitsDir = path.join(cpStoreDir, "checkpoints", "commits");
    const countBlobFiles = async (): Promise<number> => {
      const buckets = await readdir(blobsDir, { withFileTypes: true }).catch(() => []);
      let total = 0;
      for (const b of buckets) {
        if (!b.isDirectory()) continue;
        const files = await readdir(path.join(blobsDir, b.name)).catch(() => []);
        total += files.length;
      }
      return total;
    };
    expect(await countBlobFiles()).toBe(5);

    const removedBlobs = await cpStore.pruneOldSnapshots(cpStoreDir, 2);
    expect(removedBlobs).toBe(2);
    expect(await countBlobFiles()).toBe(3);
    const commitsAfter = await readdir(commitsDir);
    expect(commitsAfter).toHaveLength(2);
    // 最新 2 个提交仍能正常读出差异，未被误删共享或最新 Blob
    const diffRecent = await cpStore.diffSnapshots(cpStoreDir, commitIds[2]!, commitIds[3]!);
    expect(diffRecent).toHaveLength(1);
    expect(diffRecent[0]?.path).toBe("state.txt");
  });

  it("WebPreviewManager：未信任 Vite 工程拒绝错走静态回退、缺 node_modules 快速失败，以及动态端口 stdout 探测", async () => {
    const mgr = new WebPreviewManager();
    activePreviewManagers.push(mgr);

    // 1. 未信任的 Vite 工程（含 <script type="module" src="/src/main.ts">）：不得降级为静态服务，直接报错提示信任
    const untrustedWs = await makeTempDir("meowa-web-untrusted-");
    await writeFile(
      path.join(untrustedWs, "package.json"),
      JSON.stringify({ name: "vite-game", scripts: { dev: "vite" } }),
      "utf8",
    );
    await writeFile(
      path.join(untrustedWs, "index.html"),
      '<!doctype html><html><body><script type="module" src="/src/main.ts"></script></body></html>',
      "utf8",
    );
    const untrustedProj = {
      id: "proj-web-untrusted",
      name: "UntrustedVite",
      workspacePath: untrustedWs,
      storagePath: untrustedWs,
      engineKind: "web" as const,
      origin: "opened" as const,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await expect(mgr.startPreview(untrustedProj, {})).rejects.toThrow(/信任|构建|trust/iu);

    // 2. 已信任但缺失 node_modules 的 Vite 工程：立刻快速失败（远小于 12s 超时）
    const missingDepsProj = {
      ...untrustedProj,
      id: "proj-web-nodeps",
      trustedAt: new Date().toISOString(),
    };
    const t0 = Date.now();
    await expect(mgr.startPreview(missingDepsProj, {})).rejects.toThrow(/node_modules/iu);
    expect(Date.now() - t0).toBeLessThan(3000);

    // 3. 已信任但 dev 脚本输出动态回环地址到 stdout（不监听请求端口）：从 stdout 提取真实端口并成功运行
    const dynWs = await makeTempDir("meowa-web-dyn-");
    await mkdir(path.join(dynWs, "node_modules"), { recursive: true });
    const devScriptPath = path.join(dynWs, "dev-server.mjs");
    await writeFile(
      devScriptPath,
      `
import { createServer } from "node:http";
const srv = createServer((_req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end("<!doctype html><html><head><title>DynGame</title></head><body>OK</body></html>");
});
srv.listen(0, "127.0.0.1", () => {
  const addr = srv.address();
  console.log("  ➜  Local:   http://127.0.0.1:" + addr.port + "/");
});
`,
      "utf8",
    );
    await writeFile(
      path.join(dynWs, "package.json"),
      JSON.stringify({
        name: "dyn-game",
        scripts: { dev: `"${process.execPath.replace(/\\/gu, "\\\\")}" dev-server.mjs` },
      }),
      "utf8",
    );
    const dynProj = {
      id: "proj-web-dyn",
      name: "DynPortWeb",
      workspacePath: dynWs,
      storagePath: dynWs,
      engineKind: "web" as const,
      origin: "opened" as const,
      trustedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const status = await mgr.startPreview(dynProj, { preferMode: "command" });
    expect(status.state).toBe("running");
    expect(status.proxyUrl).toBeTruthy();
    const pageRes = await fetch(status.proxyUrl!);
    expect(pageRes.status).toBe(200);
    expect(await pageRes.text()).toContain("DynGame");
    await mgr.stopPreview(dynProj.id);
  });

  it("findGodotBinary 缓存命中与失效接口可重复安全调用", async () => {
    const emptyDir = await makeTempDir("meowa-godot-empty-");
    invalidateGodotBinaryCache();
    const first = await findGodotBinary(undefined, {
      bundledDirs: [emptyDir],
      managedDirs: [],
      env: { PATH: "" },
    });
    expect(first).toBeUndefined();
    invalidateGodotBinaryCache();
    expect(existsSync(emptyDir)).toBe(true);
  });

  it("极致精简上下文：系统提示词不再灌入大段 SKILL.md，Codex dynamicTools 仅暴露 3 个按需渐进桥工具", async () => {
    const dataDir = await makeTempDir("meowa-min-ctx-data-");
    const wsDir = await makeTempDir("meowa-min-ctx-ws-");
    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: "minimal-context-high-entropy-token-1234567",
    });
    const project = await activeApp.projects.createOrOpenProject({
      name: "SlimContextGame",
      workspacePath: wsDir,
      engineKind: "godot",
    });
    const trusted = await activeApp.projects.grantWorkspaceTrust(project.id);

    // 1. 系统提示词严格压至极简单行（< 200 字符），不再塞入 10KB SKILL.md
    const surface = await activeApp.conversations.inspectPromptSurface(trusted, "review");
    const totalPromptChars = surface.systemAppendPrompts.join("\n").length;
    expect(totalPromptChars).toBeLessThan(200);
    expect(surface.systemAppendPrompts.join("\n")).not.toContain("Meowa Studio");

    // 2. Codex dynamicTools 仅暴露 3 个渐进发现元工具（tool_search / tool_describe / tool_call），且可按需检索到底层工具
    const dynamicTools = await activeApp.mcpHub.collectDynamicToolsForCli({
      project: trusted,
      trusted: true,
      mode: "review",
    });
    expect(dynamicTools.map((t) => t.name).sort()).toEqual([
      "tool_call",
      "tool_describe",
      "tool_search",
    ]);

    const searchTool = dynamicTools.find((t) => t.name === "tool_search")!;
    const searchRes = await searchTool.execute(
      "c_search",
      { query: "godot scene" },
      new AbortController().signal,
    );
    expect(searchRes.isError).toBe(false);
    const searchText = searchRes.content[0]?.type === "text" ? searchRes.content[0].text : "";
    expect(searchText).toContain("godot_scene_txn");
  });
});
