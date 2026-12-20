//! Applies the per-event-kind alert rules: desktop toast, in-app toast,
//! sound and the optional relay back into in-game team chat.
//!
//! This only decides *what* should happen; the controller carries it out.

use std::collections::HashMap;

use crate::types::{GameEvent, Settings, ToastPayload};

/// Collapse identical events fired within this window.
const DEDUPE_WINDOW_MS: i64 = 4_000;
const DEDUPE_GC_AFTER_MS: i64 = 60_000;

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Delivery {
    /// Show an OS notification with this title and body.
    pub desktop: Option<(String, String)>,
    /// Send this to the UI's toast and sound channel.
    pub toast: Option<ToastPayload>,
    /// Relay this line to in-game team chat.
    pub team_chat: Option<String>,
}

impl Delivery {
    pub fn is_empty(&self) -> bool {
        self.desktop.is_none() && self.toast.is_none() && self.team_chat.is_none()
    }
}

#[derive(Default)]
pub struct Notifier {
    recent: HashMap<String, i64>,
}

impl Notifier {
    pub fn new() -> Self {
        Self::default()
    }

    /// Works out how `event` should be delivered. `force` bypasses the
    /// enabled flag and de-duplication (used by "test notification").
    pub fn plan(&mut self, event: &GameEvent, settings: &Settings, force: bool, now: i64) -> Delivery {
        let Some(rule) = settings.alerts.get(&event.kind).copied() else {
            return Delivery::default();
        };
        if !force && !rule.enabled {
            return Delivery::default();
        }

        let key = format!("{}\u{1f}{}\u{1f}{}", event.kind, event.title, event.body);
        if !force {
            if let Some(&last) = self.recent.get(&key) {
                if now - last < DEDUPE_WINDOW_MS {
                    return Delivery::default();
                }
            }
        }
        self.recent.insert(key, now);
        if self.recent.len() > 200 {
            self.recent.retain(|_, &mut t| now - t <= DEDUPE_GC_AFTER_MS);
        }

        let mut out = Delivery::default();
        if rule.desktop {
            out.desktop = Some((event.title.clone(), event.body.clone()));
        }
        if rule.in_app || rule.sound {
            out.toast = Some(ToastPayload {
                event: event.clone(),
                show: rule.in_app,
                sound: rule.sound && !settings.master_mute,
                volume: settings.sound_volume,
                duration_ms: settings.toast_duration_ms,
            });
        }
        if rule.team_chat {
            let at = event.location.as_ref().map(|l| format!(" @ {l}")).unwrap_or_default();
            out.team_chat = Some(format!("[Rust++] {}{at}", event.title));
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::{make_event, EventExtra};
    use crate::types::AlertRule;

    fn ev(kind: &str) -> GameEvent {
        make_event(kind, "s", "Cargo Ship spawned".into(), "body".into(), EventExtra::at(1.0, 2.0, "K12"), 0).unwrap()
    }

    #[test]
    fn honours_rule_channels() {
        let mut s = Settings::default();
        s.alerts.insert(
            "alarm.triggered".into(),
            AlertRule { enabled: true, desktop: true, in_app: false, sound: true, team_chat: true, map_ping: false },
        );
        let d = Notifier::new().plan(&ev("alarm.triggered"), &s, false, 0);
        assert!(d.desktop.is_some());
        let toast = d.toast.unwrap();
        assert!(!toast.show && toast.sound);
        assert_eq!(d.team_chat.as_deref(), Some("[Rust++] Cargo Ship spawned @ K12"));
    }

    #[test]
    fn master_mute_and_disabled() {
        let mut s = Settings { master_mute: true, ..Settings::default() };
        let d = Notifier::new().plan(&ev("alarm.triggered"), &s, false, 0);
        assert!(!d.toast.unwrap().sound);

        s.alerts.get_mut("alarm.triggered").unwrap().enabled = false;
        assert!(Notifier::new().plan(&ev("alarm.triggered"), &s, false, 0).is_empty());
        assert!(!Notifier::new().plan(&ev("alarm.triggered"), &s, true, 0).is_empty());
    }

    #[test]
    fn dedupes_bursts() {
        let s = Settings::default();
        let mut n = Notifier::new();
        assert!(!n.plan(&ev("alarm.triggered"), &s, false, 0).is_empty());
        assert!(n.plan(&ev("alarm.triggered"), &s, false, 1_000).is_empty());
        assert!(!n.plan(&ev("alarm.triggered"), &s, false, 5_000).is_empty());
    }
}
