//! The settings screen (mirrors `SettingsActivity.kt`): sections as pages, a draft that is applied only on "Guardar cambios", an island
//! to save or discard, the connection test, linking by code, the playlists to play, and the risky actions that ask first.
use super::icons::{self, Icon};
use super::pin_dialog::{PinDialog, PinOutcome};
use super::theme::{c, Theme};
use super::widgets::*;
use crate::core::draft::{changed_keys, changed_sections, DraftKey, Section, SECTIONS};
use crate::core::manifest::parse_manifest;
use crate::core::pairing::{format_pair_code, pairing_name};
use crate::core::pin::PinGuard;
use crate::core::urls::{is_valid_server_url, manifest_query, normalize_server_url, resolve_url};
use crate::http::{Http, HttpError};
use crate::i18n;
use crate::pair::{PairPhase, PairProblem, Pairing};
use crate::player::director::{PriorityInfo, PriorityPhase};
use crate::settings::Settings;
use crate::sync::{SyncIssue, SyncState, SyncStatus};
use eframe::egui::{self, Align, CornerRadius, Frame, Layout, Margin, RichText, ScrollArea, Sense, Stroke, Vec2};
use std::sync::{mpsc, Arc};

/// What the app gives the screen to show.
pub struct Env<'a> {
    pub state: &'a SyncState,
    pub priority: &'a PriorityInfo,
    pub stored_files: usize,
    pub stored_bytes: u64,
    pub version: &'static str,
    pub now: u64,
}

#[derive(Debug, PartialEq)]
pub enum Outcome {
    None,
    /// Back to the player.
    Close,
    /// Apply these settings (the draft).
    Save(Settings),
    /// A screen was linked: only the address and the token change.
    Linked { server_url: String, token: String },
    SyncNow,
    ClearContent,
    ResetSettings,
    Quit,
}

enum TestState {
    Idle,
    Running(mpsc::Receiver<Result<(usize, usize), String>>),
    Done(Kind, String, String),
}

enum Playlists {
    Idle,
    Loading(mpsc::Receiver<Result<Vec<Playlist>, String>>),
    Loaded(Vec<Playlist>),
    Failed(String),
}

#[derive(Clone)]
struct Playlist {
    id: String,
    name: String,
    items: usize,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Confirm {
    Leave,
    ClearContent,
    Reset,
    Quit,
}

pub struct SettingsUi {
    section: Section,
    pub draft: Settings,
    pub saved: Settings,
    test: TestState,
    pairing: Option<Pairing>,
    playlists: Playlists,
    picker_open: bool,
    pin_dialog: Option<PinDialog>,
    confirm: Option<Confirm>,
    just_saved_at: Option<u64>,
}

fn hostname() -> String {
    ["COMPUTERNAME", "HOSTNAME"].iter().find_map(|k| std::env::var(k).ok().filter(|v| !v.is_empty())).or_else(|| std::fs::read_to_string("/etc/hostname").ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty())).unwrap_or_else(|| "Escritorio".into())
}

impl SettingsUi {
    pub fn new(saved: Settings) -> Self {
        let section = if saved.server_url.is_empty() { Section::Conexion } else { Section::Estado };
        Self { section, draft: saved.clone(), saved, test: TestState::Idle, pairing: None, playlists: Playlists::Idle, picker_open: false, pin_dialog: None, confirm: None, just_saved_at: None }
    }

    /// For looking at one page without clicking (`REELSTORE_SECTION=conexion`), and for tests.
    pub fn with_section(mut self, name: &str) -> Self {
        if let Some(s) = SECTIONS.iter().find(|s| format!("{s:?}").eq_ignore_ascii_case(name)) {
            self.section = *s;
        }
        self
    }

    /// Developer aid (`REELSTORE_DEMO_DIRTY=1`): starts with a change in the draft, so the save island can be looked at.
    pub fn with_demo_change(mut self) -> Self {
        self.draft.sound = !self.saved.sound;
        self.draft.token.push('x');
        self
    }

    fn keys(&self) -> Vec<DraftKey> {
        changed_keys(&self.saved, &self.draft)
    }

