//! The commands the UI calls. Each is a thin wrapper around the controller;
//! argument names arrive from JavaScript in camelCase.

use std::sync::Arc;

use rustpp_core::controller::Controller;
use rustpp_core::types::{AppState, DevicePatch, ManualServer, OpResult, Settings};
use serde_json::Value;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_opener::OpenerExt as _;

use crate::host::DesktopHost;

type Ctl<'a> = State<'a, Controller>;
/// Async commands that borrow state must return a `Result`.
type Async<T> = Result<T, String>;

#[tauri::command]
pub fn get_state(ctl: Ctl) -> AppState {
    ctl.state()
}

/* pairing and credentials */

#[tauri::command]
pub async fn start_pairing(ctl: Ctl<'_>) -> Async<OpResult> {
    Ok(ctl.start_pairing().await)
}

#[tauri::command]
pub fn clear_credentials(ctl: Ctl) {
    ctl.clear_credentials()
}

#[tauri::command]
pub fn import_credentials(ctl: Ctl, json: String) -> OpResult {
    ctl.import_credentials(&json)
}

#[tauri::command]
pub fn export_credentials(ctl: Ctl) -> Option<String> {
    ctl.export_credentials()
}

/* servers */

#[tauri::command]
pub fn select_server(ctl: Ctl, id: String) -> OpResult {
    ctl.select_server(&id)
}

#[tauri::command]
pub fn remove_server(ctl: Ctl, id: String) {
    ctl.remove_server(&id)
}

#[tauri::command]
pub fn rename_server(ctl: Ctl, id: String, name: String) {
    ctl.rename_server(&id, &name)
}

#[tauri::command]
pub fn reconnect(ctl: Ctl) {
    ctl.reconnect()
}

#[tauri::command]
pub fn add_server_manually(ctl: Ctl, input: ManualServer) -> OpResult {
    ctl.add_server_manually(input)
}

#[tauri::command]
pub fn refresh_map(ctl: Ctl) {
    ctl.refresh_map()
}

/* devices */

#[tauri::command]
pub async fn set_switch(ctl: Ctl<'_>, entity_id: String, value: bool) -> Async<OpResult> {
    Ok(ctl.set_switch(&entity_id, value).await)
}

#[tauri::command]
pub async fn refresh_device(ctl: Ctl<'_>, entity_id: String) -> Async<()> {
    ctl.refresh_device(&entity_id).await;
    Ok(())
}

#[tauri::command]
pub fn remove_device(ctl: Ctl, entity_id: String) {
    ctl.remove_device(&entity_id)
}

#[tauri::command]
pub fn update_device(ctl: Ctl, entity_id: String, patch: DevicePatch) {
    ctl.update_device(&entity_id, patch)
}

/* team */

#[tauri::command]
pub async fn send_team_message(ctl: Ctl<'_>, message: String) -> Async<OpResult> {
    Ok(ctl.send_team_message(&message).await)
}

#[tauri::command]
pub async fn promote_to_leader(ctl: Ctl<'_>, steam_id: String) -> Async<OpResult> {
    Ok(ctl.promote_to_leader(&steam_id).await)
}

/* settings and alerts */

#[tauri::command]
pub fn update_settings(ctl: Ctl, patch: Value) -> Settings {
    ctl.update_settings(&patch)
}

#[tauri::command]
pub fn set_alert_rule(ctl: Ctl, kind: String, patch: Value) -> Settings {
    ctl.set_alert_rule(&kind, &patch)
}

#[tauri::command]
pub fn bulk_set_alerts(ctl: Ctl, kinds: Vec<String>, patch: Value) -> Settings {
    ctl.bulk_set_alerts(&kinds, &patch)
}

#[tauri::command]
pub fn reset_alerts(ctl: Ctl) -> Settings {
    ctl.reset_alerts()
}

/* events */

#[tauri::command]
pub fn mark_events_read(ctl: Ctl) {
    ctl.mark_events_read()
}

#[tauri::command]
pub fn clear_events(ctl: Ctl) {
    ctl.clear_events()
}

#[tauri::command]
pub fn test_notification(ctl: Ctl, kind: String) {
    ctl.test_notification(&kind)
}

/* cameras */

#[tauri::command]
pub fn save_camera(ctl: Ctl, camera_id: String, name: String) -> OpResult {
    ctl.save_camera(&camera_id, &name)
}

#[tauri::command]
pub fn remove_camera(ctl: Ctl, camera_id: String) {
    ctl.remove_camera(&camera_id)
}

/// Opens a camera. Frames arrive on `on_frame` as binary messages:
/// width and height as little-endian u32, then RGBA rows top first.
#[tauri::command]
pub fn open_camera(
    ctl: Ctl,
    host: State<'_, Arc<DesktopHost>>,
    camera_id: String,
    on_frame: Channel<InvokeResponseBody>,
) -> OpResult {
    host.set_camera_channel(Some(on_frame));
    let result = ctl.open_camera(&camera_id);
    if !result.ok {
        host.set_camera_channel(None);
    }
    result
}

#[tauri::command]
pub fn close_camera(ctl: Ctl, host: State<'_, Arc<DesktopHost>>) {
    ctl.close_camera();
    host.set_camera_channel(None);
}

#[tauri::command]
pub fn camera_input(ctl: Ctl, buttons: i32, dx: f32, dy: f32) {
    ctl.camera_input(buttons, dx, dy)
}

/* window */

#[tauri::command]
pub fn window_minimize(window: WebviewWindow) {
    let _ = window.minimize();
}

#[tauri::command]
pub fn window_maximize(window: WebviewWindow) {
    let maximized = window.is_maximized().unwrap_or(false);
    let _ = if maximized { window.unmaximize() } else { window.maximize() };
}

#[tauri::command]
pub fn window_close(window: WebviewWindow) {
    // goes through the close handler, which hides to the tray if enabled
    let _ = window.close();
}

#[tauri::command]
pub fn open_external(app: AppHandle, url: String) {
    let lower = url.to_ascii_lowercase();
    if lower.starts_with("https://") || lower.starts_with("http://") {
        let _ = app.opener().open_url(url, None::<&str>);
    }
}

/// Brings the main window to the front.
pub fn focus_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}
