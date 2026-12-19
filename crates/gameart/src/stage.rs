//! Puts a champion or a scene together: the object tree, its meshes and
//! materials, and for a champion the way she stands.

use crate::clip::{path_hash, Clip};
use crate::library::{Loaded, Obj, Session};
use crate::math::{self, Mat, IDENTITY};
use crate::mesh::{self, Mesh};
use crate::objects::class;
use crate::pack::{
    Effect, Fall, Fog, Glow, Lamp, Light, MatCap, Material, Mood, Motion, Pack, Part, Skin, Span,
    Texture,
};
use crate::showcase::{showcase, Draw, Given, Look, Numbers, Showcase};
use crate::sparks;
use crate::value::Value;
use crate::{ArtError, Library, Result};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

/// Poses a second. The view blends between them.
const POSES_PER_SECOND: f32 = 20.0;
/// Every graphics card takes a picture of this height; each pose is one row.
const MAX_POSES: usize = 2048;
/// No idle of the game is longer; a damaged length must not fill the memory.
const MAX_SECONDS: f32 = 30.0;
/// What lies this far under the ground is a prop that waits for its moment
/// (Armanz's, at -4): the view does not make room for it.
const PARKED: f32 = -1.0;
/// The largest picture sent: the view is a dialog, and the next smaller copy
/// is stored right behind the large one.
const MAX_TEXTURE: u32 = 2048;
/// A tree deeper than this is a loop in a damaged file.
const MAX_DEPTH: usize = 200;
/// Flames nearer to each other than this are one light.
const FIRE_APART: f32 = 1.5;
/// A flame's light, tuned by eye: the scenes hold none for their flames.
const FIRE_COLOR: [f32; 3] = [1.6, 0.7, 0.25];
const FIRE_RANGE: f32 = 9.0;

struct Node {
    parent: Option<usize>,
    path: u32,
    name: String,
    transform: Obj,
    position: [f32; 3],
    rotation: [f32; 4],
    scale: [f32; 3],
    active: bool,
    layer: u32,
    components: Vec<Obj>,
}

impl Node {
    fn component(&self, class: i32) -> Option<&Obj> {
        self.components.iter().find(|c| c.class() == class)
    }

    /// Whether it is switched on and on one of the layers `seen`.
    fn shows(&self, seen: u32) -> bool {
        self.active && (seen >> (self.layer & 31)) & 1 != 0
    }
}

/// Whether `name` (lower case) holds one of `showcase.json`'s `words`.
fn says(name: &str, words: &[String]) -> bool {
    words.iter().any(|w| name.contains(w.as_str()))
}

/// Whether a picture goes on past its edge, over and over.
fn repeats(texture: &Value) -> bool {
    texture.at("m_TextureSettings").at("m_WrapU").int() == 0
}

/// Scale x y, then offset x y, of a picture on its surface.
fn placed(picture: &Value) -> [f32; 4] {
    let [sx, sy] = picture.at("m_Scale").vector();
    let [x, y] = picture.at("m_Offset").vector();
    [sx, sy, x, y]
}

/// The objects under `root`, parents first.
fn tree(session: &Session, root: &Obj) -> Result<Vec<Node>> {
    struct Next {
        object: Obj,
        parent: Option<usize>,
        path: String,
        depth: usize,
    }
    let mut nodes: Vec<Node> = Vec::new();
    let mut open = vec![Next { object: root.clone(), parent: None, path: String::new(), depth: 0 }];
    while let Some(next) = open.pop() {
        if next.depth > MAX_DEPTH {
            return Err(ArtError::Damaged("object tree"));
        }
        let object = next.object.read()?;
        let file = &next.object.file;
        let components: Vec<Obj> = object
            .at("m_Component")
            .list()
            .iter()
            .filter_map(|c| session.follow(file, c.at("component")))
            .collect();
        let transform = components
            .iter()
            .find(|c| matches!(c.class(), class::TRANSFORM | class::RECT_TRANSFORM))
            .ok_or(ArtError::Damaged("object tree"))?
            .clone();
        let t = transform.read()?;
        let on = next.parent.is_none_or(|p| nodes[p].active);
        let index = nodes.len();
        for child in t.at("m_Children").list().iter().rev() {
            let Some(child) = session.follow(&transform.file, child) else { continue };
            let Some(object) = session.follow(&child.file, child.read()?.at("m_GameObject")) else {
                continue;
            };
            let name = object.read()?.at("m_Name").text().to_owned();
            let path = if next.path.is_empty() { name } else { format!("{}/{name}", next.path) };
            open.push(Next { object, parent: Some(index), path, depth: next.depth + 1 });
        }
        nodes.push(Node {
            parent: next.parent,
            path: path_hash(&next.path),
            name: object.at("m_Name").text().to_owned(),
            position: t.at("m_LocalPosition").vector(),
            rotation: t.at("m_LocalRotation").vector(),
            scale: t.at("m_LocalScale").vector(),
            active: on && object.at("m_IsActive").int() != 0,
            layer: object.at("m_Layer").int() as u32,
            transform,
            components,
        });
    }
    Ok(nodes)
}

/// Every node's place in the world as the files have it.
fn places(nodes: &[Node]) -> Vec<Mat> {
    let mut out: Vec<Mat> = Vec::with_capacity(nodes.len());
    for n in nodes {
        let own = math::place(n.position, n.rotation, n.scale);
        out.push(n.parent.map_or(own, |p| math::mul(&out[p], &own)));
    }
    out
}

/// Every node's place `at` seconds into the idle. The root's own place is
/// left out: a champion stands at the middle.
fn standing(nodes: &[Node], clip: Option<&Clip>, at: f32) -> Result<Vec<Mat>> {
    let pose = clip.map(|c| c.pose(at)).transpose()?.unwrap_or_default();
    let mut out: Vec<Mat> = Vec::with_capacity(nodes.len());
    for n in nodes {
        let p = pose.get(&n.path).copied().unwrap_or_default();
        out.push(n.parent.map_or(IDENTITY, |parent| {
            let own = math::place(
                p.position.unwrap_or(n.position),
                p.rotation.unwrap_or(n.rotation),
                p.scale.unwrap_or(n.scale),
            );
            math::mul(&out[parent], &own)
        }));
    }
    Ok(out)
}

/// Whose material it is.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Owner {
    /// A piece of the champion, or what glows on it.
    Body,
    /// Something around the champion: only what glows is drawn.
    Around,
    Scene,
}

type Key = (*const Loaded, i64);

fn key(o: &Obj) -> Key {
    (Rc::as_ptr(&o.file), o.id)
}

struct Builder<'a> {
    session: &'a Session<'a>,
    words: &'static Showcase,
    pack: Pack,
    textures: HashMap<Key, Option<usize>>,
    shaders: HashMap<Key, Rc<Shader>>,
}

