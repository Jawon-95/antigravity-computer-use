using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;

namespace OpenComputerUse
{
    internal static class NativeMethods
    {
        public static readonly IntPtr DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = new IntPtr(-4);

        [DllImport("user32.dll")]
        public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

        [DllImport("user32.dll")]
        public static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        public static extern int GetSystemMetrics(int nIndex);

        public const int SM_XVIRTUALSCREEN = 76;
        public const int SM_YVIRTUALSCREEN = 77;
        public const int SM_CXVIRTUALSCREEN = 78;
        public const int SM_CYVIRTUALSCREEN = 79;

        [DllImport("user32.dll")]
        public static extern bool GetCursorPos(out POINT lpPoint);

        [DllImport("user32.dll")]
        public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

        [DllImport("user32.dll")]
        public static extern short VkKeyScanEx(char ch, IntPtr dwhkl);

        [DllImport("user32.dll")]
        public static extern IntPtr GetKeyboardLayout(uint idThread);

        [DllImport("user32.dll")]
        public static extern uint MapVirtualKey(uint uCode, uint uMapType);

        [DllImport("user32.dll")]
        public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
        public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
        public const int SW_RESTORE = 9;
        public const int SW_SHOW = 5;

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll")]
        public static extern int GetWindowTextLength(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        public static extern bool PrintWindow(IntPtr hwnd, IntPtr hdcBlt, uint nFlags);
        public const uint PW_RENDERFULLCONTENT = 0x00000002;

        [DllImport("user32.dll")]
        public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

        [DllImport("kernel32.dll")]
        public static extern uint GetCurrentThreadId();

        [DllImport("dwmapi.dll")]
        public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);

        [DllImport("dwmapi.dll")]
        public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

        public const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
        public const int DWMWA_CLOAKED = 14;

        [DllImport("gdi32.dll")]
        public static extern bool BitBlt(IntPtr hdcDest, int xDest, int yDest, int wDest, int hDest, IntPtr hdcSrc, int xSrc, int ySrc, int rop);

