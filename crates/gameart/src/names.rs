//! The characters' names in the player's language, and which models and scene
//! are theirs. The client keeps the game data its server sends in Unity's data
//! folder of this Windows user (`%LOCALAPPDATA%Low/<company>/<product>`);
//! `names` and `looks` of `showcase.json` say where in it and how they are
//! keyed. So a character the game adds is known without a new version of this
//! crate. Read the moment they are asked for, held in memory, never written
//! anywhere. Where any of it is missing or in a shape this does not know,
//! there are none and the list shows bundles.

use crate::showcase::showcase;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// Type id → name, from the client's newest copy of the game data.
pub fn names(build: &Path) -> HashMap<u32, String> {
    game_data(build).map(|data| read_names(&data)).unwrap_or_default()
}

/// How a character looks by default: the model of each form, in order, and
/// the scene she stands in where it is not her faction's.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LookOf {
    pub models: Vec<String>,
    pub scene: Option<String>,
}

/// Type id → looks, from the client's newest copy of the game data.
pub fn looks(build: &Path) -> HashMap<u32, LookOf> {
    game_data(build).map(|data| read_looks(&data)).unwrap_or_default()
}

/// The client's newest copy of the game data, unpacked.
fn game_data(build: &Path) -> Option<Vec<u8>> {
    let file = newest(&company_folder(build)?)?;
    let data = std::fs::read(&file).ok().and_then(|raw| unpack(&raw));
    if data.is_none() {
        log::warn!("game data: {} is in a shape this does not read", file.display());
    }
    data
}

/// The type id a model's bundle is filed under: after `idMark`
/// (`0001_model_id100` → 100), else its last part where that is a number
/// (`0076_model_470` → 470).
pub fn type_id(bundle: &str) -> Option<u32> {
    if let Some((_, after)) = bundle.rsplit_once(&showcase().names.id_mark) {
        let digits = after.bytes().take_while(u8::is_ascii_digit).count();
        if digits > 0 {
            return after[..digits].parse().ok();
        }
    }
    let (_, last) = bundle.rsplit_once('_')?;
    last.bytes().all(|b| b.is_ascii_digit()).then(|| last.parse().ok())?
}

/// Unity's folder for the company's games: `app.info` beside the program
/// names the company on its first line. Its second line, the product, is not
/// always the folder's name (Unity's own spelling of it may differ).
fn company_folder(build: &Path) -> Option<PathBuf> {
    let info = std::fs::read_dir(build)
        .ok()?
        .flatten()
        .map(|e| e.path().join("app.info"))
        .find(|p| p.is_file())?;
    let info = std::fs::read_to_string(info).ok()?;
    let company = info.lines().next()?.replace(['<', '>', ':', '"', '/', '\\', '|', '?', '*'], "_");
    let local = PathBuf::from(std::env::var_os("LOCALAPPDATA")?);
    Some(local.parent()?.join("LocalLow").join(company))
}

/// The file changed last in `<company>/<any product>/<folder>/<any version>/`.
fn newest(company: &Path) -> Option<PathBuf> {
    let folder = &showcase().names.folder;
    let inside =
        |p: PathBuf| std::fs::read_dir(p).into_iter().flatten().flatten().map(|e| e.path());
    inside(company.to_owned())
        .flat_map(|product| inside(product.join(folder)))
        .flat_map(inside)
        .filter_map(|f| Some((f.metadata().ok().filter(|m| m.is_file())?.modified().ok()?, f)))
        .max()
        .map(|(_, f)| f)
}

/// MessagePack for C#'s `Lz4BlockArray`: an array of an extension of type 98
/// holding each block's unpacked length, then the blocks as LZ4 binaries.
fn unpack(raw: &[u8]) -> Option<Vec<u8>> {
    let mut at = Cursor(raw);
    let blocks = at.array()?.checked_sub(1)?;
    let (kind, lengths) = at.ext()?;
    if kind != 98 {
        return None;
    }
    let mut lens = Cursor(lengths);
    let mut sizes = Vec::with_capacity(blocks);
    for _ in 0..blocks {
        sizes.push(lens.uint()?);
    }
    let mut out = vec![0; sizes.iter().sum()];
    let mut o = 0;
    for size in sizes {
        let block = at.bin()?;
        let made = lz4_flex::block::decompress_into(block, out.get_mut(o..o + size)?).ok()?;
        if made != size {
            return None;
        }
        o += size;
    }
    Some(out)
}

