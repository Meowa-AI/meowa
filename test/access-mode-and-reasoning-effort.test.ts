// 权限访问模式（请求审查 vs 完全访问）与思考强度选择全链路测试
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import { AgentApprovalBroker } from "../src/daemon/agent/approval-broker.js";
import {
  clampToPiThinkingLevel,
  findMutatingToolTarget,
} from "../src/daemon/agent/conversation-service.js";
import { parseCodexModelCatalogEntry } from "../src/daemon/agent-runtimes/discovery.js";
import {
  mapClaudeEffortFlag,
  mapCodexEffortValue,
} from "../src/daemon/agent-runtimes/drivers.js";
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
});
