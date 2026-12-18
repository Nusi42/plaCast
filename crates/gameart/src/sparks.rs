//! What a champion gives off in small pieces: sparks, smoke, embers. Read
//! here, flown by `viewer/sparks.ts`. Lengths and directions stay the
//! game's own; the view mirrors what it draws.

use crate::math::{self, Mat};
use crate::pack::{
    Burst, Colors, Curve, Drag, Drift, Emitter, Face, Material, Noise, Shape, Sheet, Span, Trail,
};
use crate::value::Value;

/// How many points of a curve are sent; the view reads between them.
const POINTS: usize = 32;
/// No emitter of a champion holds more; a damaged number must not fill the
/// memory.
const MOST: usize = 1000;
/// All pieces of one emitter together, where each is a mesh.
const MOST_CORNERS: usize = 60_000;

/// The engine's numbers for shapes that are the surface of a mesh: of its own,
/// or of one that is drawn.
pub const MESH: i64 = 6;
pub const RIGID: i64 = 13;
pub const SKINNED: i64 = 14;

/// The engine's shape numbers, in what the view knows.
fn shape_of(kind: i64) -> Option<&'static str> {
    Some(match kind {
        0 => "ball",
        2 => "dome",
        4 => "cone",
        8 => "pillar",
        5 | 15 | 16 => "box",
        10 => "ring",
        12 => "line",
        17 => "hoop",
        18 => "sheet",
        MESH | RIGID | SKINNED => "points",
        _ => return None,
    })
}

pub fn on<'a>(system: &'a Value, module: &str) -> Option<&'a Value> {
    Some(system.at(module)).filter(|m| m.at("enabled").int() != 0)
}

/// An animation curve's value at `t`, between its keys as the engine bends it.
fn curve_at(keys: &[Value], t: f32) -> f32 {
    let time = |k: &Value| k.at("time").num();
    let Some(next) = keys.iter().position(|k| time(k) > t) else {
        return keys.last().map_or(0.0, |k| k.at("value").num());
    };
    let Some(a) = next.checked_sub(1).map(|i| &keys[i]) else {
        return keys[next].at("value").num();
    };
    let b = &keys[next];
    let (from, to) = (a.at("value").num(), b.at("value").num());
    let long = time(b) - time(a);
    let (leaves, comes) = (a.at("outSlope").num() * long, b.at("inSlope").num() * long);
    if !leaves.is_finite() || !comes.is_finite() {
        // A step: it holds until the next key.
        return from;
    }
    let s = (t - time(a)) / long;
    let (s2, s3) = (s * s, s * s * s);
    (2.0 * s3 - 3.0 * s2 + 1.0) * from
        + (s3 - 2.0 * s2 + s) * leaves
        + (3.0 * s2 - 2.0 * s3) * to
        + (s3 - s2) * comes
}

fn points<T>(at: impl Fn(f32) -> T) -> Vec<T> {
    (0..POINTS).map(|i| at(i as f32 / (POINTS - 1) as f32)).collect()
}

/// A number that is fixed, drawn between two, or runs along one or two curves.
fn curve(v: &Value) -> Curve {
    let most = v.at("scalar").num();
    let along = |name: &str| {
        let keys = v.at(name).at("m_Curve").list();
        points(|t| curve_at(keys, t) * most)
    };
    match v.at("minMaxState").int() {
        1 => {
            let one = along("maxCurve");
            Curve { low: one.clone(), high: one }
        }
        2 => Curve { low: along("minCurve"), high: along("maxCurve") },
        3 => Curve { low: vec![v.at("minScalar").num()], high: vec![most] },
        _ => Curve::fixed(most),
    }
}

/// A run of colours at `t`: its colours and its alphas have keys of their own.
fn gradient_at(g: &Value, t: f32) -> [f32; 4] {
    let mix = |count: &str, time: &str, pick: &dyn Fn([f32; 4]) -> [f32; 4]| {
        let key = |i: i64| {
            let at = g.at(&format!("{time}{i}")).int() as f32 / 65535.0;
            (at, pick(g.at(&format!("key{i}")).vector()))
        };
        let count = g.at(count).int().clamp(1, 8);
        let next = (0..count).find(|i| key(*i).0 >= t).unwrap_or(count - 1);
        let ((a, from), (b, to)) = (key((next - 1).max(0)), key(next));
        let s = if b > a { ((t - a) / (b - a)).clamp(0.0, 1.0) } else { 1.0 };
        std::array::from_fn::<f32, 4, _>(|i| from[i] + (to[i] - from[i]) * s)
    };
    let [r, g_, b, _] = mix("m_NumColorKeys", "ctime", &|c| c);
    let [_, _, _, a] = mix("m_NumAlphaKeys", "atime", &|c| c);
    [r, g_, b, a]
}

