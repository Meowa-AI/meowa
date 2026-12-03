// 工作区内 Godot 工程（project.godot）递归扫描与元数据解析器
import { existsSync, type Dirent } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { GodotProjectCandidate } from "../../shared/godot.js";

/** 递归扫描工作区时跳过的依赖、缓存与构建产物目录 */
const IGNORED_PROJECT_SCAN_DIRS = new Set([
  ".git",
  ".godot",
  ".meowa",
  ".next",
  ".turbo",
  ".venv",
  "__pycache__",
  "addons",
  "build",
  "dist",
  "node_modules",
  "out",
  "target",
]);

function parseGodotIniStringValue(rawText: string, key: string): string | null {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const pattern = new RegExp(`^\\s*${escapedKey}\\s*=\\s*(.+)$`, "mu");
  const match = pattern.exec(rawText);
  if (!match?.[1]) {
    return null;
  }
  const rawValue = match[1].trim();
  if (rawValue.startsWith('"') && rawValue.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(rawValue);
      return typeof parsed === "string" ? parsed : rawValue.slice(1, -1);
    } catch {
      return rawValue.slice(1, -1);
    }
  }
  return rawValue || null;
}

/** 解析 project.godot 的工程名称与主场景路径，缺失时回退至文件夹名 */
export function parseGodotProjectMeta(
  rawText: string,
  fallbackName: string,
): { readonly name: string; readonly mainScene: string | null } {
  const parsedName = parseGodotIniStringValue(rawText, "config/name");
  const parsedMainScene = parseGodotIniStringValue(rawText, "run/main_scene");
  return {
    name: parsedName && parsedName.trim().length > 0 ? parsedName.trim() : fallbackName,
    mainScene: parsedMainScene && parsedMainScene.trim().length > 0 ? parsedMainScene.trim() : null,
  };
}

/** 快速判断目标目录下是否直接存在 project.godot 文件 */
export function hasGodotProjectFile(dir: string): boolean {
  if (!dir) return false;
  return existsSync(path.join(dir, "project.godot"));
}

/** 递归扫描工作区目录（默认最大深度 4），发现全部 Godot 子工程并按层级浅深排序 */
export async function discoverGodotProjects(
  workspaceRoot: string,
  maxDepth = 4,
): Promise<readonly GodotProjectCandidate[]> {
  if (!workspaceRoot) {
    return [];
  }
  const resolvedRoot = path.resolve(workspaceRoot);
  if (!existsSync(resolvedRoot)) {
    return [];
  }

  const candidates: GodotProjectCandidate[] = [];

  const scanDir = async (currentDir: string, depth: number): Promise<void> => {
    let entries: Dirent[];
    try {
      entries = await readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    const hasProjectFile = entries.some(
      (entry) => entry.isFile() && entry.name === "project.godot",
    );
    if (hasProjectFile) {
      const projectFilePath = path.join(currentDir, "project.godot");
      const fallbackName = path.basename(currentDir) || "Godot Project";
      const rawText = await readFile(projectFilePath, "utf8").catch(() => "");
      const meta = parseGodotProjectMeta(rawText, fallbackName);
      const rel = path.relative(resolvedRoot, currentDir).replace(/\\/gu, "/");
      candidates.push({
        projectRoot: currentDir,
        relativePath: rel || ".",
        name: meta.name,
        mainScene: meta.mainScene,
      });
    }

    if (depth >= maxDepth) {
      return;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (IGNORED_PROJECT_SCAN_DIRS.has(entry.name)) continue;
      await scanDir(path.join(currentDir, entry.name), depth + 1);
    }
  };

  await scanDir(resolvedRoot, 0);

  candidates.sort((a, b) => {
    if (a.relativePath === ".") return -1;
    if (b.relativePath === ".") return 1;
    const depthDiff = a.relativePath.split("/").length - b.relativePath.split("/").length;
    if (depthDiff !== 0) return depthDiff;
    return a.relativePath.localeCompare(b.relativePath);
  });

  return candidates;
}
