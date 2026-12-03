//! The player window: a full-screen black surface where the loop's layers are drawn with OpenGL, with egui on top for the
//! screensaver, the optional controls and (later) the settings.
use crate::core::urls::{resolve_url, with_token};
use crate::core::pin::PinGuard;
use crate::i18n;
use crate::player::director::{Director, SaverMessage};
use crate::player::gl::Quad;
use crate::player::looper::{Controller, Event, Source};
use crate::player::mpv::Api;
use crate::player::slot::{self, Layer, SharedSlot};
use crate::player::transition::Xform;
use crate::settings::{guard_path, load_guard, save_guard, Settings};
use crate::ui::pin_dialog::{PinDialog, PinOutcome};
use crate::ui::settings::{Env, Outcome, SettingsUi};
use crate::ui::theme::Theme;
use crate::sync::{now_ms, SyncEngine};
use eframe::egui::{self, Color32, Pos2, Rect, Vec2};
use eframe::egui_glow;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

/// How far from the top edge the pointer has to be for the window buttons to appear.
const WINDOW_BAR_REACH: f32 = 56.0;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Glyph {
    Close,
    Minimize,
    Leave,
    Enter,
}

/// One macOS-style round window button (red close, yellow minimise, green leave full screen); the symbol shows while the pointer is
/// over the group, as on a Mac.
fn traffic_light(ui: &mut egui::Ui, glyph: Glyph, label: &str, show_symbol: bool) -> egui::Response {
    let (rect, response) = ui.allocate_exact_size(Vec2::splat(22.0), egui::Sense::click());
    let response = response.on_hover_text(label);
    let color = match glyph {
        Glyph::Close => Color32::from_rgb(255, 95, 87),
        Glyph::Minimize => Color32::from_rgb(254, 188, 46),
        Glyph::Leave | Glyph::Enter => Color32::from_rgb(40, 200, 64),
    };
    let p = ui.painter();
    let c = rect.center();
    p.circle_filled(c, 7.0, if response.is_pointer_button_down_on() { color.gamma_multiply(0.75) } else { color });
    p.circle_stroke(c, 7.0, egui::Stroke::new(0.8, Color32::from_black_alpha(60)));
    if show_symbol {
        let ink = Color32::from_black_alpha(190);
        let stroke = egui::Stroke::new(1.5, ink);
        match glyph {
            Glyph::Close => {
                p.line_segment([c + Vec2::new(-2.6, -2.6), c + Vec2::new(2.6, 2.6)], stroke);
                p.line_segment([c + Vec2::new(-2.6, 2.6), c + Vec2::new(2.6, -2.6)], stroke);
            }
            Glyph::Minimize => {
                p.line_segment([c + Vec2::new(-3.0, 0.0), c + Vec2::new(3.0, 0.0)], stroke);
            }
            Glyph::Leave => {
                // Two triangles pointing at each other: "back to a window".
                let tri = |pts: [(f32, f32); 3]| egui::Shape::convex_polygon(pts.iter().map(|(x, y)| c + Vec2::new(*x, *y)).collect(), ink, egui::Stroke::NONE);
                p.add(tri([(0.5, -0.5), (4.0, -0.5), (0.5, -4.0)]));
                p.add(tri([(-0.5, 0.5), (-4.0, 0.5), (-0.5, 4.0)]));
            }
            Glyph::Enter => {
                // Two triangles pointing away from each other: "go full screen".
                let tri = |pts: [(f32, f32); 3]| egui::Shape::convex_polygon(pts.iter().map(|(x, y)| c + Vec2::new(*x, *y)).collect(), ink, egui::Stroke::NONE);
                p.add(tri([(4.0, -4.0), (0.8, -4.0), (4.0, -0.8)]));
                p.add(tri([(-4.0, 4.0), (-0.8, 4.0), (-4.0, 0.8)]));
            }
        }
    }
    response
}

/// The round buttons of the on-screen controls, drawn with shapes: the symbols ⏮ ⏸ ⏭ are missing from the fonts egui ships and showed as
/// empty squares on Windows.
#[derive(Clone, Copy)]
enum Ctl {
    Prev,
    Pause,
    Next,
    EnterFullscreen,
    LeaveFullscreen,
}

