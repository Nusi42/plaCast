//! A serialized file: a table of objects, each of a type the file describes,
//! and the other files its objects point into.

use crate::read::Reader;
use crate::value::{self, TypeNode, Value};
use crate::{ArtError, Result};
use std::collections::HashMap;

/// Unity's own class numbers, the ones read here.
pub mod class {
    pub const GAME_OBJECT: i32 = 1;
    pub const TRANSFORM: i32 = 4;
    pub const CAMERA: i32 = 20;
    pub const MESH_RENDERER: i32 = 23;
    pub const MESH_FILTER: i32 = 33;
    pub const ANIMATOR: i32 = 95;
    pub const RENDER_SETTINGS: i32 = 104;
    pub const LIGHT: i32 = 108;
    pub const SCRIPT: i32 = 114;
    pub const SKINNED_MESH_RENDERER: i32 = 137;
    pub const ASSET_BUNDLE: i32 = 142;
    pub const PARTICLE_SYSTEM: i32 = 198;
    pub const PARTICLE_SYSTEM_RENDERER: i32 = 199;
    pub const SPRITE: i32 = 213;
    pub const RECT_TRANSFORM: i32 = 224;
}

struct Entry {
    at: usize,
    size: usize,
    kind: usize,
}

pub struct ObjectFile {
    types: Vec<(i32, Option<TypeNode>)>,
    entries: HashMap<i64, Entry>,
    /// What file `n` of a pointer names (1-based there), as inner file names.
    pub externals: Vec<String>,
}

impl ObjectFile {
    pub fn parse(data: &[u8]) -> Result<Self> {
        let mut r = Reader::big(data);
        r.skip(8)?;
        let version = r.u32()?;
        // The 64-bit header; every client since 2020 writes it.
        if version < 22 {
            return Err(ArtError::Unsupported("object file version"));
        }
        r.skip(4)?;
        if r.u32()? >> 24 != 0 {
            return Err(ArtError::Unsupported("byte order"));
        }
        r.skip(4 + 8)?;
        let data_at = r.u64()? as usize;
        r.skip(8)?;
        let start = r.pos();
        let mut r = Reader::little(data);
        r.skip(start)?;
        r.cstr()?;
        r.u32()?;
        let described = r.u8()? != 0;
        let count = r.count()?;
        let mut types = Vec::with_capacity(count);
        for _ in 0..count {
            let class = r.u32()? as i32;
            r.skip(1 + 2)?;
            if class == class::SCRIPT {
                r.skip(16)?;
            }
            r.skip(16)?;
            let layout = if described {
                let tree = value::type_tree(&mut r)?;
                let uses = r.count()?;
                r.skip(uses * 4)?;
                Some(tree)
            } else {
                None
            };
            types.push((class, layout));
        }
        let count = r.count()?;
        let mut entries = HashMap::with_capacity(count);
        for _ in 0..count {
            r.align(4);
            let id = r.i64()?;
            let at = data_at
                .checked_add(r.u64()? as usize)
                .ok_or(ArtError::Damaged("object position"))?;
            let (size, kind) = (r.u32()? as usize, r.u32()? as usize);
            entries.insert(id, Entry { at, size, kind });
        }
        let count = r.count()?;
        for _ in 0..count {
            r.u32()?;
            r.align(4);
            r.i64()?;
        }
        let count = r.count()?;
        let externals = (0..count)
            .map(|_| {
                r.cstr()?;
                r.skip(16 + 4)?;
                let path = r.cstr()?;
                Ok(path.rsplit('/').next().unwrap_or(path).to_ascii_lowercase())
            })
            .collect::<Result<_>>()?;
        Ok(Self { types, entries, externals })
    }

    pub fn class_of(&self, id: i64) -> Option<i32> {
        self.types.get(self.entries.get(&id)?.kind).map(|t| t.0)
    }

    /// The ids of every object of `class`, in a steady order.
    pub fn all(&self, class: i32) -> Vec<i64> {
        let mut ids: Vec<i64> =
            self.entries.keys().copied().filter(|id| self.class_of(*id) == Some(class)).collect();
        ids.sort_unstable();
        ids
    }

    pub fn read(&self, data: &[u8], id: i64) -> Result<Value> {
        let e = self.entries.get(&id).ok_or(ArtError::Missing("object"))?;
        let layout = self.types.get(e.kind).and_then(|t| t.1.as_ref());
        let layout = layout.ok_or(ArtError::Unsupported("file without type layouts"))?;
        let end = e.at.checked_add(e.size).ok_or(ArtError::Damaged("object"))?;
        let raw = data.get(e.at..end).ok_or(ArtError::Damaged("object"))?;
        value::read(layout, &mut Reader::little(raw))
    }
}
