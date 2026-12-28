// P1 精简工作台全链路回归测试：
// 覆盖纯 JS/TS 内嵌终端（含未信任拦截、密钥环境剥离、SSE 实时推流、中断与回收）、
// 原生 Git 状态/Diff/暂存/丢弃/提交与路径越界拦截、过滤 .gitignore 的防抖文件监听，
// 以及会话重命名/删除、/compact 上下文压缩与移除死工具 recall_image。

import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import type { RuntimeSseEvent } from "../src/shared/contracts.js";
import type { GitFileDiffResponse, GitStatusSnapshot } from "../src/shared/git.js";
import type { TerminalSessionDetail } from "../src/shared/terminal.js";

const execFileAsync = promisify(execFile);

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

describe("P1 内嵌终端、原生 Git Diff 审阅、防抖文件监听与会话管理回归测试", () => {
  it("内嵌终端：未信任外部工程 409 拦截；信任后可持久运行命令、剥离敏感环境变量、通过 SSE 推流并安全回收", async () => {
    const dataDir = await makeTempDir("meowa-p1-term-data-");
    const wsDir = await makeTempDir("meowa-p1-term-ws-");
    const token = "p1-terminal-high-entropy-test-token-123456";

    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: token,
    });
    const addr = await activeApp.listen({ host: "127.0.0.1", port: 0 });
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    // 1. 外部导入非空目录默认处于未信任状态，必须 409 拦截终端创建
    await writeFile(path.join(wsDir, "package.json"), '{"name":"external-game"}\n', "utf8");
    const opened = await activeApp.projects.createOrOpenProject({
      name: "UntrustedTermProj",
      workspacePath: wsDir,
      engineKind: "web",
    });
    const blockedRes = await fetch(`${addr}/projects/${opened.id}/terminal/sessions`, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    expect(blockedRes.status).toBe(409);

    // 2. 显式信任后可创建持久终端并实时通过 SSE 收到 stdout
    await activeApp.projects.grantWorkspaceTrust(opened.id);
    const sseChunks: string[] = [];
    const unsub = activeApp.events.subscribe(({ event }) => {
      if (event.type === "terminal.output" && event.projectId === opened.id) {
        sseChunks.push(event.chunk);
      }
    });

    const createRes = await fetch(`${addr}/projects/${opened.id}/terminal/sessions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ title: "Dev Shell" }),
    });
    expect(createRes.status).toBe(200);
    const { session } = (await createRes.json()) as { session: TerminalSessionDetail };
    expect(session.status).toBe("running");

    // 校验命令输出且敏感环境变量（MEOWA_DAEMON_TOKEN / ELECTRON_RUN_AS_NODE）已彻底剥离
    const cmd =
      process.platform === "win32"
        ? 'Write-Output "MEOWA_TERM_OK_42:$($env:MEOWA_DAEMON_TOKEN):$($env:ELECTRON_RUN_AS_NODE)"'
        : 'printf "MEOWA_TERM_OK_42:%s:%s\\n" "$MEOWA_DAEMON_TOKEN" "$ELECTRON_RUN_AS_NODE"';
    const sendRes = await fetch(
      `${addr}/projects/${opened.id}/terminal/sessions/${session.id}/input`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ command: cmd }),
      },
    );
    expect(sendRes.status).toBe(200);

    // 等待命令回显出现在 SSE 流与缓冲区中
    let matched = false;
    for (let i = 0; i < 60; i += 1) {
      if (sseChunks.join("").includes("MEOWA_TERM_OK_42::")) {
        matched = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(matched).toBe(true);

    const detailRes = await fetch(
      `${addr}/projects/${opened.id}/terminal/sessions/${session.id}`,
      { headers },
    );
    expect(detailRes.status).toBe(200);
    const detailBody = (await detailRes.json()) as { session: TerminalSessionDetail };
    expect(detailBody.session.buffer).toContain("MEOWA_TERM_OK_42::");

    // 清屏与中断恢复
    const clearRes = await fetch(
      `${addr}/projects/${opened.id}/terminal/sessions/${session.id}/clear`,
      { method: "POST", headers, body: JSON.stringify({}) },
    );
    expect(clearRes.status).toBe(200);
    const afterClear = (await (
      await fetch(`${addr}/projects/${opened.id}/terminal/sessions/${session.id}`, { headers })
    ).json()) as { session: TerminalSessionDetail };
    expect(afterClear.session.buffer).toBe("");

    const closeRes = await fetch(
      `${addr}/projects/${opened.id}/terminal/sessions/${session.id}`,
      { method: "DELETE", headers: { Authorization: `Bearer ${token}` } },
    );
    expect(closeRes.status).toBe(200);
    expect(((await closeRes.json()) as { closed: boolean }).closed).toBe(true);
    unsub();
  });

  it("原生 Git 服务：支持初始化、未跟踪文件合成 Diff、路径越界拦截、暂存、多行提交与单文件丢弃", async () => {
    const dataDir = await makeTempDir("meowa-p1-git-data-");
    const wsDir = await makeTempDir("meowa-p1-git-ws-");
    const token = "p1-git-high-entropy-test-token-1234567890";

    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: token,
    });
    const addr = await activeApp.listen({ host: "127.0.0.1", port: 0 });
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    const opened = await activeApp.projects.createOrOpenProject({
      name: "GitReviewGame",
      workspacePath: wsDir,
      engineKind: "web",
    });
    await activeApp.projects.grantWorkspaceTrust(opened.id);

    // 1. 初始非 Git 目录返回 isGitRepo=false
    const beforeInit = (await (
      await fetch(`${addr}/projects/${opened.id}/git/status`, { headers })
    ).json()) as GitStatusSnapshot;
    expect(beforeInit.gitAvailable).toBe(true);
    expect(beforeInit.isGitRepo).toBe(false);

    // 2. 初始化仓库并配置本地测试作者（避免无全局 git user 报错）
    const initRes = await fetch(`${addr}/projects/${opened.id}/git/init`, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    expect(initRes.status).toBe(200);
    await execFileAsync("git", ["config", "user.name", "Meowa Test"], { cwd: wsDir, windowsHide: true });
    await execFileAsync("git", ["config", "user.email", "test@meowa.local"], { cwd: wsDir, windowsHide: true });

    // 3. 新建未跟踪文件，验证状态识别与合成 Unified Diff
    await mkdir(path.join(wsDir, "src"), { recursive: true });
    await writeFile(path.join(wsDir, "src", "player.ts"), "export const hp = 100;\n", "utf8");

    const untrackedStatus = (await (
      await fetch(`${addr}/projects/${opened.id}/git/status`, { headers })
    ).json()) as GitStatusSnapshot;
    expect(untrackedStatus.isGitRepo).toBe(true);
    expect(untrackedStatus.untracked.map((e) => e.path)).toContain("src/player.ts");

    const untrackedDiff = (await (
      await fetch(
        `${addr}/projects/${opened.id}/git/diff?path=${encodeURIComponent("src/player.ts")}&staged=0`,
        { headers },
      )
    ).json()) as GitFileDiffResponse;
    expect(untrackedDiff.isUntracked).toBe(true);
    expect(untrackedDiff.additions).toBeGreaterThanOrEqual(1);
    expect(untrackedDiff.diff).toContain("+export const hp = 100;");

    // 4. 越界路径与 .git 内部路径必须 400 拒绝
    const traversalRes = await fetch(
      `${addr}/projects/${opened.id}/git/diff?path=${encodeURIComponent("../secret.txt")}`,
      { headers },
    );
    expect(traversalRes.status).toBe(400);
    const dotGitRes = await fetch(
      `${addr}/projects/${opened.id}/git/diff?path=${encodeURIComponent(".git/config")}`,
      { headers },
    );
    expect(dotGitRes.status).toBe(400);

    // 5. 暂存并提交多行提交信息
    const stageRes = await fetch(`${addr}/projects/${opened.id}/git/stage`, {
      method: "POST",
      headers,
      body: JSON.stringify({ paths: ["src/player.ts"] }),
    });
    expect(stageRes.status).toBe(200);
    const stagedSnap = (await stageRes.json()) as GitStatusSnapshot;
    expect(stagedSnap.staged.map((e) => e.path)).toContain("src/player.ts");

    const commitRes = await fetch(`${addr}/projects/${opened.id}/git/commit`, {
      method: "POST",
      headers,
      body: JSON.stringify({ message: "feat(game): add player hp\n\n初始化玩家生命值" }),
    });
    expect(commitRes.status).toBe(200);
    const commitBody = (await commitRes.json()) as {
      ok: boolean;
      commitHash: string;
      status: GitStatusSnapshot;
    };
    expect(commitBody.ok).toBe(true);
    expect(commitBody.commitHash.length).toBeGreaterThanOrEqual(4);
    expect(commitBody.status.staged).toHaveLength(0);
    expect(commitBody.status.untracked.map((e) => e.path)).not.toContain("src/player.ts");

    // 6. 修改已提交文件 -> 读取真实 Diff -> 单文件丢弃还原内容
    await writeFile(path.join(wsDir, "src", "player.ts"), "export const hp = 250;\n", "utf8");
    const modDiff = (await (
      await fetch(
        `${addr}/projects/${opened.id}/git/diff?path=${encodeURIComponent("src/player.ts")}&staged=0`,
        { headers },
      )
    ).json()) as GitFileDiffResponse;
    expect(modDiff.additions).toBe(1);
    expect(modDiff.deletions).toBe(1);
    expect(modDiff.diff).toContain("-export const hp = 100;");
    expect(modDiff.diff).toContain("+export const hp = 250;");

    const discardRes = await fetch(`${addr}/projects/${opened.id}/git/discard`, {
      method: "POST",
      headers,
      body: JSON.stringify({ path: "src/player.ts", untracked: false }),
    });
    expect(discardRes.status).toBe(200);
    expect(
      (await readFile(path.join(wsDir, "src", "player.ts"), "utf8")).replace(/\r\n/gu, "\n"),
    ).toBe("export const hp = 100;\n");
  });

  it("轻量防抖文件监听：跳过 .gitignore 与 node_modules，真实源码修改触发 workspace.changed", async () => {
    const dataDir = await makeTempDir("meowa-p1-watch-data-");
    const wsDir = await makeTempDir("meowa-p1-watch-ws-");
    await writeFile(path.join(wsDir, ".gitignore"), "scratch/\n", "utf8");
    await mkdir(path.join(wsDir, "scratch"), { recursive: true });
    await mkdir(path.join(wsDir, "node_modules", "pkg"), { recursive: true });
    await mkdir(path.join(wsDir, "src"), { recursive: true });

    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: "p1-watch-high-entropy-test-token-12345678",
    });
    const project = await activeApp.projects.createOrOpenProject({
      name: "WatchGame",
      workspacePath: wsDir,
      engineKind: "web",
    });

    const watchedEvents: Array<Extract<RuntimeSseEvent, { type: "workspace.changed" }>> = [];
    const unsub = activeApp.events.subscribe(({ event }) => {
      if (
        event.type === "workspace.changed" &&
        event.projectId === project.id &&
        event.reason === "external-watch"
      ) {
        watchedEvents.push(event);
      }
    });

    activeApp.fileWatcher.ensureWatching(project);
    await new Promise((r) => setTimeout(r, 150));

    // 写入被忽略目录不应触发事件
    await writeFile(path.join(wsDir, "scratch", "huge.bin"), "ignored", "utf8");
    await writeFile(path.join(wsDir, "node_modules", "pkg", "index.js"), "module.exports={};", "utf8");
    await new Promise((r) => setTimeout(r, 600));
    expect(watchedEvents).toHaveLength(0);

    // 写入真实工作区文件应在防抖窗口后触发 external-watch 事件
    await writeFile(path.join(wsDir, "src", "level.ts"), "export const level = 1;\n", "utf8");
    let sawLevel = false;
    for (let i = 0; i < 30; i += 1) {
      if (watchedEvents.some((e) => e.paths.some((p) => p.includes("level.ts")))) {
        sawLevel = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(sawLevel).toBe(true);
    unsub();
  });

  it("会话重命名/删除、/compact 上下文压缩、contextWindow 估算与死工具 recall_image 摘除", async () => {
    const dataDir = await makeTempDir("meowa-p1-conv-data-");
    const wsDir = await makeTempDir("meowa-p1-conv-ws-");
    const token = "p1-conv-high-entropy-test-token-123456789";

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
      name: "ConvCrudGame",
      workspacePath: wsDir,
      engineKind: "godot",
    });
    const trusted = await activeApp.projects.grantWorkspaceTrust(project.id);

    // 1. 校验死工具 recall_image 已从 MCP 注册表彻底摘除
    const tools = await activeApp.mcpHub.collectProjectTools(trusted, "default");
    expect(tools.some((t) => t.name === "recall_image")).toBe(false);

    // 2. 创建会话并验证 contextWindow 与重命名
    const conv = await activeApp.conversations.createConversation(trusted.id, {
      title: "Original Title",
      model: { provider: "codex-cli", id: "gpt-6.3-astra" },
    });
    expect(conv.contextWindow).toBe(272_000);

    const renameRes = await fetch(
      `${addr}/projects/${trusted.id}/conversations/${conv.id}`,
      {
        method: "PATCH",
        headers,
        body: JSON.stringify({ title: "Boss Fight Tuning" }),
      },
    );
    expect(renameRes.status).toBe(200);
    const renamed = (await renameRes.json()) as { conversation: { title: string } };
    expect(renamed.conversation.title).toBe("Boss Fight Tuning");

    // 3. 执行 /compact 上下文压缩
    const compactRes = await fetch(
      `${addr}/projects/${trusted.id}/conversations/${conv.id}/compact`,
      { method: "POST", headers, body: JSON.stringify({}) },
    );
    expect(compactRes.status).toBe(200);
    const compacted = (await compactRes.json()) as {
      conversation: { items: Array<{ type: string; text?: string }> };
      summary: string;
    };
    expect(compacted.summary).toContain("Compacted Conversation Context");
    expect(compacted.conversation.items.some((i) => i.type === "assistantMessage")).toBe(true);

    // 4. 删除会话后列表清空（DELETE 无正文不附带 Content-Type: application/json）
    const delRes = await fetch(
      `${addr}/projects/${trusted.id}/conversations/${conv.id}`,
      { method: "DELETE", headers: { Authorization: `Bearer ${token}` } },
    );
    expect(delRes.status).toBe(200);
    expect(((await delRes.json()) as { deleted: boolean }).deleted).toBe(true);
    const remaining = await activeApp.conversations.listConversations(trusted.id);
    expect(remaining).toHaveLength(0);
  });
});
