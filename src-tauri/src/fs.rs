use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};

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

fn millis(t: std::io::Result<std::time::SystemTime>) -> u64 {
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

pub fn entry(path: &Path) -> Result<Entry> {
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
pub fn unique_path(dir: &Path, name: &str) -> PathBuf {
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

pub fn create_dir(parent: &Path, name: &str) -> Result<PathBuf> {
    validate_name(name)?;
    let path = unique_path(parent, name);
    fs::create_dir(&path)?;
    Ok(path)
}

pub fn create_file(parent: &Path, name: &str) -> Result<PathBuf> {
    validate_name(name)?;
    let path = unique_path(parent, name);
    fs::File::create_new(&path)?;
    Ok(path)
}

pub fn rename(from: &Path, name: &str) -> Result<PathBuf> {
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

/// Copies without progress or cancellation.
fn copy_recursive(from: &Path, to: &Path) -> Result<()> {
    let mut progress = CopyProgress { copied: 0, total: 0, current: String::new() };
    copy_with_progress(from, to, &mut progress, &mut |_| {}, &|| false).map(|_| ())
}

fn c_path(p: &Path) -> Result<std::ffi::CString> {
    use std::os::unix::ffi::OsStrExt;
    std::ffi::CString::new(p.as_os_str().as_bytes()).map_err(|e| Error::Msg(e.to_string()))
}

/// APFS copy-on-write clone; fails if `to` exists. False when the volume can't clone.
fn clone_file(from: &Path, to: &Path) -> Result<bool> {
    if unsafe { libc::clonefile(c_path(from)?.as_ptr(), c_path(to)?.as_ptr(), 0) } == 0 {
        return Ok(true);
    }
    let err = std::io::Error::last_os_error();
    let unsupported = matches!(err.raw_os_error(), Some(libc::EXDEV | libc::ENOTSUP | libc::ENOSYS));
    if unsupported { Ok(false) } else { Err(err.into()) }
}

fn remove_partial(path: &Path) -> Result<()> {
    if let Ok(meta) = fs::symlink_metadata(path) {
        if meta.is_dir() { fs::remove_dir_all(path)? } else { fs::remove_file(path)? }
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
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
#[serde(rename_all = "lowercase")]
pub enum Resolve {
    /// Trash the existing item, then take its name.
    Replace,
    /// Land beside it as `name 2`.
    Keep,
    Skip,
}

#[derive(Debug, Default, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
pub struct Transferred {
    /// Sources that were transferred, aligned with `created`.
    pub sources: Vec<PathBuf>,
    pub created: Vec<PathBuf>,
    /// Items replaced, with where they went in the Trash.
    pub replaced: Vec<(PathBuf, PathBuf)>,
    pub cancelled: bool,
    /// Error after one or more completed items. The completed items remain undoable.
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
pub struct CopyProgress {
    pub copied: u64,
    pub total: u64,
    pub current: String,
}

/// Total bytes below `path`, giving up when the user cancels: the walk of a huge tree
/// would otherwise run to the end before the copy loop notices.
fn copy_size(path: &Path, cancelled: &impl Fn() -> bool) -> Result<u64> {
    if cancelled() {
        return Ok(0);
    }
    let meta = fs::symlink_metadata(path)?;
    if meta.is_symlink() {
        return Ok(0);
    }
    if meta.is_dir() {
        let mut total = 0u64;
        for child in fs::read_dir(path)? {
            total = total.saturating_add(copy_size(&child?.path(), cancelled)?);
        }
        Ok(total)
    } else {
        Ok(meta.len())
    }
}

fn copy_with_progress(
    from: &Path,
    to: &Path,
    progress: &mut CopyProgress,
    notify: &mut impl FnMut(&CopyProgress),
    cancelled: &impl Fn() -> bool,
) -> Result<bool> {
    if cancelled() {
        return Ok(false);
    }
    let meta = fs::symlink_metadata(from)?;
    if meta.is_symlink() {
        std::os::unix::fs::symlink(fs::read_link(from)?, to)?;
    } else if meta.is_dir() {
        fs::create_dir(to)?;
        for child in fs::read_dir(from)? {
            let child = child?;
            // Sockets, FIFOs and devices belong to whatever created them; Finder leaves them out too.
            let ft = child.file_type()?;
            if !(ft.is_file() || ft.is_dir() || ft.is_symlink()) {
                continue;
            }
            if !copy_with_progress(&child.path(), &to.join(child.file_name()), progress, notify, cancelled)? {
                return Ok(false);
            }
        }
        // After the children, whose creation would bump the folder's modification time.
        copy_metadata(from, to)?;
    } else {
        regular(from, &meta)?;
        if clone_file(from, to)? {
            progress.current = from.to_string_lossy().into_owned();
            progress.copied = progress.copied.saturating_add(meta.len());
            notify(progress);
            return Ok(!cancelled());
        }
        return stream_file(from, to, meta.len(), progress, notify, cancelled);
    }
    Ok(true)
}

/// Fails for FIFOs, sockets and devices: opening a FIFO blocks until a writer appears,
/// and a device can stream forever.
pub(crate) fn regular(path: &Path, meta: &fs::Metadata) -> Result<()> {
    if meta.is_file() { Ok(()) } else { Err(Error::Msg(format!("“{}” is not a regular file", path.display()))) }
}

/// Byte copy for volumes that can't clone, then the metadata a clone would have kept.
fn stream_file(
    from: &Path,
    to: &Path,
    len: u64,
    progress: &mut CopyProgress,
    notify: &mut impl FnMut(&CopyProgress),
    cancelled: &impl Fn() -> bool,
) -> Result<bool> {
    let mut input = fs::File::open(from)?;
    let mut output = fs::OpenOptions::new().write(true).create_new(true).open(to)?;
    // On the heap: a stack array would be reserved in every recursion frame and overflow
    // the blocking pool's 2 MiB stacks a few folders deep. Small files get small buffers.
    let mut buf = vec![0u8; (len as usize).clamp(1, 1024 * 1024)];
    progress.current = from.to_string_lossy().into_owned();
    loop {
        if cancelled() {
            return Ok(false);
        }
        let n = input.read(&mut buf)?;
        if n == 0 {
            break;
        }
        output.write_all(&buf[..n])?;
        progress.copied = progress.copied.saturating_add(n as u64);
        notify(progress);
    }
    drop(output);
    copy_metadata(from, to)?;
    Ok(true)
}

/// Permissions, ACLs, timestamps and extended attributes (Finder tags, quarantine), as Finder copies them.
fn copy_metadata(from: &Path, to: &Path) -> Result<()> {
    let (from, to) = (c_path(from)?, c_path(to)?);
    if unsafe { libc::copyfile(from.as_ptr(), to.as_ptr(), std::ptr::null_mut(), libc::COPYFILE_METADATA) } == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error().into())
    }
}

/// True when `dest` is `src` or inside it. Canonical paths, so a destination reached
/// through a symlink can't slip past the check and copy a folder into itself forever.
fn within(src: &Path, dest: &Path) -> bool {
    match (dest.canonicalize(), src.canonicalize()) {
        (Ok(dest), Ok(src)) => dest.starts_with(src),
        // One of them vanished mid-transfer; compare the paths as given.
        _ => dest.starts_with(src),
    }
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
#[cfg(test)]
pub fn transfer(sources: &[PathBuf], dest: &Path, mv: bool, resolve: impl Fn(&Path) -> Resolve) -> Result<Transferred> {
    transfer_with_progress(sources, dest, mv, resolve, |_| {}, || false)
}

pub fn transfer_with_progress(
    sources: &[PathBuf],
    dest: &Path,
    mv: bool,
    resolve: impl Fn(&Path) -> Resolve,
    notify: impl FnMut(&CopyProgress),
    cancelled: impl Fn() -> bool,
) -> Result<Transferred> {
    let mut out = Transferred::default();
    match transfer_impl(sources, dest, mv, resolve, notify, cancelled, &mut out) {
        Ok(()) => Ok(out),
        Err(err) if !out.created.is_empty() => {
            out.error = Some(err.to_string());
            Ok(out)
        }
        Err(err) => Err(err),
    }
}

fn transfer_impl(
    sources: &[PathBuf],
    dest: &Path,
    mv: bool,
    resolve: impl Fn(&Path) -> Resolve,
    mut notify: impl FnMut(&CopyProgress),
    cancelled: impl Fn() -> bool,
    out: &mut Transferred,
) -> Result<()> {
    let verb = if mv { "move" } else { "copy" };
    // Only a progress estimate: an unreadable source fails on its own turn, after earlier items.
    let total = if mv {
        0
    } else {
        sources.iter().map(|p| copy_size(p, &cancelled).unwrap_or(0)).fold(0u64, u64::saturating_add)
    };
    let mut progress = CopyProgress { copied: 0, total, current: String::new() };
    notify(&progress);
    for src in sources {
        if cancelled() {
            out.cancelled = true;
            break;
        }
        // Check the source before touching a conflicting destination. In
        // particular, Replace must not trash a valid file for a stale drag.
        fs::symlink_metadata(src)?;
        if mv && src.parent() == Some(dest) {
            out.sources.push(src.clone());
            out.created.push(src.clone());
            continue;
        }
        if within(src, dest) {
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
                    let trashed = trash_items(std::slice::from_ref(&existing));
                    let Some((_, at)) = trashed.items.into_iter().next() else {
                        return Err(Error::Msg(
                            trashed.error.unwrap_or_else(|| format!("Couldn’t trash “{}”", existing.display())),
                        ));
                    };
                    replaced = Some((existing.clone(), at));
                    existing
                }
            },
            None => unique_path(dest, &file_name(src)?),
        };
        let result = if mv {
            move_one(src, &to).map(|_| true)
        } else {
            copy_with_progress(src, &to, &mut progress, &mut notify, &cancelled)
        };
        if matches!(result, Ok(false)) {
            remove_partial(&to)?;
            if let Some((original, trashed)) = replaced
                && !trashed.as_os_str().is_empty()
            {
                move_one(&trashed, &original)?;
            }
            out.cancelled = true;
            break;
        }
        if let Err(err) = result {
            if !mv && !matches!(&err, Error::Io(e) if e.kind() == std::io::ErrorKind::AlreadyExists) {
                remove_partial(&to)?;
            }
            if let Some((original, trashed)) = replaced {
                // A concurrent writer may now own `to`; leave it intact.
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
    Ok(())
}

/// Renames without ever replacing `to`; across volumes, copies then removes.
fn move_one(src: &Path, to: &Path) -> Result<()> {
    if unsafe { libc::renamex_np(c_path(src)?.as_ptr(), c_path(to)?.as_ptr(), libc::RENAME_EXCL) } == 0 {
        return Ok(());
    }
    let err = std::io::Error::last_os_error();
    // A different volume can't rename; a filesystem without RENAME_EXCL (SMB, exFAT…) can't either.
    let unsupported = matches!(err.raw_os_error(), Some(libc::EXDEV | libc::ENOTSUP | libc::EINVAL | libc::ENOSYS));
    if !unsupported {
        return Err(err.into());
    }
    copy_then_remove(src, to)
}

/// Cross-volume move: an exclusive copy keeps a newly appeared target intact, and a
/// failed copy is cleaned up so the source stays the only copy.
fn copy_then_remove(src: &Path, to: &Path) -> Result<()> {
    if let Err(err) = copy_recursive(src, to) {
        if !matches!(&err, Error::Io(e) if e.kind() == std::io::ErrorKind::AlreadyExists) {
            remove_partial(to)?;
        }
        return Err(err);
    }
    if fs::symlink_metadata(src)?.is_dir() {
        fs::remove_dir_all(src)?
    } else {
        fs::remove_file(src)?
    }
    Ok(())
}

/// Pairs that moved, and the first failure. Pairs after a failure stay where they were.
#[derive(Debug, Default, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
pub struct Relocated {
    pub moved: Vec<(PathBuf, PathBuf)>,
    pub error: Option<String>,
}

/// Moves each `from` to its exact `to` path; never overwrites. Undo/redo replays journaled moves with this.
pub fn relocate(pairs: &[(PathBuf, PathBuf)]) -> Relocated {
    let mut out = Relocated::default();
    for (from, to) in pairs {
        if to.symlink_metadata().is_ok() && !same_file(from, to) {
            out.error = Some(format!("“{}” already exists", to.display()));
            break;
        }
        if let Err(err) = move_one(from, to) {
            out.error = Some(err.to_string());
            break;
        }
        out.moved.push((from.clone(), to.clone()));
    }
    out
}

/// Where each trashed item landed, plus the first failure. Items before a failure are still
/// in the Trash, so their origins are kept and Put Back and undo keep working for them.
#[derive(Debug, Default, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
pub struct Trashed {
    /// Each item's original path and where it landed in the Trash.
    pub items: Vec<(PathBuf, PathBuf)>,
    pub error: Option<String>,
}

/// Moves items to the Trash, remembering where each landed so it can be put back.
pub fn trash_items(paths: &[PathBuf]) -> Trashed {
    use objc2_foundation::{NSFileManager, NSString, NSURL};
    let fm = NSFileManager::defaultManager();
    let mut out = Trashed::default();
    for p in paths {
        let url = NSURL::fileURLWithPath(&NSString::from_str(&p.to_string_lossy()));
        let mut landed = None;
        let trashed = fm
            .trashItemAtURL_resultingItemURL_error(&url, Some(&mut landed))
            .map_err(|e| Error::Msg(e.localizedDescription().to_string()));
        let landed = trashed.and_then(|()| {
            landed
                .and_then(|u| u.path())
                .map(|s| PathBuf::from(s.to_string()))
                .ok_or_else(|| Error::Msg(format!("Trashed “{}” but lost track of it", p.display())))
        });
        match landed {
            Ok(at) => out.items.push((p.clone(), at)),
            // Keep going: the remaining items can still be trashed and remembered.
            Err(err) => {
                out.error.get_or_insert_with(|| err.to_string());
            }
        }
    }
    out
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

/// Reads up to `max` bytes as UTF-8; `None` for binary content.
pub fn read_text(path: &Path, max: usize) -> Result<Option<TextPreview>> {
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

pub fn places() -> Vec<Place> {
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
    fn streamed_copy_of_deep_tree_fits_a_small_stack() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("src");
        let deep = (0..16).fold(src.clone(), |p, i| p.join(i.to_string()));
        fs::create_dir_all(&deep).unwrap();
        fs::write(deep.join("f"), "x").unwrap();
        let dest = d.path().join("dest");
        fs::create_dir(&dest).unwrap();
        // The size of tokio's blocking pool threads, which run transfers.
        let out = std::thread::Builder::new()
            .stack_size(2 * 1024 * 1024)
            .spawn(move || transfer_with_progress(&[src], &dest, false, |_| Resolve::Keep, |_| {}, || false))
            .unwrap()
            .join()
            .unwrap()
            .unwrap();
        assert_eq!(out.created.len(), 1);
    }

    #[test]
    fn failed_cross_volume_move_leaves_no_partial_copy() {
        use std::os::unix::fs::PermissionsExt;
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("src");
        fs::create_dir(&src).unwrap();
        fs::write(src.join("a"), "a").unwrap();
        let locked = src.join("b");
        fs::write(&locked, "b").unwrap();
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
        let to = d.path().join("to");
        let result = copy_then_remove(&src, &to);
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o644)).unwrap();
        assert!(result.is_err());
        assert!(!to.exists());
        assert!(src.join("a").exists());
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
    fn cancelled_copy_removes_partial_destination_and_keeps_completed_items() {
        use std::cell::Cell;
        let d = tempfile::tempdir().unwrap();
        let dest = d.path().join("dest");
        fs::create_dir(&dest).unwrap();
        let first = d.path().join("first");
        let second = d.path().join("second");
        fs::write(&first, "done").unwrap();
        fs::write(&second, vec![7; 2 * 1024 * 1024]).unwrap();
        let stop = Cell::new(false);
        let out = transfer_with_progress(
            &[first.clone(), second.clone()],
            &dest,
            false,
            |_| Resolve::Keep,
            |p| {
                if p.copied > 1024 * 1024 {
                    stop.set(true);
                }
            },
            || stop.get(),
        )
        .unwrap();
        assert!(out.cancelled);
        assert_eq!(out.created, vec![dest.join("first")]);
        assert_eq!(fs::read(dest.join("first")).unwrap(), b"done");
        assert!(!dest.join("second").exists());
        assert!(second.exists());
    }

    #[test]
    fn transfer_reports_completed_items_before_a_later_failure() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("source");
        let dest = d.path().join("dest");
        fs::create_dir(&src).unwrap();
        fs::create_dir(&dest).unwrap();
        fs::write(src.join("first"), b"one").unwrap();
        let result = transfer(&[src.join("first"), src.join("missing")], &dest, false, |_| Resolve::Keep).unwrap();
        assert_eq!(result.created, [dest.join("first")]);
        assert!(result.error.is_some());
        assert_eq!(fs::read(dest.join("first")).unwrap(), b"one");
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
    fn refuses_copy_into_itself_through_a_symlink() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("src");
        fs::create_dir(&src).unwrap();
        fs::write(src.join("f"), "f").unwrap();
        // The same folder under another name: only canonical paths reveal it.
        let link = d.path().join("link");
        std::os::unix::fs::symlink(&src, &link).unwrap();
        assert!(transfer(&[src], &link, false, |_| Resolve::Keep).is_err());
    }

    #[test]
    fn relocate_moves_exactly_and_never_overwrites() {
        let d = tempfile::tempdir().unwrap();
        let (a, b, c) = (d.path().join("a"), d.path().join("b"), d.path().join("c"));
        fs::write(&a, "a").unwrap();
        fs::write(&b, "b").unwrap();
        let refused = relocate(&[(a.clone(), b.clone())]);
        assert!(refused.error.is_some() && refused.moved.is_empty());
        assert!(relocate(&[(a.clone(), c.clone())]).error.is_none());
        assert!(!a.exists());
        assert_eq!(fs::read_to_string(&c).unwrap(), "a");
    }

    #[test]
    fn relocate_reports_the_pairs_it_moved_before_a_failure() {
        let d = tempfile::tempdir().unwrap();
        let (a, b, taken) = (d.path().join("a"), d.path().join("b"), d.path().join("taken"));
        fs::write(&a, "a").unwrap();
        fs::write(&taken, "x").unwrap();
        let out = relocate(&[(a.clone(), b.clone()), (a, taken)]);
        assert_eq!(out.moved, [(d.path().join("a"), d.path().join("b"))]);
        assert!(out.error.is_some());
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

    fn mkfifo(p: &Path) {
        assert_eq!(unsafe { libc::mkfifo(c_path(p).unwrap().as_ptr(), 0o644) }, 0);
    }

    /// Runs `f` on a thread and fails instead of hanging the suite if it blocks.
    fn within_2s<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || tx.send(f()));
        rx.recv_timeout(std::time::Duration::from_secs(2)).expect("blocked")
    }

    #[test]
    fn special_files_never_block() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("src");
        fs::create_dir(&src).unwrap();
        let fifo = src.join("pipe");
        mkfifo(&fifo);
        let f = fifo.clone();
        assert!(within_2s(move || read_text(&f, 10)).is_err());
        fs::write(src.join("kept"), "k").unwrap();
        let dest = d.path().join("dest");
        fs::create_dir(&dest).unwrap();
        let (to, f) = (dest.clone(), fifo.clone());
        assert!(within_2s(move || transfer(&[f], &to, false, |_| Resolve::Keep)).is_err());
        // Inside a folder they're left out, and the rest is copied.
        let out = within_2s(move || transfer(&[src], &dest, false, |_| Resolve::Keep)).unwrap();
        assert!(out.created[0].join("kept").exists());
        assert!(out.created[0].join("pipe").symlink_metadata().is_err());
    }

    #[test]
    fn streamed_copy_keeps_times_and_tags() {
        let d = tempfile::tempdir().unwrap();
        let (from, to) = (d.path().join("a"), d.path().join("b"));
        fs::write(&from, "data").unwrap();
        crate::tags::set(std::slice::from_ref(&from), "Ponder Test", true).unwrap();
        let old = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_000_000_000);
        fs::File::options().write(true).open(&from).unwrap().set_modified(old).unwrap();
        let mut progress = CopyProgress { copied: 0, total: 0, current: String::new() };
        assert!(stream_file(&from, &to, 4, &mut progress, &mut |_| {}, &|| false).unwrap());
        assert_eq!(fs::read(&to).unwrap(), b"data");
        assert_eq!(fs::metadata(&to).unwrap().modified().unwrap(), old);
        assert_eq!(crate::tags::read(&to).len(), 1);
    }

    #[test]
    fn copied_folder_keeps_its_modification_time() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("src");
        fs::create_dir(&src).unwrap();
        fs::write(src.join("f"), "x").unwrap();
        let old = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_000_000_000);
        fs::File::open(&src).unwrap().set_modified(old).unwrap();
        let dest = d.path().join("dest");
        fs::create_dir(&dest).unwrap();
        let out = transfer(&[src], &dest, false, |_| Resolve::Keep).unwrap();
        assert_eq!(fs::metadata(&out.created[0]).unwrap().modified().unwrap(), old);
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
