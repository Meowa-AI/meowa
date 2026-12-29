// 四大本地 BYOS 编程 Agent 二进制路径自动发现、语义版本比对、账号状态与动态模型目录探测器（M1b）
// 完整支持：
// 1. Windows Microsoft Store 官方桌面包（OpenAI.Codex_* 注册表 PackageRootFolder -> app/resources/codex.exe）；
// 2. Windows npm 平台原生包（@openai/codex-win32-* vendor/codex.exe）与安全 .cmd 垫片解析；
// 3. 干净白名单环境变量构造（保护用户 ~/.codex 与 ~/.claude 原生订阅登录态，严禁泄露守护进程主令牌）；
// 4. Codex App Server 实时动态模型列表（model/list）与登录状态（account/read / login status）无损探测。

import { execFile, spawn } from "node:child_process";
import { access, constants, readdir, readFile, realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { promisify } from "node:util";
import type {
  AgentRuntimeId,
  AgentRuntimeStatus,
  BinaryDiscoverySource,
} from "../../shared/agent-runtimes.js";
import { APP_DISPLAY_NAME, APP_SLUG, ENV_KEYS } from "../../shared/brand.js";
import {
  isAgentReasoningLevel,
  type AgentReasoningLevel,
} from "../../shared/contracts.js";
import { resolveAdaptiveWaitSeconds } from "../mcp/output-media-extractor.js";

const execFileAsync = promisify(execFile);

/** 允许本地编程 Agent CLI 继承的系统与代理环境变量白名单（隔离未知密钥与守护进程主令牌） */
const ALLOWED_INHERITED_ENV_KEYS = new Set([
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "TMPDIR",
  "TEMP",
  "TMP",
  "LANG",
  "LANGUAGE",
  "TZ",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "XDG_CACHE_HOME",
  "XDG_RUNTIME_DIR",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  // Windows 用户配置、注册表与系统程序定位必需变量
  "SYSTEMROOT",
  "SYSTEMDRIVE",
  "WINDIR",
  "COMSPEC",
  "PATHEXT",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "PROGRAMDATA",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "HOMEDRIVE",
  "HOMEPATH",
  "USERNAME",
]);

const RUNTIME_SPECIFIC_ENV_KEYS: Readonly<Record<AgentRuntimeId, readonly string[]>> = {
  "claude-code-cli": ["CLAUDE_CODE_OAUTH_TOKEN"],
  "codex-cli": [],
  "antigravity-cli": [],
  "opencode-cli": ["OPENCODE_CONFIG_DIR", "OPENCODE_CONFIG"],
};

const WINDOWS_APPMODEL_PACKAGES_REG_KEY =
  "HKCU\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\CurrentVersion\\AppModel\\Repository\\Packages";

const storePackageCache = new Map<string, Promise<readonly string[]>>();
/** Windows 注册表 PATH 异步刷新缓存（15s TTL，避免频繁拉起 reg.exe） */
const WINDOWS_PATH_TTL_MS = 15_000;
let cachedWindowsRegistryPath: string[] = [];
let windowsRegistryPathReadAt = -Infinity;
let windowsRegistryPathInFlight: Promise<readonly string[]> | null = null;

/** 嵌套终端启动时的宿主 Agent 会话标记：子进程继承后会导致 Claude Code / Codex 拒绝运行（保留 extra 显式设置的 CLAUDE_CODE_ENTRYPOINT） */
const NESTED_SESSION_MARKERS = [
  "CLAUDECODE",
  "CODEX_WINDOWS_REGISTERED_CORE",
] as const;

const NESTED_SESSION_MARKER_UPPER_SET = new Set<string>(
  NESTED_SESSION_MARKERS.map((m) => m.toUpperCase()),
);

/** 大小写无关展开 Windows `REG_EXPAND_SZ` 中的 `%VAR%` 环境变量占位符 */
export function expandWindowsEnvPlaceholders(
  rawPath: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (!rawPath.includes("%")) return rawPath;
  const envByUpper = new Map<string, string>();
  for (const [k, v] of Object.entries(env)) {
    if (typeof v === "string") {
      envByUpper.set(k.toUpperCase(), v);
    }
  }
  return rawPath.replace(/%([^%]+)%/gu, (full, varName: string) => {
    const resolved = envByUpper.get(varName.toUpperCase());
    return resolved !== undefined ? resolved : full;
  });
}

/** 解析 `reg query ... /v Path` 输出中的目录列表，自动展开 `%VAR%` 并去重（大小写无关） */
export function parseWindowsRegistryPathOutput(
  output: string,
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of output.split(/\r?\n/u)) {
    const match = /^\s*Path\s+REG_(?:EXPAND_)?SZ\s+(.+)$/iu.exec(line);
    const raw = match?.[1]?.trim();
    if (!raw) continue;
    for (const part of raw.split(";")) {
      const unquoted = part.trim().replace(/^"(.*)"$/u, "$1");
      const expanded = expandWindowsEnvPlaceholders(unquoted, env).trim();
      // 若展开后仍残留未解析的 %VAR%，跳过该无效项以免污染 PATH
      if (!expanded || /%[^%]+%/u.test(expanded)) continue;
      const key = expanded.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(expanded);
      }
    }
  }
  return out;
}

/**
 * 异步刷新 Windows 用户/系统注册表 PATH（带 15s TTL 与并发合并，失败时保留上次成功快照）：
 * 让用户新装 `claude` / `codex` / `agy` 后无需重启 Meowa 即可被探测到。
 */
