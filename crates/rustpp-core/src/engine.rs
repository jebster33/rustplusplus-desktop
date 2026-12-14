//! Derives in-game events from successive team and server snapshots.
//!
//! The Rust+ API has no event stream, so events are inferred from what
//! changes between polls. Since Facepunch's Power Trip update (August 2026)
//! Rust+ no longer sends vending machine or event map markers (cargo, helis,
//! Chinooks, crates), so everything that used to be derived from them is gone
//! on purpose. What is left is reliable: team presence, deaths, AFK, leader
//! changes and wipes.
//!
//! The engine is pure: it never does IO and takes the current time as a
//! parameter, so every rule is covered by deterministic tests.

use std::collections::HashMap;

use serde_json::{Map, Value};

use crate::catalog;
use crate::types::{DeathMarker, GameEvent, MapMeta, ServerInfo, Settings, TeamMember, TeamState};

const AFK_MOVE_THRESHOLD: f32 = 1.5;
const MAX_DEATH_MARKERS: usize = 50;

/// Optional parts of an event: where it happened and extra metadata.
#[derive(Default)]
pub struct EventExtra {
    pub x: Option<f32>,
    pub y: Option<f32>,
    pub location: Option<String>,
    pub meta: Option<Map<String, Value>>,
}

impl EventExtra {
    pub fn at(x: f32, y: f32, location: impl Into<String>) -> Self {
        EventExtra { x: Some(x), y: Some(y), location: Some(location.into()), meta: None }
    }
    pub fn meta(key: &str, value: impl Into<Value>) -> Self {
        let mut m = Map::new();
        m.insert(key.to_string(), value.into());
        EventExtra { meta: Some(m), ..Default::default() }
    }
    pub fn with_meta(mut self, key: &str, value: impl Into<Value>) -> Self {
        self.meta.get_or_insert_with(Map::new).insert(key.to_string(), value.into());
        self
    }
}

/// Builds a [`GameEvent`] from the catalog entry for `kind`.
/// Returns `None` for a kind the catalog does not know.
pub fn make_event(kind: &str, server_id: &str, title: String, body: String, extra: EventExtra, now: i64) -> Option<GameEvent> {
    let def = catalog::event(kind)?;
    Some(GameEvent {
        id: uuid::Uuid::new_v4().to_string(),
        kind: def.kind.clone(),
        category: def.category.clone(),
        server_id: server_id.to_string(),
        title,
        body,
        time: now,
        x: extra.x,
        y: extra.y,
        location: extra.location,
        icon: def.icon.clone(),
        color: def.color.clone(),
        read: false,
        meta: extra.meta,
    })
}

#[derive(Debug, Clone)]
struct LastPosition {
    x: f32,
    y: f32,
    at: i64,
}

pub struct EventEngine {
    server_id: String,
    settings: Settings,
    map: Option<MapMeta>,
    info: Option<ServerInfo>,
    self_steam_id: Option<String>,

    prev_team: Option<TeamState>,
    last_positions: HashMap<String, LastPosition>,

    deaths: Vec<DeathMarker>,
    wipe_time: Option<u32>,

    out: Vec<GameEvent>,
    now: i64,
}

impl EventEngine {
    pub fn new(server_id: impl Into<String>, settings: Settings) -> Self {
        EventEngine {
            server_id: server_id.into(),
            settings,
            map: None,
            info: None,
            self_steam_id: None,
            prev_team: None,
            last_positions: HashMap::new(),
            deaths: Vec::new(),
            wipe_time: None,
            out: Vec::new(),
            now: 0,
        }
    }

    pub fn update_settings(&mut self, settings: Settings) {
        self.settings = settings;
    }

    pub fn set_self(&mut self, steam_id: Option<String>) {
        self.self_steam_id = steam_id;
    }

    pub fn set_map(&mut self, mut map: MapMeta) {
        if let Some(info) = &self.info {
            map.map_size = info.map_size;
        }
        self.map = Some(map);
    }

    pub fn map(&self) -> Option<&MapMeta> {
        self.map.as_ref()
    }

    /// Feeds fresh server info. Detects a wipe when the wipe time changes.
    pub fn set_info(&mut self, info: ServerInfo, now: i64) -> Vec<GameEvent> {
        self.now = now;
        if let Some(map) = &mut self.map {
            map.map_size = info.map_size;
        }
        let had_info = self.info.is_some();
        if had_info && info.wipe_time > 0 {
            if let Some(prev) = self.wipe_time {
                if prev != info.wipe_time {
                    let body = format!("{} wiped, new seed {}.", info.name, info.seed);
                    self.emit("server.wipe", "Map wiped".into(), body, EventExtra::default());
                    self.reset();
                }
            }
        }
        self.wipe_time = Some(info.wipe_time);
        self.info = Some(info);
        std::mem::take(&mut self.out)
    }

    /// Forgets derived state. Used on wipe.
    pub fn reset(&mut self) {
        self.deaths.clear();
        self.prev_team = None;
        self.last_positions.clear();
    }