/// Every `<key><id><keyEnd>` string followed by a string: id → that string.
/// A scan rather than a read of the whole tree: only the names are wanted,
/// and the tree's shape is the game's to change.
fn read_names(data: &[u8]) -> HashMap<u32, String> {
    let keys = &showcase().names;
    let (key, end) = (keys.key.as_bytes(), keys.key_end.as_bytes());
    let mut names = HashMap::new();
    let mut from = 0;
    while let Some(found) = find(&data[from..], key) {
        let at = from + found + key.len();
        from = at;
        let digits = data[at..].iter().take_while(|b| b.is_ascii_digit()).count();
        let Some(id) =
            std::str::from_utf8(&data[at..at + digits]).ok().and_then(|d| d.parse().ok())
        else {
            continue;
        };
        if !data[at + digits..].starts_with(end) {
            continue;
        }
        let mut value = Cursor(&data[at + digits + end.len()..]);
        if let Some(name) = value.str().filter(|n| !n.is_empty()) {
            names.entry(id).or_insert_with(|| name.to_owned());
        }
    }
    names
}

/// A character's record starts with her name's key; the looks that follow, up
/// to the next name's key, are hers. A scan, like `read_names`. Her higher
/// ranks repeat her id: the first record with a model counts.
fn read_looks(data: &[u8]) -> HashMap<u32, LookOf> {
    let (named, keys) = (&showcase().names, &showcase().looks);
    // A short MessagePack string: its length in the first byte, then itself.
    let short = |s: &str| [&[0xa0 | s.len() as u8], s.as_bytes()].concat();
    let (skins, model, scene) = (short(&keys.skins), short(&keys.model), short(&keys.scene));
    let key = named.key.as_bytes();
    let mut looks: HashMap<u32, LookOf> = HashMap::new();
    let mut of: Option<(u32, LookOf)> = None;
    let mut keep = |of: Option<(u32, LookOf)>| {
        if let Some((id, look)) = of.filter(|(_, l)| !l.models.is_empty()) {
            looks.entry(id).or_insert(look);
        }
    };
    // Only the first look of a form is her default one.
    let (mut wants_model, mut wants_scene) = (false, false);
    let text = |at: usize| Cursor(&data[at..]).str().map(str::to_owned);
    for at in 0..data.len() {
        let here = &data[at..];
        if here[0] == key[0] && here.starts_with(key) {
            let digits = &here[key.len()..];
            let n = digits.iter().take_while(|b| b.is_ascii_digit()).count();
            keep(of.take());
            of = std::str::from_utf8(&digits[..n])
                .ok()
                .filter(|_| digits[n..].starts_with(named.key_end.as_bytes()))
                .and_then(|d| Some((d.parse().ok()?, LookOf::default())));
            (wants_model, wants_scene) = (false, false);
        }
        let Some((_, look)) = of.as_mut() else { continue };
        if here.starts_with(&skins) {
            (wants_model, wants_scene) = (true, true);
        } else if wants_model && here.starts_with(&model) {
            look.models.extend(text(at + model.len()));
            wants_model = false;
        } else if wants_scene && here.starts_with(&scene) {
            look.scene = look.scene.take().or_else(|| text(at + scene.len()));
            wants_scene = false;
        }
    }
    keep(of);
    looks
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

/// Just enough MessagePack to walk the outer array and read a string.
struct Cursor<'a>(&'a [u8]);

