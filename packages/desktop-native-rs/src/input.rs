// Foreground Input, Real Foreground Keyboard Layout (`GetKeyboardLayout(fgThread)`),
// Fitts-Law Motion, Atomic Hit-Test (`cuPressAt`), Multi-Point Drag, and Win32 Clipboard
// Exact Claude `input` / `cu_click.rs` / `cuKeySequenceFor` Windows API parity!

use crate::capture::gdi::get_window_bounds;
use crate::hooks::{
    check_desktop_input_guards, check_stop, describe_hwnd, last_physical_mouse_ts,
    user_actively_typing, wait_for_typing_pause, window_at_point_root,
};
use crate::overlay;
use std::ffi::c_void;
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{GlobalFree, HANDLE, HGLOBAL, HWND, POINT, RECT};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, OpenClipboard, SetClipboardData,
};
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE};
use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetKeyboardLayout, MapVirtualKeyExW, SendInput, VkKeyScanExW, HKL, INPUT, INPUT_0,
    INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_EXTENDEDKEY,
    KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, MAPVK_VK_TO_VSC_EX, MOUSEEVENTF_ABSOLUTE,
    MOUSEEVENTF_HWHEEL, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MIDDLEDOWN,
    MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_MOVE, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP,
    MOUSEEVENTF_VIRTUALDESK, MOUSEEVENTF_WHEEL, MOUSEINPUT, MOUSE_EVENT_FLAGS, VIRTUAL_KEY,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetAncestor, GetCursorPos, GetForegroundWindow, GetSystemMetrics, GetWindow,
    GetWindowThreadProcessId, IsHungAppWindow, IsIconic, IsWindow, IsWindowVisible,
    SetForegroundWindow, ShowWindow, WindowFromPoint, GA_ROOT, GA_ROOTOWNER, GW_OWNER,
    SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SW_RESTORE,
    SW_SHOW,
};

const CF_UNICODETEXT: u32 = 13;

pub fn get_cursor_pos() -> (i32, i32) {
    let mut pt = POINT::default();
    unsafe {
        let _ = GetCursorPos(&mut pt);
    }
    (pt.x, pt.y)
}

/// Normalize physical (x, y) to virtual desktop [0..65535] for multi-monitor SendInput
fn send_mouse_raw(x: i32, y: i32, flags: MOUSE_EVENT_FLAGS, mouse_data: u32) {
    unsafe {
        let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let vw = GetSystemMetrics(SM_CXVIRTUALSCREEN).max(1);
        let vh = GetSystemMetrics(SM_CYVIRTUALSCREEN).max(1);
        let nx = ((((x - vx) as f64) * 65535.0 / ((vw - 1).max(1) as f64)).round() as i32).clamp(0, 65535);
        let ny = ((((y - vy) as f64) * 65535.0 / ((vh - 1).max(1) as f64)).round() as i32).clamp(0, 65535);

        let input = INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx: nx,
                    dy: ny,
                    mouseData: mouse_data,
                    dwFlags: flags | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        SendInput(&[input], std::mem::size_of::<INPUT>() as i32);
    }
}

