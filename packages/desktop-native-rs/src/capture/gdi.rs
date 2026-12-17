// GDI / PrintWindow Fallback + Owned Popup Compositing + DwmFlush/GdiFlush BitBlt
// Exact Claude `0x73f750` (PrintWindow) & `0x7b0110` (BitBlt) Windows API parity:
// - SetThreadDpiAwarenessContext(GetWindowDpiAwarenessContext(hwnd))
// - CreateDIBSection zero-copy top-down 32bpp DIB
// - PrintWindow(hwnd, hdc, PW_RENDERFULLCONTENT)
// - Owned popup discovery (GW_OWNER / PopupWindowSiteBridge / #32768) + canvas growth + compositing
// - DwmFlush() + GdiFlush() + BitBlt(SRCCOPY | CAPTUREBLT)

use crate::capture::image_ops::bgra_to_rgb;
use crate::state::RawImage;
use std::ffi::c_void;
use windows::Win32::Foundation::{BOOL, HWND, LPARAM, RECT};
use windows::Win32::Graphics::Dwm::{DwmFlush, DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush, GetDC,
    ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, CAPTUREBLT, DIB_RGB_COLORS,
    SRCCOPY,
};
use windows::Win32::Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS};
use windows::Win32::UI::HiDpi::{GetWindowDpiAwarenessContext, SetThreadDpiAwarenessContext};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetClassNameW, GetWindow, GetWindowRect, GetWindowThreadProcessId,
    IsHungAppWindow, IsWindowVisible, GW_OWNER,
};

const PW_RENDERFULLCONTENT: u32 = 0x00000002;

pub fn get_window_bounds(hwnd: HWND) -> RECT {
    let mut r = RECT::default();
    unsafe {
        if DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            &mut r as *mut RECT as *mut c_void,
            std::mem::size_of::<RECT>() as u32,
        )
        .is_ok()
            && (r.right - r.left) > 0
            && (r.bottom - r.top) > 0
        {
            return r;
        }
        let _ = GetWindowRect(hwnd, &mut r);
    }
    r
}

pub fn get_class_name(hwnd: HWND) -> String {
    let mut buf = [0u16; 128];
    let len = unsafe { GetClassNameW(hwnd, &mut buf) };
    if len <= 0 {
        return String::new();
    }
    String::from_utf16_lossy(&buf[..len as usize])
}

/// Exact Claude `0x7b0110` BitBlt capture: DwmFlush + GdiFlush + CreateDIBSection + BitBlt(SRCCOPY|CAPTUREBLT)
pub fn capture_screen_rect_bitblt(x: i32, y: i32, w: i32, h: i32) -> Result<RawImage, String> {
    if w <= 0 || h <= 0 {
        return Err(format!("Invalid capture dimensions {}x{}", w, h));
    }
    unsafe {
        let _ = DwmFlush();
        let _ = GdiFlush();

        let hdc_screen = GetDC(HWND::default());
        if hdc_screen.is_invalid() {
            return Err("GetDC(NULL) failed".to_string());
        }
        let hdc_mem = CreateCompatibleDC(hdc_screen);
        if hdc_mem.is_invalid() {
            ReleaseDC(HWND::default(), hdc_screen);
            return Err("CreateCompatibleDC failed".to_string());
        }

        let mut bmi = BITMAPINFO::default();
        bmi.bmiHeader = BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w,
            biHeight: -h, // top-down DIB
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        };

        let mut bits: *mut c_void = std::ptr::null_mut();
        let hbm = CreateDIBSection(hdc_mem, &bmi, DIB_RGB_COLORS, &mut bits, None, 0)
            .map_err(|e| {
                let _ = DeleteDC(hdc_mem);
                ReleaseDC(HWND::default(), hdc_screen);
                format!("CreateDIBSection failed: {e}")
            })?;

        let old = SelectObject(hdc_mem, hbm);
        let blt_res = BitBlt(hdc_mem, 0, 0, w, h, hdc_screen, x, y, SRCCOPY | CAPTUREBLT);
        let _ = GdiFlush();

        let img = if blt_res.is_ok() && !bits.is_null() {
            let pitch = (w as usize) * 4;
            let slice = std::slice::from_raw_parts(bits as *const u8, pitch * (h as usize));
            Ok(bgra_to_rgb(slice, w as u32, h as u32, pitch))
        } else {
            Err("BitBlt failed".to_string())
        };

        SelectObject(hdc_mem, old);
        let _ = DeleteObject(hbm);
        let _ = DeleteDC(hdc_mem);
        ReleaseDC(HWND::default(), hdc_screen);
        img
    }
}

