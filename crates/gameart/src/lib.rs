//! Champion models and showcase scenes, read from the game's own files.
//!
//! Nothing of the game is shipped: this crate reads what the installed client
//! has downloaded, the moment a user opens one. The game does not have to
//! run. What is not on this PC is an [`ArtError::Missing`], never a guess.
//!
//! Field names starting `m_` are the Unity engine's own file format, the same
//! in every Unity game, and stay in this crate. Everything THIS game named —
//! material properties, shaders, words in clip names — is in `showcase.json`.

mod bundle;
mod clip;
mod install;
mod library;
mod math;
mod mesh;
mod names;
mod objects;
mod pack;
mod read;
mod showcase;
mod sparks;
mod sprites;
mod stage;
mod value;

pub use install::{find_game, is_game};
pub use library::{bundle_files, Library};
pub use names::{looks, names, type_id, LookOf};
pub use pack::{Material, Pack, Part};
pub use showcase::{showcase, Draw, Look, Showcase};
pub use sprites::{sprites, Sprite};
pub use stage::{champion, champion_in, prefabs, scene};

#[derive(Debug, thiserror::Error)]
pub enum ArtError {
    #[error("not on this PC: {0}")]
    Missing(&'static str),
    #[error("damaged file: {0}")]
    Damaged(&'static str),
    #[error("not readable by this version: {0}")]
    Unsupported(&'static str),
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

pub type Result<T> = std::result::Result<T, ArtError>;
