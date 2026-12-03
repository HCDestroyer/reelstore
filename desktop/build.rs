// Windows only: embeds the icon and the product details in the .exe, so Explorer, shortcuts, the taskbar and Alt+Tab show the logo
// (the window icon alone only covers the running window). A failure here must not stop the build: the program works without it.
fn main() {
    println!("cargo:rerun-if-changed=assets/reelstore.ico");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        embed();
    }
}

#[cfg(windows)]
fn embed() {
    let mut res = winresource::WindowsResource::new();
    res.set_icon("assets/reelstore.ico");
    res.set("ProductName", "ReelStore");
    res.set("FileDescription", "ReelStore player");
    res.set("InternalName", "reelstore-player");
    if let Err(e) = res.compile() {
        println!("cargo:warning=could not embed the Windows icon: {e}");
    }
}

#[cfg(not(windows))]
fn embed() {}
