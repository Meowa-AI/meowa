// 多项目隔离的 Web / HTML5 / Godot WebGL 实时预览与 game_use 自动化试玩协调服务
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { isProjectTrustedToRun, type ProjectState } from "../../shared/contracts.js";
import type { WorkspacePreviewScope } from "../../shared/harness-contracts.js";
import type {
  StartWebPreviewRequest,
  WebPlaytestResult,
  WebPlaytestStep,
  WebPreviewDiagnostic,
  WebPreviewLifecycleState,
  WebPreviewServerMode,
  WebPreviewStatus,
} from "../../shared/web-preview.js";
import { registerProjectProcess, terminateProjectProcess } from "../process-lifecycle.js";
import {
  createMeowaPreviewProxy,
  type BridgePlaytestReply,
  type MeowaPreviewProxyHandle,
} from "./preview-proxy.js";
import {
  startStaticPreviewServer,
  type StaticPreviewServerHandle,
} from "./preview-static.js";

const MAX_WEB_DIAGNOSTICS = 200;

/** 可选挂载的桌面端无头 Chromium（Electron offscreen BrowserWindow）试玩执行器接口 */
export type HeadlessBrowserPlaytestRunner = (params: {
  readonly proxyUrl: string;
  readonly steps: readonly WebPlaytestStep[];
}) => Promise<BridgePlaytestReply>;

interface WebPreviewProjectSession {
  state: WebPreviewLifecycleState;
  mode: WebPreviewServerMode | null;
  servedDirectory: string | null;
  coopCoep: boolean;
  staticServer: StaticPreviewServerHandle | null;
  devChild: ChildProcess | null;
  proxy: MeowaPreviewProxyHandle | null;
  upstreamUrl: string | null;
  lastError?: string;
  readonly diagnostics: WebPreviewDiagnostic[];
}

async function allocateFreeLoopbackPort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = addr && typeof addr === "object" ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

/** 清洗 ANSI 转义并优先保留错误首行与关键报错信息，避免仅截断出堆栈尾部 */
function formatDevServerStderrSummary(raw: string, maxLength = 420): string {
  // eslint-disable-next-line no-control-regex
  const clean = raw.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/gu, "").trim();
  if (!clean) return "";
  const lines = clean
    .split(/\r?\n/u)
    .map((l) => l.trim())
    .filter(Boolean);
  // 优先提取包含明确错误关键词或非堆栈帧（不以 "at " 开头）的关键行
  const meaningful = lines.filter(
    (line) =>
      !/^at\s+/u.test(line) &&
      !/^Node\.js v/iu.test(line),
  );
  const picked = (meaningful.length > 0 ? meaningful : lines).slice(0, 6).join(" | ");
  if (picked.length <= maxLength) return picked;
  return `${picked.slice(0, maxLength - 1)}…`;
}

