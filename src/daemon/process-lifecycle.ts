// 子进程树生命周期跟踪与跨平台可靠销毁工具（兼容 Windows taskkill /t 与 POSIX 进程组信号）
import { spawn, type ChildProcess } from "node:child_process";

/** 当守护进程由桌面主进程托管启动时，向主进程上报游戏预览/构建子进程 PID 以便异常崩溃时兜底清理 */
export function registerProjectProcess(child: ChildProcess): void {
  if (process.env.MEOWA_PROJECT_PROCESS_IPC !== "1" || !process.connected) {
    return;
  }
  const send = (action: "started" | "stopped") => {
    if (child.pid && process.connected) {
      process.send?.(
        { channel: "meowa:project-process", action, pid: child.pid },
        () => {},
      );
    }
  };
  child.once("spawn", () => send("started"));
  child.once("close", () => send("stopped"));
}

/** 向整个子进程树发送温和终止或强制结束信号 */
export async function signalProcessTree(pid: number, force: boolean): Promise<boolean> {
  if (process.platform === "win32") {
    return new Promise<boolean>((resolve, reject) => {
      const killer = spawn("taskkill", ["/pid", String(pid), "/t", ...(force ? ["/f"] : [])], {
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true,
      });
      let reportedSuccess = false;
      killer.stdout.on("data", () => {
        reportedSuccess = true;
      });
      killer.once("error", reject);
      killer.once("close", (code) => resolve(code !== 128 || reportedSuccess));
    });
  }

  try {
    process.kill(-pid, force ? "SIGKILL" : "SIGTERM");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
      try {
        process.kill(pid, force ? "SIGKILL" : "SIGTERM");
      } catch (inner) {
        if ((inner as NodeJS.ErrnoException).code !== "ESRCH") {
          throw inner;
        }
      }
    }
  }
  return true;
}

/** 先优雅等待进程树退出，超时后强制清理全树残留孙进程 */
export async function terminateProjectProcess(child: ChildProcess): Promise<void> {
  if (!child.pid) return;
  if (child.exitCode !== null || child.signalCode !== null) {
    await signalProcessTree(child.pid, true).catch(() => {});
    return;
  }
  const closed = new Promise<void>((resolve) => {
    child.once("close", () => resolve());
  });
  const requested = await signalProcessTree(child.pid, false).catch(() => false);
  const closedGracefully = requested && (await waitForClose(closed, 2500));
  await signalProcessTree(child.pid, true).catch(() => {});
  if (!closedGracefully) {
    await waitForClose(closed, 500);
  }
}

async function waitForClose(closed: Promise<void>, timeoutMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      closed.then(() => true),
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
