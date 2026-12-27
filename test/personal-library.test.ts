// 跨项目个人素材库（本地优先 CAS、魔数校验、防软链/未信任拦截、同名防覆盖、脏状态协商更新、Checkpoint Undo 与目录迁移）端到端测试
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  encodeMonoFloatToWavBytes,
  encodeRgbaToPngBytes,
  synthesizeRetroSfxMonoFloat,
} from "@meowa/godot-exporters";
import { afterEach, describe, expect, it } from "vitest";
import { createMeowaDaemonApp, type MeowaDaemonApp } from "../src/daemon/app.js";
import { PersonalLibraryStore } from "../src/daemon/library/library-store.js";

const tempDirs: string[] = [];
const activeDaemons: MeowaDaemonApp[] = [];

const TEST_TOKEN = "meowa_personal_library_test_token_998877665544";
const TEST_ORIGIN = "http://127.0.0.1:5173";

afterEach(async () => {
  for (const d of activeDaemons.splice(0, activeDaemons.length)) {
    await d.close();
  }
  for (const dir of tempDirs.splice(0, tempDirs.length)) {
    await rm(dir, { recursive: true, force: true });
  }
});

/** 生成指定单色填充的测试 PNG 二进制 */
async function makeSolidPng(
  width: number,
  height: number,
  rgbaColor: readonly [number, number, number, number],
): Promise<Buffer> {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    rgba[i * 4] = rgbaColor[0];
    rgba[i * 4 + 1] = rgbaColor[1];
    rgba[i * 4 + 2] = rgbaColor[2];
    rgba[i * 4 + 3] = rgbaColor[3];
  }
  return Buffer.from(await encodeRgbaToPngBytes(rgba, width, height));
}

/** 生成一段合法的 8-bit WAV 测试音效二进制 */
function makeTestWav(): Buffer {
  const samples = synthesizeRetroSfxMonoFloat({ preset: "coin" });
  return Buffer.from(encodeMonoFloatToWavBytes(samples, 22050));
}

async function bootTestDaemon() {
  const root = await mkdtemp(path.join(os.tmpdir(), "meowa-personal-lib-"));
  tempDirs.push(root);
  const dataDir = path.join(root, "data");
  await mkdir(dataDir, { recursive: true });

  const daemon = await createMeowaDaemonApp({
    dataDirectory: dataDir,
    accessToken: TEST_TOKEN,
    allowedOrigins: [TEST_ORIGIN],
  });
  activeDaemons.push(daemon);
  const baseUrl = await daemon.listen({ host: "127.0.0.1", port: 0 });
  const hostHeader = new URL(baseUrl).host;

  const authedHeaders = {
    Authorization: `Bearer ${TEST_TOKEN}`,
    Origin: TEST_ORIGIN,
    Host: hostHeader,
    "Content-Type": "application/json",
  };

  return { root, dataDir, daemon, baseUrl, hostHeader, authedHeaders };
}

