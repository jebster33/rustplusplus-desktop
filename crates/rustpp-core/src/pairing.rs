//! Account pairing: FCM device, Expo push token, Steam sign-in and the
//! Rust+ push registration.
//!
//! The Steam sign-in happens in a window the desktop shell owns; this module
//! only defines the HTTP steps and how to read the page's result.

use serde_json::{json, Value};

use crate::fcm::consts::{EXPO_PROJECT_ID, PACKAGE};
use crate::http::{self, HttpError};

pub const LOGIN_URL: &str = "https://companion-rust.facepunch.com/login";
const REGISTER_URL: &str = "https://companion-rust.facepunch.com/api/push/register";
const EXPO_URL: &str = "https://exp.host/--/api/v2/push/getExpoPushToken";

#[derive(Debug, thiserror::Error)]
pub enum PairingError {
    #[error(transparent)]
    Http(#[from] HttpError),
    #[error("{0}")]
    Bad(String),
}

/// What the Rust+ login page posts once Steam sign-in succeeds.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SteamAuth {
    pub token: String,
    pub steam_id: String,
}

/// Parses the JSON the login page hands to `ReactNativeWebView.postMessage`.
pub fn parse_steam_auth(payload: &str) -> Result<SteamAuth, PairingError> {
    let v: Value =
        serde_json::from_str(payload).map_err(|_| PairingError::Bad("The sign-in page sent something unexpected.".into()))?;
    let token = v.get("Token").and_then(Value::as_str).filter(|t| !t.is_empty());
    let steam_id = v.get("SteamId").or_else(|| v.get("UserId")).map(|s| match s {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    });
    match token {
        Some(t) => Ok(SteamAuth { token: t.to_string(), steam_id: steam_id.unwrap_or_default() }),
        None => Err(PairingError::Bad("The sign-in page did not return a Rust+ token.".into())),
    }
}

pub async fn expo_push_token(fcm_token: &str) -> Result<String, PairingError> {
    let client = http::client();
    let body = json!({
        "type": "fcm",
        "deviceId": uuid::Uuid::new_v4().to_string(),
        "development": false,
        "appId": PACKAGE,
        "deviceToken": fcm_token,
        "projectId": EXPO_PROJECT_ID,
    });
    let resp = http::send_with_retry(3, || client.post(EXPO_URL).json(&body)).await?;
    let v: Value = resp.json().await.map_err(HttpError::from)?;
    v.pointer("/data/expoPushToken")
        .and_then(Value::as_str)
        .map(str::to_string)
        .ok_or_else(|| PairingError::Bad("Expo returned no push token.".into()))
}

pub async fn register_push(auth_token: &str, expo_token: &str) -> Result<(), PairingError> {
    let client = http::client();
    let body = json!({ "AuthToken": auth_token, "DeviceId": "rust++", "PushKind": 3, "PushToken": expo_token });
    http::send_with_retry(3, || client.post(REGISTER_URL).json(&body)).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steam_auth_payloads() {
        let a = parse_steam_auth(r#"{"Token":"abc","SteamId":"7656"}"#).unwrap();
        assert_eq!(a, SteamAuth { token: "abc".into(), steam_id: "7656".into() });
        let b = parse_steam_auth(r#"{"Token":"abc","UserId":7656}"#).unwrap();
        assert_eq!(b.steam_id, "7656");
        assert!(parse_steam_auth(r#"{"SteamId":"1"}"#).is_err());
        assert!(parse_steam_auth("not json").is_err());
    }
}
