//! The application controller: owns the store, the Rust+ session and the FCM
//! listener, turns what they report into state for the UI and events, and
//! carries out the commands the UI sends.
//!
//! The desktop shell plugs in through [`Host`]. The controller never holds
//! its lock across an `await`, so a slow server or a stuck request can not
//! freeze the rest of the app. Anything the user would hate to lose
//! (servers, devices, cameras, settings, credentials) is written to disk the
//! moment it changes; the event feed and push ids are saved every few
//! seconds by the autosave task.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use futures_util::future::BoxFuture;
use serde_json::{json, Map, Value};
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

use crate::catalog;
use crate::clock::{format_duration, now_ms, now_secs};
use crate::engine::{make_event, EventEngine, EventExtra};
use crate::fcm::listener::{spawn_listener, FcmEvent, ListenerHandle};
use crate::notify::Notifier;
use crate::pairing;
use crate::push::{self, RustPlusPush};
use crate::rustplus::camera::CameraEntity;
use crate::rustplus::convert::{self, EntityPayload};
use crate::rustplus::session::{self, CameraEvent, Intervals, SessionEvent, SessionHandle};
use crate::rustplus::{Endpoint, Req, RpError};
use crate::store::{merge_settings, Store, MAX_EVENTS};
use crate::types::{
    ActiveCamera, AlertRule, AppState, AutoDayNight, CameraStatus, ConnectionStatus, Credentials, DevicePatch, DeviceType,
    FcmCredentials, GameEvent, GameTime, ManualServer, MapMeta, OpResult, PairedServer, PairingProgress, PairingStep,
    SavedCamera, ServerInfo, Settings, SmartDevice, TeamChatMessage, TeamState, ToastPayload,
};

const DECAY_WARNING_SECS: i64 = 6 * 3600;
const DEVICE_REFRESH_EVERY: Duration = Duration::from_secs(120);
const DEVICE_REFRESH_GAP: Duration = Duration::from_millis(400);
const AUTOSAVE_EVERY: Duration = Duration::from_secs(3);
const MAX_CHAT: usize = 200;

/// What the desktop shell provides. Every method is called from a tokio task
/// while the controller's lock is held, so each must return quickly and none
/// may call back into the controller synchronously.
pub trait Host: Send + Sync + 'static {
    /// A partial [`AppState`] (camelCase keys) to merge into the UI's copy.
    fn state(&self, patch: Value);
    /// A new entry in the event feed.
    fn event(&self, event: &GameEvent);
    /// An in-app toast and/or sound.
    fn toast(&self, toast: &ToastPayload);
    /// An OS notification. `event_id` lets a click focus the event.
    fn notify_desktop(&self, title: &str, body: &str, event_id: &str);
    fn pairing(&self, progress: &PairingProgress);
    /// A decoded camera frame, RGBA, top row first.
    fn camera_frame(&self, camera_id: &str, width: u32, height: u32, rgba: Arc<Vec<u8>>, entities: &[CameraEntity]);
    /// Applies "launch on startup" to the operating system.
    fn set_autostart(&self, enabled: bool, start_minimized: bool);
    /// Opens the Rust+ Steam sign-in and resolves with the JSON the page
    /// posts, or with a message if the user closed it.
    fn steam_login(&self) -> BoxFuture<'static, Result<String, String>>;
}

/// The device kind a pairing push describes.
fn device_type_from(entity_name: Option<&str>, entity_type: Option<&str>) -> DeviceType {
    match entity_name {
        Some("Smart Switch") => return DeviceType::Switch,
        Some("Smart Alarm") => return DeviceType::Alarm,
        Some("Storage Monitor") => return DeviceType::Storage,
        _ => {}
    }
    match entity_type.and_then(|t| t.parse::<i32>().ok()) {
        Some(2) => DeviceType::Alarm,
        Some(3) => DeviceType::Storage,
        _ => DeviceType::Switch,
    }
}

fn type_label(t: DeviceType) -> &'static str {
    match t {
        DeviceType::Switch => "switch",
        DeviceType::Alarm => "alarm",
        DeviceType::Storage => "storage",
    }
}

/// What an auto day/night switch should be set to when the in-game day
/// state changes, if anything.
pub fn day_night_target(mode: AutoDayNight, is_day: bool) -> Option<bool> {
    match mode {
        AutoDayNight::Off => None,
        AutoDayNight::OnAtNight => Some(!is_day),
        AutoDayNight::OnAtDay => Some(is_day),
    }
}

/// Builds the connection details for a paired server, or explains what is
/// wrong with them.
pub fn endpoint_for(server: &PairedServer) -> Result<Endpoint, String> {
    let ip = server.ip.trim();
    if ip.is_empty() {
        return Err("The server address is empty.".into());
    }
    let port = server.port.trim().parse::<u16>().map_err(|_| format!("The port \"{}\" is not valid.", server.port))?;
    let player_id =
        server.player_id.trim().parse::<u64>().map_err(|_| "The Steam ID for this server is not valid.".to_string())?;
    let player_token =
        server.player_token.trim().parse::<i32>().map_err(|_| "The player token for this server is not valid.".to_string())?;
    Ok(Endpoint { ip: ip.to_string(), port, player_id, player_token })
}

/// Reads exported credentials in any of the shapes Rust++ and rustplus.js
/// have written.
pub fn parse_credentials(json_text: &str, now: i64) -> Result<Credentials, String> {
    const BAD: &str = "fcm_credentials needs gcm.androidId and gcm.securityToken.";
    let v: Value = serde_json::from_str(json_text).map_err(|_| "That is not valid JSON.".to_string())?;
    let fcm_value = v.get("fcm_credentials").or_else(|| v.get("fcm")).cloned().ok_or(BAD)?;
    let fcm: FcmCredentials = serde_json::from_value(fcm_value).map_err(|_| BAD.to_string())?;
    if fcm.gcm.android_id.is_empty() || fcm.gcm.security_token.is_empty() {
        return Err(BAD.into());
    }
    let text = |keys: &[&str]| {
        keys.iter()
            .find_map(|k| match v.get(*k) {
                Some(Value::String(s)) => Some(s.clone()),
                Some(Value::Number(n)) => Some(n.to_string()),
                _ => None,
            })
            .unwrap_or_default()
    };
    Ok(Credentials {
        fcm,
        expo_push_token: text(&["expo_push_token", "expoPushToken"]),
        rustplus_auth_token: text(&["rustplus_auth_token", "rustplusAuthToken"]),
        steam_id: text(&["steamId", "SteamId", "steam_id"]),
        issued_at: now,
    })
}

pub fn export_credentials(c: &Credentials) -> String {
    serde_json::to_string_pretty(&json!({
        "fcm_credentials": c.fcm,
        "expo_push_token": c.expo_push_token,
        "rustplus_auth_token": c.rustplus_auth_token,
        "steamId": c.steam_id,
    }))
    .unwrap_or_default()
}

fn intervals(settings: &Settings) -> Intervals {
    Intervals { team: Duration::from_millis(settings.poll_team), info: Duration::from_millis(settings.poll_info) }
}

fn trim_chat(chat: &mut Vec<TeamChatMessage>) {
    let len = chat.len();
    if len > MAX_CHAT {
        chat.drain(..len - MAX_CHAT);
    }
}

/* ------------------------------------------------------------------ */
/* Controller                                                          */
/* ------------------------------------------------------------------ */

#[derive(Clone)]
pub struct Controller {
    shared: Arc<Shared>,
}

struct Shared {
    host: Arc<dyn Host>,
    inner: Mutex<Inner>,
}

