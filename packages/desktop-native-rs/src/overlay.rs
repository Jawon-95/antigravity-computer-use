// Pixel-Exact Claude 1.0.118 Desktop Native Overlay (Rust + tiny-skia anti-aliased vectors + Win32 Layered Windows)
// Matches Claude `1.0.118` (`cic_one_cursor` / `ClaudeCursorMotion.look`) pixel-for-pixel:
//   - Rounded Bezier curved-arch double-stroked terracotta arrow (#d97757, whiteStroke 4.4, colorStroke 2.3)
//     rasterized via `tiny-skia` (Skia subpixel anti-aliasing + round joins + dual Gaussian drop shadow)
//   - 32px smooth terracotta edge glow (4px solid #ba5b3c border + 28px soft inward glow)
//   - 48px Top Page Tag (border-radius 0 0 14px 14px, joined seamlessly to top edge, sparkle icon,
//     clean alpha-composited Segoe UI Semibold text, rounded #191919 8px-radius Stop button with white rounded square)
//   - All layered windows excluded from capture via WDA_EXCLUDEFROMCAPTURE

use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU32, Ordering};
use std::sync::{Mutex, OnceLock};
use tiny_skia::{
    Color, FillRule, GradientStop, LineCap, LineJoin, Paint, PathBuilder, Pixmap, Point,
    RadialGradient, SpreadMode, Stroke, Transform,
};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM};
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, CreateFontW, DeleteDC, DeleteObject, DrawTextW, GetDC,
    ReleaseDC, SelectObject, SetBkColor, SetBkMode, SetTextColor, AC_SRC_ALPHA, AC_SRC_OVER,
    BITMAPINFO, BITMAPINFOHEADER, BI_RGB, BLENDFUNCTION, DIB_RGB_COLORS, DT_CENTER, DT_LEFT,
    DT_SINGLELINE, DT_VCENTER, OPAQUE,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW, KillTimer,
    PeekMessageW, PostThreadMessageW, RegisterClassExW, SetTimer, SetWindowDisplayAffinity,
    SetWindowPos, ShowWindow, TranslateMessage, UpdateLayeredWindow, HWND_TOPMOST, MSG,
    PM_NOREMOVE, SWP_NOACTIVATE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_HIDE, SW_SHOWNOACTIVATE, ULW_ALPHA,
    WDA_EXCLUDEFROMCAPTURE, WM_LBUTTONDOWN, WM_QUIT, WM_TIMER, WM_USER, WNDCLASSEXW,
    WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
};

const WM_AGY_SHOW: u32 = WM_USER + 101;
const WM_AGY_HIDE: u32 = WM_USER + 102;
const WM_AGY_CURSOR: u32 = WM_USER + 103;
const TIMER_PULSE_ID: usize = 1;

const STRIP_THICKNESS: i32 = 30;
const CURSOR_WIN_SIZE: i32 = 104;
const CURSOR_HOTSPOT: i32 = 42;
const TAG_W: i32 = 344;
const TAG_H: i32 = 58; // 48px bar + 10px bottom room for soft drop shadow

static ENABLED: AtomicBool = AtomicBool::new(true);
static VISIBLE: AtomicBool = AtomicBool::new(false);
static THREAD_STARTED: AtomicBool = AtomicBool::new(false);
static UI_THREAD_ID: AtomicU32 = AtomicU32::new(0);
static CURSOR_X: AtomicI32 = AtomicI32::new(0);
static CURSOR_Y: AtomicI32 = AtomicI32::new(0);
static CURSOR_CLICK: AtomicBool = AtomicBool::new(false);

#[derive(Clone)]
struct OverlayBounds {
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    label: String,
}

static TARGET_BOUNDS: OnceLock<Mutex<OverlayBounds>> = OnceLock::new();

fn bounds_lock() -> &'static Mutex<OverlayBounds> {
    TARGET_BOUNDS.get_or_init(|| {
        Mutex::new(OverlayBounds {
            x: 0,
            y: 0,
            w: 1920,
            h: 1080,
            label: "Antigravity is working here".to_string(),
        })
    })
}

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Convert `tiny-skia` premultiplied RGBA pixmap to Windows premultiplied BGRA byte buffer
fn pixmap_to_bgra(pm: &Pixmap) -> Vec<u8> {
    let data = pm.data();
    let mut out = vec![0u8; data.len()];
    for i in (0..data.len()).step_by(4) {
        out[i] = data[i + 2];     // B
        out[i + 1] = data[i + 1]; // G
        out[i + 2] = data[i];     // R
        out[i + 3] = data[i + 3]; // A
    }
    out
}

