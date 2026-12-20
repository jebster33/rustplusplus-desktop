//! Crash-safe JSON persistence.
//!
//! The Electron build wrote `rustpp.json` in place. A crash or power cut
//! mid-write left a truncated file, which the next launch failed to parse,
//! silently replaced with defaults, and then saved over: pairing, servers and
//! devices were gone. This store fixes that:
//!
//! * Every save goes to a temp file that is flushed to disk and then renamed
//!   over the real file, so the file on disk is always a complete document.
//!   The previous good copy is kept as `rustpp.json.bak`.
//! * A file that fails to parse is never overwritten. It is moved aside to
//!   `rustpp.json.corrupt-<time>` and the backup is loaded instead.
//! * Loading is lenient per field: one bad value (say a hand edit) falls back
//!   to its default instead of discarding the whole file.
//! * On first run it imports the Electron build's file, so existing users
//!   keep their pairing.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::types::{Credentials, GameEvent, PairedServer, SavedCamera, Settings, SmartDevice};

pub const FILE_NAME: &str = "rustpp.json";
pub const MAX_EVENTS: usize = 300;
/// Received FCM message ids kept so a reconnect never replays old pushes.
pub const MAX_PERSISTENT_IDS: usize = 200;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Persisted {
    pub credentials: Option<Credentials>,
    pub servers: Vec<PairedServer>,
    pub devices: Vec<SmartDevice>,
    pub settings: Settings,
    pub events: Vec<GameEvent>,
    #[serde(default)]
    pub cameras: Vec<SavedCamera>,
    /// FCM persistent ids received but not yet acknowledged at login.
    #[serde(default)]
    pub push_persistent_ids: Vec<String>,
}

/// What happened while loading, for logging and for telling the user.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct LoadReport {
    pub source: LoadSource,
    /// Where an unreadable file was moved, if any.
    pub quarantined: Option<PathBuf>,
    /// Fields that were invalid and reset to defaults.
    pub reset_fields: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub enum LoadSource {
    #[default]
    Fresh,
    Primary,
    Backup,
    Legacy(PathBuf),
}

pub struct Store {
    path: PathBuf,
    data: Persisted,
    dirty: bool,
}

impl Store {
    /// Opens (or creates) the store in `dir`. `legacy` lists older file
    /// locations to import from when `dir` holds nothing yet.
    pub fn open(dir: &Path, legacy: &[PathBuf]) -> (Store, LoadReport) {
        let path = dir.join(FILE_NAME);
        let backup = backup_path(&path);
        let mut report = LoadReport::default();

        let mut loaded = None;
        match read_json(&path) {
            Ok(Some(v)) => {
                loaded = Some(v);
                report.source = LoadSource::Primary;
            }
            Ok(None) => {}
            Err(_) => {
                report.quarantined = quarantine(&path);
            }
        }
        if loaded.is_none() {
            if let Ok(Some(v)) = read_json(&backup) {
                loaded = Some(v);
                report.source = LoadSource::Backup;
            }
        }
        if loaded.is_none() && report.quarantined.is_none() && !backup.exists() {
            for old in legacy {
                if let Ok(Some(v)) = read_json(old) {
                    loaded = Some(v);
                    report.source = LoadSource::Legacy(old.clone());
                    break;
                }
            }
        }

        let (data, reset_fields) = match loaded {
            Some(v) => parse_lenient(v),
            None => (Persisted::default(), Vec::new()),
        };
        report.reset_fields = reset_fields;

        // Anything other than a clean primary load should be written back
        // straight away, so the primary file is valid again.
        let dirty = report.source != LoadSource::Primary || !report.reset_fields.is_empty();
        (Store { path, data, dirty }, report)
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn data(&self) -> &Persisted {
        &self.data
    }

    /// Mutable access. Marks the store dirty so the next flush saves it.
    pub fn data_mut(&mut self) -> &mut Persisted {
        self.dirty = true;
        &mut self.data
    }

    pub fn is_dirty(&self) -> bool {
        self.dirty
    }

    /// Writes the store to disk if anything changed since the last save.
    pub fn flush(&mut self) -> std::io::Result<()> {
        if !self.dirty {
            return Ok(());
        }
        self.data.events.truncate(MAX_EVENTS);
        let len = self.data.push_persistent_ids.len();
        if len > MAX_PERSISTENT_IDS {
            self.data.push_persistent_ids.drain(..len - MAX_PERSISTENT_IDS);
        }
        let json = serde_json::to_vec_pretty(&self.data).map_err(std::io::Error::other)?;
        write_atomic(&self.path, &json)?;
        self.dirty = false;
        Ok(())
    }
}

fn backup_path(path: &Path) -> PathBuf {
    path.with_extension("json.bak")
}

/// `Ok(None)` when the file does not exist, `Err` when it exists but is not
/// a JSON object.
fn read_json(path: &Path) -> Result<Option<Value>, ()> {
    let bytes = match fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(()),
    };
    match serde_json::from_slice::<Value>(&bytes) {
        Ok(v @ Value::Object(_)) => Ok(Some(v)),
        _ => Err(()),
    }
}

