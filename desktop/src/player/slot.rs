//! A real layer: libmpv for videos and streams, a decoded picture for images, and the GPU objects both are drawn from.
//! [`SharedSlot`] is what the loop controller drives; the same object is used by the drawing code (behind one lock), which
//! uploads pictures, asks libmpv for its frames and then draws them.
use super::gl::{self, Target};
use super::looper::{Slot, Source};
use super::mpv::{Api, FileEvent, Mpv, ProcAddress, RenderContext};
use super::transition::Xform;
use crate::core::model::PlayItem;
use crate::settings::Settings;
use eframe::glow::{self, HasContext};
use std::sync::{Arc, Mutex};

/// Pictures larger than this are scaled down when decoded (a GPU texture cannot be arbitrarily large, nobody sees more than a 4K screen shows,
/// and every layer keeps its picture in memory: 3840x2160 is about 33 MB, 8000x6000 would be 190 MB).
const MAX_SIDE: u32 = 3840;

struct Decoded {
    width: u32,
    height: u32,
    rgba: Vec<u8>,
}

type DecodeJob = Arc<Mutex<Option<Result<Decoded, String>>>>;

/// libmpv with its render context: one per layer, made once at start-up (the GL context is current then).
/// Field order matters: the render context must be freed BEFORE the player is destroyed (fields drop in this order).
struct Video {
    render: RenderContext,
    mpv: Mpv,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    None,
    Image,
    File,
    Stream,
}

pub struct Layer {
    video: Option<Video>,
    /// Why video cannot be played at all (libmpv missing), shown instead of a silent black screen.
    video_problem: Option<String>,
    kind: Kind,
    item: Option<PlayItem>,
    /// What libmpv reports as its `path` once the file is the one we asked for (a stale value from the previous file is ignored).
    expected_path: String,
    ready: bool,
    failed: bool,
    error: Option<String>,
    ended: bool,
    buffering_since: u64,
    /// When (ms) the layer first had a picture to show; 0 = not yet (a live stream warms up from here).
    first_frame_at: u64,
    playing: bool,
    sound: bool,
    rendered: bool,
    job: Option<DecodeJob>,
    decoded: Option<Decoded>,
    texture: Option<glow::Texture>,
    picture: (u32, u32),
    target: Option<Target>,
    garbage: Vec<glow::Texture>,
    clock: Box<dyn Fn() -> u64 + Send>,
}

impl Layer {
    /// Needs the GL context current. `api`: libmpv (None when it is not installed: images still work).
    pub fn new(api: Option<Arc<Api>>, lookup: ProcAddress, settings: &Settings, clock: impl Fn() -> u64 + Send + 'static) -> Self {
        let (video, video_problem) = match api {
            None => (None, Some("libmpv is not installed".to_string())),
            Some(api) => match Mpv::new(api, &settings.hwdec).and_then(|mpv| RenderContext::new(&mpv, lookup).map(|render| Video { render, mpv })) {
                Ok(v) => (Some(v), None),
                Err(e) => (None, Some(e)),
            },
        };
        Layer {
            video,
            video_problem,
            kind: Kind::None,
            item: None,
            expected_path: String::new(),
            ready: false,
            failed: false,
            error: None,
            ended: false,
            buffering_since: 0,
            first_frame_at: 0,
            playing: false,
            sound: false,
            rendered: false,
            job: None,
            decoded: None,
            texture: None,
            picture: (0, 0),
            target: None,
            garbage: Vec::new(),
            clock: Box::new(clock),
        }
    }

    /// Releases everything with the GL context still current (libmpv needs it to free its render context; doing this after the
    /// window is gone aborts the process).
    pub fn shutdown(&mut self, gl: &glow::Context) {
        self.clear();
        unsafe {
            for t in self.garbage.drain(..) {
                gl.delete_texture(t);
            }
        }
        if let Some(t) = self.target.take() {
            t.delete(gl);
        }
        self.video = None;
    }

    /// One line for the debug log: what the layer holds and how far it got.
    pub fn status_line(&self) -> String {
        format!("{} item={:?} ready={} failed={} err={:?} rendered={} tex={} target={}", self.status(), self.item.as_ref().map(|i| i.item.id().to_string()), self.ready, self.failed, self.error, self.rendered, self.texture.is_some(), self.target.is_some())
    }

    pub fn video_problem(&self) -> Option<&str> {
        self.video_problem.as_deref()
    }

    fn fail(&mut self, why: String) {
        self.failed = true;
        self.error = Some(why);
    }