export async function refreshWindowsRegistryPath(
  force = false,
): Promise<readonly string[]> {
  if (process.platform !== "win32") return [];
  if (!force && Date.now() - windowsRegistryPathReadAt < WINDOWS_PATH_TTL_MS) {
    return cachedWindowsRegistryPath;
  }
  if (windowsRegistryPathInFlight) {
    return windowsRegistryPathInFlight;
  }
  windowsRegistryPathInFlight = (async () => {
    try {
      const [userRes, machineRes] = await Promise.allSettled([
        execFileAsync("reg", ["query", "HKCU\\Environment", "/v", "Path"], {
          timeout: 3000,
          windowsHide: true,
          encoding: "utf8",
        }),
        execFileAsync(
          "reg",
          ["query", "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment", "/v", "Path"],
          { timeout: 3000, windowsHide: true, encoding: "utf8" },
        ),
      ]);
      const collected: string[] = [];
      for (const res of [userRes, machineRes]) {
        if (res.status === "fulfilled") {
          collected.push(...parseWindowsRegistryPathOutput(res.value.stdout));
        }
      }
      if (collected.length > 0) {
        const seen = new Set<string>();
        cachedWindowsRegistryPath = collected.filter((dir) => {
          const key = dir.toLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      }
      windowsRegistryPathReadAt = Date.now();
    } catch {
      // 保留上一次成功快照
    } finally {
      windowsRegistryPathInFlight = null;
    }
    return cachedWindowsRegistryPath;
  })();
  return windowsRegistryPathInFlight;
}

export interface RuntimeDiscoveredModel {
  readonly id: string;
  readonly name: string;
  readonly reasoningLevels?: readonly AgentReasoningLevel[];
  readonly defaultReasoningLevel?: AgentReasoningLevel;
  readonly reasoningLevelDescriptions?: Readonly<Partial<Record<AgentReasoningLevel, string>>>;
}

export interface RuntimeCatalogMetadata {
  readonly id: AgentRuntimeId;
  readonly name: string;
  readonly protocol: AgentRuntimeStatus["protocol"];
  readonly binaries: readonly string[];
  readonly versionArgs: readonly string[];
  readonly installHintUrl: string;
  readonly loginHintCommand: string;
  readonly defaultModels: readonly RuntimeDiscoveredModel[];
}

const CLAUDE_CODE_EFFORT_LEVELS: readonly AgentReasoningLevel[] = [
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

const CODEX_FALLBACK_EFFORT_LEVELS: readonly AgentReasoningLevel[] = [
  "low",
  "medium",
  "high",
  "xhigh",
];

export const RUNTIME_METADATA: Readonly<Record<AgentRuntimeId, RuntimeCatalogMetadata>> = {
  "claude-code-cli": {
    id: "claude-code-cli",
    name: "Claude Code",
    protocol: "claude-stream-json",
    binaries: ["claude"],
    versionArgs: ["--version"],
    installHintUrl: "https://docs.anthropic.com/en/docs/claude-code/setup",
    loginHintCommand: "claude auth login",
    defaultModels: [
      {
        id: "sonnet",
        name: "Claude Sonnet (CLI)",
        reasoningLevels: CLAUDE_CODE_EFFORT_LEVELS,
        defaultReasoningLevel: "medium",
      },
      {
        id: "opus",
        name: "Claude Opus (CLI)",
        reasoningLevels: CLAUDE_CODE_EFFORT_LEVELS,
        defaultReasoningLevel: "high",
      },
    ],
  },
  "codex-cli": {
    id: "codex-cli",
    name: "OpenAI Codex",
    protocol: "codex-app-server",
    binaries: ["codex"],
    versionArgs: ["--version"],
    installHintUrl: "https://github.com/openai/codex",
    loginHintCommand: "codex login",
    defaultModels: [
      {
        id: "gpt-6.2-sol",
        name: "GPT-6.2-Sol",
        reasoningLevels: CODEX_FALLBACK_EFFORT_LEVELS,
        defaultReasoningLevel: "medium",
      },
      {
        id: "default",
        name: "Codex Default (config.toml)",
        reasoningLevels: CODEX_FALLBACK_EFFORT_LEVELS,
        defaultReasoningLevel: "medium",
      },
    ],
  },
  "antigravity-cli": {
    id: "antigravity-cli",
    name: "Antigravity CLI (ACP)",
    protocol: "acp-v1",
    binaries: ["agy"],
    versionArgs: ["--version"],
    installHintUrl: "https://antigravity.google/docs/getting-started",
    loginHintCommand: "agy",
    defaultModels: [
      {
        id: "default",
        name: "Antigravity Default (ACP)",
        reasoningLevels: ["low", "medium", "high"],
        defaultReasoningLevel: "medium",
      },
    ],
  },
  "opencode-cli": {
    id: "opencode-cli",
    name: "OpenCode",
    protocol: "opencode-json",
    binaries: ["opencode"],
    versionArgs: ["--version"],
    installHintUrl: "https://opencode.ai",
    loginHintCommand: "opencode auth login",
    defaultModels: [
      {
        id: "default",
        name: "OpenCode Default",
        reasoningLevels: ["low", "medium", "high"],
        defaultReasoningLevel: "medium",
      },
    ],
  },
};

export interface DiscoveredExecutable {
  /** 启动该 CLI 时传入 spawn 的主程序（原生二进制或 node.exe） */
  readonly command: string;
  /** 若解析自安全的 npm JS 垫片，前置注入该 JS 入口脚本参数 */
  readonly prefixArgs: readonly string[];
  /** 向用户设置页展示的可读路径 */
  readonly displayPath: string;
  readonly source: BinaryDiscoverySource;
  readonly version: string | null;
}

export interface RuntimeAuthAndModelProbe {
  readonly authStatus: "signed-in" | "signed-out" | "unknown";
  readonly accountLabel?: string;
  readonly models: readonly RuntimeDiscoveredModel[];
}

interface CandidateEntry {
  readonly filePath: string;
  readonly source: BinaryDiscoverySource;
}

/**
 * 为本地 CLI 子进程构造干净、保留用户本机订阅凭证的环境变量集合：
 * 1. 绝不继承或注入空 CODEX_HOME / CLAUDE_CONFIG_DIR，保证 CLI 正常读取 ~/.codex 与 ~/.claude 登录态；
 * 2. 剔除守护进程主令牌及一切可能使订阅制退化为按量计费的散落 API Key。
 */
export function buildAgentProcessEnv(
  runtimeId: AgentRuntimeId,
  binaryDisplayPath: string,
  extra?: Readonly<Record<string, string>>,
  sourceEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const keep = new Set([
    ...ALLOWED_INHERITED_ENV_KEYS,
    ...RUNTIME_SPECIFIC_ENV_KEYS[runtimeId],
  ]);

  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(sourceEnv)) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    if (keep.has(key) || keep.has(upper) || upper.startsWith("LC_")) {
      result[key] = value;
    }
  }

  // 将二进制所在目录、常见安装目录及已缓存的 Windows 注册表 PATH 补入 PATH 头部（零阻塞）
  const pathKey = Object.keys(result).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  const pathParts = [
    path.dirname(binaryDisplayPath),
    result[pathKey] ?? "",
    ...cachedWindowsRegistryPath,
    ...commonUserBinaryDirs(),
  ]
    .flatMap((chunk) => chunk.split(path.delimiter))
    .filter(Boolean);
  result[pathKey] = [...new Set(pathParts)].join(path.delimiter);

  // 注入与宿主 Agent 工具超时上限匹配的自适应等待时长（避免生图/导出异步返回后再多烧一轮轮询 Token）
  if (result.MEOWA_TOOL_WAIT_SECONDS === undefined) {
    result.MEOWA_TOOL_WAIT_SECONDS = String(resolveAdaptiveWaitSeconds(runtimeId));
  }

  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      // 严禁外部覆盖用户默认 CODEX_HOME 与 CLAUDE_CONFIG_DIR，避免屏蔽用户已登录账号
      if (k === "CODEX_HOME" || k === "CLAUDE_CONFIG_DIR") continue;
      result[k] = v;
    }
  }

  // 大小写无关彻底剥离宿主终端可能残留的嵌套 Agent 会话标记
  for (const key of Object.keys(result)) {
    if (NESTED_SESSION_MARKER_UPPER_SET.has(key.toUpperCase())) {
      delete result[key];
    }
  }
  delete result[ENV_KEYS.daemonToken];
  delete result[ENV_KEYS.daemonTokenStdin];
  if (extra?.ELECTRON_RUN_AS_NODE === undefined && process.versions.electron) {
    delete result.ELECTRON_RUN_AS_NODE;
  }

  return result;
}

