//! Long-lived MCS connection to `mtalk.google.com:5228`.
//!
//! Fixes over push-receiver (which the Electron app used):
//! - the server's heartbeat pings are acknowledged, and we send our own, so a
//!   connection that silently died (sleep, Wi-Fi change) is noticed within
//!   minutes instead of never;
//! - persistent IDs are reported to the controller for saving, so restarts
//!   do not replay old notifications;
//! - reconnects back off to a minute instead of hammering Google.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Arc;
use std::time::Duration;

use prost::Message as _;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tokio::sync::mpsc;
use tokio::time::Instant;
use tokio_rustls::rustls::pki_types::ServerName;
use tokio_rustls::TlsConnector;

use super::register::checkin;
use crate::http;
use crate::proto::mcs as pb;
use crate::types::GcmCredentials;

const HOST: &str = "mtalk.google.com";
const PORT: u16 = 5228;
const MCS_VERSION: u8 = 41;
const PING_EVERY: Duration = Duration::from_secs(4 * 60);
const PING_GRACE: Duration = Duration::from_secs(45);
const MAX_MESSAGE: usize = 4 * 1024 * 1024;
const SEEN_CAP: usize = 500;

pub mod tag {
    pub const HEARTBEAT_PING: u8 = 0;
    pub const HEARTBEAT_ACK: u8 = 1;
    pub const LOGIN_REQUEST: u8 = 2;
    pub const LOGIN_RESPONSE: u8 = 3;
    pub const CLOSE: u8 = 4;
    pub const IQ_STANZA: u8 = 7;
    pub const DATA_MESSAGE: u8 = 8;
    pub const STREAM_ERROR: u8 = 10;
}

#[derive(Debug, Clone, PartialEq)]
pub enum FcmEvent {
    Connected,
    Disconnected(String),
    /// A notification. Save `persistent_id` so it is acknowledged at the next
    /// login and never delivered twice.
    Push {
        persistent_id: String,
        data: HashMap<String, String>,
    },
}

pub struct ListenerHandle {
    task: tokio::task::JoinHandle<()>,
}

impl Drop for ListenerHandle {
    fn drop(&mut self) {
        self.task.abort();
    }
}

pub fn login_request(creds: &GcmCredentials, received: &[String]) -> pb::LoginRequest {
    let hex_id = creds.android_id.parse::<u64>().map(|v| format!("{v:x}")).unwrap_or_default();
    pb::LoginRequest {
        adaptive_heartbeat: Some(false),
        auth_service: Some(pb::login_request::AuthService::AndroidId as i32),
        auth_token: creds.security_token.clone(),
        id: "chrome-63.0.3234.0".into(),
        domain: "mcs.android.com".into(),
        device_id: Some(format!("android-{hex_id}")),
        network_type: Some(1),
        resource: creds.android_id.clone(),
        user: creds.android_id.clone(),
        use_rmq2: Some(true),
        setting: vec![pb::Setting { name: "new_vc".into(), value: "1".into() }],
        received_persistent_id: received.to_vec(),
        ..Default::default()
    }
}

fn encode_varint(mut v: usize, out: &mut Vec<u8>) {
    loop {
        let b = (v & 0x7f) as u8;
        v >>= 7;
        if v == 0 {
            out.push(b);
            return;
        }
        out.push(b | 0x80);
    }
}

pub fn frame(tag: u8, msg: &impl prost::Message, with_version: bool) -> Vec<u8> {
    let body = msg.encode_to_vec();
    let mut out = Vec::with_capacity(body.len() + 7);
    if with_version {
        out.push(MCS_VERSION);
    }
    out.push(tag);
    encode_varint(body.len(), &mut out);
    out.extend_from_slice(&body);
    out
}

async fn read_varint<R: AsyncRead + Unpin>(r: &mut R) -> std::io::Result<usize> {
    let mut v = 0usize;
    for shift in (0..35).step_by(7) {
        let b = r.read_u8().await?;
        v |= usize::from(b & 0x7f) << shift;
        if b & 0x80 == 0 {
            return Ok(v);
        }
    }
    Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "varint too long"))
}

