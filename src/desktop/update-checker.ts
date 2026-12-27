// 桌面端轻量纯标准库更新检查器（100% 兼容 electron-builder generic provider 生成的 latest.yml）
// 启动后延迟静默检查远端 latest.yml，发现更高版本时仅推送只读通知与 HTTPS 下载链接，绝不静默执行未验证二进制
import { MEOWA_WEBSITE_URL } from "../shared/brand.js";

/** 默认 Windows 自动更新静态源前缀（与后端文档 §6.1 对齐，支持环境变量覆写） */
export const DEFAULT_DESKTOP_UPDATE_FEED_URL = "https://downloads.meowa.ai/desktop/win";

export interface DesktopUpdateNotice {
  readonly currentVersion: string;
  readonly latestVersion: string;
  readonly downloadUrl: string;
  readonly releaseDate?: string;
}

/** 解析简单语义版本号（major.minor.patch）并比较 a > b */
export function isNewerSemver(candidate: string, current: string): boolean {
  const parse = (raw: string): [number, number, number] | null => {
    const match = /^v?(\d+)\.(\d+)\.(\d+)/u.exec(raw.trim());
    if (!match) return null;
    return [Number(match[1]), Number(match[2]), Number(match[3])];
  };
  const a = parse(candidate);
  const b = parse(current);
  if (!a || !b) return false;
  if (a[0] !== b[0]) return a[0] > b[0];
  if (a[1] !== b[1]) return a[1] > b[1];
  return a[2] > b[2];
}

/** 解析 electron-builder 输出的 latest.yml 关键顶层标量字段（零第三方 YAML 依赖） */
export function parseLatestYml(yamlText: string): {
  readonly version?: string;
  readonly path?: string;
  readonly releaseDate?: string;
} {
  const readScalar = (key: string): string | undefined => {
    const re = new RegExp(`^${key}:\\s*['"]?([^'"\\r\\n]+)['"]?\\s*$`, "mu");
    const m = re.exec(yamlText);
    return m?.[1]?.trim() || undefined;
  };
  return {
    version: readScalar("version"),
    path: readScalar("path"),
    releaseDate: readScalar("releaseDate"),
  };
}

/** 拉取远端 latest.yml 并比对当前版本；若无更新或网络不可达则静默返回 null */
export async function checkForDesktopUpdate(options: {
  readonly currentVersion: string;
  readonly feedBaseUrl?: string;
  readonly fetchImpl?: typeof fetch;
}): Promise<DesktopUpdateNotice | null> {
  const rawBase = (
    options.feedBaseUrl ??
    process.env.MEOWA_UPDATE_FEED_URL ??
    DEFAULT_DESKTOP_UPDATE_FEED_URL
  )
    .trim()
    .replace(/\/+$/u, "");
  if (!/^https:\/\//iu.test(rawBase)) {
    return null;
  }

  const fetchFn = options.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(`${rawBase}/latest.yml`, {
      method: "GET",
      headers: { "cache-control": "no-cache" },
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return null;
    const parsed = parseLatestYml(await res.text());
    if (!parsed.version || !isNewerSemver(parsed.version, options.currentVersion)) {
      return null;
    }

    // 若 latest.yml 给出安全相对安装包名，则拼接直链；否则回落官网首页（避免跳转不存在的 /download 路由）
    const safeRel =
      parsed.path && !parsed.path.includes("..") && !/^[a-z]+:/iu.test(parsed.path)
        ? parsed.path.replace(/^\/+/u, "")
        : null;
    const downloadUrl = safeRel ? `${rawBase}/${encodeURI(safeRel)}` : MEOWA_WEBSITE_URL;
    return {
      currentVersion: options.currentVersion,
      latestVersion: parsed.version,
      downloadUrl,
      ...(parsed.releaseDate ? { releaseDate: parsed.releaseDate } : {}),
    };
  } catch {
    return null;
  }
}
