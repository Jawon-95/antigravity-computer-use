// True Windows Graphics Capture (WGC) via D3D11 + WinRT GraphicsCaptureItem + FreeThreaded FramePool
// Exact Claude `capture/wgc.rs` Windows API parity:
// - D3D11CreateDevice (Hardware -> WARP fallback)
// - CreateDirect3D11DeviceFromDXGIDevice
// - IGraphicsCaptureItemInterop::CreateForWindow / CreateForMonitor
// - Direct3D11CaptureFramePool::CreateFreeThreaded (B8G8R8A8UIntNormalized)
// - GraphicsCaptureSession::SetIsBorderRequired(false) (suppresses Win11 yellow border!)
// - GraphicsCaptureSession::SetIncludeSecondaryWindows(true) (Win11 24H2 secondary popup capture!)
// - GraphicsCaptureSession::SetIsCursorCaptureEnabled(false)
// - ID3D11Texture2D staging copy (Map -> bgra_to_rgb)

use crate::capture::image_ops::bgra_to_rgb;
use crate::state::RawImage;
use std::cell::Cell;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};
use windows::core::Interface;
use windows::Foundation::{EventRegistrationToken, TypedEventHandler};
use windows::Graphics::Capture::{Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession};
use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
use windows::Graphics::DirectX::DirectXPixelFormat;
use windows::Win32::Foundation::HWND;
use windows::Win32::Graphics::Direct3D::{D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_WARP};
use windows::Win32::Graphics::Direct3D11::{
    D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D,
    D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAPPED_SUBRESOURCE,
    D3D11_MAP_READ, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
};
use windows::Win32::Graphics::Dxgi::IDXGIDevice;
use windows::Win32::Graphics::Gdi::HMONITOR;
use windows::Win32::System::WinRT::Direct3D11::{
    CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess,
};
use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;
use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};

thread_local! {
    static RO_INIT_DONE: Cell<bool> = const { Cell::new(false) };
}

fn ensure_ro_init() {
    RO_INIT_DONE.with(|flag| {
        if !flag.get() {
            unsafe {
                let _ = RoInitialize(RO_INIT_MULTITHREADED);
            }
            flag.set(true);
        }
    });
}

fn create_d3d11_device() -> Result<(ID3D11Device, ID3D11DeviceContext, IDirect3DDevice), String> {
    let mut device: Option<ID3D11Device> = None;
    let mut context: Option<ID3D11DeviceContext> = None;

    let hr = unsafe {
        D3D11CreateDevice(
            None,
            D3D_DRIVER_TYPE_HARDWARE,
            None,
            D3D11_CREATE_DEVICE_BGRA_SUPPORT,
            None,
            D3D11_SDK_VERSION,
            Some(&mut device),
            None,
            Some(&mut context),
        )
    };

    if hr.is_err() || device.is_none() {
        unsafe {
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_WARP,
                None,
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )
            .map_err(|e| format!("D3D11CreateDevice WARP failed: {e}"))?;
        }
    }

    let device = device.ok_or_else(|| "D3D11CreateDevice returned null device".to_string())?;
    let context = context.ok_or_else(|| "D3D11CreateDevice returned null context".to_string())?;
    let dxgi: IDXGIDevice = device
        .cast()
        .map_err(|e| format!("IDXGIDevice cast failed: {e}"))?;
    let inspectable = unsafe {
        CreateDirect3D11DeviceFromDXGIDevice(&dxgi)
            .map_err(|e| format!("CreateDirect3D11DeviceFromDXGIDevice failed: {e}"))?
    };
    let d3d_winrt: IDirect3DDevice = inspectable
        .cast()
        .map_err(|e| format!("IDirect3DDevice cast failed: {e}"))?;

    Ok((device, context, d3d_winrt))
}