fn control_button(ui: &mut egui::Ui, kind: Ctl, label: &str, ink: Color32) -> egui::Response {
    let (rect, response) = ui.allocate_exact_size(Vec2::splat(64.0), egui::Sense::click());
    let response = response.on_hover_text(label);
    let p = ui.painter();
    let base = Color32::from_black_alpha(150);
    p.circle_filled(rect.center(), 32.0, if response.hovered() { Color32::from_black_alpha(200) } else { base });
    let c = rect.center();
    let at = |x: f32, y: f32| c + Vec2::new(x, y);
    let poly = |pts: &[(f32, f32)]| egui::Shape::convex_polygon(pts.iter().map(|(x, y)| at(*x, *y)).collect(), ink, egui::Stroke::NONE);
    let stroke = egui::Stroke::new(3.0, ink);
    match kind {
        Ctl::Prev => {
            p.add(poly(&[(8.0, -11.0), (8.0, 11.0), (-8.0, 0.0)]));
            p.line_segment([at(-11.0, -11.0), at(-11.0, 11.0)], stroke);
        }
        Ctl::Next => {
            p.add(poly(&[(-8.0, -11.0), (-8.0, 11.0), (8.0, 0.0)]));
            p.line_segment([at(11.0, -11.0), at(11.0, 11.0)], stroke);
        }
        Ctl::Pause => {
            p.rect_filled(Rect::from_min_size(at(-10.0, -11.0), Vec2::new(7.0, 22.0)), egui::CornerRadius::same(2), ink);
            p.rect_filled(Rect::from_min_size(at(3.0, -11.0), Vec2::new(7.0, 22.0)), egui::CornerRadius::same(2), ink);
        }
        Ctl::EnterFullscreen | Ctl::LeaveFullscreen => {
            // Four corners: pointing outwards to enter, inwards to leave.
            let far = if matches!(kind, Ctl::EnterFullscreen) { 13.0 } else { 6.0 };
            for (sx, sy) in [(-1.0f32, -1.0f32), (1.0, -1.0), (-1.0, 1.0), (1.0, 1.0)] {
                let corner = (sx * far, sy * far);
                p.line_segment([at(corner.0, corner.1), at(corner.0 - sx * 7.0, corner.1)], stroke);
                p.line_segment([at(corner.0, corner.1), at(corner.0, corner.1 - sy * 7.0)], stroke);
            }
        }
    }
    response
}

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
    /// Start in the settings screen (for looking at it and for tests); a PIN is not asked.
    pub open_settings: bool,
    /// The window was created full screen and without borders (the saved setting, unless `--window` was given).
    pub start_fullscreen: bool,
}

/// What the window shows: the player (almost always), the PIN pad in front of the settings, or the settings.
/// Why the PIN pad is up: to open the settings, or to close the app.
#[derive(Clone, Copy, PartialEq, Eq)]
enum PinFor {
    Settings,
    Quit,
}

enum Screen {
    Player,
    Pin(PinDialog, PinFor),
    Settings(Box<SettingsUi>),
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
    screen: Screen,
    corner_clicks: Vec<u64>,
    settings_path: PathBuf,
    dark: Option<bool>,
    pin_guard_saved: PinGuard,
    /// Set once closing is allowed (no PIN, or the right one was typed): the next close request goes through.
    quit_allowed: bool,
    /// The window buttons (leave full screen, minimise, close) show until this time; the pointer reaching the top edge extends it.
    bar_until: u64,
    /// Developer aid (`REELSTORE_BAR=1`): behave as if in full screen, for looking at the bar without a window manager.
    force_bar: bool,
    /// The window has no title bar (full screen): the player's own buttons are needed.
    undecorated: bool,
    /// Full screen was asked for; the system may not have honoured it (see `keep_fullscreen`).
    fs_wanted: bool,
    fs_deadline: u64,
    fs_tries: u8,
    fs_manual: bool,
}

