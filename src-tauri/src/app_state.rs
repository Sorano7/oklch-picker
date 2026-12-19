use serde::{Deserialize, Serialize};
use std::fs;
use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, WebviewWindow};

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct WindowState {
    pub x: i32,
    pub y: i32,
    // Logical (DPI-independent) inner size.
    pub width: f64,
    pub height: f64,
    // Absent in files written when sizes were stored in physical pixels.
    #[serde(default)]
    pub logical: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct PersistState {
    #[serde(default)]
    pub window: Option<WindowState>,
    pub color: [f64; 3], // [l, c, h]
    pub locked: bool,
    pub always_on_top: bool,
    pub compact: bool,
}

impl Default for PersistState {
    fn default() -> Self {
        PersistState {
            window: None,
            color: [0.72, 0.15, 30.0],
            locked: true,
            always_on_top: true,
            compact: false,
        }
    }
}

fn state_path(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("state.json"))
}

fn load_raw(app: &AppHandle) -> PersistState {
    let Some(path) = state_path(app) else {
        return PersistState::default();
    };
    let Ok(data) = fs::read_to_string(&path) else {
        return PersistState::default();
    };
    let Ok(mut s) = serde_json::from_str::<PersistState>(&data) else {
        return PersistState::default();
    };
    let [l, c, h] = s.color;
    if !(0.0..=1.0).contains(&l) || !(0.0..=0.5).contains(&c) || !(0.0..360.0).contains(&h) {
        s.color = [0.72, 0.15, 30.0];
    }
    if let Some(ref ws) = s.window {
        if !ws.logical || !(200.0..=4000.0).contains(&ws.width) || !(200.0..=4000.0).contains(&ws.height) {
            s.window = None;
        }
    }
    s
}

fn position_is_visible(win: &WebviewWindow, x: i32, y: i32) -> bool {
    win.available_monitors().unwrap_or_default().iter().any(|monitor| {
        let origin = monitor.position();
        let size = monitor.size();
        x >= origin.x
            && y >= origin.y
            && x < origin.x + size.width as i32
            && y < origin.y + size.height as i32
    })
}

fn apply_size(win: &WebviewWindow, ws: &WindowState) {
    let _ = win.set_size(LogicalSize::new(ws.width, ws.height));
}

// Called from lib.rs setup while the window is still hidden.
pub fn restore_window(app: &AppHandle) {
    let Some(ws) = load_raw(app).window else { return };
    let Some(win) = app.get_webview_window("main") else { return };
    if position_is_visible(&win, ws.x, ws.y) {
        let _ = win.set_position(PhysicalPosition::new(ws.x, ws.y));
    }
    apply_size(&win, &ws);
}

// Reapplies the size once DPI changes from the move have settled, then shows the window.
#[tauri::command]
pub fn window_show(app: AppHandle) -> Result<(), String> {
    let win = app
        .get_webview_window("main")
        .ok_or_else(|| "no window".to_string())?;
    if let Some(ws) = load_raw(&app).window {
        apply_size(&win, &ws);
    }
    win.show().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn state_load(app: AppHandle) -> PersistState {
    load_raw(&app)
}

#[tauri::command]
pub fn state_save(
    app: AppHandle,
    color: [f64; 3],
    locked: bool,
    always_on_top: bool,
    compact: bool,
) -> Result<(), String> {
    let win = app
        .get_webview_window("main")
        .ok_or_else(|| "no window".to_string())?;
    let pos = win.outer_position().map_err(|e| e.to_string())?;
    let scale = win.scale_factor().map_err(|e| e.to_string())?;
    let size = win.inner_size().map_err(|e| e.to_string())?.to_logical::<f64>(scale);

    let state = PersistState {
        window: Some(WindowState {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
            logical: true,
        }),
        color,
        locked,
        always_on_top,
        compact,
    };

    let path = state_path(&app).ok_or_else(|| "cannot determine config dir".to_string())?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let data = serde_json::to_string_pretty(&state).map_err(|e| e.to_string())?;
    fs::write(&path, data).map_err(|e| e.to_string())?;
    Ok(())
}
