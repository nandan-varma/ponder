use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Dir,
    File,
    Symlink,
}

#[derive(Debug, Serialize)]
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
}

#[derive(Debug, Serialize)]
pub struct Place {
    pub name: String,
    pub path: String,
    pub icon: &'static str,
    /// A mounted volume that can be unmounted (not the boot volume's symlink).
    pub ejectable: bool,
}

fn millis(t: std::io::Result<std::time::SystemTime>) -> u64 {
    t.ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)
}

#[cfg(target_os = "macos")]
fn flagged_hidden(meta: &fs::Metadata) -> bool {
    use std::os::macos::fs::MetadataExt;
    const UF_HIDDEN: u32 = 0x8000;
    meta.st_flags() & UF_HIDDEN != 0
}

#[cfg(not(target_os = "macos"))]
fn flagged_hidden(_: &fs::Metadata) -> bool {
    false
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

pub fn entry(path: &Path) -> Result<Entry> {
    let meta = fs::symlink_metadata(path)?;
    let kind = kind_of(meta.file_type());
    let target = if kind == Kind::Symlink { fs::metadata(path).ok() } else { None };
    let target_kind = target.as_ref().map_or(kind, |m| kind_of(m.file_type()));
    let name = path.file_name().map_or_else(|| path.to_string_lossy(), |n| n.to_string_lossy()).into_owned();
    Ok(Entry {
        hidden: name.starts_with('.') || flagged_hidden(&meta),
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
const PARALLEL_MIN: usize = 2_048;

pub fn list_dir(path: &Path) -> Result<Vec<Entry>> {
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
        handles.into_iter().flat_map(|h| h.join().unwrap_or_default()).collect()
    }))
}

/// Returns `dir/name`, or `dir/stem N.ext` when that already exists — Finder's naming.
pub fn unique_path(dir: &Path, name: &str) -> PathBuf {
    let candidate = dir.join(name);
    if !candidate.exists() {
        return candidate;
    }
    let p = Path::new(name);
    let stem = p.file_stem().map_or(name.into(), |s| s.to_string_lossy());
    let ext = p.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    (2..)
        .map(|n| dir.join(format!("{stem} {n}{ext}")))
        .find(|p| !p.exists())
        .expect("unbounded range always yields a free name")
}

pub fn create_dir(parent: &Path, name: &str) -> Result<PathBuf> {
    let path = unique_path(parent, name);
    fs::create_dir(&path)?;
    Ok(path)
}

pub fn create_file(parent: &Path, name: &str) -> Result<PathBuf> {
    let path = unique_path(parent, name);
    fs::File::create_new(&path)?;
    Ok(path)
}

pub fn rename(from: &Path, name: &str) -> Result<PathBuf> {
    if name.is_empty() || name.contains('/') || name == "." || name == ".." {
        return Err(Error::Msg(format!("“{name}” is not a valid name")));
    }
    let to = from.with_file_name(name);
    // Case-only renames on case-insensitive volumes resolve to the same file.
    if to.exists() && !same_file(from, &to) {
        return Err(Error::Msg(format!("“{name}” already exists")));
    }
    fs::rename(from, &to)?;
    Ok(to)
}

fn same_file(a: &Path, b: &Path) -> bool {
    matches!((a.canonicalize(), b.canonicalize()), (Ok(a), Ok(b)) if a == b)
}

fn copy_recursive(from: &Path, to: &Path) -> Result<()> {
    let meta = fs::symlink_metadata(from)?;
    if meta.is_symlink() {
        std::os::unix::fs::symlink(fs::read_link(from)?, to)?;
    } else if meta.is_dir() {
        fs::create_dir(to)?;
        for e in fs::read_dir(from)? {
            let e = e?;
            copy_recursive(&e.path(), &to.join(e.file_name()))?;
        }
    } else {
        // std::fs::copy uses clonefile on APFS, so copies are instant and space-free.
        fs::copy(from, to)?;
    }
    Ok(())
}

fn file_name(p: &Path) -> Result<String> {
    p.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .ok_or_else(|| Error::Msg(format!("{} has no file name", p.display())))
}

/// How to settle a name already taken in the destination.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Resolve {
    /// Trash the existing item, then take its name.
    Replace,
    /// Land beside it as `name 2`.
    Keep,
    Skip,
}

