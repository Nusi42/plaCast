//! Embeds `showcase.json` without its notes: a key that starts with one `_`
//! says what an entry is for, and no program ships it.

use serde_json::Value;

fn main() {
    println!("cargo:rerun-if-changed=showcase.json");
    let text = std::fs::read_to_string("showcase.json").expect("showcase.json is beside this");
    let mut words: Value = serde_json::from_str(&text).expect("showcase.json is JSON");
    strip(&mut words);
    let out = std::env::var("OUT_DIR").expect("cargo names it");
    let out = std::path::Path::new(&out).join("showcase.json");
    std::fs::write(out, words.to_string()).expect("the build folder can be written");
}

fn strip(value: &mut Value) {
    match value {
        Value::Object(map) => {
            map.retain(|key, _| !key.starts_with('_') || key.starts_with("__"));
            map.values_mut().for_each(strip);
        }
        Value::Array(items) => items.iter_mut().for_each(strip),
        _ => {}
    }
}