impl<'a> Builder<'a> {
    fn new(session: &'a Session<'a>) -> Self {
        Self {
            session,
            words: showcase(),
            pack: Pack { frames: 1, ..Pack::default() },
            textures: HashMap::new(),
            shaders: HashMap::new(),
        }
    }

    fn texture(&mut self, obj: &Obj) -> Option<usize> {
        if let Some(known) = self.textures.get(&key(obj)) {
            return *known;
        }
        // A picture that cannot be read leaves its surface in plain colour.
        let made = self.read_texture(obj).inspect_err(|e| log::debug!("texture: {e}")).ok();
        let index = made.map(|t| {
            self.pack.textures.push(t);
            self.pack.textures.len() - 1
        });
        self.textures.insert(key(obj), index);
        index
    }

    fn read_texture(&mut self, obj: &Obj) -> Result<Texture> {
        let t = obj.read()?;
        let (format, block, bytes) = match t.at("m_TextureFormat").int() {
            3 => ("rgb", 1, 3),
            4 => ("rgba", 1, 4),
            10 => ("dxt1", 4, 8),
            12 => ("dxt5", 4, 16),
            25 => ("bc7", 4, 16),
            28 | 29 => return self.crunched(obj, &t),
            _ => return Err(ArtError::Unsupported("texture format")),
        };
        let data = self.session.data(obj, t.at("image data").bytes(), t.at("m_StreamData"))?;
        let (mut w, mut h) = (t.at("m_Width").int() as u32, t.at("m_Height").int() as u32);
        let count = t.at("m_MipCount").int().max(1);
        let mut texture =
            Texture { format, width: 0, height: 0, levels: Vec::new(), repeat: repeats(&t) };
        let mut rest = &*data;
        for level in 0..count {
            let size = w.div_ceil(block) as usize * h.div_ceil(block) as usize * bytes;
            let (picture, after) =
                rest.split_at_checked(size).ok_or(ArtError::Damaged("texture"))?;
            rest = after;
            if w.max(h) <= MAX_TEXTURE || level + 1 == count {
                if texture.levels.is_empty() {
                    (texture.width, texture.height) = (w, h);
                }
                texture.levels.push(self.pack.store(picture.iter().copied()));
            }
            (w, h) = ((w / 2).max(1), (h / 2).max(1));
        }
        Ok(texture)
    }

    /// A picture packed a second time; it is unpacked to plain pixels here.
    fn crunched(&mut self, obj: &Obj, t: &Value) -> Result<Texture> {
        let data = self.session.data(obj, t.at("image data").bytes(), t.at("m_StreamData"))?;
        let (w, h) = (t.at("m_Width").int() as usize, t.at("m_Height").int() as usize);
        if w.max(h) > 2 * MAX_TEXTURE as usize {
            return Err(ArtError::Unsupported("texture size"));
        }
        let mut pixels = vec![0u32; w * h];
        texture2ddecoder::decode_unity_crunch(&data, w, h, &mut pixels)
            .map_err(|_| ArtError::Damaged("texture"))?;
        let rgba = pixels.iter().flat_map(|p| {
            let [b, g, r, a] = p.to_le_bytes();
            [r, g, b, a]
        });
        Ok(Texture {
            format: "rgba",
            width: w as u32,
            height: h as u32,
            levels: vec![self.pack.store(rgba)],
            repeat: repeats(t),
        })
    }

    /// Nameless where it cannot be read, as for one not known.
    fn shader(&mut self, file: &Rc<Loaded>, to: &Value) -> Rc<Shader> {
        let Some(obj) = self.session.follow(file, to) else { return Rc::default() };
        if let Some(known) = self.shaders.get(&key(&obj)) {
            return known.clone();
        }
        let read = obj.read().inspect_err(|e| log::debug!("shader: {e}"));
        let shader = Rc::new(read.map_or_else(|_| Shader::default(), |s| Shader::of(&s)));
        self.shaders.insert(key(&obj), shader.clone());
        shader
    }