/// Fitts's Law + Quintic Smootherstep + Anatomical Arc + Micro-Overshoot + Velocity Lean + CollisionWatch
pub fn smooth_move_to(
    target_x: i32,
    target_y: i32,
    requested_duration_ms: i32,
    label: &str,
    collision_watch: bool,
) -> Result<bool, String> {
    let (sx, sy) = get_cursor_pos();
    let dx = (target_x - sx) as f64;
    let dy = (target_y - sy) as f64;
    let dist = (dx * dx + dy * dy).sqrt();

    if requested_duration_ms == 0 || dist < 3.0 {
        send_mouse_raw(target_x, target_y, MOUSEEVENTF_MOVE, 0);
        overlay::update_cursor(target_x, target_y, 0.0, label, false);
        return Ok(false);
    }

    // Exact Claude Fitts-Law timing: baseMs(80) + perBitMs(70) * log2(dist/24 + 1), clamped [120, 340]
    let fitts_ms = (80.0 + 70.0 * (dist / 24.0 + 1.0).log2()).clamp(120.0, 340.0) as i32;
    let duration_ms = if requested_duration_ms > 0 {
        requested_duration_ms.min(450)
    } else {
        fitts_ms
    };
    let steps = (duration_ms / 10).clamp(8, 26);
    let sleep_ms = (duration_ms / steps).max(1) as u64;

    let arc_amp = (dist * 0.085).min(26.0);
    let overshoot = (dist * 0.025).min(3.5);
    let ux = dx / dist.max(1e-6);
    let uy = dy / dist.max(1e-6);
    let perp_x = -uy;
    let perp_y = ux;
    let max_lean = (dx * 0.025).clamp(-9.0, 9.0) as f32;

    let start_mouse_ts = last_physical_mouse_ts();

    for i in 1..=steps {
        check_stop()?;
        if collision_watch && i > 2 && last_physical_mouse_ts() > start_mouse_ts {
            overlay::hide_overlay();
            return Ok(true); // Physical user moved mouse (WH_MOUSE_LL LLMHF_INJECTED=0)!
        }

        let t = i as f64 / steps as f64;
        let s = t * t * t * (10.0 - 15.0 * t + 6.0 * t * t);
        let arc = (t * std::f64::consts::PI).sin() * arc_amp;
        let over = if t > 0.65 && t < 1.0 {
            (((t - 0.65) / 0.35) * std::f64::consts::PI).sin() * overshoot
        } else {
            0.0
        };

        let (cx, cy) = if i == steps {
            (target_x, target_y)
        } else {
            (
                (sx as f64 + dx * s + perp_x * arc + ux * over).round() as i32,
                (sy as f64 + dy * s + perp_y * arc + uy * over).round() as i32,
            )
        };
        let lean = max_lean * (t * std::f64::consts::PI).sin() as f32;

        send_mouse_raw(cx, cy, MOUSEEVENTF_MOVE, 0);
        overlay::update_cursor(cx, cy, lean, label, false);
        std::thread::sleep(Duration::from_millis(sleep_ms));
    }

    Ok(false)
}

fn is_same_or_owned_window(candidate: HWND, expected_root_hwnd: isize) -> bool {
    if expected_root_hwnd == 0 || candidate.0.is_null() {
        return false;
    }
    unsafe {
        if candidate.0 as isize == expected_root_hwnd {
            return true;
        }
        let root = GetAncestor(candidate, GA_ROOT);
        if root.0 as isize == expected_root_hwnd {
            return true;
        }
        let root_owner = GetAncestor(candidate, GA_ROOTOWNER);
        if root_owner.0 as isize == expected_root_hwnd {
            return true;
        }
        if let Ok(owner) = GetWindow(root, GW_OWNER) {
            if owner.0 as isize == expected_root_hwnd {
                return true;
            }
        }
        false
    }
}

pub fn is_foreground_matching(expected_root_hwnd: isize) -> bool {
    if expected_root_hwnd == 0 {
        return true;
    }
    let fg = unsafe { GetForegroundWindow() };
    is_same_or_owned_window(fg, expected_root_hwnd)
}

/// Exact Claude `cuPressAt` (`0x7b1870`): verify WindowFromPoint / GA_ROOT / GA_ROOTOWNER with 8px tolerance
pub fn verify_window_at_point(expected_root_hwnd: isize, x: i32, y: i32) -> bool {
    if expected_root_hwnd == 0 {
        return true;
    }
    unsafe {
        let offsets = [(0, 0), (-8, 0), (8, 0), (0, -8), (0, 8)];
        for (ox, oy) in offsets {
            let h = WindowFromPoint(POINT { x: x + ox, y: y + oy });
            if is_same_or_owned_window(h, expected_root_hwnd) {
                return true;
            }
        }
        false
    }
}

/// Exact Claude `cuWaitForWindowUnderCursor`: short-poll until target window is visible under (x, y)
pub fn wait_for_window_under_point(
    expected_root_hwnd: isize,
    x: i32,
    y: i32,
    max_wait_ms: u64,
) -> Result<(), String> {
    if expected_root_hwnd == 0 {
        return Ok(());
    }
    let deadline = Instant::now() + Duration::from_millis(max_wait_ms);
    loop {
        check_stop()?;
        if verify_window_at_point(expected_root_hwnd, x, y) {
            return Ok(());
        }
        if Instant::now() >= deadline {
            break;
        }
        std::thread::sleep(Duration::from_millis(15));
    }
    let target_desc = describe_hwnd(HWND(expected_root_hwnd as *mut _));
    let occ_desc = window_at_point_root(x, y)
        .map(describe_hwnd)
        .unwrap_or_else(|| "desktop/none".to_string());
    Err(format!(
        "Action aborted: target window {} is occluded, moved, or hidden at ({}, {}); point is currently covered by {}. Take a fresh app_screenshot to re-orient.",
        target_desc, x, y, occ_desc
    ))
}