    /// Death markers younger than the configured display duration.
    pub fn death_markers(&mut self, now: i64) -> Vec<DeathMarker> {
        let cutoff = now - self.settings.death_marker_duration_ms;
        self.deaths.retain(|d| d.time >= cutoff);
        self.deaths.clone()
    }

    /* -------------------------------------------------------------- */
    /* Helpers                                                         */
    /* -------------------------------------------------------------- */

    fn grid(&self, x: f32, y: f32) -> String {
        let size = self.info.as_ref().map(|i| i.map_size).unwrap_or(0);
        if size == 0 {
            return String::new();
        }
        catalog::grid_from_coords(x, y, size).unwrap_or_else(|| "Ocean".to_string())
    }

    fn emit(&mut self, kind: &str, title: String, body: String, extra: EventExtra) {
        if let Some(e) = make_event(kind, &self.server_id, title, body, extra, self.now) {
            self.out.push(e);
        }
    }

    /* -------------------------------------------------------------- */
    /* Team                                                            */
    /* -------------------------------------------------------------- */

    pub fn ingest_team(&mut self, team: TeamState, now: i64) -> (TeamState, Vec<GameEvent>) {
        self.now = now;
        let enriched = TeamState {
            leader_steam_id: team.leader_steam_id.clone(),
            members: team.members.into_iter().map(|m| self.enrich(m, now)).collect(),
        };

        if let Some(prev) = self.prev_team.take() {
            let before_by_id: HashMap<&str, &TeamMember> = prev.members.iter().map(|m| (m.steam_id.as_str(), m)).collect();

            for member in &enriched.members {
                let Some(before) = before_by_id.get(member.steam_id.as_str()) else {
                    self.emit(
                        "team.joined",
                        "Joined the team".into(),
                        format!("{} joined your team.", member.name),
                        EventExtra::meta("steamId", member.steam_id.clone()),
                    );
                    continue;
                };

                if before.is_alive && !member.is_alive {
                    self.on_death(member, now);
                }
                if !before.is_online && member.is_online {
                    self.emit(
                        "team.login",
                        format!("{} connected", member.name),
                        format!("{} is now online.", member.name),
                        EventExtra::meta("steamId", member.steam_id.clone()),
                    );
                }
                if before.is_online && !member.is_online {
                    self.emit(
                        "team.logout",
                        format!("{} disconnected", member.name),
                        format!("{} went offline.", member.name),
                        EventExtra::meta("steamId", member.steam_id.clone()),
                    );
                }
            }

            for before in &prev.members {
                if !enriched.members.iter().any(|m| m.steam_id == before.steam_id) {
                    self.emit(
                        "team.left",
                        "Left the team".into(),
                        format!("{} is no longer in your team.", before.name),
                        EventExtra::meta("steamId", before.steam_id.clone()),
                    );
                }
            }

            if prev.leader_steam_id != enriched.leader_steam_id {
                let leader = enriched
                    .members
                    .iter()
                    .find(|m| m.steam_id == enriched.leader_steam_id)
                    .map(|m| m.name.clone())
                    .unwrap_or_else(|| "Someone".into());
                self.emit(
                    "team.leaderChanged",
                    "Team leader changed".into(),
                    format!("{leader} is now the team leader."),
                    EventExtra::meta("steamId", enriched.leader_steam_id.clone()),
                );
            }
        }

        self.prev_team = Some(enriched.clone());
        (enriched, std::mem::take(&mut self.out))
    }

    fn on_death(&mut self, member: &TeamMember, now: i64) {
        let is_self = self.self_steam_id.as_deref() == Some(member.steam_id.as_str());
        let (x, y) = self.last_positions.get(&member.steam_id).map(|p| (p.x, p.y)).unwrap_or((member.x, member.y));
        let grid = self.grid(x, y);
        self.deaths.insert(
            0,
            DeathMarker {
                id: uuid::Uuid::new_v4().to_string(),
                steam_id: member.steam_id.clone(),
                name: member.name.clone(),
                x,
                y,
                time: now,
            },
        );
        self.deaths.truncate(MAX_DEATH_MARKERS);
        let (kind, title, body) = if is_self {
            ("team.death.self", "You died".to_string(), format!("You died at {grid}."))
        } else {
            ("team.death.mate", format!("{} died", member.name), format!("{} died at {grid}.", member.name))
        };
        let extra = EventExtra::at(x, y, grid).with_meta("steamId", member.steam_id.clone());
        self.emit(kind, title, body, extra);
    }

