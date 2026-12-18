//! An animation clip: every moving bone's place over time, stored three ways
//! at once — curves, evenly spaced samples, and values that never change.

use crate::math;
use crate::value::Value;
use crate::{ArtError, Result};
use std::collections::{HashMap, HashSet};

/// Unity's numbers for what a curve moves.
const TRANSFORM: i64 = 4;
const POSITION: i64 = 1;
const ROTATION: i64 = 2;
const SCALE: i64 = 3;
const EULER: i64 = 4;
/// Its numbers for the order of a turn in degrees: the axes, first turned
/// first.
const ORDERS: [[usize; 3]; 6] = [[0, 1, 2], [0, 2, 1], [1, 2, 0], [1, 0, 2], [2, 0, 1], [2, 1, 0]];

/// Where one bone stands at a moment; a part the clip leaves alone is None.
#[derive(Debug, Default, Clone, Copy)]
pub struct Pose {
    pub position: Option<[f32; 3]>,
    pub rotation: Option<[f32; 4]>,
    pub scale: Option<[f32; 3]>,
}

struct Key {
    time: f32,
    curve: [f32; 4],
}

pub struct Clip {
    start: f32,
    pub seconds: f32,
    curves: Vec<Vec<Key>>,
    dense: Vec<f32>,
    dense_width: usize,
    dense_rate: f32,
    dense_start: f32,
    fixed: Vec<f32>,
    targets: Vec<Target>,
}

struct Target {
    /// The bone, by the hash of its path.
    bone: u32,
    /// What moves; 0 is nothing this view reads.
    what: i64,
    /// How many numbers it takes.
    size: usize,
    /// The order of a turn in degrees.
    order: [usize; 3],
}

impl Clip {
    pub fn parse(clip: &Value) -> Result<Self> {
        let muscle = clip.at("m_MuscleClip");
        let data = muscle.at("m_Clip").at("data");
        let streamed = data.at("m_StreamedClip");
        let dense = data.at("m_DenseClip");
        let start = muscle.at("m_StartTime").num();
        let targets = clip.at("m_ClipBindingConstant").at("genericBindings").list();
        let targets = targets
            .iter()
            .map(|b| {
                let what = b.at("attribute").int();
                let moves = b.at("typeID").int() == TRANSFORM;
                let size = match what {
                    POSITION | SCALE | EULER if moves => 3,
                    ROTATION if moves => 4,
                    _ => 1,
                };
                let order = ORDERS.get(b.at("customType").int() as usize).copied();
                if moves && what == EULER && order.is_none() {
                    return Err(ArtError::Unsupported("rotation order"));
                }
                Ok(Target {
                    bone: b.at("path").int() as u32,
                    what: if moves { what } else { 0 },
                    size,
                    order: order.unwrap_or(ORDERS[0]),
                })
            })
            .collect::<Result<_>>()?;
        Ok(Self {
            start,
            seconds: muscle.at("m_StopTime").num() - start,
            curves: curves(streamed.at("data").words(), streamed.at("curveCount").int() as usize)?,
            dense: dense.at("m_SampleArray").floats().to_vec(),
            dense_width: dense.at("m_CurveCount").int() as usize,
            dense_rate: dense.at("m_SampleRate").num(),
            dense_start: dense.at("m_BeginTime").num(),
            fixed: data.at("m_ConstantClip").at("data").floats().to_vec(),
            targets,
        })
    }

    /// How many of `bones` (path hashes) the clip moves.
    pub fn moves(&self, bones: &HashSet<u32>) -> usize {
        let moved = self.targets.iter().filter(|t| t.what != 0).map(|t| t.bone);
        moved.collect::<HashSet<_>>().intersection(bones).count()
    }