    /// A material, or None for one this view does not draw. `of` is whose it is.
    fn material(&mut self, obj: &Obj, of: Owner) -> Result<Option<Material>> {
        let names = &self.words.material;
        let m = obj.read()?;
        let saved = m.at("m_SavedProperties");
        let pictures: HashMap<&str, &Value> = saved
            .at("m_TexEnvs")
            .entries()
            .filter(|(_, v)| v.at("m_Texture").at("m_PathID").int() != 0)
            .collect();
        let numbers: HashMap<&str, f32> =
            saved.at("m_Floats").entries().map(|(k, v)| (k, v.num())).collect();
        let number = |name: &str, otherwise: f32| numbers.get(name).copied().unwrap_or(otherwise);
        let colors: HashMap<&str, &Value> = saved.at("m_Colors").entries().collect();
        let shader = self.shader(&obj.file, m.at("m_Shader"));
        let look = self.words.effects.get(&shader.name);
        let kind = if of == Owner::Scene {
            // What lies behind is kept in part: it is see-through.
            let blends = number(&names.blend, 0.0) > 0.5;
            let clear = |kind| if blends && kind != Draw::Cutout { Draw::Clear } else { kind };
            let built = self.words.shaders.get(&shader.name).copied().map(clear);
            built.or(look.map(|_| Draw::Effect))
        } else {
            // A lit, painted surface is her; the effects around her lack one or
            // the other.
            let has = |list: &[String]| list.iter().any(|n| pictures.contains_key(n.as_str()));
            let painted = has(&names.base_maps);
            let body = of == Owner::Body && has(&names.body_marks) && painted;
            let solid = numbers.get(names.solid.as_str()).is_some_and(|&solid| {
                let color = colors.get(names.color.as_str()).map(|c| c.vector::<4>());
                solid > 0.5 || color.is_some_and(|c| c[3] == 0.0)
            });
            if painted && solid {
                Some(Draw::Body)
            } else {
                look.map(|_| Draw::Effect).or(body.then_some(Draw::Body))
            }
        };
        let Some(kind) = kind else {
            log::debug!("{} not drawn: {}", m.at("m_Name").text(), shader.name);
            return Ok(None);
        };
        // The first one of a list that the material has.
        let held =
            |list: &[String]| list.iter().find(|n| pictures.contains_key(n.as_str())).cloned();
        let mut picture = |name: &str| {
            let at = pictures.get(name)?;
            let obj = self.session.follow(&obj.file, at.at("m_Texture"))?;
            self.texture(&obj)
        };
        let body = kind == Draw::Body;
        let base = held(&names.base_maps).filter(|_| kind != Draw::Effect);
        let map_place = base.as_ref().map_or([1.0, 1.0, 0.0, 0.0], |n| {
            let [sx, sy, x, y] = placed(pictures[n.as_str()]);
            // A picture shrunk to nothing is one whose shader ignores this.
            let whole = |s: f32| if s == 0.0 { 1.0 } else { s };
            [whole(sx), whole(sy), x, y]
        });
        let tint = colors.get(names.tint.as_str()).filter(|_| kind == Draw::Shade);
        let color = tint.or_else(|| colors.get(names.color.as_str()));
        let keyword = |name: &str| m.at("m_ValidKeywords").list().iter().any(|k| k.text() == name);
        let shown = |name: &String| colors.get(name.as_str()).map_or([0.0; 3], |c| c.vector());
        let glow = (body && keyword(&names.glow.keyword)).then(|| Glow {
            strength: number(&names.glow.strength, 1.0),
            first: number(&names.glow.first, 1.0),
            second: number(&names.glow.second, 1.0),
            colors: names.glow.colors.each_ref().map(shown),
        });
        let mat_cap = (body && keyword(&names.mat_cap.keyword))
            .then(|| picture(&names.mat_cap.map))
            .flatten()
            .map(|map| {
                let [r, g, b] = shown(&names.mat_cap.color);
                let strength = number(&names.mat_cap.strength, 1.0);
                MatCap {
                    map,
                    color: [r * strength, g * strength, b * strength],
                    surface: number(&names.mat_cap.surface, 1.0),
                }
            });
        let cutout = kind == Draw::Cutout || (body && keyword(&names.cutout));
        let effect = look.filter(|_| kind == Draw::Effect).map(|e| {
            let one = |g: &Given<f32>| match g {
                Given::Fixed(n) => *n,
                Given::Named(name) => number(name, 0.0),
            };
            let places: HashMap<&str, &Value> = saved.at("m_TexEnvs").entries().collect();
            let four = |n: &Numbers| match n {
                Numbers::Each(list) => std::array::from_fn(|i| list.get(i).map_or(0.0, one)),
                Numbers::Whole(name) => {
                    match (colors.get(name.as_str()), places.get(name.as_str())) {
                        (Some(color), _) => color.vector(),
                        (None, Some(picture)) => placed(picture),
                        (None, None) => [0.0; 4],
                    }
                }
            };
            Effect {
                look: e.look,
                maps: e.maps.iter().map(|n| picture(n)).collect(),
                on: e
                    .on
                    .iter()
                    .map(|g| match g {
                        Given::Fixed(on) => *on,
                        Given::Named(name) => keyword(name),
                    })
                    .collect(),
                numbers: e.numbers.iter().map(four).collect(),
                blend: e.blend.each_ref().map(|b| one(b) as i32),
            }
        });
        let scenery = of == Owner::Scene;
        let mut layers = [None; 2];
        for (at, layer) in layers.iter_mut().zip(&names.layers) {
            if scenery && number(&layer.used, 0.0) > 0.5 {
                *at = picture(&layer.map);
            }
        }
        let lit = scenery && number(&names.use_light_map, 1.0) > 0.5;
        let linear = kind == Draw::Linear;
        let light = |n: f32| if linear { n.max(0.0).powf(1.0 / 2.2) } else { n };
        let kind = if linear { Draw::Surface } else { kind };
        Ok(Some(Material {
            map: base.and_then(|n| picture(&n)),
            map_place,
            normal_map: held(&names.normal_maps).filter(|_| body).and_then(|n| picture(&n)),
            metal_map: held(&names.metal_maps).filter(|_| body).and_then(|n| picture(&n)),
            light_map: if lit { picture(&names.light_map) } else { None },
            layers,
            color: color.map_or([1.0; 4], |c| c.vector()),
            light_high: light(number(&names.light_high, 1.0)),
            light_low: light(number(&names.light_low, 0.0)),
            glow,
            mat_cap,
            effect,
            cutoff: if cutout { number(&names.cutoff, 0.5) } else { 0.0 },
            two_sided: body || number(&shader.cull_by, shader.cull) < 0.5,
            fog: number(&names.fog, 1.0) > 0.5,
            // A material without an order of its own is drawn in its shader's.
            order: match m.at("m_CustomRenderQueue").int() {
                own if own >= 0 => own,
                _ => shader.queue,
            },
            kind,
        }))
    }

    fn materials(&mut self, renderer: &Obj, r: &Value, of: Owner) -> Result<Vec<Option<Material>>> {
        let list = r.at("m_Materials").list().iter();
        list.map(|m| match self.session.follow(&renderer.file, m) {
            Some(m) => self.material(&m, of),
            None => Ok(None),
        })
        .collect()
    }

    /// Adds one mesh: each of its parts (`only` some of them, where several
    /// objects share one mesh) with its own material.
    fn add(
        &mut self,
        name: &str,
        mesh: &Mesh,
        only: Option<std::ops::Range<usize>>,
        materials: Vec<Option<Material>>,
        skin: Option<(usize, Span)>,
    ) {
        let mirrored =
            |rows: &[[f32; 3]]| rows.iter().copied().map(math::mirror).collect::<Vec<_>>();
        let pack = &mut self.pack;
        let positions = pack.floats(&mirrored(&mesh.positions));
        let normals = (!mesh.normals.is_empty()).then(|| pack.floats(&mirrored(&mesh.normals)));
        let colors = (!mesh.colors.is_empty()).then(|| pack.floats(&mesh.colors));
        let uv = (!mesh.uv.is_empty()).then(|| pack.floats(&mesh.uv));
        let uv2 = (!mesh.uv2.is_empty()).then(|| pack.floats(&mesh.uv2));
        let thrice = |m: &Material| m.effect.as_ref().is_some_and(|e| e.look == Look::Kindle);
        let uv3 = materials.iter().flatten().any(thrice) && !mesh.uv3.is_empty();
        let uv3 = uv3.then(|| pack.floats(&mesh.uv3));
        let held = skin.map(|(bones, matrices)| {
            let ids = pack.store(mesh.bones.iter().flatten().flat_map(|b| b.to_le_bytes()));
            (bones, matrices, ids, pack.floats(&mesh.weights))
        });
        for (part, material) in mesh.parts_in(only).iter().zip(materials) {
            let Some(material) = material.filter(|_| !part.is_empty()) else { continue };
            // The mirror turns every triangle around, so each is wound back.
            let wound = part.as_chunks::<3>().0.iter().flat_map(|t| [t[0], t[2], t[1]]);
            let indices = pack.store(wound.flat_map(u32::to_le_bytes));
            pack.parts.push(Part {
                name: name.to_owned(),
                positions,
                normals,
                colors,
                uv,
                uv2,
                uv3,
                indices,
                skin: held.map(|(bones, matrices, ids, weights)| Skin {
                    bones,
                    ids,
                    weights,
                    matrices,
                }),
                fall: None,
                material,
            });
        }
    }
}

