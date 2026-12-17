using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace AntigravityComputerUse
{
    // Claude-Parity Low-Level Win32 Primitives:
    // - Real-time WH_KEYBOARD_LL + WH_MOUSE_LL + SetWinEventHook background guard (hooks.rs)
    // - Chromium occlusion wake via hidden TaskListThumbnailWnd (wake.rs)
    // - DWMWA_CLOAK silent minimize restore & focus/Z-order tripwire rollback (sink.rs)
    // - LockSetForegroundWindow quiet launch (launch.rs)
    // - oleacc.dll AccessibleObjectFromWindow Chromium AX priming (uia.rs)
    // - Win32 HMENU silent menu enumeration & WM_COMMAND invocation (menu_uia.rs)
    // - Session / UIPI TokenIntegrityLevel / OpenInputDesktop guard (guards.rs)
    // - Exact Claude Token-Budget binary-search resizer & 64x40 smart-wait luma differ (CwKgdJE2)

    internal static class ClaudeWin32
    {
        public const int WH_KEYBOARD_LL = 13;
        public const int WH_MOUSE_LL = 14;
        public const uint LLKHF_INJECTED = 0x10;
        public const uint LLMHF_INJECTED = 0x01;
        public const int WM_KEYDOWN = 0x0100;
        public const int WM_KEYUP = 0x0101;
        public const int WM_SYSKEYDOWN = 0x0104;
        public const int WM_COMMAND = 0x0111;
        public const int WM_SETFOCUS = 0x0007;
        public const int WM_GETOBJECT = 0x003D;
        public const int BM_CLICK = 0x00F5;
        public const int EM_SETSEL = 0x00B1;
        public const int EM_REPLACESEL = 0x00C2;

        public const uint LSFW_LOCK = 1;
        public const uint LSFW_UNLOCK = 2;

        public const uint EVENT_SYSTEM_FOREGROUND = 0x0003;
        public const uint WINEVENT_OUTOFCONTEXT = 0x0000;

        public const uint SWP_NOSIZE = 0x0001;
        public const uint SWP_NOMOVE = 0x0002;
        public const uint SWP_NOACTIVATE = 0x0010;
        public const uint SWP_SHOWWINDOW = 0x0040;

        public const int DWMWA_CLOAK = 13;
        public const uint OBJID_CLIENT = 0xFFFFFFFC;
        public const uint SMTO_ABORTIFHUNG = 0x0002;
        public const uint MIIM_STATE = 0x00000001;
        public const uint MIIM_ID = 0x00000002;
        public const uint MIIM_SUBMENU = 0x00000004;
        public const uint MIIM_STRING = 0x00000040;
        public const uint MFS_GRAYED = 0x00000003;
        public const uint MFS_CHECKED = 0x00000008;

        public const uint TOKEN_QUERY = 0x0008;
        public const int TokenIntegrityLevel = 25;
        public const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
        public const uint SECURITY_MANDATORY_HIGH_RID = 0x00003000;

        public delegate IntPtr LowLevelHookProc(int nCode, IntPtr wParam, IntPtr lParam);
        public delegate void WinEventDelegate(IntPtr hWinEventHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint dwEventThread, uint dwmsEventTime);
        public delegate IntPtr WndProcDelegate(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)]
        public struct KBDLLHOOKSTRUCT
        {
            public uint vkCode;
            public uint scanCode;
            public uint flags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MSLLHOOKSTRUCT
        {
            public NativeMethods.POINT pt;
            public uint mouseData;
            public uint flags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MSG
        {
            public IntPtr hwnd;
            public uint message;
            public IntPtr wParam;
            public IntPtr lParam;
            public uint time;
            public NativeMethods.POINT pt;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        public struct WNDCLASSW
        {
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
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        public struct MENUITEMINFOW
        {
            public uint cbSize;
            public uint fMask;
            public uint fType;
            public uint fState;
            public uint wID;
            public IntPtr hSubMenu;
            public IntPtr hbmpChecked;
            public IntPtr hbmpUnchecked;
            public IntPtr dwItemData;
            public IntPtr dwTypeData;
            public uint cch;
            public IntPtr hbmpItem;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct SID_AND_ATTRIBUTES
        {
            public IntPtr Sid;
            public uint Attributes;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct TOKEN_MANDATORY_LABEL
        {
            public SID_AND_ATTRIBUTES Label;
        }

        [DllImport("user32.dll", SetLastError = true)]
        public static extern IntPtr SetWindowsHookExW(int idHook, LowLevelHookProc lpfn, IntPtr hMod, uint dwThreadId);
        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool UnhookWindowsHookEx(IntPtr hhk);
        [DllImport("user32.dll")]
        public static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);
        [DllImport("user32.dll")]
        public static extern IntPtr SetWinEventHook(uint eventMin, uint eventMax, IntPtr hmodWinEventProc, WinEventDelegate lpfnWinEventProc, uint idProcess, uint idThread, uint dwFlags);
        [DllImport("user32.dll")]
        public static extern bool UnhookWinEvent(IntPtr hWinEventHook);
        [DllImport("user32.dll")]
        public static extern int GetMessageW(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);
        [DllImport("user32.dll")]
        public static extern bool TranslateMessage(ref MSG lpMsg);
        [DllImport("user32.dll")]
        public static extern IntPtr DispatchMessageW(ref MSG lpMsg);
        [DllImport("user32.dll")]
        public static extern bool PostThreadMessageW(uint idThread, uint Msg, IntPtr wParam, IntPtr lParam);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern ushort RegisterClassW(ref WNDCLASSW lpWndClass);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern IntPtr CreateWindowExW(uint dwExStyle, string lpClassName, string lpWindowName, uint dwStyle, int x, int y, int nWidth, int nHeight, IntPtr hWndParent, IntPtr hMenu, IntPtr hInstance, IntPtr lpParam);
        [DllImport("user32.dll")]
        public static extern bool DestroyWindow(IntPtr hWnd);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern IntPtr DefWindowProcW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        public static extern IntPtr GetModuleHandleW(string lpModuleName);

        [DllImport("user32.dll")]
        public static extern bool LockSetForegroundWindow(uint uLockCode);
        [DllImport("user32.dll")]
        public static extern bool IsHungAppWindow(IntPtr hWnd);
        [DllImport("user32.dll")]
        public static extern IntPtr GetWindowDpiAwarenessContext(IntPtr hwnd);
        [DllImport("user32.dll")]
        public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr dpiContext);
        [DllImport("user32.dll")]
        public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);
        public const uint GW_OWNER = 4;

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern IntPtr SendMessageTimeoutW(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam, uint fuFlags, uint uTimeout, out IntPtr lpdwResult);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern IntPtr SendMessageTimeoutW(IntPtr hWnd, uint Msg, IntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out IntPtr lpdwResult);

        [DllImport("user32.dll")]
        public static extern IntPtr GetMenu(IntPtr hWnd);
        [DllImport("user32.dll")]
        public static extern int GetMenuItemCount(IntPtr hMenu);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern bool GetMenuItemInfoW(IntPtr hMenu, uint uItem, bool fByPosition, ref MENUITEMINFOW lpmii);
        [DllImport("user32.dll")]
        public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);
        [DllImport("user32.dll")]
        public static extern bool UnregisterHotKey(IntPtr hWnd, int id);
        [DllImport("user32.dll")]
        public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
        [DllImport("user32.dll")]
        public static extern bool CloseDesktop(IntPtr hDesktop);

        [DllImport("dwmapi.dll")]
        public static extern int DwmSetWindowAttribute(IntPtr hwnd, int dwAttribute, ref int pvAttribute, int cbAttribute);
        [DllImport("dwmapi.dll")]
        public static extern int DwmFlush();
        [DllImport("gdi32.dll")]
        public static extern bool GdiFlush();

        [DllImport("oleacc.dll")]
        public static extern int AccessibleObjectFromWindow(IntPtr hwnd, uint dwId, ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppvObject);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, uint dwProcessId);
        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool CloseHandle(IntPtr hObject);
        [DllImport("advapi32.dll", SetLastError = true)]
        public static extern bool OpenProcessToken(IntPtr ProcessHandle, uint DesiredAccess, out IntPtr TokenHandle);
        [DllImport("advapi32.dll", SetLastError = true)]
        public static extern bool GetTokenInformation(IntPtr TokenHandle, int TokenInformationClass, IntPtr TokenInformation, int TokenInformationLength, out int ReturnLength);
        [DllImport("advapi32.dll")]
        public static extern IntPtr GetSidSubAuthorityCount(IntPtr pSid);
        [DllImport("advapi32.dll")]
        public static extern IntPtr GetSidSubAuthority(IntPtr pSid, uint nSubAuthority);
    }

    // ----------------- Real-Time Input & Foreground Collision Guard (Claude hooks.rs parity) -----------------
    internal static class InputGuardHooks
    {
        private static readonly Stopwatch Clock = Stopwatch.StartNew();
        private static Thread _hookThread;
        private static uint _hookThreadId;
        private static IntPtr _kbdHook = IntPtr.Zero;
        private static IntPtr _mouseHook = IntPtr.Zero;
        private static IntPtr _fgHook = IntPtr.Zero;
        private static ClaudeWin32.LowLevelHookProc _kbdDelegate;
        private static ClaudeWin32.LowLevelHookProc _mouseDelegate;
        private static ClaudeWin32.WinEventDelegate _fgDelegate;

        private static long _lastPhysicalKeyMs = -100000;
        private static long _lastPhysicalMouseMs = -100000;
        private static long _lastFgChangeMs = -100000;
        private static IntPtr _lastForegroundHwnd = IntPtr.Zero;

        public static long NowMs { get { return Clock.ElapsedMilliseconds; } }
        public static long MsSincePhysicalKey { get { return Clock.ElapsedMilliseconds - Interlocked.Read(ref _lastPhysicalKeyMs); } }
        public static long MsSincePhysicalMouse { get { return Clock.ElapsedMilliseconds - Interlocked.Read(ref _lastPhysicalMouseMs); } }
        public static IntPtr LastForegroundHwnd { get { return _lastForegroundHwnd; } }
        public static bool UserActivelyTyping { get { return MsSincePhysicalKey < 850; } }

        public static void EnsureStarted()
        {
            if (_hookThread != null) return;
            var ready = new ManualResetEventSlim(false);
            _hookThread = new Thread(() =>
            {
                _hookThreadId = NativeMethods.GetCurrentThreadId();
                _kbdDelegate = OnKbdHook;
                _mouseDelegate = OnMouseHook;
                _fgDelegate = OnWinEvent;
                IntPtr hMod = ClaudeWin32.GetModuleHandleW(null);
                _kbdHook = ClaudeWin32.SetWindowsHookExW(ClaudeWin32.WH_KEYBOARD_LL, _kbdDelegate, hMod, 0);
                _mouseHook = ClaudeWin32.SetWindowsHookExW(ClaudeWin32.WH_MOUSE_LL, _mouseDelegate, hMod, 0);
                _fgHook = ClaudeWin32.SetWinEventHook(ClaudeWin32.EVENT_SYSTEM_FOREGROUND, ClaudeWin32.EVENT_SYSTEM_FOREGROUND, IntPtr.Zero, _fgDelegate, 0, 0, ClaudeWin32.WINEVENT_OUTOFCONTEXT);
                ready.Set();

                ClaudeWin32.MSG msg;
                while (ClaudeWin32.GetMessageW(out msg, IntPtr.Zero, 0, 0) > 0)
                {
                    ClaudeWin32.TranslateMessage(ref msg);
                    ClaudeWin32.DispatchMessageW(ref msg);
                }

                if (_kbdHook != IntPtr.Zero) ClaudeWin32.UnhookWindowsHookEx(_kbdHook);
                if (_mouseHook != IntPtr.Zero) ClaudeWin32.UnhookWindowsHookEx(_mouseHook);
                if (_fgHook != IntPtr.Zero) ClaudeWin32.UnhookWinEvent(_fgHook);
            });
            _hookThread.IsBackground = true;
            _hookThread.Start();
            ready.Wait(1500);
        }

        public static void Shutdown()
        {
            if (_hookThreadId != 0)
            {
                ClaudeWin32.PostThreadMessageW(_hookThreadId, 0x0012 /* WM_QUIT */, IntPtr.Zero, IntPtr.Zero);
            }
        }

        private static IntPtr OnKbdHook(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0)
            {
                var st = (ClaudeWin32.KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(ClaudeWin32.KBDLLHOOKSTRUCT));
                if ((st.flags & ClaudeWin32.LLKHF_INJECTED) == 0)
                {
                    int msg = wParam.ToInt32();
                    if (msg == ClaudeWin32.WM_KEYDOWN || msg == ClaudeWin32.WM_SYSKEYDOWN)
                    {
                        Interlocked.Exchange(ref _lastPhysicalKeyMs, Clock.ElapsedMilliseconds);
                        if (st.vkCode == 0x1B) // Physical Escape -> instant stop!
                        {
                            DesktopOverlayManager.EmergencyStopped = true;
                            DesktopOverlayManager.Hide();
                        }
                    }
                }
            }
            return ClaudeWin32.CallNextHookEx(_kbdHook, nCode, wParam, lParam);
        }

        private static IntPtr OnMouseHook(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0)
            {
                var st = (ClaudeWin32.MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(ClaudeWin32.MSLLHOOKSTRUCT));
                if ((st.flags & ClaudeWin32.LLMHF_INJECTED) == 0)
                {
                    Interlocked.Exchange(ref _lastPhysicalMouseMs, Clock.ElapsedMilliseconds);
                }
            }
            return ClaudeWin32.CallNextHookEx(_mouseHook, nCode, wParam, lParam);
        }

        private static void OnWinEvent(IntPtr hWinEventHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint dwEventThread, uint dwmsEventTime)
        {
            if (eventType == ClaudeWin32.EVENT_SYSTEM_FOREGROUND && hwnd != IntPtr.Zero)
            {
                _lastForegroundHwnd = hwnd;
                Interlocked.Exchange(ref _lastFgChangeMs, Clock.ElapsedMilliseconds);
            }
        }

        // Claude user_actively_typing backoff (up to 6 x 400ms before acting in background)
        public static bool WaitForTypingPause(int maxRetries = 6)
        {
            for (int i = 0; i < maxRetries; i++)
            {
                if (!UserActivelyTyping) return true;
                if (DesktopOverlayManager.EmergencyStopped) return false;
                Thread.Sleep(400);
            }
            return !UserActivelyTyping;
        }
    }

    // ----------------- Chromium Occlusion Wake (Claude wake.rs parity: TaskListThumbnailWnd) -----------------
    internal static class ChromiumOcclusionWake
    {
        private static readonly object LockObj = new object();
        private static Thread _thread;
        private static IntPtr _hwnd = IntPtr.Zero;
        private static uint _tid = 0;
        private static ClaudeWin32.WndProcDelegate _wndProc;

        public static void Hold()
        {
            lock (LockObj)
            {
                if (_hwnd != IntPtr.Zero) return;
                var ready = new ManualResetEventSlim(false);
                _thread = new Thread(() =>
                {
                    _tid = NativeMethods.GetCurrentThreadId();
                    _wndProc = (h, m, w, l) => ClaudeWin32.DefWindowProcW(h, m, w, l);
                    var wc = new ClaudeWin32.WNDCLASSW
                    {
                        lpfnWndProc = _wndProc,
                        hInstance = ClaudeWin32.GetModuleHandleW(null),
                        lpszClassName = "TaskListThumbnailWnd"
                    };
                    ClaudeWin32.RegisterClassW(ref wc);
                    // Tiny 1x1 off-screen layered transparent window with class TaskListThumbnailWnd
                    // Causes Chromium's NativeWindowOcclusionTrackerWin to un-occlude covered Chromium/Electron windows!
                    _hwnd = ClaudeWin32.CreateWindowExW(
                        (uint)(NativeMethods.WS_EX_TOOLWINDOW | NativeMethods.WS_EX_NOACTIVATE | NativeMethods.WS_EX_TRANSPARENT | NativeMethods.WS_EX_LAYERED),
                        "TaskListThumbnailWnd", "", 0x80000000 /* WS_POPUP */,
                        -32000, -32000, 1, 1, IntPtr.Zero, IntPtr.Zero, wc.hInstance, IntPtr.Zero);
                    if (_hwnd != IntPtr.Zero)
                    {
                        NativeMethods.SetWindowDisplayAffinity(_hwnd, NativeMethods.WDA_EXCLUDEFROMCAPTURE);
                        NativeMethods.ShowWindow(_hwnd, NativeMethods.SW_SHOWNOACTIVATE);
                    }
                    ready.Set();
                    ClaudeWin32.MSG msg;
                    while (ClaudeWin32.GetMessageW(out msg, IntPtr.Zero, 0, 0) > 0)
                    {
                        ClaudeWin32.TranslateMessage(ref msg);
                        ClaudeWin32.DispatchMessageW(ref msg);
                    }
                    if (_hwnd != IntPtr.Zero) { ClaudeWin32.DestroyWindow(_hwnd); _hwnd = IntPtr.Zero; }
                });
                _thread.IsBackground = true;
                _thread.Start();
                ready.Wait(600);
            }
        }

        public static void Release()
        {
            lock (LockObj)
            {
                if (_tid != 0)
                {
                    ClaudeWin32.PostThreadMessageW(_tid, 0x0012 /* WM_QUIT */, IntPtr.Zero, IntPtr.Zero);
                    _tid = 0;
                    _hwnd = IntPtr.Zero;
                    _thread = null;
                }
            }
        }
    }

    // ----------------- Session/UIPI Guards, Priming, HMENU, Token Budget, Smart Wait, Installed Apps -----------------
    internal static class ClaudeDesktopHelpers
    {
        private static readonly HashSet<string> PrimedProcesses = new HashSet<string>();
        private static readonly Dictionary<string, Tuple<int, long>> Rung1SkipCache = new Dictionary<string, Tuple<int, long>>();
        private static readonly Guid IID_IAccessible = new Guid("618736E0-3C3D-11CF-810C-00AA00389B71");

        // Claude Token-Budget Binary-Search Resizer (pxPerToken=28, maxTargetTokens=1568, maxTargetPx=1568)
        public static Size ComputeTokenBudgetSize(int srcW, int srcH, int maxW, int maxH, double scale)
        {
            const int pxPerToken = 28;
            const int maxTargetTokens = 1568;
            const int maxTargetPx = 1568;

            Func<int, int, int> calcTokens = (w, h) => ((w - 1) / pxPerToken + 1) * ((h - 1) / pxPerToken + 1);
            int frameW = srcW, frameH = srcH;
            if (srcW > maxTargetPx || srcH > maxTargetPx || calcTokens(srcW, srcH) > maxTargetTokens)
            {
                bool rotated = srcH > srcW;
                int major = rotated ? srcH : srcW;
                int minor = rotated ? srcW : srcH;
                double aspect = (double)major / Math.Max(1, minor);
                int lo = 1, hi = major;
                while (lo + 1 < hi)
                {
                    int mid = (lo + hi) / 2;
                    int mh = Math.Max(1, (int)Math.Round(mid / aspect));
                    if (mid <= maxTargetPx && calcTokens(mid, mh) <= maxTargetTokens) lo = mid;
                    else hi = mid;
                }
                int resMaj = lo;
                int resMin = Math.Max(1, (int)Math.Round(lo / aspect));
                frameW = rotated ? resMin : resMaj;
                frameH = rotated ? resMaj : resMin;
            }

            if (maxW > 0 && frameW > maxW)
            {
                double r = (double)maxW / frameW;
                frameW = Math.Max(1, (int)Math.Round(frameW * r));
                frameH = Math.Max(1, (int)Math.Round(frameH * r));
            }
            if (maxH > 0 && frameH > maxH)
            {
                double r = (double)maxH / frameH;
                frameW = Math.Max(1, (int)Math.Round(frameW * r));
                frameH = Math.Max(1, (int)Math.Round(frameH * r));
            }
            if (scale > 0.0 && scale < 1.0)
            {
                scale = Math.Max(0.1, Math.Min(1.0, scale));
                frameW = Math.Max(1, (int)Math.Round(frameW * scale));
                frameH = Math.Max(1, (int)Math.Round(frameH * scale));
            }
            return new Size(frameW, frameH);
        }

        // Prime lazy Chromium/Electron/CEF accessibility tree via oleacc AccessibleObjectFromWindow (WM_GETOBJECT)
        public static bool PrimeAccessibility(IntPtr hwnd)
        {
            uint pid;
            NativeMethods.GetWindowThreadProcessId(hwnd, out pid);
            string key = hwnd.ToInt64() + ":" + pid;
            if (PrimedProcesses.Contains(key)) return true;
            try
            {
                Guid g = IID_IAccessible;
                object acc;
                ClaudeWin32.AccessibleObjectFromWindow(hwnd, ClaudeWin32.OBJID_CLIENT, ref g, out acc);
                IntPtr res;
                ClaudeWin32.SendMessageTimeoutW(hwnd, ClaudeWin32.WM_GETOBJECT, IntPtr.Zero, unchecked((IntPtr)(int)ClaudeWin32.OBJID_CLIENT), ClaudeWin32.SMTO_ABORTIFHUNG, 250, out res);
                PrimedProcesses.Add(key);
                return true;
            }
            catch { return false; }
        }

        // Rung 1 3-failure 5s skip cache (Claude 4Mavblti.js Ce/Te parity)
        public static bool ShouldSkipRung1(IntPtr hwnd, string kind)
        {
            string key = hwnd.ToInt64() + ":" + kind;
            Tuple<int, long> entry;
            if (Rung1SkipCache.TryGetValue(key, out entry))
            {
                if (entry.Item1 >= 3 && InputGuardHooks.NowMs < entry.Item2) return true;
                if (InputGuardHooks.NowMs >= entry.Item2) Rung1SkipCache.Remove(key);
            }
            return false;
        }

        public static void RecordRung1Failure(IntPtr hwnd, string kind)
        {
            string key = hwnd.ToInt64() + ":" + kind;
            Tuple<int, long> prev;
            int count = Rung1SkipCache.TryGetValue(key, out prev) ? prev.Item1 + 1 : 1;
            Rung1SkipCache[key] = Tuple.Create(count, InputGuardHooks.NowMs + 5000);
        }

        public static void ClearRung1Failure(IntPtr hwnd, string kind)
        {
            Rung1SkipCache.Remove(hwnd.ToInt64() + ":" + kind);
        }

        // Silent restore of minimized window behind foreground via DWMWA_CLOAK (Claude 0x2dee10 parity)
        public static bool SilentRestoreBehindForeground(IntPtr hwnd)
        {
            if (!NativeMethods.IsIconic(hwnd)) return false;
            IntPtr prevFg = NativeMethods.GetForegroundWindow();
            int cloakOn = 1;
            int cloakOff = 0;
            bool cloaked = ClaudeWin32.DwmSetWindowAttribute(hwnd, ClaudeWin32.DWMWA_CLOAK, ref cloakOn, sizeof(int)) == 0;
            try
            {
                ClaudeWin32.LockSetForegroundWindow(ClaudeWin32.LSFW_LOCK);
                NativeMethods.ShowWindow(hwnd, NativeMethods.SW_SHOWNOACTIVATE);
                if (NativeMethods.IsIconic(hwnd))
                    NativeMethods.ShowWindow(hwnd, NativeMethods.SW_RESTORE);
                Thread.Sleep(80);
                if (prevFg != IntPtr.Zero && prevFg != hwnd)
                {
                    NativeMethods.SetWindowPos(hwnd, prevFg, 0, 0, 0, 0, ClaudeWin32.SWP_NOMOVE | ClaudeWin32.SWP_NOSIZE | ClaudeWin32.SWP_NOACTIVATE);
                    if (NativeMethods.GetForegroundWindow() != prevFg)
                        NativeMethods.SetForegroundWindow(prevFg);
                }
            }
            finally
            {
                ClaudeWin32.LockSetForegroundWindow(ClaudeWin32.LSFW_UNLOCK);
                if (cloaked)
                    ClaudeWin32.DwmSetWindowAttribute(hwnd, ClaudeWin32.DWMWA_CLOAK, ref cloakOff, sizeof(int));
            }
            return true;
        }

        // Focus & Z-Order Tripwire Rollback (Claude sink.rs parity)
        public static Dictionary<string, object> RestoreFocusIfStolen(IntPtr prevFg, IntPtr targetHwnd)
        {
            var diag = new Dictionary<string, object>();
            if (prevFg == IntPtr.Zero || prevFg == targetHwnd) return diag;
            IntPtr nowFg = NativeMethods.GetForegroundWindow();
            if (nowFg == targetHwnd)
            {
                diag["focusMovedByTarget"] = true;
                bool restored = NativeMethods.SetForegroundWindow(prevFg);
                NativeMethods.SetWindowPos(targetHwnd, prevFg, 0, 0, 0, 0, ClaudeWin32.SWP_NOMOVE | ClaudeWin32.SWP_NOSIZE | ClaudeWin32.SWP_NOACTIVATE);
                diag["focusRestored"] = restored;
                diag["windowPutBack"] = true;
            }
            return diag;
        }

        // UIPI Integrity Level check (detects elevated/Admin windows where SendInput silently fails!)
        public static bool IsProcessElevated(uint pid)
        {
            IntPtr hProc = ClaudeWin32.OpenProcess(ClaudeWin32.PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
            if (hProc == IntPtr.Zero) return true; // Access denied typically indicates higher integrity / PPL
            try
            {
                IntPtr hTok;
                if (!ClaudeWin32.OpenProcessToken(hProc, ClaudeWin32.TOKEN_QUERY, out hTok)) return false;
                try
                {
                    int len = 0;
                    ClaudeWin32.GetTokenInformation(hTok, ClaudeWin32.TokenIntegrityLevel, IntPtr.Zero, 0, out len);
                    if (len <= 0) return false;
                    IntPtr buf = Marshal.AllocHGlobal(len);
                    try
                    {
                        if (!ClaudeWin32.GetTokenInformation(hTok, ClaudeWin32.TokenIntegrityLevel, buf, len, out len)) return false;
                        var tml = (ClaudeWin32.TOKEN_MANDATORY_LABEL)Marshal.PtrToStructure(buf, typeof(ClaudeWin32.TOKEN_MANDATORY_LABEL));
                        IntPtr pCount = ClaudeWin32.GetSidSubAuthorityCount(tml.Label.Sid);
                        byte count = Marshal.ReadByte(pCount);
                        if (count == 0) return false;
                        uint rid = (uint)Marshal.ReadInt32(ClaudeWin32.GetSidSubAuthority(tml.Label.Sid, (uint)(count - 1)));
                        return rid >= ClaudeWin32.SECURITY_MANDATORY_HIGH_RID;
                    }
                    finally { Marshal.FreeHGlobal(buf); }
                }
                finally { ClaudeWin32.CloseHandle(hTok); }
            }
            finally { ClaudeWin32.CloseHandle(hProc); }
        }

        public static bool IsScreenLocked()
        {
            IntPtr desk = ClaudeWin32.OpenInputDesktop(0, false, 0x0001 /* DESKTOP_READOBJECTS */);
            if (desk == IntPtr.Zero) return true;
            ClaudeWin32.CloseDesktop(desk);
            return false;
        }

        public static string DetectFramework(string cls)
        {
            if (string.IsNullOrEmpty(cls)) return "unknown";
            if (cls.StartsWith("Chrome_WidgetWin", StringComparison.OrdinalIgnoreCase) || cls.StartsWith("Chrome_RenderWidget", StringComparison.OrdinalIgnoreCase)) return "chromium";
            if (cls.StartsWith("HwndWrapper[", StringComparison.OrdinalIgnoreCase)) return "wpf";
            if (cls.IndexOf("WindowsForms", StringComparison.OrdinalIgnoreCase) >= 0) return "winforms";
            if (cls.StartsWith("Microsoft.UI.", StringComparison.OrdinalIgnoreCase) || cls.StartsWith("ApplicationFrameWindow", StringComparison.OrdinalIgnoreCase)) return "winui";
            if (cls.StartsWith("Qt", StringComparison.OrdinalIgnoreCase) || cls.StartsWith("QWidget", StringComparison.OrdinalIgnoreCase)) return "qt";
            if (cls.StartsWith("SunAwt", StringComparison.OrdinalIgnoreCase)) return "java";
            return "win32";
        }

        // Fast LockBits 64x40 grayscale luminance thumbnail (exact Claude Ve Smart Wait formula: (R + 2G + B) / 4)
        public static byte[] CaptureLuma64x40(Rectangle bounds)
        {
            using (var raw = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format24bppRgb))
            {
                using (var g = Graphics.FromImage(raw))
                {
                    IntPtr hdcDest = g.GetHdc();
                    IntPtr hdcSrc = NativeMethods.GetDC(IntPtr.Zero);
                    try { NativeMethods.BitBlt(hdcDest, 0, 0, bounds.Width, bounds.Height, hdcSrc, bounds.X, bounds.Y, NativeMethods.SRCCOPY | NativeMethods.CAPTUREBLT); }
                    finally { NativeMethods.ReleaseDC(IntPtr.Zero, hdcSrc); g.ReleaseHdc(hdcDest); }
                }
                using (var small = new Bitmap(64, 40, PixelFormat.Format24bppRgb))
                {
                    using (var gs = Graphics.FromImage(small))
                    {
                        gs.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.Bilinear;
                        gs.DrawImage(raw, 0, 0, 64, 40);
                    }
                    return BitmapToLuma64x40(small);
                }
            }
        }

        public static byte[] BitmapToLuma64x40(Bitmap small64x40)
        {
            var luma = new byte[64 * 40];
            var bd = small64x40.LockBits(new Rectangle(0, 0, 64, 40), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
            try
            {
                int stride = bd.Stride;
                var row = new byte[stride];
                for (int y = 0; y < 40; y++)
                {
                    Marshal.Copy(IntPtr.Add(bd.Scan0, y * stride), row, 0, stride);
                    int dst = y * 64;
                    for (int x = 0; x < 64; x++)
                    {
                        int b = row[x * 3];
                        int g = row[x * 3 + 1];
                        int r = row[x * 3 + 2];
                        luma[dst + x] = (byte)((r + (g << 1) + b) >> 2);
                    }
                }
            }
            finally { small64x40.UnlockBits(bd); }
            return luma;
        }

        public static double ComputeLumaDiffRatio(byte[] a, byte[] b, HashSet<int> maskIndices)
        {
            if (a == null || b == null || a.Length != b.Length) return 1.0;
            int diff = 0;
            for (int i = 0; i < a.Length; i++)
            {
                if (maskIndices != null && maskIndices.Contains(i)) continue;
                if (Math.Abs(a[i] - b[i]) > 6) diff++;
            }
            return (double)diff / a.Length;
        }

        // Fast 9x9 LockBits pixel compare (exact Claude Me/Ne 9x9 patch parity, <1ms!)
        public static string FastCheckStalePixels9x9(Bitmap cachedFull, int originX, int originY, int physX, int physY)
        {
            if (cachedFull == null) return null;
            int lx = physX - originX;
            int ly = physY - originY;
            const int size = 9;
            const int half = 4;
            if (lx - half < 0 || ly - half < 0 || lx + half >= cachedFull.Width || ly + half >= cachedFull.Height)
                return null;

            using (var live = new Bitmap(size, size, PixelFormat.Format24bppRgb))
            {
                using (var g = Graphics.FromImage(live))
                {
                    IntPtr hdcDest = g.GetHdc();
                    IntPtr hdcSrc = NativeMethods.GetDC(IntPtr.Zero);
                    try { NativeMethods.BitBlt(hdcDest, 0, 0, size, size, hdcSrc, physX - half, physY - half, NativeMethods.SRCCOPY | NativeMethods.CAPTUREBLT); }
                    finally { NativeMethods.ReleaseDC(IntPtr.Zero, hdcSrc); g.ReleaseHdc(hdcDest); }
                }

                var bd1 = cachedFull.LockBits(new Rectangle(lx - half, ly - half, size, size), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
                var bd2 = live.LockBits(new Rectangle(0, 0, size, size), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
                try
                {
                    var r1 = new byte[size * 3];
                    var r2 = new byte[size * 3];
                    int diff = 0;
                    for (int y = 0; y < size; y++)
                    {
                        Marshal.Copy(IntPtr.Add(bd1.Scan0, y * bd1.Stride), r1, 0, r1.Length);
                        Marshal.Copy(IntPtr.Add(bd2.Scan0, y * bd2.Stride), r2, 0, r2.Length);
                        for (int x = 0; x < size; x++)
                        {
                            int d = Math.Abs(r1[x * 3] - r2[x * 3]) + Math.Abs(r1[x * 3 + 1] - r2[x * 3 + 1]) + Math.Abs(r1[x * 3 + 2] - r2[x * 3 + 2]);
                            if (d > 48) diff++;
                        }
                    }
                    double ratio = diff / 81.0;
                    if (ratio > 0.35)
                        return string.Format("Screen content at target changed ({0:P0}) since last screenshot. Take a new screenshot before clicking.", ratio);
                }
                finally
                {
                    cachedFull.UnlockBits(bd1);
                    live.UnlockBits(bd2);
                }
            }
            return null;
        }

        // Win32 HMENU silent menu bar inspection & WM_COMMAND invocation (Claude menu_uia.rs hmenu route parity)
        public static Dictionary<string, object> TryWin32HMenu(IntPtr hwnd, string[] pathSegments, string mode)
        {
            IntPtr hMenu = ClaudeWin32.GetMenu(hwnd);
            if (hMenu == IntPtr.Zero) return null;

            Func<IntPtr, List<Dictionary<string, object>>> readMenuLevel = (menu) =>
            {
                var items = new List<Dictionary<string, object>>();
                int cnt = ClaudeWin32.GetMenuItemCount(menu);
                for (uint i = 0; i < cnt && i < 100; i++)
                {
                    var mii = new ClaudeWin32.MENUITEMINFOW
                    {
                        cbSize = (uint)Marshal.SizeOf(typeof(ClaudeWin32.MENUITEMINFOW)),
                        fMask = ClaudeWin32.MIIM_STRING | ClaudeWin32.MIIM_ID | ClaudeWin32.MIIM_SUBMENU | ClaudeWin32.MIIM_STATE
                    };
                    if (!ClaudeWin32.GetMenuItemInfoW(menu, i, true, ref mii)) continue;
                    if (mii.cch == 0) continue;
                    IntPtr buf = Marshal.AllocHGlobal((int)((mii.cch + 1) * 2));
                    try
                    {
                        mii.cch += 1;
                        mii.dwTypeData = buf;
                        if (!ClaudeWin32.GetMenuItemInfoW(menu, i, true, ref mii)) continue;
                        string raw = Marshal.PtrToStringUni(buf) ?? "";
                        string clean = raw.Replace("&", "").Split('\t')[0].Trim();
                        if (string.IsNullOrEmpty(clean)) continue;
                        items.Add(new Dictionary<string, object>
                        {
                            {"title", clean},
                            {"id", mii.wID},
                            {"hasSubmenu", mii.hSubMenu != IntPtr.Zero},
                            {"subMenuPtr", mii.hSubMenu.ToInt64()},
                            {"disabled", (mii.fState & ClaudeWin32.MFS_GRAYED) != 0},
                            {"checked", (mii.fState & ClaudeWin32.MFS_CHECKED) != 0}
                        });
                    }
                    finally { Marshal.FreeHGlobal(buf); }
                }
                return items;
            };

            if (string.Equals(mode, "list", StringComparison.OrdinalIgnoreCase) && (pathSegments == null || pathSegments.Length == 0))
            {
                var top = readMenuLevel(hMenu);
                return new Dictionary<string, object>
                {
                    {"outcome", "ok"}, {"route", "hmenu"},
                    {"items", top.Select(x => x["title"]).ToList()},
                    {"itemStates", top}
                };
            }

            IntPtr curMenu = hMenu;
            Dictionary<string, object> matched = null;
            for (int s = 0; s < pathSegments.Length; s++)
            {
                string seg = pathSegments[s].Trim();
                var level = readMenuLevel(curMenu);
                matched = level.FirstOrDefault(x => string.Equals((string)x["title"], seg, StringComparison.OrdinalIgnoreCase))
                       ?? level.FirstOrDefault(x => ((string)x["title"]).IndexOf(seg, StringComparison.OrdinalIgnoreCase) >= 0);
                if (matched == null)
                {
                    return new Dictionary<string, object>
                    {
                        {"outcome", "unsupported"}, {"route", "hmenu"}, {"reasonCode", "menu_item_not_found"},
                        {"searched", seg}, {"items", level.Select(x => x["title"]).ToList()}
                    };
                }
                if (s < pathSegments.Length - 1)
                {
                    long sub = Convert.ToInt64(matched["subMenuPtr"]);
                    if (sub == 0)
                        return new Dictionary<string, object> { {"outcome", "unsupported"}, {"route", "hmenu"}, {"reasonCode", "path_ends_at_leaf"} };
                    curMenu = new IntPtr(sub);
                }
            }

            if (matched == null) return null;
            if (string.Equals(mode, "list", StringComparison.OrdinalIgnoreCase))
            {
                long sub = Convert.ToInt64(matched["subMenuPtr"]);
                var subItems = sub != 0 ? readMenuLevel(new IntPtr(sub)) : new List<Dictionary<string, object>>();
                return new Dictionary<string, object>
                {
                    {"outcome", "ok"}, {"route", "hmenu"},
                    {"items", subItems.Select(x => x["title"]).ToList()},
                    {"itemStates", subItems}
                };
            }

            if ((bool)matched["disabled"])
                return new Dictionary<string, object> { {"outcome", "unsupported"}, {"route", "hmenu"}, {"reasonCode", "menu_item_disabled"}, {"title", matched["title"]} };

            uint cmdId = Convert.ToUInt32(matched["id"]);
            NativeMethods.PostMessage(hwnd, ClaudeWin32.WM_COMMAND, new IntPtr(cmdId), IntPtr.Zero);
            return new Dictionary<string, object>
            {
                {"outcome", "ok"}, {"route", "hmenu"}, {"background", true},
                {"pressedTitle", matched["title"]}, {"commandId", cmdId}
            };
        }

        // Enumerate installed Windows applications (Registry App Paths + Uninstall + common UWP/Store AUMIDs)
        public static List<Dictionary<string, object>> EnumerateInstalledApps()
        {
            var map = new Dictionary<string, Dictionary<string, object>>(StringComparer.OrdinalIgnoreCase);
            Action<string, string, string> add = (name, path, aumid) =>
            {
                if (string.IsNullOrWhiteSpace(name)) return;
                string key = name.Trim();
                if (!map.ContainsKey(key))
                {
                    map[key] = new Dictionary<string, object>
                    {
                        {"displayName", key},
                        {"path", path ?? ""},
                        {"aumid", aumid ?? ""}
                    };
                }
            };

            // Built-in Store / UWP AUMIDs
            add("Notepad", "notepad.exe", "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App");
            add("Calculator", "calc.exe", "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App");
            add("Paint", "mspaint.exe", "Microsoft.Paint_8wekyb3d8bbwe!App");
            add("Settings", "ms-settings:", "windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel");
            add("Windows Terminal", "wt.exe", "Microsoft.WindowsTerminal_8wekyb3d8bbwe!App");
            add("Snipping Tool", "SnippingTool.exe", "Microsoft.ScreenSketch_8wekyb3d8bbwe!App");
            add("File Explorer", "explorer.exe", "Microsoft.Windows.Explorer");

            string[] regPaths =
            {
                @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths",
                @"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths"
            };
            foreach (var root in new[] { Registry.LocalMachine, Registry.CurrentUser })
            {
                foreach (var rp in regPaths)
                {
                    try
                    {
                        using (var k = root.OpenSubKey(rp))
                        {
                            if (k == null) continue;
                            foreach (var sub in k.GetSubKeyNames())
                            {
                                try
                                {
                                    using (var sk = k.OpenSubKey(sub))
                                    {
                                        string exe = sk != null ? Convert.ToString(sk.GetValue(null)) : null;
                                        if (!string.IsNullOrWhiteSpace(exe))
                                        {
                                            string disp = sub.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)
                                                ? sub.Substring(0, sub.Length - 4) : sub;
                                            add(disp, exe.Trim('"'), "");
                                        }
                                    }
                                }
                                catch { }
                            }
                        }
                    }
                    catch { }
                }
            }
            return map.Values.OrderBy(x => (string)x["displayName"]).Take(200).ToList();
        }
    }
}
