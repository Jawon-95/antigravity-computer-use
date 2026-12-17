// Installed App Enumeration (`FOLDERID_AppsFolder` + `PKEY_AppUserModel_ID`) & Quiet App Launch
// Exact Claude `launch.rs` (`0x73eac0`) Windows API parity:
// - SHGetKnownFolderItem(&FOLDERID_AppsFolder) -> IEnumShellItems -> IShellItem2::GetString(&PKEY_AppUserModel_ID)
// - LockSetForegroundWindow(LSFW_LOCK) + ShellExecuteExW (`shell:AppsFolder\<AUMID>`) + hold file cleanup

use serde::Serialize;
use std::collections::HashSet;
use std::ffi::c_void;
use std::path::PathBuf;
use std::sync::mpsc;
use std::time::Duration;
use windows::core::{Interface, PCWSTR, PWSTR};
use windows::Win32::System::Com::{
    CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED,
};
use windows::Win32::UI::Shell::PropertiesSystem::PROPERTYKEY;
use windows::Win32::UI::Shell::{
    BHID_EnumItems, FOLDERID_AppsFolder, IEnumShellItems, IShellItem, IShellItem2,
    SHGetKnownFolderItem, ShellExecuteExW, KF_FLAG_DEFAULT, SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC,
    SHELLEXECUTEINFOW, SIGDN_NORMALDISPLAY,
};
use windows::Win32::UI::WindowsAndMessaging::{
    LockSetForegroundWindow, LSFW_LOCK, LSFW_UNLOCK, SW_SHOWNOACTIVATE, SW_SHOWNORMAL,
};

/// `PKEY_AppUserModel_ID` = `{9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}`, pid = 5
const PKEY_APP_USER_MODEL_ID: PROPERTYKEY = PROPERTYKEY {
    fmtid: windows::core::GUID::from_u128(0x9F4C2855_9F79_4B39_A8D0_E1D42DE1D5F3),
    pid: 5,
};

#[derive(Clone, Debug, Serialize)]
pub struct InstalledAppInfo {
    pub name: String,
    pub aumid: String,
}

fn hold_file_path() -> PathBuf {
    std::env::temp_dir().join("agy-cu-open-hold.txt")
}

/// Clean up any leftover LockSetForegroundWindow hold from a previous crashed run (`cuAppEndLeftoverHold`)
pub fn cleanup_leftover_hold() {
    let p = hold_file_path();
    if p.exists() {
        unsafe {
            let _ = LockSetForegroundWindow(LSFW_UNLOCK);
        }
        let _ = std::fs::remove_file(p);
    }
}

unsafe fn pwstr_to_string_and_free(p: PWSTR) -> String {
    if p.0.is_null() {
        return String::new();
    }
    let s = p.to_string().unwrap_or_default();
    CoTaskMemFree(Some(p.0 as *const c_void));
    s
}

