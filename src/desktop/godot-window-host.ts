// Windows 原生双层 HWND 嵌入宿主管理器（优先直连预编译 meowa-win32-host.exe，秒级 <25ms 启动，零 PowerShell 冷启动开销）
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserWindow } from "electron";
import type { GodotNativeWindowLayout } from "../shared/godot.js";

/** 从 Electron BrowserWindow.getNativeWindowHandle() 返回的小端字节序 Buffer 中提取 Win32 HWND 整数 */
export function readWin32HwndFromBuffer(handleBuffer: Buffer): number {
  if (handleBuffer.byteLength >= 8) {
    return Number(handleBuffer.readBigUInt64LE(0));
  }
  if (handleBuffer.byteLength >= 4) {
    return handleBuffer.readUInt32LE(0);
  }
  return 0;
}

/**
 * 将视口 CSS 逻辑像素矩形换算为 Win32 客户区物理像素矩形（自适应 125%/150%/200% DPI 缩放）。
 * 与 MeowaWin32Host.cs 的 SyncSlotScreenPosition 保持同一算法：
 * Electron 在 Windows 上把菜单栏绘制在客户区内部顶端，网页 innerHeight 不含菜单栏，
 * 因此只用横向求缩放，并把客户区多出的高度作为顶部内嵌偏移，避免嵌入窗口上移遮挡 UI。
 */
