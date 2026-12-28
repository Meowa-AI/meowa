// 多来源 Godot 4.6 可执行文件惰性分级探测器
// 探测顺序：用户显式配置 -> GODOT_PATH 环境变量 -> 内置 resources/godot -> PATH -> WinGet/Scoop/Steam 库 / macOS .app / Linux 标准目录

import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, readdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * Windows 官方发布包、.NET Mono 版与 Steam 编辑器二进制匹配规则（显式排除 *_console.exe 以免弹出多余黑框）
 */
const WINDOWS_RELEASE = /^godot_v\d[^\\/]*_(?:win32|win64|windows_arm64|mono_win64)\.exe$/i;
const WINDOWS_STEAM = /^godot\.windows\.(?:editor|opt\.tools)\.(?:x86_64|64|arm64)\.exe$/i;

export interface FindGodotBinaryOptions {
  readonly platform?: NodeJS.Platform;
  readonly env?: NodeJS.ProcessEnv;
  readonly home?: string;
  readonly steamRoot?: string;
  readonly bundledDirs?: readonly string[];
  /** 用户按需下载的托管模块目录（优先级低于系统已有安装，确保优先复用本机已有 Godot） */
  readonly managedDirs?: readonly string[];
}

/** 大小写无关读取环境变量（适配 Windows Path/PATH 差异） */
function readEnvCaseInsensitive(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const target = name.toUpperCase();
  const key = Object.keys(env).find((candidate) => candidate.toUpperCase() === target);
  return key ? env[key] : undefined;
}

/** 在指定文件夹中列出精确命名与官方发行版命名的 Godot 可执行文件候选（新版本优先） */
async function binariesInFolder(folder: string, platform: NodeJS.Platform): Promise<string[]> {
  if (!folder) return [];
  const exactNames =
    platform === "win32"
      ? ["godot.exe", "godot4.exe"]
      : platform === "darwin"
        ? ["Godot.app/Contents/MacOS/Godot", "godot4", "godot"]
        : ["godot4", "godot"];
  const exactPaths = exactNames.map((name) => path.join(folder, name));
  if (platform !== "win32") return exactPaths;

  const entries = await readdir(folder).catch(() => [] as string[]);
  const released = entries
    .filter(
      (name) =>
        !/_console\.exe$/i.test(name) && (WINDOWS_RELEASE.test(name) || WINDOWS_STEAM.test(name)),
    )
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true, sensitivity: "base" }));
  return [...exactPaths, ...released.map((name) => path.join(folder, name))];
}

/** 探测结果进程内 TTL 缓存（60 秒），彻底消除轮询状态时每 3 秒拉起 reg.exe 与全 PATH 扫描的性能浪费 */
const GODOT_BINARY_CACHE_TTL_MS = 60_000;
const godotBinaryCache = new Map<string, { readonly checkedAt: number; readonly value: string | undefined }>();
const godotBinaryInFlight = new Map<string, Promise<string | undefined>>();

/** Steam 注册表查询缓存（5 分钟），避免重复拉起 reg.exe */
let cachedSteamRoot: { readonly checkedAt: number; readonly value: string | undefined } | null = null;

/** 在用户修改 Godot 路径配置或托管引擎模块安装/卸载完成后主动失效探测缓存 */
export function invalidateGodotBinaryCache(): void {
  godotBinaryCache.clear();
  cachedSteamRoot = null;
}