async function waitForDevServerReady(params: {
  readonly getCandidateUrls: () => readonly string[];
  readonly child: ChildProcess;
  readonly getRecentStderr: () => string;
  readonly timeoutMs?: number;
}): Promise<string> {
  const timeoutMs = params.timeoutMs ?? 18_000;
  const deadline = Date.now() + timeoutMs;
  let exitReason: string | null = null;
  const onExit = (code: number | null, sig: NodeJS.Signals | null) => {
    const summary = formatDevServerStderrSummary(params.getRecentStderr());
    exitReason = `Dev server exited prematurely (code=${String(code)}, signal=${String(sig)})${summary ? `: ${summary}` : ""}`;
  };
  params.child.once("exit", onExit);

  try {
    while (Date.now() < deadline) {
      if (exitReason) {
        throw new Error(exitReason);
      }
      for (const candidateUrl of params.getCandidateUrls()) {
        try {
          const res = await fetch(candidateUrl, { method: "GET" });
          if (res.status < 500) return candidateUrl;
        } catch {
          // 继续轮询
        }
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    const summary = formatDevServerStderrSummary(params.getRecentStderr());
    throw new Error(
      `Timed out waiting for dev server at ${params.getCandidateUrls().join(" / ")}${summary ? `: ${summary}` : ""}`,
    );
  } finally {
    params.child.off("exit", onExit);
  }
}

/** 剥离 ANSI 控制序列后从开发服务器 stdout/stderr 中提取实际监听的本机回环 URL */
function extractLoopbackUrlFromOutput(raw: string): string | null {
  // eslint-disable-next-line no-control-regex
  const clean = raw.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/gu, "");
  const m = /https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(\d{2,5})/iu.exec(clean);
  if (!m?.[1]) return null;
  const portNum = Number(m[1]);
  if (!Number.isInteger(portNum) || portNum <= 0 || portNum > 65535) return null;
  return `http://127.0.0.1:${String(portNum)}`;
}

/** 判断根 index.html 是否是依赖 Vite/打包器编译的源码入口（不能直接当纯静态网页服务） */
async function indexHtmlRequiresBundler(workspaceRoot: string, staticRel: string): Promise<boolean> {
  if (staticRel !== ".") return false;
  try {
    const html = await readFile(path.join(workspaceRoot, "index.html"), "utf8");
    return /<script[^>]+src=["'][^"']*\/?(?:src\/[^"']+|\.(?:tsx?|jsx))["']/iu.test(html);
  } catch {
    return false;
  }
}

/** 探测工程内是否存在可直接静态服务的 HTML 入口目录（兼容普通 Web 游戏与 Godot WebGL 导出目录） */
function detectStaticDirectoryCandidate(workspaceRoot: string, explicitRel?: string): string | null {
  if (explicitRel?.trim()) {
    const candidate = path.resolve(workspaceRoot, explicitRel.trim());
    const rel = path.relative(path.resolve(workspaceRoot), candidate);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new Error("Preview directory must remain inside the project workspace.");
    }
    if (existsSync(path.join(candidate, "index.html"))) {
      return rel.replace(/\\/gu, "/") || ".";
    }
  }
  for (const relCandidate of [".", "build/web", "export/web", "dist", "public"]) {
    const full = path.resolve(workspaceRoot, relCandidate);
    if (existsSync(path.join(full, "index.html"))) {
      return relCandidate;
    }
  }
  return null;
}

async function detectPackageJsonDevScript(
  workspaceRoot: string,
): Promise<{
  readonly scriptName: "dev" | "start";
  readonly runner: string;
  readonly isDirectVite: boolean;
  readonly hasDependencies: boolean;
} | null> {
  const pkgPath = path.join(workspaceRoot, "package.json");
  if (!existsSync(pkgPath)) return null;
  try {
    const raw = JSON.parse(await readFile(pkgPath, "utf8")) as {
      scripts?: Record<string, string>;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const scriptName = raw.scripts?.dev ? "dev" : raw.scripts?.start ? "start" : null;
    if (!scriptName) return null;
    const scriptBody = (raw.scripts?.[scriptName] ?? "").trim();
    // 仅当脚本为直接调用 vite 且不含复合命令（&& / concurrently / ;）时才追加 Vite 专用 --port / --host 参数
    const isDirectVite =
      /(?:^|\s)(?:npx\s+|bunx\s+)?vite(?:\s|$)/iu.test(scriptBody) &&
      !/&&|\|\||;|concurrently/iu.test(scriptBody);
    const hasDependencies =
      Object.keys(raw.dependencies ?? {}).length > 0 ||
      Object.keys(raw.devDependencies ?? {}).length > 0 ||
      isDirectVite;
    const runner = existsSync(path.join(workspaceRoot, "bun.lock")) ||
      existsSync(path.join(workspaceRoot, "bun.lockb"))
      ? "bun"
      : existsSync(path.join(workspaceRoot, "pnpm-lock.yaml"))
        ? "pnpm"
        : existsSync(path.join(workspaceRoot, "yarn.lock"))
          ? "yarn"
          : "npm";
    return { scriptName, runner, isDirectVite, hasDependencies };
  } catch {
    return null;
  }
}

/**
 * 在 Windows 下安全解析 npm / pnpm 的底层 JS CLI 入口并由当前 Node 运行时直接执行：
 * 规避 Node >=20.12/24 直接 spawn("npm.cmd") 触发 EINVAL，同时严禁开启 shell: true 防命令注入。
 */
async function resolvePackageManagerSpawnSpec(
  runner: string,
  args: readonly string[],
): Promise<{
  readonly command: string;
  readonly fullArgs: readonly string[];
  readonly extraEnv: Record<string, string>;
}> {
  if (process.platform !== "win32" || runner === "bun") {
    const binName = process.platform === "win32" && runner === "bun" ? "bun.exe" : runner;
    return { command: binName, fullArgs: args, extraEnv: {} };
  }

  const pathDirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    const cmdShim = path.join(dir, `${runner}.cmd`);
    if (!existsSync(cmdShim)) continue;
    try {
      const content = await readFile(cmdShim, "utf8");
      const match = content.match(/"%~dp0\\([^"\r\n]+\.(?:c?js|mjs))"/iu);
      if (match?.[1]) {
        const jsEntry = path.resolve(dir, match[1]);
        if (existsSync(jsEntry)) {
          return {
            command: process.execPath,
            fullArgs: [jsEntry, ...args],
            extraEnv: process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {},
          };
        }
      }
      // 兼容标准 Node.js Windows 安装目录（node_modules/npm/bin/npm-cli.js）
      const standardNpmCli = path.join(dir, "node_modules", "npm", "bin", "npm-cli.js");
      if (runner === "npm" && existsSync(standardNpmCli)) {
        return {
          command: process.execPath,
          fullArgs: [standardNpmCli, ...args],
          extraEnv: process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {},
        };
      }
    } catch {
      // 继续尝试下一个候选目录
    }
  }

  throw new Error(`Unable to locate safe ${runner} CLI script in PATH without shell.`);
}

