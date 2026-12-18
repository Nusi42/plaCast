//! Writes the pack of one model or scene of this PC's game to a file, the
//! bytes the app hands its page. For looking at the page without the app:
//!
//!     cargo run --release -p gameart --example pack -- model <bundle> <out>
//!     cargo run --release -p gameart --example pack -- scene <name> <out>
//!
//! The file is the game's own content: keep it out of the repository.

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [kind, name, out] = &args[..] else {
        eprintln!("usage: pack model|scene <name> <out>");
        std::process::exit(2);
    };
    let build = gameart::find_game().expect("the game is installed");
    let saved = std::env::temp_dir().join("placast-files.json");
    let library = gameart::Library::open(&build, &saved).expect("the game's files");
    let pack = if kind == "scene" {
        gameart::scene(&library, name)
    } else {
        let first = gameart::prefabs(&library, name).expect("the bundle").into_iter().next();
        gameart::champion_in(&library, name, &first.expect("a model in the bundle"))
    };
    std::fs::write(out, pack.expect("readable").into_bytes()).expect("written");
}