/// Reads one `(tag, bytes)` message.
pub async fn read_message<R: AsyncRead + Unpin>(r: &mut R) -> std::io::Result<(u8, Vec<u8>)> {
    let tag = r.read_u8().await?;
    let len = read_varint(r).await?;
    if len > MAX_MESSAGE {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "message too large"));
    }
    let mut buf = vec![0u8; len];
    r.read_exact(&mut buf).await?;
    Ok((tag, buf))
}

/// Remembers recent persistent IDs so a replayed message is dropped.
pub(crate) struct Seen {
    order: VecDeque<String>,
    set: HashSet<String>,
}

impl Seen {
    fn new(initial: &[String]) -> Self {
        let mut s = Seen { order: VecDeque::new(), set: HashSet::new() };
        for id in initial {
            s.insert(id.clone());
        }
        s
    }
    fn insert(&mut self, id: String) -> bool {
        if !self.set.insert(id.clone()) {
            return false;
        }
        self.order.push_back(id);
        while self.order.len() > SEEN_CAP {
            if let Some(old) = self.order.pop_front() {
                self.set.remove(&old);
            }
        }
        true
    }
}

/// Starts listening. `received` are persistent IDs saved from earlier runs.
pub fn spawn_listener(creds: GcmCredentials, received: Vec<String>, events: mpsc::UnboundedSender<FcmEvent>) -> ListenerHandle {
    ListenerHandle { task: tokio::spawn(run(creds, received, events)) }
}

async fn run(creds: GcmCredentials, received: Vec<String>, events: mpsc::UnboundedSender<FcmEvent>) {
    let mut seen = Seen::new(&received);
    // IDs to acknowledge at the next login: everything received since the
    // last successful login
    let mut to_ack: Vec<String> = received;
    let mut failures = 0u32;
    let http = http::client();
    loop {
        // a check-in keeps the Android ID alive; failure is not fatal
        if let Err(e) = checkin(&http, Some(&creds.android_id), Some(&creds.security_token)).await {
            tracing::warn!(error = %e, "gcm check-in failed");
        }
        let result = session(&creds, &mut to_ack, &mut seen, &events).await;
        let reason = match result {
            Ok(()) => "closed by server".to_string(),
            Err(e) => e.to_string(),
        };
        tracing::warn!(%reason, "fcm disconnected");
        if events.send(FcmEvent::Disconnected(reason)).is_err() {
            return;
        }
        failures += 1;
        let wait = Duration::from_secs(u64::from(failures.min(12)) * 5);
        tokio::time::sleep(wait).await;
    }
}

async fn connect() -> std::io::Result<tokio_rustls::client::TlsStream<TcpStream>> {
    let mut roots = tokio_rustls::rustls::RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let provider = tokio_rustls::rustls::crypto::CryptoProvider::get_default()
        .cloned()
        .ok_or_else(|| std::io::Error::other("TLS not initialised: call rustpp_core::init()"))?;
    let config = tokio_rustls::rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(std::io::Error::other)?
        .with_root_certificates(roots)
        .with_no_client_auth();
    let tcp = tokio::time::timeout(Duration::from_secs(15), TcpStream::connect((HOST, PORT)))
        .await
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::TimedOut, "connect timed out"))??;
    tcp.set_nodelay(true)?;
    let name = ServerName::try_from(HOST).expect("static host name");
    TlsConnector::from(Arc::new(config)).connect(name, tcp).await
}

async fn session(
    creds: &GcmCredentials,
    to_ack: &mut Vec<String>,
    seen: &mut Seen,
    events: &mpsc::UnboundedSender<FcmEvent>,
) -> std::io::Result<()> {
    let stream = connect().await?;
    let (rd, mut wr) = tokio::io::split(stream);
    let mut rd = BufReader::new(rd);
    serve(&mut rd, &mut wr, creds, to_ack, seen, events).await
}

