// Keeps the window's client area at a fixed aspect ratio while the user drags its edges.

use std::sync::atomic::{AtomicU64, Ordering};

static RATIO_BITS: AtomicU64 = AtomicU64::new(0);

fn current_ratio() -> Option<f64> {
    let ratio = f64::from_bits(RATIO_BITS.load(Ordering::Relaxed));
    (ratio.is_finite() && ratio > 0.0).then_some(ratio)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Bounds {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Edge {
    Left,
    Right,
    Top,
    TopLeft,
    TopRight,
    Bottom,
    BottomLeft,
    BottomRight,
}

impl Edge {
    fn from_wparam(value: usize) -> Option<Self> {
        Some(match value {
            1 => Self::Left,
            2 => Self::Right,
            3 => Self::Top,
            4 => Self::TopLeft,
            5 => Self::TopRight,
            6 => Self::Bottom,
            7 => Self::BottomLeft,
            8 => Self::BottomRight,
            _ => return None,
        })
    }

    fn drives_height(self) -> bool {
        matches!(self, Self::Top | Self::Bottom)
    }

    fn moves_top(self) -> bool {
        matches!(self, Self::Top | Self::TopLeft | Self::TopRight)
    }
}

/// Resizes `bounds` so its client area (bounds minus the frame extras) has width / height == ratio.
/// Height-edge drags keep the height and change the width; everything else keeps the width.
pub fn constrain(bounds: Bounds, edge: Edge, ratio: f64, extra_width: i32, extra_height: i32) -> Bounds {
    let mut out = bounds;
    if edge.drives_height() {
        let client_height = (bounds.bottom - bounds.top - extra_height).max(1);
        let width = (client_height as f64 * ratio).round() as i32 + extra_width;
        out.right = out.left + width;
    } else {
        let client_width = (bounds.right - bounds.left - extra_width).max(1);
        let height = (client_width as f64 / ratio).round() as i32 + extra_height;
        if edge.moves_top() {
            out.top = out.bottom - height;
        } else {
            out.bottom = out.top + height;
        }
    }
    out
}

pub fn set_ratio(ratio: Option<f64>) {
    RATIO_BITS.store(ratio.unwrap_or(0.0).to_bits(), Ordering::Relaxed);
}

#[cfg(target_os = "windows")]
mod imp {
    use super::*;
    use std::ffi::c_void;

    type Hwnd = *mut c_void;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }

    const WM_SIZING: u32 = 0x0214;
    const SUBCLASS_ID: usize = 0x4f4b_4c43;

    type SubclassProc = unsafe extern "system" fn(Hwnd, u32, usize, isize, usize, usize) -> isize;

    #[link(name = "user32")]
    extern "system" {
        fn GetWindowRect(hwnd: Hwnd, rect: *mut Rect) -> i32;
        fn GetClientRect(hwnd: Hwnd, rect: *mut Rect) -> i32;
    }

    #[link(name = "comctl32")]
    extern "system" {
        fn SetWindowSubclass(hwnd: Hwnd, proc: SubclassProc, id: usize, data: usize) -> i32;
        fn DefSubclassProc(hwnd: Hwnd, msg: u32, wparam: usize, lparam: isize) -> isize;
    }

    unsafe extern "system" fn subclass_proc(
        hwnd: Hwnd,
        msg: u32,
        wparam: usize,
        lparam: isize,
        _id: usize,
        _data: usize,
    ) -> isize {
        if msg == WM_SIZING {
            if let (Some(ratio), Some(edge)) = (current_ratio(), Edge::from_wparam(wparam)) {
                let rect = &mut *(lparam as *mut Rect);
                let (mut window, mut client) = (*rect, *rect);
                GetWindowRect(hwnd, &mut window);
                GetClientRect(hwnd, &mut client);
                let extra_width = (window.right - window.left) - (client.right - client.left);
                let extra_height = (window.bottom - window.top) - (client.bottom - client.top);
                let bounds = Bounds { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
                let out = constrain(bounds, edge, ratio, extra_width, extra_height);
                *rect = Rect { left: out.left, top: out.top, right: out.right, bottom: out.bottom };
                return 1;
            }
        }
        DefSubclassProc(hwnd, msg, wparam, lparam)
    }

    pub fn install(hwnd: Hwnd) {
        unsafe {
            SetWindowSubclass(hwnd, subclass_proc, SUBCLASS_ID, 0);
        }
    }
}

#[cfg(target_os = "windows")]
pub fn install(window: &tauri::WebviewWindow) {
    if let Ok(hwnd) = window.hwnd() {
        imp::install(hwnd.0 as _);
    }
}

#[cfg(not(target_os = "windows"))]
pub fn install(_window: &tauri::WebviewWindow) {}

#[tauri::command]
pub fn window_set_aspect_ratio(ratio: Option<f64>) {
    set_ratio(ratio);
}

#[cfg(test)]
mod tests {
    use super::*;

    const BOUNDS: Bounds = Bounds { left: 100, top: 100, right: 500, bottom: 600 };

    #[test]
    fn side_drag_derives_height_from_width() {
        let out = constrain(BOUNDS, Edge::Right, 0.8, 0, 0);
        assert_eq!((out.right - out.left, out.bottom - out.top), (400, 500));
        assert_eq!((out.left, out.top), (100, 100));
    }

    #[test]
    fn top_drag_derives_width_from_height() {
        let out = constrain(BOUNDS, Edge::Bottom, 0.5, 0, 0);
        assert_eq!((out.right - out.left, out.bottom - out.top), (250, 500));
    }

    #[test]
    fn top_corner_drags_keep_the_bottom_edge_fixed() {
        let out = constrain(BOUNDS, Edge::TopRight, 0.5, 0, 0);
        assert_eq!(out.bottom, 600);
        assert_eq!(out.bottom - out.top, 800);
    }

    #[test]
    fn frame_extras_are_excluded_from_the_ratio() {
        let out = constrain(BOUNDS, Edge::Right, 0.5, 10, 30);
        assert_eq!((out.right - out.left - 10) * 2, out.bottom - out.top - 30);
    }

    #[test]
    fn disabled_ratio_is_none() {
        set_ratio(None);
        assert_eq!(current_ratio(), None);
        set_ratio(Some(0.9));
        assert_eq!(current_ratio(), Some(0.9));
        set_ratio(None);
    }
}
