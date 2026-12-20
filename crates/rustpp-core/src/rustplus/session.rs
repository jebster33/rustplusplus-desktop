//! A self-healing Rust+ session: connects, polls, relays broadcasts and
//! reconnects with backoff.
//!
//! Fixes over the Electron version:
//! - each poll runs on its own loop, so one failing request no longer stops
//!   every timer while the UI still says "connected";
//! - poll intervals change live, without a reconnect;
//! - three timeouts in a row are treated as a dead link and force a
//!   reconnect instead of leaving a silent, half-open socket;
//! - reconnect delays have jitter so many clients do not retry in lockstep;
//! - vending and event map markers are no longer polled: Facepunch stopped
//!   sending them to Rust+ in August 2026, so the request only cost tokens.

use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;
use std::time::Duration;

use rand::Rng;
use tokio::sync::{mpsc, watch, Notify};
use tokio::task::JoinSet;
use tokio::time::Instant;

use super::camera::{CameraEntity, CameraFrame, CameraInfo};
use super::client::{Client, Endpoint, Req, RpError};
use super::convert::{self, EntityPayload};
use crate::proto::rustplus as pb;
use crate::types::{ConnectionMode, ConnectionStatus, GameTime, MapMeta, ServerInfo, TeamChatMessage, TeamState};

const TIME_POLL: Duration = Duration::from_secs(60);
const MAX_TIMEOUTS: u32 = 3;
const CAMERA_RESUBSCRIBE: Duration = Duration::from_secs(10);
const CAMERA_MIN_FRAME_GAP: Duration = Duration::from_millis(66);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Intervals {
    pub team: Duration,
    pub info: Duration,
}