        [DllImport("user32.dll")]
        public static extern IntPtr GetDC(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

        public const int SRCCOPY = 0x00CC0020;
        public const int CAPTUREBLT = 0x40000000;

        public const uint INPUT_MOUSE = 0;
        public const uint INPUT_KEYBOARD = 1;

        public const uint MOUSEEVENTF_MOVE = 0x0001;
        public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        public const uint MOUSEEVENTF_LEFTUP = 0x0004;
        public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
        public const uint MOUSEEVENTF_RIGHTUP = 0x0010;
        public const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
        public const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
        public const uint MOUSEEVENTF_WHEEL = 0x0800;
        public const uint MOUSEEVENTF_HWHEEL = 0x01000;
        public const uint MOUSEEVENTF_VIRTUALDESK = 0x4000;
        public const uint MOUSEEVENTF_ABSOLUTE = 0x8000;

        public const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
        public const uint KEYEVENTF_KEYUP = 0x0002;
        public const uint KEYEVENTF_UNICODE = 0x0004;

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT
        {
            public int X;
            public int Y;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
            public int Width { get { return Right - Left; } }
            public int Height { get { return Bottom - Top; } }
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct INPUT
        {
            public uint type;
            public InputUnion u;
        }

        [StructLayout(LayoutKind.Explicit)]
        public struct InputUnion
        {
            [FieldOffset(0)] public MOUSEINPUT mi;
            [FieldOffset(0)] public KEYBDINPUT ki;
            [FieldOffset(0)] public HARDWAREINPUT hi;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MOUSEINPUT
        {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct KEYBDINPUT
        {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct HARDWAREINPUT
        {
            public uint uMsg;
            public ushort wParamL;
            public ushort wParamH;
        }
    }

    internal sealed class FrameState
    {
        public Bitmap FullBitmap;
        public int OriginX;
        public int OriginY;
        public int PhysicalWidth;
        public int PhysicalHeight;
        public int ImageWidth;
        public int ImageHeight;
        public double ScaleX;
        public double ScaleY;
        public IntPtr Hwnd;
    }

    internal sealed class CachedAxElement
    {
        public int Index;
        public AutomationElement Element;
        public string Role;
        public string Name;
        public string AutomationId;
        public string ClassName;
        public int ScreenX;
        public int ScreenY;
        public int ScreenW;
        public int ScreenH;
        public int FrameX;
        public int FrameY;
        public int FrameW;
        public int FrameH;
        public bool IsEnabled;
        public bool HasFocus;
    }

    internal static class KeyMap
    {
        private static readonly Dictionary<string, ushort> NamedKeys = new Dictionary<string, ushort>(StringComparer.OrdinalIgnoreCase)
        {
            {"backspace", 0x08}, {"bs", 0x08},
            {"tab", 0x09},
            {"return", 0x0D}, {"enter", 0x0D},
            {"shift", 0x10}, {"shift_l", 0xA0}, {"shift_r", 0xA1},
            {"ctrl", 0x11}, {"control", 0x11}, {"control_l", 0xA2}, {"control_r", 0xA3},
            {"alt", 0x12}, {"alt_l", 0xA4}, {"alt_r", 0xA5}, {"option", 0x12},
            {"pause", 0x13},
            {"capslock", 0x14}, {"caps_lock", 0x14},
            {"escape", 0x1B}, {"esc", 0x1B},
            {"space", 0x20}, {" ", 0x20},
            {"page_up", 0x21}, {"pageup", 0x21}, {"prior", 0x21}, {"pgup", 0x21},
            {"page_down", 0x22}, {"pagedown", 0x22}, {"next", 0x22}, {"pgdn", 0x22},
            {"end", 0x23},
            {"home", 0x24},
            {"left", 0x25}, {"arrowleft", 0x25},
            {"up", 0x26}, {"arrowup", 0x26},
            {"right", 0x27}, {"arrowright", 0x27},
            {"down", 0x28}, {"arrowdown", 0x28},
            {"print", 0x2C}, {"printscreen", 0x2C}, {"prtsc", 0x2C},
            {"insert", 0x2D}, {"ins", 0x2D},
            {"delete", 0x2E}, {"del", 0x2E},
            {"win", 0x5B}, {"super", 0x5B}, {"super_l", 0x5B}, {"meta", 0x5B}, {"command", 0x5B}, {"cmd", 0x5B}, {"lwin", 0x5B},
            {"rwin", 0x5C}, {"super_r", 0x5C},
            {"apps", 0x5D}, {"menu", 0x5D},
            {"f1", 0x70}, {"f2", 0x71}, {"f3", 0x72}, {"f4", 0x73},
            {"f5", 0x74}, {"f6", 0x75}, {"f7", 0x76}, {"f8", 0x77},
            {"f9", 0x78}, {"f10", 0x79}, {"f11", 0x7A}, {"f12", 0x7B},
            {"f13", 0x7C}, {"f14", 0x7D}, {"f15", 0x7E}, {"f16", 0x7F},
            {"f17", 0x80}, {"f18", 0x81}, {"f19", 0x82}, {"f20", 0x83},
            {"f21", 0x84}, {"f22", 0x85}, {"f23", 0x86}, {"f24", 0x87},
            {"numlock", 0x90}, {"scrolllock", 0x91},
            {"minus", 0xBD}, {"-", 0xBD},
            {"equal", 0xBB}, {"=", 0xBB}, {"plus", 0xBB},
            {"bracketleft", 0xDB}, {"[", 0xDB},
            {"bracketright", 0xDD}, {"]", 0xDD},
            {"backslash", 0xDC}, {"\\", 0xDC},
            {"semicolon", 0xBA}, {";", 0xBA},
            {"apostrophe", 0xDE}, {"'", 0xDE},
            {"comma", 0xBC}, {",", 0xBC},
            {"period", 0xBE}, {".", 0xBE},
            {"slash", 0xBF}, {"/", 0xBF},
            {"grave", 0xC0}, {"`", 0xC0},
            {"volume_mute", 0xAD}, {"volume_down", 0xAE}, {"volume_up", 0xAF}
        };

        private static readonly HashSet<ushort> ExtendedKeys = new HashSet<ushort>
        {
            0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28,
            0x2D, 0x2E, 0x5B, 0x5C, 0x5D, 0xA3, 0xA5
        };

        public static bool IsExtended(ushort vk)
        {
            return ExtendedKeys.Contains(vk);
        }

        public static ushort Resolve(string token, out bool needsShift)
        {
            needsShift = false;
            if (string.IsNullOrEmpty(token)) return 0;
            string t = token.Trim();
            ushort vk;
            if (NamedKeys.TryGetValue(t, out vk)) return vk;
            if (t.Length == 1)
            {
                char ch = t[0];
                if (ch >= 'a' && ch <= 'z') return (ushort)char.ToUpperInvariant(ch);
                if (ch >= 'A' && ch <= 'Z') { needsShift = true; return (ushort)ch; }
                if (ch >= '0' && ch <= '9') return (ushort)ch;
                short scanned = NativeMethods.VkKeyScanEx(ch, NativeMethods.GetKeyboardLayout(0));
                if (scanned != -1)
                {
                    needsShift = ((scanned >> 8) & 1) != 0;
                    return (ushort)(scanned & 0xFF);
                }
            }
            return 0;
        }
    }

    internal static class Program
    {
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
        private static int _activeDisplayIndex = 0;
        private static FrameState _screenFrame = null;
        private static FrameState _appFrame = null;
        private static Dictionary<int, CachedAxElement> _axCache = new Dictionary<int, CachedAxElement>();

        [MTAThread]
        public static void Main(string[] args)
        {
            try
            {
                if (!NativeMethods.SetProcessDpiAwarenessContext(NativeMethods.DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2))
                {
                    NativeMethods.SetProcessDPIAware();
                }
            }
            catch
            {
                try { NativeMethods.SetProcessDPIAware(); } catch { }
            }

            Console.InputEncoding = new UTF8Encoding(false);
            Console.OutputEncoding = new UTF8Encoding(false);

            string line;
            while ((line = Console.ReadLine()) != null)
            {
                if (string.IsNullOrWhiteSpace(line)) continue;
                object id = null;
                try
                {
                    var req = Json.Deserialize<Dictionary<string, object>>(line);
                    if (req != null && req.ContainsKey("id")) id = req["id"];
                    string cmd = GetString(req, "cmd", "");
                    var p = req != null && req.ContainsKey("params") && req["params"] is Dictionary<string, object>
                        ? (Dictionary<string, object>)req["params"]
                        : new Dictionary<string, object>();

                    object result = Dispatch(cmd, p);
                    WriteResponse(id, true, result, null);
                }
                catch (Exception ex)
                {
                    WriteResponse(id, false, null, ex.Message);
                }
            }
        }

        private static void WriteResponse(object id, bool ok, object result, string error)
        {
            var resp = new Dictionary<string, object>
            {
                {"id", id},
                {"ok", ok}
            };
            if (ok) resp["result"] = result;
            else resp["error"] = error;
            Console.WriteLine(Json.Serialize(resp));
            Console.Out.Flush();
        }

        private static object Dispatch(string cmd, Dictionary<string, object> p)
        {
            switch (cmd)
            {
                case "ping": return new Dictionary<string, object> { {"pong", true}, {"pid", Process.GetCurrentProcess().Id} };
                case "list_displays": return CmdListDisplays();
                case "switch_display": return CmdSwitchDisplay(p);
                case "screenshot": return CmdScreenshot(p);
                case "zoom": return CmdZoom(p, false);
                case "cursor_position": return CmdCursorPosition();
                case "mouse_move": return CmdMouseMove(p, false);
                case "left_click": return CmdClick(p, "left", 1, false);
                case "double_click": return CmdClick(p, "left", 2, false);
                case "triple_click": return CmdClick(p, "left", 3, false);
                case "right_click": return CmdClick(p, "right", 1, false);
                case "middle_click": return CmdClick(p, "middle", 1, false);
                case "left_mouse_down": return CmdMouseButton(p, "left", true, false);
                case "left_mouse_up": return CmdMouseButton(p, "left", false, false);
                case "left_click_drag": return CmdDrag(p, false);
                case "scroll": return CmdScroll(p, false);
                case "type": return CmdType(p);
                case "key": return CmdKey(p);
                case "hold_key": return CmdHoldKey(p);
                case "wait": return CmdWait(p);
                case "read_clipboard": return CmdReadClipboard();
                case "write_clipboard": return CmdWriteClipboard(p);
                case "list_apps": return CmdListApps();
                case "open_application": return CmdOpenApplication(p);

                // App-Scoped Mode
                case "app_list_windows": return CmdAppListWindows(p);
                case "app_focus": return CmdAppFocus(p);
                case "app_screenshot": return CmdAppScreenshot(p);
                case "app_zoom": return CmdZoom(p, true);
                case "app_ax_find": return CmdAppAxFind(p);
                case "app_read_element": return CmdAppReadElement(p);
                case "app_click": return CmdAppClick(p);
                case "app_type": return CmdAppType(p);
                case "app_key": return CmdAppKey(p);
                case "app_scroll": return CmdAppScroll(p);
                case "app_drag": return CmdAppDrag(p);

                default:
                    throw new InvalidOperationException("Unknown command: " + cmd);
            }
        }

        // ----------------- Helpers -----------------

        private static string GetString(Dictionary<string, object> p, string key, string defVal)
        {
            if (p == null || !p.ContainsKey(key) || p[key] == null) return defVal;
            return Convert.ToString(p[key]);
        }

        private static int GetInt(Dictionary<string, object> p, string key, int defVal)
        {
            if (p == null || !p.ContainsKey(key) || p[key] == null) return defVal;
            return Convert.ToInt32(p[key]);
        }

        private static double GetDouble(Dictionary<string, object> p, string key, double defVal)
        {
            if (p == null || !p.ContainsKey(key) || p[key] == null) return defVal;
            return Convert.ToDouble(p[key]);
        }

        private static bool GetBool(Dictionary<string, object> p, string key, bool defVal)
        {
            if (p == null || !p.ContainsKey(key) || p[key] == null) return defVal;
            return Convert.ToBoolean(p[key]);
        }

        private static double[] GetDoubleArray(Dictionary<string, object> p, string key)
        {
            if (p == null || !p.ContainsKey(key) || p[key] == null) return null;
            var list = p[key] as System.Collections.IEnumerable;
            if (list == null || p[key] is string) return null;
            var res = new List<double>();
            foreach (var item in list) res.Add(Convert.ToDouble(item));
            return res.ToArray();
        }

        private static string[] GetStringArray(Dictionary<string, object> p, string key)
        {
            if (p == null || !p.ContainsKey(key) || p[key] == null) return new string[0];
            if (p[key] is string) return new[] { (string)p[key] };
            var list = p[key] as System.Collections.IEnumerable;
            if (list == null) return new string[0];
            var res = new List<string>();
            foreach (var item in list) if (item != null) res.Add(Convert.ToString(item));
            return res.ToArray();
        }

        private static IntPtr GetHwnd(Dictionary<string, object> p)
        {
            if (p != null && p.ContainsKey("hwnd") && p["hwnd"] != null)
            {
                return new IntPtr(Convert.ToInt64(p["hwnd"]));
            }
            if (_appFrame != null && _appFrame.Hwnd != IntPtr.Zero) return _appFrame.Hwnd;
            throw new ArgumentException("hwnd is required (or call app_screenshot / app_ax_find first)");
        }

        private static Screen GetActiveScreen()
        {
            var screens = Screen.AllScreens;
            if (screens.Length == 0) throw new InvalidOperationException("No displays detected");
            if (_activeDisplayIndex < 0 || _activeDisplayIndex >= screens.Length) _activeDisplayIndex = 0;
            return screens[_activeDisplayIndex];
        }

        private static Point FrameToPhysical(double fx, double fy, bool appScoped, bool raw)
        {
            if (raw) return new Point((int)Math.Round(fx), (int)Math.Round(fy));
            FrameState fs = appScoped ? _appFrame : _screenFrame;
            if (fs == null)
            {
                var scr = GetActiveScreen();
                return new Point(scr.Bounds.X + (int)Math.Round(fx), scr.Bounds.Y + (int)Math.Round(fy));
            }
            int px = fs.OriginX + (int)Math.Round(fx * fs.ScaleX);
            int py = fs.OriginY + (int)Math.Round(fy * fs.ScaleY);
            return new Point(px, py);
        }

        private static Point PhysicalToFrame(int px, int py, FrameState fs)
        {
            if (fs == null) return new Point(px, py);
            int fx = (int)Math.Round((px - fs.OriginX) / fs.ScaleX);
            int fy = (int)Math.Round((py - fs.OriginY) / fs.ScaleY);
            return new Point(fx, fy);
        }

        private static void ToAbsoluteVirtual(int px, int py, out int dx, out int dy)
        {
            int vx = NativeMethods.GetSystemMetrics(NativeMethods.SM_XVIRTUALSCREEN);
            int vy = NativeMethods.GetSystemMetrics(NativeMethods.SM_YVIRTUALSCREEN);
            int vw = Math.Max(1, NativeMethods.GetSystemMetrics(NativeMethods.SM_CXVIRTUALSCREEN));
            int vh = Math.Max(1, NativeMethods.GetSystemMetrics(NativeMethods.SM_CYVIRTUALSCREEN));
            dx = (int)Math.Round(((px - vx) * 65535.0) / Math.Max(1, vw - 1));
            dy = (int)Math.Round(((py - vy) * 65535.0) / Math.Max(1, vh - 1));
        }

        private static void SendMouseRaw(int px, int py, uint flags, uint mouseData)
        {
            int dx, dy;
            ToAbsoluteVirtual(px, py, out dx, out dy);
            var inp = new NativeMethods.INPUT[1];
            inp[0].type = NativeMethods.INPUT_MOUSE;
            inp[0].u.mi.dx = dx;
            inp[0].u.mi.dy = dy;
            inp[0].u.mi.mouseData = mouseData;
            inp[0].u.mi.dwFlags = flags | NativeMethods.MOUSEEVENTF_ABSOLUTE | NativeMethods.MOUSEEVENTF_VIRTUALDESK;
            NativeMethods.SendInput(1, inp, Marshal.SizeOf(typeof(NativeMethods.INPUT)));
        }

        private static void SmoothMoveTo(int targetX, int targetY, int durationMs)
        {
            if (durationMs <= 0)
            {
                SendMouseRaw(targetX, targetY, NativeMethods.MOUSEEVENTF_MOVE, 0);
                return;
            }
            NativeMethods.POINT start;
            NativeMethods.GetCursorPos(out start);
            int steps = Math.Max(4, Math.Min(30, durationMs / 8));
            int sleepMs = Math.Max(1, durationMs / steps);
            for (int i = 1; i <= steps; i++)
            {
                double t = (double)i / steps;
                double ease = 1.0 - Math.Pow(1.0 - t, 3);
                int cx = (int)Math.Round(start.X + (targetX - start.X) * ease);
                int cy = (int)Math.Round(start.Y + (targetY - start.Y) * ease);
                SendMouseRaw(cx, cy, NativeMethods.MOUSEEVENTF_MOVE, 0);
                if (i < steps) Thread.Sleep(sleepMs);
            }
        }

        private static void SendVk(ushort vk, bool keyUp)
        {
            var inp = new NativeMethods.INPUT[1];
            inp[0].type = NativeMethods.INPUT_KEYBOARD;
            inp[0].u.ki.wVk = vk;
            inp[0].u.ki.wScan = (ushort)NativeMethods.MapVirtualKey(vk, 0);
            uint flags = keyUp ? NativeMethods.KEYEVENTF_KEYUP : 0;
            if (KeyMap.IsExtended(vk)) flags |= NativeMethods.KEYEVENTF_EXTENDEDKEY;
            inp[0].u.ki.dwFlags = flags;
            NativeMethods.SendInput(1, inp, Marshal.SizeOf(typeof(NativeMethods.INPUT)));
        }

        private static void SendUnicodeChar(char ch)
        {
            var inputs = new NativeMethods.INPUT[2];
            inputs[0].type = NativeMethods.INPUT_KEYBOARD;
            inputs[0].u.ki.wScan = ch;
            inputs[0].u.ki.dwFlags = NativeMethods.KEYEVENTF_UNICODE;

            inputs[1].type = NativeMethods.INPUT_KEYBOARD;
            inputs[1].u.ki.wScan = ch;
            inputs[1].u.ki.dwFlags = NativeMethods.KEYEVENTF_UNICODE | NativeMethods.KEYEVENTF_KEYUP;

            NativeMethods.SendInput(2, inputs, Marshal.SizeOf(typeof(NativeMethods.INPUT)));
        }

        private static byte[] EncodeBitmap(Bitmap bmp, string format, int quality, out string mimeType)
        {
            using (var ms = new MemoryStream())
            {
                if (string.Equals(format, "png", StringComparison.OrdinalIgnoreCase))
                {
                    mimeType = "image/png";
                    bmp.Save(ms, ImageFormat.Png);
                }
                else
                {
                    mimeType = "image/jpeg";
                    var codec = ImageCodecInfo.GetImageEncoders().FirstOrDefault(c => c.FormatID == ImageFormat.Jpeg.Guid);
                    if (codec != null)
                    {
                        var ep = new EncoderParameters(1);
                        ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)Math.Max(20, Math.Min(100, quality)));
                        bmp.Save(ms, codec, ep);
                    }
                    else
                    {
                        bmp.Save(ms, ImageFormat.Jpeg);
                    }
                }
                return ms.ToArray();
            }
        }

        private static Bitmap ResizeBitmap(Bitmap src, int maxWidth, int maxHeight, out double scaleX, out double scaleY)
        {
            double ratio = 1.0;
            if (maxWidth > 0 && src.Width > maxWidth) ratio = Math.Min(ratio, (double)maxWidth / src.Width);
            if (maxHeight > 0 && src.Height > maxHeight) ratio = Math.Min(ratio, (double)maxHeight / src.Height);

            int dstW = Math.Max(1, (int)Math.Round(src.Width * ratio));
            int dstH = Math.Max(1, (int)Math.Round(src.Height * ratio));
            scaleX = (double)src.Width / dstW;
            scaleY = (double)src.Height / dstH;

            if (dstW == src.Width && dstH == src.Height)
            {
                return (Bitmap)src.Clone();
            }

            var dst = new Bitmap(dstW, dstH, PixelFormat.Format24bppRgb);
            using (var g = Graphics.FromImage(dst))
            {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.SmoothingMode = SmoothingMode.HighQuality;
                g.DrawImage(src, 0, 0, dstW, dstH);
            }
            return dst;
        }

        private static NativeMethods.RECT GetWindowBounds(IntPtr hwnd)
        {
            NativeMethods.RECT r;
            if (NativeMethods.DwmGetWindowAttribute(hwnd, NativeMethods.DWMWA_EXTENDED_FRAME_BOUNDS, out r, Marshal.SizeOf(typeof(NativeMethods.RECT))) == 0
                && r.Width > 0 && r.Height > 0)
            {
                return r;
            }
            NativeMethods.GetWindowRect(hwnd, out r);
            return r;
        }

        private static void FocusHwnd(IntPtr hwnd)
        {
            if (NativeMethods.IsIconic(hwnd))
            {
                NativeMethods.ShowWindow(hwnd, NativeMethods.SW_RESTORE);
                Thread.Sleep(60);
            }
            IntPtr fg = NativeMethods.GetForegroundWindow();
            if (fg == hwnd) return;

            uint fgPid, targetPid;
            uint fgThread = NativeMethods.GetWindowThreadProcessId(fg, out fgPid);
            uint curThread = NativeMethods.GetCurrentThreadId();
            uint targetThread = NativeMethods.GetWindowThreadProcessId(hwnd, out targetPid);

            bool attachedFg = false, attachedTarget = false;
            try
            {
                if (fgThread != 0 && fgThread != curThread)
                    attachedFg = NativeMethods.AttachThreadInput(curThread, fgThread, true);
                if (targetThread != 0 && targetThread != curThread)
                    attachedTarget = NativeMethods.AttachThreadInput(curThread, targetThread, true);
                NativeMethods.ShowWindow(hwnd, NativeMethods.SW_SHOW);
                NativeMethods.SetForegroundWindow(hwnd);
            }
            finally
            {
                if (attachedTarget) NativeMethods.AttachThreadInput(curThread, targetThread, false);
                if (attachedFg) NativeMethods.AttachThreadInput(curThread, fgThread, false);
            }
            Thread.Sleep(40);
        }

        // ----------------- Desktop Commands -----------------

        private static object CmdListDisplays()
        {
            var screens = Screen.AllScreens;
            var list = new List<Dictionary<string, object>>();
            for (int i = 0; i < screens.Length; i++)
            {
                var s = screens[i];
                list.Add(new Dictionary<string, object>
                {
                    {"index", i},
                    {"name", s.DeviceName},
                    {"primary", s.Primary},
                    {"active", i == _activeDisplayIndex},
                    {"x", s.Bounds.X},
                    {"y", s.Bounds.Y},
                    {"width", s.Bounds.Width},
                    {"height", s.Bounds.Height}
                });
            }
            return new Dictionary<string, object> { {"displays", list}, {"activeIndex", _activeDisplayIndex} };
        }

        private static object CmdSwitchDisplay(Dictionary<string, object> p)
        {
            int idx = GetInt(p, "displayIndex", 0);
            var screens = Screen.AllScreens;
            if (idx < 0 || idx >= screens.Length)
                throw new ArgumentOutOfRangeException("displayIndex", "Display index out of range (0.." + (screens.Length - 1) + ")");
            _activeDisplayIndex = idx;
            return CmdListDisplays();
        }

        private static object CmdScreenshot(Dictionary<string, object> p)
        {
            if (p.ContainsKey("displayIndex") && p["displayIndex"] != null)
            {
                int idx = GetInt(p, "displayIndex", _activeDisplayIndex);
                if (idx >= 0 && idx < Screen.AllScreens.Length) _activeDisplayIndex = idx;
            }
            var scr = GetActiveScreen();
            int maxWidth = GetInt(p, "maxWidth", 1280);
            int maxHeight = GetInt(p, "maxHeight", 800);
            string format = GetString(p, "format", "jpeg");
            int quality = GetInt(p, "quality", 85);

            var fullBmp = new Bitmap(scr.Bounds.Width, scr.Bounds.Height, PixelFormat.Format24bppRgb);
            using (var g = Graphics.FromImage(fullBmp))
            {
                IntPtr hdcDest = g.GetHdc();
                IntPtr hdcSrc = NativeMethods.GetDC(IntPtr.Zero);
                try
                {
                    NativeMethods.BitBlt(hdcDest, 0, 0, scr.Bounds.Width, scr.Bounds.Height, hdcSrc, scr.Bounds.X, scr.Bounds.Y, NativeMethods.SRCCOPY | NativeMethods.CAPTUREBLT);
                }
                finally
                {
                    NativeMethods.ReleaseDC(IntPtr.Zero, hdcSrc);
                    g.ReleaseHdc(hdcDest);
                }
            }

            double scaleX, scaleY;
            using (var scaled = ResizeBitmap(fullBmp, maxWidth, maxHeight, out scaleX, out scaleY))
            {
                if (_screenFrame != null && _screenFrame.FullBitmap != null) _screenFrame.FullBitmap.Dispose();
                _screenFrame = new FrameState
                {
                    FullBitmap = fullBmp,
                    OriginX = scr.Bounds.X,
                    OriginY = scr.Bounds.Y,
                    PhysicalWidth = scr.Bounds.Width,
                    PhysicalHeight = scr.Bounds.Height,
                    ImageWidth = scaled.Width,
                    ImageHeight = scaled.Height,
                    ScaleX = scaleX,
                    ScaleY = scaleY,
                    Hwnd = IntPtr.Zero
                };

                string mime;
                byte[] bytes = EncodeBitmap(scaled, format, quality, out mime);

                NativeMethods.POINT cur;
                NativeMethods.GetCursorPos(out cur);
                var curFrame = PhysicalToFrame(cur.X, cur.Y, _screenFrame);

                return new Dictionary<string, object>
                {
                    {"imageBase64", Convert.ToBase64String(bytes)},
                    {"mimeType", mime},
                    {"imageWidth", scaled.Width},
                    {"imageHeight", scaled.Height},
                    {"physicalWidth", scr.Bounds.Width},
                    {"physicalHeight", scr.Bounds.Height},
                    {"originX", scr.Bounds.X},
                    {"originY", scr.Bounds.Y},
                    {"scaleX", scaleX},
                    {"scaleY", scaleY},
                    {"displayIndex", _activeDisplayIndex},
                    {"cursor", new[] { curFrame.X, curFrame.Y }}
                };
            }
        }

        private static object CmdZoom(Dictionary<string, object> p, bool appScoped)
        {
            FrameState fs = appScoped ? _appFrame : _screenFrame;
            if (fs == null || fs.FullBitmap == null)
                throw new InvalidOperationException("No cached screenshot available. Take a screenshot first.");

            double[] region = GetDoubleArray(p, "region");
            if (region == null || region.Length != 4)
                throw new ArgumentException("region must be [x0, y0, x1, y1]");

            int x0 = Math.Max(0, Math.Min(fs.PhysicalWidth - 1, (int)Math.Floor(region[0] * fs.ScaleX)));
            int y0 = Math.Max(0, Math.Min(fs.PhysicalHeight - 1, (int)Math.Floor(region[1] * fs.ScaleY)));
            int x1 = Math.Max(x0 + 1, Math.Min(fs.PhysicalWidth, (int)Math.Ceiling(region[2] * fs.ScaleX)));
            int y1 = Math.Max(y0 + 1, Math.Min(fs.PhysicalHeight, (int)Math.Ceiling(region[3] * fs.ScaleY)));

            int cw = x1 - x0;
            int ch = y1 - y0;
            int maxWidth = GetInt(p, "maxWidth", 1280);
            string format = GetString(p, "format", "png");
            int quality = GetInt(p, "quality", 92);

            using (var crop = fs.FullBitmap.Clone(new Rectangle(x0, y0, cw, ch), fs.FullBitmap.PixelFormat))
            {
                double sx, sy;
                using (var outBmp = ResizeBitmap(crop, maxWidth, maxWidth, out sx, out sy))
                {
                    string mime;
                    byte[] bytes = EncodeBitmap(outBmp, format, quality, out mime);
                    return new Dictionary<string, object>
                    {
                        {"imageBase64", Convert.ToBase64String(bytes)},
                        {"mimeType", mime},
                        {"cropWidth", outBmp.Width},
                        {"cropHeight", outBmp.Height},
                        {"region", region},
                        {"coordinateFrame", new Dictionary<string, object> { {"width", fs.ImageWidth}, {"height", fs.ImageHeight} }}
                    };
                }
            }
        }

        private static object CmdCursorPosition()
        {
            NativeMethods.POINT cur;
            NativeMethods.GetCursorPos(out cur);
            var f = PhysicalToFrame(cur.X, cur.Y, _screenFrame);
            return new Dictionary<string, object>
            {
                {"coordinate", new[] { f.X, f.Y }},
                {"physical", new[] { cur.X, cur.Y }}
            };
        }

        private static object CmdMouseMove(Dictionary<string, object> p, bool appScoped)
        {
            double[] coord = GetDoubleArray(p, "coordinate");
            if (coord == null || coord.Length != 2) throw new ArgumentException("coordinate [x, y] required");
            bool raw = GetBool(p, "raw", false);
            int durationMs = GetInt(p, "durationMs", 60);
            var pt = FrameToPhysical(coord[0], coord[1], appScoped, raw);
            SmoothMoveTo(pt.X, pt.Y, durationMs);
            return new Dictionary<string, object> { {"moved", true}, {"physical", new[] { pt.X, pt.Y }} };
        }

        private static void PressModifiers(string[] mods, bool keyUp)
        {
            if (mods == null) return;
            var list = keyUp ? mods.Reverse() : mods;
            foreach (var m in list)
            {
                bool s;
                ushort vk = KeyMap.Resolve(m, out s);
                if (vk != 0) SendVk(vk, keyUp);
            }
        }

        private static object CmdClick(Dictionary<string, object> p, string button, int count, bool appScoped)
        {
            double[] coord = GetDoubleArray(p, "coordinate");
            bool raw = GetBool(p, "raw", false);
            int moveMs = GetInt(p, "moveMs", 35);
            string[] mods = GetStringArray(p, "modifiers");

            Point pt;
            if (coord != null && coord.Length == 2)
            {
                pt = FrameToPhysical(coord[0], coord[1], appScoped, raw);
                SmoothMoveTo(pt.X, pt.Y, moveMs);
                Thread.Sleep(10);
            }
            else
            {
                NativeMethods.POINT cur;
                NativeMethods.GetCursorPos(out cur);
                pt = new Point(cur.X, cur.Y);
            }

            uint downFlag = NativeMethods.MOUSEEVENTF_LEFTDOWN;
            uint upFlag = NativeMethods.MOUSEEVENTF_LEFTUP;
            if (button == "right") { downFlag = NativeMethods.MOUSEEVENTF_RIGHTDOWN; upFlag = NativeMethods.MOUSEEVENTF_RIGHTUP; }
            else if (button == "middle") { downFlag = NativeMethods.MOUSEEVENTF_MIDDLEDOWN; upFlag = NativeMethods.MOUSEEVENTF_MIDDLEUP; }

            PressModifiers(mods, false);
            try
            {
                for (int i = 0; i < count; i++)
                {
                    SendMouseRaw(pt.X, pt.Y, downFlag, 0);
                    Thread.Sleep(15);
                    SendMouseRaw(pt.X, pt.Y, upFlag, 0);
                    if (i < count - 1) Thread.Sleep(45);
                }
            }
            finally
            {
                PressModifiers(mods, true);
            }

            return new Dictionary<string, object> { {"clicked", true}, {"button", button}, {"count", count}, {"physical", new[] { pt.X, pt.Y }} };
        }

        private static object CmdMouseButton(Dictionary<string, object> p, string button, bool down, bool appScoped)
        {
            double[] coord = GetDoubleArray(p, "coordinate");
            bool raw = GetBool(p, "raw", false);
            Point pt;
            if (coord != null && coord.Length == 2)
            {
                pt = FrameToPhysical(coord[0], coord[1], appScoped, raw);
                SendMouseRaw(pt.X, pt.Y, NativeMethods.MOUSEEVENTF_MOVE, 0);
            }
            else
            {
                NativeMethods.POINT cur;
                NativeMethods.GetCursorPos(out cur);
                pt = new Point(cur.X, cur.Y);
            }
            uint flag = down ? NativeMethods.MOUSEEVENTF_LEFTDOWN : NativeMethods.MOUSEEVENTF_LEFTUP;
            SendMouseRaw(pt.X, pt.Y, flag, 0);
            return new Dictionary<string, object> { {"ok", true}, {"down", down}, {"physical", new[] { pt.X, pt.Y }} };
        }

        private static object CmdDrag(Dictionary<string, object> p, bool appScoped)
        {
            double[] start = GetDoubleArray(p, "start_coordinate");
            double[] end = GetDoubleArray(p, "coordinate");
            if (start == null || start.Length != 2 || end == null || end.Length != 2)
                throw new ArgumentException("start_coordinate and coordinate [x, y] required");
            bool raw = GetBool(p, "raw", false);
            int durationMs = GetInt(p, "durationMs", 220);

            var p1 = FrameToPhysical(start[0], start[1], appScoped, raw);
            var p2 = FrameToPhysical(end[0], end[1], appScoped, raw);

            SmoothMoveTo(p1.X, p1.Y, 30);
            Thread.Sleep(25);
            SendMouseRaw(p1.X, p1.Y, NativeMethods.MOUSEEVENTF_LEFTDOWN, 0);
            Thread.Sleep(35);
            SmoothMoveTo(p2.X, p2.Y, durationMs);
            Thread.Sleep(35);
            SendMouseRaw(p2.X, p2.Y, NativeMethods.MOUSEEVENTF_LEFTUP, 0);

            return new Dictionary<string, object> { {"dragged", true}, {"from", new[] { p1.X, p1.Y }}, {"to", new[] { p2.X, p2.Y }} };
        }

        private static object CmdScroll(Dictionary<string, object> p, bool appScoped)
        {
            double[] coord = GetDoubleArray(p, "coordinate");
            bool raw = GetBool(p, "raw", false);
            string dir = GetString(p, "direction", "down").ToLowerInvariant();
            int amount = GetInt(p, "amount", 3);

            Point pt;
            if (coord != null && coord.Length == 2)
            {
                pt = FrameToPhysical(coord[0], coord[1], appScoped, raw);
                SendMouseRaw(pt.X, pt.Y, NativeMethods.MOUSEEVENTF_MOVE, 0);
                Thread.Sleep(10);
            }
            else
            {
                NativeMethods.POINT cur;
                NativeMethods.GetCursorPos(out cur);
                pt = new Point(cur.X, cur.Y);
            }

            uint flag = (dir == "left" || dir == "right") ? NativeMethods.MOUSEEVENTF_HWHEEL : NativeMethods.MOUSEEVENTF_WHEEL;
            int sign = (dir == "up" || dir == "right") ? 1 : -1;
            int delta = sign * 120 * Math.Max(1, amount);
            SendMouseRaw(pt.X, pt.Y, flag, unchecked((uint)delta));

            return new Dictionary<string, object> { {"scrolled", true}, {"direction", dir}, {"amount", amount} };
        }

        private static object CmdType(Dictionary<string, object> p)
        {
            string text = GetString(p, "text", "");
            int delayMs = GetInt(p, "delayMs", 0);
            foreach (char ch in text)
            {
                if (ch == '\r') continue;
                if (ch == '\n')
                {
                    SendVk(0x0D, false);
                    SendVk(0x0D, true);
                }
                else if (ch == '\t')
                {
                    SendVk(0x09, false);
                    SendVk(0x09, true);
                }
                else
                {
                    SendUnicodeChar(ch);
                }
                if (delayMs > 0) Thread.Sleep(delayMs);
            }
            return new Dictionary<string, object> { {"typed", text.Length} };
        }

        private static object CmdKey(Dictionary<string, object> p)
        {
            string combo = GetString(p, "text", GetString(p, "key", ""));
            if (string.IsNullOrWhiteSpace(combo)) throw new ArgumentException("key/text required");
            int repeat = Math.Max(1, GetInt(p, "repeat", 1));

            for (int r = 0; r < repeat; r++)
            {
                var parts = combo.Split(new[] { '+' }, StringSplitOptions.RemoveEmptyEntries);
                var vks = new List<ushort>();
                bool needShift = false;
                foreach (var part in parts)
                {
                    bool s;
                    ushort vk = KeyMap.Resolve(part, out s);
                    if (vk == 0) throw new ArgumentException("Unknown key token: " + part);
                    if (s && !vks.Contains(0x10)) needShift = true;
                    vks.Add(vk);
                }
                if (needShift && !vks.Contains(0x10)) vks.Insert(0, 0x10);

                foreach (var vk in vks) { SendVk(vk, false); Thread.Sleep(8); }
                Thread.Sleep(15);
                for (int i = vks.Count - 1; i >= 0; i--) { SendVk(vks[i], true); Thread.Sleep(8); }
                if (r < repeat - 1) Thread.Sleep(30);
            }
            return new Dictionary<string, object> { {"pressed", combo}, {"repeat", repeat} };
        }

        private static object CmdHoldKey(Dictionary<string, object> p)
        {
            string token = GetString(p, "text", GetString(p, "key", ""));
            int durationMs = Math.Max(50, Math.Min(10000, (int)(GetDouble(p, "duration", 0.5) * 1000)));
            bool s;
            ushort vk = KeyMap.Resolve(token, out s);
            if (vk == 0) throw new ArgumentException("Unknown key: " + token);
            SendVk(vk, false);
            Thread.Sleep(durationMs);
            SendVk(vk, true);
            return new Dictionary<string, object> { {"held", token}, {"durationMs", durationMs} };
        }

        private static object CmdWait(Dictionary<string, object> p)
        {
            double seconds = GetDouble(p, "duration", 1.0);
            int ms = Math.Max(0, Math.Min(30000, (int)Math.Round(seconds * 1000)));
            Thread.Sleep(ms);
            return new Dictionary<string, object> { {"waitedMs", ms} };
        }

        private static T RunOnSta<T>(Func<T> fn)
        {
            T result = default(T);
            Exception error = null;
            var th = new Thread(() =>
            {
                try { result = fn(); }
                catch (Exception ex) { error = ex; }
            });
            th.SetApartmentState(ApartmentState.STA);
            th.Start();
            th.Join(5000);
            if (error != null) throw error;
            return result;
        }

        private static object CmdReadClipboard()
        {
            string text = RunOnSta(() => Clipboard.ContainsText() ? Clipboard.GetText() : "");
            return new Dictionary<string, object> { {"text", text} };
        }

        private static object CmdWriteClipboard(Dictionary<string, object> p)
        {
            string text = GetString(p, "text", "");
            RunOnSta(() => { Clipboard.SetText(text); return true; });
            return new Dictionary<string, object> { {"written", text.Length} };
        }

        private static object CmdListApps()
        {
            var procs = Process.GetProcesses()
                .Where(pr => pr.MainWindowHandle != IntPtr.Zero && !string.IsNullOrEmpty(pr.MainWindowTitle))
                .Select(pr => new Dictionary<string, object>
                {
                    {"pid", pr.Id},
                    {"name", pr.ProcessName},
                    {"title", pr.MainWindowTitle},
                    {"hwnd", pr.MainWindowHandle.ToInt64()}
                })
                .ToList();
            return new Dictionary<string, object> { {"apps", procs} };
        }

        private static object CmdOpenApplication(Dictionary<string, object> p)
        {
            string target = GetString(p, "app", GetString(p, "name", ""));
            string args = GetString(p, "args", "");
            if (string.IsNullOrWhiteSpace(target)) throw new ArgumentException("app/name required");
            var psi = new ProcessStartInfo
            {
                FileName = target,
                Arguments = args,
                UseShellExecute = true
            };
            var pr = Process.Start(psi);
            return new Dictionary<string, object> { {"launched", target}, {"pid", pr != null ? pr.Id : 0} };
        }

        // ----------------- App-Scoped Commands -----------------

        private static object CmdAppListWindows(Dictionary<string, object> p)
        {
            string filter = GetString(p, "query", "").ToLowerInvariant();
            IntPtr fg = NativeMethods.GetForegroundWindow();
            var list = new List<Dictionary<string, object>>();

            NativeMethods.EnumWindows((hwnd, lParam) =>
            {
                if (!NativeMethods.IsWindowVisible(hwnd)) return true;
                int cloaked = 0;
                NativeMethods.DwmGetWindowAttribute(hwnd, NativeMethods.DWMWA_CLOAKED, out cloaked, sizeof(int));
                if (cloaked != 0) return true;

                int len = NativeMethods.GetWindowTextLength(hwnd);
                if (len <= 0) return true;
                var sb = new StringBuilder(len + 1);
                NativeMethods.GetWindowText(hwnd, sb, sb.Capacity);
                string title = sb.ToString().Trim();
                if (string.IsNullOrEmpty(title)) return true;

                var rect = GetWindowBounds(hwnd);
                if (rect.Width < 30 || rect.Height < 30) return true;

                uint pid;
                NativeMethods.GetWindowThreadProcessId(hwnd, out pid);
                string procName = "";
                try { procName = Process.GetProcessById((int)pid).ProcessName; } catch { }

                if (!string.IsNullOrEmpty(filter) &&
                    !title.ToLowerInvariant().Contains(filter) &&
                    !procName.ToLowerInvariant().Contains(filter))
                {
                    return true;
                }

                var cls = new StringBuilder(128);
                NativeMethods.GetClassName(hwnd, cls, cls.Capacity);

                list.Add(new Dictionary<string, object>
                {
                    {"hwnd", hwnd.ToInt64()},
                    {"pid", pid},
                    {"processName", procName},
                    {"className", cls.ToString()},
                    {"title", title},
                    {"isMinimized", NativeMethods.IsIconic(hwnd)},
                    {"isForeground", hwnd == fg},
                    {"bounds", new Dictionary<string, object> { {"x", rect.Left}, {"y", rect.Top}, {"width", rect.Width}, {"height", rect.Height} }}
                });
                return true;
            }, IntPtr.Zero);

            return new Dictionary<string, object> { {"windows", list} };
        }

        private static object CmdAppFocus(Dictionary<string, object> p)
        {
            IntPtr hwnd = GetHwnd(p);
            FocusHwnd(hwnd);
            return new Dictionary<string, object> { {"focused", true}, {"hwnd", hwnd.ToInt64()} };
        }

        private static object CmdAppScreenshot(Dictionary<string, object> p)
        {
            IntPtr hwnd = GetHwnd(p);
            if (NativeMethods.IsIconic(hwnd))
            {
                NativeMethods.ShowWindow(hwnd, NativeMethods.SW_RESTORE);
                Thread.Sleep(120);
            }
            var rect = GetWindowBounds(hwnd);
            if (rect.Width <= 0 || rect.Height <= 0)
                throw new InvalidOperationException("Window has invalid bounds");

            int maxWidth = GetInt(p, "maxWidth", 1280);
            int maxHeight = GetInt(p, "maxHeight", 900);
            string format = GetString(p, "format", "jpeg");
            int quality = GetInt(p, "quality", 85);

            var fullBmp = new Bitmap(rect.Width, rect.Height, PixelFormat.Format24bppRgb);
            bool captured = false;
            using (var g = Graphics.FromImage(fullBmp))
            {
                IntPtr hdc = g.GetHdc();
                try
                {
                    captured = NativeMethods.PrintWindow(hwnd, hdc, NativeMethods.PW_RENDERFULLCONTENT);
                }
                finally
                {
                    g.ReleaseHdc(hdc);
                }
            }

            if (!captured)
            {
                FocusHwnd(hwnd);
                using (var g = Graphics.FromImage(fullBmp))
                {
                    IntPtr hdcDest = g.GetHdc();
                    IntPtr hdcSrc = NativeMethods.GetDC(IntPtr.Zero);
                    try
                    {
                        NativeMethods.BitBlt(hdcDest, 0, 0, rect.Width, rect.Height, hdcSrc, rect.Left, rect.Top, NativeMethods.SRCCOPY | NativeMethods.CAPTUREBLT);
                    }
                    finally
                    {
                        NativeMethods.ReleaseDC(IntPtr.Zero, hdcSrc);
                        g.ReleaseHdc(hdcDest);
                    }
                }
            }

            double scaleX, scaleY;
            using (var scaled = ResizeBitmap(fullBmp, maxWidth, maxHeight, out scaleX, out scaleY))
            {
                if (_appFrame != null && _appFrame.FullBitmap != null) _appFrame.FullBitmap.Dispose();
                _appFrame = new FrameState
                {
                    FullBitmap = fullBmp,
                    OriginX = rect.Left,
                    OriginY = rect.Top,
                    PhysicalWidth = rect.Width,
                    PhysicalHeight = rect.Height,
                    ImageWidth = scaled.Width,
                    ImageHeight = scaled.Height,
                    ScaleX = scaleX,
                    ScaleY = scaleY,
                    Hwnd = hwnd
                };

                string mime;
                byte[] bytes = EncodeBitmap(scaled, format, quality, out mime);
                return new Dictionary<string, object>
                {
                    {"hwnd", hwnd.ToInt64()},
                    {"imageBase64", Convert.ToBase64String(bytes)},
                    {"mimeType", mime},
                    {"imageWidth", scaled.Width},
                    {"imageHeight", scaled.Height},
                    {"windowBounds", new Dictionary<string, object> { {"x", rect.Left}, {"y", rect.Top}, {"width", rect.Width}, {"height", rect.Height} }},
                    {"scaleX", scaleX},
                    {"scaleY", scaleY}
                };
            }
        }

        private static object CmdAppAxFind(Dictionary<string, object> p)
        {
            IntPtr hwnd = GetHwnd(p);
            string query = GetString(p, "query", "").ToLowerInvariant();
            string roleFilter = GetString(p, "role", "").ToLowerInvariant();
            int maxResults = Math.Max(1, Math.Min(200, GetInt(p, "maxResults", 80)));
            int maxDepth = Math.Max(1, Math.Min(20, GetInt(p, "maxDepth", 10)));
            bool interactiveOnly = GetBool(p, "interactiveOnly", true);

            var rect = GetWindowBounds(hwnd);
            double scaleX = (_appFrame != null && _appFrame.Hwnd == hwnd) ? _appFrame.ScaleX : 1.0;
            double scaleY = (_appFrame != null && _appFrame.Hwnd == hwnd) ? _appFrame.ScaleY : 1.0;
            int originX = (_appFrame != null && _appFrame.Hwnd == hwnd) ? _appFrame.OriginX : rect.Left;
            int originY = (_appFrame != null && _appFrame.Hwnd == hwnd) ? _appFrame.OriginY : rect.Top;

            var root = AutomationElement.FromHandle(hwnd);
            if (root == null) throw new InvalidOperationException("Failed to attach UIAutomation to hwnd");

            _axCache.Clear();
            var items = new List<Dictionary<string, object>>();
            int nextIndex = 1;

            var interactiveTypes = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                "Button", "Edit", "CheckBox", "RadioButton", "ComboBox", "ListItem",
                "MenuItem", "TabItem", "Hyperlink", "Slider", "Spinner", "TreeItem",
                "DataItem", "Document", "SplitButton", "MenuBar", "ToolBar"
            };

            var queue = new Queue<Tuple<AutomationElement, int>>();
            queue.Enqueue(Tuple.Create(root, 0));
            var walker = TreeWalker.ControlViewWalker;

            int visited = 0;
            while (queue.Count > 0 && items.Count < maxResults && visited < 1500)
            {
                var cur = queue.Dequeue();
                var el = cur.Item1;
                int depth = cur.Item2;
                visited++;

                if (depth > 0)
                {
                    try
                    {
                        var curProps = el.Current;
                        if (!curProps.IsOffscreen)
                        {
                            string role = curProps.ControlType != null
                                ? curProps.ControlType.ProgrammaticName.Replace("ControlType.", "")
                                : "Unknown";
                            string name = curProps.Name ?? "";
                            string autoId = curProps.AutomationId ?? "";
                            string cls = curProps.ClassName ?? "";
                            var br = curProps.BoundingRectangle;

                            bool validBox = !br.IsEmpty && !double.IsInfinity(br.Width) && br.Width >= 2 && br.Height >= 2;
                            bool passInteractive = !interactiveOnly || interactiveTypes.Contains(role) || !string.IsNullOrEmpty(name);
                            bool passRole = string.IsNullOrEmpty(roleFilter) || role.ToLowerInvariant().Contains(roleFilter);
                            bool passQuery = string.IsNullOrEmpty(query) ||
                                name.ToLowerInvariant().Contains(query) ||
                                autoId.ToLowerInvariant().Contains(query) ||
                                role.ToLowerInvariant().Contains(query);

                            if (validBox && passInteractive && passRole && passQuery)
                            {
                                int fx = (int)Math.Round((br.Left - originX) / scaleX);
                                int fy = (int)Math.Round((br.Top - originY) / scaleY);
                                int fw = Math.Max(1, (int)Math.Round(br.Width / scaleX));
                                int fh = Math.Max(1, (int)Math.Round(br.Height / scaleY));

                                int idx = nextIndex++;
                                var cached = new CachedAxElement
                                {
                                    Index = idx,
                                    Element = el,
                                    Role = role,
                                    Name = name,
                                    AutomationId = autoId,
                                    ClassName = cls,
                                    ScreenX = (int)Math.Round(br.Left),
                                    ScreenY = (int)Math.Round(br.Top),
                                    ScreenW = (int)Math.Round(br.Width),
                                    ScreenH = (int)Math.Round(br.Height),
                                    FrameX = fx,
                                    FrameY = fy,
                                    FrameW = fw,
                                    FrameH = fh,
                                    IsEnabled = curProps.IsEnabled,
                                    HasFocus = curProps.HasKeyboardFocus
                                };
                                _axCache[idx] = cached;

                                var item = new Dictionary<string, object>
                                {
                                    {"element_index", idx},
                                    {"role", role},
                                    {"name", name.Length > 120 ? name.Substring(0, 120) : name},
                                    {"box", new[] { fx, fy, fw, fh }},
                                    {"center", new[] { fx + fw / 2, fy + fh / 2 }},
                                    {"enabled", curProps.IsEnabled}
                                };
                                if (!string.IsNullOrEmpty(autoId)) item["automationId"] = autoId;
                                if (curProps.HasKeyboardFocus) item["focused"] = true;
                                items.Add(item);
                            }
                        }
                    }
                    catch { }
                }

                if (depth < maxDepth)
                {
                    try
                    {
                        var child = walker.GetFirstChild(el);
                        int childCount = 0;
                        while (child != null && childCount < 200)
                        {
                            queue.Enqueue(Tuple.Create(child, depth + 1));
                            child = walker.GetNextSibling(child);
                            childCount++;
                        }
                    }
                    catch { }
                }
            }

            if (_appFrame == null || _appFrame.Hwnd != hwnd)
            {
                _appFrame = new FrameState
                {
                    Hwnd = hwnd,
                    OriginX = rect.Left,
                    OriginY = rect.Top,
                    PhysicalWidth = rect.Width,
                    PhysicalHeight = rect.Height,
                    ImageWidth = rect.Width,
                    ImageHeight = rect.Height,
                    ScaleX = 1.0,
                    ScaleY = 1.0
                };
            }

            return new Dictionary<string, object>
            {
                {"hwnd", hwnd.ToInt64()},
                {"count", items.Count},
                {"elements", items}
            };
        }

        private static object CmdAppReadElement(Dictionary<string, object> p)
        {
            int idx = GetInt(p, "element_index", -1);
            CachedAxElement cached;
            if (!_axCache.TryGetValue(idx, out cached))
                throw new ArgumentException("element_index not found. Call app_ax_find first.");

            var el = cached.Element;
            var info = new Dictionary<string, object>
            {
                {"element_index", idx},
                {"role", cached.Role},
                {"name", el.Current.Name ?? ""},
                {"automationId", el.Current.AutomationId ?? ""},
                {"className", el.Current.ClassName ?? ""},
                {"enabled", el.Current.IsEnabled},
                {"focused", el.Current.HasKeyboardFocus},
                {"box", new[] { cached.FrameX, cached.FrameY, cached.FrameW, cached.FrameH }}
            };

            object pat;
            if (el.TryGetCurrentPattern(ValuePattern.Pattern, out pat))
            {
                info["value"] = ((ValuePattern)pat).Current.Value;
                info["isReadOnly"] = ((ValuePattern)pat).Current.IsReadOnly;
            }
            if (el.TryGetCurrentPattern(TogglePattern.Pattern, out pat))
            {
                info["toggleState"] = ((TogglePattern)pat).Current.ToggleState.ToString();
            }
            if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat))
            {
                info["isSelected"] = ((SelectionItemPattern)pat).Current.IsSelected;
            }
            return info;
        }

