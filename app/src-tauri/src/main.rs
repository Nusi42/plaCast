//! plaCast: lists the characters of the game installed on this PC, hands one
//! to the page as a pack (`viewer/pack.ts`), and saves what the page exports.
//! Nothing of the game is shipped; everything is read from the user's install.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use gameart::{ArtError, Library, Pack};
use percent_encoding::percent_decode;
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, WebviewWindow};

/// The list of the game's files, kept while the folders stay as they were.
#[derive(Default)]
struct Files(Mutex<Option<(PathBuf, Arc<Library>)>>);

impl Files {
    fn of(&self, build: &Path) -> Result<Arc<Library>, String> {
        let mut held = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((of, library)) = held.as_ref() {
            if of == build && library.is_current(build) {
                return Ok(library.clone());
            }
        }
        let saved = std::env::temp_dir().join("placast-files.json");
        let library = Arc::new(Library::open(build, &saved).map_err(say)?);
        *held = Some((build.to_owned(), library.clone()));
        Ok(library)
    }
}

fn say(e: ArtError) -> String {
    e.to_string()
}

/// Runs `work` on the list of `build`'s files, off the window's thread: the
/// first list of a fresh PC takes a while.
async fn with_files<T: Send + 'static>(
    app: AppHandle,
    build: PathBuf,
    work: impl FnOnce(&Library) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || work(&*app.state::<Files>().of(&build)?))
        .await
        .map_err(|e| e.to_string())?
}

/// The game where the launcher puts it, if it is there.
#[tauri::command]
fn find_game() -> Option<PathBuf> {
    gameart::find_game()
}

/// A game folder the user picks; None where they cancel or it holds no game.
#[tauri::command]
async fn choose_game(window: WebviewWindow) -> Option<PathBuf> {
    let picked = rfd::AsyncFileDialog::new().set_parent(&window).pick_folder().await?;
    let path = picked.path().to_owned();
    gameart::is_game(&path).then_some(path)
}

#[derive(Serialize)]
struct Lists {
    models: Vec<String>,
    scenes: Vec<String>,
    /// Bundle → the character's name, where the client keeps one.
    names: HashMap<String, String>,
}

/// The bundles that may hold a character, their names, and the showcase scenes.
#[tauri::command]
async fn lists(app: AppHandle, build: PathBuf) -> Result<Lists, String> {
    let game = build.clone();
    with_files(app, build, move |files| {
        let scenes = files.starting(&gameart::showcase().scene_prefix).map(str::to_owned);
        let models: Vec<String> = files.models().map(str::to_owned).collect();
        let known = gameart::names(&game);
        let names = models
            .iter()
            .filter_map(|m| Some((m.clone(), known.get(&gameart::type_id(m)?)?.clone())))
            .collect();
        Ok(Lists { models, scenes: scenes.collect(), names })
    })
    .await
}

/// The models one bundle holds.
#[tauri::command]
async fn prefabs(app: AppHandle, build: PathBuf, bundle: String) -> Result<Vec<String>, String> {
    with_files(app, build, move |files| gameart::prefabs(files, &bundle).map_err(say)).await
}

fn pack(made: gameart::Result<Pack>) -> Result<Response, String> {
    made.map(|p| Response::new(p.into_bytes())).map_err(say)
}

#[tauri::command]
async fn model(
    app: AppHandle,
    build: PathBuf,
    bundle: String,
    name: String,
) -> Result<Response, String> {
    with_files(app, build, move |files| pack(gameart::champion_in(files, &bundle, &name))).await
}

#[tauri::command]
async fn scene(app: AppHandle, build: PathBuf, name: String) -> Result<Response, String> {
    with_files(app, build, move |files| pack(gameart::scene(files, &name))).await
}

/// The model files the page reads.
const MODEL_FILES: &[&str] = &["glb", "gltf"];

/// Asks for a model file (GLB, or a glTF with its data inside). None where
/// they cancelled.
#[tauri::command]
async fn open_file(window: WebviewWindow) -> Option<PathBuf> {
    let dialog = rfd::AsyncFileDialog::new().set_parent(&window).add_filter("glTF", MODEL_FILES);
    dialog.pick_file().await.map(|f| f.path().to_owned())
}

/// The bytes of a model file the user picked with `open_file`.
#[tauri::command]
async fn read_file(path: PathBuf) -> Result<Response, String> {
    let kind = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    if !MODEL_FILES.contains(&kind.as_str()) {
        return Err("only GLB and glTF files are read".into());
    }
    std::fs::read(&path).map(Response::new).map_err(|e| e.to_string())
}

/// Saves the request's bytes where the user says. The name to offer is the
/// `name` header, percent-encoded; its ending says the kind of file. Answers where
/// it went, or None where they cancelled.
#[tauri::command]
async fn save(window: WebviewWindow, request: Request<'_>) -> Result<Option<PathBuf>, String> {
    let InvokeBody::Raw(bytes) = request.body() else { return Err("no file to save".into()) };
    let name = request.headers().get("name").ok_or("no name for the file")?;
    let name = percent_decode(name.as_bytes()).decode_utf8_lossy();
    let kind = Path::new(&*name).extension().and_then(|e| e.to_str()).unwrap_or("3mf");
    let dialog = rfd::AsyncFileDialog::new().set_parent(&window).set_file_name(&*name);
    let dialog = dialog.add_filter(kind.to_uppercase(), &[kind]);
    let Some(to) = dialog.save_file().await else { return Ok(None) };
    std::fs::write(to.path(), bytes).map_err(|e| e.to_string())?;
    Ok(Some(to.path().to_owned()))
}

fn main() {
    tauri::Builder::default()
        .manage(Files::default())
        .invoke_handler(tauri::generate_handler![
            find_game,
            choose_game,
            lists,
            prefabs,
            model,
            scene,
            open_file,
            read_file,
            save
        ])
        .run(tauri::generate_context!())
        .expect("the window opens");
}
