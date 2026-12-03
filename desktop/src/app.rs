//! The player window: a full-screen black surface where the loop's layers are drawn with OpenGL, with egui on top for the
//! screensaver, the optional controls and (later) the settings.
use crate::core::urls::{resolve_url, with_token};
use crate::i18n;
use crate::player::director::{Director, SaverMessage};
use crate::player::gl::Quad;
use crate::player::looper::{Controller, Event, Source};
use crate::player::mpv::Api;
use crate::player::slot::{self, Layer, SharedSlot};
use crate::player::transition::Xform;
use crate::settings::Settings;
use crate::sync::{now_ms, SyncEngine};
use eframe::egui::{self, Color32, Pos2, Rect, Vec2};
use eframe::egui_glow;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

#[derive(Default)]
struct Renderer {
    quad: Option<Quad>,
    error: Option<String>,
}

/// Options that are not settings: where things live, and what the test harness asks for.
pub struct Launch {
    pub settings_path: PathBuf,
    pub data_dir: PathBuf,
    /// Overrides from the command line (`--server`, `--token`).
    pub server: Option<String>,
    pub token: Option<String>,
    pub hwdec: Option<String>,
}

pub struct PlayerApp {
    settings: Settings,
    engine: SyncEngine,
    controller: Controller<SharedSlot>,
    slots: [SharedSlot; 2],
    director: Director,
    renderer: Arc<Mutex<Renderer>>,
    logo: egui::TextureHandle,
    idle: bool,
    saver: SaverMessage,
    position: (usize, usize),
    compose_key: String,
    next_compose_at: Option<u64>,
    video_problem: Option<String>,
    controls_until: u64,
    started: std::time::Instant,
    last_pointer_move: u64,
    debug: bool,
    last_debug: u64,
}

impl PlayerApp {
    pub fn new(cc: &eframe::CreationContext<'_>, launch: Launch) -> Result<Self, String> {
        let mut settings = Settings::load(&launch.settings_path);
        if let Some(s) = &launch.server {
            settings.server_url = crate::core::urls::normalize_server_url(s);
        }
        if let Some(t) = &launch.token {
            settings.token = t.clone();
        }
        if let Some(h) = &launch.hwdec {
            settings.hwdec = h.clone();
        }
        let gl_lookup = cc.get_proc_address.clone().ok_or("this window has no OpenGL (eframe was not started with glow)")?;
        let exe_dir = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.to_path_buf()));
        let api = Api::load(exe_dir.as_deref()).ok();
        let make = |api: Option<Arc<Api>>| SharedSlot::new(Layer::new(api, gl_lookup.clone(), &settings, now_ms));
        let slots = [make(api.clone()), make(api)];
        let video_problem = slots[0].0.lock().unwrap().video_problem().map(String::from);

        let ctx = cc.egui_ctx.clone();
        let engine = SyncEngine::new(launch.data_dir.clone(), settings.clone(), move || ctx.request_repaint()).map_err(|e| e.to_string())?;
        engine.start();

        let store_root = launch.data_dir.clone();
        let settings_for_urls = engine.clone();
        let source_for = move |item: &crate::core::model::PlayItem| match &item.item {
            crate::core::model::Item::File(f) => Source::File(store_root.join("media").join(&f.sha256)),
            crate::core::model::Item::Stream(s) => {
                let current = settings_for_urls.settings();
                if s.via == "server" {
                    Source::Url(with_token(&resolve_url(&current.server_url, &s.url), &current.token))
                } else {
                    Source::Url(s.url.clone())
                }
            }
        };
        let sound_engine = engine.clone();
        let controller = Controller::new([slots[0].clone(), slots[1].clone()], source_for, move || sound_engine.settings().sound);

        let logo = {
            let bytes = include_bytes!("../../native/app/src/main/res/drawable-nodpi/logo_symbol.png");
            let img = image::load_from_memory(bytes).map_err(|e| e.to_string())?.to_rgba8();
            let size = [img.width() as usize, img.height() as usize];
            cc.egui_ctx.load_texture("logo", egui::ColorImage::from_rgba_unmultiplied(size, img.as_raw()), egui::TextureOptions::LINEAR)
        };

        Ok(Self {
            settings,
            engine,
            controller,
            slots,
            director: Director::default(),
            renderer: Arc::new(Mutex::new(Renderer::default())),
            logo,
            idle: true,
            saver: SaverMessage::Waiting,
            position: (0, 0),
            compose_key: String::new(),
            next_compose_at: None,
            video_problem,
            controls_until: 0,
            started: std::time::Instant::now(),
            last_pointer_move: 0,
            debug: std::env::var_os("REELSTORE_DEBUG").is_some(),
            last_debug: 0,
        })
    }

    /// Builds the playlist from what the engine has and hands it to the loop (only when something it depends on changed).
    fn recompose(&mut self, now: u64, force: bool) {
        let state = self.engine.state();
        let key = format!(
            "{}|{}|{}|{}|{}|{}|{}",
            state.manifest.as_ref().map(|m| m.version.as_str()).unwrap_or(""),
            state.ready.len(),
            self.settings.transition_mode,
            self.settings.transition_ms,
            self.settings.image_seconds,
            self.settings.accept_priority,
            self.settings.server_url
        );
        let due = self.next_compose_at.is_some_and(|t| now >= t);
        if !force && !due && key == self.compose_key {
            self.saver = crate::player::director::saver_message(&state, &self.settings, self.idle);
            return;
        }
        self.compose_key = key;
        self.next_compose_at = None;
        let composition = self.director.compose(&state, &self.settings, now);
        self.saver = crate::player::director::saver_message(&state, &self.settings, composition.nothing_playable);
        let events = self.controller.update(composition.playlist, composition.takeover, now);
        self.handle_events(events, now);
        self.next_compose_at = self.director.recompose_at(now);
    }

    fn handle_events(&mut self, events: Vec<Event>, now: u64) {
        let mut again = false;
        for event in events {
            match &event {
                Event::Idle(idle) => self.idle = *idle,
                Event::Position { index, count } => self.position = (*index, *count),
                _ => {}
            }
            again |= self.director.handle(&event, now);
        }
        if again {
            self.recompose(now, true);
        }
    }

    fn draw_screensaver(&self, ui: &egui::Ui, rect: Rect, now_s: f32) {
        // It drifts slowly (also against burn-in on OLED panels): never a frozen screen.
        let t = (now_s / 90.0) * std::f32::consts::TAU;
        let center = Pos2::new(rect.center().x + (t).sin() * rect.width() * 0.12, rect.center().y + (2.0 * t).sin() * rect.height() * 0.10);
        let painter = ui.painter();
        let size = (rect.height() * 0.16).clamp(72.0, 220.0);
        painter.image(self.logo.id(), Rect::from_center_size(Pos2::new(center.x, center.y - size * 0.95), Vec2::splat(size)), Rect::from_min_max(Pos2::ZERO, Pos2::new(1.0, 1.0)), Color32::WHITE);
        painter.text(center, egui::Align2::CENTER_CENTER, i18n::APP_NAME, egui::FontId::proportional(size * 0.4), Color32::WHITE);
        let message = match &self.video_problem {
            Some(why) if self.saver == SaverMessage::Waiting => i18n::video_unavailable(why),
            _ => i18n::saver(&self.saver),
        };
        painter.text(Pos2::new(center.x, center.y + size * 0.42), egui::Align2::CENTER_CENTER, message, egui::FontId::proportional(size * 0.16), Color32::from_white_alpha(160));
    }
}

