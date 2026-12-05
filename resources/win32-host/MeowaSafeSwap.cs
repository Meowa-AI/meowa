// Windows 可组合单句柄零自锁原子置换辅助器（meowa-safe-swap.exe）
// 严格兑现 game-harness-spec.md §2.4.3：
// 1. 祖先目录以 GENERIC_READ + (FILE_SHARE_READ | FILE_SHARE_WRITE) 打开（不含 DELETE 访问权、不含 FILE_SHARE_DELETE），防祖先移动且与子项重命名 100% 兼容；
// 2. 目标覆盖/删除文件与暂存新文件均以 DELETE | GENERIC_READ | SYNCHRONIZE + dwShareMode=FILE_SHARE_READ + FILE_FLAG_OPEN_REPARSE_POINT 打开（零 ReplaceFileW 自锁，同步拦截外部可写句柄与可写 MapViewOfFile）；
// 3. 在同一排他句柄上流式核验 SHA-256 后调用 SetFileInformationByHandle(FileRenameInfo, ReplaceIfExists=false) 移入备份与目标路径，并持续持有全部句柄跨越 T_post 直至 SQLite 提交完成。

using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

public sealed class HeldSwapEntry {
    public string Op = "";
    public string TargetPath = "";
    public string ExpectedSha = "";
    public string ExpectedPostSha = "";
    public string BackupPath = "";
    public string StagedPath = "";
    public IntPtr DisplacedHandle = new IntPtr(-1);
    public IntPtr PlacedHandle = new IntPtr(-1);
    public bool DisplacedMoved = false;
    public bool PlacedMoved = false;
}

public static class MeowaSafeSwap {
    private static readonly IntPtr INVALID_HANDLE_VALUE = new IntPtr(-1);

    private const uint GENERIC_READ = 0x80000000u;
    private const uint DELETE_ACCESS = 0x00010000u;
    private const uint SYNCHRONIZE_ACCESS = 0x00100000u;

    private const uint FILE_SHARE_READ = 0x00000001u;
    private const uint FILE_SHARE_WRITE = 0x00000002u;

    private const uint OPEN_EXISTING = 3u;
    private const uint FILE_FLAG_OPEN_REPARSE_POINT = 0x00200000u;
    private const uint FILE_FLAG_BACKUP_SEMANTICS = 0x02000000u;

    private const uint FILE_ATTRIBUTE_DIRECTORY = 0x00000010u;
    private const uint FILE_ATTRIBUTE_REPARSE_POINT = 0x00000400u;

    private const int FileRenameInfoClass = 3;