/**
 * 探测指定本地 CLI Agent 的最优可执行文件：
 * 若设置了 manualPathOverride 则严格验证该路径（支持手动选择 codex.exe 或 npm codex.cmd）；
 * 否则汇总 PATH、用户本地目录、npm 原生包目录以及 Microsoft Store / macOS 内置应用包目录，自动选择语义版本最新的一份。
 */
export async function discoverRuntimeExecutable(
  id: AgentRuntimeId,
  manualPathOverride?: string,
  forceRescan = false,
): Promise<{
  readonly executable: DiscoveredExecutable | null;
  readonly diagnosticMessage?: string;
}> {
  const meta = RUNTIME_METADATA[id];
  if (process.platform === "win32") {
    await refreshWindowsRegistryPath(forceRescan);
  }

  if (manualPathOverride?.trim()) {
    const manual = path.resolve(manualPathOverride.trim());
    // 若用户在 Windows 上手动选择了 codex.cmd / codex.ps1，优先解析同级 npm vendor 下的原生 codex.exe
    if (
      id === "codex-cli" &&
      process.platform === "win32" &&
      /^codex\.(?:cmd|ps1)$/iu.test(path.basename(manual))
    ) {
      const manualStat = await stat(manual).catch(() => null);
      if (manualStat?.isFile()) {
        for (const vendorCandidate of windowsNpmCodexCandidates(path.dirname(manual), "manual")) {
          const resolvedVendor = await inspectCandidate(id, vendorCandidate, meta);
          if (resolvedVendor) {
            return { executable: resolvedVendor };
          }
        }
      }
    }

    const resolved = await inspectCandidate(id, { filePath: manual, source: "manual" }, meta);
    if (!resolved) {
      return {
        executable: null,
        diagnosticMessage: `手动指定的可执行路径不可用或不受支持: ${manual}`,
      };
    }
    return { executable: resolved };
  }

  const candidates = await collectCandidates(id, meta.binaries, forceRescan);
  const validResults: DiscoveredExecutable[] = [];
  const seenRealPaths = new Set<string>();

  for (const candidate of candidates) {
    const realTarget = await realpath(candidate.filePath).catch(() => null);
    if (!realTarget) continue;
    const dedupeKey = process.platform === "win32" ? realTarget.toLowerCase() : realTarget;
    if (seenRealPaths.has(dedupeKey)) continue;

    const inspected = await inspectCandidate(id, candidate, meta);
    if (inspected) {
      seenRealPaths.add(dedupeKey);
      validResults.push(inspected);
    }
  }

  if (validResults.length === 0) {
    return { executable: null };
  }

  // 按语义版本号降序排列，确保新版（如 Microsoft Store 内置 Codex 0.171.0）优先于旧版全局安装
  validResults.sort((a, b) => compareSemverStrings(b.version, a.version));
  return { executable: validResults[0]! };
}

/**
 * 探测已发现本地 CLI 的登录状态与当前账号下真实可用的模型列表（零密钥文件直读）
 */
export async function probeRuntimeAuthAndModels(
  id: AgentRuntimeId,
  executable: DiscoveredExecutable,
): Promise<RuntimeAuthAndModelProbe> {
  const meta = RUNTIME_METADATA[id];
  const env = buildAgentProcessEnv(
    id,
    executable.displayPath,
    executable.prefixArgs.length > 0 && process.versions.electron
      ? { ELECTRON_RUN_AS_NODE: "1" }
      : undefined,
  );

  if (id === "codex-cli") {
    let authStatus: RuntimeAuthAndModelProbe["authStatus"] = "unknown";
    let accountLabel: string | undefined;

    try {
      const { stdout, stderr } = await execFileAsync(
        executable.command,
        [...executable.prefixArgs, "login", "status"],
        { env, timeout: 6_000, windowsHide: true },
      );
      const combined = `${stdout}\n${stderr}`;
      if (/not logged in/iu.test(combined)) {
        authStatus = "signed-out";
      } else if (/logged in using chatgpt/iu.test(combined)) {
        authStatus = "signed-in";
        accountLabel = "ChatGPT";
      } else if (/logged in using an api key/iu.test(combined)) {
        authStatus = "signed-in";
        accountLabel = "API Key";
      }
    } catch (err) {
      const errOut = `${String((err as { stdout?: unknown })?.stdout ?? "")}\n${String((err as { stderr?: unknown })?.stderr ?? "")}`;
      if (/not logged in/iu.test(errOut)) {
        authStatus = "signed-out";
      }
    }

    if (authStatus === "signed-out") {
      return {
        authStatus: "signed-out",
        models: meta.defaultModels,
      };
    }

    const appServerProbe = await probeCodexAppServerCatalog(executable, env);
    if (appServerProbe) {
      return {
        authStatus: appServerProbe.signedIn ? "signed-in" : authStatus,
        ...(appServerProbe.accountLabel
          ? { accountLabel: appServerProbe.accountLabel }
          : accountLabel
            ? { accountLabel }
            : {}),
        models: appServerProbe.models.length > 0 ? appServerProbe.models : meta.defaultModels,
      };
    }

    return {
      authStatus,
      ...(accountLabel ? { accountLabel } : {}),
      models: meta.defaultModels,
    };
  }

  if (id === "claude-code-cli") {
    let authStatus: RuntimeAuthAndModelProbe["authStatus"] = "unknown";
    let accountLabel: string | undefined;

    try {
      const { stdout } = await execFileAsync(
        executable.command,
        [...executable.prefixArgs, "auth", "status"],
        { env, timeout: 6_000, windowsHide: true },
      );
      const parsed = JSON.parse(stdout) as {
        loggedIn?: unknown;
        authMethod?: unknown;
        email?: unknown;
      };
      if (parsed.loggedIn === true) {
        authStatus = "signed-in";
        accountLabel =
          typeof parsed.email === "string" && parsed.email
            ? parsed.email
            : typeof parsed.authMethod === "string"
              ? parsed.authMethod
              : undefined;
      } else if (parsed.loggedIn === false) {
        return { authStatus: "signed-out", models: meta.defaultModels };
      }
    } catch {
      // 旧版或离线忽略，继续尝试动态模型探测
    }

    const claudeCatalog = await probeClaudeStreamJsonCatalog(executable, env);
    return {
      authStatus,
      ...(accountLabel ? { accountLabel } : {}),
      models:
        claudeCatalog && claudeCatalog.length > 0 ? claudeCatalog : meta.defaultModels,
    };
  }

  if (id === "antigravity-cli") {
    const agyProbe = await probeAntigravityModelsCatalog(executable, env);
    return {
      authStatus: agyProbe.authStatus,
      models: agyProbe.models.length > 0 ? agyProbe.models : meta.defaultModels,
    };
  }

  return {
    authStatus: "unknown",
    models: meta.defaultModels,
  };
}

