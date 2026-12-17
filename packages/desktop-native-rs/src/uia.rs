// Native COM CUIAutomation8 (`IUIAutomation` / `IUIAutomation2` / `IUIAutomation3`)
// Exact Claude `uia.rs` (`cuAppDispatchUia` / `cuAppPrimeAccessibility`) Windows COM parity:
// - CoCreateInstance(&CUIAutomation8)
// - uia2.SetAutoSetFocus(false) + SetTransactionTimeout(2000) + SetConnectionTimeout(2000)
// - IUIAutomationCacheRequest single-IPC batched tree walk
// - ALL 10 UIA Patterns:
//     Invoke, Toggle, SelectionItem, ExpandCollapse, Value, RangeValue,
//     Scroll, Window, LegacyIAccessible, TextPattern (+ ShowContextMenu)
// - oleacc!AccessibleObjectFromWindow + WM_GETOBJECT + NotifyWinEvent per-PID priming cache
// - Dry-run drift check (`listed_element_elsewhere`) & post-action state readback

use crate::state::{CachedUiElement, FrameState};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::ffi::c_void;
use std::time::{Duration, Instant};
use windows::core::{Interface, BSTR};
use windows::Win32::Foundation::{HWND, LPARAM, POINT, WPARAM};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
use windows::Win32::System::Ole::{SafeArrayAccessData, SafeArrayDestroy, SafeArrayUnaccessData};
use windows::Win32::UI::Accessibility::{
    AccessibleObjectFromWindow, CUIAutomation8, IAccessible, IUIAutomation, IUIAutomation2,
    IUIAutomationCacheRequest, IUIAutomationElement, IUIAutomationElement3,
    IUIAutomationExpandCollapsePattern, IUIAutomationInvokePattern,
    IUIAutomationLegacyIAccessiblePattern, IUIAutomationRangeValuePattern,
    IUIAutomationScrollPattern, IUIAutomationSelectionItemPattern, IUIAutomationTextPattern,
    IUIAutomationTogglePattern, IUIAutomationValuePattern, IUIAutomationWindowPattern,
    NotifyWinEvent, TreeScope_Subtree, ExpandCollapseState_Collapsed, ExpandCollapseState_Expanded,
    ScrollAmount_LargeDecrement, ScrollAmount_LargeIncrement, ScrollAmount_NoAmount,
    ScrollAmount_SmallDecrement, ScrollAmount_SmallIncrement, ToggleState_Indeterminate,
    ToggleState_Off, ToggleState_On, UIA_AutomationIdPropertyId, UIA_BoundingRectanglePropertyId,
    UIA_ClassNamePropertyId, UIA_ControlTypePropertyId, UIA_ExpandCollapsePatternId,
    UIA_HasKeyboardFocusPropertyId, UIA_InvokePatternId, UIA_IsEnabledPropertyId,
    UIA_IsKeyboardFocusablePropertyId, UIA_IsOffscreenPropertyId, UIA_LegacyIAccessiblePatternId,
    UIA_NamePropertyId, UIA_RangeValuePatternId, UIA_RuntimeIdPropertyId, UIA_ScrollPatternId,
    UIA_SelectionItemPatternId, UIA_TextPatternId, UIA_TogglePatternId, UIA_ValuePatternId,
    UIA_ValueValuePropertyId, UIA_WindowPatternId,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetWindowThreadProcessId, IsHungAppWindow, SendMessageTimeoutW, EVENT_OBJECT_SHOW,
    OBJID_CLIENT, SMTO_ABORTIFHUNG, WM_GETOBJECT,
};

fn create_uia() -> Result<IUIAutomation, String> {
    crate::state::ensure_com_mta();
    unsafe {
        let uia: IUIAutomation = CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER)
            .map_err(|e| format!("CoCreateInstance(CUIAutomation8) failed: {e}"))?;
        // Exact Claude safeguard: NEVER auto-focus on UIA queries, and cap IPC hang at 2000ms!
        if let Ok(uia2) = uia.cast::<IUIAutomation2>() {
            let _ = uia2.SetAutoSetFocus(false);
            let _ = uia2.SetTransactionTimeout(2000);
            let _ = uia2.SetConnectionTimeout(2000);
        }
        Ok(uia)
    }
}

