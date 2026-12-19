mod app_state;
mod aspect;
mod csp;
mod echo_filter;
mod focus;

use csp::CspState;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(CspState::default())
        .setup(|app| {
            app_state::restore_window(app.handle());
            if let Some(window) = app.get_webview_window("main") {
                aspect::install(&window);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            csp::csp_connect,
            csp::csp_set_color,
            csp::csp_poll_color,
            csp::csp_heartbeat,
            csp::csp_get_status,
            csp::csp_get_settings,
            csp::csp_save_settings,
            app_state::state_load,
            app_state::state_save,
            app_state::window_show,
            aspect::window_set_aspect_ratio,
            focus::focus_csp_window,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
