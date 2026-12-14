//! Rust+ camera feeds (CCTV, PTZ cameras, drones and auto turrets).
//!
//! The server never streams video. Each `AppCameraRays` broadcast carries a
//! compressed batch of ray hits (distance, surface alignment, material) for a
//! slice of the camera's sample grid, visited in a fixed shuffled order. The
//! client keeps a framebuffer and paints each sample as it arrives, so the
//! picture sharpens over a few broadcasts.
//!
//! The grid size comes from the server's `AppCameraInfo`, never from a
//! constant here. Rust Premium's HD camera feed is a bigger grid, so it is
//! rendered at whatever resolution the server grants the account.
//!
//! The decoding follows rustplus.js `camera.js` (MIT, Liam Cottle), checked
//! against vectors generated from that code in `testdata/`.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};

use crate::proto::rustplus as pb;

/// Buttons accepted by `cameraInput`.
pub mod buttons {
    pub const NONE: i32 = 0;
    pub const FORWARD: i32 = 2;
    pub const BACKWARD: i32 = 4;
    pub const LEFT: i32 = 8;
    pub const RIGHT: i32 = 16;
    pub const JUMP: i32 = 32;
    pub const DUCK: i32 = 64;
    pub const SPRINT: i32 = 128;
    pub const USE: i32 = 256;
    pub const FIRE_PRIMARY: i32 = 1024;
    pub const FIRE_SECONDARY: i32 = 2048;
    pub const RELOAD: i32 = 8192;
}

/// What the camera allows, from `AppCameraInfo.controlFlags`.
pub mod control {
    pub const MOVEMENT: i32 = 1;
    pub const MOUSE: i32 = 2;
    pub const SPRINT_AND_DUCK: i32 = 4;
    pub const FIRE: i32 = 8;
    pub const RELOAD: i32 = 16;
    pub const CROSSHAIR: i32 = 32;
}

/// Largest grid we accept. The free feed is 160x90; this leaves room for HD
/// tiers while refusing absurd sizes from a misbehaving server.
pub const MAX_PIXELS: usize = 1920 * 1080;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraInfo {
    pub width: u32,
    pub height: u32,
    pub control_flags: i32,
    pub near_plane: f32,
    pub far_plane: f32,
}

impl CameraInfo {
    pub fn from_proto(i: &pb::AppCameraInfo) -> Option<Self> {
        let width = u32::try_from(i.width).ok().filter(|w| *w > 0)?;
        let height = u32::try_from(i.height).ok().filter(|h| *h > 0)?;
        if (width as usize) * (height as usize) > MAX_PIXELS {
            return None;
        }
        Some(CameraInfo { width, height, control_flags: i.control_flags, near_plane: i.near_plane, far_plane: i.far_plane })
    }
    pub fn can_move(&self) -> bool {
        self.control_flags & control::MOVEMENT != 0
    }
    pub fn can_look(&self) -> bool {
        self.control_flags & control::MOUSE != 0
    }
    pub fn can_fire(&self) -> bool {
        self.control_flags & control::FIRE != 0
    }
    pub fn is_turret(&self) -> bool {
        self.control_flags & control::CROSSHAIR != 0
    }
}

/// Something the server says is in view.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraEntity {
    pub entity_id: u32,
    /// "player" or "tree"
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub distance: f32,
}

/// The JS xorshift used by the Rust+ app to shuffle sample positions.
struct IndexGenerator {
    state: i32,
}

impl IndexGenerator {
    fn new(seed: i32) -> Self {
        let mut g = IndexGenerator { state: seed };
        g.next_state();
        g
    }

    fn next_state(&mut self) -> f64 {
        let t = self.state;
        let mut e = t;
        e ^= e.wrapping_shl(13);
        e ^= ((e as u32) >> 17) as i32;
        e ^= e.wrapping_shl(5);
        self.state = e;
        if t >= 0 {
            f64::from(t)
        } else {
            4_294_967_295.0 + f64::from(t) - 1.0
        }
    }

    fn next_int(&mut self, n: u32) -> u32 {
        let v = (self.next_state() * f64::from(n)) / 4_294_967_295.0;
        // JS `| 0`: values here are always in [0, n], so truncation is enough
        v.trunc() as u32
    }
}

