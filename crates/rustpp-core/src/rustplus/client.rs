//! One Rust+ websocket connection with request/response matching.
//!
//! Fixes over the Electron version:
//! - a request that times out is removed from the pending table, so slow
//!   servers no longer leak callbacks;
//! - every request waits for a client-side token bucket that mirrors
//!   Facepunch's limit, so polling never trips `rate_limit`;
//! - the direct connection falls back to Facepunch's websocket proxy, which
//!   works on servers whose app port is firewalled.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use prost::Message as _;
use tokio::sync::{mpsc, oneshot, watch};
use tokio_tungstenite::tungstenite::Message;

use super::ratelimit::TokenBucket;
use crate::proto::rustplus as pb;
use crate::types::ConnectionMode;

pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(12);
pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(15);
pub const MAP_TIMEOUT: Duration = Duration::from_secs(40);

#[derive(Debug, thiserror::Error, Clone, PartialEq)]
pub enum RpError {
    #[error("Not connected")]
    NotConnected,
    #[error("The server did not answer in time")]
    Timeout,
    #[error("Connection failed: {0}")]
    Connect(String),
    #[error("Connection closed")]
    Closed,
    #[error("{}", describe_server_error(.0))]
    Server(String),
}

impl RpError {
    pub fn is_timeout(&self) -> bool {
        matches!(self, RpError::Timeout)
    }
}

/// Turns Facepunch's terse error codes into something a person can act on.
pub fn describe_server_error(code: &str) -> String {
    match code {
        "not_found" => "The server could not find that device. It may have been removed.".into(),
        "no_player" => "Your player is not on this server's team list. Pair again from in-game.".into(),
        "access_denied" => "Access denied. Your pairing may be outdated, so pair again from in-game.".into(),
        "rate_limit" => "The server is rate limiting requests. Slowing down.".into(),
        "no_team" => "You are not in a team.".into(),
        "message_not_sent" => "The team message could not be sent.".into(),
        "wrong_type" => "That device does not support this action.".into(),
        "player_online" => "Camera access is blocked while you are in-game on this server.".into(),
        "no_camera" | "camera_not_found" => "No camera with that ID on this server.".into(),
        "not_enabled" => "This server has Rust+ features turned off.".into(),
        other => format!("Server error: {other}"),
    }
}

/// Where and as whom to connect.
#[derive(Debug, Clone, PartialEq)]
pub struct Endpoint {
    pub ip: String,
    pub port: u16,
    pub player_id: u64,
    pub player_token: i32,
}

impl Endpoint {
    pub fn direct_url(&self) -> String {
        if self.ip.contains(':') {
            format!("ws://[{}]:{}", self.ip, self.port)
        } else {
            format!("ws://{}:{}", self.ip, self.port)
        }
    }
    pub fn proxy_url(&self) -> String {
        format!("wss://companion-rust.facepunch.com/game/{}/{}", self.ip, self.port)
    }
}

/// Every request the app makes.
#[derive(Debug, Clone, PartialEq)]
pub enum Req {
    Info,
    Time,
    Map,
    TeamInfo,
    TeamChat,
    SendTeamMessage(String),
    EntityInfo(u32),
    SetEntityValue(u32, bool),
    PromoteToLeader(u64),
    CameraSubscribe(String),
    CameraUnsubscribe,
    CameraInput { buttons: i32, dx: f32, dy: f32 },
}

impl Req {
    /// Token cost, per Facepunch's server code.
    pub fn cost(&self) -> f64 {
        match self {
            Req::Map => 5.0,
            Req::SendTeamMessage(_) => 2.0,
            Req::CameraInput { .. } => 0.01,
            _ => 1.0,
        }
    }

    pub fn timeout(&self) -> Duration {
        match self {
            Req::Map => MAP_TIMEOUT,
            Req::CameraInput { .. } => Duration::from_secs(5),
            _ => DEFAULT_TIMEOUT,
        }
    }