fn verify_atomic_target_before_press(
    expected_root_hwnd: Option<isize>,
    x: i32,
    y: i32,
    initial_bounds: Option<RECT>,
) -> Result<(), String> {
    if let Some(eh) = expected_root_hwnd {
        if eh != 0 {
            let h = HWND(eh as *mut _);
            unsafe {
                if !IsWindow(h).as_bool() {
                    return Err("Click aborted right before press: target window was closed.".to_string());
                }
                if IsIconic(h).as_bool() {
                    return Err(format!(
                        "Click aborted right before press: target window {} was minimized by user.",
                        describe_hwnd(h)
                    ));
                }
                if !IsWindowVisible(h).as_bool() {
                    return Err(format!(
                        "Click aborted right before press: target window {} was hidden by user.",
                        describe_hwnd(h)
                    ));
                }
            }
            if let Some(ib) = initial_bounds {
                let lb = get_window_bounds(h);
                if (lb.left - ib.left).abs() > 6
                    || (lb.top - ib.top).abs() > 6
                    || (lb.right - ib.right).abs() > 6
                    || (lb.bottom - ib.bottom).abs() > 6
                {
                    return Err(format!(
                        "Click aborted right before press: target window {} moved or resized during cursor glide. Take a fresh app_screenshot.",
                        describe_hwnd(h)
                    ));
                }
            }
            if !verify_window_at_point(eh, x, y) {
                let occ = window_at_point_root(x, y)
                    .map(describe_hwnd)
                    .unwrap_or_else(|| "desktop/none".to_string());
                return Err(format!(
                    "Click aborted right before press: target window {} was occluded or hidden at ({}, {}) by {}. Take a fresh app_screenshot.",
                    describe_hwnd(h), x, y, occ
                ));
            }
            if !is_foreground_matching(eh) {
                let fg = unsafe { GetForegroundWindow() };
                return Err(format!(
                    "Click aborted right before press: foreground switched from {} to {}.",
                    describe_hwnd(h),
                    describe_hwnd(fg)
                ));
            }
            return Ok(());
        }
    }
    // Full-screen mode: still guard against clicking into an elevated (Admin/UIPI) window silently!
    if let Some(root) = window_at_point_root(x, y) {
        check_desktop_input_guards(Some(root.0 as isize))?;
    }
    Ok(())
}

struct HeldKeysGuard {
    vks: Vec<u16>,
}
impl Drop for HeldKeysGuard {
    fn drop(&mut self) {
        for &vk in self.vks.iter().rev() {
            send_vk(vk, true);
        }
    }
}

struct LeftMouseDownGuard {
    active: bool,
    x: i32,
    y: i32,
}
impl Drop for LeftMouseDownGuard {
    fn drop(&mut self) {
        if self.active {
            send_mouse_raw(self.x, self.y, MOUSEEVENTF_LEFTUP, 0);
        }
    }
}

pub fn click_at(
    x: i32,
    y: i32,
    button: &str,
    count: u32,
    modifiers: &[String],
    collision_watch: bool,
    expected_root_hwnd: Option<isize>,
    initial_bounds: Option<RECT>,
) -> Result<bool, String> {
    check_desktop_input_guards(expected_root_hwnd)?;
    let label = format!("{} click", button);
    let collided = smooth_move_to(x, y, -1, &label, collision_watch)?;
    if collided {
        return Err("Click aborted: user physically moved the mouse (CollisionWatch). Pause or re-check window state before retrying.".to_string());
    }

    // Atomic last-millisecond verification right after cursor glide, right before MOUSEEVENTF_*DOWN!
    verify_atomic_target_before_press(expected_root_hwnd, x, y, initial_bounds)?;

    let mut held_guard = HeldKeysGuard { vks: Vec::new() };
    for m in modifiers {
        if let Some((vk, _)) = resolve_vk(m) {
            send_vk(vk, false);
            held_guard.vks.push(vk);
        }
    }

    let (down, up) = match button {
        "right" => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
        "middle" => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
        _ => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
    };

    for i in 0..count.clamp(1, 3) {
        check_stop()?;
        if i > 0 {
            verify_atomic_target_before_press(expected_root_hwnd, x, y, initial_bounds)?;
        }
        overlay::update_cursor(x, y, 0.0, &label, true);
        send_mouse_raw(x, y, down, 0);
        std::thread::sleep(Duration::from_millis(16));
        send_mouse_raw(x, y, up, 0);
        if i + 1 < count {
            std::thread::sleep(Duration::from_millis(45));
        }
    }

    drop(held_guard);
    Ok(false)
}

