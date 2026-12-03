//! libmpv for real (no window: output `null`). Skipped, with a note, when libmpv or ffmpeg are not installed.
use reelstore::player::mpv::{Api, FileEvent, Mpv};
use std::process::Command;
use std::time::{Duration, Instant};

fn clip() -> Option<std::path::PathBuf> {
    let path = std::env::temp_dir().join(format!("reelstore-mpv-test-{}.mp4", std::process::id()));
    let ok = Command::new("ffmpeg")
        .args(["-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=25", "-t", "1", "-pix_fmt", "yuv420p", "-c:v", "libx264"])
        .arg(&path)
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    ok.then_some(path)
}

fn wait(mut cond: impl FnMut() -> bool, secs: u64) -> bool {
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(secs) {
        if cond() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    false
}

#[test]
fn loads_a_clip_reports_its_size_and_its_end_and_explains_a_broken_file() {
    let Ok(api) = Api::load(None) else {
        eprintln!("skipped: libmpv is not installed");
        return;
    };
    let Some(path) = clip() else {
        eprintln!("skipped: ffmpeg is not installed");
        return;
    };
    assert_eq!(api.version.0, 2);
    let mpv = Mpv::with_output(api, "no", "null").unwrap();
    mpv.set("pause", "no").unwrap();
    mpv.command(&["loadfile", path.to_str().unwrap(), "replace"]).unwrap();
    assert!(wait(|| mpv.get("video-params/w").as_deref() == Some("320"), 10), "libmpv knows the picture size");
    assert_eq!(mpv.get("video-params/h").as_deref(), Some("180"));
    // keep-open: at the end it stays on the last frame and says so.
    assert!(wait(|| mpv.get("eof-reached").as_deref() == Some("yes"), 10), "it reaches the end");

    // A file that is not media: loadfile is accepted, then the end-of-file event carries the error.
    std::fs::write(&path, b"this is not a video").unwrap();
    mpv.command(&["loadfile", path.to_str().unwrap(), "replace"]).unwrap();
    let mut failure = None;
    assert!(
        wait(
            || {
                failure = mpv.poll().into_iter().find_map(|e| if let FileEvent::Failed(why) = e { Some(why) } else { None });
                failure.is_some()
            },
            10
        ),
        "a broken file is reported as a failure"
    );
    assert!(!failure.unwrap().is_empty(), "the reason is in libmpv's words");
    let _ = std::fs::remove_file(path);
}

#[test]
fn a_missing_library_is_a_clear_error_not_a_crash() {
    let err = Api::load(Some(std::path::Path::new("/nonexistent"))).err();
    // On a machine with libmpv it loads (None); without it the message says what is missing.
    if let Some(e) = err {
        assert!(e.contains("libmpv was not found"), "{e}");
    }
}