/// Exact Claude `cuAppPrimeAccessibility`: force lazy Chromium/Electron/CEF accessibility tree activation
/// via `oleacc!AccessibleObjectFromWindow` + `WM_GETOBJECT` + `NotifyWinEvent`, cached per PID!
pub fn prime_accessibility(hwnd_raw: isize) -> bool {
    let hwnd = HWND(hwnd_raw as *mut _);
    if unsafe { IsHungAppWindow(hwnd).as_bool() } {
        return false;
    }
    let mut pid = 0u32;
    unsafe {
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
    }
    if pid == 0 {
        return false;
    }
    {
        let st = crate::state::lock_state();
        if let Some(at) = st.primed_pids.get(&pid) {
            if at.elapsed() < Duration::from_secs(120) {
                return false;
            }
        }
    }

    crate::state::ensure_com_mta();
    unsafe {
        let mut acc: *mut c_void = std::ptr::null_mut();
        if AccessibleObjectFromWindow(hwnd, OBJID_CLIENT.0 as u32, &IAccessible::IID, &mut acc).is_ok()
            && !acc.is_null()
        {
            let _owned: IAccessible = IAccessible::from_raw(acc);
        }
        let mut res = 0usize;
        let _ = SendMessageTimeoutW(
            hwnd,
            WM_GETOBJECT,
            WPARAM(0),
            LPARAM(OBJID_CLIENT.0 as isize),
            SMTO_ABORTIFHUNG,
            250,
            Some(&mut res),
        );
        NotifyWinEvent(EVENT_OBJECT_SHOW, hwnd, OBJID_CLIENT.0, 0);
    }

    let mut st = crate::state::lock_state();
    st.primed_pids.insert(pid, Instant::now());
    true
}

pub fn control_type_name(id: i32) -> &'static str {
    match id {
        50000 => "Button",
        50001 => "Calendar",
        50002 => "CheckBox",
        50003 => "ComboBox",
        50004 => "Edit",
        50005 => "Hyperlink",
        50006 => "Image",
        50007 => "ListItem",
        50008 => "List",
        50009 => "Menu",
        50010 => "MenuBar",
        50011 => "MenuItem",
        50012 => "ProgressBar",
        50013 => "RadioButton",
        50014 => "ScrollBar",
        50015 => "Slider",
        50016 => "Spinner",
        50017 => "StatusBar",
        50018 => "Tab",
        50019 => "TabItem",
        50020 => "Text",
        50021 => "ToolBar",
        50022 => "ToolTip",
        50023 => "Tree",
        50024 => "TreeItem",
        50025 => "Custom",
        50026 => "Group",
        50027 => "Thumb",
        50028 => "DataGrid",
        50029 => "DataItem",
        50030 => "Document",
        50031 => "SplitButton",
        50032 => "Window",
        50033 => "Pane",
        50034 => "Header",
        50035 => "HeaderItem",
        50036 => "Table",
        50037 => "TitleBar",
        50038 => "Separator",
        _ => "Unknown",
    }
}

fn is_interactive_control_type(id: i32) -> bool {
    matches!(
        id,
        50000 // Button
        | 50002 // CheckBox
        | 50003 // ComboBox
        | 50004 // Edit
        | 50005 // Hyperlink
        | 50007 // ListItem
        | 50011 // MenuItem
        | 50013 // RadioButton
        | 50015 // Slider
        | 50016 // Spinner
        | 50018 // Tab
        | 50019 // TabItem
        | 50024 // TreeItem
        | 50029 // DataItem
        | 50030 // Document
        | 50031 // SplitButton
    )
}

unsafe fn read_safearray_i32(psa: *mut windows::Win32::System::Com::SAFEARRAY) -> Vec<i32> {
    if psa.is_null() {
        return Vec::new();
    }
    let mut out = Vec::new();
    let sa = &*psa;
    if sa.cDims == 1 && sa.cbElements == 4 {
        let count = (sa.rgsabound[0].cElements as usize).min(32);
        let mut data: *mut c_void = std::ptr::null_mut();
        if SafeArrayAccessData(psa, &mut data).is_ok() {
            if !data.is_null() && count > 0 {
                let slice = std::slice::from_raw_parts(data as *const i32, count);
                out.extend_from_slice(slice);
            }
            let _ = SafeArrayUnaccessData(psa);
        }
    }
    out
}