    /// Adds AFK tracking by watching how long a member has stood still.
    fn enrich(&mut self, mut member: TeamMember, now: i64) -> TeamMember {
        let moved = match self.last_positions.get(&member.steam_id) {
            None => true,
            Some(last) => (last.x - member.x).hypot(last.y - member.y) > AFK_MOVE_THRESHOLD,
        };
        // a dead player's position snaps to the spawn screen, so keep the last
        // living position for the death marker
        let fresh = (moved || !member.is_online) && member.is_alive;
        if fresh || !self.last_positions.contains_key(&member.steam_id) {
            self.last_positions.insert(member.steam_id.clone(), LastPosition { x: member.x, y: member.y, at: now });
        }
        let still_since = self.last_positions.get(&member.steam_id).map(|p| p.at).unwrap_or(now);
        member.afk_seconds = if member.is_online { ((now - still_since).max(0) / 1000) as u64 } else { 0 };
        member.is_afk = member.is_online && member.afk_seconds >= self.settings.afk_threshold_seconds;
        member
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::Monument;

    const T0: i64 = 1_700_000_000_000;

    fn engine() -> EventEngine {
        let mut e = EventEngine::new("1.2.3.4:28082", Settings::default());
        let info = ServerInfo { name: "Test".into(), map_size: 4500, wipe_time: 100, ..Default::default() };
        e.set_info(info, T0);
        e.set_map(MapMeta {
            monuments: vec![
                Monument { token: "large_oil_rig".into(), name: "Large Oil Rig".into(), x: 100.0, y: 100.0 },
                Monument { token: "oil_rig_small".into(), name: "Oil Rig".into(), x: 4000.0, y: 4000.0 },
                Monument { token: "launchsite".into(), name: "Launch Site".into(), x: 2000.0, y: 2000.0 },
            ],
            ..Default::default()
        });
        e
    }

    fn kinds(events: &[GameEvent]) -> Vec<&str> {
        events.iter().map(|e| e.kind.as_str()).collect()
    }

    fn member(id: &str, online: bool, alive: bool, x: f32) -> TeamMember {
        TeamMember {
            steam_id: id.into(),
            name: format!("P{id}"),
            x,
            y: 10.0,
            is_online: online,
            is_alive: alive,
            ..Default::default()
        }
    }

    #[test]
    fn team_changes() {
        let mut e = engine();
        e.set_self(Some("1".into()));
        let team = |members: Vec<TeamMember>, leader: &str| TeamState { leader_steam_id: leader.into(), members };
        let (_, ev) = e.ingest_team(team(vec![member("1", true, true, 500.0), member("2", false, true, 600.0)], "1"), T0);
        assert!(ev.is_empty());

        let (_, ev) = e.ingest_team(
            team(vec![member("1", true, true, 500.0), member("2", true, true, 600.0), member("3", true, true, 0.0)], "2"),
            T0 + 5_000,
        );
        assert_eq!(kinds(&ev), ["team.login", "team.joined", "team.leaderChanged"]);

        // self dies: marker at last living position
        let (_, ev) = e.ingest_team(
            team(vec![member("1", true, false, 0.0), member("2", true, true, 600.0), member("3", true, true, 0.0)], "2"),
            T0 + 10_000,
        );
        assert_eq!(kinds(&ev), ["team.death.self"]);
        assert_eq!(ev[0].x, Some(500.0));
        assert_eq!(e.death_markers(T0 + 10_000).len(), 1);
        assert!(e.death_markers(T0 + 10_000 + 120_001).is_empty());

        let (_, ev) = e.ingest_team(team(vec![member("1", true, true, 0.0), member("2", false, true, 600.0)], "2"), T0 + 15_000);
        assert_eq!(kinds(&ev), ["team.logout", "team.left"]);
    }

    #[test]
    fn afk_detection() {
        let s = Settings { afk_threshold_seconds: 60, ..Settings::default() };
        let mut e = EventEngine::new("s", s);
        let t = |x| TeamState { leader_steam_id: "1".into(), members: vec![member("1", true, true, x)] };
        e.ingest_team(t(5.0), T0);
        let (team, _) = e.ingest_team(t(5.5), T0 + 61_000);
        assert!(team.members[0].is_afk);
        assert_eq!(team.members[0].afk_seconds, 61);
        let (team, _) = e.ingest_team(t(50.0), T0 + 62_000);
        assert!(!team.members[0].is_afk);
    }

    #[test]
    fn wipe_resets_state() {
        let mut e = engine();
        let t = |x| TeamState { leader_steam_id: "1".into(), members: vec![member("1", true, true, x)] };
        e.ingest_team(t(5.0), T0);
        let info = ServerInfo { name: "Test".into(), map_size: 4500, wipe_time: 200, seed: 9, ..Default::default() };
        let ev = e.set_info(info, T0 + 1);
        assert_eq!(kinds(&ev), ["server.wipe"]);
        assert_eq!(ev[0].body, "Test wiped, new seed 9.");
        // the next team snapshot is a fresh first look, so nobody "joins"
        let (_, ev) = e.ingest_team(t(5.0), T0 + 2);
        assert!(ev.is_empty());
    }

    #[test]
    fn same_wipe_time_is_not_a_wipe() {
        let mut e = engine();
        let info = ServerInfo { name: "Test".into(), map_size: 4500, wipe_time: 100, ..Default::default() };
        assert!(e.set_info(info, T0 + 1).is_empty());
    }
}
