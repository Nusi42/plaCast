//! The outer container: a `UnityFS` bundle file, LZ4 in blocks, holding a few
//! named inner files (the serialized objects and their raw texture/mesh data).

use crate::read::Reader;
use crate::{ArtError, Result};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

/// A size no real bundle reaches: a damaged header must not ask for it.
const MAX_UNPACKED: u64 = 1 << 30;

const COMPRESSION_MASK: u32 = 0x3f;
const INFO_AT_END: u32 = 0x80;
const DATA_PADDED: u32 = 0x200;

struct Block {
    unpacked: usize,
    packed: usize,
    flags: u32,
}

pub struct Node {
    pub name: String,
    offset: usize,
    size: usize,
}

/// What the header says: where the blocks start and what they unpack to.
struct Directory {
    data_at: u64,
    blocks: Vec<Block>,
    nodes: Vec<Node>,
}

pub struct Bundle {
    pub nodes: Vec<Node>,
    data: Vec<u8>,
}

impl Bundle {
    pub fn open(path: &Path) -> Result<Self> {
        let mut file = File::open(path)?;
        let dir = directory(&mut file)?;
        let total: u64 = dir.blocks.iter().map(|b| b.unpacked as u64).sum();
        if total > MAX_UNPACKED {
            return Err(ArtError::Damaged("bundle size"));
        }
        file.seek(SeekFrom::Start(dir.data_at))?;
        let mut data = Vec::with_capacity(total as usize);
        for b in &dir.blocks {
            let mut packed = vec![0; b.packed];
            file.read_exact(&mut packed)?;
            data.extend_from_slice(&unpack(&packed, b.unpacked, b.flags)?);
        }
        Ok(Self { nodes: dir.nodes, data })
    }

    /// The bytes of the inner file `name` (names differ in case between the
    /// file and what points at it).
    pub fn file(&self, name: &str) -> Option<&[u8]> {
        let n = self.nodes.iter().find(|n| n.name.eq_ignore_ascii_case(name))?;
        self.data.get(n.offset..n.offset.checked_add(n.size)?)
    }
}

/// The inner file names of a bundle, off its header alone.
pub fn names(path: &Path) -> Result<Vec<String>> {
    Ok(directory(&mut File::open(path)?)?.nodes.into_iter().map(|n| n.name).collect())
}

fn unpack(packed: &[u8], unpacked: usize, flags: u32) -> Result<Vec<u8>> {
    match flags & COMPRESSION_MASK {
        0 => Ok(packed.to_vec()),
        2 | 3 => {
            lz4_flex::block::decompress(packed, unpacked).map_err(|_| ArtError::Damaged("block"))
        }
        _ => Err(ArtError::Unsupported("bundle compression")),
    }
}

fn directory(file: &mut File) -> Result<Directory> {
    let mut head = Vec::new();
    file.by_ref().take(256).read_to_end(&mut head)?;
    let mut r = Reader::big(&head);
    if r.cstr()? != "UnityFS" {
        return Err(ArtError::Unsupported("bundle kind"));
    }
    let version = r.u32()?;
    r.cstr()?;
    r.cstr()?;
    let size = r.u64()?;
    let (packed, unpacked, flags) = (r.u32()?, r.u32()?, r.u32()?);
    if version >= 7 {
        r.align(16);
    }
    if u64::from(packed) > size || u64::from(unpacked) > MAX_UNPACKED {
        return Err(ArtError::Damaged("bundle header"));
    }
    let head_end = r.pos() as u64;
    let at_end = flags & INFO_AT_END != 0;
    let info_at = if at_end { size - u64::from(packed) } else { head_end };
    let mut data_at = if at_end { head_end } else { head_end + u64::from(packed) };
    if flags & DATA_PADDED != 0 {
        data_at = data_at.next_multiple_of(16);
    }
    file.seek(SeekFrom::Start(info_at))?;
    let mut raw = vec![0; packed as usize];
    file.read_exact(&mut raw)?;
    let info = unpack(&raw, unpacked as usize, flags)?;
    let mut r = Reader::big(&info);
    r.skip(16)?;
    let count = r.count()?;
    let blocks = (0..count)
        .map(|_| {
            let (unpacked, packed) = (r.u32()? as usize, r.u32()? as usize);
            Ok(Block { unpacked, packed, flags: u32::from(r.u16()?) })
        })
        .collect::<Result<_>>()?;
    let count = r.count()?;
    let nodes = (0..count)
        .map(|_| {
            let (offset, size) = (r.u64()? as usize, r.u64()? as usize);
            r.u32()?;
            Ok(Node { offset, size, name: r.cstr()?.to_owned() })
        })
        .collect::<Result<_>>()?;
    Ok(Directory { data_at, blocks, nodes })
}