struct Inner {
    store: Store,
    notifier: Notifier,

    // push notifications
    listener: Option<ListenerHandle>,
    listener_pump: Option<JoinHandle<()>>,
    fcm_listening: bool,
    pairing_busy: bool,

    // the active server; `generation` changes on every switch so late
    // results from the previous server are ignored
    generation: u64,
    session: Option<Arc<SessionHandle>>,
    session_pump: Option<JoinHandle<()>>,
    refresh_task: Option<JoinHandle<()>>,
    engine: Option<EventEngine>,
    connection: ConnectionStatus,
    connection_error: Option<String>,
    via_proxy: bool,
    info: Option<ServerInfo>,
    time: Option<GameTime>,
    team: Option<TeamState>,
    map: Option<MapMeta>,
    chat: Vec<TeamChatMessage>,
    last_day_state: Option<bool>,
    decay_warned: HashSet<String>,
    camera: Option<ActiveCamera>,

    autosave: Option<JoinHandle<()>>,
}

impl Inner {
    fn active_id(&self) -> Option<String> {
        self.store.data().settings.active_server_id.clone()
    }

    fn active_server(&self) -> Option<&PairedServer> {
        let id = self.active_id()?;
        self.store.data().servers.iter().find(|s| s.id == id)
    }

    fn active_devices(&self) -> Vec<SmartDevice> {
        let id = self.active_id();
        self.store.data().devices.iter().filter(|d| Some(&d.server_id) == id.as_ref()).cloned().collect()
    }

    fn active_cameras(&self) -> Vec<SavedCamera> {
        let id = self.active_id();
        self.store.data().cameras.iter().filter(|c| Some(&c.server_id) == id.as_ref()).cloned().collect()
    }

    fn device_index(&self, entity_id: &str) -> Option<usize> {
        let id = self.active_id()?;
        self.store.data().devices.iter().position(|d| d.entity_id == entity_id && d.server_id == id)
    }

    fn save(&mut self) {
        if let Err(e) = self.store.flush() {
            tracing::error!("could not save: {e}");
        }
    }

    fn stop_session(&mut self) {
        self.generation += 1;
        if let Some(t) = self.session_pump.take() {
            t.abort();
        }
        if let Some(t) = self.refresh_task.take() {
            t.abort();
        }
        self.session = None;
        self.engine = None;
        self.connection = ConnectionStatus::Disconnected;
        self.connection_error = None;
        self.via_proxy = false;
        self.info = None;
        self.time = None;
        self.team = None;
        self.map = None;
        self.chat.clear();
        // the original kept this across servers and could flip switches on
        // the new server from the old server's day/night state
        self.last_day_state = None;
        self.camera = None;
    }

    fn stop_listener(&mut self) {
        self.listener = None;
        if let Some(t) = self.listener_pump.take() {
            t.abort();
        }
        self.fcm_listening = false;
    }
}

