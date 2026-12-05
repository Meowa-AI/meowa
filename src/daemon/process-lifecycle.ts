// 子进程树生命周期跟踪与防 PID 复用安全销毁工具（兼容 Windows Job Object / taskkill 与 POSIX 进程组信号）
import { spawn, type ChildProcess } from "node:child_process";

/** 当守护进程由桌面主进程托管启动时，向主进程上报游戏预览/构建子进程 PID 以便异常崩溃时由 Job Object 兜底清理 */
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

/** 向整个活跃子进程树发送温和终止或强制结束信号 */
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

export interface TerminateProjectProcessOptions {
  /** 仅当目标在 Windows 上拥有真实 GUI 顶层窗口时才尝试 WM_CLOSE 温和关闭，无头/控制台进程直接走快速回收防 1.8s 空等 */
  readonly hasGuiWindow?: boolean;
  readonly gracePeriodMs?: number;
}

/**
 * 安全回收子进程树（根治 Windows 无窗口进程空等退化与已退出进程 PID 复用误杀漏洞）：
 * 1. 若进程已退出（exitCode/signalCode !== null），严禁再次按旧 PID 调 taskkill/kill；
 * 2. 先关闭 stdin 触发控制台进程自退短窗口；POSIX 发送 SIGTERM 优雅等待，Windows 仅对带窗口进程尝试温和关闭；
 * 3. 仅当子进程仍未退出时才执行整树强杀（taskkill /t /f 或 -SIGKILL），并等待 close 事件确证句柄释放。
 */
export async function terminateProjectProcess(
  child: ChildProcess,
  options?: TerminateProjectProcessOptions,
): Promise<void> {
  if (!child.pid) return;
  const pid = child.pid;
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }

  const closed = new Promise<void>((resolve) => {
    child.once("close", () => resolve());
  });

  try {
    child.stdin?.end();
  } catch {
    // 忽略已关闭的标准输入流
  }

  // 给响应 EOF 的控制台子进程留出极短自退窗口（80ms）
  if (await waitForClose(closed, 80)) {
    return;
  }

  const graceMs = options?.gracePeriodMs ?? 800;
  if (process.platform !== "win32") {
    if (child.exitCode === null && child.signalCode === null) {
      await signalProcessTree(pid, false).catch(() => false);
      if (await waitForClose(closed, graceMs)) {
        return;
      }
    }
  } else if (options?.hasGuiWindow === true && child.exitCode === null && child.signalCode === null) {
    await signalProcessTree(pid, false).catch(() => false);
    if (await waitForClose(closed, graceMs)) {
      return;
    }
  }

  // 仅当目标进程此刻依然存活时才执行整树强杀，彻底杜绝 PID 被快速复用后误杀无关进程
  if (child.exitCode === null && child.signalCode === null) {
    await signalProcessTree(pid, true).catch(() => {});
    await waitForClose(closed, 1000);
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
