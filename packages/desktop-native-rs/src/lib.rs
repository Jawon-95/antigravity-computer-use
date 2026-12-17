// Antigravity Computer Use — Native Rust N-API Addon (`antigravity-native-binding.node`)
// 1:1 Claude Desktop Native Architecture (`claude-native-binding.node` parity):
// Rust + napi-rs + windows-rs (WGC + CUIAutomation8 + IVirtualDesktopManager + FOLDERID_AppsFolder
// + WH_KEYBOARD_LL/WH_MOUSE_LL/SetWinEventHook + WTS + UIPI + HMENU + TaskListThumbnailWnd
// + DWMWA_CLOAK + Split Layered Windows) + fast_image_resize (AVX2/SSE4 SIMD) + jpeg-encoder

mod capture;
mod hooks;
mod input;
mod launch;
mod menu;
mod msg;
mod overlay;
mod state;
mod uia;
mod wake;

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use capture::gdi::{capture_screen_rect_bitblt, get_window_bounds};
use capture::image_ops::{
    compare_patch_9x9_at, compute_luma_diff_ratio, compute_token_budget_dims, crop_rgb,
    downsample_luma_64x40, encode_image, mask_rects_rgb, resize_rgb_simd,
};
use napi::bindgen_prelude::*;
use napi::Task;
use napi_derive::napi;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::ffi::c_void;
use std::sync::Arc;
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{BOOL, CloseHandle, HWND, LPARAM, RECT};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::HiDpi::{
    SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetLastActivePopup, GetWindowLongW, GetWindowTextW, GetWindowThreadProcessId,
    IsHungAppWindow, IsIconic, IsWindow, IsWindowVisible, GWL_EXSTYLE, WS_EX_TOOLWINDOW,
};
use windows::Win32::UI::Input::KeyboardAndMouse::IsWindowEnabled;

fn init_once() {
    static INIT: std::sync::Once = std::sync::Once::new();
    INIT.call_once(|| {
        unsafe {
            let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        }
        launch::cleanup_leftover_hold();
        hooks::ensure_hooks_started();
    });
}

#[napi]
pub fn init_native() -> Value {
    init_once();
    json!({
        "engine": "rust-napi",
        "version": "2.0.0",
        "pid": std::process::id(),
        "features": [
            "wgc_d3d11",
            "print_window_dpi_popup",
            "fast_image_resize_simd",
            "com_cuiautomation8",
            "tasklist_thumbnail_wake",
            "dwmwa_cloak",
            "ivirtual_desktop_manager",
            "wh_keyboard_ll_mouse_ll",
            "hmenu_dual_route",
            "split_layered_overlay"
        ]
    })
}

#[napi]
pub fn shutdown_native() -> bool {
    wake::release_chromium_occlusion_wake();
    overlay::shutdown_overlay();
    hooks::shutdown_hooks();
    true
}

fn execute_command_inner(cmd: &str, params_json: Option<String>) -> std::result::Result<String, String> {
    init_once();
    let params: Value = match params_json {
        Some(s) if !s.trim().is_empty() => {
            serde_json::from_str(&s).map_err(|e| format!("Invalid params JSON: {e}"))?
        }
        _ => json!({}),
    };

    let is_control_cmd = matches!(
        cmd,
        "ping" | "overlay_control" | "session_guard_state" | "batch_frame_lock" | "app_release"
    );

    if !is_control_cmd {
        if get_bool(&params, "resetStop", false) {
            hooks::set_emergency_stopped(false);
        }
        if hooks::is_emergency_stopped() && get_bool(&params, "respectStop", true) {
            return Err("Desktop automation stopped by user (Esc / Stop button)".to_string());
        }
    }

    let _auto_guard = if !is_control_cmd {
        Some(hooks::begin_automation())
    } else {
        None
    };

    let result = dispatch(cmd, &params)?;
    serde_json::to_string(&result).map_err(|e| format!("Serialize error: {e}"))
}

/// Primary synchronous N-API dispatcher (kept for fast smoke callers)
#[napi]
pub fn call_command(cmd: String, params_json: Option<String>) -> Result<String> {
    execute_command_inner(&cmd, params_json).map_err(Error::from_reason)
}

pub struct CommandTask {
    cmd: String,
    params_json: Option<String>,
}

impl Task for CommandTask {
    type Output = String;
    type JsValue = String;

    fn compute(&mut self) -> Result<Self::Output> {
        execute_command_inner(&self.cmd, self.params_json.take()).map_err(Error::from_reason)
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

/// Non-blocking libuv worker-pool N-API dispatcher: never freezes Node.js event loop, WS pings, or MCP timeouts!
#[napi]
pub fn call_command_async(cmd: String, params_json: Option<String>) -> AsyncTask<CommandTask> {
    AsyncTask::new(CommandTask { cmd, params_json })
}

fn get_str<'a>(p: &'a Value, key: &str, def: &'a str) -> &'a str {
    p.get(key).and_then(|v| v.as_str()).unwrap_or(def)
}

fn get_str_nonempty<'a>(p: &'a Value, primary: &str, alias: &str, def: &'a str) -> &'a str {
    let a = get_str(p, primary, "");
    if !a.is_empty() {
        return a;
    }
    let b = get_str(p, alias, "");
    if !b.is_empty() {
        return b;
    }
    def
}

fn get_i64(p: &Value, key: &str, def: i64) -> i64 {
    p.get(key)
        .and_then(|v| {
            v.as_i64().or_else(|| {
                v.as_f64()
                    .filter(|f| f.is_finite())
                    .map(|f| f.round() as i64)
            })
        })
        .unwrap_or(def)
}

fn get_opt_u64(p: &Value, key: &str) -> Option<u64> {
    p.get(key).and_then(|v| {
        v.as_u64().or_else(|| {
            v.as_f64()
                .filter(|f| f.is_finite() && *f >= 0.0)
                .map(|f| f.round() as u64)
        })
    })
}

fn get_f64(p: &Value, key: &str, def: f64) -> f64 {
    p.get(key)
        .and_then(|v| v.as_f64())
        .filter(|f| f.is_finite())
        .unwrap_or(def)
}

fn get_bool(p: &Value, key: &str, def: bool) -> bool {
    p.get(key).and_then(|v| v.as_bool()).unwrap_or(def)
}

fn get_f64_array(p: &Value, key: &str) -> Option<Vec<f64>> {
    p.get(key)?.as_array().map(|a| {
        a.iter()
            .filter_map(|v| v.as_f64().filter(|f| f.is_finite()))
            .collect()
    })
}

fn parse_coord_pair(p: &Value, key: &str) -> std::result::Result<(f64, f64), String> {
    let arr = get_f64_array(p, key).ok_or_else(|| format!("{} [x, y] is required", key))?;
    if arr.len() != 2 || !arr[0].is_finite() || !arr[1].is_finite() {
        return Err(format!("{} must be 2 finite numbers [x, y]", key));
    }
    Ok((arr[0], arr[1]))
}

fn get_str_array(p: &Value, key: &str) -> Vec<String> {
    p.get(key)
        .and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect())
        .unwrap_or_default()
}

fn active_display() -> state::DisplayInfo {
    let idx = state::lock_state().active_display_index;
    let list = capture::enumerate_displays(idx);
    list.into_iter()
        .find(|d| d.active)
        .unwrap_or(state::DisplayInfo {
            index: 0,
            name: "DISPLAY1".to_string(),
            primary: true,
            active: true,
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            hmonitor: 0,
        })
}

fn process_name_from_pid(pid: u32) -> String {
    unsafe {
        let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return String::new();
        };
        let mut buf = [0u16; 512];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, windows::core::PWSTR(buf.as_mut_ptr()), &mut len).is_ok();
        let _ = CloseHandle(h);
        if !ok || len == 0 {
            return String::new();
        }
        let full = String::from_utf16_lossy(&buf[..len as usize]);
        std::path::Path::new(&full)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(&full)
            .to_string()
    }
}

