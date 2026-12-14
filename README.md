# Rust++

A desktop Rust+ companion client for Windows. It does what the Rust+ phone app
does (map, team, smart devices, team chat, cameras) plus the thing the phone
app never did: **every in-game event as a real notification, individually
toggleable**.

Built on Facepunch's official Rust+ companion API, the same public API the
official mobile app uses. It never touches the game client or EAC.

## Version 2: rewritten in Rust

Version 1 was an Electron app. Version 2 keeps the same React UI but moves
everything else into Rust:

- **`crates/rustpp-core`**: all app logic as a plain Rust library. Rust+
  websocket client, FCM push listener, Steam/Expo pairing, event engine,
  notification rules, camera decoder and the settings store. No GUI, so it is
  fully tested on CI.
- **`src-tauri`**: a thin [Tauri 2](https://tauri.app) shell. Window, tray,
  autostart, desktop notifications and the Steam login window. It uses the
  WebView2 runtime that ships with Windows instead of bundling Chromium.
- **`src/renderer`**: the React UI, now talking to Rust over Tauri commands
  and events (`src/renderer/src/api.ts`).

Why Tauri: it keeps the UI as it was, drops Electron, electron-builder, axios
and push-receiver (the source of all 43 `npm audit` findings in v1), and gives
an installer of a few MB.

### What is more reliable than v1

- **Settings and paired data always save.** Writes are atomic (temp file then
  rename) with a backup copy. Pairing a server or device, changing a setting
  or removing something saves immediately; everything else autosaves every
  3 seconds and on exit. A damaged file is moved aside and the backup is used,
  instead of silently starting from empty and overwriting your credentials.
  Your v1 data is imported automatically on first start.
- **Push stays connected.** The FCM connection answers heartbeats, notices a
  dead socket and reconnects, and remembers which notifications it already
  handled so nothing is shown twice after a restart.
- **Requests stay under Facepunch's rate limit** (25 tokens, 3 per second) with
  a client-side token bucket, and timed-out requests are cleaned up.
- **Poll intervals and connection mode apply straight away**, no reconnect.
- **One slow device no longer marks it offline**; only a real server error does.
- **Switching servers drops late answers** from the old server.

## Rust+ data Facepunch no longer sends

Since the Power Trip update (August 2026) Rust+ no longer receives vending
machine or event map markers (Cargo Ship, Patrol Helicopter, Chinook, crates,
travelling vendor). v1 features built on them were removed: map event alerts,
oil rig alerts, timers, and the vending machine page and watchlist. Everything
below works on what the game still sends.

## Features

- **Map**: pan, zoom to cursor, live team positions, monument labels, grid
  overlay and death crosses.
- **Cameras**: watch CCTV cameras, PTZ cameras, drones and auto turrets by
  their in-game ID. Move, look and fire where the camera allows it, and see
  which players are in view. Frames are drawn at whatever resolution the
  server sends, so the higher resolution feed that Rust Premium gives is shown
  as is.
- **Smart devices**: flip Smart Switches, mute individual alarms, read Storage
  Monitor contents and Tool Cupboard upkeep, group devices per base, and
  optionally flip a switch on the in-game day/night cycle.
- **Team**: online, offline, alive, dead and AFK, promote to leader, and two-way
  team chat.
- **Event feed**: searchable, category-filtered history.
- **Tray**: closes to the system tray so notifications keep running.

## What it notifies you about

Every row is a separate toggle with five delivery channels: **Windows
notification**, **in-app toast**, **sound**, **relay to team chat** and **map
highlight**.

| Category | Events |
| --- | --- |
| Team | You died, teammate died (with a death marker), Rust+ death push, connect / disconnect, joined / left team, leader changed, team chat |
| Devices | Smart Alarm triggered, device offline / online, storage monitor upkeep running low |
| Server | Connected, lost connection, map wiped |

Presets: *Everything on*, *Raid watch*, *Base upkeep* and *Silent*.

## Pairing

1. Launch the app and press **Pair with Rust+**.
2. A Facepunch login window opens. Sign in with Steam there; nothing is typed
   into Rust++ itself.
3. In game: **Esc, Rust+, Pair With Server**. The server appears straight away.
4. Smart Switches, Smart Alarms and Storage Monitors pair from the in-game
   device menu in the same way. Cameras are added by their in-game ID on the
   **Cameras** page.

Already registered a Rust+ push device with another tool? Use **Import
credentials**. It needs at least `gcm.androidId` and `gcm.securityToken`.

## Build from source

You need [Rust](https://rustup.rs) 1.92 or newer, Node 20 or newer, and on
Windows the WebView2 runtime (already installed on Windows 10 and 11). On Linux
install the Tauri prerequisites listed at
<https://v2.tauri.app/start/prerequisites/>.

```bash
npm ci
```

Run the app with live reload:

```bash
npm run dev
```

Build the Windows installer into `target/release/bundle/nsis/`:

```bash
npm run build
```

Run the checks CI runs:

```bash
cargo fmt --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace && npm run typecheck
```

## Layout

```
crates/rustpp-core/   app logic (no GUI), with unit tests
  src/controller.rs     ties everything together; the Tauri shell calls into it
  src/rustplus/         websocket client, rate limiter, session, camera decoder
  src/fcm/              Google check-in, registration and MCS push listener
  src/pairing.rs        Expo push token and Rust+ companion registration
  src/engine.rs         turns team and device changes into events
  src/notify.rs         per-event alert rules
  src/store.rs          atomic JSON store with backup and v1 import
src-tauri/            desktop shell: window, tray, commands, Steam login
src/renderer/         React UI
src/shared/           types, event catalog and game data shared by UI and core
```

## Licence

MIT, see [LICENSE](LICENSE). Bundled Rust game data and trademarks belong to
Facepunch Studios; see [NOTICE.md](NOTICE.md).

Unofficial project, not affiliated with Facepunch Studios.
