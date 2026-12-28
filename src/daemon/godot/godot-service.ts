// 多项目隔离的 Godot 4.6 守护进程管理器
// 统筹引擎可执行文件解析、导入守卫、离屏帧推流/Win32 子窗口预览、双通道场景修改、未保存脏场景 Undo 协商与无头冒烟检查

import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, realpathSync, type Dirent } from "node:fs";
import {
  access,
  copyFile,
  mkdir,
  readdir,
  readFile,
  rename,
  stat,
  writeFile,
} from "node:fs/promises";
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server as HttpServer,
} from "node:http";
import path from "node:path";
import type { Duplex } from "node:stream";
import type { UndoDirtyHazard } from "../../shared/contracts.js";
import type {
  ClientDirtySuspendAck,
  WorkspacePreviewScope,
} from "../../shared/harness-contracts.js";
import type {
  GodotDiagnosticEntry,
  GodotEngineSettingsStatus,
  GodotHeadlessSmokeResult,
  GodotPlaytestAssertion,
  GodotPlaytestResult,
  GodotPlaytestStep,
  GodotPreviewBounds,
  GodotPreviewLifecycleState,
  GodotPreviewMode,
  GodotPreviewStatus,
  GodotProjectCandidate,
  GodotRuntimeSnapshot,
  ParsedTscnSceneTree,
  SceneMutationRoute,
  SceneNodeOperation,
} from "../../shared/godot.js";
import { registerProjectProcess, terminateProjectProcess } from "../process-lifecycle.js";
import type { WorkspaceWriteCoordinator } from "../workspace/write-coordinator.js";
import { findGodotBinary, invalidateGodotBinaryCache } from "./find-godot-binary.js";
import {
  readStoredAsync,
  refuseUnreadable,
  writeStoredAsync,
  type Stored,
} from "../infra/stored.js";
import { discoverGodotProjects, hasGodotProjectFile } from "./godot-project-discovery.js";
import { PlaytestController } from "./playtest-controller.js";
import { resolveSceneMutationRoute } from "./scene-conflict-router.js";
import { applyOfflineTscnOperations, parseTscnSceneTree } from "./tscn-parser.js";
import { upgradeToWebSocket, WS_OPEN, type MinimalWebSocket } from "./ws-connection.js";

const IMPORTABLE_EXTENSIONS = new Set([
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
  ".obj",
  ".fbx",
  ".hdr",
  ".exr",
]);

const IGNORED_SCAN_DIRS = new Set([
  ".git",
  ".godot",
  ".meowa",
  ".agents",
  "addons",
  "node_modules",
]);

const MAX_DIAGNOSTICS = 500;
const PLAYTEST_AUTOLOAD_KEY = "MeowaRuntimeBridge";
const PLAYTEST_AUTOLOAD_VAL = '"*res://addons/meowa_bridge/playtest_probe.gd"';

const STARTER_MAIN_TSCN = `[gd_scene format=3]

[node name="Main" type="Node2D"]

[node name="Backdrop" type="ColorRect" parent="."]
offset_right = 640.0
offset_bottom = 360.0
color = Color(0.094, 0.078, 0.145, 1)

[node name="Banner" type="Label" parent="."]
offset_left = 32.0
offset_top = 32.0
offset_right = 608.0
offset_bottom = 96.0
text = "Meowa Studio · Godot 4.6 Live Preview Ready"
`;

function buildStarterProjectGodot(projectName: string): string {
  return `; Engine configuration file.
config_version=5

[application]

config/name=${JSON.stringify(projectName)}
run/main_scene="res://main.tscn"
config/features=PackedStringArray("4.6", "Forward Plus")

[autoload]

${PLAYTEST_AUTOLOAD_KEY}=${PLAYTEST_AUTOLOAD_VAL}

[editor_plugins]

enabled=PackedStringArray("res://addons/meowa_bridge/plugin.cfg")
`;
}

/** 幂等维护编辑器协同插件与首帧自毁型试玩 Autoload */
export function ensureBridgeEntriesInProjectGodot(rawText: string): string {
  const pluginRef = "res://addons/meowa_bridge/plugin.cfg";
  let next = rawText;

  if (!next.includes(pluginRef)) {
    if (next.includes("[editor_plugins]")) {
      next = next.replace(/enabled=PackedStringArray\(([^)]*)\)/u, (_match, inner: string) => {
        const trimmed = inner.trim();
        return trimmed
          ? `enabled=PackedStringArray(${trimmed}, "${pluginRef}")`
          : `enabled=PackedStringArray("${pluginRef}")`;
      });
    } else {
      next = `${next.trimEnd()}\n\n[editor_plugins]\n\nenabled=PackedStringArray("${pluginRef}")\n`;
    }
  }

  const autoloadLine = `${PLAYTEST_AUTOLOAD_KEY}=${PLAYTEST_AUTOLOAD_VAL}`;
  if (!next.includes(`${PLAYTEST_AUTOLOAD_KEY}=`)) {
    if (next.includes("[autoload]")) {
      next = next.replace(/\[autoload\]\r?\n/u, `[autoload]\n\n${autoloadLine}\n`);
    } else {
      next = `${next.trimEnd()}\n\n[autoload]\n\n${autoloadLine}\n`;
    }
  }
  return next;
}

async function hasUnimportedGodotAssets(dir: string): Promise<boolean> {
  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (IGNORED_SCAN_DIRS.has(entry.name)) continue;
      if (await hasUnimportedGodotAssets(path.join(dir, entry.name))) {
        return true;
      }
      continue;
    }
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!IMPORTABLE_EXTENSIONS.has(ext)) continue;
    const assetFullPath = path.join(dir, entry.name);
    const importFullPath = `${assetFullPath}.import`;
    try {
      const [assetStat, importStat] = await Promise.all([
        stat(assetFullPath),
        stat(importFullPath),
      ]);
      if (assetStat.mtimeMs > importStat.mtimeMs + 50) {
        return true;
      }
    } catch {
      return true;
    }
  }
  return false;
}