fn list_visible_windows(query: &str) -> Vec<Value> {
    struct Ctx {
        query: String,
        self_pid: u32,
        out: Vec<Value>,
    }
    unsafe extern "system" fn cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut Ctx);
        if !IsWindowVisible(hwnd).as_bool() {
            return BOOL(1);
        }
        let ex = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        if (ex & WS_EX_TOOLWINDOW.0) != 0 {
            return BOOL(1);
        }
        // Skip suspended/cloaked UWP ghost windows (DWM_CLOAKED_APP=1 | DWM_CLOAKED_INHERITED=4)
        let mut cloaked: u32 = 0;
        if DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut u32 as *mut c_void,
            std::mem::size_of::<u32>() as u32,
        )
        .is_ok()
            && (cloaked & 0x5) != 0
        {
            return BOOL(1);
        }
        let mut title_buf = [0u16; 256];
        let tlen = GetWindowTextW(hwnd, &mut title_buf);
        if tlen <= 0 {
            return BOOL(1);
        }
        let title = String::from_utf16_lossy(&title_buf[..tlen as usize]);
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == ctx.self_pid {
            return BOOL(1);
        }
        let proc_name = process_name_from_pid(pid);
        if !ctx.query.is_empty() {
            let hay = format!("{} {}", title, proc_name).to_lowercase();
            if !hay.contains(&ctx.query) {
                return BOOL(1);
            }
        }
        let r = get_window_bounds(hwnd);
        let w = r.right - r.left;
        let h = r.bottom - r.top;
        let minimized = IsIconic(hwnd).as_bool();
        if !minimized && (w < 40 || h < 40) {
            return BOOL(1);
        }
        let fw = msg::detect_framework(hwnd.0 as isize);
        let elevated = hooks::is_process_elevated(pid);
        ctx.out.push(json!({
            "hwnd": hwnd.0 as isize,
            "pid": pid,
            "processName": proc_name,
            "title": title,
            "framework": fw,
            "elevated": elevated,
            "isMinimized": minimized,
            "bounds": { "x": r.left, "y": r.top, "width": w, "height": h }
        }));
        BOOL(1)
    }

    let mut ctx = Ctx {
        query: query.trim().to_lowercase(),
        self_pid: std::process::id(),
        out: Vec::new(),
    };
    unsafe {
        let _ = EnumWindows(Some(cb), LPARAM(&mut ctx as *mut Ctx as isize));
    }
    ctx.out
}

fn dispatch(cmd: &str, p: &Value) -> std::result::Result<Value, String> {
    match cmd {
        "ping" => Ok(json!({
            "pong": true,
            "engine": "rust-napi",
            "pid": std::process::id(),
            "overlayEnabled": overlay::is_enabled(),
            "collisionWatch": state::lock_state().collision_watch_enabled
        })),

        "overlay_control" => {
            let action = get_str(p, "action", "status").to_lowercase();
            let disp = active_display();
            match action.as_str() {
                "enable" => overlay::set_enabled(true),
                "disable" => overlay::set_enabled(false),
                "show" => {
                    hooks::set_emergency_stopped(false);
                    overlay::show_overlay(disp.x, disp.y, disp.width, disp.height, get_str(p, "label", "Antigravity active"));
                }
                "hide" => overlay::hide_overlay(),
                _ => {}
            }
            if let Some(cw) = p.get("collisionWatch").and_then(|v| v.as_bool()) {
                state::lock_state().collision_watch_enabled = cw;
            }
            let st = state::lock_state();
            let vis = overlay::is_visible();
            Ok(json!({
                "enabled": overlay::is_enabled(),
                "collisionWatch": st.collision_watch_enabled,
                "emergencyStopped": hooks::is_emergency_stopped(),
                "glowVisible": vis,
                "stopBarVisible": vis
            }))
        }

        "list_displays" => {
            let idx = state::lock_state().active_display_index;
            let displays = capture::enumerate_displays(idx);
            Ok(json!({ "displays": displays, "activeIndex": idx }))
        }

        "switch_display" => {
            let raw_idx = get_i64(p, "displayIndex", 0);
            if raw_idx < 0 {
                return Err(format!("displayIndex {} must be >= 0", raw_idx));
            }
            let idx = raw_idx as usize;
            let displays = capture::enumerate_displays(idx);
            if idx >= displays.len() {
                return Err(format!("displayIndex {} out of range (0..{})", idx, displays.len()));
            }
            {
                let mut st = state::lock_state();
                st.active_display_index = idx;
                st.screen_frame = None;
                st.pending_screen_frame = None;
            }
            Ok(json!({ "displays": displays, "activeIndex": idx }))
        }

        "batch_frame_lock" => {
            let lock_on = get_bool(p, "lock", false);
            let scope = get_str(p, "scope", "screen").to_lowercase();
            let mut st = state::lock_state();
            if scope == "app" {
                st.app_batch_frame_locked = lock_on;
                if !lock_on {
                    if let Some(pending) = st.pending_app_frame.take() {
                        st.app_frame = Some(pending);
                    }
                }
                Ok(json!({ "locked": st.app_batch_frame_locked, "scope": "app" }))
            } else {
                st.batch_frame_locked = lock_on;
                if !lock_on {
                    if let Some(pending) = st.pending_screen_frame.take() {
                        st.screen_frame = Some(pending);
                    }
                }
                Ok(json!({ "locked": st.batch_frame_locked, "scope": "screen" }))
            }
        }

        "session_guard_state" => {
            if get_bool(p, "resetEsc", false) {
                hooks::set_emergency_stopped(false);
            }
            let rung1_skips = {
                let mut st = state::lock_state();
                st.prune_stale_windows();
                st.active_rung1_skips()
            };
            let (fg_hwnd, fg_pid) = hooks::foreground_pid_and_hwnd();
            let (last_fg, last_fg_ms) = hooks::last_fg_change();
            let file_dialogs = hooks::inspect_win32_file_dialogs();
            Ok(json!({
                "engine": "rust-napi",
                "screenLocked": hooks::is_screen_locked(),
                "emergencyStopped": hooks::is_emergency_stopped(),
                "automationActive": hooks::is_automation_active(),
                "foregroundHwnd": fg_hwnd,
                "foregroundPid": fg_pid,
                "foregroundElevated": hooks::is_process_elevated(fg_pid),
                "userActivelyTyping": hooks::user_actively_typing(),
                "msSincePhysicalKey": hooks::ms_since_physical_key(),
                "msSincePhysicalMouse": hooks::ms_since_physical_mouse(),
                "lastForegroundChangeHwnd": last_fg,
                "lastForegroundChangeMs": last_fg_ms,
                "openFileDialogs": file_dialogs,
                "rung1SkipCache": rung1_skips
            }))
        }

        "screenshot" => cmd_screenshot(p),
        "zoom" => cmd_zoom(p, false),
        "cursor_position" => {
            let (px, py) = input::get_cursor_pos();
            let st = state::lock_state();
            let frame_pt = st
                .screen_frame
                .as_ref()
                .map(|fs| state::EngineState::physical_to_frame(px, py, fs))
                .unwrap_or((px, py));
            Ok(json!({
                "coordinate": [frame_pt.0, frame_pt.1],
                "physical": [px, py]
            }))
        }
        "mouse_move" => cmd_mouse_move(p),
        "left_click" => cmd_click(p, "left", 1),
        "double_click" => cmd_click(p, "left", 2),
        "triple_click" => cmd_click(p, "left", 3),
        "right_click" => cmd_click(p, "right", 1),
        "middle_click" => cmd_click(p, "middle", 1),
        "left_mouse_down" => cmd_mouse_btn(p, true),
        "left_mouse_up" => cmd_mouse_btn(p, false),
        "left_click_drag" => cmd_drag(p, false),
        "scroll" => cmd_scroll(p),
        "type" => {
            let text = get_str(p, "text", "");
            let delay = get_i64(p, "delayMs", 0).max(0) as u64;
            let disp = active_display();
            overlay::show_overlay(disp.x, disp.y, disp.width, disp.height, "Typing");
            let n = input::type_unicode_text(text, delay, None)?;
            Ok(json!({ "typed": n }))
        }
        "key" => {
            let combo = get_str_nonempty(p, "text", "key", "");
            let repeat = get_i64(p, "repeat", 1).max(1) as u32;
            let disp = active_display();
            overlay::show_overlay(disp.x, disp.y, disp.width, disp.height, &format!("Key: {}", combo));
            input::send_key_combo(combo, repeat, None)?;
            Ok(json!({ "pressed": combo, "repeat": repeat }))
        }
        "hold_key" => {
            let tok = get_str_nonempty(p, "text", "key", "");
            let dur_ms = (get_f64(p, "duration", 0.5) * 1000.0).round().max(0.0) as u64;
            let disp = active_display();
            overlay::show_overlay(disp.x, disp.y, disp.width, disp.height, &format!("Hold: {}", tok));
            let actual_ms = input::hold_key(tok, dur_ms)?;
            Ok(json!({ "held": tok, "durationMs": actual_ms }))
        }
        "wait" => cmd_wait(p),
        "read_clipboard" => Ok(json!({ "text": input::read_clipboard_text()? })),
        "write_clipboard" => {
            let text = get_str(p, "text", "");
            input::write_clipboard_text(text)?;
            Ok(json!({ "ok": true, "length": text.chars().count() }))
        }
        "list_apps" => {
            let running = list_visible_windows("");
            let include_installed = get_bool(p, "includeInstalled", true);
            let installed = if include_installed {
                launch::enumerate_installed_apps()
            } else {
                Vec::new()
            };
            Ok(json!({ "apps": running, "installed": installed }))
        }
        "open_application" => {
            let app = get_str(p, "app", "");
            if app.is_empty() {
                return Err("app is required".to_string());
            }
            let args = get_str(p, "args", "");
            let quiet = get_bool(p, "quiet", true);
            let launched = launch::launch_application(app, args, quiet)?;
            Ok(json!({ "ok": true, "app": launched, "quiet": quiet }))
        }

        // App-Scoped Mode
        "app_list_windows" => {
            let q = get_str(p, "query", "");
            let windows = list_visible_windows(q);
            Ok(json!({ "windows": windows, "count": windows.len() }))
        }
        "app_focus" => cmd_app_focus(p),
        "app_screenshot" => cmd_app_screenshot(p),
        "app_zoom" => cmd_zoom(p, true),
        "app_ax_find" => cmd_app_ax_find(p),
        "app_read_element" => cmd_app_read_element(p),
        "app_focused_control" => uia::get_focused_control(),
        "app_click" => cmd_app_click(p),
        "app_type" => cmd_app_type(p),
        "app_key" => cmd_app_key(p),
        "app_scroll" => cmd_app_scroll(p),
        "app_drag" => cmd_drag(p, true),
        "app_menu" => {
            let hwnd = resolve_target_hwnd(p)?;
            let _ = preflight_app_window(hwnd, false)?;
            let mode = get_str(p, "mode", "invoke");
            let path = get_str(p, "path", "");
            menu::handle_app_menu(hwnd, mode, path)
        }
        "app_release" => cmd_app_release(p),
        "app_bring_to_current_space" => {
            let hwnd = resolve_target_hwnd(p)?;
            let (moved_desktop, was_minimized) = wake::bring_to_current_virtual_desktop(hwnd)?;
            Ok(json!({
                "hwnd": hwnd,
                "movedDesktop": moved_desktop,
                "wasMinimized": was_minimized
            }))
        }
        "global_hotkey_taken" => {
            let mods = get_i64(p, "modifiers", 0) as u32;
            let vk = get_i64(p, "vk", 0) as u32;
            Ok(json!({ "taken": hooks::is_global_hotkey_taken(mods, vk) }))
        }
        "export_overlay_previews" => {
            let dir = get_str(p, "outDir", ".");
            let (cur, tag) = overlay::export_preview_pngs(dir)?;
            Ok(json!({ "cursorPng": cur, "tagPng": tag }))
        }
        _ => Err(format!("Unknown native command: {}", cmd)),
    }
}

