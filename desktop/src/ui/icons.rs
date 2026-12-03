//! The few icons the settings need, drawn as strokes on a 24 x 24 grid (the same shapes as the Lucide icons the panel uses), so the
//! look does not depend on which symbols a font happens to have.
use crate::core::draft::Section;
use eframe::egui::{Color32, Painter, Pos2, Rect, Shape, Stroke, Vec2};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Icon {
    Pulse,
    Wifi,
    Layers,
    Play,
    Monitor,
    Shield,
    Check,
    ArrowLeft,
}

pub fn of_section(s: Section) -> Icon {
    match s {
        Section::Estado => Icon::Pulse,
        Section::Conexion => Icon::Wifi,
        Section::Contenido => Icon::Layers,
        Section::Reproduccion => Icon::Play,
        Section::Dispositivo => Icon::Monitor,
        Section::Seguridad => Icon::Shield,
    }
}

fn arc(cx: f32, cy: f32, r: f32, from_deg: f32, to_deg: f32) -> Vec<(f32, f32)> {
    (0..=12).map(|i| {
        let a = (from_deg + (to_deg - from_deg) * i as f32 / 12.0).to_radians();
        (cx + r * a.cos(), cy + r * a.sin())
    }).collect()
}

/// Draws `icon` filling `rect` with a stroke of `color`.
pub fn paint(painter: &Painter, rect: Rect, icon: Icon, color: Color32) {
    let k = rect.width().min(rect.height()) / 24.0;
    let to = |p: (f32, f32)| -> Pos2 { rect.min + Vec2::new(p.0 * k, p.1 * k) };
    let stroke = Stroke::new((1.9 * k).max(1.3), color);
    let line = |pts: &[(f32, f32)]| painter.add(Shape::line(pts.iter().map(|p| to(*p)).collect(), stroke));
    let closed = |pts: &[(f32, f32)]| painter.add(Shape::closed_line(pts.iter().map(|p| to(*p)).collect(), stroke));
    match icon {
        Icon::Pulse => {
            line(&[(22.0, 12.0), (18.0, 12.0), (15.0, 21.0), (9.0, 3.0), (6.0, 12.0), (2.0, 12.0)]);
        }
        Icon::Wifi => {
            for r in [5.0, 9.5, 14.0] {
                line(&arc(12.0, 20.0, r, -135.0, -45.0));
            }
            painter.circle_filled(to((12.0, 20.0)), 1.6 * k, color);
        }
        Icon::Layers => {
            closed(&[(12.0, 3.0), (21.0, 8.0), (12.0, 13.0), (3.0, 8.0)]);
            line(&[(3.0, 12.0), (12.0, 17.0), (21.0, 12.0)]);
            line(&[(3.0, 16.0), (12.0, 21.0), (21.0, 16.0)]);
        }
        Icon::Play => {
            closed(&[(7.0, 4.0), (20.0, 12.0), (7.0, 20.0)]);
        }
        Icon::Monitor => {
            closed(&[(3.0, 4.0), (21.0, 4.0), (21.0, 16.0), (3.0, 16.0)]);
            line(&[(8.0, 21.0), (16.0, 21.0)]);
            line(&[(12.0, 16.0), (12.0, 21.0)]);
        }
        Icon::Shield => {
            closed(&[(12.0, 22.0), (4.5, 18.0), (4.5, 6.0), (12.0, 3.0), (19.5, 6.0), (19.5, 18.0)]);
        }
        Icon::Check => {
            line(&[(5.0, 12.5), (10.0, 17.5), (19.0, 7.0)]);
        }
        Icon::ArrowLeft => {
            line(&[(19.0, 12.0), (5.0, 12.0)]);
            line(&[(12.0, 5.0), (5.0, 12.0), (12.0, 19.0)]);
        }
    }
}