/// The protocol loop, generic over the transport so it can be tested.
pub(crate) async fn serve<R, W>(
    rd: &mut R,
    wr: &mut W,
    creds: &GcmCredentials,
    to_ack: &mut Vec<String>,
    seen: &mut Seen,
    events: &mpsc::UnboundedSender<FcmEvent>,
) -> std::io::Result<()>
where
    R: AsyncRead + Unpin,
    W: AsyncWrite + Unpin,
{
    wr.write_all(&frame(tag::LOGIN_REQUEST, &login_request(creds, to_ack), true)).await?;
    wr.flush().await?;

    let version = tokio::time::timeout(Duration::from_secs(30), rd.read_u8())
        .await
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::TimedOut, "no reply to login"))??;
    if version < MCS_VERSION && version != 38 {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, format!("unsupported MCS version {version}")));
    }

    let mut last_rx = Instant::now();
    let mut ping_sent: Option<Instant> = None;
    loop {
        let deadline = match ping_sent {
            Some(at) => at + PING_GRACE,
            None => last_rx + PING_EVERY,
        };
        let msg = tokio::select! {
            m = read_message(rd) => m?,
            _ = tokio::time::sleep_until(deadline) => {
                if ping_sent.is_some() {
                    return Err(std::io::Error::new(std::io::ErrorKind::TimedOut, "no heartbeat reply"));
                }
                wr.write_all(&frame(tag::HEARTBEAT_PING, &pb::HeartbeatPing::default(), false)).await?;
                wr.flush().await?;
                ping_sent = Some(Instant::now());
                continue;
            }
        };
        last_rx = Instant::now();
        ping_sent = None;
        let (t, bytes) = msg;
        match t {
            tag::LOGIN_RESPONSE => {
                let r = pb::LoginResponse::decode(bytes.as_slice()).map_err(invalid)?;
                if let Some(err) = r.error {
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::PermissionDenied,
                        format!("login refused: {}", err.code),
                    ));
                }
                // the server now has every ID we sent
                to_ack.clear();
                let _ = events.send(FcmEvent::Connected);
            }
            tag::HEARTBEAT_PING => {
                wr.write_all(&frame(tag::HEARTBEAT_ACK, &pb::HeartbeatAck::default(), false)).await?;
                wr.flush().await?;
            }
            tag::HEARTBEAT_ACK | tag::IQ_STANZA => {}
            tag::CLOSE => return Ok(()),
            tag::STREAM_ERROR => {
                let e = pb::StreamErrorStanza::decode(bytes.as_slice()).map(|e| e.r#type).unwrap_or_default();
                return Err(std::io::Error::other(format!("stream error {e}")));
            }
            tag::DATA_MESSAGE => {
                let m = pb::DataMessageStanza::decode(bytes.as_slice()).map_err(invalid)?;
                let id = m.persistent_id.clone().unwrap_or_default();
                if !id.is_empty() {
                    if !seen.insert(id.clone()) {
                        continue;
                    }
                    to_ack.push(id.clone());
                }
                let data: HashMap<String, String> = m.app_data.into_iter().map(|a| (a.key, a.value)).collect();
                if data.contains_key("crypto-key") {
                    // web-push encrypted; Rust+ uses the Android channel,
                    // which never encrypts, so this is someone else's message
                    tracing::debug!("skipping encrypted push");
                    continue;
                }
                let _ = events.send(FcmEvent::Push { persistent_id: id, data });
            }
            other => tracing::debug!(tag = other, "ignoring mcs message"),
        }
    }
}

