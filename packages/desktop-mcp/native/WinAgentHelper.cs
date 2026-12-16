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

namespace AntigravityComputerUse
{
    internal static class NativeMethods
    {
        public static readonly IntPtr DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = new IntPtr(-4);
        public const uint WDA_EXCLUDEFROMCAPTURE = 0x00000011;

        [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
        [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
        [DllImport("user32.dll")] public static extern bool SetWindowDisplayAffinity(IntPtr hWnd, uint dwAffinity);
        [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
        [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);

        public const int SM_XVIRTUALSCREEN = 76;
        public const int SM_YVIRTUALSCREEN = 77;
        public const int SM_CXVIRTUALSCREEN = 78;
        public const int SM_CYVIRTUALSCREEN = 79;

        [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
        [DllImport("user32.dll")] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
        [DllImport("user32.dll")] public static extern short VkKeyScanEx(char ch, IntPtr dwhkl);
        [DllImport("user32.dll")] public static extern IntPtr GetKeyboardLayout(uint idThread);
        [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint uCode, uint uMapType);

        [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
        public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        public const int SW_HIDE = 0;
        public const int SW_SHOWNOACTIVATE = 4;
        public const int SW_SHOW = 5;
        public const int SW_RESTORE = 9;

        [DllImport("user32.dll")]
        public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
        public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
        public const uint SWP_NOACTIVATE = 0x0010;
        public const uint SWP_SHOWWINDOW = 0x0040;

        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
        [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
        [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
        [DllImport("user32.dll")] public static extern bool ScreenToClient(IntPtr hWnd, ref POINT lpPoint);
        [DllImport("user32.dll")] public static extern IntPtr ChildWindowFromPointEx(IntPtr hwndParent, POINT pt, uint uFlags);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
        [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd, IntPtr hdcBlt, uint nFlags);
        [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
        [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();

        public const uint PW_RENDERFULLCONTENT = 0x00000002;
        public const uint CWP_SKIPINVISIBLE = 0x0001;
        public const uint CWP_SKIPDISABLED = 0x0002;
        public const uint WM_LBUTTONDOWN = 0x0201;
        public const uint WM_LBUTTONUP = 0x0202;
        public const uint WM_RBUTTONDOWN = 0x0204;
        public const uint WM_RBUTTONUP = 0x0205;
        public const uint WM_MOUSEWHEEL = 0x020A;
        public const uint WM_MOUSEHWHEEL = 0x020E;
        public const uint WM_CHAR = 0x0102;

        [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);
        [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);
        public const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
        public const int DWMWA_CLOAKED = 14;

        [DllImport("gdi32.dll")] public static extern bool BitBlt(IntPtr hdcDest, int xDest, int yDest, int wDest, int hDest, IntPtr hdcSrc, int xSrc, int ySrc, int rop);
        [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);
        [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr hDC);
        [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr hdc);
        [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr hDC, IntPtr hObject);
        [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr hObject);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool UpdateLayeredWindow(
            IntPtr hwnd, IntPtr hdcDst, ref POINT pptDst, ref SIZE psize,
            IntPtr hdcSrc, ref POINT pptSrc, int crKey, ref BLENDFUNCTION pblend, int dwFlags);

        public const int ULW_ALPHA = 0x02;
        public const byte AC_SRC_OVER = 0x00;
        public const byte AC_SRC_ALPHA = 0x01;

        public const int WS_EX_TOPMOST = 0x00000008;
        public const int WS_EX_TRANSPARENT = 0x00000020;
        public const int WS_EX_TOOLWINDOW = 0x00000080;
        public const int WS_EX_LAYERED = 0x00080000;
        public const int WS_EX_NOACTIVATE = 0x08000000;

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

        [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
        [StructLayout(LayoutKind.Sequential)] public struct SIZE { public int cx; public int cy; }

        [StructLayout(LayoutKind.Sequential, Pack = 1)]
        public struct BLENDFUNCTION
        {
            public byte BlendOp;
            public byte BlendFlags;
            public byte SourceConstantAlpha;
            public byte AlphaFormat;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left; public int Top; public int Right; public int Bottom;
            public int Width { get { return Right - Left; } }
            public int Height { get { return Bottom - Top; } }
        }

        [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion u; }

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
            public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct KEYBDINPUT
        {
            public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct HARDWAREINPUT { public uint uMsg; public ushort wParamL; public ushort wParamH; }
    }

    // ----------------- Antigravity Cosmic Aurora Overlay (Indigo #6366F1 -> Violet #8B5CF6 -> Cyan #38BDF8) -----------------

    internal sealed class LayeredOverlayForm : Form
    {
        protected override CreateParams CreateParams
        {
            get
            {
                var cp = base.CreateParams;
                cp.ExStyle |= NativeMethods.WS_EX_LAYERED
                            | NativeMethods.WS_EX_TRANSPARENT
                            | NativeMethods.WS_EX_TOPMOST
                            | NativeMethods.WS_EX_TOOLWINDOW
                            | NativeMethods.WS_EX_NOACTIVATE;
                return cp;
            }
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        public LayeredOverlayForm()
        {
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            TopMost = true;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            NativeMethods.SetWindowDisplayAffinity(Handle, NativeMethods.WDA_EXCLUDEFROMCAPTURE);
        }

        public void RenderBitmap(Bitmap bmp, int x, int y)
        {
            if (IsDisposed || !IsHandleCreated) return;
            IntPtr screenDc = NativeMethods.GetDC(IntPtr.Zero);
            IntPtr memDc = NativeMethods.CreateCompatibleDC(screenDc);
            IntPtr hBitmap = IntPtr.Zero;
            IntPtr oldBitmap = IntPtr.Zero;
            try
            {
                hBitmap = bmp.GetHbitmap(Color.FromArgb(0));
                oldBitmap = NativeMethods.SelectObject(memDc, hBitmap);
                var size = new NativeMethods.SIZE { cx = bmp.Width, cy = bmp.Height };
                var srcPt = new NativeMethods.POINT { X = 0, Y = 0 };
                var dstPt = new NativeMethods.POINT { X = x, Y = y };
                var blend = new NativeMethods.BLENDFUNCTION
                {
                    BlendOp = NativeMethods.AC_SRC_OVER,
                    BlendFlags = 0,
                    SourceConstantAlpha = 255,
                    AlphaFormat = NativeMethods.AC_SRC_ALPHA
                };
                NativeMethods.UpdateLayeredWindow(Handle, screenDc, ref dstPt, ref size, memDc, ref srcPt, 0, ref blend, NativeMethods.ULW_ALPHA);
            }
            finally
            {
                if (oldBitmap != IntPtr.Zero) NativeMethods.SelectObject(memDc, oldBitmap);
                if (hBitmap != IntPtr.Zero) NativeMethods.DeleteObject(hBitmap);
                NativeMethods.DeleteDC(memDc);
                NativeMethods.ReleaseDC(IntPtr.Zero, screenDc);
            }
        }
    }

    internal sealed class FloatingStopBarForm : Form
    {
        private const int PillWidth = 284;
        private const int PillHeight = 38;
        private static readonly Rectangle StopBtnRect = new Rectangle(200, 7, 76, 24);

        private readonly Action _onStop;
        private bool _hoverStop = false;
        private string _lastStatus = null;
        private int _lastX = int.MinValue;
        private int _lastY = int.MinValue;
        private bool _lastHover = false;

        protected override CreateParams CreateParams
        {
            get
            {
                var cp = base.CreateParams;
                cp.ExStyle |= NativeMethods.WS_EX_LAYERED
                            | NativeMethods.WS_EX_TOPMOST
                            | NativeMethods.WS_EX_TOOLWINDOW
                            | NativeMethods.WS_EX_NOACTIVATE;
                return cp;
            }
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        public FloatingStopBarForm(Action onStop)
        {
            _onStop = onStop;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            TopMost = true;
            Size = new Size(PillWidth, PillHeight);
            Cursor = Cursors.Default;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            NativeMethods.SetWindowDisplayAffinity(Handle, NativeMethods.WDA_EXCLUDEFROMCAPTURE);
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            bool hover = StopBtnRect.Contains(e.Location);
            if (hover != _hoverStop)
            {
                _hoverStop = hover;
                Cursor = hover ? Cursors.Hand : Cursors.Default;
                if (_lastX != int.MinValue) RenderPill(_lastStatus ?? "", _lastX, _lastY, true);
            }
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            if (_hoverStop)
            {
                _hoverStop = false;
                Cursor = Cursors.Default;
                if (_lastX != int.MinValue) RenderPill(_lastStatus ?? "", _lastX, _lastY, true);
            }
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button == MouseButtons.Left && StopBtnRect.Contains(e.Location))
            {
                if (_onStop != null) _onStop();
            }
        }

        private static GraphicsPath CreateRoundedRect(RectangleF rect, float radius)
        {
            var gp = new GraphicsPath();
            float d = radius * 2f;
            gp.AddArc(rect.X, rect.Y, d, d, 180, 90);
            gp.AddArc(rect.Right - d, rect.Y, d, d, 270, 90);
            gp.AddArc(rect.Right - d, rect.Bottom - d, d, d, 0, 90);
            gp.AddArc(rect.X, rect.Bottom - d, d, d, 90, 90);
            gp.CloseFigure();
            return gp;
        }

        public void RenderPill(string rawText, int x, int y, bool forceRedraw)
        {
            if (IsDisposed || !IsHandleCreated) return;
            string display = string.IsNullOrEmpty(rawText)
                ? "Antigravity active"
                : (rawText.Length > 22 ? rawText.Substring(0, 22) + "..." : rawText);

            if (!forceRedraw && display == _lastStatus && x == _lastX && y == _lastY && _hoverStop == _lastHover)
            {
                return;
            }
            _lastStatus = display;
            _lastX = x;
            _lastY = y;
            _lastHover = _hoverStop;

            using (var bmp = new Bitmap(PillWidth, PillHeight, PixelFormat.Format32bppPArgb))
            using (var g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
                g.Clear(Color.Transparent);

                var outer = new RectangleF(1f, 1f, PillWidth - 2f, PillHeight - 2f);
                using (var bgPath = CreateRoundedRect(outer, 17f))
                using (var bgBrush = new SolidBrush(Color.FromArgb(236, 15, 18, 34)))
                using (var borderGrad = new LinearGradientBrush(outer, Color.FromArgb(220, 99, 102, 241), Color.FromArgb(220, 56, 189, 248), 0f))
                using (var borderPen = new Pen(borderGrad, 1.4f))
                {
                    g.FillPath(bgBrush, bgPath);
                    g.DrawPath(borderPen, bgPath);
                }

                // Glowing Cyan status dot
                using (var haloBr = new SolidBrush(Color.FromArgb(75, 56, 189, 248)))
                using (var dotBr = new SolidBrush(Color.FromArgb(255, 56, 189, 248)))
                {
                    g.FillEllipse(haloBr, 11f, 12f, 14f, 14f);
                    g.FillEllipse(dotBr, 14f, 15f, 8f, 8f);
                }

                // Status text
                using (var font = new Font("Segoe UI", 9f, FontStyle.Regular))
                using (var fg = new SolidBrush(Color.FromArgb(245, 226, 232, 240)))
                using (var sf = new StringFormat { Trimming = StringTrimming.EllipsisCharacter, FormatFlags = StringFormatFlags.NoWrap, LineAlignment = StringAlignment.Center })
                {
                    g.DrawString(display, font, fg, new RectangleF(30f, 1f, 166f, PillHeight - 2f), sf);
                }

                // Clickable Stop (Esc) button
                using (var btnPath = CreateRoundedRect(StopBtnRect, 11f))
                using (var btnBr = new SolidBrush(_hoverStop ? Color.FromArgb(255, 129, 140, 248) : Color.FromArgb(255, 99, 102, 241)))
                using (var btnFont = new Font("Segoe UI", 8.5f, FontStyle.Bold))
                using (var btnFg = new SolidBrush(Color.White))
                using (var btnSf = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
                {
                    g.FillPath(btnBr, btnPath);
                    g.DrawString("Stop (Esc)", btnFont, btnFg, StopBtnRect, btnSf);
                }

                IntPtr screenDc = NativeMethods.GetDC(IntPtr.Zero);
                IntPtr memDc = NativeMethods.CreateCompatibleDC(screenDc);
                IntPtr hBitmap = IntPtr.Zero;
                IntPtr oldBitmap = IntPtr.Zero;
                try
                {
                    hBitmap = bmp.GetHbitmap(Color.FromArgb(0));
                    oldBitmap = NativeMethods.SelectObject(memDc, hBitmap);
                    var size = new NativeMethods.SIZE { cx = bmp.Width, cy = bmp.Height };
                    var srcPt = new NativeMethods.POINT { X = 0, Y = 0 };
                    var dstPt = new NativeMethods.POINT { X = x, Y = y };
                    var blend = new NativeMethods.BLENDFUNCTION
                    {
                        BlendOp = NativeMethods.AC_SRC_OVER,
                        BlendFlags = 0,
                        SourceConstantAlpha = 255,
                        AlphaFormat = NativeMethods.AC_SRC_ALPHA
                    };
                    NativeMethods.UpdateLayeredWindow(Handle, screenDc, ref dstPt, ref size, memDc, ref srcPt, 0, ref blend, NativeMethods.ULW_ALPHA);
                }
                finally
                {
                    if (oldBitmap != IntPtr.Zero) NativeMethods.SelectObject(memDc, oldBitmap);
                    if (hBitmap != IntPtr.Zero) NativeMethods.DeleteObject(hBitmap);
                    NativeMethods.DeleteDC(memDc);
                    NativeMethods.ReleaseDC(IntPtr.Zero, screenDc);
                }
            }
        }
    }

    internal static class DesktopOverlayManager
    {
        private static readonly object LockObj = new object();
        private static Thread _uiThread;
        private static LayeredOverlayForm _glowForm;
        private static FloatingStopBarForm _stopForm;
        private static System.Windows.Forms.Timer _timer;
        private static bool _enabled = true;
        private static bool _visible = false;
        private static Rectangle _bounds = new Rectangle(0, 0, 1280, 720);
        private static int _cursorX = -200;
        private static int _cursorY = -200;
        private static float _cursorLean = 0f;
        private static bool _showCursor = false;
        private static string _label = "";
        private static int _rippleX = 0;
        private static int _rippleY = 0;
        private static long _rippleStartMs = 0;
        private static long _lastActivityMs = 0;
        private static int _idleAutoHideMs = 3500;
        private static volatile bool _emergencyStopped = false;
        private static readonly Stopwatch Clock = Stopwatch.StartNew();

        public static bool IsGlowVisible
        {
            get { return _glowForm != null && !_glowForm.IsDisposed && _glowForm.IsHandleCreated && NativeMethods.IsWindowVisible(_glowForm.Handle); }
        }

        public static bool IsStopBarVisible
        {
            get { return _stopForm != null && !_stopForm.IsDisposed && _stopForm.IsHandleCreated && NativeMethods.IsWindowVisible(_stopForm.Handle); }
        }

        public static bool EmergencyStopped
        {
            get { return _emergencyStopped; }
            set { _emergencyStopped = value; }
        }

        public static bool Enabled
        {
            get { return _enabled; }
            set { _enabled = value; if (!value) Hide(); }
        }

        public static void EnsureStarted()
        {
            lock (LockObj)
            {
                if (_uiThread != null) return;
                var ready = new ManualResetEventSlim(false);
                _uiThread = new Thread(() =>
                {
                    Application.EnableVisualStyles();
                    _glowForm = new LayeredOverlayForm();
                    _stopForm = new FloatingStopBarForm(() =>
                    {
                        _emergencyStopped = true;
                        Hide();
                    });
                    var h1 = _glowForm.Handle;
                    var h2 = _stopForm.Handle;
                    NativeMethods.ShowWindow(h1, NativeMethods.SW_HIDE);
                    NativeMethods.ShowWindow(h2, NativeMethods.SW_HIDE);

                    _timer = new System.Windows.Forms.Timer { Interval = 45 };
                    _timer.Tick += (s, e) => OnTick();
                    _timer.Start();
                    ready.Set();
                    Application.Run();
                });
                _uiThread.IsBackground = true;
                _uiThread.SetApartmentState(ApartmentState.STA);
                _uiThread.Start();
                ready.Wait(3000);
            }
        }

        public static void Show(Rectangle bounds, string statusText, bool showCursor)
        {
            if (!_enabled) return;
            EnsureStarted();
            lock (LockObj)
            {
                _bounds = bounds;
                _visible = true;
                _showCursor = showCursor;
                _label = statusText ?? "";
                _lastActivityMs = Clock.ElapsedMilliseconds;
            }
        }

        public static void UpdateCursor(Rectangle bounds, int physX, int physY, float leanDeg, string label, bool triggerRipple)
        {
            if (!_enabled) return;
            EnsureStarted();
            lock (LockObj)
            {
                _bounds = bounds;
                _visible = true;
                _showCursor = true;
                _cursorX = physX;
                _cursorY = physY;
                _cursorLean = leanDeg;
                if (!string.IsNullOrEmpty(label)) _label = label;
                if (triggerRipple)
                {
                    _rippleX = physX;
                    _rippleY = physY;
                    _rippleStartMs = Clock.ElapsedMilliseconds;
                }
                _lastActivityMs = Clock.ElapsedMilliseconds;
            }
        }

        public static void Hide()
        {
            lock (LockObj) { _visible = false; _showCursor = false; }
            try
            {
                if (_glowForm != null && !_glowForm.IsDisposed && _glowForm.IsHandleCreated)
                    NativeMethods.ShowWindow(_glowForm.Handle, NativeMethods.SW_HIDE);
                if (_stopForm != null && !_stopForm.IsDisposed && _stopForm.IsHandleCreated)
                    NativeMethods.ShowWindow(_stopForm.Handle, NativeMethods.SW_HIDE);
            }
            catch { }
        }

        public static void Shutdown()
        {
            Hide();
            try
            {
                if (_glowForm != null && !_glowForm.IsDisposed && _glowForm.IsHandleCreated)
                {
                    _glowForm.BeginInvoke(new Action(() =>
                    {
                        try { if (_timer != null) _timer.Stop(); } catch { }
                        try { if (_glowForm != null && !_glowForm.IsDisposed) _glowForm.Dispose(); } catch { }
                        try { if (_stopForm != null && !_stopForm.IsDisposed) _stopForm.Dispose(); } catch { }
                        Application.ExitThread();
                    }));
                }
            }
            catch { }
        }

        private static Color LerpColor(Color a, Color b, double t, int alpha)
        {
            t = Math.Max(0.0, Math.Min(1.0, t));
            int r = (int)Math.Round(a.R + (b.R - a.R) * t);
            int g = (int)Math.Round(a.G + (b.G - a.G) * t);
            int bl = (int)Math.Round(a.B + (b.B - a.B) * t);
            return Color.FromArgb(Math.Max(0, Math.Min(255, alpha)), r, g, bl);
        }

        private static GraphicsPath CreateTeardropPill(RectangleF r, bool flipLeft)
        {
            var gp = new GraphicsPath();
            float rTL = flipLeft ? 10f : 3f;
            float rTR = flipLeft ? 3f : 10f;
            float rBR = 10f;
            float rBL = 10f;
            gp.AddArc(r.X, r.Y, rTL * 2f, rTL * 2f, 180, 90);
            gp.AddArc(r.Right - rTR * 2f, r.Y, rTR * 2f, rTR * 2f, 270, 90);
            gp.AddArc(r.Right - rBR * 2f, r.Bottom - rBR * 2f, rBR * 2f, rBR * 2f, 0, 90);
            gp.AddArc(r.X, r.Bottom - rBL * 2f, rBL * 2f, rBL * 2f, 90, 90);
            gp.CloseFigure();
            return gp;
        }

        private static void OnTick()
        {
            if (_glowForm == null || _glowForm.IsDisposed) return;

            bool vis; Rectangle bounds; int cx, cy; float lean; bool showCur; string lbl; int rx, ry; long rippleElapsed; long idleElapsed;
            lock (LockObj)
            {
                long now = Clock.ElapsedMilliseconds;
                idleElapsed = now - _lastActivityMs;
                if (_visible && _idleAutoHideMs > 0 && idleElapsed > _idleAutoHideMs)
                {
                    _visible = false;
                    _showCursor = false;
                }
                vis = _visible && _enabled;
                bounds = _bounds; cx = _cursorX; cy = _cursorY; lean = _cursorLean;
                showCur = _showCursor; lbl = _label; rx = _rippleX; ry = _rippleY;
                rippleElapsed = _rippleStartMs > 0 ? (now - _rippleStartMs) : 99999;
            }

            if (!vis || bounds.Width < 20 || bounds.Height < 20)
            {
                // Always check Win32 IsWindowVisible (not WinForms .Visible, which stays false under ShowWindow/SetWindowPos!)
                if (NativeMethods.IsWindowVisible(_glowForm.Handle))
                    NativeMethods.ShowWindow(_glowForm.Handle, NativeMethods.SW_HIDE);
                if (NativeMethods.IsWindowVisible(_stopForm.Handle))
                    NativeMethods.ShowWindow(_stopForm.Handle, NativeMethods.SW_HIDE);
                return;
            }

            if ((NativeMethods.GetAsyncKeyState(0x1B) & 0x8000) != 0)
            {
                _emergencyStopped = true;
                Hide();
                return;
            }

            double tSec = Clock.ElapsedMilliseconds / 1000.0;
            double pulse = 0.78 + 0.22 * Math.Sin(tSec * 2.4);
            double hueWave = 0.5 + 0.5 * Math.Sin(tSec * 1.3);

            // Antigravity Aurora Palette for Edge Glow: Electric Indigo (#6366F1) <-> Cosmic Violet (#8B5CF6) <-> Luminous Cyan (#38BDF8)
            var cIndigo = Color.FromArgb(99, 102, 241);
            var cViolet = Color.FromArgb(139, 92, 246);
            var cCyan = Color.FromArgb(56, 189, 248);

            using (var bmp = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format32bppPArgb))
            using (var g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
                g.Clear(Color.Transparent);

                int layers = 11;
                var fullRect = new Rectangle(0, 0, bounds.Width, bounds.Height);
                for (int i = 0; i < layers; i++)
                {
                    double frac = 1.0 - (double)i / layers;
                    int alpha = (int)Math.Round((i == 0 ? 228 : 128 * frac * frac) * pulse);
                    int thickness = i == 0 ? 4 : 3;
                    int inset = i * 3;
                    if (bounds.Width - inset * 2 <= 4 || bounds.Height - inset * 2 <= 4) break;

                    var startC = LerpColor(cIndigo, cCyan, hueWave, alpha);
                    var endC = LerpColor(cCyan, cViolet, hueWave, alpha);
                    using (var grad = new LinearGradientBrush(fullRect, startC, endC, (float)((tSec * 28) % 360)))
                    using (var pen = new Pen(grad, thickness))
                    {
                        g.DrawRectangle(pen, inset + thickness / 2f, inset + thickness / 2f, bounds.Width - inset * 2 - thickness, bounds.Height - inset * 2 - thickness);
                    }
                }

                // Pixel-matched Claude 34px Expanding Click Ring (rgb(198,97,63), 650ms ease-out, scale 0.22 -> 1.0)
                if (rippleElapsed >= 0 && rippleElapsed < 650)
                {
                    double rp = rippleElapsed / 650.0;
                    double ease = 1.0 - Math.Pow(1.0 - rp, 2.5);
                    float rad = (float)(17.0 * (0.22 + 0.78 * ease));
                    int rAlpha = (int)Math.Round((1.0 - rp) * 242);
                    int fillAlpha = (int)Math.Round((1.0 - rp) * 76);
                    float localRx = rx - bounds.X;
                    float localRy = ry - bounds.Y;
                    using (var pen = new Pen(Color.FromArgb(rAlpha, 198, 97, 63), 3f))
                    using (var br = new SolidBrush(Color.FromArgb(fillAlpha, 198, 97, 63)))
                    {
                        g.FillEllipse(br, localRx - rad, localRy - rad, rad * 2, rad * 2);
                        g.DrawEllipse(pen, localRx - rad, localRy - rad, rad * 2, rad * 2);
                    }
                }

                // Pixel-matched Claude Virtual Cursor (18x18 -> 22x22, M2.2 1.6 L15.4 7.9 L9.5 9.8 L7.2 15.8 Z, #C6613F fill, 1.5px white stroke)
                if (showCur)
                {
                    float lx = cx - bounds.X;
                    float ly = cy - bounds.Y;
                    if (lx >= -24 && ly >= -24 && lx <= bounds.Width + 24 && ly <= bounds.Height + 24)
                    {
                        bool resting = idleElapsed > 1400;
                        float restScale = resting ? 0.8f : 1.0f;
                        int fillAlpha = resting ? 140 : 255;

                        // Exact Claude coordinates scaled by 22/18 with tip anchored dead-on (0,0)
                        const float k = 22f / 18f;
                        const float tipX = 2.2f * k;
                        const float tipY = 1.6f * k;
                        var arrow = new[]
                        {
                            new PointF(0f, 0f),
                            new PointF(15.4f * k - tipX, 7.9f * k - tipY),
                            new PointF(9.5f * k - tipX, 9.8f * k - tipY),
                            new PointF(7.2f * k - tipX, 15.8f * k - tipY),
                        };

                        var st = g.Save();
                        g.TranslateTransform(lx, ly);
                        if (Math.Abs(lean) > 0.1f) g.RotateTransform(lean);
                        if (resting) g.ScaleTransform(restScale, restScale);

                        using (var shadowBr = new SolidBrush(Color.FromArgb(72, 0, 0, 0)))
                        {
                            var sh = arrow.Select(pt => new PointF(pt.X, pt.Y + 1.3f)).ToArray();
                            g.FillPolygon(shadowBr, sh);
                        }
                        using (var fillBr = new SolidBrush(Color.FromArgb(fillAlpha, 198, 97, 63)))
                        using (var outlinePen = new Pen(Color.White, 1.5f * k) { LineJoin = LineJoin.Round })
                        {
                            g.FillPolygon(fillBr, arrow);
                            g.DrawPolygon(outlinePen, arrow);
                        }
                        g.Restore(st);

                        // Exact Claude Teardrop Action Label Pill (fades after 1000ms idle)
                        if (!string.IsNullOrEmpty(lbl) && idleElapsed < 1200)
                        {
                            int lblAlpha = idleElapsed < 1000 ? 255 : (int)Math.Round(255.0 * (1200 - idleElapsed) / 200.0);
                            if (lblAlpha > 8)
                            {
                                using (var font = new Font("Segoe UI", 9f, FontStyle.Regular))
                                using (var sf = new StringFormat { Trimming = StringTrimming.EllipsisCharacter, FormatFlags = StringFormatFlags.NoWrap, LineAlignment = StringAlignment.Center })
                                {
                                    var sz = g.MeasureString(lbl, font);
                                    float pw = Math.Min(240f, sz.Width + 16f);
                                    float ph = 22f;
                                    bool nearBottom = (ly + 16f + ph) > (bounds.Height - 8f);
                                    bool flipLeft = (lx + (nearBottom ? 24f : 13f) + pw) > (bounds.Width - 8f);
                                    float bx = lx + (nearBottom ? (flipLeft ? -6f - pw : 24f) : (flipLeft ? 8f - pw : 13f));
                                    float by = ly + (nearBottom ? Math.Min(2f, bounds.Height - 8f - ph - ly) : (flipLeft ? 18f : 16f));
                                    bx = Math.Max(8f, Math.Min(bounds.Width - 8f - pw, bx));
                                    by = Math.Max(8f, Math.Min(bounds.Height - 8f - ph, by));

                                    var pillRect = new RectangleF(bx, by, pw, ph);
                                    using (var pillPath = CreateTeardropPill(pillRect, flipLeft))
                                    using (var shPath = CreateTeardropPill(new RectangleF(bx, by + 1.2f, pw, ph), flipLeft))
                                    using (var shBr = new SolidBrush(Color.FromArgb(lblAlpha * 46 / 255, 0, 0, 0)))
                                    using (var bgBr = new SolidBrush(Color.FromArgb(lblAlpha, 198, 97, 63)))
                                    using (var fgBr = new SolidBrush(Color.FromArgb(lblAlpha, 255, 255, 255)))
                                    {
                                        g.FillPath(shBr, shPath);
                                        g.FillPath(bgBr, pillPath);
                                        g.DrawString(lbl, font, fgBr, new RectangleF(bx + 8f, by, pw - 14f, ph), sf);
                                    }
                                }
                            }
                        }
                    }
                }

                _glowForm.RenderBitmap(bmp, bounds.X, bounds.Y);
            }

            if (!NativeMethods.IsWindowVisible(_glowForm.Handle))
            {
                NativeMethods.ShowWindow(_glowForm.Handle, NativeMethods.SW_SHOWNOACTIVATE);
                NativeMethods.SetWindowPos(_glowForm.Handle, NativeMethods.HWND_TOPMOST, bounds.X, bounds.Y, bounds.Width, bounds.Height, NativeMethods.SWP_NOACTIVATE | NativeMethods.SWP_SHOWWINDOW);
            }

            // Clamp Stop pill cleanly inside the monitor working area so it never clips off-screen or behind taskbar
            var workArea = Screen.FromRectangle(bounds).WorkingArea;
            int stopX = bounds.X + (bounds.Width - _stopForm.Width) / 2;
            int stopY = bounds.Bottom - _stopForm.Height - 16;
            stopX = Math.Max(workArea.Left + 12, Math.Min(workArea.Right - _stopForm.Width - 12, stopX));
            stopY = Math.Max(workArea.Top + 12, Math.Min(workArea.Bottom - _stopForm.Height - 12, stopY));

            bool wasStopVisible = NativeMethods.IsWindowVisible(_stopForm.Handle);
            _stopForm.RenderPill(lbl, stopX, stopY, !wasStopVisible);
            if (!wasStopVisible)
            {
                NativeMethods.ShowWindow(_stopForm.Handle, NativeMethods.SW_SHOWNOACTIVATE);
            }
            NativeMethods.SetWindowPos(_stopForm.Handle, NativeMethods.HWND_TOPMOST, stopX, stopY, _stopForm.Width, _stopForm.Height, NativeMethods.SWP_NOACTIVATE | NativeMethods.SWP_SHOWWINDOW);
        }
    }

    internal sealed class FrameState
    {
        public Bitmap FullBitmap;
        public int OriginX; public int OriginY;
        public int PhysicalWidth; public int PhysicalHeight;
        public int ImageWidth; public int ImageHeight;
        public double ScaleX; public double ScaleY;
        public IntPtr Hwnd;
    }

    internal sealed class CachedAxElement
    {
        public int Index; public AutomationElement Element;
        public string Role; public string Name; public string AutomationId; public string ClassName;
        public int ScreenX; public int ScreenY; public int ScreenW; public int ScreenH;
        public int FrameX; public int FrameY; public int FrameW; public int FrameH;
        public bool IsEnabled; public bool HasFocus;
    }

    internal static class KeyMap
    {
        private static readonly Dictionary<string, ushort> NamedKeys = new Dictionary<string, ushort>(StringComparer.OrdinalIgnoreCase)
        {
            {"backspace", 0x08}, {"bs", 0x08}, {"tab", 0x09}, {"return", 0x0D}, {"enter", 0x0D},
            {"shift", 0x10}, {"shift_l", 0xA0}, {"shift_r", 0xA1},
            {"ctrl", 0x11}, {"control", 0x11}, {"control_l", 0xA2}, {"control_r", 0xA3},
            {"alt", 0x12}, {"alt_l", 0xA4}, {"alt_r", 0xA5}, {"option", 0x12},
            {"pause", 0x13}, {"capslock", 0x14}, {"caps_lock", 0x14}, {"escape", 0x1B}, {"esc", 0x1B},
            {"space", 0x20}, {" ", 0x20},
            {"page_up", 0x21}, {"pageup", 0x21}, {"prior", 0x21}, {"pgup", 0x21},
            {"page_down", 0x22}, {"pagedown", 0x22}, {"next", 0x22}, {"pgdn", 0x22},
            {"end", 0x23}, {"home", 0x24},
            {"left", 0x25}, {"arrowleft", 0x25}, {"up", 0x26}, {"arrowup", 0x26},
            {"right", 0x27}, {"arrowright", 0x27}, {"down", 0x28}, {"arrowdown", 0x28},
            {"print", 0x2C}, {"printscreen", 0x2C}, {"prtsc", 0x2C},
            {"insert", 0x2D}, {"ins", 0x2D}, {"delete", 0x2E}, {"del", 0x2E},
            {"win", 0x5B}, {"super", 0x5B}, {"super_l", 0x5B}, {"meta", 0x5B}, {"command", 0x5B}, {"cmd", 0x5B}, {"lwin", 0x5B},
            {"rwin", 0x5C}, {"super_r", 0x5C}, {"apps", 0x5D}, {"menu", 0x5D},
            {"f1", 0x70}, {"f2", 0x71}, {"f3", 0x72}, {"f4", 0x73}, {"f5", 0x74}, {"f6", 0x75},
            {"f7", 0x76}, {"f8", 0x77}, {"f9", 0x78}, {"f10", 0x79}, {"f11", 0x7A}, {"f12", 0x7B},
            {"f13", 0x7C}, {"f14", 0x7D}, {"f15", 0x7E}, {"f16", 0x7F}, {"f17", 0x80}, {"f18", 0x81},
            {"f19", 0x82}, {"f20", 0x83}, {"f21", 0x84}, {"f22", 0x85}, {"f23", 0x86}, {"f24", 0x87},
            {"numlock", 0x90}, {"scrolllock", 0x91},
            {"minus", 0xBD}, {"-", 0xBD}, {"equal", 0xBB}, {"=", 0xBB}, {"plus", 0xBB},
            {"bracketleft", 0xDB}, {"[", 0xDB}, {"bracketright", 0xDD}, {"]", 0xDD},
            {"backslash", 0xDC}, {"\\", 0xDC}, {"semicolon", 0xBA}, {";", 0xBA},
            {"apostrophe", 0xDE}, {"'", 0xDE}, {"comma", 0xBC}, {",", 0xBC},
            {"period", 0xBE}, {".", 0xBE}, {"slash", 0xBF}, {"/", 0xBF}, {"grave", 0xC0}, {"`", 0xC0},
            {"volume_mute", 0xAD}, {"volume_down", 0xAE}, {"volume_up", 0xAF}
        };

        private static readonly HashSet<ushort> ExtendedKeys = new HashSet<ushort>
        {
            0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2D, 0x2E, 0x5B, 0x5C, 0x5D, 0xA3, 0xA5
        };

        public static bool IsExtended(ushort vk) { return ExtendedKeys.Contains(vk); }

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
                if (scanned != -1) { needsShift = ((scanned >> 8) & 1) != 0; return (ushort)(scanned & 0xFF); }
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
        private static IntPtr _axCacheHwnd = IntPtr.Zero;
        private static bool _collisionWatchEnabled = true;

        [MTAThread]
        public static void Main(string[] args)
        {
            try
            {
                if (!NativeMethods.SetProcessDpiAwarenessContext(NativeMethods.DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2))
                    NativeMethods.SetProcessDPIAware();
            }
            catch { try { NativeMethods.SetProcessDPIAware(); } catch { } }

            Console.InputEncoding = new UTF8Encoding(false);
            Console.OutputEncoding = new UTF8Encoding(false);

            try
            {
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

                        if (cmd != "ping" && cmd != "overlay_control")
                        {
                            if (DesktopOverlayManager.EmergencyStopped && GetBool(p, "respectStop", false))
                                throw new InvalidOperationException("Desktop automation stopped by user (Esc / Stop button)");
                            DesktopOverlayManager.EmergencyStopped = false;
                        }

                        object result = Dispatch(cmd, p);
                        WriteResponse(id, true, result, null);
                    }
                    catch (Exception ex)
                    {
                        WriteResponse(id, false, null, ex.Message);
                    }
                }
            }
            finally
            {
                DesktopOverlayManager.Shutdown();
            }
        }

        private static void WriteResponse(object id, bool ok, object result, string error)
        {
            var resp = new Dictionary<string, object> { {"id", id}, {"ok", ok} };
            if (ok) resp["result"] = result;
            else resp["error"] = error;
            Console.WriteLine(Json.Serialize(resp));
            Console.Out.Flush();
        }

        private static object Dispatch(string cmd, Dictionary<string, object> p)
        {
            switch (cmd)
            {
                case "ping": return new Dictionary<string, object> { {"pong", true}, {"pid", Process.GetCurrentProcess().Id}, {"overlayEnabled", DesktopOverlayManager.Enabled}, {"collisionWatch", _collisionWatchEnabled} };
                case "overlay_control": return CmdOverlayControl(p);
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

                // App-Scoped Mode (Background-first + Smart Foreground Fallback)
                case "app_list_windows": return CmdAppListWindows(p);
                case "app_focus": return CmdAppFocus(p);
                case "app_screenshot": return CmdAppScreenshot(p);
                case "app_zoom": return CmdZoom(p, true);
                case "app_ax_find": return CmdAppAxFind(p);
                case "app_read_element": return CmdAppReadElement(p);
                case "app_focused_control": return CmdAppFocusedControl();
                case "app_click": return CmdAppClick(p);
                case "app_type": return CmdAppType(p);
                case "app_key": return CmdAppKey(p);
                case "app_scroll": return CmdAppScroll(p);
                case "app_drag": return CmdAppDrag(p);
                case "app_menu": return CmdAppMenu(p);

                default: throw new InvalidOperationException("Unknown command: " + cmd);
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
                return new IntPtr(Convert.ToInt64(p["hwnd"]));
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

        private static Rectangle GetOverlayBounds(bool appScoped, IntPtr hwnd)
        {
            if (appScoped && hwnd != IntPtr.Zero)
            {
                var r = GetWindowBounds(hwnd);
                if (r.Width > 30 && r.Height > 30) return new Rectangle(r.Left, r.Top, r.Width, r.Height);
            }
            return GetActiveScreen().Bounds;
        }

        private static void CheckStop()
        {
            if (DesktopOverlayManager.EmergencyStopped)
                throw new InvalidOperationException("Aborted by user Emergency Stop (Esc / Stop button)");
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
            return new Point(fs.OriginX + (int)Math.Round(fx * fs.ScaleX), fs.OriginY + (int)Math.Round(fy * fs.ScaleY));
        }

        private static Point PhysicalToFrame(int px, int py, FrameState fs)
        {
            if (fs == null) return new Point(px, py);
            return new Point((int)Math.Round((px - fs.OriginX) / fs.ScaleX), (int)Math.Round((py - fs.OriginY) / fs.ScaleY));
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

        // Pre-click PixelCompare: checks if a 28x28 patch around (physX, physY) changed dramatically since last full screenshot
        private static string CheckStalePixels(int physX, int physY, bool appScoped)
        {
            FrameState fs = appScoped ? _appFrame : _screenFrame;
            if (fs == null || fs.FullBitmap == null) return null;
            int localX = physX - fs.OriginX;
            int localY = physY - fs.OriginY;
            int half = 14;
            if (localX - half < 0 || localY - half < 0 || localX + half >= fs.PhysicalWidth || localY + half >= fs.PhysicalHeight)
                return null;

            int size = half * 2;
            using (var livePatch = new Bitmap(size, size, PixelFormat.Format24bppRgb))
            {
                using (var g = Graphics.FromImage(livePatch))
                {
                    IntPtr hdcDest = g.GetHdc();
                    IntPtr hdcSrc = NativeMethods.GetDC(IntPtr.Zero);
                    try { NativeMethods.BitBlt(hdcDest, 0, 0, size, size, hdcSrc, physX - half, physY - half, NativeMethods.SRCCOPY | NativeMethods.CAPTUREBLT); }
                    finally { NativeMethods.ReleaseDC(IntPtr.Zero, hdcSrc); g.ReleaseHdc(hdcDest); }
                }

                int total = 0, diff = 0;
                for (int y = 0; y < size; y += 2)
                {
                    for (int x = 0; x < size; x += 2)
                    {
                        var c1 = fs.FullBitmap.GetPixel(localX - half + x, localY - half + y);
                        var c2 = livePatch.GetPixel(x, y);
                        int delta = Math.Abs(c1.R - c2.R) + Math.Abs(c1.G - c2.G) + Math.Abs(c1.B - c2.B);
                        total++;
                        if (delta > 65) diff++;
                    }
                }
                double ratio = total > 0 ? (double)diff / total : 0;
                if (ratio > 0.45)
                    return string.Format("Target area pixels changed ({0:P0}) since last screenshot; screen may have updated.", ratio);
            }
            return null;
        }

        // Fitts's Law + Quintic Smootherstep + Natural Arc + Micro-Overshoot + Velocity Lean + CollisionWatch!
        private static bool SmoothMoveTo(int targetX, int targetY, int requestedDurationMs, Rectangle overlayBounds, string label)
        {
            NativeMethods.POINT start;
            NativeMethods.GetCursorPos(out start);
            double dx = targetX - start.X;
            double dy = targetY - start.Y;
            double dist = Math.Sqrt(dx * dx + dy * dy);

            if (requestedDurationMs == 0 || dist < 3)
            {
                SendMouseRaw(targetX, targetY, NativeMethods.MOUSEEVENTF_MOVE, 0);
                DesktopOverlayManager.UpdateCursor(overlayBounds, targetX, targetY, 0f, label, false);
                return false;
            }

            // Fitts's Law: baseMs(80) + perBitMs(70) * log2(dist / 24 + 1), clamped [120, 340]
            int fittsMs = (int)Math.Round(Math.Max(120, Math.Min(340, 80.0 + 70.0 * Math.Log(dist / 24.0 + 1.0, 2.0))));
            int durationMs = requestedDurationMs > 0 ? Math.Min(450, requestedDurationMs) : fittsMs;
            int steps = Math.Max(8, Math.Min(26, durationMs / 10));
            int sleepMs = Math.Max(1, durationMs / steps);

            double arcAmp = Math.Min(26.0, dist * 0.085);
            double overshoot = Math.Min(3.5, dist * 0.025);
            double ux = dx / Math.Max(1e-6, dist);
            double uy = dy / Math.Max(1e-6, dist);
            double perpX = -uy;
            double perpY = ux;
            float maxLean = (float)Math.Max(-9.0, Math.Min(9.0, dx * 0.025));

            int expectedX = start.X;
            int expectedY = start.Y;

            for (int i = 1; i <= steps; i++)
            {
                CheckStop();
                if (_collisionWatchEnabled && i > 2)
                {
                    NativeMethods.POINT actual;
                    NativeMethods.GetCursorPos(out actual);
                    double drift = Math.Sqrt(Math.Pow(actual.X - expectedX, 2) + Math.Pow(actual.Y - expectedY, 2));
                    if (drift > 55)
                    {
                        DesktopOverlayManager.Hide();
                        return true; // User took over mouse!
                    }
                }

                double t = (double)i / steps;
                // Quintic smootherstep
                double s = t * t * t * (10.0 - 15.0 * t + 6.0 * t * t);
                double arc = Math.Sin(t * Math.PI) * arcAmp;
                // Tiny human-like overshoot peaking near t=0.82 then settling cleanly to 0 at t=1.0
                double over = (t > 0.65 && t < 1.0) ? Math.Sin(((t - 0.65) / 0.35) * Math.PI) * overshoot : 0.0;

                int cx = (int)Math.Round(start.X + dx * s + perpX * arc + ux * over);
                int cy = (int)Math.Round(start.Y + dy * s + perpY * arc + uy * over);
                if (i == steps) { cx = targetX; cy = targetY; }
                float lean = (float)(maxLean * Math.Sin(t * Math.PI));

                SendMouseRaw(cx, cy, NativeMethods.MOUSEEVENTF_MOVE, 0);
                DesktopOverlayManager.UpdateCursor(overlayBounds, cx, cy, lean, label, false);
                expectedX = cx;
                expectedY = cy;
                if (i < steps) Thread.Sleep(sleepMs);
            }
            return false;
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
                    else bmp.Save(ms, ImageFormat.Jpeg);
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
            if (dstW == src.Width && dstH == src.Height) return (Bitmap)src.Clone();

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
                && r.Width > 0 && r.Height > 0) return r;
            NativeMethods.GetWindowRect(hwnd, out r);
            return r;
        }

        private static string GetWindowClassName(IntPtr hwnd)
        {
            var sb = new StringBuilder(128);
            NativeMethods.GetClassName(hwnd, sb, sb.Capacity);
            return sb.ToString();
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
                if (fgThread != 0 && fgThread != curThread) attachedFg = NativeMethods.AttachThreadInput(curThread, fgThread, true);
                if (targetThread != 0 && targetThread != curThread) attachedTarget = NativeMethods.AttachThreadInput(curThread, targetThread, true);
                NativeMethods.ShowWindow(hwnd, NativeMethods.SW_SHOW);
                NativeMethods.SetForegroundWindow(hwnd);
            }
            finally
            {
                if (attachedTarget) NativeMethods.AttachThreadInput(curThread, targetThread, false);
                if (attachedFg) NativeMethods.AttachThreadInput(curThread, fgThread, false);
            }
            Thread.Sleep(35);
        }

        private static IntPtr MakeLParam(int lo, int hi)
        {
            return new IntPtr((hi << 16) | (lo & 0xFFFF));
        }

        // ----------------- Overlay & Safety Control -----------------

        private static object CmdOverlayControl(Dictionary<string, object> p)
        {
            string action = GetString(p, "action", "status").ToLowerInvariant();
            if (action == "enable") DesktopOverlayManager.Enabled = true;
            else if (action == "disable") DesktopOverlayManager.Enabled = false;
            else if (action == "show") DesktopOverlayManager.Show(GetActiveScreen().Bounds, GetString(p, "label", "Antigravity active"), false);
            else if (action == "hide") DesktopOverlayManager.Hide();
            if (p.ContainsKey("collisionWatch") && p["collisionWatch"] != null)
                _collisionWatchEnabled = GetBool(p, "collisionWatch", true);

            return new Dictionary<string, object>
            {
                {"enabled", DesktopOverlayManager.Enabled},
                {"collisionWatch", _collisionWatchEnabled},
                {"emergencyStopped", DesktopOverlayManager.EmergencyStopped},
                {"glowVisible", DesktopOverlayManager.IsGlowVisible},
                {"stopBarVisible", DesktopOverlayManager.IsStopBarVisible}
            };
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
                    {"index", i}, {"name", s.DeviceName}, {"primary", s.Primary}, {"active", i == _activeDisplayIndex},
                    {"x", s.Bounds.X}, {"y", s.Bounds.Y}, {"width", s.Bounds.Width}, {"height", s.Bounds.Height}
                });
            }
            return new Dictionary<string, object> { {"displays", list}, {"activeIndex", _activeDisplayIndex} };
        }

        private static object CmdSwitchDisplay(Dictionary<string, object> p)
        {
            int idx = GetInt(p, "displayIndex", 0);
            if (idx < 0 || idx >= Screen.AllScreens.Length) throw new ArgumentOutOfRangeException("displayIndex");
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
            if (GetBool(p, "showOverlay", true))
                DesktopOverlayManager.Show(scr.Bounds, "Viewing screen", false);

            int maxWidth = GetInt(p, "maxWidth", 1280);
            int maxHeight = GetInt(p, "maxHeight", 800);
            string format = GetString(p, "format", "jpeg");
            int quality = GetInt(p, "quality", 85);

            var fullBmp = new Bitmap(scr.Bounds.Width, scr.Bounds.Height, PixelFormat.Format24bppRgb);
            using (var g = Graphics.FromImage(fullBmp))
            {
                IntPtr hdcDest = g.GetHdc();
                IntPtr hdcSrc = NativeMethods.GetDC(IntPtr.Zero);
                try { NativeMethods.BitBlt(hdcDest, 0, 0, scr.Bounds.Width, scr.Bounds.Height, hdcSrc, scr.Bounds.X, scr.Bounds.Y, NativeMethods.SRCCOPY | NativeMethods.CAPTUREBLT); }
                finally { NativeMethods.ReleaseDC(IntPtr.Zero, hdcSrc); g.ReleaseHdc(hdcDest); }
            }

            double scaleX, scaleY;
            using (var scaled = ResizeBitmap(fullBmp, maxWidth, maxHeight, out scaleX, out scaleY))
            {
                if (_screenFrame != null && _screenFrame.FullBitmap != null) _screenFrame.FullBitmap.Dispose();
                _screenFrame = new FrameState
                {
                    FullBitmap = fullBmp, OriginX = scr.Bounds.X, OriginY = scr.Bounds.Y,
                    PhysicalWidth = scr.Bounds.Width, PhysicalHeight = scr.Bounds.Height,
                    ImageWidth = scaled.Width, ImageHeight = scaled.Height,
                    ScaleX = scaleX, ScaleY = scaleY, Hwnd = IntPtr.Zero
                };

                string mime;
                byte[] bytes = EncodeBitmap(scaled, format, quality, out mime);
                NativeMethods.POINT cur;
                NativeMethods.GetCursorPos(out cur);
                var curFrame = PhysicalToFrame(cur.X, cur.Y, _screenFrame);

                return new Dictionary<string, object>
                {
                    {"imageBase64", Convert.ToBase64String(bytes)}, {"mimeType", mime},
                    {"imageWidth", scaled.Width}, {"imageHeight", scaled.Height},
                    {"physicalWidth", scr.Bounds.Width}, {"physicalHeight", scr.Bounds.Height},
                    {"originX", scr.Bounds.X}, {"originY", scr.Bounds.Y},
                    {"scaleX", scaleX}, {"scaleY", scaleY},
                    {"displayIndex", _activeDisplayIndex}, {"cursor", new[] { curFrame.X, curFrame.Y }}
                };
            }
        }

        private static object CmdZoom(Dictionary<string, object> p, bool appScoped)
        {
            FrameState fs = appScoped ? _appFrame : _screenFrame;
            if (fs == null || fs.FullBitmap == null)
                throw new InvalidOperationException("No cached screenshot available. Take a screenshot first.");
            double[] region = GetDoubleArray(p, "region");
            if (region == null || region.Length != 4) throw new ArgumentException("region must be [x0, y0, x1, y1]");

            int x0 = Math.Max(0, Math.Min(fs.PhysicalWidth - 1, (int)Math.Floor(region[0] * fs.ScaleX)));
            int y0 = Math.Max(0, Math.Min(fs.PhysicalHeight - 1, (int)Math.Floor(region[1] * fs.ScaleY)));
            int x1 = Math.Max(x0 + 1, Math.Min(fs.PhysicalWidth, (int)Math.Ceiling(region[2] * fs.ScaleX)));
            int y1 = Math.Max(y0 + 1, Math.Min(fs.PhysicalHeight, (int)Math.Ceiling(region[3] * fs.ScaleY)));

            int cw = x1 - x0, ch = y1 - y0;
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
                        {"imageBase64", Convert.ToBase64String(bytes)}, {"mimeType", mime},
                        {"cropWidth", outBmp.Width}, {"cropHeight", outBmp.Height}, {"region", region},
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
            return new Dictionary<string, object> { {"coordinate", new[] { f.X, f.Y }}, {"physical", new[] { cur.X, cur.Y }} };
        }

        private static object CmdMouseMove(Dictionary<string, object> p, bool appScoped)
        {
            double[] coord = GetDoubleArray(p, "coordinate");
            if (coord == null || coord.Length != 2) throw new ArgumentException("coordinate [x, y] required");
            bool raw = GetBool(p, "raw", false);
            int durationMs = GetInt(p, "durationMs", -1); // -1 = Fitts's Law adaptive duration
            var pt = FrameToPhysical(coord[0], coord[1], appScoped, raw);
            var ob = GetOverlayBounds(appScoped, appScoped && _appFrame != null ? _appFrame.Hwnd : IntPtr.Zero);
            bool takeover = SmoothMoveTo(pt.X, pt.Y, durationMs, ob, "Moving");
            return new Dictionary<string, object> { {"moved", !takeover}, {"userTookOver", takeover}, {"physical", new[] { pt.X, pt.Y }} };
        }

        private static void PressModifiers(string[] mods, bool keyUp)
        {
            if (mods == null) return;
            var list = keyUp ? mods.Reverse() : mods;
            foreach (var m in list) { bool s; ushort vk = KeyMap.Resolve(m, out s); if (vk != 0) SendVk(vk, keyUp); }
        }

        private static object CmdClick(Dictionary<string, object> p, string button, int count, bool appScoped)
        {
            double[] coord = GetDoubleArray(p, "coordinate");
            bool raw = GetBool(p, "raw", false);
            int moveMs = GetInt(p, "moveMs", -1);
            bool verifyPixels = GetBool(p, "verifyPixels", false);
            string[] mods = GetStringArray(p, "modifiers");
            string label = GetString(p, "label", count == 2 ? "Double-click" : button == "right" ? "Right-click" : "Click");
            var ob = GetOverlayBounds(appScoped, appScoped && _appFrame != null ? _appFrame.Hwnd : IntPtr.Zero);

            Point pt;
            if (coord != null && coord.Length == 2)
            {
                pt = FrameToPhysical(coord[0], coord[1], appScoped, raw);
                if (verifyPixels)
                {
                    string stale = CheckStalePixels(pt.X, pt.Y, appScoped);
                    if (stale != null)
                        return new Dictionary<string, object> { {"clicked", false}, {"staleWarning", stale}, {"physical", new[] { pt.X, pt.Y }} };
                }
                bool takeover = SmoothMoveTo(pt.X, pt.Y, moveMs, ob, label);
                if (takeover)
                    return new Dictionary<string, object> { {"clicked", false}, {"userTookOver", true}, {"message", "Paused because user moved the mouse."} };
                Thread.Sleep(10);
            }
            else
            {
                NativeMethods.POINT cur;
                NativeMethods.GetCursorPos(out cur);
                pt = new Point(cur.X, cur.Y);
            }

            DesktopOverlayManager.UpdateCursor(ob, pt.X, pt.Y, 0f, label, true);

            uint downFlag = NativeMethods.MOUSEEVENTF_LEFTDOWN, upFlag = NativeMethods.MOUSEEVENTF_LEFTUP;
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
            finally { PressModifiers(mods, true); }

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
            else { NativeMethods.POINT cur; NativeMethods.GetCursorPos(out cur); pt = new Point(cur.X, cur.Y); }
            SendMouseRaw(pt.X, pt.Y, down ? NativeMethods.MOUSEEVENTF_LEFTDOWN : NativeMethods.MOUSEEVENTF_LEFTUP, 0);
            return new Dictionary<string, object> { {"ok", true}, {"down", down}, {"physical", new[] { pt.X, pt.Y }} };
        }

        private static object CmdDrag(Dictionary<string, object> p, bool appScoped)
        {
            double[] start = GetDoubleArray(p, "start_coordinate");
            double[] end = GetDoubleArray(p, "coordinate");
            if (start == null || start.Length != 2 || end == null || end.Length != 2)
                throw new ArgumentException("start_coordinate and coordinate [x, y] required");
            bool raw = GetBool(p, "raw", false);
            int durationMs = GetInt(p, "durationMs", 240);
            var ob = GetOverlayBounds(appScoped, appScoped && _appFrame != null ? _appFrame.Hwnd : IntPtr.Zero);

            var p1 = FrameToPhysical(start[0], start[1], appScoped, raw);
            var p2 = FrameToPhysical(end[0], end[1], appScoped, raw);

            if (SmoothMoveTo(p1.X, p1.Y, 90, ob, "Dragging"))
                return new Dictionary<string, object> { {"dragged", false}, {"userTookOver", true} };
            Thread.Sleep(25);
            bool takeover = false;
            SendMouseRaw(p1.X, p1.Y, NativeMethods.MOUSEEVENTF_LEFTDOWN, 0);
            try
            {
                Thread.Sleep(35);
                takeover = SmoothMoveTo(p2.X, p2.Y, durationMs, ob, "Dragging");
                Thread.Sleep(30);
            }
            finally
            {
                SendMouseRaw(p2.X, p2.Y, NativeMethods.MOUSEEVENTF_LEFTUP, 0);
            }

            return new Dictionary<string, object> { {"dragged", !takeover}, {"userTookOver", takeover}, {"from", new[] { p1.X, p1.Y }}, {"to", new[] { p2.X, p2.Y }} };
        }

        private static object CmdScroll(Dictionary<string, object> p, bool appScoped)
        {
            double[] coord = GetDoubleArray(p, "coordinate");
            bool raw = GetBool(p, "raw", false);
            string dir = GetString(p, "direction", "down").ToLowerInvariant();
            int amount = GetInt(p, "amount", 3);
            var ob = GetOverlayBounds(appScoped, appScoped && _appFrame != null ? _appFrame.Hwnd : IntPtr.Zero);

            Point pt;
            if (coord != null && coord.Length == 2)
            {
                pt = FrameToPhysical(coord[0], coord[1], appScoped, raw);
                SmoothMoveTo(pt.X, pt.Y, 60, ob, "Scroll " + dir);
                Thread.Sleep(10);
            }
            else { NativeMethods.POINT cur; NativeMethods.GetCursorPos(out cur); pt = new Point(cur.X, cur.Y); }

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
            DesktopOverlayManager.Show(GetActiveScreen().Bounds, "Typing...", false);

            // Fast batched SendInput path (up to 32 chars per atomic batch) when delayMs == 0
            if (delayMs <= 0 && text.Length > 0)
            {
                var batch = new List<NativeMethods.INPUT>(64);
                int structSize = Marshal.SizeOf(typeof(NativeMethods.INPUT));
                Action flushBatch = () =>
                {
                    if (batch.Count == 0) return;
                    NativeMethods.SendInput((uint)batch.Count, batch.ToArray(), structSize);
                    batch.Clear();
                };

                foreach (char ch in text)
                {
                    CheckStop();
                    if (ch == '\r') continue;
                    if (ch == '\n' || ch == '\t')
                    {
                        flushBatch();
                        ushort vk = ch == '\n' ? (ushort)0x0D : (ushort)0x09;
                        SendVk(vk, false);
                        SendVk(vk, true);
                    }
                    else
                    {
                        var down = new NativeMethods.INPUT { type = NativeMethods.INPUT_KEYBOARD };
                        down.u.ki.wScan = ch;
                        down.u.ki.dwFlags = NativeMethods.KEYEVENTF_UNICODE;
                        var up = new NativeMethods.INPUT { type = NativeMethods.INPUT_KEYBOARD };
                        up.u.ki.wScan = ch;
                        up.u.ki.dwFlags = NativeMethods.KEYEVENTF_UNICODE | NativeMethods.KEYEVENTF_KEYUP;
                        batch.Add(down);
                        batch.Add(up);
                        if (batch.Count >= 64) { flushBatch(); Thread.Sleep(4); }
                    }
                }
                flushBatch();
                return new Dictionary<string, object> { {"typed", text.Length} };
            }

            foreach (char ch in text)
            {
                CheckStop();
                if (ch == '\r') continue;
                if (ch == '\n') { SendVk(0x0D, false); SendVk(0x0D, true); }
                else if (ch == '\t') { SendVk(0x09, false); SendVk(0x09, true); }
                else SendUnicodeChar(ch);
                if (delayMs > 0) Thread.Sleep(delayMs);
            }
            return new Dictionary<string, object> { {"typed", text.Length} };
        }

        private static object CmdKey(Dictionary<string, object> p)
        {
            string combo = GetString(p, "text", GetString(p, "key", ""));
            if (string.IsNullOrWhiteSpace(combo)) throw new ArgumentException("key/text required");
            int repeat = Math.Max(1, GetInt(p, "repeat", 1));
            DesktopOverlayManager.Show(GetActiveScreen().Bounds, "Key: " + combo, false);

            for (int r = 0; r < repeat; r++)
            {
                CheckStop();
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
                var pressed = new List<ushort>();
                try
                {
                    foreach (var vk in vks) { SendVk(vk, false); pressed.Add(vk); Thread.Sleep(8); }
                    Thread.Sleep(15);
                }
                finally
                {
                    for (int i = pressed.Count - 1; i >= 0; i--) { SendVk(pressed[i], true); Thread.Sleep(8); }
                }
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
            try
            {
                var sw = Stopwatch.StartNew();
                while (sw.ElapsedMilliseconds < durationMs) { CheckStop(); Thread.Sleep(25); }
            }
            finally
            {
                SendVk(vk, true);
            }
            return new Dictionary<string, object> { {"held", token}, {"durationMs", durationMs} };
        }

        private static object CmdWait(Dictionary<string, object> p)
        {
            double seconds = GetDouble(p, "duration", 1.0);
            int ms = Math.Max(0, Math.Min(30000, (int)Math.Round(seconds * 1000)));
            var sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < ms) { CheckStop(); Thread.Sleep((int)Math.Min(50, ms - sw.ElapsedMilliseconds)); }
            return new Dictionary<string, object> { {"waitedMs", ms} };
        }

        private static T RunOnSta<T>(Func<T> fn)
        {
            T result = default(T); Exception error = null;
            var th = new Thread(() => { try { result = fn(); } catch (Exception ex) { error = ex; } });
            th.SetApartmentState(ApartmentState.STA);
            th.Start(); th.Join(5000);
            if (error != null) throw error;
            return result;
        }

        private static object CmdReadClipboard()
        {
            return new Dictionary<string, object> { {"text", RunOnSta(() => Clipboard.ContainsText() ? Clipboard.GetText() : "")} };
        }

        private static object CmdWriteClipboard(Dictionary<string, object> p)
        {
            string text = GetString(p, "text", "");
            RunOnSta(() => { Clipboard.SetText(text); return true; });
            return new Dictionary<string, object> { {"written", text.Length} };
        }

        private static object CmdListApps()
        {
            var apps = new List<Dictionary<string, object>>();
            foreach (var pr in Process.GetProcesses())
            {
                try
                {
                    if (pr.MainWindowHandle != IntPtr.Zero && !string.IsNullOrEmpty(pr.MainWindowTitle))
                    {
                        apps.Add(new Dictionary<string, object>
                        {
                            {"pid", pr.Id}, {"name", pr.ProcessName}, {"title", pr.MainWindowTitle}, {"hwnd", pr.MainWindowHandle.ToInt64()}
                        });
                    }
                }
                catch { }
                finally { pr.Dispose(); }
            }
            return new Dictionary<string, object> { {"apps", apps} };
        }

        private static object CmdOpenApplication(Dictionary<string, object> p)
        {
            string target = GetString(p, "app", GetString(p, "name", ""));
            string args = GetString(p, "args", "");
            if (string.IsNullOrWhiteSpace(target)) throw new ArgumentException("app/name required");
            var pr = Process.Start(new ProcessStartInfo { FileName = target, Arguments = args, UseShellExecute = true });
            return new Dictionary<string, object> { {"launched", target}, {"pid", pr != null ? pr.Id : 0} };
        }

        // ----------------- App-Scoped Mode (Background-First + UIA + Smart Fallback) -----------------

        private static CachedAxElement ResolveCachedElement(IntPtr hwnd, Dictionary<string, object> p)
        {
            if (p.ContainsKey("element_index") && p["element_index"] != null)
            {
                int idx = GetInt(p, "element_index", -1);
                if (hwnd != IntPtr.Zero && _axCacheHwnd != IntPtr.Zero && _axCacheHwnd != hwnd)
                    throw new ArgumentException("element_index " + idx + " belongs to a different window (" + _axCacheHwnd.ToInt64() + "); call app_ax_find or app_screenshot for hwnd=" + hwnd.ToInt64() + " first.");
                CachedAxElement c;
                if (!_axCache.TryGetValue(idx, out c))
                    throw new ArgumentException("element_index " + idx + " not found. Call app_ax_find or app_screenshot first.");
                return c;
            }
            string elName = GetString(p, "element_name", "");
            if (!string.IsNullOrEmpty(elName))
            {
                CachedAxElement found = null;
                if (hwnd == IntPtr.Zero || _axCacheHwnd == hwnd)
                {
                    found = _axCache.Values.FirstOrDefault(x => string.Equals(x.Name, elName, StringComparison.OrdinalIgnoreCase))
                         ?? _axCache.Values.FirstOrDefault(x => !string.IsNullOrEmpty(x.Name) && x.Name.IndexOf(elName, StringComparison.OrdinalIgnoreCase) >= 0);
                }
                if (found == null)
                {
                    CmdAppAxFind(new Dictionary<string, object> { {"hwnd", hwnd.ToInt64()}, {"query", elName}, {"maxResults", 20} });
                    found = _axCache.Values.FirstOrDefault(x => string.Equals(x.Name, elName, StringComparison.OrdinalIgnoreCase))
                         ?? _axCache.Values.FirstOrDefault();
                }
                if (found == null) throw new ArgumentException("No UIA element matched element_name='" + elName + "'");
                return found;
            }
            return null;
        }

        private static IntPtr FindDeepestChildAt(IntPtr rootHwnd, int physX, int physY)
        {
            IntPtr cur = rootHwnd;
            for (int depth = 0; depth < 8; depth++)
            {
                var pt = new NativeMethods.POINT { X = physX, Y = physY };
                if (!NativeMethods.ScreenToClient(cur, ref pt)) break;
                IntPtr child = NativeMethods.ChildWindowFromPointEx(cur, pt, NativeMethods.CWP_SKIPINVISIBLE | NativeMethods.CWP_SKIPDISABLED);
                if (child == IntPtr.Zero || child == cur) break;
                cur = child;
            }
            return cur;
        }

        private static void AttachPostInclude(Dictionary<string, object> result, IntPtr hwnd, Dictionary<string, object> p)
        {
            string inc = GetString(p, "include", "").ToLowerInvariant();
            if (string.IsNullOrEmpty(inc)) return;
            Thread.Sleep(140);
            if (inc == "tree" || inc == "both")
            {
                var ax = (Dictionary<string, object>)CmdAppAxFind(new Dictionary<string, object> { {"hwnd", hwnd.ToInt64()}, {"maxResults", 80} });
                result["elements"] = ax["elements"];
                result["elementCount"] = ax["count"];
            }
            if (inc == "image" || inc == "both")
            {
                var shot = (Dictionary<string, object>)CmdAppScreenshot(new Dictionary<string, object> { {"hwnd", hwnd.ToInt64()}, {"include", "image"} });
                result["imageBase64"] = shot["imageBase64"];
                result["mimeType"] = shot["mimeType"];
                result["imageWidth"] = shot["imageWidth"];
                result["imageHeight"] = shot["imageHeight"];
            }
        }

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
                try { using (var pr = Process.GetProcessById((int)pid)) { procName = pr.ProcessName; } } catch { }
                if (!string.IsNullOrEmpty(filter) && !title.ToLowerInvariant().Contains(filter) && !procName.ToLowerInvariant().Contains(filter))
                    return true;

                list.Add(new Dictionary<string, object>
                {
                    {"hwnd", hwnd.ToInt64()}, {"pid", pid}, {"processName", procName}, {"className", GetWindowClassName(hwnd)},
                    {"title", title}, {"isMinimized", NativeMethods.IsIconic(hwnd)}, {"isForeground", hwnd == fg},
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
            DesktopOverlayManager.Show(GetOverlayBounds(true, hwnd), "Focused window", false);
            return new Dictionary<string, object> { {"focused", true}, {"hwnd", hwnd.ToInt64()} };
        }

        private static object CmdAppScreenshot(Dictionary<string, object> p)
        {
            IntPtr hwnd = GetHwnd(p);
            string include = GetString(p, "include", "both").ToLowerInvariant();
            if (NativeMethods.IsIconic(hwnd)) { NativeMethods.ShowWindow(hwnd, NativeMethods.SW_RESTORE); Thread.Sleep(120); }
            var rect = GetWindowBounds(hwnd);
            if (rect.Width <= 0 || rect.Height <= 0) throw new InvalidOperationException("Window has invalid bounds");

            bool defaultOverlay = include != "tree";
            if (GetBool(p, "showOverlay", defaultOverlay))
                DesktopOverlayManager.Show(new Rectangle(rect.Left, rect.Top, rect.Width, rect.Height), "Inspecting app", false);

            var res = new Dictionary<string, object>
            {
                {"hwnd", hwnd.ToInt64()},
                {"windowBounds", new Dictionary<string, object> { {"x", rect.Left}, {"y", rect.Top}, {"width", rect.Width}, {"height", rect.Height} }}
            };

            if (include == "image" || include == "both")
            {
                int maxWidth = GetInt(p, "maxWidth", 1280);
                int maxHeight = GetInt(p, "maxHeight", 900);
                string format = GetString(p, "format", "jpeg");
                int quality = GetInt(p, "quality", 85);

                var fullBmp = new Bitmap(rect.Width, rect.Height, PixelFormat.Format24bppRgb);
                bool captured = false;
                using (var g = Graphics.FromImage(fullBmp))
                {
                    IntPtr hdc = g.GetHdc();
                    try { captured = NativeMethods.PrintWindow(hwnd, hdc, NativeMethods.PW_RENDERFULLCONTENT); }
                    finally { g.ReleaseHdc(hdc); }
                }
                if (!captured)
                {
                    FocusHwnd(hwnd);
                    using (var g = Graphics.FromImage(fullBmp))
                    {
                        IntPtr hdcDest = g.GetHdc();
                        IntPtr hdcSrc = NativeMethods.GetDC(IntPtr.Zero);
                        try { NativeMethods.BitBlt(hdcDest, 0, 0, rect.Width, rect.Height, hdcSrc, rect.Left, rect.Top, NativeMethods.SRCCOPY | NativeMethods.CAPTUREBLT); }
                        finally { NativeMethods.ReleaseDC(IntPtr.Zero, hdcSrc); g.ReleaseHdc(hdcDest); }
                    }
                }

                double scaleX, scaleY;
                using (var scaled = ResizeBitmap(fullBmp, maxWidth, maxHeight, out scaleX, out scaleY))
                {
                    if (_appFrame != null && _appFrame.FullBitmap != null) _appFrame.FullBitmap.Dispose();
                    _appFrame = new FrameState
                    {
                        FullBitmap = fullBmp, OriginX = rect.Left, OriginY = rect.Top,
                        PhysicalWidth = rect.Width, PhysicalHeight = rect.Height,
                        ImageWidth = scaled.Width, ImageHeight = scaled.Height,
                        ScaleX = scaleX, ScaleY = scaleY, Hwnd = hwnd
                    };
                    string mime;
                    byte[] bytes = EncodeBitmap(scaled, format, quality, out mime);
                    res["imageBase64"] = Convert.ToBase64String(bytes);
                    res["mimeType"] = mime;
                    res["imageWidth"] = scaled.Width;
                    res["imageHeight"] = scaled.Height;
                    res["scaleX"] = scaleX;
                    res["scaleY"] = scaleY;
                }
            }

            if (include == "tree" || include == "both")
            {
                var ax = (Dictionary<string, object>)CmdAppAxFind(new Dictionary<string, object> { {"hwnd", hwnd.ToInt64()}, {"maxResults", GetInt(p, "maxResults", 80)} });
                res["elements"] = ax["elements"];
                res["elementCount"] = ax["count"];
            }
            return res;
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
            _axCacheHwnd = hwnd;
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
                            string role = curProps.ControlType != null ? curProps.ControlType.ProgrammaticName.Replace("ControlType.", "") : "Unknown";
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
                                _axCache[idx] = new CachedAxElement
                                {
                                    Index = idx, Element = el, Role = role, Name = name, AutomationId = autoId, ClassName = cls,
                                    ScreenX = (int)Math.Round(br.Left), ScreenY = (int)Math.Round(br.Top),
                                    ScreenW = (int)Math.Round(br.Width), ScreenH = (int)Math.Round(br.Height),
                                    FrameX = fx, FrameY = fy, FrameW = fw, FrameH = fh,
                                    IsEnabled = curProps.IsEnabled, HasFocus = curProps.HasKeyboardFocus
                                };

                                var item = new Dictionary<string, object>
                                {
                                    {"element_index", idx}, {"role", role},
                                    {"name", name.Length > 120 ? name.Substring(0, 120) : name},
                                    {"box", new[] { fx, fy, fw, fh }}
                                };
                                if (!curProps.IsEnabled) item["enabled"] = false;
                                if (!string.IsNullOrEmpty(autoId)) item["automationId"] = autoId;
                                if (curProps.HasKeyboardFocus) item["focused"] = true;
                                object valPat;
                                if ((role == "Edit" || role == "ComboBox") && el.TryGetCurrentPattern(ValuePattern.Pattern, out valPat))
                                {
                                    if (curProps.IsPassword)
                                    {
                                        item["value"] = "[redacted]";
                                    }
                                    else
                                    {
                                        string v = ((ValuePattern)valPat).Current.Value ?? "";
                                        if (v.Length > 0) item["value"] = v.Length > 80 ? v.Substring(0, 80) : v;
                                    }
                                }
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
                    Hwnd = hwnd, OriginX = rect.Left, OriginY = rect.Top,
                    PhysicalWidth = rect.Width, PhysicalHeight = rect.Height,
                    ImageWidth = rect.Width, ImageHeight = rect.Height, ScaleX = 1.0, ScaleY = 1.0
                };
            }
            return new Dictionary<string, object> { {"hwnd", hwnd.ToInt64()}, {"count", items.Count}, {"elements", items} };
        }

        private static object CmdAppReadElement(Dictionary<string, object> p)
        {
            IntPtr hwnd = _appFrame != null ? _appFrame.Hwnd : IntPtr.Zero;
            if (p.ContainsKey("hwnd") && p["hwnd"] != null) hwnd = new IntPtr(Convert.ToInt64(p["hwnd"]));
            var cached = ResolveCachedElement(hwnd, p);
            if (cached == null) throw new ArgumentException("element_index or element_name required");

            var el = cached.Element;
            var info = new Dictionary<string, object>
            {
                {"element_index", cached.Index}, {"role", cached.Role}, {"name", el.Current.Name ?? ""},
                {"automationId", el.Current.AutomationId ?? ""}, {"className", el.Current.ClassName ?? ""},
                {"enabled", el.Current.IsEnabled}, {"focused", el.Current.HasKeyboardFocus},
                {"box", new[] { cached.FrameX, cached.FrameY, cached.FrameW, cached.FrameH }}
            };
            object pat;
            if (el.TryGetCurrentPattern(ValuePattern.Pattern, out pat))
            {
                info["value"] = el.Current.IsPassword ? "[redacted]" : ((ValuePattern)pat).Current.Value;
                info["isReadOnly"] = ((ValuePattern)pat).Current.IsReadOnly;
            }
            if (el.TryGetCurrentPattern(TogglePattern.Pattern, out pat))
                info["toggleState"] = ((TogglePattern)pat).Current.ToggleState.ToString();
            if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat))
                info["isSelected"] = ((SelectionItemPattern)pat).Current.IsSelected;
            return info;
        }

        private static object CmdAppFocusedControl()
        {
            var el = AutomationElement.FocusedElement;
            if (el == null) return new Dictionary<string, object> { {"focused", false} };
            var cur = el.Current;
            var info = new Dictionary<string, object>
            {
                {"focused", true},
                {"role", cur.ControlType != null ? cur.ControlType.ProgrammaticName.Replace("ControlType.", "") : "Unknown"},
                {"name", cur.Name ?? ""},
                {"automationId", cur.AutomationId ?? ""},
                {"className", cur.ClassName ?? ""},
                {"pid", cur.ProcessId},
                {"enabled", cur.IsEnabled}
            };
            object pat;
            if (el.TryGetCurrentPattern(ValuePattern.Pattern, out pat))
                info["value"] = cur.IsPassword ? "[redacted]" : ((ValuePattern)pat).Current.Value;
            return info;
        }

        private static object CmdAppClick(Dictionary<string, object> p)
        {
            IntPtr hwnd = GetHwnd(p);
            string button = GetString(p, "button", "left");
            int count = GetInt(p, "count", 1);
            bool background = GetBool(p, "background", true);
            var cached = ResolveCachedElement(hwnd, p);

            Dictionary<string, object> res;
            if (cached != null)
            {
                // Background-first UIA pattern click (zero focus steal, with clean COM-error fallback!)
                if (background && button == "left" && count == 1)
                {
                    try
                    {
                        object pat;
                        if (cached.Element.TryGetCurrentPattern(InvokePattern.Pattern, out pat))
                        {
                            DesktopOverlayManager.UpdateCursor(GetOverlayBounds(true, hwnd), cached.ScreenX + cached.ScreenW / 2, cached.ScreenY + cached.ScreenH / 2, 0f, "Invoke: " + cached.Name, true);
                            ((InvokePattern)pat).Invoke();
                            res = new Dictionary<string, object> { {"clicked", true}, {"method", "UIA.InvokePattern"}, {"background", true}, {"element_index", cached.Index}, {"name", cached.Name} };
                            AttachPostInclude(res, hwnd, p);
                            return res;
                        }
                        if (cached.Element.TryGetCurrentPattern(TogglePattern.Pattern, out pat))
                        {
                            DesktopOverlayManager.UpdateCursor(GetOverlayBounds(true, hwnd), cached.ScreenX + cached.ScreenW / 2, cached.ScreenY + cached.ScreenH / 2, 0f, "Toggle: " + cached.Name, true);
                            ((TogglePattern)pat).Toggle();
                            res = new Dictionary<string, object> { {"clicked", true}, {"method", "UIA.TogglePattern"}, {"background", true}, {"element_index", cached.Index}, {"name", cached.Name} };
                            AttachPostInclude(res, hwnd, p);
                            return res;
                        }
                        if (cached.Element.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat))
                        {
                            DesktopOverlayManager.UpdateCursor(GetOverlayBounds(true, hwnd), cached.ScreenX + cached.ScreenW / 2, cached.ScreenY + cached.ScreenH / 2, 0f, "Select: " + cached.Name, true);
                            ((SelectionItemPattern)pat).Select();
                            res = new Dictionary<string, object> { {"clicked", true}, {"method", "UIA.SelectionItemPattern"}, {"background", true}, {"element_index", cached.Index}, {"name", cached.Name} };
                            AttachPostInclude(res, hwnd, p);
                            return res;
                        }
                    }
                    catch { /* Cleanly fall through to foreground click when UIA pattern throws COM error */ }
                }

                FocusHwnd(hwnd);
                int cx = cached.ScreenX + cached.ScreenW / 2;
                int cy = cached.ScreenY + cached.ScreenH / 2;
                res = (Dictionary<string, object>)CmdClick(new Dictionary<string, object>
                {
                    {"coordinate", new object[] { cx, cy }}, {"raw", true}, {"moveMs", GetInt(p, "moveMs", -1)},
                    {"label", string.IsNullOrEmpty(cached.Name) ? ("Click " + cached.Role) : ("Click: " + cached.Name)},
                    {"modifiers", p.ContainsKey("modifiers") ? p["modifiers"] : null}
                }, button, count, false);
                res["element_index"] = cached.Index;
                res["name"] = cached.Name;
                AttachPostInclude(res, hwnd, p);
                return res;
            }

            // Coordinate click: try background Win32 PostMessage for non-Chromium native windows when background=true
            double[] coord = GetDoubleArray(p, "coordinate");
            string cls = GetWindowClassName(hwnd);
            if (background && coord != null && coord.Length == 2 && count == 1 && !cls.StartsWith("Chrome_WidgetWin", StringComparison.OrdinalIgnoreCase))
            {
                var pt = FrameToPhysical(coord[0], coord[1], true, GetBool(p, "raw", false));
                var clientPt = new NativeMethods.POINT { X = pt.X, Y = pt.Y };
                NativeMethods.ScreenToClient(hwnd, ref clientPt);
                IntPtr child = NativeMethods.ChildWindowFromPointEx(hwnd, clientPt, NativeMethods.CWP_SKIPINVISIBLE | NativeMethods.CWP_SKIPDISABLED);
                IntPtr target = (child != IntPtr.Zero) ? child : hwnd;
                if (target != hwnd)
                {
                    clientPt = new NativeMethods.POINT { X = pt.X, Y = pt.Y };
                    NativeMethods.ScreenToClient(target, ref clientPt);
                }
                IntPtr lp = MakeLParam(clientPt.X, clientPt.Y);
                uint downMsg = button == "right" ? NativeMethods.WM_RBUTTONDOWN : NativeMethods.WM_LBUTTONDOWN;
                uint upMsg = button == "right" ? NativeMethods.WM_RBUTTONUP : NativeMethods.WM_LBUTTONUP;
                DesktopOverlayManager.UpdateCursor(GetOverlayBounds(true, hwnd), pt.X, pt.Y, 0f, "Click (bg)", true);
                NativeMethods.PostMessage(target, downMsg, new IntPtr(1), lp);
                Thread.Sleep(15);
                NativeMethods.PostMessage(target, upMsg, IntPtr.Zero, lp);
                res = new Dictionary<string, object> { {"clicked", true}, {"method", "PostMessage"}, {"background", true}, {"physical", new[] { pt.X, pt.Y }} };
                AttachPostInclude(res, hwnd, p);
                return res;
            }

            FocusHwnd(hwnd);
            res = (Dictionary<string, object>)CmdClick(p, button, count, true);
            AttachPostInclude(res, hwnd, p);
            return res;
        }

        private static object CmdAppType(Dictionary<string, object> p)
        {
            IntPtr hwnd = GetHwnd(p);
            string text = GetString(p, "text", "");
            bool replace = GetBool(p, "replace", false);
            bool background = GetBool(p, "background", true);
            bool autoFindInput = GetBool(p, "autoFindInput", true);
            var cached = ResolveCachedElement(hwnd, p);

            if (cached == null && autoFindInput && !string.Equals(GetString(p, "target", ""), "focused", StringComparison.OrdinalIgnoreCase))
            {
                if (_axCache.Count == 0 || (_appFrame != null && _appFrame.Hwnd != hwnd))
                    CmdAppAxFind(new Dictionary<string, object> { {"hwnd", hwnd.ToInt64()}, {"maxResults", 80} });
                cached = _axCache.Values.FirstOrDefault(x => (x.Role == "Edit" || x.Role == "Document") && x.HasFocus && x.IsEnabled)
                      ?? _axCache.Values.FirstOrDefault(x => x.Role == "Edit" && x.IsEnabled);
            }

            Dictionary<string, object> res;
            if (cached != null)
            {
                // Background-first UIA ValuePattern (zero focus steal, with clean COM-error fallback!)
                if (background)
                {
                    try
                    {
                        object pat;
                        if (cached.Element.TryGetCurrentPattern(ValuePattern.Pattern, out pat))
                        {
                            var vp = (ValuePattern)pat;
                            if (!vp.Current.IsReadOnly)
                            {
                                string nextVal = replace ? text : ((vp.Current.Value ?? "") + text);
                                DesktopOverlayManager.UpdateCursor(GetOverlayBounds(true, hwnd), cached.ScreenX + cached.ScreenW / 2, cached.ScreenY + cached.ScreenH / 2, 0f, "Input: " + cached.Name, true);
                                vp.SetValue(nextVal);
                                res = new Dictionary<string, object> { {"typed", text.Length}, {"method", "UIA.ValuePattern"}, {"background", true}, {"element_index", cached.Index}, {"name", cached.Name} };
                                AttachPostInclude(res, hwnd, p);
                                return res;
                            }
                        }
                    }
                    catch { /* Cleanly fall through to foreground SendInput when ValuePattern.SetValue fails */ }
                }
                CmdAppClick(new Dictionary<string, object> { {"hwnd", hwnd.ToInt64()}, {"element_index", cached.Index}, {"background", false} });
                Thread.Sleep(25);
            }
            else FocusHwnd(hwnd);

            if (replace)
            {
                CmdKey(new Dictionary<string, object> { {"key", "ctrl+a"} });
                Thread.Sleep(20);
                CmdKey(new Dictionary<string, object> { {"key", "BackSpace"} });
                Thread.Sleep(20);
            }
            res = (Dictionary<string, object>)CmdType(p);
            if (cached != null) { res["element_index"] = cached.Index; res["name"] = cached.Name; }
            AttachPostInclude(res, hwnd, p);
            return res;
        }

        private static object CmdAppKey(Dictionary<string, object> p)
        {
            IntPtr hwnd = GetHwnd(p);
            FocusHwnd(hwnd);
            var res = (Dictionary<string, object>)CmdKey(p);
            AttachPostInclude(res, hwnd, p);
            return res;
        }

        private static object CmdAppScroll(Dictionary<string, object> p)
        {
            IntPtr hwnd = GetHwnd(p);
            bool background = GetBool(p, "background", true);
            string dir = GetString(p, "direction", "down").ToLowerInvariant();
            int amount = GetInt(p, "amount", 3);

            // Background-first WM_MOUSEWHEEL / WM_MOUSEHWHEEL works cleanly without stealing window focus!
            if (background)
            {
                var rect = GetWindowBounds(hwnd);
                double[] coord = GetDoubleArray(p, "coordinate");
                Point pt = (coord != null && coord.Length == 2)
                    ? FrameToPhysical(coord[0], coord[1], true, GetBool(p, "raw", false))
                    : new Point(rect.Left + rect.Width / 2, rect.Top + rect.Height / 2);

                int sign = (dir == "up" || dir == "right") ? 1 : -1;
                short delta = (short)(sign * 120 * Math.Max(1, amount));
                uint msg = (dir == "left" || dir == "right") ? NativeMethods.WM_MOUSEHWHEEL : NativeMethods.WM_MOUSEWHEEL;
                IntPtr wp = new IntPtr((delta << 16) & unchecked((int)0xFFFF0000));
                IntPtr lp = MakeLParam(pt.X, pt.Y);
                IntPtr targetChild = FindDeepestChildAt(hwnd, pt.X, pt.Y);
                DesktopOverlayManager.UpdateCursor(GetOverlayBounds(true, hwnd), pt.X, pt.Y, 0f, "Scroll (bg)", false);
                NativeMethods.PostMessage(targetChild, msg, wp, lp);
                if (targetChild != hwnd) NativeMethods.PostMessage(hwnd, msg, wp, lp);
                var bgRes = new Dictionary<string, object> { {"scrolled", true}, {"method", "PostMessage"}, {"background", true}, {"direction", dir}, {"amount", amount} };
                AttachPostInclude(bgRes, hwnd, p);
                return bgRes;
            }

            FocusHwnd(hwnd);
            var res = (Dictionary<string, object>)CmdScroll(p, true);
            AttachPostInclude(res, hwnd, p);
            return res;
        }

        private static object CmdAppDrag(Dictionary<string, object> p)
        {
            IntPtr hwnd = GetHwnd(p);
            FocusHwnd(hwnd);
            var res = (Dictionary<string, object>)CmdDrag(p, true);
            AttachPostInclude(res, hwnd, p);
            return res;
        }

        private static object CmdAppMenu(Dictionary<string, object> p)
        {
            IntPtr hwnd = GetHwnd(p);
            string pathStr = GetString(p, "path", GetString(p, "item", ""));
            if (string.IsNullOrWhiteSpace(pathStr)) throw new ArgumentException("path (e.g. 'File > Save') is required");
            var segments = pathStr.Split(new[] { '>', '/' }, StringSplitOptions.RemoveEmptyEntries).Select(s => s.Trim()).ToArray();

            var root = AutomationElement.FromHandle(hwnd);
            AutomationElement currentScope = root;
            foreach (var seg in segments)
            {
                var cond = new AndCondition(
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem),
                    new PropertyCondition(AutomationElement.NameProperty, seg, PropertyConditionFlags.IgnoreCase));
                var found = currentScope.FindFirst(TreeScope.Descendants, cond) ?? root.FindFirst(TreeScope.Descendants, cond);
                if (found == null) throw new InvalidOperationException("Menu item not found: " + seg);

                object pat;
                if (found.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out pat))
                {
                    ((ExpandCollapsePattern)pat).Expand();
                    Thread.Sleep(80);
                    currentScope = found;
                }
                else if (found.TryGetCurrentPattern(InvokePattern.Pattern, out pat))
                {
                    ((InvokePattern)pat).Invoke();
                }
                else
                {
                    FocusHwnd(hwnd);
                    var br = found.Current.BoundingRectangle;
                    CmdClick(new Dictionary<string, object> { {"coordinate", new object[] { br.Left + br.Width / 2, br.Top + br.Height / 2 }}, {"raw", true} }, "left", 1, false);
                    Thread.Sleep(80);
                }
            }
            return new Dictionary<string, object> { {"invoked", pathStr} };
        }
    }
}