fn resolve_target_hwnd(p: &Value) -> std::result::Result<isize, String> {
    let h = get_i64(p, "hwnd", 0) as isize;
    let chosen = if h != 0 {
        h
    } else {
        state::lock_state().active_app_hwnd
    };
    if chosen == 0 {
        return Err("hwnd is required (call app_list_windows or app_screenshot first)".to_string());
    }
    if !unsafe { IsWindow(HWND(chosen as *mut _)).as_bool() } {
        return Err(format!("Window hwnd {} no longer exists (closed)", chosen));
    }
    Ok(chosen)
}

fn cmd_screenshot(p: &Value) -> std::result::Result<Value, String> {
    if let Some(di) = get_opt_u64(p, "displayIndex") {
        let list = capture::enumerate_displays(di as usize);
        if (di as usize) < list.len() {
            state::lock_state().active_display_index = di as usize;
        }
    }
    let disp = active_display();
    if get_bool(p, "showOverlay", true) {
        overlay::show_overlay(disp.x, disp.y, disp.width, disp.height, "Viewing screen");
    }

    let max_w = get_i64(p, "maxWidth", 0).max(0) as u32;
    let max_h = get_i64(p, "maxHeight", 0).max(0) as u32;
    let mut scale = get_f64(p, "scale", 1.0);
    if !(0.1..=1.0).contains(&scale) {
        scale = 1.0;
    }
    let format = get_str(p, "format", "jpeg");
    let quality = get_i64(p, "quality", 75).clamp(10, 100) as u8;

    let (mut full_img, backend) = capture::capture_display(&disp)?;
    if let Some(arr) = p.get("maskRects").and_then(|v| v.as_array()) {
        let mut rects = Vec::new();
        for item in arr {
            if let Some(r) = item.as_array() {
                if r.len() == 4 {
                    if let (Some(x0), Some(y0), Some(x1), Some(y1)) = (r[0].as_i64(), r[1].as_i64(), r[2].as_i64(), r[3].as_i64()) {
                        rects.push((x0 as i32 - disp.x, y0 as i32 - disp.y, x1 as i32 - disp.x, y1 as i32 - disp.y));
                    }
                }
            }
        }
        if !rects.is_empty() {
            mask_rects_rgb(&mut full_img, &rects);
        }
    }
    let (frame_w, frame_h) = compute_token_budget_dims(full_img.width, full_img.height, max_w, max_h);
    let out_w = if scale < 1.0 {
        ((frame_w as f64 * scale).round() as u32).max(1)
    } else {
        frame_w
    };
    let out_h = if scale < 1.0 {
        ((frame_h as f64 * scale).round() as u32).max(1)
    } else {
        frame_h
    };

    let phys_w = full_img.width as i32;
    let phys_h = full_img.height as i32;
    let scale_x = full_img.width as f64 / frame_w as f64;
    let scale_y = full_img.height as f64 / frame_h as f64;

    let resized = resize_rgb_simd(&full_img, out_w, out_h)?;
    let (bytes, mime) = encode_image(&resized, format, quality)?;
    let b64 = B64.encode(&bytes);

    let next_frame = state::FrameState {
        image: Arc::new(full_img),
        origin_x: disp.x,
        origin_y: disp.y,
        physical_width: phys_w,
        physical_height: phys_h,
        frame_width: frame_w as i32,
        frame_height: frame_h as i32,
        image_width: resized.width as i32,
        image_height: resized.height as i32,
        scale_x,
        scale_y,
        hwnd: 0,
    };

    let (cx, cy) = input::get_cursor_pos();
    let cur_frame = state::EngineState::physical_to_frame(cx, cy, &next_frame);

    {
        let mut st = state::lock_state();
        if st.batch_frame_locked && st.screen_frame.is_some() {
            st.pending_screen_frame = Some(next_frame);
        } else {
            st.screen_frame = Some(next_frame);
        }
    }

    Ok(json!({
        "imageBase64": b64,
        "mimeType": mime,
        "captureBackend": backend,
        "imageWidth": resized.width,
        "imageHeight": resized.height,
        "frameWidth": frame_w,
        "frameHeight": frame_h,
        "scale": scale,
        "physicalWidth": phys_w,
        "physicalHeight": phys_h,
        "originX": disp.x,
        "originY": disp.y,
        "scaleX": scale_x,
        "scaleY": scale_y,
        "displayIndex": disp.index,
        "cursor": [cur_frame.0, cur_frame.1]
    }))
}

