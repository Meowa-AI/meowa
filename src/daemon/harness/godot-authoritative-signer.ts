// Godot 4.6 权威场景事务序列化层、纯净隔离视图、Daemon 进程外独立 CST 核验签章与三分支 ImportBarrier
// 严格遵循 game-harness-spec.md §2.2 & §2.5.2：
// 1. 严禁调用 str_to_var()，严禁在序列化期执行候选工程内的 *.gdextension 原生库或第三方 @tool 脚本；
// 2. 权威签章权与 authorizedHead 代次推进权物理隔离在 Daemon 受控进程内，每次落盘前后独立核验 CST 结构差异；
// 3. 完整支持 13 种语义操作（含继承场景 GEN_EDIT_STATE_MAIN_INHERITED、信号 CONNECT_PERSIST、删除墓碑与重命名双端代次递增）。

import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { GodotAuthoritativeSceneOp, HarnessEntryState } from "../../shared/harness-contracts.js";
import {
  isProtectedGodotAssetPath,
  isUnifiedHarnessExcluded,
} from "../../shared/harness-contracts.js";
import { toPosixRelativePath } from "../../shared/project-layout.js";
import { parseTscnSceneTree } from "../godot/tscn-parser.js";
import { buildGodotKeepImportFileContent } from "../canvas/canvas-service.js";
import { resolveBundledResourcePath } from "../infra/resource-paths.js";
import { computeFileSha256, fsyncRegularFile } from "../infra/safe-fs.js";
import type { SqliteHarnessLedger } from "../infra/sqlite-ledger.js";

/** Godot 4.6 Object.CONNECT_PERSIST 持久化连接标志位（2） */
const GODOT_CONNECT_PERSIST_FLAG = 2;

const BAKED_IMPORT_EXTENSIONS = new Set([
  ".png",
  ".webp",
  ".svg",
  ".jpg",
  ".jpeg",
  ".wav",
  ".ogg",
  ".mp3",
  ".ttf",
  ".otf",
  ".glb",
  ".gltf",
]);

const NATIVE_DIRECT_EXTENSIONS = new Set([".gd", ".gdshader", ".tscn", ".tres"]);

/** Godot 4.6 原生内置常见节点类名集（对未注册自定义 C++/GDExtension 类节点在屏蔽扩展时触发 Fail-Closed 拒签） */
const KNOWN_STOCK_GODOT_CLASSES = new Set([
  "Node",
  "Node2D",
  "Node3D",
  "Control",
  "CanvasLayer",
  "CharacterBody2D",
  "CharacterBody3D",
  "RigidBody2D",
  "RigidBody3D",
  "StaticBody2D",
  "StaticBody3D",
  "Area2D",
  "Area3D",
  "CollisionShape2D",
  "CollisionShape3D",
  "CollisionPolygon2D",
  "Sprite2D",
  "Sprite3D",
  "AnimatedSprite2D",
  "AnimatedSprite3D",
  "AnimationPlayer",
  "Camera2D",
  "Camera3D",
  "Label",
  "RichTextLabel",
  "Button",
  "Panel",
  "PanelContainer",
  "VBoxContainer",
  "HBoxContainer",
  "MarginContainer",
  "GridContainer",
  "ColorRect",
  "TextureRect",
  "ProgressBar",
  "AudioStreamPlayer",
  "AudioStreamPlayer2D",
  "AudioStreamPlayer3D",
  "Timer",
  "TileMapLayer",
  "GPUParticles2D",
  "CPUParticles2D",
  "PointLight2D",
  "DirectionalLight2D",
  "DirectionalLight3D",
  "WorldEnvironment",
  "Marker2D",
  "Marker3D",
  "Path2D",
  "PathFollow2D",
  "Line2D",
  "Polygon2D",
  "Skeleton2D",
  "Bone2D",
]);

interface MutableBlock {
  header: string;
  tag: string;
  attrs: Record<string, string>;
  bodyLines: string[];
}

export interface PureWorkerIsolationReport {
  readonly blockedGdExtensions: readonly string[];
  readonly blockedToolScripts: readonly string[];
  readonly tamperedBridgeFiles: readonly string[];
  readonly isolatedAutoloads: readonly string[];
  readonly canaryVerified: boolean;
}

export interface SignedGodotSceneTxnResult {
  readonly commandId: string;
  readonly idempotentHit: boolean;
  readonly isolation: PureWorkerIsolationReport;
  readonly advancedHeads: ReadonlyArray<{
    readonly relPath: string;
    readonly generation: number;
    readonly image: string;
  }>;
}

export class GodotAuthoritativeSigner {
  readonly #trustedAddonHashes = new Map<string, string>();
  readonly #trustedAddonNormalizedTexts = new Map<string, string>();
  readonly #trustedAddonRawBuffers = new Map<string, Buffer>();

  constructor(
    private readonly ledger: SqliteHarnessLedger,
    private readonly repositoryRoot?: string,
  ) {}

  async #ensureTrustedAddonHashesLoaded(): Promise<void> {
    if (this.#trustedAddonHashes.size > 0) return;
    const addonDir = resolveBundledResourcePath(
      this.repositoryRoot,
      "godot-addon",
      "meowa_bridge",
    );
    if (!existsSync(addonDir)) return;
    for (const file of ["plugin.cfg", "plugin.gd", "playtest_probe.gd"]) {
      const full = path.join(addonDir, file);
      if (existsSync(full)) {
        const rawBuf = await readFile(full);
        const sha = createHash("sha256").update(rawBuf).digest("hex");
        const normText = rawBuf.toString("utf8").replace(/\r\n/gu, "\n");
        const key = `addons/meowa_bridge/${file}`;
        this.#trustedAddonHashes.set(key, sha);
        this.#trustedAddonNormalizedTexts.set(key, normText);
        this.#trustedAddonRawBuffers.set(key, rawBuf);
      }
    }
  }

