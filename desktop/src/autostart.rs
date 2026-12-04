//! Start the player by itself when the person signs in ("autoinicio"), per system: a `.desktop` file in the user's autostart folder
//! on Linux, the `Run` key of the user's registry on Windows. No administrator rights are needed on either.
use std::io;
use std::path::{Path, PathBuf};

pub const ENTRY_NAME: &str = "net.reelstore.player";

/// The text of the Linux autostart entry for `exe`.
pub fn desktop_entry(exe: &Path) -> String {
    let exe = exe.to_string_lossy();
    // The Exec line needs quotes (and escaped quotes/backslashes) when the path has spaces.
    let quoted = format!("\"{}\"", exe.replace('\\', "\\\\").replace('"', "\\\""));
    format!("[Desktop Entry]\nType=Application\nName=ReelStore\nComment=ReelStore player\nExec={quoted}\nIcon={ENTRY_NAME}\nStartupWMClass={ENTRY_NAME}\nX-GNOME-Autostart-enabled=true\nTerminal=false\n")
}

/// `~/.config/autostart` (honours `XDG_CONFIG_HOME`).
pub fn linux_autostart_dir() -> Option<PathBuf> {
    let base = std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from).filter(|p| p.is_absolute()).or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))?;
    Some(base.join("autostart"))
}

#[cfg(not(windows))]
pub fn set(enabled: bool, exe: &Path) -> io::Result<()> {
    let dir = linux_autostart_dir().ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "no home folder"))?;
    let file = dir.join(format!("{ENTRY_NAME}.desktop"));
    if enabled {
        std::fs::create_dir_all(&dir)?;
        std::fs::write(file, desktop_entry(exe))
    } else {
        match std::fs::remove_file(file) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        }
    }
}

#[cfg(not(windows))]
pub fn is_set() -> bool {
    linux_autostart_dir().is_some_and(|d| d.join(format!("{ENTRY_NAME}.desktop")).exists())
}

#[cfg(windows)]
const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";

#[cfg(windows)]
pub fn set(enabled: bool, exe: &Path) -> io::Result<()> {
    use std::process::Command;
    let status = if enabled {
        Command::new("reg").args(["add", RUN_KEY, "/v", "ReelStore", "/t", "REG_SZ", "/d", &format!("\"{}\"", exe.display()), "/f"]).status()?
    } else {
        // Deleting a value that is not there is not an error for us.
        let _ = Command::new("reg").args(["delete", RUN_KEY, "/v", "ReelStore", "/f"]).status();
        return Ok(());
    };
    if status.success() { Ok(()) } else { Err(io::Error::other("reg add failed")) }
}

#[cfg(windows)]
pub fn is_set() -> bool {
    std::process::Command::new("reg").args(["query", RUN_KEY, "/v", "ReelStore"]).output().map(|o| o.status.success()).unwrap_or(false)
}

#[cfg(all(test, not(windows)))]
mod tests {
    use super::*;

    #[test]
    fn the_entry_launches_the_program_and_survives_spaces() {
        let text = desktop_entry(Path::new("/opt/Reel Store/reelstore-player"));
        assert!(text.contains("Exec=\"/opt/Reel Store/reelstore-player\"\n"));
        assert!(text.starts_with("[Desktop Entry]\nType=Application\n"));
    }

    #[test]
    fn turns_on_and_off_in_the_users_folder() {
        let dir = std::env::temp_dir().join(format!("reelstore-autostart-{}", std::process::id()));
        std::env::set_var("XDG_CONFIG_HOME", &dir);
        assert!(!is_set());
        set(true, Path::new("/usr/bin/reelstore-player")).unwrap();
        assert!(is_set());
        assert!(std::fs::read_to_string(dir.join("autostart").join("net.reelstore.player.desktop")).unwrap().contains("Exec="));
        set(false, Path::new("/usr/bin/reelstore-player")).unwrap();
        assert!(!is_set());
        set(false, Path::new("/x")).unwrap(); // already off: fine
        let _ = std::fs::remove_dir_all(dir);
    }
}