fn cmd_zoom(p: &Value, app_scoped: bool) -> std::result::Result<Value, String> {
    let region = get_f64_array(p, "region").ok_or("region [x0, y0, x1, y1] is required")?;
    if region.len() != 4 || !region.iter().all(|v| v.is_finite()) {
        return Err("region must have 4 finite numbers [x0, y0, x1, y1]".to_string());
    }

    let fs = {
        let st = state::lock_state();
        let chosen = if app_scoped {
            st.app_frame.as_ref().or(st.pending_app_frame.as_ref())
        } else {
            st.screen_frame.as_ref().or(st.pending_screen_frame.as_ref())
        };
        chosen
            .cloned()
            .ok_or("No cached screenshot available. Take a screenshot first.")?
    };

    if app_scoped && fs.image.width <= 1 && fs.image.height <= 1 {
        return Err("No captured image for app_zoom (last app_screenshot used include:'tree'). Take app_screenshot with include:'image' or 'both' first.".to_string());
    }

    let x0 = (region[0] * fs.scale_x).floor().clamp(0.0, (fs.physical_width - 1).max(0) as f64) as i32;
    let y0 = (region[1] * fs.scale_y).floor().clamp(0.0, (fs.physical_height - 1).max(0) as f64) as i32;
    let x1 = (region[2] * fs.scale_x).ceil().clamp((x0 + 1) as f64, fs.physical_width.max(1) as f64) as i32;
    let y1 = (region[3] * fs.scale_y).ceil().clamp((y0 + 1) as f64, fs.physical_height.max(1) as f64) as i32;
    let cw = (x1 - x0).max(1);
    let ch = (y1 - y0).max(1);

    let crop = if !app_scoped && get_bool(p, "live", true) {
        capture_screen_rect_bitblt(fs.origin_x + x0, fs.origin_y + y0, cw, ch)
            .unwrap_or_else(|_| crop_rgb(&fs.image, x0 as u32, y0 as u32, cw as u32, ch as u32))
    } else {
        crop_rgb(&fs.image, x0 as u32, y0 as u32, cw as u32, ch as u32)
    };

    let max_w = get_i64(p, "maxWidth", 0).max(0) as u32;
    let mut scale = get_f64(p, "scale", 1.0);
    if !(0.1..=1.0).contains(&scale) {
        scale = 1.0;
    }
    let (bw, bh) = compute_token_budget_dims(crop.width, crop.height, max_w, 0);
    let out_w = ((bw as f64 * scale).round() as u32).max(1);
    let out_h = ((bh as f64 * scale).round() as u32).max(1);
    let final_img = resize_rgb_simd(&crop, out_w, out_h)?;

    let format = get_str(p, "format", "png");
    let quality = get_i64(p, "quality", 85).clamp(10, 100) as u8;
    let (bytes, mime) = encode_image(&final_img, format, quality)?;

    Ok(json!({
        "imageBase64": B64.encode(&bytes),
        "mimeType": mime,
        "cropWidth": final_img.width,
        "cropHeight": final_img.height,
        "region": region,
        "coordinateFrame": { "width": fs.frame_width, "height": fs.frame_height }
    }))
}

fn resolve_screen_coord(p: &Value) -> std::result::Result<(i32, i32), String> {
    let (cx, cy) = parse_coord_pair(p, "coordinate")?;
    let st = state::lock_state();
    if let Some(fs) = st.screen_frame.as_ref() {
        Ok(state::EngineState::frame_to_physical(cx, cy, fs))
    } else {
        Ok((cx.round() as i32, cy.round() as i32))
    }
}

struct WindowPreflight {
    live_rect: RECT,
}

/// Comprehensive pre-action liveness, visibility, virtual-desktop, modal-dialog, and UIPI guard.
fn preflight_app_window(hwnd_raw: isize, allow_minimized: bool) -> std::result::Result<WindowPreflight, String> {
    hooks::check_desktop_input_guards(Some(hwnd_raw))?;
    let h = HWND(hwnd_raw as *mut _);
    unsafe {
        if !IsWindow(h).as_bool() {
            return Err(format!("Target window (hwnd={}) was closed.", hwnd_raw));
        }
        if IsHungAppWindow(h).as_bool() {
            return Err(format!(
                "Target window {} is not responding (hung).",
                hooks::describe_hwnd(h)
            ));
        }
        let mut cloaked: u32 = 0;
        let _ = DwmGetWindowAttribute(
            h,
            DWMWA_CLOAKED,
            &mut cloaked as *mut u32 as *mut c_void,
            std::mem::size_of::<u32>() as u32,
        );
        if cloaked != 0 {
            if wake::is_on_current_virtual_desktop(hwnd_raw) == Some(false) {
                return Err(format!(
                    "Target window {} is on another Virtual Desktop. Call app_bring_to_current_space first.",
                    hooks::describe_hwnd(h)
                ));
            }
            return Err(format!(
                "Target window {} is hidden/cloaked by the OS or user.",
                hooks::describe_hwnd(h)
            ));
        }
        if !IsWindowVisible(h).as_bool() {
            return Err(format!(
                "Target window {} is hidden (not visible). Call app_focus or check if user hid it.",
                hooks::describe_hwnd(h)
            ));
        }
        if !allow_minimized && IsIconic(h).as_bool() {
            return Err(format!(
                "Target window {} was minimized (hidden to taskbar). Call app_focus or app_screenshot first before interacting.",
                hooks::describe_hwnd(h)
            ));
        }
        // Detect modal dialog blocking the target window (Save As, MessageBox, Confirm, etc.)
        if !IsWindowEnabled(h).as_bool() {
            let popup = GetLastActivePopup(h);
            if !popup.0.is_null()
                && popup != h
                && IsWindowVisible(popup).as_bool()
                && IsWindowEnabled(popup).as_bool()
            {
                return Err(format!(
                    "Target window {} is blocked by modal dialog {} (hwnd={}). Interact with the modal dialog hwnd={} first.",
                    hooks::describe_hwnd(h),
                    hooks::describe_hwnd(popup),
                    popup.0 as isize,
                    popup.0 as isize
                ));
            }
        }
    }
    Ok(WindowPreflight {
        live_rect: get_window_bounds(h),
    })
}

fn cmd_mouse_move(p: &Value) -> std::result::Result<Value, String> {
    let (px, py) = resolve_screen_coord(p)?;
    let dur = get_i64(p, "durationMs", -1) as i32;
    let cw = state::lock_state().collision_watch_enabled;
    let disp = active_display();
    overlay::show_overlay(disp.x, disp.y, disp.width, disp.height, "Moving cursor");
    let collided = input::smooth_move_to(px, py, dur, "Moving cursor", cw)?;
    if collided {
        return Err("Mouse move aborted: user physically moved the mouse (CollisionWatch).".to_string());
    }
    Ok(json!({ "moved": true, "physical": [px, py], "userCollision": false }))
}

fn cmd_click(p: &Value, button: &str, count: u32) -> std::result::Result<Value, String> {
    let (px, py) = resolve_screen_coord(p)?;
    let mods = get_str_array(p, "modifiers");
    let verify_pixels = get_bool(p, "verifyPixels", false);

    if verify_pixels {
        let prev = state::lock_state().screen_frame.clone();
        if let Some(fs) = prev {
            if let Ok(live) = capture_screen_rect_bitblt(px - 4, py - 4, 9, 9) {
                let rel_x = px - fs.origin_x;
                let rel_y = py - fs.origin_y;
                let mad = compare_patch_9x9_at(&fs.image, rel_x, rel_y, &live, 4, 4);
                if mad > 45.0 {
                    return Err(format!(
                        "verifyPixels aborted click: screen pixels at ({},{}) changed significantly (MAD={:.1})",
                        px, py, mad
                    ));
                }
            }
        }
    }

    let cw = state::lock_state().collision_watch_enabled;
    let disp = active_display();
    overlay::show_overlay(disp.x, disp.y, disp.width, disp.height, &format!("{} click", button));
    let _ = input::click_at(px, py, button, count, &mods, cw, None, None)?;
    Ok(json!({ "physical": [px, py], "button": button, "count": count, "userCollision": false }))
}

fn cmd_mouse_btn(p: &Value, down: bool) -> std::result::Result<Value, String> {
    let pt = if p.get("coordinate").is_some() {
        let (x, y) = resolve_screen_coord(p)?;
        (Some(x), Some(y))
    } else {
        (None, None)
    };
    input::mouse_button(pt.0, pt.1, down)?;
    Ok(json!({ "ok": true, "down": down }))
}