fn quarantine(path: &Path) -> Option<PathBuf> {
    let stamp = crate::clock::now_ms();
    let target = path.with_extension(format!("json.corrupt-{stamp}"));
    fs::rename(path, &target).ok().map(|_| target)
}

/// Writes `bytes` so that `path` always holds either the old or the new
/// complete content, never a partial one.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    if path.exists() {
        // keep the last good copy; a failure here must not block the save
        let _ = fs::copy(path, backup_path(path));
    }
    fs::rename(&tmp, path)?;
    Ok(())
}

fn take<T: DeserializeOwned + Default>(obj: &mut Map<String, Value>, key: &str, reset: &mut Vec<String>) -> T {
    match obj.remove(key) {
        None | Some(Value::Null) => T::default(),
        Some(v) => serde_json::from_value(v).unwrap_or_else(|_| {
            reset.push(key.to_string());
            T::default()
        }),
    }
}

/// Deserialises each element of an array on its own, dropping only the
/// elements that are invalid.
fn take_vec<T: DeserializeOwned>(obj: &mut Map<String, Value>, key: &str, reset: &mut Vec<String>) -> Vec<T> {
    match obj.remove(key) {
        Some(Value::Array(items)) => {
            let total = items.len();
            let out: Vec<T> = items.into_iter().filter_map(|v| serde_json::from_value(v).ok()).collect();
            if out.len() != total {
                reset.push(format!("{key} ({} of {total} dropped)", total - out.len()));
            }
            out
        }
        None | Some(Value::Null) => Vec::new(),
        Some(_) => {
            reset.push(key.to_string());
            Vec::new()
        }
    }
}

/// Merges a settings object onto the defaults key by key, so one invalid
/// value only resets that value.
pub fn merge_settings(base: &Settings, patch: &Value, reset: &mut Vec<String>) -> Settings {
    let Ok(Value::Object(mut current)) = serde_json::to_value(base) else {
        return base.clone();
    };
    let Value::Object(patch) = patch else {
        reset.push("settings".into());
        return base.clone();
    };
    for (key, value) in patch {
        if key == "alerts" {
            continue;
        }
        let Some(old) = current.get(key).cloned() else { continue };
        current.insert(key.clone(), value.clone());
        if serde_json::from_value::<Settings>(Value::Object(current.clone())).is_err() {
            current.insert(key.clone(), old);
            reset.push(format!("settings.{key}"));
        }
    }
    let mut settings: Settings = serde_json::from_value(Value::Object(current)).unwrap_or_else(|_| base.clone());
    if let Some(Value::Object(alerts)) = patch.get("alerts") {
        merge_alerts(&mut settings, alerts, reset);
    }
    settings.sanitize();
    settings
}

fn merge_alerts(settings: &mut Settings, alerts: &Map<String, Value>, reset: &mut Vec<String>) {
    for (kind, rule) in alerts {
        // unknown kinds from older or newer builds are dropped
        let Some(current) = settings.alerts.get(kind).copied() else { continue };
        let Ok(Value::Object(mut merged)) = serde_json::to_value(current) else { continue };
        if let Value::Object(fields) = rule {
            for (k, v) in fields {
                if merged.contains_key(k) && v.is_boolean() {
                    merged.insert(k.clone(), v.clone());
                }
            }
        } else {
            reset.push(format!("settings.alerts.{kind}"));
        }
        if let Ok(r) = serde_json::from_value(Value::Object(merged)) {
            settings.alerts.insert(kind.clone(), r);
        }
    }
}

