// 本地守护进程监督器：使用 Electron 内置 Node 运行时启动 Daemon，并通过一次性 stdin 传递高熵随机令牌
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { DEFAULT_DAEMON_HOST, ENV_KEYS } from "../shared/brand.js";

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
  #state: SupervisedDaemonState = {
    status: "stopped",
    generation: 0,
    url: "",
    token: "",
  };
  readonly #listeners = new Set<(state: SupervisedDaemonState) => void>();

  constructor(
    private readonly options: {
      readonly daemonEntryJs: string;
      readonly dataDirectory: string;
      readonly allowedOrigins: readonly string[];
    },
  ) {}

  getState(): SupervisedDaemonState {
    return this.#state;
  }

  onStateChanged(listener: (state: SupervisedDaemonState) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** 启动或重启本地守护进程，动态分配回环空闲端口并等待 IPC 就绪回报 */
  async start(): Promise<SupervisedDaemonState> {
    await this.stop();
    this.#stopping = false;
    const generation = ++this.#generation;
    const token = randomBytes(32).toString("hex");

    this.#updateState({
      status: "starting",
      generation,
      url: "",
      token,
    });

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      // 强制让 Electron 可执行文件退化为标准 Node.js 运行时，不依赖用户本机安装 Node 或 Bun
      ELECTRON_RUN_AS_NODE: "1",
      [ENV_KEYS.daemonHost]: DEFAULT_DAEMON_HOST,
      [ENV_KEYS.daemonPort]: "0",
      [ENV_KEYS.daemonTokenStdin]: "1",
      [ENV_KEYS.dataDir]: this.options.dataDirectory,
      [ENV_KEYS.allowedOrigins]: this.options.allowedOrigins.join(","),
    };
    delete env[ENV_KEYS.daemonToken];

    const child = spawn(process.execPath, [this.options.daemonEntryJs], {
      env,
      stdio: ["pipe", "inherit", "inherit", "ipc"],
      windowsHide: true,
    });
    this.#child = child;

    // 通过一次性标准输入写入随机主访问令牌并立即关闭输入流
    child.stdin?.write(token, "utf8");
    child.stdin?.end();

    const boundUrl = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error("等待本地守护进程启动超时 (15s)"));
      }, 15_000);

      const onMessage = (msg: unknown) => {
        if (
          msg &&
          typeof msg === "object" &&
          (msg as { channel?: unknown }).channel === "meowa:daemon-listening" &&
          typeof (msg as { url?: unknown }).url === "string"
        ) {
          clearTimeout(timeout);
          child.off("exit", onExitBeforeReady);
          resolve((msg as { url: string }).url);
        }
      };

      const onExitBeforeReady = (code: number | null) => {
        clearTimeout(timeout);
        child.off("message", onMessage);
        reject(new Error(`守护进程在就绪前退出 (code=${String(code)})`));
      };

      child.on("message", onMessage);
      child.once("exit", onExitBeforeReady);
    });

    child.once("exit", (code) => {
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

  /** 优雅通知本地守护进程退出并回收子进程 */
  async stop(): Promise<void> {
    this.#stopping = true;
    const child = this.#child;
    this.#child = undefined;
    if (!child || child.exitCode !== null) return;

    await new Promise<void>((resolve) => {
      const forceKillTimer = setTimeout(() => {
        child.kill("SIGKILL");
        resolve();
      }, 4_000);

      child.once("exit", () => {
        clearTimeout(forceKillTimer);
        resolve();
      });

      if (child.connected) {
        child.send({ channel: "meowa:shutdown" });
      } else {
        child.kill("SIGTERM");
      }
    });
  }

  #updateState(next: SupervisedDaemonState): void {
    this.#state = next;
    for (const listener of this.#listeners) {
      listener(next);
    }
  }
}
