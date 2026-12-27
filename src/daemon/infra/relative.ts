// 跨平台路径归一化、边界包含判定与 Windows 非法文件名守卫
import os from "node:os";
import path from "node:path";

/** 返回跨平台统一正斜杠分隔的相对路径 */
export function relativePosixPath(from: string, to: string): string {
  return path.relative(from, to).split(path.sep).join("/");
}

/** 规范化路径用于比较（Windows 下统一路径分隔符并忽略大小写） */
function canonicalPathForCompare(target: string, platform: NodeJS.Platform): string {
  const ops = platform === "win32" ? path.win32 : path.posix;
  const resolved = ops.resolve(target);
  return platform === "win32" ? resolved.toLowerCase() : resolved;
}

/** 判断两个路径是否指向同一位置（兼容 Windows 盘符/大小写/斜杠差异） */
export function samePath(
  a: string,
  b: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (!a || !b) return false;
  return canonicalPathForCompare(a, platform) === canonicalPathForCompare(b, platform);
}

/** 判断 candidate 是否等于或位于 root 目录内部 */
export function isWithinPath(
  root: string,
  candidate: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (!root || !candidate) return false;
  const sep = platform === "win32" ? "\\" : "/";
  const base = canonicalPathForCompare(root, platform);
  const target = canonicalPathForCompare(candidate, platform);
  if (target === base) return true;
  const prefix = base.endsWith(sep) ? base : `${base}${sep}`;
  return target.startsWith(prefix);
}

/** 判断 candidate 是否严格位于 root 目录内部（排除 root 自身） */
export function isInsidePath(
  root: string,
  candidate: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return isWithinPath(root, candidate, platform) && !samePath(root, candidate, platform);
}

/** 读取当前用户主目录（Windows 优先识别 USERPROFILE/HOME，POSIX 优先 HOME，兼容测试隔离） */
export function userHomeDir(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (platform === "win32") {
    return env.USERPROFILE || env.HOME || os.homedir();
  }
  return env.HOME || os.homedir();
}

/** 将路径开头的 `~`（Windows 同时支持 `~\`）展开为用户主目录 */
export function expandTilde(
  value: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const re = platform === "win32" ? /^~(?=$|[\\/])/u : /^~(?=$|\/)/u;
  return value.replace(re, userHomeDir(platform, env));
}

/**
 * 将路径格式化为可安全粘贴进终端的表示：
 * Windows 下遵循 CommandLineToArgvW 转义规则处理内嵌双引号与末尾反斜杠（防止 `\"` 转义闭合引号）。
 */
export function shellPath(value: string, platform: NodeJS.Platform = process.platform): string {
  if (/^[\p{L}\p{N}_@%+=:,./\\~-]+$/u.test(value)) return value;
  if (platform === "win32") {
    const escaped = value.replace(/(\\*)"/gu, "$1$1\\\"").replace(/(\\+)$/u, "$1$1");
    return `"${escaped}"`;
  }
  return `"${value.replace(/["$`\\]/gu, "\\$&")}"`;
}

/**
 * 检查单个文件或目录名是否跨平台安全（在所有平台统一拦截 Windows 禁用名，
 * 确保项目通过 ZIP、Git 或分享流转到 Windows 时不会损坏或无法访问）。
 * 合法返回 undefined，不合法返回中文原因说明。
 */
export function nameProblem(name: string): string | undefined {
  if (!name || name === "." || name === ".." || /[/\\\0]/u.test(name)) {
    return "名称不能为空、不能是 . 或 ..，且不能包含斜杠或空字符";
  }
  if (/[<>:"|?*]/u.test(name) || [...name].some((ch) => ch < " ")) {
    return '名称不能包含 < > : " | ? * 或控制字符';
  }
  if (/[. ]$/u.test(name)) {
    return "名称不能以句点或空格结尾";
  }
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$)(\.|$)/iu.test(name)) {
    return `Windows 保留设备名不能作为文件名: ${name.split(".")[0]}`;
  }
  return undefined;
}