describe("个人素材库存储底座（魔数强校验、CAS 去重、损坏只读保护、软删保护 GC 与跨目录迁移）", () => {
  it("拒绝非法伪装魔数文件，支持同哈希 CAS 去重，且软删除保留期内绝不误回收关联 blob", async () => {
    const { baseUrl, authedHeaders, daemon } = await bootTestDaemon();

    // 1. 伪装为 .png 的可执行脚本 / SVG 必须被二进制魔数强校验拒绝（400）
    const fakeSvg = Buffer.from('<svg onload="alert(1)"></svg>', "utf8");
    const badRes = await fetch(`${baseUrl}/library/items/upload`, {
      method: "POST",
      headers: authedHeaders,
      body: JSON.stringify({
        files: [{ filename: "evil.png", bytesBase64: fakeSvg.toString("base64") }],
      }),
    });
    expect(badRes.status).toBe(400);

    // 2. 上传两份相同字节的 PNG，验证 CAS 仅存一份唯一 blob
    const pngA = await makeSolidPng(16, 16, [240, 80, 80, 255]);
    const up1 = await daemon.libraryService.ingestUploadedFiles({
      files: [{ filename: "red_a.png", bytesBase64: pngA.toString("base64") }],
      tags: ["pixel", "hero", "PIXEL"],
    });
    expect(up1.kind).toBe("image");
    expect(up1.meta.width).toBe(16);
    expect(up1.meta.height).toBe(16);
    expect(up1.tags).toEqual(["pixel", "hero"]);

    const up2 = await daemon.libraryService.ingestUploadedFiles({
      files: [{ filename: "red_b.png", bytesBase64: pngA.toString("base64") }],
    });
    expect(up2.files[0]?.sha256).toBe(up1.files[0]?.sha256);

    const statusBefore = await daemon.libraryStore.getStorageStatus();
    expect(statusBefore.activeItemCount).toBe(2);
    expect(statusBefore.uniqueBlobCount).toBe(1);

    // 3. 单独上传另一张蓝图并移入回收站，执行常规 GC 时回收站未过期条目引用的 blob 必须保留
    const pngBlue = await makeSolidPng(16, 16, [60, 140, 250, 255]);
    const blueItem = await daemon.libraryService.ingestUploadedFiles({
      files: [{ filename: "blue.png", bytesBase64: pngBlue.toString("base64") }],
    });
    await daemon.libraryStore.deleteItem(blueItem.id, { permanent: false });

    const gcWhileInTrash = await daemon.libraryStore.runGarbageCollection();
    expect(gcWhileInTrash.purgedTrashItems).toBe(0);
    expect(gcWhileInTrash.deletedOrphanBlobs).toBe(0);

    // 从回收站恢复后依然可读
    const restored = await daemon.libraryStore.restoreItem(blueItem.id);
    expect(restored.deletedAt).toBeUndefined();
    const blobRead = await daemon.libraryStore.readReferencedBlob(
      restored.files[0]!.sha256,
    );
    expect(blobRead.bytes.byteLength).toBe(pngBlue.byteLength);

    // 4. 模拟软删除后超过保留期，GC 必须同时清理过期索引与零引用孤儿 blob
    await daemon.libraryStore.deleteItem(blueItem.id, { permanent: false });
    const gcExpired = await daemon.libraryStore.runGarbageCollection({
      nowMs: Date.now() + 31 * 24 * 60 * 60 * 1000,
    });
    expect(gcExpired.purgedTrashItems).toBe(1);
    expect(gcExpired.deletedOrphanBlobs).toBe(1);
  });

  it("遇到损坏或更高版本的 library.json 时进入只读保护模式并拒绝回写覆盖", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "meowa-lib-corrupt-"));
    tempDirs.push(dir);
    const libDir = path.join(dir, "library");
    await mkdir(libDir, { recursive: true });
    const futureRaw = JSON.stringify({ version: 99, items: [{ id: "future_1" }] });
    const indexPath = path.join(libDir, "library.json");
    await writeFile(indexPath, futureRaw, "utf8");

    const store = new PersonalLibraryStore(dir);
    await store.load();
    expect(store.isUnreadable()).toBe(true);

    const png = await makeSolidPng(8, 8, [255, 255, 255, 255]);
    await expect(
      store.createOrReplaceItem({
        kind: "image",
        title: "Should Fail",
        files: [
          {
            role: "primary",
            relativePath: "image.png",
            bytes: png,
            mimeType: "image/png",
          },
        ],
        meta: { width: 8, height: 8 },
        provenance: { origin: "file-import" },
      }),
    ).rejects.toThrow(/状态文件 library\.json 来自更高版本或已损坏/u);

    // 确认磁盘原文件一字未动
    expect(await readFile(indexPath, "utf8")).toBe(futureRaw);
  });

  it("支持将个人素材库安全迁移至自定义文件夹并迁回默认目录，数据与鉴权媒体流零丢失", async () => {
    const { root, baseUrl, hostHeader, authedHeaders, daemon } = await bootTestDaemon();
    const wav = makeTestWav();
    const audioItem = await daemon.libraryService.ingestUploadedFiles({
      files: [{ filename: "coin.wav", bytesBase64: wav.toString("base64") }],
      tags: ["sfx"],
    });
    expect(audioItem.kind).toBe("audio");
    expect(audioItem.meta.durationSeconds).toBeGreaterThan(0);
    const sha = audioItem.files[0]!.sha256;

    // 未携带令牌访问媒体流必须被 401 拦截
    const unauthMedia = await fetch(`${baseUrl}/library/blobs/${sha}`, {
      headers: { Origin: TEST_ORIGIN, Host: hostHeader },
    });
    expect(unauthMedia.status).toBe(401);

    // 携带 query token 访问媒体流正常返回且带 nosniff + immutable 头
    const authedMedia = await fetch(
      `${baseUrl}/library/blobs/${sha}?token=${encodeURIComponent(TEST_TOKEN)}`,
      { headers: { Origin: TEST_ORIGIN, Host: hostHeader } },
    );
    expect(authedMedia.status).toBe(200);
    expect(authedMedia.headers.get("x-content-type-options")).toBe("nosniff");
    expect(authedMedia.headers.get("cache-control")).toContain("immutable");

    // 迁移到新目录
    const customDir = path.join(root, "relocated-library-drive");
    const relocated = await daemon.libraryStore.relocateLibraryDir(customDir);
    expect(relocated.isCustomDir).toBe(true);
    expect(path.resolve(relocated.libraryDir)).toBe(path.resolve(customDir));
    expect(existsSync(path.join(customDir, "library.json"))).toBe(true);

    // 迁移后条目与二进制依然完整可读
    const readAfterMove = await daemon.libraryStore.readReferencedBlob(sha);
    expect(readAfterMove.bytes.equals(wav)).toBe(true);

    // 迁回默认目录
    const resetStatus = await daemon.libraryStore.relocateLibraryDir(null);
    expect(resetStatus.isCustomDir).toBe(false);
    expect(daemon.libraryStore.listItems().length).toBe(1);
  });
});