/** 查询 Windows 注册表或默认目录定位 Steam 根目录（带 5 分钟缓存） */
function queryWindowsSteamRoot(env: NodeJS.ProcessEnv): Promise<string | undefined> {
  const isDefaultEnv = env === process.env;
  if (isDefaultEnv && cachedSteamRoot && Date.now() - cachedSteamRoot.checkedAt < 5 * 60_000) {
    return Promise.resolve(cachedSteamRoot.value);
  }
  return new Promise((resolve) => {
    execFile(
      "reg",
      ["query", "HKCU\\Software\\Valve\\Steam", "/v", "SteamPath"],
      { timeout: 2500, windowsHide: true, encoding: "utf8" },
      (error, stdout) => {
        const found = !error
          ? /SteamPath\s+REG_\w+\s+(.+)/i.exec(stdout ?? "")?.[1]?.trim()
          : undefined;
        const programs =
          readEnvCaseInsensitive(env, "PROGRAMFILES(X86)") ??
          readEnvCaseInsensitive(env, "PROGRAMFILES");
        const resolved = found
          ? path.win32.normalize(found)
          : programs
            ? path.join(programs, "Steam")
            : undefined;
        if (isDefaultEnv) {
          cachedSteamRoot = { checkedAt: Date.now(), value: resolved };
        }
        resolve(resolved);
      },
    );
  });
}

/** 解析 Steam libraryfolders.vdf 中挂载的所有磁盘库下的 Godot Engine 目录 */
async function discoverSteamGodotFolders(
  env: NodeJS.ProcessEnv,
  explicitSteamRoot?: string,
): Promise<string[]> {
  const steam = explicitSteamRoot ?? (await queryWindowsSteamRoot(env));
  if (!steam) return [];
  const libraries = [steam];
  const vdfText = await readFile(
    path.join(steam, "steamapps", "libraryfolders.vdf"),
    "utf8",
  ).catch(() => "");
  for (const match of vdfText.matchAll(/"path"\s+"((?:[^"\\]|\\.)*)"/gi)) {
    if (match[1]) {
      libraries.push(match[1].replace(/\\\\/g, "\\"));
    }
  }
  return [
    ...new Set(libraries.map((library) => path.join(library, "steamapps", "common", "Godot Engine"))),
  ];
}

function windowsPackageManagerFolders(env: NodeJS.ProcessEnv, home: string): string[] {
  const localAppData = readEnvCaseInsensitive(env, "LOCALAPPDATA");
  return [
    ...(localAppData
      ? [
          path.join(localAppData, "Programs", "Godot"),
          path.join(localAppData, "Microsoft", "WinGet", "Links"),
        ]
      : []),
    path.join(readEnvCaseInsensitive(env, "SCOOP") ?? path.join(home, "scoop"), "shims"),
  ];
}

function normalizeConfiguredExecutable(
  setting: string | undefined,
  platform: NodeJS.Platform,
): string | undefined {
  if (typeof setting !== "string" || !setting.trim()) return undefined;
  const trimmed = setting.trim();
  return platform === "darwin" && trimmed.endsWith(".app")
    ? path.join(trimmed, "Contents", "MacOS", "Godot")
    : trimmed;
}

async function firstAccessible(
  candidates: readonly string[],
  mode: number,
  seen: Set<string>,
): Promise<string | undefined> {
  for (const candidate of candidates) {
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    try {
      await access(candidate, mode);
      return candidate;
    } catch {
      // 继续尝试下一候选
    }
  }
  return undefined;
}

/** 按严格优先级惰性探测首个可用的 Godot 二进制路径；未找到时返回 undefined（默认运行环境带 60s TTL 缓存与并发去重） */
export async function findGodotBinary(
  configuredPath?: string,
  options: FindGodotBinaryOptions = {},
): Promise<string | undefined> {
  const canUseCache =
    options.platform === undefined &&
    options.env === undefined &&
    options.home === undefined &&
    options.steamRoot === undefined;

  if (canUseCache) {
    const cacheKey = JSON.stringify([
      configuredPath ?? "",
      options.bundledDirs ?? [],
      options.managedDirs ?? [],
      process.env.GODOT_PATH ?? "",
    ]);
    const hit = godotBinaryCache.get(cacheKey);
    if (hit && Date.now() - hit.checkedAt < GODOT_BINARY_CACHE_TTL_MS) {
      return hit.value;
    }
    const existingFlight = godotBinaryInFlight.get(cacheKey);
    if (existingFlight) {
      return existingFlight;
    }
    const flight = findGodotBinaryUncached(configuredPath, options).then((val) => {
      godotBinaryCache.set(cacheKey, { checkedAt: Date.now(), value: val });
      godotBinaryInFlight.delete(cacheKey);
      return val;
    });
    godotBinaryInFlight.set(cacheKey, flight);
    return flight;
  }

  return findGodotBinaryUncached(configuredPath, options);
}

