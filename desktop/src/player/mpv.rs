//! A minimal binding to libmpv (client API + the OpenGL render API), loaded at run time: the app starts and says what is
//! missing when libmpv is not installed, and building for Windows needs no import library.
//!
//! Only what the player uses: create/initialize, options and properties as strings, `loadfile`, polling events, and rendering a
//! frame into an OpenGL framebuffer. Every call is checked; an error is returned as text, never a panic.
#![allow(non_camel_case_types)]
use libloading::Library;
use std::ffi::{c_char, c_double, c_int, c_ulonglong, c_void, CStr, CString};
use std::ptr;
use std::sync::Arc;

#[repr(C)]
struct mpv_handle {
    _private: [u8; 0],
}
#[repr(C)]
struct mpv_render_context {
    _private: [u8; 0],
}

#[repr(C)]
struct mpv_event {
    event_id: c_int,
    error: c_int,
    reply_userdata: c_ulonglong,
    data: *mut c_void,
}

#[repr(C)]
struct mpv_event_end_file {
    reason: c_int,
    error: c_int,
}

#[repr(C)]
struct mpv_render_param {
    kind: c_int,
    data: *mut c_void,
}

#[repr(C)]
struct mpv_opengl_init_params {
    get_proc_address: Option<unsafe extern "C" fn(*mut c_void, *const c_char) -> *mut c_void>,
    get_proc_address_ctx: *mut c_void,
}

#[repr(C)]
struct mpv_opengl_fbo {
    fbo: c_int,
    w: c_int,
    h: c_int,
    internal_format: c_int,
}

const RENDER_PARAM_API_TYPE: c_int = 1;
const RENDER_PARAM_OPENGL_INIT_PARAMS: c_int = 2;
const RENDER_PARAM_OPENGL_FBO: c_int = 3;
const RENDER_PARAM_FLIP_Y: c_int = 4;
const RENDER_PARAM_BLOCK_FOR_TARGET_TIME: c_int = 12;
const RENDER_UPDATE_FRAME: u64 = 1;
const EVENT_NONE: c_int = 0;
const EVENT_END_FILE: c_int = 7;
const END_FILE_REASON_EOF: c_int = 0;
const END_FILE_REASON_ERROR: c_int = 4;

type FnCreate = unsafe extern "C" fn() -> *mut mpv_handle;
type FnInitialize = unsafe extern "C" fn(*mut mpv_handle) -> c_int;
type FnDestroy = unsafe extern "C" fn(*mut mpv_handle);
type FnSetStr = unsafe extern "C" fn(*mut mpv_handle, *const c_char, *const c_char) -> c_int;
type FnGetStr = unsafe extern "C" fn(*mut mpv_handle, *const c_char) -> *mut c_char;
type FnFree = unsafe extern "C" fn(*mut c_void);
type FnCommand = unsafe extern "C" fn(*mut mpv_handle, *mut *const c_char) -> c_int;
type FnWaitEvent = unsafe extern "C" fn(*mut mpv_handle, c_double) -> *mut mpv_event;
type FnErrorString = unsafe extern "C" fn(c_int) -> *const c_char;
type FnRenderCreate = unsafe extern "C" fn(*mut *mut mpv_render_context, *mut mpv_handle, *mut mpv_render_param) -> c_int;
type FnRender = unsafe extern "C" fn(*mut mpv_render_context, *mut mpv_render_param) -> c_int;
type FnRenderFree = unsafe extern "C" fn(*mut mpv_render_context);
type FnRenderUpdate = unsafe extern "C" fn(*mut mpv_render_context) -> c_ulonglong;
type FnClientApiVersion = unsafe extern "C" fn() -> std::ffi::c_ulong;

/// The loaded library with the functions the player needs.
pub struct Api {
    _lib: Library,
    create: FnCreate,
    initialize: FnInitialize,
    destroy: FnDestroy,
    set_option_string: FnSetStr,
    set_property_string: FnSetStr,
    get_property_string: FnGetStr,
    free: FnFree,
    command: FnCommand,
    wait_event: FnWaitEvent,
    error_string: FnErrorString,
    render_create: FnRenderCreate,
    render: FnRender,
    render_free: FnRenderFree,
    render_update: FnRenderUpdate,
    pub version: (u32, u32),
}

