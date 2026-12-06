// Git 钩子安装脚本：在 `bun install` 的 prepare 阶段自动执行，
// 将 core.hooksPath 指向仓库内受版本控制的 .githooks 目录，保证每位协作者（含 AI Agent）都启用提交信息校验。
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOOKS_DIR = ".githooks";

// 非 git 工作副本（如源码压缩包或打包环境）中静默跳过，不影响依赖安装
function isGitWorkTree() {
  try {
    return execFileSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: ROOT, encoding: "utf8" }).trim() === "true";
  } catch {
    return false;
  }
}

if (!isGitWorkTree()) {
  console.log("[hooks] 未检测到 git 工作区，跳过钩子安装");
  process.exit(0);
}

// 类 Unix 系统需要可执行位，Windows 上 chmod 为无害空操作
const hooksAbsDir = path.join(ROOT, HOOKS_DIR);
if (existsSync(hooksAbsDir)) {
  for (const name of readdirSync(hooksAbsDir)) {
    chmodSync(path.join(hooksAbsDir, name), 0o755);
  }
}

execFileSync("git", ["config", "core.hooksPath", HOOKS_DIR], { cwd: ROOT });
console.log(`[hooks] 已启用仓库钩子：core.hooksPath = ${HOOKS_DIR}`);