/**
 * 通过 Claude Code 双向 stream-json `initialize` 控制握手无损拉取当前账号可用模型与思考强度（零 Token 消耗）：
 * 附加 `--no-session-persistence` 确保探测不会在 ~/.claude/projects 下残留空白会话记录。
 */
async function probeClaudeStreamJsonCatalog(
  executable: DiscoveredExecutable,
  env: NodeJS.ProcessEnv,
): Promise<readonly RuntimeDiscoveredModel[] | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: readonly RuntimeDiscoveredModel[] | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rl.close();
      try {
        child.kill();
      } catch {
        // 忽略退出异常
      }
      resolve(val);
    };

    const probeEnv: NodeJS.ProcessEnv = {
      ...env,
      CLAUDE_CODE_ENTRYPOINT: APP_SLUG,
      CLAUDE_CODE_DISABLE_ARTIFACT: "1",
      CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
    };

    const child = spawn(
      executable.command,
      [
        ...executable.prefixArgs,
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--no-session-persistence",
      ],
      {
        cwd: os.tmpdir(),
        env: probeEnv,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      },
    );

    const rl = readline.createInterface({ input: child.stdout });
    const timer = setTimeout(() => finish(null), 8_000);
    timer.unref?.();

    const requestId = "meowa-model-probe-init";
    child.once("error", () => finish(null));
    child.once("exit", () => finish(null));

    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) return;
      try {
        const msg = JSON.parse(trimmed) as {
          type?: unknown;
          response?: {
            subtype?: unknown;
            request_id?: unknown;
            response?: { models?: unknown };
          };
        };
        if (
          msg.type === "control_response" &&
          msg.response?.request_id === requestId
        ) {
          if (msg.response.subtype !== "success") {
            finish(null);
            return;
          }
          const models = parseClaudeModelCatalogEntries(msg.response.response?.models);
          finish(models.length > 0 ? models : null);
        }
      } catch {
        // 忽略非 JSON 输出
      }
    });

    if (child.stdin.writable) {
      child.stdin.write(
        `${JSON.stringify({
          type: "control_request",
          request_id: requestId,
          request: { subtype: "initialize" },
        })}\n`,
        "utf8",
      );
    } else {
      finish(null);
    }
  });
}

/** 根据 Claude Code `initialize` 返回的单条模型元数据生成带具体版本号的可读显示名称 */
function formatClaudeModelDisplayName(entry: {
  readonly value: string;
  readonly resolvedModel: string;
  readonly displayName: string;
  readonly description: string;
}): string {
  // 优先从 description 首段（如 "Opus 5.6 · ..." / "Fable 5.1 · ..."）提取官方版本标签
  const descHead = entry.description.split("·")[0]?.trim() ?? "";
  let baseLabel = "";

  if (
    descHead &&
    /\d/u.test(descHead) &&
    ((entry.displayName &&
      descHead.toLowerCase().startsWith(entry.displayName.toLowerCase())) ||
      /^(?:claude\s+)?(?:opus|sonnet|haiku|fable)\b/iu.test(descHead))
  ) {
    baseLabel = descHead;
  } else if (entry.displayName && /\d/u.test(entry.displayName)) {
    baseLabel = entry.displayName;
  } else {
    // 退而从 resolvedModel（如 claude-opus-5-6 / claude-sonnet-4-5-20250929）解析家族与主次版本号（忽略 8 位日期尾缀）
    const resolvedMatch = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?![0-9])/iu.exec(
      entry.resolvedModel,
    );
    if (resolvedMatch?.[1] && resolvedMatch[2]) {
      const family =
        resolvedMatch[1].charAt(0).toUpperCase() + resolvedMatch[1].slice(1).toLowerCase();
      const ver = resolvedMatch[3]
        ? `${resolvedMatch[2]}.${resolvedMatch[3]}`
        : resolvedMatch[2];
      baseLabel = `${family} ${ver}`;
    } else {
      baseLabel = entry.displayName || entry.resolvedModel || entry.value;
    }
  }

  const withBrand = /^claude\b/iu.test(baseLabel) ? baseLabel : `Claude ${baseLabel}`;
  const has1mTag = /\[1m\]/iu.test(entry.value);
  if (has1mTag && !/\b1m\b/iu.test(withBrand)) {
    return `${withBrand} (1M)`;
  }
  return withBrand;
}