fn read_runtime_id(el: &IUIAutomationElement) -> Vec<i32> {
    unsafe {
        let Ok(psa) = el.GetRuntimeId() else {
            return Vec::new();
        };
        let out = read_safearray_i32(psa);
        let _ = SafeArrayDestroy(psa);
        out
    }
}

fn read_cached_runtime_id(el: &IUIAutomationElement) -> Vec<i32> {
    unsafe {
        if let Ok(var) = el.GetCachedPropertyValue(UIA_RuntimeIdPropertyId) {
            let raw = var.as_raw();
            // VT_ARRAY | VT_I4 = 0x2000 | 3 = 0x2003
            let vt = raw.Anonymous.Anonymous.vt;
            if (vt & 0x2000) != 0 {
                let psa = raw.Anonymous.Anonymous.Anonymous.parray as *mut windows::Win32::System::Com::SAFEARRAY;
                let out = read_safearray_i32(psa);
                if !out.is_empty() {
                    return out;
                }
            }
        }
    }
    Vec::new()
}

fn names_match_cached(live_name: &str, cached_name: &str) -> bool {
    if cached_name.is_empty() {
        return live_name.is_empty();
    }
    live_name == cached_name || live_name.chars().take(160).eq(cached_name.chars())
}

fn build_cache_request(uia: &IUIAutomation) -> Result<IUIAutomationCacheRequest, String> {
    unsafe {
        let req = uia
            .CreateCacheRequest()
            .map_err(|e| format!("CreateCacheRequest failed: {e}"))?;
        let props = [
            UIA_NamePropertyId,
            UIA_ControlTypePropertyId,
            UIA_AutomationIdPropertyId,
            UIA_ClassNamePropertyId,
            UIA_BoundingRectanglePropertyId,
            UIA_IsEnabledPropertyId,
            UIA_IsOffscreenPropertyId,
            UIA_HasKeyboardFocusPropertyId,
            UIA_IsKeyboardFocusablePropertyId,
            UIA_ValueValuePropertyId,
            UIA_RuntimeIdPropertyId,
        ];
        for p in props {
            let _ = req.AddProperty(p);
        }
        let patterns = [
            UIA_InvokePatternId,
            UIA_TogglePatternId,
            UIA_SelectionItemPatternId,
            UIA_ExpandCollapsePatternId,
            UIA_ValuePatternId,
            UIA_RangeValuePatternId,
            UIA_ScrollPatternId,
            UIA_WindowPatternId,
            UIA_LegacyIAccessiblePatternId,
            UIA_TextPatternId,
        ];
        for pat in patterns {
            let _ = req.AddPattern(pat);
        }
        Ok(req)
    }
}