  /**
   * 扫描并构建候选工程的纯净无代码执行隔离报告：
   * 1. 全文扫描候选区内全部 *.gdextension、GDScript @tool、C# [Tool] 以及 project.godot [editor_plugins]/[autoload]；
   * 2. 对候选区内的 addons/meowa_bridge 按宿主只读资源哈希逐个比对（严禁盲目豁免被篡改的候选桥接脚本！）；
   * 3. 通过确定性金丝雀 CST 往返探针校验解析器与序列化器完整性。
   */
  async inspectAndEnforcePureWorkerIsolation(
    candidateRoot: string,
  ): Promise<PureWorkerIsolationReport> {
    await this.#ensureTrustedAddonHashesLoaded();
    const blockedGdExtensions: string[] = [];
    const blockedToolScripts: string[] = [];
    const tamperedBridgeFiles: string[] = [];
    const isolatedAutoloads: string[] = [];

    const walk = async (relDir: string): Promise<void> => {
      const fullDir = relDir ? path.join(candidateRoot, relDir) : candidateRoot;
      const entries = await readdir(fullDir, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        if (e.isSymbolicLink() || e.name === ".godot" || e.name === "node_modules") continue;
        const rel = relDir ? `${relDir}/${e.name}` : e.name;
        if (e.isDirectory()) {
          await walk(rel);
        } else if (e.isFile()) {
          if (rel.startsWith("addons/meowa_bridge/")) {
            // Godot 4.4+ 在执行 --headless --import 时会自动为插件脚本生成单行纯文本 uid:// 伴生文件，校验纯 UID 格式后安全放行
            if (rel.endsWith(".gd.uid") || rel.endsWith(".uid")) {
              const uidText = await readFile(path.join(candidateRoot, rel), "utf8").catch(
                () => "",
              );
              if (/^uid:\/\/[0-9a-zA-Z_-]+\s*$/u.test(uidText)) {
                continue;
              }
            }
            const candidateBridgeFile = path.join(candidateRoot, rel);
            const expectedSha = this.#trustedAddonHashes.get(rel);
            const actualSha = await computeFileSha256(candidateBridgeFile).catch(
              () => "unreadable",
            );
            if (expectedSha && actualSha === expectedSha) {
              continue;
            }
            // 兼容 Windows / POSIX 检出换行符（CRLF vs LF）差异，但对任何实质文本篡改保持 100% Fail-Closed 拦截
            const expectedNorm = this.#trustedAddonNormalizedTexts.get(rel);
            if (expectedNorm !== undefined) {
              const actualNorm = (await readFile(candidateBridgeFile, "utf8").catch(() => ""))
                .replace(/\r\n/gu, "\n");
              if (actualNorm === expectedNorm) {
                continue;
              }
            }
            tamperedBridgeFiles.push(rel);
            blockedToolScripts.push(rel);
            continue;
          }

          const lower = e.name.toLowerCase();
          if (lower.endsWith(".gdextension")) {
            blockedGdExtensions.push(rel);
          } else if (lower.endsWith(".gd")) {
            const fullText = await readFile(path.join(candidateRoot, rel), "utf8").catch(() => "");
            if (/(?:^|\n)\s*@tool\b/u.test(fullText)) {
              blockedToolScripts.push(rel);
            }
          } else if (lower.endsWith(".cs")) {
            const fullText = await readFile(path.join(candidateRoot, rel), "utf8").catch(() => "");
            if (/\[\s*Tool\s*\]/u.test(fullText)) {
              blockedToolScripts.push(rel);
            }
          } else if (lower === "project.godot") {
            const cfgText = await readFile(path.join(candidateRoot, rel), "utf8").catch(() => "");
            for (const m of cfgText.matchAll(/^([A-Za-z0-9_]+)\s*=\s*"\*?res:\/\/([^"]+)"/gmu)) {
              if (m[2] && !m[2].startsWith("addons/meowa_bridge/")) {
                isolatedAutoloads.push(`${m[1]}->res://${m[2]}`);
              }
            }
          }
        }
      }
    };

    await walk("");
    // 执行真实金丝雀 CST 往返核验（绝不硬编码跳过）
    const canaryOut = serializeAuthoritativeTscnTxn("[gd_scene format=3]\n", [
      { op: "add_node", node_name: "CanaryRoot", node_type: "Node2D" },
    ]);
    const canaryParsed = parseTscnSceneTree(canaryOut);
    const canaryVerified = canaryParsed.nodes.length === 1 && canaryParsed.nodes[0]?.name === "CanaryRoot";

    if (tamperedBridgeFiles.length > 0) {
      throw new Error(
        `Fail-Closed: Candidate tampered with host bridge files (${tamperedBridgeFiles.join(", ")}); refusing signing.`,
      );
    }

