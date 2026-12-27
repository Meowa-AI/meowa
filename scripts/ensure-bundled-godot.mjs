#!/usr/bin/env node
// 官方标准版 Godot 4.6 发行包本地调试/镜像校验工具
// 注意：Meowa 发行安装包保持精简，绝不内置 Godot；运行时由 ModuleManager 按需下载至 <dataDir>/modules/。
// 仅在开发者显式执行时用于本地预拉取或核验 SHA-512 摘要。
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const godotTargetDir = path.join(repoRoot, "resources", "godot");

/**
 * Godot 4.6-stable 官方发行包清单与官方 SHA-512 校验摘要。
 * 如需升级引擎小版本，仅需同步更新此处 URL 与对应官方 SHA512SUMS 值。
 */
export const GODOT_RELEASE_MANIFEST = {
  version: "4.6-stable",
  targets: {
    "win32-x64": {
      archiveName: "Godot_v4.6-stable_win64.exe.zip",
      binaryName: "godot.exe",
      extractedEntry: "Godot_v4.6-stable_win64.exe",
      url: "https://github.com/godotengine/godot-builds/releases/download/4.6-stable/Godot_v4.6-stable_win64.exe.zip",
      // 支持通过环境变量 MEOWA_GODOT_SHA512 注入离线镜像校验值或校对官方发布摘要
      sha512EnvKey: "MEOWA_GODOT_WIN64_SHA512",
    },
    "darwin-universal": {
      archiveName: "Godot_v4.6-stable_macos.universal.zip",
      binaryName: "Godot.app/Contents/MacOS/Godot",
      extractedEntry: "Godot.app",
      url: "https://github.com/godotengine/godot-builds/releases/download/4.6-stable/Godot_v4.6-stable_macos.universal.zip",
      sha512EnvKey: "MEOWA_GODOT_MACOS_SHA512",
    },
    "linux-x64": {
      archiveName: "Godot_v4.6-stable_linux.x86_64.zip",
      binaryName: "godot4",
      extractedEntry: "Godot_v4.6-stable_linux.x86_64",
      url: "https://github.com/godotengine/godot-builds/releases/download/4.6-stable/Godot_v4.6-stable_linux.x86_64.zip",
      sha512EnvKey: "MEOWA_GODOT_LINUX_SHA512",
    },
  },
};

function resolveCurrentTargetKey() {
  if (process.platform === "win32") return "win32-x64";
  if (process.platform === "darwin") return "darwin-universal";
  return "linux-x64";
}

async function fetchOfficialSha512Map(version) {
  const sumsUrl =
    process.env.MEOWA_GODOT_SHA512SUMS_URL ??
    `https://github.com/godotengine/godot-builds/releases/download/${version}/SHA512-SUMS.txt`;
  const response = await fetch(sumsUrl);
  if (!response.ok) {
    throw new Error(`无法获取官方 SHA512-SUMS.txt (${response.status})`);
  }
  const text = await response.text();
  const map = new Map();
  for (const line of text.split(/\r?\n/u)) {
    const match = /^([a-fA-F0-9]{128})\s+\*?(.+)$/u.exec(line.trim());
    if (match) {
      map.set(match[2].trim(), match[1].toLowerCase());
    }
  }
  return map;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const checkOnly = args.has("--check");
  const targetKey = resolveCurrentTargetKey();
  const spec = GODOT_RELEASE_MANIFEST.targets[targetKey];
  const targetBinaryPath = path.join(godotTargetDir, spec.binaryName);

  if (existsSync(targetBinaryPath)) {
    console.log(`[ensure-godot] 已就绪: ${targetBinaryPath}`);
    return;
  }

  if (checkOnly) {
    console.log(`[ensure-godot] Meowa 默认不内置 Godot (${targetBinaryPath})，运行时将优先复用系统安装，或通过模块管理器按需下载。`);
    return;
  }

  await mkdir(godotTargetDir, { recursive: true });
  const expectedSha512FromEnv = process.env[spec.sha512EnvKey]?.trim().toLowerCase();
  const officialSums = expectedSha512FromEnv
    ? new Map([[spec.archiveName, expectedSha512FromEnv]])
    : await fetchOfficialSha512Map(GODOT_RELEASE_MANIFEST.version);

  const expectedSha512 = officialSums.get(spec.archiveName);
  if (!expectedSha512 || expectedSha512.length !== 128) {
    throw new Error(`安全中止：缺少 ${spec.archiveName} 的 128 位 SHA-512 校验摘要`);
  }

  const downloadUrl = process.env.MEOWA_GODOT_ARCHIVE_URL ?? spec.url;
  console.log(`[ensure-godot] 正在下载 ${downloadUrl} ...`);
  const res = await fetch(downloadUrl);
  if (!res.ok) {
    throw new Error(`下载 Godot 发行包失败: HTTP ${res.status}`);
  }
  const archiveBytes = Buffer.from(await res.arrayBuffer());
  const actualSha512 = createHash("sha512").update(archiveBytes).digest("hex").toLowerCase();
  if (actualSha512 !== expectedSha512) {
    throw new Error(
      `SHA-512 完整性校验失败！期望=${expectedSha512.slice(0, 16)}... 实际=${actualSha512.slice(0, 16)}...`,
    );
  }

  const zipPath = path.join(godotTargetDir, spec.archiveName);
  await writeFile(zipPath, archiveBytes);

  // 使用系统原生解压器，在 macOS 上使用 ditto 完整保留 .app 签名与软链结构
  const { execFileSync } = await import("node:child_process");
  if (process.platform === "darwin") {
    execFileSync("ditto", ["-x", "-k", zipPath, godotTargetDir], { stdio: "inherit" });
  } else if (process.platform === "win32") {
    execFileSync("tar", ["-xf", zipPath, "-C", godotTargetDir], { stdio: "inherit" });
    const extracted = path.join(godotTargetDir, spec.extractedEntry);
    if (existsSync(extracted) && extracted !== targetBinaryPath) {
      const bytes = await readFile(extracted);
      await writeFile(targetBinaryPath, bytes);
      await rm(extracted, { force: true });
    }
  } else {
    execFileSync("unzip", ["-o", zipPath, "-d", godotTargetDir], { stdio: "inherit" });
    const extracted = path.join(godotTargetDir, spec.extractedEntry);
    if (existsSync(extracted) && extracted !== targetBinaryPath) {
      const bytes = await readFile(extracted);
      await writeFile(targetBinaryPath, bytes);
      await chmod(targetBinaryPath, 0o755);
      await rm(extracted, { force: true });
    }
  }

  await rm(zipPath, { force: true });
  console.log(`[ensure-godot] SHA-512 校验通过并已部署至 ${targetBinaryPath}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error("[ensure-godot] 失败:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
