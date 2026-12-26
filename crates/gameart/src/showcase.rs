//! What this crate needs to know of the game's own names: material
//! properties, shaders, words in clip names. All of it is in `showcase.json`
//! beside this crate, which says in its `_comment` keys what each is for and
//! how it was found. Keys starting `_` are notes and never ship.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::OnceLock;

/// Without the notes (`build.rs`).
const JSON: &str = include_str!(concat!(env!("OUT_DIR"), "/showcase.json"));

/// The words, read once.
pub fn showcase() -> &'static Showcase {
    static SHOWCASE: OnceLock<Showcase> = OnceLock::new();
    SHOWCASE.get_or_init(|| serde_json::from_str(JSON).expect("showcase.json matches its types"))
}

/// How to find and draw a champion model and her scene (the `_comment` of `showcase.json`).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Showcase {
    pub install: Install,
    pub names: Names,
    pub looks: Looks,
    /// The start of every showcase scene's bundle name.
    pub scene_prefix: String,
    pub idle_word: String,
    /// In the name of the idle the champion screen plays.
    pub showcase_word: String,
    /// In the name of an idle played now and then between rounds of hers.
    pub interruption: Vec<String>,
    pub not_idle: Vec<String>,
    /// In the name of a clip that is no move of a fight worth showing.
    pub not_move: Vec<String>,
    pub not_body: Vec<String>,
    /// The layer of a champion's objects that only feed the game's glow.
    pub mask_layer: u32,
    /// In the name of a scene's flame material, and what is none after all.
    pub fire: Vec<String>,
    pub not_fire: Vec<String>,
    pub falling: ShowcaseFalling,
    pub material: ShowcaseMaterial,
    /// Shader name → how the 3D view draws it; one not listed is not drawn.
    pub shaders: HashMap<String, Draw>,
    /// Shader name → how what burns and glows is drawn (`_effectsComment`).
    pub effects: HashMap<String, ShowcaseEffect>,
}

/// Where the launcher installs the game: `%LOCALAPPDATA%/<launcher>/<apps>/
/// <any>/<build>/<exe>`.
#[derive(Debug, Deserialize)]
pub struct Install {
    pub launcher: String,
    pub apps: String,
    pub build: String,
    pub exe: String,
}

/// Where the client keeps the characters' names (`_namesComment`).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Names {
    /// The folder below Unity's data folder, one subfolder per game version.
    pub folder: String,
    /// A name's key is `<key><type id><keyEnd>`.
    pub key: String,
    pub key_end: String,
    /// In a model's bundle name, before her type id.
    pub id_mark: String,
}

/// The keys of a character's looks in that game data (`_looksComment`).
#[derive(Debug, Clone, Deserialize)]
pub struct Looks {
    pub skins: String,
    pub model: String,
    pub scene: String,
}

/// The fields of the game's script that lets snow and leaves fall
/// (`_fallingComment`). Pairs are least and most, or from and to.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShowcaseFalling {
    pub life: [String; 2],
    pub spread: String,
    pub speed: [String; 2],
    pub damp: String,
    pub way: String,
    pub turns: String,
    pub turn: [String; 2],
    pub swirls: String,
    pub swirl: [String; 2],
    pub ground: String,
    pub along: String,
    pub fast: String,
    pub two_sizes: String,
    /// The largest width and height of a piece.
    pub size: [String; 2],
    pub colors: String,
}

/// The formula an effect is drawn by (`viewer/effects.ts`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Look {
    Pan,
    Burn,
    Edge,
    Bolt,
    Plain,
    Strip,
    Fade,
    Tinted,
    Heat,
    Steam,
    Ash,
    Puff,
    Ebb,
    Flame,
    Throb,
    Dust,
    Shaft,
    Flow,
    Mist,
    Wisp,
    Drift,
    Lava,
    Glint,
    Wick,
    Glyph,
    Cloud,
    Ice,
    Tide,
    Arc,
    Jolt,
    Prism,
    Halo,
    Molten,
    Decal,
    Shield,
    Twinkle,
    Skull,
    Tinge,
    Bubble,
    Soot,
    Drip,
    Blood,
    Eddy,
    Rise,
    Orb,
    Fume,
    Bark,
    Blaze,
    Rays,
    Ghost,
    Breath,
    Flash,
    Ring,
    Flare,
    Swirl,
    Whirl,
    Brew,
    Gem,
    Glitter,
    Nimbus,
    Tear,
    Ball,
    Dark,
    Frost,
    Crystal,
    Sheen,
    Spirit,
    Revive,
    Kindle,
}

/// A value of its own, or the name of what holds it.
#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub enum Given<T> {
    Fixed(T),
    Named(String),
}

/// Four numbers: one property that holds them all, or each on its own.
#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub enum Numbers {
    Whole(String),
    Each(Vec<Given<f32>>),
}

#[derive(Debug, Deserialize)]
pub struct ShowcaseEffect {
    pub look: Look,
    pub maps: Vec<String>,
    /// The material's keywords.
    pub on: Vec<Given<bool>>,
    pub numbers: Vec<Numbers>,
    pub blend: [Given<f32>; 2],
}

/// How the 3D view draws a surface: the kinds `showcase.shaders` names, and
/// `Body` for a champion's own.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Draw {
    Body,
    Surface,
    Cutout,
    /// A `Surface` whose light numbers are for linear colour. They are turned
    /// when it is read, so the view never sees this kind.
    Linear,
    Clear,
    Shade,
    /// What burns and glows (`showcase.effects`).
    Effect,
}

/// One more picture of a ground, and the switch that says it is used.
#[derive(Debug, Deserialize)]
pub struct ShowcaseLayer {
    pub map: String,
    #[serde(rename = "use")]
    pub used: String,
}

/// What a champion's surface gives off by itself.
#[derive(Debug, Deserialize)]
pub struct ShowcaseGlow {
    /// The material's keyword that switches it on.
    pub keyword: String,
    pub strength: String,
    pub first: String,
    pub second: String,
    pub colors: [String; 3],
}

/// A champion's sheen that turns with the eye.
#[derive(Debug, Deserialize)]
pub struct ShowcaseMatCap {
    /// The material's keyword that switches it on.
    pub keyword: String,
    pub map: String,
    pub color: String,
    pub strength: String,
    /// What the lit surface is multiplied by under it.
    pub surface: String,
}

/// The material properties the 3D view reads.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShowcaseMaterial {
    pub base_maps: Vec<String>,
    pub normal_maps: Vec<String>,
    pub metal_maps: Vec<String>,
    /// How much of a part is solid, where its shader can turn it into light.
    pub solid: String,
    pub light_map: String,
    /// A champion's own surface carries at least one of these.
    pub body_marks: Vec<String>,
    pub color: String,
    pub tint: String,
    pub use_light_map: String,
    pub light_high: String,
    /// What is behind it shows through: a surface drawn as `clear`.
    pub blend: String,
    /// The pictures a ground mixes into its own, by its vertex colours.
    pub layers: Vec<ShowcaseLayer>,
    pub light_low: String,
    pub glow: ShowcaseGlow,
    pub mat_cap: ShowcaseMatCap,
    /// The keyword that lets a body leave out what is below `cutoff`.
    pub cutout: String,
    pub cutoff: String,
    pub fog: String,
}