/// Single-IPC batched COM CUIAutomation8 tree walk (exact Claude `uia.rs` architecture)
pub fn walk_window_tree(
    hwnd_raw: isize,
    frame: Option<&FrameState>,
    max_elements: usize,
) -> Result<Vec<CachedUiElement>, String> {
    prime_accessibility(hwnd_raw);
    let uia = create_uia()?;
    let cache_req = build_cache_request(&uia)?;

    let (origin_x, origin_y, sx, sy) = if let Some(fs) = frame {
        (fs.origin_x, fs.origin_y, fs.scale_x.max(1e-6), fs.scale_y.max(1e-6))
    } else {
        let r = crate::capture::gdi::get_window_bounds(HWND(hwnd_raw as *mut _));
        (r.left, r.top, 1.0, 1.0)
    };

    unsafe {
        let root = uia
            .ElementFromHandleBuildCache(HWND(hwnd_raw as *mut _), &cache_req)
            .map_err(|e| format!("ElementFromHandleBuildCache failed: {e}"))?;
        let true_cond = uia
            .CreateTrueCondition()
            .map_err(|e| format!("CreateTrueCondition failed: {e}"))?;
        let arr = root
            .FindAllBuildCache(TreeScope_Subtree, &true_cond, &cache_req)
            .map_err(|e| format!("FindAllBuildCache failed: {e}"))?;
        let len = arr.Length().unwrap_or(0).max(0) as usize;

        let mut results = Vec::with_capacity(len.min(max_elements));
        let deadline = Instant::now() + Duration::from_millis(1800);

        for i in 0..len {
            if results.len() >= max_elements || (i % 64 == 0 && Instant::now() > deadline) {
                break;
            }
            let Ok(el) = arr.GetElement(i as i32) else {
                continue;
            };
            let rect = el.CachedBoundingRectangle().unwrap_or_default();
            let rw = rect.right - rect.left;
            let rh = rect.bottom - rect.top;
            if rw <= 0 || rh <= 0 {
                continue;
            }
            let offscreen = el.CachedIsOffscreen().map(|b| b.as_bool()).unwrap_or(false);
            let ct = el.CachedControlType().map(|c| c.0).unwrap_or(0);
            let name = el.CachedName().map(|b| b.to_string()).unwrap_or_default();
            let auto_id = el.CachedAutomationId().map(|b| b.to_string()).unwrap_or_default();
            let cls = el.CachedClassName().map(|b| b.to_string()).unwrap_or_default();
            let enabled = el.CachedIsEnabled().map(|b| b.as_bool()).unwrap_or(true);
            let focused = el.CachedHasKeyboardFocus().map(|b| b.as_bool()).unwrap_or(false);
            let focusable = el.CachedIsKeyboardFocusable().map(|b| b.as_bool()).unwrap_or(false);

            let interactive = is_interactive_control_type(ct) || focusable;
            if !interactive && name.is_empty() && results.len() > 20 {
                continue;
            }

            let mut patterns = Vec::new();
            let mut value = String::new();
            if let Ok(vp) = el.GetCachedPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId) {
                patterns.push("Value".to_string());
                if let Ok(v) = vp.CachedValue() {
                    value = v.to_string();
                }
            }
            if el.GetCachedPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId).is_ok() {
                patterns.push("Invoke".to_string());
            }
            if el.GetCachedPatternAs::<IUIAutomationTogglePattern>(UIA_TogglePatternId).is_ok() {
                patterns.push("Toggle".to_string());
            }
            if el.GetCachedPatternAs::<IUIAutomationSelectionItemPattern>(UIA_SelectionItemPatternId).is_ok() {
                patterns.push("SelectionItem".to_string());
            }
            if el.GetCachedPatternAs::<IUIAutomationExpandCollapsePattern>(UIA_ExpandCollapsePatternId).is_ok() {
                patterns.push("ExpandCollapse".to_string());
            }
            if el.GetCachedPatternAs::<IUIAutomationRangeValuePattern>(UIA_RangeValuePatternId).is_ok() {
                patterns.push("RangeValue".to_string());
            }
            if el.GetCachedPatternAs::<IUIAutomationScrollPattern>(UIA_ScrollPatternId).is_ok() {
                patterns.push("Scroll".to_string());
            }
            if el.GetCachedPatternAs::<IUIAutomationLegacyIAccessiblePattern>(UIA_LegacyIAccessiblePatternId).is_ok() {
                patterns.push("LegacyIAccessible".to_string());
            }
            if el.GetCachedPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId).is_ok() {
                patterns.push("Text".to_string());
            }

            let bx = ((rect.left - origin_x) as f64 / sx).round() as i32;
            let by = ((rect.top - origin_y) as f64 / sy).round() as i32;
            let bw = (rw as f64 / sx).round() as i32;
            let bh = (rh as f64 / sy).round() as i32;

            let idx = results.len() + 1;
            results.push(CachedUiElement {
                element_index: idx,
                hwnd: hwnd_raw,
                role: control_type_name(ct).to_string(),
                control_type_id: ct,
                name: name.chars().take(160).collect(),
                automation_id: auto_id.chars().take(80).collect(),
                class_name: cls.chars().take(80).collect(),
                value: value.chars().take(200).collect(),
                enabled,
                focused,
                focusable,
                offscreen,
                box_frame: [bx, by, bw, bh],
                screen_rect: [rect.left, rect.top, rect.right, rect.bottom],
                runtime_id: read_cached_runtime_id(&el),
                patterns,
            });
        }

        Ok(results)
    }
}

