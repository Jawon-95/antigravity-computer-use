use crate::state::RawImage;
use fast_image_resize::images::{Image, ImageRef};
use fast_image_resize::{FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer};
use jpeg_encoder::{ColorType as JpegColorType, Encoder as JpegEncoder};
use std::collections::HashSet;

pub const PX_PER_TOKEN: u32 = 28;
pub const MAX_TARGET_TOKENS: u32 = 1568;
pub const MAX_TARGET_PX: u32 = 1568;
/// Exact Claude Base64 cap (~1.048MB raw binary => 1,398,100 base64 chars)
pub const MAX_JPEG_RAW_BYTES: usize = 1_048_575;

#[inline]
pub fn calc_vision_tokens(w: u32, h: u32) -> u32 {
    ((w.saturating_sub(1) / PX_PER_TOKEN) + 1) * ((h.saturating_sub(1) / PX_PER_TOKEN) + 1)
}

/// Exact Claude token-budget binary-search target dimension calculator
pub fn compute_token_budget_dims(src_w: u32, src_h: u32, max_w: u32, max_h: u32) -> (u32, u32) {
    let mut w = src_w.max(1);
    let mut h = src_h.max(1);

    if max_w > 0 || max_h > 0 {
        let mut ratio = 1.0_f64;
        if max_w > 0 && w > max_w {
            ratio = ratio.min(max_w as f64 / w as f64);
        }
        if max_h > 0 && h > max_h {
            ratio = ratio.min(max_h as f64 / h as f64);
        }
        w = ((w as f64 * ratio).round() as u32).max(1);
        h = ((h as f64 * ratio).round() as u32).max(1);
        return (w, h);
    }

    if w <= MAX_TARGET_PX && h <= MAX_TARGET_PX && calc_vision_tokens(w, h) <= MAX_TARGET_TOKENS {
        return (w, h);
    }

    let transposed = h > w;
    let (lw, lh) = if transposed { (h, w) } else { (w, h) };
    let aspect = lw as f64 / lh.max(1) as f64;
    let mut lo = 1u32;
    let mut hi = lw;
    while lo + 1 < hi {
        let mid = (lo + hi) / 2;
        let mh = ((mid as f64 / aspect).round() as u32).max(1);
        if mid <= MAX_TARGET_PX && calc_vision_tokens(mid, mh) <= MAX_TARGET_TOKENS {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    let out_w = lo;
    let out_h = ((lo as f64 / aspect).round() as u32).max(1);
    if transposed {
        (out_h, out_w)
    } else {
        (out_w, out_h)
    }
}

/// Hardware AVX2 / SSE4.1 SIMD resize via `fast_image_resize` (exact Claude crate!)
pub fn resize_rgb_simd(src: &RawImage, dst_w: u32, dst_h: u32) -> Result<RawImage, String> {
    let dst_w = dst_w.max(1);
    let dst_h = dst_h.max(1);
    if dst_w == src.width && dst_h == src.height {
        return Ok(src.clone());
    }
    let src_img = ImageRef::new(src.width, src.height, &src.rgb, PixelType::U8x3)
        .map_err(|e| format!("fast_image_resize src error: {e}"))?;
    let mut dst_img = Image::new(dst_w, dst_h, PixelType::U8x3);
    let mut resizer = Resizer::new();
    let opts = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(FilterType::CatmullRom));
    resizer
        .resize(&src_img, &mut dst_img, Some(&opts))
        .map_err(|e| format!("fast_image_resize failed: {e}"))?;
    Ok(RawImage {
        width: dst_w,
        height: dst_h,
        rgb: dst_img.into_vec(),
    })
}

/// Convert BGRA32 (top-down, arbitrary row stride) to tightly-packed RGB24
pub fn bgra_to_rgb(bgra: &[u8], width: u32, height: u32, row_pitch: usize) -> RawImage {
    let w = width as usize;
    let h = height as usize;
    if w == 0 || h == 0 || row_pitch < w.saturating_mul(4) {
        return RawImage {
            width: 0,
            height: 0,
            rgb: Vec::new(),
        };
    }
    let Some(needed_bgra) = h.checked_mul(row_pitch) else {
        return RawImage { width: 0, height: 0, rgb: Vec::new() };
    };
    if bgra.len() < needed_bgra {
        return RawImage { width: 0, height: 0, rgb: Vec::new() };
    }
    let Some(rgb_len) = w.checked_mul(h).and_then(|v| v.checked_mul(3)) else {
        return RawImage { width: 0, height: 0, rgb: Vec::new() };
    };
    let mut rgb = vec![0u8; rgb_len];
    for y in 0..h {
        let src_row = &bgra[y * row_pitch..y * row_pitch + w * 4];
        let dst_row = &mut rgb[y * w * 3..(y + 1) * w * 3];
        for x in 0..w {
            let si = x * 4;
            let di = x * 3;
            dst_row[di] = src_row[si + 2];     // R
            dst_row[di + 1] = src_row[si + 1]; // G
            dst_row[di + 2] = src_row[si];     // B
        }
    }
    RawImage { width, height, rgb }
}

/// Crop sub-rectangle [x0, y0, cw, ch] from RawImage
pub fn crop_rgb(src: &RawImage, x0: u32, y0: u32, cw: u32, ch: u32) -> RawImage {
    let expected = (src.width as usize)
        .saturating_mul(src.height as usize)
        .saturating_mul(3);
    if src.width == 0 || src.height == 0 || src.rgb.len() < expected {
        return RawImage {
            width: 0,
            height: 0,
            rgb: Vec::new(),
        };
    }
    let x0 = x0.min(src.width - 1);
    let y0 = y0.min(src.height - 1);
    let cw = cw.min(src.width - x0).max(1);
    let ch = ch.min(src.height - y0).max(1);
    let mut rgb = vec![0u8; (cw as usize) * (ch as usize) * 3];
    let src_stride = (src.width as usize) * 3;
    let dst_stride = (cw as usize) * 3;
    for y in 0..ch {
        let si = ((y0 + y) as usize) * src_stride + (x0 as usize) * 3;
        let di = (y as usize) * dst_stride;
        rgb[di..di + dst_stride].copy_from_slice(&src.rgb[si..si + dst_stride]);
    }
    RawImage {
        width: cw,
        height: ch,
        rgb,
    }
}

/// Paint privacy mask rectangles (#1E1E1E, matching Claude cuMaskedWindowRects) directly onto RGB buffer
pub fn mask_rects_rgb(img: &mut RawImage, rects: &[(i32, i32, i32, i32)]) {
    let w = img.width as i32;
    let h = img.height as i32;
    for &(rx0, ry0, rx1, ry1) in rects {
        let x0 = rx0.max(0).min(w);
        let y0 = ry0.max(0).min(h);
        let x1 = rx1.max(0).min(w);
        let y1 = ry1.max(0).min(h);
        if x1 <= x0 || y1 <= y0 {
            continue;
        }
        for y in y0..y1 {
            let row = (y as usize) * (img.width as usize) * 3;
            for x in x0..x1 {
                let idx = row + (x as usize) * 3;
                img.rgb[idx] = 0x1E;
                img.rgb[idx + 1] = 0x1E;
                img.rgb[idx + 2] = 0x1E;
            }
        }
    }
}

/// Adaptive JPEG stepping (75 -> 10 by step 5 if >1,048,575 raw bytes / 1,398,100 base64 chars) or PNG
pub fn encode_image(img: &RawImage, format: &str, quality: u8) -> Result<(Vec<u8>, &'static str), String> {
    let expected = (img.width as usize)
        .saturating_mul(img.height as usize)
        .saturating_mul(3);
    if img.width == 0 || img.height == 0 || img.rgb.len() < expected {
        return Err("Cannot encode empty or truncated image".to_string());
    }
    if format.eq_ignore_ascii_case("png") {
        let mut out = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut out, img.width, img.height);
            enc.set_color(png::ColorType::Rgb);
            enc.set_depth(png::BitDepth::Eight);
            let mut writer = enc.write_header().map_err(|e| format!("png header err: {e}"))?;
            writer.write_image_data(&img.rgb[..expected]).map_err(|e| format!("png write err: {e}"))?;
        }
        return Ok((out, "image/png"));
    }

    if img.width > u16::MAX as u32 || img.height > u16::MAX as u32 {
        return Err(format!("Image {}x{} exceeds JPEG u16 limit", img.width, img.height));
    }
    let mut q = quality.clamp(10, 100);
    let cap_hint = ((img.width as usize).saturating_mul(img.height as usize) / 4).min(2 * 1024 * 1024);
    loop {
        let mut out = Vec::with_capacity(cap_hint);
        let encoder = JpegEncoder::new(&mut out, q);
        encoder
            .encode(&img.rgb[..expected], img.width as u16, img.height as u16, JpegColorType::Rgb)
            .map_err(|e| format!("jpeg encode err: {e}"))?;
        if out.len() <= MAX_JPEG_RAW_BYTES || q <= 10 {
            return Ok((out, "image/jpeg"));
        }
        q = q.saturating_sub(5).max(10);
    }
}