/// What a shader says of itself.
#[derive(Debug, Default)]
struct Shader {
    name: String,
    /// The sides it leaves out (0: none), and the material's number that says
    /// so in its place.
    cull: f32,
    cull_by: String,
    /// When it is drawn, where the material does not say.
    queue: i64,
}

impl Shader {
    fn of(shader: &Value) -> Shader {
        let form = shader.at("m_ParsedForm");
        // The one a graphics card of today takes, and what it draws first.
        let sub = form.at("m_SubShaders").first();
        // The first pass that draws (0): one may only photograph what is behind.
        let passes = sub.at("m_Passes");
        let draws = passes.list().iter().find(|p| p.at("m_Type").int() == 0);
        let pass = draws.unwrap_or(passes.first());
        let cull = pass.at("m_State").at("culling");
        let queue = sub.at("m_Tags").at("tags").entries().find(|(tag, _)| *tag == "QUEUE");
        Shader {
            name: form.at("m_Name").text().to_owned(),
            cull: cull.at("val").num(),
            cull_by: cull.at("name").text().to_owned(),
            queue: queue_number(queue.map_or("", |(_, name)| name.text())),
        }
    }
}

/// The engine's number for a queue's name, which may count on: `Geometry+50`.
fn queue_number(name: &str) -> i64 {
    let split = name.find(['+', '-']).unwrap_or(name.len());
    let (base, on) = name.split_at(split);
    let base = match base.to_ascii_lowercase().as_str() {
        "background" => 1000,
        "alphatest" => 2450,
        "transparent" => 3000,
        "overlay" => 4000,
        _ => 2000,
    };
    base + on.parse::<i64>().unwrap_or(0)
}

/// What a node draws, where it is switched on: the renderer, its record and
/// the mesh.
fn drawn(session: &Session, node: &Node) -> Result<Option<(Obj, Value, Obj)>> {
    let shown = node.active.then(|| meshed(session, node)).transpose()?.flatten();
    Ok(shown.filter(|(_, r, _)| r.at("m_Enabled").int() != 0))
}

/// The same, drawn or not.
fn meshed(session: &Session, node: &Node) -> Result<Option<(Obj, Value, Obj)>> {
    let skinned = node.component(class::SKINNED_MESH_RENDERER).map(|r| (r, r));
    let rigid = node.component(class::MESH_RENDERER).zip(node.component(class::MESH_FILTER));
    let Some((renderer, mesh_of)) = skinned.or(rigid) else { return Ok(None) };
    let r = renderer.read()?;
    let mesh = session.follow(&mesh_of.file, mesh_of.read()?.at("m_Mesh"));
    Ok(mesh.map(|mesh| (renderer.clone(), r, mesh)))
}

/// How what a node draws falls, if the game's script for that is on it.
fn falling(node: &Node, at: &Mat, words: &Showcase) -> Option<Fall> {
    let w = &words.falling;
    let scripts = node.components.iter().filter(|c| c.class() == class::SCRIPT);
    for script in scripts {
        // Any script may stand here: one that cannot be read is not this one.
        let read = script.read().inspect_err(|e| log::debug!("{}'s script: {e}", node.name));
        let Ok(s) = read else { continue };
        let n = |name: &String| s.at(name).num();
        let on = |name: &String| s.at(name).int() != 0;
        let life = w.life.each_ref().map(n);
        if life[1] <= 0.0 {
            continue;
        }
        let turns = on(&w.turns);
        let swirls = on(&w.swirls);
        let size = w.size.each_ref().map(n);
        return Some(Fall {
            life,
            spread: n(&w.spread),
            speed: w.speed.each_ref().map(n),
            damp: n(&w.damp),
            way: s.at(&w.way).vector(),
            turn: w.turn.each_ref().map(|t| if turns { s.at(t).vector() } else { [0.0; 3] }),
            swirl: if swirls { w.swirl.each_ref().map(n) } else { [0.0; 2] },
            ground: n(&w.ground),
            along: on(&w.along),
            slim: if on(&w.two_sizes) && size[0] > 0.0 { size[1] / size[0] } else { 1.0 },
            fast: on(&w.fast),
            colors: sparks::gradient(s.at(&w.colors)),
            place: [0, 1, 2].map(|i| {
                let axis = std::array::from_fn(|k| f32::from(u8::from(i == k)));
                math::mirror(math::direction(at, axis))
            }),
        });
    }
    None
}

/// A falling mesh as `Fall` wants it. Its own sets hold where each piece starts
/// (the second, and the third's first number) and its dice.
fn flakes(mut mesh: Mesh, at: &Mat) -> Mesh {
    let sets = mesh.uv2.iter().zip(&mesh.uv3).zip(&mesh.uv4);
    let (starts, dice): (Vec<_>, Vec<_>) = sets
        .map(|((&[x, y], &[z, when]), &[life, speed])| ([x, y, z], [when, life, speed, 1.0]))
        .unzip();
    let corners = mesh.positions.iter().zip(&starts);
    mesh.uv2 = corners.map(|(p, s)| [p[0] - s[0], p[1] - s[1]]).collect();
    mesh.positions = starts.into_iter().map(|s| math::point(at, s)).collect();
    mesh.colors = dice;
    mesh.normals.clear();
    mesh
}

/// A mesh and the node each of its bones is. One without bones hangs on its
/// own node, `at`.
fn jointed(
    session: &Session,
    (renderer, r, mesh): (&Obj, &Value, &Obj),
    at: usize,
    index: &HashMap<Key, usize>,
) -> Result<(Mesh, Vec<usize>)> {
    let mut mesh = mesh::read(session, mesh)?;
    let bones: Vec<usize> = if mesh.bones.is_empty() {
        mesh.bones = vec![[0; 4]; mesh.positions.len()];
        mesh.weights = vec![[1.0, 0.0, 0.0, 0.0]; mesh.positions.len()];
        mesh.bind = vec![IDENTITY];
        vec![at]
    } else {
        let list = r.at("m_Bones").list().iter();
        list.map(|p| {
            let bone = session.follow(&renderer.file, p);
            bone.and_then(|o| index.get(&key(&o)).copied()).unwrap_or(0)
        })
        .collect()
    };
    let count = bones.len().min(mesh.bind.len());
    if mesh.bones.iter().flatten().any(|b| usize::from(*b) >= count) {
        return Err(ArtError::Damaged("skeleton"));
    }
    Ok((mesh, bones))
}

