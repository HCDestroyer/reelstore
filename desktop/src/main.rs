// A Windows release build is a window application: no console opens beside it (debug builds keep theirs for the logs).
#![cfg_attr(all(target_os = "windows", not(debug_assertions)), windows_subsystem = "windows")]

use eframe::egui;
use reelstore::app::{Launch, PlayerApp};
use std::path::PathBuf;

fn arg(name: &str) -> Option<String> {
    let args: Vec<String> = std::env::args().collect();
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1).cloned())
}

fn main() -> eframe::Result {
    let dirs = directories::ProjectDirs::from("net", "reelstore", "ReelStore");
    let data_dir = arg("--data-dir").map(PathBuf::from).or_else(|| dirs.as_ref().map(|d| d.data_dir().to_path_buf())).unwrap_or_else(|| PathBuf::from("reelstore-data"));
    let settings_path = arg("--settings").map(PathBuf::from).or_else(|| dirs.as_ref().map(|d| d.config_dir().join("settings.json"))).unwrap_or_else(|| data_dir.join("settings.json"));
    let launch_args = (arg("--server"), arg("--token"));
    let mut viewport = egui::ViewportBuilder::default().with_title("ReelStore").with_app_id("net.reelstore.player");
    // The window icon is the logo (the same bitmap the screensaver uses).
    if let Ok(icon) = eframe::icon_data::from_png_bytes(include_bytes!("../../native/app/src/main/res/drawable-nodpi/logo_symbol.png")) {
        viewport = viewport.with_icon(std::sync::Arc::new(icon));
    }
    let mut start_fullscreen = false;
    viewport = match arg("--window").and_then(|v| v.split_once('x').and_then(|(w, h)| Some((w.parse::<f32>().ok()?, h.parse::<f32>().ok()?)))) {
        Some((w, h)) => viewport.with_inner_size([w, h]),
        None => {
            let fullscreen = reelstore::settings::Settings::load(&settings_path).fullscreen;
            start_fullscreen = fullscreen;
            viewport.with_fullscreen(fullscreen).with_decorations(!fullscreen).with_inner_size([1280.0, 720.0])
        }
    };
    let options = eframe::NativeOptions { viewport, renderer: eframe::Renderer::Glow, ..Default::default() };
    eframe::run_native(
        "ReelStore",
        options,
        Box::new(move |cc| {
            let launch = Launch { settings_path, data_dir, server: launch_args.0, token: launch_args.1, hwdec: arg("--hwdec"), open_settings: std::env::args().any(|a| a == "--open-settings"), start_fullscreen };
            match PlayerApp::new(cc, launch) {
                Ok(app) => Ok(Box::new(app)),
                Err(e) => Err(e.into()),
            }
        }),
    )
}
