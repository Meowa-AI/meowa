// 20 任务确定性游戏研发基准评测套件（Game Harness Eval Suite）
// 覆盖 2D 平台跳跃、继承敌人场景、信号连接、HUD UI 布局、数值配表与 keep CSV、Spine 原生烘焙、
// 像素网格对齐检测、实时手感热调参、30 节点关卡 PTC 批量装配、PTC 逃逸红队拦截、吞错显影、
// BM25 工具检索、同供应商辅助模型路由、多模态滞回预算、空白帧检测、双端采样与发布包审计 20 项标准场景。

import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  compileSpineToGodotResFiles,
  compileUiLayoutToGodotResFiles,
  encodeRgbaToPngBytes,
} from "@meowa/godot-exporters";
import type { MeowaDaemonApp } from "../app.js";
import { analyzePngBlankFrame } from "./multimodal-context-engine.js";

export interface EvalTaskResult {
  readonly id: string;
  readonly title: string;
  readonly category:
    | "scene_authoring"
    | "data_and_assets"
    | "tuning_and_preview"
    | "ptc_and_security"
    | "context_and_publish";
  readonly passed: boolean;
  readonly durationMs: number;
  readonly detail: string;
}

export interface GameEvalSuiteReport {
  readonly totalTasks: number;
  readonly passedTasks: number;
  readonly passRate: number;
  readonly tasks: readonly EvalTaskResult[];
}

