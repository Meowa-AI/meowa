// 多项目隔离的 Web / HTML5 / Godot WebGL 实时预览与 game_use 自动化试玩协调服务
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { isProjectTrustedToRun, type ProjectState } from "../../shared/contracts.js";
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

async function waitForHttpReachable(url: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { method: "GET" });
      if (res.status < 500) return;
    } catch {
      // 继续轮询
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for dev server at ${url}`);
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
): Promise<{ readonly scriptName: "dev" | "start"; readonly runner: string } | null> {
  const pkgPath = path.join(workspaceRoot, "package.json");
  if (!existsSync(pkgPath)) return null;
  try {
    const raw = JSON.parse(await readFile(pkgPath, "utf8")) as {
      scripts?: Record<string, string>;
    };
    const scriptName = raw.scripts?.dev ? "dev" : raw.scripts?.start ? "start" : null;
    if (!scriptName) return null;
    const runner = existsSync(path.join(workspaceRoot, "bun.lock")) ||
      existsSync(path.join(workspaceRoot, "bun.lockb"))
      ? "bun"
      : existsSync(path.join(workspaceRoot, "pnpm-lock.yaml"))
        ? "pnpm"
        : "npm";
    return { scriptName, runner };
  } catch {
    return null;
  }
}

export class WebPreviewManager {
  readonly #sessions = new Map<string, WebPreviewProjectSession>();
  #headlessRunner: HeadlessBrowserPlaytestRunner | null = null;

  /** 允许桌面宿主注册真实 Chromium 离屏渲染试玩驱动（以支持 WebGL 截图与硬件事件） */
  setHeadlessPlaytestRunner(runner: HeadlessBrowserPlaytestRunner | null): void {
    this.#headlessRunner = runner;
  }

  #session(projectId: string): WebPreviewProjectSession {
    let s = this.#sessions.get(projectId);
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
      this.#sessions.set(projectId, s);
    }
    return s;
  }

  #pushDiagnostic(session: WebPreviewProjectSession, diag: WebPreviewDiagnostic): void {
    session.diagnostics.push(diag);
    if (session.diagnostics.length > MAX_WEB_DIAGNOSTICS) {
      session.diagnostics.splice(0, session.diagnostics.length - MAX_WEB_DIAGNOSTICS);
    }
  }

  getStatus(projectId: string): WebPreviewStatus {
    const session = this.#sessions.get(projectId);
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

  getDiagnostics(projectId: string, limit = 80): readonly WebPreviewDiagnostic[] {
    const session = this.#sessions.get(projectId);
    if (!session) return [];
    return session.diagnostics.slice(-Math.max(1, Math.min(MAX_WEB_DIAGNOSTICS, limit)));
  }

  /** 启动或重启项目的 Web / WebGL 预览会话 */
  async startPreview(
    project: ProjectState,
    request: StartWebPreviewRequest = {},
  ): Promise<WebPreviewStatus> {
    await this.stopPreview(project.id);
    const session = this.#session(project.id);
    session.state = "starting";
    session.lastError = undefined;
    const coopCoep = request.coopCoep === true;
    session.coopCoep = coopCoep;

    try {
      const devScript =
        request.preferMode === "static" || request.directory
          ? null
          : await detectPackageJsonDevScript(project.workspacePath);
      const staticRel = detectStaticDirectoryCandidate(project.workspacePath, request.directory);

      // 安全守卫：外部导入/Remix 工程若尚未获得执行脚本信任，仅允许纯静态资源预览，拒绝自动执行 package.json 脚本
      const canRunScripts =
        isProjectTrustedToRun(project) || request.trustUntrustedScripts === true;

      if (devScript && (request.preferMode === "command" || !staticRel || request.preferMode === undefined) && canRunScripts) {
        const port = await allocateFreeLoopbackPort();
        const bin =
          process.platform === "win32" && devScript.runner !== "bun"
            ? `${devScript.runner}.cmd`
            : devScript.runner;
        const args =
          devScript.runner === "bun"
            ? ["run", devScript.scriptName, "--port", String(port), "--host", "127.0.0.1"]
            : ["run", devScript.scriptName, "--", "--port", String(port), "--host", "127.0.0.1"];

        const child = spawn(bin, args, {
          cwd: project.workspacePath,
          env: { ...process.env, PORT: String(port), BROWSER: "none" },
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        });
        registerProjectProcess(child);
        session.devChild = child;

        child.stderr?.on("data", (buf: Buffer) => {
          const text = buf.toString("utf8").trim();
          if (text) {
            this.#pushDiagnostic(session, {
              id: randomUUID(),
              timestampIso: new Date().toISOString(),
              kind: "build",
              message: text.slice(0, 800),
            });
          }
        });

        const upstreamUrl = `http://127.0.0.1:${port}`;
        await waitForHttpReachable(upstreamUrl, 18_000);
        const proxy = await createMeowaPreviewProxy({
          targetUrl: upstreamUrl,
          coopCoep,
          onDiagnostic: (diag) => this.#pushDiagnostic(session, diag),
        });

        session.mode = "command";
        session.servedDirectory = ".";
        session.upstreamUrl = upstreamUrl;
        session.proxy = proxy;
        session.state = "running";
        return this.getStatus(project.id);
      }

      if (staticRel) {
        const targetDir = path.resolve(project.workspacePath, staticRel);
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
        return this.getStatus(project.id);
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
      await this.stopPreview(project.id);
      const failedSession = this.#session(project.id);
      failedSession.state = "error";
      failedSession.lastError = err instanceof Error ? err.message : String(err);
      throw err;
    }
  }

  reloadPreview(projectId: string): WebPreviewStatus {
    const session = this.#sessions.get(projectId);
    session?.proxy?.reload();
    return this.getStatus(projectId);
  }

  async stopPreview(projectId: string): Promise<WebPreviewStatus> {
    const session = this.#sessions.get(projectId);
    if (!session) return this.getStatus(projectId);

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

    return this.getStatus(projectId);
  }

  /**
   * 执行 game_use 自动化试玩校验：
   * 1. 若预览尚未启动则自动拉起；
   * 2. 优先调用已注册的桌面无头 Chromium 渲染驱动（真实截图 + 硬件级事件）；
   * 3. 其次通过预览面板中已挂载的 __meowa_preview_bridge__.js 执行合成交互与 Canvas 截图；
   * 4. 若处于纯无界面测试环境，则执行 HTTP 抓取与基础 DOM 结构冒烟核验。
   */
  async runPlaytest(
    project: ProjectState,
    steps: readonly WebPlaytestStep[],
  ): Promise<WebPlaytestResult> {
    let status = this.getStatus(project.id);
    if (status.state !== "running" || !status.proxyUrl) {
      status = await this.startPreview(project);
    }
    const session = this.#session(project.id);
    const proxyUrl = status.proxyUrl!;
    const knownDiagIds = new Set(session.diagnostics.map((d) => d.id));

    let reply: BridgePlaytestReply;
    if (this.#headlessRunner) {
      reply = await this.#headlessRunner({ proxyUrl, steps });
    } else if (session.proxy?.hasConnectedPage()) {
      reply = await session.proxy.dispatchBridgePlaytest(steps);
    } else {
      // 无头守护进程单测模式下的轻量 HTML 结构自检兜底
      const res = await fetch(proxyUrl);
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
        stepsExecuted: steps.length,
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
    await this.stopPreview(projectId);
    this.#sessions.delete(projectId);
  }

  async dispose(): Promise<void> {
    const ids = [...this.#sessions.keys()];
    await Promise.allSettled(ids.map((id) => this.removeProject(id)));
  }
}
