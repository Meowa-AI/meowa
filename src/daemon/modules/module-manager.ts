// 按需可选模块管理器（ModuleManager v2）
// 核心能力：
// 1. 三级按需分发：HTTP Range 远程 ZIP/ZIP64 切片（省 ~97% 导出模板流量） -> ETag/Range 24h 断点续传流式下载 -> SHA-512/256 强校验解包；
// 2. `_sc_` 自包含环境隔离：托管 Godot 自动开启官方 Self-Contained 模式，模板 100% 隔离在 <dataDir>/modules/ 内，卸载零残留；
//    复用外部系统 Godot 时登记精确文件清单，卸载仅清理自身写入文件；
// 3. 生命周期治理：仅清扫 >24h 孤儿分片、新版本安装后自动 GC 旧版本目录、前置依赖校验、软链越界审计与 JIT `waitIfInstalling` 自动衔接。

import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import {
  isAppVersionAtLeast,
  resolveCurrentModulePlatformKey,
  type ModulePlatformKey,
  type ModuleTargetAssetSpec,
  type OptionalModuleManifest,
  type OptionalModuleStatus,
} from "../../shared/modules-contract.js";
import { redactSecrets } from "../infra/redact.js";
import { isWithinPath } from "../infra/relative.js";
import { tryExtractRemoteZipViaHttpRange } from "../infra/remote-zip-range.js";
import {
  readStoredAsync,
  refuseUnreadable,
  replaceFileAsync,
  writeStoredAsync,
  type Stored,
} from "../infra/stored.js";
import { unzipFile } from "../infra/stream-zip.js";
import { BUILTIN_OPTIONAL_MODULES } from "./catalog.js";

const execFileAsync = promisify(execFile);

const MAX_MODULE_UNPACK_FILES = 15_000;
const MAX_MODULE_UNPACK_BYTES = 4 * 1024 * 1024 * 1024;
const MIN_ARCHIVE_CAP_BYTES = 64 * 1024 * 1024;
const PROGRESS_EMIT_INTERVAL_MS = 250;
/** 未完成下载分片保留时长（24 小时内支持跨重启 HTTP Range 断点续传） */
const STALE_PART_TTL_MS = 24 * 60 * 60 * 1000;
const EXTERNAL_SYNC_RECEIPT_FILE = ".meowa-external-synced.json";

interface InstalledModuleRecord {
  readonly id: string;
  readonly version: string;
  readonly installDir: string;
  readonly entryPath: string;
  readonly installedBytes: number;
  readonly shaDigest: string;
  readonly installedAt: string;
}

interface StoredModulesRegistry {
  readonly version: 1;
  readonly installed: Readonly<Record<string, InstalledModuleRecord>>;
}

interface PartResumeMeta {
  readonly url: string;
  readonly etag?: string;
  readonly lastModified?: string;
  readonly updatedAt: number;
}

interface ActiveInstallTask {
  readonly jobId: string;
  readonly controller: AbortController;
  phase: OptionalModuleStatus["phase"];
  progress: number;
  error: string | null;
  promise: Promise<void>;
}

export interface ModuleManagerOptions {
  readonly dataDirectory: string;
  readonly appVersion?: string;
  readonly platformKey?: ModulePlatformKey;
  readonly catalog?: readonly OptionalModuleManifest[];
  readonly env?: NodeJS.ProcessEnv;
  /** 可选覆盖外部系统 Godot 的 export_templates 根目录（单测隔离用） */
  readonly godotExportTemplatesRootDir?: string;
  /** 可选覆盖分片过期阈值（单测验证过期清扫用，默认 24 小时） */
  readonly stalePartTtlMs?: number;
  /** 可选外部可用探测钩子（如探测系统已有 Godot 避免重复下载） */
  readonly resolveExternalPath?: (moduleId: string) => Promise<string | undefined>;
  /** 可选状态变更通知回调（用于向 SSE 广播进度与完成事件） */
  readonly onModuleStatusChanged?: (status: OptionalModuleStatus) => void;
  /** 可选注入 fetch（供单测离线模拟，不触碰真实外网） */
  readonly fetchImpl?: typeof fetch;
}

/** 解析官方 SHA512-SUMS.txt / SHA256SUMS 文本为 { archiveName -> digest } 映射 */
export function parseHashSumsText(text: string, hashHexLength: number): Map<string, string> {
  const map = new Map<string, string>();
  const re = new RegExp(`^([a-fA-F0-9]{${String(hashHexLength)}})\\s+\\*?(.+)$`, "u");
  for (const rawLine of text.split(/\r?\n/u)) {
    const match = re.exec(rawLine.trim());
    if (match?.[1] && match[2]) {
      map.set(match[2].trim(), match[1].toLowerCase());
    }
  }
  return map;
}

/** 解析外部系统 Godot 4 官方约定的用户级 export_templates 根目录 */
export function resolveStandardGodotExportTemplatesRoot(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
): string {
  if (platform === "win32") {
    const appData = env.APPDATA || path.join(home, "AppData", "Roaming");
    return path.join(appData, "Godot", "export_templates");
  }
  if (platform === "darwin") {
    return path.join(home, "Library", "Application Support", "Godot", "export_templates");
  }
  const xdgData = env.XDG_DATA_HOME || path.join(home, ".local", "share");
  return path.join(xdgData, "godot", "export_templates");
}

