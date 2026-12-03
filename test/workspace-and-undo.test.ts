// 工作区原子写入协调器、快照目录排除规则（.godot / .meowa/local / .meowa/raw）与三方脏状态安全 Undo 单元测试
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WorkspaceCheckpointStore } from "../src/daemon/workspace/checkpoints.js";
import {
  OptimisticConcurrencyError,
  WorkspaceWriteCoordinator,
} from "../src/daemon/workspace/write-coordinator.js";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("WorkspaceWriteCoordinator 与 WorkspaceCheckpointStore 安全回滚闭环", () => {
  it("严格拦截越界路径与乐观锁哈希冲突", async () => {
    const ws = await makeTempDir("meowa-coord-");
    const coordinator = new WorkspaceWriteCoordinator();

    await expect(
      coordinator.writeBatchAtomically(ws, [{ relativePath: "../outside.txt", content: "bad" }]),
    ).rejects.toThrow(/非法越界路径/u);

    const first = await coordinator.writeBatchAtomically(ws, [
      { relativePath: "design/gdd.md", content: "# V1", expectedSha256: null },
    ]);
    const v1Sha = first.sha256ByPath["design/gdd.md"]!;
    expect(v1Sha).toHaveLength(64);

    // 模拟外部修改导致哈希不匹配时拒绝静默覆盖
    await writeFile(path.join(ws, "design/gdd.md"), "# External Edit", "utf8");
    await expect(
      coordinator.writeBatchAtomically(ws, [
        { relativePath: "design/gdd.md", content: "# V2", expectedSha256: v1Sha },
      ]),
    ).rejects.toBeInstanceOf(OptimisticConcurrencyError);
  });

  it("快照精确排除任意深度的 .godot、.meowa/local 票据与 .meowa/raw 原图，同时保留被 .gitignore 忽略的画布与分层源工程", async () => {
    const ws = await makeTempDir("meowa-ws-");
    const storage = await makeTempDir("meowa-store-");
    const coordinator = new WorkspaceWriteCoordinator();
    const store = new WorkspaceCheckpointStore(coordinator);

    await writeFile(path.join(ws, ".gitignore"), ".meowa/\n", "utf8");
    await mkdir(path.join(ws, "subgame", ".godot", "imported"), { recursive: true });
    await mkdir(path.join(ws, ".meowa", "local"), { recursive: true });
    await mkdir(path.join(ws, ".meowa", "raw"), { recursive: true });
    await mkdir(path.join(ws, ".meowa", "canvas"), { recursive: true });
    await mkdir(path.join(ws, ".meowa", "sources", "hero"), { recursive: true });

    await writeFile(path.join(ws, "subgame", "main.tscn"), "[gd_scene format=3]\n", "utf8");
    await writeFile(path.join(ws, "subgame", ".godot", "imported", "tex.ctex"), "cache", "utf8");
    await writeFile(path.join(ws, ".meowa", "local", "bridge.json"), '{"token":"secret"}', "utf8");
    await writeFile(path.join(ws, ".meowa", "raw", "draft.png"), "huge-raw", "utf8");
    await writeFile(path.join(ws, ".meowa", "canvas", "main.json"), '{"elements":[]}', "utf8");
    await writeFile(path.join(ws, ".meowa", "sources", "hero", "manifest.json"), '{"layers":1}', "utf8");

    const commitId = await store.createSnapshot(storage, ws);
    const manifest = await store.readCommit(storage, commitId);

    expect(manifest.files["subgame/main.tscn"]).toBeDefined();
    expect(manifest.files[".meowa/canvas/main.json"]).toBeDefined();
    expect(manifest.files[".meowa/sources/hero/manifest.json"]).toBeDefined();

    // 验证敏感票据、引擎导入缓存与原图缓存绝不进入快照
    expect(manifest.files["subgame/.godot/imported/tex.ctex"]).toBeUndefined();
    expect(manifest.files[".meowa/local/bridge.json"]).toBeUndefined();
    expect(manifest.files[".meowa/raw/draft.png"]).toBeUndefined();
  });

  it("在外部 Godot 场景处于未保存脏状态或磁盘有后续手改时阻止静默回滚，确认后精确还原", async () => {
    const ws = await makeTempDir("meowa-undo-ws-");
    const storage = await makeTempDir("meowa-undo-store-");
    const coordinator = new WorkspaceWriteCoordinator();
    const store = new WorkspaceCheckpointStore(coordinator);

    await writeFile(path.join(ws, "player.gd"), "extends CharacterBody2D\nvar speed = 100\n", "utf8");
    const beforeId = await store.createSnapshot(storage, ws);

    // 模拟一轮 AI 修改与新增文件
    await writeFile(path.join(ws, "player.gd"), "extends CharacterBody2D\nvar speed = 250\n", "utf8");
    await writeFile(path.join(ws, "enemy.tscn"), "[gd_scene format=3]\n", "utf8");
    const afterId = await store.createSnapshot(storage, ws);

    // 注册模拟外部 Godot 编辑器存在未保存脏场景的探针
    let externalGodotDirty = true;
    store.registerDirtyInspector(async (_projectId, affected) => {
      if (externalGodotDirty && affected.includes("enemy.tscn")) {
        return [
          {
            source: "external-godot-scene",
            targetPath: "enemy.tscn",
            description: "外部 Godot 编辑器中打开了未保存的 enemy.tscn",
          },
        ];
      }
      return [];
    });

    // 1. 首次尝试不带 forceOverwrite，必须返回 requires-confirmation 且不碰磁盘
    const blocked = await store.undoTurnSafely("proj-1", storage, ws, {
      beforeCommitId: beforeId,
      afterCommitId: afterId,
    });
    expect(blocked.status).toBe("requires-confirmation");
    expect(blocked.hazards).toHaveLength(1);
    expect(await readFile(path.join(ws, "player.gd"), "utf8")).toContain("speed = 250");

    // 2. 用户确认强制覆盖后执行回滚，验证修改被还原且本轮新增文件被清理
    const forced = await store.undoTurnSafely("proj-1", storage, ws, {
      beforeCommitId: beforeId,
      afterCommitId: afterId,
      forceOverwrite: true,
    });
    expect(forced.status).toBe("applied");
    expect(forced.changedPaths).toEqual(["enemy.tscn", "player.gd"]);
    expect(await readFile(path.join(ws, "player.gd"), "utf8")).toContain("speed = 100");
    expect(await stat(path.join(ws, "enemy.tscn")).catch(() => null)).toBeNull();
  });
});
