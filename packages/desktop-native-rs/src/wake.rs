// Occluded Chromium Wake (`TaskListThumbnailWnd`), Silent Minimize Restore (`DWMWA_CLOAK`),
// and Cross-Virtual-Desktop Management (`IVirtualDesktopManager` COM)
// Exact Claude `wake.rs` (`0x7b3030`) & `capture/mod.rs` (`0x2dee10`) Windows API parity!

use std::ffi::c_void;
use std::time::Duration;
use windows::Win32::Foundation::HWND;
use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_CLOAK};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
use windows::Win32::UI::Shell::{IVirtualDesktopManager, VirtualDesktopManager};
use windows::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, IsIconic, LockSetForegroundWindow, SetWindowPos, ShowWindowAsync,
    LSFW_LOCK, LSFW_UNLOCK, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SW_MINIMIZE,
    SW_SHOWNOACTIVATE,
};

/// Exact Claude `wake.rs` (`0x7b3030`): create hidden `TaskListThumbnailWnd` class window
/// on the message-pumping hook thread so Chromium's `NativeWindowOcclusionTrackerWin`
/// disables occlusion throttling without stalling HWND_BROADCAST messages!
pub fn ensure_chromium_occlusion_wake() -> bool {
    crate::hooks::ensure_wake_window_on_hook_thread()
}

pub fn release_chromium_occlusion_wake() {
    crate::hooks::release_wake_window_on_hook_thread();
}

/// Exact Claude `0x2dee10`: cloak with `DWMWA_CLOAK`, lock foreground, restore behind current foreground
/// with `ShowWindowAsync(SW_SHOWNOACTIVATE)`, then uncloak — zero flash, zero focus steal, never hangs!
pub fn silent_restore_minimized_behind_fg(hwnd_raw: isize) -> bool {
    let hwnd = HWND(hwnd_raw as *mut _);
    unsafe {
        if !IsIconic(hwnd).as_bool() {
            return false;
        }
        let fg = GetForegroundWindow();
        let cloak_on: i32 = 1;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_CLOAK,
            &cloak_on as *const i32 as *const c_void,
            std::mem::size_of::<i32>() as u32,
        );
        let _ = LockSetForegroundWindow(LSFW_LOCK);
        let _ = ShowWindowAsync(hwnd, SW_SHOWNOACTIVATE);
        if !fg.0.is_null() && fg != hwnd {
            let _ = SetWindowPos(
                hwnd,
                fg,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
        std::thread::sleep(Duration::from_millis(60));
        let cloak_off: i32 = 0;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_CLOAK,
            &cloak_off as *const i32 as *const c_void,
            std::mem::size_of::<i32>() as u32,
        );
        let _ = LockSetForegroundWindow(LSFW_UNLOCK);
        true
    }
}

pub fn reminimize_window(hwnd_raw: isize) {
    if hwnd_raw == 0 {
        return;
    }
    unsafe {
        let _ = ShowWindowAsync(HWND(hwnd_raw as *mut _), SW_MINIMIZE);
    }
}

/// Check if a window belongs to the current Windows Virtual Desktop via COM `IVirtualDesktopManager`.
pub fn is_on_current_virtual_desktop(hwnd_raw: isize) -> Option<bool> {
    if hwnd_raw == 0 {
        return None;
    }
    crate::state::ensure_com_mta();
    unsafe {
        let vdm = CoCreateInstance::<_, IVirtualDesktopManager>(&VirtualDesktopManager, None, CLSCTX_ALL).ok()?;
        vdm.IsWindowOnCurrentVirtualDesktop(HWND(hwnd_raw as *mut _))
            .ok()
            .map(|b| b.as_bool())
    }
}

/// Exact Claude `app_bring_to_current_space`: COM `IVirtualDesktopManager` cross-virtual-desktop move
/// + silent restore behind foreground without stealing focus!
pub fn bring_to_current_virtual_desktop(hwnd_raw: isize) -> Result<(bool, bool), String> {
    let hwnd = HWND(hwnd_raw as *mut _);
    let mut moved_desktop = false;
    let mut was_minimized = false;

    crate::state::ensure_com_mta();
    unsafe {
        if let Ok(vdm) = CoCreateInstance::<_, IVirtualDesktopManager>(&VirtualDesktopManager, None, CLSCTX_ALL) {
            if let Ok(on_current) = vdm.IsWindowOnCurrentVirtualDesktop(hwnd) {
                if !on_current.as_bool() {
                    let fg = GetForegroundWindow();
                    if !fg.0.is_null() {
                        if let Ok(cur_desktop_id) = vdm.GetWindowDesktopId(fg) {
                            if vdm.MoveWindowToDesktop(hwnd, &cur_desktop_id).is_ok() {
                                moved_desktop = true;
                            }
                        }
                    }
                }
            }
        }
        if IsIconic(hwnd).as_bool() {
            was_minimized = silent_restore_minimized_behind_fg(hwnd_raw);
        }
    }

    Ok((moved_desktop, was_minimized))
}
