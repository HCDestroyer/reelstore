//! The PIN pad: its own big number buttons (the physical keyboard works too). Used to unlock the settings and to choose a new PIN.
//! Same rules as the Android apps (`core::pin`): 4 to 8 digits, three wrong tries lock it for 30 s.
use super::theme::{c, Theme};
use super::widgets::{primary_button, secondary_button};
use crate::core::pin::{attempt, is_locked, pin_length_ok, PinGuard, PinResult, PIN_MAX, PIN_MIN};
use crate::i18n;
use eframe::egui::{self, Align2, CornerRadius, Frame, Margin, RichText, Sense, Stroke, Vec2};

#[derive(Clone, Copy, PartialEq, Eq)]
enum Status {
    Idle,
    Wrong(u32),
    Locked,
    Ok,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PinOutcome {
    /// Still open.
    Pending,
    /// The right PIN was typed (unlock mode).
    Unlocked,
    /// A new PIN was chosen (choose mode).
    Chosen(String),
    Cancelled,
}

pub struct PinDialog {
    /// Some(pin) = unlock (check against it); None = choose a new one.
    expected: Option<String>,
    value: String,
    status: Status,
    guard: PinGuard,
}

impl PinDialog {
    pub fn unlock(pin: String, guard: PinGuard) -> Self {
        Self { expected: Some(pin), value: String::new(), status: Status::Idle, guard }
    }

    pub fn choose() -> Self {
        Self { expected: None, value: String::new(), status: Status::Idle, guard: PinGuard::default() }
    }

    /// The lock after wrong tries; the owner keeps it on disk so restarting the app does not skip it.
    pub fn guard(&self) -> PinGuard {
        self.guard
    }

    fn add(&mut self, digit: char, now: u64) {
        if self.expected.is_some() && is_locked(&self.guard, now) {
            return;
        }
        if self.status == Status::Wrong(0) || matches!(self.status, Status::Wrong(_)) {
            self.value.clear();
            self.status = Status::Idle;
        }
        if self.value.len() < PIN_MAX {
            self.value.push(digit);
        }
    }

    fn back(&mut self) {
        self.value.pop();
        if matches!(self.status, Status::Wrong(_)) {
            self.status = Status::Idle;
        }
    }

    fn submit(&mut self, now: u64) -> PinOutcome {
        match &self.expected {
            Some(pin) => match attempt(self.guard, &self.value, pin, now) {
                PinResult::Ok(g) => {
                    self.guard = g;
                    self.status = Status::Ok;
                    PinOutcome::Unlocked
                }
                PinResult::Wrong { guard, tries_left } => {
                    self.guard = guard;
                    self.status = Status::Wrong(tries_left);
                    self.value.clear();
                    PinOutcome::Pending
                }
                PinResult::Locked { guard, .. } => {
                    self.guard = guard;
                    self.status = Status::Locked;
                    self.value.clear();
                    PinOutcome::Pending
                }
            },
            None => {
                if pin_length_ok(&self.value) {
                    PinOutcome::Chosen(self.value.clone())
                } else {
                    PinOutcome::Pending
                }
            }
        }
    }

