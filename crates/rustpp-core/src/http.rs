//! Shared HTTP client with timeouts and bounded retries.

use std::time::Duration;

use reqwest::{Client, RequestBuilder, Response, StatusCode};

#[derive(Debug, thiserror::Error)]
pub enum HttpError {
    #[error("network error: {0}")]
    Network(#[from] reqwest::Error),
    #[error("{url} answered HTTP {status}: {body}")]
    Status { url: String, status: StatusCode, body: String },
}

/// Builds the client every outbound HTTP request uses.
pub fn client() -> Client {
    Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(25))
        .user_agent(concat!("RustPlusPlus/", env!("CARGO_PKG_VERSION")))
        .build()
        .unwrap_or_else(|_| Client::new())
}

/// Sends a request, retrying transient failures (network errors, 429 and
/// 5xx) up to `attempts` times with backoff. `make` builds a fresh request
/// for each attempt.
pub async fn send_with_retry<F>(attempts: u32, mut make: F) -> Result<Response, HttpError>
where
    F: FnMut() -> RequestBuilder,
{
    let attempts = attempts.max(1);
    let mut last_err = None;
    for attempt in 0..attempts {
        if attempt > 0 {
            tokio::time::sleep(Duration::from_millis(750 * 2u64.pow(attempt - 1))).await;
        }
        match make().send().await {
            Ok(resp) => {
                let status = resp.status();
                if status.is_success() {
                    return Ok(resp);
                }
                let url = resp.url().to_string();
                let body = resp.text().await.unwrap_or_default();
                let err = HttpError::Status { url, status, body: truncate(&body, 300) };
                if status == StatusCode::TOO_MANY_REQUESTS || status.is_server_error() {
                    last_err = Some(err);
                    continue;
                }
                return Err(err);
            }
            Err(e) => last_err = Some(HttpError::Network(e)),
        }
    }
    Err(last_err.expect("at least one attempt ran"))
}

pub fn truncate(s: &str, max: usize) -> String {
    if s.len() <= max {
        return s.to_string();
    }
    let mut end = max;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…", &s[..end])
}
