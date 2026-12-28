// 轻量防抖工作区文件监听器：尊重根 .gitignore 与构建产物排除表，实时感知外部 IDE/终端/Godot 的磁盘改动
// 严控资源上限：最多同时监听 4 个活跃工程（LRU 淘汰），所有被忽略路径在 statSync 之前短路丢弃，绝不打爆大型仓库。

import { existsSync, readFileSync, watch, type FSWatcher } from "node:fs";
import path from "node:path";
import ignore from "ignore";
import type { ProjectState } from "../../shared/contracts.js";
import type { RuntimeEventBus } from "../../shared/events.js";
import { isForceKeptInSnapshot, isSnapshotExcludedPath } from "../../shared/project-layout.js";
import { editedSince } from "../infra/watch.js";

const MAX_WATCHED_PROJECTS = 4;
const DEBOUNCE_WINDOW_MS = 450;
const MAX_PATHS_PER_EVENT = 50;

/** 加载项目根目录 .gitignore 与 .git/info/exclude 过滤规则 */
function loadWorkspaceIgnoreMatcher(workspaceRoot: string): ReturnType<typeof ignore> | null {
  const sources = [
    path.join(workspaceRoot, ".gitignore"),
    path.join(workspaceRoot, ".git", "info", "exclude"),
  ];
  let combined = "";
  for (const file of sources) {
    try {
      if (existsSync(file)) {
        combined += `${readFileSync(file, "utf8")}\n`;
      }
    } catch {
      // 忽略不可读文件
    }
  }
  if (!combined.trim()) return null;
  return ignore().add(combined);
}

interface WatchedProjectEntry {
  readonly projectId: string;
  readonly workspaceRoot: string;
  readonly watcher: FSWatcher;
  readonly pendingPaths: Set<string>;
  debounceTimer: ReturnType<typeof setTimeout> | null;
  lastTouchedAt: number;
}

export class WorkspaceFileWatcherManager {
  readonly #entries = new Map<string, WatchedProjectEntry>();

  constructor(private readonly events: RuntimeEventBus) {}

  /** 确保指定活跃工程处于监听状态（若已监听则刷新 LRU 时间戳） */
  ensureWatching(project: ProjectState): void {
    const existing = this.#entries.get(project.id);
    if (existing) {
      existing.lastTouchedAt = Date.now();
      return;
    }

    if (!existsSync(project.workspacePath)) return;

    // 超过上限时按 LRU 淘汰最久未活跃工程的监听器，避免消耗过多系统句柄
    if (this.#entries.size >= MAX_WATCHED_PROJECTS) {
      let oldest: WatchedProjectEntry | null = null;
      for (const entry of this.#entries.values()) {
        if (!oldest || entry.lastTouchedAt < oldest.lastTouchedAt) {
          oldest = entry;
        }
      }
      if (oldest) {
        this.unwatchProject(oldest.projectId);
      }
    }

    const root = path.resolve(project.workspacePath);
    let ignoreMatcher = loadWorkspaceIgnoreMatcher(root);
    const acceptEdit = editedSince(root, { filesOnly: false });

    const entry: WatchedProjectEntry = {
      projectId: project.id,
      workspaceRoot: root,
      watcher: null as unknown as FSWatcher,
      pendingPaths: new Set<string>(),
      debounceTimer: null,
      lastTouchedAt: Date.now(),
    };

    try {
      // Windows 与 macOS 原生支持 recursive；Linux 若内核/环境不支持递归则优雅降级为顶层监听
      let watcher: FSWatcher;
      try {
        watcher = watch(root, { recursive: true }, (eventType, rawName) => {
          this.#handleFsEvent(entry, eventType, rawName, () => ignoreMatcher, (next) => {
            ignoreMatcher = next;
          }, acceptEdit);
        });
      } catch {
        watcher = watch(root, { recursive: false }, (eventType, rawName) => {
          this.#handleFsEvent(entry, eventType, rawName, () => ignoreMatcher, (next) => {
            ignoreMatcher = next;
          }, acceptEdit);
        });
      }

      watcher.on("error", () => {
        // 监听句柄失效（如目录被移除或权限变更）时静默自清理，绝不崩溃守护进程
        this.unwatchProject(project.id);
      });

      (entry as { watcher: FSWatcher }).watcher = watcher;
      this.#entries.set(project.id, entry);
    } catch {
      // 目录不可监听时静默回退为手动/操作后刷新
    }
  }

  /** 停止监听单个项目并释放文件句柄 */
  unwatchProject(projectId: string): void {
    const entry = this.#entries.get(projectId);
    if (!entry) return;
    this.#entries.delete(projectId);
    if (entry.debounceTimer) {
      clearTimeout(entry.debounceTimer);
      entry.debounceTimer = null;
    }
    try {
      entry.watcher.close();
    } catch {
      // 忽略重复关闭
    }
  }

  /** 守护进程关闭时释放全部文件监听器 */
  dispose(): void {
    for (const projectId of [...this.#entries.keys()]) {
      this.unwatchProject(projectId);
    }
  }

  #handleFsEvent(
    entry: WatchedProjectEntry,
    eventType: "rename" | "change",
    rawName: string | Buffer | null,
    getIgnoreMatcher: () => ReturnType<typeof ignore> | null,
    setIgnoreMatcher: (next: ReturnType<typeof ignore> | null) => void,
    acceptEdit: (event: "rename" | "change", name: string) => boolean,
  ): void {
    if (!rawName) return;
    const rel = String(rawName).replace(/\\/gu, "/").replace(/^\/+/u, "");
    if (!rel) return;

    // 根 .gitignore 变更时即时热重载忽略规则
    if (rel === ".gitignore") {
      setIgnoreMatcher(loadWorkspaceIgnoreMatcher(entry.workspaceRoot));
    }

    // 1. 先按高速前缀规则排除 .git / node_modules / dist / .godot / .meowa/local 等（零 statSync 开销）
    if (isSnapshotExcludedPath(rel)) {
      return;
    }

    // 2. 尊重 .gitignore（保留 .meowa/canvas/ 与 .meowa/sources/）
    const matcher = getIgnoreMatcher();
    if (matcher && !isForceKeptInSnapshot(rel) && matcher.ignores(rel)) {
      return;
    }

    // 3. 过滤 Windows NTFS atime 伪变更通知
    if (!acceptEdit(eventType, rel)) {
      return;
    }

    if (entry.pendingPaths.size < MAX_PATHS_PER_EVENT) {
      entry.pendingPaths.add(rel);
    }

    if (entry.debounceTimer) {
      clearTimeout(entry.debounceTimer);
    }
    entry.debounceTimer = setTimeout(() => {
      entry.debounceTimer = null;
      const paths = [...entry.pendingPaths];
      entry.pendingPaths.clear();
      if (paths.length === 0) return;
      this.events.publish({
        type: "workspace.changed",
        projectId: entry.projectId,
        reason: "external-watch",
        paths,
        timestamp: Date.now(),
      });
    }, DEBOUNCE_WINDOW_MS);
    entry.debounceTimer.unref?.();
  }
}