    /// Every bone the clip moves, by the hash of its path, `at` seconds in.
    pub fn pose(&self, at: f32) -> Result<HashMap<u32, Pose>> {
        let t = self.start + at;
        let mut values: Vec<f32> = Vec::new();
        for keys in &self.curves {
            let from = keys.partition_point(|k| k.time <= t).saturating_sub(1);
            values.push(keys.get(from).map_or(0.0, |k| {
                // The first key stands for all time before the clip.
                let u = if k.time.is_finite() { (t - k.time).max(0.0) } else { 0.0 };
                let [a, b, c, d] = k.curve;
                ((a * u + b) * u + c) * u + d
            }));
        }
        if self.dense_width > 0 {
            let last = (self.dense.len() / self.dense_width).saturating_sub(1);
            let at = ((t - self.dense_start) * self.dense_rate).clamp(0.0, last as f32);
            let (i, w) = (at as usize, at.fract());
            let next = (i + 1).min(last);
            for c in 0..self.dense_width {
                let sample = |row: usize| {
                    let v = self.dense.get(row * self.dense_width + c).copied();
                    v.ok_or(ArtError::Damaged("animation"))
                };
                values.push(sample(i)? * (1.0 - w) + sample(next)? * w);
            }
        }
        values.extend_from_slice(&self.fixed);
        let mut out: HashMap<u32, Pose> = HashMap::new();
        let mut rest = values.as_slice();
        for &Target { bone, what, size, order } in &self.targets {
            let (v, after) = rest.split_at_checked(size).ok_or(ArtError::Damaged("animation"))?;
            rest = after;
            match what {
                POSITION => out.entry(bone).or_default().position = v.try_into().ok(),
                ROTATION => out.entry(bone).or_default().rotation = v.try_into().ok(),
                EULER => {
                    out.entry(bone).or_default().rotation =
                        v.try_into().ok().map(|degrees| math::turned(degrees, order));
                }
                SCALE => out.entry(bone).or_default().scale = v.try_into().ok(),
                _ => {}
            }
        }
        Ok(out)
    }
}

fn curves(words: &[u32], count: usize) -> Result<Vec<Vec<Key>>> {
    let mut out: Vec<Vec<Key>> = Vec::new();
    out.resize_with(count, Vec::new);
    let mut rest = words;
    while let [time, n, after @ ..] = rest {
        let keys = (*n as usize).checked_mul(5).and_then(|len| after.split_at_checked(len));
        let (keys, after) = keys.ok_or(ArtError::Damaged("animation"))?;
        for k in keys.as_chunks::<5>().0 {
            let curve = out.get_mut(k[0] as usize).ok_or(ArtError::Damaged("animation"))?;
            let time = f32::from_bits(*time);
            curve.push(Key { time, curve: std::array::from_fn(|i| f32::from_bits(k[i + 1])) });
        }
        rest = after;
    }
    Ok(out)
}

/// How a clip names a bone: CRC-32 of its path below the animated root.
pub fn path_hash(path: &str) -> u32 {
    !path.bytes().fold(!0u32, |crc, b| {
        (0..8)
            .fold(crc ^ u32::from(b), |c, _| if c & 1 == 1 { c >> 1 ^ 0xedb8_8320 } else { c >> 1 })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_path_hash_is_crc32() {
        assert_eq!(path_hash("123456789"), 0xcbf4_3926);
        assert_eq!(path_hash(""), 0);
    }

    #[test]
    fn a_curve_is_read_between_its_keys() {
        let f = f32::to_bits;
        // Value 1 for all time, then from 0 s rising by 2 a second.
        let words =
            [f(f32::NEG_INFINITY), 1, 0, 0, 0, 0, f(1.0), f(0.0), 1, 0, 0, 0, f(2.0), f(1.0)];
        let clip = Clip {
            start: 0.0,
            seconds: 1.0,
            curves: curves(&words, 1).unwrap(),
            dense: vec![],
            dense_width: 0,
            dense_rate: 0.0,
            dense_start: 0.0,
            fixed: vec![5.0, 6.0],
            targets: vec![Target { bone: 7, what: POSITION, size: 3, order: ORDERS[0] }],
        };
        assert_eq!(clip.pose(0.5).unwrap()[&7].position, Some([2.0, 5.0, 6.0]));
    }
}