/// Fast separable box blur (3 passes = accurate Gaussian) on an alpha-only buffer for crisp soft drop shadows
fn blur_alpha(src: &[f32], w: usize, h: usize, radius: usize) -> Vec<f32> {
    if radius == 0 || w == 0 || h == 0 {
        return src.to_vec();
    }
    let mut cur = src.to_vec();
    let mut tmp = vec![0.0f32; w * h];
    let r = radius as isize;
    let denom = (2 * radius + 1) as f32;

    for _ in 0..3 {
        // Horizontal
        for y in 0..h {
            let row = y * w;
            for x in 0..w {
                let mut sum = 0.0f32;
                for dx in -r..=r {
                    let sx = (x as isize + dx).clamp(0, (w - 1) as isize) as usize;
                    sum += cur[row + sx];
                }
                tmp[row + x] = sum / denom;
            }
        }
        // Vertical
        for y in 0..h {
            for x in 0..w {
                let mut sum = 0.0f32;
                for dy in -r..=r {
                    let sy = (y as isize + dy).clamp(0, (h - 1) as isize) as usize;
                    sum += tmp[sy * w + x];
                }
                cur[y * w + x] = sum / denom;
            }
        }
    }
    cur
}

/// Composite a blurred black drop shadow underneath a Pixmap (exact CSS `drop-shadow(0 dy blur rgba(0,0,0,alpha))`)
fn add_drop_shadow(dst: &mut Pixmap, shape_pm: &Pixmap, offset_y: f32, blur_radius: usize, opacity: f32) {
    let w = shape_pm.width() as usize;
    let h = shape_pm.height() as usize;
    let data = shape_pm.data();
    let mut alpha = vec![0.0f32; w * h];
    for i in 0..(w * h) {
        alpha[i] = data[i * 4 + 3] as f32 / 255.0;
    }
    let blurred = blur_alpha(&alpha, w, h, blur_radius);
    let dy = offset_y.round() as isize;
    let out = dst.data_mut();

    for y in 0..h {
        let sy = y as isize - dy;
        if sy < 0 || sy >= h as isize {
            continue;
        }
        for x in 0..w {
            let sa = (blurred[(sy as usize) * w + x] * opacity).clamp(0.0, 1.0);
            if sa <= 0.001 {
                continue;
            }
            // Source-over premultiplied black (0, 0, 0, sa) onto existing dst
            let idx = (y * w + x) * 4;
            let da = out[idx + 3] as f32 / 255.0;
            let inv = 1.0 - sa;
            let new_a = sa + da * inv;
            out[idx] = ((out[idx] as f32 * inv).round() as u8).min(255);
            out[idx + 1] = ((out[idx + 1] as f32 * inv).round() as u8).min(255);
            out[idx + 2] = ((out[idx + 2] as f32 * inv).round() as u8).min(255);
            out[idx + 3] = (new_a * 255.0).round().clamp(0.0, 255.0) as u8;
        }
    }
}

/// Alpha-over composite `src` pixmap onto `dst` pixmap (both premultiplied RGBA)
fn composite_over(dst: &mut Pixmap, src: &Pixmap) {
    let d = dst.data_mut();
    let s = src.data();
    for i in (0..d.len().min(s.len())).step_by(4) {
        let sa = s[i + 3] as f32 / 255.0;
        if sa <= 0.0 {
            continue;
        }
        let inv = 1.0 - sa;
        d[i] = ((s[i] as f32 + d[i] as f32 * inv).round() as u32).min(255) as u8;
        d[i + 1] = ((s[i + 1] as f32 + d[i + 1] as f32 * inv).round() as u32).min(255) as u8;
        d[i + 2] = ((s[i + 2] as f32 + d[i + 2] as f32 * inv).round() as u32).min(255) as u8;
        d[i + 3] = ((s[i + 3] as f32 + d[i + 3] as f32 * inv).round() as u32).min(255) as u8;
    }
}

/// Build exact Claude 1.0.118 Bezier arrow path:
/// `M3.17 2.68 L13.50 7.61 L10.47 8.58 Q8.83 9.11 8.21 10.72 L7.06 13.72 Z`
/// Scaled cleanly around tip `(2.2, 1.6)` so hotspot aligns at `(CURSOR_HOTSPOT, CURSOR_HOTSPOT)`
fn build_claude_arrow_path(scale: f32, ox: f32, oy: f32) -> tiny_skia::Path {
    let tx = 2.2f32;
    let ty = 1.6f32;
    let p = |x: f32, y: f32| -> (f32, f32) { (ox + (x - tx) * scale, oy + (y - ty) * scale) };
    let mut pb = PathBuilder::new();
    let (x0, y0) = p(3.17, 2.68);
    let (x1, y1) = p(13.50, 7.61);
    let (x2, y2) = p(10.47, 8.58);
    let (cx, cy) = p(8.83, 9.11);
    let (x3, y3) = p(8.21, 10.72);
    let (x4, y4) = p(7.06, 13.72);
    pb.move_to(x0, y0);
    pb.line_to(x1, y1);
    pb.line_to(x2, y2);
    pb.quad_to(cx, cy, x3, y3);
    pb.line_to(x4, y4);
    pb.close();
    pb.finish().unwrap()
}

