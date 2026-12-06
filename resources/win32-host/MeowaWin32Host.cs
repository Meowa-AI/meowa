// Windows 原生双层 HWND 裁剪宿主（MeowaGodotClipHost）
// 零第三方依赖纯 Win32 P/Invoke 实现，可通过 Windows 内置 csc.exe 编译为 ~14KB 原生辅助进程 meowa-win32-host.exe
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public sealed class GodotWin32Slot {
    public string Key = "";
    public IntPtr ParentHwnd = IntPtr.Zero;
    public uint ParentPid = 0;
    public IntPtr ClipHwnd = IntPtr.Zero;
    public IntPtr GodotHwnd = IntPtr.Zero;
    public double Bx = 0;
    public double By = 0;
    public double Bw = 0;
    public double Bh = 0;
    public double Vpw = 1280;
    public double Vph = 720;
    public bool WantedVisible = false;
    public bool AppliedVisible = false;
    public int LastScreenX = int.MinValue;
    public int LastScreenY = int.MinValue;
    public int LastW = 0;
    public int LastH = 0;
}

public static class MeowaWin32Bridge {
    public const int GWL_STYLE = -16;
    public const int GWL_EXSTYLE = -20;
    public const long WS_POPUP = unchecked((long)0x80000000UL);
    public const long WS_CAPTION = 0x00C00000L;
    public const long WS_THICKFRAME = 0x00040000L;
    public const long WS_MINIMIZEBOX = 0x00020000L;
    public const long WS_MAXIMIZEBOX = 0x00010000L;
    public const long WS_SYSMENU = 0x00080000L;
    public const long WS_CHILD = 0x40000000L;
    public const long WS_VISIBLE = 0x10000000L;
    public const long WS_CLIPCHILDREN = 0x02000000L;
    public const long WS_CLIPSIBLINGS = 0x04000000L;
    public const long WS_EX_APPWINDOW = 0x00040000L;
    public const long WS_EX_TOOLWINDOW = 0x00000080L;

    public const uint SWP_NOZORDER = 0x0004;
    public const uint SWP_NOACTIVATE = 0x0010;
    public const uint SWP_FRAMECHANGED = 0x0020;
    public const uint SWP_SHOWWINDOW = 0x0040;
    public const uint SWP_NOSIZE = 0x0001;
    public const uint SWP_HIDEWINDOW = 0x0080;
    public const uint SWP_ASYNCWINDOWPOS = 0x4000;

