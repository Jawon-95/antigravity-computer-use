// Dedicated OS Message-Pump Thread + Low-Level Hooks + Session / UIPI / Hotkey / Save-Dialog Guards
// Exact Claude `hooks.rs` (`0x580910`) & `guards.rs` Windows API parity:
// - SetWindowsHookExW(WH_KEYBOARD_LL) + LLKHF_INJECTED physical-vs-injected distinction + instant Esc abort
// - SetWindowsHookExW(WH_MOUSE_LL) + LLMHF_INJECTED physical mouse takeover detection
// - SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_OBJECT_FOCUS)
// - WTSRegisterSessionNotification + OpenInputDesktop lock-screen/UAC detection
// - OpenProcessToken + GetTokenInformation(TokenIntegrityLevel) UIPI elevation detection
// - RegisterHotKey / UnregisterHotKey global hotkey conflict probe (`cuGlobalHotkeyTaken`)
// - Win32 `#32770` Save dialog sensitive-path probe (`cuWin32FileDialogs`)

use serde::Serialize;
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicIsize, AtomicU32, AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{BOOL, CloseHandle, HANDLE, HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::Security::{
    GetSidSubAuthority, GetSidSubAuthorityCount, GetTokenInformation, TokenIntegrityLevel,
    TOKEN_MANDATORY_LABEL, TOKEN_QUERY,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::RemoteDesktop::{
    WTSRegisterSessionNotification, WTSUnRegisterSessionNotification, NOTIFY_FOR_THIS_SESSION,
};
use windows::Win32::System::StationsAndDesktops::{
    CloseDesktop, OpenInputDesktop, DESKTOP_ACCESS_FLAGS,
};
use windows::Win32::System::Threading::{
    OpenProcess, OpenProcessToken, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
    PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
use windows::Win32::UI::Input::KeyboardAndMouse::{RegisterHotKey, UnregisterHotKey, HOT_KEY_MODIFIERS};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW,
    EnumChildWindows, EnumWindows, GetAncestor, GetClassNameW, GetForegroundWindow, GetMessageW,
    GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible, PostMessageW, PostThreadMessageW,
    RegisterClassExW, SetWindowsHookExW, TranslateMessage, UnhookWindowsHookEx, WindowFromPoint,
    EVENT_SYSTEM_FOREGROUND, GA_ROOT, HHOOK, KBDLLHOOKSTRUCT, MSG, MSLLHOOKSTRUCT, WH_KEYBOARD_LL,
    WH_MOUSE_LL, WINEVENT_OUTOFCONTEXT, WINEVENT_SKIPOWNPROCESS, WM_APP, WM_KEYDOWN, WM_QUIT,
    WM_SYSKEYDOWN, WNDCLASSEXW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_POPUP,
};
use windows::Win32::Foundation::POINT;

const LLKHF_INJECTED: u32 = 0x10;
const LLMHF_INJECTED: u32 = 0x01;
const LLMHF_LOWER_IL_INJECTED: u32 = 0x02;
const WM_MOUSEMOVE: u32 = 0x0200;
const VK_ESCAPE: u32 = 0x1B;
const WM_WTSSESSION_CHANGE: u32 = 0x02B1;
const WTS_SESSION_LOCK: usize = 0x7;
const WTS_SESSION_UNLOCK: usize = 0x8;
const SECURITY_MANDATORY_HIGH_RID: u32 = 0x3000;
const WM_APP_ENSURE_WAKE: u32 = WM_APP + 1;
const WM_APP_RELEASE_WAKE: u32 = WM_APP + 2;

static STARTED: AtomicBool = AtomicBool::new(false);
static HOOK_THREAD_ID: AtomicU32 = AtomicU32::new(0);
static MSG_HWND: AtomicIsize = AtomicIsize::new(0);
static WAKE_HWND: AtomicIsize = AtomicIsize::new(0);
static WAKE_REGISTERED: AtomicBool = AtomicBool::new(false);
static AUTOMATION_ACTIVE: AtomicU32 = AtomicU32::new(0);
static EMERGENCY_STOPPED: AtomicBool = AtomicBool::new(false);
static SESSION_LOCKED: AtomicBool = AtomicBool::new(false);
static LAST_PHYSICAL_KEY_MS: AtomicU64 = AtomicU64::new(0);
static LAST_PHYSICAL_MOUSE_MS: AtomicU64 = AtomicU64::new(0);
static PHYS_MOUSE_ANCHOR_X: AtomicI32 = AtomicI32::new(i32::MIN);
static PHYS_MOUSE_ANCHOR_Y: AtomicI32 = AtomicI32::new(i32::MIN);
static LAST_PHYS_ANCHOR_MS: AtomicU64 = AtomicU64::new(0);
static LAST_FG_CHANGE_HWND: AtomicIsize = AtomicIsize::new(0);
static LAST_FG_CHANGE_MS: AtomicU64 = AtomicU64::new(0);

pub struct AutomationGuard;

impl Drop for AutomationGuard {
    fn drop(&mut self) {
        let prev = AUTOMATION_ACTIVE.fetch_sub(1, Ordering::AcqRel);
        if prev == 0 {
            AUTOMATION_ACTIVE.store(0, Ordering::Release);
        }
    }
}

pub fn begin_automation() -> AutomationGuard {
    AUTOMATION_ACTIVE.fetch_add(1, Ordering::AcqRel);
    AutomationGuard
}

pub fn is_automation_active() -> bool {
    AUTOMATION_ACTIVE.load(Ordering::Acquire) > 0
}

pub fn last_physical_mouse_ts() -> u64 {
    LAST_PHYSICAL_MOUSE_MS.load(Ordering::Acquire)
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

unsafe extern "system" fn kb_hook_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 && lparam.0 != 0 {
        let info = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
        let injected = (info.flags.0 & LLKHF_INJECTED) != 0;
        let is_down = wparam.0 as u32 == WM_KEYDOWN || wparam.0 as u32 == WM_SYSKEYDOWN;
        if !injected && is_down {
            LAST_PHYSICAL_KEY_MS.store(now_ms(), Ordering::Release);
            if info.vkCode == VK_ESCAPE
                && (AUTOMATION_ACTIVE.load(Ordering::Acquire) > 0 || crate::overlay::is_visible())
            {
                EMERGENCY_STOPPED.store(true, Ordering::Release);
                crate::overlay::hide_overlay();
            }
        }
    }
    CallNextHookEx(HHOOK::default(), code, wparam, lparam)
}

unsafe extern "system" fn mouse_hook_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 && lparam.0 != 0 {
        let info = &*(lparam.0 as *const MSLLHOOKSTRUCT);
        let injected = (info.flags & (LLMHF_INJECTED | LLMHF_LOWER_IL_INJECTED)) != 0;
        if !injected {
            let t = now_ms();
            let msg = wparam.0 as u32;
            if msg != WM_MOUSEMOVE {
                // Any physical button press / wheel event is immediate user takeover
                LAST_PHYSICAL_MOUSE_MS.store(t, Ordering::Release);
                PHYS_MOUSE_ANCHOR_X.store(info.pt.x, Ordering::Release);
                PHYS_MOUSE_ANCHOR_Y.store(info.pt.y, Ordering::Release);
                LAST_PHYS_ANCHOR_MS.store(t, Ordering::Release);
            } else {
                // Ignore 1-13px optical mouse sensor micro-jitter; trigger on >= 14px real hand movement
                let ax = PHYS_MOUSE_ANCHOR_X.load(Ordering::Acquire);
                let ay = PHYS_MOUSE_ANCHOR_Y.load(Ordering::Acquire);
                let at = LAST_PHYS_ANCHOR_MS.load(Ordering::Acquire);
                if ax == i32::MIN || t.saturating_sub(at) > 450 {
                    PHYS_MOUSE_ANCHOR_X.store(info.pt.x, Ordering::Release);
                    PHYS_MOUSE_ANCHOR_Y.store(info.pt.y, Ordering::Release);
                    LAST_PHYS_ANCHOR_MS.store(t, Ordering::Release);
                } else {
                    let dx = (info.pt.x - ax).abs();
                    let dy = (info.pt.y - ay).abs();
                    if dx + dy >= 14 {
                        LAST_PHYSICAL_MOUSE_MS.store(t, Ordering::Release);
                        PHYS_MOUSE_ANCHOR_X.store(info.pt.x, Ordering::Release);
                        PHYS_MOUSE_ANCHOR_Y.store(info.pt.y, Ordering::Release);
                        LAST_PHYS_ANCHOR_MS.store(t, Ordering::Release);
                    }
                }
            }
        }
    }
    CallNextHookEx(HHOOK::default(), code, wparam, lparam)
}

unsafe extern "system" fn win_event_proc(
    _: HWINEVENTHOOK,
    event: u32,
    hwnd: HWND,
    _: i32,
    _: i32,
    _: u32,
    _: u32,
) {
    if event == EVENT_SYSTEM_FOREGROUND && !hwnd.0.is_null() {
        LAST_FG_CHANGE_HWND.store(hwnd.0 as isize, Ordering::Release);
        LAST_FG_CHANGE_MS.store(now_ms(), Ordering::Release);
    }
}

unsafe extern "system" fn wake_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

unsafe fn create_wake_window_here() {
    if WAKE_HWND.load(Ordering::Acquire) != 0 {
        return;
    }
    let hinst = GetModuleHandleW(None).unwrap_or_default();
    let cls_name: Vec<u16> = "TaskListThumbnailWnd\0".encode_utf16().collect();
    if !WAKE_REGISTERED.swap(true, Ordering::AcqRel) {
        let wc = WNDCLASSEXW {
            cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
            lpfnWndProc: Some(wake_wnd_proc),
            hInstance: hinst.into(),
            lpszClassName: PCWSTR(cls_name.as_ptr()),
            ..Default::default()
        };
        RegisterClassExW(&wc);
    }
    if let Ok(hwnd) = CreateWindowExW(
        WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
        PCWSTR(cls_name.as_ptr()),
        PCWSTR::null(),
        WS_POPUP,
        -32000,
        -32000,
        1,
        1,
        None,
        None,
        hinst,
        None,
    ) {
        if !hwnd.0.is_null() {
            WAKE_HWND.store(hwnd.0 as isize, Ordering::Release);
        }
    }
}

unsafe fn destroy_wake_window_here() {
    let raw = WAKE_HWND.swap(0, Ordering::AcqRel);
    if raw != 0 {
        let _ = DestroyWindow(HWND(raw as *mut _));
    }
}

pub fn ensure_wake_window_on_hook_thread() -> bool {
    ensure_hooks_started();
    if WAKE_HWND.load(Ordering::Acquire) != 0 {
        return true;
    }
    let msg_h = MSG_HWND.load(Ordering::Acquire);
    if msg_h != 0 {
        unsafe {
            let _ = PostMessageW(HWND(msg_h as *mut _), WM_APP_ENSURE_WAKE, WPARAM(0), LPARAM(0));
        }
        return true;
    }
    false
}

pub fn release_wake_window_on_hook_thread() {
    let msg_h = MSG_HWND.load(Ordering::Acquire);
    if msg_h != 0 {
        unsafe {
            let _ = PostMessageW(HWND(msg_h as *mut _), WM_APP_RELEASE_WAKE, WPARAM(0), LPARAM(0));
        }
    }
}

unsafe extern "system" fn msg_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if msg == WM_WTSSESSION_CHANGE {
        if wparam.0 == WTS_SESSION_LOCK {
            SESSION_LOCKED.store(true, Ordering::Release);
        } else if wparam.0 == WTS_SESSION_UNLOCK {
            SESSION_LOCKED.store(false, Ordering::Release);
        }
    } else if msg == WM_APP_ENSURE_WAKE {
        create_wake_window_here();
        return LRESULT(0);
    } else if msg == WM_APP_RELEASE_WAKE {
        destroy_wake_window_here();
        return LRESULT(0);
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

pub fn ensure_hooks_started() {
    if STARTED.swap(true, Ordering::AcqRel) {
        return;
    }
    std::thread::Builder::new()
        .name("agy-input-guard-hooks".to_string())
        .spawn(|| unsafe {
            let tid = windows::Win32::System::Threading::GetCurrentThreadId();
            HOOK_THREAD_ID.store(tid, Ordering::Release);

            let hinst = GetModuleHandleW(None).unwrap_or_default();
            let cls: Vec<u16> = "AgyCuAppScopedMsgWindow\0".encode_utf16().collect();
            let wc = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                lpfnWndProc: Some(msg_wnd_proc),
                hInstance: hinst.into(),
                lpszClassName: PCWSTR(cls.as_ptr()),
                ..Default::default()
            };
            RegisterClassExW(&wc);

            let msg_hwnd = CreateWindowExW(
                Default::default(),
                PCWSTR(cls.as_ptr()),
                PCWSTR::null(),
                Default::default(),
                0,
                0,
                0,
                0,
                None,
                None,
                hinst,
                None,
            )
            .unwrap_or_default();

            if !msg_hwnd.0.is_null() {
                MSG_HWND.store(msg_hwnd.0 as isize, Ordering::Release);
                let _ = WTSRegisterSessionNotification(msg_hwnd, NOTIFY_FOR_THIS_SESSION);
            }

            let kb_hook = SetWindowsHookExW(WH_KEYBOARD_LL, Some(kb_hook_proc), hinst, 0).ok();
            let mouse_hook = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_hook_proc), hinst, 0).ok();
            let ev_hook = SetWinEventHook(
                EVENT_SYSTEM_FOREGROUND,
                EVENT_SYSTEM_FOREGROUND,
                None,
                Some(win_event_proc),
                0,
                0,
                WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
            );

            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }

            destroy_wake_window_here();
            MSG_HWND.store(0, Ordering::Release);

            if !ev_hook.is_invalid() {
                let _ = UnhookWinEvent(ev_hook);
            }
            if let Some(h) = mouse_hook {
                let _ = UnhookWindowsHookEx(h);
            }
            if let Some(h) = kb_hook {
                let _ = UnhookWindowsHookEx(h);
            }
            if !msg_hwnd.0.is_null() {
                let _ = WTSUnRegisterSessionNotification(msg_hwnd);
                let _ = DestroyWindow(msg_hwnd);
            }
        })
        .ok();
}