impl eframe::App for PlayerApp {
    /// Runs before every frame is drawn: what the layers report, one step of the loop, input, the automated screenshot.
    fn logic(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        let now = now_ms();
        for s in &self.slots {
            s.0.lock().unwrap().poll();
        }
        self.settings = self.engine.settings();
        self.recompose(now, false);
        let events = self.controller.tick(now);
        self.handle_events(events, now);
        if self.debug && now.saturating_sub(self.last_debug) >= 1000 {
            self.last_debug = now;
            let st = self.engine.state();
            eprintln!(
                "[debug] idle={} saver={:?} sync={:?} manifest={} ready={} err={:?} front={:?} slot0=[{}] slot1=[{}] renderer_err={:?}",
                self.idle,
                self.saver,
                st.status,
                st.manifest.is_some(),
                st.ready.len(),
                st.last_error,
                self.controller.front_item().map(|i| i.item.id().to_string()),
                self.slots[0].0.lock().unwrap().status_line(),
                self.slots[1].0.lock().unwrap().status_line(),
                self.renderer.lock().unwrap().error,
            );
        }

        // The pointer hides itself after a few seconds; a click shows the controls (when they are on).
        let pointer = ctx.input(|i| (i.pointer.delta() != Vec2::ZERO, i.pointer.any_click()));
        if pointer.0 {
            self.last_pointer_move = now;
        }
        if pointer.1 && self.settings.show_controls {
            self.controls_until = now + 4000;
        }
        if now.saturating_sub(self.last_pointer_move) > 3000 {
            ctx.set_cursor_icon(egui::CursorIcon::None);
        }
        if ctx.input(|i| i.modifiers.command && i.key_pressed(egui::Key::Q)) {
            ctx.send_viewport_cmd(egui::ViewportCommand::Close);
        }

        // The window paces itself with the display; a steady repaint keeps the loop and libmpv's frames moving.
        ctx.request_repaint();
    }

    fn ui(&mut self, ui: &mut egui::Ui, _frame: &mut eframe::Frame) {
        let now = now_ms();
        let rect = ui.ctx().content_rect();
        let draws: Vec<(usize, Xform)> = self.controller.draws(now).into_iter().map(|d| (d.slot, d.xform)).collect();
        let slots = self.slots.clone();
        let renderer = self.renderer.clone();
        let callback = egui_glow::CallbackFn::new(move |info, painter| {
            let gl = painter.gl().as_ref();
            let viewport = info.viewport_in_pixels();
            let mut r = renderer.lock().unwrap();
            if r.quad.is_none() && r.error.is_none() {
                match Quad::new(gl) {
                    Ok(q) => r.quad = Some(q),
                    Err(e) => r.error = Some(e),
                }
            }
            if let Some(quad) = &r.quad {
                slot::paint(gl, painter.intermediate_fbo(), (viewport.left_px, viewport.from_bottom_px), quad, &slots, &draws, viewport.width_px, viewport.height_px);
            }
        });
        ui.painter().rect_filled(rect, 0.0, Color32::BLACK);
        ui.painter().add(egui::PaintCallback { rect, callback: Arc::new(callback) });
        if self.idle {
            self.draw_screensaver(ui, rect, self.started.elapsed().as_secs_f32());
        }
        if let Some(e) = self.renderer.lock().unwrap().error.clone() {
            ui.painter().text(rect.center(), egui::Align2::CENTER_CENTER, e, egui::FontId::monospace(16.0), Color32::LIGHT_RED);
        }
    }

    fn on_exit(&mut self, gl: Option<&eframe::glow::Context>) {
        self.engine.stop();
        if let Some(gl) = gl {
            for s in &self.slots {
                s.0.lock().unwrap().shutdown(gl);
            }
        }
    }
}