    pub fn into_proto(self, seq: u32, ep: &Endpoint) -> pb::AppRequest {
        let empty = Some(pb::AppEmpty {});
        let mut r = pb::AppRequest { seq, player_id: ep.player_id, player_token: ep.player_token, ..Default::default() };
        match self {
            Req::Info => r.get_info = empty,
            Req::Time => r.get_time = empty,
            Req::Map => r.get_map = empty,
            Req::TeamInfo => r.get_team_info = empty,
            Req::TeamChat => r.get_team_chat = empty,
            Req::SendTeamMessage(message) => r.send_team_message = Some(pb::AppSendMessage { message }),
            Req::EntityInfo(id) => {
                r.entity_id = Some(id);
                r.get_entity_info = empty;
            }
            Req::SetEntityValue(id, value) => {
                r.entity_id = Some(id);
                r.set_entity_value = Some(pb::AppSetEntityValue { value });
            }
            Req::PromoteToLeader(steam_id) => r.promote_to_leader = Some(pb::AppPromoteToLeader { steam_id }),
            Req::CameraSubscribe(camera_id) => r.camera_subscribe = Some(pb::AppCameraSubscribe { camera_id }),
            Req::CameraUnsubscribe => r.camera_unsubscribe = empty,
            Req::CameraInput { buttons, dx, dy } => {
                r.camera_input = Some(pb::AppCameraInput { buttons, mouse_delta: pb::Vector2 { x: Some(dx), y: Some(dy) } })
            }
        }
        r
    }
}

type Pending = Arc<Mutex<HashMap<u32, oneshot::Sender<pb::AppResponse>>>>;

/// A cheap, cloneable handle to a live connection.
#[derive(Clone)]
pub struct Client {
    endpoint: Endpoint,
    out: mpsc::Sender<Vec<u8>>,
    pending: Pending,
    seq: Arc<AtomicU32>,
    bucket: Arc<TokenBucket>,
    closed: watch::Receiver<bool>,
    shutdown: Arc<watch::Sender<bool>>,
    alive: Arc<AtomicBool>,
    via_proxy: bool,
}

impl Client {
    /// Connects, trying the direct address first and the Facepunch proxy
    /// second when `mode` is `Auto`.
    pub async fn connect(
        endpoint: Endpoint,
        mode: ConnectionMode,
    ) -> Result<(Client, mpsc::Receiver<pb::AppBroadcast>), RpError> {
        let attempts: Vec<(String, bool)> = match mode {
            ConnectionMode::Direct => vec![(endpoint.direct_url(), false)],
            ConnectionMode::Proxy => vec![(endpoint.proxy_url(), true)],
            ConnectionMode::Auto => vec![(endpoint.direct_url(), false), (endpoint.proxy_url(), true)],
        };
        let mut last = RpError::Connect("no address".into());
        for (url, via_proxy) in attempts {
            match tokio::time::timeout(CONNECT_TIMEOUT, tokio_tungstenite::connect_async(url.as_str())).await {
                Ok(Ok((ws, _))) => {
                    tracing::info!(%url, "rust+ connected");
                    return Ok(Self::start(endpoint, ws, via_proxy));
                }
                Ok(Err(e)) => {
                    tracing::warn!(%url, error = %e, "rust+ connect failed");
                    last = RpError::Connect(e.to_string());
                }
                Err(_) => {
                    tracing::warn!(%url, "rust+ connect timed out");
                    last = RpError::Connect("timed out".into());
                }
            }
        }
        Err(last)
    }