    fn forget_picture(&mut self) {
        self.job = None;
        self.decoded = None;
        if let Some(t) = self.texture.take() {
            self.garbage.push(t);
        }
        self.picture = (0, 0);
    }

    /// Reads libmpv's state: end of file, errors, whether the picture size is known, buffering. Call it every frame.
    pub fn poll(&mut self) {
        let now = (self.clock)();
        if let Some(job) = &self.job {
            let done = job.lock().unwrap().take();
            match done {
                Some(Ok(d)) => {
                    self.decoded = Some(d);
                    self.ready = true;
                    self.job = None;
                }
                Some(Err(e)) => {
                    self.fail(e);
                    self.job = None;
                }
                None => {}
            }
        }
        if !matches!(self.kind, Kind::File | Kind::Stream) {
            return;
        }
        let Some(video) = &self.video else { return };
        for event in video.mpv.poll() {
            match event {
                FileEvent::Failed(why) => {
                    self.failed = true;
                    self.error = Some(why);
                }
                FileEvent::Ended => self.ended = true,
            }
        }
        if self.failed {
            return;
        }
        // Trust the properties only once libmpv is on the file we asked for.
        if video.mpv.get("path").as_deref() != Some(self.expected_path.as_str()) {
            return;
        }
        let has_size = video.mpv.get("video-params/w").and_then(|w| w.parse::<u32>().ok()).is_some_and(|w| w > 0);
        if has_size && self.rendered && self.first_frame_at == 0 {
            self.first_frame_at = now;
        }
        // A live stream counts as ready once it has actually played a moment (a buffer behind it), not at its first frame: showing it
        // earlier froze the picture while it buffered. If it never warms up it is accepted after a few seconds anyway.
        let warm = self.kind != Kind::Stream
            || video.mpv.get("time-pos").and_then(|t| t.parse::<f64>().ok()).is_some_and(|t| t >= 1.5)
            || (self.first_frame_at > 0 && now.saturating_sub(self.first_frame_at) >= 3000);
        self.ready = has_size && self.rendered && warm;
        if self.kind == Kind::File && video.mpv.get("eof-reached").as_deref() == Some("yes") {
            self.ended = true;
        }
        let stalled = self.playing && video.mpv.get("paused-for-cache").as_deref() == Some("yes");
        self.buffering_since = match (stalled, self.buffering_since) {
            (true, 0) => now,
            (true, since) => since,
            (false, _) => 0,
        };
    }

    /// With the GL context current: free what was dropped, upload a decoded picture, ask libmpv for its new frame.
    pub fn gpu_sync(&mut self, gl: &glow::Context, width: i32, height: i32) {
        unsafe {
            for t in self.garbage.drain(..) {
                gl.delete_texture(t);
            }
        }
        if let Some(d) = self.decoded.take() {
            match gl::upload_rgba(gl, d.width, d.height, &d.rgba) {
                Ok(t) => {
                    self.texture = Some(t);
                    self.picture = (d.width, d.height);
                }
                Err(e) => self.fail(e),
            }
        }
        let wants_frames = matches!(self.kind, Kind::File | Kind::Stream);
        let Some(video) = &self.video else { return };
        let fresh = video.render.has_new_frame(); // must be asked every frame, hidden or not, for libmpv to keep going
        if !wants_frames || width <= 0 || height <= 0 {
            return;
        }
        let mut resized = false;
        if self.target.as_ref().is_none_or(|t| t.width != width || t.height != height) {
            if let Some(old) = self.target.take() {
                old.delete(gl);
            }
            match Target::new(gl, width, height) {
                Ok(t) => {
                    self.target = Some(t);
                    resized = true;
                }
                Err(e) => {
                    self.failed = true;
                    self.error = Some(e);
                    return;
                }
            }
        }
        if fresh || resized || !self.rendered {
            if let (Some(target), Some(video)) = (&self.target, &self.video) {
                // libmpv expects a clean state: with blending on, its picture (written with alpha 0) would never show.
                unsafe {
                    gl.disable(glow::BLEND);
                    gl.disable(glow::SCISSOR_TEST);
                    gl.disable(glow::DEPTH_TEST);
                    gl.disable(glow::STENCIL_TEST);
                    gl.disable(glow::CULL_FACE);
                    gl.color_mask(true, true, true, true);
                }
                let fbo = target.fbo.0.get();
                if let Err(e) = video.render.render(fbo, width, height) {
                    self.failed = true;
                    self.error = Some(e);
                } else if fresh || resized {
                    self.rendered = true;
                    // Wait for libmpv's drawing to be done before the frame is sampled: on software OpenGL (and possibly some drivers)
                    // the picture is otherwise read half-drawn, which showed as black video for several seconds. Only once per new
                    // video frame (25-30 times a second), never for pictures.
                    unsafe { gl.finish() };
                }
            }
        }
    }