/// 64x40 luma thumbnail ((R + 2*G + B) / 4) for Claude smart early-exit wait
pub fn downsample_luma_64x40(src: &RawImage) -> Vec<u8> {
    let expected = (src.width as usize)
        .saturating_mul(src.height as usize)
        .saturating_mul(3);
    if src.width == 0 || src.height == 0 || src.rgb.len() < expected {
        return Vec::new();
    }
    let mut out = vec![0u8; 64 * 40];
    let sw = src.width as usize;
    let sh = src.height as usize;
    for y in 0..40usize {
        let sy = (y * sh) / 40;
        let row_off = sy * sw * 3;
        for x in 0..64usize {
            let sx = (x * sw) / 64;
            let idx = row_off + sx * 3;
            let r = src.rgb[idx] as u32;
            let g = src.rgb[idx + 1] as u32;
            let b = src.rgb[idx + 2] as u32;
            out[y * 64 + x] = ((r + (g << 1) + b) >> 2) as u8;
        }
    }
    out
}

pub fn compute_luma_diff_ratio(a: &[u8], b: &[u8], mask: &HashSet<usize>) -> f64 {
    if a.len() != b.len() || a.is_empty() {
        return 1.0;
    }
    let mut diff_sum: u64 = 0;
    let mut count: u64 = 0;
    for i in 0..a.len() {
        if mask.contains(&i) {
            continue;
        }
        diff_sum += (a[i] as i32 - b[i] as i32).unsigned_abs() as u64;
        count += 1;
    }
    if count == 0 {
        return 0.0;
    }
    diff_sum as f64 / (count as f64 * 255.0)
}

