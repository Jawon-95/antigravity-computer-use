use serde::{Deserialize, Serialize};
use std::cell::Cell;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
use windows::Win32::UI::WindowsAndMessaging::IsWindow;

thread_local! {
    static COM_MTA_INIT: Cell<bool> = const { Cell::new(false) };
}

/// Initialize COM MTA at most once per OS thread (prevents refcount leak from repeated CoInitializeEx calls).
pub fn ensure_com_mta() {
    COM_MTA_INIT.with(|flag| {
        if !flag.get() {
            unsafe {
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            }
            flag.set(true);
        }
    });
}

#[derive(Clone)]
pub struct RawImage {
    pub width: u32,
    pub height: u32,
    /// Tightly packed RGB24 pixels (width * height * 3 bytes)
    pub rgb: Vec<u8>,
}

#[allow(dead_code)]
#[derive(Clone)]
pub struct FrameState {
    pub image: Arc<RawImage>,
    pub origin_x: i32,
    pub origin_y: i32,
    pub physical_width: i32,
    pub physical_height: i32,
    pub frame_width: i32,
    pub frame_height: i32,
    pub image_width: i32,
    pub image_height: i32,
    pub scale_x: f64,
    pub scale_y: f64,
    pub hwnd: isize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CachedUiElement {
    pub element_index: usize,
    pub hwnd: isize,
    pub role: String,
    pub control_type_id: i32,
    pub name: String,
    pub automation_id: String,
    pub class_name: String,
    pub value: String,
    pub enabled: bool,
    pub focused: bool,
    pub focusable: bool,
    pub offscreen: bool,
    /// Window-relative frame coordinates [x, y, w, h]
    pub box_frame: [i32; 4],
    /// Physical desktop coordinates [left, top, right, bottom]
    pub screen_rect: [i32; 4],
    pub runtime_id: Vec<i32>,
    pub patterns: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DisplayInfo {
    pub index: usize,
    pub name: String,
    pub primary: bool,
    pub active: bool,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    #[serde(skip_serializing)]
    pub hmonitor: isize,
}

pub struct Rung1FailureEntry {
    pub count: u32,
    pub skip_until: Option<Instant>,
}

pub struct EngineState {
    pub active_display_index: usize,
    pub screen_frame: Option<FrameState>,
    pub pending_screen_frame: Option<FrameState>,
    pub batch_frame_locked: bool,
    pub app_frame: Option<FrameState>,
    pub pending_app_frame: Option<FrameState>,
    pub app_batch_frame_locked: bool,
    pub active_app_hwnd: isize,
    pub cached_elements: Vec<CachedUiElement>,
    pub cached_elements_hwnd: isize,
    pub cached_elements_at: Option<Instant>,
    pub rung1_failures: HashMap<(isize, String), Rung1FailureEntry>,
    pub primed_pids: HashMap<u32, Instant>,
    pub cloaked_restored_hwnds: HashMap<isize, bool>,
    pub collision_watch_enabled: bool,
}

impl Default for EngineState {
    fn default() -> Self {
        Self {
            active_display_index: 0,
            screen_frame: None,
            pending_screen_frame: None,
            batch_frame_locked: false,
            app_frame: None,
            pending_app_frame: None,
            app_batch_frame_locked: false,
            active_app_hwnd: 0,
            cached_elements: Vec::new(),
            cached_elements_hwnd: 0,
            cached_elements_at: None,
            rung1_failures: HashMap::new(),
            primed_pids: HashMap::new(),
            cloaked_restored_hwnds: HashMap::new(),
            collision_watch_enabled: true,
        }
    }
}

impl EngineState {
    pub fn prune_stale_windows(&mut self) {
        self.rung1_failures.retain(|(h, _), _| unsafe {
            *h != 0 && IsWindow(HWND(*h as *mut _)).as_bool()
        });
        self.cloaked_restored_hwnds.retain(|h, _| unsafe {
            *h != 0 && IsWindow(HWND(*h as *mut _)).as_bool()
        });
    }

    pub fn active_rung1_skips(&self) -> Vec<serde_json::Value> {
        let now = Instant::now();
        self.rung1_failures
            .iter()
            .filter_map(|((hwnd, action), entry)| {
                let remaining_ms = entry
                    .skip_until
                    .and_then(|u| u.checked_duration_since(now))
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);
                if entry.count > 0 || remaining_ms > 0 {
                    Some(serde_json::json!({
                        "hwnd": hwnd,
                        "action": action,
                        "failures": entry.count,
                        "skipRemainingMs": remaining_ms,
                    }))
                } else {
                    None
                }
            })
            .collect()
    }

    pub fn should_skip_rung1(&mut self, hwnd: isize, action: &str) -> bool {
        let key = (hwnd, action.to_string());
        if let Some(entry) = self.rung1_failures.get(&key) {
            if let Some(until) = entry.skip_until {
                if Instant::now() < until {
                    return true;
                }
            }
        }
        false
    }

    pub fn record_rung1_failure(&mut self, hwnd: isize, action: &str) {
        let key = (hwnd, action.to_string());
        let entry = self.rung1_failures.entry(key).or_insert(Rung1FailureEntry {
            count: 0,
            skip_until: None,
        });
        entry.count += 1;
        if entry.count >= 3 {
            entry.skip_until = Some(Instant::now() + Duration::from_secs(5));
        }
    }

    pub fn record_rung1_success(&mut self, hwnd: isize, action: &str) {
        self.rung1_failures.remove(&(hwnd, action.to_string()));
    }

    pub fn frame_to_physical(fx: f64, fy: f64, fs: &FrameState) -> (i32, i32) {
        let px = fs.origin_x + (fx * fs.scale_x).round() as i32;
        let py = fs.origin_y + (fy * fs.scale_y).round() as i32;
        (px, py)
    }

    pub fn physical_to_frame(px: i32, py: i32, fs: &FrameState) -> (i32, i32) {
        let fx = ((px - fs.origin_x) as f64 / fs.scale_x.max(1e-6)).round() as i32;
        let fy = ((py - fs.origin_y) as f64 / fs.scale_y.max(1e-6)).round() as i32;
        (fx, fy)
    }
}

static GLOBAL_STATE: OnceLock<Mutex<EngineState>> = OnceLock::new();

pub fn state() -> &'static Mutex<EngineState> {
    GLOBAL_STATE.get_or_init(|| Mutex::new(EngineState::default()))
}

pub fn lock_state() -> MutexGuard<'static, EngineState> {
    state().lock().unwrap_or_else(|e| e.into_inner())
}
