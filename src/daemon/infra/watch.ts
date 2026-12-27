// Windows NTFS fs.watch 伪变更过滤器与安全目录监听封装（过滤仅更新 last-access time 的只读通知）
import { statSync, watch, type FSWatcher, type WatchEventType } from "node:fs";
import path from "node:path";

export interface EditedSinceOptions {
  /** 仅关注文件事件，忽略目录事件 */
  readonly filesOnly?: boolean;
  /** 是否过滤 Windows NTFS 的访问时间（atime）伪变更；默认仅在 win32 启用 */
  readonly filterAccess?: boolean;
}

/**
 * 创建一个 `fs.watch` 事件过滤闭包：
 * - 通过 `ino:size:mtimeMs:ctimeMs` 签名判定文件是否真正发生变化；
 * - 即使时间戳未变，依然保留 `rename` 事件（例如用户将已有文件移入工程目录）；
 * - 文件被删除导致 `statSync` 抛错时清理缓存并放行通知。
 */
export function editedSince(
  root: string,
  options: EditedSinceOptions = {},
): (event: WatchEventType, name: string) => boolean {
  const filesOnly = options.filesOnly ?? false;
  const filterAccess = options.filterAccess ?? process.platform === "win32";
  const seen = new Map<string, string>();
  // NTFS 文件时间粒度约为 15.6ms，略微回拨起始时间避免监听刚建立时的并发写入被误过滤
  const started = Date.now() - 100;

  return (event, name) => {
    if (!filesOnly && !filterAccess) {
      return true;
    }

    let info;
    try {
      info = statSync(path.join(root, name));
    } catch {
      seen.delete(name);
      return true;
    }

    if (info.isDirectory()) {
      return !filesOnly && (!filterAccess || event === "rename");
    }
    if (!filterAccess || !info.isFile()) {
      return true;
    }

    const previous = seen.get(name);
    const signature = `${String(info.ino)}:${String(info.size)}:${String(info.mtimeMs)}:${String(info.ctimeMs)}`;
    seen.set(name, signature);

    if (event === "rename") {
      return true;
    }
    // 兼容文件从时钟偏快的机器拷贝过来后 mtime 回退的场景
    return previous === undefined
      ? info.mtimeMs >= started || info.ctimeMs >= started
      : signature !== previous;
  };
}

/** 启动经过 NTFS 伪变更过滤的目录文件监听器 */
export function watchDirectoryFiltered(
  root: string,
  onChange: (event: WatchEventType, relativeName: string) => void,
  options: EditedSinceOptions & { readonly recursive?: boolean } = {},
): FSWatcher {
  const accept = editedSince(root, options);
  return watch(root, { recursive: options.recursive ?? false }, (event, filename) => {
    if (!filename) return;
    if (accept(event, filename)) {
      onChange(event, filename);
    }
  });
}