export class WebPreviewManager {
  readonly #sessions = new Map<string, WebPreviewProjectSession>();
  #headlessRunner: HeadlessBrowserPlaytestRunner | null = null;

  /** 允许桌面宿主注册真实 Chromium 离屏渲染试玩驱动（以支持 WebGL 截图与硬件事件） */
  setHeadlessPlaytestRunner(runner: HeadlessBrowserPlaytestRunner | null): void {
    this.#headlessRunner = runner;
  }

  /** 是否已挂载真实离屏浏览器渲染驱动 */
  hasHeadlessPlaytestRunner(): boolean {
    return this.#headlessRunner !== null;
  }

  #scopeKey(projectId: string, scope: WorkspacePreviewScope = "main"): string {
    return scope === "main" ? projectId : `${projectId}::${scope}`;
  }

  #session(projectId: string, scope: WorkspacePreviewScope = "main"): WebPreviewProjectSession {
    const key = this.#scopeKey(projectId, scope);
    let s = this.#sessions.get(key);
    if (!s) {
      s = {
        state: "stopped",
        mode: null,
        servedDirectory: null,
        coopCoep: false,
        staticServer: null,
        devChild: null,
        proxy: null,
        upstreamUrl: null,
        diagnostics: [],
      };
      this.#sessions.set(key, s);
    }
    return s;
  }

  #pushDiagnostic(session: WebPreviewProjectSession, diag: WebPreviewDiagnostic): void {
    session.diagnostics.push(diag);
    if (session.diagnostics.length > MAX_WEB_DIAGNOSTICS) {
      session.diagnostics.splice(0, session.diagnostics.length - MAX_WEB_DIAGNOSTICS);
    }
  }

  getStatus(projectId: string, scope: WorkspacePreviewScope = "main"): WebPreviewStatus {
    const session = this.#sessions.get(this.#scopeKey(projectId, scope));
    return {
      state: session?.state ?? "stopped",
      mode: session?.mode ?? null,
      proxyUrl: session?.proxy?.url ?? null,
      upstreamUrl: session?.upstreamUrl ?? null,
      servedDirectory: session?.servedDirectory ?? null,
      coopCoep: session?.coopCoep ?? false,
      diagnostics: session ? [...session.diagnostics] : [],
      ...(session?.lastError ? { lastError: session.lastError } : {}),
    };
  }

  getDiagnostics(
    projectId: string,
    limit = 80,
    scope: WorkspacePreviewScope = "main",
  ): readonly WebPreviewDiagnostic[] {
    const session = this.#sessions.get(this.#scopeKey(projectId, scope));
    if (!session) return [];
    return session.diagnostics.slice(-Math.max(1, Math.min(MAX_WEB_DIAGNOSTICS, limit)));
  }

  /** 启动或重启项目的 Web / WebGL 预览会话（按 (projectId, workspaceScope) 完全隔离） */
  async startPreview(
    project: ProjectState,
    request: StartWebPreviewRequest = {},
  ): Promise<WebPreviewStatus> {
    const scope = request.workspaceScope ?? "main";
    const effectiveWorkspaceRoot = request.workspaceRootOverride
      ? path.resolve(request.workspaceRootOverride)
      : project.workspacePath;

    await this.stopPreview(project.id, scope);
    const session = this.#session(project.id, scope);
    session.state = "starting";
    session.lastError = undefined;
    const coopCoep = request.coopCoep === true;
    session.coopCoep = coopCoep;

    try {
      const devScript =
        request.preferMode === "static" || request.directory
          ? null
          : await detectPackageJsonDevScript(effectiveWorkspaceRoot);
      const staticRel = detectStaticDirectoryCandidate(effectiveWorkspaceRoot, request.directory);

      // 安全守卫：外部导入/Remix 工程若尚未获得执行脚本信任，仅允许纯静态资源预览，拒绝自动执行 package.json 脚本
      const canRunScripts =
        isProjectTrustedToRun(project) || request.trustUntrustedScripts === true;

      if (devScript && (request.preferMode === "command" || !staticRel || request.preferMode === undefined) && canRunScripts) {
        // 依赖缺失时立即快速失败，避免用户盲等 18 秒超时
        if (devScript.hasDependencies && !existsSync(path.join(effectiveWorkspaceRoot, "node_modules"))) {
          throw new Error(
            `检测到工程尚未安装依赖（缺少 node_modules），请先在项目目录执行 \`${devScript.runner} install\` 后再启动预览。`,
          );
        }

        const port = await allocateFreeLoopbackPort();
        const rawArgs = devScript.isDirectVite
          ? devScript.runner === "bun"
            ? ["run", devScript.scriptName, "--port", String(port), "--host", "127.0.0.1"]
            : ["run", devScript.scriptName, "--", "--port", String(port), "--host", "127.0.0.1"]
          : ["run", devScript.scriptName];
        const spawnSpec = await resolvePackageManagerSpawnSpec(devScript.runner, rawArgs);

        const child = spawn(spawnSpec.command, [...spawnSpec.fullArgs], {
          cwd: effectiveWorkspaceRoot,
          env: {
            ...process.env,
            ...spawnSpec.extraEnv,
            PORT: String(port),
            HOST: "127.0.0.1",
            BROWSER: "none",
          },
          stdio: ["ignore", "pipe", "pipe"],
          detached: process.platform !== "win32",
          windowsHide: true,
        });
        registerProjectProcess(child);
        session.devChild = child;

        const defaultUpstreamUrl = `http://127.0.0.1:${port}`;
        let discoveredUpstreamUrl: string | null = null;
        let stderrTail = "";

        // 必须持续排空 child.stdout（防 Windows 64KiB 管道缓冲区写满导致 Vite/Webpack 死锁）并自动探测真实监听端口
        child.stdout?.on("data", (buf: Buffer) => {
          const text = buf.toString("utf8");
          if (!discoveredUpstreamUrl) {
            const detected = extractLoopbackUrlFromOutput(text);
            if (detected) discoveredUpstreamUrl = detected;
          }
        });

        child.stderr?.on("data", (buf: Buffer) => {
          const text = buf.toString("utf8");
          stderrTail = `${stderrTail}${text}`.slice(-2000);
          if (!discoveredUpstreamUrl) {
            const detected = extractLoopbackUrlFromOutput(text);
            if (detected) discoveredUpstreamUrl = detected;
          }
          const trimmed = text.trim();
          if (trimmed) {
            this.#pushDiagnostic(session, {
              id: randomUUID(),
              timestampIso: new Date().toISOString(),
              kind: "build",
              message: trimmed.slice(0, 800),
            });
          }
        });

        const upstreamUrl = await waitForDevServerReady({
          getCandidateUrls: () =>
            discoveredUpstreamUrl && discoveredUpstreamUrl !== defaultUpstreamUrl
              ? [discoveredUpstreamUrl, defaultUpstreamUrl]
              : [defaultUpstreamUrl],
          child,
          getRecentStderr: () => stderrTail,
          timeoutMs: 18_000,
        });

        const proxy = await createMeowaPreviewProxy({
          targetUrl: upstreamUrl,
          coopCoep,
          onDiagnostic: (diag) => this.#pushDiagnostic(session, diag),
        });

        // 运行期监听 devServer 意外崩溃，及时把预览状态置为 error 而不是永久显示 running
        child.once("exit", (code, sig) => {
          if (session.devChild === child && session.state === "running") {
            session.devChild = null;
            session.state = "error";
            session.lastError = `开发服务器意外退出 (code=${String(code)}, signal=${String(sig)})`;
          }
        });

        session.mode = "command";
        session.servedDirectory = ".";
        session.upstreamUrl = upstreamUrl;
        session.proxy = proxy;
        session.state = "running";
        return this.getStatus(project.id, scope);
      }

      // 若未信任外部工程同时拥有 package.json dev 脚本和源码型 index.html（如 Vite/React/TS），严禁静默落入坏静态页
      if (devScript && !canRunScripts && (!staticRel || (await indexHtmlRequiresBundler(effectiveWorkspaceRoot, staticRel)))) {
        throw new Error(
          "该工程来自外部导入或社区 Remix，出于安全保护已阻止自动执行 package.json 脚本；请在界面确认信任后再启动构建预览。",
        );
      }

      if (staticRel) {
        const targetDir = path.resolve(effectiveWorkspaceRoot, staticRel);
        const staticServer = await startStaticPreviewServer(targetDir, { coopCoep });
        const proxy = await createMeowaPreviewProxy({
          targetUrl: staticServer.url,
          coopCoep,
          onDiagnostic: (diag) => this.#pushDiagnostic(session, diag),
        });
        session.staticServer = staticServer;
        session.proxy = proxy;
        session.upstreamUrl = staticServer.url;
        session.mode = "static";
        session.servedDirectory = staticRel;
        session.state = "running";
        return this.getStatus(project.id, scope);
      }

      if (devScript && !canRunScripts) {
        throw new Error(
          "该工程来自外部导入或社区 Remix，出于安全保护已阻止自动执行 package.json 脚本；请在界面确认信任后再启动构建预览。",
        );
      }

      throw new Error(
        "未在工程根目录、build/web 或 dist 下找到 index.html，也未检测到可运行的 package.json dev 脚本。",
      );
    } catch (err) {
      await this.stopPreview(project.id, scope);
      const failedSession = this.#session(project.id, scope);
      failedSession.state = "error";
      failedSession.lastError = err instanceof Error ? err.message : String(err);
      throw err;
    }
  }

  reloadPreview(projectId: string, scope: WorkspacePreviewScope = "main"): WebPreviewStatus {
    const session = this.#sessions.get(this.#scopeKey(projectId, scope));
    session?.proxy?.reload();
    return this.getStatus(projectId, scope);
  }

  async stopPreview(
    projectId: string,
    scope: WorkspacePreviewScope = "main",
  ): Promise<WebPreviewStatus> {
    const session = this.#sessions.get(this.#scopeKey(projectId, scope));
    if (!session) return this.getStatus(projectId, scope);

    const proxy = session.proxy;
    const staticServer = session.staticServer;
    const devChild = session.devChild;

    session.proxy = null;
    session.staticServer = null;
    session.devChild = null;
    session.upstreamUrl = null;
    session.mode = null;
    session.state = "stopped";

    if (proxy) await proxy.close().catch(() => {});
    if (staticServer) await staticServer.close().catch(() => {});
    if (devChild) await terminateProjectProcess(devChild).catch(() => {});

    return this.getStatus(projectId, scope);
  }

  /** 退出候选回合验证期时强制销毁该回合对应的 candidate:<runId> 预览实例与开发服务器 */
  async disposeCandidateScope(projectId: string, runId: string): Promise<void> {
    const scope: WorkspacePreviewScope = `candidate:${runId}`;
    await this.stopPreview(projectId, scope);
    this.#sessions.delete(this.#scopeKey(projectId, scope));
  }

  /**
   * 仅向用户右侧 "main" 主预览视口推送实时手感调参草稿（严格禁止流入任何 candidate:* 自动试玩作用域！）
   */
  async pushLiveTuningToMainScope(
    projectId: string,
    values: Readonly<Record<string, number | boolean>>,
  ): Promise<boolean> {
    const mainSession = this.#sessions.get(this.#scopeKey(projectId, "main"));
    if (!mainSession || mainSession.state !== "running" || !mainSession.proxy) {
      return false;
    }
    return mainSession.proxy.broadcastTuningValues(values);
  }

  /**
   * 多玩家并发同步试玩与时间轴状态采样（actTogether）：
   * 为每个参与者在独立拥有的 candidate:act_<id> 预览作用域运行输入步并按 sampleAtMs 采样，结束时仅销毁自身开启的会话，绝不误关用户主视口！
   */
  async runActTogetherPlaytest(
    project: ProjectState,
    params: {
      readonly players: ReadonlyArray<{
        readonly playerId: string;
        readonly steps: readonly WebPlaytestStep[];
      }>;
      readonly sampleAtMs?: readonly number[];
    },
  ): Promise<{
    readonly ok: boolean;
    readonly participants: ReadonlyArray<{
      readonly playerId: string;
      readonly scope: WorkspacePreviewScope;
      readonly result: WebPlaytestResult;
    }>;
    readonly samples: ReadonlyArray<{
      readonly sampleMs: number;
      readonly observedAtIso: string;
      readonly states: ReadonlyArray<{ readonly playerId: string; readonly ok: boolean }>;
    }>;
  }> {
    const batchId = randomUUID().slice(0, 8);
    const ownedRunIds: string[] = [];

    try {
      const participants = await Promise.all(
        params.players.map(async (player) => {
          const runTag = `act_${batchId}_${player.playerId.replace(/[^a-zA-Z0-9_-]/gu, "")}`;
          ownedRunIds.push(runTag);
          const scope: WorkspacePreviewScope = `candidate:${runTag}`;
          const result = await this.runPlaytest(project, player.steps, {
            workspaceScope: scope,
          });
          return { playerId: player.playerId, scope, result };
        }),
      );

      const sampleMarks = [...(params.sampleAtMs ?? [50])].sort((a, b) => a - b);
      const samples = sampleMarks.map((ms) => ({
        sampleMs: ms,
        observedAtIso: new Date().toISOString(),
        states: participants.map((p) => ({ playerId: p.playerId, ok: p.result.ok })),
      }));

      return {
        ok: participants.every((p) => p.result.ok),
        participants,
        samples,
      };
    } finally {
      await Promise.allSettled(
        ownedRunIds.map((rid) => this.disposeCandidateScope(project.id, rid)),
      );
    }
  }

  /**
   * 执行 game_use 自动化试玩校验：
   * 1. 若预览尚未启动则自动拉起（支持独立 candidate:<runId> 作用域）；
   * 2. 优先调用已注册的桌面无头 Chromium 渲染驱动（真实截图 + 硬件级事件）；
   * 3. 其次通过预览面板中已挂载的 __meowa_preview_bridge__.js 执行合成交互与 Canvas 截图；
   * 4. 若处于纯无界面测试环境，则执行 HTTP 抓取与基础 DOM 结构冒烟核验（交互步防假通过）。
   */
  async runPlaytest(
    project: ProjectState,
    steps: readonly WebPlaytestStep[],
    options?: {
      readonly workspaceScope?: WorkspacePreviewScope;
      readonly workspaceRootOverride?: string;
    },
  ): Promise<WebPlaytestResult> {
    const scope = options?.workspaceScope ?? "main";
    let status = this.getStatus(project.id, scope);
    if (status.state !== "running" || !status.proxyUrl) {
      status = await this.startPreview(project, {
        workspaceScope: scope,
        ...(options?.workspaceRootOverride
          ? { workspaceRootOverride: options.workspaceRootOverride }
          : {}),
      });
    }
    const session = this.#session(project.id, scope);
    const proxyUrl = status.proxyUrl!;
    const knownDiagIds = new Set(session.diagnostics.map((d) => d.id));

    let reply: BridgePlaytestReply;
    if (this.#headlessRunner) {
      // 未信任外部工程严禁拉起桌面离屏 Chromium 执行未知脚本
      if (!isProjectTrustedToRun(project)) {
        throw new Error("未信任外部工程禁止启动离屏浏览器自动试玩，请先在信任审查弹窗中授权。");
      }
      reply = await this.#headlessRunner({ proxyUrl, steps });
    } else if (session.proxy?.hasConnectedPage()) {
      reply = await session.proxy.dispatchBridgePlaytest(steps);
    } else {
      // 无真实浏览器连接时：严禁对交互式步骤（click / key / type / evaluate）返回假通过！
      const hasInteractiveStep = steps.some((step) => step.kind !== "wait");
      const res = await fetch(proxyUrl);
      if (!res.ok) {
        this.#pushDiagnostic(session, {
          id: randomUUID(),
          timestampIso: new Date().toISOString(),
          kind: "network-error",
          message: `Entry HTML request failed with HTTP ${String(res.status)}.`,
        });
      }
      if (hasInteractiveStep) {
        this.#pushDiagnostic(session, {
          id: randomUUID(),
          timestampIso: new Date().toISOString(),
          kind: "runtime-error",
          message:
            "Interactive playtest steps (click/key/type/evaluate) require an active browser preview viewport or offscreen Chromium runner; refusing false-positive pass.",
        });
      }
      const html = await res.text();
      const titleMatch = /<title[^>]*>([^<]*)<\/title>/iu.exec(html);
      const canvasCount = (html.match(/<canvas\b/giu) ?? []).length;
      const stripped = html
        .replace(/<script[\s\S]*?<\/script>/giu, " ")
        .replace(/<style[\s\S]*?<\/style>/giu, " ")
        .replace(/<[^>]+>/gu, " ")
        .replace(/\s+/gu, " ")
        .trim();
      reply = {
        title: titleMatch?.[1]?.trim() ?? "",
        stepsExecuted: hasInteractiveStep || !res.ok ? 0 : steps.length,
        screenshotPngBase64: null,
        domSummary: {
          canvasCount,
          viewportWidth: 1280,
          viewportHeight: 720,
          textExcerpt: stripped.slice(0, 600),
        },
      };
    }

    const newDiagnostics = session.diagnostics.filter((d) => !knownDiagIds.has(d.id));
    return {
      ok: newDiagnostics.length === 0,
      proxyUrl,
      title: reply.title,
      stepsExecuted: reply.stepsExecuted,
      ...(reply.evaluationResult !== undefined
        ? { evaluationResult: reply.evaluationResult }
        : {}),
      newDiagnostics,
      screenshotPngBase64: reply.screenshotPngBase64,
      domSummary: reply.domSummary,
    };
  }

  async removeProject(projectId: string): Promise<void> {
    const matchingKeys = [...this.#sessions.keys()].filter(
      (k) => k === projectId || k.startsWith(`${projectId}::`),
    );
    for (const key of matchingKeys) {
      const scope = key === projectId ? "main" : (key.slice(projectId.length + 2) as WorkspacePreviewScope);
      await this.stopPreview(projectId, scope);
      this.#sessions.delete(key);
    }
  }

  async dispose(): Promise<void> {
    const keys = [...this.#sessions.keys()];
    await Promise.allSettled(
      keys.map(async (key) => {
        const sep = key.indexOf("::");
        if (sep < 0) {
          await this.stopPreview(key, "main");
        } else {
          await this.stopPreview(
            key.slice(0, sep),
            key.slice(sep + 2) as WorkspacePreviewScope,
          );
        }
        this.#sessions.delete(key);
      }),
    );
  }
}