/** 解析 Claude Code `initialize` 控制响应中的 `models` 清单（去重、过滤冗余 default、保留真实思考强度档位） */
export function parseClaudeModelCatalogEntries(
  rawModels: unknown,
): RuntimeDiscoveredModel[] {
  if (!Array.isArray(rawModels)) return [];

  const validEntries: Array<{
    readonly value: string;
    readonly resolvedModel: string;
    readonly displayName: string;
    readonly description: string;
    readonly supportsEffort: boolean | undefined;
    readonly supportedEffortLevels: readonly unknown[];
  }> = [];

  for (const item of rawModels) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const value = typeof obj.value === "string" ? obj.value.trim() : "";
    if (!value) continue;
    validEntries.push({
      value,
      resolvedModel: typeof obj.resolvedModel === "string" ? obj.resolvedModel.trim() : "",
      displayName: typeof obj.displayName === "string" ? obj.displayName.trim() : "",
      description: typeof obj.description === "string" ? obj.description.trim() : "",
      supportsEffort:
        typeof obj.supportsEffort === "boolean" ? obj.supportsEffort : undefined,
      supportedEffortLevels: Array.isArray(obj.supportedEffortLevels)
        ? obj.supportedEffortLevels
        : [],
    });
  }

  const hasConcreteModels = validEntries.some((e) => e.value.toLowerCase() !== "default");
  const seen = new Set<string>();
  const out: RuntimeDiscoveredModel[] = [];

  for (const entry of validEntries) {
    // 已有具体模型项时过滤掉冗余的 "default" 入口，避免与默认指向的 Opus 重复展示
    if (hasConcreteModels && entry.value.toLowerCase() === "default") continue;
    const dedupeKey = entry.value.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const name = formatClaudeModelDisplayName(entry);

    if (entry.supportsEffort === false) {
      out.push({
        id: entry.value,
        name,
        reasoningLevels: [],
      });
      continue;
    }

    const parsedLevels: AgentReasoningLevel[] = [];
    for (const rawLevel of entry.supportedEffortLevels) {
      const normalized = typeof rawLevel === "string" ? rawLevel.trim().toLowerCase() : "";
      if (isAgentReasoningLevel(normalized) && !parsedLevels.includes(normalized)) {
        parsedLevels.push(normalized);
      }
    }
    const finalLevels =
      parsedLevels.length > 0 ? parsedLevels : CLAUDE_CODE_EFFORT_LEVELS;
    const preferHigh = /\b(?:opus|fable)\b/iu.test(`${entry.value} ${entry.resolvedModel}`);
    const defaultReasoningLevel = preferHigh
      ? finalLevels.includes("high")
        ? "high"
        : finalLevels.includes("medium")
          ? "medium"
          : finalLevels[0]
      : finalLevels.includes("medium")
        ? "medium"
        : finalLevels[0];

    out.push({
      id: entry.value,
      name,
      reasoningLevels: finalLevels,
      ...(defaultReasoningLevel ? { defaultReasoningLevel } : {}),
    });
  }

  return out;
}

/** 思考强度标准展示排序（用于将 CLI 乱序返回的档位整理为从低到高） */
const REASONING_LEVEL_SORT_ORDER: readonly AgentReasoningLevel[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
  "persistent",
];

/** 将 Antigravity `agy models` 输出的展示后缀（如 `(XHigh)` / `(Extra)`）映射为统一思考强度枚举 */
function parseAntigravityDisplayEffortSuffix(rawLabel: string): AgentReasoningLevel | null {
  const norm = rawLabel.trim().toLowerCase();
  if (norm === "extra" || norm === "extra high" || norm === "xhigh") return "xhigh";
  if (isAgentReasoningLevel(norm)) return norm;
  return null;
}

/**
 * 解析 Antigravity CLI `agy models` 的制表符输出（`<modelId>\t<Display Name>`）：
 * 自动将同模型的多档思考变体（如 `gemini-4-neon-high/xhigh/medium/low`）聚合成单个基础模型 `gemini-4-neon` + 思考档位列表，
 * 与 `agy acp` 的 `session/set_config_option(model / thought_level)` 完全对齐；
 * 无思考档位的模型（如 `Orchestrator (Neon)`）保留空 `reasoningLevels: []`。
 */
export function parseAntigravityModelsOutput(stdout: string): RuntimeDiscoveredModel[] {
  const groups = new Map<
    string,
    {
      readonly id: string;
      readonly name: string;
      readonly levels: AgentReasoningLevel[];
      firstListedLevel?: AgentReasoningLevel;
    }
  >();

  for (const rawLine of stdout.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || !line.includes("\t")) continue;
    const tabIdx = line.indexOf("\t");
    const rawId = line.slice(0, tabIdx).trim();
    const rawName = line.slice(tabIdx + 1).trim();
    if (!rawId || !rawName) continue;

    // 仅当 modelId 尾部为思考档位后缀且展示名尾部带有对应括号档位时，拆分为「基础模型 + 思考强度」
    const idEffortMatch = /^(.+?)-(minimal|low|medium|high|xhigh|max)$/iu.exec(rawId);
    const nameEffortMatch = /^(.+?)\s*\(([^()]+)\)$/u.exec(rawName);
    const idEffort = idEffortMatch?.[2]?.toLowerCase();
    const nameEffort = nameEffortMatch?.[2]
      ? parseAntigravityDisplayEffortSuffix(nameEffortMatch[2])
      : null;

    if (
      idEffortMatch?.[1] &&
      nameEffortMatch?.[1] &&
      idEffort &&
      isAgentReasoningLevel(idEffort) &&
      nameEffort === idEffort
    ) {
      const baseId = idEffortMatch[1].trim();
      const baseName = nameEffortMatch[1].trim();
      let group = groups.get(baseId);
      if (!group) {
        group = { id: baseId, name: baseName, levels: [], firstListedLevel: idEffort };
        groups.set(baseId, group);
      }
      if (!group.levels.includes(idEffort)) {
        group.levels.push(idEffort);
      }
      continue;
    }

    if (!groups.has(rawId)) {
      groups.set(rawId, { id: rawId, name: rawName, levels: [] });
    }
  }

  const out: RuntimeDiscoveredModel[] = [];
  for (const group of groups.values()) {
    if (group.levels.length === 0) {
      out.push({
        id: group.id,
        name: group.name,
        reasoningLevels: [],
      });
      continue;
    }

    const sortedLevels = [...group.levels].sort(
      (a, b) =>
        REASONING_LEVEL_SORT_ORDER.indexOf(a) - REASONING_LEVEL_SORT_ORDER.indexOf(b),
    );
    // Antigravity 通常把推荐档位排在第一行（如 Neon 首个为 high、Carbon 首个为 medium）；
    // 若首个是按低到高排列的 low（如 Claude 5.5）且存在 medium，则优先推荐 medium
    const defaultReasoningLevel =
      group.firstListedLevel &&
      (group.firstListedLevel !== "low" || sortedLevels.length === 1)
        ? group.firstListedLevel
        : sortedLevels.includes("medium")
          ? "medium"
          : sortedLevels[0];

    out.push({
      id: group.id,
      name: group.name,
      reasoningLevels: sortedLevels,
      ...(defaultReasoningLevel ? { defaultReasoningLevel } : {}),
    });
  }

  return out;
}

