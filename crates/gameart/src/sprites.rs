//! Flat pictures: the sprites of one bundle file, cut out of the sheets
//! (atlases) they are packed on.

use crate::bundle::Bundle;
use crate::objects::{class, ObjectFile};
use crate::value::Value;
use crate::{ArtError, Result};
use std::collections::HashMap;
use std::path::Path;

/// One picture, rows from the top, 4 bytes (r g b a) a pixel.
pub struct Sprite {
    /// What the game files it under (`UI/Folder/Name`).
    pub path: String,
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

/// A sheet, as stored: rows from the bottom.
struct Sheet {
    width: usize,
    height: usize,
    rgba: Vec<u8>,
}

/// Where a sprite lies on its sheet.
struct Place {
    sheet: i64,
    /// x, y (from the bottom), width, height.
    rect: [f32; 4],
    settings: u32,
}

const PACKED: u32 = 1;

/// The sprites of the bundle `file` whose path `wanted` names. One that cannot
/// be read is left out and said in the log; the others still count.
pub fn sprites(file: &Path, wanted: impl Fn(&str) -> bool) -> Result<Vec<Sprite>> {
    let bundle = Bundle::open(file)?;
    let mut out = Vec::new();
    for node in &bundle.nodes {
        let name = node.name.to_ascii_lowercase();
        if name.ends_with(".ress") || name.ends_with(".resource") {
            continue;
        }
        let data = bundle.file(&node.name).ok_or(ArtError::Damaged("bundle"))?;
        let objects = ObjectFile::parse(data)?;
        let read = |id: i64| objects.read(data, id);
        let mut sheets: HashMap<i64, Option<Sheet>> = HashMap::new();
        let mut atlases: HashMap<i64, Value> = HashMap::new();
        for id in objects.all(class::ASSET_BUNDLE) {
            let held = read(id)?;
            for (path, at) in held.at("m_Container").entries().filter(|(p, _)| wanted(p)) {
                let to = at.at("asset");
                let id = to.at("m_PathID").int();
                if to.at("m_FileID").int() != 0 || objects.class_of(id) != Some(class::SPRITE) {
                    continue;
                }
                let made = (|| -> Result<Sprite> {
                    let place = place(&read(id)?, &mut atlases, &read)?;
                    let sheet = sheets.entry(place.sheet).or_insert_with(|| {
                        let made = read(place.sheet).and_then(|t| sheet(&bundle, &t));
                        made.inspect_err(|e| log::debug!("sheet of {path}: {e}")).ok()
                    });
                    let sheet = sheet.as_ref().ok_or(ArtError::Missing("sheet"))?;
                    cut(sheet, &place, path)
                })();
                match made {
                    Ok(s) => out.push(s),
                    Err(e) => log::debug!("sprite {path}: {e}"),
                }
            }
        }
    }
    Ok(out)
}

/// A pointer to an object of the same file; 0 for none.
fn local(to: &Value) -> i64 {
    if to.at("m_FileID").int() == 0 {
        to.at("m_PathID").int()
    } else {
        0
    }
}

fn place(
    sprite: &Value,
    atlases: &mut HashMap<i64, Value>,
    read: &impl Fn(i64) -> Result<Value>,
) -> Result<Place> {
    let of = |d: &Value| Place {
        sheet: local(d.at("texture")),
        rect: d.at("textureRect").vector(),
        settings: d.at("settingsRaw").int() as u32,
    };
    let atlas = local(sprite.at("m_SpriteAtlas"));
    if atlas == 0 {
        return Ok(of(sprite.at("m_RD")));
    }
    if let std::collections::hash_map::Entry::Vacant(e) = atlases.entry(atlas) {
        e.insert(read(atlas)?);
    }
    let key = key_of(sprite.at("m_RenderDataKey"));
    let entries = atlases[&atlas].at("m_RenderDataMap").list().iter();
    entries
        .filter_map(|v| match v {
            Value::Pair(p) if key_of(&p.0) == key => Some(of(&p.1)),
            _ => None,
        })
        .next()
        .ok_or(ArtError::Missing("place on the sheet"))
}

/// The key a sheet files a sprite under: a 128-bit id and a number.
fn key_of(key: &Value) -> ([i64; 4], i64) {
    let Value::Pair(p) = key else { return Default::default() };
    let mut id = [0; 4];
    if let Value::Map(m) = &p.0 {
        for (o, (_, v)) in id.iter_mut().zip(m) {
            *o = v.int();
        }
    }
    (id, p.1.int())
}

fn sheet(bundle: &Bundle, t: &Value) -> Result<Sheet> {
    let (width, height) = (t.at("m_Width").int() as usize, t.at("m_Height").int() as usize);
    if width == 0 || height == 0 || width.max(height) > 8192 {
        return Err(ArtError::Unsupported("texture size"));
    }
    let own = t.at("image data").bytes();
    let data = if own.is_empty() {
        let stream = t.at("m_StreamData");
        let name = stream.at("path").text().rsplit('/').next().unwrap_or_default();
        let (at, size) = (stream.at("offset").int() as usize, stream.at("size").int() as usize);
        let end = at.checked_add(size).ok_or(ArtError::Damaged("raw data"))?;
        let raw = bundle.file(name).ok_or(ArtError::Missing("raw data"))?;
        raw.get(at..end).ok_or(ArtError::Damaged("raw data"))?
    } else {
        own
    };
    let plain =
        |bytes: usize| data.get(..width * height * bytes).ok_or(ArtError::Damaged("texture"));
    let format = t.at("m_TextureFormat").int();
    let rgba = match format {
        3 => plain(3)?.as_chunks::<3>().0.iter().flat_map(|p| [p[0], p[1], p[2], 255]).collect(),
        4 => plain(4)?.to_vec(),
        10 | 12 | 25 | 28 | 29 => {
            let mut pixels = vec![0u32; width * height];
            let decode = match format {
                10 => texture2ddecoder::decode_bc1,
                12 => texture2ddecoder::decode_bc3,
                25 => texture2ddecoder::decode_bc7,
                _ => texture2ddecoder::decode_unity_crunch,
            };
            decode(data, width, height, &mut pixels).map_err(|_| ArtError::Damaged("texture"))?;
            let bgra = pixels.iter().map(|p| p.to_le_bytes());
            bgra.flat_map(|[b, g, r, a]| [r, g, b, a]).collect()
        }
        _ => return Err(ArtError::Unsupported("texture format")),
    };
    Ok(Sheet { width, height, rgba })
}

fn cut(sheet: &Sheet, place: &Place, path: &str) -> Result<Sprite> {
    // Bits 2 to 5: how the packer turned it.
    if place.settings & PACKED != 0 && (place.settings >> 2) & 0xf != 0 {
        return Err(ArtError::Unsupported("turned sprite"));
    }
    let [x, y, w, h] = place.rect;
    let (left, right) = (x.floor() as usize, (x + w).ceil() as usize);
    let (low, high) = (y.floor() as usize, (y + h).ceil() as usize);
    let (right, high) = (right.min(sheet.width), high.min(sheet.height));
    if left >= right || low >= high {
        return Err(ArtError::Damaged("place on the sheet"));
    }
    let row = |y: usize| &sheet.rgba[(y * sheet.width + left) * 4..(y * sheet.width + right) * 4];
    Ok(Sprite {
        path: path.to_owned(),
        width: (right - left) as u32,
        height: (high - low) as u32,
        rgba: (low..high).rev().flat_map(row).copied().collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn place(rect: [f32; 4], settings: u32) -> Place {
        Place { sheet: 1, rect, settings }
    }

    #[test]
    fn a_sprite_is_cut_from_the_bottom_up() {
        // Two columns, three rows; the red channel counts the pixels as stored.
        let rgba = (0..6u8).flat_map(|n| [n, 0, 0, 255]).collect();
        let sheet = Sheet { width: 2, height: 3, rgba };
        let s = cut(&sheet, &place([1.0, 0.2, 1.0, 1.5], 0), "UI/a").unwrap();
        let red: Vec<u8> = s.rgba.iter().step_by(4).copied().collect();
        assert_eq!((s.width, s.height, red), (1, 2, vec![3, 1]));
        assert!(cut(&sheet, &place([5.0, 0.0, 1.0, 1.0], 0), "UI/a").is_err());
        assert!(cut(&sheet, &place([0.0, 0.0, 1.0, 1.0], PACKED | 1 << 2), "UI/a").is_err());
    }
}
