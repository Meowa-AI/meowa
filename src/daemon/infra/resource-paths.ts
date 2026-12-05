// 统一跨开发态、测试态与 Electron 打包态（extraResources）的内置静态资源路径解析器
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const selfDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * 按优先级解析内置只读资源目录或文件路径：
 * 1. 宿主显式透传的 `MEOWA_RESOURCES_DIR`（解决 ELECTRON_RUN_AS_NODE=1 下无 process.resourcesPath 问题）；
 * 2. Electron 主进程原生的 `process.resourcesPath`（打包态 extraResources 落点）；
 * 3. 仓库根目录下的 `resources/<subpaths>`（开发态与单测态）；
 * 4. 相对编译产物 `dist/daemon/infra` 向上回溯的 `resources/<subpaths>` 兜底。
 */
export function resolveBundledResourcePath(
  repositoryRoot: string | undefined,
  ...subpaths: readonly string[]
): string {
  const electronRes = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const candidateRoots = [
    process.env.MEOWA_RESOURCES_DIR,
    electronRes,
    repositoryRoot ? path.join(repositoryRoot, "resources") : undefined,
    path.resolve(selfDir, "../../../resources"),
  ].filter((item): item is string => Boolean(item && item.trim()));

  for (const root of candidateRoots) {
    const target = path.join(root, ...subpaths);
    if (existsSync(target)) {
      return target;
    }
  }

  const fallbackRoot =
    candidateRoots[2] ?? candidateRoots[0] ?? path.resolve(selfDir, "../../../resources");
  return path.join(fallbackRoot, ...subpaths);
}