    pub fn show(&mut self, ctx: &egui::Context, t: &Theme, now: u64) -> PinOutcome {
        let unlocking = self.expected.is_some();
        let mut outcome = PinOutcome::Pending;
        let locked_for = if unlocking && is_locked(&self.guard, now) { Some((self.guard.locked_until - now).div_ceil(1000)) } else { None };
        if locked_for.is_some() {
            self.status = Status::Locked;
        } else if self.status == Status::Locked {
            self.status = Status::Idle;
        }

        // Physical keyboard: digits, Backspace, Enter, Escape. egui may run the interface more than once for a frame, so the events
        // are CONSUMED: each key counts once, however many passes see it.
        let (typed, backspace, enter, escape) = ctx.input_mut(|i| {
            let mut digits = String::new();
            i.events.retain(|e| match e {
                egui::Event::Text(s) => {
                    digits.extend(s.chars().filter(char::is_ascii_digit));
                    false
                }
                _ => true,
            });
            (digits, i.consume_key(egui::Modifiers::NONE, egui::Key::Backspace), i.consume_key(egui::Modifiers::NONE, egui::Key::Enter), i.consume_key(egui::Modifiers::NONE, egui::Key::Escape))
        });
        for d in typed.chars() {
            self.add(d, now);
        }
        if backspace {
            self.back();
        }
        if enter {
            outcome = self.submit(now);
        }
        if escape {
            return PinOutcome::Cancelled;
        }

        egui::Modal::new(egui::Id::new("pin-dialog")).frame(Frame::new().fill(c(t.p.surface)).stroke(Stroke::new(1.0, c(t.p.border))).corner_radius(CornerRadius::same(32)).inner_margin(Margin::same(28))).show(ctx, |ui| {
            ui.set_width(340.0);
            ui.vertical_centered(|ui| {
                let (title, help) = if unlocking { (i18n::PIN_TITLE, i18n::PIN_HELP) } else { (i18n::PIN_NEW_TITLE, i18n::PIN_NEW_HELP) };
                ui.label(RichText::new(title).size(22.0).strong());
                ui.label(RichText::new(help).color(c(t.p.muted)).size(13.5));
                ui.add_space(14.0);
                // The dots: at least four, as many as the PIN is long.
                let count = self.value.len().max(PIN_MIN);
                let (rect, _) = ui.allocate_exact_size(Vec2::new(count as f32 * 26.0, 22.0), Sense::hover());
                for i in 0..count {
                    let center = egui::pos2(rect.left() + 13.0 + i as f32 * 26.0, rect.center().y);
                    if i < self.value.len() {
                        ui.painter().circle_filled(center, 8.0, c(t.p.accent));
                    } else {
                        ui.painter().circle_stroke(center, 8.0, Stroke::new(2.0, c(t.p.border)));
                    }
                }
                ui.add_space(10.0);
                // The pad.
                let keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"];
                for row in keys.chunks(3) {
                    ui.horizontal(|ui| {
                        ui.add_space((ui.available_width() - 3.0 * 78.0 - 2.0 * ui.spacing().item_spacing.x) / 2.0);
                        for key in row {
                            let size = Vec2::new(78.0, 64.0);
                            if key.is_empty() {
                                ui.allocate_exact_size(size, Sense::hover());
                                continue;
                            }
                            let clicked = if *key == "⌫" {
                                // Drawn, not typed: the symbol ⌫ is missing from the fonts egui ships and showed as an empty square on Windows.
                                let (rect, response) = ui.allocate_exact_size(size, Sense::click());
                                let fill = if response.is_pointer_button_down_on() { c(t.p.default_foreground).gamma_multiply(0.25) } else { c(t.p.surface_secondary) };
                                ui.painter().rect_filled(rect, CornerRadius::same(24), fill);
                                if response.hovered() {
                                    ui.painter().rect_stroke(rect, CornerRadius::same(24), Stroke::new(1.5, c(t.p.accent)), egui::StrokeKind::Inside);
                                }
                                let ink = Stroke::new(2.2, c(t.p.foreground));
                                let ctr = rect.center();
                                let at = |x: f32, y: f32| ctr + Vec2::new(x, y);
                                ui.painter().add(egui::Shape::closed_line(vec![at(-15.0, 0.0), at(-7.0, -10.0), at(14.0, -10.0), at(14.0, 10.0), at(-7.0, 10.0)], ink));
                                ui.painter().line_segment([at(-2.0, -4.0), at(7.0, 4.0)], ink);
                                ui.painter().line_segment([at(-2.0, 4.0), at(7.0, -4.0)], ink);
                                response.on_hover_text(i18n::PIN_BACKSPACE).clicked()
                            } else {
                                let button = egui::Button::new(RichText::new(*key).size(24.0).strong()).fill(c(t.p.surface_secondary)).corner_radius(CornerRadius::same(24));
                                ui.add_sized(size, button).clicked()
                            };
                            if clicked {
                                if *key == "⌫" {
                                    self.back();
                                } else {
                                    self.add(key.chars().next().unwrap(), now);
                                }
                            }
                        }
                    });
                }
                ui.add_space(8.0);
                // What happened.
                let (text, color) = match self.status {
                    Status::Idle if !unlocking && self.value.is_empty() => (i18n::PIN_HINT.to_string(), c(t.p.muted)),
                    Status::Idle => (String::new(), c(t.p.muted)),
                    Status::Wrong(1) => (i18n::PIN_WRONG_LAST.to_string(), c(t.p.danger)),
                    Status::Wrong(n) => (i18n::pin_wrong(n), c(t.p.danger)),
                    Status::Locked => (i18n::pin_locked(locked_for.unwrap_or(30)), c(t.p.danger)),
                    Status::Ok => (i18n::PIN_OK.to_string(), c(t.b.success_solid)),
                };
                ui.label(RichText::new(text).color(color).size(13.5));
                ui.add_space(8.0);
                ui.horizontal(|ui| {
                    if secondary_button(ui, i18n::CANCEL).clicked() {
                        outcome = PinOutcome::Cancelled;
                    }
                    let go = if unlocking { i18n::PIN_OPEN } else { i18n::PIN_USE };
                    let enabled = locked_for.is_none() && (if unlocking { !self.value.is_empty() } else { pin_length_ok(&self.value) });
                    ui.add_enabled_ui(enabled, |ui| {
                        if primary_button(ui, t, go).clicked() {
                            outcome = self.submit(now);
                        }
                    });
                });
            });
        });
        let _ = Align2::CENTER_CENTER;
        outcome
    }
}
