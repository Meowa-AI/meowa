// 本地守护进程监督器：使用 Electron 内置 Node 运行时启动 Daemon，并通过一次性 stdin 传递高熵随机令牌
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { signalProcessTree } from "../daemon/process-lifecycle.js";
import { signElectronDeleteTicket } from "../daemon/workspace/project-lifecycle-service.js";
import type {
  DaemonOffscreenPlaytestIpcRequest,
  DaemonOffscreenPlaytestIpcResponse,
} from "../daemon/infra/offscreen-runner-client.js";
import type {
  DaemonNetworkProxyApplyIpcNotice,
  DaemonSystemProxyIpcRequest,
  DaemonSystemProxyIpcResponse,
} from "../daemon/infra/system-proxy-resolver.js";
import type { HeadlessBrowserPlaytestRunner } from "../daemon/web-preview/web-preview-service.js";
import { DEFAULT_DAEMON_HOST, ENV_KEYS } from "../shared/brand.js";
import type {
  CredentialVaultProvider,
  DaemonVaultIpcRequest,
  DaemonVaultIpcResponse,
} from "../shared/credential-vault.js";
import type { EffectiveNetworkProxy } from "../shared/network-settings.js";
import type { DesktopRollingLogger } from "./desktop-logger.js";

export interface SupervisedDaemonState {
  readonly status: "starting" | "ready" | "stopped" | "crashed";
  readonly generation: number;
  readonly url: string;
  readonly token: string;
  readonly error?: string;
}