fn find_owned_popups(owner: HWND, owner_pid: u32, owner_rect: RECT) -> Vec<(HWND, RECT)> {
    struct Ctx {
        owner: HWND,
        owner_pid: u32,
        owner_rect: RECT,
        out: Vec<(HWND, RECT)>,
    }
    unsafe extern "system" fn cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut Ctx);
        if hwnd == ctx.owner || !IsWindowVisible(hwnd).as_bool() || IsHungAppWindow(hwnd).as_bool() {
            return BOOL(1);
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid != ctx.owner_pid {
            return BOOL(1);
        }
        let gw_owner = GetWindow(hwnd, GW_OWNER).unwrap_or_default();
        let cls = get_class_name(hwnd);
        let is_popup = gw_owner == ctx.owner
            || cls == "#32768"
            || cls.contains("Popup")
            || cls.contains("DropDown")
            || cls.contains("PopupWindowSiteBridge");
        if is_popup {
            let mut r = RECT::default();
            if GetWindowRect(hwnd, &mut r).is_ok() {
                let pw = r.right - r.left;
                let ph = r.bottom - r.top;
                // Guard against offscreen/minimized helper popups at -32000 causing multi-GB canvas growth
                let margin = 600;
                let near_owner = r.left > -20000
                    && r.top > -20000
                    && r.right >= ctx.owner_rect.left - margin
                    && r.left <= ctx.owner_rect.right + margin
                    && r.bottom >= ctx.owner_rect.top - margin
                    && r.top <= ctx.owner_rect.bottom + margin;
                if pw >= 16 && ph >= 16 && pw <= 4096 && ph <= 4096 && near_owner {
                    ctx.out.push((hwnd, r));
                }
            }
        }
        BOOL(1)
    }

    let mut ctx = Ctx {
        owner,
        owner_pid,
        owner_rect,
        out: Vec::new(),
    };
    unsafe {
        let _ = EnumWindows(Some(cb), LPARAM(&mut ctx as *mut Ctx as isize));
    }
    ctx.out
}

fn capture_single_hwnd_dib(hwnd: HWND, w: i32, h: i32) -> Result<RawImage, String> {
    if w <= 0 || h <= 0 || w > 8192 || h > 8192 {
        return Err(format!("Invalid window capture dimensions {}x{}", w, h));
    }
    unsafe {
        if IsHungAppWindow(hwnd).as_bool() {
            return Err("Target window is hung; skipping PrintWindow to avoid blocking".to_string());
        }
        let hdc_screen = GetDC(HWND::default());
        if hdc_screen.is_invalid() {
            return Err("GetDC(NULL) failed".to_string());
        }
        let hdc_mem = CreateCompatibleDC(hdc_screen);
        if hdc_mem.is_invalid() {
            ReleaseDC(HWND::default(), hdc_screen);
            return Err("CreateCompatibleDC failed".to_string());
        }

        let mut bmi = BITMAPINFO::default();
        bmi.bmiHeader = BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w,
            biHeight: -h,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        };

        let mut bits: *mut c_void = std::ptr::null_mut();
        let hbm = CreateDIBSection(hdc_mem, &bmi, DIB_RGB_COLORS, &mut bits, None, 0)
            .map_err(|e| {
                let _ = DeleteDC(hdc_mem);
                ReleaseDC(HWND::default(), hdc_screen);
                format!("CreateDIBSection failed: {e}")
            })?;

        let old = SelectObject(hdc_mem, hbm);
        let mut ok = PrintWindow(hwnd, hdc_mem, PRINT_WINDOW_FLAGS(PW_RENDERFULLCONTENT)).as_bool();
        if !ok {
            ok = PrintWindow(hwnd, hdc_mem, PRINT_WINDOW_FLAGS(0)).as_bool();
        }
        let _ = GdiFlush();

        let img = if ok && !bits.is_null() {
            let pitch = (w as usize) * 4;
            let slice = std::slice::from_raw_parts(bits as *const u8, pitch * (h as usize));
            Ok(bgra_to_rgb(slice, w as u32, h as u32, pitch))
        } else {
            Err("PrintWindow returned false".to_string())
        };

        SelectObject(hdc_mem, old);
        let _ = DeleteObject(hbm);
        let _ = DeleteDC(hdc_mem);
        ReleaseDC(HWND::default(), hdc_screen);
        img
    }
}

