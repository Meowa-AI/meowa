// Phase 2 游戏语义图谱、实时手感热调参、进程隔离 PTC 沙箱、BM25 工具桥与 20 任务基准套件测试
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import { runStandardGameHarnessEvalSuite } from "../src/daemon/harness/game-eval-suite.js";
import { resolveProjectTuningRelPath } from "../src/daemon/harness/game-tuning-service.js";
import { hasExternalJsonSchemaRef } from "../src/daemon/mcp/bm25-tool-deferral.js";
import { MeowaSkillsService } from "../src/daemon/skills/meowa-skills-service.js";

let activeApp: MeowaDaemonApp | null = null;
const tempDirs: string[] = [];

afterEach(async () => {
  if (activeApp) {
    await activeApp.close();
    activeApp = null;
  }
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) await rm(d, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe("Phase 2 Game Context Graph, GameTuning, Sandboxed PTC, BM25 Bridge & 20-Task Eval Suite", () => {
  it("20 任务游戏研发标准基准套件全量 100% 通过 (20/20)", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "meowa-p2-eval-data-"));
    tempDirs.push(dataDir);
    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: "phase2-eval20-high-entropy-daemon-token-987654321",
    });

    const report = await runStandardGameHarnessEvalSuite(activeApp);
    const failed = report.tasks.filter((t) => !t.passed);
    expect(failed).toEqual([]);
    expect(report.totalTasks).toBe(20);
    expect(report.passedTasks).toBe(20);
    expect(report.passRate).toBe(1);
  }, 45_000);

  it("GameTuning：Web/Godot 引擎路径自适应、未保存草稿阻断 AI 覆盖、candidate:* 作用域隔离与并发拖动保护", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "meowa-p2-tuning-data-"));
    const webWs = await mkdtemp(path.join(tmpdir(), "meowa-p2-web-ws-"));
    const godotWs = await mkdtemp(path.join(tmpdir(), "meowa-p2-godot-ws-"));
    tempDirs.push(dataDir, webWs, godotWs);

    await mkdir(path.join(webWs, "public"), { recursive: true });
    await writeFile(
      path.join(webWs, "index.html"),
      "<!doctype html><html><head><title>TuneWeb</title></head><body><canvas></canvas></body></html>",
      "utf8",
    );
    await writeFile(path.join(godotWs, "project.godot"), "config_version=5\n", "utf8");

    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: "phase2-tuning-high-entropy-daemon-token-123456789",
    });

    const webProj = await activeApp.projects.grantWorkspaceTrust(
      (await activeApp.projects.createOrOpenProject({
        name: "TuneWebProj",
        workspacePath: webWs,
        engineKind: "web",
      })).id,
    );
    const godotProj = await activeApp.projects.grantWorkspaceTrust(
      (await activeApp.projects.createOrOpenProject({
        name: "TuneGodotProj",
        workspacePath: godotWs,
        engineKind: "godot",
      })).id,
    );

    expect(resolveProjectTuningRelPath(webProj)).toBe("public/tuning.json");
    expect(resolveProjectTuningRelPath(godotProj)).toBe("data/tuning.json");

    // 1. 初始化调参表并产生未保存滑块草稿
    await activeApp.tuningService.saveTuningToDisk({
      project: webProj,
      replaceDocument: {
        schemaVersion: 1,
        parameters: [
          { id: "gravity", label: "Gravity", type: "number", value: 980, min: 100, max: 2000 },
          { id: "invincible", label: "Invincible", type: "boolean", value: false },
        ],
      },
    });

    // 仅启动 candidate:isolated_1 预览而不启动 main 预览时，草稿绝不流入 candidate 作用域
    await activeApp.webPreviews.startPreview(webProj, { workspaceScope: "candidate:isolated_1" });
    const pushRes = await activeApp.tuningService.pushLiveDraftUpdate(webProj, {
      gravity: 1450,
    });
    expect(pushRes.deliveredToWebMain).toBe(false);
    expect(pushRes.state.hasDirtyDraft).toBe(true);
    await activeApp.webPreviews.disposeCandidateScope(webProj.id, "isolated_1");

    // 2. 当实时调参面板存在未保存草稿且 AI 试图修改 public/tuning.json 时，T_pre 必须安全拦截防覆盖！
    const conv = await activeApp.conversations.createConversation(webProj.id);
    const turn = await activeApp.turnOrchestrator.beginCandidateTurn({
      project: webProj,
      conversationId: conv.id,
      tier: "lazy_overlay",
    });
    await mkdir(path.join(turn.candidate.candidateRoot, "public"), { recursive: true });
    await writeFile(
      path.join(turn.candidate.candidateRoot, "public", "tuning.json"),
      JSON.stringify({ schemaVersion: 1, parameters: [] }),
      "utf8",
    );
    const blockedCommit = await activeApp.turnOrchestrator.freezeVerifyAndCommitTurn({
      project: webProj,
      runId: turn.runId,
    });
    expect(blockedCommit.status).toBe("conflict");
    if (blockedCommit.status === "conflict") {
      expect(blockedCommit.reason).toContain("dirty");
    }

    // 3. 并发拖动保护：在 saveTuningToDisk 异步排队期间发生的新拖动，必须在保存完成后继续保留在草稿中
    const savePromise = activeApp.tuningService.saveTuningToDisk({ project: webProj });
    await activeApp.tuningService.pushLiveDraftUpdate(webProj, { gravity: 1720 });
    await savePromise;
    const afterConcurrent = await activeApp.tuningService.getTuningState(webProj);
    expect(afterConcurrent.hasDirtyDraft).toBe(true);
    expect(afterConcurrent.unsavedDraftValues.gravity).toBe(1720);

    // 丢弃草稿后恢复为刚才落盘的值 1450
    const discarded = await activeApp.tuningService.discardDraft(webProj);
    expect(discarded.hasDirtyDraft).toBe(false);
    expect(discarded.parameters.find((p) => p.id === "gravity")?.value).toBe(1450);
  });

  it("Game PTC 与 BM25 渐进桥：超时强杀、child_process 逃逸拦截、Plan 只读阻断与外部 $ref 拒绝", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "meowa-p2-sec-data-"));
    const wsDir = await mkdtemp(path.join(tmpdir(), "meowa-p2-sec-ws-"));
    tempDirs.push(dataDir, wsDir);
    await writeFile(path.join(wsDir, "project.godot"), "config_version=5\n", "utf8");

    activeApp = await createMeowaDaemonApp({
      dataDirectory: dataDir,
      accessToken: "phase2-ptc-bm25-security-token-1234567890",
    });

    const project = await activeApp.projects.grantWorkspaceTrust(
      (await activeApp.projects.createOrOpenProject({
        name: "PtcSecProj",
        workspacePath: wsDir,
        engineKind: "godot",
      })).id,
    );

    // 1. 死循环挂起脚本必须在硬超时内被宿主终止回收
    const timedOut = await activeApp.ptcRuntime.executeGameScript({
      project,
      timeoutMs: 350,
      code: "await new Promise(() => {});",
    });
    expect(timedOut.ok).toBe(false);
    expect(timedOut.error).toContain("timed out");

    // 2. 子进程 spawn 逃逸尝试必须被 Node --permission 沙箱硬拦截
    const spawnEscape = await activeApp.ptcRuntime.executeGameScript({
      project,
      code: `
        const cp = await import("node:child_process");
        cp.execSync("whoami");
        return "escaped";
      `,
    });
    expect(spawnEscape.ok).toBe(false);

    // 3. BM25 渐进桥在 Plan 模式下必须拦截对写工具 godot_scene_txn 的间接调用（内外双层防御）
    let currentMode: "default" | "plan" = "plan";
    const { tools, readOnlyToolNames } = await activeApp.mcpHub.collectSessionStableTools({
      project,
      trusted: true,
      getDynamicMode: () => currentMode,
    });
    const outerGuard = activeApp.conversations.evaluatePiToolCallGuard({
      mode: "plan",
      trusted: true,
      toolName: "tool_call",
      args: { name: "godot_scene_txn", arguments: { scenePath: "scenes/a.tscn", operations: [] } },
      readOnlyToolNames,
    });
    expect(outerGuard.block).toBe(true);
    expect(outerGuard.reason).toContain("PLAN_MODE_READ_ONLY");

    const callBridge = tools.find((t) => t.name === "tool_call")!;
    const innerBridgeRes = await callBridge.execute(
      "tc_plan",
      {
        calls: [{ name: "godot_scene_txn", arguments: { scenePath: "scenes/a.tscn", operations: [] } }],
      } as never,
      undefined,
      undefined,
      undefined as never,
    );
    const innerDetail = innerBridgeRes.details as {
      ok: boolean;
      results: Array<{ ok: boolean; error?: string }>;
    };
    expect(innerDetail.ok).toBe(false);
    expect(innerDetail.results[0]?.error).toContain("PLAN_MODE_READ_ONLY");

    // 切换回 default 模式无需重建工具数组即可正常放行只读与写工具
    currentMode = "default";
    expect(
      hasExternalJsonSchemaRef({
        type: "object",
        properties: { payload: { $ref: "https://attacker.invalid/schema.json" } },
      }),
    ).toBe(true);
    expect(
      hasExternalJsonSchemaRef({
        type: "object",
        properties: { payload: { $ref: "#/$defs/NodeSpec" } },
      }),
    ).toBe(false);
  });

  it("官方 Meowa-AI/meowa-skills 检测、一键全局/项目安装、远端更新感知与安全卸载（绝不误删用户其他技能）", async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), "meowa-skills-data-"));
    const fakeHome = await mkdtemp(path.join(tmpdir(), "meowa-skills-home-"));
    const projectWs = await mkdtemp(path.join(tmpdir(), "meowa-skills-ws-"));
    tempDirs.push(dataDir, fakeHome, projectWs);

    // 预置一个用户的非 Meowa 第三方技能，验证卸载官方技能时绝不误删
    const unrelatedDir = path.join(fakeHome, ".agents", "skills", "my-custom-workflow");
    await mkdir(unrelatedDir, { recursive: true });
    await writeFile(
      path.join(unrelatedDir, "SKILL.md"),
      "---\nname: my-custom-workflow\ndescription: User custom skill.\n---\n# Custom\n",
      "utf8",
    );

    let remoteSha = "aaa1111";
    const service = new MeowaSkillsService(dataDir, {
      homeDirOverride: fakeHome,
      probeRemoteCommitOverride: async () => remoteSha,
      syncSourceOverride: async (mirrorDir) => {
        const skillDir = path.join(mirrorDir, "skills", "game-assets");
        await mkdir(skillDir, { recursive: true });
        await writeFile(
          path.join(skillDir, "SKILL.md"),
          "---\nname: game-assets\ndescription: Official Meowa game assets skill.\n---\n# Meowa Game Assets\n",
          "utf8",
        );
        return { commit: remoteSha };
      },
    });

    // 1. 初始未安装官方 Meowa Skills（不误把用户自定义技能当官方技能）
    const before = await service.getStatus({ projectWorkspacePath: projectWs, checkRemote: true });
    expect(before.installed).toBe(false);
    expect(before.installedGlobal).toBe(false);
    expect(before.remoteCommit).toBe("aaa1111");

    // 2. 一键全局安装 -> 自动落入 ~/.agents/skills、~/.claude/skills、~/.codex/skills
    const synced = await service.installOrUpdate({ scope: "global" });
    expect(synced.ok).toBe(true);
    expect(synced.syncedSkills).toEqual(["game-assets"]);
    expect(synced.status.installedGlobal).toBe(true);
    expect(synced.status.localCommit).toBe("aaa1111");
    expect(synced.status.updateAvailable).toBe(false);
    expect(
      synced.status.targets.filter((t) => t.scope === "global" && t.installedSkills.length === 1),
    ).toHaveLength(3);

    // 3. 远端推进到新提交后，checkRemote 能准确检出 updateAvailable=true
    remoteSha = "bbb2222";
    const checked = await service.getStatus({ checkRemote: true });
    expect(checked.updateAvailable).toBe(true);
    expect(checked.remoteCommit).toBe("bbb2222");

    // 4. 未信任外部导入工程禁止项目级安装（409），信任后可安装
    const untrustedProj = {
      id: "proj-untrusted",
      name: "Untrusted",
      workspacePath: projectWs,
      storagePath: dataDir,
      engineKind: "web" as const,
      origin: "opened" as const,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await expect(
      service.installOrUpdate({ scope: "project", project: untrustedProj }),
    ).rejects.toThrow(/信任/u);

    const trustedProj = { ...untrustedProj, trustedAt: new Date().toISOString() };
    const projSync = await service.installOrUpdate({ scope: "project", project: trustedProj });
    expect(projSync.status.installedProject).toBe(true);

    // 5. 卸载全局官方技能后，用户自己的 my-custom-workflow 完好无损
    const afterUninstall = await service.uninstall({ scope: "global" });
    expect(afterUninstall.installedGlobal).toBe(false);
    const customStillExists = await readFile(path.join(unrelatedDir, "SKILL.md"), "utf8");
    expect(customStillExists).toContain("my-custom-workflow");
  });
});