    fn can_save(&self) -> bool {
        !self.keys().is_empty() && (self.draft.server_url.is_empty() || is_valid_server_url(&self.draft.server_url))
    }

    /// After the app applied what was saved (or linked a screen): the draft and the saved copy agree again.
    pub fn applied(&mut self, saved: Settings, now: u64) {
        self.draft = saved.clone();
        self.saved = saved;
        self.just_saved_at = Some(now);
    }

    pub fn linked(&mut self, saved: Settings) {
        self.draft.server_url = saved.server_url.clone();
        self.draft.token = saved.token.clone();
        self.saved = saved;
        self.section = Section::Estado;
        self.test = TestState::Idle;
    }

    pub fn pin_guard(&self) -> Option<PinGuard> {
        self.pin_dialog.as_ref().map(|d| d.guard())
    }

    // ---------------------------------------------------------------------------------- background work
    fn poll(&mut self, ctx: &egui::Context) {
        if let TestState::Running(rx) = &self.test {
            if let Ok(result) = rx.try_recv() {
                self.test = match result {
                    Ok((carousels, items)) => TestState::Done(Kind::Success, "Al día".into(), i18n::test_ok(carousels, items)),
                    Err(why) => TestState::Done(Kind::Danger, i18n::SYNC_OFFLINE.into(), why),
                };
                ctx.request_repaint();
            }
        }
        if let Playlists::Loading(rx) = &self.playlists {
            if let Ok(result) = rx.try_recv() {
                self.playlists = match result {
                    Ok(list) => Playlists::Loaded(list),
                    Err(why) => Playlists::Failed(why),
                };
            }
        }
    }