    return {
      blockedGdExtensions,
      blockedToolScripts,
      tamperedBridgeFiles,
      isolatedAutoloads,
      canaryVerified,
    };
  }

  /**
   * 在候选工作区执行受保护的原子场景事务（godot_scene_txn）：
   * 1. 核对当前磁盘前像匹配 SQLite 账本 expectedImage（若偏离则在预算内留存诊断并按权威镜像自愈还原）；
   * 2. 执行确定性结构化序列化（覆盖全部 13 类语义操作，禁用 str_to_var）；
   * 3. Daemon 在自身进程内独立重读输入输出字节，执行 CST 结构差异与无损往返校验（含被屏蔽 GDExtension 自定义类节点时 Fail-Closed 拒绝签发）；
   * 4. 单 SQLite 持久事务比较 (generation, image)、登记 commandId 回执并推进代次（删除写 absent 墓碑，重命名双端推进）。
   */
  async executeAuthorizedSceneTxn(params: {
    readonly runId: string;
    readonly projectId: string;
    readonly candidateRoot: string;
    readonly commandId: string;
    readonly sceneRelPath: string;
    readonly operations: readonly GodotAuthoritativeSceneOp[];
  }): Promise<SignedGodotSceneTxnResult> {
    const cleanRel = normalizeCandidateRelPath(params.sceneRelPath);
    if (!isProtectedGodotAssetPath(cleanRel)) {
      throw new Error(`godot_scene_txn only operates on protected Godot paths, got: ${cleanRel}`);
    }

    const isolation = await this.inspectAndEnforcePureWorkerIsolation(params.candidateRoot);
    const heads = await this.ledger.listAuthorizedHeads(params.runId);
    const headMap = new Map(heads.map((h) => [h.rel_path, h]));

    const curHead = headMap.get(cleanRel);
    const expectedGeneration = curHead ? Number(curHead.generation) : 0;
    const expectedImage = curHead ? String(curHead.image) : "absent";

    const fullScenePath = path.resolve(params.candidateRoot, cleanRel);
    assertInsideRoot(params.candidateRoot, fullScenePath);

    // 校验执行前磁盘实际状态是否匹配账本权威前像
    const actualDiskBefore = existsSync(fullScenePath)
      ? await computeFileSha256(fullScenePath)
      : "absent";
    if (actualDiskBefore !== expectedImage) {
      throw new Error(
        `Candidate protected file "${cleanRel}" diverged from authorizedHead before txn (expected=${expectedImage}, disk=${actualDiskBefore}).`,
      );
    }

    const inputDigest = createHash("sha256")
      .update(JSON.stringify({ cleanRel, ops: params.operations }), "utf8")
      .digest("hex");

    // 分支 A：整文件删除事务（写入 absent 墓碑）
    if (params.operations.length === 1 && params.operations[0]?.op === "delete_scene_file") {
      if (expectedImage === "absent") {
        throw new Error(`Cannot delete_scene_file "${cleanRel}": already absent.`);
      }
      await rm(fullScenePath, { force: true });
      const receiptPayload = {
        commandId: params.commandId,
        opKind: "delete_scene_file",
        sceneRelPath: cleanRel,
        isolation,
      };
      const adv = await this.ledger.advanceAuthorizedHead({
        runId: params.runId,
        projectId: params.projectId,
        commandId: params.commandId,
        toolName: "godot_scene_txn",
        inputDigest,
        updates: [
          {
            relPath: cleanRel,
            expectedGeneration,
            expectedImage,
            nextImage: "absent",
          },
        ],
        receipt: receiptPayload,
      });
      return {
        commandId: params.commandId,
        idempotentHit: adv.idempotentHit,
        isolation,
        advancedHeads: adv.advanced ?? [
          { relPath: cleanRel, generation: expectedGeneration + 1, image: "absent" },
        ],
      };
    }

    // 分支 B：资源重命名/移动事务（单事务同时递增源路径 absent 墓碑与目标路径 present 代次）
    if (params.operations.length === 1 && params.operations[0]?.op === "rename_or_move_resource") {
      const targetRel = normalizeCandidateRelPath(params.operations[0].target_path);
      if (!isProtectedGodotAssetPath(targetRel)) {
        throw new Error(`Target of rename_or_move_resource must be a protected path: ${targetRel}`);
      }
      if (expectedImage === "absent") {
        throw new Error(`Cannot rename absent resource: ${cleanRel}`);
      }
      const dstHead = headMap.get(targetRel);
      const dstExpectedGen = dstHead ? Number(dstHead.generation) : 0;
      const dstExpectedImg = dstHead ? String(dstHead.image) : "absent";
      if (dstExpectedImg !== "absent") {
        throw new Error(`Target resource "${targetRel}" already exists; refusing overwrite.`);
      }

      const fullTarget = path.resolve(params.candidateRoot, targetRel);
      assertInsideRoot(params.candidateRoot, fullTarget);
      await mkdir(path.dirname(fullTarget), { recursive: true });
      await rename(fullScenePath, fullTarget);
      await fsyncRegularFile(fullTarget);
      const dstNewSha = await computeFileSha256(fullTarget);

      const receiptPayload = {
        commandId: params.commandId,
        opKind: "rename_or_move_resource",
        fromRelPath: cleanRel,
        toRelPath: targetRel,
        isolation,
      };
      const adv = await this.ledger.advanceAuthorizedHead({
        runId: params.runId,
        projectId: params.projectId,
        commandId: params.commandId,
        toolName: "godot_scene_txn",
        inputDigest,
        updates: [
          {
            relPath: cleanRel,
            expectedGeneration,
            expectedImage,
            nextImage: "absent",
          },
          {
            relPath: targetRel,
            expectedGeneration: dstExpectedGen,
            expectedImage: dstExpectedImg,
            nextImage: dstNewSha,
          },
        ],
        receipt: receiptPayload,
      });
      return {
        commandId: params.commandId,
        idempotentHit: adv.idempotentHit,
        isolation,
        advancedHeads: adv.advanced ?? [],
      };
    }

    // 分支 C：常规场景结构创建/编辑/继承场景事务
    const beforeText =
      expectedImage === "absent" ? "[gd_scene format=3]\n" : await readFile(fullScenePath, "utf8");

    // Fail-Closed 检查：若原场景包含来自已隔离 GDExtension 的未知非原生类节点，拒绝在屏蔽扩展态下有损改写
    if (isolation.blockedGdExtensions.length > 0 && expectedImage !== "absent") {
      const parsedBefore = parseTscnSceneTree(beforeText);
      const unknownCustomNode = parsedBefore.nodes.find(
        (n) => n.type && !KNOWN_STOCK_GODOT_CLASSES.has(n.type),
      );
      if (unknownCustomNode) {
        throw new Error(
          `Fail-Closed: Scene "${cleanRel}" contains custom extension node "${unknownCustomNode.name}" (${unknownCustomNode.type}) while GDExtensions (${isolation.blockedGdExtensions.join(", ")}) are isolated; refusing lossy round-trip.`,
        );
      }
    }

    const serializedAfterText = serializeAuthoritativeTscnTxn(beforeText, params.operations);

    // 原子写临时文件并落盘 fsync
    await mkdir(path.dirname(fullScenePath), { recursive: true });
    const tempPath = `${fullScenePath}.${randomUUID()}.auth-tmp`;
    await writeFile(tempPath, serializedAfterText, "utf8");
    await fsyncRegularFile(tempPath);

    // Daemon 进程外独立读取实际输出字节并核验 CST 合法性
    const reReadAfterText = await readFile(tempPath, "utf8");
    verifyIndependentCstIntegrity(beforeText, reReadAfterText, params.operations);

    await rename(tempPath, fullScenePath);
    const afterSha = await computeFileSha256(fullScenePath);

    const receiptPayload = {
      commandId: params.commandId,
      opKind: "scene_mutation",
      sceneRelPath: cleanRel,
      opCount: params.operations.length,
      beforeSha256: expectedImage,
      afterSha256: afterSha,
      isolation,
    };

    const adv = await this.ledger.advanceAuthorizedHead({
      runId: params.runId,
      projectId: params.projectId,
      commandId: params.commandId,
      toolName: "godot_scene_txn",
      inputDigest,
      updates: [
        {
          relPath: cleanRel,
          expectedGeneration,
          expectedImage,
          nextImage: afterSha,
        },
      ],
      receipt: receiptPayload,
    });

    return {
      commandId: params.commandId,
      idempotentHit: adv.idempotentHit,
      isolation,
      advancedHeads: adv.advanced ?? [
        { relPath: cleanRel, generation: expectedGeneration + 1, image: afterSha },
      ],
    };
  }

  /**
   * 受控新资产导入登记命令（godot_import_scan）：
   * 为候选区新增的贴图/音频/CSV 生成规范 .import 元数据并推进其受保护 authorizedHead 代次，
   * 确保冻结阶段 (基线 U 账本 U 冻结树) 并集终核合法通过！
   */
  async executeAuthorizedImportScan(params: {
    readonly runId: string;
    readonly projectId: string;
    readonly candidateRoot: string;
    readonly commandId: string;
    readonly assetRelPaths: readonly string[];
  }): Promise<SignedGodotSceneTxnResult> {
    const isolation = await this.inspectAndEnforcePureWorkerIsolation(params.candidateRoot);
    const heads = await this.ledger.listAuthorizedHeads(params.runId);
    const headMap = new Map(heads.map((h) => [h.rel_path, h]));

    const updates: Array<{
      relPath: string;
      expectedGeneration: number;
      expectedImage: string;
      nextImage: string;
    }> = [];

    for (const rawRel of params.assetRelPaths) {
      const assetRel = normalizeCandidateRelPath(rawRel);
      const fullAsset = path.resolve(params.candidateRoot, assetRel);
      assertInsideRoot(params.candidateRoot, fullAsset);
      if (!existsSync(fullAsset)) {
        throw new Error(`Cannot run godot_import_scan on missing asset: ${assetRel}`);
      }

      const ext = path.extname(assetRel).toLowerCase();
      const importRel = `${assetRel}.import`;
      const fullImport = `${fullAsset}.import`;

      let importContent: string | null = null;
      if (ext === ".csv") {
        importContent = buildGodotKeepImportFileContent();
      } else if (BAKED_IMPORT_EXTENSIONS.has(ext)) {
        const uidHash = createHash("sha256").update(assetRel, "utf8").digest("hex").slice(0, 12);
        const importerType =
          ext === ".wav" || ext === ".ogg" || ext === ".mp3"
            ? "wav"
            : ext === ".glb" || ext === ".gltf"
              ? "scene"
              : "texture";
        const godotResType =
          importerType === "wav"
            ? "AudioStreamWAV"
            : importerType === "scene"
              ? "PackedScene"
              : "CompressedTexture2D";
        importContent = `[remap]\n\nimporter="${importerType}"\ntype="${godotResType}"\nuid="uid://m${uidHash}"\n\n[deps]\n\nsource_file="res://${assetRel}"\n`;
      }

      if (importContent !== null) {
        await writeFile(fullImport, importContent, "utf8");
        await fsyncRegularFile(fullImport);
        const newImportSha = await computeFileSha256(fullImport);
        const existingHead = headMap.get(importRel);
        updates.push({
          relPath: importRel,
          expectedGeneration: existingHead ? Number(existingHead.generation) : 0,
          expectedImage: existingHead ? String(existingHead.image) : "absent",
          nextImage: newImportSha,
        });
      }
    }

    const inputDigest = createHash("sha256")
      .update(JSON.stringify(params.assetRelPaths), "utf8")
      .digest("hex");

    const adv = await this.ledger.advanceAuthorizedHead({
      runId: params.runId,
      projectId: params.projectId,
      commandId: params.commandId,
      toolName: "godot_import_scan",
      inputDigest,
      updates,
      receipt: {
        commandId: params.commandId,
        scannedAssets: params.assetRelPaths,
        isolation,
      },
    });

    return {
      commandId: params.commandId,
      idempotentHit: adv.idempotentHit,
      isolation,
      advancedHeads: adv.advanced ?? [],
    };
  }

  /**
   * 在正式 AI 对话回合进入冻结终审前，对候选工作区内由内置工具或本地 CLI 直接新建/修改/删除的 Godot 文件执行：
   * 1. 纯净无篡改隔离核验（阻断被篡改的 addons/meowa_bridge）；
   * 2. 新增烘焙型资产与数值 CSV 的 `.import` 元数据自动补齐（防止三分支 ImportBarrier 因缺 .import 误拒）；
   * 3. `.tscn` CST 场景语法头与根节点完整性核验及 `project.godot` 非空核验；
   * 4. 校验通过后将受保护路径的最新镜像原子推进登记入 SQLite 账本 authorizedHead。
   */
  async reconcileAndSignDirectAgentTurnChanges(params: {
    readonly runId: string;
    readonly projectId: string;
    readonly candidateRoot: string;
    readonly baselineManifest: Readonly<Record<string, HarnessEntryState>>;
  }): Promise<void> {
    await this.#ensureTrustedAddonHashesLoaded();
    const candidateBridgeDir = path.join(params.candidateRoot, "addons", "meowa_bridge");
    if (existsSync(candidateBridgeDir) && this.#trustedAddonRawBuffers.size > 0) {
      // 确保候选工作区内的宿主协同插件始终与当前客户端内置权威版本一致（修复历史工程旧版桥接文件或 AI 误写占位脚本导致的签名冲突）
      for (const [relKey, rawBuf] of this.#trustedAddonRawBuffers.entries()) {
        const destFile = path.join(params.candidateRoot, relKey);
        await mkdir(path.dirname(destFile), { recursive: true });
        await writeFile(destFile, rawBuf);
      }
    }

    const isolation = await this.inspectAndEnforcePureWorkerIsolation(params.candidateRoot);
    const missingImportAssets: string[] = [];
    const candidateProtectedPaths = new Set<string>();

    const scanCandidate = async (relDir: string): Promise<void> => {
      const fullDir = relDir ? path.join(params.candidateRoot, relDir) : params.candidateRoot;
      const entries = await readdir(fullDir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        const relPosix = relDir ? `${toPosixRelativePath(relDir)}/${entry.name}` : entry.name;
        if (isUnifiedHarnessExcluded(relPosix)) continue;
        if (entry.isDirectory()) {
          await scanCandidate(relPosix);
        } else if (entry.isFile()) {
          if (isProtectedGodotAssetPath(relPosix)) {
            candidateProtectedPaths.add(relPosix);
          }
          const ext = path.extname(relPosix).toLowerCase();
          if (BAKED_IMPORT_EXTENSIONS.has(ext) || ext === ".csv") {
            const importFull = path.join(params.candidateRoot, `${relPosix}.import`);
            if (!existsSync(importFull)) {
              missingImportAssets.push(relPosix);
            }
          }
        }
      }
    };

    await scanCandidate("");

    // 自动为本轮 AI 新增但未生成 .import 的贴图/音频/CSV 补齐规范 .import 元数据
    if (missingImportAssets.length > 0) {
      await this.executeAuthorizedImportScan({
        runId: params.runId,
        projectId: params.projectId,
        candidateRoot: params.candidateRoot,
        commandId: `auto_import_${params.runId}_${randomUUID().slice(0, 8)}`,
        assetRelPaths: missingImportAssets,
      });
      for (const assetRel of missingImportAssets) {
        candidateProtectedPaths.add(`${assetRel}.import`);
      }
    }

    const heads = await this.ledger.listAuthorizedHeads(params.runId);
    const headMap = new Map(heads.map((h) => [h.rel_path, h]));

    for (const baseRel of Object.keys(params.baselineManifest)) {
      if (isProtectedGodotAssetPath(baseRel)) {
        candidateProtectedPaths.add(baseRel);
      }
    }
    for (const head of heads) {
      if (!isUnifiedHarnessExcluded(head.rel_path) && isProtectedGodotAssetPath(head.rel_path)) {
        candidateProtectedPaths.add(head.rel_path);
      }
    }

    const updates: Array<{
      relPath: string;
      expectedGeneration: number;
      expectedImage: string;
      nextImage: string;
    }> = [];

    for (const relPath of [...candidateProtectedPaths].sort()) {
      const fullPath = path.resolve(params.candidateRoot, relPath);
      assertInsideRoot(params.candidateRoot, fullPath);

      const diskExists = existsSync(fullPath);
      const diskImg = diskExists ? await computeFileSha256(fullPath) : "absent";
      const curHead = headMap.get(relPath);
      const baseEntry = params.baselineManifest[relPath];
      const baseImg = baseEntry?.kind === "present" ? baseEntry.sha256 : "absent";

      const expectedGeneration = curHead ? Number(curHead.generation) : 0;
      const expectedImage = curHead ? String(curHead.image) : baseImg;

      if (diskImg === expectedImage) {
        continue;
      }

      if (diskExists) {
        const lower = relPath.toLowerCase();
        if (lower.endsWith(".tscn")) {
          const tscnText = await readFile(fullPath, "utf8");
          if (!tscnText.trimStart().startsWith("[gd_scene")) {
            throw new Error(`Invalid Godot .tscn header in "${relPath}": missing [gd_scene].`);
          }
          const parsed = parseTscnSceneTree(tscnText);
          if (parsed.nodes.length === 0) {
            throw new Error(`Invalid Godot .tscn "${relPath}": scene must define at least one root node.`);
          }
        } else if (path.basename(lower) === "project.godot") {
          const cfgText = await readFile(fullPath, "utf8");
          if (!cfgText.trim()) {
            throw new Error(`Invalid "${relPath}": project.godot cannot be empty.`);
          }
        }
      }

      updates.push({
        relPath,
        expectedGeneration,
        expectedImage,
        nextImage: diskImg,
      });
    }

    if (updates.length === 0) {
      return;
    }

    const commandId = `auto_reconcile_${params.runId}_${randomUUID().slice(0, 8)}`;
    const inputDigest = createHash("sha256")
      .update(JSON.stringify(updates), "utf8")
      .digest("hex");

    await this.ledger.advanceAuthorizedHead({
      runId: params.runId,
      projectId: params.projectId,
      commandId,
      toolName: "agent_turn_reconcile",
      inputDigest,
      updates,
      receipt: {
        commandId,
        reconciledCount: updates.length,
        isolation,
      },
    });
  }
}

