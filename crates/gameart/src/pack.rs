//! What the 3D view is sent: one JSON header, then one block of numbers and
//! pictures the header points into. Textures stay in the compressed form the
//! game stores, which is the form a graphics card takes.
//!
//! Layout: `u32` header length, the header (padded with spaces to 4 bytes),
//! the block. `viewer/pack.ts` is the reading side.

use crate::showcase::{Draw, Look};
use serde::Serialize;

/// A run of bytes in the block, always starting on 4.
#[derive(Debug, Clone, Copy, Default, Serialize)]
pub struct Span {
    pub at: usize,
    pub len: usize,
}

#[derive(Debug, Serialize)]
pub struct Texture {
    /// `rgb`, `rgba`, `dxt1`, `dxt5` or `bc7`.
    pub format: &'static str,
    pub width: u32,
    pub height: u32,
    /// Largest first.
    pub levels: Vec<Span>,
    pub repeat: bool,
}

#[derive(Debug, Serialize)]
pub struct Glow {
    pub strength: f32,
    /// How far up the alpha the first colour turns into the second, and how
    /// far down from its top the third into the second.
    pub first: f32,
    pub second: f32,
    pub colors: [[f32; 3]; 3],
}

/// A sheen that turns with the eye: the red of `map` at the view-space
/// normal, times `color`, added to the lit surface times `surface`.
#[derive(Debug, Serialize)]
pub struct MatCap {
    pub map: usize,
    pub color: [f32; 3],
    pub surface: f32,
}

/// What burns and glows. `maps`, `on` and `numbers` stand in the order the
/// `showcase.json`'s `effects` lists them for the look.
#[derive(Debug, Serialize)]
pub struct Effect {
    pub look: Look,
    pub maps: Vec<Option<usize>>,
    pub on: Vec<bool>,
    pub numbers: Vec<[f32; 4]>,
    /// Source and target, by the engine's numbers.
    pub blend: [i32; 2],
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Material {
    pub kind: Draw,
    pub map: Option<usize>,
    /// Scale x y, then offset x y, of the picture on the surface.
    pub map_place: [f32; 4],
    pub normal_map: Option<usize>,
    pub metal_map: Option<usize>,
    pub light_map: Option<usize>,
    /// Mixed into `map` by the vertex colours: red the map, green the first
    /// layer, blue the second.
    pub layers: [Option<usize>; 2],
    pub color: [f32; 4],
    /// How strong the baked light's bright and dark ends are.
    pub light_high: f32,
    pub light_low: f32,
    /// What the surface gives off where its picture's alpha is not 0.
    pub glow: Option<Glow>,
    pub mat_cap: Option<MatCap>,
    pub effect: Option<Effect>,
    /// What is left out below: on a cutout its picture's alpha, on a body its
    /// metal picture's. 0 leaves out nothing.
    pub cutoff: f32,
    pub two_sided: bool,
    pub fog: bool,
    /// The game's own draw order; a higher one is drawn later.
    pub order: i64,
}

#[derive(Debug, Serialize)]
pub struct Skin {
    pub bones: usize,
    /// Four `u16` and four `f32` per vertex.
    pub ids: Span,
    pub weights: Span,
    /// `frames × bones` matrices of 3×4, row by row.
    pub matrices: Span,
}

/// How the flakes or leaves of a part fall: a mesh of small squares that the
/// graphics card moves. In such a part `positions` is where a piece starts,
/// `uv2` the corner of its square from there, and `colors` three dice from 0 to
/// 1: when it starts, how long it lives, how fast it is. From and to are for the
/// dice.
#[derive(Clone, Debug, Serialize)]
pub struct Fall {
    /// Seconds.
    pub life: [f32; 2],
    /// The starts are spread over this many seconds.
    pub spread: f32,
    pub speed: [f32; 2],
    /// What is left of the speed at the end of the life.
    pub damp: f32,
    /// The way it goes at speed 1, and the turns of that way about x, y and z
    /// in radians.
    pub way: [f32; 3],
    pub turn: [[f32; 3]; 2],
    /// How fine the air's swirls are, and how far they carry a piece.
    pub swirl: [f32; 2],
    /// The height at which it bounces.
    pub ground: f32,
    /// Whether a piece is turned along its way. Then it is as narrow as `slim`,
    /// and wider the faster it goes where `fast` is set.
    pub along: bool,
    pub slim: f32,
    pub fast: bool,
    /// Its colour over its life, evenly spread.
    pub colors: Vec<[f32; 4]>,
    /// From the ways above to the scene, column by column.
    pub place: [[f32; 3]; 3],
}

#[derive(Debug, Serialize)]
pub struct Part {
    pub name: String,
    pub positions: Span,
    pub normals: Option<Span>,
    pub colors: Option<Span>,
    pub uv: Option<Span>,
    pub uv2: Option<Span>,
    /// Only for the look that reads it.
    pub uv3: Option<Span>,
    pub indices: Span,
    pub skin: Option<Skin>,
    pub fall: Option<Fall>,
    pub material: Material,
}

#[derive(Debug, Serialize)]
pub struct Light {
    /// Where the light goes to.
    pub direction: [f32; 3],
    pub color: [f32; 3],
}

/// A light that stands somewhere and shines all around.
#[derive(Debug, Serialize)]
pub struct Lamp {
    pub at: [f32; 3],
    pub color: [f32; 3],
    pub range: f32,
    /// A flame's light: it flickers.
    pub fire: bool,
}

#[derive(Debug, Serialize)]
pub struct Fog {
    pub color: [f32; 3],
    pub start: f32,
    pub end: f32,
}

/// What a scene says beyond its parts.
#[derive(Debug, Serialize)]
pub struct Mood {
    pub background: [f32; 3],
    /// From above, from the side, from below.
    pub ambient: [[f32; 3]; 3],
    pub lights: Vec<Light>,
    /// The scene's own, then its flames, the nearest first: all of them, the
    /// view takes as many as it can draw.
    pub lamps: Vec<Lamp>,
    pub fog: Option<Fog>,
    /// How much the scene's own camera sees: degrees, top to bottom.
    pub angle: Option<f32>,
}

/// A number over some time, 0 to 1: evenly spread points of its lowest and its
/// highest run. Each piece draws its own place between the two.
#[derive(Debug, Clone, Serialize)]
pub struct Curve {
    pub low: Vec<f32>,
    pub high: Vec<f32>,
}

impl Curve {
    pub fn fixed(n: f32) -> Self {
        Self { low: vec![n], high: vec![n] }
    }
}

/// A `Curve` of colours. With `any`, a piece takes one of the run's colours
/// at random instead.
#[derive(Debug, Serialize)]
pub struct Colors {
    pub low: Vec<[f32; 4]>,
    pub high: Vec<[f32; 4]>,
    pub any: bool,
}

/// How a piece is turned: to the eye, along its way, flat on the ground,
/// upright; a whole mesh also as the world, the emitter or its way is.
#[derive(Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Face {
    Eye,
    Along,
    Flat,
    Upright,
    World,
    Own,
    Way,
}