pub fn mouse_button(x: Option<i32>, y: Option<i32>, down: bool) -> Result<(), String> {
    check_desktop_input_guards(None)?;
    let (tx, ty) = match (x, y) {
        (Some(px), Some(py)) => {
            smooth_move_to(px, py, 80, if down { "Mouse down" } else { "Mouse up" }, false)?;
            (px, py)
        }
        _ => get_cursor_pos(),
    };
    if down {
        if let Some(root) = window_at_point_root(tx, ty) {
            check_desktop_input_guards(Some(root.0 as isize))?;
        }
    }
    send_mouse_raw(tx, ty, if down { MOUSEEVENTF_LEFTDOWN } else { MOUSEEVENTF_LEFTUP }, 0);
    Ok(())
}

/// Multi-point drag (`path: &[(x, y)]`) supporting both 2-point and arbitrary Claude `app_drag` paths
/// with atomic start hit-test, foreground verification, and mid-drag CollisionWatch!
pub fn drag_path(
    points: &[(i32, i32)],
    duration_ms: i32,
    expected_root_hwnd: Option<isize>,
    collision_watch: bool,
) -> Result<(), String> {
    if points.len() < 2 {
        return Err("drag requires at least 2 points".to_string());
    }
    check_desktop_input_guards(expected_root_hwnd)?;
    let collided = smooth_move_to(points[0].0, points[0].1, 140, "Drag start", collision_watch)?;
    if collided {
        return Err("Drag aborted: user physically moved the mouse (CollisionWatch).".to_string());
    }
    verify_atomic_target_before_press(expected_root_hwnd, points[0].0, points[0].1, None)?;

    send_mouse_raw(points[0].0, points[0].1, MOUSEEVENTF_LEFTDOWN, 0);
    let mut down_guard = LeftMouseDownGuard {
        active: true,
        x: points[0].0,
        y: points[0].1,
    };
    std::thread::sleep(Duration::from_millis(35));

    let start_mouse_ts = last_physical_mouse_ts();
    let seg_dur = (duration_ms.max(120) / (points.len() as i32 - 1).max(1)).clamp(40, 300);
    for seg in points.windows(2) {
        let (x0, y0) = seg[0];
        let (x1, y1) = seg[1];
        let steps = (seg_dur / 12).clamp(6, 24);
        let sleep_ms = (seg_dur / steps).max(1) as u64;
        for i in 1..=steps {
            check_stop()?;
            if collision_watch && last_physical_mouse_ts() > start_mouse_ts {
                overlay::hide_overlay();
                return Err("Drag aborted mid-drag: user physically moved the mouse (CollisionWatch).".to_string());
            }
            if let Some(eh) = expected_root_hwnd {
                if eh != 0 && !is_foreground_matching(eh) {
                    let fg = unsafe { GetForegroundWindow() };
                    return Err(format!(
                        "Drag aborted mid-drag: foreground switched to {}.",
                        describe_hwnd(fg)
                    ));
                }
            }
            let t = i as f64 / steps as f64;
            let s = t * t * (3.0 - 2.0 * t);
            let cx = (x0 as f64 + (x1 - x0) as f64 * s).round() as i32;
            let cy = (y0 as f64 + (y1 - y0) as f64 * s).round() as i32;
            down_guard.x = cx;
            down_guard.y = cy;
            send_mouse_raw(cx, cy, MOUSEEVENTF_MOVE, 0);
            overlay::update_cursor(cx, cy, 0.0, "Dragging", true);
            std::thread::sleep(Duration::from_millis(sleep_ms));
        }
    }

    let last = *points.last().unwrap_or(&points[0]);
    down_guard.x = last.0;
    down_guard.y = last.1;
    drop(down_guard);
    Ok(())
}