fn cmd_drag(p: &Value, app_scoped: bool) -> std::result::Result<Value, String> {
    let (target_hwnd, preflight) = if app_scoped {
        let h = resolve_target_hwnd(p)?;
        let pf = preflight_app_window(h, false)?;
        (Some(h), Some(pf))
    } else {
        (None, None)
    };

    let fs_opt = {
        let st = state::lock_state();
        if let Some(hwnd) = target_hwnd {
            st.app_frame.clone().filter(|f| f.hwnd == hwnd)
        } else {
            st.screen_frame.clone()
        }
    };

    let mut pts = Vec::new();
    let map_pt = |xy: &[f64]| -> std::result::Result<(i32, i32), String> {
        if let (Some(hwnd), Some(pf)) = (target_hwnd, preflight.as_ref()) {
            let (sx, sy, _) = resolve_live_app_coord(hwnd, xy[0], xy[1], pf.live_rect)?;
            Ok((sx, sy))
        } else if let Some(fs) = fs_opt.as_ref() {
            Ok(state::EngineState::frame_to_physical(xy[0], xy[1], fs))
        } else {
            Ok((xy[0].round() as i32, xy[1].round() as i32))
        }
    };

    if let Some(path_arr) = p.get("path").and_then(|v| v.as_array()) {
        for item in path_arr {
            if let Some(pair) = item.as_array() {
                if pair.len() == 2 {
                    if let (Some(x), Some(y)) = (pair[0].as_f64(), pair[1].as_f64()) {
                        if x.is_finite() && y.is_finite() {
                            pts.push(map_pt(&[x, y])?);
                        }
                    }
                }
            }
        }
    } else {
        let (sx, sy) = parse_coord_pair(p, "start_coordinate")?;
        let (ex, ey) = if p.get("coordinate").is_some() {
            parse_coord_pair(p, "coordinate")?
        } else {
            parse_coord_pair(p, "to_coordinate")?
        };
        pts.push(map_pt(&[sx, sy])?);
        pts.push(map_pt(&[ex, ey])?);
    }

    if pts.len() < 2 {
        return Err("drag requires at least 2 valid coordinate points".to_string());
    }

    if let Some(hwnd) = target_hwnd {
        input::focus_hwnd_foreground(hwnd, false)?;
        input::wait_for_window_under_point(hwnd, pts[0].0, pts[0].1, 220)?;
    }

    let cw = state::lock_state().collision_watch_enabled;
    let dur = get_i64(p, "durationMs", 280) as i32;
    input::drag_path(&pts, dur, target_hwnd, cw)?;
    let resp = json!({ "ok": true, "points": pts.len() });
    if let Some(hwnd) = target_hwnd {
        return attach_include(hwnd, p, resp);
    }
    Ok(resp)
}

fn cmd_scroll(p: &Value) -> std::result::Result<Value, String> {
    let dir = get_str(p, "direction", "down");
    let amount = get_i64(p, "amount", 3) as i32;
    let pt = if p.get("coordinate").is_some() {
        let (x, y) = resolve_screen_coord(p)?;
        (Some(x), Some(y))
    } else {
        (None, None)
    };
    let cw = state::lock_state().collision_watch_enabled;
    input::scroll_at(pt.0, pt.1, dir, amount, None, cw)?;
    Ok(json!({ "ok": true, "direction": dir, "amount": amount }))
}

/// Exact Claude Smart Early-Exit Wait (64x40 luma polling + cursor rect mask + early settle exit)
fn cmd_wait(p: &Value) -> std::result::Result<Value, String> {
    let seconds = get_f64(p, "duration", 1.0);
    let asked_ms = (seconds * 1000.0).round().clamp(0.0, 30000.0) as u64;
    let smart = get_bool(p, "smart", asked_ms >= 800);
    let start = Instant::now();

    if !smart || asked_ms < 800 {
        while start.elapsed().as_millis() < asked_ms as u128 {
            hooks::check_stop()?;
            let rem = asked_ms.saturating_sub(start.elapsed().as_millis() as u64);
            std::thread::sleep(Duration::from_millis(rem.min(50)));
        }
        return Ok(json!({ "waitedMs": start.elapsed().as_millis() as u64, "askedMs": asked_ms, "earlyExit": false }));
    }

    let disp = active_display();
    let baseline = capture_screen_rect_bitblt(disp.x, disp.y, disp.width, disp.height)
        .map(|img| downsample_luma_64x40(&img))
        .unwrap_or_default();
    if baseline.is_empty() {
        while start.elapsed().as_millis() < asked_ms as u128 {
            hooks::check_stop()?;
            let rem = asked_ms.saturating_sub(start.elapsed().as_millis() as u64);
            std::thread::sleep(Duration::from_millis(rem.min(50)));
        }
        return Ok(json!({ "waitedMs": start.elapsed().as_millis() as u64, "askedMs": asked_ms, "earlyExit": false }));
    }
    let interval_ms = (asked_ms / 10).clamp(300, 2000);
    let needed_stable = if asked_ms >= 5000 { 3 } else { 2 };
    let mut stable_count = 0u32;
    let mut prev_sample: Option<Vec<u8>> = None;

    let cursor_mask = || -> HashSet<usize> {
        let (cx, cy) = input::get_cursor_pos();
        let lx = cx - disp.x;
        let ly = cy - disp.y;
        let x0 = (((lx - 4) as f64 / disp.width.max(1) as f64) * 64.0).floor().clamp(0.0, 63.0) as usize;
        let x1 = (((lx + 18) as f64 / disp.width.max(1) as f64) * 64.0).floor().clamp(0.0, 63.0) as usize;
        let y0 = (((ly - 4) as f64 / disp.height.max(1) as f64) * 40.0).floor().clamp(0.0, 39.0) as usize;
        let y1 = (((ly + 26) as f64 / disp.height.max(1) as f64) * 40.0).floor().clamp(0.0, 39.0) as usize;
        let mut set = HashSet::new();
        for yy in y0..=y1 {
            for xx in x0..=x1 {
                set.insert(yy * 64 + xx);
            }
        }
        set
    };

    while (start.elapsed().as_millis() as u64) < asked_ms {
        let next_at = asked_ms.min(start.elapsed().as_millis() as u64 + interval_ms);
        while (start.elapsed().as_millis() as u64) < next_at {
            hooks::check_stop()?;
            let rem = next_at.saturating_sub(start.elapsed().as_millis() as u64);
            std::thread::sleep(Duration::from_millis(rem.min(50)));
        }
        if (start.elapsed().as_millis() as u64) >= asked_ms {
            break;
        }
        if let Ok(img) = capture_screen_rect_bitblt(disp.x, disp.y, disp.width, disp.height) {
            let sample = downsample_luma_64x40(&img);
            let mask = cursor_mask();
            if let Some(prev) = prev_sample.as_ref() {
                if compute_luma_diff_ratio(prev, &sample, &mask) <= 0.0008 {
                    stable_count += 1;
                } else {
                    stable_count = 1;
                }
            } else {
                stable_count = 1;
            }
            if stable_count >= needed_stable && compute_luma_diff_ratio(&baseline, &sample, &mask) >= 0.015 {
                return Ok(json!({
                    "waitedMs": start.elapsed().as_millis() as u64,
                    "askedMs": asked_ms,
                    "earlyExit": true,
                    "reason": "screen_settled"
                }));
            }
            prev_sample = Some(sample);
        }
    }

    Ok(json!({
        "waitedMs": start.elapsed().as_millis() as u64,
        "askedMs": asked_ms,
        "earlyExit": false
    }))
}

// ----------------- App-Scoped Commands -----------------

