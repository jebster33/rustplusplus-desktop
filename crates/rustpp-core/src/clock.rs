//! Wall-clock helpers. Logic that depends on time takes `now` as a
//! parameter so tests can drive it deterministically.

use std::time::{SystemTime, UNIX_EPOCH};

/// Milliseconds since the Unix epoch.
pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// Seconds since the Unix epoch.
pub fn now_secs() -> i64 {
    now_ms() / 1000
}

/// `2h 5m` / `42m` style duration for notification text.
pub fn format_duration(ms: i64) -> String {
    let total = (ms / 1000).max(0);
    let h = total / 3600;
    let m = (total % 3600) / 60;
    if h > 0 {
        format!("{h}h {m}m")
    } else {
        format!("{m}m")
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn durations() {
        assert_eq!(super::format_duration(0), "0m");
        assert_eq!(super::format_duration(-5), "0m");
        assert_eq!(super::format_duration(3_725_000), "1h 2m");
        assert_eq!(super::format_duration(59 * 60_000), "59m");
    }
}
