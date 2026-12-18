//! Mesh data: vertex channels interleaved in streams, in a dozen number
//! formats, taken apart into plain lists.

use crate::library::{Obj, Session};
use crate::math::{self, Mat};
use crate::value::Value;
use crate::{ArtError, Result};
use std::ops::Range;

#[derive(Default)]
pub struct Mesh {
    pub positions: Vec<[f32; 3]>,
    pub normals: Vec<[f32; 3]>,
    pub colors: Vec<[f32; 4]>,
    pub uv: Vec<[f32; 2]>,
    pub uv2: Vec<[f32; 2]>,
    pub uv3: Vec<[f32; 2]>,
    pub uv4: Vec<[f32; 2]>,
    pub weights: Vec<[f32; 4]>,
    pub bones: Vec<[u16; 4]>,
    pub bind: Vec<Mat>,
    /// One triangle list per submesh.
    pub parts: Vec<Vec<u32>>,
}

/// Where each vertex attribute sits in `m_Channels`.
mod channel {
    pub const POSITION: usize = 0;
    pub const NORMAL: usize = 1;
    pub const COLOR: usize = 3;
    pub const UV: usize = 4;
    pub const UV2: usize = 5;
    pub const UV3: usize = 6;
    pub const UV4: usize = 7;
    pub const WEIGHTS: usize = 12;
    pub const BONES: usize = 13;
}

const TRIANGLES: i64 = 0;
/// The most numbers a squeezed list may hold in no bits at all: all the same.
const MAX_STILL: usize = 1 << 20;

/// Bytes of one number in vertex format `f`.
fn width(f: i64) -> Result<usize> {
    Ok(match f {
        0 | 10 | 11 => 4,
        1 | 4 | 5 | 8 | 9 => 2,
        2 | 3 | 6 | 7 => 1,
        _ => return Err(ArtError::Unsupported("vertex format")),
    })
}

fn number(f: i64, b: &[u8]) -> f32 {
    let two = || [b[0], b[1]];
    let four = || [b[0], b[1], b[2], b[3]];
    match f {
        0 => f32::from_le_bytes(four()),
        1 => half(u16::from_le_bytes(two())),
        2 => f32::from(b[0]) / 255.0,
        3 => (f32::from(b[0] as i8) / 127.0).max(-1.0),
        4 => f32::from(u16::from_le_bytes(two())) / 65535.0,
        5 => (f32::from(i16::from_le_bytes(two())) / 32767.0).max(-1.0),
        6 => f32::from(b[0]),
        7 => f32::from(b[0] as i8),
        8 => f32::from(u16::from_le_bytes(two())),
        9 => f32::from(i16::from_le_bytes(two())),
        10 => u32::from_le_bytes(four()) as f32,
        _ => i32::from_le_bytes(four()) as f32,
    }
}

fn half(h: u16) -> f32 {
    let sign = if h >> 15 == 1 { -1.0 } else { 1.0 };
    let (exp, frac) = (i32::from(h >> 10 & 0x1f), f32::from(h & 0x3ff));
    sign * match exp {
        0 => frac * 2f32.powi(-24),
        31 => 0.0,
        _ => (1.0 + frac / 1024.0) * 2f32.powi(exp - 15),
    }
}

/// One triangle list per submesh, over `count` vertices.
fn parts(m: &Value, indices: &[u32], count: usize) -> Result<Vec<Vec<u32>>> {
    let wide = m.at("m_IndexFormat").int() == 1;
    m.at("m_SubMeshes")
        .list()
        .iter()
        .map(|s| {
            if s.at("topology").int() != TRIANGLES {
                return Ok(Vec::new());
            }
            let from = s.at("firstByte").int() as usize / if wide { 4 } else { 2 };
            let len = s.at("indexCount").int() as usize;
            let base = s.at("baseVertex").int() as u32;
            let list = indices.get(from..from + len).ok_or(ArtError::Damaged("mesh"))?;
            let list: Vec<u32> = list.iter().map(|i| i.wrapping_add(base)).collect();
            if list.iter().any(|i| *i as usize >= count) {
                return Err(ArtError::Damaged("mesh"));
            }
            Ok(list)
        })
        .collect()
}