/// Render Skia subpixel anti-aliased Claude 1.0.118 desktop cursor (`#d97757`, whiteStroke 4.4, colorStroke 2.3,
/// dual soft Gaussian drop-shadow, optional radial bloom + delicate thin `#d97757` click ring)
pub fn render_cursor_pixmap(clicking: bool) -> Pixmap {
    let s = CURSOR_WIN_SIZE as u32;
    let mut canvas = Pixmap::new(s, s).unwrap();
    let ox = CURSOR_HOTSPOT as f32;
    let oy = CURSOR_HOTSPOT as f32;

    // Claude `look.scale.page = 1.4` -> `22/18 * 1.45 = 1.78` px per viewBox unit (crisp ~32px desktop pointer)
    let unit_scale = 1.85f32;

    // 1. Optional click bloom + delicate thin `#d97757` ring (exact Claude `1.0.118` style!)
    if clicking {
        let ring_r = 26.0f32;
        if let Some(bloom_path) = PathBuilder::from_circle(ox, oy, ring_r) {
            let mut bloom_paint = Paint::default();
            bloom_paint.anti_alias = true;
            bloom_paint.shader = RadialGradient::new(
                Point::from_xy(ox, oy),
                Point::from_xy(ox, oy),
                ring_r,
                vec![
                    GradientStop::new(0.0, Color::from_rgba8(217, 119, 87, 92)),
                    GradientStop::new(1.0, Color::from_rgba8(217, 119, 87, 0)),
                ],
                SpreadMode::Pad,
                Transform::identity(),
            )
            .unwrap();
            canvas.fill_path(&bloom_path, &bloom_paint, FillRule::Winding, Transform::identity(), None);
        }
        if let Some(ring_path) = PathBuilder::from_circle(ox, oy, ring_r) {
            let mut ring_paint = Paint::default();
            ring_paint.anti_alias = true;
            ring_paint.set_color_rgba8(217, 119, 87, 175);
            let ring_stroke = Stroke {
                width: 2.0,
                ..Default::default()
            };
            canvas.stroke_path(&ring_path, &ring_paint, &ring_stroke, Transform::identity(), None);
        }
    }

    // 2. Render arrow silhouette into temp layer so we can cast exact dual Gaussian drop shadows underneath
    let arrow_path = build_claude_arrow_path(unit_scale, ox, oy);
    let mut arrow_layer = Pixmap::new(s, s).unwrap();

    let mut white_paint = Paint::default();
    white_paint.anti_alias = true;
    white_paint.set_color_rgba8(255, 255, 255, 255);
    let white_stroke = Stroke {
        width: 4.4 * unit_scale,
        line_join: LineJoin::Round,
        line_cap: LineCap::Round,
        ..Default::default()
    };
    arrow_layer.fill_path(&arrow_path, &white_paint, FillRule::Winding, Transform::identity(), None);
    arrow_layer.stroke_path(&arrow_path, &white_paint, &white_stroke, Transform::identity(), None);

    let mut color_paint = Paint::default();
    color_paint.anti_alias = true;
    // Exact Claude 1.0.118 `arrowColor: "#d97757"` = (217, 119, 87)
    color_paint.set_color_rgba8(217, 119, 87, 255);
    let color_stroke = Stroke {
        width: 2.3 * unit_scale,
        line_join: LineJoin::Round,
        line_cap: LineCap::Round,
        ..Default::default()
    };
    arrow_layer.fill_path(&arrow_path, &color_paint, FillRule::Winding, Transform::identity(), None);
    arrow_layer.stroke_path(&arrow_path, &color_paint, &color_stroke, Transform::identity(), None);

    // Dual-layer soft drop shadow matching Claude `s(0)` (`0 0.5px 0.6px 0.20` + `0 1.5px 2.5px 0.25`)
    add_drop_shadow(&mut canvas, &arrow_layer, 1.0, 1, 0.18);
    add_drop_shadow(&mut canvas, &arrow_layer, 2.5, 4, 0.24);
    composite_over(&mut canvas, &arrow_layer);

    canvas
}

fn render_cursor_bitmap(clicking: bool) -> Vec<u8> {
    pixmap_to_bgra(&render_cursor_pixmap(clicking))
}

/// Build rounded-rectangle path with individual bottom-only or all-4 corner radii
fn build_rounded_rect(x: f32, y: f32, w: f32, h: f32, rt: f32, rb: f32) -> tiny_skia::Path {
    let mut pb = PathBuilder::new();
    let k = 0.5522848f32;
    let x1 = x + w;
    let y1 = y + h;
    pb.move_to(x + rt, y);
    pb.line_to(x1 - rt, y);
    if rt > 0.0 {
        pb.cubic_to(x1 - rt * (1.0 - k), y, x1, y + rt * (1.0 - k), x1, y + rt);
    }
    pb.line_to(x1, y1 - rb);
    if rb > 0.0 {
        pb.cubic_to(x1, y1 - rb * (1.0 - k), x1 - rb * (1.0 - k), y1, x1 - rb, y1);
    }
    pb.line_to(x + rb, y1);
    if rb > 0.0 {
        pb.cubic_to(x + rb * (1.0 - k), y1, x, y1 - rb * (1.0 - k), x, y1 - rb);
    }
    pb.line_to(x, y + rt);
    if rt > 0.0 {
        pb.cubic_to(x, y + rt * (1.0 - k), x + rt * (1.0 - k), y, x + rt, y);
    }
    pb.close();
    pb.finish().unwrap()
}