fn invalid(e: prost::DecodeError) -> std::io::Error {
    std::io::Error::new(std::io::ErrorKind::InvalidData, e)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn creds() -> GcmCredentials {
        GcmCredentials { android_id: "4000".into(), security_token: "99".into(), app_id: None }
    }

    #[test]
    fn login_request_matches_reference() {
        let r = login_request(&creds(), &["a".into()]);
        assert_eq!(r.device_id.as_deref(), Some("android-fa0"));
        assert_eq!(r.user, "4000");
        assert_eq!(r.auth_token, "99");
        assert_eq!(r.received_persistent_id, vec!["a".to_string()]);
        let f = frame(tag::LOGIN_REQUEST, &r, true);
        assert_eq!(&f[..2], &[41, 2]);
    }

    #[tokio::test]
    async fn varint_round_trip() {
        for n in [0usize, 1, 127, 128, 300, 70_000] {
            let mut buf = vec![7u8];
            encode_varint(n, &mut buf);
            buf.extend(std::iter::repeat_n(0u8, n));
            let mut r = buf.as_slice();
            let (t, body) = read_message(&mut r).await.unwrap();
            assert_eq!((t, body.len()), (7, n));
        }
    }

    fn data_message(id: &str, kv: &[(&str, &str)]) -> Vec<u8> {
        let m = pb::DataMessageStanza {
            persistent_id: Some(id.into()),
            from: "976529667804".into(),
            category: "com.facepunch.rust.companion".into(),
            app_data: kv.iter().map(|(k, v)| pb::AppData { key: (*k).into(), value: (*v).into() }).collect(),
            ..Default::default()
        };
        frame(tag::DATA_MESSAGE, &m, false)
    }

    #[tokio::test(start_paused = true)]
    async fn login_pushes_dedupe_heartbeats() {
        let (client, mut server) = tokio::io::duplex(1 << 16);
        let (crd, cwr) = tokio::io::split(client);
        let (tx, mut rx) = mpsc::unbounded_channel();
        let task = tokio::spawn(async move {
            let mut rd = BufReader::new(crd);
            let mut wr = cwr;
            let mut ack = vec!["old".to_string()];
            let mut seen = Seen::new(&ack.clone());
            let r = serve(&mut rd, &mut wr, &creds(), &mut ack, &mut seen, &tx).await;
            (r, ack)
        });

        // server side: read the login request
        let mut ver = [0u8; 1];
        server.read_exact(&mut ver).await.unwrap();
        assert_eq!(ver[0], 41);
        let (t, body) = read_message(&mut server).await.unwrap();
        assert_eq!(t, tag::LOGIN_REQUEST);
        assert_eq!(pb::LoginRequest::decode(body.as_slice()).unwrap().received_persistent_id, vec!["old".to_string()]);

        server.write_all(&[41]).await.unwrap();
        server
            .write_all(&frame(tag::LOGIN_RESPONSE, &pb::LoginResponse { id: "x".into(), ..Default::default() }, false))
            .await
            .unwrap();
        assert_eq!(rx.recv().await.unwrap(), FcmEvent::Connected);

        server.write_all(&data_message("p1", &[("channelId", "alarm"), ("title", "Hi")])).await.unwrap();
        server.write_all(&data_message("p1", &[("channelId", "alarm")])).await.unwrap(); // replay
        server.write_all(&data_message("old", &[("channelId", "alarm")])).await.unwrap(); // seen before restart
        server.write_all(&data_message("p2", &[("crypto-key", "x")])).await.unwrap(); // not ours
        server.write_all(&data_message("p3", &[("channelId", "pairing")])).await.unwrap();
        match rx.recv().await.unwrap() {
            FcmEvent::Push { persistent_id, data } => {
                assert_eq!(persistent_id, "p1");
                assert_eq!(data["title"], "Hi");
            }
            e => panic!("{e:?}"),
        }
        match rx.recv().await.unwrap() {
            FcmEvent::Push { persistent_id, .. } => assert_eq!(persistent_id, "p3"),
            e => panic!("{e:?}"),
        }

        // server ping gets an ack
        server.write_all(&frame(tag::HEARTBEAT_PING, &pb::HeartbeatPing::default(), false)).await.unwrap();
        let (t, _) = read_message(&mut server).await.unwrap();
        assert_eq!(t, tag::HEARTBEAT_ACK);

        // silence: the client pings, then gives up when no reply comes
        tokio::time::advance(PING_EVERY + Duration::from_secs(1)).await;
        let (t, _) = read_message(&mut server).await.unwrap();
        assert_eq!(t, tag::HEARTBEAT_PING);
        tokio::time::advance(PING_GRACE + Duration::from_secs(1)).await;
        let (r, ack) = task.await.unwrap();
        assert_eq!(r.unwrap_err().kind(), std::io::ErrorKind::TimedOut);
        // login cleared "old"; p1, p2 and p3 still need acknowledging next time
        assert_eq!(ack, vec!["p1", "p2", "p3"]);
    }
}