/// A run of colours as evenly spread points.
pub fn gradient(v: &Value) -> Vec<[f32; 4]> {
    points(|t| gradient_at(v, t))
}

fn colors(v: &Value) -> Colors {
    let one = |name: &str| vec![v.at(name).vector::<4>()];
    let along = |name: &str| gradient(v.at(name));
    let state = v.at("minMaxState").int();
    let (low, high) = match state {
        1 | 4 => {
            let one = along("maxGradient");
            (one.clone(), one)
        }
        2 => (one("minColor"), one("maxColor")),
        3 => (along("minGradient"), along("maxGradient")),
        _ => (one("maxColor"), one("maxColor")),
    };
    Colors { low, high, any: state == 4 }
}

fn shape(system: &Value) -> Option<Option<Shape>> {
    let Some(s) = on(system, "ShapeModule") else { return Some(None) };
    let turn = math::turned(s.at("m_Rotation").vector(), [2, 0, 1]);
    let kind = s.at("type").int();
    // What is drawn stands where it stands.
    let place = if matches!(kind, RIGID | SKINNED) {
        math::IDENTITY
    } else {
        math::place(s.at("m_Position").vector(), turn, s.at("m_Scale").vector())
    };
    Some(Some(Shape {
        kind: shape_of(kind)?,
        points: None,
        place: std::array::from_fn(|i| place[i]),
        radius: s.at("radius").at("value").num(),
        thick: s.at("radiusThickness").num(),
        tube: s.at("donutRadius").num(),
        angle: s.at("angle").num().to_radians(),
        arc: s.at("arc").at("value").num().to_radians(),
        long: s.at("length").num(),
        any_way: s.at("randomDirectionAmount").num(),
        outward: s.at("sphericalDirectionAmount").num(),
        strewn: s.at("randomPositionAmount").num(),
    }))
}

/// What the shader is handed beside the picture's place: its two numbers, each
/// a curve over the piece's life, or None for how far the piece is turned.
fn more(system: &Value, renderer: &Value) -> [Option<Curve>; 2] {
    let own = system.at("CustomDataModule");
    let custom = |i: usize| {
        let used = own.at("enabled").int() != 0 && own.at("mode0").int() == 1;
        if used {
            curve(own.at(&format!("vector0_{i}")))
        } else {
            Curve::fixed(0.0)
        }
    };
    let mut out: Vec<Option<Curve>> = Vec::new();
    if renderer.at("m_UseCustomVertexStreams").int() != 0 {
        // The engine lists what a point carries; what follows the picture's
        // place (4) fills up its number pair.
        for stream in renderer.at("m_VertexStreams").bytes().iter().skip_while(|s| **s != 4) {
            match stream {
                15 => out.push(None),
                21 => out.push(Some(Curve { low: vec![0.0, 1.0], high: vec![0.0, 1.0] })),
                23 => out.push(Some(Curve { low: vec![0.0], high: vec![1.0] })),
                31..=34 => out.extend((0..=usize::from(stream - 31)).map(|i| Some(custom(i)))),
                // Others are read by no shader drawn here.
                _ => {}
            }
        }
    }
    let mut out = out.into_iter();
    // The engine fills up the picture's place to four with 0 and 1.
    std::array::from_fn(|i| out.next().unwrap_or_else(|| Some(Curve::fixed(i as f32))))
}

/// How an emitter stands and how large it makes things: the matrix without its
/// sizes, then the size of its shape and of what comes out of it.
pub struct Stand {
    pub places: Vec<[f32; 12]>,
    pub wide: [f32; 3],
    pub scale: f32,
}

pub fn stand(system: &Value, own: [f32; 3], poses: impl Iterator<Item = Mat>) -> Stand {
    let mut whole = None;
    let places = poses
        .map(|m| {
            let size = [0, 1, 2].map(|c| math::far([m[c], m[c + 4], m[c + 8]], [0.0; 3]));
            whole.get_or_insert(size);
            std::array::from_fn(|i| match size.get(i % 4) {
                Some(size) if *size > 0.0 => m[i] / size,
                _ => m[i],
            })
        })
        .collect();
    let whole: [f32; 3] = whole.unwrap_or([1.0; 3]);
    let own = own.map(f32::abs);
    let mean = |s: [f32; 3]| s.iter().sum::<f32>() / 3.0;
    let (wide, scale) = match system.at("scalingMode").int() {
        0 => (whole, mean(whole)),
        1 => (own, mean(own)),
        _ => (whole, 1.0),
    };
    Stand { places, wide, scale }
}