pub fn scroll_at(
    x: Option<i32>,
    y: Option<i32>,
    direction: &str,
    amount: i32,
    expected_root_hwnd: Option<isize>,
    collision_watch: bool,
) -> Result<(), String> {
    check_desktop_input_guards(expected_root_hwnd)?;
    let (tx, ty) = match (x, y) {
        (Some(px), Some(py)) => {
            let collided = smooth_move_to(px, py, 80, "Scroll", collision_watch)?;
            if collided {
                return Err("Scroll aborted: user physically moved the mouse (CollisionWatch).".to_string());
            }
            (px, py)
        }
        _ => get_cursor_pos(),
    };
    if let Some(eh) = expected_root_hwnd {
        if eh != 0 && !verify_window_at_point(eh, tx, ty) {
            let occ = window_at_point_root(tx, ty)
                .map(describe_hwnd)
                .unwrap_or_else(|| "desktop/none".to_string());
            return Err(format!(
                "Scroll aborted: target window {} is occluded or moved at ({}, {}); point is covered by {}.",
                describe_hwnd(HWND(eh as *mut _)), tx, ty, occ
            ));
        }
    }
    let (flag, delta) = match direction {
        "up" => (MOUSEEVENTF_WHEEL, (amount.clamp(1, 30) * 120) as u32),
        "down" => (MOUSEEVENTF_WHEEL, (-amount.clamp(1, 30) * 120) as i32 as u32),
        "right" => (MOUSEEVENTF_HWHEEL, (amount.clamp(1, 30) * 120) as u32),
        "left" => (MOUSEEVENTF_HWHEEL, (-amount.clamp(1, 30) * 120) as i32 as u32),
        _ => return Err(format!("Invalid scroll direction: {}", direction)),
    };
    send_mouse_raw(tx, ty, flag, delta);
    Ok(())
}

/// Exact Claude `cuKeySequenceFor`: resolve keys using foreground thread's REAL keyboard layout (`GetKeyboardLayout(fgThread)`)!
fn foreground_hkl() -> HKL {
    unsafe {
        let fg = GetForegroundWindow();
        if !fg.0.is_null() {
            let mut pid = 0u32;
            let tid = GetWindowThreadProcessId(fg, Some(&mut pid));
            if tid != 0 {
                return GetKeyboardLayout(tid);
            }
        }
        GetKeyboardLayout(0)
    }
}

pub fn resolve_vk(token: &str) -> Option<(u16, u8)> {
    let raw = if token == " " { " " } else { token.trim() };
    let t = raw.to_lowercase();
    let named: Option<u16> = match t.as_str() {
        "return" | "enter" => Some(0x0D),
        "escape" | "esc" => Some(0x1B),
        "tab" => Some(0x09),
        "backspace" | "back" => Some(0x08),
        "delete" | "del" => Some(0x2E),
        "insert" | "ins" => Some(0x2D),
        "space" | " " => Some(0x20),
        "home" => Some(0x24),
        "end" => Some(0x23),
        "pageup" | "page_up" | "pgup" => Some(0x21),
        "pagedown" | "page_down" | "pgdn" => Some(0x22),
        "up" | "arrowup" => Some(0x26),
        "down" | "arrowdown" => Some(0x28),
        "left" | "arrowleft" => Some(0x25),
        "right" | "arrowright" => Some(0x27),
        "ctrl" | "control" | "lctrl" => Some(0x11),
        "rctrl" => Some(0xA3),
        "shift" | "lshift" => Some(0x10),
        "rshift" => Some(0xA1),
        "alt" | "menu" | "lalt" => Some(0x12),
        "ralt" => Some(0xA5),
        "win" | "super" | "meta" | "cmd" | "command" | "lwin" => Some(0x5B),
        "rwin" => Some(0x5C),
        "capslock" => Some(0x14),
        "numlock" => Some(0x90),
        "scrolllock" => Some(0x91),
        "apps" | "contextmenu" => Some(0x5D),
        "printscreen" | "prtsc" => Some(0x2C),
        "plus" => Some(0xBB),
        "minus" => Some(0xBD),
        "equal" | "equals" => Some(0xBB),
        "f1" => Some(0x70),
        "f2" => Some(0x71),
        "f3" => Some(0x72),
        "f4" => Some(0x73),
        "f5" => Some(0x74),
        "f6" => Some(0x75),
        "f7" => Some(0x76),
        "f8" => Some(0x77),
        "f9" => Some(0x78),
        "f10" => Some(0x79),
        "f11" => Some(0x7A),
        "f12" => Some(0x7B),
        _ => None,
    };
    if let Some(vk) = named {
        let extra_shift = if t == "plus" { 1 } else { 0 };
        return Some((vk, extra_shift));
    }

    let mut chars = raw.chars();
    let ch = chars.next()?;
    if chars.next().is_some() || (ch as u32) > 0xFFFF {
        return None;
    }
    let hkl = foreground_hkl();
    let packed = unsafe { VkKeyScanExW(ch as u16, hkl) };
    if packed == -1 {
        return None;
    }
    let vk = (packed & 0xFF) as u16;
    let shift_state = ((packed >> 8) & 0x07) as u8;
    Some((vk, shift_state))
}

