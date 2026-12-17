// Rung 2 Background Win32 Message Dispatch (`msg.rs`, exact Claude `0x4b26b0` parity)
// + Focus / Z-Order Tripwire & Rollback (`sink.rs` parity)
// - 10-framework detection (win32, winforms, wpf, directui, chromium, webview2, winui, qt, gtk, java)
// - BM_CLICK, EM_SETSEL + EM_REPLACESEL, 512-char UTF-16 chunked WM_CHAR, WM_KEYDOWN/UP, WM_MOUSEWHEEL
// - Snapshot foreground & Z-order before action; if target steals focus or rises above user, roll back!

use crate::capture::gdi::get_class_name;
use serde_json::{json, Value};
use std::time::Duration;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows::Win32::Graphics::Gdi::ScreenToClient;
use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
use windows::Win32::UI::Input::KeyboardAndMouse::{MapVirtualKeyW, MAPVK_VK_TO_VSC};
use windows::Win32::UI::WindowsAndMessaging::{
    ChildWindowFromPointEx, GetForegroundWindow, GetGUIThreadInfo, GetWindow, GetWindowLongPtrW,
    GetWindowThreadProcessId, IsHungAppWindow, IsWindow, PostMessageW, RealChildWindowFromPoint,
    SendMessageTimeoutW, SetForegroundWindow, SetWindowPos, CWP_SKIPDISABLED, CWP_SKIPINVISIBLE,
    CWP_SKIPTRANSPARENT, GUITHREADINFO, GWL_EXSTYLE, GW_HWNDPREV, SMTO_ABORTIFHUNG, SWP_NOACTIVATE,
    SWP_NOMOVE, SWP_NOSIZE, WM_CHAR, WM_GETTEXTLENGTH, WM_KEYDOWN, WM_KEYUP, WM_LBUTTONDBLCLK,
    WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MBUTTONDOWN, WM_MBUTTONUP, WM_MOUSEHWHEEL, WM_MOUSEWHEEL,
    WM_RBUTTONDOWN, WM_RBUTTONUP, WS_EX_TOPMOST,
};

const BM_CLICK: u32 = 0x00F5;
const EM_SETSEL: u32 = 0x00B1;
const EM_REPLACESEL: u32 = 0x00C2;

/// 10-framework classifier matching Claude `msg.rs`
pub fn detect_framework(hwnd_raw: isize) -> &'static str {
    let cls = get_class_name(HWND(hwnd_raw as *mut _));
    let low = cls.to_lowercase();
    if low.contains("chrome_widgetwin") {
        "chromium"
    } else if low.contains("webview") {
        "webview2"
    } else if low.contains("applicationframewindow") || low.contains("winuidesktopwin32") || low.contains("windows.ui.core") {
        "winui"
    } else if low.starts_with("hwndwrapper") {
        "wpf"
    } else if low.starts_with("windowsforms") {
        "winforms"
    } else if low.contains("qt5") || low.contains("qt6") {
        "qt"
    } else if low.contains("gdkwindow") || low.contains("gtk") {
        "gtk"
    } else if low.contains("sunawt") || low.contains("javafx") {
        "java"
    } else if low.contains("directui") || low.contains("cabinetwclass") {
        "directui"
    } else {
        "win32"
    }
}

/// Focus & Z-Order Tripwire (`sink.rs` parity): snapshots state before a background call
/// and rolls back focus + sinks window behind previous Z-order if target stole focus!
pub struct FocusTripwire {
    target: HWND,
    prev_fg: HWND,
    prev_z_above: HWND,
}

unsafe fn find_non_topmost_above(target: HWND) -> HWND {
    let mut cur = GetWindow(target, GW_HWNDPREV).unwrap_or_default();
    let mut steps = 0;
    while !cur.0.is_null() && steps < 64 {
        let ex = GetWindowLongPtrW(cur, GWL_EXSTYLE) as u32;
        if (ex & WS_EX_TOPMOST.0) == 0 {
            return cur;
        }
        cur = GetWindow(cur, GW_HWNDPREV).unwrap_or_default();
        steps += 1;
    }
    HWND::default()
}

impl FocusTripwire {
    pub fn arm(target_raw: isize) -> Self {
        let target = HWND(target_raw as *mut _);
        unsafe {
            let prev_fg = GetForegroundWindow();
            let prev_z_above = find_non_topmost_above(target);
            Self {
                target,
                prev_fg,
                prev_z_above,
            }
        }
    }