/// File names libmpv has on each system, tried in order.
const LIBRARY_NAMES: &[&str] = &["libmpv.so.2", "libmpv.so.1", "libmpv.so", "mpv-2.dll", "libmpv-2.dll", "mpv-1.dll", "libmpv.2.dylib", "libmpv.dylib"];

impl Api {
    /// `extra` is tried first (a folder next to the program holding libmpv, as the Windows package ships it).
    pub fn load(extra: Option<&std::path::Path>) -> Result<Arc<Api>, String> {
        let mut tried = Vec::new();
        let mut candidates: Vec<std::path::PathBuf> = Vec::new();
        if let Some(dir) = extra {
            candidates.extend(LIBRARY_NAMES.iter().map(|n| dir.join(n)));
        }
        candidates.extend(LIBRARY_NAMES.iter().map(std::path::PathBuf::from));
        for path in candidates {
            match unsafe { Library::new(path.to_string_lossy().as_ref()) } {
                Ok(lib) => return unsafe { Self::bind(lib) },
                Err(e) => tried.push(format!("{}: {e}", path.display())),
            }
        }
        Err(format!("libmpv was not found ({})", tried.last().cloned().unwrap_or_default()))
    }

    unsafe fn bind(lib: Library) -> Result<Arc<Api>, String> {
        macro_rules! sym {
            ($name:literal) => {
                *lib.get(concat!($name, "\0").as_bytes()).map_err(|e| format!("libmpv lacks {}: {e}", $name))?
            };
        }
        let version: FnClientApiVersion = sym!("mpv_client_api_version");
        let v = version();
        let api = Api {
            create: sym!("mpv_create"),
            initialize: sym!("mpv_initialize"),
            destroy: sym!("mpv_terminate_destroy"),
            set_option_string: sym!("mpv_set_option_string"),
            set_property_string: sym!("mpv_set_property_string"),
            get_property_string: sym!("mpv_get_property_string"),
            free: sym!("mpv_free"),
            command: sym!("mpv_command"),
            wait_event: sym!("mpv_wait_event"),
            error_string: sym!("mpv_error_string"),
            render_create: sym!("mpv_render_context_create"),
            render: sym!("mpv_render_context_render"),
            render_free: sym!("mpv_render_context_free"),
            render_update: sym!("mpv_render_context_update"),
            version: ((v >> 16) as u32, (v & 0xffff) as u32),
            _lib: lib,
        };
        if api.version.0 != 2 {
            return Err(format!("libmpv client API {}.{} is not supported (need 2.x)", api.version.0, api.version.1));
        }
        Ok(Arc::new(api))
    }

    fn describe(&self, code: c_int) -> String {
        let text = unsafe { CStr::from_ptr((self.error_string)(code)) };
        format!("{} ({code})", text.to_string_lossy())
    }

    fn check(&self, code: c_int) -> Result<(), String> {
        if code < 0 {
            Err(self.describe(code))
        } else {
            Ok(())
        }
    }
}

/// What happened to the file, read from libmpv's events.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FileEvent {
    /// Finished playing (end of file).
    Ended,
    /// Could not be played; the reason in libmpv's words.
    Failed(String),
}

pub struct Mpv {
    api: Arc<Api>,
    handle: *mut mpv_handle,
}

// The handle is only used from one thread at a time (behind the slot's mutex).
unsafe impl Send for Mpv {}

fn c(s: &str) -> Result<CString, String> {
    CString::new(s).map_err(|_| "text with a NUL byte".to_string())
}

impl Mpv {
    /// A player for one layer. `hwdec` is libmpv's value (`auto-safe` lets it use the GPU's decoder when it is safe).
    pub fn new(api: Arc<Api>, hwdec: &str) -> Result<Self, String> {
        Self::with_output(api, hwdec, "libmpv")
    }