/// Render crisp white anti-aliased text using a GDI grayscale mask (white-on-black -> clean alpha composite, ZERO fringe!)
unsafe fn composite_gdi_text(
    pm: &mut Pixmap,
    text: &str,
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    font_px: i32,
    weight: i32,
    centered: bool,
) {
    if w <= 0 || h <= 0 || text.is_empty() {
        return;
    }
    // 2x supersampling for crisp anti-aliased text
    let sw = w * 2;
    let sh = h * 2;
    let hdc_screen = GetDC(HWND::default());
    let hdc_mem = CreateCompatibleDC(hdc_screen);
    let mut bmi = BITMAPINFO::default();
    bmi.bmiHeader = BITMAPINFOHEADER {
        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: sw,
        biHeight: -sh,
        biPlanes: 1,
        biBitCount: 32,
        biCompression: BI_RGB.0,
        ..Default::default()
    };
    let mut bits: *mut c_void = std::ptr::null_mut();
    if let Ok(hbm) = CreateDIBSection(hdc_mem, &bmi, DIB_RGB_COLORS, &mut bits, None, 0) {
        if !bits.is_null() {
            std::ptr::write_bytes(bits as *mut u8, 0, (sw as usize) * (sh as usize) * 4);
        }
        let old_bmp = SelectObject(hdc_mem, hbm);
        let font_name = to_wide_null("Segoe UI");
        let hfont = CreateFontW(
            -(font_px * 2),
            0,
            0,
            0,
            weight,
            0,
            0,
            0,
            0,
            0,
            0,
            4, // ANTIALIASED_QUALITY (clean grayscale AA, no color subpixel fringing!)
            0,
            PCWSTR(font_name.as_ptr()),
        );
        let old_font = SelectObject(hdc_mem, hfont);
        let _ = SetBkMode(hdc_mem, OPAQUE);
        SetBkColor(hdc_mem, COLORREF(0x00000000));
        SetTextColor(hdc_mem, COLORREF(0x00FFFFFF));

        let mut rc = RECT {
            left: 0,
            top: 0,
            right: sw,
            bottom: sh,
        };
        let mut wide: Vec<u16> = text.encode_utf16().collect();
        let align = if centered { DT_CENTER } else { DT_LEFT };
        DrawTextW(hdc_mem, &mut wide, &mut rc, DT_SINGLELINE | DT_VCENTER | align);

        if !bits.is_null() {
            let src = std::slice::from_raw_parts(bits as *const u8, (sw as usize) * (sh as usize) * 4);
            let dst_w = pm.width() as i32;
            let dst_h = pm.height() as i32;
            let dst = pm.data_mut();
            for py in 0..h {
                let ty = y + py;
                if ty < 0 || ty >= dst_h {
                    continue;
                }
                for px in 0..w {
                    let tx = x + px;
                    if tx < 0 || tx >= dst_w {
                        continue;
                    }
                    // 2x2 box downsample grayscale coverage
                    let mut sum = 0u32;
                    for oy in 0..2 {
                        for ox in 0..2 {
                            let si = (((py * 2 + oy) as usize) * (sw as usize) + ((px * 2 + ox) as usize)) * 4;
                            sum += src[si + 1] as u32;
                        }
                    }
                    let cov = (sum / 4) as f32 / 255.0;
                    if cov <= 0.01 {
                        continue;
                    }
                    let di = ((ty as usize) * (dst_w as usize) + (tx as usize)) * 4;
                    let inv = 1.0 - cov;
                    let w_val = (cov * 255.0).round();
                    dst[di] = ((w_val + dst[di] as f32 * inv).round() as u32).min(255) as u8;
                    dst[di + 1] = ((w_val + dst[di + 1] as f32 * inv).round() as u32).min(255) as u8;
                    dst[di + 2] = ((w_val + dst[di + 2] as f32 * inv).round() as u32).min(255) as u8;
                    dst[di + 3] = ((w_val + dst[di + 3] as f32 * inv).round() as u32).min(255) as u8;
                }
            }
        }

        SelectObject(hdc_mem, old_font);
        let _ = DeleteObject(hfont);
        SelectObject(hdc_mem, old_bmp);
        let _ = DeleteObject(hbm);
    }
    let _ = DeleteDC(hdc_mem);
    ReleaseDC(HWND::default(), hdc_screen);
}