    fn start_test(&mut self, ctx: &egui::Context) {
        let (draft, ctx) = (self.draft.clone(), ctx.clone());
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let token = draft.token.trim().to_string();
            let http = Http::new(Arc::new(move || token.clone()));
            let base = normalize_server_url(&draft.server_url);
            let url = resolve_url(&base, &format!("/api/v1/manifest?{}", manifest_query(&draft.orientation, &draft.carousel_ids, draft.accept_priority)));
            let result = match http.get_text(&url) {
                Ok(text) => parse_manifest(&text).map(|m| (m.carousels.len(), m.carousels.iter().map(|c| c.items.len()).sum())).map_err(|e| i18n::test_fail(&e.0)),
                Err(HttpError::Status(401 | 403)) => Err(i18n::TEST_AUTH.to_string()),
                Err(e) => Err(i18n::test_fail(&e.to_string())),
            };
            let _ = tx.send(result);
            ctx.request_repaint();
        });
        self.test = TestState::Running(rx);
    }

    fn load_playlists(&mut self, ctx: &egui::Context) {
        let (saved, ctx) = (self.saved.clone(), ctx.clone());
        let orientation = self.draft.orientation.clone();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let token = saved.token.clone();
            let http = Http::new(Arc::new(move || token.clone()));
            let url = resolve_url(&saved.server_url, &format!("/api/v1/carousels?orientation={orientation}"));
            let result = http.get_text(&url).map_err(|e| e.to_string()).and_then(|text| {
                let value: serde_json::Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
                let list = value.as_array().ok_or("unexpected answer")?;
                Ok(list.iter().filter_map(|c| Some(Playlist { id: c.get("id")?.as_str()?.to_string(), name: c.get("name")?.as_str()?.to_string(), items: c.get("items").and_then(|i| i.as_u64()).unwrap_or(0) as usize })).collect())
            });
            let _ = tx.send(result);
            ctx.request_repaint();
        });
        self.playlists = Playlists::Loading(rx);
    }

    // ---------------------------------------------------------------------------------- the screen
    pub fn show(&mut self, ui: &mut egui::Ui, env: &Env) -> Outcome {
        let ctx = &ui.ctx().clone();
        let t = Theme::of(ctx);
        let mut outcome = Outcome::None;
        self.poll(ctx);
        let keys = self.keys();
        let dirty = changed_sections(&keys);
        // The "saved" confirmation fades by itself.
        if self.just_saved_at.is_some_and(|at| env.now.saturating_sub(at) > 2200) {
            self.just_saved_at = None;
        }

        // The settings are a normal page: the lavender (or dark) background of the theme, not the player's black.
        ui.painter().rect_filled(ui.ctx().content_rect(), 0.0, c(t.p.background));
        egui::Panel::left("settings-nav").exact_size(312.0).resizable(false).frame(Frame::NONE.inner_margin(Margin::same(16))).show(ui, |ui| {
            island(ui, &t, 28, |ui| {
                ui.set_min_height(ui.available_height() - 28.0);
                ui.label(RichText::new(i18n::APP_NAME).size(18.0).strong());
                ui.add_space(6.0);
                for s in SECTIONS {
                    let active = s == self.section;
                    let (rect, response) = ui.allocate_exact_size(Vec2::new(ui.available_width(), 48.0), Sense::click());
                    let (hue, tint) = t.hue(s);
                    if active {
                        ui.painter().rect(rect, CornerRadius::same(16), c(t.b.vivid_tint), Stroke::new(1.0, c(t.b.vivid)), egui::StrokeKind::Inside);
                    } else if response.hovered() {
                        ui.painter().rect_filled(rect, CornerRadius::same(16), c(t.p.surface_secondary));
                    }
                    let badge = egui::Rect::from_min_size(rect.min + Vec2::new(10.0, 10.0), Vec2::splat(28.0));
                    ui.painter().rect_filled(badge, CornerRadius::same(10), tint);
                    icons::paint(ui.painter(), egui::Rect::from_center_size(badge.center(), Vec2::splat(16.0)), icons::of_section(s), hue);
                    ui.painter().text(egui::pos2(rect.left() + 50.0, rect.center().y), egui::Align2::LEFT_CENTER, i18n::section_label(s), egui::FontId::proportional(15.0), c(t.p.foreground));
                    if dirty.contains(&s) {
                        ui.painter().circle_filled(egui::pos2(rect.right() - 16.0, rect.center().y), 4.0, c(t.b.vivid));
                    }
                    if response.clicked() {
                        self.section = s;
                    }
                    response.widget_info(|| egui::WidgetInfo::labeled(egui::Role::Button, true, i18n::section_label(s)));
                }
                ui.with_layout(Layout::bottom_up(Align::Min), |ui| {
                    if secondary_button(ui, i18n::BACK_TO_PLAYER).clicked() {
                        if keys.is_empty() {
                            outcome = Outcome::Close;
                        } else {
                            self.confirm = Some(Confirm::Leave);
                        }
                    }
                });
            });
        });

        egui::CentralPanel::default().frame(Frame::NONE.inner_margin(Margin { left: 0, right: 0, top: 18, bottom: 0 })).show(ui, |ui| {
            ui.horizontal(|ui| {
                ui.add_space(8.0);
                hue_badge(ui, &t, self.section, 52.0);
                ui.vertical(|ui| {
                    ui.label(RichText::new(i18n::section_label(self.section)).size(26.0).strong());
                    ui.label(RichText::new(i18n::section_help(self.section)).color(c(t.p.muted)));
                });
            });
            ui.separator();
            ScrollArea::vertical().auto_shrink([false, false]).show(ui, |ui| {
                let width = ui.available_width().min(760.0);
                ui.vertical_centered(|ui| {
                    ui.set_max_width(width);
                    ui.with_layout(Layout::top_down(Align::Min), |ui| {
                        ui.set_max_width(width);
                        match self.section {
                            Section::Estado => self.page_estado(ui, ctx, &t, env, &mut outcome),
                            Section::Conexion => self.page_conexion(ui, ctx, &t, &keys, env),
                            Section::Contenido => self.page_contenido(ui, ctx, &t, &keys),
                            Section::Reproduccion => self.page_reproduccion(ui, &t, &keys),
                            Section::Dispositivo => self.page_dispositivo(ui, &t, &keys),
                            Section::Seguridad => self.page_seguridad(ui, &t, &keys, &mut outcome),
                        }
                        ui.add_space(120.0); // room under the page so the last control can scroll above the save island
                    });
                });
            });
        });

        // The save island: only while something is changed (or for a moment after saving).
        if !keys.is_empty() || self.just_saved_at.is_some() {
            egui::Area::new(egui::Id::new("save-island")).anchor(egui::Align2::CENTER_BOTTOM, Vec2::new(150.0, -28.0)).order(egui::Order::Foreground).show(ctx, |ui| {
                island(ui, &t, 28, |ui| {
                    if keys.is_empty() {
                        ui.horizontal(|ui| {
                            let (rect, _) = ui.allocate_exact_size(Vec2::splat(18.0), Sense::hover());
                            icons::paint(ui.painter(), rect, Icon::Check, c(t.b.success_solid));
                            ui.label(RichText::new(i18n::SAVED).strong());
                        });
                        return;
                    }
                    ui.horizontal(|ui| {
                        let (dot, _) = ui.allocate_exact_size(Vec2::splat(12.0), Sense::hover());
                        ui.painter().circle_filled(dot.center(), 5.0, c(t.b.vivid));
                        ui.vertical(|ui| {
                            ui.label(RichText::new(i18n::unsaved(keys.len())).strong());
                            help(ui, &t, i18n::UNSAVED_HELP);
                        });
                        ui.add_space(12.0);
                        if secondary_button(ui, i18n::DISCARD).clicked() {
                            self.draft = self.saved.clone();
                        }
                        ui.add_enabled_ui(self.can_save(), |ui| {
                            if primary_button(ui, &t, i18n::SAVE_CHANGES).clicked() {
                                outcome = Outcome::Save(self.draft.clone());
                            }
                        });
                    });
                });
            });
        }

        self.dialogs(ctx, &t, env, &keys, &mut outcome);
        outcome
    }

    // ---------------------------------------------------------------------------------- pages
    fn page_estado(&mut self, ui: &mut egui::Ui, _ctx: &egui::Context, t: &Theme, env: &Env, outcome: &mut Outcome) {
        let s = env.state;
        card(ui, t, |ui| {
            let row = |ui: &mut egui::Ui, label: &str, add: &mut dyn FnMut(&mut egui::Ui)| {
                ui.horizontal(|ui| {
                    ui.label(RichText::new(label).color(c(t.p.muted)));
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| add(ui));
                });
                ui.add_space(2.0);
            };
            let (text, kind) = match s.status {
                SyncStatus::Idle => (i18n::SYNC_IDLE, None),
                SyncStatus::Syncing => (i18n::SYNC_SYNCING, Some(Kind::Info)),
                SyncStatus::Online => (i18n::SYNC_ONLINE, Some(Kind::Success)),
                SyncStatus::Offline => (i18n::SYNC_OFFLINE, Some(Kind::Danger)),
            };
            row(ui, i18n::SYNC, &mut |ui| chip(ui, t, text, kind));
            row(ui, i18n::LIVE_NOTICES, &mut |ui| {
                ui.label(RichText::new(if s.socket_up { i18n::CONNECTED } else { i18n::DISCONNECTED }).strong());
            });
            row(ui, i18n::LAST_SYNC, &mut |ui| {
                let text = if s.last_sync_at == 0 { i18n::NEVER.to_string() } else { i18n::ago(env.now.saturating_sub(s.last_sync_at) / 1000) };
                ui.label(RichText::new(text).strong());
            });
            row(ui, i18n::STORED, &mut |ui| {
                ui.label(RichText::new(i18n::stored_value(env.stored_files, env.stored_bytes)).strong());
            });
            if s.next_retry_at > env.now {
                row(ui, "Próximo intento", &mut |ui| {
                    ui.label(RichText::new(i18n::next_try((s.next_retry_at - env.now).div_ceil(1000))).strong());
                });
            }
            let (prio_text, prio_kind) = match &env.priority.phase {
                PriorityPhase::Disabled => ("Desactivada", None),
                PriorityPhase::None => ("Ninguna", None),
                PriorityPhase::Starting => ("Arrancando…", Some(Kind::Info)),
                PriorityPhase::OnAir { .. } => ("En el aire", Some(Kind::Success)),
                PriorityPhase::Failed { .. } => ("No se pudo iniciar", Some(Kind::Danger)),
            };
            row(ui, i18n::PRIORITY_STREAM, &mut |ui| chip(ui, t, prio_text, prio_kind));
        });
        if let PriorityPhase::Failed { reason, retry_at } = &env.priority.phase {
            ui.add_space(12.0);
            let retry = retry_at.saturating_sub(env.now).div_ceil(1000);
            alert(ui, t, Kind::Warning, &format!("La transmisión «{}» no arrancó", env.priority.name), Some(&format!("Motivo: {}. Se reintenta en {retry} s.", reason.as_deref().unwrap_or("desconocido"))));
        }
        if let PriorityPhase::OnAir { took_ms } = &env.priority.phase {
            ui.add_space(12.0);
            alert(ui, t, Kind::Success, &format!("«{}» está en el aire", env.priority.name), Some(&format!("Tardó {:.1} s en aparecer.", *took_ms as f64 / 1000.0)));
        }
        if let Some(issue) = &s.last_error {
            ui.add_space(12.0);
            let (title, body) = match issue {
                SyncIssue::Auth(code) => ("El servidor rechazó el token".to_string(), format!("HTTP {code}. Vincula la pantalla de nuevo o revisa el token en Conexión.")),
                other => ("Último error".to_string(), other.to_string()),
            };
            alert(ui, t, Kind::Danger, &title, Some(&body));
        }
        ui.add_space(12.0);
        if secondary_button(ui, i18n::SYNC_NOW).clicked() {
            *outcome = Outcome::SyncNow;
        }
    }

    fn page_conexion(&mut self, ui: &mut egui::Ui, ctx: &egui::Context, t: &Theme, keys: &[DraftKey], _env: &Env) {
        card(ui, t, |ui| {
            let invalid = !self.draft.server_url.is_empty() && !is_valid_server_url(&self.draft.server_url);
            text_row(ui, t, i18n::SERVER_URL, Some(i18n::SERVER_URL_HELP), &mut self.draft.server_url, "192.168.1.10:8080", false, keys.contains(&DraftKey::ServerUrl), invalid.then_some(i18n::SERVER_URL_INVALID));
            ui.add_space(14.0);
            ui.label(RichText::new(i18n::PAIR_TITLE).size(16.0).strong());
            help(ui, t, i18n::PAIR_HELP);
            if primary_button(ui, t, i18n::PAIR_TITLE).clicked() {
                let url = normalize_server_url(&self.draft.server_url);
                if url.is_empty() {
                    self.test = TestState::Done(Kind::Warning, i18n::PAIR_TITLE.into(), i18n::PAIR_NEED_SERVER.into());
                } else {
                    let ctx2 = ctx.clone();
                    self.pairing = Some(Pairing::start(url, pairing_name(&hostname()), 2000, move || ctx2.request_repaint()));
                }
            }
            ui.add_space(14.0);
            text_row(ui, t, i18n::TOKEN, None, &mut self.draft.token, "rs_…", true, keys.contains(&DraftKey::Token), None);
            ui.add_space(14.0);
            let can_test = is_valid_server_url(&self.draft.server_url);
            ui.add_enabled_ui(can_test && !matches!(self.test, TestState::Running(_)), |ui| {
                if secondary_button(ui, i18n::TEST_CONNECTION).clicked() {
                    self.start_test(ctx);
                }
            });
            match &self.test {
                TestState::Running(_) => help(ui, t, i18n::TESTING),
                TestState::Done(kind, title, body) => {
                    ui.add_space(8.0);
                    alert(ui, t, *kind, title, Some(body));
                }
                TestState::Idle => {}
            }
        });
    }

    fn page_contenido(&mut self, ui: &mut egui::Ui, ctx: &egui::Context, t: &Theme, keys: &[DraftKey]) {
        card(ui, t, |ui| {
            let options = [("landscape", i18n::LANDSCAPE), ("portrait", i18n::PORTRAIT)];
            select_row(ui, t, i18n::ORIENTATION, Some(i18n::ORIENTATION_HELP), &options, &mut self.draft.orientation, keys.contains(&DraftKey::Orientation));
            ui.add_space(14.0);
            switch_row(ui, t, i18n::ACCEPT_PRIORITY, i18n::ACCEPT_PRIORITY_HELP, &mut self.draft.accept_priority, keys.contains(&DraftKey::AcceptPriority));
            ui.add_space(14.0);
            number_row(ui, t, i18n::POLL_SECONDS, Some(i18n::POLL_HELP), &mut self.draft.poll_seconds, 10, 3600, keys.contains(&DraftKey::PollSeconds));
        });
        ui.add_space(16.0);
        card(ui, t, |ui| {
            label_with_tag(ui, t, i18n::PLAYLIST, keys.contains(&DraftKey::CarouselIds));
            help(ui, t, i18n::PLAYLIST_HELP);
            let summary = if self.draft.carousel_ids.is_empty() { i18n::PLAYLIST_ALL.to_string() } else { i18n::playlist_selected(self.draft.carousel_ids.len()) };
            ui.label(summary);
            if secondary_button(ui, i18n::CHOOSE_PLAYLISTS).clicked() {
                self.picker_open = true;
                self.load_playlists(ctx);
            }
        });
    }

    fn page_reproduccion(&mut self, ui: &mut egui::Ui, t: &Theme, keys: &[DraftKey]) {
        card(ui, t, |ui| {
            switch_row(ui, t, i18n::SHOW_CONTROLS, i18n::SHOW_CONTROLS_HELP, &mut self.draft.show_controls, keys.contains(&DraftKey::ShowControls));
            ui.add_space(14.0);
            switch_row(ui, t, i18n::SOUND, i18n::SOUND_HELP, &mut self.draft.sound, keys.contains(&DraftKey::Sound));
            ui.add_space(14.0);
            switch_row(ui, t, i18n::SHOW_DOTS, i18n::SHOW_DOTS_HELP, &mut self.draft.show_dots, keys.contains(&DraftKey::ShowDots));
            ui.add_space(14.0);
            select_row(ui, t, i18n::TRANSITION, Some(i18n::TRANSITION_HELP), &i18n::TRANSITIONS, &mut self.draft.transition_mode, keys.contains(&DraftKey::TransitionMode));
            ui.add_space(14.0);
            number_row(ui, t, i18n::TRANSITION_MS, None, &mut self.draft.transition_ms, 100, 5000, keys.contains(&DraftKey::TransitionMs));
            ui.add_space(14.0);
            number_row(ui, t, i18n::IMAGE_SECONDS, Some(i18n::IMAGE_SECONDS_HELP), &mut self.draft.image_seconds, 1, 3600, keys.contains(&DraftKey::ImageSeconds));
        });
    }

    fn page_dispositivo(&mut self, ui: &mut egui::Ui, t: &Theme, keys: &[DraftKey]) {
        card(ui, t, |ui| {
            switch_row(ui, t, i18n::AUTOSTART, i18n::AUTOSTART_HELP, &mut self.draft.autostart, keys.contains(&DraftKey::Autostart));
            ui.add_space(14.0);
            switch_row(ui, t, i18n::FULLSCREEN, i18n::FULLSCREEN_HELP, &mut self.draft.fullscreen, keys.contains(&DraftKey::Fullscreen));
            ui.add_space(14.0);
            select_row(ui, t, i18n::HWDEC, Some(i18n::HWDEC_HELP), &i18n::HWDEC_OPTIONS, &mut self.draft.hwdec, keys.contains(&DraftKey::Hwdec));
        });
    }

    fn page_seguridad(&mut self, ui: &mut egui::Ui, t: &Theme, keys: &[DraftKey], outcome: &mut Outcome) {
        card(ui, t, |ui| {
            label_with_tag(ui, t, if self.draft.pin.is_empty() { i18n::PIN_OFF } else { i18n::PIN_ON }, keys.contains(&DraftKey::Pin));
            if self.draft.pin.is_empty() {
                help(ui, t, i18n::PIN_OFF_HELP);
            }
            ui.horizontal(|ui| {
                if primary_button(ui, t, if self.draft.pin.is_empty() { i18n::PIN_SET } else { i18n::PIN_CHANGE }).clicked() {
                    self.pin_dialog = Some(PinDialog::choose());
                }
                if !self.draft.pin.is_empty() && secondary_button(ui, i18n::PIN_REMOVE).clicked() {
                    self.draft.pin.clear();
                }
            });
        });
        ui.add_space(20.0);
        ui.label(RichText::new(i18n::DANGER_TITLE).size(16.0).strong());
        help(ui, t, i18n::DANGER_HELP);
        ui.add_space(8.0);
        card(ui, t, |ui| {
            for (title, text, action) in [(i18n::CLEAR_CONTENT, i18n::CLEAR_CONTENT_HELP, Confirm::ClearContent), (i18n::RESET_SETTINGS, i18n::RESET_SETTINGS_HELP, Confirm::Reset), (i18n::QUIT_APP, i18n::QUIT_APP_HELP, Confirm::Quit)] {
                ui.label(RichText::new(title).strong());
                help(ui, t, text);
                if danger_button(ui, t, title).clicked() {
                    self.confirm = Some(action);
                }
                ui.add_space(12.0);
            }
            ui.label(RichText::new(i18n::ABOUT).strong());
            help(ui, t, &i18n::about(env!("CARGO_PKG_VERSION")));
        });
        let _ = outcome;
    }

    // ---------------------------------------------------------------------------------- dialogs
    fn dialogs(&mut self, ctx: &egui::Context, t: &Theme, env: &Env, keys: &[DraftKey], outcome: &mut Outcome) {
        // Linking by code.
        if let Some(pairing) = &self.pairing {
            let mut close = false;
            let phase = pairing.phase();
            if let PairPhase::Linked(token) = &phase {
                *outcome = Outcome::Linked { server_url: normalize_server_url(&self.draft.server_url), token: token.clone() };
                close = true;
            } else {
                modal(ctx, t, "pair", |ui| {
                    ui.set_width(440.0);
                    ui.vertical_centered(|ui| {
                        ui.label(RichText::new(i18n::PAIR_DIALOG_TITLE).size(22.0).strong());
                        ui.label(RichText::new(i18n::PAIR_STEPS).color(c(t.p.muted)));
                        ui.add_space(14.0);
                        let code = match &phase {
                            PairPhase::Waiting { code } => format_pair_code(code),
                            _ => "• • •".to_string(),
                        };
                        Frame::new().fill(c(t.b.vivid_tint)).stroke(Stroke::new(1.0, c(t.b.vivid))).corner_radius(CornerRadius::same(24)).inner_margin(Margin::symmetric(24, 18)).show(ui, |ui| {
                            ui.label(RichText::new(code).size(54.0).monospace().strong().color(c(t.b.vivid_text)));
                        });
                        ui.add_space(12.0);
                        let message = match &phase {
                            PairPhase::Starting => i18n::PAIR_STARTING.to_string(),
                            PairPhase::Waiting { .. } => i18n::PAIR_WAITING.to_string(),
                            PairPhase::Problem(PairProblem::Unsupported) => i18n::PAIR_UNSUPPORTED.to_string(),
                            PairPhase::Problem(PairProblem::TooMany) => i18n::PAIR_TOO_MANY.to_string(),
                            PairPhase::Problem(PairProblem::Other(why)) => i18n::pair_error(why),
                            PairPhase::Linked(_) => String::new(),
                        };
                        ui.horizontal(|ui| {
                            ui.spinner();
                            ui.label(RichText::new(message).color(c(t.p.muted)));
                        });
                        ui.add_space(8.0);
                        if secondary_button(ui, i18n::CANCEL).clicked() {
                            close = true;
                        }
                    });
                });
            }
            if close {
                self.pairing.take();
            }
        }

        // The playlists to play.
        if self.picker_open {
            let mut done = false;
            modal(ctx, t, "playlists", |ui| {
                ui.set_width(520.0);
                ui.label(RichText::new(i18n::PLAYLIST).size(22.0).strong());
                help(ui, t, i18n::PLAYLIST_HELP);
                ui.add_space(8.0);
                match &self.playlists {
                    Playlists::Idle | Playlists::Loading(_) => {
                        ui.label(i18n::PLAYLIST_LOADING);
                    }
                    Playlists::Failed(why) => alert(ui, t, Kind::Danger, "No se pudo cargar la lista", Some(why)),
                    Playlists::Loaded(list) if list.is_empty() => {
                        ui.label(i18n::PLAYLIST_NONE);
                    }
                    Playlists::Loaded(list) => {
                        ScrollArea::vertical().max_height(320.0).show(ui, |ui| {
                            for p in list {
                                let mut on = self.draft.carousel_ids.contains(&p.id);
                                if ui.checkbox(&mut on, format!("{}  ·  {}", p.name, i18n::playlist_items(p.items))).changed() {
                                    if on {
                                        self.draft.carousel_ids.push(p.id.clone());
                                    } else {
                                        self.draft.carousel_ids.retain(|x| x != &p.id);
                                    }
                                }
                            }
                        });
                    }
                }
                ui.add_space(8.0);
                if primary_button(ui, t, "Listo").clicked() {
                    done = true;
                }
            });
            if done {
                self.picker_open = false;
            }
        }

        // Choosing a PIN.
        if let Some(dialog) = &mut self.pin_dialog {
            match dialog.show(ctx, t, env.now) {
                PinOutcome::Chosen(pin) => {
                    self.draft.pin = pin;
                    self.pin_dialog = None;
                }
                PinOutcome::Cancelled => self.pin_dialog = None,
                _ => {}
            }
        }

        // Asking first.
        if let Some(what) = self.confirm {
            let (title, body, go): (&str, String, &str) = match what {
                Confirm::Leave => (i18n::LEAVE_TITLE, i18n::LEAVE_BODY.into(), i18n::LEAVE_SAVE),
                Confirm::ClearContent => (i18n::CLEAR_CONTENT, i18n::clear_confirm(&i18n::size(env.stored_bytes)), i18n::CONFIRM),
                Confirm::Reset => (i18n::RESET_SETTINGS, i18n::RESET_CONFIRM.into(), i18n::CONFIRM),
                Confirm::Quit => (i18n::QUIT_APP, i18n::QUIT_APP_HELP.into(), i18n::CONFIRM),
            };
            let mut choice = None;
            modal(ctx, t, "confirm", |ui| {
                ui.set_width(440.0);
                ui.label(RichText::new(title).size(22.0).strong());
                ui.label(RichText::new(body).color(c(t.p.muted)));
                ui.add_space(12.0);
                ui.horizontal(|ui| {
                    if secondary_button(ui, if what == Confirm::Leave { i18n::LEAVE_STAY } else { i18n::CANCEL }).clicked() {
                        choice = Some(false);
                    }
                    if what == Confirm::Leave && secondary_button(ui, i18n::LEAVE_DISCARD).clicked() {
                        self.draft = self.saved.clone();
                        *outcome = Outcome::Close;
                        choice = Some(false);
                    }
                    let go_clicked = if what == Confirm::Leave { primary_button(ui, t, go).clicked() } else { danger_button(ui, t, go).clicked() };
                    if go_clicked {
                        choice = Some(true);
                    }
                });
            });
            match choice {
                Some(true) => {
                    match what {
                        Confirm::Leave => {
                            if self.can_save() {
                                *outcome = Outcome::Save(self.draft.clone());
                            }
                        }
                        Confirm::ClearContent => *outcome = Outcome::ClearContent,
                        Confirm::Reset => *outcome = Outcome::ResetSettings,
                        Confirm::Quit => *outcome = Outcome::Quit,
                    }
                    self.confirm = None;
                }
                Some(false) => self.confirm = None,
                None => {}
            }
        }
        let _ = keys;
    }
}

/// A centred dialog on a dim backdrop.
fn modal(ctx: &egui::Context, t: &Theme, id: &str, add: impl FnOnce(&mut egui::Ui)) {
    #[allow(deprecated)]
    egui::Modal::new(egui::Id::new(id)).frame(Frame::new().fill(c(t.p.surface)).stroke(Stroke::new(1.0, c(t.p.border))).corner_radius(CornerRadius::same(32)).inner_margin(Margin::same(28))).show(ctx, add);
}