/// What of an emitter lies in the pack's block: its places, the mesh each of
/// its pieces is, and where it sprinkles from.
#[derive(Debug, Clone, Copy, Default)]
pub struct Held {
    pub places: Span,
    pub mesh: Option<Span>,
    /// How many corners that mesh has. The pieces' trails need it too: both fly
    /// alike only with the same `most`.
    pub corners: usize,
    pub points: Option<Span>,
}

/// What is drawn of an emitter's pieces.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Drawn {
    Squares,
    Meshes,
    Trails,
}

/// What an emitter draws; each has a material of its own.
pub fn drawn(system: &Value, renderer: &Value) -> Vec<Drawn> {
    let pieces = match renderer.at("m_RenderMode").int() {
        0..=3 => Some(Drawn::Squares),
        4 => Some(Drawn::Meshes),
        _ => None,
    };
    let trails = on(system, "TrailModule").map(|_| Drawn::Trails);
    pieces.into_iter().chain(trails).collect()
}

fn trail(system: &Value) -> Option<Trail> {
    on(system, "TrailModule").map(|m| Trail {
        ratio: m.at("ratio").num(),
        life: curve(m.at("lifetime")),
        apart: m.at("minVertexDistance").num(),
        wide: curve(m.at("widthOverTrail")),
        along: colors(m.at("colorOverTrail")),
        color: colors(m.at("colorOverLifetime")),
        by_size: m.at("sizeAffectsWidth").int() != 0,
        by_color: m.at("inheritParticleColor").int() != 0,
    })
}