/// The settings screen as the developer aids ask for it (see `SettingsUi::with_section` / `with_demo_change`).
fn dev_settings_screen(saved: Settings) -> SettingsUi {
    let mut ui = SettingsUi::new(saved);
    if let Ok(name) = std::env::var("REELSTORE_SECTION") {
        ui = ui.with_section(&name);
    }
    if std::env::var_os("REELSTORE_DEMO_DIRTY").is_some() {
        ui = ui.with_demo_change();
    }
    ui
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

        let engine_settings_for_screen = engine.settings();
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
            screen: if launch.open_settings { Screen::Settings(Box::new(dev_settings_screen(engine_settings_for_screen))) } else { Screen::Player },
            corner_clicks: Vec::new(),
            pin_guard_saved: load_guard(&guard_path(&launch.settings_path)),
            settings_path: launch.settings_path,
            dark: None,
            quit_allowed: false,
            bar_until: 0,
            force_bar: std::env::var_os("REELSTORE_BAR").is_some(),
            undecorated: launch.start_fullscreen,
            fs_wanted: launch.start_fullscreen,
            fs_deadline: if launch.start_fullscreen { now_ms() + 2500 } else { 0 },
            fs_tries: 0,
            fs_manual: false,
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

    fn open_settings(&mut self) {
        let saved = self.engine.settings();
        self.screen = if saved.pin.is_empty() {
            Screen::Settings(Box::new(SettingsUi::new(saved)))
        } else {
            Screen::Pin(PinDialog::unlock(saved.pin.clone(), load_guard(&guard_path(&self.settings_path))), PinFor::Settings)
        };
    }

    /// Closing the app (Ctrl+Q, Alt+F4, the window's close button): free without a PIN, behind the PIN pad with one.
    fn request_quit(&mut self, ctx: &egui::Context) {
        let pin = self.engine.settings().pin;
        if pin.is_empty() || self.quit_allowed {
            self.quit_allowed = true;
            ctx.send_viewport_cmd(egui::ViewportCommand::Close);
        } else if !matches!(self.screen, Screen::Pin(..)) {
            self.screen = Screen::Pin(PinDialog::unlock(pin, load_guard(&guard_path(&self.settings_path))), PinFor::Quit);
        }
    }

    /// Five clicks in the top-right corner within three seconds (or F10) open the settings.
    fn corner_gesture(&mut self, ctx: &egui::Context, now: u64) -> bool {
        let screen = ctx.content_rect();
        let side = (screen.width() * 0.18).max(96.0);
        let hit = ctx.input(|i| i.pointer.any_click() && i.pointer.interact_pos().is_some_and(|p| p.x > screen.right() - side && p.y < screen.top() + side));
        if hit {
            self.corner_clicks.push(now);
            self.corner_clicks.retain(|t| now.saturating_sub(*t) <= 3000);
            if self.corner_clicks.len() >= 5 {
                self.corner_clicks.clear();
                return true;
            }
        }
        ctx.input(|i| i.key_pressed(egui::Key::F10))
    }

    /// Full screen on or off for now (F11, the window buttons, the setting when it is saved). Only the setting is remembered: it says how the app STARTS.
    fn set_fullscreen(&mut self, ctx: &egui::Context, on: bool, now: u64) {
        self.fs_wanted = on;
        self.undecorated = on;
        self.fs_tries = 0;
        if on {
            ctx.send_viewport_cmd(egui::ViewportCommand::Fullscreen(true));
            ctx.send_viewport_cmd(egui::ViewportCommand::Decorations(false));
            self.fs_deadline = now + 1500;
        } else {
            self.fs_deadline = 0;
            ctx.send_viewport_cmd(egui::ViewportCommand::Fullscreen(false));
            ctx.send_viewport_cmd(egui::ViewportCommand::Decorations(true));
            if self.fs_manual {
                // We had covered the screen by hand: give the window back a normal size and place.
                self.fs_manual = false;
                ctx.send_viewport_cmd(egui::ViewportCommand::InnerSize(Vec2::new(1280.0, 720.0)));
                ctx.send_viewport_cmd(egui::ViewportCommand::OuterPosition(Pos2::new(80.0, 60.0)));
            }
        }
    }

    /// Some systems do not honour the full-screen request (the window stayed small and borderless on Windows): ask again once, and if the
    /// window still does not report being full screen, cover the monitor by hand (no borders, top-left, monitor size).
    fn keep_fullscreen(&mut self, ctx: &egui::Context, now: u64) {
        if !self.fs_wanted || self.fs_deadline == 0 || now < self.fs_deadline {
            return;
        }
        if ctx.input(|i| i.viewport().fullscreen) == Some(true) {
            self.fs_deadline = 0;
            return;
        }
        if self.fs_tries == 0 {
            self.fs_tries = 1;
            ctx.send_viewport_cmd(egui::ViewportCommand::Fullscreen(true));
            self.fs_deadline = now + 1500;
            return;
        }
        self.fs_deadline = 0;
        if let Some(size) = ctx.input(|i| i.viewport().monitor_size) {
            self.fs_manual = true;
            ctx.send_viewport_cmd(egui::ViewportCommand::Decorations(false));
            ctx.send_viewport_cmd(egui::ViewportCommand::OuterPosition(Pos2::ZERO));
            ctx.send_viewport_cmd(egui::ViewportCommand::InnerSize(size));
        }
    }

    /// The window's buttons appear in the top-left corner, macOS style (in full screen, which has no title bar; in a normal window only the one that goes to full screen), when the pointer reaches the top
    /// edge: close (behind the PIN when there is one), minimise, and back to a normal window. They are on the left because five clicks in
    /// the top-right corner open the settings. They show whenever the window has no title bar, whatever the system reports.
    fn window_bar(&mut self, ui: &mut egui::Ui, now: u64) {
        if matches!(self.screen, Screen::Pin(..)) {
            return;
        }
        let bare = self.undecorated || self.force_bar;
        let ctx = ui.ctx().clone();
        let (pos, moved) = ctx.input(|i| (i.pointer.hover_pos(), i.pointer.delta() != Vec2::ZERO));
        if moved && pos.is_some_and(|p| p.y <= WINDOW_BAR_REACH) {
            self.bar_until = now + 3000;
        }
        if now >= self.bar_until {
            return;
        }
        let over_group = pos.is_some_and(|p| p.x <= 120.0 && p.y <= 52.0);
        let mut chosen = None;
        #[allow(deprecated)]
        let id = egui::Id::new("window-bar");
        egui::Area::new(id).anchor(egui::Align2::LEFT_TOP, Vec2::new(12.0, 12.0)).order(egui::Order::Foreground).show(&ctx, |ui| {
            egui::Frame::NONE.fill(Color32::from_black_alpha(120)).corner_radius(egui::CornerRadius::same(16)).inner_margin(egui::Margin::symmetric(8, 5)).show(ui, |ui| {
                ui.horizontal(|ui| {
                    ui.spacing_mut().item_spacing = Vec2::new(4.0, 0.0);
                    // Without a title bar: close, minimise, back to a window. In a normal window (which has its own bar): just "go full screen".
                    let buttons: &[(Glyph, &str)] = if bare { &[(Glyph::Close, i18n::WINDOW_CLOSE), (Glyph::Minimize, i18n::WINDOW_MINIMIZE), (Glyph::Leave, i18n::WINDOW_LEAVE_FULLSCREEN)] } else { &[(Glyph::Enter, i18n::FULLSCREEN_ENTER)] };
                    for &(glyph, label) in buttons {
                        if traffic_light(ui, glyph, label, over_group).clicked() {
                            chosen = Some(glyph);
                        }
                    }
                });
            });
        });
        if over_group {
            self.bar_until = now + 3000;
        }
        match chosen {
            Some(Glyph::Leave) => self.set_fullscreen(&ctx, false, now),
            Some(Glyph::Enter) => self.set_fullscreen(&ctx, true, now),
            Some(Glyph::Minimize) => ctx.send_viewport_cmd(egui::ViewportCommand::Minimized(true)),
            Some(Glyph::Close) => self.request_quit(&ctx),
            None => {}
        }
    }

    /// Makes what the person saved real: the sync engine, the sound, full screen, start at login.
    fn apply_settings(&mut self, ctx: &egui::Context, new: Settings, now: u64) {
        let old = self.engine.settings();
        if new.autostart != old.autostart {
            if let Ok(exe) = std::env::current_exe() {
                if let Err(e) = crate::autostart::set(new.autostart, &exe) {
                    eprintln!("autostart: {e}");
                }
            }
        }
        if new.fullscreen != old.fullscreen {
            self.set_fullscreen(ctx, new.fullscreen, now);
        }
        if let Err(e) = new.save(&self.settings_path) {
            eprintln!("settings: {e}");
        }
        self.engine.apply_settings(new.clone());
        self.settings = new;
        self.controller.apply_sound();
        self.recompose(now, true);
    }

    fn settings_outcome(&mut self, ctx: &egui::Context, outcome: Outcome, now: u64) {
        match outcome {
            Outcome::None => {}
            Outcome::Close => self.screen = Screen::Player,
            Outcome::Save(new) => {
                self.apply_settings(ctx, new.clone(), now);
                if let Screen::Settings(ui) = &mut self.screen {
                    ui.applied(new, now);
                }
            }
            Outcome::Linked { server_url, token } => {
                let new = Settings { server_url, token, ..self.engine.settings() };
                self.apply_settings(ctx, new.clone(), now);
                if let Screen::Settings(ui) = &mut self.screen {
                    ui.linked(new);
                }
            }
            Outcome::SyncNow => self.engine.sync_now(),
            Outcome::ClearContent => {
                self.engine.store().clear();
                self.engine.content_cleared();
                self.recompose(now, true);
            }
            Outcome::ResetSettings => {
                let fresh = Settings::default();
                self.apply_settings(ctx, fresh.clone(), now);
                self.screen = Screen::Settings(Box::new(SettingsUi::new(fresh)));
            }
            Outcome::Quit => {
                self.quit_allowed = true; // the settings are behind the PIN already
                ctx.send_viewport_cmd(egui::ViewportCommand::Close);
            }
        }
    }

    fn draw_overlays(&mut self, ui: &mut egui::Ui, rect: Rect, now: u64) {
        let t = Theme::of(ui.ctx());
        // Position dots at the foot of the screen.
        let (index, count) = self.position;
        if self.settings.show_dots && count > 1 && !self.idle {
            let gap = 18.0;
            let start = rect.center().x - (count as f32 - 1.0) * gap / 2.0;
            for i in 0..count.min(60) {
                let center = Pos2::new(start + i as f32 * gap, rect.bottom() - 22.0);
                ui.painter().circle_filled(center, if i == index { 5.0 } else { 4.0 }, if i == index { Color32::WHITE } else { Color32::from_white_alpha(90) });
            }
        }
        // Optional controls: previous / pause (the logo when paused) / next, for a few seconds after a click.
        if self.settings.show_controls && now < self.controls_until {
            let paused = self.controller.is_paused();
            let ink = crate::ui::theme::c(t.b.vivid_text);
            let mut toggle_fullscreen = false;
            #[allow(deprecated)]
            let id = egui::Id::new("controls");
            egui::Area::new(id).anchor(egui::Align2::CENTER_BOTTOM, Vec2::new(0.0, -40.0)).order(egui::Order::Foreground).show(ui.ctx(), |ui| {
                ui.horizontal(|ui| {
                    if control_button(ui, Ctl::Prev, i18n::PREVIOUS, ink).clicked() {
                        self.controller.previous(now);
                        self.controls_until = now + 4000;
                    }
                    let clicked = if paused {
                        ui.add_sized(Vec2::splat(64.0), egui::Button::image(egui::Image::new(&self.logo).fit_to_exact_size(Vec2::splat(38.0))).fill(Color32::from_black_alpha(150)).corner_radius(egui::CornerRadius::same(32))).on_hover_text(i18n::PLAY).clicked()
                    } else {
                        control_button(ui, Ctl::Pause, i18n::PAUSE, ink).clicked()
                    };
                    if clicked {
                        self.controller.toggle_pause(now);
                        self.controls_until = now + 4000;
                    }
                    if control_button(ui, Ctl::Next, i18n::NEXT, ink).clicked() {
                        self.controller.next(now);
                        self.controls_until = now + 4000;
                    }
                    let (kind, label) = if self.undecorated { (Ctl::LeaveFullscreen, i18n::WINDOW_LEAVE_FULLSCREEN) } else { (Ctl::EnterFullscreen, i18n::FULLSCREEN_ENTER) };
                    if control_button(ui, kind, label, ink).clicked() {
                        toggle_fullscreen = true;
                    }
                });
            });
            if toggle_fullscreen {
                let on = !self.undecorated;
                let ctx = ui.ctx().clone();
                self.set_fullscreen(&ctx, on, now);
                self.controls_until = now + 4000;
            }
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
        self.keep_fullscreen(ctx, now);
        self.recompose(now, false);
        let events = self.controller.tick(now);
        self.handle_events(events, now);
        if self.debug && now.saturating_sub(self.last_debug) >= 1000 {
            self.last_debug = now;
            let st = self.engine.state();
            eprintln!(
                "[debug] idle={} saver={:?} sync={:?} socket={} last_sync_ms_ago={} version={} manifest={} ready={} err={:?} front={:?} slot0=[{}] slot1=[{}] renderer_err={:?}",
                self.idle,
                self.saver,
                st.status,
                st.socket_up,
                now.saturating_sub(st.last_sync_at),
                st.manifest.as_ref().map(|m| m.version.chars().take(6).collect::<String>()).unwrap_or_default(),
                st.manifest.is_some(),
                st.ready.len(),
                st.last_error,
                self.controller.front_item().map(|i| i.item.id().to_string()),
                self.slots[0].0.lock().unwrap().status_line(),
                self.slots[1].0.lock().unwrap().status_line(),
                self.renderer.lock().unwrap().error,
            );
        }

        // Light or dark like the system (the settings only; the player itself is always black).
        let dark = ctx.system_theme().map(|t| t == egui::Theme::Dark).unwrap_or(false);
        if self.dark != Some(dark) {
            self.dark = Some(dark);
            crate::ui::theme::apply(ctx, dark);
            ctx.set_theme(if dark { egui::Theme::Dark } else { egui::Theme::Light });
        }
        if matches!(self.screen, Screen::Player) && self.corner_gesture(ctx, now) {
            self.open_settings();
        }
        // F11 switches between full screen and a normal window for this run (consumed: the UI may run more than once per frame).
        if matches!(self.screen, Screen::Player) && ctx.input_mut(|i| i.consume_key(egui::Modifiers::NONE, egui::Key::F11)) {
            let on = !self.undecorated;
            self.set_fullscreen(ctx, on, now);
        }
        // The PIN lock is kept on disk whenever it changes.
        let guard = match &self.screen {
            Screen::Pin(d, _) => Some(d.guard()),
            _ => None,
        };
        if let Some(g) = guard {
            if g != self.pin_guard_saved {
                save_guard(&guard_path(&self.settings_path), &g);
                self.pin_guard_saved = g;
            }
        }

        // The pointer hides itself after a few seconds; a click shows the controls (when they are on).
        let pointer = ctx.input(|i| (i.pointer.delta() != Vec2::ZERO, i.pointer.any_click()));
        if pointer.0 {
            self.last_pointer_move = now;
        }
        if pointer.1 && self.settings.show_controls {
            self.controls_until = now + 4000;
        }
        if now.saturating_sub(self.last_pointer_move) > 3000 && matches!(self.screen, Screen::Player) {
            ctx.set_cursor_icon(egui::CursorIcon::None);
        }
        let close_requested = ctx.input(|i| i.viewport().close_requested());
        if close_requested && !self.quit_allowed && !self.engine.settings().pin.is_empty() {
            ctx.send_viewport_cmd(egui::ViewportCommand::CancelClose);
        }
        if close_requested || ctx.input(|i| i.modifiers.command && i.key_pressed(egui::Key::Q)) {
            self.request_quit(ctx);
        }

        // The window paces itself with the display; a steady repaint keeps the loop and libmpv's frames moving.
        ctx.request_repaint();
    }

    fn ui(&mut self, ui: &mut egui::Ui, _frame: &mut eframe::Frame) {
        let now = now_ms();
        let rect = ui.ctx().content_rect();
        // The settings take the whole window (the player keeps running underneath).
        if let Screen::Settings(_) = &self.screen {
            let state = self.engine.state();
            let priority = self.director.priority_info(state.manifest.as_ref(), &self.settings);
            let stored = self.engine.store().stored().len();
            let env = Env { state: &state, priority: &priority, stored_files: stored, stored_bytes: self.engine.store().total_bytes(), version: env!("CARGO_PKG_VERSION"), now };
            let outcome = match &mut self.screen {
                Screen::Settings(s) => s.show(ui, &env),
                _ => Outcome::None,
            };
            if let Screen::Settings(s) = &self.screen {
                if let Some(g) = s.pin_guard() {
                    let _ = g; // the guard of a "choose a PIN" pad is not persisted
                }
            }
            let ctx = ui.ctx().clone();
            self.settings_outcome(&ctx, outcome, now);
            return;
        }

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
        self.draw_overlays(ui, rect, now);
        self.window_bar(ui, now);

        // The PIN pad in front of the settings.
        let mut unlocked = false;
        let mut cancelled = false;
        let mut why = PinFor::Settings;
        if let Screen::Pin(dialog, purpose) = &mut self.screen {
            why = *purpose;
            let t = Theme::of(ui.ctx());
            match dialog.show(ui.ctx(), &t, now) {
                PinOutcome::Unlocked => unlocked = true,
                PinOutcome::Cancelled => cancelled = true,
                _ => {}
            }
        }
        if unlocked && why == PinFor::Quit {
            self.quit_allowed = true;
            ui.ctx().send_viewport_cmd(egui::ViewportCommand::Close);
            self.screen = Screen::Player;
        } else if unlocked {
            self.screen = Screen::Settings(Box::new(SettingsUi::new(self.engine.settings())));
        } else if cancelled {
            self.screen = Screen::Player;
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
