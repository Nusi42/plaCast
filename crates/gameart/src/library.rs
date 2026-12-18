//! Where the game keeps its bundles on this machine, and how one leads to the
//! next.
//!
//! The launcher files a download as `<Name>_<version>/<content hash>/__data`
//! and leaves the folder of an older version behind, often empty. What a
//! machine holds differs from player to player, so nothing here assumes a file
//! is there: a lookup answers "not on this PC" and the caller shows that.

use crate::bundle::{self, Bundle};
use crate::objects::ObjectFile;
use crate::value::Value;
use crate::{ArtError, Result};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::time::{Duration, SystemTime};

const DOWNLOADS: &str = "resources";
const DOWNLOAD_FILE: &str = "__data";
const BASE_SET: [&str; 3] = ["Raid_Data", "StreamingAssets", "AssetBundles"];
const BASE_EXTENSION: &str = "unity3d";
/// The inner files that hold raw data, not objects.
const RAW_SUFFIXES: [&str; 2] = [".ress", ".resource"];

/// Raised when a saved listing of an older app cannot be used.
const SAVED_FORMAT: u32 = 2;
/// Header reads are waits on the disk, so several run at once.
const READERS: usize = 8;
/// A lookup that fails looks again only when the listing is older than this.
const FRESH: Duration = Duration::from_secs(60);

#[derive(Debug, Serialize, Deserialize)]
pub struct Library {
    format: u32,
    made: SystemTime,
    /// Bundle name (lower case, no version) → its newest file with content.
    bundles: BTreeMap<String, PathBuf>,
    /// Inner file name (lower case) → the bundle file that holds it.
    inner: HashMap<String, PathBuf>,
    /// The bundles filed like a model's that hold none (`models` leaves them out).
    empty: BTreeSet<String>,
    stamp: [Option<SystemTime>; 2],
}

/// Newer wins: the version first, then the file's own date.
type Age = (Vec<u32>, Option<SystemTime>);

fn roots(build: &Path) -> [PathBuf; 2] {
    let downloads = build.parent().unwrap_or(build).join(DOWNLOADS);
    [downloads, BASE_SET.iter().fold(build.to_owned(), |p, s| p.join(s))]
}

fn stamp(build: &Path) -> [Option<SystemTime>; 2] {
    roots(build).map(|p| p.metadata().and_then(|m| m.modified()).ok())
}

fn folders(dir: &Path) -> impl Iterator<Item = (String, PathBuf)> {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| (e.file_name().to_string_lossy().into_owned(), e.path()))
}

/// `Name_12.0.0` → (`Name`, 12.0.0).
fn versioned(folder: &str) -> Option<(&str, Vec<u32>)> {
    let (name, version) = folder.rsplit_once('_')?;
    Some((name, numbers(version)?))
}

fn numbers(version: &str) -> Option<Vec<u32>> {
    version.split('.').map(|n| n.parse().ok()).collect()
}

impl Library {
    /// Lists the bundles of the game whose `build` folder this is. Reads the
    /// header of each, so the result is worth keeping ([`Self::is_current`]).
    pub fn scan(build: &Path) -> Result<Self> {
        // Before the listing: a folder added meanwhile makes it out of date.
        let stamp = stamp(build);
        let [downloads, base] = roots(build);
        let mut newest: BTreeMap<String, (Age, PathBuf)> = BTreeMap::new();
        let mut offer = |name: &str, version: Vec<u32>, file: PathBuf| {
            let Ok(meta) = file.metadata() else { return };
            if meta.len() == 0 {
                return;
            }
            let age = (version, meta.modified().ok());
            let at = newest.entry(name.to_ascii_lowercase());
            let held = at.or_insert_with(|| (age.clone(), file.clone()));
            if age > held.0 {
                *held = (age, file);
            }
        };
        for (folder, path) in folders(&downloads) {
            let Some((name, version)) = versioned(&folder) else { continue };
            for (_, content) in folders(&path) {
                offer(name, version.clone(), content.join(DOWNLOAD_FILE));
            }
        }
        for (name, path) in folders(&base) {
            for (version, path) in folders(&path) {
                let Some(version) = numbers(&version) else { continue };
                for file in folders(&path).flat_map(|(_, p)| folders(&p)).flat_map(|(_, p)| {
                    if p.is_dir() {
                        folders(&p).map(|f| f.1).collect()
                    } else {
                        vec![p]
                    }
                }) {
                    if file.extension().is_some_and(|e| e == BASE_EXTENSION) {
                        offer(&name, version.clone(), file);
                    }
                }
            }
        }
        if newest.is_empty() {
            return Err(ArtError::Missing("game files"));
        }
        let bundles: BTreeMap<String, PathBuf> =
            newest.into_iter().map(|(name, (_, path))| (name, path)).collect();
        let files: Vec<&PathBuf> = bundles.values().collect();
        let inner = std::thread::scope(|s| {
            let readers: Vec<_> = files
                .chunks(files.len().div_ceil(READERS))
                .map(|share| {
                    s.spawn(|| {
                        let named = share.iter().flat_map(|path| {
                            // One unreadable bundle hides itself, not the rest.
                            let names = bundle::names(path).unwrap_or_default();
                            names.into_iter().map(|n| (n.to_ascii_lowercase(), (*path).clone()))
                        });
                        named.collect::<Vec<_>>()
                    })
                })
                .collect();
            readers.into_iter().flat_map(|r| r.join().unwrap_or_default()).collect()
        });
        let mut library = Self {
            format: SAVED_FORMAT,
            made: SystemTime::now(),
            bundles,
            inner,
            empty: BTreeSet::new(),
            stamp,
        };
        library.empty = library.without_model();
        Ok(library)
    }