        private static object CmdAppClick(Dictionary<string, object> p)
        {
            IntPtr hwnd = GetHwnd(p);
            string button = GetString(p, "button", "left");
            int count = GetInt(p, "count", 1);
            bool usePattern = GetBool(p, "usePattern", false);

            if (p.ContainsKey("element_index") && p["element_index"] != null)
            {
                int idx = GetInt(p, "element_index", -1);
                CachedAxElement cached;
                if (!_axCache.TryGetValue(idx, out cached))
                    throw new ArgumentException("element_index not found. Call app_ax_find first.");

                if (usePattern && button == "left" && count == 1)
                {
                    object pat;
                    if (cached.Element.TryGetCurrentPattern(InvokePattern.Pattern, out pat))
                    {
                        ((InvokePattern)pat).Invoke();
                        return new Dictionary<string, object> { {"clicked", true}, {"method", "InvokePattern"}, {"element_index", idx} };
                    }
                    if (cached.Element.TryGetCurrentPattern(TogglePattern.Pattern, out pat))
                    {
                        ((TogglePattern)pat).Toggle();
                        return new Dictionary<string, object> { {"clicked", true}, {"method", "TogglePattern"}, {"element_index", idx} };
                    }
                }

                FocusHwnd(hwnd);
                int cx = cached.ScreenX + cached.ScreenW / 2;
                int cy = cached.ScreenY + cached.ScreenH / 2;
                var clickParams = new Dictionary<string, object>
                {
                    {"coordinate", new object[] { cx, cy }},
                    {"raw", true},
                    {"moveMs", GetInt(p, "moveMs", 30)},
                    {"modifiers", p.ContainsKey("modifiers") ? p["modifiers"] : null}
                };
                return CmdClick(clickParams, button, count, false);
            }