/// Fast 9x9 raw RGB patch comparison at independent centers (zero edge-clamp shift!)
pub fn compare_patch_9x9_at(
    prev: &RawImage,
    prev_cx: i32,
    prev_cy: i32,
    curr: &RawImage,
    curr_cx: i32,
    curr_cy: i32,
) -> f64 {
    let mut total_diff: u64 = 0;
    let mut samples: u64 = 0;
    let pw = prev.width as i32;
    let ph = prev.height as i32;
    let cw = curr.width as i32;
    let ch = curr.height as i32;
    for dy in -4..=4 {
        let py = prev_cy + dy;
        let cy = curr_cy + dy;
        if py < 0 || py >= ph || cy < 0 || cy >= ch {
            continue;
        }
        for dx in -4..=4 {
            let px = prev_cx + dx;
            let cx = curr_cx + dx;
            if px < 0 || px >= pw || cx < 0 || cx >= cw {
                continue;
            }
            let pi = ((py as usize) * (prev.width as usize) + (px as usize)) * 3;
            let ci = ((cy as usize) * (curr.width as usize) + (cx as usize)) * 3;
            if pi + 2 >= prev.rgb.len() || ci + 2 >= curr.rgb.len() {
                continue;
            }
            total_diff += (prev.rgb[pi] as i32 - curr.rgb[ci] as i32).unsigned_abs() as u64
                + (prev.rgb[pi + 1] as i32 - curr.rgb[ci + 1] as i32).unsigned_abs() as u64
                + (prev.rgb[pi + 2] as i32 - curr.rgb[ci + 2] as i32).unsigned_abs() as u64;
            samples += 3;
        }
    }
    if samples == 0 {
        return 0.0;
    }
    total_diff as f64 / samples as f64
}

/// Fast 9x9 raw RGB patch comparison (<0.05ms, exact Claude Me/Ne verifyPixels parity)
#[allow(dead_code)]
pub fn compare_patch_9x9(prev: &RawImage, curr: &RawImage, cx: i32, cy: i32) -> f64 {
    compare_patch_9x9_at(prev, cx, cy, curr, cx, cy)
}