    /// The bundles filed under a number that hold no model (`prefabs` finds
    /// none): their pictures and sounds, or only a low-detail copy. Every one
    /// is opened, so this runs on several threads, once per listing. One that
    /// cannot be read stays listed: opening it says why.
    fn without_model(&self) -> BTreeSet<String> {
        let named: Vec<&str> =
            self.bundles.keys().map(String::as_str).filter(|n| is_model(n)).collect();
        std::thread::scope(|s| {
            let readers: Vec<_> = named
                .chunks(named.len().div_ceil(READERS).max(1))
                .map(|share| {
                    s.spawn(|| {
                        let empty = share.iter().filter(|n| {
                            crate::stage::prefabs(self, n).is_ok_and(|found| found.is_empty())
                        });
                        empty.map(|n| (*n).to_owned()).collect::<Vec<_>>()
                    })
                })
                .collect();
            readers.into_iter().flat_map(|r| r.join().unwrap_or_default()).collect()
        })
    }

    /// The listing saved in `file` where it still fits, else a new one,
    /// saved. After a start of the PC a new one can take many seconds.
    pub fn open(build: &Path, file: &Path) -> Result<Self> {
        let saved = std::fs::read(file).ok().and_then(|b| serde_json::from_slice::<Self>(&b).ok());
        if let Some(saved) = saved.filter(|s| s.is_current(build)) {
            return Ok(saved);
        }
        let made = Self::scan(build)?;
        let text = serde_json::to_vec(&made).expect("paths and dates");
        // Only speed is lost without it.
        if let Err(e) = std::fs::write(file, text) {
            log::debug!("the list of game files was not saved: {e}");
        }
        Ok(made)
    }

    /// Whether the game's folders still look as they did at the scan: a
    /// download or an update adds a folder, which moves its parent's date.
    pub fn is_current(&self, build: &Path) -> bool {
        self.format == SAVED_FORMAT && self.stamp == stamp(build)
    }

    /// Whether looking again could find what this listing lacks: a download
    /// fills its folder a while after it made it.
    pub fn may_be_behind(&self) -> bool {
        self.made.elapsed().is_ok_and(|age| age > FRESH)
    }

    /// The bundles that hold a character: the game files them under a
    /// number and `_` (lower case, like every name here); those that hold no
    /// model are left out.
    pub fn models(&self) -> impl Iterator<Item = &str> {
        let named = self.bundles.keys().map(String::as_str).filter(|n| is_model(n));
        named.filter(|n| !self.empty.contains(*n))
    }

    /// The bundles whose name starts with `prefix`, in any case.
    pub fn starting<'a>(&'a self, prefix: &str) -> impl Iterator<Item = &'a str> {
        let prefix = prefix.to_ascii_lowercase();
        self.bundles.keys().map(String::as_str).filter(move |n| n.starts_with(&prefix))
    }

    pub fn len(&self) -> usize {
        self.bundles.len()
    }

    pub fn is_empty(&self) -> bool {
        self.bundles.is_empty()
    }

    /// The files a model may be in: the bundle of its name, then the ones
    /// whose name goes on after it (`…_Metamorph_1` is in `…_Metamorph_1_8210`).
    fn candidates(&self, name: &str) -> Vec<&Path> {
        let name = name.to_ascii_lowercase();
        let longer = format!("{name}_");
        let exact = self.bundles.get(&name);
        let rest = self.bundles.range(longer.clone()..).take_while(|(k, _)| k.starts_with(&longer));
        exact.into_iter().chain(rest.map(|(_, p)| p)).map(PathBuf::as_path).collect()
    }
}

/// One object file, opened.
pub struct Loaded {
    bundle: Rc<Bundle>,
    name: String,
    pub objects: ObjectFile,
}

/// One object in an opened file.
#[derive(Clone)]
pub struct Obj {
    pub file: Rc<Loaded>,
    pub id: i64,
}

impl Obj {
    pub fn read(&self) -> Result<Value> {
        let data = self.file.bundle.file(&self.file.name).ok_or(ArtError::Damaged("bundle"))?;
        self.file.objects.read(data, self.id)
    }
    pub fn class(&self) -> i32 {
        self.file.objects.class_of(self.id).unwrap_or_default()
    }
}