/// Numbers packed to a few bits each, lowest bit first.
fn unpack(packed: &Value) -> Result<Vec<u32>> {
    let (count, bits) = (packed.at("m_NumItems").int() as usize, packed.at("m_BitSize").int());
    let data = packed.at("m_Data").bytes();
    let bits = usize::try_from(bits).ok().filter(|b| *b <= 32);
    let bits = bits.ok_or(ArtError::Damaged("mesh"))?;
    if count.saturating_mul(bits) > data.len() * 8 || (bits == 0 && count > MAX_STILL) {
        return Err(ArtError::Damaged("mesh"));
    }
    let bit = |at: usize| u32::from(data[at / 8] >> (at % 8) & 1);
    Ok((0..count).map(|i| (0..bits).fold(0, |n, b| n | bit(i * bits + b) << b)).collect())
}

/// The same for fractions, spread over a range.
fn unpack_floats(packed: &Value) -> Result<Vec<f32>> {
    let (start, range) = (packed.at("m_Start").num(), packed.at("m_Range").num());
    let most = 2f64.powi(packed.at("m_BitSize").int().clamp(1, 32) as i32) - 1.0;
    let whole = unpack(packed)?;
    Ok(whole.into_iter().map(|n| start + (f64::from(n) / most) as f32 * range).collect())
}

/// A mesh stored with its numbers squeezed (Unity's mesh compression). Only
/// scenery is, so bones are not read.
fn squeezed(m: &Value) -> Result<Mesh> {
    let c = m.at("m_CompressedMesh");
    let positions = unpack_floats(c.at("m_Vertices"))?.as_chunks::<3>().0.to_vec();
    let count = positions.len();
    if count == 0 {
        return Err(ArtError::Missing("mesh"));
    }
    let signs = unpack(c.at("m_NormalSigns"))?;
    let normals = unpack_floats(c.at("m_Normals"))?;
    let normals = normals.as_chunks::<2>().0.iter().zip(signs).map(|([x, y], sign)| {
        let z = (1.0 - x * x - y * y).max(0.0).sqrt();
        [*x, *y, if sign == 0 { -z } else { z }]
    });
    // Four bits per UV set: whether it is there, and how many numbers it has.
    let layout = match c.at("m_UVInfo").int() {
        0 => 0x55,
        layout => layout,
    };
    let flat = unpack_floats(c.at("m_UV"))?;
    let mut rest = flat.as_slice();
    let mut sets: [Vec<[f32; 2]>; 4] = Default::default();
    for (i, set) in sets.iter_mut().enumerate() {
        let info = layout >> (4 * i);
        let size = (info & 3) as usize + 1;
        if info & 4 != 0 && size >= 2 && rest.len() >= count * size {
            *set = rest[..count * size].chunks_exact(size).map(|u| [u[0], u[1]]).collect();
            rest = &rest[count * size..];
        }
    }
    let [uv, uv2, uv3, uv4] = sets;
    let colors = unpack_floats(c.at("m_FloatColors"))?.as_chunks::<4>().0.to_vec();
    let indices = unpack(c.at("m_Triangles"))?;
    let parts = parts(m, &indices, count)?;
    let whole = |n: usize| n == count;
    let normals: Vec<[f32; 3]> = normals.collect();
    Ok(Mesh {
        normals: if whole(normals.len()) { normals } else { Vec::new() },
        colors: if whole(colors.len()) { colors } else { Vec::new() },
        positions,
        uv,
        uv2,
        uv3,
        uv4,
        parts,
        ..Mesh::default()
    })
}