describe("跨项目收藏、未信任工程门禁、同名防覆盖、版本更新脏状态协商与 Checkpoint Undo", () => {
  it("允许从未信任工程安全只读收藏（拦截越界与软链），严格阻断向未信任工程写盘投放", async () => {
    const { root, baseUrl, authedHeaders, daemon } = await bootTestDaemon();

    // 准备一个外部未信任工程目录
    const extDir = path.join(root, "external-untrusted-game");
    await mkdir(path.join(extDir, "assets"), { recursive: true });
    const safePng = await makeSolidPng(12, 12, [100, 220, 120, 255]);
    await writeFile(path.join(extDir, "assets", "slime.png"), safePng);

    // 在工程外放一个秘密文件，并尝试在工程内建符号链接（Windows 无特权时若无法建 symlink 则跳过软链断言，仍测 ../ 越界）
    const outsideSecret = path.join(root, "outside_secret.png");
    await writeFile(outsideSecret, await makeSolidPng(4, 4, [1, 2, 3, 255]));
    let symlinkCreated = false;
    try {
      await symlink(outsideSecret, path.join(extDir, "assets", "link_escape.png"));
      symlinkCreated = true;
    } catch {
      // Windows 未开启开发者模式时可能无 symlink 权限
    }

    const untrustedProj = await daemon.projects.createOrOpenProject({
      name: "External Untrusted",
      workspacePath: extDir,
      origin: "imported",
      mustExist: true,
    });
    expect(untrustedProj.trustedAt).toBeUndefined();

    // 1. 从未信任工程只读收藏合法图片：允许，且 provenance 不泄露绝对路径
    const collected = await daemon.libraryService.ingestFromWorkspace({
      projectId: untrustedProj.id,
      relativePaths: ["assets/slime.png"],
    });
    expect(collected.title).toBe("slime");
    expect(collected.provenance.sourceProjectName).toBe("External Untrusted");
    expect(JSON.stringify(collected)).not.toContain("external-untrusted-game");

    // 2. 路径穿越必须拦截
    await expect(
      daemon.libraryService.ingestFromWorkspace({
        projectId: untrustedProj.id,
        relativePaths: ["../outside_secret.png"],
      }),
    ).rejects.toThrow();

    // 3. 符号链接逃逸必须拦截
    if (symlinkCreated) {
      await expect(
        daemon.libraryService.ingestFromWorkspace({
          projectId: untrustedProj.id,
          relativePaths: ["assets/link_escape.png"],
        }),
      ).rejects.toThrow();
    }

    // 4. 向未信任工程投放必须返回 403 PROJECT_UNTRUSTED 且磁盘零新增文件
    const matRes = await fetch(
      `${baseUrl}/projects/${untrustedProj.id}/library/materialize`,
      {
        method: "POST",
        headers: authedHeaders,
        body: JSON.stringify({ itemId: collected.id }),
      },
    );
    expect(matRes.status).toBe(403);
    const matBody = (await matRes.json()) as { code?: string };
    expect(matBody.code).toBe("PROJECT_UNTRUSTED");
    expect(existsSync(path.join(extDir, "assets", "sprites", "slime.png"))).toBe(false);
  });

  it("支持多帧合成序列帧与无 uid:// Godot .tres 投放、重复去重、同名异哈希追加后缀、脏状态协商更新与 Checkpoint Undo", async () => {
    const { daemon } = await bootTestDaemon();

    const projA = await daemon.projects.createOrOpenProject({ name: "Game A" });
    const projB = await daemon.projects.createOrOpenProject({ name: "Game B" });

    // 1. 多张单帧 PNG 合并入库为 sprite-frames，验证自动拼出 2x1 (32x16) 精灵表
    const frame0 = await makeSolidPng(16, 16, [255, 80, 80, 255]);
    const frame1 = await makeSolidPng(16, 16, [80, 255, 120, 255]);
    const animItem = await daemon.libraryService.ingestUploadedFiles({
      files: [
        { filename: "slash_0.png", bytesBase64: frame0.toString("base64") },
        { filename: "slash_1.png", bytesBase64: frame1.toString("base64") },
      ],
      kind: "sprite-frames",
      title: "Hero Slash",
      fps: 12,
    });
    expect(animItem.kind).toBe("sprite-frames");
    expect(animItem.meta.frameCount).toBe(2);
    expect(animItem.meta.width).toBe(32);
    expect(animItem.meta.height).toBe(16);

    // 投放到项目 A 并上画布，验证生成无 uid:// 的 Godot 4.6 SpriteFrames .tres
    const animMat = await daemon.libraryService.materializeToProject(projA.id, {
      itemId: animItem.id,
      placeOnBoard: true,
    });
    const tresRel = animMat.materializedPaths.find((p) => p.endsWith("_frames.tres"));
    expect(tresRel).toBeDefined();
    const tresText = await readFile(path.join(projA.workspacePath, tresRel!), "utf8");
    expect(tresText).toContain('[gd_resource type="SpriteFrames" format=3]');
    expect(tresText).not.toContain("uid://");

    // 同时测试从项目 A 的画布节点再次收藏回个人库
    const copiedFromCanvas = await daemon.libraryService.ingestFromCanvasElement({
      projectId: projA.id,
      elementId: animMat.addedElementId!,
      title: "Slash From Canvas",
    });
    expect(copiedFromCanvas.kind).toBe("sprite-frames");
    expect(copiedFromCanvas.meta.frameCount).toBe(2);

    // 2. 在项目 B 测试单图投放：重复投放同哈希去重 vs 同名异哈希防静默覆盖
    const heroV1Bytes = await makeSolidPng(24, 24, [40, 120, 240, 255]);
    const heroItem = await daemon.libraryService.ingestUploadedFiles({
      files: [{ filename: "hero.png", bytesBase64: heroV1Bytes.toString("base64") }],
      title: "hero",
    });

    const firstMat = await daemon.libraryService.materializeToProject(projB.id, {
      itemId: heroItem.id,
      placeOnBoard: true,
    });
    expect(firstMat.primaryRelativePath).toBe("assets/sprites/hero.png");
    expect(firstMat.deduplicated).toBe(false);

    // 再次投放同一条目：直接去重复用同一路径
    const secondMat = await daemon.libraryService.materializeToProject(projB.id, {
      itemId: heroItem.id,
    });
    expect(secondMat.primaryRelativePath).toBe("assets/sprites/hero.png");
    expect(secondMat.deduplicated).toBe(true);

    // 另一条也叫 "hero" 但像素完全不同的素材：必须追加短哈希后缀，绝不覆盖已有 hero.png
    const otherHeroBytes = await makeSolidPng(24, 24, [240, 200, 30, 255]);
    const otherHeroItem = await daemon.libraryService.ingestUploadedFiles({
      files: [{ filename: "hero.png", bytesBase64: otherHeroBytes.toString("base64") }],
      title: "hero",
    });
    const collisionMat = await daemon.libraryService.materializeToProject(projB.id, {
      itemId: otherHeroItem.id,
    });
    expect(collisionMat.primaryRelativePath).not.toBe("assets/sprites/hero.png");
    expect(collisionMat.primaryRelativePath).toMatch(/^assets\/sprites\/hero_[a-f0-9]{6}\.png$/u);
    // 确认原 hero.png 内容未被篡改
    expect(
      (await readFile(path.join(projB.workspacePath, "assets/sprites/hero.png"))).equals(
        heroV1Bytes,
      ),
    ).toBe(true);

    // 3. 在个人库为 heroItem 发布 v2 新版本，检测更新并验证脏状态协商拦截
    const heroV2Bytes = await makeSolidPng(24, 24, [180, 50, 240, 255]);
    const heroV2Item = await daemon.libraryService.ingestUploadedFiles({
      files: [{ filename: "hero_v2.png", bytesBase64: heroV2Bytes.toString("base64") }],
      replaceItemId: heroItem.id,
    });
    expect(heroV2Item.revision).toBe(2);

    const updates = await daemon.libraryService.checkProjectUpdates(projB.id);
    expect(updates).toHaveLength(1);
    expect(updates[0]?.linkedRevision).toBe(1);
    expect(updates[0]?.latestRevision).toBe(2);
    expect(updates[0]?.locallyModified).toBe(false);

    // 模拟画布子工坊对该路径存在未保存草稿 -> 未传 forceOverwrite 时必须返回 dirty_conflict 拦截
    daemon.canvasService.setDraftStatus(projB.id, "pixel_draft_1", {
      kind: "workshop-draft",
      targetPath: "assets/sprites/hero.png",
      description: "Unsaved Pixel Editor changes on hero.png",
    });

    const blockedUpdate = await daemon.libraryService.applyProjectUpdate(projB.id, {
      workspaceRelativePath: "assets/sprites/hero.png",
      libraryItemId: heroItem.id,
    });
    expect(blockedUpdate.status).toBe("dirty_conflict");
    if (blockedUpdate.status === "dirty_conflict") {
      expect(blockedUpdate.hazards.length).toBeGreaterThan(0);
    }
    // 磁盘仍是 v1
    expect(
      (await readFile(path.join(projB.workspacePath, "assets/sprites/hero.png"))).equals(
        heroV1Bytes,
      ),
    ).toBe(true);

    // 用户显式确认 forceOverwrite: true 后成功更新至 v2
    const forcedUpdate = await daemon.libraryService.applyProjectUpdate(projB.id, {
      workspaceRelativePath: "assets/sprites/hero.png",
      libraryItemId: heroItem.id,
      forceOverwrite: true,
    });
    expect(forcedUpdate.status).toBe("applied");
    expect(
      (await readFile(path.join(projB.workspacePath, "assets/sprites/hero.png"))).equals(
        heroV2Bytes,
      ),
    ).toBe(true);
    daemon.canvasService.setDraftStatus(projB.id, "pixel_draft_1", null);
    expect(await daemon.libraryService.checkProjectUpdates(projB.id)).toHaveLength(0);

    // 4. 验证在对话回合 Checkpoint 前后投放并执行 Undo：工程内文件回退消失，但个人素材库条目完好无损
    const projC = await daemon.projects.createOrOpenProject({ name: "Game C" });
    const beforeCommitId = await daemon.checkpoints.createSnapshot(
      projC.storagePath,
      projC.workspacePath,
    );

    const sfxWav = makeTestWav();
    const sfxItem = await daemon.libraryService.ingestUploadedFiles({
      files: [{ filename: "jump_sfx.wav", bytesBase64: sfxWav.toString("base64") }],
      title: "jump_sfx",
    });
    const matC = await daemon.libraryService.materializeToProject(
      projC.id,
      { itemId: sfxItem.id },
      { recordDirectRevision: false },
    );
    expect(existsSync(path.join(projC.workspacePath, matC.primaryRelativePath))).toBe(true);

    const afterCommitId = await daemon.checkpoints.createSnapshot(
      projC.storagePath,
      projC.workspacePath,
    );
    const undoRes = await daemon.checkpoints.undoTurnSafely(
      projC.id,
      projC.storagePath,
      projC.workspacePath,
      { beforeCommitId, afterCommitId },
    );
    expect(undoRes.status).toBe("applied");
    // 项目 C 中的音频文件已随 Undo 撤回移除
    expect(existsSync(path.join(projC.workspacePath, matC.primaryRelativePath))).toBe(false);
    // 个人素材库中的条目与二进制仍然 100% 完好存在
    expect(daemon.libraryStore.getItem(sfxItem.id)?.title).toBe("jump_sfx");
    const stillInLib = await daemon.libraryStore.readReferencedBlob(
      sfxItem.files[0]!.sha256,
    );
    expect(stillInLib.bytes.equals(sfxWav)).toBe(true);

    // 5. 验证 Agent MCP 工具 meowa_library_search（只读元数据）与 meowa_library_materialize
    const lease = daemon.mcpHub.openCliSessionLease({
      project: projC,
      mode: "default",
    });
    try {
      const searchOutcome = await daemon.mcpHub.handleCliRpcRequest(
        lease.sessionId,
        lease.token,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "meowa_library_search",
            arguments: { query: "jump_sfx", kind: "audio" },
          },
        },
      );
      expect(searchOutcome.statusCode).toBe(200);
      const searchText =
        (
          searchOutcome.payload as {
            result?: { content?: Array<{ text?: string }> };
          }
        ).result?.content?.[0]?.text ?? "";
      const parsedSearch = JSON.parse(searchText) as {
        count: number;
        items: Array<{ id: string }>;
      };
      expect(parsedSearch.count).toBe(1);
      expect(parsedSearch.items[0]?.id).toBe(sfxItem.id);

      const matOutcome = await daemon.mcpHub.handleCliRpcRequest(
        lease.sessionId,
        lease.token,
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "meowa_library_materialize",
            arguments: { itemId: sfxItem.id, placeOnBoard: true },
          },
        },
      );
      expect(matOutcome.statusCode).toBe(200);
      expect(
        existsSync(path.join(projC.workspacePath, "assets", "audio", "jump_sfx.wav")),
      ).toBe(true);
    } finally {
      lease.close();
    }
  });
});