async function findGodotBinaryUncached(
  configuredPath?: string,
  options: FindGodotBinaryOptions = {},
): Promise<string | undefined> {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const home = options.home ?? os.homedir();
  const bundledDirs = options.bundledDirs ?? [];
  const managedDirs = options.managedDirs ?? [];
  const mode = platform === "win32" ? constants.F_OK : constants.X_OK;
  const seen = new Set<string>();

  // 阶段 1：显式配置路径与 GODOT_PATH 环境变量
  const explicit = normalizeConfiguredExecutable(configuredPath, platform);
  const envGodotPath = normalizeConfiguredExecutable(
    readEnvCaseInsensitive(env, "GODOT_PATH"),
    platform,
  );
  const directHit = await firstAccessible(
    [...(explicit ? [explicit] : []), ...(envGodotPath ? [envGodotPath] : [])],
    mode,
    seen,
  );
  if (directHit) return directHit;

  // 阶段 2：内置打包目录
  if (bundledDirs.length > 0) {
    const bundledMatches = (
      await Promise.all(bundledDirs.map((dir) => binariesInFolder(dir, platform)))
    ).flat();
    const bundledHit = await firstAccessible(bundledMatches, mode, seen);
    if (bundledHit) return bundledHit;
  }

  // 阶段 3：PATH 目录扫描
  const pathDirs = (readEnvCaseInsensitive(env, "PATH") ?? "")
    .split(platform === "win32" ? ";" : path.delimiter)
    .map((item) => item.trim())
    .filter(Boolean);
  if (pathDirs.length > 0) {
    const pathMatches = (
      await Promise.all([...new Set(pathDirs)].map((folder) => binariesInFolder(folder, platform)))
    ).flat();
    const pathHit = await firstAccessible(pathMatches, mode, seen);
    if (pathHit) return pathHit;
  }

  // 阶段 4：包管理器、Steam 库与系统常见安装路径
  let systemHit: string | undefined;
  if (platform === "win32") {
    const extraFolders = [
      ...windowsPackageManagerFolders(env, home),
      ...(await discoverSteamGodotFolders(env, options.steamRoot)),
    ];
    const extraMatches = (
      await Promise.all([...new Set(extraFolders)].map((folder) => binariesInFolder(folder, platform)))
    ).flat();
    systemHit = await firstAccessible(extraMatches, mode, seen);
  } else {
    const knownPosix =
      platform === "darwin"
        ? [
            "/Applications/Godot.app/Contents/MacOS/Godot",
            path.join(home, "Applications", "Godot.app", "Contents", "MacOS", "Godot"),
          ]
        : [
            "/usr/bin/godot4",
            "/usr/bin/godot",
            "/usr/local/bin/godot4",
            "/usr/local/bin/godot",
            "/snap/bin/godot4",
            "/snap/bin/godot",
            "/var/lib/flatpak/exports/bin/org.godotengine.Godot",
          ];
    systemHit = await firstAccessible(knownPosix, mode, seen);
  }
  if (systemHit) return systemHit;

  // 阶段 5：Meowa 按需下载的托管模块目录（<dataDir>/modules/godot-engine/<ver>/）
  if (managedDirs.length > 0) {
    const managedMatches = (
      await Promise.all(managedDirs.map((dir) => binariesInFolder(dir, platform)))
    ).flat();
    return firstAccessible(managedMatches, mode, seen);
  }
  return undefined;
}
