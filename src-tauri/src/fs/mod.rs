//! Folder listings and the small filesystem operations the UI performs directly: reading a
//! folder into `Entry`s (parallel for large folders), places and volumes for the sidebar,
//! creating and renaming items, and plain-text previews. Copying, moving, trashing and
//! relocating items, with their collision rules, live in the `transfer` submodule and are
//! re-exported here so every caller keeps using `fs::…`.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;

use crate::error::{Error, Result};

mod transfer;
pub(crate) use transfer::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Dir,
    File,
    Symlink,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub path: String,
    pub kind: Kind,
    /// Kind of the symlink target; equals `kind` for non-links.
    pub target_kind: Kind,
    pub size: u64,
    pub modified: u64,
    pub created: u64,
    pub hidden: bool,
    /// Finder tags; absent when untagged.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<crate::tags::Tag>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
pub struct Place {
    pub name: String,
    pub path: String,
    pub icon: &'static str,
    /// A mounted volume that can be unmounted (not the boot volume's symlink).
    pub ejectable: bool,
}

pub(crate) fn millis(t: std::io::Result<std::time::SystemTime>) -> u64 {
    t.ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)
}

fn flagged_hidden(meta: &fs::Metadata) -> bool {
    use std::os::macos::fs::MetadataExt;
    meta.st_flags() & libc::UF_HIDDEN != 0
}

fn kind_of(ft: fs::FileType) -> Kind {
    if ft.is_symlink() {
        Kind::Symlink
    } else if ft.is_dir() {
        Kind::Dir
    } else {
        Kind::File
    }
}

pub(crate) fn entry(path: &Path) -> Result<Entry> {
    let meta = fs::symlink_metadata(path)?;
    let kind = kind_of(meta.file_type());
    let target = if kind == Kind::Symlink { fs::metadata(path).ok() } else { None };
    let target_kind = target.as_ref().map_or(kind, |m| kind_of(m.file_type()));
    let name = path.file_name().map_or_else(|| path.to_string_lossy(), |n| n.to_string_lossy()).into_owned();
    Ok(Entry {
        hidden: name.starts_with('.') || flagged_hidden(&meta),
        tags: crate::tags::read(path),
        size: target.as_ref().unwrap_or(&meta).len(),
        modified: millis(meta.modified()),
        created: millis(meta.created()),
        path: path.to_string_lossy().into_owned(),
        name,
        kind,
        target_kind,
    })
}

/// Below this many entries a single thread beats the cost of spawning more.
const PARALLEL_MIN: usize = 128;

pub(crate) fn list_dir(path: &Path) -> Result<Vec<Entry>> {
    let paths: Vec<PathBuf> = fs::read_dir(path)?.filter_map(|e| e.ok().map(|e| e.path())).collect();
    // Entries that vanish or deny access mid-listing are skipped, not fatal.
    let stat = |chunk: &[PathBuf]| chunk.iter().filter_map(|p| entry(p).ok()).collect::<Vec<_>>();
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get()).min(paths.len() / PARALLEL_MIN);
    if threads <= 1 {
        return Ok(stat(&paths));
    }
    // stat() is a syscall per entry; spreading it over cores cuts large folders' load time.
    let chunks = paths.chunks(paths.len().div_ceil(threads));
    Ok(std::thread::scope(|s| {
        let handles: Vec<_> = chunks.map(|c| s.spawn(move || stat(c))).collect();
        handles.into_iter().flat_map(|h| h.join().expect("list_dir worker panicked")).collect()
    }))
}

/// A name usable as one path component: what rename, New Folder and New File accept.
fn validate_name(name: &str) -> Result<()> {
    if name.is_empty() || name.contains('/') || name == "." || name == ".." {
        return Err(Error::Msg(format!("“{name}” is not a valid name")));
    }
    Ok(())
}

/// Returns `dir/name`, or `dir/stem N.ext` when that already exists — Finder's naming.
pub(crate) fn unique_path(dir: &Path, name: &str) -> PathBuf {
    // symlink_metadata, so a dangling symlink still counts as a name already taken.
    let free = |p: &Path| p.symlink_metadata().is_err();
    let candidate = dir.join(name);
    if free(&candidate) {
        return candidate;
    }
    let p = Path::new(name);
    let stem = p.file_stem().map_or(name.into(), |s| s.to_string_lossy());
    let ext = p.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    (2..)
        .map(|n| dir.join(format!("{stem} {n}{ext}")))
        .find(|p| free(p))
        .expect("unbounded range always yields a free name")
}