    [StructLayout(LayoutKind.Sequential)]
    private struct BY_HANDLE_FILE_INFORMATION {
        public uint FileAttributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME CreationTime;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastAccessTime;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWriteTime;
        public uint VolumeSerialNumber;
        public uint FileSizeHigh;
        public uint FileSizeLow;
        public uint NumberOfLinks;
        public uint FileIndexHigh;
        public uint FileIndexLow;
    }

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr CreateFileW(
        string lpFileName,
        uint dwDesiredAccess,
        uint dwShareMode,
        IntPtr lpSecurityAttributes,
        uint dwCreationDisposition,
        uint dwFlagsAndAttributes,
        IntPtr hTemplateFile);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetFileInformationByHandle(
        IntPtr hFile,
        out BY_HANDLE_FILE_INFORMATION lpFileInformation);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetFileInformationByHandle(
        IntPtr hFile,
        int FileInformationClass,
        IntPtr lpFileInformation,
        uint dwBufferSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetFilePointerEx(
        IntPtr hFile,
        long liDistanceToMove,
        out long lpNewFilePointer,
        uint dwMoveMethod);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool ReadFile(
        IntPtr hFile,
        byte[] lpBuffer,
        uint nNumberOfBytesToRead,
        out uint lpNumberOfBytesRead,
        IntPtr lpOverlapped);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool FlushFileBuffers(IntPtr hFile);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    private static bool RenameByHeldHandleNoReplace(IntPtr hFile, string destFullPath, out int win32Err) {
        byte[] nameBytes = Encoding.Unicode.GetBytes(destFullPath);
        // FILE_RENAME_INFO 内存布局：BOOLEAN ReplaceIfExists (1B + padding 至 IntPtr 对齐), HANDLE RootDirectory (IntPtr), DWORD FileNameLength, WCHAR FileName[]
        int rootOffset = IntPtr.Size;
        int lenOffset = rootOffset + IntPtr.Size;
        int nameOffset = lenOffset + 4;
        int totalSize = nameOffset + nameBytes.Length + 2;

        IntPtr buf = Marshal.AllocHGlobal(totalSize);
        try {
            for (int i = 0; i < totalSize; i++) Marshal.WriteByte(buf, i, 0);
            Marshal.WriteByte(buf, 0, 0); // ReplaceIfExists = FALSE
            Marshal.WriteIntPtr(buf, rootOffset, IntPtr.Zero);
            Marshal.WriteInt32(buf, lenOffset, nameBytes.Length);
            Marshal.Copy(nameBytes, 0, IntPtr.Add(buf, nameOffset), nameBytes.Length);

            bool ok = SetFileInformationByHandle(hFile, FileRenameInfoClass, buf, (uint)totalSize);
            win32Err = ok ? 0 : Marshal.GetLastWin32Error();
            return ok;
        } finally {
            Marshal.FreeHGlobal(buf);
        }
    }

    private static string ComputeHandleSha256Hex(IntPtr hFile) {
        long newPos;
        if (!SetFilePointerEx(hFile, 0, out newPos, 0)) {
            throw new IOException("SetFilePointerEx failed: " + Marshal.GetLastWin32Error());
        }
        using (SHA256 sha = SHA256.Create()) {
            byte[] chunk = new byte[65536];
            while (true) {
                uint read = 0;
                if (!ReadFile(hFile, chunk, (uint)chunk.Length, out read, IntPtr.Zero)) {
                    throw new IOException("ReadFile failed: " + Marshal.GetLastWin32Error());
                }
                if (read == 0) break;
                sha.TransformBlock(chunk, 0, (int)read, null, 0);
            }
            sha.TransformFinalBlock(new byte[0], 0, 0);
            byte[] hash = sha.Hash;
            StringBuilder sb = new StringBuilder(64);
            for (int i = 0; i < hash.Length; i++) {
                sb.Append(hash[i].ToString("x2"));
            }
            return sb.ToString();
        }
    }

    private static bool ValidateRegularSingleLink(IntPtr hFile, out string reason) {
        BY_HANDLE_FILE_INFORMATION info;
        if (!GetFileInformationByHandle(hFile, out info)) {
            reason = "STAT_FAILED:" + Marshal.GetLastWin32Error();
            return false;
        }
        if ((info.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0) {
            reason = "REPARSE_POINT_FORBIDDEN";
            return false;
        }
        if ((info.FileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0) {
            reason = "UNEXPECTED_DIRECTORY";
            return false;
        }
        if (info.NumberOfLinks != 1) {
            reason = "HARDLINK_FORBIDDEN:" + info.NumberOfLinks;
            return false;
        }
        reason = "";
        return true;
    }

    private static void SafeClose(ref IntPtr h) {
        if (h != IntPtr.Zero && h != INVALID_HANDLE_VALUE) {
            CloseHandle(h);
            h = INVALID_HANDLE_VALUE;
        }
    }

    private static void CloseAll(List<IntPtr> dirHandles, List<HeldSwapEntry> entries) {
        foreach (var e in entries) {
            SafeClose(ref e.PlacedHandle);
            SafeClose(ref e.DisplacedHandle);
        }
        for (int i = 0; i < dirHandles.Count; i++) {
            IntPtr dh = dirHandles[i];
            SafeClose(ref dh);
        }
        dirHandles.Clear();
    }

    private static void RollbackMoved(List<HeldSwapEntry> entries) {
        for (int i = entries.Count - 1; i >= 0; i--) {
            var e = entries[i];
            int dummy;
            if (e.PlacedMoved && e.PlacedHandle != INVALID_HANDLE_VALUE) {
                RenameByHeldHandleNoReplace(e.PlacedHandle, e.StagedPath, out dummy);
                e.PlacedMoved = false;
            }
            if (e.DisplacedMoved && e.DisplacedHandle != INVALID_HANDLE_VALUE) {
                RenameByHeldHandleNoReplace(e.DisplacedHandle, e.TargetPath, out dummy);
                e.DisplacedMoved = false;
            }
        }
    }

    public static int Main(string[] args) {
        Console.InputEncoding = Encoding.UTF8;
        Console.OutputEncoding = Encoding.UTF8;

        var ancestorPaths = new List<string>();
        var dirHandles = new List<IntPtr>();
        var entries = new List<HeldSwapEntry>();

        try {
            string line;
            while ((line = Console.In.ReadLine()) != null) {
                if (line == "END_BATCH") break;
                string[] parts = line.Split('\t');
                if (parts.Length < 2) continue;
                if (parts[0] == "ANCESTOR") {
                    ancestorPaths.Add(parts[1]);
                } else if (parts[0] == "OP") {
                    string kind = parts[1];
                    if (kind == "overwrite" && parts.Length >= 7) {
                        entries.Add(new HeldSwapEntry {
                            Op = "overwrite",
                            TargetPath = parts[2],
                            ExpectedSha = parts[3],
                            BackupPath = parts[4],
                            StagedPath = parts[5],
                            ExpectedPostSha = parts[6]
                        });
                    } else if (kind == "create" && parts.Length >= 5) {
                        entries.Add(new HeldSwapEntry {
                            Op = "create",
                            TargetPath = parts[2],
                            StagedPath = parts[3],
                            ExpectedPostSha = parts[4]
                        });
                    } else if (kind == "delete" && parts.Length >= 5) {
                        entries.Add(new HeldSwapEntry {
                            Op = "delete",
                            TargetPath = parts[2],
                            ExpectedSha = parts[3],
                            BackupPath = parts[4]
                        });
                    }
                }
            }

            // 1. 打开祖先目录保护句柄：不申请 DELETE 权限，共享 READ|WRITE 但排除 FILE_SHARE_DELETE
            foreach (string dir in ancestorPaths) {
                if (!Directory.Exists(dir)) continue;
                IntPtr dh = CreateFileW(
                    dir,
                    GENERIC_READ,
                    FILE_SHARE_READ | FILE_SHARE_WRITE,
                    IntPtr.Zero,
                    OPEN_EXISTING,
                    FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
                    IntPtr.Zero);
                if (dh == INVALID_HANDLE_VALUE) {
                    int err = Marshal.GetLastWin32Error();
                    Console.Out.WriteLine("CONFLICT\tANCESTOR_LOCK_FAILED\t" + dir + "\t" + err);
                    Console.Out.Flush();
                    CloseAll(dirHandles, entries);
                    return 2;
                }
                BY_HANDLE_FILE_INFORMATION dinfo;
                if (!GetFileInformationByHandle(dh, out dinfo) || (dinfo.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0) {
                    CloseHandle(dh);
                    Console.Out.WriteLine("CONFLICT\tANCESTOR_REPARSE_FORBIDDEN\t" + dir);
                    Console.Out.Flush();
                    CloseAll(dirHandles, entries);
                    return 2;
                }
                dirHandles.Add(dh);
            }

            // 2. 排空并排他打开全部已有目标文件与暂存新文件，在改盘前完成前像与链接数核验
            foreach (var e in entries) {
                if (e.Op == "overwrite" || e.Op == "delete") {
                    IntPtr th = CreateFileW(
                        e.TargetPath,
                        DELETE_ACCESS | GENERIC_READ | SYNCHRONIZE_ACCESS,
                        FILE_SHARE_READ,
                        IntPtr.Zero,
                        OPEN_EXISTING,
                        FILE_FLAG_OPEN_REPARSE_POINT,
                        IntPtr.Zero);
                    if (th == INVALID_HANDLE_VALUE) {
                        int err = Marshal.GetLastWin32Error();
                        Console.Out.WriteLine("CONFLICT\tTARGET_OPEN_FAILED:" + err + "\t" + e.TargetPath);
                        Console.Out.Flush();
                        CloseAll(dirHandles, entries);
                        return 2;
                    }
                    e.DisplacedHandle = th;
                    string reason;
                    if (!ValidateRegularSingleLink(th, out reason)) {
                        Console.Out.WriteLine("CONFLICT\t" + reason + "\t" + e.TargetPath);
                        Console.Out.Flush();
                        CloseAll(dirHandles, entries);
                        return 2;
                    }
                    string actualPre = ComputeHandleSha256Hex(th);
                    if (!string.Equals(actualPre, e.ExpectedSha, StringComparison.OrdinalIgnoreCase)) {
                        Console.Out.WriteLine("CONFLICT\tPREIMAGE_MISMATCH\t" + e.TargetPath + "\t" + actualPre);
                        Console.Out.Flush();
                        CloseAll(dirHandles, entries);
                        return 2;
                    }
                } else if (e.Op == "create") {
                    if (File.Exists(e.TargetPath) || Directory.Exists(e.TargetPath)) {
                        Console.Out.WriteLine("CONFLICT\tTARGET_ALREADY_EXISTS\t" + e.TargetPath);
                        Console.Out.Flush();
                        CloseAll(dirHandles, entries);
                        return 2;
                    }
                }

                if (e.Op == "overwrite" || e.Op == "create") {
                    IntPtr sh = CreateFileW(
                        e.StagedPath,
                        DELETE_ACCESS | GENERIC_READ | SYNCHRONIZE_ACCESS,
                        FILE_SHARE_READ,
                        IntPtr.Zero,
                        OPEN_EXISTING,
                        FILE_FLAG_OPEN_REPARSE_POINT,
                        IntPtr.Zero);
                    if (sh == INVALID_HANDLE_VALUE) {
                        int err = Marshal.GetLastWin32Error();
                        Console.Out.WriteLine("CONFLICT\tSTAGED_OPEN_FAILED:" + err + "\t" + e.StagedPath);
                        Console.Out.Flush();
                        CloseAll(dirHandles, entries);
                        return 2;
                    }
                    e.PlacedHandle = sh;
                    string reason;
                    if (!ValidateRegularSingleLink(sh, out reason)) {
                        Console.Out.WriteLine("CONFLICT\tSTAGED_" + reason + "\t" + e.StagedPath);
                        Console.Out.Flush();
                        CloseAll(dirHandles, entries);
                        return 2;
                    }
                    FlushFileBuffers(sh);
                }
            }

            // 3. 在同一排他句柄上调用 FileRenameInfo（不设 ReplaceIfExists）完成备份移出与新文件排他移入
            foreach (var e in entries) {
                int renameErr;
                if (e.Op == "overwrite" || e.Op == "delete") {
                    string backupParent = Path.GetDirectoryName(e.BackupPath);
                    if (!string.IsNullOrEmpty(backupParent) && !Directory.Exists(backupParent)) {
                        Directory.CreateDirectory(backupParent);
                    }
                    if (!RenameByHeldHandleNoReplace(e.DisplacedHandle, e.BackupPath, out renameErr)) {
                        RollbackMoved(entries);
                        Console.Out.WriteLine("CONFLICT\tBACKUP_RENAME_FAILED:" + renameErr + "\t" + e.TargetPath);
                        Console.Out.Flush();
                        CloseAll(dirHandles, entries);
                        return 2;
                    }
                    e.DisplacedMoved = true;
                }

                if (e.Op == "overwrite" || e.Op == "create") {
                    if (!RenameByHeldHandleNoReplace(e.PlacedHandle, e.TargetPath, out renameErr)) {
                        RollbackMoved(entries);
                        Console.Out.WriteLine("CONFLICT\tPLACE_RENAME_FAILED:" + renameErr + "\t" + e.TargetPath);
                        Console.Out.Flush();
                        CloseAll(dirHandles, entries);
                        return 2;
                    }
                    e.PlacedMoved = true;
                }
            }

            Console.Out.WriteLine("SWAPPED_HOLDING");
            Console.Out.Flush();

            // 4. 持续持有排他句柄跨越 T_post 核验窗口，支持父进程直接通过句柄复核备份前像与目标后像
            while ((line = Console.In.ReadLine()) != null) {
                if (line == "REHASH_HELD") {
                    bool allMatch = true;
                    string mismatchInfo = "";
                    foreach (var e in entries) {
                        if (e.DisplacedMoved && e.DisplacedHandle != INVALID_HANDLE_VALUE) {
                            string bSha = ComputeHandleSha256Hex(e.DisplacedHandle);
                            if (!string.Equals(bSha, e.ExpectedSha, StringComparison.OrdinalIgnoreCase)) {
                                allMatch = false;
                                mismatchInfo = "BACKUP_MUTATED\t" + e.TargetPath + "\t" + bSha;
                                break;
                            }
                        }
                        if (e.PlacedMoved && e.PlacedHandle != INVALID_HANDLE_VALUE) {
                            string reason;
                            if (!ValidateRegularSingleLink(e.PlacedHandle, out reason)) {
                                allMatch = false;
                                mismatchInfo = "POST_LINK_INVALID:" + reason + "\t" + e.TargetPath;
                                break;
                            }
                            string pSha = ComputeHandleSha256Hex(e.PlacedHandle);
                            if (!string.Equals(pSha, e.ExpectedPostSha, StringComparison.OrdinalIgnoreCase)) {
                                allMatch = false;
                                mismatchInfo = "POSTIMAGE_MUTATED\t" + e.TargetPath + "\t" + pSha;
                                break;
                            }
                        }
                    }
                    if (allMatch) {
                        Console.Out.WriteLine("HELD_HASHES_OK");
                    } else {
                        Console.Out.WriteLine("HELD_HASH_MISMATCH\t" + mismatchInfo);
                    }
                    Console.Out.Flush();
                } else if (line == "ROLLBACK_AND_EXIT") {
                    RollbackMoved(entries);
                    CloseAll(dirHandles, entries);
                    Console.Out.WriteLine("ROLLED_BACK");
                    Console.Out.Flush();
                    return 0;
                } else if (line == "RELEASE") {
                    CloseAll(dirHandles, entries);
                    Console.Out.WriteLine("RELEASED");
                    Console.Out.Flush();
                    return 0;
                }
            }

            CloseAll(dirHandles, entries);
            return 0;
        } catch (Exception ex) {
            CloseAll(dirHandles, entries);
            Console.Out.WriteLine("ERROR\t" + ex.Message.Replace('\r', ' ').Replace('\n', ' '));
            Console.Out.Flush();
            return 1;
        }
    }
}