fn cmd_app_screenshot(p: &Value) -> std::result::Result<Value, String> {
    let hwnd = resolve_target_hwnd(p)?;
    let include = get_str(p, "include", "both").to_lowercase();
    let fw = msg::detect_framework(hwnd);

    // Wake occluded Chromium/Electron windows via hidden `TaskListThumbnailWnd`
    if fw == "chromium" || fw == "webview2" {
        wake::ensure_chromium_occlusion_wake();
    }

    // Silent cloak-restore if minimized (zero flash, zero focus steal!)
    let was_minimized = wake::silent_restore_minimized_behind_fg(hwnd);
    if was_minimized {
        state::lock_state().cloaked_restored_hwnds.insert(hwnd, true);
    }

    {
        let mut st = state::lock_state();
        st.active_app_hwnd = hwnd;
    }

    let max_w = get_i64(p, "maxWidth", 0).max(0) as u32;
    let max_h = get_i64(p, "maxHeight", 0).max(0) as u32;

    // Zero-image token-saving mode (`include: "tree"`)
    if include == "tree" {
        let bounds = get_window_bounds(HWND(hwnd as *mut _));
        let bw_phys = (bounds.right - bounds.left).max(1) as u32;
        let bh_phys = (bounds.bottom - bounds.top).max(1) as u32;
        let (frame_w, frame_h) = compute_token_budget_dims(bw_phys, bh_phys, max_w, max_h);
        let dummy_fs = state::FrameState {
            image: Arc::new(state::RawImage { width: 1, height: 1, rgb: vec![0, 0, 0] }),
            origin_x: bounds.left,
            origin_y: bounds.top,
            physical_width: bw_phys as i32,
            physical_height: bh_phys as i32,
            frame_width: frame_w as i32,
            frame_height: frame_h as i32,
            image_width: frame_w as i32,
            image_height: frame_h as i32,
            scale_x: bw_phys as f64 / frame_w as f64,
            scale_y: bh_phys as f64 / frame_h as f64,
            hwnd,
        };
        let elements = uia::walk_window_tree(hwnd, Some(&dummy_fs), 120).unwrap_or_default();
        {
            let mut st = state::lock_state();
            if st.app_batch_frame_locked && st.app_frame.as_ref().map(|f| f.hwnd == hwnd).unwrap_or(false) {
                st.pending_app_frame = Some(dummy_fs);
            } else {
                st.app_frame = Some(dummy_fs);
            }
            st.cached_elements = elements.clone();
            st.cached_elements_hwnd = hwnd;
            st.cached_elements_at = Some(Instant::now());
        }
        return Ok(json!({
            "hwnd": hwnd,
            "include": "tree",
            "framework": fw,
            "wasMinimized": was_minimized,
            "frameWidth": frame_w,
            "frameHeight": frame_h,
            "elementCount": elements.len(),
            "elements": elements
        }));
    }

    let mut scale = get_f64(p, "scale", 1.0);
    if !(0.1..=1.0).contains(&scale) {
        scale = 1.0;
    }
    let format = get_str(p, "format", "jpeg");
    let quality = get_i64(p, "quality", 75).clamp(10, 100) as u8;

    let (full_img, rect, backend, popups) = capture::capture_window(hwnd)?;
    let (frame_w, frame_h) = compute_token_budget_dims(full_img.width, full_img.height, max_w, max_h);
    let out_w = if scale < 1.0 {
        ((frame_w as f64 * scale).round() as u32).max(1)
    } else {
        frame_w
    };
    let out_h = if scale < 1.0 {
        ((frame_h as f64 * scale).round() as u32).max(1)
    } else {
        frame_h
    };
    let phys_w = full_img.width as i32;
    let phys_h = full_img.height as i32;
    let scale_x = full_img.width as f64 / frame_w as f64;
    let scale_y = full_img.height as f64 / frame_h as f64;

    let resized = resize_rgb_simd(&full_img, out_w, out_h)?;
    let (bytes, mime) = encode_image(&resized, format, quality)?;
    let b64 = B64.encode(&bytes);

    let app_fs = state::FrameState {
        image: Arc::new(full_img),
        origin_x: rect.left,
        origin_y: rect.top,
        physical_width: phys_w,
        physical_height: phys_h,
        frame_width: frame_w as i32,
        frame_height: frame_h as i32,
        image_width: resized.width as i32,
        image_height: resized.height as i32,
        scale_x,
        scale_y,
        hwnd,
    };

    let elements = if include == "both" {
        let els = uia::walk_window_tree(hwnd, Some(&app_fs), 120).unwrap_or_default();
        let mut st = state::lock_state();
        if st.app_batch_frame_locked && st.app_frame.as_ref().map(|f| f.hwnd == hwnd).unwrap_or(false) {
            st.pending_app_frame = Some(app_fs);
        } else {
            st.app_frame = Some(app_fs);
        }
        st.cached_elements = els.clone();
        st.cached_elements_hwnd = hwnd;
        st.cached_elements_at = Some(Instant::now());
        Some(els)
    } else {
        let mut st = state::lock_state();
        if st.app_batch_frame_locked && st.app_frame.as_ref().map(|f| f.hwnd == hwnd).unwrap_or(false) {
            st.pending_app_frame = Some(app_fs);
        } else {
            st.app_frame = Some(app_fs);
        }
        None
    };

    let mut resp = json!({
        "hwnd": hwnd,
        "imageBase64": b64,
        "mimeType": mime,
        "captureBackend": backend,
        "popupsComposited": popups,
        "framework": fw,
        "wasMinimized": was_minimized,
        "imageWidth": resized.width,
        "imageHeight": resized.height,
        "frameWidth": frame_w,
        "frameHeight": frame_h,
        "scale": scale,
        "originX": rect.left,
        "originY": rect.top,
        "scaleX": scale_x,
        "scaleY": scale_y
    });
    if let Some(els) = elements {
        resp["elementCount"] = json!(els.len());
        resp["elements"] = json!(els);
    }
    Ok(resp)
}

fn ensure_cached_elements(hwnd: isize, force_refresh: bool) -> std::result::Result<Vec<state::CachedUiElement>, String> {
    if !force_refresh {
        let st = state::lock_state();
        if st.cached_elements_hwnd == hwnd && !st.cached_elements.is_empty() {
            if let Some(at) = st.cached_elements_at {
                if at.elapsed() < Duration::from_secs(10) {
                    return Ok(st.cached_elements.clone());
                }
            }
        }
    }
    let fs = state::lock_state().app_frame.clone();
    let els = uia::walk_window_tree(hwnd, fs.as_ref().filter(|f| f.hwnd == hwnd), 200)?;
    let mut st = state::lock_state();
    st.cached_elements = els.clone();
    st.cached_elements_hwnd = hwnd;
    st.cached_elements_at = Some(Instant::now());
    Ok(els)
}

fn find_cached_element(p: &Value, hwnd: isize) -> std::result::Result<Option<state::CachedUiElement>, String> {
    let els = ensure_cached_elements(hwnd, false)?;
    if let Some(idx) = get_opt_u64(p, "element_index") {
        return Ok(els.into_iter().find(|e| e.element_index == idx as usize));
    }
    if let Some(name) = p.get("element_name").and_then(|v| v.as_str()) {
        let q = name.trim().to_lowercase();
        if !q.is_empty() {
            if let Some(exact) = els.iter().find(|e| e.name.to_lowercase() == q) {
                return Ok(Some(exact.clone()));
            }
            if let Some(sub) = els.iter().find(|e| e.name.to_lowercase().contains(&q)) {
                return Ok(Some(sub.clone()));
            }
        }
    }
    Ok(None)
}

/// Compute live geometry delta between cached `app_frame` and current `live_rect`.
/// Rejects if the window was resized by > 16px since screenshot; auto-compensates pure translation!
fn live_window_shift(hwnd: isize, live_rect: RECT) -> std::result::Result<(Option<state::FrameState>, (i32, i32)), String> {
    let fs = state::lock_state().app_frame.clone().filter(|f| f.hwnd == hwnd);
    if let Some(f) = fs {
        let live_w = (live_rect.right - live_rect.left).max(1);
        let live_h = (live_rect.bottom - live_rect.top).max(1);
        if (live_w - f.physical_width).abs() > 16 || (live_h - f.physical_height).abs() > 16 {
            return Err(format!(
                "Target window {} was resized (from {}x{} to {}x{}) since last app_screenshot. Take a fresh app_screenshot before clicking/typing.",
                hooks::describe_hwnd(HWND(hwnd as *mut _)),
                f.physical_width,
                f.physical_height,
                live_w,
                live_h
            ));
        }
        let dx = live_rect.left - f.origin_x;
        let dy = live_rect.top - f.origin_y;
        return Ok((Some(f), (dx, dy)));
    }
    Ok((None, (0, 0)))
}

fn resolve_live_app_coord(
    hwnd: isize,
    cx: f64,
    cy: f64,
    live_rect: RECT,
) -> std::result::Result<(i32, i32, (i32, i32)), String> {
    let (fs_opt, (dx, dy)) = live_window_shift(hwnd, live_rect)?;
    let (sx, sy) = if let Some(f) = fs_opt {
        let (bx, by) = state::EngineState::frame_to_physical(cx, cy, &f);
        (bx + dx, by + dy)
    } else {
        (live_rect.left + cx.round() as i32, live_rect.top + cy.round() as i32)
    };
    if sx < live_rect.left - 8
        || sx > live_rect.right + 8
        || sy < live_rect.top - 8
        || sy > live_rect.bottom + 8
    {
        return Err(format!(
            "Target coordinate ({}, {}) maps outside live window bounds [{},{}..{},{}]. Take a fresh app_screenshot.",
            sx, sy, live_rect.left, live_rect.top, live_rect.right, live_rect.bottom
        ));
    }
    Ok((sx, sy, (dx, dy)))
}

fn resolve_live_element_center(
    hwnd: isize,
    el: &state::CachedUiElement,
    live_rect: RECT,
) -> std::result::Result<(i32, i32, (i32, i32)), String> {
    let (_, (dx, dy)) = live_window_shift(hwnd, live_rect)?;
    let sx = (el.screen_rect[0] + el.screen_rect[2]) / 2 + dx;
    let sy = (el.screen_rect[1] + el.screen_rect[3]) / 2 + dy;
    Ok((sx, sy, (dx, dy)))
}

