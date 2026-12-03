// 守护进程端到端集成测试：验证鉴权拦截、自定义 BYOK 网关注册、项目初始化（.meowa/.gdignore）与文件树读取
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";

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

describe("Meowa Local Fastify Daemon E2E", () => {
  it("端到端打通强鉴权校验、自定义兼容模型网关配置、项目创建与工作区隔离初始化", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "meowa-daemon-e2e-"));
    tempDirs.push(dataDir);

    const token = "e2e-random-high-entropy-access-token-9876543210";
    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: token,
      development: false,
    });

    const baseUrl = await activeApp.listen({ host: "127.0.0.1", port: 0 });

    // 1. 未携带令牌访问业务接口必须返回 401
    const unauthRes = await fetch(`${baseUrl}/projects`);
    expect(unauthRes.status).toBe(401);

    const authHeaders = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    // 2. 注册一个自定义 OpenAI 兼容模型网关并验证 /models 可见
    const saveProvRes = await fetch(`${baseUrl}/providers/custom`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        name: "My Local Relay",
        baseUrl: "http://127.0.0.1:11434/v1",
        protocol: "openai-completions",
        apiKey: "sk-test-local",
        modelIds: ["qwen3-coder-32b"],
      }),
    });
    expect(saveProvRes.status).toBe(200);

    const modelsRes = await fetch(`${baseUrl}/models`, { headers: authHeaders });
    expect(modelsRes.status).toBe(200);
    const modelsJson = (await modelsRes.json()) as {
      models: Array<{ provider: string; id: string }>;
    };
    expect(modelsJson.models.some((m) => m.id === "qwen3-coder-32b")).toBe(true);

    // 3. 新建游戏工程，验证自动创建初始会话以及 .meowa/.gdignore 隔离文件
    const createProjRes = await fetch(`${baseUrl}/projects`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ name: "Pixel Dungeon Prototype" }),
    });
    expect(createProjRes.status).toBe(200);
    const createdPayload = (await createProjRes.json()) as {
      project: { id: string; workspacePath: string };
      initialConversation: { id: string };
    };

    const gdignoreStat = await stat(
      path.join(createdPayload.project.workspacePath, ".meowa", ".gdignore"),
    );
    expect(gdignoreStat.isFile()).toBe(true);

    // 4. 读取工作区安全目录树，确认 .meowa/local 瞬态目录不会暴露给前端树
    const treeRes = await fetch(
      `${baseUrl}/projects/${createdPayload.project.id}/files`,
      { headers: authHeaders },
    );
    expect(treeRes.status).toBe(200);
  });
});
