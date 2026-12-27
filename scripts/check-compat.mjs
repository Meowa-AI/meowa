#!/usr/bin/env node
// 临时兼容标记过期检查门禁
// 约定所有临时兼容代码必须在注释中标注到期版本与日期，例如：
//   // compat: since 0.1.0, remove from 0.3 and 2027-02-01. 说明原因
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const scanDirs = [path.join(repoRoot, "src"), path.join(repoRoot, "packages")];
const ignoredDirs = new Set(["node_modules", "dist", ".git", ".godot"]);
const sourceExts = new Set([".ts", ".tsx", ".cts", ".mts", ".js", ".mjs", ".cjs"]);

// 仅匹配单行/块注释中的 `compat:` 标记，避免把业务代码中的 `{ compat: true }` 误判为兼容标记
const COMMENT_COMPAT_RE = /(?:\/\/|\/\*+|\*)\s*compat:\s*(.+)$/u;
const DATE_RE = /remove from\s+[^\s,]+\s+and\s+(\d{4}-\d{2}-\d{2})/iu;

async function collectFiles(dir, out) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (ignoredDirs.has(entry.name) || entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectFiles(full, out);
    } else if (entry.isFile() && sourceExts.has(path.extname(entry.name))) {
      out.push(full);
    }
  }
}

async function main() {
  const files = [];
  for (const dir of scanDirs) {
    await collectFiles(dir, files);
  }

  const today = new Date().toISOString().slice(0, 10);
  const warnings = [];
  const errors = [];

  for (const file of files) {
    const text = await readFile(file, "utf8");
    if (!text.includes("compat:")) continue;
    const lines = text.split(/\r?\n/u);
    for (let i = 0; i < lines.length; i += 1) {
      const match = COMMENT_COMPAT_RE.exec(lines[i]);
      if (!match) continue;
      const rel = path.relative(repoRoot, file).replace(/\\/gu, "/");
      const dateMatch = DATE_RE.exec(match[1].replace(/\*\/\s*$/u, ""));
      if (!dateMatch) {
        warnings.push(`${rel}:${String(i + 1)} 缺少标准过期格式（示例：// compat: since 0.1.0, remove from 0.3 and 2027-02-01.）`);
        continue;
      }
      if (dateMatch[1] <= today) {
        errors.push(`${rel}:${String(i + 1)} 兼容标记已到期 (${dateMatch[1]})，请评估清理：${match[1].trim()}`);
      }
    }
  }

  for (const w of warnings) {
    console.warn(`[check-compat] WARN: ${w}`);
  }
  if (errors.length > 0) {
    for (const e of errors) {
      console.error(`[check-compat] ERROR: ${e}`);
    }
    process.exit(1);
  }
  console.log(`[check-compat] 通过（已扫描 ${String(files.length)} 个源文件，无过期 compat: 标记）。`);
}

main().catch((err) => {
  console.error("[check-compat] 失败:", err);
  process.exit(1);
});
