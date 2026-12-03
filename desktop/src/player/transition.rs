//! How a change between two items looks. The one source is `contract/transitions.json`, shared with the web and Android players:
//! the arriving layer (`in`, on top) and the leaving one (`out`) run together for the transition's duration with the same easing.
use serde_json::Value;
use std::sync::OnceLock;

static FIXTURE: &str = include_str!("../../../contract/transitions.json");

/// What a layer looks like at one instant. Translations are fractions of the screen size.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Xform {
    pub opacity: f32,
    pub tx: f32,
    pub ty: f32,
    pub scale: f32,
}

impl Xform {
    pub const REST: Xform = Xform { opacity: 1.0, tx: 0.0, ty: 0.0, scale: 1.0 };
}

fn spec() -> &'static Value {
    static PARSED: OnceLock<Value> = OnceLock::new();
    PARSED.get_or_init(|| serde_json::from_str(FIXTURE).expect("contract/transitions.json is valid JSON"))
}

/// `cubic-bezier(x1, y1, x2, y2)` solved for `t` in 0..=1 (the same curve CSS and Android's PathInterpolator use).
pub fn ease(t: f32) -> f32 {
    let c = spec()["easing"]["cubicBezier"].as_array().expect("easing");
    let (x1, y1, x2, y2) = (c[0].as_f64().unwrap() as f32, c[1].as_f64().unwrap() as f32, c[2].as_f64().unwrap() as f32, c[3].as_f64().unwrap() as f32);
    // The ends are exact: a layer is fully hidden at the start and fully shown at the end.
    if t <= 0.0 {
        return 0.0;
    }
    if t >= 1.0 {
        return 1.0;
    }
    let bez = |a: f32, b: f32, s: f32| 3.0 * a * (1.0 - s).powi(2) * s + 3.0 * b * (1.0 - s) * s * s + s.powi(3);
    // Find the curve parameter whose x is `t` (bisection: the curve is monotonic for these control points).
    let (mut lo, mut hi) = (0.0f32, 1.0f32);
    for _ in 0..30 {
        let mid = (lo + hi) / 2.0;
        if bez(x1, x2, mid) < t {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    bez(y1, y2, (lo + hi) / 2.0)
}

fn side(kind: &str, which: &str, p: f32) -> Xform {
    let mut x = Xform::REST;
    let Some(props) = spec()["types"][kind][which].as_object() else { return x };
    for (name, pair) in props {
        let (from, to) = (pair[0].as_f64().unwrap() as f32, pair[1].as_f64().unwrap() as f32);
        let v = from + (to - from) * p;
        match name.as_str() {
            "opacity" => x.opacity = v,
            "translateX" => x.tx = v,
            "translateY" => x.ty = v,
            "scale" => x.scale = v,
            other => panic!("transitions.json: unknown property {other}"),
        }
    }
    x
}

/// The arriving and the leaving layer after `linear` (0..=1) of the transition's time has passed.
pub fn frames(kind: &str, linear: f32) -> (Xform, Xform) {
    let p = ease(linear);
    (side(kind, "in", p), side(kind, "out", p))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn easing_is_symmetric_and_monotonic() {
        assert!(ease(0.0).abs() < 1e-3 && (ease(1.0) - 1.0).abs() < 1e-3);
        assert!((ease(0.5) - 0.5).abs() < 1e-2);
        assert!(ease(0.25) < 0.25 && ease(0.75) > 0.75, "ease-in-out starts slow and ends slow");
        let mut last = 0.0;
        for i in 0..=100 {
            let v = ease(i as f32 / 100.0);
            assert!(v >= last - 1e-4);
            last = v;
        }
    }

    #[test]
    fn every_type_goes_from_hidden_to_rest() {
        let (i0, o0) = frames("fade", 0.0);
        let (i1, o1) = frames("fade", 1.0);
        assert_eq!((i0.opacity, o0.opacity), (0.0, 1.0));
        assert!((i1.opacity - 1.0).abs() < 1e-3 && o1.opacity.abs() < 1e-3);
        let (i, o) = frames("slide-left", 0.0);
        assert_eq!((i.tx, o.tx), (1.0, 0.0));
        let (i, o) = frames("slide-left", 1.0);
        assert!(i.tx.abs() < 1e-3 && (o.tx + 1.0).abs() < 1e-3);
        let (i, _) = frames("slide-up", 0.0);
        assert_eq!(i.ty, 1.0);
        let (i, _) = frames("zoom", 0.0);
        assert_eq!((i.opacity, i.scale), (0.0, 1.15));
        let (i, o) = frames("none", 0.5);
        assert_eq!((i, o), (Xform::REST, Xform::REST));
    }
}
