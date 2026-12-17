// Dual-Route Desktop Menu Engine (`menu.rs`, exact Claude `menu_uia.rs` / `cuAppMenu` parity):
// 1. Primary: Win32 `GetMenu` / `GetSubMenu` / `GetMenuItemCount` / `GetMenuItemInfoW` + `SendMessageTimeoutW(WM_COMMAND)`
//    (100% silent, zero popup, returns checked/disabled states!)
// 2. Fallback: Native COM `CUIAutomation8` MenuBar / MenuItem walk + Expand/Invoke + fuzzy closestMatch!

use serde::Serialize;
use serde_json::{json, Value};
use std::time::Duration;
use windows::core::PWSTR;
use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::UI::WindowsAndMessaging::{
    GetMenu, GetMenuItemCount, GetMenuItemInfoW, GetSubMenu, PostMessageW, HMENU, MENUITEMINFOW,
    MFS_CHECKED, MFS_DISABLED, MFT_SEPARATOR, MIIM_FTYPE, MIIM_ID, MIIM_STATE, MIIM_STRING,
    MIIM_SUBMENU, WM_COMMAND,
};

#[derive(Clone, Debug, Serialize)]
pub struct MenuEntry {
    pub path: String,
    pub id: u32,
    pub enabled: bool,
    pub checked: bool,
}

fn clean_menu_label(raw: &str) -> String {
    let before_tab = raw.split('\t').next().unwrap_or(raw);
    before_tab
        .replace('&', "")
        .replace('…', "")
        .replace("...", "")
        .trim()
        .to_string()
}

fn walk_hmenu(hmenu: HMENU, prefix: &str, out: &mut Vec<MenuEntry>, depth: u32) {
    if hmenu.0.is_null() || depth > 5 {
        return;
    }
    unsafe {
        let count = GetMenuItemCount(hmenu);
        if count <= 0 {
            return;
        }
        for i in 0..count {
            let mut text_buf = [0u16; 256];
            let mut mii = MENUITEMINFOW {
                cbSize: std::mem::size_of::<MENUITEMINFOW>() as u32,
                fMask: MIIM_STRING | MIIM_ID | MIIM_STATE | MIIM_SUBMENU | MIIM_FTYPE,
                dwTypeData: PWSTR(text_buf.as_mut_ptr()),
                cch: text_buf.len() as u32,
                ..Default::default()
            };
            if GetMenuItemInfoW(hmenu, i as u32, true, &mut mii).is_err() {
                continue;
            }
            if (mii.fType.0 & MFT_SEPARATOR.0) != 0 {
                continue;
            }
            let raw_str = String::from_utf16_lossy(&text_buf[..mii.cch.min(255) as usize]);
            let label = clean_menu_label(&raw_str);
            if label.is_empty() {
                continue;
            }
            let full_path = if prefix.is_empty() {
                label
            } else {
                format!("{} > {}", prefix, label)
            };
            let sub = GetSubMenu(hmenu, i);
            if !sub.0.is_null() {
                walk_hmenu(sub, &full_path, out, depth + 1);
            } else {
                out.push(MenuEntry {
                    path: full_path,
                    id: mii.wID,
                    enabled: (mii.fState.0 & MFS_DISABLED.0) == 0,
                    checked: (mii.fState.0 & MFS_CHECKED.0) != 0,
                });
            }
        }
    }
}

fn score_menu_match(candidate: &str, query: &str) -> u32 {
    let c = clean_menu_label(candidate).to_lowercase();
    let q = clean_menu_label(query).to_lowercase();
    if q.is_empty() || c.is_empty() {
        return 0;
    }
    if c == q {
        100
    } else if c.ends_with(&format!("> {}", q)) {
        88
    } else if c.contains(&q) {
        70
    } else {
        let q_parts: Vec<&str> = q.split(['>', '/']).map(|s| s.trim()).filter(|s| !s.is_empty()).collect();
        if !q_parts.is_empty() && q_parts.iter().all(|p| c.contains(p)) {
            65
        } else {
            0
        }
    }
}