export function mapViewportBoundsToClientPhysical(
  layout: GodotNativeWindowLayout,
  clientPhysicalSize: { readonly width: number; readonly height: number },
): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } {
  const vpW = Math.max(1, layout.viewportWidth);
  const vpH = Math.max(1, layout.viewportHeight);
  const scale = clientPhysicalSize.width / vpW;
  // 客户区高度减去网页内容物理高度 = 菜单栏等顶部内嵌高度
  const topInset = Math.max(0, clientPhysicalSize.height - Math.round(vpH * scale));
  const left = Math.max(0, Math.round(layout.bounds.x * scale));
  const top = Math.max(0, Math.round(topInset + layout.bounds.y * scale));
  const right = Math.min(
    clientPhysicalSize.width,
    Math.round((layout.bounds.x + layout.bounds.width) * scale),
  );
  const bottom = Math.min(
    clientPhysicalSize.height,
    Math.round(topInset + (layout.bounds.y + layout.bounds.height) * scale),
  );
  return {
    x: left,
    y: top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

export interface Win32EmbedBackend {
  attach(params: {
    readonly slotKey: string;
    readonly parentHwnd: number;
    readonly pid: number;
    readonly windowHandle: number;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly visible: boolean;
    readonly viewportWidth: number;
    readonly viewportHeight: number;
  }): Promise<boolean>;
  layout(params: {
    readonly slotKey: string;
    readonly parentHwnd: number;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly visible: boolean;
    readonly viewportWidth: number;
    readonly viewportHeight: number;
  }): Promise<void>;
  focusChild?(slotKey: string): Promise<void>;
  focusParent?(parentHwnd: number): Promise<void>;
  detach(slotKey: string): Promise<void>;
  dispose(): void;
}

function resolvePrecompiledWin32HostExe(): string | null {
  const desktopDir = path.dirname(fileURLToPath(import.meta.url));
  const electronRes = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const candidates = [
    electronRes ? path.join(electronRes, "win32-host", "meowa-win32-host.exe") : null,
    path.resolve(desktopDir, "../../resources/win32-host/meowa-win32-host.exe"),
  ].filter((p): p is string => Boolean(p));
  return candidates.find((p) => existsSync(p)) ?? null;
}

class NativeExeWin32EmbedBackend implements Win32EmbedBackend {
  readonly #exePath: string;
  #proc: ChildProcessWithoutNullStreams | null = null;
  #readyPromise: Promise<void> | null = null;
  #reqCounter = 0;
  readonly #pending = new Map<string, (ok: boolean) => void>();
  #stdoutRemainder = "";
  #disposed = false;

  constructor(exePath: string) {
    this.#exePath = exePath;
  }

  async #ensureProcess(): Promise<ChildProcessWithoutNullStreams> {
    if (this.#disposed) {
      throw new Error("Win32 embed host has been disposed.");
    }
    if (this.#proc && this.#readyPromise) {
      await this.#readyPromise;
      if (this.#proc) return this.#proc;
    }

    const child = spawn(this.#exePath, [], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.#proc = child;
    this.#stdoutRemainder = "";

    this.#readyPromise = new Promise<void>((resolve, reject) => {
      let settled = false;
      const onLine = (line: string) => {
        if (!settled && line === "BRIDGE_READY") {
          settled = true;
          resolve();
          return;
        }
        if (line.startsWith("REPLY:")) {
          const parts = line.split(":");
          const id = parts[1] ?? "";
          const ok = parts[2] === "true";
          const waiter = this.#pending.get(id);
          if (waiter) {
            this.#pending.delete(id);
            waiter(ok);
          }
        }
      };

      child.stdout.on("data", (chunk: Buffer) => {
        this.#stdoutRemainder += chunk.toString("utf8");
        const lines = this.#stdoutRemainder.split(/\r?\n/u);
        this.#stdoutRemainder = lines.pop() ?? "";
        for (const rawLine of lines) {
          const trimmed = rawLine.trim();
          if (trimmed) onLine(trimmed);
        }
      });

      child.on("close", () => {
        if (this.#proc === child) {
          this.#proc = null;
          this.#readyPromise = null;
        }
        if (!settled) {
          settled = true;
          reject(new Error("meowa-win32-host.exe exited before ready."));
        }
        for (const waiter of this.#pending.values()) {
          waiter(false);
        }
        this.#pending.clear();
      });

      child.on("error", (err) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
    });

    await this.#readyPromise;
    return child;
  }

  async #callTabLine(fields: readonly (string | number)[], timeoutMs = 4500): Promise<boolean> {
    const proc = await this.#ensureProcess();
    this.#reqCounter += 1;
    const id = String(this.#reqCounter);
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        resolve(false);
      }, timeoutMs);
      this.#pending.set(id, (ok) => {
        clearTimeout(timer);
        resolve(ok);
      });
      const sanitized = fields.map((f) => String(f).replace(/[\t\r\n]/gu, "_"));
      proc.stdin.write(`${id}\t${sanitized.join("\t")}\n`);
    });
  }

  async attach(params: Parameters<Win32EmbedBackend["attach"]>[0]): Promise<boolean> {
    return this.#callTabLine(
      [
        "attach",
        params.slotKey,
        params.parentHwnd,
        params.pid,
        params.windowHandle,
        params.x,
        params.y,
        params.width,
        params.height,
        params.visible ? 1 : 0,
        params.viewportWidth,
        params.viewportHeight,
      ],
      4500,
    );
  }

  async layout(params: Parameters<Win32EmbedBackend["layout"]>[0]): Promise<void> {
    await this.#callTabLine(
      [
        "layout",
        params.slotKey,
        params.parentHwnd,
        params.x,
        params.y,
        params.width,
        params.height,
        params.visible ? 1 : 0,
        params.viewportWidth,
        params.viewportHeight,
      ],
      1500,
    );
  }

  async focusChild(slotKey: string): Promise<void> {
    await this.#callTabLine(["focusChild", slotKey], 1500);
  }

  async focusParent(parentHwnd: number): Promise<void> {
    await this.#callTabLine(["focusParent", parentHwnd], 1500);
  }

  async detach(slotKey: string): Promise<void> {
    if (!this.#proc) return;
    await this.#callTabLine(["detach", slotKey], 1500);
  }

  dispose(): void {
    this.#disposed = true;
    const proc = this.#proc;
    this.#proc = null;
    this.#readyPromise = null;
    for (const waiter of this.#pending.values()) {
      waiter(false);
    }
    this.#pending.clear();
    if (proc) {
      try {
        proc.stdin.write("QUIT\n");
        proc.stdin.end();
      } catch {
        proc.kill();
      }
    }
  }
}

interface AttachedSlot {
  readonly projectId: string;
  attachment: string;
  window: BrowserWindow;
  parentHwnd: number;
  pid: number;
  windowHandle: number;
  layout: GodotNativeWindowLayout;
}

/** Electron 主进程级 Godot 原生 HWND 窗口挂载协调器 */
export class GodotNativeWindowHost {
  readonly supported: boolean;
  readonly #backend: Win32EmbedBackend | null;
  readonly #slots = new Map<string, AttachedSlot>();

  constructor(options?: {
    readonly platform?: NodeJS.Platform;
    readonly backend?: Win32EmbedBackend;
  }) {
    const platform = options?.platform ?? process.platform;
    if (options?.backend) {
      this.supported = platform === "win32";
      this.#backend = this.supported ? options.backend : null;
      return;
    }
    const exePath = platform === "win32" ? resolvePrecompiledWin32HostExe() : null;
    this.supported = Boolean(exePath);
    this.#backend = exePath ? new NativeExeWin32EmbedBackend(exePath) : null;
  }