/// Where `points` of a mesh stand when its bones do as `matrices` say.
fn posed<'a>(
    points: &'a [[f32; 3]],
    mesh: &'a Mesh,
    matrices: &'a [Mat],
) -> impl Iterator<Item = [f32; 3]> + 'a {
    points.iter().zip(&mesh.bones).zip(&mesh.weights).map(|((p, ids), weights)| {
        let mut v = [0.0; 3];
        for (bone, w) in ids.iter().zip(weights) {
            let moved = math::point(&matrices[usize::from(*bone)], *p);
            v = std::array::from_fn(|i| v[i] + moved[i] * w);
        }
        v
    })
}

/// The corners of a mesh's triangles one by one, as `Emitter::mesh` wants them.
fn corners(mesh: &Mesh) -> Vec<[f32; 12]> {
    // The mirror turns every triangle around, so each is wound back.
    let wound = mesh.parts.iter().flat_map(|p| p.as_chunks::<3>().0);
    let wound = wound.flat_map(|t| [t[0], t[2], t[1]]).map(|i| i as usize);
    wound
        .filter_map(|i| {
            let [x, y, z] = *mesh.positions.get(i)?;
            let [nx, ny, nz] = mesh.normals.get(i).copied().unwrap_or_default();
            let [u, v] = mesh.uv.get(i).copied().unwrap_or_default();
            let [r, g, b, a] = mesh.colors.get(i).copied().unwrap_or([1.0; 4]);
            Some([x, y, z, nx, ny, nz, u, v, r, g, b, a])
        })
        .collect()
}

/// How many places of a mesh's surface an emitter starts its pieces from.
const SPRINKLED: usize = 256;

/// Places spread evenly over triangles, each with the way they face there.
/// `at_corners`: only where the triangles have their corners.
fn sprinkled(triangles: &[[[f32; 3]; 3]], at_corners: bool, off: f32) -> Vec<[f32; 6]> {
    let sized = triangles.iter().map(|[a, b, c]| {
        let [u, v]: [[f32; 3]; 2] = [b, c].map(|p| std::array::from_fn(|i| p[i] - a[i]));
        let up = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        (up, math::far(up, [0.0; 3]))
    });
    let sized: Vec<_> = sized.collect();
    let all: f32 = sized.iter().map(|s| s.1).sum();
    let (mut out, mut past) = (Vec::new(), 0.0);
    for ([a, b, c], (up, size)) in triangles.iter().zip(sized).filter(|(_, s)| s.1 > 0.0) {
        past += size / all * SPRINKLED as f32;
        while (out.len() as f32) < past && out.len() < SPRINKLED {
            // Two runs that never line up, folded into the triangle.
            let n = out.len() as f32;
            let (mut s, mut t) = ((n * 0.754_877_7).fract(), (n * 0.569_840_3).fract());
            if at_corners {
                (s, t) = [(0.0, 0.0), (1.0, 0.0), (0.0, 1.0)][out.len() % 3];
            } else if s + t > 1.0 {
                (s, t) = (1.0 - s, 1.0 - t);
            }
            let up = up.map(|v| v / size);
            let p: [f32; 3] =
                std::array::from_fn(|i| a[i] + (b[i] - a[i]) * s + (c[i] - a[i]) * t + up[i] * off);
            out.push([p[0], p[1], p[2], up[0], up[1], up[2]]);
        }
    }
    out
}

/// Where an emitter sprinkles from, seen from itself, if it does: the surface of a mesh of
/// its own, or of one that is drawn, as it stands in the first pose.
// ponytail: what is drawn moves on without it; send the points per pose if
// flames are seen to stay behind.
fn sprinkles(
    session: &Session,
    file: &Rc<Loaded>,
    system: &Value,
    nodes: &[Node],
    pose: &[Mat],
    stand: &sparks::Stand,
) -> Result<Option<Vec<[f32; 6]>>> {
    let shape = sparks::on(system, "ShapeModule")
        .filter(|s| matches!(s.at("type").int(), sparks::MESH | sparks::RIGID | sparks::SKINNED));
    let Some(shape) = shape else { return Ok(None) };
    let mesh_of = |to: &Value| session.follow(file, to).ok_or(ArtError::Missing("mesh"));
    let own = shape.at("type").int() == sparks::MESH;
    let mesh = if own {
        mesh::read(session, &mesh_of(shape.at("m_Mesh"))?)?
    } else {
        let field = match shape.at("type").int() {
            sparks::RIGID => "m_MeshRenderer",
            _ => "m_SkinnedMeshRenderer",
        };
        let renderer = key(&mesh_of(shape.at(field))?);
        let holds = |n: &Node| {
            let parts = [class::MESH_RENDERER, class::SKINNED_MESH_RENDERER];
            parts.iter().any(|c| n.component(*c).is_some_and(|o| key(o) == renderer))
        };
        let at = nodes.iter().position(holds).ok_or(ArtError::Missing("mesh"))?;
        let Some((renderer, r, mesh)) = meshed(session, &nodes[at])? else {
            return Err(ArtError::Missing("mesh"));
        };
        let index = nodes.iter().enumerate().map(|(i, n)| (key(&n.transform), i)).collect();
        let (mut mesh, bones) = jointed(session, (&renderer, &r, &mesh), at, &index)?;
        let bones = bones.iter().zip(&mesh.bind).map(|(b, bind)| math::mul(&pose[*b], bind));
        let bones: Vec<Mat> = bones.collect();
        let standing = posed(&mesh.positions, &mesh, &bones).collect();
        mesh.positions = standing;
        let m = stand.places.first().copied().unwrap_or_default();
        for p in &mut mesh.positions {
            let [x, y, z] = [p[0] - m[3], p[1] - m[7], p[2] - m[11]];
            *p = std::array::from_fn(|i| {
                (m[i] * x + m[i + 4] * y + m[i + 8] * z) / stand.wide[i].max(1e-6)
            });
        }
        mesh
    };
    let one = shape.at("m_MeshMaterialIndex").int() as usize;
    let only = (shape.at("m_UseMeshMaterialIndex").int() != 0).then(|| one..one + 1);
    let corner = |i: &u32| mesh.positions.get(*i as usize).copied().unwrap_or_default();
    let triangles = mesh.parts_in(only).iter().flat_map(|p| p.as_chunks::<3>().0);
    let triangles: Vec<_> = triangles.map(|t| t.each_ref().map(corner)).collect();
    let at_corners = shape.at("placementMode").int() == 0;
    let points = sprinkled(&triangles, at_corners, shape.at("m_MeshNormalOffset").num());
    if points.is_empty() {
        Err(ArtError::Missing("mesh"))
    } else {
        Ok(Some(points))
    }
}

/// What a champion's animator plays.
#[derive(Default)]
struct Clips {
    /// The idle the champion screen shows, else the one of a fight, and the
    /// ones played now and then in between. Empty for who has none.
    idles: Vec<Clip>,
    /// The moves of a fight.
    moves: Vec<Clip>,
}