    /// `vo` is `libmpv` for the real player (frames go to our render context); `null` is for tests without a screen.
    pub fn with_output(api: Arc<Api>, hwdec: &str, vo: &str) -> Result<Self, String> {
        let handle = unsafe { (api.create)() };
        if handle.is_null() {
            return Err("libmpv could not create a player".into());
        }
        let mpv = Mpv { api, handle };
        // Never run helper programs or read config from the machine: this is a signage player, not a general media player.
        for (k, v) in [
            ("config", "no"),
            // Signage needs smooth playback on modest machines, not the best scaler: libmpv's `fast` profile (bilinear scaling, no
            // dithering). It is also the path that draws correctly on software OpenGL, where the default scalers gave a black picture.
            ("profile", "fast"),
            ("ytdl", "no"),
            ("load-scripts", "no"),
            // `REELSTORE_MPV_LOG=1` prints libmpv's own messages (what it decided, what failed): the first thing to look at when a
            // screen shows black.
            ("terminal", if std::env::var_os("REELSTORE_MPV_LOG").is_some() { "yes" } else { "no" }),
            ("input-default-bindings", "no"),
            ("input-vo-keyboard", "no"),
            ("osc", "no"),
            ("osd-level", "0"),
            ("vo", vo),
            ("ao", if vo == "null" { "null" } else { "" }),
            ("hwdec", hwdec),
            ("keep-open", "yes"),
            ("idle", "yes"),
            ("audio-display", "no"),
            ("network-timeout", "15"),
            // Two layers each keep libmpv's default read-ahead (150 MB forward, 50 MB back): far more than a looping signage screen needs,
            // and it showed as hundreds of MB. A few seconds ahead is enough for files and for live streams.
            ("demuxer-max-bytes", "16MiB"),
            ("demuxer-max-back-bytes", "2MiB"),
            ("demuxer-readahead-secs", "5"),
            ("cache-secs", "5"),
            // The decoder keeps one frame in flight per thread, and "auto" takes a thread per core (more than a screen needs): two is smooth for
            // 1080p and a lot lighter on a many-core machine.
            ("vd-lavc-threads", "2"),
            ("load-unsafe-playlists", "no"),
            ("msg-level", if std::env::var_os("REELSTORE_MPV_LOG").is_some() { "all=v" } else { "all=warn" }),
        ] {
            if !v.is_empty() {
                mpv.option(k, v)?;
            }
        }
        mpv.api.check(unsafe { (mpv.api.initialize)(mpv.handle) })?;
        Ok(mpv)
    }

    pub fn option(&self, name: &str, value: &str) -> Result<(), String> {
        let (n, v) = (c(name)?, c(value)?);
        self.api.check(unsafe { (self.api.set_option_string)(self.handle, n.as_ptr(), v.as_ptr()) })
    }

    pub fn set(&self, name: &str, value: &str) -> Result<(), String> {
        let (n, v) = (c(name)?, c(value)?);
        self.api.check(unsafe { (self.api.set_property_string)(self.handle, n.as_ptr(), v.as_ptr()) })
    }

    pub fn get(&self, name: &str) -> Option<String> {
        let n = c(name).ok()?;
        let raw = unsafe { (self.api.get_property_string)(self.handle, n.as_ptr()) };
        if raw.is_null() {
            return None;
        }
        let text = unsafe { CStr::from_ptr(raw) }.to_string_lossy().to_string();
        unsafe { (self.api.free)(raw as *mut c_void) };
        Some(text)
    }

    pub fn command(&self, args: &[&str]) -> Result<(), String> {
        let owned: Vec<CString> = args.iter().map(|a| c(a)).collect::<Result<_, _>>()?;
        let mut pointers: Vec<*const c_char> = owned.iter().map(|s| s.as_ptr()).collect();
        pointers.push(ptr::null());
        self.api.check(unsafe { (self.api.command)(self.handle, pointers.as_mut_ptr()) })
    }

