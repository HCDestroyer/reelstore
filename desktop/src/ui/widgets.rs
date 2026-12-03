//! The reusable pieces of the settings: islands, cards, chips, alerts, switches, fields (the same vocabulary as the Android and panel
//! components: `Island`, `RsAlert`, `HueBadge`).
use super::icons::{self, Icon};
use super::theme::{c, Theme};
use crate::core::draft::Section;
use crate::i18n;
use eframe::egui::{self, Align, Color32, CornerRadius, Frame, Layout, Margin, Rect, Response, RichText, Sense, Shadow, Stroke, Ui, Vec2};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Info,
    Success,
    Warning,
    Danger,
}

/// A floating surface detached from the content: the navigation and the save bar.
pub fn island<R>(ui: &mut Ui, t: &Theme, radius: u8, add: impl FnOnce(&mut Ui) -> R) -> R {
    Frame::new()
        .fill(c(t.b.island_glass))
        .stroke(Stroke::new(1.0, c(t.p.border)))
        .corner_radius(CornerRadius::same(radius))
        .shadow(Shadow { offset: [0, 8], blur: 28, spread: 0, color: Color32::from_black_alpha(if t.dark { 120 } else { 36 }) })
        .inner_margin(Margin::same(14))
        .show(ui, add)
        .inner
}

pub fn card<R>(ui: &mut Ui, t: &Theme, add: impl FnOnce(&mut Ui) -> R) -> R {
    Frame::new().fill(c(t.p.surface)).stroke(Stroke::new(1.0, c(t.p.border))).corner_radius(CornerRadius::same(24)).inner_margin(Margin::same(20)).show(ui, add).inner
}

/// The colour badge of a settings section.
pub fn hue_badge(ui: &mut Ui, t: &Theme, section: Section, size: f32) {
    let (hue, tint) = t.hue(section);
    let (rect, _) = ui.allocate_exact_size(Vec2::splat(size), Sense::hover());
    ui.painter().rect_filled(rect, CornerRadius::same((size * 0.34) as u8), tint);
    icons::paint(ui.painter(), Rect::from_center_size(rect.center(), Vec2::splat(size * 0.5)), icons::of_section(section), hue);
}

pub fn chip(ui: &mut Ui, t: &Theme, text: &str, kind: Option<Kind>) {
    let (fill, fg) = match kind {
        Some(Kind::Success) => (c(t.b.success_gradient_0), c(t.b.success_solid)),
        Some(Kind::Danger) => (c(t.b.danger_gradient_0), c(t.b.danger_solid)),
        Some(Kind::Warning) => (c(t.b.warning_gradient_0), c(t.b.on_warning)),
        Some(Kind::Info) => (c(t.b.vivid_tint), c(t.b.vivid_text)),
        None => (c(t.p.default), c(t.p.foreground)),
    };
    Frame::new().fill(fill).corner_radius(CornerRadius::same(255)).inner_margin(Margin::symmetric(12, 4)).show(ui, |ui| {
        ui.label(RichText::new(text).color(fg).strong().size(13.0));
    });
}

/// A vivid alert: a soft gradient colour, an edge, a solid badge, a title and a text.
pub fn alert(ui: &mut Ui, t: &Theme, kind: Kind, title: &str, body: Option<&str>) {
    let b = t.b;
    let (fill, edge, solid, mark) = match kind {
        Kind::Info => (b.info_gradient_0, b.info_edge, b.info_solid, "i"),
        Kind::Success => (b.success_gradient_0, b.success_edge, b.success_solid, ""),
        Kind::Warning => (b.warning_gradient_0, b.warning_edge, b.warning_solid, "!"),
        Kind::Danger => (b.danger_gradient_0, b.danger_edge, b.danger_solid, "!"),
    };
    Frame::new().fill(c(fill)).stroke(Stroke::new(1.0, c(edge))).corner_radius(CornerRadius::same(20)).inner_margin(Margin::same(14)).show(ui, |ui| {
        ui.set_width(ui.available_width());
        ui.horizontal(|ui| {
            let (rect, _) = ui.allocate_exact_size(Vec2::splat(36.0), Sense::hover());
            ui.painter().rect_filled(rect, CornerRadius::same(12), c(solid));
            if mark.is_empty() {
                icons::paint(ui.painter(), Rect::from_center_size(rect.center(), Vec2::splat(20.0)), Icon::Check, Color32::WHITE);
            } else {
                ui.painter().text(rect.center(), egui::Align2::CENTER_CENTER, mark, egui::FontId::proportional(18.0), Color32::WHITE);
            }
            ui.vertical(|ui| {
                ui.label(RichText::new(title).strong());
                if let Some(body) = body {
                    ui.label(RichText::new(body).color(c(t.p.muted)).size(13.5));
                }
            });
        });
    });
}