/// Resolve a live `IUIAutomationElement` from a cached entry with batched single-IPC cache & drift check!
fn resolve_live_element(
    uia: &IUIAutomation,
    cached: &CachedUiElement,
) -> Result<(IUIAutomationElement, bool), String> {
    unsafe {
        let cx = (cached.screen_rect[0] + cached.screen_rect[2]) / 2;
        let cy = (cached.screen_rect[1] + cached.screen_rect[3]) / 2;
        if let Ok(el) = uia.ElementFromPoint(POINT { x: cx, y: cy }) {
            let rid = read_runtime_id(&el);
            let live_name = el.CurrentName().map(|b| b.to_string()).unwrap_or_default();
            let live_ct = el.CurrentControlType().map(|c| c.0).unwrap_or(0);
            let exact = (!cached.runtime_id.is_empty() && rid == cached.runtime_id)
                || (live_ct == cached.control_type_id && names_match_cached(&live_name, &cached.name));
            if exact {
                return Ok((el, false));
            }
        }

        // Batched single-IPC fallback search inside hwnd (zero per-element live IPC storm!)
        let req = uia
            .CreateCacheRequest()
            .map_err(|e| format!("CreateCacheRequest: {e}"))?;
        let _ = req.AddProperty(UIA_RuntimeIdPropertyId);
        let _ = req.AddProperty(UIA_ControlTypePropertyId);
        let _ = req.AddProperty(UIA_NamePropertyId);
        let _ = req.AddProperty(UIA_BoundingRectanglePropertyId);

        let root = uia
            .ElementFromHandleBuildCache(HWND(cached.hwnd as *mut _), &req)
            .map_err(|e| format!("ElementFromHandleBuildCache failed: {e}"))?;
        let cond = uia
            .CreateTrueCondition()
            .map_err(|e| format!("CreateTrueCondition: {e}"))?;
        let all = root
            .FindAllBuildCache(TreeScope_Subtree, &cond, &req)
            .map_err(|e| format!("FindAllBuildCache: {e}"))?;
        let len = all.Length().unwrap_or(0).min(1200);
        let deadline = Instant::now() + Duration::from_millis(1500);
        for i in 0..len {
            if i % 64 == 0 && Instant::now() > deadline {
                break;
            }
            if let Ok(el) = all.GetElement(i) {
                let rid = read_cached_runtime_id(&el);
                if !cached.runtime_id.is_empty() && rid == cached.runtime_id {
                    let nr = el.CachedBoundingRectangle().unwrap_or_default();
                    let moved = (nr.left - cached.screen_rect[0]).abs() > 16
                        || (nr.top - cached.screen_rect[1]).abs() > 16;
                    return Ok((el, moved));
                }
                let live_ct = el.CachedControlType().map(|c| c.0).unwrap_or(0);
                let live_name = el.CachedName().map(|b| b.to_string()).unwrap_or_default();
                if live_ct == cached.control_type_id
                    && !cached.name.is_empty()
                    && names_match_cached(&live_name, &cached.name)
                {
                    let nr = el.CachedBoundingRectangle().unwrap_or_default();
                    let moved = (nr.left - cached.screen_rect[0]).abs() > 16
                        || (nr.top - cached.screen_rect[1]).abs() > 16;
                    return Ok((el, moved));
                }
            }
        }
        Err(format!("Element #{} ('{}') not found in live UIA tree", cached.element_index, cached.name))
    }
}

