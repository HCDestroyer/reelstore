//! The "Cine" look: egui's colours, radii and spacing taken from the generated design tokens, light or dark.
use crate::core::draft::Section;
use crate::tokens::{self, Brand, Palette};
use eframe::egui::{self, Color32, CornerRadius, Stroke};

pub fn c(rgba: [u8; 4]) -> Color32 {
    Color32::from_rgba_unmultiplied(rgba[0], rgba[1], rgba[2], rgba[3])
}

#[derive(Clone, Copy)]
pub struct Theme {
    pub dark: bool,
    pub p: &'static Palette,
    pub b: &'static Brand,
}

impl Theme {
    pub fn new(dark: bool) -> Self {
        if dark {
            Theme { dark, p: &tokens::DARK, b: &tokens::BRAND_DARK }
        } else {
            Theme { dark, p: &tokens::LIGHT, b: &tokens::BRAND_LIGHT }
        }
    }

    pub fn of(ctx: &egui::Context) -> Self {
        Self::new(ctx.global_style().visuals.dark_mode)
    }

    /// The colour of a settings section and its soft tint.
    pub fn hue(&self, s: Section) -> (Color32, Color32) {
        let b = self.b;
        let (hue, tint) = match s {
            Section::Estado => (b.estado, b.estado_tint),
            Section::Conexion => (b.conexion, b.conexion_tint),
            Section::Contenido => (b.contenido, b.contenido_tint),
            Section::Reproduccion => (b.reproduccion, b.reproduccion_tint),
            Section::Dispositivo => (b.dispositivo, b.dispositivo_tint),
            Section::Seguridad => (b.seguridad, b.seguridad_tint),
        };
        (c(hue), c(tint))
    }
}

/// Applies the look to the whole window. `dark` follows the system unless the person chose otherwise.
pub fn apply(ctx: &egui::Context, dark: bool) {
    let t = Theme::new(dark);
    let p = t.p;
    let mut v = if dark { egui::Visuals::dark() } else { egui::Visuals::light() };
    v.panel_fill = c(p.background);
    v.window_fill = c(p.surface);
    v.extreme_bg_color = c(p.field_background);
    v.faint_bg_color = c(p.surface_secondary);
    v.override_text_color = Some(c(p.foreground));
    v.hyperlink_color = c(t.b.vivid_text);
    v.selection.bg_fill = c(t.b.vivid_tint);
    v.selection.stroke = Stroke::new(1.5, c(p.focus));
    v.window_stroke = Stroke::new(1.0, c(p.border));
    v.window_corner_radius = CornerRadius::same(24);
    v.menu_corner_radius = CornerRadius::same(16);
    let round = CornerRadius::same(14);
    for (w, fill) in [
        (&mut v.widgets.noninteractive, c(p.surface)),
        (&mut v.widgets.inactive, c(p.default)),
        (&mut v.widgets.hovered, c(p.surface_tertiary)),
        (&mut v.widgets.active, c(p.surface_tertiary)),
        (&mut v.widgets.open, c(p.surface_secondary)),
    ] {
        w.bg_fill = fill;
        w.weak_bg_fill = fill;
        w.corner_radius = round;
        w.fg_stroke.color = c(p.foreground);
    }
    v.widgets.noninteractive.bg_stroke = Stroke::new(1.0, c(p.border));
    v.widgets.inactive.bg_stroke = Stroke::NONE;
    v.widgets.hovered.bg_stroke = Stroke::new(1.5, c(p.focus));
    v.widgets.active.bg_stroke = Stroke::new(2.0, c(p.focus));
    ctx.set_visuals_of(if dark { egui::Theme::Dark } else { egui::Theme::Light }, v);
    ctx.style_mut_of(if dark { egui::Theme::Dark } else { egui::Theme::Light }, |s| {
        s.spacing.item_spacing = egui::vec2(10.0, 10.0);
        s.spacing.button_padding = egui::vec2(18.0, 10.0);
        s.spacing.interact_size = egui::vec2(48.0, 44.0);
        s.spacing.text_edit_width = 280.0;
        s.visuals.interact_cursor = Some(egui::CursorIcon::PointingHand);
    });
}