pub(crate) fn create_dir(parent: &Path, name: &str) -> Result<PathBuf> {
    validate_name(name)?;
    let path = unique_path(parent, name);
    fs::create_dir(&path)?;
    Ok(path)
}

pub(crate) fn create_file(parent: &Path, name: &str) -> Result<PathBuf> {
    validate_name(name)?;
    let path = unique_path(parent, name);
    fs::File::create_new(&path)?;
    Ok(path)
}

pub(crate) fn rename(from: &Path, name: &str) -> Result<PathBuf> {
    validate_name(name)?;
    let to = from.with_file_name(name);
    // Case-only renames on case-insensitive volumes resolve to the same file.
    if to.symlink_metadata().is_ok() && !same_file(from, &to) {
        return Err(Error::Msg(format!("“{name}” already exists")));
    }
    if same_file(from, &to) {
        fs::rename(from, &to)?;
    } else {
        move_one(from, &to)?;
    }
    Ok(to)
}

fn same_file(a: &Path, b: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    matches!((a.symlink_metadata(), b.symlink_metadata()), (Ok(a), Ok(b)) if a.dev() == b.dev() && a.ino() == b.ino())
}

pub(crate) fn file_name(p: &Path) -> Result<String> {
    p.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .ok_or_else(|| Error::Msg(format!("{} has no file name", p.display())))
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
pub struct TextPreview {
    pub text: String,
    pub truncated: bool,
}

/// Upper bound on what a preview reads, whatever the webview asks for.
pub(crate) const PREVIEW_MAX: usize = 16 * 1024 * 1024;

/// Fails for FIFOs, sockets and devices: opening a FIFO blocks until a writer appears,
/// and a device can stream forever.
pub(crate) fn regular(path: &Path, meta: &fs::Metadata) -> Result<()> {
    if meta.is_file() { Ok(()) } else { Err(Error::Msg(format!("“{}” is not a regular file", path.display()))) }
}

/// Reads up to `max` bytes as UTF-8; `None` for binary content.
pub(crate) fn read_text(path: &Path, max: usize) -> Result<Option<TextPreview>> {
    let max = max.min(PREVIEW_MAX);
    regular(path, &fs::metadata(path)?)?;
    let mut buf = Vec::with_capacity(max.min(64 * 1024));
    let read = fs::File::open(path)?.take(max as u64 + 1).read_to_end(&mut buf)?;
    let truncated = read > max;
    buf.truncate(max);
    if buf.contains(&0) {
        return Ok(None);
    }
    let text = match String::from_utf8(buf) {
        Ok(s) => s,
        // A multi-byte char may be cut at the boundary; only accept that tail error.
        Err(e) if truncated && e.utf8_error().error_len().is_none() => {
            let valid = e.utf8_error().valid_up_to();
            let mut b = e.into_bytes();
            b.truncate(valid);
            String::from_utf8(b).expect("validated prefix")
        }
        Err(_) => return Ok(None),
    };
    Ok(Some(TextPreview { text, truncated }))
}

pub(crate) fn places() -> Vec<Place> {
    let user = [
        (dirs::home_dir(), "home", None),
        (dirs::desktop_dir(), "desktop", None),
        (dirs::document_dir(), "documents", None),
        (dirs::download_dir(), "downloads", None),
        (dirs::home_dir().map(|h| h.join("dev")), "code", None),
        (Some(PathBuf::from("/Applications")), "applications", None),
        // The folder is `.Trash`, but Finder and everyone else call it "Trash".
        (dirs::home_dir().map(|h| h.join(".Trash")), "trash", Some("Trash")),
    ];
    user.into_iter()
        .filter_map(|(p, icon, name)| p.filter(|p| p.is_dir()).map(|p| (p, icon, name)))
        .map(|(p, icon, name)| Place {
            name: name.map_or_else(|| file_name(&p).unwrap_or_else(|_| p.display().to_string()), str::to_owned),
            path: p.to_string_lossy().into_owned(),
            icon,
            ejectable: false,
        })
        .collect()
}

pub(crate) fn volumes() -> Vec<Place> {
    let Ok(rd) = fs::read_dir("/Volumes") else { return vec![] };
    let mut v: Vec<_> = rd
        .filter_map(|e| e.ok())
        .map(|e| Place {
            name: e.file_name().to_string_lossy().into_owned(),
            path: e.path().to_string_lossy().into_owned(),
            icon: "drive",
            ejectable: !e.file_type().is_ok_and(|t| t.is_symlink()),
        })
        .collect();
    v.sort_by(|a, b| a.name.cmp(&b.name));
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unique_path_appends_counter_before_extension() {
        let d = tempfile::tempdir().unwrap();
        fs::write(d.path().join("a.txt"), "").unwrap();
        fs::write(d.path().join("a 2.txt"), "").unwrap();
        assert_eq!(unique_path(d.path(), "a.txt"), d.path().join("a 3.txt"));
        assert_eq!(unique_path(d.path(), "b.txt"), d.path().join("b.txt"));
    }

    #[test]
    fn unique_path_treats_a_dangling_symlink_as_taken() {
        let d = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(d.path().join("gone"), d.path().join("a.txt")).unwrap();
        assert_eq!(unique_path(d.path(), "a.txt"), d.path().join("a 2.txt"));
    }

    #[test]
    fn new_items_reject_bad_names() {
        let d = tempfile::tempdir().unwrap();
        for name in ["", ".", "..", "a/b"] {
            assert!(create_dir(d.path(), name).is_err(), "{name}");
            assert!(create_file(d.path(), name).is_err(), "{name}");
        }
        assert_eq!(create_dir(d.path(), "ok").unwrap(), d.path().join("ok"));
    }

    #[test]
    fn rename_rejects_conflicts_and_bad_names() {
        let d = tempfile::tempdir().unwrap();
        let a = d.path().join("a");
        fs::write(&a, "").unwrap();
        fs::write(d.path().join("b"), "").unwrap();
        assert!(rename(&a, "b").is_err());
        assert!(rename(&a, "x/y").is_err());
        assert_eq!(rename(&a, "c").unwrap(), d.path().join("c"));
    }

    #[test]
    fn rename_does_not_treat_symlink_target_as_same_file() {
        let d = tempfile::tempdir().unwrap();
        let target = d.path().join("target");
        let link = d.path().join("link");
        fs::write(&target, b"original").unwrap();
        std::os::unix::fs::symlink(&target, &link).unwrap();
        assert!(rename(&link, "target").is_err());
        assert_eq!(fs::read(&target).unwrap(), b"original");
        assert!(link.symlink_metadata().unwrap().is_symlink());
    }

    #[test]
    fn read_text_detects_binary_and_truncates_on_char_boundary() {
        let d = tempfile::tempdir().unwrap();
        let bin = d.path().join("bin");
        fs::write(&bin, [0u8, 1, 2]).unwrap();
        assert!(read_text(&bin, 10).unwrap().is_none());

        let txt = d.path().join("t");
        fs::write(&txt, "héllo").unwrap(); // é is 2 bytes at offset 1
        let p = read_text(&txt, 2).unwrap().unwrap();
        assert_eq!(p.text, "h");
        assert!(p.truncated);
    }

    #[test]
    fn list_dir_marks_dotfiles_hidden() {
        let d = tempfile::tempdir().unwrap();
        fs::write(d.path().join(".env"), "").unwrap();
        fs::create_dir(d.path().join("src")).unwrap();
        let mut l = list_dir(d.path()).unwrap();
        l.sort_by(|a, b| a.name.cmp(&b.name));
        assert!(l[0].hidden && l[0].kind == Kind::File);
        assert!(!l[1].hidden && l[1].kind == Kind::Dir);
    }

    #[test]
    fn list_dir_parallel_returns_every_entry() {
        let d = tempfile::tempdir().unwrap();
        let n = PARALLEL_MIN * 3 + 7;
        for i in 0..n {
            fs::write(d.path().join(i.to_string()), "").unwrap();
        }
        assert_eq!(list_dir(d.path()).unwrap().len(), n);
    }
}