impl Controller {
    pub fn new(host: Arc<dyn Host>, store: Store) -> Controller {
        let inner = Inner {
            store,
            notifier: Notifier::new(),
            listener: None,
            listener_pump: None,
            fcm_listening: false,
            pairing_busy: false,
            generation: 0,
            session: None,
            session_pump: None,
            refresh_task: None,
            engine: None,
            connection: ConnectionStatus::Disconnected,
            connection_error: None,
            via_proxy: false,
            info: None,
            time: None,
            team: None,
            map: None,
            chat: Vec::new(),
            last_day_state: None,
            decay_warned: HashSet::new(),
            camera: None,
            autosave: None,
        };
        Controller { shared: Arc::new(Shared { host, inner: Mutex::new(inner) }) }
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        // a panic in one handler must not take every later command with it
        self.shared.inner.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn host(&self) -> &dyn Host {
        &*self.shared.host
    }

    fn patch(&self, patch: Value) {
        self.host().state(patch);
    }

    /// Starts listening for pushes, connects to the active server and starts
    /// the autosave timer. Call once, inside a tokio runtime.
    pub fn start(&self) {
        if self.lock().store.data().credentials.is_some() {
            self.start_listening();
        }

        {
            let mut inner = self.lock();
            let data = inner.store.data();
            let current = data.settings.active_server_id.clone().filter(|id| data.servers.iter().any(|s| &s.id == id));
            // fall back to the first paired server so the app is never idle
            let pick = current.or_else(|| data.servers.first().map(|s| s.id.clone()));
            match pick {
                Some(id) => self.connect_locked(&mut inner, &id),
                None => {
                    if inner.store.data().settings.active_server_id.is_some() {
                        inner.store.data_mut().settings.active_server_id = None;
                    }
                }
            }
        }

        let this = self.clone();
        let autosave = tokio::spawn(async move {
            let mut tick = tokio::time::interval(AUTOSAVE_EVERY);
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            loop {
                tick.tick().await;
                let mut inner = this.lock();
                if inner.store.is_dirty() {
                    inner.save();
                }
            }
        });
        self.lock().autosave = Some(autosave);
        self.patch(json!({ "ready": true }));
    }

    pub fn state(&self) -> AppState {
        let mut inner = self.lock();
        let now = now_ms();
        let deaths = inner.engine.as_mut().map(|e| e.death_markers(now)).unwrap_or_default();
        let data = inner.store.data();
        AppState {
            ready: true,
            has_credentials: data.credentials.is_some(),
            steam_id: data.credentials.as_ref().map(|c| c.steam_id.clone()),
            fcm_listening: inner.fcm_listening,
            servers: data.servers.clone(),
            active_server_id: data.settings.active_server_id.clone(),
            connection: inner.connection,
            connection_error: inner.connection_error.clone(),
            info: inner.info.clone(),
            time: inner.time.clone(),
            team: inner.team.clone(),
            map: inner.map.clone(),
            devices: inner.active_devices(),
            events: data.events.clone(),
            chat: inner.chat.clone(),
            settings: data.settings.clone(),
            deaths,
            via_proxy: inner.via_proxy,
            cameras: inner.active_cameras(),
            active_camera: inner.camera.clone(),
        }
    }

    pub fn settings(&self) -> Settings {
        self.lock().store.data().settings.clone()
    }

    /// Stops everything and saves.
    pub fn shutdown(&self) {
        let mut inner = self.lock();
        inner.stop_session();
        inner.stop_listener();
        if let Some(t) = inner.autosave.take() {
            t.abort();
        }
        inner.save();
    }

    /* -------------------------------------------------------------- */
    /* Events                                                          */
    /* -------------------------------------------------------------- */

    fn emit(&self, inner: &mut Inner, kind: &str, title: String, body: String, extra: EventExtra) {
        let server_id = inner.active_id().unwrap_or_default();
        if let Some(event) = make_event(kind, &server_id, title, body, extra, now_ms()) {
            self.record(inner, event);
        }
    }

    fn record(&self, inner: &mut Inner, event: GameEvent) {
        let events = &mut inner.store.data_mut().events;
        events.insert(0, event.clone());
        events.truncate(MAX_EVENTS);
        self.host().event(&event);
        self.patch(json!({ "events": inner.store.data().events }));
        self.deliver(inner, &event, false);
    }

    fn deliver(&self, inner: &mut Inner, event: &GameEvent, force: bool) {
        let settings = inner.store.data().settings.clone();
        let delivery = inner.notifier.plan(event, &settings, force, now_ms());
        if let Some((title, body)) = &delivery.desktop {
            self.host().notify_desktop(title, body, &event.id);
        }
        if let Some(toast) = &delivery.toast {
            self.host().toast(toast);
        }
        if let (Some(line), Some(session)) = (delivery.team_chat, inner.session.clone()) {
            tokio::spawn(async move {
                if let Err(e) = session.request(Req::SendTeamMessage(line)).await {
                    tracing::warn!("team chat relay failed: {e}");
                }
            });
        }
    }

    pub fn mark_events_read(&self) {
        let mut inner = self.lock();
        for e in &mut inner.store.data_mut().events {
            e.read = true;
        }
        self.patch(json!({ "events": inner.store.data().events }));
    }

    pub fn clear_events(&self) {
        let mut inner = self.lock();
        inner.store.data_mut().events.clear();
        inner.save();
        self.patch(json!({ "events": [] }));
    }

    pub fn test_notification(&self, kind: &str) {
        let Some(def) = catalog::event(kind) else { return };
        let mut inner = self.lock();
        let server_id = inner.active_id().unwrap_or_default();
        let title = format!("{} (test)", def.label);
        if let Some(mut event) = make_event(kind, &server_id, title, def.description.clone(), EventExtra::default(), now_ms()) {
            event.read = true;
            self.deliver(&mut inner, &event, true);
        }
    }

    /* -------------------------------------------------------------- */
    /* Settings                                                        */
    /* -------------------------------------------------------------- */

    /// Merges a partial settings object. Invalid values are ignored one by
    /// one instead of throwing the whole change away.
    pub fn update_settings(&self, patch: &Value) -> Settings {
        let mut inner = self.lock();
        let previous = inner.store.data().settings.clone();
        let mut reset = Vec::new();
        let mut next = merge_settings(&previous, patch, &mut reset);
        // the active server only changes through select_server
        next.active_server_id = previous.active_server_id.clone();
        if !reset.is_empty() {
            tracing::warn!("ignored invalid settings: {reset:?}");
        }
        inner.store.data_mut().settings = next.clone();
        inner.save();

        if let Some(engine) = inner.engine.as_mut() {
            engine.update_settings(next.clone());
        }
        if let Some(session) = &inner.session {
            session.set_intervals(intervals(&next));
        }
        if next.launch_on_startup != previous.launch_on_startup
            || (next.launch_on_startup && next.start_minimized != previous.start_minimized)
        {
            self.host().set_autostart(next.launch_on_startup, next.start_minimized);
        }
        self.patch(json!({ "settings": next }));
        if next.connection_mode != previous.connection_mode {
            if let Some(id) = inner.active_id() {
                self.connect_locked(&mut inner, &id);
            }
        }
        next
    }

    pub fn set_alert_rule(&self, kind: &str, patch: &Value) -> Settings {
        self.bulk_set_alerts(&[kind.to_string()], patch)
    }

    pub fn bulk_set_alerts(&self, kinds: &[String], patch: &Value) -> Settings {
        let alerts: Map<String, Value> = kinds.iter().map(|k| (k.clone(), patch.clone())).collect();
        self.update_settings(&json!({ "alerts": alerts }))
    }

    pub fn reset_alerts(&self) -> Settings {
        let defaults: BTreeMap<String, AlertRule> = catalog::default_alert_rules();
        self.update_settings(&json!({ "alerts": defaults }))
    }

    /* -------------------------------------------------------------- */
    /* Credentials, pairing and push                                   */
    /* -------------------------------------------------------------- */

    pub fn export_credentials(&self) -> Option<String> {
        self.lock().store.data().credentials.as_ref().map(export_credentials)
    }

    pub fn import_credentials(&self, json_text: &str) -> OpResult {
        match parse_credentials(json_text, now_ms()) {
            Ok(creds) => {
                self.set_credentials(creds);
                OpResult::ok()
            }
            Err(e) => OpResult::err(e),
        }
    }

    pub fn clear_credentials(&self) {
        let mut inner = self.lock();
        inner.stop_listener();
        let data = inner.store.data_mut();
        data.credentials = None;
        data.push_persistent_ids.clear();
        inner.save();
        self.patch(json!({ "hasCredentials": false, "steamId": null, "fcmListening": false }));
    }

    fn set_credentials(&self, creds: Credentials) {
        let steam_id = creds.steam_id.clone();
        {
            let mut inner = self.lock();
            let same_device =
                inner.store.data().credentials.as_ref().is_some_and(|c| c.fcm.gcm.android_id == creds.fcm.gcm.android_id);
            let data = inner.store.data_mut();
            if !same_device {
                data.push_persistent_ids.clear();
            }
            data.credentials = Some(creds);
            inner.save();
        }
        self.start_listening();
        self.patch(json!({ "hasCredentials": true, "steamId": steam_id }));
    }

    fn progress(&self, step: PairingStep, message: &str) {
        self.host().pairing(&PairingProgress { step, message: message.to_string() });
    }

    /// Runs the whole pairing flow: a virtual Android device, the Expo push
    /// token, the Steam sign-in and the Rust+ registration.
    pub async fn start_pairing(&self) -> OpResult {
        {
            let mut inner = self.lock();
            if inner.pairing_busy {
                return OpResult::err("Pairing is already running.");
            }
            inner.pairing_busy = true;
        }
        let result = self.pair().await;
        self.lock().pairing_busy = false;
        match result {
            Ok(()) => OpResult::ok(),
            Err(message) => {
                self.progress(PairingStep::Error, &message);
                OpResult::err(message)
            }
        }
    }

    async fn pair(&self) -> Result<(), String> {
        // keep an existing device so servers paired with it keep pushing
        let existing = self.lock().store.data().credentials.as_ref().map(|c| c.fcm.clone());
        let fcm = match existing.filter(|f| !f.fcm.token.is_empty()) {
            Some(f) => f,
            None => {
                self.progress(PairingStep::Fcm, "Registering a virtual device with FCM...");
                crate::fcm::register::register().await.map_err(|e| format!("FCM registration failed: {e}"))?
            }
        };

        self.progress(PairingStep::Expo, "Fetching Expo push token...");
        let expo = pairing::expo_push_token(&fcm.fcm.token).await.map_err(|e| format!("Expo token failed: {e}"))?;

        self.progress(PairingStep::Steam, "Waiting for you to sign in with Steam...");
        let payload = self.host().steam_login().await?;
        let auth = pairing::parse_steam_auth(&payload).map_err(|e| e.to_string())?;

        self.progress(PairingStep::Register, "Registering with the Rust companion API...");
        pairing::register_push(&auth.token, &expo).await.map_err(|e| format!("Rust+ registration failed: {e}"))?;

        self.set_credentials(Credentials {
            fcm,
            expo_push_token: expo,
            rustplus_auth_token: auth.token,
            steam_id: auth.steam_id,
            issued_at: now_ms(),
        });
        self.progress(PairingStep::Done, "Paired. Use \"Pair with Rust+\" in game to add servers and devices.");
        Ok(())
    }

    fn start_listening(&self) {
        let (creds, received) = {
            let inner = self.lock();
            let Some(c) = inner.store.data().credentials.as_ref() else { return };
            (c.fcm.gcm.clone(), inner.store.data().push_persistent_ids.clone())
        };
        let (tx, mut rx) = mpsc::unbounded_channel();
        let handle = spawn_listener(creds, received, tx);
        let this = self.clone();
        let pump = tokio::spawn(async move {
            while let Some(ev) = rx.recv().await {
                this.on_fcm(ev);
            }
        });
        let mut inner = self.lock();
        inner.stop_listener();
        inner.listener = Some(handle);
        inner.listener_pump = Some(pump);
    }

    fn on_fcm(&self, ev: FcmEvent) {
        match ev {
            FcmEvent::Connected => {
                self.lock().fcm_listening = true;
                self.patch(json!({ "fcmListening": true }));
            }
            FcmEvent::Disconnected(reason) => {
                tracing::warn!("push connection dropped: {reason}");
                self.lock().fcm_listening = false;
                self.patch(json!({ "fcmListening": false }));
            }
            FcmEvent::Push { persistent_id, data } => self.handle_push(&persistent_id, &data),
        }
    }

    /// Records the push as received, so it is never replayed, and routes it.
    pub(crate) fn handle_push(&self, persistent_id: &str, data: &HashMap<String, String>) {
        let mut inner = self.lock();
        if !persistent_id.is_empty() {
            let ids = &mut inner.store.data_mut().push_persistent_ids;
            if !ids.iter().any(|i| i == persistent_id) {
                ids.push(persistent_id.to_string());
            }
        }
        let Some(push) = push::normalise(data) else { return };
        let kind = push.body_str("type");
        match (push.channel_id.as_str(), kind.as_deref()) {
            ("alarm", _) | (_, Some("alarm")) => self.on_alarm(&mut inner, &push),
            ("player", Some("death")) => self.on_player_death(&mut inner, &push),
            // team presence comes from polling, which also has positions
            ("team", _) => {}
            (_, Some("server")) => self.on_server_pairing(&mut inner, &push),
            (_, Some("entity")) => self.on_entity_pairing(&mut inner, &push),
            _ => {}
        }
    }

    fn on_player_death(&self, inner: &mut Inner, push: &RustPlusPush) {
        let server_name = inner.info.as_ref().map(|i| i.name.clone()).unwrap_or_else(|| "the server".into());
        let title = if push.title.is_empty() { "You died".to_string() } else { push.title.clone() };
        let body = if push.message.is_empty() {
            format!("{} died on {server_name}.", push.body_str("targetName").unwrap_or_else(|| "You".into()))
        } else {
            push.message.clone()
        };
        let extra = EventExtra::meta("steamId", push.body_str("targetId").unwrap_or_default());
        self.emit(inner, "player.death", title, body, extra);
    }

    fn on_server_pairing(&self, inner: &mut Inner, push: &RustPlusPush) {
        let (Some(ip), Some(port)) = (push.body_str("ip"), push.body_str("port")) else { return };
        let id = format!("{ip}:{port}");
        let existing = inner.store.data().servers.iter().position(|s| s.id == id);
        let server = PairedServer {
            id: id.clone(),
            name: push.body_str("name").filter(|n| !n.is_empty()).unwrap_or_else(|| id.clone()),
            desc: push.body_str("desc").unwrap_or_default(),
            img: push.body_str("img").unwrap_or_default(),
            logo: push.body_str("logo").unwrap_or_default(),
            url: push.body_str("url").unwrap_or_default(),
            ip,
            port,
            player_id: push.body_str("playerId").unwrap_or_default(),
            player_token: push.body_str("playerToken").unwrap_or_default(),
            paired_at: now_ms(),
            cache: existing.and_then(|i| inner.store.data().servers[i].cache.clone()),
        };
        let name = server.name.clone();
        let token_changed = existing.is_some_and(|i| {
            let old = &inner.store.data().servers[i];
            old.player_token != server.player_token || old.player_id != server.player_id
        });
        let servers = &mut inner.store.data_mut().servers;
        match existing {
            Some(i) => servers[i] = server,
            None => servers.push(server),
        }
        inner.save();
        self.patch(json!({ "servers": inner.store.data().servers }));
        let title = if existing.is_some() { "Server re-paired" } else { "Server paired" };
        self.emit(inner, "server.connected", title.into(), format!("{name} is ready in Rust++."), EventExtra::default());

        let active = inner.active_id();
        // re-pairing hands out a new token, so the running session is dead
        if active.is_none() || (active.as_deref() == Some(id.as_str()) && token_changed) {
            self.connect_locked(inner, &id);
        }
    }

    fn on_entity_pairing(&self, inner: &mut Inner, push: &RustPlusPush) {
        let (Some(ip), Some(port), Some(entity_id)) = (push.body_str("ip"), push.body_str("port"), push.body_str("entityId"))
        else {
            return;
        };
        let server_id = format!("{ip}:{port}");
        // `entityName` is the device kind ("Smart Switch"), not a user label
        let entity_name = push.body_str("entityName").filter(|s| !s.is_empty());
        let kind = device_type_from(entity_name.as_deref(), push.body_str("entityType").as_deref());
        let existing = inner.store.data().devices.iter().position(|d| d.entity_id == entity_id && d.server_id == server_id);
        let name = match existing {
            Some(i) => {
                let d = &mut inner.store.data_mut().devices[i];
                d.kind = kind;
                d.name.clone()
            }
            None => {
                let device = SmartDevice {
                    entity_id: entity_id.clone(),
                    server_id: server_id.clone(),
                    kind,
                    name: format!("{} {entity_id}", entity_name.unwrap_or_else(|| type_label(kind).to_string())),
                    group: "Ungrouped".into(),
                    paired_at: now_ms(),
                    online: false,
                    value: false,
                    capacity: None,
                    has_protection: None,
                    protection_expiry: None,
                    items: None,
                    notify_on_trigger: Some(true),
                    auto_day_night: Some(AutoDayNight::Off),
                    x: None,
                    y: None,
                };
                let name = device.name.clone();
                inner.store.data_mut().devices.push(device);
                name
            }
        };
        inner.save();
        self.patch(json!({ "devices": inner.active_devices() }));
        self.emit(
            inner,
            "device.online",
            format!("{name} paired"),
            format!("Smart {} added to Rust++.", type_label(kind)),
            EventExtra::meta("entityId", entity_id.clone()),
        );
        if inner.active_id().as_deref() == Some(server_id.as_str()) {
            let this = self.clone();
            tokio::spawn(async move { this.refresh_device(&entity_id).await });
        }
    }

    fn on_alarm(&self, inner: &mut Inner, push: &RustPlusPush) {
        let server_id = match (push.body_str("ip"), push.body_str("port")) {
            (Some(ip), Some(port)) => Some(format!("{ip}:{port}")),
            _ => None,
        };
        let entity_id = push.body_str("entityId");
        let device = inner.store.data().devices.iter().find(|d| {
            d.kind == DeviceType::Alarm
                && Some(&d.server_id) == server_id.as_ref()
                && match &entity_id {
                    Some(id) => &d.entity_id == id,
                    None => d.name == push.title,
                }
        });
        if device.is_some_and(|d| d.notify_on_trigger == Some(false)) {
            return;
        }
        let title = if push.title.is_empty() { "Smart Alarm".to_string() } else { push.title.clone() };
        let body = if push.message.is_empty() { "A Smart Alarm was triggered.".to_string() } else { push.message.clone() };
        let extra = EventExtra::meta("serverId", server_id.unwrap_or_default());
        self.emit(inner, "alarm.triggered", title, body, extra);
    }

    /* -------------------------------------------------------------- */
    /* Servers                                                         */
    /* -------------------------------------------------------------- */

    pub fn select_server(&self, server_id: &str) -> OpResult {
        let mut inner = self.lock();
        if !inner.store.data().servers.iter().any(|s| s.id == server_id) {
            return OpResult::err("That server is not paired.");
        }
        self.connect_locked(&mut inner, server_id);
        OpResult::ok()
    }

    pub fn reconnect(&self) {
        let mut inner = self.lock();
        if let Some(id) = inner.active_id() {
            self.connect_locked(&mut inner, &id);
        }
    }

    fn connect_locked(&self, inner: &mut Inner, server_id: &str) {
        inner.stop_session();
        if inner.store.data().settings.active_server_id.as_deref() != Some(server_id) {
            inner.store.data_mut().settings.active_server_id = Some(server_id.to_string());
            inner.save();
        }
        let generation = inner.generation;
        let Some(server) = inner.active_server().cloned() else { return };
        let settings = inner.store.data().settings.clone();
        inner.info = server.cache.clone();

        match endpoint_for(&server) {
            Err(error) => {
                inner.connection = ConnectionStatus::Error;
                inner.connection_error = Some(error);
            }
            Ok(endpoint) => {
                let mut engine = EventEngine::new(server_id, settings.clone());
                engine.set_self(Some(server.player_id.clone()));
                inner.engine = Some(engine);

                let (tx, mut rx) = mpsc::unbounded_channel();
                inner.session = Some(Arc::new(session::spawn(endpoint, settings.connection_mode, intervals(&settings), tx)));
                let this = self.clone();
                inner.session_pump = Some(tokio::spawn(async move {
                    while let Some(ev) = rx.recv().await {
                        this.on_session(generation, ev);
                    }
                }));
            }
        }
        self.patch_server_switch(inner);
    }

    fn patch_server_switch(&self, inner: &Inner) {
        let data = inner.store.data();
        self.patch(json!({
            "activeServerId": data.settings.active_server_id,
            "settings": data.settings,
            "connection": inner.connection,
            "connectionError": inner.connection_error,
            "viaProxy": inner.via_proxy,
            "info": inner.info,
            "time": null,
            "team": null,
            "map": null,
            "chat": [],
            "deaths": [],
            "devices": inner.active_devices(),
            "cameras": inner.active_cameras(),
            "activeCamera": null,
        }));
    }

    pub fn add_server_manually(&self, input: ManualServer) -> OpResult {
        let ip = input.ip.trim().to_string();
        let port = input.port.trim().to_string();
        if ip.is_empty() || port.is_empty() || input.player_id.trim().is_empty() || input.player_token.trim().is_empty() {
            return OpResult::err("All fields are required.");
        }
        let id = format!("{ip}:{port}");
        let mut server = PairedServer {
            id: id.clone(),
            name: if input.name.trim().is_empty() { id.clone() } else { input.name.trim().to_string() },
            desc: String::new(),
            img: String::new(),
            logo: String::new(),
            url: String::new(),
            ip,
            port,
            player_id: input.player_id.trim().to_string(),
            player_token: input.player_token.trim().to_string(),
            paired_at: now_ms(),
            cache: None,
        };
        if let Err(e) = endpoint_for(&server) {
            return OpResult::err(e);
        }
        let mut inner = self.lock();
        let servers = &mut inner.store.data_mut().servers;
        match servers.iter().position(|s| s.id == id) {
            Some(i) => {
                server.cache = servers[i].cache.take();
                servers[i] = server;
            }
            None => servers.push(server),
        }
        inner.save();
        self.patch(json!({ "servers": inner.store.data().servers }));
        self.connect_locked(&mut inner, &id);
        OpResult::ok()
    }

    pub fn remove_server(&self, server_id: &str) {
        let mut inner = self.lock();
        let data = inner.store.data_mut();
        data.servers.retain(|s| s.id != server_id);
        data.devices.retain(|d| d.server_id != server_id);
        data.cameras.retain(|c| c.server_id != server_id);
        if data.settings.active_server_id.as_deref() == Some(server_id) {
            let next = data.servers.first().map(|s| s.id.clone());
            data.settings.active_server_id = next.clone();
            match next {
                Some(id) => self.connect_locked(&mut inner, &id),
                None => {
                    inner.stop_session();
                    self.patch_server_switch(&inner);
                }
            }
        }
        inner.save();
        self.patch(json!({ "servers": inner.store.data().servers, "devices": inner.active_devices() }));
    }

    pub fn rename_server(&self, server_id: &str, name: &str) {
        let name = name.trim();
        if name.is_empty() {
            return;
        }
        let mut inner = self.lock();
        if let Some(s) = inner.store.data_mut().servers.iter_mut().find(|s| s.id == server_id) {
            s.name = name.to_string();
        }
        inner.save();
        self.patch(json!({ "servers": inner.store.data().servers }));
    }

    /* -------------------------------------------------------------- */
    /* Session events                                                  */
    /* -------------------------------------------------------------- */

    fn on_session(&self, generation: u64, ev: SessionEvent) {
        let mut guard = self.lock();
        let inner = &mut *guard;
        if inner.generation != generation {
            return;
        }
        let now = now_ms();
        match ev {
            SessionEvent::Status { status, error, via_proxy } => self.on_status(inner, generation, status, error, via_proxy),
            SessionEvent::Info(info) => {
                let events = inner.engine.as_mut().map(|e| e.set_info(info.clone(), now)).unwrap_or_default();
                if let Some(id) = inner.active_id() {
                    if let Some(s) = inner.store.data_mut().servers.iter_mut().find(|s| s.id == id) {
                        if !info.name.is_empty() {
                            s.name = info.name.clone();
                        }
                        s.cache = Some(info.clone());
                    }
                }
                if let Some(map) = inner.map.as_mut() {
                    map.map_size = info.map_size;
                }
                inner.info = Some(info);
                self.patch(json!({ "info": inner.info, "servers": inner.store.data().servers }));
                for e in events {
                    self.record(inner, e);
                }
            }
            SessionEvent::Time(time) => {
                let changed = inner.last_day_state.is_some_and(|d| d != time.is_day);
                inner.last_day_state = Some(time.is_day);
                self.patch(json!({ "time": time }));
                let is_day = time.is_day;
                inner.time = Some(time);
                if changed {
                    self.apply_day_night(inner, is_day);
                }
            }
            SessionEvent::Team(team) => {
                let Some(engine) = inner.engine.as_mut() else { return };
                let (team, events) = engine.ingest_team(team, now);
                let deaths = engine.death_markers(now);
                self.patch(json!({ "team": team, "deaths": deaths }));
                inner.team = Some(team);
                for e in events {
                    self.record(inner, e);
                }
            }
            SessionEvent::Map(mut map) => {
                if let Some(size) = inner.info.as_ref().map(|i| i.map_size).filter(|s| *s > 0) {
                    map.map_size = size;
                }
                if let Some(engine) = inner.engine.as_mut() {
                    engine.set_map(map.clone());
                }
                self.patch(json!({ "map": map }));
                inner.map = Some(map);
            }
            SessionEvent::ChatHistory(history) => {
                inner.chat = history;
                trim_chat(&mut inner.chat);
                self.patch(json!({ "chat": inner.chat }));
            }
            SessionEvent::Chat(message) => {
                if inner.chat.iter().rev().take(10).any(|m| m == &message) {
                    return;
                }
                inner.chat.push(message.clone());
                trim_chat(&mut inner.chat);
                self.patch(json!({ "chat": inner.chat }));
                let own = inner.active_server().is_some_and(|s| s.player_id == message.steam_id);
                if !own {
                    let extra = EventExtra::meta("steamId", message.steam_id.clone());
                    self.emit(inner, "chat.message", message.name, message.message, extra);
                }
            }
            SessionEvent::Entity { entity_id, payload } => self.apply_entity(inner, &entity_id.to_string(), &payload),
            SessionEvent::Camera(cam) => self.on_camera(inner, cam),
        }
    }

    fn on_status(&self, inner: &mut Inner, generation: u64, status: ConnectionStatus, error: Option<String>, via_proxy: bool) {
        let was = inner.connection;
        inner.connection = status;
        inner.connection_error = error.clone();
        inner.via_proxy = via_proxy;
        self.patch(json!({ "connection": status, "connectionError": error, "viaProxy": via_proxy }));
        let name = inner.active_server().map(|s| s.name.clone()).unwrap_or_default();
        if status == ConnectionStatus::Connected && was != ConnectionStatus::Connected {
            self.emit(inner, "server.connected", "Connected".into(), format!("Connected to {name}."), EventExtra::default());
            self.start_device_refresh(inner, generation);
        }
        if status != ConnectionStatus::Connected && was == ConnectionStatus::Connected {
            if let Some(t) = inner.refresh_task.take() {
                t.abort();
            }
            if inner.camera.take().is_some() {
                self.patch(json!({ "activeCamera": null }));
            }
            self.emit(
                inner,
                "server.disconnected",
                "Connection lost".into(),
                format!("Lost the Rust+ connection to {name}. Retrying..."),
                EventExtra::default(),
            );
        }
    }

    /* -------------------------------------------------------------- */
    /* Devices                                                         */
    /* -------------------------------------------------------------- */

    fn start_device_refresh(&self, inner: &mut Inner, generation: u64) {
        if let Some(t) = inner.refresh_task.take() {
            t.abort();
        }
        let this = self.clone();
        inner.refresh_task = Some(tokio::spawn(async move {
            loop {
                let ids: Vec<String> = {
                    let inner = this.lock();
                    if inner.generation != generation {
                        return;
                    }
                    inner.active_devices().into_iter().map(|d| d.entity_id).collect()
                };
                for id in ids {
                    this.refresh_device(&id).await;
                    tokio::time::sleep(DEVICE_REFRESH_GAP).await;
                }
                tokio::time::sleep(DEVICE_REFRESH_EVERY).await;
            }
        }));
    }

    fn session(&self) -> Option<(Arc<SessionHandle>, u64)> {
        let inner = self.lock();
        inner.session.clone().map(|s| (s, inner.generation))
    }

    pub async fn refresh_device(&self, entity_id: &str) {
        let Ok(id) = entity_id.parse::<u32>() else { return };
        let Some((session, generation)) = self.session() else { return };
        let result = session.request(Req::EntityInfo(id)).await;
        let mut inner = self.lock();
        if inner.generation != generation {
            return;
        }
        match result {
            Ok(resp) => {
                if let Some(info) = resp.entity_info {
                    self.apply_entity(&mut inner, entity_id, &convert::entity_payload(&info.payload));
                }
            }
            // only the server saying no means offline; a timeout or a dropped
            // link says nothing about the device itself
            Err(RpError::Server(_)) => self.mark_offline(&mut inner, entity_id),
            Err(e) => tracing::debug!("refresh of {entity_id} skipped: {e}"),
        }
    }

    fn mark_offline(&self, inner: &mut Inner, entity_id: &str) {
        let Some(i) = inner.device_index(entity_id) else { return };
        let device = &mut inner.store.data_mut().devices[i];
        if !device.online {
            return;
        }
        device.online = false;
        let name = device.name.clone();
        self.patch(json!({ "devices": inner.active_devices() }));
        self.emit(
            inner,
            "device.offline",
            format!("{name} offline"),
            "The smart device is unreachable: destroyed, unpowered or out of range.".into(),
            EventExtra::meta("entityId", entity_id.to_string()),
        );
    }

    fn apply_entity(&self, inner: &mut Inner, entity_id: &str, payload: &EntityPayload) {
        let Some(i) = inner.device_index(entity_id) else { return };
        let server_id = inner.active_id().unwrap_or_default();
        let device = &mut inner.store.data_mut().devices[i];
        let was_online = device.online;
        device.online = true;
        device.value = payload.value;
        if payload.capacity.is_some() {
            device.capacity = payload.capacity;
        }
        if payload.has_protection.is_some() {
            device.has_protection = payload.has_protection;
        }
        if payload.protection_expiry.is_some() {
            device.protection_expiry = payload.protection_expiry;
        }
        if device.kind == DeviceType::Storage {
            device.items = Some(payload.items.clone());
        }
        let device = device.clone();
        self.patch(json!({ "devices": inner.active_devices() }));

        if !was_online {
            self.emit(
                inner,
                "device.online",
                format!("{} online", device.name),
                "The smart device is reachable again.".into(),
                EventExtra::meta("entityId", entity_id.to_string()),
            );
        }

        if device.kind == DeviceType::Storage {
            let key = format!("{server_id}:{entity_id}");
            let left = device.protection_expiry.map(|e| i64::from(e) - now_secs()).unwrap_or(0);
            if left > 0 && left < DECAY_WARNING_SECS {
                if inner.decay_warned.insert(key) {
                    self.emit(
                        inner,
                        "storage.decaying",
                        format!("{} upkeep low", device.name),
                        format!("Upkeep runs out in {}.", format_duration(left * 1000)),
                        EventExtra::meta("entityId", entity_id.to_string()),
                    );
                }
            } else {
                inner.decay_warned.remove(&key);
            }
        }
    }

    fn apply_day_night(&self, inner: &Inner, is_day: bool) {
        for device in inner.active_devices() {
            if device.kind != DeviceType::Switch {
                continue;
            }
            let Some(target) = day_night_target(device.auto_day_night.unwrap_or_default(), is_day) else { continue };
            let this = self.clone();
            tokio::spawn(async move {
                if let Some(e) = this.set_switch(&device.entity_id, target).await.error {
                    tracing::warn!("day/night switch {} failed: {e}", device.entity_id);
                }
            });
        }
    }

    pub async fn set_switch(&self, entity_id: &str, value: bool) -> OpResult {
        let Ok(id) = entity_id.parse::<u32>() else { return OpResult::err("Unknown device.") };
        let Some((session, generation)) = self.session() else { return OpResult::err("Not connected.") };
        let result = session.request(Req::SetEntityValue(id, value)).await;
        let mut inner = self.lock();
        if inner.generation != generation {
            return OpResult::err("The server changed while switching.");
        }
        match result {
            Ok(_) => {
                if let Some(i) = inner.device_index(entity_id) {
                    let d = &mut inner.store.data_mut().devices[i];
                    d.value = value;
                    d.online = true;
                    self.patch(json!({ "devices": inner.active_devices() }));
                }
                OpResult::ok()
            }
            Err(e) => {
                if matches!(e, RpError::Server(_)) {
                    self.mark_offline(&mut inner, entity_id);
                }
                OpResult::err(e.to_string())
            }
        }
    }

    pub fn update_device(&self, entity_id: &str, patch: DevicePatch) {
        let mut inner = self.lock();
        let Some(i) = inner.device_index(entity_id) else { return };
        let d = &mut inner.store.data_mut().devices[i];
        if let Some(name) = patch.name.map(|n| n.trim().to_string()).filter(|n| !n.is_empty()) {
            d.name = name;
        }
        if let Some(group) = patch.group.map(|g| g.trim().to_string()) {
            d.group = if group.is_empty() { "Ungrouped".into() } else { group };
        }
        if let Some(n) = patch.notify_on_trigger {
            d.notify_on_trigger = Some(n);
        }
        if let Some(a) = patch.auto_day_night {
            d.auto_day_night = Some(a);
        }
        inner.save();
        self.patch(json!({ "devices": inner.active_devices() }));
    }

    pub fn remove_device(&self, entity_id: &str) {
        let mut inner = self.lock();
        if let Some(i) = inner.device_index(entity_id) {
            inner.store.data_mut().devices.remove(i);
            inner.save();
        }
        self.patch(json!({ "devices": inner.active_devices() }));
    }

    /* -------------------------------------------------------------- */
    /* Team                                                            */
    /* -------------------------------------------------------------- */

    pub async fn send_team_message(&self, message: &str) -> OpResult {
        let message = message.trim();
        if message.is_empty() {
            return OpResult::err("The message is empty.");
        }
        let Some((session, _)) = self.session() else { return OpResult::err("Not connected.") };
        match session.request(Req::SendTeamMessage(message.to_string())).await {
            Ok(_) => OpResult::ok(),
            Err(e) => OpResult::err(e.to_string()),
        }
    }

    pub async fn promote_to_leader(&self, steam_id: &str) -> OpResult {
        let Ok(id) = steam_id.parse::<u64>() else { return OpResult::err("Unknown player.") };
        let Some((session, _)) = self.session() else { return OpResult::err("Not connected.") };
        match session.request(Req::PromoteToLeader(id)).await {
            Ok(_) => OpResult::ok(),
            Err(e) => OpResult::err(e.to_string()),
        }
    }

    pub fn refresh_map(&self) {
        if let Some((session, _)) = self.session() {
            session.refresh_map();
        }
    }

    /* -------------------------------------------------------------- */
    /* Cameras                                                         */
    /* -------------------------------------------------------------- */

    /// Saves a camera for the active server under the identifier the game
    /// shows on the camera, for example "DOME1".
    pub fn save_camera(&self, camera_id: &str, name: &str) -> OpResult {
        let camera_id = camera_id.trim();
        if camera_id.is_empty() || camera_id.len() > 64 {
            return OpResult::err("Enter the camera's identifier from the game.");
        }
        let mut inner = self.lock();
        let Some(server_id) = inner.active_id() else { return OpResult::err("Select a server first.") };
        let name = name.trim();
        let cameras = &mut inner.store.data_mut().cameras;
        match cameras.iter_mut().find(|c| c.server_id == server_id && c.camera_id == camera_id) {
            Some(c) if !name.is_empty() => c.name = name.to_string(),
            Some(_) => {}
            None => cameras.push(SavedCamera {
                server_id,
                camera_id: camera_id.to_string(),
                name: if name.is_empty() { camera_id.to_string() } else { name.to_string() },
                added_at: now_ms(),
            }),
        }
        inner.save();
        self.patch(json!({ "cameras": inner.active_cameras() }));
        OpResult::ok()
    }

    pub fn remove_camera(&self, camera_id: &str) {
        let mut inner = self.lock();
        let server_id = inner.active_id();
        inner.store.data_mut().cameras.retain(|c| !(Some(&c.server_id) == server_id.as_ref() && c.camera_id == camera_id));
        inner.save();
        self.patch(json!({ "cameras": inner.active_cameras() }));
    }

    pub fn open_camera(&self, camera_id: &str) -> OpResult {
        let camera_id = camera_id.trim();
        if camera_id.is_empty() {
            return OpResult::err("Enter the camera's identifier from the game.");
        }
        let mut inner = self.lock();
        let Some(session) = inner.session.clone().filter(|s| s.is_connected()) else {
            return OpResult::err("Not connected.");
        };
        inner.camera = Some(ActiveCamera {
            camera_id: camera_id.to_string(),
            status: CameraStatus::Connecting,
            width: 0,
            height: 0,
            can_move: false,
            can_look: false,
            can_fire: false,
            is_turret: false,
        });
        session.camera(Some(camera_id.to_string()));
        self.patch(json!({ "activeCamera": inner.camera, "cameraError": null }));
        OpResult::ok()
    }

    pub fn close_camera(&self) {
        let mut inner = self.lock();
        if let Some(session) = &inner.session {
            session.camera(None);
        }
        inner.camera = None;
        self.patch(json!({ "activeCamera": null }));
    }

    /// Movement keys or fire as [`crate::rustplus::camera::buttons`] flags,
    /// and a mouse movement for cameras that can look around.
    pub fn camera_input(&self, buttons: i32, dx: f32, dy: f32) {
        let inner = self.lock();
        if !inner.camera.as_ref().is_some_and(|c| c.status == CameraStatus::Live) {
            return;
        }
        if let Some(session) = &inner.session {
            let clamp = |v: f32| if v.is_finite() { v.clamp(-100.0, 100.0) } else { 0.0 };
            session.camera_input(buttons, clamp(dx), clamp(dy));
        }
    }

    fn on_camera(&self, inner: &mut Inner, ev: CameraEvent) {
        match ev {
            CameraEvent::Subscribed { camera_id, info } => {
                let Some(cam) = inner.camera.as_mut().filter(|c| c.camera_id == camera_id) else { return };
                cam.status = CameraStatus::Live;
                cam.width = info.width;
                cam.height = info.height;
                cam.can_move = info.can_move();
                cam.can_look = info.can_look();
                cam.can_fire = info.can_fire();
                cam.is_turret = info.is_turret();
                self.patch(json!({ "activeCamera": inner.camera }));
            }
            CameraEvent::Frame { camera_id, width, height, rgba, entities } => {
                if inner.camera.as_ref().is_some_and(|c| c.camera_id == camera_id) {
                    self.host().camera_frame(&camera_id, width, height, rgba, &entities);
                }
            }
            CameraEvent::Closed { camera_id, error } => {
                if inner.camera.as_ref().is_some_and(|c| c.camera_id == camera_id) {
                    inner.camera = None;
                    self.patch(json!({ "activeCamera": null, "cameraError": error }));
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::ConnectionMode;

    #[derive(Default)]
    struct FakeHost {
        events: Mutex<Vec<GameEvent>>,
        autostart: Mutex<Vec<bool>>,
    }

    impl Host for FakeHost {
        fn state(&self, _: Value) {}
        fn event(&self, event: &GameEvent) {
            self.events.lock().unwrap().push(event.clone());
        }
        fn toast(&self, _: &ToastPayload) {}
        fn notify_desktop(&self, _: &str, _: &str, _: &str) {}
        fn pairing(&self, _: &PairingProgress) {}
        fn camera_frame(&self, _: &str, _: u32, _: u32, _: Arc<Vec<u8>>, _: &[CameraEntity]) {}
        fn set_autostart(&self, enabled: bool, _: bool) {
            self.autostart.lock().unwrap().push(enabled);
        }
        fn steam_login(&self) -> BoxFuture<'static, Result<String, String>> {
            Box::pin(async { Err("closed".to_string()) })
        }
    }

    impl FakeHost {
        fn kinds(&self) -> Vec<String> {
            self.events.lock().unwrap().iter().map(|e| e.kind.clone()).collect()
        }
    }

    fn setup(dir: &std::path::Path) -> (Controller, Arc<FakeHost>) {
        let (mut store, _) = Store::open(dir, &[]);
        // tests never reach the internet: direct only, to a refused local port
        store.data_mut().settings.connection_mode = ConnectionMode::Direct;
        let host = Arc::new(FakeHost::default());
        (Controller::new(host.clone(), store), host)
    }

    fn push(channel: &str, body: Value, title: &str) -> HashMap<String, String> {
        HashMap::from([
            ("channelId".to_string(), channel.to_string()),
            ("title".to_string(), title.to_string()),
            ("message".to_string(), String::new()),
            ("body".to_string(), body.to_string()),
        ])
    }

    fn reopen(dir: &std::path::Path) -> crate::store::Persisted {
        Store::open(dir, &[]).0.data().clone()
    }

    #[tokio::test]
    async fn pairing_pushes_are_saved_straight_away() {
        let dir = tempfile::tempdir().unwrap();
        let (ctl, host) = setup(dir.path());
        let server = json!({"type":"server","ip":"127.0.0.1","port":1,"name":"Test","playerId":"7656","playerToken":-55});
        ctl.handle_push("id-1", &push("pairing", server, ""));
        let entity =
            json!({"type":"entity","ip":"127.0.0.1","port":"1","entityId":"4242","entityName":"Smart Alarm","entityType":"2"});
        ctl.handle_push("id-2", &push("pairing", entity, ""));

        // nothing waits for a timer: a crash right now loses nothing
        let saved = reopen(dir.path());
        assert_eq!(saved.servers.len(), 1);
        assert_eq!(saved.servers[0].player_token, "-55");
        assert_eq!(saved.settings.active_server_id.as_deref(), Some("127.0.0.1:1"));
        assert_eq!(saved.devices[0].kind, DeviceType::Alarm);
        assert_eq!(saved.devices[0].name, "Smart Alarm 4242");
        assert_eq!(saved.devices[0].notify_on_trigger, Some(true));
        assert_eq!(host.kinds(), ["server.connected", "device.online"]);

        ctl.shutdown();
        assert_eq!(reopen(dir.path()).push_persistent_ids, ["id-1", "id-2"]);
    }

    #[tokio::test]
    async fn alarm_respects_notify_flag() {
        let dir = tempfile::tempdir().unwrap();
        let (ctl, host) = setup(dir.path());
        let server = json!({"type":"server","ip":"127.0.0.1","port":1,"playerId":"7656","playerToken":"1"});
        ctl.handle_push("", &push("pairing", server, ""));
        let entity = json!({"type":"entity","ip":"127.0.0.1","port":"1","entityId":"9","entityName":"Smart Alarm"});
        ctl.handle_push("", &push("pairing", entity, ""));
        let alarm = json!({"type":"alarm","ip":"127.0.0.1","port":"1","entityId":"9"});
        ctl.handle_push("", &push("alarm", alarm.clone(), "Raid!"));
        assert_eq!(host.kinds().last().map(String::as_str), Some("alarm.triggered"));

        ctl.update_device("9", DevicePatch { notify_on_trigger: Some(false), ..Default::default() });
        let before = host.kinds().len();
        ctl.handle_push("", &push("alarm", alarm, "Raid!"));
        assert_eq!(host.kinds().len(), before);
        ctl.shutdown();
    }

    #[tokio::test]
    async fn duplicate_push_ids_are_stored_once() {
        let dir = tempfile::tempdir().unwrap();
        let (ctl, host) = setup(dir.path());
        let data = push("player", json!({"type":"death","targetName":"Chris"}), "");
        ctl.handle_push("p", &data);
        ctl.handle_push("p", &data);
        ctl.shutdown();
        assert_eq!(reopen(dir.path()).push_persistent_ids, ["p"]);
        assert_eq!(host.kinds()[0], "player.death");
    }

    #[tokio::test]
    async fn settings_merge_keeps_valid_values_and_drives_autostart() {
        let dir = tempfile::tempdir().unwrap();
        let (ctl, host) = setup(dir.path());
        let s = ctl.update_settings(&json!({"pollTeam": "fast", "soundVolume": 0.2, "launchOnStartup": true}));
        assert_eq!(s.poll_team, Settings::default().poll_team);
        assert_eq!(s.sound_volume, 0.2);
        assert_eq!(*host.autostart.lock().unwrap(), [true]);
        let s = ctl.set_alert_rule("team.login", &json!({"sound": true}));
        assert!(s.alerts["team.login"].sound);
        assert!(reopen(dir.path()).settings.alerts["team.login"].sound);
        assert_eq!(ctl.reset_alerts().alerts, catalog::default_alert_rules());
        ctl.shutdown();
    }

    #[tokio::test]
    async fn removing_a_server_drops_its_devices_and_cameras() {
        let dir = tempfile::tempdir().unwrap();
        let (ctl, _) = setup(dir.path());
        for port in [1, 2] {
            let server = json!({"type":"server","ip":"127.0.0.1","port":port,"playerId":"7656","playerToken":"1"});
            ctl.handle_push("", &push("pairing", server, ""));
            let entity = json!({"type":"entity","ip":"127.0.0.1","port":port,"entityId":"5"});
            ctl.handle_push("", &push("pairing", entity, ""));
        }
        assert!(ctl.save_camera("DOME1", "Dome").ok);
        assert!(!ctl.save_camera("  ", "").ok);
        assert_eq!(ctl.state().cameras.len(), 1);

        ctl.remove_server("127.0.0.1:1");
        let st = ctl.state();
        assert_eq!(st.active_server_id.as_deref(), Some("127.0.0.1:2"));
        assert_eq!(st.devices.len(), 1);
        assert!(st.cameras.is_empty());
        ctl.shutdown();
        let saved = reopen(dir.path());
        assert_eq!(saved.servers.len(), 1);
        assert!(saved.cameras.is_empty());
    }

    #[tokio::test]
    async fn manual_server_is_validated() {
        let dir = tempfile::tempdir().unwrap();
        let (ctl, _) = setup(dir.path());
        let bad = ManualServer {
            name: String::new(),
            ip: "1.2.3.4".into(),
            port: "99999".into(),
            player_id: "1".into(),
            player_token: "1".into(),
        };
        assert!(!ctl.add_server_manually(bad).ok);
        let good = ManualServer {
            name: "Mine".into(),
            ip: "127.0.0.1".into(),
            port: "1".into(),
            player_id: "1".into(),
            player_token: "-1".into(),
        };
        assert!(ctl.add_server_manually(good).ok);
        assert_eq!(ctl.state().servers[0].name, "Mine");
        assert!(!ctl.open_camera("DOME1").ok, "no camera without a connection");
        ctl.shutdown();
    }

    #[test]
    fn credentials_round_trip() {
        let text = r#"{"fcm_credentials":{"gcm":{"androidId":"1","securityToken":"2"},"fcm":{"token":"t"}},"expo_push_token":"e","rustplus_auth_token":"a","steamId":7656}"#;
        let c = parse_credentials(text, 5).unwrap();
        assert_eq!(c.steam_id, "7656");
        assert_eq!(parse_credentials(&export_credentials(&c), 5).unwrap(), c);
        assert!(parse_credentials(r#"{"fcm":{}}"#, 0).is_err());
        assert!(parse_credentials("nope", 0).is_err());
    }

    #[test]
    fn day_night_targets() {
        assert_eq!(day_night_target(AutoDayNight::OnAtNight, false), Some(true));
        assert_eq!(day_night_target(AutoDayNight::OnAtNight, true), Some(false));
        assert_eq!(day_night_target(AutoDayNight::OnAtDay, true), Some(true));
        assert_eq!(day_night_target(AutoDayNight::Off, true), None);
    }

    #[test]
    fn device_types() {
        assert_eq!(device_type_from(Some("Storage Monitor"), None), DeviceType::Storage);
        assert_eq!(device_type_from(None, Some("2")), DeviceType::Alarm);
        assert_eq!(device_type_from(Some("Something"), None), DeviceType::Switch);
    }
}