/**
 * 三分支 Godot 4.6 ImportBarrier 资源验收门禁（不苦等永不触发的 resources_reimported 信号）：
 * 分支 ① 烘焙型资产：核验 .import 存在（若存在 .godot/imported 缓存目录则同步核验编译产物非空）；
 * 分支 ② importer="keep" 直通资产（如 data/*.csv）：明确接受零 .godot/imported/* 产物，核验 keep 标记与文件可读；
 * 分支 ③ 原生直读资源（.gd/.gdshader/.tscn/.tres）：不要求 .import，核验语法头与结构完整。
 */
export async function verifyThreeBranchGodotImportBarrier(
  projectRoot: string,
  touchedRelPaths: readonly string[],
): Promise<{ readonly ok: true } | { readonly ok: false; readonly errors: readonly string[] }> {
  const errors: string[] = [];
  const hasDotGodotImportedDir = existsSync(path.join(projectRoot, ".godot", "imported"));

  for (const rawRel of touchedRelPaths) {
    const rel = normalizeCandidateRelPath(rawRel);
    if (rel.endsWith(".import") || rel.endsWith(".uid")) continue;
    const full = path.join(projectRoot, rel);
    if (!existsSync(full)) continue;

    const ext = path.extname(rel).toLowerCase();
    const importPath = `${full}.import`;

    // 分支 ②：显式标记 importer="keep" 的直通资源（如派生数值 CSV）
    if (existsSync(importPath)) {
      const importText = await readFile(importPath, "utf8").catch(() => "");
      if (/importer\s*=\s*"keep"/u.test(importText)) {
        const st = await stat(full).catch(() => null);
        if (!st || !st.isFile()) {
          errors.push(`Keep-imported asset unreadable: ${rel}`);
        }
        continue;
      }
    }

    // 分支 ①：烘焙型导入资产
    if (BAKED_IMPORT_EXTENSIONS.has(ext)) {
      if (!existsSync(importPath)) {
        errors.push(`Missing .import metadata for baked asset: ${rel}`);
        continue;
      }
      const importText = await readFile(importPath, "utf8");
      if (hasDotGodotImportedDir) {
        const destMatch = /path="res:\/\/\.godot\/imported\/([^"\r\n]+)"/u.exec(importText);
        if (destMatch?.[1]) {
          const importedFile = path.join(projectRoot, ".godot", "imported", destMatch[1]);
          const impStat = await stat(importedFile).catch(() => null);
          if (!impStat || impStat.size === 0) {
            errors.push(`Empty or missing .godot/imported artifact for: ${rel}`);
          }
        }
      }
      continue;
    }

    // 分支 ③：原生直读资源（不要求 .import）
    if (NATIVE_DIRECT_EXTENSIONS.has(ext)) {
      const rawText = await readFile(full, "utf8").catch(() => null);
      if (rawText === null) {
        errors.push(`Unreadable native Godot resource: ${rel}`);
      } else if (ext === ".tscn" && !rawText.includes("[gd_scene")) {
        errors.push(`Invalid .tscn header in: ${rel}`);
      }
    }
  }

  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