/// Flat pixel index for each step of the sample sequence.
fn sample_order(width: u32, height: u32) -> std::sync::Arc<Vec<u32>> {
    type Cache = Mutex<HashMap<(u32, u32), std::sync::Arc<Vec<u32>>>>;
    static CACHE: OnceLock<Cache> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some(hit) = cache.lock().expect("camera cache").get(&(width, height)) {
        return hit.clone();
    }
    let n = (width * height) as usize;
    let mut pos: Vec<(u16, u16)> = Vec::with_capacity(n);
    for y in 0..height {
        for x in 0..width {
            pos.push((x as u16, y as u16));
        }
    }
    let mut gen = IndexGenerator::new(1337);
    let mut r = n.saturating_sub(1);
    while r >= 1 {
        let i = gen.next_int(r as u32 + 1) as usize;
        pos.swap(r, i);
        r -= 1;
    }
    let order = std::sync::Arc::new(pos.into_iter().map(|(x, y)| u32::from(x) + u32::from(y) * width).collect::<Vec<_>>());
    let mut c = cache.lock().expect("camera cache");
    if c.len() > 8 {
        c.clear();
    }
    c.insert((width, height), order.clone());
    order
}

/// One ray hit: distance (0 to 1023), alignment (0 to 63), material.
pub type Sample = [i32; 3];

fn palette_index(t: i32, r: i32, i: i32) -> usize {
    ((3 * (t / 128) + 5 * (r / 16) + 7 * i) & 63) as usize
}

/// Decodes one `rayData` blob into `out`, starting at `sample_offset`.
pub fn decode_rays(order: &[u32], sample_offset: i32, data: &[u8], out: &mut [Option<Sample>]) {
    let total = order.len();
    if total == 0 {
        return;
    }
    let mut lookback = [[0i32; 3]; 64];
    let mut step = (sample_offset.max(0) as usize) % total;
    let mut p = 0usize;
    let byte = |p: &mut usize| -> i32 {
        let v = data.get(*p).copied().unwrap_or(0);
        *p += 1;
        i32::from(v)
    };
    while p + 1 < data.len() {
        let n = byte(&mut p);
        let (t, r, i);
        if n == 255 {
            let l = byte(&mut p);
            let o = byte(&mut p);
            let s = byte(&mut p);
            t = (l << 2) | (o >> 6);
            r = o & 63;
            i = s;
            lookback[palette_index(t, r, i)] = [t, r, i];
        } else {
            match n & 192 {
                0 => {
                    [t, r, i] = lookback[(n & 63) as usize];
                }
                64 => {
                    let v = lookback[(n & 63) as usize];
                    let g = byte(&mut p);
                    t = v[0] + ((g >> 3) - 15);
                    r = v[1] + ((g & 7) - 3);
                    i = v[2];
                }
                128 => {
                    let v = lookback[(n & 63) as usize];
                    t = v[0] + (byte(&mut p) - 127);
                    r = v[1];
                    i = v[2];
                }
                _ => {
                    let a = byte(&mut p);
                    let f = byte(&mut p);
                    t = (a << 2) | (f >> 6);
                    r = f & 63;
                    i = n & 63;
                    lookback[palette_index(t, r, i)] = [t, r, i];
                }
            }
        }
        let idx = order[step] as usize;
        if let Some(slot) = out.get_mut(idx) {
            *slot = Some([t, r, i]);
        }
        step = (step + 1) % total;
    }
}

const MATERIALS: [[f32; 3]; 8] = [
    [0.5, 0.5, 0.5],
    [0.8, 0.7, 0.7],
    [0.3, 0.7, 1.0],
    [0.6, 0.6, 0.6],
    [0.7, 0.7, 0.7],
    [0.8, 0.6, 0.4],
    [1.0, 0.4, 0.4],
    [1.0, 0.1, 0.1],
];
const SKY: [u8; 3] = [208, 230, 252];
const UNSEEN: [u8; 3] = [18, 18, 20];

fn shade(s: Option<Sample>) -> [u8; 3] {
    let Some([t, r, i]) = s else { return UNSEEN };
    if t == 1023 && r == 0 && i == 0 {
        return SKY;
    }
    let alignment = (r as f32 / 63.0).clamp(0.0, 1.0);
    let c = MATERIALS.get(i as usize).copied().unwrap_or(MATERIALS[0]);
    [(alignment * c[0] * 255.0) as u8, (alignment * c[1] * 255.0) as u8, (alignment * c[2] * 255.0) as u8]
}

/// A live camera picture that sharpens as ray batches arrive.
pub struct CameraFrame {
    info: CameraInfo,
    order: std::sync::Arc<Vec<u32>>,
    samples: Vec<Option<Sample>>,
    entities: Vec<CameraEntity>,
    batches: u64,
}

impl CameraFrame {
    pub fn new(info: CameraInfo) -> Self {
        let n = (info.width * info.height) as usize;
        CameraFrame {
            order: sample_order(info.width, info.height),
            samples: vec![None; n],
            info,
            entities: Vec::new(),
            batches: 0,
        }
    }

    pub fn info(&self) -> CameraInfo {
        self.info
    }

    pub fn batches(&self) -> u64 {
        self.batches
    }

