// 游戏工程目录布局常量与 Checkpoints 快照包含/排除规则（M0 冻结契约）
// 解决三方评审指出的：.godot 子目录漏排除、.meowa/local 瞬态票据入快照泄漏、.meowa/raw 原图膨胀等隐患

import path from "node:path";

/** 项目级隐藏元数据根目录（初始化时自动写入 .gdignore 防止 Godot 扫描器误导入草稿） */
export const PROJECT_META_DIR = ".meowa";

/** Godot 资源扫描屏蔽标记文件名 */
export const GODOT_IGNORE_FILE = ".gdignore";

/** 工作区内标准子目录相对路径（统一使用正斜杠） */
export const PROJECT_PATHS = {
  /** 项目级隐藏根目录 */
  metaRoot: ".meowa",
  /** Godot 忽略扫描空文件 */
  gdignore: ".meowa/.gdignore",
  /** 本地忽略规则文件（默认忽略 local/ 与 raw/） */
  metaGitignore: ".meowa/.gitignore",
  /** Canonical 画布文档存储目录 */
  canvasDir: ".meowa/canvas",
  /** Canonical 画布板列表子目录 */
  canvasBoardsDir: ".meowa/canvas/boards",
  /** 分层可逆美术/音频源工程目录（manifest.json + 独立 PNG/WAV，享受快照哈希去重） */
  sourcesDir: ".meowa/sources",
  /** 声明式视频制片工程源码目录（.meowa/videos/<slug>/，天然继承 .gdignore 零污染 Godot 且享受 Checkpoint Undo） */
  videosDir: ".meowa/videos",
  /** 瞬态运行目录（存放 Godot 桥接一次性票据、进程锁等，严禁进入快照、Git 与发布包） */
  localTransientDir: ".meowa/local",
  /** 视频渲染/录制缓存、只读输入包与可再生交付目录（天然位于 .meowa/local 下，排除出快照与 Git） */
  videoLocalWorkDir: ".meowa/local/video",
  /** 多源生图未采用候选原图缓存目录（默认排除出每轮快照与 Git，防止二进制体积爆炸） */
  rawCandidatesDir: ".meowa/raw",
  /** 云端 V2 资产与本地工程文件路径的内容寻址映射清单 */
  assetLinksFile: ".meowa/asset-links.json",
  /** 游戏策划案（GDD Markdown）推荐存放目录（画布 document 节点的唯一权威内容源） */
  designDir: "design",
  /** 数值策划表（结构化 .table.json）推荐存放目录（画布 table 节点的唯一权威内容源） */
  dataDir: "data",
  /** 常见游戏运行时资产目录 */
  assetsDir: "assets",
} as const;

/**
 * 无论出现在工程根目录还是任意嵌套子目录（如多子工程 Godot 仓库），
 * Checkpoints 快照与文件树扫描都必须无条件跳过的目录/文件名集合。
 */
export const SNAPSHOT_EXCLUDED_ANYWHERE = new Set<string>([
  ".git",
  ".godot",
  "node_modules",
  "__pycache__",
  ".DS_Store",
  "Thumbs.db",
]);

/**
 * 相对于工程根目录必须无条件排除的前缀路径（统一正斜杠，不含末尾斜杠）：
 * - .meowa/local：防止临时 WebSocket 桥接票据与端口锁进入快照或随模板导出泄漏（修复 P0-3/P1-1）
 * - .meowa/raw：防止未采用的大体积候选原图撑爆快照存储（修复 P1-2）
 * - 构建产物与缓存目录
 */
export const SNAPSHOT_EXCLUDED_ROOT_PREFIXES = [
  ".meowa/local",
  ".meowa/raw",
  "dist",
  "out",
  "build",
  ".next",
  ".turbo",
  ".cache",
  "release",
] as const;

/**
 * 即使项目根 .gitignore 忽略了 .meowa/，只要不属于 local/ 或 raw/，
 * 仍需纳入每轮对话 Checkpoint 快照保护（确保画布布局与分层源工程支持一键 Undo 回滚）。
 */
export const SNAPSHOT_KEPT_DESPITE_GITIGNORE = [
  ".meowa/canvas",
  ".meowa/sources",
  ".meowa/videos",
  ".meowa/asset-links.json",
] as const;

/**
 * 单文件旧版快照阈值常量（保留导出兼容历史模块引用；新版分块流式 CAS 已全面支持 >32MiB 大体积资产无损快照）
 */
export const MAX_SNAPSHOT_FILE_BYTES = 32 * 1024 * 1024;

/**
 * 在不支持内核块克隆（CoW reflink，如标准 Windows NTFS）的目标卷上物化工程外候选工作区时，
 * 触发前端空间占用提示的默认工程体积阈值（1 GiB）。
 */
export const DEFAULT_CANDIDATE_COPY_WARN_BYTES = 1024 * 1024 * 1024;

/** 将任意平台路径分隔符归一化为 POSIX 正斜杠相对路径 */
export function toPosixRelativePath(relativePath: string): string {
  return relativePath.replace(/\\/gu, "/").replace(/^\/+/u, "");
}

/**
 * 判断工作区内某个相对路径是否应被 Checkpoint 快照排除。
 */
export function isSnapshotExcludedPath(relativePath: string): boolean {
  const normalized = toPosixRelativePath(relativePath).replace(/\/+$/u, "");
  if (!normalized || normalized === ".") return false;

  const segments = normalized.split("/");
  for (const segment of segments) {
    if (SNAPSHOT_EXCLUDED_ANYWHERE.has(segment)) {
      return true;
    }
  }

  for (const prefix of SNAPSHOT_EXCLUDED_ROOT_PREFIXES) {
    if (normalized === prefix || normalized.startsWith(`${prefix}/`)) {
      return true;
    }
  }

  return false;
}

/**
 * 判断某个被 .gitignore 忽略的相对路径是否仍需强制保留进快照。
 * 当检测目录时（isDirectory = true），若它是受保护路径的祖先目录（如 .meowa），也必须放行以便继续向下遍历。
 */
export function isForceKeptInSnapshot(relativePath: string, isDirectory = false): boolean {
  const normalized = toPosixRelativePath(relativePath).replace(/\/+$/u, "");
  if (isSnapshotExcludedPath(normalized)) return false;
  return SNAPSHOT_KEPT_DESPITE_GITIGNORE.some(
    (kept) =>
      normalized === kept ||
      normalized.startsWith(`${kept}/`) ||
      (isDirectory && kept.startsWith(`${normalized}/`)),
  );
}

/**
 * 校验目标路径是否严格位于工作区根目录内部（防御 .. 路径穿越）。
 * 注意：真实文件读写时守护进程还需配合 fs.realpath 二次校验 Windows Junction / 符号链接。
 */
export function resolveSafeWorkspaceSubpath(workspaceRoot: string, targetRelativePath: string): string {
  const rootResolved = path.resolve(workspaceRoot);
  const fullResolved = path.resolve(rootResolved, targetRelativePath);
  const rel = path.relative(rootResolved, fullResolved);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`非法越界路径访问已被拦截: ${targetRelativePath}`);
  }
  return fullResolved;
}
