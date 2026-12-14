//! Rust++ core.
//!
//! Everything that is not window management lives here: the Rust+ websocket
//! protocol, the FCM push listener, pairing, the event engine, alert rules and
//! persistence. It has no GUI dependencies, so all of it is unit tested on any
//! platform and the desktop shell in `src-tauri` stays thin.

pub mod catalog;
pub mod clock;
pub mod controller;
pub mod engine;
pub mod fcm;
pub mod http;
pub mod notify;
pub mod pairing;
pub mod proto;
pub mod push;
pub mod rustplus;
pub mod store;
pub mod types;

/// Installs the process-wide TLS crypto provider. Call once at startup,
/// before any network activity. Safe to call more than once.
pub fn init() {
    #[allow(deprecated)] // ring has no post-quantum key exchange; fine for this traffic
    let _ = rustls::crypto::ring::default_provider().install_default();
}