pub fn is_extended_vk(vk: u16) -> bool {
    matches!(
        vk,
        0x21..=0x28 | 0x2C | 0x2D | 0x2E | 0x5B | 0x5C | 0x5D | 0x6F | 0x90 | 0xA3 | 0xA5
    )
}

pub fn send_vk(vk: u16, key_up: bool) {
    unsafe {
        let hkl = foreground_hkl();
        let sc_ex = MapVirtualKeyExW(vk as u32, MAPVK_VK_TO_VSC_EX, hkl);
        let sc = (sc_ex & 0xFF) as u16;
        let mut flags = KEYBD_EVENT_FLAGS(0);
        if ((sc_ex >> 8) & 0xFF) == 0xE0 || is_extended_vk(vk) {
            flags |= KEYEVENTF_EXTENDEDKEY;
        }
        if key_up {
            flags |= KEYEVENTF_KEYUP;
        }
        let inp = INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VIRTUAL_KEY(vk),
                    wScan: sc,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        SendInput(&[inp], std::mem::size_of::<INPUT>() as i32);
    }
}

pub fn type_unicode_text(
    text: &str,
    delay_ms: u64,
    expected_root_hwnd: Option<isize>,
) -> Result<usize, String> {
    let fg_check_hwnd = expected_root_hwnd.or_else(|| {
        let fg = unsafe { GetForegroundWindow() };
        if fg.0.is_null() { None } else { Some(fg.0 as isize) }
    });
    check_desktop_input_guards(fg_check_hwnd)?;
    let _ = wait_for_typing_pause()?;
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut typed = 0usize;
    for ch in normalized.chars() {
        check_stop()?;
        if typed > 0 && (typed % 8 == 0 || ch == '\n') {
            if user_actively_typing() {
                return Err(format!(
                    "Typing aborted after {} chars: user started typing on physical keyboard.",
                    typed
                ));
            }
        }
        if let Some(eh) = expected_root_hwnd {
            if eh != 0 && (typed == 0 || typed % 8 == 0 || ch == '\n') && !is_foreground_matching(eh) {
                let fg = unsafe { GetForegroundWindow() };
                return Err(format!(
                    "Typing aborted after {} chars: foreground switched from target window {} to {}.",
                    typed,
                    describe_hwnd(HWND(eh as *mut _)),
                    describe_hwnd(fg)
                ));
            }
        }
        if ch == '\n' {
            send_vk(0x0D, false);
            send_vk(0x0D, true);
        } else {
            let mut buf = [0u16; 2];
            let units = ch.encode_utf16(&mut buf);
            let mut inputs = Vec::with_capacity(units.len() * 2);
            for &u in units.iter() {
                inputs.push(INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: VIRTUAL_KEY(0),
                            wScan: u,
                            dwFlags: KEYEVENTF_UNICODE,
                            time: 0,
                            dwExtraInfo: 0,
                        },
                    },
                });
                inputs.push(INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: VIRTUAL_KEY(0),
                            wScan: u,
                            dwFlags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
                            time: 0,
                            dwExtraInfo: 0,
                        },
                    },
                });
            }
            let sent = unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
            if sent == 0 {
                return Err("SendInput failed (target window may be elevated / UIPI blocked)".to_string());
            }
        }
        typed += 1;
        if delay_ms > 0 {
            std::thread::sleep(Duration::from_millis(delay_ms));
        }
    }
    Ok(text.chars().count())
}

fn split_key_combo_tokens(combo: &str) -> Vec<&str> {
    if combo == " " {
        return vec![" "];
    }
    let trimmed = combo.trim();
    if trimmed == "+" {
        return vec!["+"];
    }
    let mut parts = Vec::new();
    let mut start = 0usize;
    let bytes = trimmed.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'+' {
            if i == start {
                // Consecutive or leading '+' (e.g., "ctrl++" -> literal "+")
                if i + 1 == bytes.len() {
                    parts.push("+");
                    start = bytes.len();
                    break;
                }
            } else {
                let seg = trimmed[start..i].trim();
                if !seg.is_empty() {
                    parts.push(seg);
                }
                start = i + 1;
            }
        }
        i += 1;
    }
    if start < trimmed.len() {
        let tail = trimmed[start..].trim();
        if !tail.is_empty() {
            parts.push(tail);
        }
    }
    parts
}

