//! Where the launcher puts the game on this PC.

use crate::showcase::showcase;
use std::path::{Path, PathBuf};

/// The game's build folder (the one holding its program), where the launcher
/// installs it for this Windows user. None where it is not there.
pub fn find_game() -> Option<PathBuf> {
    let local = std::env::var_os("LOCALAPPDATA")?;
    let install = &showcase().install;
    let apps = Path::new(&local).join(&install.launcher).join(&install.apps);
    // An unreadable entry must not end the search: a second one may be it.
    std::fs::read_dir(apps)
        .ok()?
        .flatten()
        .map(|e| e.path().join(&install.build))
        .find(|b| is_game(b))
}

/// Whether `build` holds the game's program.
pub fn is_game(build: &Path) -> bool {
    build.join(&showcase().install.exe).is_file()
}
