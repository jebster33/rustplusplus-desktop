# Notices

Rust++ is an unofficial, community-built client. It is not affiliated with,
endorsed by, or sponsored by Facepunch Studios.

## Rust game data

`src/shared/items.json` maps Rust item IDs to their in-game display names, and
`src/shared/monuments.json` maps monument tokens to monument names. These are
factual game data belonging to Facepunch Studios, included so the app can show
readable names instead of raw IDs. "Rust" and "Rust+" are trademarks of
Facepunch Studios.

## Code and schemas from other projects

- `crates/rustpp-core/proto/rustplus.proto` is the Rust+ companion protocol
  schema as published in
  [rustplus.js](https://github.com/liamcottle/rustplus.js) (MIT).
- The camera frame decoder in `crates/rustpp-core/src/rustplus/camera.rs` is a
  Rust port of the ray decoding in rustplus.js `camera.js` (MIT,
  Copyright (c) Liam Cottle).
- `crates/rustpp-core/proto/android_checkin.proto`, `checkin.proto` and
  `mcs.proto` come from the Chromium project (BSD-style licence, header kept in
  each file).

Rust crate and npm package licences are declared in `Cargo.lock` and
`package-lock.json`; see each package for its own licence text.

## About the API key in `crates/rustpp-core/src/fcm/mod.rs`

Secret scanners flag the FCM API key because it matches Google's API key
format. It is not a leaked credential:

- It belongs to Facepunch, not to this project, and is embedded in the public
  Rust+ Android APK like every Android app's Firebase key.
- Android Firebase keys are restricted by package name and signing-certificate
  fingerprint (both also in that file, both also public).
- It grants no access to any account. It only allows registering a device for
  push delivery, which is the whole point of the pairing flow.

**No user credentials are stored in this repository.** Your Rust+ auth token,
push token and server player tokens are obtained at runtime and written only to
the app's local data directory (`%APPDATA%\com.rustpp.desktop\rustpp.json` on
Windows).