            FocusHwnd(hwnd);
            return CmdClick(p, button, count, true);
        }

        private static object CmdAppType(Dictionary<string, object> p)
        {
            IntPtr hwnd = GetHwnd(p);
            string text = GetString(p, "text", "");
            bool replace = GetBool(p, "replace", false);

            if (p.ContainsKey("element_index") && p["element_index"] != null)
            {
                int idx = GetInt(p, "element_index", -1);
                CachedAxElement cached;
                if (!_axCache.TryGetValue(idx, out cached))
                    throw new ArgumentException("element_index not found. Call app_ax_find first.");

                object pat;
                if (replace && cached.Element.TryGetCurrentPattern(ValuePattern.Pattern, out pat))
                {
                    var vp = (ValuePattern)pat;
                    if (!vp.Current.IsReadOnly)
                    {
                        vp.SetValue(text);
                        return new Dictionary<string, object> { {"typed", text.Length}, {"method", "ValuePattern"}, {"element_index", idx} };
                    }
                }

                CmdAppClick(new Dictionary<string, object> { {"hwnd", hwnd.ToInt64()}, {"element_index", idx} });
                Thread.Sleep(25);
            }
            else
            {
                FocusHwnd(hwnd);
            }

            if (replace)
            {
                CmdKey(new Dictionary<string, object> { {"key", "ctrl+a"} });
                Thread.Sleep(20);
                CmdKey(new Dictionary<string, object> { {"key", "BackSpace"} });
                Thread.Sleep(20);
            }
            return CmdType(p);
        }

        private static object CmdAppKey(Dictionary<string, object> p)
        {
            IntPtr hwnd = GetHwnd(p);
            FocusHwnd(hwnd);
            return CmdKey(p);
        }

        private static object CmdAppScroll(Dictionary<string, object> p)
        {
            IntPtr hwnd = GetHwnd(p);
            FocusHwnd(hwnd);
            return CmdScroll(p, true);
        }

        private static object CmdAppDrag(Dictionary<string, object> p)
        {
            IntPtr hwnd = GetHwnd(p);
            FocusHwnd(hwnd);
            return CmdDrag(p, true);
        }
    }
}