    public const uint EVENT_SYSTEM_MINIMIZESTART = 0x0016;
    public const uint EVENT_SYSTEM_MINIMIZEEND = 0x0017;
    public const uint EVENT_OBJECT_SHOW = 0x8002;
    public const uint EVENT_OBJECT_HIDE = 0x8003;
    public const uint EVENT_OBJECT_LOCATIONCHANGE = 0x800B;
    public const uint WINEVENT_OUTOFCONTEXT = 0x0000;
    public const uint WINEVENT_SKIPOWNPROCESS = 0x0002;

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X, Y; }

    [StructLayout(LayoutKind.Sequential)]
    public struct MSG {
        public IntPtr hwnd;
        public uint message;
        public IntPtr wParam;
        public IntPtr lParam;
        public uint time;
        public POINT pt;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct WNDCLASSEXW {
        public uint cbSize;
        public uint style;
        public WndProcDelegate lpfnWndProc;
        public int cbClsExtra;
        public int cbWndExtra;
        public IntPtr hInstance;
        public IntPtr hIcon;
        public IntPtr hCursor;
        public IntPtr hbrBackground;
        public string lpszMenuName;
        public string lpszClassName;
        public IntPtr hIconSm;
    }

    public delegate IntPtr WndProcDelegate(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
    public delegate void WinEventDelegate(
        IntPtr hWinEventHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint dwEventThread, uint dwmsEventTime);
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern ushort RegisterClassExW(ref WNDCLASSEXW lpwcx);
    [DllImport("user32.dll")]
    public static extern IntPtr DefWindowProcW(IntPtr hWnd, uint uMsg, IntPtr wParam, IntPtr lParam);
    [DllImport("gdi32.dll")]
    public static extern IntPtr GetStockObject(int fnObject);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr GetModuleHandleW(string lpModuleName);
    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern IntPtr CreateWindowExW(
        uint exStyle, string lpClassName, string lpWindowName, uint dwStyle,
        int x, int y, int w, int h, IntPtr hWndParent, IntPtr hMenu, IntPtr hInstance, IntPtr lpParam);
    [DllImport("user32.dll")]
    public static extern bool DestroyWindow(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern int GetMessageW(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);
    [DllImport("user32.dll")]
    public static extern bool PeekMessageW(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax, uint wRemoveMsg);
    [DllImport("user32.dll")]
    public static extern bool TranslateMessage(ref MSG lpMsg);
    [DllImport("user32.dll")]
    public static extern IntPtr DispatchMessageW(ref MSG lpMsg);
    [DllImport("user32.dll")]
    public static extern bool PostThreadMessageW(uint idThread, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")]
    public static extern bool PostMessageW(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")]
    public static extern bool ClipCursor(IntPtr lpRect);
    [DllImport("kernel32.dll")]
    public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")]
    public static extern IntPtr GetParent(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern IntPtr SetParent(IntPtr hWndChild, IntPtr hWndNewParent);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetClassNameW(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
    public static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")]
    public static extern IntPtr SetWindowLongPtr(IntPtr hWnd, int nIndex, IntPtr dwNewLong);
    [DllImport("user32.dll")]
    public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")]
    public static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")]
    public static extern bool ClientToScreen(IntPtr hWnd, ref POINT lpPoint);
    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")]
    public static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern IntPtr SetFocus(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
    [DllImport("user32.dll")]
    public static extern IntPtr SetWinEventHook(
        uint eventMin, uint eventMax, IntPtr hmodWinEventProc, WinEventDelegate lpfnWinEventProc,
        uint idProcess, uint idThread, uint dwFlags);
    [DllImport("user32.dll")]
    public static extern bool UnhookWinEvent(IntPtr hWinEventHook);

    private const string CLIP_CLASS_NAME = "MeowaGodotClipHost";
    private static WndProcDelegate _wndProcKeepAlive;
    private static WinEventDelegate _winEventKeepAlive;
    private static readonly Dictionary<uint, List<IntPtr>> _pidHooks = new Dictionary<uint, List<IntPtr>>();
    private static uint _guiThreadId = 0;
    private static readonly BlockingCollection<Action> _workQueue = new BlockingCollection<Action>();
    private static readonly Dictionary<string, GodotWin32Slot> _slots = new Dictionary<string, GodotWin32Slot>();
    private static readonly ManualResetEventSlim _started = new ManualResetEventSlim(false);

    private static void FocusGodotWindowOnGui(IntPtr godotHwnd) {
        if (godotHwnd == IntPtr.Zero || !IsWindow(godotHwnd)) return;
        uint curTid = GetCurrentThreadId();
        uint godotPid = 0;
        uint godotTid = GetWindowThreadProcessId(godotHwnd, out godotPid);
        IntPtr fg = GetForegroundWindow();
        uint fgPid = 0;
        uint fgTid = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out fgPid) : 0;
        bool attachedCur = false;
        bool attachedFg = false;
        if (godotTid != 0 && godotTid != curTid) {
            attachedCur = AttachThreadInput(curTid, godotTid, true);
        }
        if (fgTid != 0 && fgTid != curTid && fgTid != godotTid) {
            attachedFg = AttachThreadInput(fgTid, godotTid, true);
        }
        try {
            SetFocus(godotHwnd);
        } finally {
            if (attachedFg) AttachThreadInput(fgTid, godotTid, false);
            if (attachedCur) AttachThreadInput(curTid, godotTid, false);
        }
    }

    private static IntPtr FindChildGodotForClip(IntPtr clipHwnd) {
        foreach (var kv in _slots) {
            if (kv.Value.ClipHwnd == clipHwnd && kv.Value.GodotHwnd != IntPtr.Zero && IsWindow(kv.Value.GodotHwnd)) {
                return kv.Value.GodotHwnd;
            }
        }
        return IntPtr.Zero;
    }

    private const uint WM_ACTIVATE = 0x0006;
    private const int WA_INACTIVE = 0;
    private const int WA_CLICKACTIVE = 2;

    // 向嵌入的 Godot 子窗口投递合成的 WM_ACTIVATE。
    // 原因：WS_CHILD 窗口永远收不到系统的 WM_ACTIVATE，而 Godot 只在该消息中置位 window_focused；
    // 该标志为 false 时，MOUSE_MODE_CAPTURED 下的鼠标相对移动（WM_INPUT / WM_MOUSEMOVE）会被整体丢弃，
    // 表现为键盘可用但鼠标无法转动视角。用 PostMessage 而非 SendMessage，避免跨进程同步阻塞宿主 GUI 线程。
    private static void PostGodotActivation(IntPtr godotHwnd, bool active) {
        if (godotHwnd == IntPtr.Zero || !IsWindow(godotHwnd)) return;
        PostMessageW(godotHwnd, WM_ACTIVATE, new IntPtr(active ? WA_CLICKACTIVE : WA_INACTIVE), IntPtr.Zero);
    }

    private static IntPtr HostWndProc(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam) {
        if (msg == WM_ACTIVATE && (wParam.ToInt64() & 0xFFFFL) == WA_INACTIVE) {
            // 裁剪宿主失去激活（用户点回 Studio 等）：同步通知 Godot 失焦，让其释放捕获与光标裁剪
            IntPtr child = FindChildGodotForClip(hWnd);
            if (child != IntPtr.Zero) {
                ClipCursor(IntPtr.Zero);
                PostGodotActivation(child, false);
            }
        }
        if (msg == 0x0007 || (msg == WM_ACTIVATE && (wParam.ToInt64() & 0xFFFFL) != WA_INACTIVE)) {
            IntPtr child = FindChildGodotForClip(hWnd);
            if (child != IntPtr.Zero) {
                FocusGodotWindowOnGui(child);
                // 裁剪宿主被激活时把激活状态转交给 Godot，使其进入聚焦状态并重新应用鼠标捕获模式
                if (msg == WM_ACTIVATE) PostGodotActivation(child, true);
                return IntPtr.Zero;
            }
        }
        if (msg == 0x0100 || msg == 0x0101 || msg == 0x0104 || msg == 0x0105) {
            if ((wParam.ToInt64() & 0xFFFFL) == 0x1B) {
                ClipCursor(IntPtr.Zero);
            }
            IntPtr child = FindChildGodotForClip(hWnd);
            if (child != IntPtr.Zero) {
                PostMessageW(child, msg, wParam, lParam);
                FocusGodotWindowOnGui(child);
                return IntPtr.Zero;
            }
        }
        return DefWindowProcW(hWnd, msg, wParam, lParam);
    }

    private static void OnParentWinEvent(
        IntPtr hWinEventHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint dwEventThread, uint dwmsEventTime) {
        if (idObject != 0 || idChild != 0 || hwnd == IntPtr.Zero) return;
        foreach (var kv in _slots) {
            var slot = kv.Value;
            if (slot.ParentHwnd == hwnd) {
                SyncSlotScreenPosition(slot);
            }
        }
    }

    private static void EnsureParentHooksOnGui(uint parentPid) {
        if (parentPid == 0 || _pidHooks.ContainsKey(parentPid)) return;
        var list = new List<IntPtr>();
        uint flags = WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS;
        IntPtr hLoc = SetWinEventHook(EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_LOCATIONCHANGE, IntPtr.Zero, _winEventKeepAlive, parentPid, 0, flags);
        if (hLoc != IntPtr.Zero) list.Add(hLoc);
        IntPtr hMin = SetWinEventHook(EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZEEND, IntPtr.Zero, _winEventKeepAlive, parentPid, 0, flags);
        if (hMin != IntPtr.Zero) list.Add(hMin);
        IntPtr hVis = SetWinEventHook(EVENT_OBJECT_SHOW, EVENT_OBJECT_HIDE, IntPtr.Zero, _winEventKeepAlive, parentPid, 0, flags);
        if (hVis != IntPtr.Zero) list.Add(hVis);
        _pidHooks[parentPid] = list;
    }

    public static void StartGuiThread() {
        var t = new Thread(() => {
            _guiThreadId = GetCurrentThreadId();
            _wndProcKeepAlive = HostWndProc;
            _winEventKeepAlive = OnParentWinEvent;

            var wcx = new WNDCLASSEXW();
            wcx.cbSize = (uint)Marshal.SizeOf(typeof(WNDCLASSEXW));
            wcx.lpfnWndProc = _wndProcKeepAlive;
            wcx.hInstance = GetModuleHandleW(null);
            wcx.hbrBackground = GetStockObject(4);
            wcx.lpszClassName = CLIP_CLASS_NAME;
            RegisterClassExW(ref wcx);

            MSG dummy;
            PeekMessageW(out dummy, IntPtr.Zero, 0, 0, 0);
            _started.Set();
            MSG msg;
            while (GetMessageW(out msg, IntPtr.Zero, 0, 0) > 0) {
                if (msg.hwnd == IntPtr.Zero && msg.message == 0x8001) {
                    Action act;
                    while (_workQueue.TryTake(out act)) {
                        try { act(); } catch {}
                    }
                    continue;
                }
                TranslateMessage(ref msg);
                DispatchMessageW(ref msg);
            }
            CleanupAllOnGuiThread();
        });
        t.IsBackground = true;
        t.Start();
        _started.Wait();
    }

    public static T RunOnGui<T>(Func<T> fn) {
        T result = default(T);
        using (var done = new ManualResetEventSlim(false)) {
            _workQueue.Add(() => {
                try { result = fn(); } finally { done.Set(); }
            });
            PostThreadMessageW(_guiThreadId, 0x8001, IntPtr.Zero, IntPtr.Zero);
            done.Wait(3500);
        }
        return result;
    }

    public static void StopGuiThread() {
        if (_guiThreadId != 0) {
            PostThreadMessageW(_guiThreadId, 0x0012, IntPtr.Zero, IntPtr.Zero);
        }
    }

    public static IntPtr FindWindowByPid(uint targetPid) {
        IntPtr engineMatch = IntPtr.Zero;
        IntPtr fallbackMatch = IntPtr.Zero;
        EnumWindows((h, l) => {
            uint pid = 0;
            GetWindowThreadProcessId(h, out pid);
            if (pid == targetPid && IsWindow(h)) {
                var clsBuf = new StringBuilder(64);
                GetClassNameW(h, clsBuf, 64);
                string cls = clsBuf.ToString();
                if (cls == "IME" || cls == "MSCTFIME UI") return true;
                RECT r;
                if (GetWindowRect(h, out r) && (r.Right - r.Left) >= 32 && (r.Bottom - r.Top) >= 32) {
                    if (cls.IndexOf("Engine", StringComparison.OrdinalIgnoreCase) >= 0) {
                        engineMatch = h;
                        return false;
                    }
                    if (fallbackMatch == IntPtr.Zero) {
                        fallbackMatch = h;
                    }
                }
            }
            return true;
        }, IntPtr.Zero);
        return engineMatch != IntPtr.Zero ? engineMatch : fallbackMatch;
    }

    private static void SyncSlotScreenPosition(GodotWin32Slot slot) {
        if (slot.ClipHwnd == IntPtr.Zero || !IsWindow(slot.ClipHwnd) || !IsWindow(slot.ParentHwnd)) return;

        bool parentReady = IsWindowVisible(slot.ParentHwnd) && !IsIconic(slot.ParentHwnd);
        if (!slot.WantedVisible || !parentReady) {
            if (slot.AppliedVisible) {
                ShowWindow(slot.ClipHwnd, 0);
                slot.AppliedVisible = false;
            }
            return;
        }

        RECT cr;
        if (!GetClientRect(slot.ParentHwnd, out cr)) return;
        double cw = Math.Max(1, cr.Right - cr.Left);
        double ch = Math.Max(1, cr.Bottom - cr.Top);
        // 注意：Electron 在 Windows 上把菜单栏（File/Edit/View/Window）绘制在 HWND 客户区内部顶端，
        // 而渲染层 innerHeight 不含菜单栏。因此纵向不能用 ch / Vph 求缩放，否则嵌入窗口会整体上移遮挡 UI。
        // 横向不受菜单栏影响，统一以 cw / Vpw 作为 CSS→物理像素缩放（已含 DPI 与页面缩放），
        // 并把客户区高度减去网页内容高度后的差值视为顶部内嵌偏移（菜单栏高度）。
        double scale = cw / Math.Max(1.0, slot.Vpw);
        double topInset = Math.Max(0.0, ch - Math.Round(slot.Vph * scale));

        int relLeft = Math.Max(0, (int)Math.Round(slot.Bx * scale));
        int relTop = Math.Max(0, (int)Math.Round(topInset + slot.By * scale));
        int relRight = Math.Min((int)cw, (int)Math.Round((slot.Bx + slot.Bw) * scale));
        int relBottom = Math.Min((int)ch, (int)Math.Round(topInset + (slot.By + slot.Bh) * scale));
        int pw = relRight - relLeft;
        int ph = relBottom - relTop;

        if (pw < 8 || ph < 8) {
            if (slot.AppliedVisible) {
                ShowWindow(slot.ClipHwnd, 0);
                slot.AppliedVisible = false;
            }
            return;
        }

        POINT origin = new POINT { X = 0, Y = 0 };
        ClientToScreen(slot.ParentHwnd, ref origin);
        int screenX = origin.X + relLeft;
        int screenY = origin.Y + relTop;

        if (!slot.AppliedVisible || screenX != slot.LastScreenX || screenY != slot.LastScreenY || pw != slot.LastW || ph != slot.LastH) {
            uint flags = SWP_NOZORDER | SWP_NOACTIVATE | (slot.AppliedVisible ? 0u : SWP_SHOWWINDOW);
            SetWindowPos(slot.ClipHwnd, IntPtr.Zero, screenX, screenY, pw, ph, flags);
            slot.LastScreenX = screenX;
            slot.LastScreenY = screenY;
            slot.AppliedVisible = true;
        }

        if (slot.GodotHwnd != IntPtr.Zero && IsWindow(slot.GodotHwnd)) {
            if (slot.LastW != pw || slot.LastH != ph) {
                slot.LastW = pw;
                slot.LastH = ph;
                SetWindowPos(slot.GodotHwnd, IntPtr.Zero, 0, 0, pw, ph, SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW | SWP_ASYNCWINDOWPOS);
            }
        }
    }

    private static void UpdateSlotLayout(GodotWin32Slot slot, double bx, double by, double bw, double bh, bool visible, double vpw, double vph) {
        slot.Bx = bx;
        slot.By = by;
        slot.Bw = bw;
        slot.Bh = bh;
        slot.Vpw = vpw;
        slot.Vph = vph;
        slot.WantedVisible = visible;
        SyncSlotScreenPosition(slot);
    }

    public static bool AttachSlot(string key, long parentVal, uint pid, long knownHwndVal, double bx, double by, double bw, double bh, bool visible, double vpw, double vph) {
        IntPtr parentHwnd = new IntPtr(parentVal);
        if (!IsWindow(parentHwnd)) return false;

        IntPtr godotHwnd = knownHwndVal != 0 ? new IntPtr(knownHwndVal) : IntPtr.Zero;
        // 安全校验：当传入已知窗口句柄时，强制核验窗口真实归属进程 PID 与受控 Godot 子进程一致，防止伪造 HWND 劫持外部系统窗口
        if (godotHwnd != IntPtr.Zero && IsWindow(godotHwnd)) {
            uint knownOwnerPid = 0;
            GetWindowThreadProcessId(godotHwnd, out knownOwnerPid);
            if (knownOwnerPid != pid) {
                godotHwnd = IntPtr.Zero;
            }
        }
        if (godotHwnd == IntPtr.Zero || !IsWindow(godotHwnd)) {
            for (int attempt = 0; attempt < 50; attempt++) {
                godotHwnd = FindWindowByPid(pid);
                if (godotHwnd != IntPtr.Zero && IsWindow(godotHwnd)) break;
                Thread.Sleep(50);
            }
        }
        if (godotHwnd == IntPtr.Zero || !IsWindow(godotHwnd)) return false;

        return RunOnGui(() => {
            uint verifyChildPid = 0;
            GetWindowThreadProcessId(godotHwnd, out verifyChildPid);
            if (verifyChildPid != pid) return false;
            uint parentPid = 0;
            GetWindowThreadProcessId(parentHwnd, out parentPid);
            EnsureParentHooksOnGui(parentPid);

            GodotWin32Slot slot;
            if (!_slots.TryGetValue(key, out slot) || slot.ClipHwnd == IntPtr.Zero || !IsWindow(slot.ClipHwnd) || slot.ParentHwnd != parentHwnd) {
                if (slot != null) DetachSlotInternal(slot);
                IntPtr clip = CreateWindowExW(
                    0x00000080u,
                    CLIP_CLASS_NAME,
                    "",
                    0x86000000u,
                    -32000,
                    -32000,
                    64,
                    64,
                    parentHwnd,
                    IntPtr.Zero,
                    GetModuleHandleW(null),
                    IntPtr.Zero);
                if (clip == IntPtr.Zero) return false;
                slot = new GodotWin32Slot {
                    Key = key,
                    ParentHwnd = parentHwnd,
                    ParentPid = parentPid,
                    ClipHwnd = clip
                };
                _slots[key] = slot;
            }

            long curStyle = GetWindowLongPtr(godotHwnd, GWL_STYLE).ToInt64();
            bool needsReparent = slot.GodotHwnd != godotHwnd || GetParent(godotHwnd) != slot.ClipHwnd || (curStyle & WS_CHILD) == 0;
            if (needsReparent) {
                long style = curStyle;
                style &= ~(WS_POPUP | WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU);
                style |= (WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS);
                SetWindowLongPtr(godotHwnd, GWL_STYLE, new IntPtr(style));

                long exStyle = GetWindowLongPtr(godotHwnd, GWL_EXSTYLE).ToInt64();
                exStyle &= ~WS_EX_APPWINDOW;
                exStyle |= WS_EX_TOOLWINDOW;
                SetWindowLongPtr(godotHwnd, GWL_EXSTYLE, new IntPtr(exStyle));

                SetParent(godotHwnd, slot.ClipHwnd);
                slot.GodotHwnd = godotHwnd;
                slot.LastW = 0;
                slot.LastH = 0;
            } else {
                slot.LastW = 0;
                slot.LastH = 0;
            }

            UpdateSlotLayout(slot, bx, by, bw, bh, visible, vpw, vph);
            return true;
        });
    }

    public static bool LayoutSlot(string key, long parentVal, double bx, double by, double bw, double bh, bool visible, double vpw, double vph) {
        return RunOnGui(() => {
            GodotWin32Slot slot;
            if (!_slots.TryGetValue(key, out slot)) return false;
            UpdateSlotLayout(slot, bx, by, bw, bh, visible, vpw, vph);
            return true;
        });
    }

    public static bool FocusChildWindow(string key) {
        return RunOnGui(() => {
            GodotWin32Slot slot;
            if (!_slots.TryGetValue(key, out slot)) return false;
            if (slot.ClipHwnd == IntPtr.Zero || slot.GodotHwnd == IntPtr.Zero || !IsWindow(slot.GodotHwnd)) return false;
            SetForegroundWindow(slot.ClipHwnd);
            FocusGodotWindowOnGui(slot.GodotHwnd);
            // 裁剪宿主若早已处于前台则不会再收到 WM_ACTIVATE，这里显式补发一次激活，保证 Godot 处于聚焦状态
            PostGodotActivation(slot.GodotHwnd, true);
            return true;
        });
    }

    public static bool FocusParentWindow(long parentVal) {
        return RunOnGui(() => {
            ClipCursor(IntPtr.Zero);
            IntPtr parentHwnd = new IntPtr(parentVal);
            if (!IsWindow(parentHwnd)) return false;
            // 焦点交还 Studio 前，先通知挂在该父窗口下的所有 Godot 子窗口失焦，避免其继续捕获鼠标
            foreach (var kv in _slots) {
                if (kv.Value.ParentHwnd == parentHwnd) PostGodotActivation(kv.Value.GodotHwnd, false);
            }
            IntPtr fg = GetForegroundWindow();
            uint fgPid = 0;
            uint fgTid = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out fgPid) : 0;
            uint targetPid = 0;
            uint targetTid = GetWindowThreadProcessId(parentHwnd, out targetPid);
            bool attached = false;
            if (fgTid != 0 && targetTid != 0 && fgTid != targetTid) {
                attached = AttachThreadInput(fgTid, targetTid, true);
            }
            try {
                SetForegroundWindow(parentHwnd);
                SetFocus(parentHwnd);
            } finally {
                if (attached) AttachThreadInput(fgTid, targetTid, false);
            }
            return true;
        });
    }

    private static void DetachSlotInternal(GodotWin32Slot slot) {
        ClipCursor(IntPtr.Zero);
        if (slot.GodotHwnd != IntPtr.Zero && IsWindow(slot.GodotHwnd)) {
            // 脱离前通知 Godot 失焦，防止游戏在后台继续处于鼠标捕获状态
            PostGodotActivation(slot.GodotHwnd, false);
            // 先隐藏裁剪宿主，再隐藏 Godot 子窗口
            if (slot.ClipHwnd != IntPtr.Zero && IsWindow(slot.ClipHwnd)) {
                ShowWindow(slot.ClipHwnd, 0);
            }
            ShowWindow(slot.GodotHwnd, 0);
            // 脱离父窗口前把 WS_CHILD 改回 WS_POPUP 并去掉 WS_VISIBLE，再挪到屏幕外：
            // 即使 Godot 进程之后自行 ShowWindow，孤立的顶层窗口也不会浮在 Studio 其它界面之上。
            // 再次 attach 时会因缺少 WS_CHILD 而自动重新换父与改样式。
            long detachedStyle = GetWindowLongPtr(slot.GodotHwnd, GWL_STYLE).ToInt64();
            detachedStyle &= ~(WS_CHILD | WS_VISIBLE);
            detachedStyle |= WS_POPUP;
            SetWindowLongPtr(slot.GodotHwnd, GWL_STYLE, new IntPtr(detachedStyle));
            SetParent(slot.GodotHwnd, IntPtr.Zero);
            SetWindowPos(slot.GodotHwnd, IntPtr.Zero, -32000, -32000, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_HIDEWINDOW);
        }
        slot.GodotHwnd = IntPtr.Zero;
        if (slot.ClipHwnd != IntPtr.Zero && IsWindow(slot.ClipHwnd)) {
            DestroyWindow(slot.ClipHwnd);
        }
        slot.ClipHwnd = IntPtr.Zero;
        slot.AppliedVisible = false;
    }

    public static bool DetachSlot(string key) {
        return RunOnGui(() => {
            GodotWin32Slot slot;
            if (_slots.TryGetValue(key, out slot)) {
                _slots.Remove(key);
                DetachSlotInternal(slot);
            }
            return true;
        });
    }

    private static void CleanupAllOnGuiThread() {
        foreach (var kv in _slots) {
            DetachSlotInternal(kv.Value);
        }
        _slots.Clear();
        foreach (var kv in _pidHooks) {
            foreach (var h in kv.Value) {
                if (h != IntPtr.Zero) UnhookWinEvent(h);
            }
        }
        _pidHooks.Clear();
    }

    // 独立可执行文件入口：基于制表符分隔协议接收控制指令，彻底消除运行时 JSON 依赖与 PowerShell 启动耗时
    public static int Main(string[] args) {
        Console.InputEncoding = Encoding.UTF8;
        Console.OutputEncoding = Encoding.UTF8;
        StartGuiThread();
        Console.Out.WriteLine("BRIDGE_READY");
        Console.Out.Flush();

        string line;
        while ((line = Console.In.ReadLine()) != null) {
            if (line == "QUIT") {
                StopGuiThread();
                break;
            }
            string id = "err";
            try {
                string[] p = line.Split('\t');
                if (p.Length < 2) continue;
                id = p[0];
                string op = p[1];
                bool ok = false;
                var inv = CultureInfo.InvariantCulture;
                if (op == "attach" && p.Length >= 13) {
                    ok = AttachSlot(
                        p[2],
                        long.Parse(p[3], inv),
                        uint.Parse(p[4], inv),
                        long.Parse(p[5], inv),
                        double.Parse(p[6], inv),
                        double.Parse(p[7], inv),
                        double.Parse(p[8], inv),
                        double.Parse(p[9], inv),
                        p[10] == "1",
                        double.Parse(p[11], inv),
                        double.Parse(p[12], inv)
                    );
                } else if (op == "layout" && p.Length >= 11) {
                    ok = LayoutSlot(
                        p[2],
                        long.Parse(p[3], inv),
                        double.Parse(p[4], inv),
                        double.Parse(p[5], inv),
                        double.Parse(p[6], inv),
                        double.Parse(p[7], inv),
                        p[8] == "1",
                        double.Parse(p[9], inv),
                        double.Parse(p[10], inv)
                    );
                } else if (op == "focusChild" && p.Length >= 3) {
                    ok = FocusChildWindow(p[2]);
                } else if (op == "focusParent" && p.Length >= 3) {
                    ok = FocusParentWindow(long.Parse(p[2], inv));
                } else if (op == "detach" && p.Length >= 3) {
                    ok = DetachSlot(p[2]);
                }
                Console.Out.WriteLine("REPLY:" + id + ":" + (ok ? "true" : "false"));
                Console.Out.Flush();
            } catch {
                Console.Out.WriteLine("REPLY:" + id + ":false");
                Console.Out.Flush();
            }
        }
        StopGuiThread();
        return 0;
    }
}
