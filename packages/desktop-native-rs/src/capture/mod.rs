pub mod gdi;
pub mod image_ops;
pub mod wgc;

use crate::state::{DisplayInfo, RawImage};
use windows::Win32::Foundation::{BOOL, HWND, LPARAM, RECT};
use windows::Win32::Graphics::Gdi::{
    EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFOEXW,
};
use windows::Win32::UI::WindowsAndMessaging::GetWindowRect;

const MONITORINFOF_PRIMARY: u32 = 0x00000001;

pub fn enumerate_displays(active_index: usize) -> Vec<DisplayInfo> {
    struct Ctx {
        out: Vec<DisplayInfo>,
    }
    unsafe extern "system" fn cb(hmon: HMONITOR, _: HDC, _: *mut RECT, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut Ctx);
        let mut info = MONITORINFOEXW::default();
        info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
        if GetMonitorInfoW(hmon, &mut info.monitorInfo as *mut _ as *mut _).as_bool() {
            let r = info.monitorInfo.rcMonitor;
            let end = info.szDevice.iter().position(|&c| c == 0).unwrap_or(info.szDevice.len());
            let name = String::from_utf16_lossy(&info.szDevice[..end]);
            let idx = ctx.out.len();
            ctx.out.push(DisplayInfo {
                index: idx,
                name,
                primary: (info.monitorInfo.dwFlags & MONITORINFOF_PRIMARY) != 0,
                active: false,
                x: r.left,
                y: r.top,
                width: r.right - r.left,
                height: r.bottom - r.top,
                hmonitor: hmon.0 as isize,
            });
        }
        BOOL(1)
    }

    let mut ctx = Ctx { out: Vec::new() };
    unsafe {
        let _ = EnumDisplayMonitors(None, None, Some(cb), LPARAM(&mut ctx as *mut Ctx as isize));
    }
    // Primary monitor always index 0, then sorted by (x, y)
    ctx.out.sort_by(|a, b| {
        b.primary
            .cmp(&a.primary)
            .then_with(|| a.x.cmp(&b.x))
            .then_with(|| a.y.cmp(&b.y))
    });
    for (idx, d) in ctx.out.iter_mut().enumerate() {
        d.index = idx;
    }
    let eff_idx = if active_index < ctx.out.len() { active_index } else { 0 };
    if let Some(d) = ctx.out.get_mut(eff_idx) {
        d.active = true;
    }
    ctx.out
}

/// Capture full monitor: WGC first (Direct3D11CaptureFramePool), automatic BitBlt (DwmFlush+GdiFlush) fallback
pub fn capture_display(display: &DisplayInfo) -> Result<(RawImage, &'static str), String> {
    if display.hmonitor != 0 {
        if let Ok(img) = wgc::capture_monitor_wgc(display.hmonitor, 600) {
            if !gdi::is_likely_blank(&img) && img.width > 0 && img.height > 0 {
                return Ok((img, "wgc"));
            }
        }
    }
    let img = gdi::capture_screen_rect_bitblt(display.x, display.y, display.width, display.height)?;
    Ok((img, "bitblt"))
}

/// Capture single window: WGC first (with IsBorderRequired=false + IncludeSecondaryWindows=true),
/// automatic DPI-aligned PrintWindow + owned-popup compositing fallback!
pub fn capture_window(hwnd: isize) -> Result<(RawImage, RECT, &'static str, usize), String> {
    let h = HWND(hwnd as *mut _);
    let ext_bounds = gdi::get_window_bounds(h);
    let mut win_rect = ext_bounds;
    unsafe {
        let _ = GetWindowRect(h, &mut win_rect);
    }

    // Try hardware WGC first (captures DirectX/UWP/Win11 24H2 secondary windows natively)
    if let Ok(img) = wgc::capture_window_wgc(hwnd, 450) {
        if !gdi::is_likely_blank(&img) && img.width >= 8 && img.height >= 8 {
            let wr_w = (win_rect.right - win_rect.left).max(0) as u32;
            let wr_h = (win_rect.bottom - win_rect.top).max(0) as u32;
            let ext_w = (ext_bounds.right - ext_bounds.left).max(0) as u32;
            let ext_h = (ext_bounds.bottom - ext_bounds.top).max(0) as u32;

            // WGC captures GetWindowRect (including invisible ~7px Win10/11 DWM resize borders).
            // Crop cleanly to DWMWA_EXTENDED_FRAME_BOUNDS when WGC matches GetWindowRect so
            // captured pixels and origin_x/origin_y align 1:1 with zero 7px coordinate offset!
            if img.width == wr_w && img.height == wr_h && ext_w >= 8 && ext_h >= 8 {
                let dx = (ext_bounds.left - win_rect.left).max(0) as u32;
                let dy = (ext_bounds.top - win_rect.top).max(0) as u32;
                if dx + ext_w <= img.width && dy + ext_h <= img.height && (dx > 0 || dy > 0 || ext_w < img.width || ext_h < img.height) {
                    let cropped = image_ops::crop_rgb(&img, dx, dy, ext_w, ext_h);
                    if cropped.width == ext_w && cropped.height == ext_h {
                        return Ok((cropped, ext_bounds, "wgc", 0));
                    }
                }
            }

            // If WGC already matched extended bounds, return ext_bounds; otherwise anchor to win_rect + actual texture size
            let aligned_rect = if img.width == ext_w && img.height == ext_h {
                ext_bounds
            } else {
                RECT {
                    left: win_rect.left,
                    top: win_rect.top,
                    right: win_rect.left + img.width as i32,
                    bottom: win_rect.top + img.height as i32,
                }
            };
            return Ok((img, aligned_rect, "wgc", 0));
        }
    }

    // Fallback to DPI-aligned PrintWindow(PW_RENDERFULLCONTENT) + owned popup compositing
    let (img, union_rect, popups) = gdi::capture_window_print_window(hwnd)?;
    Ok((img, union_rect, "print_window", popups))
}
