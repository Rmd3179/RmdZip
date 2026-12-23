use std::path::Path;

/// Copy the platform-appropriate 7-Zip engine binary into `resources/engine`
/// (or `resources/engine.exe` on Windows) so that `tauri.conf.json` can bundle
/// a single, stable resource path for both platforms.
fn main() {
    let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR");
    let resources = Path::new(&manifest_dir).join("resources");
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();

    let (src, dst_name) = if target_os == "windows" {
        (resources.join("7z.exe"), "engine.exe")
    } else {
        (resources.join("7zz"), "engine")
    };

    let dst = resources.join(dst_name);
    if src.exists() {
        if let Err(e) = std::fs::copy(&src, &dst) {
            eprintln!("warning: could not stage engine binary ({src:?} -> {dst:?}): {e}");
        }
    } else {
        eprintln!("warning: engine binary missing at {src:?}; the app will fail at runtime");
    }

    tauri_build::build()
}