pub fn send_key_combo(
    combo: &str,
    repeat: u32,
    expected_root_hwnd: Option<isize>,
) -> Result<(), String> {
    let fg_check_hwnd = expected_root_hwnd.or_else(|| {
        let fg = unsafe { GetForegroundWindow() };
        if fg.0.is_null() { None } else { Some(fg.0 as isize) }
    });
    check_desktop_input_guards(fg_check_hwnd)?;
    let _ = wait_for_typing_pause()?;
    let parts = split_key_combo_tokens(combo);
    if parts.is_empty() {
        return Err("Empty key combo".to_string());
    }
    let mut vks = Vec::new();
    let mut need_shift_bits = 0u8;
    for p in parts {
        let (vk, sh) = resolve_vk(p).ok_or_else(|| format!("Unknown key token: {}", p))?;
        need_shift_bits |= sh;
        vks.push(vk);
    }
    let has_shift = vks.iter().any(|&v| v == 0x10 || v == 0xA0 || v == 0xA1);
    let has_ctrl = vks.iter().any(|&v| v == 0x11 || v == 0xA2 || v == 0xA3);
    let has_alt = vks.iter().any(|&v| v == 0x12 || v == 0xA4 || v == 0xA5);
    if (need_shift_bits & 1) != 0 && !has_shift {
        vks.insert(0, 0x10);
    }
    if (need_shift_bits & 2) != 0 && !has_ctrl {
        vks.insert(0, 0x11);
    }
    if (need_shift_bits & 4) != 0 && !has_alt {
        vks.insert(0, 0x12);
    }
    for r in 0..repeat.clamp(1, 50) {
        check_stop()?;
        if let Some(eh) = expected_root_hwnd {
            if eh != 0 && !is_foreground_matching(eh) {
                let fg = unsafe { GetForegroundWindow() };
                return Err(format!(
                    "Key '{}' aborted: foreground switched from target window {} to {}.",
                    combo,
                    describe_hwnd(HWND(eh as *mut _)),
                    describe_hwnd(fg)
                ));
            }
        }
        let mut held = HeldKeysGuard { vks: Vec::new() };
        for &vk in &vks {
            send_vk(vk, false);
            held.vks.push(vk);
            std::thread::sleep(Duration::from_millis(8));
        }
        std::thread::sleep(Duration::from_millis(14));
        drop(held);
        if r + 1 < repeat {
            std::thread::sleep(Duration::from_millis(25));
        }
    }
    Ok(())
}

pub fn hold_key(token: &str, duration_ms: u64) -> Result<u64, String> {
    let fg = unsafe { GetForegroundWindow() };
    check_desktop_input_guards(if fg.0.is_null() { None } else { Some(fg.0 as isize) })?;
    let _ = wait_for_typing_pause()?;
    let (vk, _) = resolve_vk(token).ok_or_else(|| format!("Unknown key: {}", token))?;
    let clamped = duration_ms.clamp(50, 10000);
    let mut held = HeldKeysGuard { vks: Vec::new() };
    send_vk(vk, false);
    held.vks.push(vk);
    let end = std::time::Instant::now() + Duration::from_millis(clamped);
    while std::time::Instant::now() < end {
        check_stop()?;
        std::thread::sleep(Duration::from_millis(25));
    }
    drop(held);
    Ok(clamped)
}

