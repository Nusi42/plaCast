//! Writes the sprites of one bundle as raw pixels, to compare them with
//! another reader's:
//!
//!     cargo run --release -p gameart --example sprites -- <bundle> <folder>
//!
//! The files are the game's own content: keep them out of the repository.

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [name, out] = &args[..] else {
        eprintln!("usage: sprites <bundle> <folder>");
        std::process::exit(2);
    };
    let build = gameart::find_game().expect("the game is installed");
    let name = name.to_ascii_lowercase();
    let started = std::time::Instant::now();
    let files = gameart::bundle_files(&build, |n| n == name);
    let file = files.get(&name).expect("the bundle");
    println!("found in {:?}: {}", started.elapsed(), file.display());
    let started = std::time::Instant::now();
    let all = gameart::sprites(file, |_| true).expect("readable");
    println!("{} sprites in {:?}", all.len(), started.elapsed());
    for s in all {
        let to = format!("{out}/{}.{}x{}.rgba", s.path.replace('/', "~"), s.width, s.height);
        std::fs::write(to, s.rgba).expect("written");
    }
}