    /// The texture to draw, the part of the viewport it covers and whether it is upside down; None when there is nothing to show yet.
    pub fn picture(&self, vw: f32, vh: f32) -> Option<(glow::Texture, (f32, f32), bool)> {
        match self.kind {
            Kind::Image => self.texture.map(|t| (t, gl::contain(self.picture.0 as f32, self.picture.1 as f32, vw, vh), false)),
            Kind::File | Kind::Stream if self.rendered => self.target.as_ref().map(|t| (t.texture, (1.0, 1.0), true)),
            _ => None,
        }
    }

    fn load_video(&mut self, source: &Source, stream: bool, sound: bool) {
        let Some(video) = &self.video else {
            self.fail(self.video_problem.clone().unwrap_or_else(|| "libmpv is not available".into()));
            return;
        };
        let target = match source {
            Source::File(p) => p.to_string_lossy().to_string(),
            Source::Url(u) => u.clone(),
        };
        // A video waits paused on its first frame; a live stream plays muted underneath, so it is at the live edge when it shows.
        let result = video
            .mpv
            .set("pause", if stream { "no" } else { "yes" })
            .and_then(|_| video.mpv.set("mute", if stream || !sound { "yes" } else { "no" }))
            .and_then(|_| video.mpv.command(&["loadfile", &target, "replace"]));
        match result {
            Ok(()) => self.expected_path = target,
            Err(e) => self.fail(e),
        }
    }
}

impl Slot for Layer {
    fn prepare(&mut self, item: &PlayItem, source: Source, sound: bool) {
        self.clear();
        self.item = Some(item.clone());
        self.sound = sound;
        if item.is_image() {
            self.kind = Kind::Image;
            let Source::File(path) = source else {
                self.fail("an image needs a stored file".into());
                return;
            };
            let job: DecodeJob = Arc::new(Mutex::new(None));
            let slot = job.clone();
            std::thread::Builder::new()
                .name("decode".into())
                .spawn(move || {
                    let result = (|| {
                        let img = image::ImageReader::open(&path).map_err(|e| e.to_string())?.with_guessed_format().map_err(|e| e.to_string())?.decode().map_err(|e| e.to_string())?;
                        let img = if img.width().max(img.height()) > MAX_SIDE { img.resize(MAX_SIDE, MAX_SIDE, image::imageops::FilterType::Triangle) } else { img };
                        let rgba = img.to_rgba8();
                        Ok(Decoded { width: rgba.width(), height: rgba.height(), rgba: rgba.into_raw() })
                    })();
                    *slot.lock().unwrap() = Some(result);
                })
                .ok();
            self.job = Some(job);
        } else {
            self.kind = if item.is_stream() { Kind::Stream } else { Kind::File };
            self.load_video(&source, item.is_stream(), sound);
        }
    }

    fn start(&mut self) {
        self.ended = false;
        self.playing = true;
        if let (Some(video), true) = (&self.video, matches!(self.kind, Kind::File | Kind::Stream)) {
            let _ = video.mpv.set("mute", if self.sound { "no" } else { "yes" });
            let _ = video.mpv.set("pause", "no");
        }
    }

    fn remaining_ms(&self) -> Option<u64> {
        let video = self.video.as_ref()?;
        if self.kind != Kind::File {
            return None;
        }
        let secs = video.mpv.get("time-remaining")?.parse::<f64>().ok()?;
        Some((secs.max(0.0) * 1000.0) as u64)
    }

    fn restart(&mut self) {
        self.ended = false;
        if let (Some(video), true) = (&self.video, matches!(self.kind, Kind::File | Kind::Stream)) {
            let _ = video.mpv.command(&["seek", "0", "absolute", "exact"]);
            let _ = video.mpv.set("pause", "no");
        }
    }

    fn clear(&mut self) {
        if let (Some(video), true) = (&self.video, matches!(self.kind, Kind::File | Kind::Stream)) {
            let _ = video.mpv.command(&["stop"]);
        }
        self.forget_picture();
        self.kind = Kind::None;
        self.item = None;
        self.expected_path.clear();
        self.ready = false;
        self.failed = false;
        self.error = None;
        self.ended = false;
        self.buffering_since = 0;
        self.first_frame_at = 0;
        self.playing = false;
        self.rendered = false;
    }

