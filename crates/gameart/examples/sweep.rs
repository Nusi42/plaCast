//! Reads every model and scene of this PC's game files, and says which ones
//! fail and how long the reads took. Run it after a game update:
//!
//!     cargo run --release -p gameart --example sweep -- <game build folder>
//!
//! Without a folder it looks where the launcher installs the game.

use std::collections::BTreeMap;
use std::time::Instant;

fn main() {
    let build = std::env::args()
        .nth(1)
        .map(Into::into)
        .or_else(gameart::find_game)
        .expect("a game build folder");
    let saved = std::env::temp_dir().join("placast-sweep.json");
    let library = gameart::Library::open(&build, &saved).expect("the game's files");
    let mut failed: BTreeMap<String, usize> = BTreeMap::new();
    let (mut read, mut slowest, start) = (0usize, (0u128, String::new()), Instant::now());
    let mut fail =
        |what: &str, e: gameart::ArtError| *failed.entry(format!("{what}: {e}")).or_default() += 1;
    let scenes: Vec<&str> = library.starting(&gameart::showcase().scene_prefix).collect();
    for scene in &scenes {
        if let Err(e) = gameart::scene(&library, scene) {
            fail("scene", e);
        }
    }
    let bundles: Vec<&str> = library.models().collect();
    for bundle in &bundles {
        let prefabs = match gameart::prefabs(&library, bundle) {
            Ok(p) => p,
            Err(e) => {
                fail("bundle", e);
                continue;
            }
        };
        for prefab in prefabs {
            let one = Instant::now();
            match gameart::champion_in(&library, bundle, &prefab) {
                Ok(_) => read += 1,
                Err(e) => fail("model", e),
            }
            let took = one.elapsed().as_millis();
            if took > slowest.0 {
                slowest = (took, prefab);
            }
        }
    }
    println!(
        "{} scenes, {} bundles, {read} models read in {:?}",
        scenes.len(),
        bundles.len(),
        start.elapsed()
    );
    println!("slowest: {} ms", slowest.0);
    for (why, count) in failed {
        println!("{count:5}  {why}");
    }
}