#[derive(Debug, Default, Serialize)]
pub struct Transferred {
    /// Sources that were transferred, aligned with `created`.
    pub sources: Vec<PathBuf>,
    pub created: Vec<PathBuf>,
    /// Items replaced, with where they went in the Trash.
    pub replaced: Vec<(PathBuf, PathBuf)>,
}

/// The existing item `src` would collide with in `dest`. Same-folder copies
/// (duplicates) and moves (no-ops) never collide.
fn collision(src: &Path, dest: &Path) -> Option<PathBuf> {
    if src.parent() == Some(dest) {
        return None;
    }
    let to = dest.join(src.file_name()?);
    (to.symlink_metadata().is_ok() && !same_file(src, &to)).then_some(to)
}

/// Sources whose name is already taken in `dest`.
pub fn conflicts(sources: &[PathBuf], dest: &Path) -> Vec<PathBuf> {
    sources.iter().filter(|s| collision(s, dest).is_some()).cloned().collect()
}

/// Copies or moves `sources` into `dest`, settling name collisions with `resolve`.
pub fn transfer(sources: &[PathBuf], dest: &Path, mv: bool, resolve: impl Fn(&Path) -> Resolve) -> Result<Transferred> {
    let verb = if mv { "move" } else { "copy" };
    let mut out = Transferred::default();
    for src in sources {
        // Check the source before touching a conflicting destination. In
        // particular, Replace must not trash a valid file for a stale drag.
        fs::symlink_metadata(src)?;
        if mv && src.parent() == Some(dest) {
            out.sources.push(src.clone());
            out.created.push(src.clone());
            continue;
        }
        if dest.starts_with(src) {
            return Err(Error::Msg(format!("Can't {verb} “{}” into itself", src.display())));
        }
        let mut replaced = None;
        let to = match collision(src, dest) {
            Some(existing) => match resolve(src) {
                Resolve::Skip => continue,
                Resolve::Keep => unique_path(dest, &file_name(src)?),
                Resolve::Replace => {
                    if src.starts_with(&existing) {
                        return Err(Error::Msg(format!(
                            "Can't replace “{}” with an item inside it",
                            existing.display()
                        )));
                    }
                    let trashed = trash_items(std::slice::from_ref(&existing))?;
                    replaced = Some((existing.clone(), trashed.into_iter().next().unwrap_or_default()));
                    existing
                }
            },
            None => unique_path(dest, &file_name(src)?),
        };
        let result = if mv { move_one(src, &to) } else { copy_recursive(src, &to) };
        if let Err(err) = result {
            if let Some((original, trashed)) = replaced {
                // A failed copy may have left a partial destination. Remove
                // it before restoring the item that Replace put in Trash.
                if to.symlink_metadata().is_ok() {
                    if to.is_dir() { fs::remove_dir_all(&to)? } else { fs::remove_file(&to)? }
                }
                if !trashed.as_os_str().is_empty() {
                    move_one(&trashed, &original)?;
                }
            }
            return Err(err);
        }
        if let Some(pair) = replaced {
            out.replaced.push(pair);
        }
        out.sources.push(src.clone());
        out.created.push(to);
    }
    Ok(out)
}

fn move_one(src: &Path, to: &Path) -> Result<()> {
    if fs::rename(src, to).is_err() {
        // Cross-volume: copy then remove.
        copy_recursive(src, to)?;
        if fs::symlink_metadata(src)?.is_dir() { fs::remove_dir_all(src)? } else { fs::remove_file(src)? }
    }
    Ok(())
}

/// Moves each `from` to its exact `to` path; never overwrites. Undo/redo replays journaled moves with this.
pub fn relocate(pairs: &[(PathBuf, PathBuf)]) -> Result<()> {
    for (from, to) in pairs {
        if to.symlink_metadata().is_ok() && !same_file(from, to) {
            return Err(Error::Msg(format!("“{}” already exists", to.display())));
        }
        move_one(from, to)?;
    }
    Ok(())
}