/// The files one request has opened, so a texture two materials share is read
/// from one copy.
pub struct Session<'a> {
    library: &'a Library,
    open: RefCell<HashMap<String, Option<Rc<Loaded>>>>,
    bundles: RefCell<HashMap<PathBuf, Rc<Bundle>>>,
}

impl<'a> Session<'a> {
    pub fn new(library: &'a Library) -> Self {
        Self { library, open: RefCell::default(), bundles: RefCell::default() }
    }

    fn bundle(&self, path: &Path) -> Result<Rc<Bundle>> {
        if let Some(b) = self.bundles.borrow().get(path) {
            return Ok(b.clone());
        }
        let b = Rc::new(Bundle::open(path)?);
        self.bundles.borrow_mut().insert(path.to_owned(), b.clone());
        Ok(b)
    }

    fn load(&self, bundle: &Rc<Bundle>, name: &str) -> Result<Rc<Loaded>> {
        let key = name.to_ascii_lowercase();
        if let Some(Some(l)) = self.open.borrow().get(&key) {
            return Ok(l.clone());
        }
        let data = bundle.file(name).ok_or(ArtError::Damaged("bundle"))?;
        let objects = ObjectFile::parse(data)?;
        let l = Rc::new(Loaded { bundle: bundle.clone(), name: name.to_owned(), objects });
        self.open.borrow_mut().insert(key, Some(l.clone()));
        Ok(l)
    }

    /// The object files of each bundle `name` may mean, best match first. A
    /// bundle is opened when its turn comes, and one that cannot be read is an
    /// error of its own: the others still count.
    pub fn find(&self, name: &str) -> impl Iterator<Item = Result<Vec<Rc<Loaded>>>> + '_ {
        self.library.candidates(name).into_iter().map(|path| {
            let bundle = self.bundle(path)?;
            let names = bundle.nodes.iter().map(|n| n.name.as_str());
            names.filter(|n| !is_raw(n)).map(|n| self.load(&bundle, n)).collect()
        })
    }

    /// What the pointer `to`, read off an object of `from`, points at. None
    /// for an empty pointer, one into the engine, or a file not on this PC.
    pub fn follow(&self, from: &Rc<Loaded>, to: &Value) -> Option<Obj> {
        let (file, id) = (to.at("m_FileID").int(), to.at("m_PathID").int());
        if id == 0 {
            return None;
        }
        let file = if file == 0 {
            from.clone()
        } else {
            let name = from.objects.externals.get(usize::try_from(file - 1).ok()?)?;
            let known = self.open.borrow().get(name).cloned();
            known.unwrap_or_else(|| {
                let found = self.library.inner.get(name).and_then(|path| {
                    let bundle = self.bundle(path).ok()?;
                    self.load(&bundle, name).ok()
                });
                self.open.borrow_mut().insert(name.clone(), found.clone());
                found
            })?
        };
        file.objects.class_of(id)?;
        Some(Obj { file, id })
    }

    /// The mesh or texture data of `owner`: its `own` bytes, or where it has
    /// none, the ones `stream` (`m_StreamData`) points at.
    pub fn data<'v>(&self, owner: &Obj, own: &'v [u8], stream: &Value) -> Result<Cow<'v, [u8]>> {
        if own.is_empty() {
            self.raw(owner, stream).map(Cow::Owned)
        } else {
            Ok(Cow::Borrowed(own))
        }
    }

    /// Data kept beside the objects.
    fn raw(&self, owner: &Obj, stream: &Value) -> Result<Vec<u8>> {
        let name = stream.at("path").text().rsplit('/').next().unwrap_or_default();
        let (at, size) = (stream.at("offset").int() as usize, stream.at("size").int() as usize);
        let cut = |b: &Bundle| {
            let end = at.checked_add(size)?;
            b.file(name)?.get(at..end).map(<[u8]>::to_vec)
        };
        if let Some(data) = cut(&owner.file.bundle) {
            return Ok(data);
        }
        let path = self.library.inner.get(&name.to_ascii_lowercase());
        let path = path.ok_or(ArtError::Missing("raw data"))?;
        cut(&*self.bundle(path)?).ok_or(ArtError::Damaged("raw data"))
    }
}

fn is_model(name: &str) -> bool {
    let digits = name.bytes().take_while(u8::is_ascii_digit).count();
    digits > 0 && name.as_bytes().get(digits) == Some(&b'_')
}

fn is_raw(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    RAW_SUFFIXES.iter().any(|s| name.ends_with(s))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_splits_into_its_name_and_its_version() {
        assert_eq!(
            versioned("0001_Model_id100_11.67.0"),
            Some(("0001_Model_id100", vec![11, 67, 0]))
        );
        assert_eq!(versioned("NoVersion_here"), None);
        assert!(numbers("12.0.0") > numbers("11.95.0"));
    }

    #[test]
    fn a_model_is_filed_under_a_number() {
        assert!(is_model("0001_model_id100"));
        assert!(!is_model("_0001"));
        assert!(!is_model("scene_one"));
        assert!(!is_model("0001"));
    }
}
