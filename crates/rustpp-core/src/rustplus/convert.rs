//! Converts generated protobuf messages into the UI types.

use base64::Engine as _;

use crate::catalog;
use crate::proto::rustplus as pb;
use crate::types::{GameTime, MapMeta, Monument, ServerInfo, StorageItem, TeamChatMessage, TeamMember, TeamState};

pub fn info(i: &pb::AppInfo) -> ServerInfo {
    ServerInfo {
        name: i.name.clone(),
        header_image: i.header_image.clone(),
        url: i.url.clone(),
        map: i.map.clone(),
        map_size: i.map_size,
        wipe_time: i.wipe_time,
        players: i.players,
        max_players: i.max_players,
        queued_players: i.queued_players,
        seed: i.seed(),
        salt: i.salt(),
        logo_image: i.logo_image.clone().filter(|s| !s.is_empty()),
        nexus: i.nexus.clone().filter(|s| !s.is_empty()),
    }
}

pub fn time(t: &pb::AppTime) -> GameTime {
    GameTime::derive(t.day_length_minutes, t.time_scale, t.sunrise, t.sunset, t.time)
}

pub fn team(t: &pb::AppTeamInfo) -> TeamState {
    let leader = t.leader_steam_id.to_string();
    TeamState {
        members: t
            .members
            .iter()
            .map(|m| {
                let steam_id = m.steam_id.to_string();
                TeamMember {
                    is_leader: steam_id == leader,
                    steam_id,
                    name: if m.name.is_empty() { "Unknown".into() } else { m.name.clone() },
                    x: m.x,
                    y: m.y,
                    is_online: m.is_online,
                    is_alive: m.is_alive,
                    spawn_time: m.spawn_time,
                    death_time: m.death_time,
                    afk_seconds: 0,
                    is_afk: false,
                }
            })
            .collect(),
        leader_steam_id: leader,
    }
}

pub fn chat_message(m: &pb::AppTeamMessage) -> TeamChatMessage {
    TeamChatMessage {
        steam_id: m.steam_id.to_string(),
        name: m.name.clone(),
        message: m.message.clone(),
        color: if m.color.is_empty() { "#ffffff".into() } else { m.color.clone() },
        time: i64::from(m.time) * 1000,
    }
}

pub fn map(m: &pb::AppMap) -> MapMeta {
    MapMeta {
        width: m.width,
        height: m.height,
        ocean_margin: m.ocean_margin,
        monuments: m
            .monuments
            .iter()
            .map(|mo| Monument { name: catalog::monument_name(&mo.token), token: mo.token.clone(), x: mo.x, y: mo.y })
            .collect(),
        image_data_url: if m.jpg_image.is_empty() {
            String::new()
        } else {
            format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(&m.jpg_image))
        },
        map_size: 0,
    }
}

/// What a smart device reported, in a shape the controller can merge.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct EntityPayload {
    /// proto2 optional: an OFF switch omits the field, so missing means false
    pub value: bool,
    pub capacity: Option<i32>,
    pub has_protection: Option<bool>,
    pub protection_expiry: Option<u32>,
    pub items: Vec<StorageItem>,
}

pub fn entity_payload(p: &pb::AppEntityPayload) -> EntityPayload {
    EntityPayload {
        value: p.value(),
        capacity: p.capacity,
        has_protection: p.has_protection,
        protection_expiry: p.protection_expiry,
        items: p
            .items
            .iter()
            .map(|it| StorageItem {
                item_id: it.item_id,
                quantity: it.quantity,
                item_is_blueprint: it.item_is_blueprint,
                name: catalog::item_name(it.item_id),
            })
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn team_marks_leader_and_names_unknowns() {
        let t = pb::AppTeamInfo {
            leader_steam_id: 7656119,
            members: vec![
                pb::app_team_info::Member { steam_id: 7656119, name: "Chris".into(), ..Default::default() },
                pb::app_team_info::Member { steam_id: 42, name: String::new(), ..Default::default() },
            ],
            ..Default::default()
        };
        let s = team(&t);
        assert_eq!(s.leader_steam_id, "7656119");
        assert!(s.members[0].is_leader);
        assert!(!s.members[1].is_leader);
        assert_eq!(s.members[1].name, "Unknown");
    }

    #[test]
    fn off_switch_reads_as_false() {
        let p = pb::AppEntityPayload::default();
        assert!(!entity_payload(&p).value);
    }

    #[test]
    fn map_image_becomes_data_url() {
        let m = pb::AppMap { jpg_image: vec![1, 2, 3], ..Default::default() };
        assert_eq!(map(&m).image_data_url, "data:image/jpeg;base64,AQID");
    }
}