/// Moves items to the Trash and returns where each landed, so they can be put back.
#[cfg(target_os = "macos")]
pub fn trash_items(paths: &[PathBuf]) -> Result<Vec<PathBuf>> {
    use objc2_foundation::{NSFileManager, NSString, NSURL};
    let fm = NSFileManager::defaultManager();
    paths
        .iter()
        .map(|p| {
            let url = NSURL::fileURLWithPath(&NSString::from_str(&p.to_string_lossy()));
            let mut out = None;
            fm.trashItemAtURL_resultingItemURL_error(&url, Some(&mut out))
                .map_err(|e| Error::Msg(e.localizedDescription().to_string()))?;
            let path = out.and_then(|u| u.path()).map(|s| PathBuf::from(s.to_string()));
            path.ok_or_else(|| Error::Msg(format!("Trashed “{}” but lost track of it", p.display())))
        })
        .collect()
}

#[cfg(not(target_os = "macos"))]
pub fn trash_items(paths: &[PathBuf]) -> Result<Vec<PathBuf>> {
    trash::delete_all(paths)?;
    Ok(vec![])
}

#[derive(Debug, Serialize)]
pub struct TextPreview {
    pub text: String,
    pub truncated: bool,
}

/// Reads up to `max` bytes as UTF-8; `None` for binary content.
pub fn read_text(path: &Path, max: usize) -> Result<Option<TextPreview>> {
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

pub fn places() -> Vec<Place> {
    let user = [
        (dirs::home_dir(), "home"),
        (dirs::desktop_dir(), "desktop"),
        (dirs::document_dir(), "documents"),
        (dirs::download_dir(), "downloads"),
        (dirs::home_dir().map(|h| h.join("dev")), "code"),
        (Some(PathBuf::from("/Applications")), "applications"),
    ];
    user.into_iter()
        .filter_map(|(p, icon)| p.filter(|p| p.is_dir()).map(|p| (p, icon)))
        .map(|(p, icon)| Place {
            name: file_name(&p).unwrap_or_else(|_| p.display().to_string()),
            path: p.to_string_lossy().into_owned(),
            icon,
            ejectable: false,
        })
        .collect()
}

pub fn volumes() -> Vec<Place> {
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
    fn copy_and_move_directories() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("src");
        fs::create_dir_all(src.join("nested")).unwrap();
        fs::write(src.join("nested/f"), "x").unwrap();
        let dest = d.path().join("dest");
        fs::create_dir(&dest).unwrap();

        let keep = |_: &Path| Resolve::Keep;
        let copied = transfer(std::slice::from_ref(&src), &dest, false, keep).unwrap().created;
        assert_eq!(fs::read_to_string(copied[0].join("nested/f")).unwrap(), "x");

        let moved = transfer(std::slice::from_ref(&src), &dest, true, keep).unwrap().created;
        assert_eq!(moved[0], dest.join("src 2"));
        assert!(!src.exists());
    }

    #[test]
    fn conflicts_skip_and_same_folder_copies() {
        let d = tempfile::tempdir().unwrap();
        let (a, b) = (d.path().join("a"), d.path().join("b"));
        fs::create_dir_all(&a).unwrap();
        fs::create_dir_all(&b).unwrap();
        fs::write(a.join("f"), "new").unwrap();
        fs::write(a.join("g"), "g").unwrap();
        fs::write(b.join("f"), "old").unwrap();
        let srcs = [a.join("f"), a.join("g")];
        assert_eq!(conflicts(&srcs, &b), vec![a.join("f")]);
        // Duplicating in place is never a conflict.
        assert!(conflicts(&srcs, &a).is_empty());

        let t = transfer(&srcs, &b, false, |_| Resolve::Skip).unwrap();
        assert_eq!(t.created, vec![b.join("g")]);
        assert_eq!(fs::read_to_string(b.join("f")).unwrap(), "old");
    }

    #[test]
    fn refuses_copy_into_itself() {
        let d = tempfile::tempdir().unwrap();
        let inner = d.path().join("inner");
        fs::create_dir(&inner).unwrap();
        assert!(transfer(&[d.path().to_path_buf()], &inner, false, |_| Resolve::Keep).is_err());
    }

    #[test]
    fn relocate_moves_exactly_and_never_overwrites() {
        let d = tempfile::tempdir().unwrap();
        let (a, b, c) = (d.path().join("a"), d.path().join("b"), d.path().join("c"));
        fs::write(&a, "a").unwrap();
        fs::write(&b, "b").unwrap();
        assert!(relocate(&[(a.clone(), b.clone())]).is_err());
        relocate(&[(a.clone(), c.clone())]).unwrap();
        assert!(!a.exists());
        assert_eq!(fs::read_to_string(&c).unwrap(), "a");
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