/** 通过只读 `agy models` 命令探测 Antigravity CLI 登录态与当前账号可用模型清单（零空白会话残留） */
async function probeAntigravityModelsCatalog(
  executable: DiscoveredExecutable,
  env: NodeJS.ProcessEnv,
): Promise<{
  readonly authStatus: RuntimeAuthAndModelProbe["authStatus"];
  readonly models: readonly RuntimeDiscoveredModel[];
}> {
  try {
    const { stdout, stderr } = await execFileAsync(
      executable.command,
      [...executable.prefixArgs, "models"],
      { env, timeout: 10_000, windowsHide: true },
    );
    const parsed = parseAntigravityModelsOutput(stdout);
    if (parsed.length > 0) {
      return { authStatus: "signed-in", models: parsed };
    }
    const combined = `${stdout}\n${stderr}`;
    if (
      /please sign in|not signed in|not logged in|launch the cli without arguments to sign in|unauthenticated/iu.test(
        combined,
      )
    ) {
      return { authStatus: "signed-out", models: [] };
    }
    return { authStatus: "unknown", models: [] };
  } catch (err) {
    const errOut = `${String((err as { stdout?: unknown })?.stdout ?? "")}\n${String((err as { stderr?: unknown })?.stderr ?? "")}\n${err instanceof Error ? err.message : String(err)}`;
    if (
      /please sign in|not signed in|not logged in|launch the cli without arguments to sign in|unauthenticated/iu.test(
        errOut,
      )
    ) {
      return { authStatus: "signed-out", models: [] };
    }
    return { authStatus: "unknown", models: [] };
  }
}

/** 通过 `codex app-server` 短命连接拉取用户真实订阅模型清单、思考强度档位与账号层级 */
async function probeCodexAppServerCatalog(
  executable: DiscoveredExecutable,
  env: NodeJS.ProcessEnv,
): Promise<{
  readonly signedIn: boolean;
  readonly accountLabel?: string;
  readonly models: readonly RuntimeDiscoveredModel[];
} | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (
      val: {
        readonly signedIn: boolean;
        readonly accountLabel?: string;
        readonly models: readonly RuntimeDiscoveredModel[];
      } | null,
    ) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rl.close();
      try {
        child.kill();
      } catch {
        // 忽略退出异常
      }
      resolve(val);
    };

    const child = spawn(
      executable.command,
      [...executable.prefixArgs, "app-server"],
      {
        cwd: os.tmpdir(),
        env,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      },
    );

    const rl = readline.createInterface({ input: child.stdout });
    const timer = setTimeout(() => finish(null), 8_000);
    timer.unref?.();

    let gotModels: readonly RuntimeDiscoveredModel[] | null = null;
    let gotAccount: { signedIn: boolean; label?: string } | null = null;

    const sendRpc = (payload: Record<string, unknown>) => {
      if (child.stdin.writable) {
        child.stdin.write(`${JSON.stringify(payload)}\n`, "utf8");
      }
    };

    const maybeDone = () => {
      if (gotModels !== null && gotAccount !== null) {
        finish({
          signedIn: gotAccount.signedIn,
          ...(gotAccount.label ? { accountLabel: gotAccount.label } : {}),
          models: gotModels,
        });
      }
    };

    child.once("error", () => finish(null));
    child.once("exit", () => finish(null));

    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) return;
      try {
        const msg = JSON.parse(trimmed) as {
          id?: number;
          result?: Record<string, unknown>;
          error?: unknown;
        };
        if (msg.id === 1) {
          if (msg.error) {
            finish(null);
            return;
          }
          sendRpc({ jsonrpc: "2.0", method: "initialized" });
          sendRpc({ jsonrpc: "2.0", id: 2, method: "model/list", params: { limit: 100 } });
          sendRpc({
            jsonrpc: "2.0",
            id: 3,
            method: "account/read",
            params: { refreshToken: false },
          });
        } else if (msg.id === 2) {
          const data = Array.isArray(msg.result?.data)
            ? (msg.result.data as Array<Record<string, unknown>>)
            : [];
          gotModels = data
            .filter((entry) => entry.hidden !== true && typeof entry.id === "string")
            .map((entry) => parseCodexModelCatalogEntry(entry));
          maybeDone();
        } else if (msg.id === 3) {
          const account =
            msg.result?.account && typeof msg.result.account === "object"
              ? (msg.result.account as Record<string, unknown>)
              : null;
          if (account) {
            const plan = typeof account.planType === "string" ? account.planType : "";
            const acctType = typeof account.type === "string" ? account.type : "ChatGPT";
            gotAccount = {
              signedIn: true,
              label: plan ? `${acctType} (${plan})` : acctType,
            };
          } else {
            gotAccount = { signedIn: false };
          }
          maybeDone();
        }
      } catch {
        // 忽略非 JSON 输出
      }
    });

    sendRpc({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        clientInfo: { name: APP_SLUG, title: APP_DISPLAY_NAME, version: "0.1.0" },
        capabilities: { experimentalApi: true },
      },
    });
  });
}

/** 解析 Codex App Server `model/list` 返回的单个模型条目（含真实思考强度档位与推荐默认值） */
export function parseCodexModelCatalogEntry(
  entry: Record<string, unknown>,
): RuntimeDiscoveredModel {
  const id = String(entry.id ?? "");
  const name =
    typeof entry.displayName === "string" && entry.displayName.trim()
      ? entry.displayName.trim()
      : id;

  const rawEfforts = Array.isArray(entry.supportedReasoningEfforts)
    ? entry.supportedReasoningEfforts
    : [];
  const levels: AgentReasoningLevel[] = [];
  const descriptions: Partial<Record<AgentReasoningLevel, string>> = {};

  for (const rawItem of rawEfforts) {
    const rawLevel =
      typeof rawItem === "string"
        ? rawItem
        : rawItem && typeof rawItem === "object"
          ? (rawItem as { reasoningEffort?: unknown }).reasoningEffort
          : undefined;
    const normalized = typeof rawLevel === "string" ? rawLevel.trim().toLowerCase() : "";
    if (!isAgentReasoningLevel(normalized)) continue;
    if (!levels.includes(normalized)) {
      levels.push(normalized);
    }
    if (
      rawItem &&
      typeof rawItem === "object" &&
      typeof (rawItem as { description?: unknown }).description === "string"
    ) {
      const desc = (rawItem as { description: string }).description.trim();
      if (desc) descriptions[normalized] = desc;
    }
  }

  const rawDefault =
    typeof entry.defaultReasoningEffort === "string"
      ? entry.defaultReasoningEffort.trim().toLowerCase()
      : "";
  const defaultReasoningLevel = isAgentReasoningLevel(rawDefault)
    ? rawDefault
    : levels.includes("medium")
      ? "medium"
      : levels[0];

  const finalLevels = levels.length > 0 ? levels : CODEX_FALLBACK_EFFORT_LEVELS;
  const hasDescriptions = Object.keys(descriptions).length > 0;

  return {
    id,
    name,
    reasoningLevels: finalLevels,
    ...(defaultReasoningLevel ? { defaultReasoningLevel } : {}),
    ...(hasDescriptions ? { reasoningLevelDescriptions: descriptions } : {}),
  };
}

