//! One-time FCM registration: Firebase installation, GCM check-in and
//! `register3`, as the Android Rust+ app does.

use std::time::Duration;

use base64::Engine as _;
use prost::Message as _;
use rand::RngCore;
use serde_json::{json, Value};

use super::consts::*;
use crate::http::{self, HttpError};
use crate::proto::checkin as pb;
use crate::types::{FcmCredentials, FcmToken, GcmCredentials};

const CHECKIN_URL: &str = "https://android.clients.google.com/checkin";
const REGISTER_URL: &str = "https://android.clients.google.com/c2dm/register3";
const FIREBASE_CLIENT: &str = "android-min-sdk/23 fire-core/20.0.0 device-name/a21snnxx device-brand/samsung device-model/a21s android-installer/com.android.vending fire-android/30 fire-installations/17.0.0 fire-fcm/22.0.0 android-platform/ kotlin/1.9.23 android-target-sdk/34";
const DALVIK_UA: &str = "Dalvik/2.1.0 (Linux; U; Android 11; SM-A217F Build/RP1A.200720.012)";

#[derive(Debug, thiserror::Error)]
pub enum FcmError {
    #[error(transparent)]
    Http(#[from] HttpError),
    #[error("{0}")]
    Protocol(String),
}

/// A Firebase installation ID: 17 random bytes, first nibble 0b0111,
/// base64url, first 22 characters (Firebase SDK `generate-fid`).
pub fn firebase_fid() -> String {
    let mut buf = [0u8; 17];
    rand::rng().fill_bytes(&mut buf);
    buf[0] = 0b0111_0000 | (buf[0] & 0b0000_1111);
    let s = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(buf);
    s[..22].to_string()
}

pub fn checkin_request(android_id: Option<&str>, security_token: Option<&str>) -> pb::AndroidCheckinRequest {
    pb::AndroidCheckinRequest {
        user_serial_number: Some(0),
        checkin: pb::AndroidCheckinProto {
            r#type: Some(pb::DeviceType::DeviceChromeBrowser as i32),
            chrome_build: Some(pb::ChromeBuildProto {
                platform: Some(pb::chrome_build_proto::Platform::Mac as i32),
                chrome_version: Some("63.0.3234.0".into()),
                channel: Some(pb::chrome_build_proto::Channel::Stable as i32),
            }),
            ..Default::default()
        },
        version: Some(3),
        id: android_id.and_then(|s| s.parse::<u64>().ok()).map(|v| v as i64),
        security_token: security_token.and_then(|s| s.parse::<u64>().ok()),
        ..Default::default()
    }
}

/// GCM check-in. With existing credentials this refreshes them; without it
/// creates a new Android ID.
pub async fn checkin(
    client: &reqwest::Client,
    android_id: Option<&str>,
    security_token: Option<&str>,
) -> Result<(String, String), FcmError> {
    let body = checkin_request(android_id, security_token).encode_to_vec();
    let resp =
        http::send_with_retry(3, || client.post(CHECKIN_URL).header("Content-Type", "application/x-protobuf").body(body.clone()))
            .await?;
    let bytes = resp.bytes().await.map_err(HttpError::from)?;
    let r =
        pb::AndroidCheckinResponse::decode(bytes.as_ref()).map_err(|e| FcmError::Protocol(format!("bad check-in reply: {e}")))?;
    match (r.android_id, r.security_token) {
        (Some(id), Some(tok)) if id != 0 => Ok((id.to_string(), tok.to_string())),
        _ => Err(FcmError::Protocol("check-in returned no device ID".into())),
    }
}

async fn install(client: &reqwest::Client) -> Result<String, FcmError> {
    let url = format!("https://firebaseinstallations.googleapis.com/v1/projects/{PROJECT_ID}/installations");
    let body = json!({ "fid": firebase_fid(), "appId": GMS_APP_ID, "authVersion": "FIS_v2", "sdkVersion": "a:17.0.0" });
    let resp = http::send_with_retry(3, || {
        client
            .post(&url)
            .header("Accept", "application/json")
            .header("X-Android-Package", PACKAGE)
            .header("X-Android-Cert", PACKAGE_CERT)
            .header("x-firebase-client", FIREBASE_CLIENT)
            .header("x-firebase-client-log-type", "3")
            .header("x-goog-api-key", API_KEY)
            .header("User-Agent", DALVIK_UA)
            .json(&body)
    })
    .await?;
    let v: Value = resp.json().await.map_err(HttpError::from)?;
    v.pointer("/authToken/token")
        .and_then(Value::as_str)
        .map(str::to_string)
        .ok_or_else(|| FcmError::Protocol("Firebase returned no installation token".into()))
}

pub fn register_form<'a>(android_id: &'a str, install_token: &'a str) -> Vec<(&'static str, &'a str)> {
    vec![
        ("device", android_id),
        ("app", PACKAGE),
        ("cert", PACKAGE_CERT),
        ("app_ver", "1"),
        ("X-subtype", SENDER_ID),
        ("X-app_ver", "1"),
        ("X-osv", "29"),
        ("X-cliv", "fiid-21.1.1"),
        ("X-gmsv", "220217001"),
        ("X-scope", "*"),
        ("X-Goog-Firebase-Installations-Auth", install_token),
        ("X-gms_app_id", GMS_APP_ID),
        ("X-Firebase-Client", FIREBASE_CLIENT),
        ("X-Firebase-Client-Log-Type", "1"),
        ("X-app_ver_name", "1"),
        ("target_ver", "31"),
        ("sender", SENDER_ID),
    ]
}