impl<'a> Cursor<'a> {
    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let (head, rest) = (self.0.get(..n)?, self.0.get(n..)?);
        self.0 = rest;
        Some(head)
    }
    fn be(&mut self, n: usize) -> Option<usize> {
        Some(self.take(n)?.iter().fold(0, |v, &b| (v << 8) | b as usize))
    }
    fn byte(&mut self) -> Option<u8> {
        Some(self.take(1)?[0])
    }
    fn array(&mut self) -> Option<usize> {
        match self.byte()? {
            b @ 0x90..=0x9f => Some((b & 15) as usize),
            0xdc => self.be(2),
            0xdd => self.be(4),
            _ => None,
        }
    }
    fn ext(&mut self) -> Option<(i8, &'a [u8])> {
        let n = match self.byte()? {
            0xc7 => self.be(1)?,
            0xc8 => self.be(2)?,
            0xc9 => self.be(4)?,
            b @ 0xd4..=0xd8 => 1 << (b - 0xd4),
            _ => return None,
        };
        Some((self.byte()? as i8, self.take(n)?))
    }
    fn uint(&mut self) -> Option<usize> {
        match self.byte()? {
            b @ 0..=0x7f => Some(b as usize),
            0xcc | 0xd0 => self.be(1),
            0xcd | 0xd1 => self.be(2),
            0xce | 0xd2 => self.be(4),
            _ => None,
        }
    }
    fn bin(&mut self) -> Option<&'a [u8]> {
        let n = match self.byte()? {
            0xc4 => self.be(1)?,
            0xc5 => self.be(2)?,
            0xc6 => self.be(4)?,
            _ => return None,
        };
        self.take(n)
    }
    fn str(&mut self) -> Option<&'a str> {
        let n = match self.byte()? {
            b @ 0xa0..=0xbf => (b & 31) as usize,
            0xd9 => self.be(1)?,
            0xda => self.be(2)?,
            0xdb => self.be(4)?,
            _ => return None,
        };
        std::str::from_utf8(self.take(n)?).ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn str(s: &str) -> Vec<u8> {
        let mut v = vec![0xd9, s.len() as u8];
        v.extend_from_slice(s.as_bytes());
        v
    }

    /// A made-up map: two names, a key of another kind, a key whose value is
    /// no string. Then packed the way the client stores it, in two blocks.
    #[test]
    fn names_are_read_from_the_packed_game_data() {
        let k = &showcase().names;
        let key = |id: &str| format!("{}{id}{}", k.key, k.key_end);
        let mut data = vec![0x84];
        for part in [str(&key("100")), str("Alpha"), str("other?id=7"), str("Beta")] {
            data.extend(part);
        }
        data.extend(str(&key("200")));
        data.push(0x05);
        data.extend(str(&key("300")));
        data.extend(str("Gamma"));
        let (a, b) = data.split_at(data.len() / 2);
        let mut raw = vec![0x93];
        let lens = [a.len() as u8, b.len() as u8];
        raw.extend([0xc7, 2, 98, lens[0], lens[1]]);
        for block in [a, b] {
            let packed = lz4_flex::block::compress(block);
            raw.extend([0xc5, (packed.len() >> 8) as u8, packed.len() as u8]);
            raw.extend(packed);
        }
        let names = read_names(&unpack(&raw).expect("unpacks"));
        assert_eq!(names.len(), 2);
        assert_eq!(names[&100], "Alpha");
        assert_eq!(names[&300], "Gamma");
    }

    /// Two made-up characters: one with two forms, a second skin that does
    /// not count and a scene of her own, one with neither. A name's key
    /// outside a record brings no looks, a higher rank changes none.
    #[test]
    fn looks_are_read_from_the_records() {
        let (n, k) = (&showcase().names, &showcase().looks);
        let key = |s: &str| [&[0xa0 | s.len() as u8], s.as_bytes()].concat();
        let name = |id: &str| str(&format!("{}{id}{}", n.key, n.key_end));
        let skin = |model: &str, scene: Option<&str>| {
            let scene = scene.map_or(vec![0xc0], str);
            [key(&k.model), str(model), key(&k.scene), scene].concat()
        };
        let form = |skins: &[Vec<u8>]| [key(&k.skins), vec![0x81], skins.concat()].concat();
        let data = [
            name("100"),
            str("Alpha"),
            name("100"),
            form(&[skin("1_a", None), skin("1_a_red", Some("Ball"))]),
            form(&[skin("1_b", Some("Hall"))]),
            name("100"),
            form(&[skin("other", None)]),
            name("200"),
            form(&[skin("2", None)]),
        ]
        .concat();
        let looks = read_looks(&data);
        assert_eq!(looks.len(), 2);
        assert_eq!(looks[&100].models, ["1_a", "1_b"]);
        assert_eq!(looks[&100].scene.as_deref(), Some("Hall"));
        assert_eq!(looks[&200], LookOf { models: vec!["2".into()], scene: None });
    }

    #[test]
    fn a_bundle_names_its_type_id() {
        assert_eq!(type_id("0001_model_id100"), Some(100));
        assert_eq!(type_id("0001_model_id100_skin"), Some(100));
        assert_eq!(type_id("0076_model_470"), Some(470));
        assert_eq!(type_id("0001_model"), None);
        assert_eq!(type_id("0001_model_res"), None);
    }
}