    pub fn verify_and_rollback(self) -> (bool, bool) {
        let mut focus_stolen = false;
        let mut window_raised = false;
        unsafe {
            let cur_fg = GetForegroundWindow();
            if !self.prev_fg.0.is_null()
                && IsWindow(self.prev_fg).as_bool()
                && !IsHungAppWindow(self.prev_fg).as_bool()
                && !IsHungAppWindow(self.target).as_bool()
                && self.prev_fg != self.target
                && cur_fg == self.target
            {
                focus_stolen = true;
                let cur_tid = GetCurrentThreadId();
                let mut fg_pid = 0u32;
                let mut prev_pid = 0u32;
                let fg_tid = GetWindowThreadProcessId(cur_fg, Some(&mut fg_pid));
                let prev_tid = GetWindowThreadProcessId(self.prev_fg, Some(&mut prev_pid));
                let a1 = fg_tid != 0 && fg_tid != cur_tid && AttachThreadInput(cur_tid, fg_tid, true).as_bool();
                let a2 = prev_tid != 0
                    && prev_tid != cur_tid
                    && prev_tid != fg_tid
                    && AttachThreadInput(cur_tid, prev_tid, true).as_bool();
                let _ = SetForegroundWindow(self.prev_fg);
                if a2 {
                    let _ = AttachThreadInput(cur_tid, prev_tid, false);
                }
                if a1 {
                    let _ = AttachThreadInput(cur_tid, fg_tid, false);
                }
            }

            let cur_above = find_non_topmost_above(self.target);
            if !self.prev_z_above.0.is_null()
                && IsWindow(self.prev_z_above).as_bool()
                && cur_above != self.prev_z_above
                && self.prev_fg != self.target
            {
                window_raised = true;
                let _ = SetWindowPos(
                    self.target,
                    self.prev_z_above,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
            }
        }
        (focus_stolen, window_raised)
    }
}

/// Query the currently focused child HWND inside a target window's GUI thread (for `target: "focused"`).
pub fn focused_child_of(root: HWND) -> Option<HWND> {
    unsafe {
        let mut pid = 0u32;
        let tid = GetWindowThreadProcessId(root, Some(&mut pid));
        if tid == 0 {
            return None;
        }
        let mut info = GUITHREADINFO {
            cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
            ..Default::default()
        };
        if GetGUIThreadInfo(tid, &mut info).is_ok() && !info.hwndFocus.0.is_null() {
            return Some(info.hwndFocus);
        }
    }
    None
}

fn make_lparam(x: i32, y: i32) -> LPARAM {
    LPARAM((((y & 0xFFFF) << 16) | (x & 0xFFFF)) as isize)
}

fn resolve_deepest_child(root: HWND, screen_x: i32, screen_y: i32) -> (HWND, i32, i32) {
    unsafe {
        let mut cur = root;
        for _ in 0..8 {
            let mut pt = POINT { x: screen_x, y: screen_y };
            let _ = ScreenToClient(cur, &mut pt);
            let child = ChildWindowFromPointEx(
                cur,
                pt,
                CWP_SKIPINVISIBLE | CWP_SKIPDISABLED | CWP_SKIPTRANSPARENT,
            );
            let next = if !child.0.is_null() && child != cur {
                child
            } else {
                let rc = RealChildWindowFromPoint(cur, pt);
                if !rc.0.is_null() && rc != cur { rc } else { HWND::default() }
            };
            if next.0.is_null() {
                return (cur, pt.x, pt.y);
            }
            cur = next;
        }
        let mut pt = POINT { x: screen_x, y: screen_y };
        let _ = ScreenToClient(cur, &mut pt);
        (cur, pt.x, pt.y)
    }
}

/// Rung 2 quiet background click: BM_CLICK on Win32 Button, else PostMessage WM_*BUTTONDOWN/UP
pub fn rung2_click(hwnd_raw: isize, screen_x: i32, screen_y: i32, button: &str, count: u32) -> Result<Value, String> {
    let root = HWND(hwnd_raw as *mut _);
    let tripwire = FocusTripwire::arm(hwnd_raw);
    let (target, cx, cy) = resolve_deepest_child(root, screen_x, screen_y);
    let cls = get_class_name(target).to_lowercase();

    let method = unsafe {
        if button == "left" && count == 1 && cls == "button" {
            let mut res = 0usize;
            if SendMessageTimeoutW(target, BM_CLICK, WPARAM(0), LPARAM(0), SMTO_ABORTIFHUNG, 500, Some(&mut res)) == LRESULT(0) {
                return Err("SendMessageTimeoutW(BM_CLICK) failed or timed out".to_string());
            }
            "msg:BM_CLICK"
        } else {
            let lp = make_lparam(cx, cy);
            let (down, up, dbl, wparam_btn) = match button {
                "right" => (WM_RBUTTONDOWN, WM_RBUTTONUP, WM_RBUTTONDOWN, 0x0002usize),
                "middle" => (WM_MBUTTONDOWN, WM_MBUTTONUP, WM_MBUTTONDOWN, 0x0010usize),
                _ => (WM_LBUTTONDOWN, WM_LBUTTONUP, WM_LBUTTONDBLCLK, 0x0001usize),
            };
            for i in 0..count.clamp(1, 3) {
                let msg_down = if i == 1 && button == "left" { dbl } else { down };
                PostMessageW(target, msg_down, WPARAM(wparam_btn), lp)
                    .map_err(|e| format!("PostMessageW(down) failed: {e}"))?;
                std::thread::sleep(Duration::from_millis(12));
                PostMessageW(target, up, WPARAM(0), lp)
                    .map_err(|e| format!("PostMessageW(up) failed: {e}"))?;
                if i + 1 < count {
                    std::thread::sleep(Duration::from_millis(25));
                }
            }
            "msg:PostMessage"
        }
    };

    std::thread::sleep(Duration::from_millis(25));
    let (focus_stolen, window_raised) = tripwire.verify_and_rollback();
    Ok(json!({
        "method": method,
        "targetChildHwnd": target.0 as isize,
        "clientCoord": [cx, cy],
        "focusRollback": focus_stolen,
        "zRollback": window_raised
    }))
}

/// Rung 2 quiet background type:
/// - Classic Win32 Edit/RichEdit -> `EM_SETSEL + EM_REPLACESEL` (instant, zero focus steal!)
/// - Other Win32/Chromium/WPF children -> 512-char chunked UTF-16 `WM_CHAR` (preserves surrogate pairs & CRLF!)
pub fn rung2_type(
    hwnd_raw: isize,
    screen_x: Option<i32>,
    screen_y: Option<i32>,
    text: &str,
    replace: bool,
    prefer_focused: bool,
) -> Result<Value, String> {
    let root = HWND(hwnd_raw as *mut _);
    let tripwire = FocusTripwire::arm(hwnd_raw);
    let target = if let (Some(sx), Some(sy)) = (screen_x, screen_y) {
        resolve_deepest_child(root, sx, sy).0
    } else if prefer_focused {
        focused_child_of(root).or_else(|| find_edit_child(root)).unwrap_or(root)
    } else {
        find_edit_child(root).unwrap_or(root)
    };

    let cls = get_class_name(target).to_lowercase();
    let method = unsafe {
        if cls == "edit" || cls.contains("richedit") {
            let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
            let mut res = 0usize;
            if replace {
                if SendMessageTimeoutW(target, EM_SETSEL, WPARAM(0), LPARAM(-1), SMTO_ABORTIFHUNG, 500, Some(&mut res)) == LRESULT(0) {
                    return Err("SendMessageTimeoutW(EM_SETSEL replace) failed".to_string());
                }
            } else {
                let mut cur_len = 0usize;
                let _ = SendMessageTimeoutW(target, WM_GETTEXTLENGTH, WPARAM(0), LPARAM(0), SMTO_ABORTIFHUNG, 500, Some(&mut cur_len));
                if SendMessageTimeoutW(target, EM_SETSEL, WPARAM(cur_len), LPARAM(cur_len as isize), SMTO_ABORTIFHUNG, 500, Some(&mut res)) == LRESULT(0) {
                    return Err("SendMessageTimeoutW(EM_SETSEL append) failed".to_string());
                }
            }
            if SendMessageTimeoutW(
                target,
                EM_REPLACESEL,
                WPARAM(1),
                LPARAM(wide.as_ptr() as isize),
                SMTO_ABORTIFHUNG,
                1000,
                Some(&mut res),
            ) == LRESULT(0)
            {
                return Err("SendMessageTimeoutW(EM_REPLACESEL) failed".to_string());
            }
            "msg:EM_SETSEL+EM_REPLACESEL"
        } else {
            // 512-char chunked UTF-16 WM_CHAR (exact Claude `msg.rs` surrogate-pair safe chunking; collapse CRLF)
            let normalized = text.replace("\r\n", "\r").replace('\n', "\r");
            let units: Vec<u16> = normalized.encode_utf16().collect();
            let mut i = 0;
            while i < units.len() {
                let mut end = (i + 512).min(units.len());
                // Don't split UTF-16 high surrogate from low surrogate
                if end < units.len() && (0xD800..=0xDBFF).contains(&units[end - 1]) {
                    end -= 1;
                }
                for &u in &units[i..end] {
                    PostMessageW(target, WM_CHAR, WPARAM(u as usize), LPARAM(1))
                        .map_err(|e| format!("PostMessageW(WM_CHAR) failed: {e}"))?;
                }
                i = end.max(i + 1);
                if i < units.len() {
                    std::thread::sleep(Duration::from_millis(8));
                }
            }
            "msg:WM_CHAR"
        }
    };

    std::thread::sleep(Duration::from_millis(20));
    let (focus_stolen, window_raised) = tripwire.verify_and_rollback();
    Ok(json!({
        "method": method,
        "typed": text.chars().count(),
        "targetChildHwnd": target.0 as isize,
        "focusRollback": focus_stolen,
        "zRollback": window_raised
    }))
}

/// Rung 2 quiet background single-key dispatch (`WM_KEYDOWN` / `WM_CHAR` / `WM_KEYUP` with scan code & extended bit)
pub fn rung2_key(hwnd_raw: isize, vk: u16, repeat: u32) -> Result<Value, String> {
    let root = HWND(hwnd_raw as *mut _);
    let tripwire = FocusTripwire::arm(hwnd_raw);
    let target = focused_child_of(root)
        .or_else(|| find_edit_child(root))
        .unwrap_or(root);
    unsafe {
        let sc = MapVirtualKeyW(vk as u32, MAPVK_VK_TO_VSC) as isize;
        let ext_bit: isize = if crate::input::is_extended_vk(vk) { 1 << 24 } else { 0 };
        let ldown = LPARAM(1 | (sc << 16) | ext_bit);
        let lup = LPARAM(1 | (sc << 16) | ext_bit | (1 << 30) | (1 << 31));
        let char_code: Option<usize> = match vk {
            0x08 => Some(0x08), // Backspace
            0x09 => Some(0x09), // Tab
            0x0D => Some(0x0D), // Enter
            0x20 => Some(0x20), // Space
            _ => None,
        };
        for _ in 0..repeat.clamp(1, 50) {
            PostMessageW(target, WM_KEYDOWN, WPARAM(vk as usize), ldown)
                .map_err(|e| format!("PostMessageW(WM_KEYDOWN) failed: {e}"))?;
            if let Some(ch) = char_code {
                let _ = PostMessageW(target, WM_CHAR, WPARAM(ch), ldown);
            }
            std::thread::sleep(Duration::from_millis(10));
            PostMessageW(target, WM_KEYUP, WPARAM(vk as usize), lup)
                .map_err(|e| format!("PostMessageW(WM_KEYUP) failed: {e}"))?;
        }
    }
    let (focus_stolen, window_raised) = tripwire.verify_and_rollback();
    Ok(json!({
        "method": "msg:WM_KEYDOWN/UP",
        "vk": vk,
        "repeat": repeat,
        "focusRollback": focus_stolen,
        "zRollback": window_raised
    }))
}

/// Rung 2 quiet background scroll (`WM_MOUSEWHEEL` / `WM_MOUSEHWHEEL`)
pub fn rung2_scroll(hwnd_raw: isize, screen_x: i32, screen_y: i32, direction: &str, amount: i32) -> Result<Value, String> {
    let root = HWND(hwnd_raw as *mut _);
    let (target, _, _) = resolve_deepest_child(root, screen_x, screen_y);
    let delta_unit: i16 = 120;
    let (msg, delta) = match direction {
        "up" => (WM_MOUSEWHEEL, (amount.clamp(1, 30) as i16).saturating_mul(delta_unit)),
        "down" => (WM_MOUSEWHEEL, -(amount.clamp(1, 30) as i16).saturating_mul(delta_unit)),
        "right" => (WM_MOUSEHWHEEL, (amount.clamp(1, 30) as i16).saturating_mul(delta_unit)),
        "left" => (WM_MOUSEHWHEEL, -(amount.clamp(1, 30) as i16).saturating_mul(delta_unit)),
        _ => return Err(format!("Unknown scroll direction: {}", direction)),
    };
    let wp = WPARAM(((delta as u16) as usize) << 16);
    let lp = make_lparam(screen_x, screen_y);
    unsafe {
        PostMessageW(target, msg, wp, lp)
            .map_err(|e| format!("PostMessageW(WM_MOUSEWHEEL) failed: {e}"))?;
    }
    Ok(json!({
        "method": "msg:WM_MOUSEWHEEL",
        "direction": direction,
        "amount": amount,
        "targetChildHwnd": target.0 as isize
    }))
}

fn find_edit_child(root: HWND) -> Option<HWND> {
    use windows::Win32::Foundation::BOOL;
    use windows::Win32::UI::WindowsAndMessaging::EnumChildWindows;
    struct Ctx {
        found: Option<HWND>,
    }
    unsafe extern "system" fn cb(child: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut Ctx);
        let cls = get_class_name(child).to_lowercase();
        if cls == "edit" || cls.contains("richedit") || cls.contains("scintilla") {
            ctx.found = Some(child);
            return BOOL(0);
        }
        BOOL(1)
    }
    let mut ctx = Ctx { found: None };
    unsafe {
        let _ = EnumChildWindows(root, Some(cb), LPARAM(&mut ctx as *mut Ctx as isize));
    }
    ctx.found
}