pub fn shutdown_hooks() {
    let tid = HOOK_THREAD_ID.swap(0, Ordering::AcqRel);
    if tid != 0 {
        unsafe {
            let _ = PostThreadMessageW(tid, WM_QUIT, WPARAM(0), LPARAM(0));
        }
    }
    STARTED.store(false, Ordering::Release);
}

pub fn is_emergency_stopped() -> bool {
    EMERGENCY_STOPPED.load(Ordering::Acquire)
}

pub fn set_emergency_stopped(val: bool) {
    EMERGENCY_STOPPED.store(val, Ordering::Release);
}

pub fn check_stop() -> Result<(), String> {
    if is_emergency_stopped() {
        return Err("Desktop automation stopped by user (Esc / Stop button)".to_string());
    }
    Ok(())
}

pub fn ms_since_physical_key() -> u64 {
    let last = LAST_PHYSICAL_KEY_MS.load(Ordering::Acquire);
    if last == 0 {
        return u64::MAX / 2;
    }
    now_ms().saturating_sub(last)
}

pub fn ms_since_physical_mouse() -> u64 {
    let last = LAST_PHYSICAL_MOUSE_MS.load(Ordering::Acquire);
    if last == 0 {
        return u64::MAX / 2;
    }
    now_ms().saturating_sub(last)
}