    pub fn entities(&self) -> &[CameraEntity] {
        &self.entities
    }

    pub fn feed(&mut self, rays: &pb::AppCameraRays) {
        decode_rays(&self.order, rays.sample_offset, &rays.ray_data, &mut self.samples);
        self.entities = rays
            .entities
            .iter()
            .map(|e| {
                let (x, y, z) = (e.position.x(), e.position.y(), e.position.z());
                CameraEntity {
                    entity_id: e.entity_id,
                    kind: if e.r#type == pb::app_camera_rays::EntityType::Player as i32 { "player" } else { "tree" }.into(),
                    name: e.name.clone().filter(|n| !n.is_empty()),
                    distance: (x * x + y * y + z * z).sqrt(),
                }
            })
            .collect();
        self.batches += 1;
    }

    /// RGBA pixels, top row first, ready for a canvas `ImageData`.
    pub fn rgba(&self) -> Vec<u8> {
        let (w, h) = (self.info.width as usize, self.info.height as usize);
        let mut out = vec![255u8; w * h * 4];
        for (i, s) in self.samples.iter().enumerate() {
            let x = i % w;
            let y = h - 1 - i / w;
            let [r, g, b] = shade(*s);
            let o = (y * w + x) * 4;
            out[o] = r;
            out[o + 1] = g;
            out[o + 2] = b;
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn vectors() -> Value {
        serde_json::from_str(include_str!("../../testdata/camera_vectors.json")).unwrap()
    }

    #[test]
    fn shuffle_matches_rustplus_js() {
        let v = vectors();
        let (w, h) = (v["width"].as_u64().unwrap() as u32, v["height"].as_u64().unwrap() as u32);
        let order = sample_order(w, h);
        let expected: Vec<u32> = v["positions16"]
            .as_array()
            .unwrap()
            .chunks(2)
            .map(|p| p[0].as_u64().unwrap() as u32 + p[1].as_u64().unwrap() as u32 * w)
            .collect();
        assert_eq!(&order[..expected.len()], &expected[..]);
    }

    #[test]
    fn hd_sized_shuffle_matches_rustplus_js() {
        let v: Value = serde_json::from_str(include_str!("../../testdata/camera_positions_hd.json")).unwrap();
        let order = sample_order(640, 360);
        let pairs = |key: &str| -> Vec<u32> {
            v[key]
                .as_array()
                .unwrap()
                .chunks(2)
                .map(|p| p[0].as_u64().unwrap() as u32 + p[1].as_u64().unwrap() as u32 * 640)
                .collect()
        };
        assert_eq!(&order[..8], &pairs("bigFirst")[..]);
        assert_eq!(&order[order.len() - 8..], &pairs("bigLast")[..]);
    }

    #[test]
    fn decode_matches_rustplus_js() {
        let v = vectors();
        let (w, h) = (v["width"].as_u64().unwrap() as u32, v["height"].as_u64().unwrap() as u32);
        let order = sample_order(w, h);
        let mut out = vec![None; (w * h) as usize];
        for f in v["frames"].as_array().unwrap() {
            let data: Vec<u8> = f["rayData"].as_array().unwrap().iter().map(|b| b.as_u64().unwrap() as u8).collect();
            decode_rays(&order, f["sampleOffset"].as_i64().unwrap() as i32, &data, &mut out);
        }
        let expected: Vec<Option<Sample>> = v["output"]
            .as_array()
            .unwrap()
            .iter()
            .map(|x| {
                x.as_array()
                    .map(|a| [a[0].as_i64().unwrap() as i32, a[1].as_i64().unwrap() as i32, a[2].as_i64().unwrap() as i32])
            })
            .collect();
        assert_eq!(out, expected);
    }

    #[test]
    fn frame_uses_server_resolution_and_rejects_absurd_sizes() {
        let hd = pb::AppCameraInfo { width: 640, height: 360, control_flags: control::MOUSE, ..Default::default() };
        let info = CameraInfo::from_proto(&hd).unwrap();
        let frame = CameraFrame::new(info);
        assert_eq!(frame.rgba().len(), 640 * 360 * 4);
        assert!(info.can_look() && !info.can_move() && !info.is_turret());
        let bad = pb::AppCameraInfo { width: 100_000, height: 100_000, ..Default::default() };
        assert!(CameraInfo::from_proto(&bad).is_none());
        let zero = pb::AppCameraInfo::default();
        assert!(CameraInfo::from_proto(&zero).is_none());
    }

    #[test]
    fn sky_and_unseen_pixels() {
        assert_eq!(shade(Some([1023, 0, 0])), SKY);
        assert_eq!(shade(None), UNSEEN);
        assert_eq!(shade(Some([10, 63, 7])), [255, 25, 25]);
    }
}