fn clips(session: &Session, animator: &Obj, nodes: &[Node], words: &Showcase) -> Result<Clips> {
    let Some(controller) = session.follow(&animator.file, animator.read()?.at("m_Controller"))
    else {
        return Ok(Clips::default());
    };
    let c = controller.read()?;
    let own = c.at("m_AnimationClips").list().iter();
    let swapped = c.at("m_Clips").list().iter().map(|s| s.at("m_OverrideClip"));
    let bones: HashSet<u32> = nodes.iter().map(|n| n.path).collect();
    let mut standing: Vec<(String, usize, Clip)> = Vec::new();
    let mut others: Vec<(String, usize, Clip)> = Vec::new();
    let mut moves: Vec<(String, usize, Clip)> = Vec::new();
    for clip in own.chain(swapped) {
        let Some(clip) = session.follow(&controller.file, clip) else { continue };
        let clip = clip.read()?;
        let name = clip.at("m_Name").text().to_ascii_lowercase();
        let idle = name.contains(&words.idle_word);
        let interruption = says(&name, &words.interruption);
        let no_move = interruption || says(&name, &words.not_move);
        if says(&name, &words.not_idle) || (!idle && no_move) {
            continue;
        }
        let other = !idle || interruption;
        let clip = match Clip::parse(&clip) {
            Ok(clip) => clip,
            // She stands without it.
            Err(e) if other => {
                log::debug!("{name} not played: {e}");
                continue;
            }
            Err(e) => return Err(e),
        };
        let list = match (idle, other) {
            (false, _) => &mut moves,
            (true, true) => &mut others,
            (true, false) => &mut standing,
        };
        list.push((name, clip.moves(&bones), clip));
    }
    // Her effects have idles of their own, which move a handful of objects:
    // only a clip that moves about as much as the fullest standing one is hers.
    let fullest = standing.iter().map(|i| i.1).max().unwrap_or(0);
    for list in [&mut standing, &mut others, &mut moves] {
        list.retain(|i| i.1 > 0 && i.1 * 2 >= fullest);
    }
    // The last one listed wins: the champion screen's states come last.
    let shown = standing.iter().rposition(|i| i.0.contains(&words.showcase_word));
    let Some(at) = shown.or(standing.len().checked_sub(1)) else { return Ok(Clips::default()) };
    // One clip may stand in several states.
    for list in [&mut others, &mut moves] {
        list.sort_by(|a, b| a.0.cmp(&b.0));
        list.dedup_by(|a, b| a.0 == b.0);
    }
    let idles = [standing.swap_remove(at)].into_iter().chain(others);
    Ok(Clips {
        idles: idles.map(|i| i.2).collect(),
        moves: moves.into_iter().map(|i| i.2).filter(|c| c.seconds > 0.0).collect(),
    })
}

/// The object named `name` in the bundles `bundle` may mean. Several bundles
/// may start alike (`…_Metamorph_1`), so each is asked whether it really
/// holds it.
fn model_root(session: &Session, bundle: &str, name: &str) -> Result<Obj> {
    let mut unread = None;
    for files in session.find(bundle) {
        let files = match files {
            Ok(files) => files,
            Err(e) => {
                unread = unread.or(Some(e));
                continue;
            }
        };
        for file in &files {
            for id in file.objects.all(class::ASSET_BUNDLE) {
                let held = Obj { file: file.clone(), id }.read()?;
                for (path, at) in held.at("m_Container").entries() {
                    let last = path.rsplit('/').next().unwrap_or(path);
                    if !last.trim_end_matches(".prefab").eq_ignore_ascii_case(name) {
                        continue;
                    }
                    let found = session.follow(file, at.at("asset"));
                    if let Some(root) = found.filter(|o| o.class() == class::GAME_OBJECT) {
                        return Ok(root);
                    }
                }
            }
        }
    }
    Err(unread.unwrap_or(ArtError::Missing("model")))
}

/// The models bundle `name` holds, by the names [`champion_in`] takes. Their
/// low-detail copies (`…_LOD`) are left out.
pub fn prefabs(library: &Library, name: &str) -> Result<Vec<String>> {
    let session = Session::new(library);
    let files = session.find(name).next().ok_or(ArtError::Missing("bundle"))??;
    let mut found = Vec::new();
    for file in &files {
        for id in file.objects.all(class::ASSET_BUNDLE) {
            let held = Obj { file: file.clone(), id }.read()?;
            // A model stands at the top; skills and icons lie in folders.
            for (path, at) in held.at("m_Container").entries().filter(|(p, _)| !p.contains('/')) {
                let found_at = session.follow(file, at.at("asset"));
                let model = found_at.is_some_and(|o| o.class() == class::GAME_OBJECT);
                if model && !path.to_ascii_lowercase().ends_with(LOW_DETAIL) {
                    found.push(path.trim_end_matches(".prefab").to_owned());
                }
            }
        }
    }
    found.sort();
    found.dedup();
    Ok(found)
}

/// The end of a model's low-detail copy, which shares its bundle.
const LOW_DETAIL: &str = "_lod";

/// The champion model `name` (one form, one look), standing.
pub fn champion(library: &Library, name: &str) -> Result<Pack> {
    champion_in(library, name, name)
}

