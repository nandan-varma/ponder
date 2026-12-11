//! Moving bytes: recursive copy (APFS clones where possible, streamed otherwise) with
//! progress and cancellation, moves that rename on one volume and copy-then-delete across
//! volumes, Finder-style collision resolution, Trash via `NSFileManager`, and exact
//! relocate pairs for undo. `mod.rs` lists folders and names items; this module changes
//! what is on disk.

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::{file_name, regular, same_file, unique_path};
use crate::error::{Error, Result};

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

/// Whether moving `sources` into `dest` has to copy: they sit on a different device.
/// `dest` is followed (the bytes land in the resolved folder); a source is not, since a
/// symlink moves as its own link. Unreadable paths don't count: the transfer fails on its own.
pub(crate) fn across_volumes<'a>(sources: impl IntoIterator<Item = &'a Path>, dest: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    let Ok(dest) = fs::metadata(dest) else { return false };
    let dest = dest.dev();
    sources.into_iter().filter_map(|p| p.symlink_metadata().ok()).any(|m| m.dev() != dest)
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
pub(crate) fn conflicts(sources: &[PathBuf], dest: &Path) -> Vec<PathBuf> {
    sources.iter().filter(|s| collision(s, dest).is_some()).cloned().collect()
}

/// What a transfer does to one source. Within a volume a move is a rename; across volumes
/// it copies first — with progress and cancellation — and removes the source only after
/// the copy holds every byte.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Op {
    Copy,
    MoveRename,
    MoveCopy,
}

impl Op {
    fn moves(self) -> bool {
        self != Self::Copy
    }

    /// Reports progress and honours cancel: the bytes are copied.
    fn copies(self) -> bool {
        self != Self::MoveRename
    }
}

/// Copies or moves `sources` into `dest`, settling name collisions with `resolve`.
#[cfg(test)]
pub fn transfer(sources: &[PathBuf], dest: &Path, mv: bool, resolve: impl Fn(&Path) -> Resolve) -> Result<Transferred> {
    transfer_with_progress(sources, dest, mv, resolve, |_| {}, || false)
}

pub(crate) fn transfer_with_progress(
    sources: &[PathBuf],
    dest: &Path,
    mv: bool,
    resolve: impl Fn(&Path) -> Resolve,
    notify: impl FnMut(&CopyProgress),
    cancelled: impl Fn() -> bool,
) -> Result<Transferred> {
    let op = |src: &Path| match (mv, across_volumes(std::iter::once(src), dest)) {
        (false, _) => Op::Copy,
        (true, false) => Op::MoveRename,
        (true, true) => Op::MoveCopy,
    };
    run_transfer(sources, dest, resolve, notify, cancelled, op)
}

/// The cross-volume path, forced on one device — for tests.
#[cfg(test)]
fn transfer_as_if_across_volumes(
    sources: &[PathBuf],
    dest: &Path,
    mv: bool,
    resolve: impl Fn(&Path) -> Resolve,
    notify: impl FnMut(&CopyProgress),
    cancelled: impl Fn() -> bool,
) -> Result<Transferred> {
    let op = |_: &Path| if mv { Op::MoveCopy } else { Op::Copy };
    run_transfer(sources, dest, resolve, notify, cancelled, op)
}

fn run_transfer(
    sources: &[PathBuf],
    dest: &Path,
    resolve: impl Fn(&Path) -> Resolve,
    notify: impl FnMut(&CopyProgress),
    cancelled: impl Fn() -> bool,
    op: impl Fn(&Path) -> Op,
) -> Result<Transferred> {
    let mut out = Transferred::default();
    match transfer_impl(sources, dest, resolve, notify, cancelled, op, &mut out) {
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
    resolve: impl Fn(&Path) -> Resolve,
    mut notify: impl FnMut(&CopyProgress),
    cancelled: impl Fn() -> bool,
    op: impl Fn(&Path) -> Op,
    out: &mut Transferred,
) -> Result<()> {
    let verb = if sources.iter().any(|s| op(s.as_path()).moves()) { "move" } else { "copy" };
    // Only a progress estimate: an unreadable source fails on its own turn, after earlier items.
    let total = sources
        .iter()
        .filter(|p| op(p.as_path()).copies())
        .map(|p| copy_size(p, &cancelled).unwrap_or(0))
        .fold(0u64, u64::saturating_add);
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
        let mode = op(src);
        if mode.moves() && src.parent() == Some(dest) {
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
        let result = match mode {
            Op::MoveRename => move_one(src, &to).map(|_| true),
            Op::Copy | Op::MoveCopy => copy_with_progress(src, &to, &mut progress, &mut notify, &cancelled),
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
            if mode.copies() && !matches!(&err, Error::Io(e) if e.kind() == std::io::ErrorKind::AlreadyExists) {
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
        if mode == Op::MoveCopy {
            // The copy holds every byte: only now is the source safe to remove.
            remove_source(src)?;
        }
    }
    Ok(())
}

/// Removes a source once a cross-volume copy of it succeeded.
fn remove_source(src: &Path) -> Result<()> {
    if fs::symlink_metadata(src)?.is_dir() {
        fs::remove_dir_all(src)?
    } else {
        fs::remove_file(src)?
    }
    Ok(())
}

/// Renames without ever replacing `to`; across volumes, copies then removes.
pub(crate) fn move_one(src: &Path, to: &Path) -> Result<()> {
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
    remove_source(src)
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
pub(crate) fn relocate(pairs: &[(PathBuf, PathBuf)]) -> Relocated {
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
pub(crate) fn trash_items(paths: &[PathBuf]) -> Trashed {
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs::read_text;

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
    fn cross_volume_move_reports_progress_and_only_then_removes_the_source() {
        use std::cell::Cell;
        let d = tempfile::tempdir().unwrap();
        let dest = d.path().join("dest");
        fs::create_dir(&dest).unwrap();
        let src = d.path().join("src");
        fs::create_dir(&src).unwrap();
        let big = src.join("big");
        fs::write(&big, vec![7; 2 * 1024 * 1024]).unwrap();
        let seen = Cell::new(Vec::new());
        let out = transfer_as_if_across_volumes(
            std::slice::from_ref(&src),
            &dest,
            true,
            |_| Resolve::Keep,
            |p| {
                if p.copied > 0 {
                    seen.set(vec![p.copied, p.total]);
                }
            },
            || false,
        )
        .unwrap();
        assert!(!out.cancelled);
        assert_eq!(out.created, vec![dest.join("src")]);
        // Bytes were reported against a total that includes the moved folder.
        let last = seen.take();
        assert_eq!(last.len(), 2);
        assert!(last[0] > 0);
        assert_eq!(last[1], 2 * 1024 * 1024);
        assert!(!src.exists());
        assert_eq!(fs::read(dest.join("src/big")).unwrap().len(), 2 * 1024 * 1024);
    }

    #[test]
    fn cancelled_cross_volume_move_keeps_the_source() {
        use std::cell::Cell;
        let d = tempfile::tempdir().unwrap();
        let dest = d.path().join("dest");
        fs::create_dir(&dest).unwrap();
        let src = d.path().join("big");
        fs::write(&src, vec![7; 2 * 1024 * 1024]).unwrap();
        let stop = Cell::new(false);
        let out = transfer_as_if_across_volumes(
            std::slice::from_ref(&src),
            &dest,
            true,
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
        assert!(src.exists());
        assert!(!dest.join("big").exists());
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
}