async function inspectCandidate(
  id: AgentRuntimeId,
  candidate: CandidateEntry,
  meta: RuntimeCatalogMetadata,
): Promise<DiscoveredExecutable | null> {
  const fileStat = await stat(candidate.filePath).catch(() => null);
  if (!fileStat || !fileStat.isFile()) return null;

  let command = candidate.filePath;
  let prefixArgs: string[] = [];

  // Windows 下安全解析 npm 生成的 .cmd 垫片：提取其指向的原生 .exe 或 .js 脚本，绝不调用 cmd.exe 执行任意批处理
  if (process.platform === "win32" && /\.(?:cmd|bat|ps1)$/iu.test(candidate.filePath)) {
    if (!/\.cmd$/iu.test(candidate.filePath)) {
      return null;
    }
    const shimResolved = await resolveSafeNpmCmdShim(candidate.filePath);
    if (!shimResolved) {
      return null;
    }
    command = shimResolved.command;
    prefixArgs = [...shimResolved.prefixArgs];
  } else if (process.platform !== "win32") {
    const canExec = await access(candidate.filePath, constants.X_OK)
      .then(() => true)
      .catch(() => false);
    if (!canExec) return null;
  }

  const version = await probeCliVersion(
    id,
    candidate.filePath,
    command,
    [...prefixArgs, ...meta.versionArgs],
  );
  if (version === null) {
    return null;
  }

  // OpenCode 要求 2.x 及以上版本
  if (id === "opencode-cli" && version && compareSemverStrings(version, "2.0.0") < 0) {
    return null;
  }

  return {
    command,
    prefixArgs,
    displayPath: candidate.filePath,
    source: candidate.source,
    version,
  };
}