pub fn user_actively_typing() -> bool {
    ms_since_physical_key() < 1200
}

/// Exact Claude `user_actively_typing` backoff: up to 6 x 400ms waits when user is typing.
/// If the user is STILL actively typing after the wait window, abort cleanly instead of interleaving keys!
pub fn wait_for_typing_pause() -> Result<bool, String> {
    if !user_actively_typing() {
        return Ok(false);
    }
    for _ in 0..6 {
        check_stop()?;
        if !user_actively_typing() {
            return Ok(true);
        }
        std::thread::sleep(Duration::from_millis(400));
    }
    if user_actively_typing() {
        return Err("Input aborted: user is actively typing on the physical keyboard. Wait for user to finish.".to_string());
    }
    Ok(true)
}

/// Check if desktop is locked or on UAC secure desktop via `OpenInputDesktop` + WTS notification
pub fn is_screen_locked() -> bool {
    if SESSION_LOCKED.load(Ordering::Acquire) {
        return true;
    }
    unsafe {
        match OpenInputDesktop(Default::default(), false, DESKTOP_ACCESS_FLAGS(0x0001)) {
            Ok(hdesk) if !hdesk.0.is_null() => {
                let _ = CloseDesktop(hdesk);
                false
            }
            _ => true,
        }
    }
}

