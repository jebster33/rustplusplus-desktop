//! Push notifications from the Rust+ backend over Google's FCM.
//!
//! Rust+ notifies the companion app through FCM's Android channel. We
//! register as that app (as every Rust+ desktop tool does) and keep a
//! long-lived MCS socket open to `mtalk.google.com`.

pub mod listener;
pub mod register;

pub use listener::{spawn_listener, FcmEvent, ListenerHandle};
pub use register::register;

/// Facepunch's public Firebase configuration for the Rust+ app.
/// See NOTICE.md: these identify the app, they are not user secrets.
pub mod consts {
    pub const API_KEY: &str = "AIzaSyB5y2y-Tzqb4-I4Qnlsh_9naYv_TD8pCvY";
    pub const PROJECT_ID: &str = "rust-companion-app";
    pub const SENDER_ID: &str = "976529667804";
    pub const GMS_APP_ID: &str = "1:976529667804:android:d6f1ddeb4403b338fea619";
    pub const PACKAGE: &str = "com.facepunch.rust.companion";
    pub const PACKAGE_CERT: &str = "E28D05345FB78A7A1A63D70F4A302DBF426CA5AD";
    pub const EXPO_PROJECT_ID: &str = "49451aca-a822-41e6-ad59-955718d0ff9c";
}