/** 将 `4.6-stable` 转换为 Godot 模板子目录名 `4.6.stable` */
export function toGodotTemplateVersionFolderName(version: string): string {
  return version.replace(/-/gu, ".");
}

/** 计算托管 Godot 在 `_sc_` 自包含模式下的专属 export_templates/<ver> 目录 */
export function resolveSelfContainedGodotTemplatesDir(
  godotBinaryEntryPath: string,
  version: string,
): string {
  return path.join(
    path.dirname(godotBinaryEntryPath),
    "editor_data",
    "export_templates",
    toGodotTemplateVersionFolderName(version),
  );
}

async function computeDirectorySizeBytes(dirPath: string): Promise<number> {
  let total = 0;
  const entries = await readdir(dirPath, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      total += await computeDirectorySizeBytes(full);
    } else if (entry.isFile()) {
      const info = await stat(full).catch(() => null);
      if (info) total += info.size;
    }
  }
  return total;
}

/** 递归审计解包目录（含 macOS ditto 产出的 .app），拒绝任何指向 staging 根目录外部的符号链接 */
async function assertNoEscapingSymlinks(stagingRoot: string): Promise<void> {
  const realRoot = await realpath(stagingRoot);
  const walk = async (currentDir: string): Promise<void> => {
    const entries = await readdir(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      const lst = await lstat(fullPath);
      if (lst.isSymbolicLink()) {
        const resolvedTarget = await realpath(fullPath).catch(() => null);
        if (!resolvedTarget || !isWithinPath(realRoot, resolvedTarget)) {
          throw new Error(`安全阻断：模块归档包含越出解包目录的符号链接 (${entry.name})`);
        }
      } else if (lst.isDirectory()) {
        await walk(fullPath);
      }
    }
  };
  await walk(realRoot);
}

function buildEntryMapper(
  asset: ModuleTargetAssetSpec,
): ((entryName: string) => string | false) | undefined {
  const prefixes = asset.extractOnlyPrefixes;
  const stripPrefix = asset.stripArchivePrefix;
  if (!prefixes && !stripPrefix) return undefined;
  return (entryName: string): string | false => {
    if (prefixes && !prefixes.some((p) => entryName === p || entryName.startsWith(p))) {
      return false;
    }
    if (stripPrefix && entryName.startsWith(stripPrefix)) {
      const stripped = entryName.slice(stripPrefix.length);
      return stripped || false;
    }
    return entryName;
  };
}

export class ModuleManager {
  readonly #modulesRootDir: string;
  readonly #stagingRootDir: string;
  readonly #archiveCacheDir: string;
  readonly #registryFile: string;
  readonly #appVersion: string;
  readonly #platformKey: ModulePlatformKey;
  readonly #catalog: readonly OptionalModuleManifest[];
  readonly #env: NodeJS.ProcessEnv;
  readonly #godotTemplatesRootDir: string;
  readonly #stalePartTtlMs: number;
  readonly #resolveExternalPath?: (moduleId: string) => Promise<string | undefined>;
  readonly #onModuleStatusChanged?: (status: OptionalModuleStatus) => void;
  readonly #fetchImpl: typeof fetch;

  #stored: Stored<StoredModulesRegistry> = { value: { version: 1, installed: {} } };
  #installed = new Map<string, InstalledModuleRecord>();
  readonly #activeTasks = new Map<string, ActiveInstallTask>();
  readonly #lastErrors = new Map<string, string>();
  #disposed = false;