/// Exact Claude UIPI elevation check (`GetTokenInformation(TokenIntegrityLevel)`)
pub fn is_process_elevated(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    unsafe {
        let Ok(hproc) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return false;
        };
        let mut htok = HANDLE::default();
        let ok = OpenProcessToken(hproc, TOKEN_QUERY, &mut htok).is_ok();
        let _ = CloseHandle(hproc);
        if !ok || htok.is_invalid() {
            return false;
        }
        let mut needed = 0u32;
        let _ = GetTokenInformation(htok, TokenIntegrityLevel, None, 0, &mut needed);
        let mut elevated = false;
        if needed as usize >= std::mem::size_of::<TOKEN_MANDATORY_LABEL>() {
            let words = (needed as usize + 7) / 8;
            let mut buf = vec![0u64; words];
            if GetTokenInformation(
                htok,
                TokenIntegrityLevel,
                Some(buf.as_mut_ptr() as *mut c_void),
                needed,
                &mut needed,
            )
            .is_ok()
                && needed as usize >= std::mem::size_of::<TOKEN_MANDATORY_LABEL>()
            {
                let tml = &*(buf.as_ptr() as *const TOKEN_MANDATORY_LABEL);
                if !tml.Label.Sid.0.is_null() {
                    let cnt_ptr = GetSidSubAuthorityCount(tml.Label.Sid);
                    if !cnt_ptr.is_null() && *cnt_ptr > 0 {
                        let rid_ptr = GetSidSubAuthority(tml.Label.Sid, (*cnt_ptr - 1) as u32);
                        if !rid_ptr.is_null() {
                            elevated = *rid_ptr >= SECURITY_MANDATORY_HIGH_RID;
                        }
                    }
                }
            }
        }
        let _ = CloseHandle(htok);
        elevated
    }
}