/// Rung 1 UIA Click supporting ALL Claude UIA patterns (Invoke, Toggle, SelectionItem, ExpandCollapse,
/// LegacyIAccessible.DoDefaultAction, ShowContextMenu for right-click) + post-action stateAfter readback!
pub fn rung1_click_element(
    cached: &CachedUiElement,
    button: &str,
) -> Result<Value, String> {
    if button.eq_ignore_ascii_case("middle") {
        return Err("UIA Rung 1 does not support middle-click; falling back to Rung 2".to_string());
    }
    let uia = create_uia()?;
    let (el, drifted) = resolve_live_element(&uia, cached)?;

    unsafe {
        if button.eq_ignore_ascii_case("right") {
            if let Ok(el3) = el.cast::<IUIAutomationElement3>() {
                if el3.ShowContextMenu().is_ok() {
                    return Ok(json!({ "method": "uia:ShowContextMenu", "drifted": drifted }));
                }
            }
            return Err("ShowContextMenu not supported".to_string());
        }

        if let Ok(inv) = el.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId) {
            inv.Invoke().map_err(|e| format!("Invoke failed: {e}"))?;
            return Ok(json!({ "method": "uia:InvokePattern", "drifted": drifted }));
        }
        if let Ok(tog) = el.GetCurrentPatternAs::<IUIAutomationTogglePattern>(UIA_TogglePatternId) {
            tog.Toggle().map_err(|e| format!("Toggle failed: {e}"))?;
            let state_after = tog.CurrentToggleState().ok().map(|s| match s {
                x if x == ToggleState_On => "on",
                x if x == ToggleState_Off => "off",
                x if x == ToggleState_Indeterminate => "indeterminate",
                _ => "unknown",
            });
            return Ok(json!({ "method": "uia:TogglePattern", "stateAfter": state_after, "drifted": drifted }));
        }
        if let Ok(sel) = el.GetCurrentPatternAs::<IUIAutomationSelectionItemPattern>(UIA_SelectionItemPatternId) {
            sel.Select().map_err(|e| format!("Select failed: {e}"))?;
            let selected = sel.CurrentIsSelected().map(|b| b.as_bool()).unwrap_or(true);
            return Ok(json!({ "method": "uia:SelectionItemPattern", "stateAfter": selected, "drifted": drifted }));
        }
        if let Ok(ec) = el.GetCurrentPatternAs::<IUIAutomationExpandCollapsePattern>(UIA_ExpandCollapsePatternId) {
            let cur = ec.CurrentExpandCollapseState().unwrap_or(ExpandCollapseState_Collapsed);
            if cur == ExpandCollapseState_Expanded {
                ec.Collapse().map_err(|e| format!("Collapse failed: {e}"))?;
            } else {
                ec.Expand().map_err(|e| format!("Expand failed: {e}"))?;
            }
            let after = ec.CurrentExpandCollapseState().ok().map(|s| format!("{:?}", s));
            return Ok(json!({ "method": "uia:ExpandCollapsePattern", "stateAfter": after, "drifted": drifted }));
        }
        if let Ok(leg) = el.GetCurrentPatternAs::<IUIAutomationLegacyIAccessiblePattern>(UIA_LegacyIAccessiblePatternId) {
            leg.DoDefaultAction().map_err(|e| format!("LegacyIAccessible.DoDefaultAction failed: {e}"))?;
            return Ok(json!({ "method": "uia:LegacyIAccessiblePattern", "drifted": drifted }));
        }
    }

    Err("No interactive UIA pattern available on element".to_string())
}

/// Rung 1 UIA Type: ValuePattern.SetValue + RangeValuePattern.SetValue (for sliders/spinners) + readback!
pub fn rung1_set_value(cached: &CachedUiElement, text: &str, replace: bool) -> Result<Value, String> {
    let uia = create_uia()?;
    let (el, drifted) = resolve_live_element(&uia, cached)?;

    unsafe {
        if let Ok(vp) = el.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId) {
            let readonly = vp.CurrentIsReadOnly().map(|b| b.as_bool()).unwrap_or(false);
            if !readonly {
                let target_text = if replace {
                    text.to_string()
                } else {
                    let prev = vp.CurrentValue().map(|b| b.to_string()).unwrap_or_default();
                    format!("{}{}", prev, text)
                };
                vp.SetValue(&BSTR::from(&target_text))
                    .map_err(|e| format!("ValuePattern.SetValue failed: {e}"))?;
                let after = vp.CurrentValue().map(|b| b.to_string()).unwrap_or_default();
                return Ok(json!({
                    "method": "uia:ValuePattern",
                    "stateAfter": after.chars().take(120).collect::<String>(),
                    "drifted": drifted
                }));
            }
        }
        if let Ok(num) = text.trim().parse::<f64>() {
            if let Ok(rp) = el.GetCurrentPatternAs::<IUIAutomationRangeValuePattern>(UIA_RangeValuePatternId) {
                let ro = rp.CurrentIsReadOnly().map(|b| b.as_bool()).unwrap_or(false);
                if !ro {
                    let min_v = rp.CurrentMinimum().unwrap_or(f64::NEG_INFINITY);
                    let max_v = rp.CurrentMaximum().unwrap_or(f64::INFINITY);
                    let clamped = num.clamp(min_v, max_v);
                    rp.SetValue(clamped).map_err(|e| format!("RangeValuePattern.SetValue failed: {e}"))?;
                    let after = rp.CurrentValue().unwrap_or(clamped);
                    return Ok(json!({ "method": "uia:RangeValuePattern", "stateAfter": after, "drifted": drifted }));
                }
            }
        }
    }
    Err("Element does not support writable ValuePattern or RangeValuePattern".to_string())
}