  async attach(
    projectId: string,
    attachment: string,
    window: BrowserWindow,
    target: { readonly pid: number; readonly windowHandle?: number | null },
    layout: GodotNativeWindowLayout,
  ): Promise<boolean> {
    if (
      !this.#backend ||
      window.isDestroyed() ||
      !Number.isInteger(target.pid) ||
      target.pid <= 0
    ) {
      return false;
    }
    const parentHwnd = readWin32HwndFromBuffer(window.getNativeWindowHandle());
    if (!parentHwnd) return false;

    const effectiveVisible = layout.visible && window.isVisible() && !window.isMinimized();
    const slot: AttachedSlot = {
      projectId,
      attachment,
      window,
      parentHwnd,
      pid: target.pid,
      windowHandle:
        typeof target.windowHandle === "number" && target.windowHandle > 0
          ? target.windowHandle
          : 0,
      layout,
    };
    this.#slots.set(projectId, slot);

    const ok = await this.#backend.attach({
      slotKey: projectId,
      parentHwnd,
      pid: target.pid,
      windowHandle: slot.windowHandle,
      x: layout.bounds.x,
      y: layout.bounds.y,
      width: layout.bounds.width,
      height: layout.bounds.height,
      visible: effectiveVisible,
      viewportWidth: layout.viewportWidth,
      viewportHeight: layout.viewportHeight,
    });
    if (!ok && this.#slots.get(projectId)?.attachment === attachment) {
      this.#slots.delete(projectId);
    }
    return ok;
  }

  async layout(
    projectId: string,
    attachment: string,
    layout: GodotNativeWindowLayout,
  ): Promise<void> {
    const slot = this.#slots.get(projectId);
    if (!this.#backend || !slot || slot.attachment !== attachment || slot.window.isDestroyed()) {
      return;
    }
    slot.layout = layout;
    const effectiveVisible =
      layout.visible && slot.window.isVisible() && !slot.window.isMinimized();
    await this.#backend.layout({
      slotKey: projectId,
      parentHwnd: slot.parentHwnd,
      x: layout.bounds.x,
      y: layout.bounds.y,
      width: layout.bounds.width,
      height: layout.bounds.height,
      visible: effectiveVisible,
      viewportWidth: layout.viewportWidth,
      viewportHeight: layout.viewportHeight,
    });
  }

  async focusChild(projectId: string): Promise<void> {
    if (!this.#backend || !this.#slots.has(projectId)) return;
    await this.#backend.focusChild?.(projectId);
  }

  async focusParent(window: BrowserWindow): Promise<void> {
    if (!this.#backend || window.isDestroyed()) return;
    const parentHwnd = readWin32HwndFromBuffer(window.getNativeWindowHandle());
    if (parentHwnd) {
      await this.#backend.focusParent?.(parentHwnd);
    }
    window.focus();
    window.webContents.focus();
  }

  async detach(projectId: string, attachment?: string): Promise<void> {
    const slot = this.#slots.get(projectId);
    if (!slot) return;
    if (attachment !== undefined && slot.attachment !== attachment) return;
    this.#slots.delete(projectId);
    await this.#backend?.detach(projectId);
  }

  synchronize(): void {
    if (!this.#backend) return;
    for (const slot of this.#slots.values()) {
      if (slot.window.isDestroyed()) continue;
      const effectiveVisible =
        slot.layout.visible && slot.window.isVisible() && !slot.window.isMinimized();
      void this.#backend.layout({
        slotKey: slot.projectId,
        parentHwnd: slot.parentHwnd,
        x: slot.layout.bounds.x,
        y: slot.layout.bounds.y,
        width: slot.layout.bounds.width,
        height: slot.layout.bounds.height,
        visible: effectiveVisible,
        viewportWidth: slot.layout.viewportWidth,
        viewportHeight: slot.layout.viewportHeight,
      });
    }
  }

  disposeAllSlots(): void {
    const ids = [...this.#slots.keys()];
    this.#slots.clear();
    for (const id of ids) {
      void this.#backend?.detach(id);
    }
  }

  shutdown(): void {
    this.#slots.clear();
    this.#backend?.dispose();
  }
}
