fn main() {
    // The installer carries the third-party notices, which only a release
    // generates (scripts/gen-third-party-notices.mjs). Every other build gets
    // an empty stand-in, so that it links; the release refuses an empty one.
    let notices = std::path::Path::new("resources/THIRD_PARTY_NOTICES.txt");
    if !notices.exists() {
        std::fs::create_dir_all("resources").expect("resources folder");
        std::fs::write(notices, "").expect("notices stand-in");
    }
    tauri_build::build();
}
