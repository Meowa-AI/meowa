// 本地原生文件夹选择器：仅供浏览器开发调试模式（无 Electron 宿主桥）使用。
// 由本机 Daemon 进程调起操作系统自带的文件夹选择对话框，返回用户选中的绝对路径；
// 生产桌面端一律走 Electron 主进程 dialog.showOpenDialog，不经过此模块。
import { execFile } from "node:child_process";

/** 选择器最长等待时间：用户可能在对话框里停留较久，给足 10 分钟 */
const PICKER_TIMEOUT_MS = 10 * 60 * 1000;

/** 当前系统不支持原生选择对话框（例如 Linux 未安装 zenity） */
export class NativeDirectoryPickerUnavailableError extends Error {}

// Windows：在 STA 线程中弹出置顶的 FolderBrowserDialog，强制 UTF-8 输出以兼容中文路径
const WINDOWS_PICKER_SCRIPT = [
  "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
  "Add-Type -AssemblyName System.Windows.Forms",
  "$owner = New-Object System.Windows.Forms.Form",
  "$owner.TopMost = $true",
  "$owner.ShowInTaskbar = $false",
  "$dialog = New-Object System.Windows.Forms.FolderBrowserDialog",
  "$dialog.ShowNewFolderButton = $true",
  "if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath) }",
  "$owner.Dispose()",
].join("; ");

interface PickerCommand {
  readonly file: string;
  readonly args: readonly string[];
}

/** 按平台解析调起原生对话框的命令 */
function resolvePickerCommand(platform: NodeJS.Platform): PickerCommand {
  if (platform === "win32") {
    return {
      file: "powershell.exe",
      args: ["-NoProfile", "-NonInteractive", "-STA", "-Command", WINDOWS_PICKER_SCRIPT],
    };
  }
  if (platform === "darwin") {
    return {
      file: "osascript",
      args: ["-e", 'POSIX path of (choose folder with prompt "Select a project folder")'],
    };
  }
  return { file: "zenity", args: ["--file-selection", "--directory"] };
}

/**
 * 弹出系统原生文件夹选择对话框。
 * @returns 选中的绝对路径；用户取消时返回 null
 */
export function pickDirectoryNatively(platform: NodeJS.Platform = process.platform): Promise<string | null> {
  const command = resolvePickerCommand(platform);
  return new Promise((resolve, reject) => {
    execFile(
      command.file,
      [...command.args],
      { timeout: PICKER_TIMEOUT_MS, windowsHide: true, encoding: "utf8" },
      (error, stdout) => {
        if (error) {
          // 命令不存在：当前系统无可用原生对话框
          if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            reject(new NativeDirectoryPickerUnavailableError(command.file));
            return;
          }
          // osascript / zenity 在用户取消时以非零码退出，视为取消
          resolve(null);
          return;
        }
        // macOS 返回的目录路径带尾部斜杠（根目录 "/" 除外），需去除；Windows 盘符根 "C:\" 保持原样
        const trimmed = stdout.trim();
        const picked = platform === "darwin" ? trimmed.replace(/(?<=.)\/+$/u, "") : trimmed;
        resolve(picked.length > 0 ? picked : null);
      },
    );
  });
}