fn cmd_app_ax_find(p: &Value) -> std::result::Result<Value, String> {
    let hwnd = resolve_target_hwnd(p)?;
    let refresh = get_bool(p, "refresh", false);
    let query = get_str_nonempty(p, "query", "title_contains", "").trim().to_lowercase();
    let role_filter = get_str(p, "role", "").trim().to_lowercase();
    let max_results = get_i64(p, "maxResults", 40).clamp(1, 300) as usize;
    let interactive_only = get_bool(p, "interactiveOnly", false);

    let all = ensure_cached_elements(hwnd, refresh)?;
    let filtered: Vec<Value> = all
        .into_iter()
        .filter(|e| {
            if interactive_only && !e.focusable && e.patterns.is_empty() {
                return false;
            }
            if !role_filter.is_empty() && !e.role.to_lowercase().contains(&role_filter) {
                return false;
            }
            if !query.is_empty() {
                let hay = format!("{} {} {}", e.name, e.automation_id, e.value).to_lowercase();
                if !hay.contains(&query) {
                    return false;
                }
            }
            true
        })
        .take(max_results)
        .map(|e| {
            json!({
                "element_index": e.element_index,
                "role": e.role,
                "name": e.name,
                "automationId": e.automation_id,
                "value": e.value,
                "enabled": e.enabled,
                "focused": e.focused,
                "box": e.box_frame,
                "patterns": e.patterns
            })
        })
        .collect();

    Ok(json!({
        "hwnd": hwnd,
        "count": filtered.len(),
        "elements": filtered
    }))
}

fn cmd_app_read_element(p: &Value) -> std::result::Result<Value, String> {
    let hwnd = resolve_target_hwnd(p)?;
    let max_chars = get_i64(p, "maxChars", 4000).max(100) as usize;
    let el = find_cached_element(p, hwnd)?
        .ok_or("Element not found (pass valid element_index or element_name)")?;
    uia::read_element_details(&el, max_chars)
}

fn cmd_app_focus(p: &Value) -> std::result::Result<Value, String> {
    let hwnd = resolve_target_hwnd(p)?;
    let has_el = p.get("element_index").is_some() || p.get("element_name").is_some();
    let bring_to_front = get_bool(p, "bringToFront", !has_el);

    if has_el {
        let el = find_cached_element(p, hwnd)?
            .ok_or("Target element not found for app_focus (pass valid element_index or element_name)")?;
        let tripwire = msg::FocusTripwire::arm(hwnd);
        let res = uia::rung1_focus_element(&el)?;
        if !bring_to_front {
            let _ = tripwire.verify_and_rollback();
        }
        state::lock_state().active_app_hwnd = hwnd;
        return attach_include(hwnd, p, res);
    }

    if bring_to_front {
        input::focus_hwnd_foreground(hwnd, true)?;
    }
    state::lock_state().active_app_hwnd = hwnd;
    attach_include(hwnd, p, json!({ "hwnd": hwnd, "focused": true, "bringToFront": bring_to_front }))
}

fn cmd_app_click(p: &Value) -> std::result::Result<Value, String> {
    let hwnd = resolve_target_hwnd(p)?;
    let pf = preflight_app_window(hwnd, false)?;
    let button = get_str(p, "button", "left");
    let count = get_i64(p, "count", 1).clamp(1, 3) as u32;
    let background = get_bool(p, "background", true);
    let fw = msg::detect_framework(hwnd);

    let cached_el = find_cached_element(p, hwnd)?;

    // Rung 1: Native COM CUIAutomation8 patterns (position-independent, works even when moved/covered!)
    if background && count == 1 {
        if let Some(ref el) = cached_el {
            let skip = state::lock_state().should_skip_rung1(hwnd, "click");
            if !skip {
                let tripwire = msg::FocusTripwire::arm(hwnd);
                match uia::rung1_click_element(el, button) {
                    Ok(mut r) => {
                        state::lock_state().record_rung1_success(hwnd, "click");
                        let (fs, zr) = tripwire.verify_and_rollback();
                        r["focusRollback"] = json!(fs);
                        r["zRollback"] = json!(zr);
                        return attach_include(hwnd, p, r);
                    }
                    Err(_) => {
                        state::lock_state().record_rung1_failure(hwnd, "click");
                    }
                }
            }
        }
    }

    // Resolve LIVE screen coordinate (auto-compensates window movement, rejects resize!)
    let (sx, sy, (dx, dy)) = if let Some(ref el) = cached_el {
        resolve_live_element_center(hwnd, el, pf.live_rect)?
    } else if p.get("coordinate").is_some() {
        let (cx, cy) = parse_coord_pair(p, "coordinate")?;
        resolve_live_app_coord(hwnd, cx, cy, pf.live_rect)?
    } else {
        return Err("app_click requires element_index, element_name, or coordinate".to_string());
    };

    // Rung 2: Quiet Win32 BM_CLICK / PostMessage with live-shifted client coord + focus/Z-order tripwire
    if background {
        let mut r = msg::rung2_click(hwnd, sx, sy, button, count)?;
        r["framework"] = json!(fw);
        if dx != 0 || dy != 0 {
            r["windowMovedCompensated"] = json!([dx, dy]);
        }
        if matches!(fw, "chromium" | "webview2" | "winui") {
            r["backgroundHint"] = json!("Rung 2 PostMessage sent to Chromium/WinUI window without UIA pattern confirmation; if UI did not react, retry with element_index or background: false.");
        }
        return attach_include(hwnd, p, r);
    }

    // Rung 3: Foreground SendInput with verified focus + cuWaitForWindowUnderCursor + atomic cuPressAt!
    input::focus_hwnd_foreground(hwnd, false)?;
    input::wait_for_window_under_point(hwnd, sx, sy, 220)?;
    let cw = state::lock_state().collision_watch_enabled;
    let disp = active_display();
    overlay::show_overlay(disp.x, disp.y, disp.width, disp.height, &format!("{} click", button));
    let _ = input::click_at(sx, sy, button, count, &[], cw, Some(hwnd), Some(pf.live_rect))?;
    let mut out = json!({
        "method": "foreground:SendInput",
        "physical": [sx, sy],
        "userCollision": false
    });
    if dx != 0 || dy != 0 {
        out["windowMovedCompensated"] = json!([dx, dy]);
    }
    attach_include(hwnd, p, out)
}

fn cmd_app_type(p: &Value) -> std::result::Result<Value, String> {
    let hwnd = resolve_target_hwnd(p)?;
    let pf = preflight_app_window(hwnd, false)?;
    let text = get_str(p, "text", "");
    let replace = get_bool(p, "replace", false);
    let background = get_bool(p, "background", true);
    let target_mode = get_str(p, "target", "auto");
    let fw = msg::detect_framework(hwnd);

    let explicit_coord = if p.get("coordinate").is_some() {
        let (cx, cy) = parse_coord_pair(p, "coordinate")?;
        let (sx, sy, shift) = resolve_live_app_coord(hwnd, cx, cy, pf.live_rect)?;
        Some((sx, sy, shift))
    } else {
        None
    };

    let mut cached_el = find_cached_element(p, hwnd)?;
    if cached_el.is_none() && explicit_coord.is_none() && target_mode != "focused" {
        let els = ensure_cached_elements(hwnd, false).unwrap_or_default();
        cached_el = els
            .into_iter()
            .find(|e| (e.role == "Edit" || e.role == "Document") && e.enabled);
    }

    // Rung 1: Native COM UIA ValuePattern / RangeValuePattern
    if background {
        if let Some(ref el) = cached_el {
            let skip = state::lock_state().should_skip_rung1(hwnd, "type");
            if !skip {
                let tripwire = msg::FocusTripwire::arm(hwnd);
                match uia::rung1_set_value(el, text, replace) {
                    Ok(mut r) => {
                        state::lock_state().record_rung1_success(hwnd, "type");
                        let (fs, zr) = tripwire.verify_and_rollback();
                        r["typed"] = json!(text.chars().count());
                        r["focusRollback"] = json!(fs);
                        r["zRollback"] = json!(zr);
                        return attach_include(hwnd, p, r);
                    }
                    Err(_) => {
                        state::lock_state().record_rung1_failure(hwnd, "type");
                    }
                }
            }
        }

        // Rung 2: EM_SETSEL+EM_REPLACESEL or 512-char chunked UTF-16 WM_CHAR (with live shifted coords!)
        let pt = if let Some((sx, sy, _)) = explicit_coord {
            Some((sx, sy))
        } else if let Some(ref el) = cached_el {
            resolve_live_element_center(hwnd, el, pf.live_rect).ok().map(|(x, y, _)| (x, y))
        } else {
            None
        };
        let mut r = msg::rung2_type(hwnd, pt.map(|q| q.0), pt.map(|q| q.1), text, replace, target_mode == "focused")?;
        r["framework"] = json!(fw);
        if matches!(fw, "chromium" | "webview2" | "winui") {
            r["backgroundHint"] = json!("Rung 2 WM_CHAR sent to Chromium/WinUI window; if text did not appear, retry with background: false.");
        }
        return attach_include(hwnd, p, r);
    }

    // Rung 3: Foreground SendInput with verified focus, atomic click guard, and mid-typing foreground guard!
    input::focus_hwnd_foreground(hwnd, false)?;
    let click_target = if let Some((sx, sy, _)) = explicit_coord {
        Some((sx, sy))
    } else if let Some(ref el) = cached_el {
        let (sx, sy, _) = resolve_live_element_center(hwnd, el, pf.live_rect)?;
        Some((sx, sy))
    } else {
        None
    };
    if let Some((sx, sy)) = click_target {
        input::wait_for_window_under_point(hwnd, sx, sy, 220)?;
        let cw = state::lock_state().collision_watch_enabled;
        let _ = input::click_at(sx, sy, "left", 1, &[], cw, Some(hwnd), Some(pf.live_rect))?;
        std::thread::sleep(Duration::from_millis(30));
    }
    if replace {
        input::send_key_combo("ctrl+a", 1, Some(hwnd))?;
        if text.is_empty() {
            input::send_key_combo("Backspace", 1, Some(hwnd))?;
        }
    }
    let n = input::type_unicode_text(text, 0, Some(hwnd))?;
    attach_include(hwnd, p, json!({ "method": "foreground:SendInput", "typed": n }))
}

