//! Mirrors `server/src/model.js`, `app/src/core/types.ts` and `native/.../core/Model.kt`.

pub const TRANSITION_TYPES: [&str; 5] = ["none", "fade", "slide-left", "slide-up", "zoom"];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Transition {
    /// `none`, `fade`, `slide-left`, `slide-up` or `zoom`.
    pub kind: String,
    pub duration_ms: u64,
}

impl Transition {
    pub fn new(kind: &str, duration_ms: u64) -> Self {
        Self { kind: kind.to_string(), duration_ms }
    }
}

/// A file the screen downloads and keeps.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FileItem {
    pub id: String,
    /// `video` or `image`.
    pub kind: String,
    /// Path relative to the server address, e.g. `/media/ab12.mp4`.
    pub url: String,
    pub sha256: String,
    pub size: u64,
    pub duration_ms: Option<u64>,
    pub transition: Option<Transition>,
}

impl FileItem {
    pub fn is_video(&self) -> bool {
        self.kind == "video"
    }
    pub fn is_image(&self) -> bool {
        self.kind == "image"
    }
}

/// A live stream: nothing is downloaded; `via == "server"` ones are converted to HLS by the server (`url` is then a path).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StreamItem {
    pub id: String,
    pub name: String,
    pub protocol: String,
    /// `direct` or `server`.
    pub via: String,
    pub url: String,
    pub duration_ms: Option<u64>,
    pub transition: Option<Transition>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Item {
    File(FileItem),
    Stream(StreamItem),
}

impl Item {
    pub fn id(&self) -> &str {
        match self {
            Item::File(f) => &f.id,
            Item::Stream(s) => &s.id,
        }
    }
    pub fn duration_ms(&self) -> Option<u64> {
        match self {
            Item::File(f) => f.duration_ms,
            Item::Stream(s) => s.duration_ms,
        }
    }
    pub fn transition(&self) -> Option<&Transition> {
        match self {
            Item::File(f) => f.transition.as_ref(),
            Item::Stream(s) => s.transition.as_ref(),
        }
    }
    /// What identifies the content across updates: the file's hash, or the stream's id.
    pub fn content_key(&self) -> String {
        match self {
            Item::File(f) => f.sha256.clone(),
            Item::Stream(s) => format!("stream:{}", s.id),
        }
    }
}

/// A stream the server designates to take over the screen; it is not part of any carousel.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PriorityStream {
    pub stream: StreamItem,
    /// `now` or `after-item`.
    pub interrupt: String,
    pub rank: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Carousel {
    pub id: String,
    pub name: String,
    pub transition: Transition,
    pub items: Vec<Item>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Manifest {
    pub version: String,
    pub orientation: String,
    pub carousels: Vec<Carousel>,
    /// The stream taking over this screen right now; `None` = none.
    pub priority: Option<PriorityStream>,
}

/// One slot of the flattened playlist, with every default already applied.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlayItem {
    pub item: Item,
    /// Unique within the playlist (the same media can appear twice).
    pub key: String,
    pub carousel_id: String,
    pub transition: Transition,
    /// How long an image or stream stays; always set so the player does not need to know the default.
    pub duration_ms: u64,
}

impl PlayItem {
    pub fn is_stream(&self) -> bool {
        matches!(self.item, Item::Stream(_))
    }
    pub fn is_image(&self) -> bool {
        matches!(&self.item, Item::File(f) if f.is_image())
    }
    pub fn is_video(&self) -> bool {
        matches!(&self.item, Item::File(f) if f.is_video())
    }
    pub fn content_key(&self) -> String {
        self.item.content_key()
    }
}