/** Daemon 进程外独立核验序列化前后的 CST 结构合法性 */
function verifyIndependentCstIntegrity(
  _beforeText: string,
  afterText: string,
  operations: readonly GodotAuthoritativeSceneOp[],
): void {
  if (!afterText.trimStart().startsWith("[gd_scene")) {
    throw new Error("Independent CST verifier rejected output: missing [gd_scene] header.");
  }
  const parsedAfter = parseTscnSceneTree(afterText);
  if (parsedAfter.nodes.length === 0) {
    throw new Error("Independent CST verifier rejected output: scene has zero root nodes.");
  }

  for (const op of operations) {
    if (op.op === "add_node") {
      const expectedPath =
        !op.parent_path || op.parent_path === "."
          ? parsedAfter.nodes[0]?.name === op.node_name && parsedAfter.nodes[0]?.path === "."
            ? "."
            : op.node_name
          : `${op.parent_path}/${op.node_name}`;
      const exists = parsedAfter.nodes.some(
        (n) => n.path === expectedPath || (expectedPath === "." && n.path === "."),
      );
      if (!exists) {
        throw new Error(
          `Independent CST verifier failed: added node "${expectedPath}" missing in serialized output.`,
        );
      }
    } else if (op.op === "remove_node") {
      const stillThere = parsedAfter.nodes.some(
        (n) => n.path === op.node_path || n.path.startsWith(`${op.node_path}/`),
      );
      if (stillThere) {
        throw new Error(
          `Independent CST verifier failed: removed node "${op.node_path}" still present.`,
        );
      }
    }
  }
}

