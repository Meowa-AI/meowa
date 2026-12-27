// 品牌净化 CI 门禁脚本：扫描源码与脚本目录，禁止残留旧项目的品牌标识或私有云域名
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCAN_DIRS = ["src", "packages", "test", "patches"];
const EXTENSIONS = new Set([".ts", ".tsx", ".cts", ".mts", ".js", ".mjs", ".css", ".html", ".patch"]);

// 禁止在业务源码中出现的旧品牌标识正则（NOTICE 与架构文档除外）
const FORBIDDEN_PATTERN = /ohmygame|whitetower/iu;

async function collectFiles(dirPath) {
  const entries = await readdir(dirPath, { withFileTypes: true }).catch(() => []);
  const files = [];
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".")) {
      continue;
    }
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(fullPath)));
    } else if (EXTENSIONS.has(path.extname(entry.name))) {
      files.push(fullPath);
    }
  }
  return files;
}

const violations = [];
for (const dir of SCAN_DIRS) {
  const files = await collectFiles(path.join(ROOT, dir));
  for (const file of files) {
    const content = await readFile(file, "utf8");
    const lines = content.split(/\r?\n/u);
    lines.forEach((line, idx) => {
      if (FORBIDDEN_PATTERN.test(line)) {
        violations.push(`${path.relative(ROOT, file)}:${idx + 1}: ${line.trim()}`);
      }
    });
  }
}

if (violations.length > 0) {
  console.error("检测到未清理的旧品牌字符串残留：");
  for (const item of violations) {
    console.error(`  - ${item}`);
  }
  process.exit(1);
}

console.log("品牌净化检查通过：业务源码零旧品牌残留。");