/// Exact Claude `cuGlobalHotkeyTaken`: probe via `RegisterHotKey` + `UnregisterHotKey`
pub fn is_global_hotkey_taken(modifiers: u32, vk: u32) -> bool {
    const PROBE_ID: i32 = 0x5A7E;
    unsafe {
        let reg = RegisterHotKey(HWND::default(), PROBE_ID, HOT_KEY_MODIFIERS(modifiers), vk);
        if reg.is_ok() {
            let _ = UnregisterHotKey(HWND::default(), PROBE_ID);
            false
        } else {
            true
        }
    }
}

#[derive(Serialize)]
pub struct Win32SaveDialogInfo {
    pub hwnd: isize,
    pub title: String,
    pub paths: Vec<String>,
    pub sensitive: bool,
}

/// Exact Claude `cuWin32FileDialogs`: inspect open `#32770` Save/Open file dialogs for sensitive paths
pub fn inspect_win32_file_dialogs() -> Vec<Win32SaveDialogInfo> {
    struct Ctx {
        out: Vec<Win32SaveDialogInfo>,
    }
    unsafe extern "system" fn enum_children(child: HWND, lparam: LPARAM) -> BOOL {
        let paths = &mut *(lparam.0 as *mut Vec<String>);
        let mut buf = [0u16; 512];
        let len = GetWindowTextW(child, &mut buf);
        if len > 0 {
            let txt = String::from_utf16_lossy(&buf[..len as usize]);
            if txt.contains(":\\") || txt.contains("\\.ssh") || txt.contains("\\.git") || txt.contains("Address:") {
                paths.push(txt);
            }
        }
        BOOL(1)
    }
    unsafe extern "system" fn enum_top(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut Ctx);
        if !IsWindowVisible(hwnd).as_bool() {
            return BOOL(1);
        }
        let mut cls = [0u16; 64];
        let clen = GetClassNameW(hwnd, &mut cls);
        if clen > 0 && String::from_utf16_lossy(&cls[..clen as usize]) == "#32770" {
            let mut title_buf = [0u16; 256];
            let tlen = GetWindowTextW(hwnd, &mut title_buf);
            let title = String::from_utf16_lossy(&title_buf[..tlen.max(0) as usize]);
            let mut paths = Vec::new();
            let _ = EnumChildWindows(hwnd, Some(enum_children), LPARAM(&mut paths as *mut Vec<String> as isize));
            let lower_all = format!("{} {}", title, paths.join(" ")).to_lowercase();
            let sensitive = lower_all.contains("\\.ssh")
                || lower_all.contains("\\.git")
                || lower_all.contains("\\startup")
                || lower_all.contains("\\.aws")
                || lower_all.contains("\\.gnupg");
            ctx.out.push(Win32SaveDialogInfo {
                hwnd: hwnd.0 as isize,
                title,
                paths,
                sensitive,
            });
        }
        BOOL(1)
    }
    let mut ctx = Ctx { out: Vec::new() };
    unsafe {
        let _ = EnumWindows(Some(enum_top), LPARAM(&mut ctx as *mut Ctx as isize));
    }
    ctx.out
}