/// Pieces that come all at once.
#[derive(Debug, Serialize)]
pub struct Burst {
    pub at: f32,
    pub count: Curve,
    /// 0 is without end.
    pub rounds: i64,
    pub every: f32,
    pub chance: f32,
}

/// Where in the emitter a piece starts, and which way it goes.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shape {
    pub kind: &'static str,
    /// 3×4, row by row.
    pub place: [f32; 12],
    /// Where pieces start on a mesh, and the way its surface faces there.
    pub points: Option<Span>,
    pub radius: f32,
    /// How much of the radius is filled, from the outside in.
    pub thick: f32,
    /// A hoop's own thickness.
    pub tube: f32,
    pub angle: f32,
    pub arc: f32,
    pub long: f32,
    /// How much of the way is chance, and how much leads straight outward.
    pub any_way: f32,
    pub outward: f32,
    pub strewn: f32,
}

/// A movement on top of the piece's own.
#[derive(Debug, Serialize)]
pub struct Drift {
    pub along: [Curve; 3],
    pub around: [Curve; 3],
    pub out: Curve,
    pub pace: Curve,
    pub world: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Drag {
    pub most: Curve,
    pub dampen: f32,
    pub drag: Curve,
    pub by_size: bool,
    pub by_speed: bool,
}

#[derive(Debug, Serialize)]
pub struct Noise {
    pub strength: [Curve; 3],
    pub often: f32,
    pub damped: bool,
    pub scroll: Curve,
}

/// A picture of many small ones, shown one after the other.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sheet {
    pub wide: i64,
    pub high: i64,
    pub first: Curve,
    pub frame: Curve,
    pub rounds: f32,
    /// Pictures a second; 0 where they run with the piece's life.
    pub a_second: f32,
}

