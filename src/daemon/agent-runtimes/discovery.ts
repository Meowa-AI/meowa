// 四大本地 BYOS 编程 Agent 二进制路径自动发现与版本号比对器（M1b）
// 兼容 Windows 多版本安装目录（如 OpenAI/Codex/bin/<hash>/codex.exe 自动选最新版）、安全解析 npm .cmd 垫片与手动路径覆盖

import { execFile } from "node:child_process";
import { access, constants, readdir, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  AgentRuntimeId,
  AgentRuntimeStatus,
  BinaryDiscoverySource,
} from "../../shared/agent-runtimes.js";

const execFileAsync = promisify(execFile);

export interface RuntimeCatalogMetadata {
  readonly id: AgentRuntimeId;
  readonly name: string;
  readonly protocol: AgentRuntimeStatus["protocol"];
  readonly binaries: readonly string[];
  readonly versionArgs: readonly string[];
  readonly installHintUrl: string;
  readonly loginHintCommand: string;
  readonly defaultModels: ReadonlyArray<{ readonly id: string; readonly name: string }>;
}

export const RUNTIME_METADATA: Readonly<Record<AgentRuntimeId, RuntimeCatalogMetadata>> = {
  "claude-code-cli": {
    id: "claude-code-cli",
    name: "Claude Code",
    protocol: "claude-stream-json",
    binaries: ["claude"],
    versionArgs: ["--version"],
    installHintUrl: "https://docs.anthropic.com/en/docs/claude-code/setup",
    loginHintCommand: "claude auth login",
    defaultModels: [
      { id: "sonnet", name: "Claude Sonnet (CLI)" },
      { id: "opus", name: "Claude Opus (CLI)" },
    ],
  },
  "codex-cli": {
    id: "codex-cli",
    name: "OpenAI Codex",
    protocol: "codex-jsonl",
    binaries: ["codex"],
    versionArgs: ["--version"],
    installHintUrl: "https://github.com/openai/codex",
    loginHintCommand: "codex login",
    defaultModels: [
      { id: "default", name: "Codex Default (config.toml)" },
      { id: "gpt-6.2-sol", name: "GPT-6.2 Sol (Codex)" },
      { id: "o3", name: "o3 (Codex)" },
    ],
  },
  "antigravity-cli": {
    id: "antigravity-cli",
    name: "Antigravity CLI (ACP)",
    protocol: "acp-v1",
    binaries: ["agy"],
    versionArgs: ["--version"],
    installHintUrl: "https://antigravity.google/docs/getting-started",
    loginHintCommand: "agy",
    defaultModels: [{ id: "default", name: "Antigravity Default (ACP)" }],
  },
  "opencode-cli": {
    id: "opencode-cli",
    name: "OpenCode",
    protocol: "opencode-json",
    binaries: ["opencode"],
    versionArgs: ["--version"],
    installHintUrl: "https://opencode.ai",
    loginHintCommand: "opencode auth login",
    defaultModels: [{ id: "default", name: "OpenCode Default" }],
  },
};

export interface DiscoveredExecutable {
  /** 启动该 CLI 时传入 spawn 的主程序（原生二进制或 node.exe） */
  readonly command: string;
  /** 若解析自安全的 npm JS 垫片，前置注入该 JS 入口脚本参数 */
  readonly prefixArgs: readonly string[];
  /** 向用户设置页展示的可读路径 */
  readonly displayPath: string;
  readonly source: BinaryDiscoverySource;
  readonly version: string | null;
}

interface CandidateEntry {
  readonly filePath: string;
  readonly source: BinaryDiscoverySource;
}

/**
 * 探测指定本地 CLI Agent 的最优可执行文件：
 * 若设置了 manualPathOverride 则严格验证该路径（绝不静默回退到其他路径掩盖错误）；
 * 否则汇总 PATH、用户本地目录与应用内置目录，探测版本号后自动选择语义版本最新的一份。
 */
export async function discoverRuntimeExecutable(
  id: AgentRuntimeId,
  manualPathOverride?: string,
): Promise<{
  readonly executable: DiscoveredExecutable | null;
  readonly diagnosticMessage?: string;
}> {
  const meta = RUNTIME_METADATA[id];

  if (manualPathOverride?.trim()) {
    const manual = path.resolve(manualPathOverride.trim());
    const resolved = await inspectCandidate(id, { filePath: manual, source: "manual" }, meta);
    if (!resolved) {
      return {
        executable: null,
        diagnosticMessage: `手动指定的可执行路径不可用或不受支持: ${manual}`,
      };
    }
    return { executable: resolved };
  }

  const candidates = await collectCandidates(id, meta.binaries);
  const validResults: DiscoveredExecutable[] = [];

  for (const candidate of candidates) {
    const inspected = await inspectCandidate(id, candidate, meta);
    if (inspected) {
      validResults.push(inspected);
    }
  }

  if (validResults.length === 0) {
    return { executable: null };
  }

  // 按语义版本号降序排列，确保如 Codex 0.171.0 优先于旧版 0.130.0
  validResults.sort((a, b) => compareSemverStrings(b.version, a.version));
  return { executable: validResults[0]! };
}