function commonUserBinaryDirs(home = os.homedir()): string[] {
  if (process.platform === "win32") {
    return [
      ...(process.env.APPDATA ? [path.join(process.env.APPDATA, "npm")] : []),
      ...(process.env.LOCALAPPDATA
        ? [
            path.join(process.env.LOCALAPPDATA, "Programs", "claude"),
            // Antigravity CLI 官方 Windows 安装脚本默认目录（%LOCALAPPDATA%\agy\bin）
            path.join(process.env.LOCALAPPDATA, "agy", "bin"),
            path.join(process.env.LOCALAPPDATA, "Microsoft", "WinGet", "Links"),
          ]
        : []),
      path.join(home, ".local", "bin"),
      path.join(home, ".bun", "bin"),
      path.join(home, ".opencode", "bin"),
    ];
  }
  return [
    path.join(home, ".local", "bin"),
    path.join(home, ".claude", "local"),
    path.join(home, ".bun", "bin"),
    path.join(home, ".opencode", "bin"),
    path.join(home, ".npm-global", "bin"),
    path.join(home, ".volta", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
}

function windowsNpmCodexCandidates(
  directory: string,
  source: BinaryDiscoverySource,
): CandidateEntry[] {
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  const target = `${arch === "arm64" ? "aarch64" : "x86_64"}-pc-windows-msvc`;
  const root = path.join(directory, "node_modules", "@openai", "codex");
  const platformPkg = `codex-win32-${arch}`;
  return [
    path.join(root, "node_modules", "@openai", platformPkg),
    path.join(directory, "node_modules", "@openai", platformPkg),
    root,
  ].flatMap((pkgRoot) =>
    ["bin", "codex"].map((folder) => ({
      filePath: path.join(pkgRoot, "vendor", target, folder, "codex.exe"),
      source,
    })),
  );
}

/**
 * 读取 Windows Microsoft Store 已安装的指定包前缀（如 OpenAI.Codex_）的 PackageRootFolder：
 * 普通非特权进程无法直接枚举 WindowsApps 目录，通过 HKCU AppModel 注册表可精确定位真实安装目录。
 */
async function windowsStorePackageRoots(
  packagePrefix: string,
  forceRescan = false,
): Promise<readonly string[]> {
  if (process.platform !== "win32") return [];
  if (!forceRescan && storePackageCache.has(packagePrefix)) {
    return storePackageCache.get(packagePrefix)!;
  }

  const queryPromise = (async (): Promise<readonly string[]> => {
    const subKeys = await queryRegistryLines([WINDOWS_APPMODEL_PACKAGES_REG_KEY], false);
    const matchedKeys = subKeys.filter((key) => {
      const leaf = key.split("\\").pop() ?? "";
      return leaf.startsWith(packagePrefix);
    });
    const folderLists = await Promise.all(
      matchedKeys.map((key) => queryRegistryLines([key, "/v", "PackageRootFolder"], true)),
    );
    return folderLists.flat();
  })().catch(() => [] as readonly string[]);

  storePackageCache.set(packagePrefix, queryPromise);
  void queryPromise.then((items) => {
    if (items.length === 0) {
      storePackageCache.delete(packagePrefix);
    }
  });
  return queryPromise;
}

function queryRegistryLines(args: readonly string[], extractStringValue: boolean): Promise<string[]> {
  return new Promise((resolve) => {
    execFile(
      "reg.exe",
      ["query", ...args],
      { timeout: 8_000, encoding: "utf8", windowsHide: true },
      (err, stdout) => {
        if (err || !stdout) {
          resolve([]);
          return;
        }
        const lines = stdout.split(/\r?\n/u).map((l) => l.trim());
        if (extractStringValue) {
          resolve(
            lines.flatMap((line) => {
              const m = /\bREG_(?:EXPAND_)?SZ\s+(.*)$/iu.exec(line);
              return m?.[1]?.trim() ? [m[1].trim()] : [];
            }),
          );
        } else {
          resolve(lines.filter((line) => /^HKEY_/iu.test(line)));
        }
      },
    );
  });
}

/** 返回 Antigravity CLI 各平台官方默认与内置兜底候选路径（纯函数，便于跨平台单测覆盖） */
export function resolveAntigravityFallbackCandidates(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): readonly CandidateEntry[] {
  if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA?.trim();
    if (!localAppData) return [];
    const joinFn = path.win32.join;
    return [
      // 官方 Windows CLI 安装脚本（install.ps1 / install.cmd）默认路径：%LOCALAPPDATA%\agy\bin\agy.exe
      {
        filePath: joinFn(localAppData, "agy", "bin", "agy.exe"),
        source: "user-local",
      },
      {
        filePath: joinFn(localAppData, "Programs", "Antigravity", "bin", "agy.exe"),
        source: "bundled-app",
      },
    ];
  }
  if (platform === "darwin") {
    return [
      {
        filePath: "/Applications/Antigravity.app/Contents/Resources/app/bin/agy",
        source: "bundled-app",
      },
    ];
  }
  return [];
}

async function collectCandidates(
  id: AgentRuntimeId,
  binaryNames: readonly string[],
  forceRescan = false,
): Promise<readonly CandidateEntry[]> {
  const seen = new Set<string>();
  const out: CandidateEntry[] = [];
  const pushUnique = (filePath: string, source: BinaryDiscoverySource) => {
    const norm = process.platform === "win32" ? filePath.toLowerCase() : filePath;
    if (seen.has(norm)) return;
    seen.add(norm);
    out.push({ filePath, source });
  };

  const isWin = process.platform === "win32";
  const suffixes = isWin ? [".exe", ".cmd"] : [""];

  // 1. 扫描系统 PATH 与异步刷新的 Windows 注册表最新 PATH
  const envPathValue =
    process.env.PATH ??
    Object.entries(process.env).find(([k]) => k.toUpperCase() === "PATH")?.[1] ??
    "";
  const pathDirs = [
    ...envPathValue.split(path.delimiter),
    ...(isWin ? cachedWindowsRegistryPath : []),
  ].filter(Boolean);
  for (const dir of pathDirs) {
    for (const bin of binaryNames) {
      for (const ext of suffixes) {
        pushUnique(path.join(dir, `${bin}${ext}`), "path");
      }
    }
    if (isWin && id === "codex-cli") {
      for (const item of windowsNpmCodexCandidates(dir, "path")) {
        pushUnique(item.filePath, item.source);
      }
    }
  }

  // 2. 扫描常见用户本地安装目录
  for (const dir of commonUserBinaryDirs()) {
    for (const bin of binaryNames) {
      for (const ext of suffixes) {
        pushUnique(path.join(dir, `${bin}${ext}`), "user-local");
      }
    }
    if (isWin && id === "codex-cli") {
      for (const item of windowsNpmCodexCandidates(dir, "user-local")) {
        pushUnique(item.filePath, item.source);
      }
    }
    if (isWin && id === "opencode-cli") {
      for (const pkg of ["@opencode/cli", "opencode-ai"]) {
        pushUnique(path.join(dir, "node_modules", pkg, "bin", "opencode.exe"), "user-local");
      }
    }
  }

  // 3. 针对各 CLI 的官方桌面端与 Microsoft Store 内置安装目录专项扫描
  if (id === "codex-cli") {
    if (isWin) {
      if (process.env.LOCALAPPDATA) {
        const codexBinRoot = path.join(process.env.LOCALAPPDATA, "OpenAI", "Codex", "bin");
        const subEntries = await readdir(codexBinRoot, { withFileTypes: true }).catch(() => []);
        for (const entry of subEntries) {
          if (entry.isDirectory()) {
            pushUnique(path.join(codexBinRoot, entry.name, "codex.exe"), "bundled-app");
          }
        }
        pushUnique(path.join(codexBinRoot, "codex.exe"), "bundled-app");
      }
      // 扫描 Microsoft Store 安装的 OpenAI Codex 桌面端内置二进制（app/resources/codex.exe）
      const storeRoots = await windowsStorePackageRoots("OpenAI.Codex_", forceRescan);
      for (const pkgRoot of storeRoots) {
        pushUnique(path.join(pkgRoot, "app", "resources", "codex.exe"), "bundled-app");
      }
    } else if (process.platform === "darwin") {
      pushUnique(
        "/Applications/Codex.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
        "bundled-app",
      );
      pushUnique(
        "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
        "bundled-app",
      );
    }
  }

  if (id === "antigravity-cli") {
    for (const fallback of resolveAntigravityFallbackCandidates(process.platform, process.env)) {
      pushUnique(fallback.filePath, fallback.source);
    }
  }

  return out;
}

/**
 * 从 npm 标准生成的 .cmd 文件中提取目标原生 .exe 或 .js 脚本（兼容 "%dp0%\..." 与 "%~dp0\..." 两种 npm 垫片写法）
 */
async function resolveSafeNpmCmdShim(
  cmdFilePath: string,
): Promise<{ readonly command: string; readonly prefixArgs: readonly string[] } | null> {
  try {
    const st = await stat(cmdFilePath);
    if (st.size > 8192) return null;
    const content = await readFile(cmdFilePath, "utf8");
    const match = /"%~?dp0%?\\([^"%\r\n]+)"\s+%\*/iu.exec(content);
    if (!match?.[1]) return null;
    const targetFile = path.resolve(path.dirname(cmdFilePath), ...match[1].split("\\"));
    const targetStat = await stat(targetFile).catch(() => null);
    if (!targetStat?.isFile()) return null;

    if (/\.exe$/iu.test(targetFile)) {
      return { command: targetFile, prefixArgs: [] };
    }
    if (/\.(?:c?js|mjs)$/iu.test(targetFile)) {
      return { command: process.execPath, prefixArgs: [targetFile] };
    }
    return null;
  } catch {
    return null;
  }
}

async function probeCliVersion(
  id: AgentRuntimeId,
  displayPath: string,
  command: string,
  args: readonly string[],
): Promise<string | null> {
  try {
    const env = buildAgentProcessEnv(
      id,
      displayPath,
      command === process.execPath ? { ELECTRON_RUN_AS_NODE: "1" } : undefined,
    );
    const { stdout, stderr } = await execFileAsync(command, [...args], {
      env,
      timeout: 8_000,
      windowsHide: true,
    });
    const combined = `${stdout}\n${stderr}`.trim();
    const match = combined.match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/u);
    return match?.[1] ?? (combined.slice(0, 48) || "detected");
  } catch {
    return null;
  }
}

/** 比较两个语义化版本号字符串（支持预发布后缀） */
export function compareSemverStrings(a: string | null, b: string | null): number {
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  const parseNums = (v: string) => {
    const core = v.split("-")[0] ?? "";
    return core.split(".").map((n) => Number.parseInt(n, 10) || 0);
  };
  const pa = parseNums(a);
  const pb = parseNums(b);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return a.localeCompare(b);
}