/// The model `name` out of the bundle `bundle` (see [`prefabs`]).
pub fn champion_in(library: &Library, bundle: &str, name: &str) -> Result<Pack> {
    let session = Session::new(library);
    let nodes = tree(&session, &model_root(&session, bundle, name)?)?;
    let mut b = Builder::new(&session);
    let words = b.words;
    let clips = match nodes.iter().find_map(|n| n.component(class::ANIMATOR)) {
        Some(animator) => clips(&session, animator, &nodes, words)?,
        None => Clips::default(),
    };
    let mut poses: Vec<Vec<Mat>> = Vec::new();
    let idles = clips.idles.iter().map(|c| (c, false));
    for (clip, battle) in idles.chain(clips.moves.iter().map(|c| (c, true))) {
        let seconds = clip.seconds.clamp(0.0, MAX_SECONDS);
        let frames = ((seconds * POSES_PER_SECOND).round() as usize).max(1);
        if battle && poses.len() + frames > MAX_POSES {
            break;
        }
        b.pack.motions.push(Motion { first: poses.len(), frames, seconds, battle });
        for f in 0..frames {
            poses.push(standing(&nodes, Some(clip), seconds * f as f32 / frames as f32)?);
        }
    }
    if poses.is_empty() {
        // It stands as it was built.
        poses.push(standing(&nodes, None, 0.0)?);
    }
    let frames = poses.len();
    let index: HashMap<Key, usize> =
        nodes.iter().enumerate().map(|(i, n)| (key(&n.transform), i)).collect();
    let (mut low, mut high) = ([f32::MAX; 3], [f32::MIN; 3]);
    for (at, node) in nodes.iter().enumerate() {
        if node.layer == words.mask_layer {
            continue;
        }
        let lower = node.name.to_ascii_lowercase();
        let of = if says(&lower, &words.not_body) { Owner::Around } else { Owner::Body };
        let Some((renderer, r, mesh)) = drawn(&session, node)? else { continue };
        let materials = b.materials(&renderer, &r, of)?;
        if materials.iter().all(Option::is_none) {
            continue;
        }
        let body = materials.iter().flatten().any(|m| m.kind == Draw::Body);
        let (mesh, bones) = match jointed(&session, (&renderer, &r, &mesh), at, &index) {
            Ok(read) => read,
            // One odd effect is a gap around her, not a missing champion.
            Err(e) if !body => {
                log::debug!("{} not drawn: {e}", node.name);
                continue;
            }
            Err(e) => return Err(e),
        };
        let count = bones.len().min(mesh.bind.len());
        let matrix =
            |frame: usize, bone: usize| math::mul(&poses[frame][bones[bone]], &mesh.bind[bone]);
        let first: Vec<Mat> = (0..count).map(|b| matrix(0, b)).collect();
        // The view makes room for the champion, not for what glows around them.
        let points = if body { mesh.positions.as_slice() } else { &[] };
        for v in posed(points, &mesh, &first) {
            let v = math::mirror(v);
            if v[1] < PARKED {
                continue;
            }
            low = std::array::from_fn(|i| low[i].min(v[i]));
            high = std::array::from_fn(|i| high[i].max(v[i]));
        }
        let mut rows: Vec<[f32; 12]> = Vec::with_capacity(frames * count);
        for frame in 0..frames {
            for bone in 0..count {
                let m = math::mirror_mat(&matrix(frame, bone));
                rows.push(std::array::from_fn(|i| m[i]));
            }
        }
        let matrices = b.pack.floats(&rows);
        b.add(&node.name, &mesh, None, materials, Some((count, matrices)));
    }
    // She stands without them.
    if let Err(e) = emitters(&session, &mut b, &nodes, &poses, u32::MAX) {
        log::debug!("sparks: {e}");
    }
    if b.pack.parts.iter().all(|p| p.material.kind != Draw::Body) {
        return Err(ArtError::Missing("model"));
    }
    b.pack.bounds = [low, high];
    b.pack.frames = frames;
    Ok(b.pack)
}

/// Reads what gives off sparks and smoke.
fn emitters(
    session: &Session,
    b: &mut Builder,
    nodes: &[Node],
    poses: &[Vec<Mat>],
    seen: u32,
) -> Result<()> {
    let mut systems = Vec::new();
    // Set off by another one's pieces, not by itself.
    let mut led: HashSet<Key> = HashSet::new();
    for (at, node) in nodes.iter().enumerate() {
        let system = node.component(class::PARTICLE_SYSTEM);
        let renderer = node.component(class::PARTICLE_SYSTEM_RENDERER);
        let Some((system, renderer)) = system.zip(renderer).filter(|_| node.shows(seen)) else {
            continue;
        };
        let s = system.read()?;
        let sub = s.at("SubModule");
        if sub.at("enabled").int() != 0 {
            let list = sub.at("subEmitters").list().iter();
            led.extend(
                list.filter_map(|e| session.follow(&system.file, e.at("emitter"))).map(|o| key(&o)),
            );
        }
        systems.push((at, key(system), s, renderer));
    }
    for (at, id, s, renderer) in systems {
        let (node, r) = (&nodes[at], renderer.read()?);
        if led.contains(&id) || r.at("m_Enabled").int() == 0 {
            continue;
        }
        let stand = sparks::stand(&s, node.scale, poses.iter().map(|p| p[at]));
        let points = match sprinkles(session, &renderer.file, &s, nodes, &poses[0], &stand) {
            Ok(points) => points,
            Err(e) => {
                log::debug!("{} not flown: {e}", node.name);
                continue;
            }
        };
        let mut held = sparks::Held::default();
        for what in sparks::drawn(&s, &r) {
            let Some(emitter) = sparks::emitter(&node.name, &s, &r, &stand, what) else {
                log::debug!("{} not flown", node.name);
                break;
            };
            let trails = what == sparks::Drawn::Trails;
            let material = r.at("m_Materials").list().get(usize::from(trails));
            let material = material.and_then(|m| session.follow(&renderer.file, m));
            let Some(material) = material else { continue };
            let Some(material) = b.material(&material, Owner::Around)? else { continue };
            if held.places.len == 0 {
                held.places = b.pack.floats(&stand.places);
                held.points = points.as_ref().map(|p| b.pack.floats(p));
            }
            held.mesh = None;
            if what == sparks::Drawn::Meshes {
                // ponytail: the first one where several take turns.
                let mesh = session.follow(&renderer.file, r.at("m_Mesh"));
                let Some(Ok(mesh)) = mesh.map(|m| mesh::read(session, &m)) else {
                    log::debug!("{} not flown: no mesh", node.name);
                    continue;
                };
                let mesh = corners(&mesh);
                (held.mesh, held.corners) = (Some(b.pack.floats(&mesh)), mesh.len());
            }
            b.pack.emitters.push(emitter(material, held));
        }
    }
    Ok(())
}

/// Which of the renderer's materials are flames.
fn burns(session: &Session, renderer: &Obj, r: &Value, words: &Showcase) -> Result<Vec<bool>> {
    let list = r.at("m_Materials").list().iter();
    list.map(|m| {
        let Some(m) = session.follow(&renderer.file, m) else { return Ok(false) };
        let name = m.read()?.at("m_Name").text().to_ascii_lowercase();
        Ok(says(&name, &words.fire) && !says(&name, &words.not_fire))
    })
    .collect()
}