pub fn is_self_elevated() -> bool {
    static SELF_ELEVATED: OnceLock<bool> = OnceLock::new();
    *SELF_ELEVATED.get_or_init(|| is_process_elevated(std::process::id()))
}

pub fn describe_hwnd(hwnd: HWND) -> String {
    if hwnd.0.is_null() {
        return "none".to_string();
    }
    unsafe {
        let mut tbuf = [0u16; 256];
        let tlen = GetWindowTextW(hwnd, &mut tbuf);
        let title = if tlen > 0 {
            String::from_utf16_lossy(&tbuf[..tlen as usize])
        } else {
            String::new()
        };
        let mut cbuf = [0u16; 128];
        let clen = GetClassNameW(hwnd, &mut cbuf);
        let cls = if clen > 0 {
            String::from_utf16_lossy(&cbuf[..clen as usize])
        } else {
            String::new()
        };
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        let mut exe = String::new();
        if pid != 0 {
            if let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
                let mut pbuf = [0u16; 512];
                let mut plen = pbuf.len() as u32;
                if QueryFullProcessImageNameW(
                    h,
                    PROCESS_NAME_WIN32,
                    windows::core::PWSTR(pbuf.as_mut_ptr()),
                    &mut plen,
                )
                .is_ok()
                    && plen > 0
                {
                    let full = String::from_utf16_lossy(&pbuf[..plen as usize]);
                    exe = full.rsplit(['\\', '/']).next().unwrap_or(&full).to_string();
                }
                let _ = CloseHandle(h);
            }
        }
        let label = if !title.is_empty() { title } else { cls };
        if !exe.is_empty() {
            format!("\"{}\" ({}, hwnd={})", label, exe, hwnd.0 as isize)
        } else {
            format!("\"{}\" (hwnd={})", label, hwnd.0 as isize)
        }
    }
}

pub fn window_at_point_root(x: i32, y: i32) -> Option<HWND> {
    unsafe {
        let h = WindowFromPoint(POINT { x, y });
        if h.0.is_null() {
            return None;
        }
        let root = GetAncestor(h, GA_ROOT);
        if !root.0.is_null() {
            Some(root)
        } else {
            Some(h)
        }
    }
}

/// Centralized safety guard before sending desktop input:
/// 1) Emergency stop flag, 2) Lock screen / UAC secure desktop, 3) UIPI Admin-elevated target window.
pub fn check_desktop_input_guards(target_hwnd: Option<isize>) -> Result<(), String> {
    check_stop()?;
    if is_screen_locked() {
        return Err("Desktop is locked or on a UAC secure desktop; cannot send input until unlocked.".to_string());
    }
    if let Some(h_raw) = target_hwnd {
        if h_raw != 0 && !is_self_elevated() {
            let hwnd = HWND(h_raw as *mut _);
            let mut pid = 0u32;
            unsafe {
                GetWindowThreadProcessId(hwnd, Some(&mut pid));
            }
            if pid != 0 && is_process_elevated(pid) {
                return Err(format!(
                    "Target window {} runs with Administrator privileges (UIPI blocks input from non-elevated process). Ask the user to interact with it or run Antigravity as Administrator.",
                    describe_hwnd(hwnd)
                ));
            }
        }
    }
    Ok(())
}

pub fn foreground_pid_and_hwnd() -> (isize, u32) {
    unsafe {
        let fg = GetForegroundWindow();
        if fg.0.is_null() {
            return (0, 0);
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(fg, Some(&mut pid));
        (fg.0 as isize, pid)
    }
}

pub fn last_fg_change() -> (isize, u64) {
    (
        LAST_FG_CHANGE_HWND.load(Ordering::Acquire),
        LAST_FG_CHANGE_MS.load(Ordering::Acquire),
    )
}

#[allow(dead_code)]
pub fn touch_clock_anchor() -> Instant {
    Instant::now()
}