/// The ribbon a piece draws behind it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Trail {
    /// How many of the pieces have one.
    pub ratio: f32,
    /// How long a place of it lasts, as a share of the piece's life.
    pub life: Curve,
    /// The nearest two of its places may be.
    pub apart: f32,
    /// From the piece to its end.
    pub wide: Curve,
    pub along: Colors,
    /// Over the piece's life.
    pub color: Colors,
    /// Whether the piece's own size and colour count, too.
    pub by_size: bool,
    pub by_color: bool,
}

/// A source of small pieces. Its numbers are the game's own, not mirrored.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Emitter {
    pub name: String,
    pub material: Material,
    /// A matrix of 3×4 per pose, without its sizes.
    pub places: Span,
    /// The size of the shape, and of what comes out of it.
    pub wide: [f32; 3],
    pub scale: f32,
    pub face: Face,
    /// How long a piece `along` its way is: by its size, and by its speed.
    pub stretch: [f32; 2],
    pub pivot: [f32; 3],
    /// What a piece is, where it is no square: its triangles' corners, each a
    /// place, the way it faces, its place in the picture and its colour.
    pub mesh: Option<Span>,
    /// One round.
    pub seconds: f32,
    /// Only one round, this long after the model has come; None: it goes on.
    pub once: Option<f32>,
    pub pace: f32,
    /// A piece stays where it is when the emitter moves on.
    pub world: bool,
    pub most: usize,
    /// Pieces a second, and pieces for each metre the emitter moves.
    pub rate: Curve,
    pub per_length: Curve,
    pub bursts: Vec<Burst>,
    /// None: all start in the middle.
    pub shape: Option<Shape>,
    pub life: Curve,
    pub speed: Curve,
    pub size: [Curve; 3],
    pub turn: Curve,
    /// A mesh's turn about x and y. Without, `turn` is about its way's side.
    pub tip: Option<[Curve; 2]>,
    pub color: Colors,
    pub gravity: Curve,
    /// The rest runs over a piece's life.
    pub tint: Option<Colors>,
    pub grow: Option<[Curve; 3]>,
    pub spin: Option<Curve>,
    pub tumble: Option<[Curve; 2]>,
    pub drift: Option<Drift>,
    /// With whether it is the world's way or the emitter's.
    pub force: Option<([Curve; 3], bool)>,
    pub drag: Option<Drag>,
    pub noise: Option<Noise>,
    pub sheet: Option<Sheet>,
    /// Where set, this is drawn and not the pieces. Their own emitter, if they
    /// are drawn at all, has the same `places`: the two fly alike.
    pub trail: Option<Trail>,
    /// Two numbers more for the shader. None: how far the piece is turned now.
    pub more: [Option<Curve>; 2],
}

/// One run of poses.
#[derive(Debug, Serialize)]
pub struct Motion {
    pub first: usize,
    pub frames: usize,
    pub seconds: f32,
    /// A move of a fight, not one of the idles.
    pub battle: bool,
}

#[derive(Debug, Default, Serialize)]
pub struct Pack {
    /// How many forms the champion has; the caller fills it.
    pub forms: usize,
    pub parts: Vec<Part>,
    pub emitters: Vec<Emitter>,
    pub textures: Vec<Texture>,
    /// The poses of all `motions`, one after the other.
    pub frames: usize,
    /// The standing pose, then what is played now and then between its rounds.
    pub motions: Vec<Motion>,
    /// The box the first frame fills above the ground: low corner, high corner.
    pub bounds: [[f32; 3]; 2],
    pub mood: Option<Mood>,
    #[serde(skip)]
    pub block: Vec<u8>,
}

impl Pack {
    pub fn store(&mut self, bytes: impl IntoIterator<Item = u8>) -> Span {
        self.block.resize(self.block.len().next_multiple_of(4), 0);
        let at = self.block.len();
        self.block.extend(bytes);
        Span { at, len: self.block.len() - at }
    }

    pub fn floats<const N: usize>(&mut self, rows: &[[f32; N]]) -> Span {
        self.store(rows.iter().flatten().flat_map(|f| f.to_le_bytes()))
    }

    pub fn into_bytes(self) -> Vec<u8> {
        let mut head = serde_json::to_vec(&self).expect("plain numbers and text");
        head.resize(head.len().next_multiple_of(4), b' ');
        let mut out = (head.len() as u32).to_le_bytes().to_vec();
        out.extend(head);
        out.extend(self.block);
        out
    }
}