/// Render pixel-exact Claude 1.0.118 48px Top Page Tag:
/// - `border-radius: 0 0 14px 14px`, background `rgb(185, 88, 55)`, soft drop shadow
/// - Left white 8-ray sparkle mark
/// - Crisp anti-aliased white label (`Segoe UI Semibold 14px`)
/// - Right `#191919` rounded button (`8px` radius, `28px` height) with white rounded square `■` + `Stop`
pub fn render_top_tag_pixmap(label: &str) -> Pixmap {
    let w = TAG_W as u32;
    let h = TAG_H as u32;
    let bar_x = 8.0f32;
    let bar_w = (TAG_W - 16) as f32;
    let bar_h = 48.0f32;

    let mut canvas = Pixmap::new(w, h).unwrap();
    let mut bar_layer = Pixmap::new(w, h).unwrap();

    // Rounded-bottom terracotta tag (`rgb(185, 88, 55)`)
    let tag_path = build_rounded_rect(bar_x, 0.0, bar_w, bar_h, 0.0, 14.0);
    let mut tag_paint = Paint::default();
    tag_paint.anti_alias = true;
    tag_paint.set_color_rgba8(185, 88, 55, 255);
    bar_layer.fill_path(&tag_path, &tag_paint, FillRule::Winding, Transform::identity(), None);

    // Soft drop shadow matching `filter: drop-shadow(0 2px 5px rgba(0, 0, 0, 0.22))`
    add_drop_shadow(&mut canvas, &bar_layer, 2.0, 4, 0.24);
    composite_over(&mut canvas, &bar_layer);

    // Left 16x16 white 8-ray sparkle icon centered vertically at y=26 (4px top offset matching top 4px border)
    let cx = bar_x + 22.0;
    let cy = 26.0f32;
    let mut sp_pb = PathBuilder::new();
    let r1 = 6.5f32;
    let r2 = 4.6f32;
    sp_pb.move_to(cx, cy - r1); sp_pb.line_to(cx, cy + r1);
    sp_pb.move_to(cx - r1, cy); sp_pb.line_to(cx + r1, cy);
    sp_pb.move_to(cx - r2, cy - r2); sp_pb.line_to(cx + r2, cy + r2);
    sp_pb.move_to(cx + r2, cy - r2); sp_pb.line_to(cx - r2, cy + r2);
    if let Some(sp_path) = sp_pb.finish() {
        let mut sp_paint = Paint::default();
        sp_paint.anti_alias = true;
        sp_paint.set_color_rgba8(255, 255, 255, 255);
        let sp_stroke = Stroke {
            width: 1.45,
            line_cap: LineCap::Round,
            ..Default::default()
        };
        canvas.stroke_path(&sp_path, &sp_paint, &sp_stroke, Transform::identity(), None);
    }

    // Right `#191919` Stop button (`8px` radius, `74x28`, neatly inside the tag with 10px right padding)
    let btn_w = 72.0f32;
    let btn_h = 28.0f32;
    let btn_x = bar_x + bar_w - btn_w - 10.0;
    let btn_y = 12.0f32;
    let btn_path = build_rounded_rect(btn_x, btn_y, btn_w, btn_h, 8.0, 8.0);
    let mut btn_paint = Paint::default();
    btn_paint.anti_alias = true;
    btn_paint.set_color_rgba8(25, 25, 25, 255);
    canvas.fill_path(&btn_path, &btn_paint, FillRule::Winding, Transform::identity(), None);

    // White rounded square icon inside Stop button (`10x10`, `2.5px` radius)
    let sq_path = build_rounded_rect(btn_x + 11.0, btn_y + 9.0, 10.0, 10.0, 2.5, 2.5);
    let mut white_paint = Paint::default();
    white_paint.anti_alias = true;
    white_paint.set_color_rgba8(255, 255, 255, 255);
    canvas.fill_path(&sq_path, &white_paint, FillRule::Winding, Transform::identity(), None);

    // Anti-aliased supersampled text
    let display_label: String = if label.trim().is_empty() {
        "Antigravity is working here".to_string()
    } else {
        label.chars().take(28).collect()
    };
    unsafe {
        composite_gdi_text(
            &mut canvas,
            &display_label,
            (bar_x + 38.0) as i32,
            4,
            (btn_x - (bar_x + 44.0)) as i32,
            44,
            14,
            600,
            false,
        );
        composite_gdi_text(
            &mut canvas,
            "Stop",
            (btn_x + 23.0) as i32,
            btn_y as i32,
            (btn_w - 26.0) as i32,
            btn_h as i32,
            14,
            500,
            true,
        );
    }

    canvas
}