/// Rung 1 UIA ScrollPattern
pub fn rung1_scroll(cached: &CachedUiElement, direction: &str, amount: i32) -> Result<Value, String> {
    let uia = create_uia()?;
    let (el, _) = resolve_live_element(&uia, cached)?;
    unsafe {
        let sp = el
            .GetCurrentPatternAs::<IUIAutomationScrollPattern>(UIA_ScrollPatternId)
            .map_err(|e| format!("ScrollPattern unsupported: {e}"))?;
        let vert = matches!(direction, "up" | "down");
        if vert {
            if !sp.CurrentVerticallyScrollable().map(|b| b.as_bool()).unwrap_or(true) {
                return Err("Element is not vertically scrollable".to_string());
            }
        } else if !sp.CurrentHorizontallyScrollable().map(|b| b.as_bool()).unwrap_or(true) {
            return Err("Element is not horizontally scrollable".to_string());
        }
        let ticks = amount.clamp(1, 10);
        let (h, v) = match direction {
            "up" => (ScrollAmount_NoAmount, if ticks > 3 { ScrollAmount_LargeDecrement } else { ScrollAmount_SmallDecrement }),
            "down" => (ScrollAmount_NoAmount, if ticks > 3 { ScrollAmount_LargeIncrement } else { ScrollAmount_SmallIncrement }),
            "left" => (ScrollAmount_SmallDecrement, ScrollAmount_NoAmount),
            "right" => (ScrollAmount_SmallIncrement, ScrollAmount_NoAmount),
            _ => return Err(format!("Unknown scroll direction: {}", direction)),
        };
        for _ in 0..ticks.min(5) {
            sp.Scroll(h, v).map_err(|e| format!("ScrollPattern.Scroll failed: {e}"))?;
        }
        Ok(json!({ "method": "uia:ScrollPattern", "scrolled": true, "background": true, "direction": direction, "amount": amount }))
    }
}

/// Rung 1 UIA Element Focus (exact Claude `app_focus` semantics: focuses element without raising window)
pub fn rung1_focus_element(cached: &CachedUiElement) -> Result<Value, String> {
    let uia = create_uia()?;
    let (el, drifted) = resolve_live_element(&uia, cached)?;
    unsafe {
        el.SetFocus().map_err(|e| format!("SetFocus failed: {e}"))?;
    }
    Ok(json!({ "method": "uia:SetFocus", "element_index": cached.element_index, "name": cached.name, "drifted": drifted }))
}

