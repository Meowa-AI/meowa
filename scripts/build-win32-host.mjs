#!/usr/bin/env node
// 构建期预编译 Windows 原生 HWND 宿主辅助程序 meowa-win32-host.exe（使用系统内置 .NET Framework csc.exe，零 cargo / 零 VS Build Tools 依赖）
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const csSourcePath = path.join(repoRoot, "resources", "win32-host", "MeowaWin32Host.cs");
const exeOutPath = path.join(repoRoot, "resources", "win32-host", "meowa-win32-host.exe");
const swapCsSourcePath = path.join(repoRoot, "resources", "win32-host", "MeowaSafeSwap.cs");
const swapExeOutPath = path.join(repoRoot, "resources", "win32-host", "meowa-safe-swap.exe");

function findWindowsCscCompiler() {
  const windir = process.env.WINDIR ?? "C:\\Windows";
  const candidates = [
    path.join(windir, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
    path.join(windir, "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe"),
  ];
  return candidates.find((p) => existsSync(p)) ?? null;
}

function main() {
  if (process.platform !== "win32") {
    return;
  }
  const csc = findWindowsCscCompiler();
  if (!csc) {
    console.warn("[build-win32-host] 未检测到系统 csc.exe，运行时将自动回退至离屏流或动态桥接。");
    return;
  }
  execFileSync(
    csc,
    [
      "/nologo",
      "/optimize+",
      "/platform:anycpu",
      "/target:exe",
      `/out:${exeOutPath}`,
      csSourcePath,
    ],
    { stdio: "inherit", windowsHide: true },
  );
  console.log(`[build-win32-host] 已编译原生 Win32 宿主: ${exeOutPath}`);
  if (existsSync(swapCsSourcePath)) {
    execFileSync(
      csc,
      [
        "/nologo",
        "/optimize+",
        "/platform:anycpu",
        "/target:exe",
        `/out:${swapExeOutPath}`,
        swapCsSourcePath,
      ],
      { stdio: "inherit", windowsHide: true },
    );
    console.log(`[build-win32-host] 已编译可组合单句柄置换辅助器: ${swapExeOutPath}`);
  }
}

main();