fn parse_lenient(value: Value) -> (Persisted, Vec<String>) {
    let mut reset = Vec::new();
    let Value::Object(mut obj) = value else {
        return (Persisted::default(), vec!["<root>".into()]);
    };
    let credentials: Option<Credentials> = take(&mut obj, "credentials", &mut reset);
    let servers = take_vec(&mut obj, "servers", &mut reset);
    let devices = take_vec(&mut obj, "devices", &mut reset);
    let mut events: Vec<GameEvent> = take_vec(&mut obj, "events", &mut reset);
    events.truncate(MAX_EVENTS);
    let cameras = take_vec(&mut obj, "cameras", &mut reset);
    let push_persistent_ids = take(&mut obj, "pushPersistentIds", &mut reset);
    let settings = match obj.remove("settings") {
        Some(v) => merge_settings(&Settings::default(), &v, &mut reset),
        None => Settings::default(),
    };
    (Persisted { credentials, servers, devices, settings, events, cameras, push_persistent_ids }, reset)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn server(id: &str) -> PairedServer {
        PairedServer {
            id: id.into(),
            name: "S".into(),
            desc: String::new(),
            img: String::new(),
            logo: String::new(),
            url: String::new(),
            ip: "1.2.3.4".into(),
            port: "28082".into(),
            player_id: "7656".into(),
            player_token: "-123".into(),
            paired_at: 1,
            cache: None,
        }
    }

    #[test]
    fn round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let (mut s, r) = Store::open(dir.path(), &[]);
        assert_eq!(r.source, LoadSource::Fresh);
        s.data_mut().servers.push(server("1.2.3.4:28082"));
        s.flush().unwrap();
        let (s2, r2) = Store::open(dir.path(), &[]);
        assert_eq!(r2.source, LoadSource::Primary);
        assert!(!s2.is_dirty());
        assert_eq!(s2.data().servers.len(), 1);
    }

    #[test]
    fn corrupt_file_is_quarantined_and_backup_used() {
        let dir = tempfile::tempdir().unwrap();
        let (mut s, _) = Store::open(dir.path(), &[]);
        s.data_mut().servers.push(server("a"));
        s.flush().unwrap();
        s.data_mut().servers.push(server("b"));
        s.flush().unwrap(); // backup now holds [a], primary [a, b]

        // simulate a torn write
        fs::write(dir.path().join(FILE_NAME), b"{\"servers\": [").unwrap();
        let (s, r) = Store::open(dir.path(), &[]);
        assert_eq!(r.source, LoadSource::Backup);
        let q = r.quarantined.expect("bad file kept");
        assert_eq!(fs::read(&q).unwrap(), b"{\"servers\": [");
        assert_eq!(s.data().servers.len(), 1);
        assert!(s.is_dirty(), "a backup load is written back to the primary");
    }

    #[test]
    fn corrupt_without_backup_never_imports_legacy_over_it() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(FILE_NAME), b"garbage").unwrap();
        let legacy = dir.path().join("old.json");
        fs::write(&legacy, b"{}").unwrap();
        let (_, r) = Store::open(dir.path(), &[legacy]);
        assert_eq!(r.source, LoadSource::Fresh);
        assert!(r.quarantined.is_some());
    }

    #[test]
    fn imports_electron_store() {
        let dir = tempfile::tempdir().unwrap();
        let legacy = dir.path().join("legacy").join("rustpp.json");
        fs::create_dir_all(legacy.parent().unwrap()).unwrap();
        let old = json!({
            "credentials": {
                "fcm": {"gcm": {"androidId": "4000", "securityToken": "5000"}, "fcm": {"token": "tok"}},
                "expoPushToken": "ExponentPushToken[x]",
                "rustplusAuthToken": "auth",
                "steamId": "7656",
                "issuedAt": 1
            },
            "servers": [serde_json::to_value(server("1.2.3.4:28082")).unwrap()],
            "devices": [{"entityId": "9", "serverId": "1.2.3.4:28082", "type": "switch", "name": "Lights",
                         "group": "Base", "pairedAt": 1, "online": true, "value": false,
                         "autoDayNight": "onAtNight"}],
            "settings": {"pollTeam": 7000, "accent": "#ffffff", "alerts": {"team.login": {"sound": false}, "cargo.spawn": {"sound": true}}},
            "events": []
        });
        fs::write(&legacy, serde_json::to_vec(&old).unwrap()).unwrap();
        let store_dir = dir.path().join("new");
        let (s, r) = Store::open(&store_dir, std::slice::from_ref(&legacy));
        assert_eq!(r.source, LoadSource::Legacy(legacy));
        let d = s.data();
        assert_eq!(d.credentials.as_ref().unwrap().fcm.gcm.android_id, "4000");
        assert_eq!(d.devices[0].name, "Lights");
        assert_eq!(d.settings.poll_team, 7000);
        assert_eq!(d.settings.accent, "#ffffff");
        let rule = d.settings.alerts["team.login"];
        assert!(!rule.sound && rule.in_app, "partial rule merged onto the default");
        assert!(!d.settings.alerts.contains_key("cargo.spawn"), "rules for removed events are dropped");
        assert!(s.is_dirty());
    }

    #[test]
    fn one_bad_value_does_not_lose_the_rest() {
        let dir = tempfile::tempdir().unwrap();
        let doc = json!({
            "servers": [serde_json::to_value(server("ok")).unwrap(), {"id": 5}],
            "settings": {"pollTeam": "fast", "pollInfo": 60000, "masterMute": true}
        });
        fs::write(dir.path().join(FILE_NAME), serde_json::to_vec(&doc).unwrap()).unwrap();
        let (s, r) = Store::open(dir.path(), &[]);
        assert_eq!(s.data().servers.len(), 1);
        assert_eq!(s.data().settings.poll_team, Settings::default().poll_team);
        assert_eq!(s.data().settings.poll_info, 60_000);
        assert!(s.data().settings.master_mute);
        assert!(r.reset_fields.iter().any(|f| f == "settings.pollTeam"));
        assert!(r.reset_fields.iter().any(|f| f.starts_with("servers")));
    }

    #[test]
    fn flush_caps_events_and_ids() {
        let dir = tempfile::tempdir().unwrap();
        let (mut s, _) = Store::open(dir.path(), &[]);
        s.data_mut().push_persistent_ids = (0..500).map(|i| i.to_string()).collect();
        s.flush().unwrap();
        assert_eq!(s.data().push_persistent_ids.len(), MAX_PERSISTENT_IDS);
        assert_eq!(s.data().push_persistent_ids[0], "300", "keeps the newest ids");
    }
}