fn cmd_app_key(p: &Value) -> std::result::Result<Value, String> {
    let hwnd = resolve_target_hwnd(p)?;
    let pf = preflight_app_window(hwnd, false)?;
    let combo = get_str_nonempty(p, "text", "combo", "");
    if combo.is_empty() {
        return Err("text/combo is required".to_string());
    }
    let repeat = get_i64(p, "repeat", 1).clamp(1, 50) as u32;
    let background = get_bool(p, "background", true);

    // Optional element/coordinate targeting for app_batch target inheritance
    if p.get("element_index").is_some() || p.get("element_name").is_some() {
        if let Ok(Some(el)) = find_cached_element(p, hwnd) {
            if background {
                let _ = uia::rung1_focus_element(&el);
            } else {
                let (cx, cy, _) = resolve_live_element_center(hwnd, &el, pf.live_rect)?;
                input::focus_hwnd_foreground(hwnd, false)?;
                input::wait_for_window_under_point(hwnd, cx, cy, 220)?;
                let cw = state::lock_state().collision_watch_enabled;
                let _ = input::click_at(cx, cy, "left", 1, &[], cw, Some(hwnd), Some(pf.live_rect))?;
            }
        }
    } else if !background && p.get("coordinate").is_some() {
        let (cx, cy) = parse_coord_pair(p, "coordinate")?;
        let (sx, sy, _) = resolve_live_app_coord(hwnd, cx, cy, pf.live_rect)?;
        input::focus_hwnd_foreground(hwnd, false)?;
        input::wait_for_window_under_point(hwnd, sx, sy, 220)?;
        let cw = state::lock_state().collision_watch_enabled;
        let _ = input::click_at(sx, sy, "left", 1, &[], cw, Some(hwnd), Some(pf.live_rect))?;
    }

    // Rung 2: Quiet WM_KEYDOWN/WM_KEYUP for single non-modifier keys
    if background && !combo.contains('+') {
        if let Some((vk, 0)) = input::resolve_vk(combo) {
            let r = msg::rung2_key(hwnd, vk, repeat)?;
            return attach_include(hwnd, p, r);
        }
    }

    // Rung 3: Foreground SendInput with verified focus + typing-pause guard
    input::focus_hwnd_foreground(hwnd, false)?;
    input::send_key_combo(combo, repeat, Some(hwnd))?;
    attach_include(hwnd, p, json!({ "method": "foreground:SendInput", "pressed": combo, "repeat": repeat }))
}

fn cmd_app_scroll(p: &Value) -> std::result::Result<Value, String> {
    let hwnd = resolve_target_hwnd(p)?;
    let pf = preflight_app_window(hwnd, false)?;
    let dir = get_str(p, "direction", "down");
    let amount = get_i64(p, "amount", 3) as i32;
    let background = get_bool(p, "background", true);

    let matched_el = if p.get("element_index").is_some() || p.get("element_name").is_some() {
        find_cached_element(p, hwnd).ok().flatten()
    } else {
        None
    };

    // Rung 1: Native COM UIA ScrollPattern when targeting a specific element
    if background {
        if let Some(ref el) = matched_el {
            if let Ok(r) = uia::rung1_scroll(el, dir, amount) {
                return attach_include(hwnd, p, r);
            }
        }
    }

    let (sx, sy) = if p.get("coordinate").is_some() {
        let (cx, cy) = parse_coord_pair(p, "coordinate")?;
        let (x, y, _) = resolve_live_app_coord(hwnd, cx, cy, pf.live_rect)?;
        (x, y)
    } else if let Some(ref el) = matched_el {
        let (x, y, _) = resolve_live_element_center(hwnd, el, pf.live_rect)?;
        (x, y)
    } else {
        ((pf.live_rect.left + pf.live_rect.right) / 2, (pf.live_rect.top + pf.live_rect.bottom) / 2)
    };

    if background {
        let mut r = msg::rung2_scroll(hwnd, sx, sy, dir, amount)?;
        r["scrolled"] = json!(true);
        r["background"] = json!(true);
        return attach_include(hwnd, p, r);
    }

    input::focus_hwnd_foreground(hwnd, false)?;
    input::wait_for_window_under_point(hwnd, sx, sy, 220)?;
    let cw = state::lock_state().collision_watch_enabled;
    input::scroll_at(Some(sx), Some(sy), dir, amount, Some(hwnd), cw)?;
    attach_include(hwnd, p, json!({ "method": "foreground:SendInput", "scrolled": true, "background": false, "direction": dir, "amount": amount }))
}

fn cmd_app_release(p: &Value) -> std::result::Result<Value, String> {
    let req_hwnd = get_i64(p, "hwnd", 0) as isize;
    let reminimize = get_bool(p, "reminimize", true);
    let mut released_hwnd = req_hwnd;
    let mut was_reminimized = false;

    {
        let mut st = state::lock_state();
        st.prune_stale_windows();
        if released_hwnd == 0 {
            released_hwnd = st.active_app_hwnd;
        }
        if st.active_app_hwnd == released_hwnd {
            st.active_app_hwnd = 0;
        }
        if st.cached_elements_hwnd == released_hwnd {
            st.cached_elements.clear();
            st.cached_elements_hwnd = 0;
        }
        if st.cloaked_restored_hwnds.remove(&released_hwnd).is_some() && reminimize {
            was_reminimized = true;
        }
    }

    if was_reminimized && released_hwnd != 0 && unsafe { IsWindow(HWND(released_hwnd as *mut _)).as_bool() } {
        wake::reminimize_window(released_hwnd);
    }
    overlay::hide_overlay();
    Ok(json!({ "released": true, "hwnd": released_hwnd, "reminimized": was_reminimized }))
}

fn attach_include(hwnd: isize, p: &Value, mut res: Value) -> std::result::Result<Value, String> {
    if let Some(inc) = p.get("include").and_then(|v| v.as_str()) {
        if inc == "tree" || inc == "image" || inc == "both" {
            std::thread::sleep(Duration::from_millis(60));
            let mut snap_params = json!({ "hwnd": hwnd, "include": inc });
            for k in ["scale", "format", "quality", "maxWidth", "maxHeight"] {
                if let Some(v) = p.get(k) {
                    snap_params[k] = v.clone();
                }
            }
            if let Ok(snap) = cmd_app_screenshot(&snap_params) {
                if let Some(obj) = res.as_object_mut() {
                    if let Some(so) = snap.as_object() {
                        for (k, v) in so {
                            obj.entry(k.clone()).or_insert_with(|| v.clone());
                        }
                    }
                }
            }
        }
    }
    Ok(res)
}
