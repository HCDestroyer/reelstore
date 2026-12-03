//! ReelStore desktop player.
//!
//! `core` is pure logic (no I/O, no UI) and mirrors `app/src/core` (TypeScript) and `native/.../core` (Kotlin): the same
//! fixtures in `contract/` are read by all three. Change them together.
pub mod core;
pub mod http;
pub mod player;
pub mod pair;
pub mod settings;
pub mod store;
pub mod sync;
pub mod app;
pub mod i18n;
pub mod autostart;
pub mod ui;

/// Colours generated from `design/tokens.json` (the same source as the panel and the Android apps). Never edit by hand.
#[path = "../../design/generated/tokens.rs"]
#[allow(dead_code)]
pub mod tokens;
