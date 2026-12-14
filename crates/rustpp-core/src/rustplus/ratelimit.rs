//! Client-side token bucket mirroring Facepunch's per-player limit.
//!
//! Facepunch allows 25 request tokens per player, refilling at 3 per second,
//! and answers `rate_limit` errors once the bucket is empty. Waiting locally
//! before sending means the app never trips that limit, however the poll
//! intervals are configured or how fast the user clicks.

use std::time::Duration;

use tokio::sync::Mutex;
use tokio::time::Instant;

pub struct TokenBucket {
    capacity: f64,
    refill_per_sec: f64,
    state: Mutex<(f64, Instant)>,
}

impl TokenBucket {
    pub fn new(capacity: f64, refill_per_sec: f64) -> Self {
        TokenBucket { capacity, refill_per_sec, state: Mutex::new((capacity, Instant::now())) }
    }

    /// Facepunch's player bucket, with a little headroom so requests from
    /// another companion app on the same account still fit.
    pub fn facepunch_player() -> Self {
        Self::new(22.0, 2.7)
    }

    /// Waits until `cost` tokens are available, then takes them.
    pub async fn acquire(&self, cost: f64) {
        let cost = cost.min(self.capacity);
        loop {
            let wait = {
                let mut s = self.state.lock().await;
                let now = Instant::now();
                let elapsed = now.duration_since(s.1).as_secs_f64();
                s.0 = (s.0 + elapsed * self.refill_per_sec).min(self.capacity);
                s.1 = now;
                if s.0 >= cost {
                    s.0 -= cost;
                    return;
                }
                (cost - s.0) / self.refill_per_sec
            };
            tokio::time::sleep(Duration::from_secs_f64(wait)).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(start_paused = true)]
    async fn waits_for_refill() {
        let b = TokenBucket::new(5.0, 1.0);
        let start = Instant::now();
        b.acquire(5.0).await;
        assert!(start.elapsed() < Duration::from_millis(10));
        b.acquire(2.0).await;
        let waited = start.elapsed();
        assert!(waited >= Duration::from_millis(1990) && waited < Duration::from_millis(2100), "{waited:?}");
    }
}