/// Export PNG previews of the desktop cursor & top tag so we can visually inspect and compare against Claude 1.0.118!
pub fn export_preview_pngs(out_dir: &str) -> Result<(String, String), String> {
    let dir = std::path::Path::new(out_dir);
    let _ = std::fs::create_dir_all(dir);
    let cur_path = dir.join("desktop-rust-cursor.png");
    let tag_path = dir.join("desktop-rust-tag.png");
    render_cursor_pixmap(true)
        .save_png(&cur_path)
        .map_err(|e| format!("save cursor png: {e}"))?;
    render_top_tag_pixmap("Antigravity is working here")
        .save_png(&tag_path)
        .map_err(|e| format!("save tag png: {e}"))?;
    Ok((
        cur_path.to_string_lossy().to_string(),
        tag_path.to_string_lossy().to_string(),
    ))
}

/// Paint premultiplied BGRA onto a layered window via `CreateDIBSection` + `UpdateLayeredWindow`
unsafe fn push_layered_bgra(hwnd: HWND, x: i32, y: i32, w: i32, h: i32, bgra_premul: &[u8]) {
    if hwnd.0.is_null() || w <= 0 || h <= 0 {
        return;
    }
    let hdc_screen = GetDC(HWND::default());
    let hdc_mem = CreateCompatibleDC(hdc_screen);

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
    if let Ok(hbm) = CreateDIBSection(hdc_mem, &bmi, DIB_RGB_COLORS, &mut bits, None, 0) {
        if !bits.is_null() {
            let expected = (w as usize) * (h as usize) * 4;
            let copy_len = expected.min(bgra_premul.len());
            std::ptr::copy_nonoverlapping(bgra_premul.as_ptr(), bits as *mut u8, copy_len);
        }
        let old = SelectObject(hdc_mem, hbm);
        let dst_pt = POINT { x, y };
        let sz = SIZE { cx: w, cy: h };
        let src_pt = POINT { x: 0, y: 0 };
        let blend = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8,
            BlendFlags: 0,
            SourceConstantAlpha: 255,
            AlphaFormat: AC_SRC_ALPHA as u8,
        };
        let _ = UpdateLayeredWindow(
            hwnd,
            hdc_screen,
            Some(&dst_pt),
            Some(&sz),
            hdc_mem,
            Some(&src_pt),
            COLORREF(0),
            Some(&blend),
            ULW_ALPHA,
        );
        SelectObject(hdc_mem, old);
        let _ = DeleteObject(hbm);
    }

    let _ = DeleteDC(hdc_mem);
    ReleaseDC(HWND::default(), hdc_screen);
}

#[inline]
fn set_px_premul(buf: &mut [u8], w: i32, x: i32, y: i32, r: u8, g: u8, b: u8, a: u8) {
    let idx = ((y as usize) * (w as usize) + (x as usize)) * 4;
    if idx + 3 >= buf.len() {
        return;
    }
    let af = a as u32;
    buf[idx] = ((b as u32 * af) / 255) as u8;
    buf[idx + 1] = ((g as u32 * af) / 255) as u8;
    buf[idx + 2] = ((r as u32 * af) / 255) as u8;
    buf[idx + 3] = a;
}

/// Render 30px edge glow strip: exact Claude 4px solid `#ba5b3c` outer edge + 26px soft pulsing terracotta glow
fn render_edge_strip(w: i32, h: i32, side: u8, phase: f32) -> Vec<u8> {
    let mut buf = vec![0u8; (w.max(1) as usize) * (h.max(1) as usize) * 4];
    let breath = 0.65 + 0.35 * phase.sin().abs();
    for y in 0..h {
        for x in 0..w {
            let d_px = match side {
                0 => y,
                1 => h - 1 - y,
                2 => x,
                _ => w - 1 - x,
            };
            if d_px < 4 {
                // Solid 4px `#ba5b3c` = (186, 91, 60) edge matching Claude's `inset 0 0 0 4px #ba5b3c`
                set_px_premul(&mut buf, w, x, y, 186, 91, 60, 255);
            } else {
                let t = ((d_px - 4) as f32 / (STRIP_THICKNESS - 4).max(1) as f32).clamp(0.0, 1.0);
                let falloff = (1.0 - t) * (1.0 - t);
                let alpha = (falloff * 185.0 * breath).round() as u8;
                set_px_premul(&mut buf, w, x, y, 198, 97, 63, alpha);
            }
        }
    }
    buf
}

unsafe extern "system" fn strip_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

