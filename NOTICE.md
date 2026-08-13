# Notices

Rust++ is an unofficial, community-built client. It is not affiliated with,
endorsed by, or sponsored by Facepunch Studios.

## Rust game data

`src/shared/items.json` maps Rust item IDs to their in-game display names, and
`src/shared/catalog.ts` maps monument tokens to monument names. These are
factual game data belonging to Facepunch Studios, included so the app can show
readable names for vending machine listings and storage contents instead of raw
numeric IDs. "Rust" and "Rust+" are trademarks of Facepunch Studios.

## Third-party dependencies

Runtime dependencies and their licences are declared in `package.json` and
resolved by npm; see each package for its own licence text. Notably:

- `@liamcottle/rustplus.js` — Rust+ companion API client and protobuf schema
- `@liamcottle/push-receiver` — FCM/GCM push listener
- `electron`, `react`, `axios`, `uuid`

## About the API key in `src/main/pairing.ts`

Secret scanners flag `FCM_API_KEY` because it matches Google's API key format.
It is not a leaked credential:

- It belongs to Facepunch, not to this project, and is embedded in the public
  Rust+ Android APK like every Android app's Firebase key.
- Android Firebase keys are restricted by package name and signing-certificate
  fingerprint (both also in that file, both also public), which is what makes
  them safe to distribute in a client.
- It grants no access to any account. It only allows registering a device for
  push delivery — which is the whole point of the pairing flow.

**No user credentials are stored in this repository.** Your Rust+ auth token,
push token and server player tokens are obtained at runtime and written only to
the app's local data directory (`%APPDATA%/Rust++/rustpp.json`), which is
git-ignored.
