// 跨平台视频运行时探测与白名单隔离环境构造器（Windows / macOS / Linux + ModuleManager 按需目录）
// 严禁向子进程透传 Daemon 主令牌、删除票据密钥或云端长期凭据。

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

export interface ResolvedVideoRuntimePaths {
  readonly ffmpegPath: string | null;
  readonly ffprobePath: string | null;
  readonly browserExecutable: string | null;
  readonly binariesDirectory: string | null;
  readonly compositionsBundleDir: string | null;
}

function findExecutableInPath(binName: string): string | null {
  try {
    const cmd = process.platform === "win32" ? "where.exe" : "which";
    const out = execFileSync(cmd, [binName], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 3_000,
    });
    const first = out
      .split(/\r?\n/u)
      .map((l) => l.trim())
      .find((l) => l.length > 0 && existsSync(l));
    return first ?? null;
  } catch {
    return null;
  }
}

function walkFindFile(rootDir: string, targetNames: ReadonlySet<string>, maxDepth = 5): string | null {
  if (!existsSync(rootDir) || maxDepth < 0) return null;
  let entries;
  try {
    entries = readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    const full = path.join(rootDir, entry.name);
    if (entry.isFile() && targetNames.has(entry.name.toLowerCase())) {
      return full;
    }
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const hit = walkFindFile(path.join(rootDir, entry.name), targetNames, maxDepth - 1);
      if (hit) return hit;
    }
  }
  return null;
}

/** 探测 FFmpeg 可执行文件（托管模块目录优先，其次环境变量与系统 PATH） */
export function findFfmpegBinary(managedDirs: readonly string[] = []): string | null {
  const exeName = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  for (const dir of managedDirs) {
    const direct = path.join(dir, "bin", exeName);
    if (existsSync(direct)) return direct;
    const hit = walkFindFile(dir, new Set([exeName]), 3);
    if (hit) return hit;
  }
  const envCustom = process.env.MEOWA_FFMPEG_PATH?.trim() || process.env.FFMPEG?.trim();
  if (envCustom && existsSync(envCustom)) return envCustom;
  return findExecutableInPath(process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
}

/** 探测 FFprobe 可执行文件 */
export function findFfprobeBinary(ffmpegPath: string | null): string | null {
  const exeName = process.platform === "win32" ? "ffprobe.exe" : "ffprobe";
  if (ffmpegPath) {
    const sibling = path.join(path.dirname(ffmpegPath), exeName);
    if (existsSync(sibling)) return sibling;
  }
  return findExecutableInPath(exeName);
}

/** 跨平台探测可用 Chromium / Chrome / Edge / chrome-headless-shell 可执行路径 */
export function findVideoBrowserExecutable(managedDirs: readonly string[] = []): string | null {
  const headlessNames = new Set(
    process.platform === "win32"
      ? ["chrome-headless-shell.exe", "chrome.exe"]
      : ["chrome-headless-shell", "chrome", "chromium"],
  );
  for (const dir of managedDirs) {
    const hit = walkFindFile(dir, headlessNames, 5);
    if (hit) return hit;
  }

  const envCustom =
    process.env.MEOWA_VIDEO_BROWSER_EXECUTABLE?.trim() ||
    process.env.REMOTION_BROWSER_EXECUTABLE?.trim();
  if (envCustom && existsSync(envCustom)) return envCustom;

  const candidates: string[] = [];
  if (process.platform === "win32") {
    const pf = process.env["ProgramFiles"] ?? "C:\\Program Files";
    const pf86 = process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
    const localAppData = process.env.LOCALAPPDATA ?? "";
    candidates.push(
      path.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(pf86, "Google", "Chrome", "Application", "chrome.exe"),
      ...(localAppData ? [path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe")] : []),
      path.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
    );
  } else if (process.platform === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    );
  } else {
    candidates.push(
      "/usr/bin/google-chrome",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
    );
  }

  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return findExecutableInPath(process.platform === "win32" ? "chrome.exe" : "google-chrome");
}

/** 探测 Remotion 合成器二进制目录（优先托管模块目录，开发态回退 node_modules/@remotion/compositor-*） */
export function findRemotionBinariesDirectory(
  repositoryRoot: string,
  managedDirs: readonly string[] = [],
): string | null {
  const marker = process.platform === "win32" ? "remotion.exe" : "remotion";
  for (const dir of managedDirs) {
    const hit = walkFindFile(dir, new Set([marker]), 4);
    if (hit) return path.dirname(hit);
  }

  const platformPkg =
    process.platform === "win32"
      ? `compositor-win32-${process.arch}-msvc`
      : process.platform === "darwin"
        ? `compositor-darwin-${process.arch}`
        : `compositor-linux-${process.arch}-gnu`;
  const devCandidates = [
    path.join(repositoryRoot, "packages", "video-compositions", "node_modules", "@remotion", platformPkg),
    path.join(repositoryRoot, "node_modules", "@remotion", platformPkg),
  ];
  for (const devCandidate of devCandidates) {
    if (existsSync(path.join(devCandidate, marker))) {
      return devCandidate;
    }
  }
  return null;
}

/** 解析预编译的内置 Remotion 合成静态包目录（兼容开发态与 Electron 打包态 resources/） */
export function findPrebuiltCompositionsBundleDir(repositoryRoot: string): string | null {
  const candidates: string[] = [];
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resourcesPath) {
    candidates.push(path.join(resourcesPath, "video-compositions"));
  }
  candidates.push(path.join(repositoryRoot, "resources", "video-compositions"));
  for (const dir of candidates) {
    if (existsSync(path.join(dir, "index.html"))) {
      return dir;
    }
  }
  return null;
}

/** 聚合探测当前机器全部视频运行时路径 */
export function resolveVideoRuntimePaths(options: {
  readonly repositoryRoot: string;
  readonly ffmpegManagedDirs?: readonly string[];
  readonly renderManagedDirs?: readonly string[];
}): ResolvedVideoRuntimePaths {
  const ffmpegPath = findFfmpegBinary(options.ffmpegManagedDirs);
  const ffprobePath = findFfprobeBinary(ffmpegPath);
  const browserExecutable = findVideoBrowserExecutable(options.renderManagedDirs);
  const binariesDirectory = findRemotionBinariesDirectory(
    options.repositoryRoot,
    options.renderManagedDirs,
  );
  const compositionsBundleDir = findPrebuiltCompositionsBundleDir(options.repositoryRoot);
  return {
    ffmpegPath,
    ffprobePath,
    browserExecutable,
    binariesDirectory,
    compositionsBundleDir,
  };
}

/**
 * 为视频渲染/质检子进程构造最小白名单环境变量：
 * 严禁继承 MEOWA_DAEMON_TOKEN、云端密钥、IPC 内部开关或用户敏感凭据。
 */
export function buildIsolatedVideoWorkerEnv(
  extra: Readonly<Record<string, string | undefined>> = {},
): NodeJS.ProcessEnv {
  const allowKeys = [
    "PATH",
    "Path",
    "PATHEXT",
    "SYSTEMROOT",
    "SystemRoot",
    "WINDIR",
    "COMSPEC",
    "TEMP",
    "TMP",
    "TMPDIR",
    "HOME",
    "USERPROFILE",
    "LOCALAPPDATA",
    "APPDATA",
    "LANG",
    "LC_ALL",
    "TZ",
  ];
  const env: NodeJS.ProcessEnv = {};
  for (const key of allowKeys) {
    const val = process.env[key];
    if (val !== undefined) {
      env[key] = val;
    }
  }
  for (const [k, v] of Object.entries(extra)) {
    if (v !== undefined) env[k] = v;
  }
  return env;
}