async function inspectCandidate(
  id: AgentRuntimeId,
  candidate: CandidateEntry,
  meta: RuntimeCatalogMetadata,
): Promise<DiscoveredExecutable | null> {
  const fileStat = await stat(candidate.filePath).catch(() => null);
  if (!fileStat || !fileStat.isFile()) return null;

  let command = candidate.filePath;
  let prefixArgs: string[] = [];

  // Windows 下安全解析 npm 生成的 .cmd 垫片：提取其指向的 .js 脚本并由当前 Node 进程执行，绝不调用 cmd.exe 执行任意批处理
  if (process.platform === "win32" && /\.(?:cmd|bat|ps1)$/iu.test(candidate.filePath)) {
    if (!/\.cmd$/iu.test(candidate.filePath)) {
      return null;
    }
    const jsTarget = await resolveSafeNpmCmdShim(candidate.filePath);
    if (!jsTarget) {
      return null;
    }
    command = process.execPath;
    prefixArgs = [jsTarget];
  } else if (process.platform !== "win32") {
    const canExec = await access(candidate.filePath, constants.X_OK)
      .then(() => true)
      .catch(() => false);
    if (!canExec) return null;
  }

  const version = await probeCliVersion(command, [...prefixArgs, ...meta.versionArgs]);
  // 若连 --version 均无法正常退出，则视为损坏或架构不兼容二进制
  if (version === null) {
    return null;
  }

  // OpenCode 要求 2.x 及以上版本
  if (id === "opencode-cli" && version && compareSemverStrings(version, "2.0.0") < 0) {
    return null;
  }

  return {
    command,
    prefixArgs,
    displayPath: candidate.filePath,
    source: candidate.source,
    version,
  };
}

async function collectCandidates(
  id: AgentRuntimeId,
  binaryNames: readonly string[],
): Promise<readonly CandidateEntry[]> {
  const seen = new Set<string>();
  const out: CandidateEntry[] = [];
  const pushUnique = (filePath: string, source: BinaryDiscoverySource) => {
    const norm = process.platform === "win32" ? filePath.toLowerCase() : filePath;
    if (seen.has(norm)) return;
    seen.add(norm);
    out.push({ filePath, source });
  };

  const home = os.homedir();
  const isWin = process.platform === "win32";
  const suffixes = isWin ? [".exe", ".cmd"] : [""];

  // 1. 扫描系统 PATH
  const pathDirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    for (const bin of binaryNames) {
      for (const ext of suffixes) {
        pushUnique(path.join(dir, `${bin}${ext}`), "path");
      }
    }
  }

  // 2. 扫描常见用户本地安装目录（~/.local/bin、~/.claude/local、~/.bun/bin、%APPDATA%/npm）
  const userDirs = [
    path.join(home, ".local", "bin"),
    path.join(home, ".claude", "local"),
    path.join(home, ".bun", "bin"),
    path.join(home, ".opencode", "bin"),
    ...(process.env.APPDATA ? [path.join(process.env.APPDATA, "npm")] : []),
  ];
  for (const dir of userDirs) {
    for (const bin of binaryNames) {
      for (const ext of suffixes) {
        pushUnique(path.join(dir, `${bin}${ext}`), "user-local");
      }
    }
  }

  // 3. 针对各 CLI 的官方桌面端内置安装目录专项扫描
  if (id === "codex-cli") {
    if (isWin && process.env.LOCALAPPDATA) {
      const codexBinRoot = path.join(process.env.LOCALAPPDATA, "OpenAI", "Codex", "bin");
      // 扫描根级与版本哈希子目录（如 05cc0fd428644ef6/codex.exe）
      const subEntries = await readdir(codexBinRoot, { withFileTypes: true }).catch(() => []);
      for (const entry of subEntries) {
        if (entry.isDirectory()) {
          pushUnique(path.join(codexBinRoot, entry.name, "codex.exe"), "bundled-app");
        }
      }
      pushUnique(path.join(codexBinRoot, "codex.exe"), "bundled-app");
    } else if (process.platform === "darwin") {
      pushUnique(
        "/Applications/Codex.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
        "bundled-app",
      );
      pushUnique(
        "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
        "bundled-app",
      );
    }
  }

  if (id === "antigravity-cli") {
    if (isWin && process.env.LOCALAPPDATA) {
      pushUnique(
        path.join(process.env.LOCALAPPDATA, "Programs", "Antigravity", "bin", "agy.exe"),
        "bundled-app",
      );
    } else if (process.platform === "darwin") {
      pushUnique("/Applications/Antigravity.app/Contents/Resources/app/bin/agy", "bundled-app");
    }
  }

  return out;
}

/** 从 npm 标准生成的 .cmd 文件中提取 "%~dp0\node_modules\...\cli.js" 目标脚本路径 */
async function resolveSafeNpmCmdShim(cmdFilePath: string): Promise<string | null> {
  try {
    const content = await readFile(cmdFilePath, "utf8");
    const match = content.match(/"%~dp0\\([^"\r\n]+\.(?:c?js|mjs))"/iu);
    if (!match?.[1]) return null;
    const targetJs = path.resolve(path.dirname(cmdFilePath), match[1]);
    const st = await stat(targetJs).catch(() => null);
    return st?.isFile() ? targetJs : null;
  } catch {
    return null;
  }
}

async function probeCliVersion(command: string, args: readonly string[]): Promise<string | null> {
  try {
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
    const { stdout, stderr } = await execFileAsync(command, [...args], {
      env,
      timeout: 8_000,
      windowsHide: true,
    });
    const combined = `${stdout}\n${stderr}`.trim();
    const match = combined.match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/u);
    return match?.[1] ?? (combined.slice(0, 48) || "detected");
  } catch {
    return null;
  }
}

/** 比较两个语义化版本号字符串（支持预发布后缀） */
export function compareSemverStrings(a: string | null, b: string | null): number {
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  const parseNums = (v: string) => {
    const core = v.split("-")[0] ?? "";
    return core.split(".").map((n) => Number.parseInt(n, 10) || 0);
  };
  const pa = parseNums(a);
  const pb = parseNums(b);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return a.localeCompare(b);
}