pub fn read(session: &Session, obj: &Obj) -> Result<Mesh> {
    let m = obj.read()?;
    let v = m.at("m_VertexData");
    let count = v.at("m_VertexCount").int() as usize;
    if count == 0 {
        return squeezed(&m);
    }
    let data = session.data(obj, v.at("m_DataSize").bytes(), m.at("m_StreamData"))?;
    struct Channel {
        stream: usize,
        offset: usize,
        format: i64,
        size: usize,
    }
    let channels = v
        .at("m_Channels")
        .list()
        .iter()
        .map(|c| Channel {
            stream: c.at("stream").int() as usize,
            offset: c.at("offset").int() as usize,
            format: c.at("format").int(),
            size: (c.at("dimension").int() & 0xf) as usize,
        })
        .collect::<Vec<_>>();
    // Each stream is the stride of its channels times the vertices, and starts
    // on 16 bytes.
    let mut strides = vec![0usize; channels.iter().map(|c| c.stream + 1).max().unwrap_or(0)];
    for c in channels.iter().filter(|c| c.size > 0) {
        let end = c.offset + c.size * width(c.format)?;
        strides[c.stream] = strides[c.stream].max(end).next_multiple_of(4);
    }
    let mut starts = Vec::with_capacity(strides.len());
    let mut at = 0usize;
    for stride in &strides {
        starts.push(at);
        at = (at + stride * count).next_multiple_of(16);
    }
    let pull = |which: usize, fill: [f32; 4]| -> Result<Vec<[f32; 4]>> {
        let Some(c) = channels.get(which).filter(|c| c.size > 0) else { return Ok(Vec::new()) };
        let w = width(c.format)?;
        (0..count)
            .map(|i| {
                let from = starts[c.stream] + strides[c.stream] * i + c.offset;
                let raw = data.get(from..from + c.size * w).ok_or(ArtError::Damaged("mesh"))?;
                let mut out = fill;
                for (o, b) in out.iter_mut().zip(raw.chunks_exact(w)) {
                    *o = number(c.format, b);
                }
                Ok(out)
            })
            .collect()
    };
    let three = |v: Vec<[f32; 4]>| v.into_iter().map(|[x, y, z, _]| [x, y, z]).collect();
    let two = |v: Vec<[f32; 4]>| v.into_iter().map(|[x, y, ..]| [x, y]).collect();
    let bones: Vec<[u16; 4]> =
        pull(channel::BONES, [0.0; 4])?.into_iter().map(|b| b.map(|n| n as u16)).collect();
    let mut weights = pull(channel::WEIGHTS, [0.0; 4])?;
    if weights.is_empty() && !bones.is_empty() {
        // One bone per vertex needs no weight, so none is stored.
        weights = vec![[1.0, 0.0, 0.0, 0.0]; count];
    }
    let raw = m.at("m_IndexBuffer").bytes();
    let wide = m.at("m_IndexFormat").int() == 1;
    let indices: Vec<u32> = if wide {
        raw.as_chunks::<4>()
            .0
            .iter()
            .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .collect()
    } else {
        raw.as_chunks::<2>().0.iter().map(|b| u16::from_le_bytes([b[0], b[1]]).into()).collect()
    };
    let parts = parts(&m, &indices, count)?;
    Ok(Mesh {
        positions: three(pull(channel::POSITION, [0.0; 4])?),
        normals: three(pull(channel::NORMAL, [0.0; 4])?),
        colors: pull(channel::COLOR, [0.0, 0.0, 0.0, 1.0])?,
        uv: two(pull(channel::UV, [0.0; 4])?),
        uv2: two(pull(channel::UV2, [0.0; 4])?),
        uv3: two(pull(channel::UV3, [0.0; 4])?),
        uv4: two(pull(channel::UV4, [0.0; 4])?),
        weights,
        bones,
        bind: m.at("m_BindPose").list().iter().map(|b| b.vector::<16>()).collect(),
        parts,
    })
}

impl Mesh {
    /// The triangle lists of one object: `only` some of them, where several
    /// share one mesh.
    pub fn parts_in(&self, only: Option<Range<usize>>) -> &[Vec<u32>] {
        only.map_or(&*self.parts, |range| self.parts.get(range).unwrap_or_default())
    }

    /// Every vertex moved by `m`, for a mesh that stands still.
    pub fn moved(&mut self, m: &Mat) {
        for p in &mut self.positions {
            *p = math::point(m, *p);
        }
        for n in &mut self.normals {
            *n = math::direction(m, *n);
        }
        if math::flips(m) {
            for t in self.parts.iter_mut().flat_map(|p| p.as_chunks_mut::<3>().0) {
                t.swap(1, 2);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn squeezed_numbers_unpack_lowest_bit_first() {
        let packed = |bits: i64, data: &[u8]| {
            Value::Map(vec![
                ("m_NumItems".into(), Value::Int(3)),
                ("m_BitSize".into(), Value::Int(bits)),
                ("m_Data".into(), Value::Bytes(data.to_vec())),
                ("m_Start".into(), Value::Num(-1.0)),
                ("m_Range".into(), Value::Num(2.0)),
            ])
        };
        // 5, 0, 7 in three bits each.
        let three = packed(3, &[0b1100_0101, 0b1]);
        assert_eq!(unpack(&three).expect("whole"), [5, 0, 7]);
        assert_eq!(unpack_floats(&three).expect("whole")[1..], [-1.0, 1.0]);
        assert_eq!(unpack_floats(&packed(0, &[])).expect("all the same"), [-1.0; 3]);
        assert!(unpack(&packed(8, &[0; 2])).is_err());
    }

    #[test]
    fn half_numbers_read_as_written() {
        assert_eq!(half(0x3c00), 1.0);
        assert_eq!(half(0xc000), -2.0);
        assert_eq!(half(0x3800), 0.5);
        assert_eq!(half(0), 0.0);
    }
}