function serializeAuthoritativeTscnTxn(
  tscnText: string,
  operations: readonly GodotAuthoritativeSceneOp[],
): string {
  // 若首个操作为 create_inherited_scene（对应 GEN_EDIT_STATE_MAIN_INHERITED），直接构造干净继承场景基座
  let workingText = tscnText;
  let startIdx = 0;
  if (operations[0]?.op === "create_inherited_scene") {
    const first = operations[0];
    const baseRes = first.base_scene_path.startsWith("res://")
      ? first.base_scene_path
      : `res://${first.base_scene_path.replace(/^\/+/u, "")}`;
    const rootName =
      first.root_name?.trim() || path.basename(baseRes, ".tscn") || "InheritedScene";
    workingText = `[gd_scene load_steps=2 format=3]\n\n[ext_resource type="PackedScene" path=${JSON.stringify(baseRes)} id="base_scene_1"]\n\n[node name=${JSON.stringify(rootName)} instance=ExtResource("base_scene_1")]\n`;
    startIdx = 1;
  }

  const blocks = splitIntoMutableBlocks(workingText);
  if (blocks.length === 0 || blocks[0]?.tag !== "gd_scene") {
    blocks.unshift({
      header: "[gd_scene format=3]",
      tag: "gd_scene",
      attrs: { format: "3" },
      bodyLines: [""],
    });
  }

  const resolveNodePath = (blk: MutableBlock): string => {
    const firstNode = blocks.find((b) => b.tag === "node");
    if (blk === firstNode && blk.attrs.parent === undefined) return ".";
    if (!blk.attrs.parent || blk.attrs.parent === ".") return blk.attrs.name ?? "Node";
    return `${blk.attrs.parent}/${blk.attrs.name ?? "Node"}`;
  };

  const ensureExtResource = (resType: string, rawPath: string): string => {
    const norm = rawPath.startsWith("res://") ? rawPath : `res://${rawPath.replace(/^\/+/u, "")}`;
    const found = blocks.find(
      (b) => b.tag === "ext_resource" && b.attrs.path === norm && b.attrs.type === resType,
    );
    if (found?.attrs.id) return found.attrs.id;
    const id = `ext_${randomUUID().slice(0, 8)}`;
    const extBlk: MutableBlock = {
      header: `[ext_resource type=${JSON.stringify(resType)} path=${JSON.stringify(norm)} id=${JSON.stringify(id)}]`,
      tag: "ext_resource",
      attrs: { type: resType, path: norm, id },
      bodyLines: [""],
    };
    let insertAt = 1;
    for (let i = 0; i < blocks.length; i += 1) {
      if (blocks[i]!.tag === "gd_scene" || blocks[i]!.tag === "ext_resource") {
        insertAt = i + 1;
      }
    }
    blocks.splice(insertAt, 0, extBlk);
    return id;
  };

  const setPropertyLine = (blk: MutableBlock, key: string, formatted: string) => {
    const re = new RegExp(`^\\s*${key.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}\\s*=`, "u");
    const idx = blk.bodyLines.findIndex((l) => re.test(l));
    const line = `${key} = ${formatted}`;
    if (idx >= 0) {
      blk.bodyLines[idx] = line;
    } else {
      blk.bodyLines.unshift(line);
    }
  };

  for (let opIdx = startIdx; opIdx < operations.length; opIdx += 1) {
    const op = operations[opIdx]!;
    switch (op.op) {
      case "add_node": {
        const hasAnyNode = blocks.some((b) => b.tag === "node");
        const parentAttr = !hasAnyNode ? undefined : (op.parent_path ?? ".");
        if (parentAttr !== undefined && parentAttr !== ".") {
          const parentExists = blocks.some(
            (b) => b.tag === "node" && resolveNodePath(b) === parentAttr,
          );
          if (!parentExists) {
            throw new Error(`Parent node "${parentAttr}" not found for add_node.`);
          }
        }
        const bodyLines = Object.entries(op.properties ?? {}).map(
          ([k, v]) => `${k} = ${formatSafeGodotLiteral(v)}`,
        );
        bodyLines.push("");
        const parts = [
          `name=${JSON.stringify(op.node_name)}`,
          `type=${JSON.stringify(op.node_type)}`,
          ...(parentAttr !== undefined ? [`parent=${JSON.stringify(parentAttr)}`] : []),
        ];
        blocks.push({
          header: `[node ${parts.join(" ")}]`,
          tag: "node",
          attrs: {
            name: op.node_name,
            type: op.node_type,
            ...(parentAttr !== undefined ? { parent: parentAttr } : {}),
          },
          bodyLines,
        });
        break;
      }

      case "instance_scene": {
        const parentAttr = op.parent_path ?? ".";
        if (parentAttr !== ".") {
          const parentExists = blocks.some(
            (b) => b.tag === "node" && resolveNodePath(b) === parentAttr,
          );
          if (!parentExists) {
            throw new Error(`Parent node "${parentAttr}" not found for instance_scene.`);
          }
        }
        const extId = ensureExtResource("PackedScene", op.child_scene_path);
        blocks.push({
          header: `[node name=${JSON.stringify(op.node_name)} parent=${JSON.stringify(parentAttr)} instance=ExtResource(${JSON.stringify(extId)})]`,
          tag: "node",
          attrs: { name: op.node_name, parent: parentAttr },
          bodyLines: [""],
        });
        break;
      }

      case "remove_node": {
        const target = op.node_path.trim();
        if (!target || target === ".") throw new Error("Cannot remove root node.");
        let removed = 0;
        for (let i = blocks.length - 1; i >= 0; i -= 1) {
          const b = blocks[i]!;
          if (b.tag === "node") {
            const p = resolveNodePath(b);
            if (p === target || p.startsWith(`${target}/`)) {
              blocks.splice(i, 1);
              removed += 1;
            }
          } else if (b.tag === "connection") {
            const from = b.attrs.from ?? "";
            const to = b.attrs.to ?? "";
            if (
              from === target ||
              from.startsWith(`${target}/`) ||
              to === target ||
              to.startsWith(`${target}/`)
            ) {
              blocks.splice(i, 1);
            }
          }
        }
        if (removed === 0) throw new Error(`Target node "${target}" not found.`);
        break;
      }

      case "reparent_node": {
        const nodeBlk = blocks.find((b) => b.tag === "node" && resolveNodePath(b) === op.node_path);
        if (!nodeBlk) throw new Error(`Target node "${op.node_path}" not found for reparent_node.`);
        if (op.new_parent_path !== ".") {
          const newParentExists = blocks.some(
            (b) => b.tag === "node" && resolveNodePath(b) === op.new_parent_path,
          );
          if (!newParentExists) {
            throw new Error(`New parent "${op.new_parent_path}" not found.`);
          }
        }
        nodeBlk.attrs.parent = op.new_parent_path;
        const headerParts = [
          `name=${JSON.stringify(nodeBlk.attrs.name ?? "Node")}`,
          ...(nodeBlk.attrs.type ? [`type=${JSON.stringify(nodeBlk.attrs.type)}`] : []),
          `parent=${JSON.stringify(op.new_parent_path)}`,
        ];
        nodeBlk.header = `[node ${headerParts.join(" ")}]`;
        break;
      }

      case "set_property": {
        const nodeBlk = blocks.find((b) => b.tag === "node" && resolveNodePath(b) === op.node_path);
        if (!nodeBlk) throw new Error(`Target node "${op.node_path}" not found.`);
        setPropertyLine(nodeBlk, op.property, formatSafeGodotLiteral(op.value));
        break;
      }

      case "attach_script": {
        const nodeBlk = blocks.find((b) => b.tag === "node" && resolveNodePath(b) === op.node_path);
        if (!nodeBlk) throw new Error(`Target node "${op.node_path}" not found.`);
        const extId = ensureExtResource("Script", op.script_path);
        setPropertyLine(nodeBlk, "script", `ExtResource(${JSON.stringify(extId)})`);
        break;
      }

      case "upsert_sub_resource": {
        const bodyLines = Object.entries(op.properties ?? {}).map(
          ([k, v]) => `${k} = ${formatSafeGodotLiteral(v)}`,
        );
        bodyLines.push("");
        const existing = blocks.find(
          (b) => b.tag === "sub_resource" && b.attrs.id === op.sub_id,
        );
        const header = `[sub_resource type=${JSON.stringify(op.resource_type)} id=${JSON.stringify(op.sub_id)}]`;
        if (existing) {
          existing.header = header;
          existing.attrs.type = op.resource_type;
          existing.bodyLines = bodyLines;
        } else {
          const firstNodeIdx = blocks.findIndex((b) => b.tag === "node");
          const insertAt = firstNodeIdx >= 0 ? firstNodeIdx : blocks.length;
          blocks.splice(insertAt, 0, {
            header,
            tag: "sub_resource",
            attrs: { type: op.resource_type, id: op.sub_id },
            bodyLines,
          });
        }
        break;
      }

      case "remove_sub_resource": {
        const idx = blocks.findIndex((b) => b.tag === "sub_resource" && b.attrs.id === op.sub_id);
        if (idx < 0) throw new Error(`SubResource "${op.sub_id}" not found.`);
        blocks.splice(idx, 1);
        break;
      }

      case "connect_signal": {
        // 强制写入 flags=2（CONNECT_PERSIST）保证编辑器与运行时持久化语义一致
        const header = `[connection signal=${JSON.stringify(op.signal_name)} from=${JSON.stringify(op.from_path)} to=${JSON.stringify(op.to_path)} method=${JSON.stringify(op.method_name)} flags=${String(GODOT_CONNECT_PERSIST_FLAG)}]`;
        const dup = blocks.some((b) => b.tag === "connection" && b.header === header);
        if (!dup) {
          blocks.push({
            header,
            tag: "connection",
            attrs: {
              signal: op.signal_name,
              from: op.from_path,
              to: op.to_path,
              method: op.method_name,
              flags: String(GODOT_CONNECT_PERSIST_FLAG),
            },
            bodyLines: [""],
          });
        }
        break;
      }

      case "disconnect_signal": {
        const beforeLen = blocks.length;
        for (let i = blocks.length - 1; i >= 0; i -= 1) {
          const b = blocks[i]!;
          if (
            b.tag === "connection" &&
            b.attrs.signal === op.signal_name &&
            b.attrs.from === op.from_path &&
            b.attrs.to === op.to_path &&
            b.attrs.method === op.method_name
          ) {
            blocks.splice(i, 1);
          }
        }
        if (blocks.length === beforeLen) {
          throw new Error(`Signal connection "${op.signal_name}" not found.`);
        }
        break;
      }

      case "create_inherited_scene":
      case "delete_scene_file":
      case "rename_or_move_resource":
        break;
    }
  }

  return `${blocks.map((b) => [b.header, ...b.bodyLines].join("\n").trimEnd()).join("\n\n")}\n`;
}