/// The showcase scene `name`: what stands around a champion, and its light.
pub fn scene(library: &Library, name: &str) -> Result<Pack> {
    let session = Session::new(library);
    let files = session.find(name).next().ok_or(ArtError::Missing("scene"))??;
    let mut b = Builder::new(&session);
    let mut nodes: Vec<Node> = Vec::new();
    let mut mood = Mood {
        background: [0.0; 3],
        ambient: [[1.0; 3]; 3],
        lights: Vec::new(),
        lamps: Vec::new(),
        fog: None,
        angle: None,
    };
    let rgb = |v: &Value| v.vector::<3>();
    for file in &files {
        for id in file.objects.all(class::TRANSFORM) {
            let t = Obj { file: file.clone(), id }.read()?;
            if t.at("m_Father").at("m_PathID").int() != 0 {
                continue;
            }
            let Some(root) = session.follow(file, t.at("m_GameObject")) else { continue };
            let shift = nodes.len();
            nodes.extend(
                tree(&session, &root)?
                    .into_iter()
                    .map(|n| Node { parent: n.parent.map(|p| p + shift), ..n }),
            );
        }
        for id in file.objects.all(class::RENDER_SETTINGS) {
            let s = Obj { file: file.clone(), id }.read()?;
            mood.ambient = ["m_AmbientSkyColor", "m_AmbientEquatorColor", "m_AmbientGroundColor"]
                .map(|n| rgb(s.at(n)));
            mood.fog = (s.at("m_Fog").int() != 0).then(|| Fog {
                color: rgb(s.at("m_FogColor")),
                start: s.at("m_LinearFogStart").num(),
                end: s.at("m_LinearFogEnd").num(),
            });
        }
    }
    let world = places(&nodes);
    let mut fires: Vec<[f32; 3]> = Vec::new();
    // Which layers the scene's own camera shows.
    let mut seen = u32::MAX;
    for (node, at) in nodes.iter().zip(&world).filter(|(n, _)| n.active) {
        if let Some(camera) = node.component(class::CAMERA) {
            let c = camera.read()?;
            if c.at("m_Enabled").int() != 0 && mood.angle.is_none() {
                seen = c.at("m_CullingMask").at("m_Bits").int() as u32;
                mood.background = rgb(c.at("m_BackGroundColor"));
                mood.angle = Some(c.at("field of view").num());
            }
        }
        if let Some(light) = node.component(class::LIGHT) {
            let l = light.read()?;
            let strength = l.at("m_Intensity").num();
            let color = rgb(l.at("m_Color")).map(|c| c * strength);
            match l.at("m_Type").int() {
                _ if l.at("m_Enabled").int() == 0 => {}
                1 => {
                    let direction = math::mirror(math::direction(at, [0.0, 0.0, 1.0]));
                    mood.lights.push(Light { direction, color });
                }
                2 => mood.lamps.push(Lamp {
                    at: math::mirror(math::point(at, [0.0; 3])),
                    color,
                    range: l.at("m_Range").num(),
                    fire: false,
                }),
                _ => {}
            }
        }
    }
    for (node, at) in nodes.iter().zip(&world) {
        if !node.shows(seen) {
            continue;
        }
        let Some((renderer, r, mesh)) = drawn(&session, node)? else { continue };
        let materials = b.materials(&renderer, &r, Owner::Scene)?;
        let burns = burns(&session, &renderer, &r, b.words)?;
        let shows = materials.iter().any(Option::is_some);
        if !shows && !burns.contains(&true) {
            continue;
        }
        // One odd mesh is a gap in the scenery, not a missing scene.
        let read = mesh::read(&session, &mesh).inspect_err(|e| log::debug!("scene mesh: {e}"));
        let Ok(mut mesh) = read else { continue };
        let merged = r.at("m_StaticBatchInfo");
        let count = merged.at("subMeshCount").int() as usize;
        let first = merged.at("firstSubMesh").int() as usize;
        let only = (count > 0).then(|| first..first + count);
        if let Some(fall) = falling(node, at, b.words).filter(|_| shows) {
            let first = b.pack.parts.len();
            b.add(&node.name, &flakes(mesh, at), None, materials, None);
            for part in &mut b.pack.parts[first..] {
                part.fall = Some(fall.clone());
                part.material.two_sided = true;
            }
            continue;
        }
        if only.is_none() {
            mesh.moved(at);
        }
        let parts = mesh.parts_in(only.clone()).iter().zip(burns);
        let flames = parts.filter(|(_, burns)| *burns).flat_map(|(part, _)| part);
        for p in flames.filter_map(|v| mesh.positions.get(*v as usize)) {
            let p = math::mirror(*p);
            let apart = |q: &[f32; 3]| math::far(p, *q) > FIRE_APART;
            if fires.iter().all(apart) {
                fires.push(p);
            }
        }
        if shows {
            b.add(&node.name, &mesh, only, materials, None);
        }
    }
    // The scene stands without them.
    if let Err(e) = emitters(&session, &mut b, &nodes, &[world], seen) {
        log::debug!("scene sparks: {e}");
    }
    mood.lamps.extend(fires.into_iter().map(|at| Lamp {
        at,
        color: FIRE_COLOR,
        range: FIRE_RANGE,
        fire: true,
    }));
    let away = |l: &Lamp| math::far(l.at, [0.0; 3]);
    mood.lamps.sort_by(|a, b| a.fire.cmp(&b.fire).then(away(a).total_cmp(&away(b))));
    b.pack.mood = Some(mood);
    Ok(b.pack)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_queue_counts_on_from_its_name() {
        assert_eq!(queue_number("Transparent"), 3000);
        assert_eq!(queue_number("Transparent+0"), 3000);
        assert_eq!(queue_number("Geometry+50"), 2050);
        assert_eq!(queue_number("AlphaTest-10"), 2440);
        assert_eq!(queue_number(""), 2000);
    }

    #[test]
    fn a_shader_says_which_sides_it_draws_where_it_draws() {
        let map = |of: Vec<(&str, Value)>| {
            Value::Map(of.into_iter().map(|(name, v)| (name.into(), v)).collect())
        };
        let pass = |kind: i64, by: &str| {
            let culling = map(vec![("val", Value::Num(0.0)), ("name", Value::Text(by.into()))]);
            map(vec![("m_Type", Value::Int(kind)), ("m_State", map(vec![("culling", culling)]))])
        };
        // It photographs what is behind it first.
        let passes = Value::List(vec![pass(2, "none"), pass(0, "sides")]);
        let subs = Value::List(vec![map(vec![("m_Passes", passes)])]);
        let shader = map(vec![("m_ParsedForm", map(vec![("m_SubShaders", subs)]))]);
        assert_eq!(Shader::of(&shader).cull_by, "sides");
    }

    #[test]
    fn a_surface_is_sprinkled_evenly_the_way_it_faces() {
        // Two triangles on the ground, the second one three times as large.
        let wide = |w: f32| [[0.0, 0.0, 0.0], [0.0, 0.0, 1.0], [w, 0.0, 0.0]];
        let points = sprinkled(&[wide(-1.0), wide(3.0)], false, 0.5);
        assert_eq!(points.len(), SPRINKLED);
        // The first point is the corner the two share.
        let left = points.iter().filter(|p| p[0] <= 0.0).count();
        assert_eq!(left, SPRINKLED / 4);
        // They face up and down, and start half a metre off the surface.
        assert!(points.iter().all(|p| p[1] == p[4] * 0.5 && p[4].abs() == 1.0));
        let corners = sprinkled(&[wide(3.0)], true, 0.0);
        assert!(corners.iter().all(|p| wide(3.0).contains(&[p[0], p[1], p[2]])));
    }
}