/// Parses `token=...` from `register3`. Returns `None` for `Error=...`.
pub fn parse_register_reply(body: &str) -> Option<String> {
    let body = body.trim();
    if body.contains("Error") {
        return None;
    }
    body.strip_prefix("token=").filter(|t| !t.is_empty()).map(str::to_string)
}

/// Full registration. Returns credentials to store; nothing is persisted here.
pub async fn register() -> Result<FcmCredentials, FcmError> {
    let client = http::client();
    let install_token = install(&client).await?;
    let (android_id, security_token) = checkin(&client, None, None).await?;
    let mut last = String::new();
    for attempt in 0..6 {
        if attempt > 0 {
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
        let form = register_form(&android_id, &install_token);
        let resp = http::send_with_retry(2, || {
            client.post(REGISTER_URL).header("Authorization", format!("AidLogin {android_id}:{security_token}")).form(&form)
        })
        .await?;
        let text = resp.text().await.map_err(HttpError::from)?;
        if let Some(token) = parse_register_reply(&text) {
            return Ok(FcmCredentials {
                gcm: GcmCredentials { android_id, security_token, app_id: None },
                fcm: FcmToken { token, push_set: None },
                keys: None,
            });
        }
        last = http::truncate(&text, 120);
    }
    Err(FcmError::Protocol(format!("Google push registration failed: {last}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fid_shape() {
        for _ in 0..100 {
            let f = firebase_fid();
            assert_eq!(f.len(), 22);
            assert!(matches!(f.as_bytes()[0], b'c' | b'd' | b'e' | b'f'), "{f}");
            assert!(f.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'));
        }
    }

    #[test]
    fn checkin_request_matches_reference() {
        let r = checkin_request(Some("4000"), Some("18446744073709551615"));
        assert_eq!(r.id, Some(4000));
        assert_eq!(r.security_token, Some(u64::MAX));
        assert_eq!(r.version, Some(3));
        assert_eq!(r.checkin.r#type, Some(3));
        let cb = r.checkin.chrome_build.unwrap();
        assert_eq!((cb.platform, cb.channel), (Some(2), Some(1)));
        let fresh = checkin_request(None, None);
        assert!(fresh.id.is_none() && fresh.security_token.is_none());
    }

    #[test]
    fn register_reply() {
        assert_eq!(parse_register_reply("token=abc:123\n").as_deref(), Some("abc:123"));
        assert_eq!(parse_register_reply("Error=PHONE_REGISTRATION_ERROR"), None);
        assert_eq!(parse_register_reply(""), None);
    }
}