impl Default for Intervals {
    fn default() -> Self {
        Intervals { team: Duration::from_secs(10), info: Duration::from_secs(60) }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum CameraEvent {
    Subscribed { camera_id: String, info: CameraInfo },
    Frame { camera_id: String, width: u32, height: u32, rgba: Arc<Vec<u8>>, entities: Vec<CameraEntity> },
    Closed { camera_id: String, error: Option<String> },
}

#[derive(Debug, Clone, PartialEq)]
pub enum SessionEvent {
    Status { status: ConnectionStatus, error: Option<String>, via_proxy: bool },
    Info(ServerInfo),
    Time(GameTime),
    Team(TeamState),
    Map(MapMeta),
    ChatHistory(Vec<TeamChatMessage>),
    Chat(TeamChatMessage),
    Entity { entity_id: u32, payload: EntityPayload },
    Camera(CameraEvent),
}

#[derive(Debug)]
enum Cmd {
    Reconnect,
    RefreshMap,
    Camera(Option<String>),
    CameraInput { buttons: i32, dx: f32, dy: f32 },
}

/// Handle owned by the controller. Dropping it stops the session.
pub struct SessionHandle {
    cmd: mpsc::UnboundedSender<Cmd>,
    intervals: watch::Sender<Intervals>,
    client: watch::Receiver<Option<Client>>,
    task: tokio::task::JoinHandle<()>,
}

impl Drop for SessionHandle {
    fn drop(&mut self) {
        if let Some(c) = self.client.borrow().as_ref() {
            c.close();
        }
        self.task.abort();
    }
}

impl SessionHandle {
    pub async fn request(&self, req: Req) -> Result<pb::AppResponse, RpError> {
        let client = self.client.borrow().clone();
        match client {
            Some(c) => c.request(req).await,
            None => Err(RpError::NotConnected),
        }
    }

    pub fn is_connected(&self) -> bool {
        self.client.borrow().as_ref().is_some_and(Client::is_alive)
    }

    pub fn set_intervals(&self, intervals: Intervals) {
        self.intervals.send_if_modified(|cur| {
            let changed = *cur != intervals;
            *cur = intervals;
            changed
        });
    }

    pub fn reconnect(&self) {
        let _ = self.cmd.send(Cmd::Reconnect);
    }

    pub fn refresh_map(&self) {
        let _ = self.cmd.send(Cmd::RefreshMap);
    }

    /// Opens a camera by its in-game ID, or closes the open one with `None`.
    pub fn camera(&self, camera_id: Option<String>) {
        let _ = self.cmd.send(Cmd::Camera(camera_id));
    }

    pub fn camera_input(&self, buttons: i32, dx: f32, dy: f32) {
        let _ = self.cmd.send(Cmd::CameraInput { buttons, dx, dy });
    }
}

pub fn spawn(
    endpoint: Endpoint,
    mode: ConnectionMode,
    intervals: Intervals,
    events: mpsc::UnboundedSender<SessionEvent>,
) -> SessionHandle {
    let (cmd_tx, cmd_rx) = mpsc::unbounded_channel();
    let (iv_tx, iv_rx) = watch::channel(intervals);
    let (client_tx, client_rx) = watch::channel(None);
    let task = tokio::spawn(run(endpoint, mode, iv_rx, cmd_rx, client_tx, events));
    SessionHandle { cmd: cmd_tx, intervals: iv_tx, client: client_rx, task }
}

/// Backoff before reconnect attempt `n` (1-based): 2s doubling to 30s, plus
/// or minus 20%.
pub fn backoff(attempt: u32) -> Duration {
    let base = 2_000u64.saturating_mul(1u64 << attempt.saturating_sub(1).min(5)).min(30_000);
    let jitter = rand::rng().random_range(0.8..1.2);
    Duration::from_millis((base as f64 * jitter) as u64)
}

enum Ended {
    Closed,
    Stale,
    Reconnect,
    Stopped,
}

async fn run(
    endpoint: Endpoint,
    mode: ConnectionMode,
    intervals: watch::Receiver<Intervals>,
    mut cmds: mpsc::UnboundedReceiver<Cmd>,
    client_slot: watch::Sender<Option<Client>>,
    events: mpsc::UnboundedSender<SessionEvent>,
) {
    let mut attempt = 0u32;
    let status = |status, error: Option<String>, via_proxy| {
        let _ = events.send(SessionEvent::Status { status, error, via_proxy });
    };
    loop {
        status(ConnectionStatus::Connecting, None, false);
        let error = match Client::connect(endpoint.clone(), mode).await {
            Ok((client, broadcasts)) => {
                attempt = 0;
                status(ConnectionStatus::Connected, None, client.via_proxy());
                client_slot.send_replace(Some(client.clone()));
                let ended = connected(&client, broadcasts, intervals.clone(), &mut cmds, &events).await;
                client.close();
                client_slot.send_replace(None);
                match ended {
                    Ended::Stopped => {
                        status(ConnectionStatus::Disconnected, None, false);
                        return;
                    }
                    Ended::Reconnect => {
                        status(ConnectionStatus::Disconnected, None, false);
                        continue;
                    }
                    Ended::Stale => Some("The server stopped responding. Reconnecting.".to_string()),
                    Ended::Closed => None,
                }
            }
            Err(e) => Some(e.to_string()),
        };
        match &error {
            Some(e) => status(ConnectionStatus::Error, Some(e.clone()), false),
            None => status(ConnectionStatus::Disconnected, None, false),
        }
        attempt += 1;
        let wait = tokio::time::sleep(backoff(attempt));
        tokio::pin!(wait);
        loop {
            tokio::select! {
                _ = &mut wait => break,
                cmd = cmds.recv() => match cmd {
                    None => return,
                    Some(Cmd::Reconnect) => break,
                    Some(Cmd::Camera(Some(id))) => {
                        let _ = events.send(SessionEvent::Camera(CameraEvent::Closed {
                            camera_id: id,
                            error: Some("Not connected to the server.".into()),
                        }));
                    }
                    Some(_) => {}
                },
            }
        }
    }
}

struct PollCtx {
    client: Client,
    events: mpsc::UnboundedSender<SessionEvent>,
    timeouts: AtomicU32,
    stale: Notify,
}

impl PollCtx {
    async fn call(&self, req: Req) -> Option<pb::AppResponse> {
        match self.client.request(req).await {
            Ok(r) => {
                self.timeouts.store(0, Ordering::SeqCst);
                Some(r)
            }
            Err(e) => {
                if e.is_timeout() && self.timeouts.fetch_add(1, Ordering::SeqCst) + 1 >= MAX_TIMEOUTS {
                    self.stale.notify_one();
                }
                tracing::debug!(error = %e, "poll failed");
                None
            }
        }
    }

    fn emit(&self, e: SessionEvent) {
        let _ = self.events.send(e);
    }

    async fn info(&self) -> bool {
        match self.call(Req::Info).await.and_then(|r| r.info) {
            Some(i) => {
                self.emit(SessionEvent::Info(convert::info(&i)));
                true
            }
            None => false,
        }
    }

    async fn time(&self) {
        if let Some(t) = self.call(Req::Time).await.and_then(|r| r.time) {
            self.emit(SessionEvent::Time(convert::time(&t)));
        }
    }

    async fn team(&self) {
        if let Some(t) = self.call(Req::TeamInfo).await.and_then(|r| r.team_info) {
            self.emit(SessionEvent::Team(convert::team(&t)));
        }
    }

    async fn map(&self) {
        if let Some(m) = self.call(Req::Map).await.and_then(|r| r.map) {
            self.emit(SessionEvent::Map(convert::map(&m)));
        }
    }

    async fn chat(&self) {
        if let Some(c) = self.call(Req::TeamChat).await.and_then(|r| r.team_chat) {
            self.emit(SessionEvent::ChatHistory(c.messages.iter().map(convert::chat_message).collect()));
        }
    }
}

/// Runs `f` now and then every `period(intervals)`, picking up interval
/// changes without waiting for the old period to end.
async fn every<F, Fut>(mut iv: watch::Receiver<Intervals>, period: fn(&Intervals) -> Duration, mut f: F)
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    loop {
        let last = Instant::now();
        f().await;
        loop {
            let next = last + period(&iv.borrow());
            tokio::select! {
                _ = tokio::time::sleep_until(next) => break,
                changed = iv.changed() => if changed.is_err() { return },
            }
        }
    }
}

struct CameraState {
    id: String,
    frame: Option<CameraFrame>,
    subscribed_at: Instant,
    last_frame: Instant,
}

async fn camera_subscribe(client: &Client, id: &str) -> Result<CameraInfo, String> {
    let resp = client.request(Req::CameraSubscribe(id.to_string())).await.map_err(|e| e.to_string())?;
    resp.camera_subscribe_info
        .as_ref()
        .and_then(CameraInfo::from_proto)
        .ok_or_else(|| "The server sent no usable camera picture size.".to_string())
}

async fn connected(
    client: &Client,
    mut broadcasts: mpsc::Receiver<pb::AppBroadcast>,
    intervals: watch::Receiver<Intervals>,
    cmds: &mut mpsc::UnboundedReceiver<Cmd>,
    events: &mpsc::UnboundedSender<SessionEvent>,
) -> Ended {
    let ctx =
        Arc::new(PollCtx { client: client.clone(), events: events.clone(), timeouts: AtomicU32::new(0), stale: Notify::new() });
    let mut polls = JoinSet::new();

    // info first so map size is known for grid refs, then the one-off map
    // and chat history; every step is independent so a failure skips only
    // itself
    let c = ctx.clone();
    let iv = intervals.clone();
    polls.spawn(async move {
        c.info().await;
        c.map().await;
        c.chat().await;
        let c2 = c.clone();
        every(
            iv,
            |i| i.info,
            move || {
                let c = c2.clone();
                async move {
                    c.info().await;
                }
            },
        )
        .await;
    });
    let c = ctx.clone();
    polls.spawn(every(
        intervals.clone(),
        |i| i.team,
        move || {
            let c = c.clone();
            async move { c.team().await }
        },
    ));
    let c = ctx.clone();
    polls.spawn(every(
        intervals.clone(),
        |_| TIME_POLL,
        move || {
            let c = c.clone();
            async move { c.time().await }
        },
    ));

    let mut camera: Option<CameraState> = None;
    let mut camera_tick = tokio::time::interval(Duration::from_secs(1));
    camera_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

    let ended = loop {
        tokio::select! {
            _ = client.closed() => break Ended::Closed,
            _ = ctx.stale.notified() => break Ended::Stale,
            b = broadcasts.recv() => match b {
                None => break Ended::Closed,
                Some(b) => on_broadcast(&ctx, b, camera.as_mut()),
            },
            cmd = cmds.recv() => match cmd {
                None => break Ended::Stopped,
                Some(Cmd::Reconnect) => break Ended::Reconnect,
                Some(Cmd::RefreshMap) => {
                    let c = ctx.clone();
                    polls.spawn(async move { c.map().await });
                }
                Some(Cmd::Camera(target)) => {
                    if let Some(old) = camera.take() {
                        let _ = client.request(Req::CameraUnsubscribe).await;
                        if target.as_deref() != Some(old.id.as_str()) {
                            ctx.emit(SessionEvent::Camera(CameraEvent::Closed { camera_id: old.id, error: None }));
                        }
                    }
                    if let Some(id) = target {
                        match camera_subscribe(client, &id).await {
                            Ok(info) => {
                                ctx.emit(SessionEvent::Camera(CameraEvent::Subscribed { camera_id: id.clone(), info }));
                                let now = Instant::now();
                                camera = Some(CameraState { id, frame: Some(CameraFrame::new(info)), subscribed_at: now, last_frame: now - CAMERA_MIN_FRAME_GAP });
                            }
                            Err(error) => ctx.emit(SessionEvent::Camera(CameraEvent::Closed { camera_id: id, error: Some(error) })),
                        }
                    }
                }
                Some(Cmd::CameraInput { buttons, dx, dy }) => {
                    if camera.is_some() {
                        let c = client.clone();
                        tokio::spawn(async move {
                            let _ = c.request(Req::CameraInput { buttons, dx, dy }).await;
                        });
                    }
                }
            },
            _ = camera_tick.tick() => {
                // the server drops a camera subscription it has not heard
                // about for a while, so renew it like the official app
                if let Some(cam) = camera.as_mut() {
                    if cam.subscribed_at.elapsed() >= CAMERA_RESUBSCRIBE {
                        cam.subscribed_at = Instant::now();
                        match camera_subscribe(client, &cam.id).await {
                            Ok(info) => {
                                if cam.frame.as_ref().map(CameraFrame::info) != Some(info) {
                                    cam.frame = Some(CameraFrame::new(info));
                                    ctx.emit(SessionEvent::Camera(CameraEvent::Subscribed { camera_id: cam.id.clone(), info }));
                                }
                            }
                            Err(error) => {
                                let id = cam.id.clone();
                                camera = None;
                                ctx.emit(SessionEvent::Camera(CameraEvent::Closed { camera_id: id, error: Some(error) }));
                            }
                        }
                    }
                }
            }
        }
    };
    polls.abort_all();
    if let Some(cam) = camera {
        ctx.emit(SessionEvent::Camera(CameraEvent::Closed {
            camera_id: cam.id,
            error: Some("Connection to the server was lost.".into()),
        }));
    }
    ended
}

fn on_broadcast(ctx: &PollCtx, b: pb::AppBroadcast, camera: Option<&mut CameraState>) {
    if let Some(t) = b.team_changed {
        ctx.emit(SessionEvent::Team(convert::team(&t.team_info)));
    }
    if let Some(m) = b.team_message {
        ctx.emit(SessionEvent::Chat(convert::chat_message(&m.message)));
    }
    if let Some(e) = b.entity_changed {
        ctx.emit(SessionEvent::Entity { entity_id: e.entity_id, payload: convert::entity_payload(&e.payload) });
    }
    if let (Some(rays), Some(cam)) = (b.camera_rays, camera) {
        if let Some(frame) = cam.frame.as_mut() {
            frame.feed(&rays);
            if cam.last_frame.elapsed() >= CAMERA_MIN_FRAME_GAP {
                cam.last_frame = Instant::now();
                let info = frame.info();
                ctx.emit(SessionEvent::Camera(CameraEvent::Frame {
                    camera_id: cam.id.clone(),
                    width: info.width,
                    height: info.height,
                    rgba: Arc::new(frame.rgba()),
                    entities: frame.entities().to_vec(),
                }));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backoff_grows_and_caps() {
        for _ in 0..50 {
            let a = backoff(1).as_millis();
            assert!((1600..=2400).contains(&a), "{a}");
            let c = backoff(30).as_millis();
            assert!((24_000..=36_000).contains(&c), "{c}");
        }
    }
}