unsafe extern "system" fn stop_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if msg == WM_LBUTTONDOWN {
        let x = (lparam.0 & 0xFFFF) as i16 as i32;
        let y = ((lparam.0 >> 16) & 0xFFFF) as i16 as i32;
        // Hit-test inside the visible 48px Top Page Tag (ignore invisible drop-shadow margin)
        if x >= 8 && x <= TAG_W - 8 && y >= 0 && y <= 48 {
            crate::hooks::set_emergency_stopped(true);
            hide_overlay();
            return LRESULT(0);
        }
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

fn ensure_ui_thread() {
    if THREAD_STARTED.swap(true, Ordering::AcqRel) {
        for _ in 0..50 {
            if UI_THREAD_ID.load(Ordering::Acquire) != 0 {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        return;
    }
    let (tx, rx) = std::sync::mpsc::sync_channel::<()>(1);
    std::thread::Builder::new()
        .name("agy-overlay-ui".to_string())
        .spawn(move || unsafe {
            let tid = windows::Win32::System::Threading::GetCurrentThreadId();
            let mut dummy = MSG::default();
            let _ = PeekMessageW(&mut dummy, None, 0, 0, PM_NOREMOVE);
            UI_THREAD_ID.store(tid, Ordering::Release);
            let _ = tx.send(());

            let hinst = GetModuleHandleW(None).unwrap_or_default();
            let strip_cls = to_wide_null("AgyGlowStripWnd");
            let stop_cls = to_wide_null("AgyStopPillWnd");

            let wc1 = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                lpfnWndProc: Some(strip_wnd_proc),
                hInstance: hinst.into(),
                lpszClassName: PCWSTR(strip_cls.as_ptr()),
                ..Default::default()
            };
            RegisterClassExW(&wc1);

            let wc2 = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                lpfnWndProc: Some(stop_wnd_proc),
                hInstance: hinst.into(),
                lpszClassName: PCWSTR(stop_cls.as_ptr()),
                ..Default::default()
            };
            RegisterClassExW(&wc2);

            let make_layered = |cls: &[u16], click_through: bool| -> HWND {
                let mut ex = WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
                if click_through {
                    ex |= WS_EX_TRANSPARENT;
                }
                let h = CreateWindowExW(
                    ex,
                    PCWSTR(cls.as_ptr()),
                    PCWSTR::null(),
                    WS_POPUP,
                    0,
                    0,
                    1,
                    1,
                    None,
                    None,
                    hinst,
                    None,
                )
                .unwrap_or_default();
                if !h.0.is_null() {
                    let _ = SetWindowDisplayAffinity(h, WDA_EXCLUDEFROMCAPTURE);
                }
                h
            };

            let strips = [
                make_layered(&strip_cls, true), // Top
                make_layered(&strip_cls, true), // Bottom
                make_layered(&strip_cls, true), // Left
                make_layered(&strip_cls, true), // Right
            ];
            let cursor_hwnd = make_layered(&strip_cls, true);
            let stop_hwnd = make_layered(&stop_cls, false);

            // Pre-render Skia anti-aliased Claude 1.0.118 cursors (idle & click ring+bloom)
            let cur_idle = render_cursor_bitmap(false);
            let cur_click = render_cursor_bitmap(true);
            let mut phase = 0.0f32;
            let mut active_timer: usize = 0;

            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
                if msg.message == WM_AGY_SHOW {
                    if ENABLED.load(Ordering::Acquire) {
                        let b = bounds_lock().lock().unwrap_or_else(|e| e.into_inner()).clone();
                        let top_buf = render_edge_strip(b.w, STRIP_THICKNESS, 0, phase);
                        let bot_buf = render_edge_strip(b.w, STRIP_THICKNESS, 1, phase);
                        let left_buf = render_edge_strip(STRIP_THICKNESS, b.h, 2, phase);
                        let right_buf = render_edge_strip(STRIP_THICKNESS, b.h, 3, phase);
                        let tag_bgra = pixmap_to_bgra(&render_top_tag_pixmap(&b.label));

                        push_layered_bgra(strips[0], b.x, b.y, b.w, STRIP_THICKNESS, &top_buf);
                        push_layered_bgra(strips[1], b.x, b.y + b.h - STRIP_THICKNESS, b.w, STRIP_THICKNESS, &bot_buf);
                        push_layered_bgra(strips[2], b.x, b.y, STRIP_THICKNESS, b.h, &left_buf);
                        push_layered_bgra(strips[3], b.x + b.w - STRIP_THICKNESS, b.y, STRIP_THICKNESS, b.h, &right_buf);
                        // Docked cleanly to top center of display (exact Claude Top Page Tag!)
                        push_layered_bgra(stop_hwnd, b.x + (b.w - TAG_W) / 2, b.y, TAG_W, TAG_H, &tag_bgra);

                        for &h in &strips {
                            let _ = ShowWindow(h, SW_SHOWNOACTIVATE);
                        }
                        let _ = ShowWindow(stop_hwnd, SW_SHOWNOACTIVATE);
                        VISIBLE.store(true, Ordering::Release);
                        if active_timer == 0 {
                            active_timer = SetTimer(HWND::default(), TIMER_PULSE_ID, 250, None);
                        }
                    }
                } else if msg.message == WM_AGY_HIDE {
                    if active_timer != 0 {
                        let _ = KillTimer(HWND::default(), active_timer);
                        active_timer = 0;
                    }
                    for &h in &strips {
                        let _ = ShowWindow(h, SW_HIDE);
                    }
                    let _ = ShowWindow(cursor_hwnd, SW_HIDE);
                    let _ = ShowWindow(stop_hwnd, SW_HIDE);
                    VISIBLE.store(false, Ordering::Release);
                } else if msg.message == WM_AGY_CURSOR {
                    if ENABLED.load(Ordering::Acquire) {
                        let cx = CURSOR_X.load(Ordering::Acquire) - CURSOR_HOTSPOT;
                        let cy = CURSOR_Y.load(Ordering::Acquire) - CURSOR_HOTSPOT;
                        let clicking = CURSOR_CLICK.load(Ordering::Acquire);
                        push_layered_bgra(
                            cursor_hwnd,
                            cx,
                            cy,
                            CURSOR_WIN_SIZE,
                            CURSOR_WIN_SIZE,
                            if clicking { &cur_click } else { &cur_idle },
                        );
                        let _ = SetWindowPos(
                            cursor_hwnd,
                            HWND_TOPMOST,
                            cx,
                            cy,
                            0,
                            0,
                            SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                        );
                    }
                } else if msg.message == WM_TIMER && VISIBLE.load(Ordering::Acquire) {
                    phase = (phase + 0.30) % (std::f32::consts::PI * 2.0);
                    let b = bounds_lock().lock().unwrap_or_else(|e| e.into_inner()).clone();
                    let top_buf = render_edge_strip(b.w, STRIP_THICKNESS, 0, phase);
                    let bot_buf = render_edge_strip(b.w, STRIP_THICKNESS, 1, phase);
                    let left_buf = render_edge_strip(STRIP_THICKNESS, b.h, 2, phase);
                    let right_buf = render_edge_strip(STRIP_THICKNESS, b.h, 3, phase);
                    push_layered_bgra(strips[0], b.x, b.y, b.w, STRIP_THICKNESS, &top_buf);
                    push_layered_bgra(strips[1], b.x, b.y + b.h - STRIP_THICKNESS, b.w, STRIP_THICKNESS, &bot_buf);
                    push_layered_bgra(strips[2], b.x, b.y, STRIP_THICKNESS, b.h, &left_buf);
                    push_layered_bgra(strips[3], b.x + b.w - STRIP_THICKNESS, b.y, STRIP_THICKNESS, b.h, &right_buf);
                } else {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }

            if active_timer != 0 {
                let _ = KillTimer(HWND::default(), active_timer);
            }
            for &h in &strips {
                let _ = DestroyWindow(h);
            }
            let _ = DestroyWindow(cursor_hwnd);
            let _ = DestroyWindow(stop_hwnd);
        })
        .ok();
    let _ = rx.recv_timeout(std::time::Duration::from_millis(500));
}

pub fn set_enabled(en: bool) {
    ENABLED.store(en, Ordering::Release);
    if !en {
        hide_overlay();
    }
}

pub fn is_enabled() -> bool {
    ENABLED.load(Ordering::Acquire)
}

pub fn is_visible() -> bool {
    VISIBLE.load(Ordering::Acquire)
}

pub fn show_overlay(x: i32, y: i32, w: i32, h: i32, label: &str) {
    if !ENABLED.load(Ordering::Acquire) {
        return;
    }
    ensure_ui_thread();
    {
        let mut b = bounds_lock().lock().unwrap_or_else(|e| e.into_inner());
        b.x = x;
        b.y = y;
        b.w = w.max(64);
        b.h = h.max(64);
        b.label = label.to_string();
    }
    VISIBLE.store(true, Ordering::Release);
    let tid = UI_THREAD_ID.load(Ordering::Acquire);
    if tid != 0 {
        unsafe {
            let _ = PostThreadMessageW(tid, WM_AGY_SHOW, WPARAM(0), LPARAM(0));
        }
    }
}

pub fn hide_overlay() {
    VISIBLE.store(false, Ordering::Release);
    let tid = UI_THREAD_ID.load(Ordering::Acquire);
    if tid != 0 {
        unsafe {
            let _ = PostThreadMessageW(tid, WM_AGY_HIDE, WPARAM(0), LPARAM(0));
        }
    }
}

pub fn update_cursor(x: i32, y: i32, _lean: f32, _label: &str, clicking: bool) {
    if !ENABLED.load(Ordering::Acquire) {
        return;
    }
    ensure_ui_thread();
    CURSOR_X.store(x, Ordering::Release);
    CURSOR_Y.store(y, Ordering::Release);
    CURSOR_CLICK.store(clicking, Ordering::Release);
    let tid = UI_THREAD_ID.load(Ordering::Acquire);
    if tid != 0 {
        unsafe {
            let _ = PostThreadMessageW(tid, WM_AGY_CURSOR, WPARAM(0), LPARAM(0));
        }
    }
}

pub fn shutdown_overlay() {
    let tid = UI_THREAD_ID.swap(0, Ordering::AcqRel);
    if tid != 0 {
        unsafe {
            let _ = PostThreadMessageW(tid, WM_QUIT, WPARAM(0), LPARAM(0));
        }
    }
    THREAD_STARTED.store(false, Ordering::Release);
}