pub fn handle_app_menu(hwnd_raw: isize, mode: &str, path: &str) -> Result<Value, String> {
    let hwnd = HWND(hwnd_raw as *mut _);
    let hmenu = unsafe { GetMenu(hwnd) };
    let mut entries = Vec::new();
    if !hmenu.0.is_null() {
        walk_hmenu(hmenu, "", &mut entries, 0);
    }

    if mode.eq_ignore_ascii_case("list") {
        if !entries.is_empty() {
            return Ok(json!({
                "route": "hmenu",
                "count": entries.len(),
                "items": entries
            }));
        }
        // Fallback: list MenuItem elements via native COM UIA
        let all = crate::uia::walk_window_tree(hwnd_raw, None, 400)?;
        let items: Vec<Value> = all
            .into_iter()
            .filter(|e| e.role == "MenuItem" || e.role == "MenuBar")
            .map(|e| json!({ "path": e.name, "element_index": e.element_index, "enabled": e.enabled }))
            .collect();
        return Ok(json!({
            "route": "uia_menubar",
            "count": items.len(),
            "items": items
        }));
    }

    if path.trim().is_empty() {
        return Err("menu path is required when mode is 'invoke'".to_string());
    }

    // Route 1: Win32 HMENU silent WM_COMMAND
    if !entries.is_empty() {
        let mut best: Option<(u32, &MenuEntry)> = None;
        for e in &entries {
            let sc = score_menu_match(&e.path, path);
            if sc > 0 && best.map(|(bs, _)| sc > bs).unwrap_or(true) {
                best = Some((sc, e));
            }
        }
        if let Some((score, entry)) = best {
            if score >= 65 {
                if !entry.enabled {
                    return Err(format!("Menu item '{}' is disabled", entry.path));
                }
                unsafe {
                    PostMessageW(hwnd, WM_COMMAND, WPARAM(entry.id as usize), LPARAM(0))
                        .map_err(|e| format!("PostMessageW(WM_COMMAND) failed: {e}"))?;
                }
                return Ok(json!({
                    "route": "hmenu",
                    "invoked": entry.path,
                    "commandId": entry.id,
                    "silent": true
                }));
            }
        }
        let closest = entries
            .iter()
            .max_by_key(|e| score_menu_match(&e.path, path))
            .map(|e| e.path.clone());
        return Err(format!(
            "Menu path '{}' not found in Win32 HMENU (closestMatch: {:?})",
            path, closest
        ));
    }

    // Route 2: Native COM UIA MenuBar fallback (supports multi-level expansion e.g. "File > Save")
    let parts: Vec<&str> = path.split(['>', '/']).map(|s| s.trim()).filter(|s| !s.is_empty()).collect();
    if parts.is_empty() {
        return Err("Invalid empty menu path".to_string());
    }
    let mut all = crate::uia::walk_window_tree(hwnd_raw, None, 500)?;
    if parts.len() > 1 {
        for &parent in &parts[..parts.len() - 1] {
            if let Some(el) = all
                .iter()
                .find(|e| (e.role == "MenuItem" || e.role == "MenuBar" || e.role == "Button") && score_menu_match(&e.name, parent) >= 70)
            {
                let _ = crate::uia::rung1_click_element(el, "left");
                std::thread::sleep(Duration::from_millis(120));
                if let Ok(next_all) = crate::uia::walk_window_tree(hwnd_raw, None, 500) {
                    all = next_all;
                }
            }
        }
    }
    let target_leaf = parts.last().copied().unwrap_or(path);
    if let Some(el) = all
        .iter()
        .find(|e| (e.role == "MenuItem" || e.role == "Button") && score_menu_match(&e.name, target_leaf) >= 70)
    {
        let r = crate::uia::rung1_click_element(el, "left")?;
        return Ok(json!({
            "route": "uia_menubar",
            "invoked": el.name,
            "detail": r
        }));
    }

    Err(format!("Menu path '{}' not found via HMENU or UIA MenuBar", path))
}