/// Exact Claude `FOLDERID_AppsFolder` enumeration via Shell COM APIs (discovers ALL Win32 + UWP/MSIX apps!)
pub fn enumerate_installed_apps() -> Vec<InstalledAppInfo> {
    let mut apps = Vec::new();
    let mut seen = HashSet::new();
    crate::state::ensure_com_mta();
    unsafe {
        let Ok(folder): windows::core::Result<IShellItem> =
            SHGetKnownFolderItem(&FOLDERID_AppsFolder, KF_FLAG_DEFAULT, None)
        else {
            return apps;
        };
        let Ok(enum_items): Result<IEnumShellItems, _> = folder.BindToHandler(None, &BHID_EnumItems) else {
            return apps;
        };
        loop {
            let mut batch: [Option<IShellItem>; 1] = [None];
            let mut fetched = 0u32;
            let hr = enum_items.Next(&mut batch, Some(&mut fetched));
            if hr.is_err() || fetched == 0 {
                break;
            }
            if let Some(item) = batch[0].take() {
                let name = item
                    .GetDisplayName(SIGDN_NORMALDISPLAY)
                    .ok()
                    .map(|p| pwstr_to_string_and_free(p))
                    .unwrap_or_default();
                let aumid = item
                    .cast::<IShellItem2>()
                    .ok()
                    .and_then(|i2| i2.GetString(&PKEY_APP_USER_MODEL_ID).ok())
                    .map(|p| pwstr_to_string_and_free(p))
                    .unwrap_or_default();
                if !name.is_empty() && !aumid.is_empty() && seen.insert(aumid.to_lowercase()) {
                    apps.push(InstalledAppInfo { name, aumid });
                }
            }
        }
    }
    apps.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    apps
}

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn resolve_launch_target(app: &str) -> String {
    let trimmed = app.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let lower = trimmed.to_lowercase();
    if lower.starts_with("shell:") || trimmed.contains("://") {
        return trimmed.to_string();
    }
    // Existing explicit filesystem path (e.g. D:\common\QQ\QQ.exe)
    if (trimmed.contains('\\') || trimmed.contains('/')) && std::path::Path::new(trimmed).exists() {
        return trimmed.to_string();
    }
    // UWP/MSIX AUMID with '!'
    if trimmed.contains('!') && !trimmed.contains('\\') && !trimmed.contains('/') {
        return format!("shell:AppsFolder\\{}", trimmed);
    }
    // Match against FOLDERID_AppsFolder installed apps (covers Win32 AUMIDs like "QQ", "MSEdge", "Chrome" and display names like "微信")
    let installed = enumerate_installed_apps();
    let pick = installed
        .iter()
        .find(|a| a.aumid.eq_ignore_ascii_case(trimmed) || a.name.eq_ignore_ascii_case(trimmed))
        .or_else(|| {
            installed.iter().find(|a| {
                a.name.to_lowercase() == lower || a.aumid.to_lowercase() == lower
            })
        });
    if let Some(found) = pick {
        // If AUMID is itself an absolute filesystem path that exists, execute it directly; otherwise shell:AppsFolder\<aumid>
        if (found.aumid.contains('\\') || found.aumid.contains('/'))
            && std::path::Path::new(&found.aumid).exists()
        {
            return found.aumid.clone();
        }
        return format!("shell:AppsFolder\\{}", found.aumid);
    }
    trimmed.to_string()
}

/// Quiet launch (`LockSetForegroundWindow(LSFW_LOCK)` + `ShellExecuteExW` on dedicated STA thread with 5s timeout & `SEE_MASK_FLAG_NO_UI`)
pub fn launch_application(app: &str, args: &str, quiet: bool) -> Result<String, String> {
    let target = resolve_launch_target(app);
    if target.is_empty() {
        return Err("open_application requires non-empty app".into());
    }

    let hold = hold_file_path();
    let target_clone = target.clone();
    let args_owned = args.to_string();
    let (tx, rx) = mpsc::channel::<Result<(), String>>();

    std::thread::Builder::new()
        .name("agy-shell-exec".to_string())
        .spawn(move || unsafe {
            let com_ok = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
            if quiet {
                let _ = std::fs::write(&hold, format!("{}", std::process::id()));
                let _ = LockSetForegroundWindow(LSFW_LOCK);
            }

            let verb_w = to_wide_null("open");
            let file_w = to_wide_null(&target_clone);
            let args_w = to_wide_null(&args_owned);

            let mut sei = SHELLEXECUTEINFOW {
                cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
                fMask: SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
                lpVerb: PCWSTR(verb_w.as_ptr()),
                lpFile: PCWSTR(file_w.as_ptr()),
                lpParameters: if args_owned.is_empty() {
                    PCWSTR::null()
                } else {
                    PCWSTR(args_w.as_ptr())
                },
                nShow: if quiet { SW_SHOWNOACTIVATE.0 } else { SW_SHOWNORMAL.0 },
                ..Default::default()
            };

            let res = ShellExecuteExW(&mut sei);

            if quiet {
                std::thread::sleep(Duration::from_millis(120));
                let _ = LockSetForegroundWindow(LSFW_UNLOCK);
                let _ = std::fs::remove_file(&hold);
            }
            if com_ok {
                CoUninitialize();
            }

            let _ = tx.send(res.map_err(|e| format!("ShellExecuteExW failed for '{}': {e}", target_clone)));
        })
        .map_err(|e| format!("Failed to spawn shell exec thread: {e}"))?;

    match rx.recv_timeout(Duration::from_secs(5)) {
        Ok(Ok(())) => Ok(target),
        Ok(Err(e)) => Err(e),
        Err(_) => {
            if quiet {
                unsafe {
                    let _ = LockSetForegroundWindow(LSFW_UNLOCK);
                }
                let _ = std::fs::remove_file(hold_file_path());
            }
            Err(format!("open_application timed out after 5s launching '{}'", target))
        }
    }
}