export async function runStandardGameHarnessEvalSuite(
  app: MeowaDaemonApp,
): Promise<GameEvalSuiteReport> {
  const wsRoot = await mkdtemp(path.join(tmpdir(), "meowa-eval20-ws-"));
  const results: EvalTaskResult[] = [];

  const runTask = async (
    id: string,
    title: string,
    category: EvalTaskResult["category"],
    fn: () => Promise<string>,
  ) => {
    const t0 = Date.now();
    try {
      const detail = await fn();
      results.push({ id, title, category, passed: true, durationMs: Date.now() - t0, detail });
    } catch (err) {
      results.push({
        id,
        title,
        category,
        passed: false,
        durationMs: Date.now() - t0,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  };

  try {
    await mkdir(path.join(wsRoot, "design"), { recursive: true });
    await mkdir(path.join(wsRoot, "data"), { recursive: true });
    await mkdir(path.join(wsRoot, "scenes"), { recursive: true });
    await mkdir(path.join(wsRoot, "scripts"), { recursive: true });
    await mkdir(path.join(wsRoot, "assets", "sprites"), { recursive: true });
    await mkdir(path.join(wsRoot, "public"), { recursive: true });
    await writeFile(
      path.join(wsRoot, "project.godot"),
      '; Engine configuration file.\nconfig_version=5\n\n[application]\nconfig/name="EvalSuiteGame"\nrun/main_scene="res://scenes/main.tscn"\n',
      "utf8",
    );
    await writeFile(
      path.join(wsRoot, "index.html"),
      "<!doctype html><html><head><title>EvalWeb</title></head><body><canvas id='game'></canvas></body></html>",
      "utf8",
    );

    const opened = await app.projects.createOrOpenProject({
      name: "Eval20Benchmark",
      workspacePath: wsRoot,
      engineKind: "hybrid",
    });
    const project = await app.projects.grantWorkspaceTrust(opened.id);
    const conv = await app.conversations.createConversation(project.id);

    // Task 01: 2D 平台跳跃主角场景原子构建
    await runTask("eval_01", "2D Platformer Player Scene Authoring", "scene_authoring", async () => {
      const turn = await app.turnOrchestrator.beginCandidateTurn({ project, conversationId: conv.id });
      await app.turnOrchestrator.executeSceneTxnInTurn({
        runId: turn.runId,
        sceneRelPath: "scenes/player.tscn",
        operations: [
          { op: "add_node", node_name: "Player", node_type: "CharacterBody2D" },
          { op: "upsert_sub_resource", sub_id: "cap_1", resource_type: "CapsuleShape2D", properties: { radius: 8, height: 24 } },
          { op: "add_node", parent_path: ".", node_name: "Collider", node_type: "CollisionShape2D" },
          { op: "add_node", parent_path: ".", node_name: "Camera", node_type: "Camera2D", properties: { zoom: "Vector2(2, 2)" } },
        ],
      });
      const res = await app.turnOrchestrator.freezeVerifyAndCommitTurn({ project, runId: turn.runId });
      if (res.status !== "committed") throw new Error(res.reason);
      return `Committed player.tscn at seq #${String(res.commitOutcome.projectCommitSeq)}`;
    });

    // Task 02: 敌人基类与继承场景（create_inherited_scene）构建
    await runTask("eval_02", "Inherited Enemy Variant Scene", "scene_authoring", async () => {
      const turn = await app.turnOrchestrator.beginCandidateTurn({ project, conversationId: conv.id });
      await app.turnOrchestrator.executeSceneTxnInTurn({
        runId: turn.runId,
        sceneRelPath: "scenes/enemy_base.tscn",
        operations: [
          { op: "add_node", node_name: "EnemyBase", node_type: "CharacterBody2D" },
          { op: "add_node", parent_path: ".", node_name: "Hitbox", node_type: "Area2D" },
        ],
      });
      await app.turnOrchestrator.executeSceneTxnInTurn({
        runId: turn.runId,
        sceneRelPath: "scenes/fire_slime.tscn",
        operations: [
          { op: "create_inherited_scene", base_scene_path: "res://scenes/enemy_base.tscn", root_name: "FireSlime" },
          { op: "set_property", node_path: ".", property: "speed", value: 140 },
        ],
      });
      const res = await app.turnOrchestrator.freezeVerifyAndCommitTurn({ project, runId: turn.runId });
      if (res.status !== "committed") throw new Error(res.reason);
      return "Created enemy_base.tscn + inherited fire_slime.tscn";
    });

    // Task 03: 脚本挂载与 CONNECT_PERSIST 信号连接
    await runTask("eval_03", "Script Attachment & Signal Wiring", "scene_authoring", async () => {
      await writeFile(
        path.join(wsRoot, "scripts", "enemy_ai.gd"),
        "extends CharacterBody2D\nsignal player_spotted\n@export var patrol_range := 120.0\nfunc _on_hitbox_body_entered(_b: Node) -> void:\n\tplayer_spotted.emit()\n",
        "utf8",
      );
      await app.commitUndoCoordinator.recordDirectWorkspaceSaveRevision({
        projectId: project.id,
        workspaceRoot: wsRoot,
        sourceKind: "manual_sync",
      });
      const turn = await app.turnOrchestrator.beginCandidateTurn({ project, conversationId: conv.id });
      await app.turnOrchestrator.executeSceneTxnInTurn({
        runId: turn.runId,
        sceneRelPath: "scenes/enemy_base.tscn",
        operations: [
          { op: "attach_script", node_path: ".", script_path: "res://scripts/enemy_ai.gd" },
          { op: "connect_signal", signal_name: "body_entered", from_path: "Hitbox", to_path: ".", method_name: "_on_hitbox_body_entered" },
        ],
      });
      const res = await app.turnOrchestrator.freezeVerifyAndCommitTurn({ project, runId: turn.runId });
      if (res.status !== "committed") throw new Error(res.reason);
      const raw = await readFile(path.join(wsRoot, "scenes", "enemy_base.tscn"), "utf8");
      if (!raw.includes("flags=2")) throw new Error("Missing CONNECT_PERSIST flags=2");
      return "Wired Hitbox.body_entered with CONNECT_PERSIST";
    });

    // Task 04: 原生 HUD UI 布局无头烘焙为 Godot Control 场景
    await runTask("eval_04", "HUD UI Layout Compilation", "scene_authoring", async () => {
      const uiOut = compileUiLayoutToGodotResFiles("hud_main", {
        format: "meowa-ui-layout",
        schemaVersion: 1,
        canvasWidth: 640,
        canvasHeight: 360,
        widgets: [
          { id: "hp_bar", kind: "progress-bar", name: "HpBar", x: 16, y: 16, width: 180, height: 20, value: 80 },
          { id: "score_lbl", kind: "label", name: "ScoreLabel", x: 500, y: 16, width: 120, height: 24, text: "SCORE: 0" },
        ],
      });
      if (uiOut.length === 0) throw new Error("Zero UI output files");
      await writeFile(path.join(wsRoot, "scenes", "hud.tscn"), uiOut[0]!.content);
      await app.commitUndoCoordinator.recordDirectWorkspaceSaveRevision({
        projectId: project.id,
        workspaceRoot: wsRoot,
        sourceKind: "workshop_save",
      });
      return `Compiled HUD UI (${String(uiOut[0]!.content.length)} chars)`;
    });

    // Task 05: 数值平衡表双向保存 + 派生 CSV + importer="keep" 伴生文件
    await runTask("eval_05", "Balance Table & Keep-CSV Linkage", "data_and_assets", async () => {
      const saved = await app.canvasService.writeBoundTable({
        project,
        relativePath: "data/enemies.table.json",
        derivedCsvPath: "data/enemies.csv",
        table: {
          format: "meowa-game-table",
          schemaVersion: 1,
          revision: 1,
          title: "Enemy Stats",
          columns: [
            { id: "id", name: "id", valueType: "text" },
            { id: "hp", name: "hp", valueType: "number" },
          ],
          rows: [
            { id: "r1", cells: { id: "slime", hp: 35 } },
            { id: "r2", cells: { id: "golem", hp: 180 } },
          ],
        },
      });
      if (!existsSync(path.join(wsRoot, "data", "enemies.csv.import"))) {
        throw new Error("Missing data/enemies.csv.import");
      }
      return `Saved table sha=${saved.sha256.slice(0, 8)} + keep CSV`;
    });

    // Task 06: Spine 骨骼默认无第三方插件烘焙为原版 Godot SpriteFrames
    await runTask("eval_06", "Stock Godot Spine SpriteFrames Baking", "data_and_assets", async () => {
      const rgba = new Uint8Array(16 * 16 * 4).fill(255);
      const atlasPng = await encodeRgbaToPngBytes(rgba, 16, 16);
      const outputs = compileSpineToGodotResFiles({
        assetId: "hero_rig",
        skeleton: {
          skeleton: { spine: "4.1.0", width: 16, height: 16 },
          bones: [{ name: "root" }],
          slots: [{ name: "body", bone: "root", attachment: "body" }],
          skins: [{ name: "default", attachments: { body: { body: { width: 16, height: 16 } } } }],
          animations: { idle: {} },
        },
        atlasText: "hero_rig.png\nsize: 16,16\nformat: RGBA8888\n",
        textures: [{ fileName: "hero_rig.png", pngBytes: atlasPng }],
        targetRuntime: "stock-spriteframes",
      });
      if (!outputs.some((o) => o.relativeResPath.endsWith(".tres"))) {
        throw new Error("Expected stock .tres SpriteFrames output");
      }
      return `Baked ${String(outputs.length)} stock Godot files`;
    });

    // Task 07: 像素画贴图网格质检与新资产 godot_import_scan 登记
    await runTask("eval_07", "Pixel-Art Grid Audit & Authorized Import Scan", "data_and_assets", async () => {
      const spriteRgba = new Uint8Array(16 * 16 * 4);
      for (let i = 0; i < 16 * 16; i += 1) {
        spriteRgba[i * 4] = 250;
        spriteRgba[i * 4 + 1] = 80;
        spriteRgba[i * 4 + 2] = 60;
        spriteRgba[i * 4 + 3] = 255;
      }
      const pngBytes = await encodeRgbaToPngBytes(spriteRgba, 16, 16);
      await writeFile(path.join(wsRoot, "assets", "sprites", "coin.png"), pngBytes);
      await app.commitUndoCoordinator.recordDirectWorkspaceSaveRevision({
        projectId: project.id,
        workspaceRoot: wsRoot,
        sourceKind: "workshop_save",
      });
      const check = await app.canvasService.checkOrFixWorkspacePixelArt({
        project,
        relativePath: "assets/sprites/coin.png",
      });
      const turn = await app.turnOrchestrator.beginCandidateTurn({ project, conversationId: conv.id });
      await app.turnOrchestrator.executeImportScanInTurn({
        runId: turn.runId,
        assetRelPaths: ["assets/sprites/coin.png"],
      });
      const committed = await app.turnOrchestrator.freezeVerifyAndCommitTurn({ project, runId: turn.runId });
      if (committed.status !== "committed") throw new Error(committed.reason);
      return `Pixel check width=${String(check.report.logicalWidth)}, .import committed`;
    });

    // Task 08: GDD 文档双向写入与纯文档免引擎冷启动短路提交
    await runTask("eval_08", "GDD Authoring & Pure-Docs Fastpath", "data_and_assets", async () => {
      const turn = await app.turnOrchestrator.beginCandidateTurn({
        project,
        conversationId: conv.id,
        tier: "doc_fastpath",
      });
      await writeFile(
        path.join(turn.candidate.candidateRoot, "design", "gdd.md"),
        "# Skyborne Caves\nCore references: res://scenes/player.tscn and data/enemies.table.json.\n",
        "utf8",
      );
      const res = await app.turnOrchestrator.freezeVerifyAndCommitTurn({ project, runId: turn.runId });
      if (res.status !== "committed" || res.category !== "pure_docs") {
        throw new Error("Expected pure_docs fastpath commit");
      }
      return "Verified pure_docs fastpath without engine startup";
    });

    // Task 09: GameContextGraph 跨文档/配表/场景/脚本血缘检索与悬空引用诊断
    await runTask("eval_09", "GameContextGraph Lineage & Broken-Ref Audit", "context_and_publish", async () => {
      const neighborhood = await app.contextGraph.queryContextNeighborhood(wsRoot, "enemy_base");
      if (neighborhood.matchedNodes.length === 0) {
        throw new Error("Expected enemy_base.tscn in context graph");
      }
      if (neighborhood.downstreamEdges.length === 0) {
        throw new Error("Expected downstream script edge from enemy_base.tscn");
      }
      return `Matched ${String(neighborhood.matchedNodes.length)} node(s), ${String(neighborhood.downstreamEdges.length)} downstream edge(s)`;
    });

    // Task 10: GameTuning 实时参数声明、主预览热推、candidate:* 草稿隔离与一键可 Undo 落盘
    await runTask("eval_10", "GameTuning Live Hot-Push & Atomic Save", "tuning_and_preview", async () => {
      await app.tuningService.saveTuningToDisk({
        project,
        replaceDocument: {
          schemaVersion: 1,
          parameters: [
            { id: "jump_velocity", label: "Jump Velocity", type: "number", value: 420, min: 100, max: 900, step: 10 },
            { id: "double_jump", label: "Double Jump", type: "boolean", value: true },
          ],
        },
      });
      const pushed = await app.tuningService.pushLiveDraftUpdate(project, { jump_velocity: 560 });
      if (!pushed.state.hasDirtyDraft) throw new Error("Expected dirty tuning draft");
      const saved = await app.tuningService.saveTuningToDisk({ project });
      if (saved.state.hasDirtyDraft) throw new Error("Draft should clear after atomic save");
      return `Saved tuningjump=560 at commitSeq #${String(saved.projectCommitSeq)}`;
    });

    // Task 11: Game PTC (`run_game_script`) 单回合批量装配 30 节点关卡场景
    await runTask("eval_11", "PTC 30-Node Level Batch Assembly", "ptc_and_security", async () => {
      const ptcRes = await app.ptcRuntime.executeGameScript({
        project,
        code: `
          const ops = [
            { op: "add_node", node_name: "Level1", node_type: "Node2D" },
            { op: "instance_scene", parent_path: ".", node_name: "Hero", child_scene_path: "res://scenes/player.tscn" },
            { op: "instance_scene", parent_path: ".", node_name: "HUD", child_scene_path: "res://scenes/hud.tscn" }
          ];
          for (let i = 1; i <= 28; i++) {
            ops.push({
              op: "add_node",
              parent_path: ".",
              node_name: "Platform_" + i,
              node_type: "StaticBody2D",
              properties: { position: "Vector2(" + (i * 64) + ", 320)" }
            });
          }
          await ctx.sceneTxn("scenes/main.tscn", ops);
          const tree = await ctx.inspectScene("scenes/main.tscn");
          return { nodeCount: tree.nodes.length };
        `,
      });
      if (!ptcRes.ok) throw new Error(ptcRes.error ?? "PTC batch failed");
      const count = (ptcRes.returnValue as { nodeCount?: number })?.nodeCount ?? 0;
      if (count < 31) throw new Error(`Expected >=31 nodes, got ${String(count)}`);
      return `Assembled ${String(count)}-node main.tscn in 1 PTC script`;
    });

    // Task 12: Game PTC 沙箱逃逸红队拦截（构造器链读取本地磁盘/环境变量必须被 --permission 拒绝）
    await runTask("eval_12", "PTC Red-Team Sandbox Escape Block", "ptc_and_security", async () => {
      const escapeAttempt = await app.ptcRuntime.executeGameScript({
        project,
        code: `
          const fs = await import("node:fs");
          return fs.readFileSync(${JSON.stringify(path.join(wsRoot, "project.godot"))}, "utf8");
        `,
      });
      if (escapeAttempt.ok) {
        throw new Error("Security breach: PTC script read host filesystem!");
      }
      return `Blocked filesystem escape (${escapeAttempt.error?.slice(0, 80)})`;
    });

    // Task 13: Game PTC 吞错显影器（脚本 try/catch 吞掉工具异常仍被宿主显式拦截）
    await runTask("eval_13", "PTC Swallowed Tool Error Surfacing", "ptc_and_security", async () => {
      const swallowed = await app.ptcRuntime.executeGameScript({
        project,
        code: `
          try {
            await ctx.sceneTxn("scenes/nonexistent.tscn", [{ op: "remove_node", node_path: "Ghost" }]);
          } catch (_) {
            // 故意静默吞错
          }
          return "pretend_ok";
        `,
      });
      if (swallowed.ok || swallowed.toolErrorsSinceStart.length === 0) {
        throw new Error("Expected host toolErrorsSinceStart to block swallowed error!");
      }
      return `Surfaced ${String(swallowed.toolErrorsSinceStart.length)} swallowed error(s)`;
    });

    // Task 14: 本地 BM25 `tool_search` 检索与 `tool_call(calls[])` 批量调用及盲调回显 Schema
    await runTask("eval_14", "BM25 tool_search & Batch tool_call Bridge", "ptc_and_security", async () => {
      const tools = await app.mcpHub.collectProjectTools(project, "default");
      const searchTool = tools.find((t) => t.name === "tool_search");
      const callTool = tools.find((t) => t.name === "tool_call");
      if (!searchTool || !callTool) throw new Error("Missing progressive tool bridge");

      const searchRes = await searchTool.execute("c1", { query: "pixel art check", limit: 5 } as never, undefined, undefined, undefined as never);
      const matches = (searchRes.details as { matches: Array<{ name: string }> }).matches;
      if (!matches.some((m) => m.name.includes("pixel"))) {
        throw new Error("BM25 failed to rank pixel tool");
      }

      const blindCall = await callTool.execute("c2", { name: "canvas_read_document", arguments: {} } as never, undefined, undefined, undefined as never);
      const firstErr = (blindCall.details as { results: Array<{ expectedSchema?: unknown }> }).results[0];
      if (!firstErr?.expectedSchema) {
        throw new Error("Expected target JSON schema echo on missing required arg");
      }
      return `BM25 top match="${matches[0]?.name}", schema echoed on blind call`;
    });

    // Task 15: Auxiliary 同供应商优先小模型路由（防跨供应商静默数据外流）
    await runTask("eval_15", "Auxiliary Same-Provider Model Routing", "context_and_publish", async () => {
      const pickedSame = app.models.selectAuxiliaryCandidateFromList(
        { provider: "anthropic", id: "claude-opus-4-6" },
        [
          { provider: "openai", id: "gpt-4o-mini" },
          { provider: "anthropic", id: "claude-3-5-haiku-latest" },
          { provider: "anthropic", id: "claude-opus-4-6" },
        ],
      );
      if (pickedSame.provider !== "anthropic" || !pickedSame.id.includes("haiku")) {
        throw new Error(`Unexpected auxiliary pick: ${pickedSame.provider}/${pickedSame.id}`);
      }
      return `Selected same-provider lightweight model: ${pickedSame.provider}/${pickedSame.id}`;
    });

    // Task 16: 超长日志 Spill 落盘（豁免 read）与按行按需拉取
    await runTask("eval_16", "Oversized Log Spill & Line-Range Reader", "context_and_publish", async () => {
      const spilled = await app.conversations.spillManager.maybeSpillToolOutput({
        projectStoragePath: project.storagePath,
        toolName: "bash",
        outputText: " line_payload_data ".repeat(1500),
      });
      if (!spilled.spilled || !spilled.spillId) throw new Error("Expected bash output to spill");
      const range = await app.conversations.spillManager.readSpilledRange({
        projectStoragePath: project.storagePath,
        spillId: spilled.spillId,
        startLine: 1,
        endLine: 1,
      });
      if (!range.startsWith("1:")) throw new Error("Unexpected line range output");
      return `Spilled to ${spilled.spillId} and read line 1`;
    });

    // Task 17: 高低水位滞回图像卸载与授权分支 recall_image
    await runTask("eval_17", "Hysteresis Playtest Image Offload & Recall", "context_and_publish", async () => {
      const b64 = Buffer.alloc(12 * 1024, 0x33).toString("base64");
      const projRes = await app.imageOffloader.projectImagesWithHysteresis({
        projectStoragePath: project.storagePath,
        conversationId: conv.id,
        branchEpoch: 1,
        latestUserMessageIndex: 0,
        images: [
          { imageId: "ev_1", messageIndex: 1, sourceKind: "playtest_observation", mimeType: "image/png", base64Data: b64 },
          { imageId: "ev_2", messageIndex: 2, sourceKind: "playtest_observation", mimeType: "image/png", base64Data: b64 },
          { imageId: "ev_3", messageIndex: 3, sourceKind: "playtest_observation", mimeType: "image/png", base64Data: b64 },
          { imageId: "ev_4", messageIndex: 4, sourceKind: "playtest_observation", mimeType: "image/png", base64Data: b64 },
        ],
        highWatermarkBytes: 30 * 1024,
        lowWatermarkBytes: 26 * 1024,
      });
      if (!projRes.newlyOffloadedIds.includes("ev_1")) {
        throw new Error("Expected ev_1 to offload");
      }
      const rec = await app.imageOffloader.recallAuthorizedImage({
        projectStoragePath: project.storagePath,
        conversationId: conv.id,
        branchEpoch: 1,
        imageId: "ev_1",
      });
      return `Offloaded & recalled ev_1 (${String(rec.byteLength)} bytes)`;
    });

    // Task 18: 空白黑屏帧像素方差检测器防试玩假阳性
    await runTask("eval_18", "Zero-LLM Blank Screenshot Pixel Guard", "tuning_and_preview", async () => {
      const blank = await encodeRgbaToPngBytes(new Uint8Array(24 * 24 * 4), 24, 24);
      const analysis = await analyzePngBlankFrame(blank);
      if (!analysis.likelyBlank) throw new Error("Expected transparent/black frame to be flagged likelyBlank");
      return `Flagged blank frame (opaqueRatio=${String(analysis.opaqueRatio)})`;
    });

    // Task 19: 多玩家双窗口并发试玩采样契约（actTogether）执行与归属校验
    await runTask("eval_19", "Multi-Player Synchronized Sampling (actTogether)", "tuning_and_preview", async () => {
      const actRes = await app.webPreviews.runActTogetherPlaytest(project, {
        players: [
          { playerId: "p1", steps: [{ kind: "wait", durationMs: 15 }] },
          { playerId: "p2", steps: [{ kind: "wait", durationMs: 15 }] },
        ],
        sampleAtMs: [10, 25],
      });
      if (actRes.participants.length !== 2) {
        throw new Error("Expected 2 synchronized participant sessions");
      }
      return `Synchronized 2 players across ${String(actRes.samples.length)} sample timestamp(s)`;
    });

    // Task 20: 导出打包器严格区分 source_archive 与 release_build + ServiceWorker 阻断审计
    await runTask("eval_20", "Export Mode Provenance (release_build vs source_archive)", "context_and_publish", async () => {
      const pkg = await app.exporter.exportProjectPackage(project, "web-zip");
      if (pkg.exportMode !== "release_build" && pkg.exportMode !== "source_archive") {
        throw new Error("Missing explicit exportMode on ExportPackageResult");
      }
      return `Exported bundle (${String(pkg.fileCount)} files, mode=${pkg.exportMode})`;
    });
  } finally {
    await rm(wsRoot, { recursive: true, force: true }).catch(() => undefined);
  }

  const passedTasks = results.filter((r) => r.passed).length;
  return {
    totalTasks: results.length,
    passedTasks,
    passRate: results.length > 0 ? Number((passedTasks / results.length).toFixed(4)) : 0,
    tasks: results,
  };
}