/// Bring target window to foreground and VERIFY it actually acquired foreground (up to 250ms poll).
/// If `allow_restore` is false and the window is minimized, fails fast instead of yanking a user-minimized window.
pub fn focus_hwnd_foreground(hwnd_raw: isize, allow_restore: bool) -> Result<(), String> {
    let hwnd = HWND(hwnd_raw as *mut _);
    unsafe {
        if !IsWindow(hwnd).as_bool() {
            return Err(format!("Target window (hwnd={}) no longer exists.", hwnd_raw));
        }
        if IsHungAppWindow(hwnd).as_bool() {
            return Err(format!("Target window {} is not responding (hung).", describe_hwnd(hwnd)));
        }
        if IsIconic(hwnd).as_bool() {
            if !allow_restore {
                return Err(format!(
                    "Target window {} is minimized. Call app_focus or app_screenshot first.",
                    describe_hwnd(hwnd)
                ));
            }
            let _ = ShowWindow(hwnd, SW_RESTORE);
            std::thread::sleep(Duration::from_millis(60));
        }
        if !IsWindowVisible(hwnd).as_bool() {
            if allow_restore {
                let _ = ShowWindow(hwnd, SW_SHOW);
            } else {
                return Err(format!(
                    "Target window {} is hidden (not visible).",
                    describe_hwnd(hwnd)
                ));
            }
        }
        if is_foreground_matching(hwnd_raw) {
            return Ok(());
        }

        let fg = GetForegroundWindow();
        let cur_tid = GetCurrentThreadId();
        let mut p1 = 0u32;
        let mut p2 = 0u32;
        let fg_hung = !fg.0.is_null() && IsHungAppWindow(fg).as_bool();
        let fg_tid = if !fg.0.is_null() && !fg_hung {
            GetWindowThreadProcessId(fg, Some(&mut p1))
        } else {
            0
        };
        let tgt_tid = GetWindowThreadProcessId(hwnd, Some(&mut p2));
        let a1 = fg_tid != 0 && fg_tid != cur_tid && AttachThreadInput(cur_tid, fg_tid, true).as_bool();
        let a2 = tgt_tid != 0
            && tgt_tid != cur_tid
            && tgt_tid != fg_tid
            && AttachThreadInput(cur_tid, tgt_tid, true).as_bool();
        let _ = ShowWindow(hwnd, SW_SHOW);
        let _ = SetForegroundWindow(hwnd);
        if a2 {
            let _ = AttachThreadInput(cur_tid, tgt_tid, false);
        }
        if a1 {
            let _ = AttachThreadInput(cur_tid, fg_tid, false);
        }
    }

    let deadline = Instant::now() + Duration::from_millis(260);
    while Instant::now() < deadline {
        check_stop()?;
        if is_foreground_matching(hwnd_raw) {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(15));
    }

    let cur_fg = unsafe { GetForegroundWindow() };
    Err(format!(
        "Could not bring target window {} to foreground (foreground remained {}). The window may be hidden, preempted by the user, or blocked by a modal/system dialog.",
        describe_hwnd(hwnd),
        describe_hwnd(cur_fg)
    ))
}

fn open_clipboard_with_retry() -> Result<(), String> {
    let mut last_err = String::new();
    for _ in 0..10 {
        match unsafe { OpenClipboard(HWND::default()) } {
            Ok(()) => return Ok(()),
            Err(e) => {
                last_err = format!("OpenClipboard failed: {e}");
                std::thread::sleep(Duration::from_millis(15));
            }
        }
    }
    Err(last_err)
}

pub fn read_clipboard_text() -> Result<String, String> {
    open_clipboard_with_retry()?;
    unsafe {
        let text = (|| -> Result<String, String> {
            let h = GetClipboardData(CF_UNICODETEXT)
                .map_err(|_| "Clipboard has no Unicode text".to_string())?;
            let hglob = HGLOBAL(h.0);
            let max_u16 = (GlobalSize(hglob) / 2).min(1_000_000);
            if max_u16 == 0 {
                return Ok(String::new());
            }
            let ptr = GlobalLock(hglob) as *const u16;
            if ptr.is_null() {
                return Ok(String::new());
            }
            let mut len = 0usize;
            while len < max_u16 && *ptr.add(len) != 0 {
                len += 1;
            }
            let slice = std::slice::from_raw_parts(ptr, len);
            let s = String::from_utf16_lossy(slice);
            let _ = GlobalUnlock(hglob);
            Ok(s)
        })();
        let _ = CloseClipboard();
        text
    }
}

pub fn write_clipboard_text(text: &str) -> Result<(), String> {
    let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
    let bytes = wide.len() * 2;
    open_clipboard_with_retry()?;
    unsafe {
        if let Err(e) = EmptyClipboard() {
            let _ = CloseClipboard();
            return Err(format!("EmptyClipboard failed: {e}"));
        }
        let hglob = GlobalAlloc(GMEM_MOVEABLE, bytes).map_err(|e| {
            let _ = CloseClipboard();
            format!("GlobalAlloc failed: {e}")
        })?;
        let ptr = GlobalLock(hglob) as *mut c_void;
        if ptr.is_null() {
            let _ = GlobalFree(hglob);
            let _ = CloseClipboard();
            return Err("GlobalLock failed".to_string());
        }
        std::ptr::copy_nonoverlapping(wide.as_ptr() as *const c_void, ptr, bytes);
        let _ = GlobalUnlock(hglob);
        if SetClipboardData(CF_UNICODETEXT, HANDLE(hglob.0)).is_err() {
            let _ = GlobalFree(hglob);
            let _ = CloseClipboard();
            return Err("SetClipboardData failed".to_string());
        }
        let _ = CloseClipboard();
    }
    Ok(())
}