/** 安全解析工程内相对路径或 res:// 路径，拦截越界目录与符号链接/Junction 穿透 */
export function resolveGodotProjectFileSafe(projectRoot: string, rawRelPath: string): string {
  const normalizedRoot = existsSync(projectRoot)
    ? realpathSync(projectRoot)
    : path.resolve(projectRoot);
  const cleanRel = rawRelPath.replace(/^res:\/\//iu, "").replace(/^\/+/u, "");
  const fullPath = path.resolve(normalizedRoot, cleanRel);
  const rel = path.relative(normalizedRoot, fullPath);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Path escapes Godot project root: ${rawRelPath}`);
  }

  // 沿已存在的最近祖先目录校验真实路径，阻止工程内恶意 Junction / 软链接穿透至外部磁盘
  let probe = fullPath;
  while (!existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  if (existsSync(probe)) {
    const realProbe = realpathSync(probe);
    const realRel = path.relative(normalizedRoot, realProbe);
    if (realRel.startsWith("..") || path.isAbsolute(realRel)) {
      throw new Error(`Symlink or junction escapes Godot project root: ${rawRelPath}`);
    }
  }
  return fullPath;
}

/** 解析打包态与开发态的 Godot 桥接资源路径 */
export function resolveGodotResourcePaths(repositoryRoot: string): {
  readonly addonSourceDir: string | undefined;
  readonly bundledGodotDirs: readonly string[];
} {
  const electronResourcesPath = (process as NodeJS.Process & { resourcesPath?: string })
    .resourcesPath;
  const candidateRoots = [
    process.env.MEOWA_RESOURCES_DIR,
    electronResourcesPath,
    path.join(repositoryRoot, "resources"),
  ].filter((item): item is string => Boolean(item && item.trim()));

  let addonSourceDir: string | undefined;
  const bundledGodotDirs: string[] = [];

  for (const root of candidateRoots) {
    if (!addonSourceDir) {
      const candidateAddon = path.join(root, "godot-addon", "meowa_bridge");
      if (existsSync(path.join(candidateAddon, "playtest_probe.gd"))) {
        addonSourceDir = candidateAddon;
      }
    }
    const candidateGodotDir = path.join(root, "godot");
    if (existsSync(candidateGodotDir)) {
      bundledGodotDirs.push(candidateGodotDir);
    }
  }

  return { addonSourceDir, bundledGodotDirs };
}

export interface GodotPreviewManagerOptions {
  readonly repositoryRoot: string;
  readonly dataDirectory: string;
  readonly coordinator: WorkspaceWriteCoordinator;
  readonly getDaemonPort?: () => number;
  /** 按需下载的托管 Godot 模块目录查询钩子 */
  readonly getManagedGodotDirs?: () => readonly string[];
  /** 若托管 Godot 模块正在后台下载中，无感等待其完成（避免下载末尾触发预览/工具直接报错） */
  readonly waitForInstallingGodot?: () => Promise<void>;
}

class GodotProjectSession {
  readonly projectId: string;
  readonly playtestController = new PlaytestController();
  readonly bridgeToken = randomUUID();
  playtestToken = randomUUID();
  streamToken = randomUUID();
  generation = 0;

  lifecycleState: GodotPreviewLifecycleState = "stopped";
  previewMode: GodotPreviewMode = "stream";
  previewChild: ChildProcess | null = null;
  activeProjectRoot: string | null = null;
  activeScenePath: string | null = null;

  activeBridgeSocket: MinimalWebSocket | null = null;
  externalOpenScenes: string[] = [];
  externalDirtyScenes: string[] = [];
  readonly pendingBridgeAcks = new Map<
    string,
    { resolve: (msg: string) => void; reject: (err: Error) => void }
  >();

  readonly diagnostics: GodotDiagnosticEntry[] = [];

  constructor(projectId: string) {
    this.projectId = projectId;
  }

  pushDiagnostic(
    stream: GodotDiagnosticEntry["stream"],
    message: string,
    explicitLevel?: GodotDiagnosticEntry["level"],
  ): void {
    const trimmed = message.trim();
    if (!trimmed) return;
    const level: GodotDiagnosticEntry["level"] =
      explicitLevel ??
      (/error|exception|crash|failed/iu.test(trimmed)
        ? "error"
        : /warn/iu.test(trimmed)
          ? "warning"
          : "info");
    this.diagnostics.push({
      timestampIso: new Date().toISOString(),
      stream,
      level,
      message: trimmed,
    });
    if (this.diagnostics.length > MAX_DIAGNOSTICS) {
      this.diagnostics.splice(0, this.diagnostics.length - MAX_DIAGNOSTICS);
    }
  }

  getDiagnostics(limit = 100): readonly GodotDiagnosticEntry[] {
    const clamped = Math.max(1, Math.min(MAX_DIAGNOSTICS, limit));
    return this.diagnostics.slice(-clamped);
  }

  attachEditorBridgeSocket(ws: MinimalWebSocket): void {
    this.activeBridgeSocket = ws;
    this.pushDiagnostic("daemon", "External Godot EditorPlugin connected over /godot-bridge.");
    ws.on("message", (rawData, isBinary) => {
      if (isBinary) return;
      try {
        const parsed = JSON.parse(rawData.toString("utf8")) as {
          event?: string;
          open_scenes?: unknown[];
          dirty_scenes?: unknown[];
          request_id?: string;
          ok?: boolean;
          message?: string;
        };
        if (parsed.event === "editor_scenes_status") {
          if (Array.isArray(parsed.open_scenes)) {
            this.externalOpenScenes = parsed.open_scenes.map(String);
          }
          if (Array.isArray(parsed.dirty_scenes)) {
            this.externalDirtyScenes = parsed.dirty_scenes.map(String);
          }
        } else if (parsed.event === "command_ack" && parsed.request_id) {
          const pending = this.pendingBridgeAcks.get(parsed.request_id);
          if (pending) {
            this.pendingBridgeAcks.delete(parsed.request_id);
            if (parsed.ok !== false) {
              pending.resolve(parsed.message ?? "OK");
            } else {
              pending.reject(new Error(parsed.message ?? "Godot EditorPlugin command failed."));
            }
          }
        }
      } catch {
        // 忽略格式异常帧
      }
    });
    ws.on("close", () => {
      if (this.activeBridgeSocket === ws) {
        this.activeBridgeSocket = null;
        this.externalOpenScenes = [];
        this.externalDirtyScenes = [];
      }
    });
  }

  sendEditorBridgeCommand(payload: Record<string, unknown>, timeoutMs = 6000): Promise<string> {
    const ws = this.activeBridgeSocket;
    if (!ws || ws.readyState !== WS_OPEN) {
      return Promise.reject(new Error("External Godot editor bridge is not connected."));
    }
    const requestId = randomUUID();
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingBridgeAcks.delete(requestId);
        reject(new Error("Timed out waiting for Godot EditorPlugin acknowledgment."));
      }, timeoutMs);
      this.pendingBridgeAcks.set(requestId, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      ws.send(JSON.stringify({ ...payload, request_id: requestId }), { binary: false });
    });
  }
}

/** 守护进程级多项目 Godot 4.6 预览与双通道场景协同总控服务 */
export class GodotPreviewManager {
  readonly #options: GodotPreviewManagerOptions;
  readonly #resources: ReturnType<typeof resolveGodotResourcePaths>;
  readonly #settingsPath: string;
  readonly #sessions = new Map<string, GodotProjectSession>();
  #fallbackWsServer: HttpServer | null = null;
  #fallbackWsPort = 0;
  #configuredGodotPath: string | null = null;
  #storedSettings: Stored<{ readonly configuredPath: string | null }> = {
    value: { configuredPath: null },
  };

  constructor(options: GodotPreviewManagerOptions) {
    this.#options = options;
    this.#resources = resolveGodotResourcePaths(options.repositoryRoot);
    this.#settingsPath = path.join(options.dataDirectory, "godot-settings.json");
  }

  /** 加载用户持久化的自定义 Godot 可执行文件路径（通过 stored.ts 兼容 BOM 并防损坏覆盖） */
  async load(): Promise<void> {
    const stored = await readStoredAsync<{ readonly configuredPath: string | null }>(
      this.#settingsPath,
      { configuredPath: null },
      (value) => {
        if (value.configuredPath === null || value.configuredPath === undefined) {
          return { configuredPath: null };
        }
        if (typeof value.configuredPath === "string") {
          return { configuredPath: value.configuredPath.trim() || null };
        }
        return undefined;
      },
    );
    this.#storedSettings = stored;
    this.#configuredGodotPath = stored.value.configuredPath;
  }

  /** 返回用户在设置中显式配置的自定义 Godot 路径（未配置时返回 null） */
  getConfiguredGodotPath(): string | null {
    return this.#configuredGodotPath;
  }

  async getEngineSettings(): Promise<GodotEngineSettingsStatus> {
    const resolved = await this.resolveGodotBinaryPath();
    return {
      configuredPath: this.#configuredGodotPath,
      resolvedPath: resolved ?? null,
      available: Boolean(resolved),
    };
  }

  async updateEngineSettings(configuredPath: string | null | undefined): Promise<GodotEngineSettingsStatus> {
    refuseUnreadable(this.#storedSettings, "godot-settings.json");
    const normalized = configuredPath?.trim() || null;
    if (normalized) {
      await access(normalized);
    }
    this.#configuredGodotPath = normalized;
    await writeStoredAsync(this.#settingsPath, { configuredPath: normalized });
    // 用户变更自定义 Godot 路径后主动失效可执行文件探测缓存
    invalidateGodotBinaryCache();
    return this.getEngineSettings();
  }

  async resolveGodotBinaryPath(): Promise<string | undefined> {
    await this.#options.waitForInstallingGodot?.();
    return findGodotBinary(this.#configuredGodotPath ?? undefined, {
      bundledDirs: this.#resources.bundledGodotDirs,
      managedDirs: this.#options.getManagedGodotDirs?.() ?? [],
    });
  }

  /**
   * 供 WorkspaceCheckpointStore 调用的外部脏状态探针：
   * 若受 Undo 影响的 .tscn 正在外部 Godot 编辑器中处于未保存修改状态，拦截静默回滚并弹出三方确认窗。
   */
  async inspectUndoDirtyHazards(
    projectId: string,
    affectedPaths: readonly string[],
  ): Promise<readonly UndoDirtyHazard[]> {
    const session = this.#sessions.get(projectId);
    if (!session || session.activeBridgeSocket?.readyState !== WS_OPEN) {
      return [];
    }
    if (session.externalDirtyScenes.length === 0) {
      return [];
    }
    const dirtyNormalized = new Map<string, string>();
    for (const resPath of session.externalDirtyScenes) {
      const rel = resPath.replace(/^res:\/\//iu, "").replace(/^\/+/u, "");
      dirtyNormalized.set(rel, resPath);
    }
    const hazards: UndoDirtyHazard[] = [];
    for (const affected of affectedPaths) {
      const normalizedAffected = affected.replace(/\\/gu, "/");
      for (const [dirtyRel, rawRes] of dirtyNormalized.entries()) {
        if (normalizedAffected === dirtyRel || normalizedAffected.endsWith(`/${dirtyRel}`)) {
          hazards.push({
            source: "external-godot-scene",
            targetPath: normalizedAffected,
            description: `外部 Godot 编辑器中已打开且尚未保存该场景 (${rawRes})`,
          });
        }
      }
    }
    return hazards;
  }

  /** Undo 落盘成功后通知外部 Godot 编辑器热刷新受影响的已打开场景 */
  async reloadScenesAfterUndo(
    projectId: string,
    changedPaths: readonly string[],
    force: boolean,
  ): Promise<void> {
    const session = this.#sessions.get(projectId);
    if (!session || session.activeBridgeSocket?.readyState !== WS_OPEN) {
      return;
    }
    for (const relPath of changedPaths) {
      if (!relPath.endsWith(".tscn")) continue;
      const resCandidate = `res://${relPath.replace(/^\/+/u, "")}`;
      if (session.externalOpenScenes.includes(resCandidate)) {
        await session
          .sendEditorBridgeCommand({
            action: "reload_clean_scene",
            scene_path: resCandidate,
            force,
          })
          .catch(() => {});
      }
    }
  }

  #scopeKey(projectId: string, scope: WorkspacePreviewScope = "main"): string {
    return scope === "main" ? projectId : `${projectId}::${scope}`;
  }

  #session(projectId: string, scope: WorkspacePreviewScope = "main"): GodotProjectSession {
    const key = this.#scopeKey(projectId, scope);
    let session = this.#sessions.get(key);
    if (!session) {
      session = new GodotProjectSession(key);
      this.#sessions.set(key, session);
    }
    return session;
  }

  /** 供 CommitAndUndoCoordinator 阶段 0 收集已连桥外部 Godot 编辑器的脏状态与挂起确认 */
  async collectBridgeDirtySuspendAck(params: {
    readonly projectId: string;
    readonly expectedCommitSeq: number;
    readonly affectedPaths: readonly string[];
  }): Promise<readonly ClientDirtySuspendAck[]> {
    const session = this.#sessions.get(params.projectId);
    if (!session || session.activeBridgeSocket?.readyState !== WS_OPEN) {
      return [];
    }
    const hazards = await this.inspectUndoDirtyHazards(params.projectId, params.affectedPaths);
    return [
      {
        clientId: `godot_bridge:${params.projectId}`,
        clientKind: "godot_bridge",
        observedCommitSeq: params.expectedCommitSeq,
        dirty: hazards.length > 0,
        suspended: hazards.length === 0,
        dirtyPaths: hazards.map((h) => h.targetPath),
        ...(hazards[0] ? { detail: hazards[0].description } : {}),
      },
    ];
  }

  /** 合回或 Undo 落盘后通知在线已连桥 Godot 执行 rescan_assets 与场景重载 */
  async syncBridgedExternalEditor(params: {
    readonly projectId: string;
    readonly changedPaths: readonly string[];
  }): Promise<{ readonly connected: boolean; readonly synced: boolean }> {
    const session = this.#sessions.get(params.projectId);
    if (!session || session.activeBridgeSocket?.readyState !== WS_OPEN) {
      return { connected: false, synced: false };
    }
    try {
      await session.sendEditorBridgeCommand({ action: "rescan_assets" });
      await this.reloadScenesAfterUndo(params.projectId, params.changedPaths, true);
      return { connected: true, synced: true };
    } catch {
      return { connected: true, synced: false };
    }
  }

  async #ensureWsPort(): Promise<number> {
    const daemonPort = this.#options.getDaemonPort?.() ?? 0;
    if (daemonPort > 0) {
      return daemonPort;
    }
    if (this.#fallbackWsServer && this.#fallbackWsPort > 0) {
      return this.#fallbackWsPort;
    }
    const server = createHttpServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    server.on("upgrade", (req, socket, head) => {
      if (!this.handleUpgrade(req, socket, head)) {
        socket.destroy();
      }
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (addr && typeof addr === "object") {
          this.#fallbackWsPort = addr.port;
        }
        resolve();
      });
    });
    this.#fallbackWsServer = server;
    return this.#fallbackWsPort;
  }

  /**
   * 处理来自 Fastify app.server 或内部临时回环服务的 WebSocket Upgrade 请求。
   * 返回 true 表示该路径属于 Godot 桥接或预览流（已校验会话随机令牌并升级或拒绝）。
   */
  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const parsedUrl = new URL(request.url ?? "/", "http://127.0.0.1");
    const pathname = parsedUrl.pathname.replace(/^\/api(?=\/)/u, "");
    const suppliedToken = parsedUrl.searchParams.get("token") ?? "";

    if (pathname === "/godot-bridge") {
      if (!suppliedToken) {
        socket.destroy();
        return true;
      }
      const targetSession = [...this.#sessions.values()].find(
        (item) => item.bridgeToken === suppliedToken,
      );
      if (!targetSession) {
        socket.destroy();
        return true;
      }
      const ws = upgradeToWebSocket(request, socket, head);
      if (ws) {
        targetSession.attachEditorBridgeSocket(ws);
      }
      return true;
    }

    const match = /^\/projects\/([^/]+)\/godot\/(stream|playtest-bridge)$/u.exec(pathname);
    if (!match) {
      return false;
    }

    const projectId = decodeURIComponent(match[1]!);
    const channel = match[2]!;
    const session = this.#sessions.get(projectId);
    if (!session || !suppliedToken) {
      socket.destroy();
      return true;
    }

    if (channel === "playtest-bridge") {
      if (suppliedToken !== session.playtestToken) {
        socket.destroy();
        return true;
      }
      const ws = upgradeToWebSocket(request, socket, head);
      if (ws) {
        session.pushDiagnostic("daemon", "Godot runtime stream & playtest probe connected.");
        session.playtestController.attachSocket(ws);
      }
      return true;
    }

    if (channel === "stream") {
      if (suppliedToken !== session.streamToken) {
        socket.destroy();
        return true;
      }
      const ws = upgradeToWebSocket(request, socket, head);
      if (ws) {
        session.playtestController.attachViewerSocket(ws);
      }
      return true;
    }

    return false;
  }

  async getStatus(
    projectId: string,
    workspaceScope: WorkspacePreviewScope = "main",
  ): Promise<GodotPreviewStatus> {
    const sessionKey = this.#scopeKey(projectId, workspaceScope);
    const session = this.#sessions.get(sessionKey);
    const binaryPath = await this.resolveGodotBinaryPath();
    const daemonPort = this.#options.getDaemonPort?.() ?? this.#fallbackWsPort;
    const isEmbeddedRunning =
      session !== undefined &&
      session.previewChild !== null &&
      (session.lifecycleState === "embedded-active" || session.lifecycleState === "embedded-hwnd");
    const streamWsPath = isEmbeddedRunning
      ? `/projects/${encodeURIComponent(sessionKey)}/godot/stream?token=${encodeURIComponent(session.streamToken)}&gen=${String(session.generation)}`
      : null;

    return {
      lifecycleState: session?.lifecycleState ?? "stopped",
      previewMode: session?.previewMode ?? "stream",
      runningPid: session?.previewChild?.pid ?? null,
      windowHandle: session?.playtestController.getWindowHandle() ?? null,
      projectRoot: session?.activeProjectRoot ?? null,
      scenePath: session?.activeScenePath ?? null,
      streamWsPath,
      streamWsUrl:
        streamWsPath && daemonPort > 0 ? `ws://127.0.0.1:${String(daemonPort)}${streamWsPath}` : null,
      godotBinaryAvailable: Boolean(binaryPath),
      godotBinaryPath: binaryPath ?? null,
      configuredGodotPath: this.#configuredGodotPath,
      externalEditorConnected: session?.activeBridgeSocket?.readyState === WS_OPEN,
      externalOpenScenes: session ? [...session.externalOpenScenes] : [],
      externalDirtyScenes: session ? [...session.externalDirtyScenes] : [],
      playtestBridgeConnected: session?.playtestController.isConnected() ?? false,
    };
  }

  getDiagnostics(projectId: string, limit = 100): readonly GodotDiagnosticEntry[] {
    return this.#sessions.get(projectId)?.getDiagnostics(limit) ?? [];
  }

  async discoverProjects(workspaceRoot: string): Promise<readonly GodotProjectCandidate[]> {
    return discoverGodotProjects(workspaceRoot);
  }

  async resolveTargetGodotRoot(
    workspaceRoot: string,
    explicitProjectRoot?: string,
  ): Promise<string> {
    if (explicitProjectRoot?.trim()) {
      const resolvedExplicit = path.resolve(workspaceRoot, explicitProjectRoot.trim());
      const normalizedWorkspace = path.resolve(workspaceRoot);
      const rel = path.relative(normalizedWorkspace, resolvedExplicit);
      if (rel.startsWith("..") || path.isAbsolute(rel)) {
        throw new Error("Selected Godot project folder must stay inside the current workspace.");
      }
      if (hasGodotProjectFile(resolvedExplicit)) {
        return resolvedExplicit;
      }
    }
    if (hasGodotProjectFile(workspaceRoot)) {
      return path.resolve(workspaceRoot);
    }
    const candidates = await discoverGodotProjects(workspaceRoot);
    if (candidates.length === 1 && candidates[0]) {
      return candidates[0].projectRoot;
    }
    if (candidates.length > 1) {
      const list = candidates.map((item) => item.relativePath).join(", ");
      throw new Error(
        `Multiple Godot projects found (${list}). Select a specific Godot project first.`,
      );
    }
    throw new Error(
      "No project.godot found in this workspace. Initialize a starter Godot project first.",
    );
  }

  /**
   * 幂等写入 .meowa/.gdignore、本地瞬态桥接配置（.meowa/local/godot-bridge.json，被快照排除零污染）
   * 并按需同步 addons/meowa_bridge 与 project.godot 的桥接条目。
   */
  async ensureGodotProjectBridge(
    projectId: string,
    workspaceRoot: string,
    godotProjectRoot: string,
  ): Promise<void> {
    const session = this.#session(projectId);
    const wsPort = await this.#ensureWsPort();

    for (const rootDir of new Set([path.resolve(workspaceRoot), path.resolve(godotProjectRoot)])) {
      const meowaDir = path.join(rootDir, ".meowa");
      if (existsSync(meowaDir) || rootDir === path.resolve(godotProjectRoot)) {
        await mkdir(meowaDir, { recursive: true });
        const gdignorePath = path.join(meowaDir, ".gdignore");
        if (!existsSync(gdignorePath)) {
          await writeFile(gdignorePath, "", "utf8");
        }
      }
    }

    if (wsPort > 0) {
      const localDir = path.join(godotProjectRoot, ".meowa", "local");
      await mkdir(localDir, { recursive: true });
      await writeFile(
        path.join(localDir, "godot-bridge.json"),
        JSON.stringify({ port: wsPort, token: session.bridgeToken }, null, 2),
        "utf8",
      );
    }

    const projectGodotPath = path.join(godotProjectRoot, "project.godot");
    const currentConfig = await readFile(projectGodotPath, "utf8");
    const updatedConfig = ensureBridgeEntriesInProjectGodot(currentConfig);

    const targetAddonDir = path.join(godotProjectRoot, "addons", "meowa_bridge");
    let addonNeedsSync = false;
    if (this.#resources.addonSourceDir) {
      for (const fileName of ["plugin.cfg", "plugin.gd", "playtest_probe.gd"]) {
        const srcFile = path.join(this.#resources.addonSourceDir, fileName);
        const dstFile = path.join(targetAddonDir, fileName);
        if (!existsSync(srcFile)) continue;
        const [srcText, dstText] = await Promise.all([
          readFile(srcFile, "utf8"),
          readFile(dstFile, "utf8").catch(() => null),
        ]);
        if (srcText !== dstText) {
          addonNeedsSync = true;
          break;
        }
      }
    }

    if (updatedConfig === currentConfig && !addonNeedsSync) {
      return;
    }

    await this.#options.coordinator.runExclusive(workspaceRoot, async () => {
      if (updatedConfig !== currentConfig) {
        await writeFile(projectGodotPath, updatedConfig, "utf8");
      }
      if (addonNeedsSync && this.#resources.addonSourceDir) {
        await mkdir(targetAddonDir, { recursive: true });
        for (const fileName of ["plugin.cfg", "plugin.gd", "playtest_probe.gd"]) {
          const srcFile = path.join(this.#resources.addonSourceDir, fileName);
          if (existsSync(srcFile)) {
            await copyFile(srcFile, path.join(targetAddonDir, fileName));
          }
        }
      }
    });
  }

  /** 在空白工作区初始化最小可运行的 Godot 4.6 起步工程 */
  async initStarterProject(input: {
    readonly projectId: string;
    readonly workspaceRoot: string;
    readonly projectName?: string;
  }): Promise<GodotProjectCandidate> {
    const projectRoot = path.resolve(input.workspaceRoot);
    const folderName = input.projectName?.trim() || path.basename(projectRoot) || "GodotGame";
    const projectGodotPath = path.join(projectRoot, "project.godot");

    await this.#options.coordinator.runExclusive(projectRoot, async () => {
      await mkdir(projectRoot, { recursive: true });
      if (!existsSync(projectGodotPath)) {
        await writeFile(projectGodotPath, buildStarterProjectGodot(folderName), "utf8");
        const mainScenePath = path.join(projectRoot, "main.tscn");
        try {
          await access(mainScenePath);
        } catch {
          await writeFile(mainScenePath, STARTER_MAIN_TSCN, "utf8");
        }
      }
    });

    await this.ensureGodotProjectBridge(input.projectId, projectRoot, projectRoot);

    return {
      projectRoot,
      relativePath: ".",
      name: folderName,
      mainScene: "res://main.tscn",
    };
  }

  async #ensureAssetsImported(
    session: GodotProjectSession,
    godotBinaryPath: string,
    projectRoot: string,
  ): Promise<boolean> {
    if (session.activeBridgeSocket?.readyState === WS_OPEN) {
      await session.sendEditorBridgeCommand({ action: "rescan_assets" }).catch(() => {});
      return false;
    }
    const missingGlobalClassCache = !existsSync(
      path.join(projectRoot, ".godot", "global_script_class_cache.cfg"),
    );
    const needsImport = missingGlobalClassCache || (await hasUnimportedGodotAssets(projectRoot));
    if (!needsImport) {
      return false;
    }

    session.lifecycleState = "importing";
    session.pushDiagnostic("daemon", "Running pre-preview Godot --headless --import guard...");
    await new Promise<void>((resolve) => {
      const child = spawn(godotBinaryPath, ["--headless", "--path", projectRoot, "--import"], {
        cwd: projectRoot,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
      registerProjectProcess(child);
      const timer = setTimeout(() => {
        void terminateProjectProcess(child);
        resolve();
      }, 60_000);
      child.stdout?.on("data", (buf: Buffer) =>
        session.pushDiagnostic("stdout", buf.toString("utf8")),
      );
      child.stderr?.on("data", (buf: Buffer) =>
        session.pushDiagnostic("stderr", buf.toString("utf8")),
      );
      child.on("close", () => {
        clearTimeout(timer);
        resolve();
      });
      child.on("error", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    return true;
  }

  async runHeadlessSmokeCheck(input: {
    readonly projectId: string;
    readonly workspaceRoot: string;
    readonly projectRoot?: string;
    readonly scenePath?: string;
    readonly frames?: number;
    readonly fixedFps?: number;
    readonly workspaceScope?: WorkspacePreviewScope;
  }): Promise<GodotHeadlessSmokeResult> {
    const godotBinaryPath = await this.resolveGodotBinaryPath();
    if (!godotBinaryPath) {
      throw new Error(
        "Godot 4 executable not found. Install Godot 4.6 or configure the Godot binary path in Meowa settings.",
      );
    }
    const scope = input.workspaceScope ?? "main";
    const sessionKey = this.#scopeKey(input.projectId, scope);
    const session = this.#session(input.projectId, scope);
    const resolvedRoot = await this.resolveTargetGodotRoot(input.workspaceRoot, input.projectRoot);
    await this.ensureGodotProjectBridge(sessionKey, input.workspaceRoot, resolvedRoot);
    await this.#ensureAssetsImported(session, godotBinaryPath, resolvedRoot);

    const frames = Math.max(1, Math.min(600, Math.round(input.frames ?? 60)));
    const fixedFps = input.fixedFps ?? 60;
    const args = [
      "--headless",
      "--path",
      resolvedRoot,
      "--fixed-fps",
      String(fixedFps),
      "--quit-after",
      String(frames),
    ];
    if (input.scenePath?.trim()) {
      args.push(input.scenePath.trim());
    }

    const errors: string[] = [];
    const warnings: string[] = [];
    const outputChunks: string[] = [];

    const exitCode = await new Promise<number>((resolve) => {
      const child = spawn(godotBinaryPath, args, {
        cwd: resolvedRoot,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
      registerProjectProcess(child);
      const timer = setTimeout(() => {
        void terminateProjectProcess(child);
        errors.push(`Headless smoke check timed out after 30s (${String(frames)} frames).`);
        resolve(124);
      }, 30_000);

      const collectLines = (raw: string, isStderr: boolean) => {
        outputChunks.push(raw);
        for (const line of raw.split(/\r?\n/u)) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          if (
            /^(?:SCRIPT ERROR|ERROR|Parse Error):/iu.test(trimmed) ||
            (isStderr && /error/iu.test(trimmed))
          ) {
            errors.push(trimmed);
            session.pushDiagnostic("stderr", trimmed, "error");
          } else if (/^WARNING:/iu.test(trimmed)) {
            warnings.push(trimmed);
            session.pushDiagnostic("stdout", trimmed, "warning");
          }
        }
      };

      child.stdout?.on("data", (buf: Buffer) => collectLines(buf.toString("utf8"), false));
      child.stderr?.on("data", (buf: Buffer) => collectLines(buf.toString("utf8"), true));
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve(code ?? 0);
      });
      child.on("error", (err) => {
        clearTimeout(timer);
        errors.push(err.message);
        resolve(1);
      });
    });

    return {
      ok: exitCode === 0 && errors.length === 0,
      exitCode,
      frames,
      errors,
      warnings,
      output: outputChunks.join("").slice(-8_000),
    };
  }

  async startPreview(input: {
    readonly projectId: string;
    readonly workspaceRoot: string;
    readonly projectRoot?: string;
    readonly scenePath?: string;
    readonly bounds?: GodotPreviewBounds;
    readonly mode?: GodotPreviewMode;
    readonly detached?: boolean;
    readonly locale?: string;
    readonly workspaceScope?: WorkspacePreviewScope;
    readonly fixedFps?: number;
    readonly deterministicSeed?: number;
  }): Promise<GodotPreviewStatus> {
    const scope = input.workspaceScope ?? "main";
    const sessionKey = this.#scopeKey(input.projectId, scope);
    await this.stopPreview(input.projectId, scope);

    const godotBinaryPath = await this.resolveGodotBinaryPath();
    if (!godotBinaryPath) {
      throw new Error(
        "Godot 4 executable not found. Install Godot 4.6 or configure the Godot binary path in Meowa settings.",
      );
    }

    const session = this.#session(input.projectId, scope);
    const wsPort = await this.#ensureWsPort();
    const resolvedProjectRoot = await this.resolveTargetGodotRoot(
      input.workspaceRoot,
      input.projectRoot,
    );
    await this.ensureGodotProjectBridge(sessionKey, input.workspaceRoot, resolvedProjectRoot);
    await this.#ensureAssetsImported(session, godotBinaryPath, resolvedProjectRoot);

    session.generation += 1;
    const currentGeneration = session.generation;
    session.playtestToken = randomUUID();
    session.streamToken = randomUUID();

    const requestedMode: GodotPreviewMode =
      input.mode ?? (input.detached === true ? "detached" : "stream");
    const effectiveMode: GodotPreviewMode =
      requestedMode === "native-hwnd" && process.platform !== "win32" ? "stream" : requestedMode;
    const isDetached = effectiveMode === "detached";
    const isNativeHwnd = effectiveMode === "native-hwnd";

    session.activeProjectRoot = resolvedProjectRoot;
    session.activeScenePath = input.scenePath?.trim() || null;
    session.previewMode = effectiveMode;

    const args = ["--path", resolvedProjectRoot];
    if (input.fixedFps && input.fixedFps > 0) {
      args.push("--fixed-fps", String(Math.round(input.fixedFps)));
    }
    if (isNativeHwnd) {
      args.push("--single-window", "--position", "-32000,-32000");
    } else if (!isDetached) {
      args.push("--disable-vsync");
    }
    if (session.activeScenePath) {
      args.push(session.activeScenePath);
    }

    const playtestWsUrl = `ws://127.0.0.1:${String(wsPort)}/projects/${encodeURIComponent(sessionKey)}/godot/playtest-bridge`;

    const child = spawn(godotBinaryPath, args, {
      cwd: resolvedProjectRoot,
      windowsHide: !isDetached && !isNativeHwnd,
      detached: process.platform !== "win32",
      env: {
        ...process.env,
        MEOWA_BRIDGE_PORT: String(wsPort),
        MEOWA_BRIDGE_TOKEN: session.bridgeToken,
        MEOWA_PLAYTEST_WS_URL: playtestWsUrl,
        MEOWA_PLAYTEST_TOKEN: session.playtestToken,
        MEOWA_PREVIEW_OFFSCREEN: isDetached || isNativeHwnd ? "0" : "1",
        MEOWA_PREVIEW_EMBED_HWND: isNativeHwnd ? "1" : "0",
        ...(input.locale ? { MEOWA_PREVIEW_LOCALE: input.locale } : {}),
        ...(input.deterministicSeed !== undefined
          ? { MEOWA_PLAYTEST_SEED: String(input.deterministicSeed) }
          : {}),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    registerProjectProcess(child);

    session.previewChild = child;
    session.lifecycleState = isDetached
      ? "detached-floating"
      : isNativeHwnd
        ? "embedded-hwnd"
        : "embedded-active";

    child.stdout?.on("data", (chunk: Buffer) => {
      for (const line of chunk.toString("utf8").split(/\r?\n/u)) {
        session.pushDiagnostic("stdout", line);
      }
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      for (const line of chunk.toString("utf8").split(/\r?\n/u)) {
        session.pushDiagnostic("stderr", line, "error");
      }
    });
    child.on("close", (code) => {
      if (session.previewChild === child && session.generation === currentGeneration) {
        session.pushDiagnostic("daemon", `Godot preview exited with code ${String(code ?? 0)}.`);
        session.previewChild = null;
        session.playtestController.detachSocket();
        session.lifecycleState = "stopped";
      }
    });

    if (isNativeHwnd) {
      await session.playtestController.waitForConnection(1500);
    }

    return this.getStatus(input.projectId, scope);
  }

  async stopPreview(
    projectId: string,
    workspaceScope: WorkspacePreviewScope = "main",
  ): Promise<GodotPreviewStatus> {
    const session = this.#sessions.get(this.#scopeKey(projectId, workspaceScope));
    if (!session) {
      return this.getStatus(projectId, workspaceScope);
    }
    session.generation += 1;
    session.playtestController.detachSocket();
    const child = session.previewChild;
    session.previewChild = null;
    session.lifecycleState = "stopped";
    if (child) {
      // Godot 预览进程在 Windows 上包含图形窗口，允许先发送温和关闭再兜底强杀进程树
      await terminateProjectProcess(child, { hasGuiWindow: true }).catch(() => {});
    }
    return this.getStatus(projectId, workspaceScope);
  }

  /** 退出候选回合验证期时强制销毁该回合对应的 candidate:<runId> Godot 实例 */
  async disposeCandidateScope(projectId: string, runId: string): Promise<void> {
    const scope: WorkspacePreviewScope = `candidate:${runId}`;
    const key = this.#scopeKey(projectId, scope);
    const session = this.#sessions.get(key);
    if (!session) return;
    await this.stopPreview(projectId, scope);
    session.playtestController.closeAllViewers();
    this.#sessions.delete(key);
  }

  /** 仅向 "main" 主预览视口推送实时手感调参草稿（严禁流入 candidate:* 验证作用域） */
  async pushLiveTuningToMainScope(
    projectId: string,
    values: Readonly<Record<string, number | boolean>>,
  ): Promise<boolean> {
    const mainSession = this.#sessions.get(this.#scopeKey(projectId, "main"));
    if (!mainSession) return false;
    return mainSession.playtestController.pushLiveTuning(values);
  }

  async runPlaytestSteps(input: {
    readonly projectId: string;
    readonly steps: readonly GodotPlaytestStep[];
    readonly captureFrameAfter?: boolean;
    readonly assertions?: readonly GodotPlaytestAssertion[];
    readonly workspaceScope?: WorkspacePreviewScope;
  }): Promise<GodotPlaytestResult> {
    const session = this.#session(input.projectId, input.workspaceScope ?? "main");
    if (!session.playtestController.isConnected() && session.previewChild !== null) {
      await session.playtestController.waitForConnection(5_000);
    }
    return session.playtestController.executePlaytestSteps({
      steps: input.steps,
      assertions: input.assertions,
      ...(input.captureFrameAfter !== false
        ? { captureFrameFn: () => session.playtestController.capturePngBase64() }
        : {}),
      getErrorSnapshotFn: () =>
        session.diagnostics.filter((d) => d.level === "error").map((d) => d.message),
    });
  }

  async capturePreviewFramePngBase64(projectId: string): Promise<string | null> {
    const session = this.#sessions.get(projectId);
    if (!session) return null;
    return session.playtestController.capturePngBase64();
  }

  async capturePreviewFrameJpegBuffer(projectId: string): Promise<Buffer | null> {
    const session = this.#sessions.get(projectId);
    if (!session) return null;
    return session.playtestController.captureJpegBuffer();
  }

  async inspectRuntimeState(input: {
    readonly projectId: string;
    readonly nodePath?: string;
    readonly maxDepth?: number;
  }): Promise<GodotRuntimeSnapshot> {
    const session = this.#session(input.projectId);
    return session.playtestController.inspectState({
      nodePath: input.nodePath,
      maxDepth: input.maxDepth,
    });
  }

  async inspectSceneTree(input: {
    readonly workspaceRoot: string;
    readonly projectRoot?: string;
    readonly scenePath: string;
  }): Promise<ParsedTscnSceneTree> {
    const resolvedRoot = await this.resolveTargetGodotRoot(input.workspaceRoot, input.projectRoot);
    const fullPath = resolveGodotProjectFileSafe(resolvedRoot, input.scenePath);
    const tscnText = await readFile(fullPath, "utf8");
    return parseTscnSceneTree(tscnText);
  }

  async mutateScene(input: {
    readonly projectId: string;
    readonly workspaceRoot: string;
    readonly projectRoot?: string;
    readonly scenePath: string;
    readonly operations: readonly SceneNodeOperation[];
  }): Promise<{ readonly route: SceneMutationRoute; readonly detail: string }> {
    const session = this.#session(input.projectId);
    const resolvedRoot = await this.resolveTargetGodotRoot(input.workspaceRoot, input.projectRoot);
    const normalizedResPath = input.scenePath.startsWith("res://")
      ? input.scenePath
      : `res://${input.scenePath.replace(/^\/+/u, "")}`;

    const route = resolveSceneMutationRoute(normalizedResPath, {
      connected: session.activeBridgeSocket?.readyState === WS_OPEN,
      openScenePaths: session.externalOpenScenes,
    });

    if (route === "plugin-memory-undoredo") {
      const ack = await session.sendEditorBridgeCommand({
        action: "mutate_open_scene",
        scene_path: normalizedResPath,
        operations: input.operations,
      });
      return { route, detail: ack };
    }

    const fullPath = resolveGodotProjectFileSafe(resolvedRoot, normalizedResPath);
    await this.#options.coordinator.runExclusive(input.workspaceRoot, async () => {
      let currentText = "[gd_scene format=3]\n";
      try {
        currentText = await readFile(fullPath, "utf8");
      } catch {
        await mkdir(path.dirname(fullPath), { recursive: true });
      }
      const updatedText = applyOfflineTscnOperations(currentText, input.operations);
      const tempFile = `${fullPath}.meowa-tmp-${randomUUID()}`;
      await writeFile(tempFile, updatedText, "utf8");
      await rename(tempFile, fullPath);
    });

    if (session.activeBridgeSocket?.readyState === WS_OPEN) {
      await session.sendEditorBridgeCommand({ action: "rescan_assets" }).catch(() => {});
    }
    return {
      route,
      detail: `Updated ${normalizedResPath} atomically on disk (${String(input.operations.length)} op(s)).`,
    };
  }

  async openInExternalGodot(input: {
    readonly projectId: string;
    readonly workspaceRoot: string;
    readonly projectRoot?: string;
    readonly scenePath?: string;
    readonly scriptPath?: string;
    readonly line?: number;
  }): Promise<{ readonly mode: "focused-existing" | "spawned-new" }> {
    const session = this.#session(input.projectId);
    const wsPort = await this.#ensureWsPort();
    const resolvedProjectRoot = await this.resolveTargetGodotRoot(
      input.workspaceRoot,
      input.projectRoot,
    );
    await this.ensureGodotProjectBridge(input.projectId, input.workspaceRoot, resolvedProjectRoot);

    if (session.activeBridgeSocket?.readyState === WS_OPEN) {
      await session.sendEditorBridgeCommand({
        action: "focus_and_open",
        ...(input.scenePath ? { scene_path: input.scenePath } : {}),
        ...(input.scriptPath ? { script_path: input.scriptPath } : {}),
        ...(input.line ? { line: input.line } : {}),
      });
      return { mode: "focused-existing" };
    }

    const godotBinaryPath = await this.resolveGodotBinaryPath();
    if (!godotBinaryPath) {
      throw new Error(
        "Godot 4 executable not found. Install Godot 4.6 or configure the Godot binary path in Meowa settings.",
      );
    }

    const args = ["-e", "--path", resolvedProjectRoot];
    if (input.scenePath) {
      args.push(input.scenePath);
    }
    const editorChild = spawn(godotBinaryPath, args, {
      cwd: resolvedProjectRoot,
      detached: true,
      stdio: "ignore",
      env: {
        ...process.env,
        MEOWA_BRIDGE_PORT: String(wsPort),
        MEOWA_BRIDGE_TOKEN: session.bridgeToken,
      },
    });
    editorChild.unref();
    return { mode: "spawned-new" };
  }

  async removeProject(projectId: string): Promise<void> {
    const matchingKeys = [...this.#sessions.keys()].filter(
      (k) => k === projectId || k.startsWith(`${projectId}::`),
    );
    for (const key of matchingKeys) {
      const session = this.#sessions.get(key);
      if (!session) continue;
      const scope =
        key === projectId ? "main" : (key.slice(projectId.length + 2) as WorkspacePreviewScope);
      await this.stopPreview(projectId, scope);
      session.playtestController.closeAllViewers();
      for (const pending of session.pendingBridgeAcks.values()) {
        pending.reject(new Error("Project removed."));
      }
      session.pendingBridgeAcks.clear();
      session.activeBridgeSocket?.close();
      session.activeBridgeSocket = null;
      this.#sessions.delete(key);
    }
  }

  async dispose(): Promise<void> {
    const ids = [...this.#sessions.keys()];
    await Promise.allSettled(ids.map((id) => this.removeProject(id)));
    const fallback = this.#fallbackWsServer;
    this.#fallbackWsServer = null;
    this.#fallbackWsPort = 0;
    if (fallback) {
      await new Promise<void>((resolve) => fallback.close(() => resolve()));
    }
  }
}