    fn start<S>(
        endpoint: Endpoint,
        ws: tokio_tungstenite::WebSocketStream<S>,
        via_proxy: bool,
    ) -> (Client, mpsc::Receiver<pb::AppBroadcast>)
    where
        S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static,
    {
        let (mut sink, mut stream) = ws.split();
        let (out_tx, mut out_rx) = mpsc::channel::<Vec<u8>>(64);
        let (bc_tx, bc_rx) = mpsc::channel::<pb::AppBroadcast>(512);
        let (closed_tx, closed_rx) = watch::channel(false);
        let pending: Pending = Arc::new(Mutex::new(HashMap::new()));
        let alive = Arc::new(AtomicBool::new(true));

        let (shutdown_tx, shutdown_rx) = watch::channel(false);
        let closed_tx = Arc::new(closed_tx);

        let writer_closed = closed_tx.clone();
        let writer_alive = alive.clone();
        let mut writer_shutdown = shutdown_rx.clone();
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    next = out_rx.recv() => match next {
                        Some(bytes) => {
                            if sink.send(Message::Binary(bytes.into())).await.is_err() {
                                break;
                            }
                        }
                        None => break,
                    },
                    _ = writer_shutdown.changed() => break,
                }
            }
            let _ = tokio::time::timeout(Duration::from_secs(2), sink.close()).await;
            writer_alive.store(false, Ordering::SeqCst);
            let _ = writer_closed.send(true);
        });

        let reader_pending = pending.clone();
        let reader_alive = alive.clone();
        let mut reader_shutdown = shutdown_rx;
        tokio::spawn(async move {
            loop {
                let msg = tokio::select! {
                    m = stream.next() => m,
                    _ = reader_shutdown.changed() => None,
                };
                let bytes = match msg {
                    Some(Ok(Message::Binary(b))) => b,
                    Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                    Some(Ok(_)) => continue,
                };
                let Ok(m) = pb::AppMessage::decode(bytes.as_ref()) else {
                    tracing::warn!("undecodable rust+ message");
                    continue;
                };
                if let Some(resp) = m.response {
                    let tx = reader_pending.lock().expect("pending").remove(&resp.seq);
                    if let Some(tx) = tx {
                        let _ = tx.send(resp);
                    }
                }
                if let Some(b) = m.broadcast {
                    // a full queue means nobody is reading; dropping a
                    // broadcast beats stalling the socket
                    let _ = bc_tx.try_send(b);
                }
            }
            reader_alive.store(false, Ordering::SeqCst);
            reader_pending.lock().expect("pending").clear();
            let _ = closed_tx.send(true);
        });

        let client = Client {
            endpoint,
            out: out_tx,
            pending,
            seq: Arc::new(AtomicU32::new(1)),
            bucket: Arc::new(TokenBucket::facepunch_player()),
            closed: closed_rx,
            shutdown: Arc::new(shutdown_tx),
            alive,
            via_proxy,
        };
        (client, bc_rx)
    }

    pub fn is_alive(&self) -> bool {
        self.alive.load(Ordering::SeqCst)
    }

    pub fn via_proxy(&self) -> bool {
        self.via_proxy
    }

    /// Resolves when the socket closes for any reason.
    pub async fn closed(&self) {
        let mut rx = self.closed.clone();
        while !*rx.borrow() {
            if rx.changed().await.is_err() {
                return;
            }
        }
    }

    /// Closes the socket. Pending requests fail with [`RpError::Closed`].
    pub fn close(&self) {
        self.alive.store(false, Ordering::SeqCst);
        let _ = self.shutdown.send(true);
        self.pending.lock().expect("pending").clear();
    }

    pub async fn request(&self, req: Req) -> Result<pb::AppResponse, RpError> {
        if !self.is_alive() {
            return Err(RpError::NotConnected);
        }
        self.bucket.acquire(req.cost()).await;
        let timeout = req.timeout();
        let seq = self.seq.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().expect("pending").insert(seq, tx);
        let bytes = req.into_proto(seq, &self.endpoint).encode_to_vec();
        if self.out.send(bytes).await.is_err() {
            self.pending.lock().expect("pending").remove(&seq);
            return Err(RpError::Closed);
        }
        let result = tokio::time::timeout(timeout, rx).await;
        match result {
            Ok(Ok(resp)) => match &resp.error {
                Some(e) => Err(RpError::Server(e.error.clone())),
                None => Ok(resp),
            },
            Ok(Err(_)) => Err(RpError::Closed),
            Err(_) => {
                self.pending.lock().expect("pending").remove(&seq);
                Err(RpError::Timeout)
            }
        }
    }

    #[cfg(test)]
    pub(crate) fn pending_len(&self) -> usize {
        self.pending.lock().unwrap().len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;

    /// A tiny fake Rust+ server: answers getInfo, never answers getTime,
    /// and pushes one team chat broadcast after the first request.
    async fn fake_server() -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            let (tcp, _) = listener.accept().await.unwrap();
            let mut ws = tokio_tungstenite::accept_async(tcp).await.unwrap();
            while let Some(Ok(Message::Binary(b))) = ws.next().await {
                let req = pb::AppRequest::decode(b.as_ref()).unwrap();
                assert_eq!(req.player_id, 7656);
                assert_eq!(req.player_token, -5);
                if req.get_info.is_some() {
                    let resp = pb::AppMessage {
                        response: Some(pb::AppResponse {
                            seq: req.seq,
                            info: Some(pb::AppInfo { name: "Fake".into(), map_size: 3000, ..Default::default() }),
                            ..Default::default()
                        }),
                        broadcast: None,
                    };
                    ws.send(Message::Binary(resp.encode_to_vec().into())).await.unwrap();
                    let bc = pb::AppMessage {
                        response: None,
                        broadcast: Some(pb::AppBroadcast {
                            team_message: Some(pb::AppNewTeamMessage {
                                message: pb::AppTeamMessage {
                                    steam_id: 1,
                                    name: "a".into(),
                                    message: "hi".into(),
                                    color: String::new(),
                                    time: 1,
                                },
                            }),
                            ..Default::default()
                        }),
                    };
                    ws.send(Message::Binary(bc.encode_to_vec().into())).await.unwrap();
                } else if req.entity_id == Some(9) {
                    let resp = pb::AppMessage {
                        response: Some(pb::AppResponse {
                            seq: req.seq,
                            error: Some(pb::AppError { error: "not_found".into() }),
                            ..Default::default()
                        }),
                        broadcast: None,
                    };
                    ws.send(Message::Binary(resp.encode_to_vec().into())).await.unwrap();
                }
            }
        });
        port
    }

    fn ep(port: u16) -> Endpoint {
        Endpoint { ip: "127.0.0.1".into(), port, player_id: 7656, player_token: -5 }
    }

    #[tokio::test]
    async fn request_response_broadcast_error_and_timeout() {
        crate::init();
        let port = fake_server().await;
        let (client, mut bc) = Client::connect(ep(port), ConnectionMode::Direct).await.unwrap();
        assert!(!client.via_proxy());

        let resp = client.request(Req::Info).await.unwrap();
        assert_eq!(resp.info.unwrap().name, "Fake");
        let b = bc.recv().await.unwrap();
        assert_eq!(b.team_message.unwrap().message.message, "hi");

        let err = client.request(Req::EntityInfo(9)).await.unwrap_err();
        assert_eq!(err, RpError::Server("not_found".into()));
        assert!(err.to_string().contains("could not find that device"));

        // getTime is never answered: the request times out and is forgotten
        tokio::time::pause();
        let err = client.request(Req::Time).await.unwrap_err();
        assert!(err.is_timeout());
        assert_eq!(client.pending_len(), 0);
        tokio::time::resume();

        client.close();
        tokio::time::timeout(Duration::from_secs(5), client.closed()).await.unwrap();
        assert_eq!(client.request(Req::Info).await.unwrap_err(), RpError::NotConnected);
    }

    #[tokio::test]
    async fn direct_failure_is_reported() {
        crate::init();
        // nothing listens on this port
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        let err = Client::connect(ep(port), ConnectionMode::Direct).await.err().unwrap();
        assert!(matches!(err, RpError::Connect(_)));
    }

    #[test]
    fn urls_and_costs() {
        let e = ep(28082);
        assert_eq!(e.direct_url(), "ws://127.0.0.1:28082");
        assert_eq!(e.proxy_url(), "wss://companion-rust.facepunch.com/game/127.0.0.1/28082");
        let v6 = Endpoint { ip: "::1".into(), ..e };
        assert_eq!(v6.direct_url(), "ws://[::1]:28082");
        assert_eq!(Req::Map.cost(), 5.0);
        assert_eq!(Req::SendTeamMessage("x".into()).cost(), 2.0);
        let p = Req::SetEntityValue(5, true).into_proto(3, &ep(1));
        assert_eq!(p.entity_id, Some(5));
        assert!(p.set_entity_value.unwrap().value);
    }
}