  constructor(options: ModuleManagerOptions) {
    this.#modulesRootDir = path.join(options.dataDirectory, "modules");
    this.#stagingRootDir = path.join(this.#modulesRootDir, ".staging");
    this.#archiveCacheDir = path.join(options.dataDirectory, "cache", "archives");
    this.#registryFile = path.join(this.#modulesRootDir, "modules.json");
    this.#appVersion = options.appVersion ?? "0.1.0";
    this.#platformKey = options.platformKey ?? resolveCurrentModulePlatformKey();
    this.#catalog = options.catalog ?? BUILTIN_OPTIONAL_MODULES;
    this.#env = options.env ?? process.env;
    this.#godotTemplatesRootDir =
      options.godotExportTemplatesRootDir ??
      resolveStandardGodotExportTemplatesRoot(process.platform, this.#env);
    this.#stalePartTtlMs = options.stalePartTtlMs ?? STALE_PART_TTL_MS;
    this.#resolveExternalPath = options.resolveExternalPath;
    this.#onModuleStatusChanged = options.onModuleStatusChanged;
    this.#fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  /** 初始化目录、清扫崩溃残留的 staging 与 >24h 过期分片（保留 24h 内未完成 .part 供断点续传），并加载注册表 */
  async initialize(): Promise<void> {
    await mkdir(this.#modulesRootDir, { recursive: true });
    await mkdir(this.#stagingRootDir, { recursive: true });
    await mkdir(this.#archiveCacheDir, { recursive: true });

    await this.#sweepStaleTempFiles();

    const stored = await readStoredAsync<StoredModulesRegistry>(
      this.#registryFile,
      { version: 1, installed: {} },
      (value) =>
        value.version === 1 &&
        value.installed &&
        typeof value.installed === "object" &&
        !Array.isArray(value.installed)
          ? {
              version: 1,
              installed: value.installed as Record<string, InstalledModuleRecord>,
            }
          : undefined,
    );
    this.#stored = stored;
    this.#installed = new Map(Object.entries(stored.value.installed));
  }

  /** 守护进程关闭时中止所有在途模块下载并等待句柄完全释放 */
  async dispose(): Promise<void> {
    this.#disposed = true;
    const running = [...this.#activeTasks.values()];
    for (const task of running) {
      task.controller.abort(new Error("守护进程关闭，已中止模块下载"));
    }
    await Promise.allSettled(running.map((t) => t.promise));
  }

  async #sweepStaleTempFiles(): Promise<void> {
    // 1. .staging 解包临时目录每次启动全量清理
    const stagingEntries = await readdir(this.#stagingRootDir).catch(() => []);
    for (const name of stagingEntries) {
      await rm(path.join(this.#stagingRootDir, name), { recursive: true, force: true }).catch(
        () => undefined,
      );
    }

    // 2. archives 目录仅清理已完成的非 .part 残留或超过 TTL (24h) 的陈旧分片，保留新鲜 .part 支持断点续传
    const now = Date.now();
    const archiveEntries = await readdir(this.#archiveCacheDir).catch(() => []);
    for (const name of archiveEntries) {
      const full = path.join(this.#archiveCacheDir, name);
      const isPart = name.endsWith(".part") || name.endsWith(".part.meta.json");
      if (!isPart) {
        await rm(full, { recursive: true, force: true }).catch(() => undefined);
        continue;
      }
      const info = await stat(full).catch(() => null);
      if (!info || now - info.mtimeMs > this.#stalePartTtlMs) {
        await rm(full, { force: true }).catch(() => undefined);
      }
    }
  }

  /**
   * 无感 JIT 等待：若目标模块当前正好在后台下载/解压中，在给定超时预算内等待其完成，
   * 避免下载到 90% 时用户点预览或 Agent 调 MCP 工具直接失败。超时不会取消后台下载。
   */
  async waitIfInstalling(moduleId: string, timeoutMs = 30_000): Promise<void> {
    const active = this.#activeTasks.get(moduleId);
    if (!active || timeoutMs <= 0) return;
    const abortWait = new AbortController();
    try {
      await Promise.race([
        active.promise,
        delay(timeoutMs, undefined, { signal: abortWait.signal }).catch(() => undefined),
      ]);
    } finally {
      abortWait.abort();
    }
  }

  #resolveTargetAsset(manifest: OptionalModuleManifest): ModuleTargetAssetSpec | undefined {
    return manifest.targets[this.#platformKey] ?? manifest.targets.all;
  }

  #findManifest(moduleId: string): OptionalModuleManifest | undefined {
    return this.#catalog.find((m) => m.id === moduleId);
  }

  /** 获取某个托管模块的已安装目录列表（供 findGodotBinary 等运行时探测器调用） */
  getManagedInstallDirs(moduleId: string): readonly string[] {
    const rec = this.#installed.get(moduleId);
    if (!rec || !existsSync(rec.installDir)) {
      return [];
    }
    return [rec.installDir];
  }

  /** 列出所有可选模块的实时状态（自动结合外部已装探测与当前安装任务进度） */
  async listModules(): Promise<readonly OptionalModuleStatus[]> {
    return Promise.all(this.#catalog.map((manifest) => this.#buildStatus(manifest)));
  }

  /** 查询单个模块的实时状态 */
  async getModuleStatus(moduleId: string): Promise<OptionalModuleStatus | undefined> {
    const manifest = this.#findManifest(moduleId);
    if (!manifest) return undefined;
    return this.#buildStatus(manifest);
  }

  async #detectExternalReusablePath(manifest: OptionalModuleManifest): Promise<string | undefined> {
    if (manifest.id === "godot-web-templates") {
      // 仅在未安装托管版 Godot（即使用外部系统 Godot）时探测系统模板目录
      const managedGodot = this.#installed.get("godot-engine");
      if (managedGodot && existsSync(managedGodot.entryPath)) {
        return undefined;
      }
      const verDir = path.join(
        this.#godotTemplatesRootDir,
        toGodotTemplateVersionFolderName(manifest.version),
      );
      const releaseZip = path.join(verDir, "web_nothreads_release.zip");
      const fallbackZip = path.join(verDir, "web_release.zip");
      if (existsSync(releaseZip)) return releaseZip;
      if (existsSync(fallbackZip)) return fallbackZip;
    }
    if (this.#resolveExternalPath) {
      return this.#resolveExternalPath(manifest.id).catch(() => undefined);
    }
    return undefined;
  }

  async #buildStatus(manifest: OptionalModuleManifest): Promise<OptionalModuleStatus> {
    const asset = this.#resolveTargetAsset(manifest);
    const compatible = isAppVersionAtLeast(this.#appVersion, manifest.minAppVersion);
    const active = this.#activeTasks.get(manifest.id);
    const lastError = this.#lastErrors.get(manifest.id) ?? null;

    if (active) {
      return {
        id: manifest.id,
        kind: manifest.kind,
        version: manifest.version,
        title: manifest.title,
        description: manifest.description,
        state: "installing",
        available: false,
        externalReusable: false,
        externalPath: null,
        installDir: null,
        entryPath: null,
        approxSizeBytes: asset?.approxSizeBytes ?? 0,
        installedBytes: null,
        progress: active.progress,
        phase: active.phase,
        error: null,
        installedAt: null,
        compatible,
      };
    }

    const record = this.#installed.get(manifest.id);
    if (record && existsSync(record.entryPath)) {
      return {
        id: manifest.id,
        kind: manifest.kind,
        version: record.version,
        title: manifest.title,
        description: manifest.description,
        state: "installed",
        available: true,
        externalReusable: false,
        externalPath: null,
        installDir: record.installDir,
        entryPath: record.entryPath,
        approxSizeBytes: asset?.approxSizeBytes ?? 0,
        installedBytes: record.installedBytes,
        progress: 100,
        phase: "ready",
        error: null,
        installedAt: record.installedAt,
        compatible,
      };
    }

    const externalPath = await this.#detectExternalReusablePath(manifest);
    if (externalPath) {
      return {
        id: manifest.id,
        kind: manifest.kind,
        version: manifest.version,
        title: manifest.title,
        description: manifest.description,
        state: "external",
        available: true,
        externalReusable: true,
        externalPath,
        installDir: null,
        entryPath: externalPath,
        approxSizeBytes: asset?.approxSizeBytes ?? 0,
        installedBytes: null,
        progress: 100,
        phase: "ready",
        error: null,
        installedAt: null,
        compatible,
      };
    }

    return {
      id: manifest.id,
      kind: manifest.kind,
      version: manifest.version,
      title: manifest.title,
      description: manifest.description,
      state: lastError ? "error" : "not-installed",
      available: false,
      externalReusable: false,
      externalPath: null,
      installDir: null,
      entryPath: null,
      approxSizeBytes: asset?.approxSizeBytes ?? 0,
      installedBytes: null,
      progress: 0,
      phase: lastError ? "error" : "idle",
      error: lastError,
      installedAt: null,
      compatible,
    };
  }

  /** 启动指定模块的异步安装任务（校验前置依赖，若已在安装中则幂等复用当前任务 ID） */
  async startInstall(
    moduleId: string,
  ): Promise<{ readonly jobId: string; readonly status: OptionalModuleStatus }> {
    if (this.#disposed) {
      throw new Error("ModuleManager 已关闭");
    }
    const manifest = this.#findManifest(moduleId);
    if (!manifest) {
      throw new Error(`未知的可选模块: ${moduleId}`);
    }
    refuseUnreadable(this.#stored, "modules.json");

    if (!isAppVersionAtLeast(this.#appVersion, manifest.minAppVersion)) {
      throw new Error(
        `模块 ${moduleId} 需要 Meowa ${manifest.minAppVersion} 或更高版本（当前为 ${this.#appVersion}）`,
      );
    }

    for (const depId of manifest.dependsOn ?? []) {
      const depStatus = await this.getModuleStatus(depId);
      if (!depStatus?.available) {
        throw new Error(`安装 ${moduleId} 前请先安装或配置依赖模块: ${depId}`);
      }
    }

    const asset = this.#resolveTargetAsset(manifest);
    if (!asset) {
      throw new Error(`模块 ${moduleId} 暂不支持当前平台 (${this.#platformKey})`);
    }

    const existing = this.#activeTasks.get(moduleId);
    if (existing) {
      const status = await this.#buildStatus(manifest);
      return { jobId: existing.jobId, status };
    }

    const task: ActiveInstallTask = {
      jobId: randomUUID(),
      controller: new AbortController(),
      phase: "fetching-meta",
      progress: 0,
      error: null,
      promise: Promise.resolve(),
    };
    this.#lastErrors.delete(moduleId);
    this.#activeTasks.set(moduleId, task);

    const initialStatus = await this.#buildStatus(manifest);
    this.#onModuleStatusChanged?.(initialStatus);

    task.promise = this.#runInstallTask(manifest, asset, task).catch(() => undefined);
    return { jobId: task.jobId, status: initialStatus };
  }

  /** 取消正在进行的模块下载/安装任务 */
  cancelInstall(moduleId: string): boolean {
    const active = this.#activeTasks.get(moduleId);
    if (!active) return false;
    active.controller.abort(new Error("用户取消了模块安装"));
    return true;
  }

  /** 卸载托管模块并释放磁盘空间（精准清理自包含或登记同步文件，绝不误删用户自有文件） */
  async uninstallModule(moduleId: string): Promise<OptionalModuleStatus> {
    const manifest = this.#findManifest(moduleId);
    if (!manifest) {
      throw new Error(`未知的可选模块: ${moduleId}`);
    }
    refuseUnreadable(this.#stored, "modules.json");

    const inFlight = this.#activeTasks.get(moduleId);
    if (inFlight) {
      inFlight.controller.abort(new Error("卸载前中止在途安装任务"));
      await inFlight.promise.catch(() => undefined);
    }

    const record = this.#installed.get(moduleId);
    if (moduleId === "godot-web-templates" && record) {
      // 1. 清理曾向外部系统 Godot 模板目录同步过的精确登记文件（绝不触碰用户原有文件）
      const receiptPath = path.join(record.installDir, EXTERNAL_SYNC_RECEIPT_FILE);
      const synced = await readStoredAsync<{ readonly files: readonly string[] }>(
        receiptPath,
        { files: [] },
        (v) => (Array.isArray(v.files) ? { files: v.files.map(String) } : undefined),
      );
      for (const syncedFile of synced.value.files) {
        await rm(syncedFile, { force: true }).catch(() => undefined);
      }

      // 2. 清理托管自包含 Godot 内部 editor_data/export_templates/<ver> 中的对应文件
      const managedGodot = this.#installed.get("godot-engine");
      if (managedGodot && existsSync(managedGodot.entryPath)) {
        const scTplDir = resolveSelfContainedGodotTemplatesDir(
          managedGodot.entryPath,
          record.version,
        );
        await rm(scTplDir, { recursive: true, force: true }).catch(() => undefined);
      }
    }

    const moduleDir = path.join(this.#modulesRootDir, moduleId);
    await rm(moduleDir, { recursive: true, force: true });
    this.#installed.delete(moduleId);
    this.#lastErrors.delete(moduleId);
    await this.#persist();

    const status = await this.#buildStatus(manifest);
    this.#onModuleStatusChanged?.(status);
    return status;
  }

  async #emitProgress(manifest: OptionalModuleManifest, task: ActiveInstallTask): Promise<void> {
    if (!this.#onModuleStatusChanged || this.#disposed) return;
    const status = await this.#buildStatus(manifest);
    this.#onModuleStatusChanged(status);
    void task;
  }

  async #resolveExpectedHash(
    asset: ModuleTargetAssetSpec,
    signal: AbortSignal,
  ): Promise<string> {
    const envHash = asset.hashEnvKey ? this.#env[asset.hashEnvKey]?.trim().toLowerCase() : undefined;
    if (envHash) return envHash;
    if (asset.expectedHash) return asset.expectedHash.toLowerCase();

    const hexLen = asset.hashAlgorithm === "sha512" ? 128 : 64;
    if (!asset.hashSumsUrl) {
      throw new Error(`安全阻断：模块归档 ${asset.archiveName} 缺少完整性哈希来源`);
    }

    // 构造 SHA512-SUMS 校验清单候选地址：支持环境变量镜像源优先、官方源主拉取、以及 fallbackUrls 同目录镜像回退
    const sumsFileName = path.posix.basename(new URL(asset.hashSumsUrl).pathname) || "SHA512-SUMS.txt";
    const mirrorBase = this.#env.MEOWA_MODULES_MIRROR_URL?.trim().replace(/\/+$/u, "");
    const sumsCandidates: string[] = [];
    if (mirrorBase) sumsCandidates.push(`${mirrorBase}/${sumsFileName}`);
    sumsCandidates.push(asset.hashSumsUrl);
    for (const fb of asset.fallbackUrls ?? []) {
      try {
        const fbUrl = new URL(fb);
        const dirPath = path.posix.dirname(fbUrl.pathname);
        sumsCandidates.push(`${fbUrl.origin}${dirPath === "/" ? "" : dirPath}/${sumsFileName}`);
      } catch {
        // 忽略非法备用 URL
      }
    }

    let lastStatus = "network_error";
    for (const sumsUrl of [...new Set(sumsCandidates)]) {
      try {
        const resp = await this.#fetchImpl(sumsUrl, { signal });
        if (!resp.ok) {
          lastStatus = String(resp.status);
          continue;
        }
        const sums = parseHashSumsText(await resp.text(), hexLen);
        const digest = sums.get(asset.archiveName);
        if (digest && digest.length === hexLen) {
          return digest;
        }
      } catch (err) {
        if (signal.aborted) throw err;
        lastStatus = err instanceof Error ? err.message : String(err);
      }
    }
    throw new Error(
      `无法从官方或镜像校验清单获取 ${asset.archiveName} 的 ${asset.hashAlgorithm.toUpperCase()} 摘要 (${lastStatus})`,
    );
  }

  #candidateUrls(asset: ModuleTargetAssetSpec): string[] {
    const overrideUrl = asset.urlEnvKey ? this.#env[asset.urlEnvKey]?.trim() : undefined;
    const mirrorBase = this.#env.MEOWA_MODULES_MIRROR_URL?.trim().replace(/\/+$/u, "");
    const urls: string[] = [];
    if (overrideUrl) urls.push(overrideUrl);
    if (mirrorBase) urls.push(`${mirrorBase}/${asset.archiveName}`);
    urls.push(asset.url);
    if (asset.fallbackUrls) urls.push(...asset.fallbackUrls);
    return [...new Set(urls)];
  }

  /**
   * 支持 HTTP 206 + ETag/Last-Modified `If-Range` 断点续传的流式下载器：
   * 中途断网或关窗时保留 .part 分片供 24h 内续传；发生体积超限或校验损坏时自动销毁分片。
   */
  async #downloadWithFallback(
    manifest: OptionalModuleManifest,
    asset: ModuleTargetAssetSpec,
    archivePath: string,
    task: ActiveInstallTask,
  ): Promise<string> {
    const urls = this.#candidateUrls(asset);
    const maxBytesCap =
      asset.maxArchiveBytes ?? Math.max(asset.approxSizeBytes * 2, MIN_ARCHIVE_CAP_BYTES);
    let lastErr: unknown;

    for (const url of urls) {
      const urlKey = createHash("sha256").update(url).digest("hex").slice(0, 12);
      const partPath = path.join(
        this.#archiveCacheDir,
        `${manifest.id}-${manifest.version}-${urlKey}.part`,
      );
      const metaPath = `${partPath}.meta.json`;
      let exceededCap = false;

      try {
        const existingInfo = await stat(partPath).catch(() => null);
        const existingMeta = existingInfo?.isFile()
          ? await readStoredAsync<PartResumeMeta | null>(metaPath, null, (v) =>
              typeof v.url === "string" && v.url === url
                ? {
                    url: v.url,
                    ...(typeof v.etag === "string" ? { etag: v.etag } : {}),
                    ...(typeof v.lastModified === "string"
                      ? { lastModified: v.lastModified }
                      : {}),
                    updatedAt: typeof v.updatedAt === "number" ? v.updatedAt : 0,
                  }
                : undefined,
            )
          : { value: null };

        const resumeOffset =
          existingInfo?.isFile() &&
          existingInfo.size > 0 &&
          existingInfo.size < maxBytesCap &&
          existingMeta.value !== null
            ? existingInfo.size
            : 0;

        const reqHeaders: Record<string, string> = {};
        if (resumeOffset > 0) {
          reqHeaders.Range = `bytes=${String(resumeOffset)}-`;
          const validator = existingMeta.value?.etag ?? existingMeta.value?.lastModified;
          if (validator) {
            reqHeaders["If-Range"] = validator;
          }
        }

        let resp = await this.#fetchImpl(url, {
          headers: reqHeaders,
          signal: task.controller.signal,
        });

        // 若服务端返回 416（本地分片已过期或长度不匹配），清除旧分片并从 0 重下
        if (resp.status === 416 && resumeOffset > 0) {
          await resp.body?.cancel().catch(() => undefined);
          await rm(partPath, { force: true }).catch(() => undefined);
          await rm(metaPath, { force: true }).catch(() => undefined);
          resp = await this.#fetchImpl(url, { signal: task.controller.signal });
        }

        if (!resp.ok || !resp.body) {
          throw new Error(`HTTP ${String(resp.status)} ${resp.statusText}`);
        }

        const isResumed206 = resumeOffset > 0 && resp.status === 206;
        const baseOffset = isResumed206 ? resumeOffset : 0;
        const contentLen = Number(resp.headers.get("content-length") ?? 0);
        if (baseOffset + contentLen > maxBytesCap) {
          await resp.body.cancel().catch(() => undefined);
          await rm(partPath, { force: true }).catch(() => undefined);
          await rm(metaPath, { force: true }).catch(() => undefined);
          throw new Error(
            `响应声明体积 (${String(baseOffset + contentLen)}) 超过安全上限 (${String(maxBytesCap)})`,
          );
        }

        const etag = resp.headers.get("etag") ?? undefined;
        const lastModified = resp.headers.get("last-modified") ?? undefined;
        await writeStoredAsync(metaPath, {
          url,
          ...(etag ? { etag } : {}),
          ...(lastModified ? { lastModified } : {}),
          updatedAt: Date.now(),
        } satisfies PartResumeMeta);

        const hash = createHash(asset.hashAlgorithm);
        // 若成功命中 206 断点续传，先流式回灌已有本地前缀字节到哈希器
        if (isResumed206) {
          await new Promise<void>((resolve, reject) => {
            const prefixStream = createReadStream(partPath);
            prefixStream.on("data", (chunk: Buffer | string) => {
              hash.update(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
            });
            prefixStream.once("error", reject);
            prefixStream.once("end", () => resolve());
          });
        }

        const totalBytes = baseOffset + contentLen || asset.approxSizeBytes;
        const fh = await open(partPath, isResumed206 ? "a" : "w");
        const webReader = resp.body.getReader();

        let received = baseOffset;
        let lastEmitAt = 0;

        const onAbort = () => {
          const reason =
            task.controller.signal.reason instanceof Error
              ? task.controller.signal.reason
              : new Error("模块下载已取消");
          void webReader.cancel(reason).catch(() => undefined);
        };
        task.controller.signal.addEventListener("abort", onAbort, { once: true });

        try {
          // 直接逐块拉取 Web ReadableStreamReader 并同步落盘（避免 Readable.fromWeb 16KB 预读队列在断网时丢弃已收到分片）
          while (true) {
            const { done, value } = await webReader.read();
            if (done) break;
            if (!value || value.byteLength === 0) continue;
            const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
            received += chunk.length;
            if (received > maxBytesCap) {
              exceededCap = true;
              throw new Error(
                `下载流超出最大字节安全硬上限 (${String(maxBytesCap)} 字节)，已熔断中止`,
              );
            }
            let off = 0;
            while (off < chunk.length) {
              const { bytesWritten } = await fh.write(chunk, off, chunk.length - off);
              if (bytesWritten <= 0) {
                throw new Error("模块分片写入提前中断");
              }
              off += bytesWritten;
            }
            hash.update(chunk);
            const now = Date.now();
            if (totalBytes > 0 && now - lastEmitAt >= PROGRESS_EMIT_INTERVAL_MS) {
              lastEmitAt = now;
              task.progress = Math.min(80, Math.round((received / totalBytes) * 80));
              void this.#emitProgress(manifest, task);
            }
          }
        } finally {
          task.controller.signal.removeEventListener("abort", onAbort);
          webReader.releaseLock();
          await fh.close().catch(() => undefined);
        }

        task.controller.signal.throwIfAborted();
        await replaceFileAsync(partPath, archivePath);
        await rm(metaPath, { force: true }).catch(() => undefined);
        return hash.digest("hex").toLowerCase();
      } catch (err) {
        if (exceededCap || (err instanceof Error && err.message.includes("硬上限"))) {
          await rm(partPath, { force: true }).catch(() => undefined);
          await rm(metaPath, { force: true }).catch(() => undefined);
        }
        if (task.controller.signal.aborted) {
          throw err;
        }
        lastErr = err;
      }
    }

    throw new Error(
      `模块 ${manifest.id} 所有下载源均失败：${redactSecrets(lastErr instanceof Error ? lastErr.message : String(lastErr))}`,
    );
  }

  /** 为托管版 Godot 启用官方 `_sc_` 自包含隔离模式，并在已有托管 Web 模板时自动回填 */
  async #configureSelfContainedManagedGodot(
    godotEntryPath: string,
    version: string,
  ): Promise<void> {
    const binDir = path.dirname(godotEntryPath);
    const scMarker = path.join(binDir, "_sc_");
    if (!existsSync(scMarker)) {
      await writeFile(scMarker, "", "utf8");
    }
    const scTemplatesDir = resolveSelfContainedGodotTemplatesDir(godotEntryPath, version);
    await mkdir(scTemplatesDir, { recursive: true });

    const existingWebTpl = this.#installed.get("godot-web-templates");
    if (existingWebTpl && existsSync(existingWebTpl.installDir)) {
      await this.#copyTemplateFiles(existingWebTpl.installDir, scTemplatesDir);
    }
  }

  async #copyTemplateFiles(sourceDir: string, targetDir: string): Promise<string[]> {
    await mkdir(targetDir, { recursive: true });
    const written: string[] = [];
    const files = await readdir(sourceDir, { withFileTypes: true });
    for (const f of files) {
      if (!f.isFile() || f.name.startsWith(".meowa-")) continue;
      const src = path.join(sourceDir, f.name);
      const dst = path.join(targetDir, f.name);
      const tmp = `${dst}.${randomUUID()}.tmp`;
      await copyFile(src, tmp);
      await replaceFileAsync(tmp, dst);
      written.push(dst);
    }
    return written;
  }

  /**
   * 部署 Godot Web 导出模板：
   * - 若当前安装的是托管自包含 Godot，严格写入 <managedGodot>/editor_data/export_templates/<ver>/（100% 隔离）；
   * - 若仅复用用户系统外部 Godot，写入系统模板目录并在模块目录保存 `.meowa-external-synced.json` 以便卸载时精准回收。
   */
  async #deployGodotWebTemplates(version: string, moduleFinalDir: string): Promise<void> {
    const managedGodot = this.#installed.get("godot-engine");
    if (managedGodot && existsSync(managedGodot.entryPath)) {
      const scTemplatesDir = resolveSelfContainedGodotTemplatesDir(
        managedGodot.entryPath,
        version,
      );
      await this.#copyTemplateFiles(moduleFinalDir, scTemplatesDir);
      return;
    }

    const externalTargetDir = path.join(
      this.#godotTemplatesRootDir,
      toGodotTemplateVersionFolderName(version),
    );
    const syncedFiles = await this.#copyTemplateFiles(moduleFinalDir, externalTargetDir);
    await writeStoredAsync(path.join(moduleFinalDir, EXTERNAL_SYNC_RECEIPT_FILE), {
      files: syncedFiles,
    });
  }

  /** 新版本模块安装完成后自动清扫同一模块下的旧版本残留目录 */
  async #gcOlderVersions(moduleId: string, keepVersion: string): Promise<void> {
    const moduleParent = path.join(this.#modulesRootDir, moduleId);
    const siblings = await readdir(moduleParent, { withFileTypes: true }).catch(() => []);
    for (const entry of siblings) {
      if (entry.isDirectory() && entry.name !== keepVersion) {
        await rm(path.join(moduleParent, entry.name), { recursive: true, force: true }).catch(
          () => undefined,
        );
      }
    }
  }

  async #runInstallTask(
    manifest: OptionalModuleManifest,
    asset: ModuleTargetAssetSpec,
    task: ActiveInstallTask,
  ): Promise<void> {
    const archivePath = path.join(
      this.#archiveCacheDir,
      `${manifest.id}-${manifest.version}-${randomUUID()}-${asset.archiveName}`,
    );
    const stagingDir = path.join(
      this.#stagingRootDir,
      `${manifest.id}-${manifest.version}-${randomUUID()}`,
    );
    const finalDir = path.join(this.#modulesRootDir, manifest.id, manifest.version);

    try {
      await mkdir(stagingDir, { recursive: true });
      const mapEntryPath = buildEntryMapper(asset);
      let recordedDigest = "";
      let extractedViaRange = false;

      // 优先路径：对声明 preferHttpRangeSlicing 的远程大包尝试 HTTP Range 按需切片提取（省去 ~97% 无关流量）
      if (asset.preferHttpRangeSlicing && mapEntryPath) {
        task.phase = "downloading";
        task.progress = 4;
        await this.#emitProgress(manifest, task);

        for (const candidateUrl of this.#candidateUrls(asset)) {
          try {
            const rangeRes = await tryExtractRemoteZipViaHttpRange({
              url: candidateUrl,
              targetDir: stagingDir,
              limits: {
                maxFiles: MAX_MODULE_UNPACK_FILES,
                maxBytes: MAX_MODULE_UNPACK_BYTES,
              },
              mapEntryPath,
              signal: task.controller.signal,
              fetchImpl: this.#fetchImpl,
              onProgress: (received, total) => {
                task.progress = Math.min(92, Math.round((received / total) * 92));
                void this.#emitProgress(manifest, task);
              },
            });
            if (rangeRes.supported) {
              extractedViaRange = true;
              recordedDigest = `range-crc32:${String(rangeRes.downloadedBytes)}`;
              break;
            }
          } catch (rangeErr) {
            if (task.controller.signal.aborted) throw rangeErr;
            // 清理部分写入的 stagingDir，准备尝试下一源或回退整包流式下载
            await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
            await mkdir(stagingDir, { recursive: true });
          }
        }
      }

      // 标准/回退路径：断点续传流式下载 -> SHA-512/256 强完整性校验 -> 流式解包
      if (!extractedViaRange) {
        task.phase = "fetching-meta";
        await this.#emitProgress(manifest, task);
        const expectedDigest = await this.#resolveExpectedHash(asset, task.controller.signal);

        task.phase = "downloading";
        task.progress = 2;
        await this.#emitProgress(manifest, task);
        const actualDigest = await this.#downloadWithFallback(manifest, asset, archivePath, task);

        task.phase = "verifying";
        task.progress = 82;
        await this.#emitProgress(manifest, task);
        if (actualDigest !== expectedDigest) {
          await rm(archivePath, { force: true }).catch(() => undefined);
          // 同步清理可能损坏的断点续传分片
          const cacheItems = await readdir(this.#archiveCacheDir).catch(() => []);
          for (const item of cacheItems) {
            if (item.startsWith(`${manifest.id}-${manifest.version}-`)) {
              await rm(path.join(this.#archiveCacheDir, item), { force: true }).catch(
                () => undefined,
              );
            }
          }
          throw new Error(
            `完整性校验失败（${asset.hashAlgorithm.toUpperCase()} 不匹配）：期望=${expectedDigest.slice(0, 16)}... 实际=${actualDigest.slice(0, 16)}...`,
          );
        }
        recordedDigest = actualDigest;

        task.phase = "extracting";
        task.progress = 88;
        await this.#emitProgress(manifest, task);
        if (
          process.platform === "darwin" &&
          asset.archiveName.endsWith(".zip") &&
          asset.entryRelativePath.includes(".app/")
        ) {
          await execFileAsync("ditto", ["-x", "-k", archivePath, stagingDir]);
        } else {
          await unzipFile(
            archivePath,
            stagingDir,
            { maxFiles: MAX_MODULE_UNPACK_FILES, maxBytes: MAX_MODULE_UNPACK_BYTES },
            { signal: task.controller.signal, mapEntryPath },
          );
        }
      }

      // 递归核验 stagingDir 内部不存在任何越界符号链接
      await assertNoEscapingSymlinks(stagingDir);

      const entryTargetInStaging = path.join(stagingDir, ...asset.entryRelativePath.split("/"));
      if (asset.extractedEntry) {
        const extractedFull = path.join(stagingDir, asset.extractedEntry);
        if (existsSync(extractedFull) && extractedFull !== entryTargetInStaging) {
          await mkdir(path.dirname(entryTargetInStaging), { recursive: true });
          await rename(extractedFull, entryTargetInStaging);
        }
      }
      if (!existsSync(entryTargetInStaging)) {
        throw new Error(`模块解包后缺少关键入口文件: ${asset.entryRelativePath}`);
      }
      if (asset.executable && process.platform !== "win32") {
        await chmod(entryTargetInStaging, 0o755);
      }

      // 提交前再次检查取消信号，严防已被取消或卸载的任务把文件写回正式目录
      task.controller.signal.throwIfAborted();

      await mkdir(path.dirname(finalDir), { recursive: true });
      const backupOldDir = `${finalDir}.old-${randomUUID()}`;
      const hadExisting = existsSync(finalDir);
      if (hadExisting) {
        await rename(finalDir, backupOldDir);
      }
      try {
        await replaceFileAsync(stagingDir, finalDir);
      } catch (err) {
        if (hadExisting) {
          await rename(backupOldDir, finalDir).catch(() => undefined);
        }
        throw err;
      }
      if (hadExisting) {
        await rm(backupOldDir, { recursive: true, force: true }).catch(() => undefined);
      }

      const entryPath = path.join(finalDir, ...asset.entryRelativePath.split("/"));

      // 托管 Godot 开启 `_sc_` 自包含隔离模式；Web 模板优先落位自包含目录
      if (manifest.id === "godot-engine") {
        await this.#configureSelfContainedManagedGodot(entryPath, manifest.version);
      } else if (manifest.id === "godot-web-templates") {
        await this.#deployGodotWebTemplates(manifest.version, finalDir);
      }

      const installedBytes = await computeDirectorySizeBytes(finalDir);
      this.#installed.set(manifest.id, {
        id: manifest.id,
        version: manifest.version,
        installDir: finalDir,
        entryPath,
        installedBytes,
        shaDigest: recordedDigest,
        installedAt: new Date().toISOString(),
      });
      await this.#persist();
      await this.#gcOlderVersions(manifest.id, manifest.version);
    } catch (err) {
      if (!task.controller.signal.aborted) {
        const msg = redactSecrets(err instanceof Error ? err.message : String(err));
        this.#lastErrors.set(manifest.id, msg);
      }
    } finally {
      this.#activeTasks.delete(manifest.id);
      await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
      await rm(archivePath, { force: true }).catch(() => undefined);
      if (!this.#disposed) {
        const finalStatus = await this.#buildStatus(manifest);
        this.#onModuleStatusChanged?.(finalStatus);
      }
    }
  }

  async #persist(): Promise<void> {
    refuseUnreadable(this.#stored, "modules.json");
    const payload: StoredModulesRegistry = {
      version: 1,
      installed: Object.fromEntries(this.#installed.entries()),
    };
    await writeStoredAsync(this.#registryFile, payload);
  }
}
