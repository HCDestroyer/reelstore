//! All network access of the player goes through here (and `sync` for the WebSocket), so a transport can be swapped without
//! touching the rest. Blocking calls: they run on the sync threads, never on the thread that draws.
use std::fmt;
use std::fs::File;
use std::io::{self, Read, Write};
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

#[derive(Debug)]
pub enum HttpError {
    /// The server answered, but not with success.
    Status(u16),
    /// No answer: DNS, refused, timeout, TLS...
    Transport(String),
    Io(io::Error),
    /// The caller asked to stop (the connection settings changed).
    Cancelled,
}

impl fmt::Display for HttpError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            HttpError::Status(code) => write!(f, "HTTP {code}"),
            HttpError::Transport(m) => f.write_str(m),
            HttpError::Io(e) => write!(f, "{e}"),
            HttpError::Cancelled => f.write_str("cancelled"),
        }
    }
}

impl std::error::Error for HttpError {}

impl From<io::Error> for HttpError {
    fn from(e: io::Error) -> Self {
        HttpError::Io(e)
    }
}

fn map(e: ureq::Error) -> HttpError {
    match e {
        ureq::Error::Status(code, _) => HttpError::Status(code),
        ureq::Error::Transport(t) => HttpError::Transport(t.to_string()),
    }
}

pub type TokenFn = Arc<dyn Fn() -> String + Send + Sync>;

#[derive(Clone)]
pub struct Http {
    agent: ureq::Agent,
    token: TokenFn,
}

impl Http {
    pub fn new(token: TokenFn) -> Self {
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(10))
            .timeout_read(Duration::from_secs(30))
            .user_agent("ReelStore-Desktop")
            .build();
        Self { agent, token }
    }

    fn get(&self, url: &str) -> ureq::Request {
        let request = self.agent.get(url);
        let token = (self.token)();
        if token.is_empty() {
            request
        } else {
            request.set("Authorization", &format!("Bearer {token}"))
        }
    }

    pub fn get_text(&self, url: &str) -> Result<String, HttpError> {
        self.get(url).call().map_err(map)?.into_string().map_err(HttpError::from)
    }

    /// `POST` with a JSON body and no credentials (linking a screen has none yet).
    pub fn post_json(&self, url: &str, body: &str) -> Result<String, HttpError> {
        self.agent.post(url).set("Content-Type", "application/json").send_string(body).map_err(map)?.into_string().map_err(HttpError::from)
    }

    /// `GET` with an explicit bearer (the linking secret), ignoring the player token.
    pub fn get_text_with(&self, url: &str, bearer: &str) -> Result<String, HttpError> {
        self.agent.get(url).set("Authorization", &format!("Bearer {bearer}")).call().map_err(map)?.into_string().map_err(HttpError::from)
    }

    /// Streams `url` into `target`; checks `cancel` between chunks so a restart does not wait for a big file.
    pub fn download(&self, url: &str, target: &Path, cancel: &dyn Fn() -> bool) -> Result<(), HttpError> {
        let response = self.get(url).call().map_err(map)?;
        let mut reader = response.into_reader();
        let mut file = File::create(target)?;
        let mut buffer = vec![0u8; 128 * 1024];
        loop {
            if cancel() {
                return Err(HttpError::Cancelled);
            }
            let n = reader.read(&mut buffer)?;
            if n == 0 {
                break;
            }
            file.write_all(&buffer[..n])?;
        }
        file.flush()?;
        Ok(())
    }
}
