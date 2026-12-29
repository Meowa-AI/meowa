// 权限访问模式（请求审查 vs 完全访问）与思考强度选择全链路测试
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import { AgentApprovalBroker } from "../src/daemon/agent/approval-broker.js";
import {
  clampToPiThinkingLevel,
  findMutatingToolTarget,
} from "../src/daemon/agent/conversation-service.js";
import {
  parseAntigravityModelsOutput,
  parseClaudeModelCatalogEntries,
  parseCodexModelCatalogEntry,
  probeRuntimeAuthAndModels,
} from "../src/daemon/agent-runtimes/discovery.js";
import {
  mapAcpThoughtLevelValue,
  mapClaudeEffortFlag,
  mapCodexEffortValue,
  runNativeCliTurn,
} from "../src/daemon/agent-runtimes/drivers.js";
import { AgentRuntimeManager } from "../src/daemon/agent-runtimes/runtime-service.js";
import { RuntimeEventBus } from "../src/shared/events.js";
import type { RuntimeSseEvent } from "../src/shared/contracts.js";

let activeApp: MeowaDaemonApp | null = null;
const tempDirs: string[] = [];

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

describe("请求审查 / 完全访问权限模式与思考强度全链路验证", () => {
  it("AgentApprovalBroker：支持允许一次、本轮均允许、拒绝、跨会话越权隔离与 Abort Fail-Closed", async () => {
    const bus = new RuntimeEventBus();
    const receivedEvents: RuntimeSseEvent[] = [];
    const unsub = bus.subscribe((item) => receivedEvents.push(item.event));

    const broker = new AgentApprovalBroker(bus);
    const controller = new AbortController();
    const handler = broker.createTurnHandler({
      projectId: "proj-1",
      conversationId: "conv-1",
      signal: controller.signal,
    });

    // 1. 发起第一次审批请求并允许一次
    const firstPromise = handler({
      kind: "command",
      title: "Shell Command",
      detail: "npm test",
      toolName: "bash",
    });
    const pending1 = broker.listPending("conv-1");
    expect(pending1).toHaveLength(1);
    expect(pending1[0]?.kind).toBe("command");

    // 跨项目或跨会话越权审批必须拒绝
    expect(() =>
      broker.resolveApproval({
        projectId: "proj-other",
        conversationId: "conv-1",
        approvalId: pending1[0]!.approvalId,
        decision: "allow",
      }),
    ).toThrow();

    broker.resolveApproval({
      projectId: "proj-1",
      conversationId: "conv-1",
      approvalId: pending1[0]!.approvalId,
      decision: "allow",
    });
    expect(await firstPromise).toBe("allow");
    expect(broker.listPending("conv-1")).toHaveLength(0);

    // 2. 第二次审批选择「本轮均允许」后，同回合第三次请求直接自动放行
    const secondPromise = handler({
      kind: "file_change",
      title: "Edit file",
      detail: "src/main.gd",
      toolName: "edit",
    });
    const pending2 = broker.listPending("conv-1");
    expect(pending2).toHaveLength(1);
    broker.resolveApproval({
      projectId: "proj-1",
      conversationId: "conv-1",
      approvalId: pending2[0]!.approvalId,
      decision: "allow_turn",
    });
    expect(await secondPromise).toBe("allow_turn");

    const thirdDecision = await handler({
      kind: "file_change",
      title: "Edit another file",
      detail: "src/player.gd",
      toolName: "edit",
    });
    expect(thirdDecision).toBe("allow_turn");
    expect(broker.listPending("conv-1")).toHaveLength(0);

    // 3. 新回合在挂起状态被中止（abort）必须按 deny 结案且不残留脏条目
    const abortCtrl2 = new AbortController();
    const handler2 = broker.createTurnHandler({
      projectId: "proj-1",
      conversationId: "conv-2",
      signal: abortCtrl2.signal,
    });
    const pendingAbortPromise = handler2({
      kind: "tool",
      title: "godot_scene_txn",
      detail: "scenes/main.tscn",
      toolName: "godot_scene_txn",
    });
    expect(broker.listPending("conv-2")).toHaveLength(1);
    abortCtrl2.abort();
    expect(await pendingAbortPromise).toBe("deny");
    expect(broker.listPending("conv-2")).toHaveLength(0);

    const approvalEvents = receivedEvents.filter((e) => e.type === "conversation.approval");
    expect(approvalEvents.length).toBeGreaterThanOrEqual(6);
    unsub();
  });

  it("MCP 租约与工具审查：请求审查模式放行只读工具、拦截变更工具并响应拒绝，完全访问模式免审批直通", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "meowa-review-data-"));
    const wsDir = await mkdtemp(path.join(tmpdir(), "meowa-review-ws-"));
    tempDirs.push(dataDir, wsDir);

    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: "review-mode-high-entropy-token-1234567890",
    });
    const opened = await activeApp.projects.createOrOpenProject({
      name: "ReviewModeGame",
      workspacePath: wsDir,
      engineKind: "godot",
    });
    const project = await activeApp.projects.grantWorkspaceTrust(opened.id);

    // 1. 静态系统提示词与 tools[] 在 review / full-access / plan 之间必须严格字节恒定（不击穿 KV Cache）
    const reviewSurface = await activeApp.conversations.inspectPromptSurface(project, "review");
    const fullSurface = await activeApp.conversations.inspectPromptSurface(project, "full-access");
    const planSurface = await activeApp.conversations.inspectPromptSurface(project, "plan");
    expect(JSON.stringify(reviewSurface.systemAppendPrompts)).toBe(
      JSON.stringify(fullSurface.systemAppendPrompts),
    );
    expect(JSON.stringify(reviewSurface.allowedToolNames)).toBe(
      JSON.stringify(planSurface.allowedToolNames),
    );

    // 2. findMutatingToolTarget 准确识别直接变更工具与渐进桥 tool_call 间接变更目标
    const readOnlySet = new Set(["read", "grep", "find", "ls", "canvas_read_board", "tool_call"]);
    expect(findMutatingToolTarget("read", { path: "README.md" }, readOnlySet)).toBeNull();
    expect(findMutatingToolTarget("bash", { command: "echo hi" }, readOnlySet)?.toolName).toBe(
      "bash",
    );
    expect(
      findMutatingToolTarget(
        "tool_call",
        { calls: [{ name: "canvas_read_board" }, { name: "godot_scene_txn", arguments: {} }] },
        readOnlySet,
      )?.toolName,
    ).toBe("godot_scene_txn");

    // 3. CLI MCP 会话在 review 模式下：只读工具不弹审批，变更工具触发审批且拒绝返回 USER_REVIEW_DENIED
    const askedTools: string[] = [];
    const lease = activeApp.mcpHub.openCliSessionLease({
      project,
      mode: "review",
      onRequestApproval: async (req) => {
        askedTools.push(req.toolName ?? req.title);
        return "deny";
      },
    });

    const readCall = await activeApp.mcpHub.handleCliRpcRequest(lease.sessionId, lease.token, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "canvas_read_board", arguments: {} },
    });
    expect(
      (readCall.payload as { result?: { isError?: boolean } })?.result?.isError,
    ).not.toBe(true);
    expect(askedTools).toHaveLength(0);

    const writeCall = await activeApp.mcpHub.handleCliRpcRequest(lease.sessionId, lease.token, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "godot_scene_txn",
        arguments: {
          scenePath: "scenes/main.tscn",
          operations: [{ op: "add_node", node_name: "Root", node_type: "Node2D" }],
        },
      },
    });
    const writeRes = (writeCall.payload as {
      result?: { isError?: boolean; content?: Array<{ text: string }> };
    })?.result;
    expect(writeRes?.isError).toBe(true);
    expect(writeRes?.content?.[0]?.text).toContain("USER_REVIEW_DENIED");
    expect(askedTools).toEqual(["godot_scene_txn"]);
    lease.close();
  });

  it("Codex 动态思考强度解析、Claude/Codex/Pi 档位映射及 HTTP 会话配置持久化", async () => {
    // 1. 解析 Codex model/list 条目
    const parsedCodex = parseCodexModelCatalogEntry({
      id: "gpt-6.3-astra",
      displayName: "GPT-6.3-Astra",
      defaultReasoningEffort: "medium",
      supportedReasoningEfforts: [
        { reasoningEffort: "low", description: "Fast" },
        { reasoningEffort: "medium", description: "Balanced" },
        { reasoningEffort: "high", description: "Deep" },
        { reasoningEffort: "xhigh", description: "Extra deep" },
        { reasoningEffort: "max", description: "Maximum" },
        { reasoningEffort: "unknown_future_tier", description: "Ignored" },
      ],
    });
    expect(parsedCodex.id).toBe("gpt-6.3-astra");
    expect(parsedCodex.name).toBe("GPT-6.3-Astra");
    expect(parsedCodex.reasoningLevels).toEqual(["low", "medium", "high", "xhigh", "max"]);
    expect(parsedCodex.defaultReasoningLevel).toBe("medium");
    expect(parsedCodex.reasoningLevelDescriptions?.xhigh).toBe("Extra deep");

    // 2. 各引擎思考强度映射无损透传
    expect(mapClaudeEffortFlag("off")).toBeUndefined();
    expect(mapClaudeEffortFlag("minimal")).toBe("low");
    expect(mapClaudeEffortFlag("xhigh")).toBe("xhigh");
    expect(mapClaudeEffortFlag("max")).toBe("max");
    expect(mapClaudeEffortFlag("ultra")).toBe("max");

    expect(mapCodexEffortValue("off")).toBeUndefined();
    expect(mapCodexEffortValue("xhigh")).toBe("xhigh");
    expect(mapCodexEffortValue("max")).toBe("max");
    expect(mapCodexEffortValue("ultra")).toBe("ultra");

    expect(clampToPiThinkingLevel("off")).toBe("off");
    expect(clampToPiThinkingLevel("high")).toBe("high");
    expect(clampToPiThinkingLevel("max")).toBe("xhigh");
    expect(clampToPiThinkingLevel("persistent")).toBe("xhigh");

    // 3. HTTP 路由：创建会话、PATCH 思考强度与权限模式、校验非法参数
    const dataDir = await mkdtemp(path.join(tmpdir(), "meowa-effort-http-"));
    tempDirs.push(dataDir);
    const token = "effort-http-test-high-entropy-token-12345678";
    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: token,
    });
    const addr = await activeApp.fastify.listen({ host: "127.0.0.1", port: 0 });
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    const project = await activeApp.projects.createOrOpenProject({ name: "EffortHttpGame" });
    const createRes = await fetch(`${addr}/projects/${project.id}/conversations`, {
      method: "POST",
      headers,
      body: JSON.stringify({ reasoningLevel: "high", accessMode: "full-access" }),
    });
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as {
      conversation: { id: string; reasoningLevel: string; accessMode?: string };
    };
    expect(created.conversation.reasoningLevel).toBe("high");
    expect(created.conversation.accessMode).toBe("full-access");

    const patchRes = await fetch(
      `${addr}/projects/${project.id}/conversations/${created.conversation.id}`,
      {
        method: "PATCH",
        headers,
        body: JSON.stringify({ reasoningLevel: "xhigh", accessMode: "review" }),
      },
    );
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      conversation: { reasoningLevel: string; accessMode?: string };
    };
    expect(patched.conversation.reasoningLevel).toBe("xhigh");
    expect(patched.conversation.accessMode).toBe("review");

    const badPatch = await fetch(
      `${addr}/projects/${project.id}/conversations/${created.conversation.id}`,
      {
        method: "PATCH",
        headers,
        body: JSON.stringify({ reasoningLevel: "invalid_tier" }),
      },
    );
    expect(badPatch.status).toBe(400);

    const badApproval = await fetch(
      `${addr}/projects/${project.id}/conversations/${created.conversation.id}/approvals/appr_missing`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ decision: "invalid" }),
      },
    );
    expect(badApproval.status).toBe(400);
  });

  it("Claude Code 与 Antigravity 动态模型目录解析、登录态探测及无思考档位透传", async () => {
    // 1. 解析 Claude Code stream-json initialize 返回的动态模型清单
    const claudeModels = parseClaudeModelCatalogEntries([
      {
        value: "default",
        resolvedModel: "claude-opus-5-6",
        displayName: "Default (recommended)",
        description: "Use the default model (currently Opus 5.6) · $4/$20 per Mtok",
        supportsEffort: true,
        supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"],
      },
      {
        value: "opus",
        resolvedModel: "claude-opus-5-6",
        displayName: "Opus",
        description: "Opus 5.6 · For complex work and everyday tasks",
        supportsEffort: true,
        supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"],
      },
      {
        value: "claude-fable-5-1[1m]",
        resolvedModel: "claude-fable-5-1",
        displayName: "Fable",
        description: "Fable 5.1 · Most capable for hardest tasks",
        supportsEffort: true,
        supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"],
      },
      {
        value: "sonnet",
        resolvedModel: "claude-sonnet-5-6",
        displayName: "Sonnet",
        description: "Sonnet 5.6 · Most efficient for simpler tasks",
        supportsEffort: true,
        supportedEffortLevels: ["low", "medium", "high"],
      },
      {
        value: "claude-legacy-4-5",
        resolvedModel: "claude-haiku-4-5-20251001",
        displayName: "Haiku",
        description: "Legacy fast model",
        supportsEffort: false,
      },
    ]);

    expect(claudeModels.map((m) => ({ id: m.id, name: m.name }))).toEqual([
      { id: "opus", name: "Claude Opus 5.6" },
      { id: "claude-fable-5-1[1m]", name: "Claude Fable 5.1 (1M)" },
      { id: "sonnet", name: "Claude Sonnet 5.6" },
      { id: "claude-legacy-4-5", name: "Claude Haiku 4.5" },
    ]);
    expect(claudeModels[0]?.defaultReasoningLevel).toBe("high");
    expect(claudeModels[1]?.defaultReasoningLevel).toBe("high");
    expect(claudeModels[2]?.defaultReasoningLevel).toBe("medium");
    expect(claudeModels[2]?.reasoningLevels).toEqual(["low", "medium", "high"]);
    expect(claudeModels[3]?.reasoningLevels).toEqual([]);

    // 2. 解析 Antigravity `agy models` 输出：按基础模型聚合多档变体，并保留无思考档位模型
    const agyModels = parseAntigravityModelsOutput(
      [
        "Fetching available models...",
        "gemini-4-neon-high\tGemini Neon (High)",
        "gemini-4-neon-xhigh\tGemini Neon (XHigh)",
        "gemini-4-neon-medium\tGemini Neon (Medium)",
        "gemini-4-neon-low\tGemini Neon (Low)",
        "gemini-4-carbon-medium\tGemini Carbon (Medium)",
        "gemini-4-carbon-high\tGemini Carbon (High)",
        "gemini-4-carbon-low\tGemini Carbon (Low)",
        "gemini-pro-orchestrator-neon\tOrchestrator (Neon)",
        "claude-opus-5-5-low\tClaude Opus 5.5 (Low)",
        "claude-opus-5-5-medium\tClaude Opus 5.5 (Medium)",
        "claude-opus-5-5-high\tClaude Opus 5.5 (High)",
      ].join("\n"),
    );

    expect(agyModels).toEqual([
      {
        id: "gemini-4-neon",
        name: "Gemini Neon",
        reasoningLevels: ["low", "medium", "high", "xhigh"],
        defaultReasoningLevel: "high",
      },
      {
        id: "gemini-4-carbon",
        name: "Gemini Carbon",
        reasoningLevels: ["low", "medium", "high"],
        defaultReasoningLevel: "medium",
      },
      {
        id: "gemini-pro-orchestrator-neon",
        name: "Orchestrator (Neon)",
        reasoningLevels: [],
      },
      {
        id: "claude-opus-5-5",
        name: "Claude Opus 5.5",
        reasoningLevels: ["low", "medium", "high"],
        defaultReasoningLevel: "medium",
      },
    ]);

    // 3. ACP thought_level 映射与向下钳位逻辑
    expect(mapAcpThoughtLevelValue("off")).toBeUndefined();
    expect(mapAcpThoughtLevelValue("minimal")).toBe("low");
    expect(mapAcpThoughtLevelValue("max")).toBe("xhigh");
    expect(mapAcpThoughtLevelValue("xhigh", ["low", "medium", "high"])).toBe("high");
    expect(mapAcpThoughtLevelValue("low", ["medium", "high"])).toBe("medium");

    // 4. 模拟 Claude Code CLI 端到端探测（auth status + stream-json initialize）
    const workDir = await mkdtemp(path.join(tmpdir(), "meowa-cli-probe-"));
    tempDirs.push(workDir);
    const mockClaudePath = path.join(workDir, "mock-claude.mjs");
    const mockClaudeArgvPath = path.join(workDir, "mock-claude-argv.json");
    await writeFile(
      mockClaudePath,
      [
        "import fs from 'node:fs';",
        "import readline from 'node:readline';",
        "const args = process.argv.slice(2);",
        "if (args[0] === 'auth' && args[1] === 'status') {",
        "  process.stdout.write(JSON.stringify({ loggedIn: true, email: 'dev@meowa.test' }) + '\\n');",
        "  process.exit(0);",
        "}",
        `fs.writeFileSync(${JSON.stringify(mockClaudeArgvPath)}, JSON.stringify(args));`,
        "const rl = readline.createInterface({ input: process.stdin });",
        "rl.on('line', (line) => {",
        "  const msg = JSON.parse(line);",
        "  if (msg.type === 'control_request' && msg.request?.subtype === 'initialize') {",
        "    process.stdout.write(JSON.stringify({",
        "      type: 'control_response',",
        "      response: {",
        "        subtype: 'success',",
        "        request_id: msg.request_id,",
        "        response: {",
        "          models: [",
        "            { value: 'opus', resolvedModel: 'claude-opus-5-6', displayName: 'Opus', description: 'Opus 5.6 · Flagship', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] },",
        "            { value: 'claude-fable-5-1[1m]', resolvedModel: 'claude-fable-5-1', displayName: 'Fable', description: 'Fable 5.1 · Long horizon', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] },",
        "          ],",
        "        },",
        "      },",
        "    }) + '\\n');",
        "  }",
        "});",
      ].join("\n"),
      "utf8",
    );

    const claudeProbe = await probeRuntimeAuthAndModels("claude-code-cli", {
      command: process.execPath,
      prefixArgs: [mockClaudePath],
      displayPath: mockClaudePath,
      source: "manual",
      version: "2.1.355",
    });
    expect(claudeProbe.authStatus).toBe("signed-in");
    expect(claudeProbe.accountLabel).toBe("dev@meowa.test");
    expect(claudeProbe.models.map((m) => m.name)).toEqual([
      "Claude Opus 5.6",
      "Claude Fable 5.1 (1M)",
    ]);
    const claudeProbeArgv = JSON.parse(await readFile(mockClaudeArgvPath, "utf8")) as string[];
    expect(claudeProbeArgv).toContain("--no-session-persistence");

    // 5. 模拟 Antigravity CLI 探测（已登录与未登录两种分支）及 AgentRuntimeManager 空档位透传
    const mockAgySignedIn = path.join(workDir, "mock-agy-in.mjs");
    await writeFile(
      mockAgySignedIn,
      [
        "#!/usr/bin/env node",
        "const args = process.argv.slice(2);",
        "if (args[0] === '--version') { console.log('1.6.4'); process.exit(0); }",
        "if (args[0] === 'models') {",
        "  process.stderr.write('Fetching available models...\\n');",
        "  process.stdout.write([",
        "    'gemini-4-neon-high\\tGemini Neon (High)',",
        "    'gemini-4-neon-xhigh\\tGemini Neon (XHigh)',",
        "    'gemini-4-carbon-medium\\tGemini Carbon (Medium)',",
        "    'gemini-pro-orchestrator-neon\\tOrchestrator (Neon)',",
        "  ].join('\\n') + '\\n');",
        "  process.exit(0);",
        "}",
      ].join("\n"),
      "utf8",
    );
    let mockAgyManualEntry = mockAgySignedIn;
    if (process.platform === "win32") {
      mockAgyManualEntry = path.join(workDir, "mock-agy-in.cmd");
      await writeFile(mockAgyManualEntry, '@"%~dp0\\mock-agy-in.mjs" %*\r\n', "utf8");
    } else {
      await chmod(mockAgySignedIn, 0o755);
    }

    const agyProbeIn = await probeRuntimeAuthAndModels("antigravity-cli", {
      command: process.execPath,
      prefixArgs: [mockAgySignedIn],
      displayPath: mockAgySignedIn,
      source: "manual",
      version: "1.6.4",
    });
    expect(agyProbeIn.authStatus).toBe("signed-in");
    expect(agyProbeIn.models.map((m) => m.id)).toEqual([
      "gemini-4-neon",
      "gemini-4-carbon",
      "gemini-pro-orchestrator-neon",
    ]);

    const mockAgySignedOut = path.join(workDir, "mock-agy-out.mjs");
    await writeFile(
      mockAgySignedOut,
      [
        "process.stderr.write('Error: Please sign in to view available models. Launch the CLI without arguments to sign in.\\n');",
        "process.exit(1);",
      ].join("\n"),
      "utf8",
    );
    const agyProbeOut = await probeRuntimeAuthAndModels("antigravity-cli", {
      command: process.execPath,
      prefixArgs: [mockAgySignedOut],
      displayPath: mockAgySignedOut,
      source: "manual",
      version: "1.6.4",
    });
    expect(agyProbeOut.authStatus).toBe("signed-out");

    // 确认 AgentRuntimeManager 保留显式空数组 reasoningLevels: [] 并标记 supportsReasoning=false
    const rtManager = new AgentRuntimeManager(workDir);
    await rtManager.load();
    await rtManager.updateRuntime("antigravity-cli", {
      enabled: true,
      manualPathOverride: mockAgyManualEntry,
    });
    // 禁用其余本机可能已安装的 CLI，避免干扰断言
    await rtManager.updateRuntime("claude-code-cli", { enabled: false });
    await rtManager.updateRuntime("codex-cli", { enabled: false });
    await rtManager.updateRuntime("opencode-cli", { enabled: false });
    const enabledModels = await rtManager.listEnabledModels();
    const orch = enabledModels.find((m) => m.id === "gemini-pro-orchestrator-neon");
    expect(orch?.supportsReasoning).toBe(false);
    expect(orch?.reasoningLevels).toEqual([]);
    const neon = enabledModels.find((m) => m.id === "gemini-4-neon");
    expect(neon?.supportsReasoning).toBe(true);
    expect(neon?.reasoningLevels).toEqual(["high", "xhigh"]);
  });

  it("Antigravity ACP 驱动：下发 session/set_config_option 切换模型与思考档位，并兼容无 thought_level 及旧版 set_model", async () => {
    const workDir = await mkdtemp(path.join(tmpdir(), "meowa-acp-model-"));
    const wsDir = await mkdtemp(path.join(tmpdir(), "meowa-acp-ws-"));
    tempDirs.push(workDir, wsDir);

    const logPath = path.join(workDir, "acp-calls.json");
    const mockAcpPath = path.join(workDir, "mock-acp.mjs");
    await writeFile(
      mockAcpPath,
      [
        "import fs from 'node:fs';",
        "import readline from 'node:readline';",
        "const calls = [];",
        "const legacyOnly = process.env.MOCK_ACP_LEGACY === '1';",
        "const baseModelOpt = {",
        "  id: 'model', category: 'model', type: 'select', currentValue: 'gemini-4-neon',",
        "  options: [",
        "    { value: 'gemini-4-neon', name: 'Gemini Neon' },",
        "    { value: 'gemini-4-carbon', name: 'Gemini Carbon' },",
        "    { value: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' },",
        "  ],",
        "};",
        "const rl = readline.createInterface({ input: process.stdin });",
        "const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');",
        "rl.on('line', (line) => {",
        "  const msg = JSON.parse(line);",
        "  calls.push({ method: msg.method, params: msg.params });",
        "  if (msg.method === 'initialize') {",
        "    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true }, loadSession: true } } });",
        "  } else if (msg.method === 'session/new') {",
        "    if (legacyOnly) {",
        "      send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'acp_legacy_1', models: { currentModelId: 'gemini-4-neon-high', availableModels: [{ modelId: 'gemini-4-neon-high' }, { modelId: 'gemini-4-neon-xhigh' }] } } });",
        "    } else {",
        "      send({ jsonrpc: '2.0', id: msg.id, result: {",
        "        sessionId: 'acp_sess_1',",
        "        configOptions: [",
        "          baseModelOpt,",
        "          { id: 'thought_level', category: 'thought_level', type: 'select', currentValue: 'high', options: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }, { value: 'xhigh' }] },",
        "        ],",
        "      } });",
        "    }",
        "  } else if (msg.method === 'session/set_config_option') {",
        "    const { configId, value } = msg.params;",
        "    if (configId === 'model' && value === 'gemini-4-carbon') {",
        "      send({ jsonrpc: '2.0', id: msg.id, result: { configOptions: [{ ...baseModelOpt, currentValue: 'gemini-4-carbon' }, { id: 'thought_level', category: 'thought_level', type: 'select', currentValue: 'high', options: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }] }] } });",
        "    } else if (configId === 'model' && value === 'gemini-pro-orchestrator-neon') {",
        "      send({ jsonrpc: '2.0', id: msg.id, result: { configOptions: [{ ...baseModelOpt, currentValue: 'gemini-pro-orchestrator-neon' }] } });",
        "    } else {",
        "      send({ jsonrpc: '2.0', id: msg.id, result: { configOptions: [] } });",
        "    }",
        "  } else if (msg.method === 'session/set_model') {",
        "    send({ jsonrpc: '2.0', id: msg.id, result: {} });",
        "  } else if (msg.method === 'session/prompt') {",
        "    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: msg.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'acp-ok' } } } });",
        `    fs.writeFileSync(${JSON.stringify(logPath)}, JSON.stringify(calls));`,
        "    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });",
        "  }",
        "});",
      ].join("\n"),
      "utf8",
    );

    const fakeProject = {
      id: "proj-acp-model",
      name: "AcpModelGame",
      workspacePath: wsDir,
      storagePath: workDir,
      engineKind: "web" as const,
      origin: "opened" as const,
      trustedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const runCase = async (
      modelId: string,
      reasoningLevel: "off" | "medium" | "xhigh",
      legacyOnly = false,
    ) => {
      const chunks: string[] = [];
      await runNativeCliTurn({
        runtimeId: "antigravity-cli",
        executable: {
          command: process.execPath,
          prefixArgs: [mockAcpPath],
          displayPath: mockAcpPath,
          source: "manual",
          version: "1.6.4",
        },
        project: fakeProject,
        envOverrides: legacyOnly ? { MOCK_ACP_LEGACY: "1" } : undefined,
        prompt: "hi",
        mode: "full-access",
        modelId,
        reasoningLevel,
        mcpHttpEndpoint: "http://127.0.0.1:43210/mcp/session/test",
        mcpSessionToken: "test-token",
        signal: new AbortController().signal,
        onTextDelta: (d) => chunks.push(d),
        onThinkingDelta: () => {},
        onToolStart: () => {},
        onToolEnd: () => {},
      });
      expect(chunks.join("")).toBe("acp-ok");
      return JSON.parse(await readFile(logPath, "utf8")) as Array<{
        method: string;
        params?: Record<string, unknown>;
      }>;
    };

    // 场景 1：切到 gemini-4-carbon + medium -> 依次发 model 与 thought_level
    const callsCarbon = await runCase("gemini-4-carbon", "medium");
    expect(
      callsCarbon
        .filter((c) => c.method === "session/set_config_option")
        .map((c) => ({ configId: c.params?.configId, value: c.params?.value })),
    ).toEqual([
      { configId: "model", value: "gemini-4-carbon" },
      { configId: "thought_level", value: "medium" },
    ]);

    // 场景 2：切到 Orchestrator (Neon) -> 不支持 thought_level，仅发 model 不发 thought_level
    const callsOrch = await runCase("gemini-pro-orchestrator-neon", "xhigh");
    expect(
      callsOrch
        .filter((c) => c.method === "session/set_config_option")
        .map((c) => ({ configId: c.params?.configId, value: c.params?.value })),
    ).toEqual([{ configId: "model", value: "gemini-pro-orchestrator-neon" }]);

    // 场景 3：仅支持旧版 models.availableModels 的 ACP 服务端 -> 回退调用 session/set_model 传组合 ID
    const callsLegacy = await runCase("gemini-4-neon", "xhigh", true);
    expect(callsLegacy.filter((c) => c.method === "session/set_config_option")).toHaveLength(0);
    expect(
      callsLegacy
        .filter((c) => c.method === "session/set_model")
        .map((c) => c.params?.modelId),
    ).toEqual(["gemini-4-neon-xhigh"]);
  });
});