/// The "Modificado" tag next to a label that differs from what is saved.
pub fn changed_tag(ui: &mut Ui, t: &Theme) {
    ui.label(RichText::new("Modificado").color(c(t.b.vivid_text)).strong().size(11.5));
}

pub fn label_with_tag(ui: &mut Ui, t: &Theme, label: &str, changed: bool) {
    ui.horizontal(|ui| {
        ui.label(RichText::new(label).strong());
        if changed {
            changed_tag(ui, t);
        }
    });
}

pub fn help(ui: &mut Ui, t: &Theme, text: &str) {
    ui.label(RichText::new(text).color(c(t.p.muted)).size(12.5));
}

/// A switch drawn as a pill with a knob. Grey when off (it must read as "off"), the accent when on; a ring when it has the keyboard focus.
pub fn toggle(ui: &mut Ui, t: &Theme, on: &mut bool, label: &str) -> Response {
    let size = Vec2::new(54.0, 30.0);
    let (rect, mut response) = ui.allocate_exact_size(size, Sense::click());
    response.widget_info(|| egui::WidgetInfo::selected(egui::Role::Switch, ui.is_enabled(), *on, label));
    if response.clicked() {
        *on = !*on;
        response.mark_changed();
    }
    let how = ui.ctx().animate_bool_responsive(response.id, *on);
    let off = Color32::from_rgba_unmultiplied(t.p.muted[0], t.p.muted[1], t.p.muted[2], 0x99);
    let fill = off.lerp_to_gamma(c(t.p.accent), how);
    ui.painter().rect(rect, CornerRadius::same(255), fill, Stroke::NONE, egui::StrokeKind::Inside);
    let r = rect.height() / 2.0 - 4.0;
    let x = egui::lerp((rect.left() + r + 4.0)..=(rect.right() - r - 4.0), how);
    ui.painter().circle_filled(egui::pos2(x, rect.center().y), r, Color32::WHITE);
    if response.has_focus() || response.hovered() {
        ui.painter().rect_stroke(rect.expand(3.0), CornerRadius::same(255), Stroke::new(2.0, c(t.p.focus)), egui::StrokeKind::Outside);
    }
    response
}

pub fn switch_row(ui: &mut Ui, t: &Theme, label: &str, help_text: &str, value: &mut bool, changed: bool) -> bool {
    let mut did = false;
    let text_width = (ui.available_width() - 84.0).max(140.0);
    ui.horizontal(|ui| {
        ui.vertical(|ui| {
            // The text leaves room for the switch: a long help wraps instead of running under it.
            ui.set_max_width(text_width);
            label_with_tag(ui, t, label, changed);
            help(ui, t, help_text);
        });
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            did = toggle(ui, t, value, label).changed();
        });
    });
    did
}

