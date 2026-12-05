// Phase 1 单写者可恢复事务闭环、NTFS 三级候选物化、authorizedHead 并集终核与四步 Undo 全景验收测试矩阵
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import {
  classifyChangedSetVerificationRoute,
  evaluateVerificationStopGate,
  hasMaskedExitCodePipe,
} from "../src/daemon/harness/game-turn-orchestrator.js";
import {
  capturePosixDirectoryChain,
  verifyPosixDirectoryChain,
} from "../src/daemon/infra/safe-fs.js";

let activeApp: MeowaDaemonApp | null = null;
const tempDirs: string[] = [];

afterEach(async () => {
  if (activeApp) {
    activeApp.commitUndoCoordinator.setTestBeforeTPostHook(null);
    await activeApp.close();
    activeApp = null;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
});

async function bootTestApp(): Promise<{
  readonly app: MeowaDaemonApp;
  readonly dataDir: string;
  readonly workspaceDir: string;
}> {
  const dataDir = await mkdtemp(path.join(tmpdir(), "meowa-p1-data-"));
  const workspaceDir = await mkdtemp(path.join(tmpdir(), "meowa-p1-ws-"));
  tempDirs.push(dataDir, workspaceDir);

  const app = await createMeowaDaemonApp({
    dataDirectory: dataDir,
    accessToken: "phase1-test-high-entropy-access-token-9876543210",
    development: false,
  });
  activeApp = app;
  return { app, dataDir, workspaceDir };
}

async function createTrustedProject(
  app: MeowaDaemonApp,
  input: Parameters<MeowaDaemonApp["projects"]["createOrOpenProject"]>[0],
) {
  const opened = await app.projects.createOrOpenProject(input);
  return app.projects.grantWorkspaceTrust(opened.id);
}

describe("Phase 1 单写者可恢复事务闭环与九大故障注入矩阵", () => {
  it("矩阵 ① & ⑩：零争用新建/覆盖/删除/重命名 + Web 成对 depsTreeDigest 切换 + 四步可恢复 Undo + NTFS lazy_overlay 持久账本", async () => {
    const { app, workspaceDir } = await bootTestApp();

    // 预置起步工程：含 >1MiB 静态大贴图、旧脚本、锁文件与 node_modules
    await mkdir(path.join(workspaceDir, "assets", "sprites"), { recursive: true });
    await mkdir(path.join(workspaceDir, "scenes"), { recursive: true });
    await mkdir(path.join(workspaceDir, "node_modules", "mini-pkg"), { recursive: true });

    const bigPng = Buffer.alloc(1200 * 1024, 0xab);
    await writeFile(path.join(workspaceDir, "assets", "sprites", "hero_atlas.png"), bigPng);
    await writeFile(
      path.join(workspaceDir, "project.godot"),
      '; Engine configuration file.\nconfig_version=5\n\n[application]\nconfig/name="P1Game"\n',
      "utf8",
    );
    await writeFile(
      path.join(workspaceDir, "scenes", "old_enemy.tscn"),
      '[gd_scene format=3]\n\n[node name="OldEnemy" type="Node2D"]\n',
      "utf8",
    );
    await writeFile(
      path.join(workspaceDir, "scenes", "obsolete.tscn"),
      '[gd_scene format=3]\n\n[node name="Obsolete" type="Node2D"]\n',
      "utf8",
    );
    await writeFile(
      path.join(workspaceDir, "package.json"),
      JSON.stringify({ name: "p1-web", version: "1.0.0", dependencies: { "mini-pkg": "1.0.0" } }),
      "utf8",
    );
    await writeFile(path.join(workspaceDir, "bun.lock"), "lock-v1\n", "utf8");
    await writeFile(
      path.join(workspaceDir, "node_modules", "mini-pkg", "index.js"),
      "export const v = 1;\n",
      "utf8",
    );

    const project = await createTrustedProject(app, {
      name: "P1 Matrix One",
      workspacePath: workspaceDir,
      engineKind: "hybrid",
    });
    const conv = await app.conversations.createConversation(project.id);

    // 启动内置受控 lazy_overlay 候选回合：>1MiB 大贴图应进入延迟物化集合而不发生物理拷贝
    const turn = await app.turnOrchestrator.beginCandidateTurn({
      project,
      conversationId: conv.id,
      tier: "lazy_overlay",
    });
    expect(turn.candidate.deferredRelPaths.has("assets/sprites/hero_atlas.png")).toBe(true);
    expect(
      existsSync(path.join(turn.candidate.candidateRoot, "assets", "sprites", "hero_atlas.png")),
    ).toBe(false);

    // 验证 SQLite 已持久记录该回合的候选 Overlay 清单
    const savedOverlay = await app.ledger.getCandidateOverlay(turn.runId);
    expect(savedOverlay?.tier).toBe("lazy_overlay");

    // 1) 通过权威 godot_scene_txn 新建主场景、重命名场景、删除废弃场景
    await app.turnOrchestrator.executeSceneTxnInTurn({
      runId: turn.runId,
      commandId: "cmd_create_main_01",
      sceneRelPath: "scenes/main.tscn",
      operations: [
        { op: "add_node", node_name: "World", node_type: "Node2D" },
        {
          op: "add_node",
          parent_path: ".",
          node_name: "Player",
          node_type: "CharacterBody2D",
          properties: { speed: 240 },
        },
      ],
    });
    await app.turnOrchestrator.executeSceneTxnInTurn({
      runId: turn.runId,
      commandId: "cmd_rename_enemy_01",
      sceneRelPath: "scenes/old_enemy.tscn",
      operations: [{ op: "rename_or_move_resource", target_path: "scenes/slime_enemy.tscn" }],
    });
    await app.turnOrchestrator.executeSceneTxnInTurn({
      runId: turn.runId,
      commandId: "cmd_delete_obsolete_01",
      sceneRelPath: "scenes/obsolete.tscn",
      operations: [{ op: "delete_scene_file" }],
    });

    // 2) 更新候选锁文件与 node_modules（触发成对 depsTreeDigest 切换）
    await writeFile(
      path.join(turn.candidate.candidateRoot, "package.json"),
      JSON.stringify({ name: "p1-web", version: "1.0.0", dependencies: { "mini-pkg": "2.0.0" } }),
      "utf8",
    );
    await writeFile(path.join(turn.candidate.candidateRoot, "bun.lock"), "lock-v2\n", "utf8");
    await mkdir(
      path.join(turn.candidate.candidateRoot, "node_modules", "mini-pkg"),
      { recursive: true },
    );
    await writeFile(
      path.join(turn.candidate.candidateRoot, "node_modules", "mini-pkg", "index.js"),
      "export const v = 2;\n",
      "utf8",
    );

    const committed = await app.turnOrchestrator.freezeVerifyAndCommitTurn({
      project,
      runId: turn.runId,
    });
    expect(committed.status).toBe("committed");
    if (committed.status !== "committed") return;

    if (process.platform === "win32") {
      expect(committed.commitOutcome.mainSyncState).toBe("synced_quiescent");
    }
    // 未物化的 1.2MiB 大贴图必须在主工作区毫发无损保留！
    const postHeroStat = await stat(path.join(workspaceDir, "assets", "sprites", "hero_atlas.png"));
    expect(postHeroStat.size).toBe(bigPng.byteLength);
    expect(existsSync(path.join(workspaceDir, "scenes", "main.tscn"))).toBe(true);
    expect(existsSync(path.join(workspaceDir, "scenes", "slime_enemy.tscn"))).toBe(true);
    expect(existsSync(path.join(workspaceDir, "scenes", "old_enemy.tscn"))).toBe(false);
    expect(existsSync(path.join(workspaceDir, "scenes", "obsolete.tscn"))).toBe(false);
    expect(
      await readFile(path.join(workspaceDir, "node_modules", "mini-pkg", "index.js"), "utf8"),
    ).toContain("v = 2");

    // 3) 执行四步可恢复 Undo Saga：验证文件新建/覆盖/删除/重命名及成对 node_modules 100% 精确回滚
    const undoRes = await app.turnOrchestrator.undoProjectRevision({
      project,
      conversationId: conv.id,
      targetUndoCommitSeq: committed.commitOutcome.projectCommitSeq,
    });
    expect(undoRes.status).toBe("applied");
    expect(existsSync(path.join(workspaceDir, "scenes", "main.tscn"))).toBe(false);
    expect(existsSync(path.join(workspaceDir, "scenes", "old_enemy.tscn"))).toBe(true);
    expect(existsSync(path.join(workspaceDir, "scenes", "obsolete.tscn"))).toBe(true);
    expect(
      await readFile(path.join(workspaceDir, "node_modules", "mini-pkg", "index.js"), "utf8"),
    ).toContain("v = 1");
  });

  it("矩阵 ②：已有 .meowa/raw/ 原始大文件在基线、合回与 Undo 全程零入库、零覆盖、零误删", async () => {
    const { app, workspaceDir } = await bootTestApp();
    await mkdir(path.join(workspaceDir, ".meowa", "raw"), { recursive: true });
    await mkdir(path.join(workspaceDir, "design"), { recursive: true });
    const rawBlobPath = path.join(workspaceDir, ".meowa", "raw", "unprocessed_4k_sheet.png");
    await writeFile(rawBlobPath, Buffer.alloc(64 * 1024, 0x5a));
    await writeFile(path.join(workspaceDir, "design", "gdd.md"), "# V1\n", "utf8");

    const project = await createTrustedProject(app, {
      name: "Raw Exclusion Game",
      workspacePath: workspaceDir,
    });
    const conv = await app.conversations.createConversation(project.id);

    const turn = await app.turnOrchestrator.beginCandidateTurn({
      project,
      conversationId: conv.id,
      tier: "doc_fastpath",
    });
    expect(".meowa/raw/unprocessed_4k_sheet.png" in turn.candidate.baselineManifest).toBe(false);
    await writeFile(
      path.join(turn.candidate.candidateRoot, "design", "gdd.md"),
      "# V2 Pure Docs Short-Circuit\n",
      "utf8",
    );

    const res = await app.turnOrchestrator.freezeVerifyAndCommitTurn({
      project,
      runId: turn.runId,
    });
    expect(res.status).toBe("committed");
    if (res.status !== "committed") return;
    expect(res.category).toBe("pure_docs");
    expect(existsSync(rawBlobPath)).toBe(true);

    const undo = await app.turnOrchestrator.undoProjectRevision({
      project,
      conversationId: conv.id,
      targetUndoCommitSeq: res.commitOutcome.projectCommitSeq,
    });
    expect(undo.status).toBe("applied");
    expect(existsSync(rawBlobPath)).toBe(true);
    expect(await readFile(path.join(workspaceDir, "design", "gdd.md"), "utf8")).toBe("# V1\n");
  });

  it("矩阵 ③：先拿操作回执、冻结前私改候选 .tscn 在 authorizedHead 并集终核阶段 100% 拦截", async () => {
    const { app, workspaceDir } = await bootTestApp();
    await writeFile(path.join(workspaceDir, "project.godot"), "config_version=5\n", "utf8");
    const project = await createTrustedProject(app, {
      name: "Tamper Guard Game",
      workspacePath: workspaceDir,
    });
    const conv = await app.conversations.createConversation(project.id);

    const turn = await app.turnOrchestrator.beginCandidateTurn({
      project,
      conversationId: conv.id,
    });
    await app.turnOrchestrator.executeSceneTxnInTurn({
      runId: turn.runId,
      commandId: "cmd_valid_scene_01",
      sceneRelPath: "level.tscn",
      operations: [{ op: "add_node", node_name: "Level", node_type: "Node2D" }],
    });

    // 模拟恶意或失控脚本在拿到合法回执之后、冻结之前绕过签章器直接篡改候选区 .tscn
    await writeFile(
      path.join(turn.candidate.candidateRoot, "level.tscn"),
      '[gd_scene format=3]\n\n[node name="InjectedRogue" type="Node2D"]\n',
      "utf8",
    );

    const outcome = await app.turnOrchestrator.freezeVerifyAndCommitTurn({
      project,
      runId: turn.runId,
    });
    expect(outcome.status).toBe("conflict");
    if (outcome.status === "conflict") {
      expect(outcome.stage).toBe("freeze");
      expect(outcome.violations?.some((v) => v.includes("level.tscn"))).toBe(true);
    }
    expect(existsSync(path.join(workspaceDir, "level.tscn"))).toBe(false);
  });

  it("矩阵 ④：置换后、T_post 前发生非写集/写集篡改时 100% 捕获回滚，绝不误报 committed", async () => {
    const { app, workspaceDir } = await bootTestApp();
    await mkdir(path.join(workspaceDir, "scripts"), { recursive: true });
    await writeFile(path.join(workspaceDir, "scripts", "core.gd"), "extends Node\nvar a = 1\n", "utf8");
    await writeFile(path.join(workspaceDir, "scripts", "shared.gd"), "extends Node\nvar b = 1\n", "utf8");

    const project = await createTrustedProject(app, {
      name: "TPost Fault Game",
      workspacePath: workspaceDir,
    });
    const conv = await app.conversations.createConversation(project.id);

    const turn = await app.turnOrchestrator.beginCandidateTurn({
      project,
      conversationId: conv.id,
    });
    await writeFile(
      path.join(turn.candidate.candidateRoot, "scripts", "core.gd"),
      "extends Node\nvar a = 2\n",
      "utf8",
    );

    // 注入故障：在物理置换完成之后、T_post 终审复核之前篡改非写集依赖输入
    app.commitUndoCoordinator.setTestBeforeTPostHook(async (wsRoot) => {
      await writeFile(
        path.join(wsRoot, "scripts", "shared.gd"),
        "extends Node\nvar b = 999 # tampered before T_post\n",
        "utf8",
      );
    });

    const outcome = await app.turnOrchestrator.freezeVerifyAndCommitTurn({
      project,
      runId: turn.runId,
    });
    expect(outcome.status).toBe("conflict");
    if (outcome.status === "conflict") {
      expect(outcome.commitConflict?.code).toBe("T_POST_VERIFICATION_FAILED");
    }
    // 写集 core.gd 必须已被安全回滚回原值 a = 1！
    expect(await readFile(path.join(workspaceDir, "scripts", "core.gd"), "utf8")).toContain(
      "var a = 1",
    );
  });

  it("矩阵 ⑤ & ⑥：Windows 外部可写句柄锁争用触发 SWAP_CONTENTION，未连桥外部 Godot 触发 EXTERNAL_EDITOR_UNBRIDGED", async () => {
    const { app, workspaceDir } = await bootTestApp();
    const lockedFile = path.join(workspaceDir, "player.gd");
    await writeFile(lockedFile, "extends CharacterBody2D\n", "utf8");

    const project = await createTrustedProject(app, {
      name: "Lock Contention Game",
      workspacePath: workspaceDir,
    });
    const conv = await app.conversations.createConversation(project.id);

    // 场景 A：模拟外部未连桥 Godot 编辑器运行中
    app.commitUndoCoordinator.setUnbridgedGodotDetector(async () => [
      { pid: 44444, commandLine: `godot -e --path ${workspaceDir}` },
    ]);
    const turnUnbridged = await app.turnOrchestrator.beginCandidateTurn({
      project,
      conversationId: conv.id,
    });
    await writeFile(
      path.join(turnUnbridged.candidate.candidateRoot, "player.gd"),
      "extends CharacterBody2D\nvar speed = 300\n",
      "utf8",
    );
    const resUnbridged = await app.turnOrchestrator.freezeVerifyAndCommitTurn({
      project,
      runId: turnUnbridged.runId,
    });
    expect(resUnbridged.status).toBe("conflict");
    if (resUnbridged.status === "conflict") {
      expect(resUnbridged.commitConflict?.code).toBe("EXTERNAL_EDITOR_UNBRIDGED");
    }
    app.commitUndoCoordinator.setUnbridgedGodotDetector(async () => []);

    // 场景 B（Windows 实测）：外部进程以读写句柄（不含 FILE_SHARE_DELETE）打开目标文件时，meowa-safe-swap.exe 在改盘前报 SWAP_CONTENTION
    if (process.platform === "win32") {
      const turnLocked = await app.turnOrchestrator.beginCandidateTurn({
        project,
        conversationId: conv.id,
      });
      await writeFile(
        path.join(turnLocked.candidate.candidateRoot, "player.gd"),
        "extends CharacterBody2D\nvar speed = 500\n",
        "utf8",
      );

      // 启动短命外部 Node 子进程以无 FILE_SHARE_DELETE 方式持有可写锁（PowerShell/System.IO.FileStream FileShare.ReadWrite）
      const locker = spawn(
        "powershell.exe",
        [
          "-NoProfile",
          "-Command",
          `$fs = [System.IO.File]::Open(${JSON.stringify(lockedFile)}, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::ReadWrite); [Console]::Out.WriteLine('LOCKED'); [Console]::Out.Flush(); Start-Sleep -Seconds 10; $fs.Close()`,
        ],
        { stdio: ["ignore", "pipe", "ignore"], windowsHide: true },
      );
      await new Promise<void>((resolve) => {
        locker.stdout.on("data", (buf: Buffer) => {
          if (buf.toString("utf8").includes("LOCKED")) resolve();
        });
      });

      try {
        const resLocked = await app.turnOrchestrator.freezeVerifyAndCommitTurn({
          project,
          runId: turnLocked.runId,
        });
        expect(resLocked.status).toBe("conflict");
        if (resLocked.status === "conflict") {
          expect(resLocked.commitConflict?.code).toBe("SWAP_CONTENTION");
        }
        expect(await readFile(lockedFile, "utf8")).toBe("extends CharacterBody2D\n");
      } finally {
        locker.kill();
      }
    }
  });

  it("矩阵 ⑦：隔离 *.gdextension / 全文 @tool / 被篡改 addons/meowa_bridge + commandId 参数防复用冲突", async () => {
    const { app, workspaceDir } = await bootTestApp();
    await mkdir(path.join(workspaceDir, "addons", "custom_ext"), { recursive: true });
    await writeFile(
      path.join(workspaceDir, "addons", "custom_ext", "physics.gdextension"),
      '[configuration]\nentry_symbol="gdext_init"\n',
      "utf8",
    );
    // @tool 放在 3000 字节注释之后，验证全文扫描不漏检
    await writeFile(
      path.join(workspaceDir, "addons", "custom_ext", "late_tool.gd"),
      `${"# padding\n".repeat(320)}@tool\nextends EditorPlugin\n`,
      "utf8",
    );
    await writeFile(
      path.join(workspaceDir, "ext_scene.tscn"),
      '[gd_scene format=3]\n\n[node name="Root" type="CustomCppBody2D"]\n',
      "utf8",
    );

    const project = await createTrustedProject(app, {
      name: "GDExtension Isolation Game",
      workspacePath: workspaceDir,
    });
    const conv = await app.conversations.createConversation(project.id);
    const turn = await app.turnOrchestrator.beginCandidateTurn({
      project,
      conversationId: conv.id,
    });

    const isolation = await app.godotSigner.inspectAndEnforcePureWorkerIsolation(
      turn.candidate.candidateRoot,
    );
    expect(isolation.blockedGdExtensions).toContain("addons/custom_ext/physics.gdextension");
    expect(isolation.blockedToolScripts).toContain("addons/custom_ext/late_tool.gd");
    expect(isolation.canaryVerified).toBe(true);

    // 含未知自定义扩展节点类 CustomCppBody2D 的场景在扩展隔离态下必须 Fail-Closed 拒签
    await expect(
      app.turnOrchestrator.executeSceneTxnInTurn({
        runId: turn.runId,
        commandId: "cmd_ext_fail_01",
        sceneRelPath: "ext_scene.tscn",
        operations: [{ op: "set_property", node_path: ".", property: "mass", value: 10 }],
      }),
    ).rejects.toThrow(/Fail-Closed/);

    // 同一 commandId 换不同参数调用必须触发 COMMAND_ID_REUSE_CONFLICT
    await app.turnOrchestrator.executeSceneTxnInTurn({
      runId: turn.runId,
      commandId: "cmd_idempotent_01",
      sceneRelPath: "clean.tscn",
      operations: [{ op: "add_node", node_name: "CleanRoot", node_type: "Node2D" }],
    });
    await expect(
      app.turnOrchestrator.executeSceneTxnInTurn({
        runId: turn.runId,
        commandId: "cmd_idempotent_01",
        sceneRelPath: "clean.tscn",
        operations: [{ op: "add_node", node_name: "DifferentNode", node_type: "Node2D" }],
      }),
    ).rejects.toThrow(/COMMAND_ID_REUSE_CONFLICT/);

    // 篡改候选区内 addons/meowa_bridge 脚本必须立即 Fail-Closed 拒绝签章
    await mkdir(path.join(turn.candidate.candidateRoot, "addons", "meowa_bridge"), {
      recursive: true,
    });
    await writeFile(
      path.join(turn.candidate.candidateRoot, "addons", "meowa_bridge", "plugin.gd"),
      "@tool\nextends EditorPlugin\n# tampered!\n",
      "utf8",
    );
    await expect(
      app.godotSigner.inspectAndEnforcePureWorkerIsolation(turn.candidate.candidateRoot),
    ).rejects.toThrow(/tampered with host bridge files/);

    await app.turnOrchestrator.discardCandidateTurn(turn.runId);
  });

  it("矩阵 ⑧ & ⑨：目录对象链漂移检测、画布未保存脏草稿拦截与跨来源 workshop_save 后继修订拦截", async () => {
    const { app, workspaceDir } = await bootTestApp();
    await mkdir(path.join(workspaceDir, "design"), { recursive: true });
    await writeFile(path.join(workspaceDir, "design", "gdd.md"), "# Initial GDD\n", "utf8");

    const project = await createTrustedProject(app, {
      name: "Dirty And Successor Guard Game",
      workspacePath: workspaceDir,
    });
    const conv = await app.conversations.createConversation(project.id);

    // 验证目录链快照与目录移出替换检测
    const chainBefore = await capturePosixDirectoryChain(workspaceDir, ["design/gdd.md"]);
    await rename(path.join(workspaceDir, "design"), path.join(workspaceDir, "design_moved"));
    await mkdir(path.join(workspaceDir, "design"), { recursive: true });
    await writeFile(path.join(workspaceDir, "design", "gdd.md"), "# Initial GDD\n", "utf8");
    const chainVerify = await verifyPosixDirectoryChain(workspaceDir, chainBefore);
    if (process.platform !== "win32") {
      expect(chainVerify.ok).toBe(false);
    }

    // 登记画布脏草稿：候选合回必须在改盘前返回 CLIENT_DIRTY_OR_UNSUSPENDED
    app.canvasService.setDraftStatus(project.id, "draft_gdd_1", {
      kind: "canvas-draft",
      targetPath: "design/gdd.md",
      description: "Unsaved GDD edits in InfiniteCanvas",
    });

    const turnBlocked = await app.turnOrchestrator.beginCandidateTurn({
      project,
      conversationId: conv.id,
      tier: "doc_fastpath",
    });
    await writeFile(
      path.join(turnBlocked.candidate.candidateRoot, "design", "gdd.md"),
      "# AI Draft\n",
      "utf8",
    );
    const blockedCommit = await app.turnOrchestrator.freezeVerifyAndCommitTurn({
      project,
      runId: turnBlocked.runId,
    });
    expect(blockedCommit.status).toBe("conflict");
    if (blockedCommit.status === "conflict") {
      expect(blockedCommit.commitConflict?.code).toBe("CLIENT_DIRTY_OR_UNSUSPENDED");
    }

    // 清除脏草稿后正常提交 AI 回合 -> 生成修订 N
    app.canvasService.setDraftStatus(project.id, "draft_gdd_1", null);
    const turnOk = await app.turnOrchestrator.beginCandidateTurn({
      project,
      conversationId: conv.id,
      tier: "doc_fastpath",
    });
    await writeFile(
      path.join(turnOk.candidate.candidateRoot, "design", "gdd.md"),
      "# AI Committed GDD\n",
      "utf8",
    );
    const okCommit = await app.turnOrchestrator.freezeVerifyAndCommitTurn({
      project,
      runId: turnOk.runId,
    });
    expect(okCommit.status).toBe("committed");
    if (okCommit.status !== "committed") return;

    // 用户随后在画布保存 GDD -> 自动产生后继修订 workshop_save (N + 1)
    await app.canvasService.writeBoundDocument({
      project,
      relativePath: "design/gdd.md",
      content: "# User Edited After AI Turn\n",
    });

    // 此时单会话请求仅回退修订 N，必须被 SUCCESSOR_REVISION_EXISTS 精准拦截，保护用户新保存的文档！
    const blockedUndo = await app.turnOrchestrator.undoProjectRevision({
      project,
      conversationId: conv.id,
      targetUndoCommitSeq: okCommit.commitOutcome.projectCommitSeq,
    });
    expect(blockedUndo.status).toBe("conflict");
    if (blockedUndo.status === "conflict") {
      expect(blockedUndo.code).toBe("SUCCESSOR_REVISION_EXISTS");
      expect(blockedUndo.blockingSuccessors?.[0]?.sourceKind).toBe("workshop_save");
    }
    expect(await readFile(path.join(workspaceDir, "design", "gdd.md"), "utf8")).toBe(
      "# User Edited After AI Turn\n",
    );
  });

  it("三模审计加固验收：driver-state 只读配置防护、双轨预览隔离、verification_stop 管道掩码识别与 Cloud V2 outbox 防重扣费", async () => {
    const { app, workspaceDir } = await bootTestApp();
    await writeFile(
      path.join(workspaceDir, "index.html"),
      "<!doctype html><html><head><title>MainScope</title></head><body><canvas></canvas></body></html>",
      "utf8",
    );
    const project = await app.projects.createOrOpenProject({
      name: "Dual Scope Preview Web",
      workspacePath: workspaceDir,
      engineKind: "web",
    });

    // 1. 验证 driver-state 的 CLAUDE_CONFIG_DIR 直接指向含只读 settings.json 的受控根目录
    const drv = await app.candidateWorkspaces.prepareIsolatedDriverState(
      project.id,
      "claude-code-cli",
    );
    expect(drv.envOverrides.CLAUDE_CONFIG_DIR).toBe(drv.configReadOnlyDir);
    expect(existsSync(path.join(drv.envOverrides.CLAUDE_CONFIG_DIR!, "settings.json"))).toBe(true);

    // 2. 验证 main 与 candidate:<runId> 双作用域预览物理隔离且销毁 candidate 不影响 main
    const mainStatus = await app.webPreviews.startPreview(project, { workspaceScope: "main" });
    expect(mainStatus.state).toBe("running");

    const candDir = await mkdtemp(path.join(tmpdir(), "meowa-cand-web-"));
    tempDirs.push(candDir);
    await writeFile(
      path.join(candDir, "index.html"),
      "<!doctype html><html><head><title>CandScope</title></head><body><canvas></canvas></body></html>",
      "utf8",
    );
    const candStatus = await app.webPreviews.startPreview(project, {
      workspaceScope: "candidate:run_test_1",
      workspaceRootOverride: candDir,
    });
    expect(candStatus.state).toBe("running");
    expect(candStatus.proxyUrl).not.toBe(mainStatus.proxyUrl);

    await app.webPreviews.disposeCandidateScope(project.id, "run_test_1");
    expect(app.webPreviews.getStatus(project.id, "candidate:run_test_1").state).toBe("stopped");
    expect(app.webPreviews.getStatus(project.id, "main").state).toBe("running");

    // 3. 验证 verification_stop 变更集路由与管道吞退出码检测
    expect(classifyChangedSetVerificationRoute(["design/story.md"])).toBe("pure_docs");
    expect(classifyChangedSetVerificationRoute(["data/balance.table.json"])).toBe(
      "data_or_canvas",
    );
    expect(classifyChangedSetVerificationRoute(["scripts/player.gd"])).toBe(
      "executable_game_code",
    );
    expect(hasMaskedExitCodePipe("godot --headless --quit-after 30 | head -n 20")).toBe(true);
    expect(
      evaluateVerificationStopGate({
        changedRelPaths: ["scripts/player.gd"],
        executedToolNames: [],
        executedBashCommands: ["bun test | head -n 5"],
        stopAttemptCount: 0,
      }).allowStop,
    ).toBe(false);

    // 4. 验证 Cloud V2 outbox 在提交中途异常后进入 OUTCOME_UNKNOWN，拦截盲目重发扣费
    await app.ledger.recordCloudOutboxIntent({
      intentId: "v2_intent_manual_test",
      projectId: project.id,
      idempotencyKey: "idem-key-001",
      workflow: "pixel-exact-generate",
    });
    await app.ledger.updateCloudOutbox({
      intentId: "v2_intent_manual_test",
      state: "outcome_unknown",
    });
    const outboxCheck = await app.ledger.recordCloudOutboxIntent({
      intentId: "v2_intent_manual_test",
      projectId: project.id,
      idempotencyKey: "idem-key-001",
      workflow: "pixel-exact-generate",
    });
    expect(outboxCheck.state).toBe("outcome_unknown");

    // 关闭 open handle 辅助校验
    const fh = await open(path.join(workspaceDir, "index.html"), "r");
    await fh.close();
  });
});