    fn set_playing(&mut self, playing: bool) {
        self.playing = playing;
        if let (Some(video), true) = (&self.video, matches!(self.kind, Kind::File | Kind::Stream)) {
            let _ = video.mpv.set("pause", if playing { "no" } else { "yes" });
        }
    }

    fn set_sound(&mut self, sound: bool) {
        self.sound = sound;
        if let (Some(video), true) = (&self.video, self.playing && matches!(self.kind, Kind::File | Kind::Stream)) {
            let _ = video.mpv.set("mute", if sound { "no" } else { "yes" });
        }
    }

    fn item(&self) -> Option<PlayItem> {
        self.item.clone()
    }

    fn is_ready(&self) -> bool {
        self.ready && !self.failed
    }

    fn failed(&self) -> bool {
        self.failed
    }

    fn error(&self) -> Option<String> {
        self.error.clone()
    }

    fn ended(&self) -> bool {
        self.ended
    }

    fn buffering_since(&self) -> u64 {
        self.buffering_since
    }

    fn status(&self) -> String {
        match self.kind {
            Kind::None => "empty".into(),
            Kind::Image => format!("image {}", if self.ready { "decoded" } else { "decoding" }),
            Kind::File | Kind::Stream => {
                let w = self.video.as_ref().and_then(|v| v.mpv.get("video-params/w")).unwrap_or_else(|| "?".into());
                format!("video width={w} rendered={} ready={}", self.rendered, self.ready)
            }
        }
    }
}

/// What the controller and the drawing code share.
#[derive(Clone)]
pub struct SharedSlot(pub Arc<Mutex<Layer>>);

impl SharedSlot {
    pub fn new(layer: Layer) -> Self {
        Self(Arc::new(Mutex::new(layer)))
    }
}

macro_rules! locked {
    ($self:ident) => {
        $self.0.lock().unwrap()
    };
}

impl Slot for SharedSlot {
    fn prepare(&mut self, item: &PlayItem, source: Source, sound: bool) {
        locked!(self).prepare(item, source, sound)
    }
    fn start(&mut self) {
        locked!(self).start()
    }
    fn restart(&mut self) {
        locked!(self).restart()
    }
    fn clear(&mut self) {
        locked!(self).clear()
    }
    fn set_playing(&mut self, playing: bool) {
        locked!(self).set_playing(playing)
    }
    fn set_sound(&mut self, sound: bool) {
        locked!(self).set_sound(sound)
    }
    fn item(&self) -> Option<PlayItem> {
        locked!(self).item()
    }
    fn is_ready(&self) -> bool {
        locked!(self).is_ready()
    }
    fn remaining_ms(&self) -> Option<u64> {
        locked!(self).remaining_ms()
    }
    fn failed(&self) -> bool {
        locked!(self).failed()
    }
    fn error(&self) -> Option<String> {
        locked!(self).error()
    }
    fn ended(&self) -> bool {
        locked!(self).ended()
    }
    fn buffering_since(&self) -> u64 {
        locked!(self).buffering_since()
    }
    fn status(&self) -> String {
        locked!(self).status()
    }
}

/// Draws the layers a frame needs, bottom to top (called from the paint callback with the GL context current).
///
/// `screen` is the framebuffer the window is drawn into (`painter.intermediate_fbo()`): libmpv leaves its own render target
/// bound after drawing a frame, so it must be bound again before anything is drawn to the screen.
pub fn paint(gl: &glow::Context, screen: Option<glow::Framebuffer>, origin: (i32, i32), quad: &gl::Quad, slots: &[SharedSlot; 2], draws: &[(usize, Xform)], width: i32, height: i32) {
    for slot in slots {
        slot.0.lock().unwrap().gpu_sync(gl, width, height);
    }
    unsafe {
        gl.bind_framebuffer(glow::FRAMEBUFFER, screen);
        gl.viewport(origin.0, origin.1, width, height);
        gl.disable(glow::SCISSOR_TEST);
        gl.clear_color(0.0, 0.0, 0.0, 1.0);
        gl.clear(glow::COLOR_BUFFER_BIT);
    }
    for (index, xform) in draws {
        let layer = slots[*index].0.lock().unwrap();
        if let Some((texture, contain, flip)) = layer.picture(width as f32, height as f32) {
            quad.draw(gl, texture, contain, flip, *xform);
        }
    }
}
