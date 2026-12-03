//! The fixtures in `contract/` are shared with the TypeScript and Kotlin players: the same input must give the same output.
use reelstore::core::manifest::{parse_manifest_value, parse_manifest};
use reelstore::core::model::*;
use reelstore::core::playlist::*;
use serde_json::Value;
use std::collections::HashSet;

fn fixture(name: &str) -> Value {
    let path = format!("{}/../contract/{name}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))).unwrap()
}

#[test]
fn playlist_cases() {
    let file = fixture("playlist-cases.json");
    let cases = file["cases"].as_array().unwrap();
    assert!(!cases.is_empty());
    for case in cases {
        let name = case["name"].as_str().unwrap();
        // A null manifest (nothing downloaded yet) gives an empty playlist.
        let manifest = (!case["manifest"].is_null()).then(|| parse_manifest_value(&case["manifest"]).unwrap_or_else(|e| panic!("{name}: {e}")));
        let o = &case["options"];
        let options = PlaylistOptions {
            transition_mode: o["transitionMode"].as_str().unwrap().to_string(),
            forced_transition_ms: o["forcedTransitionMs"].as_u64().unwrap(),
            image_ms: o["imageMs"].as_u64().unwrap(),
            ready: o["ready"].as_array().map(|a| a.iter().map(|v| v.as_str().unwrap().to_string()).collect::<HashSet<_>>()),
        };
        let got = build_playlist(manifest.as_ref(), &options);
        let expected = case["expected"].as_array().unwrap();
        assert_eq!(got.len(), expected.len(), "{name}: length");
        for (g, e) in got.iter().zip(expected) {
            assert_eq!(g.key, e["key"].as_str().unwrap(), "{name}: key");
            assert_eq!(g.duration_ms, e["durationMs"].as_u64().unwrap(), "{name}: duration of {}", g.key);
            assert_eq!(g.transition, Transition::new(e["transition"]["type"].as_str().unwrap(), e["transition"]["durationMs"].as_u64().unwrap()), "{name}: transition of {}", g.key);
        }
    }
}

#[test]
fn manifest_cases() {
    let file = fixture("manifest-cases.json");
    parse_manifest_value(&file["valid"]).expect("the valid manifest is accepted");
    let invalid = file["invalid"].as_array().unwrap();
    assert!(!invalid.is_empty());
    for case in invalid {
        let name = case["name"].as_str().unwrap();
        assert!(parse_manifest_value(&case["manifest"]).is_err(), "must be rejected: {name}");
    }
    assert!(parse_manifest("not json").is_err());
}

#[test]
fn transitions_fixture_lists_every_type() {
    let file = fixture("transitions.json");
    let types = file["types"].as_object().unwrap();
    for t in TRANSITION_TYPES {
        assert!(types.contains_key(t), "transitions.json has {t}");
    }
    assert_eq!(types.len(), TRANSITION_TYPES.len());
}
