// 统一敏感信息脱敏工具（供日志、诊断包导出、Agent 报错、外部工具与模块下载输出共用）

export interface RedactOptions {
  /** 已知的明文密钥集合，命中后执行精确替换 */
  readonly known?: readonly (string | undefined)[];
  /** 脱敏占位文本（默认 "[redacted]"） */
  readonly replacement?: string;
  /** 参与精确替换的已知密钥最小长度（默认 6，避免误伤短常用词） */
  readonly minKnownLength?: number;
}

/**
 * 脱敏已知密钥与常见凭据模式：
 * - JWT
 * - Bearer / Basic 请求头
 * - 主流厂商 API Key（sk-* / AIza* / ghp_* / ma_live_* / AKIA* / xox* 等）
 * - URL userinfo 密码
 * - 查询参数与 JSON/键值字段中的 token / key / secret / password / signature（带严格词边界，不误伤 designToken / unsig 等普通标识符）
 */
export function redactSecrets(text: string, options: RedactOptions = {}): string {
  const replacement = options.replacement ?? "[redacted]";
  const minKnownLength = options.minKnownLength ?? 6;
  let clean = text;

  for (const value of options.known ?? []) {
    if (value && value.length >= minKnownLength) {
      clean = clean.split(value).join(replacement);
    }
  }

  return clean
    .replace(/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/gu, replacement)
    .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{6,}/giu, `$1 ${replacement}`)
    .replace(
      /\b(?:ma_live_[\w-]{8,}|sk-(?:proj-|ant-|live-|test-)?[\w-]{8,}|(?:pk|rk|key|fal|xi|gsk|r8|xai|msy|tsk)[-_][\w-]{16,}|AIza[\w-]{20,}|gh[pousr]_[\w]{20,}|github_pat_[\w]{20,}|xox[baprs]-[\w-]{8,}|AKIA[\w-]{8,})/gu,
      replacement,
    )
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^/\s?#@:]*:)[^/\s?#@]+@/giu, `$1${replacement}@`)
    .replace(
      /([?&](?:api[_-]?key|apikey|key|token|access_token|refresh_token|secret|auth|password|passwd|sig|signature|code)=)[^&#\s]+/giu,
      `$1${replacement}`,
    )
    .replace(
      /(\b(?:authorization|proxy-authorization|x-api-key|api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|client_secret|secret|password|passwd)["']?\s*[:=]\s*["']?(?:(?:Bearer|Basic)\s+)?)[^\s&#"',;{}]+/giu,
      `$1${replacement}`,
    )
    .replace(
      /((?:^|[?&;\s"'])\b(?:token|signature|sig|auth_code|code_verifier)["']?\s*[=:]\s*["']?)[^\s&#"',;}]{6,}/giu,
      `$1${replacement}`,
    );
}