/// A text field with its label, help and a ring that says "modified" or "invalid".
pub fn text_row(ui: &mut Ui, t: &Theme, label: &str, help_text: Option<&str>, value: &mut String, hint: &str, password: bool, changed: bool, error: Option<&str>) -> bool {
    label_with_tag(ui, t, label, changed);
    let stroke = if error.is_some() { Stroke::new(2.0, c(t.p.danger)) } else if changed { Stroke::new(2.0, c(t.p.focus)) } else { Stroke::new(1.5, c(t.p.muted)) };
    let mut edit_changed = false;
    // A secret (the token) is hidden by default and egui refuses to copy from a hidden field: "Mostrar" reveals it and "Copiar" puts it
    // on the clipboard either way.
    #[allow(deprecated)]
    let reveal_id = egui::Id::new(("reveal-secret", label));
    let revealed = password && ui.data(|d| d.get_temp::<bool>(reveal_id)).unwrap_or(false);
    Frame::new().fill(c(t.p.field_background)).stroke(stroke).corner_radius(CornerRadius::same(15)).inner_margin(Margin::symmetric(14, 6)).show(ui, |ui| {
        let edit = egui::TextEdit::singleline(value).hint_text(hint).password(password && !revealed).frame(egui::Frame::NONE).desired_width(f32::INFINITY).text_color(c(t.p.field_foreground));
        edit_changed = ui.add(edit).changed();
    });
    if password {
        ui.add_space(4.0);
        ui.horizontal(|ui| {
            if secondary_button(ui, if revealed { i18n::SECRET_HIDE } else { i18n::SECRET_SHOW }).clicked() {
                ui.data_mut(|d| d.insert_temp(reveal_id, !revealed));
            }
            if ui.add_enabled(!value.is_empty(), egui::Button::new(i18n::COPY)).clicked() {
                ui.ctx().copy_text(value.clone());
            }
        });
    }
    if let Some(e) = error {
        ui.label(RichText::new(e).color(c(t.p.danger)).size(12.5));
    }
    if let Some(h) = help_text {
        help(ui, t, h);
    }
    edit_changed
}

/// A choice among a few options (drawn as a drop-down).
pub fn select_row(ui: &mut Ui, t: &Theme, label: &str, help_text: Option<&str>, options: &[(&str, &str)], value: &mut String, changed: bool) -> bool {
    label_with_tag(ui, t, label, changed);
    let shown = options.iter().find(|(k, _)| k == value).map(|(_, v)| *v).unwrap_or(value.as_str()).to_string();
    let mut did = false;
    egui::ComboBox::from_id_salt(label).selected_text(shown).width(ui.available_width().min(420.0)).show_ui(ui, |ui| {
        for (key, text) in options {
            if ui.selectable_label(value == key, *text).clicked() {
                *value = (*key).to_string();
                did = true;
            }
        }
    });
    if let Some(h) = help_text {
        help(ui, t, h);
    }
    did
}

pub fn number_row(ui: &mut Ui, t: &Theme, label: &str, help_text: Option<&str>, value: &mut u64, min: u64, max: u64, changed: bool) -> bool {
    label_with_tag(ui, t, label, changed);
    let did = ui.add(egui::DragValue::new(value).range(min..=max).speed(1.0)).changed();
    if let Some(h) = help_text {
        help(ui, t, h);
    }
    did
}

/// A filled button in the accent colour (white text keeps its contrast).
pub fn primary_button(ui: &mut Ui, t: &Theme, text: &str) -> Response {
    ui.add(egui::Button::new(RichText::new(text).color(c(t.p.accent_foreground)).strong()).fill(c(t.p.accent)).corner_radius(CornerRadius::same(24)).min_size(Vec2::new(0.0, 44.0)))
}

pub fn secondary_button(ui: &mut Ui, text: &str) -> Response {
    ui.add(egui::Button::new(RichText::new(text).strong()).corner_radius(CornerRadius::same(24)).min_size(Vec2::new(0.0, 44.0)))
}

pub fn danger_button(ui: &mut Ui, t: &Theme, text: &str) -> Response {
    ui.add(egui::Button::new(RichText::new(text).color(c(t.b.danger_solid)).strong()).fill(c(t.b.danger_gradient_0)).corner_radius(CornerRadius::same(24)).min_size(Vec2::new(0.0, 44.0)))
}