/// Exact Claude `0x73f750` DPI-aligned PrintWindow + owned popup canvas growth & compositing
pub fn capture_window_print_window(hwnd_raw: isize) -> Result<(RawImage, RECT, usize), String> {
    let hwnd = HWND(hwnd_raw as *mut _);
    unsafe {
        let target_dpi = GetWindowDpiAwarenessContext(hwnd);
        let prev_dpi = if !target_dpi.0.is_null() {
            Some(SetThreadDpiAwarenessContext(target_dpi))
        } else {
            None
        };

        let result = (|| -> Result<(RawImage, RECT, usize), String> {
            let mut wr = RECT::default();
            GetWindowRect(hwnd, &mut wr)
                .map_err(|e| format!("GetWindowRect failed for hwnd {}: {e}", hwnd_raw))?;
            let w = wr.right - wr.left;
            let h = wr.bottom - wr.top;
            if w <= 0 || h <= 0 {
                return Err(format!("Window {} has empty bounds {}x{}", hwnd_raw, w, h));
            }

            let base = capture_single_hwnd_dib(hwnd, w, h)?;

            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            let popups = find_owned_popups(hwnd, pid, wr);
            if popups.is_empty() {
                return Ok((base, wr, 0));
            }

            // Compute union bounding box (exact Claude `canvas_grown_for_popups`!) with OOM cap
            let mut union = wr;
            for &(_, pr) in &popups {
                union.left = union.left.min(pr.left);
                union.top = union.top.min(pr.top);
                union.right = union.right.max(pr.right);
                union.bottom = union.bottom.max(pr.bottom);
            }
            let uw = (union.right - union.left).max(1) as usize;
            let uh = (union.bottom - union.top).max(1) as usize;
            if uw > 8192 || uh > 8192 {
                return Ok((base, wr, 0));
            }
            let Some(buf_len) = uw.checked_mul(uh).and_then(|v| v.checked_mul(3)) else {
                return Ok((base, wr, 0));
            };
            let mut canvas = RawImage {
                width: uw as u32,
                height: uh as u32,
                rgb: vec![0u8; buf_len],
            };

            blit_rgb(&mut canvas, &base, wr.left - union.left, wr.top - union.top);
            let mut composited = 0usize;
            for &(phwnd, pr) in &popups {
                let pw = (pr.right - pr.left).max(1);
                let ph = (pr.bottom - pr.top).max(1);
                if let Ok(pimg) = capture_single_hwnd_dib(phwnd, pw, ph) {
                    blit_rgb(&mut canvas, &pimg, pr.left - union.left, pr.top - union.top);
                    composited += 1;
                }
            }
            Ok((canvas, union, composited))
        })();

        if let Some(prev) = prev_dpi {
            if !prev.0.is_null() {
                SetThreadDpiAwarenessContext(prev);
            }
        }
        result
    }
}

fn blit_rgb(dst: &mut RawImage, src: &RawImage, dx: i32, dy: i32) {
    let dw = dst.width as i32;
    let dh = dst.height as i32;
    let sw = src.width as i32;
    let sh = src.height as i32;
    for sy in 0..sh {
        let ty = dy + sy;
        if ty < 0 || ty >= dh {
            continue;
        }
        let sx_start = (-dx).max(0);
        let sx_end = (dw - dx).min(sw);
        if sx_end <= sx_start {
            continue;
        }
        let count = (sx_end - sx_start) as usize * 3;
        let si = ((sy as usize) * (src.width as usize) + (sx_start as usize)) * 3;
        let di = ((ty as usize) * (dst.width as usize) + ((dx + sx_start) as usize)) * 3;
        dst.rgb[di..di + count].copy_from_slice(&src.rgb[si..si + count]);
    }
}

/// Check if an image is effectively all-black (mean RGB brightness < 1.0 across all 3 channels)
pub fn is_likely_blank(img: &RawImage) -> bool {
    let px_count = img.rgb.len() / 3;
    if px_count == 0 {
        return true;
    }
    let px_step = (px_count / 1000).max(1);
    let mut sum = 0u64;
    let mut n = 0u64;
    let mut px = 0usize;
    while px < px_count {
        let i = px * 3;
        sum += img.rgb[i] as u64 + img.rgb[i + 1] as u64 + img.rgb[i + 2] as u64;
        n += 1;
        px += px_step;
    }
    n > 0 && sum < n * 3
}