fn capture_item_single_frame(item: GraphicsCaptureItem, timeout_ms: u64) -> Result<RawImage, String> {
    let size = item.Size().map_err(|e| format!("item.Size failed: {e}"))?;
    if size.Width <= 0 || size.Height <= 0 {
        return Err(format!("WGC item has empty size {}x{}", size.Width, size.Height));
    }

    let (device, context, d3d_winrt) = create_d3d11_device()?;
    let frame_pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
        &d3d_winrt,
        DirectXPixelFormat::B8G8R8A8UIntNormalized,
        1,
        size,
    )
    .map_err(|e| format!("CreateFreeThreaded failed: {e}"))?;

    let session: GraphicsCaptureSession = frame_pool
        .CreateCaptureSession(&item)
        .map_err(|e| format!("CreateCaptureSession failed: {e}"))?;

    // Suppress Win11 yellow capture border, hide OS cursor, and include secondary popups (Win11 24H2)
    let _ = session.SetIsBorderRequired(false);
    let _ = session.SetIsCursorCaptureEnabled(false);
    let _ = session.SetIncludeSecondaryWindows(true);

    let signal = Arc::new((Mutex::new(None::<Result<RawImage, String>>), Condvar::new()));
    let sig_cb = Arc::clone(&signal);
    let dev_cb = device.clone();
    let ctx_cb = context.clone();

    struct WgcCleanupGuard {
        frame_pool: Direct3D11CaptureFramePool,
        session: GraphicsCaptureSession,
        token: Option<EventRegistrationToken>,
    }
    impl Drop for WgcCleanupGuard {
        fn drop(&mut self) {
            if let Some(tok) = self.token.take() {
                let _ = self.frame_pool.RemoveFrameArrived(tok);
            }
            let _ = self.session.Close();
            let _ = self.frame_pool.Close();
        }
    }

    let mut cleanup = WgcCleanupGuard {
        frame_pool: frame_pool.clone(),
        session: session.clone(),
        token: None,
    };

    let token = frame_pool
        .FrameArrived(&TypedEventHandler::<Direct3D11CaptureFramePool, windows::core::IInspectable>::new(
            move |pool, _| {
                let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    let (lock, cvar) = &*sig_cb;
                    let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
                    if guard.is_some() {
                        return;
                    }
                    let res = (|| -> Result<RawImage, String> {
                        let pool = pool.as_ref().ok_or("null pool")?;
                        let frame = pool
                            .TryGetNextFrame()
                            .map_err(|e| format!("TryGetNextFrame: {e}"))?;
                        let surface = frame.Surface().map_err(|e| format!("frame.Surface: {e}"))?;
                        let access: IDirect3DDxgiInterfaceAccess = surface
                            .cast()
                            .map_err(|e| format!("IDirect3DDxgiInterfaceAccess cast: {e}"))?;
                        let tex: ID3D11Texture2D = unsafe {
                            access
                                .GetInterface()
                                .map_err(|e| format!("GetInterface ID3D11Texture2D: {e}"))?
                        };

                        let mut desc = D3D11_TEXTURE2D_DESC::default();
                        unsafe { tex.GetDesc(&mut desc) };
                        if desc.Width == 0 || desc.Height == 0 {
                            let _ = frame.Close();
                            return Err("WGC texture has 0 dimensions".to_string());
                        }

                        let mut staging_desc = desc;
                        staging_desc.Usage = D3D11_USAGE_STAGING;
                        staging_desc.BindFlags = 0;
                        staging_desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
                        staging_desc.MiscFlags = 0;

                        let mut staging: Option<ID3D11Texture2D> = None;
                        unsafe {
                            dev_cb
                                .CreateTexture2D(&staging_desc, None, Some(&mut staging))
                                .map_err(|e| format!("CreateTexture2D staging: {e}"))?;
                        }
                        let staging = staging.ok_or("staging texture null")?;
                        unsafe {
                            ctx_cb.CopyResource(&staging, &tex);
                            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
                            ctx_cb
                                .Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                                .map_err(|e| format!("Map staging: {e}"))?;

                            struct UnmapGuard<'a> {
                                ctx: &'a ID3D11DeviceContext,
                                tex: &'a ID3D11Texture2D,
                            }
                            impl<'a> Drop for UnmapGuard<'a> {
                                fn drop(&mut self) {
                                    unsafe { self.ctx.Unmap(self.tex, 0); }
                                }
                            }
                            let _unmap = UnmapGuard { ctx: &ctx_cb, tex: &staging };

                            let pitch = mapped.RowPitch as usize;
                            let min_pitch = (desc.Width as usize).saturating_mul(4);
                            let total_bytes = pitch.checked_mul(desc.Height as usize);
                            let rgb = if mapped.pData.is_null() || pitch < min_pitch || total_bytes.is_none() {
                                let _ = frame.Close();
                                return Err("WGC mapped staging buffer invalid".to_string());
                            } else {
                                let slice = std::slice::from_raw_parts(
                                    mapped.pData as *const u8,
                                    total_bytes.unwrap(),
                                );
                                bgra_to_rgb(slice, desc.Width, desc.Height, pitch)
                            };
                            drop(_unmap);
                            let _ = frame.Close();
                            if rgb.width == 0 || rgb.height == 0 {
                                return Err("WGC converted image empty".to_string());
                            }
                            Ok(rgb)
                        }
                    })();
                    *guard = Some(res);
                    cvar.notify_all();
                }));
                Ok(())
            },
        ))
        .map_err(|e| format!("FrameArrived subscribe failed: {e}"))?;

    cleanup.token = Some(token);

    session
        .StartCapture()
        .map_err(|e| format!("StartCapture failed: {e}"))?;

    let (lock, cvar) = &*signal;
    let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    let deadline = Instant::now() + Duration::from_millis(timeout_ms);
    while guard.is_none() {
        let now = Instant::now();
        if now >= deadline {
            break;
        }
        let rem = deadline - now;
        let (g, _) = cvar
            .wait_timeout(guard, rem)
            .unwrap_or_else(|e| e.into_inner());
        guard = g;
    }
    let result = guard
        .take()
        .unwrap_or_else(|| Err(format!("WGC capture timed out after {}ms", timeout_ms)));
    drop(guard);
    drop(cleanup);

    result
}

pub fn capture_window_wgc(hwnd: isize, timeout_ms: u64) -> Result<RawImage, String> {
    ensure_ro_init();
    let interop = windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()
        .map_err(|e| format!("IGraphicsCaptureItemInterop factory failed: {e}"))?;
    let item: GraphicsCaptureItem = unsafe {
        interop
            .CreateForWindow(HWND(hwnd as *mut _))
            .map_err(|e| format!("CreateForWindow failed: {e}"))?
    };
    capture_item_single_frame(item, timeout_ms)
}

pub fn capture_monitor_wgc(hmonitor: isize, timeout_ms: u64) -> Result<RawImage, String> {
    ensure_ro_init();
    let interop = windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()
        .map_err(|e| format!("IGraphicsCaptureItemInterop factory failed: {e}"))?;
    let item: GraphicsCaptureItem = unsafe {
        interop
            .CreateForMonitor(HMONITOR(hmonitor as *mut _))
            .map_err(|e| format!("CreateForMonitor failed: {e}"))?
    };
    capture_item_single_frame(item, timeout_ms)
}