/// Reads one emitter, or None for one this view does not fly. What is left to
/// hand in goes into the pack's block: only for one that flies.
pub fn emitter<'a>(
    name: &'a str,
    system: &'a Value,
    renderer: &'a Value,
    stand: &Stand,
    what: Drawn,
) -> Option<impl FnOnce(Material, Held) -> Emitter + 'a> {
    let once = system.at("looping").int() == 0;
    // Nothing here would set it off.
    if once && system.at("playOnAwake").int() == 0 {
        return None;
    }
    let face = match renderer.at("m_RenderMode").int() {
        0 => Face::Eye,
        1 => Face::Along,
        2 => Face::Flat,
        3 => Face::Upright,
        4 => match renderer.at("m_RenderAlignment").int() {
            1 => Face::World,
            2 => Face::Own,
            4 => Face::Way,
            _ => Face::Eye,
        },
        // Nothing but its trail.
        _ => Face::Eye,
    };
    let start = system.at("InitialModule");
    let emission = on(system, "EmissionModule")?;
    let mut shape = shape(system)?;
    let (wide, scale) = (stand.wide, stand.scale);
    let axes = |of: &Value, names: [&str; 3]| names.map(|n| curve(of.at(n)));
    let world = |of: &Value| of.at("inWorldSpace").int() != 0;
    let sizes = |of: &Value, names: [&str; 3], apart: &str| {
        let apart = of.at(apart).int() != 0;
        names.map(|n| curve(of.at(if apart { n } else { names[0] })))
    };
    let two = |of: &Value, names: [&str; 2], apart: &str| {
        (of.at(apart).int() != 0).then(|| names.map(|n| curve(of.at(n))))
    };
    let most = (start.at("maxNumParticles").int().max(0) as usize).min(MOST);
    Some(move |material, Held { places, mesh, corners, points }| Emitter {
        name: name.to_owned(),
        material,
        places,
        wide,
        scale,
        face,
        stretch: [renderer.at("m_LengthScale").num(), renderer.at("m_VelocityScale").num()],
        pivot: renderer.at("m_Pivot").vector(),
        mesh,
        seconds: system.at("lengthInSec").num().max(0.05),
        once: once.then(|| curve(system.at("startDelay")).low[0].max(0.0)),
        pace: system.at("simulationSpeed").num(),
        world: system.at("moveWithTransform").int() == 1,
        most: most.min(MOST_CORNERS / corners.max(1)),
        rate: curve(emission.at("rateOverTime")),
        per_length: curve(emission.at("rateOverDistance")),
        bursts: emission
            .at("m_Bursts")
            .list()
            .iter()
            .map(|b| Burst {
                at: b.at("time").num(),
                count: curve(b.at("countCurve")),
                rounds: b.at("cycleCount").int(),
                every: b.at("repeatInterval").num(),
                chance: b.at("probability").num(),
            })
            .collect(),
        shape: shape.take().map(|s| Shape { points, ..s }),
        life: curve(start.at("startLifetime")),
        speed: curve(start.at("startSpeed")),
        size: sizes(start, ["startSize", "startSizeY", "startSizeZ"], "size3D"),
        turn: curve(start.at("startRotation")),
        tip: two(start, ["startRotationX", "startRotationY"], "rotation3D"),
        color: colors(start.at("startColor")),
        gravity: curve(start.at("gravityModifier")),
        tint: on(system, "ColorModule").map(|m| colors(m.at("gradient"))),
        grow: on(system, "SizeModule").map(|m| sizes(m, ["curve", "y", "z"], "separateAxes")),
        spin: on(system, "RotationModule").map(|m| curve(m.at("curve"))),
        tumble: on(system, "RotationModule").and_then(|m| two(m, ["x", "y"], "separateAxes")),
        drift: on(system, "VelocityModule").map(|m| Drift {
            along: axes(m, ["x", "y", "z"]),
            around: axes(m, ["orbitalX", "orbitalY", "orbitalZ"]),
            out: curve(m.at("radial")),
            pace: curve(m.at("speedModifier")),
            world: world(m),
        }),
        force: on(system, "ForceModule").map(|m| (axes(m, ["x", "y", "z"]), world(m))),
        drag: on(system, "ClampVelocityModule").map(|m| Drag {
            most: curve(m.at("magnitude")),
            dampen: m.at("dampen").num(),
            drag: curve(m.at("drag")),
            by_size: m.at("multiplyDragByParticleSize").int() != 0,
            by_speed: m.at("multiplyDragByParticleVelocity").int() != 0,
        }),
        noise: on(system, "NoiseModule").map(|m| Noise {
            strength: if m.at("separateAxes").int() != 0 {
                axes(m, ["strength", "strengthY", "strengthZ"])
            } else {
                let same = curve(m.at("strength"));
                [same.clone(), same.clone(), same]
            },
            often: m.at("frequency").num(),
            damped: m.at("damping").int() != 0,
            scroll: curve(m.at("scrollSpeed")),
        }),
        sheet: on(system, "UVModule").map(|m| Sheet {
            wide: m.at("tilesX").int().max(1),
            high: m.at("tilesY").int().max(1),
            first: curve(m.at("startFrame")),
            frame: curve(m.at("frameOverTime")),
            rounds: m.at("cycles").num(),
            a_second: if m.at("timeMode").int() == 2 { m.at("fps").num() } else { 0.0 },
        }),
        trail: (what == Drawn::Trails).then(|| trail(system)).flatten(),
        more: more(system, renderer),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(time: f32, value: f32, slope: f32) -> Value {
        Value::Map(
            [("time", time), ("value", value), ("inSlope", slope), ("outSlope", slope)]
                .map(|(name, n)| (name.into(), Value::Num(n.into())))
                .into(),
        )
    }

    #[test]
    fn a_shader_is_handed_what_the_renderer_lists() {
        let map = |of: Vec<(&str, Value)>| {
            Value::Map(of.into_iter().map(|(name, v)| (name.into(), v)).collect())
        };
        let renderer = |streams: &[u8]| {
            map(vec![
                ("m_UseCustomVertexStreams", Value::Int(1)),
                ("m_VertexStreams", Value::Bytes(streams.to_vec())),
            ])
        };
        // After the picture's place (4): the piece's turn, then its age.
        let [turn, age] = more(&map(vec![]), &renderer(&[0, 1, 3, 4, 15, 21]));
        assert!(turn.is_none());
        assert_eq!(age.expect("a curve").low, [0.0, 1.0]);
        let [first, second] = more(&map(vec![]), &renderer(&[0, 4]));
        assert_eq!((first.unwrap().high, second.unwrap().high), (vec![0.0], vec![1.0]));
    }

    #[test]
    fn a_curve_goes_through_its_keys_and_holds_at_a_step() {
        let keys = [key(0.2, 1.0, 2.0), key(0.7, 2.0, 2.0)];
        let near = |t: f32, want: f32| assert!((curve_at(&keys, t) - want).abs() < 1e-5, "{t}");
        // Before the first and after the last key it stays; a straight line
        // between them.
        near(0.0, 1.0);
        near(0.45, 1.5);
        near(1.0, 2.0);
        let step = [key(0.0, 3.0, f32::INFINITY), key(1.0, 5.0, f32::INFINITY)];
        assert_eq!(curve_at(&step, 0.9), 3.0);
        assert_eq!(curve_at(&[], 0.5), 0.0);
    }
}
