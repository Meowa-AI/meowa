#!/usr/bin/env node
// 一键清理本仓库残留的 Meowa 开发/本地运行进程（Electron 全家桶、守护进程、Vite/esbuild、Win32 嵌入宿主等）
// 用法：
//   bun run kill:dev            列出并强制结束匹配进程
//   bun run kill:dev --dry-run  只列出，不结束
// 安全边界：
// - 只匹配「可执行文件位于本仓库目录内」的进程，或命令行属于本仓库已知开发入口的 node/bun 进程；
// - 不按「命令行包含仓库路径」宽泛匹配，避免误杀编辑器里的 tsserver、Claude Code 等无关进程；
// - 排除本脚本自身及其全部祖先进程（bun run → node 本脚本），防止自杀。
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dryRun = process.argv.includes("--dry-run");
const isWindows = process.platform === "win32";

/** 统一路径比较格式：小写 + 正斜杠（Windows 路径大小写不敏感） */
function normalize(p) {
  const s = String(p ?? "").replace(/\\/gu, "/");
  return isWindows ? s.toLowerCase() : s;
}

const repoKey = normalize(repoRoot).replace(/\/+$/u, "") + "/";

// 本仓库 package.json 中开发/启动命令对应的 node/bun 入口特征（还须命令行含本仓库绝对路径，防误杀其它仓库的同名工具）
const DEV_ENTRY_MARKERS = [
  "node_modules/vite/bin/vite.js",
  "node_modules/concurrently/dist/bin/index.js",
  "node_modules/electron/cli.js",
  "src/daemon/server.ts",
  "dist/daemon/server.js",
];

/** 读取系统进程快照：{ pid, ppid, name, exe, cmd } */
function listProcesses() {
  if (isWindows) {
    const ps = [
      "-NoProfile",
      "-Command",
      "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine | ConvertTo-Json -Compress",
    ];
    const raw = execFileSync("powershell.exe", ps, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    const parsed = JSON.parse(raw || "[]");
    return (Array.isArray(parsed) ? parsed : [parsed]).map((p) => ({
      pid: Number(p.ProcessId),
      ppid: Number(p.ParentProcessId),
      name: String(p.Name ?? ""),
      exe: String(p.ExecutablePath ?? ""),
      cmd: String(p.CommandLine ?? ""),
    }));
  }
  // POSIX：ps 输出 pid ppid comm args；可执行路径以 args 首段近似
  const raw = execFileSync("ps", ["-axo", "pid=,ppid=,comm=,args="], { encoding: "utf8" });
  return raw
    .split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/u))
    .filter(Boolean)
    .map((m) => ({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      name: path.basename(m[3]),
      exe: m[4].split(" ")[0] ?? "",
      cmd: m[4],
    }));
}

/** 是否为 node/bun 脚本宿主，且命令行命中本仓库已知开发入口（不论绝对/相对路径） */
function hasDevEntry(proc) {
  const name = proc.name.toLowerCase();
  if (!/^(node|bun)(\.exe)?$/u.test(name)) return false;
  const cmd = normalize(proc.cmd);
  return DEV_ENTRY_MARKERS.some((marker) => cmd.includes(marker));
}

/** 判断进程是否属于本仓库的 Meowa 开发/运行实例（直接判定，不含后代推断） */
function isMeowaProcess(proc) {
  const exe = normalize(proc.exe);
  if (exe && exe.startsWith(repoKey)) return true;
  const cmd = normalize(proc.cmd);
  const name = proc.name.toLowerCase();
  const isScriptHost = /^(node|bun)(\.exe)?$/u.test(name);
  if (!isScriptHost) return false;
  // 命令行需引用本仓库，且命中已知开发入口
  const refsRepo = cmd.includes(repoKey) || cmd.includes(repoKey.slice(0, -1));
  return refsRepo && DEV_ENTRY_MARKERS.some((marker) => cmd.includes(marker));
}

function main() {
  const all = listProcesses();
  const byPid = new Map(all.map((p) => [p.pid, p]));

  // 收集本脚本自身及祖先链 PID，绝不结束
  const protectedPids = new Set();
  let cursor = process.pid;
  while (cursor && !protectedPids.has(cursor)) {
    protectedPids.add(cursor);
    cursor = byPid.get(cursor)?.ppid ?? 0;
  }

  const direct = new Set(all.filter((p) => isMeowaProcess(p)).map((p) => p.pid));
  // 相对路径启动的 concurrently / vite 等 bun 进程命令行不含仓库路径：
  // 若其后代中存在本仓库可执行文件（electron、esbuild 等），即可确认属于本仓库，一并结束
  const childrenOf = new Map();
  for (const p of all) {
    if (!childrenOf.has(p.ppid)) childrenOf.set(p.ppid, []);
    childrenOf.get(p.ppid).push(p);
  }
  const hasRepoDescendant = (pid, seen = new Set()) => {
    for (const child of childrenOf.get(pid) ?? []) {
      if (seen.has(child.pid)) continue;
      seen.add(child.pid);
      if (direct.has(child.pid) || hasRepoDescendant(child.pid, seen)) return true;
    }
    return false;
  };
  const targets = all.filter(
    (p) =>
      !protectedPids.has(p.pid) &&
      (direct.has(p.pid) || (hasDevEntry(p) && hasRepoDescendant(p.pid))),
  );
  if (targets.length === 0) {
    console.log("[kill:dev] 没有发现残留的 Meowa 进程。");
    return;
  }

  console.log(`[kill:dev] 发现 ${targets.length} 个 Meowa 相关进程：`);
  for (const p of targets) {
    console.log(`  ${String(p.pid).padStart(6)}  ${p.name.padEnd(22)} ${p.cmd.slice(0, 110)}`);
  }
  if (dryRun) {
    console.log("[kill:dev] --dry-run：仅列出，未结束任何进程。");
    return;
  }

  let killed = 0;
  for (const p of targets) {
    try {
      if (isWindows) {
        // /T 连同其子进程树（如守护进程拉起的 Godot 预览）一起结束；进程可能已随父进程退出，忽略错误
        execFileSync("taskkill", ["/F", "/T", "/PID", String(p.pid)], { stdio: "ignore" });
      } else {
        process.kill(p.pid, "SIGKILL");
      }
      killed += 1;
    } catch {
      // 已随父进程树一并退出或无权限，跳过
    }
  }
  console.log(`[kill:dev] 已结束 ${killed} 个进程（其余已随父进程树退出）。`);
}

main();