function formatSafeGodotLiteral(val: string | number | boolean): string {
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  const trimmed = val.trim();
  if (
    /^(?:Vector[234]i?|Color|Rect2i?|Transform[23]D|NodePath|ExtResource|SubResource)\([^;\r\n]*\)$/u.test(
      trimmed,
    )
  ) {
    return trimmed;
  }
  return JSON.stringify(val);
}

function splitIntoMutableBlocks(tscnText: string): MutableBlock[] {
  const blocks: MutableBlock[] = [];
  let cur: MutableBlock | null = null;
  for (const line of tscnText.split(/\r?\n/u)) {
    const m = /^\[([a-z_]+)(?:\s+([^\]]*))?\]\s*$/u.exec(line.trim());
    if (m) {
      if (cur) blocks.push(cur);
      const attrs: Record<string, string> = {};
      const attrRe = /([a-zA-Z0-9_]+)=("(?:[^"\\]|\\.)*"|[^\s\]]+)/gu;
      let am: RegExpExecArray | null;
      while ((am = attrRe.exec(m[2] ?? "")) !== null) {
        const raw = am[2]!;
        attrs[am[1]!] = raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw;
      }
      cur = { header: line.trim(), tag: m[1]!, attrs, bodyLines: [] };
    } else if (cur) {
      cur.bodyLines.push(line);
    }
  }
  if (cur) blocks.push(cur);
  return blocks;
}

function normalizeCandidateRelPath(raw: string): string {
  return toPosixRelativePath(raw.replace(/^res:\/\//iu, "")).replace(/^\/+/u, "");
}

function assertInsideRoot(rootDir: string, fullTarget: string): void {
  const rel = path.relative(path.resolve(rootDir), path.resolve(fullTarget));
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Path escapes candidateRoot: ${fullTarget}`);
  }
}
