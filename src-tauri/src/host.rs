//! The desktop side of [`rustpp_core::controller::Host`]: events to the UI,
//! OS notifications, autostart, the tray's mute item, camera frames and the
//! Steam sign-in window.

use std::sync::{Arc, Mutex};

use futures_util::future::BoxFuture;
use rustpp_core::controller::Host;
use rustpp_core::rustplus::camera::CameraEntity;
use rustpp_core::types::{GameEvent, PairingProgress, ToastPayload};
use serde_json::Value;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::menu::CheckMenuItem;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent, Wry};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_notification::NotificationExt as _;

/// The Rust+ login page detects the official mobile app by looking for
/// `window.ReactNativeWebView` and hands it the Steam result. This defines
/// the same object, only on Facepunch's own page, and turns the result into a
/// navigation to an address that can never resolve, which the window
/// intercepts. Steam's pop-ups are kept in the same window.
const STEAM_BRIDGE: &str = r#"(function () {
  window.open = function (url) { if (url) { location.href = url; } return null; };
  if (location.hostname !== 'companion-rust.facepunch.com') return;
  window.ReactNativeWebView = {
    postMessage: function (message) {
      location.href = 'https://rustpp-auth.invalid/?d=' + encodeURIComponent(String(message));
    }
  };
})();"#;
const SENTINEL_HOST: &str = "rustpp-auth.invalid";
const STEAM_WINDOW: &str = "steam-login";

pub struct DesktopHost {
    app: AppHandle,
    camera: Mutex<Option<Channel<InvokeResponseBody>>>,
    last_entities: Mutex<Vec<CameraEntity>>,
    mute_item: Mutex<Option<CheckMenuItem<Wry>>>,
}

impl DesktopHost {
    pub fn new(app: AppHandle) -> Self {
        DesktopHost { app, camera: Mutex::new(None), last_entities: Mutex::new(Vec::new()), mute_item: Mutex::new(None) }
    }

    pub fn set_mute_item(&self, item: CheckMenuItem<Wry>) {
        *self.mute_item.lock().unwrap() = Some(item);
    }

    /// Where camera frames go. Replaced each time the UI opens a camera.
    pub fn set_camera_channel(&self, channel: Option<Channel<InvokeResponseBody>>) {
        *self.camera.lock().unwrap() = channel;
        self.last_entities.lock().unwrap().clear();
    }
}

impl Host for DesktopHost {
    fn state(&self, patch: Value) {
        if let Some(muted) = patch.pointer("/settings/masterMute").and_then(Value::as_bool) {
            if let Some(item) = self.mute_item.lock().unwrap().as_ref() {
                let _ = item.set_checked(muted);
            }
        }
        let _ = self.app.emit("app:state", patch);
    }

    fn event(&self, event: &GameEvent) {
        let _ = self.app.emit("app:event", event);
    }

    fn toast(&self, toast: &ToastPayload) {
        let _ = self.app.emit("app:toast", toast);
    }

    fn notify_desktop(&self, title: &str, body: &str, _event_id: &str) {
        if let Err(e) = self.app.notification().builder().title(title).body(body).show() {
            tracing::warn!("notification failed: {e}");
        }
    }

    fn pairing(&self, progress: &PairingProgress) {
        let _ = self.app.emit("app:pairing", progress);
    }

    fn camera_frame(&self, _camera_id: &str, width: u32, height: u32, rgba: Arc<Vec<u8>>, entities: &[CameraEntity]) {
        let channel = self.camera.lock().unwrap().clone();
        let Some(channel) = channel else { return };
        // [width u32 LE][height u32 LE][RGBA rows, top first]
        let mut buf = Vec::with_capacity(8 + rgba.len());
        buf.extend_from_slice(&width.to_le_bytes());
        buf.extend_from_slice(&height.to_le_bytes());
        buf.extend_from_slice(&rgba);
        if channel.send(InvokeResponseBody::Raw(buf)).is_err() {
            *self.camera.lock().unwrap() = None;
            return;
        }
        let mut last = self.last_entities.lock().unwrap();
        if last.as_slice() != entities {
            *last = entities.to_vec();
            let _ = self.app.emit("app:cameraEntities", entities);
        }
    }

    fn set_autostart(&self, enabled: bool, _start_minimized: bool) {
        let launcher = self.app.autolaunch();
        let result = if enabled { launcher.enable() } else { launcher.disable() };
        if let Err(e) = result {
            tracing::warn!("could not change launch on startup: {e}");
        }
    }

    fn steam_login(&self) -> BoxFuture<'static, Result<String, String>> {
        let app = self.app.clone();
        Box::pin(async move { steam_login(app).await })
    }
}

async fn steam_login(app: AppHandle) -> Result<String, String> {
    if let Some(old) = app.get_webview_window(STEAM_WINDOW) {
        let _ = old.destroy();
    }
    let (tx, rx) = tokio::sync::oneshot::channel::<Result<String, String>>();
    let tx = Arc::new(Mutex::new(Some(tx)));

    let url = rustpp_core::pairing::LOGIN_URL.parse().map_err(|_| "Bad sign-in address.".to_string())?;
    let on_nav = tx.clone();
    let window = WebviewWindowBuilder::new(&app, STEAM_WINDOW, WebviewUrl::External(url))
        .title("Sign in with Steam")
        .inner_size(820.0, 900.0)
        .incognito(true)
        .initialization_script(STEAM_BRIDGE)
        .on_navigation(move |url| {
            if url.host_str() != Some(SENTINEL_HOST) {
                return true;
            }
            let payload = url.query_pairs().find(|(k, _)| k == "d").map(|(_, v)| v.into_owned()).unwrap_or_default();
            if let Some(tx) = on_nav.lock().unwrap().take() {
                let _ = tx.send(Ok(payload));
            }
            false
        })
        .build()
        .map_err(|e| format!("Could not open the sign-in window: {e}"))?;

    let on_close = tx.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            if let Some(tx) = on_close.lock().unwrap().take() {
                let _ = tx.send(Err("The sign-in window was closed.".into()));
            }
        }
    });

    let result = rx.await.unwrap_or_else(|_| Err("Sign-in was cancelled.".into()));
    let _ = window.destroy();
    result
}
