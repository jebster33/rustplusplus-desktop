//! Data model shared with the UI.
//!
//! Every type here serialises to exactly the JSON shape declared in
//! `src/shared/types.ts`, so the React front end is unchanged by the move to
//! Rust and so a store written by the old Electron build loads as-is.

use std::collections::BTreeMap;

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value};

/// Accepts a string or a number and yields a string.
///
/// Credential files written by other Rust+ tools are inconsistent about
/// whether ids are JSON strings or numbers, so import never fails on that.
pub fn string_or_number<'de, D: Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Either {
        S(String),
        N(serde_json::Number),
    }
    Ok(match Either::deserialize(d)? {
        Either::S(s) => s,
        Either::N(n) => n.to_string(),
    })
}

/* ------------------------------------------------------------------ */
/* Credentials & servers                                               */
/* ------------------------------------------------------------------ */

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GcmCredentials {
    #[serde(deserialize_with = "string_or_number")]
    pub android_id: String,
    #[serde(deserialize_with = "string_or_number")]
    pub security_token: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct FcmToken {
    #[serde(default)]
    pub token: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub push_set: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FcmCredentials {
    pub gcm: GcmCredentials,
    #[serde(default)]
    pub fcm: FcmToken,
    /// Web-push keys some tools store. Rust+ pushes over the Android channel
    /// are not encrypted, so these are kept only so export round-trips.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub keys: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Credentials {
    pub fcm: FcmCredentials,
    #[serde(default)]
    pub expo_push_token: String,
    #[serde(default)]
    pub rustplus_auth_token: String,
    #[serde(default, deserialize_with = "string_or_number")]
    pub steam_id: String,
    #[serde(default)]
    pub issued_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PairedServer {
    /// `${ip}:${port}`, the stable identity of a server.
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub desc: String,
    #[serde(default)]
    pub img: String,
    #[serde(default)]
    pub logo: String,
    #[serde(default)]
    pub url: String,
    pub ip: String,
    #[serde(deserialize_with = "string_or_number")]
    pub port: String,
    #[serde(deserialize_with = "string_or_number")]
    pub player_id: String,
    #[serde(deserialize_with = "string_or_number")]
    pub player_token: String,
    #[serde(default)]
    pub paired_at: i64,
    /// Last known server metadata so the UI has something before connecting.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache: Option<ServerInfo>,
}

/* ------------------------------------------------------------------ */
/* Live server state                                                   */
/* ------------------------------------------------------------------ */

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ServerInfo {
    pub name: String,
    pub header_image: String,
    pub url: String,
    pub map: String,
    pub map_size: u32,
    pub wipe_time: u32,
    pub players: u32,
    pub max_players: u32,
    pub queued_players: u32,
    pub seed: u32,
    pub salt: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub logo_image: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nexus: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct GameTime {
    pub day_length_minutes: f32,
    pub time_scale: f32,
    pub sunrise: f32,
    pub sunset: f32,
    pub time: f32,
    pub is_day: bool,
    pub minutes_until_change: i64,
}

impl GameTime {
    /// Builds a [`GameTime`] from the raw server values, deriving whether it
    /// is day and how many real minutes remain until sunrise or sunset.
    pub fn derive(day_length_minutes: f32, time_scale: f32, sunrise: f32, sunset: f32, time: f32) -> Self {
        let is_day = time >= sunrise && time < sunset;
        let target = if is_day { sunset } else { sunrise };
        let mut delta_hours = target - time;
        if delta_hours < 0.0 {
            delta_hours += 24.0;
        }
        let day_length = if day_length_minutes > 0.0 { day_length_minutes } else { 60.0 };
        let minutes_per_game_hour = day_length / 24.0;
        GameTime {
            day_length_minutes: day_length,
            time_scale,
            sunrise,
            sunset,
            time,
            is_day,
            minutes_until_change: (delta_hours * minutes_per_game_hour).round() as i64,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct TeamMember {
    pub steam_id: String,
    pub name: String,
    pub x: f32,
    pub y: f32,
    pub is_online: bool,
    pub is_alive: bool,
    pub spawn_time: u32,
    pub death_time: u32,
    pub is_leader: bool,
    pub afk_seconds: u64,
    pub is_afk: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct TeamState {
    pub leader_steam_id: String,
    pub members: Vec<TeamMember>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TeamChatMessage {
    pub steam_id: String,
    pub name: String,
    pub message: String,
    pub color: String,
    /// epoch ms
    pub time: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Monument {
    pub token: String,
    pub name: String,
    pub x: f32,
    pub y: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct MapMeta {
    pub width: u32,
    pub height: u32,
    pub ocean_margin: i32,
    pub monuments: Vec<Monument>,
    /// data: URI of the map jpg
    pub image_data_url: String,
    pub map_size: u32,
}

/* ------------------------------------------------------------------ */
/* Smart devices                                                       */
/* ------------------------------------------------------------------ */

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DeviceType {
    Switch,
    Alarm,
    Storage,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum AutoDayNight {
    #[default]
    Off,
    OnAtNight,
    OnAtDay,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StorageItem {
    pub item_id: i32,
    pub quantity: i32,
    pub item_is_blueprint: bool,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SmartDevice {
    pub entity_id: String,
    pub server_id: String,
    #[serde(rename = "type")]
    pub kind: DeviceType,
    pub name: String,
    #[serde(default = "default_group")]
    pub group: String,
    #[serde(default)]
    pub paired_at: i64,
    #[serde(default)]
    pub online: bool,
    #[serde(default)]
    pub value: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub capacity: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub has_protection: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub protection_expiry: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub items: Option<Vec<StorageItem>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notify_on_trigger: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auto_day_night: Option<AutoDayNight>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<f32>,
}

fn default_group() -> String {
    "Ungrouped".to_string()
}

/// The fields of a device the user may change from the UI.
#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DevicePatch {
    pub name: Option<String>,
    pub group: Option<String>,
    pub notify_on_trigger: Option<bool>,
    pub auto_day_night: Option<AutoDayNight>,
}

/* ------------------------------------------------------------------ */
/* Cameras                                                             */
/* ------------------------------------------------------------------ */

/// A camera the user saved for a server, by its in-game identifier.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavedCamera {
    pub server_id: String,
    pub camera_id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub added_at: i64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum CameraStatus {
    Connecting,
    Live,
}

/// The camera being watched right now. Frames travel separately.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ActiveCamera {
    pub camera_id: String,
    pub status: CameraStatus,
    /// Resolution the server sends. Rust Premium cameras use a larger grid.
    pub width: u32,
    pub height: u32,
    pub can_move: bool,
    pub can_look: bool,
    pub can_fire: bool,
    pub is_turret: bool,
}

/* ------------------------------------------------------------------ */
/* Events & notifications                                              */
/* ------------------------------------------------------------------ */

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GameEvent {
    pub id: String,
    pub kind: String,
    pub category: String,
    pub server_id: String,
    pub title: String,
    pub body: String,
    /// epoch ms
    pub time: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub location: Option<String>,
    pub icon: String,
    pub color: String,
    #[serde(default)]
    pub read: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub meta: Option<Map<String, Value>>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct AlertRule {
    pub enabled: bool,
    pub desktop: bool,
    pub in_app: bool,
    pub sound: bool,
    pub team_chat: bool,
    pub map_ping: bool,
}

pub type AlertRules = BTreeMap<String, AlertRule>;

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

/// How to reach a Rust server's companion port.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum ConnectionMode {
    /// Direct first, Facepunch's relay when direct keeps failing.
    #[default]
    Auto,
    Direct,
    Proxy,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub active_server_id: Option<String>,
    pub poll_team: u64,
    pub poll_info: u64,
    pub minimize_to_tray: bool,
    pub launch_on_startup: bool,
    pub start_minimized: bool,
    pub master_mute: bool,
    pub sound_volume: f64,
    pub toast_duration_ms: u64,
    pub death_marker_duration_ms: i64,
    pub afk_threshold_seconds: u64,
    pub map_show_monuments: bool,
    pub map_show_grid: bool,
    pub map_show_team: bool,
    pub map_show_deaths: bool,
    pub map_follow_self: bool,
    pub overlay_enabled: bool,
    pub overlay_opacity: f64,
    pub overlay_zoom: f64,
    pub overlay_click_through: bool,
    pub overlay_always_on_top: bool,
    pub accent: String,
    pub connection_mode: ConnectionMode,
    pub alerts: AlertRules,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            active_server_id: None,
            poll_team: 5_000,
            poll_info: 30_000,
            minimize_to_tray: true,
            launch_on_startup: false,
            start_minimized: false,
            master_mute: false,
            sound_volume: 0.6,
            toast_duration_ms: 8_000,
            death_marker_duration_ms: 120_000,
            afk_threshold_seconds: 300,
            map_show_monuments: true,
            map_show_grid: true,
            map_show_team: true,
            map_show_deaths: true,
            map_follow_self: false,
            overlay_enabled: false,
            overlay_opacity: 0.85,
            overlay_zoom: 2.0,
            overlay_click_through: true,
            overlay_always_on_top: true,
            accent: "#cd412b".to_string(),
            connection_mode: ConnectionMode::Auto,
            alerts: crate::catalog::default_alert_rules(),
        }
    }
}

/// Lower bounds that keep a hand-edited or buggy settings value from
/// hammering Facepunch's rate limit or spinning the CPU.
pub const MIN_POLL_MS: u64 = 2_000;

impl Settings {
    /// Clamps values to sane ranges. Applied after every load and update.
    pub fn sanitize(&mut self) {
        self.poll_team = self.poll_team.clamp(MIN_POLL_MS, 600_000);
        self.poll_info = self.poll_info.clamp(5_000, 3_600_000);
        self.sound_volume = if self.sound_volume.is_finite() { self.sound_volume.clamp(0.0, 1.0) } else { 0.6 };
        self.toast_duration_ms = self.toast_duration_ms.clamp(1_000, 120_000);
        self.death_marker_duration_ms = self.death_marker_duration_ms.clamp(0, 86_400_000);
        // every known event kind must have a rule, even ones added by an
        // update, and rules for kinds that no longer exist are dropped
        let defaults = crate::catalog::default_alert_rules();
        self.alerts.retain(|kind, _| defaults.contains_key(kind));
        for (kind, rule) in defaults {
            self.alerts.entry(kind).or_insert(rule);
        }
    }
}

/* ------------------------------------------------------------------ */
/* Aggregated snapshot pushed to the renderer                          */
/* ------------------------------------------------------------------ */

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum ConnectionStatus {
    #[default]
    Disconnected,
    Connecting,
    Connected,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DeathMarker {
    pub id: String,
    pub steam_id: String,
    pub name: String,
    pub x: f32,
    pub y: f32,
    pub time: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppState {
    pub ready: bool,
    pub has_credentials: bool,
    pub steam_id: Option<String>,
    pub fcm_listening: bool,
    pub servers: Vec<PairedServer>,
    pub active_server_id: Option<String>,
    pub connection: ConnectionStatus,
    pub connection_error: Option<String>,
    pub info: Option<ServerInfo>,
    pub time: Option<GameTime>,
    pub team: Option<TeamState>,
    pub map: Option<MapMeta>,
    pub devices: Vec<SmartDevice>,
    pub events: Vec<GameEvent>,
    pub chat: Vec<TeamChatMessage>,
    pub settings: Settings,
    pub deaths: Vec<DeathMarker>,
    /// Whether the link goes through Facepunch's relay.
    pub via_proxy: bool,
    /// Saved cameras for the active server.
    pub cameras: Vec<SavedCamera>,
    pub active_camera: Option<ActiveCamera>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PairingStep {
    Idle,
    Fcm,
    Expo,
    Steam,
    Register,
    Done,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PairingProgress {
    pub step: PairingStep,
    pub message: String,
}

/// Payload of the in-app toast / sound channel.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ToastPayload {
    pub event: GameEvent,
    pub show: bool,
    pub sound: bool,
    pub volume: f64,
    pub duration_ms: u64,
}

/// Result shape the UI expects from fallible commands.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct OpResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl OpResult {
    pub fn ok() -> Self {
        OpResult { ok: true, error: None }
    }
    pub fn err(e: impl Into<String>) -> Self {
        OpResult { ok: false, error: Some(e.into()) }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualServer {
    #[serde(default)]
    pub name: String,
    pub ip: String,
    #[serde(deserialize_with = "string_or_number")]
    pub port: String,
    #[serde(deserialize_with = "string_or_number")]
    pub player_id: String,
    #[serde(deserialize_with = "string_or_number")]
    pub player_token: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn game_time_day_and_countdown() {
        // 12:00 with sunset at 20:00 on a 60 minute day: 8 game hours = 20 min
        let t = GameTime::derive(60.0, 1.0, 7.0, 20.0, 12.0);
        assert!(t.is_day);
        assert_eq!(t.minutes_until_change, 20);
        // 22:00: night, sunrise at 07:00 is 9 game hours away = 22.5 -> 23 min
        let t = GameTime::derive(60.0, 1.0, 7.0, 20.0, 22.0);
        assert!(!t.is_day);
        assert_eq!(t.minutes_until_change, 23);
    }

    #[test]
    fn credentials_accept_numeric_ids() {
        let json = r#"{"fcm":{"gcm":{"androidId":5123,"securityToken":"99"},"fcm":{"token":"t"}},"steamId":7656}"#;
        let c: Credentials = serde_json::from_str(json).unwrap();
        assert_eq!(c.fcm.gcm.android_id, "5123");
        assert_eq!(c.steam_id, "7656");
    }

    #[test]
    fn settings_sanitize_clamps_and_fills_alerts() {
        let mut s = Settings { poll_team: 10, sound_volume: f64::NAN, alerts: AlertRules::new(), ..Settings::default() };
        s.sanitize();
        assert_eq!(s.poll_team, MIN_POLL_MS);
        assert_eq!(s.sound_volume, 0.6);
        assert_eq!(s.alerts.len(), crate::catalog::events().len());
    }
}