export class DaemonSupervisor {
  #child?: ChildProcess;
  #generation = 0;
  #stopping = false;
  #startInFlight?: Promise<SupervisedDaemonState>;
  #deleteTicketSecret = "";
  #state: SupervisedDaemonState = {
    status: "stopped",
    generation: 0,
    url: "",
    token: "",
  };
  readonly #listeners = new Set<(state: SupervisedDaemonState) => void>();
  readonly #trackedProjectPids = new Set<number>();

  constructor(
    private readonly options: {
      readonly daemonEntryJs: string;
      readonly dataDirectory: string;
      readonly allowedOrigins: readonly string[];
      readonly extraEnv?: Readonly<Record<string, string>>;
      /** 每次启动或重启守护进程前动态解析额外环境变量（例如最新操作系统代理快照） */
      readonly resolveExtraEnv?: () =>
        | Promise<Readonly<Record<string, string>>>
        | Readonly<Record<string, string>>;
      readonly vault?: CredentialVaultProvider;
      readonly offscreenPlaytestRunner?: HeadlessBrowserPlaytestRunner;
      /** Electron 主进程实时系统代理探测回调（走独立 system-proxy Session） */
      readonly resolveSystemProxy?: () => Promise<string>;
      /** 守护进程热更新网络代理后同步通知桌面主进程更新窗口 Session */
      readonly onNetworkProxyApplied?: (proxy: EffectiveNetworkProxy) => Promise<void> | void;
      /** 本地滚动日志记录器（将 Daemon stdout/stderr 脱敏写入磁盘，避免 Windows GUI 子系统丢失日志） */
      readonly logger?: DesktopRollingLogger;
      /** 是否将守护进程输出同步镜像到父进程控制台（默认仅非打包开发态开启） */
      readonly mirrorConsole?: boolean;
      /** 将受管工作区目录移入操作系统回收站的宿主回调（经 Electron shell.trashItem 执行） */
      readonly trashDirectory?: (realDirPath: string) => Promise<void>;
    },
  ) {}

  /** 由主进程在用户点击原生确认对话框后签发绑定单个项目的 60 秒一次性删除票据 */
  mintProjectDeleteTicket(params: {
    readonly projectId: string;
    readonly deleteCloud: boolean;
    readonly moveLocalToTrash: boolean;
  }): string {
    if (!this.#deleteTicketSecret) {
      throw new Error("守护进程删除票据密钥尚未初始化");
    }
    return signElectronDeleteTicket({
      secret: this.#deleteTicketSecret,
      projectId: params.projectId,
      deleteCloud: params.deleteCloud,
      moveLocalToTrash: params.moveLocalToTrash,
    });
  }

  getState(): SupervisedDaemonState {
    return this.#state;
  }

  onStateChanged(listener: (state: SupervisedDaemonState) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** 启动或重启本地守护进程，动态分配回环空闲端口并等待 IPC 就绪回报（并发调用自动串行排队） */
  async start(): Promise<SupervisedDaemonState> {
    const previous = this.#startInFlight;
    const current = (async () => {
      if (previous) {
        await previous.catch(() => undefined);
      }
      return this.#startInternal();
    })();
    this.#startInFlight = current;
    try {
      return await current;
    } finally {
      if (this.#startInFlight === current) {
        this.#startInFlight = undefined;
      }
    }
  }

  /** 内部启动实现：先回收旧实例再拉起新守护进程，超时或提前退出时保证回收子进程树 */
  async #startInternal(): Promise<SupervisedDaemonState> {
    await this.stop();
    this.#stopping = false;
    const generation = ++this.#generation;
    const token = randomBytes(32).toString("hex");
    const deleteTicketSecret = randomBytes(32).toString("hex");
    this.#deleteTicketSecret = deleteTicketSecret;

    this.#updateState({
      status: "starting",
      generation,
      url: "",
      token,
    });

    const electronRes = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
    const packagedResourcesDir =
      electronRes && existsSync(path.join(electronRes, "templates")) ? electronRes : undefined;

    const dynamicExtraEnv = this.options.resolveExtraEnv
      ? await this.options.resolveExtraEnv()
      : {};

    // 若等待环境解析期间外部已调用 stop()，立刻中止拉起避免泄露孤儿进程
    if (this.#stopping) {
      throw new Error("守护进程启动已被取消");
    }

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...(this.options.extraEnv ?? {}),
      ...dynamicExtraEnv,
      // 强制让 Electron 可执行文件退化为标准 Node.js 运行时，不依赖用户本机安装 Node 或 Bun
      ELECTRON_RUN_AS_NODE: "1",
      // 开启子进程 PID 上报以便守护进程异常退出时由主进程兜底回收全树残留孙进程
      MEOWA_PROJECT_PROCESS_IPC: "1",
      ...(packagedResourcesDir ? { MEOWA_RESOURCES_DIR: packagedResourcesDir } : {}),
      // 显式声明父进程已挂载 safeStorage 凭据代理 IPC 通道（避免与 Vitest 等测试池的内部 process.send 冲突）
      ...(this.options.vault ? { MEOWA_VAULT_IPC: "1" } : {}),
      ...(this.options.offscreenPlaytestRunner ? { MEOWA_OFFSCREEN_WEB_IPC: "1" } : {}),
      ...(this.options.resolveSystemProxy ? { [ENV_KEYS.systemProxyIpc]: "1" } : {}),
      ...(this.options.trashDirectory ? { MEOWA_TRASH_IPC: "1" } : {}),
      [ENV_KEYS.deleteTicketSecret]: deleteTicketSecret,
      [ENV_KEYS.daemonHost]: DEFAULT_DAEMON_HOST,
      [ENV_KEYS.daemonPort]: "0",
      [ENV_KEYS.daemonTokenStdin]: "1",
      [ENV_KEYS.dataDir]: this.options.dataDirectory,
      [ENV_KEYS.allowedOrigins]: this.options.allowedOrigins.join(","),
    };
    delete env[ENV_KEYS.daemonToken];

    const child = spawn(process.execPath, [this.options.daemonEntryJs], {
      env,
      stdio: ["pipe", "pipe", "pipe", "ipc"],
      windowsHide: true,
    });
    this.#child = child;

    // 将守护进程 stdout/stderr 脱敏落盘至本地滚动日志，开发态同步透传控制台
    const mirrorConsole = this.options.mirrorConsole !== false;
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      this.options.logger?.writeRawChunk("INFO", chunk);
      if (mirrorConsole) process.stdout.write(chunk);
    });
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      this.options.logger?.writeRawChunk("ERROR", chunk);
      if (mirrorConsole) process.stderr.write(chunk);
    });

    // 通过一次性标准输入写入随机主访问令牌并立即关闭输入流
    child.stdin?.write(token, "utf8");
    child.stdin?.end();

    // 注册持续存活的凭据代理 IPC 与预览/构建子进程 PID 追踪通道
    child.on("message", (msg: unknown) => {
      if (!msg || typeof msg !== "object") return;
      const rec = msg as Record<string, unknown>;

      if (rec.channel === "meowa:project-process" && typeof rec.pid === "number") {
        if (rec.action === "started") {
          this.#trackedProjectPids.add(rec.pid);
        } else if (rec.action === "stopped") {
          this.#trackedProjectPids.delete(rec.pid);
        }
        return;
      }

      if (rec.channel === "meowa:vault-op" && typeof rec.requestId === "string") {
        void this.#handleVaultIpcRequest(child, msg as DaemonVaultIpcRequest);
        return;
      }

      if (rec.channel === "meowa:offscreen-playtest" && typeof rec.requestId === "string") {
        void this.#handleOffscreenPlaytestRequest(child, msg as DaemonOffscreenPlaytestIpcRequest);
        return;
      }

      if (
        rec.channel === "meowa:system-proxy:resolve" &&
        typeof rec.id === "string" &&
        rec.id.length <= 100
      ) {
        void this.#handleSystemProxyRequest(child, msg as DaemonSystemProxyIpcRequest);
        return;
      }

      if (rec.channel === "meowa:network-proxy:apply" && rec.proxy && typeof rec.proxy === "object") {
        const notice = msg as DaemonNetworkProxyApplyIpcNotice;
        void Promise.resolve(this.options.onNetworkProxyApplied?.(notice.proxy)).catch(() => undefined);
        return;
      }

      if (
        rec.channel === "meowa:trash-dir" &&
        typeof rec.requestId === "string" &&
        typeof rec.targetPath === "string"
      ) {
        void this.#handleTrashDirectoryRequest(child, rec.requestId, rec.targetPath);
      }
    });

    let boundUrl: string;
    try {
      boundUrl = await new Promise<string>((resolve, reject) => {
        const onMessage = (msg: unknown) => {
          if (
            msg &&
            typeof msg === "object" &&
            (msg as { channel?: unknown }).channel === "meowa:daemon-listening" &&
            typeof (msg as { url?: unknown }).url === "string"
          ) {
            clearTimeout(timeout);
            // 就绪后及时摘除一次性监听，避免常驻驻留内存
            child.off("message", onMessage);
            child.off("exit", onExitBeforeReady);
            resolve((msg as { url: string }).url);
          }
        };

        const onExitBeforeReady = (code: number | null) => {
          clearTimeout(timeout);
          child.off("message", onMessage);
          reject(new Error(`守护进程在就绪前退出 (code=${String(code)})`));
        };

        const timeout = setTimeout(() => {
          child.off("message", onMessage);
          child.off("exit", onExitBeforeReady);
          reject(new Error("等待本地守护进程启动超时 (15s)"));
        }, 15_000);

        child.on("message", onMessage);
        child.once("exit", onExitBeforeReady);
      });
    } catch (error) {
      // 启动超时或异常失败时立即强杀并回收子进程树，杜绝孤儿 Daemon 残留
      if (this.#child === child) {
        this.#child = undefined;
      }
      if (child.exitCode === null && child.signalCode === null) {
        if (child.pid) {
          await signalProcessTree(child.pid, true).catch(() => {
            child.kill("SIGKILL");
          });
        } else {
          child.kill("SIGKILL");
        }
      }
      this.options.logger?.flushRaw();
      await this.#reapTrackedProjectProcesses();
      throw error;
    }

    child.once("exit", (code) => {
      this.options.logger?.flushRaw();
      void this.#reapTrackedProjectProcesses();
      if (this.#stopping || this.#child !== child) return;
      this.#updateState({
        status: "crashed",
        generation,
        url: boundUrl,
        token,
        error: `守护进程意外退出 (code=${String(code)})`,
      });
    });

    const readyState: SupervisedDaemonState = {
      status: "ready",
      generation,
      url: boundUrl,
      token,
    };
    this.#updateState(readyState);
    return readyState;
  }

  /** 优雅通知本地守护进程退出并回收整个子进程树 */
  async stop(): Promise<void> {
    this.#stopping = true;
    const child = this.#child;
    this.#child = undefined;
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      this.options.logger?.flushRaw();
      await this.#reapTrackedProjectProcesses();
      return;
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(forceKillTimer);
        resolve();
      };

      const forceKillTimer = setTimeout(() => {
        // 超时后强杀整棵子进程树并短暂等待句柄释放，避免直接 resolve 留存孤儿进程
        const killPromise = child.pid
          ? signalProcessTree(child.pid, true).catch(() => {
              child.kill("SIGKILL");
            })
          : Promise.resolve().then(() => {
              child.kill("SIGKILL");
            });
        void killPromise.finally(() => {
          const finalGuard = setTimeout(done, 800);
          finalGuard.unref?.();
        });
      }, 4_000);

      child.once("exit", done);

      if (child.connected) {
        child.send({ channel: "meowa:shutdown" });
      } else {
        child.kill("SIGTERM");
      }
    });
    this.options.logger?.flushRaw();
    await this.#reapTrackedProjectProcesses();
  }

  /** 处理来自本地守护进程的 safeStorage 凭据读写删除请求 */
  async #handleVaultIpcRequest(
    child: ChildProcess,
    req: DaemonVaultIpcRequest,
  ): Promise<void> {
    const reply = (res: Omit<DaemonVaultIpcResponse, "channel" | "requestId">) => {
      if (child.connected && child.send) {
        child.send({
          channel: "meowa:vault-reply",
          requestId: req.requestId,
          ...res,
        } satisfies DaemonVaultIpcResponse);
      }
    };

    if (!this.options.vault) {
      reply({ ok: false, error: "桌面主进程尚未挂载 safeStorage 凭据保险箱" });
      return;
    }

    try {
      if (req.op === "save") {
        await this.options.vault.saveSecret(req.key, req.secret ?? "");
        reply({ ok: true, value: null });
      } else if (req.op === "read") {
        const val = await this.options.vault.readSecret(req.key);
        reply({ ok: true, value: val });
      } else if (req.op === "delete") {
        await this.options.vault.deleteSecret(req.key);
        reply({ ok: true, value: null });
      } else {
        reply({ ok: false, error: "未知凭据保险箱操作类型" });
      }
    } catch (err) {
      reply({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** 处理来自本地守护进程的沙箱离屏 Chromium 试玩与像素抓取请求 */
  async #handleOffscreenPlaytestRequest(
    child: ChildProcess,
    req: DaemonOffscreenPlaytestIpcRequest,
  ): Promise<void> {
    const reply = (
      res: Omit<DaemonOffscreenPlaytestIpcResponse, "channel" | "requestId">,
    ) => {
      if (child.connected && child.send) {
        child.send({
          channel: "meowa:offscreen-playtest-reply",
          requestId: req.requestId,
          ...res,
        } satisfies DaemonOffscreenPlaytestIpcResponse);
      }
    };

    if (!this.options.offscreenPlaytestRunner) {
      reply({ ok: false, error: "桌面宿主尚未挂载离屏 Chromium 试玩执行器" });
      return;
    }

    try {
      const outcome = await this.options.offscreenPlaytestRunner({
        proxyUrl: req.proxyUrl,
        steps: req.steps,
      });
      reply({ ok: true, reply: outcome });
    } catch (err) {
      reply({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** 处理来自本地守护进程的实时系统代理探测请求（走 Electron 独立系统代理 Session） */
  async #handleSystemProxyRequest(
    child: ChildProcess,
    req: DaemonSystemProxyIpcRequest,
  ): Promise<void> {
    const reply = (res: Omit<DaemonSystemProxyIpcResponse, "channel" | "id">) => {
      if (child.connected && child.send) {
        child.send(
          {
            channel: "meowa:system-proxy:result",
            id: req.id,
            ...res,
          } satisfies DaemonSystemProxyIpcResponse,
          () => {
            // 忽略子进程关闭瞬间产生的发送异常
          },
        );
      }
    };

    if (!this.options.resolveSystemProxy) {
      reply({ error: "桌面宿主尚未启用系统代理探测通道" });
      return;
    }

    try {
      const result = await this.options.resolveSystemProxy();
      reply({ result });
    } catch {
      reply({ error: "无法探测操作系统代理配置，请检查系统网络设置" });
    }
  }

  /** 处理来自本地守护进程的受管工作区移入操作系统回收站请求 */
  async #handleTrashDirectoryRequest(
    child: ChildProcess,
    requestId: string,
    targetPath: string,
  ): Promise<void> {
    const reply = (payload: { readonly ok: boolean; readonly error?: string }) => {
      if (child.connected && child.send) {
        child.send({
          channel: "meowa:trash-dir-reply",
          requestId,
          ...payload,
        });
      }
    };
    if (!this.options.trashDirectory) {
      reply({ ok: false, error: "桌面主进程未挂载回收站通道" });
      return;
    }
    try {
      await this.options.trashDirectory(targetPath);
      reply({ ok: true });
    } catch (err) {
      reply({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  }

  /** 兜底强杀所有守护进程登记过但尚未退出的游戏预览与构建孙进程树 */
  async #reapTrackedProjectProcesses(): Promise<void> {
    const pids = [...this.#trackedProjectPids];
    this.#trackedProjectPids.clear();
    await Promise.allSettled(pids.map((pid) => signalProcessTree(pid, true)));
  }

  #updateState(next: SupervisedDaemonState): void {
    this.#state = next;
    for (const listener of this.#listeners) {
      listener(next);
    }
  }
}
