//! Normalises a raw FCM data message into a Rust+ push.

use std::collections::HashMap;

use serde_json::{Map, Value};

/// A Rust+ push: `channelId`, `title`, `message` and a JSON `body`.
#[derive(Debug, Clone, PartialEq)]
pub struct RustPlusPush {
    pub channel_id: String,
    pub title: String,
    pub message: String,
    pub body: Map<String, Value>,
}

impl RustPlusPush {
    /// Reads a string field of the body, accepting numbers too.
    pub fn body_str(&self, key: &str) -> Option<String> {
        match self.body.get(key)? {
            Value::String(s) => Some(s.clone()),
            Value::Number(n) => Some(n.to_string()),
            Value::Bool(b) => Some(b.to_string()),
            _ => None,
        }
    }
}

/// Builds a push from the `appData` key/value pairs of an FCM message.
/// Returns `None` when the message is not a Rust+ push at all.
pub fn normalise(app_data: &HashMap<String, String>) -> Option<RustPlusPush> {
    let body = match app_data.get("body") {
        Some(raw) => match serde_json::from_str::<Value>(raw) {
            Ok(Value::Object(m)) => m,
            _ => {
                let mut m = Map::new();
                m.insert("raw".into(), Value::String(raw.clone()));
                m
            }
        },
        None => Map::new(),
    };
    let channel_id = app_data.get("channelId").cloned().or_else(|| body.get("type").and_then(|v| v.as_str()).map(str::to_string));
    if channel_id.is_none() && body.is_empty() {
        return None;
    }
    Some(RustPlusPush {
        channel_id: channel_id.unwrap_or_else(|| "unknown".into()),
        title: app_data.get("title").cloned().unwrap_or_default(),
        message: app_data.get("message").cloned().unwrap_or_default(),
        body,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn data(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    #[test]
    fn server_pairing_push() {
        let p = normalise(&data(&[
            ("channelId", "pairing"),
            ("title", "My Server"),
            ("body", r#"{"type":"server","ip":"1.2.3.4","port":"28082","playerToken":-55,"playerId":"7656"}"#),
        ]))
        .unwrap();
        assert_eq!(p.channel_id, "pairing");
        assert_eq!(p.body_str("type").as_deref(), Some("server"));
        assert_eq!(p.body_str("playerToken").as_deref(), Some("-55"));
    }

    #[test]
    fn falls_back_to_body_type_and_survives_bad_json() {
        let p = normalise(&data(&[("body", r#"{"type":"alarm"}"#)])).unwrap();
        assert_eq!(p.channel_id, "alarm");
        let p = normalise(&data(&[("channelId", "news"), ("body", "not json")])).unwrap();
        assert_eq!(p.body_str("raw").as_deref(), Some("not json"));
        assert!(normalise(&data(&[("from", "x")])).is_none());
    }
}