    /// Drains the pending events and returns what matters to the loop.
    pub fn poll(&self) -> Vec<FileEvent> {
        let mut out = Vec::new();
        loop {
            let event = unsafe { &*(self.api.wait_event)(self.handle, 0.0) };
            if event.event_id == EVENT_NONE {
                break;
            }
            if event.event_id == EVENT_END_FILE && !event.data.is_null() {
                let end = unsafe { &*(event.data as *const mpv_event_end_file) };
                match end.reason {
                    END_FILE_REASON_EOF => out.push(FileEvent::Ended),
                    END_FILE_REASON_ERROR => out.push(FileEvent::Failed(self.api.describe(end.error))),
                    _ => {}
                }
            }
        }
        out
    }
}

impl Drop for Mpv {
    fn drop(&mut self) {
        unsafe { (self.api.destroy)(self.handle) };
    }
}

/// A function that finds an OpenGL function by name: given by the window system (eframe).
pub type ProcAddress = Arc<dyn Fn(&CStr) -> *const c_void + Send + Sync>;

unsafe extern "C" fn proc_address(ctx: *mut c_void, name: *const c_char) -> *mut c_void {
    let lookup = &*(ctx as *const ProcAddress);
    lookup(CStr::from_ptr(name)) as *mut c_void
}

/// Draws libmpv's frames into an OpenGL framebuffer. Create it and use it with the GL context current.
pub struct RenderContext {
    api: Arc<Api>,
    ctx: *mut mpv_render_context,
    /// libmpv keeps the pointer it was given: it lives as long as the context.
    _lookup: Box<ProcAddress>,
}

unsafe impl Send for RenderContext {}

impl RenderContext {
    pub fn new(mpv: &Mpv, lookup: ProcAddress) -> Result<Self, String> {
        let api = mpv.api.clone();
        let lookup = Box::new(lookup);
        let mut init = mpv_opengl_init_params { get_proc_address: Some(proc_address), get_proc_address_ctx: &*lookup as *const ProcAddress as *mut c_void };
        let name = CString::new("opengl").unwrap();
        let mut params = [
            mpv_render_param { kind: RENDER_PARAM_API_TYPE, data: name.as_ptr() as *mut c_void },
            mpv_render_param { kind: RENDER_PARAM_OPENGL_INIT_PARAMS, data: &mut init as *mut _ as *mut c_void },
            mpv_render_param { kind: 0, data: ptr::null_mut() },
        ];
        let mut ctx = ptr::null_mut();
        api.check(unsafe { (api.render_create)(&mut ctx, mpv.handle, params.as_mut_ptr()) })?;
        Ok(Self { api, ctx, _lookup: lookup })
    }

    /// True when libmpv has a new frame to draw.
    pub fn has_new_frame(&self) -> bool {
        unsafe { (self.api.render_update)(self.ctx) & RENDER_UPDATE_FRAME != 0 }
    }

    /// Renders the current frame into `fbo` (width x height). The texture comes out upside down relative to a picture uploaded
    /// top row first: the quad that draws it flips it back (`Quad::draw` with `flip`).
    pub fn render(&self, fbo: u32, width: i32, height: i32) -> Result<(), String> {
        let mut target = mpv_opengl_fbo { fbo: fbo as c_int, w: width, h: height, internal_format: 0 };
        let mut flip: c_int = 1;
        let mut block: c_int = 0; // never sleep waiting for the display: the window paces the frames
        let mut params = [
            mpv_render_param { kind: RENDER_PARAM_OPENGL_FBO, data: &mut target as *mut _ as *mut c_void },
            mpv_render_param { kind: RENDER_PARAM_FLIP_Y, data: &mut flip as *mut _ as *mut c_void },
            mpv_render_param { kind: RENDER_PARAM_BLOCK_FOR_TARGET_TIME, data: &mut block as *mut _ as *mut c_void },
            mpv_render_param { kind: 0, data: ptr::null_mut() },
        ];
        self.api.check(unsafe { (self.api.render)(self.ctx, params.as_mut_ptr()) })
    }
}

impl Drop for RenderContext {
    fn drop(&mut self) {
        unsafe { (self.api.render_free)(self.ctx) };
    }
}