/// Rung 1 UIA Read Element: reads Value, TextPattern (visible ranges up to max_chars), Toggle, RangeValue,
/// ExpandCollapse, SelectionItem, LegacyIAccessible, Window!
pub fn read_element_details(cached: &CachedUiElement, max_chars: usize) -> Result<Value, String> {
    let uia = create_uia()?;
    let (el, drifted) = resolve_live_element(&uia, cached)?;
    let max_c = max_chars.clamp(100, 32000) as i32;

    let mut out = HashMap::<String, Value>::new();
    out.insert("element_index".into(), json!(cached.element_index));
    out.insert("drifted".into(), json!(drifted));

    unsafe {
        let name = el.CurrentName().map(|b| b.to_string()).unwrap_or_default();
        let ct = el.CurrentControlType().map(|c| c.0).unwrap_or(0);
        let enabled = el.CurrentIsEnabled().map(|b| b.as_bool()).unwrap_or(true);
        let focused = el.CurrentHasKeyboardFocus().map(|b| b.as_bool()).unwrap_or(false);
        let rect = el.CurrentBoundingRectangle().unwrap_or_default();
        out.insert("name".into(), json!(name));
        out.insert("role".into(), json!(control_type_name(ct)));
        out.insert("enabled".into(), json!(enabled));
        out.insert("focused".into(), json!(focused));
        out.insert("screenRect".into(), json!([rect.left, rect.top, rect.right, rect.bottom]));

        if let Ok(vp) = el.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId) {
            if let Ok(v) = vp.CurrentValue() {
                out.insert("value".into(), json!(v.to_string().chars().take(max_c as usize).collect::<String>()));
            }
        }
        if let Ok(tp) = el.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId) {
            if let Ok(doc) = tp.DocumentRange() {
                if let Ok(txt) = doc.GetText(max_c) {
                    out.insert("text".into(), json!(txt.to_string()));
                }
            }
        }
        if let Ok(tog) = el.GetCurrentPatternAs::<IUIAutomationTogglePattern>(UIA_TogglePatternId) {
            if let Ok(ts) = tog.CurrentToggleState() {
                let s = match ts {
                    x if x == ToggleState_On => "on",
                    x if x == ToggleState_Off => "off",
                    x if x == ToggleState_Indeterminate => "indeterminate",
                    _ => "unknown",
                };
                out.insert("toggleState".into(), json!(s));
            }
        }
        if let Ok(rp) = el.GetCurrentPatternAs::<IUIAutomationRangeValuePattern>(UIA_RangeValuePatternId) {
            out.insert("rangeValue".into(), json!({
                "value": rp.CurrentValue().unwrap_or(0.0),
                "min": rp.CurrentMinimum().unwrap_or(0.0),
                "max": rp.CurrentMaximum().unwrap_or(100.0)
            }));
        }
        if let Ok(ec) = el.GetCurrentPatternAs::<IUIAutomationExpandCollapsePattern>(UIA_ExpandCollapsePatternId) {
            if let Ok(st) = ec.CurrentExpandCollapseState() {
                out.insert("expandCollapseState".into(), json!(format!("{:?}", st)));
            }
        }
        if let Ok(leg) = el.GetCurrentPatternAs::<IUIAutomationLegacyIAccessiblePattern>(UIA_LegacyIAccessiblePatternId) {
            if let Ok(v) = leg.CurrentValue() {
                let vs = v.to_string();
                if !vs.is_empty() && !out.contains_key("value") {
                    out.insert("value".into(), json!(vs.chars().take(max_c as usize).collect::<String>()));
                }
            }
            if let Ok(da) = leg.CurrentDefaultAction() {
                let s = da.to_string();
                if !s.is_empty() {
                    out.insert("defaultAction".into(), json!(s));
                }
            }
        }
        if let Ok(wp) = el.GetCurrentPatternAs::<IUIAutomationWindowPattern>(UIA_WindowPatternId) {
            out.insert("canMaximize".into(), json!(wp.CurrentCanMaximize().map(|b| b.as_bool()).unwrap_or(false)));
            out.insert("canMinimize".into(), json!(wp.CurrentCanMinimize().map(|b| b.as_bool()).unwrap_or(false)));
        }
    }

    Ok(Value::Object(out.into_iter().collect()))
}

pub fn get_focused_control() -> Result<Value, String> {
    let uia = create_uia()?;
    unsafe {
        let el = uia
            .GetFocusedElement()
            .map_err(|e| format!("GetFocusedElement failed: {e}"))?;
        let name = el.CurrentName().map(|b| b.to_string()).unwrap_or_default();
        let ct = el.CurrentControlType().map(|c| c.0).unwrap_or(0);
        let pid = el.CurrentProcessId().unwrap_or(0);
        let cls = el.CurrentClassName().map(|b| b.to_string()).unwrap_or_default();
        let mut value = String::new();
        if let Ok(vp) = el.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId) {
            if let Ok(v) = vp.CurrentValue() {
                value = v.to_string().chars().take(200).collect();
            }
        }
        Ok(json!({
            "role": control_type_name(ct),
            "name": name,
            "className": cls,
            "pid": pid,
            "value": value
        }))
    }
}
