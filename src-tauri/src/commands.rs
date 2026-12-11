//! The IPC surface: one thin `#[tauri::command]` per frontend call. Blocking filesystem or
//! AppKit work is pushed onto the blocking pool with `blocking()` so neither the async
//! runtime's workers nor the main thread stall; `on_main()` runs AppKit work where it must
//! run. Anything with real logic lives in the module the command calls — `fs`, `git`,
//! `search`, `macos` — and the commands here only marshal arguments and log slow calls.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Instant;

use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use crate::error::{Error, Result};
use crate::{archive, fs, git, macos, preview, protocols, search, tags, watch};

/// Runs filesystem work off the async runtime's worker threads.
pub(crate) async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| Error::Msg(e.to_string()))?
}

/// Runs `f` on the AppKit main thread and waits for its result.
pub(crate) fn on_main<T: Send + 'static>(
    app: &AppHandle,
    f: impl FnOnce(objc2::MainThreadMarker) -> T + Send + 'static,
) -> Result<T> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let mtm = objc2::MainThreadMarker::new().expect("run_on_main_thread runs on main");
        let _ = tx.send(f(mtm));
    })
    .map_err(|e| Error::Msg(e.to_string()))?;
    rx.recv().map_err(|e| Error::Msg(e.to_string()))
}

pub(crate) fn paths(v: Vec<String>) -> Vec<PathBuf> {
    v.into_iter().map(PathBuf::from).collect()
}

pub(crate) fn strings(v: Vec<PathBuf>) -> Vec<String> {
    v.into_iter().map(|p| p.to_string_lossy().into_owned()).collect()
}

/// Off the main thread: stat()ing a stalled network volume would freeze the UI.
#[tauri::command]
pub(crate) async fn places() -> Result<(Vec<fs::Place>, Vec<fs::Place>)> {
    blocking(|| Ok((fs::places(), fs::volumes()))).await
}

/// Unmounts and ejects a volume, as Finder's eject button does.
#[tauri::command]
pub(crate) async fn eject(path: String) -> Result<()> {
    blocking(move || {
        let out = std::process::Command::new("/usr/sbin/diskutil").args(["eject", &path]).output()?;
        if out.status.success() {
            Ok(())
        } else {
            Err(Error::Msg(String::from_utf8_lossy(&out.stderr).trim().to_owned()))
        }
    })
    .await
}

#[tauri::command]
pub(crate) async fn list_dir(path: String) -> Result<Vec<fs::Entry>> {
    blocking(move || {
        let started = Instant::now();
        let entries = fs::list_dir(Path::new(&path))?;
        let ms = started.elapsed().as_millis();
        if ms > 250 {
            log::warn!("list_dir {} took {ms}ms ({} entries)", path, entries.len());
        }
        Ok(entries)
    })
    .await
}

#[tauri::command]
pub(crate) async fn stat(path: String) -> Result<fs::Entry> {
    blocking(move || fs::entry(Path::new(&path))).await
}

#[tauri::command]
pub(crate) async fn create_dir(parent: String, name: String) -> Result<String> {
    blocking(move || fs::create_dir(Path::new(&parent), &name).map(|p| p.to_string_lossy().into_owned())).await
}

#[tauri::command]
pub(crate) async fn create_file(parent: String, name: String) -> Result<String> {
    blocking(move || fs::create_file(Path::new(&parent), &name).map(|p| p.to_string_lossy().into_owned())).await
}

#[tauri::command]
pub(crate) async fn rename(path: String, name: String) -> Result<String> {
    blocking(move || fs::rename(Path::new(&path), &name).map(|p| p.to_string_lossy().into_owned())).await
}

#[tauri::command]
pub(crate) async fn trash(paths: Vec<String>) -> Result<fs::Trashed> {
    blocking(move || Ok(fs::trash_items(&self::paths(paths)))).await
}

#[tauri::command]
pub(crate) async fn relocate(pairs: Vec<(String, String)>) -> Result<fs::Relocated> {
    blocking(move || Ok(fs::relocate(&pairs.into_iter().map(|(a, b)| (a.into(), b.into())).collect::<Vec<_>>()))).await
}

#[tauri::command]
pub(crate) async fn conflicts(paths: Vec<String>, dest: String) -> Result<Vec<String>> {
    blocking(move || Ok(strings(fs::conflicts(&self::paths(paths), Path::new(&dest))))).await
}

/// Whether moving any of `paths` into `dest` crosses devices, so the move has to copy.
#[tauri::command]
pub(crate) async fn cross_volume(paths: Vec<String>, dest: String) -> Result<bool> {
    blocking(move || {
        let dest = Path::new(&dest);
        // A destination that can't be read is an error; the transfer would fail too.
        std::fs::metadata(dest)?;
        Ok(fs::across_volumes(paths.iter().map(Path::new), dest))
    })
    .await
}

/// Copies (or with `mv`, moves) into `dest`. `resolutions` settles taken names
/// per source path; unlisted collisions keep both.
#[tauri::command]
pub(crate) async fn transfer(
    paths: Vec<String>,
    dest: String,
    mv: bool,
    resolutions: HashMap<String, fs::Resolve>,
    id: String,
    on_progress: Channel<fs::CopyProgress>,
    transfers: State<'_, Transfers>,
) -> Result<fs::Transferred> {
    let cancelled = Arc::new(AtomicBool::new(false));
    {
        let mut state = transfers.0.lock().unwrap_or_else(PoisonError::into_inner);
        if state.queued.remove(&id) {
            cancelled.store(true, Ordering::Relaxed);
        }
        state.active.insert(id.clone(), cancelled.clone());
    }
    let result = blocking(move || {
        let resolve = |p: &Path| resolutions.get(&*p.to_string_lossy()).copied().unwrap_or(fs::Resolve::Keep);
        fs::transfer_with_progress(
            &self::paths(paths),
            Path::new(&dest),
            mv,
            resolve,
            |p| {
                let _ = on_progress.send(p.clone());
            },
            || cancelled.load(Ordering::Relaxed),
        )
    })
    .await;
    transfers.0.lock().unwrap_or_else(PoisonError::into_inner).active.remove(&id);
    result
}

#[derive(Default)]
pub(crate) struct Transfers(Mutex<TransferState>);

#[derive(Default)]
struct TransferState {
    active: HashMap<String, Arc<AtomicBool>>,
    queued: HashSet<String>,
}

#[tauri::command]
pub(crate) fn cancel_transfer(id: String, transfers: State<'_, Transfers>) {
    let mut state = transfers.0.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(flag) = state.active.get(&id) {
        flag.store(true, Ordering::Relaxed);
    } else {
        // The cancel command can arrive before the transfer command registers.
        // IDs are unique; cap stale requests if a transfer never arrives.
        if state.queued.len() >= 128 {
            state.queued.clear();
        }
        state.queued.insert(id);
    }
}

#[tauri::command]
pub(crate) async fn read_text(path: String, max: usize) -> Result<Option<fs::TextPreview>> {
    blocking(move || fs::read_text(Path::new(&path), max)).await
}

#[tauri::command]
pub(crate) async fn read_bytes(path: String, max: usize) -> Result<Vec<u8>> {
    blocking(move || preview::read_bytes(Path::new(&path), max)).await
}

#[tauri::command]
pub(crate) async fn list_archive(path: String) -> Result<preview::ArchiveListing> {
    blocking(move || preview::list_archive(Path::new(&path))).await
}

#[tauri::command]
pub(crate) async fn compress(paths: Vec<String>, parent: String) -> Result<String> {
    blocking(move || {
        archive::compress(&self::paths(paths), Path::new(&parent)).map(|p| p.to_string_lossy().into_owned())
    })
    .await
}

#[tauri::command]
pub(crate) async fn extract(path: String) -> Result<String> {
    blocking(move || archive::extract(Path::new(&path)).map(|p| p.to_string_lossy().into_owned())).await
}

#[tauri::command]
pub(crate) fn tag_labels() -> Vec<tags::Tag> {
    tags::standard()
}

/// Items tagged `name`; ones that vanished since Spotlight indexed them are skipped.
#[tauri::command]
pub(crate) async fn tagged_files(name: String) -> Result<Vec<fs::Entry>> {
    blocking(move || Ok(tags::tagged(&name)?.iter().filter_map(|p| fs::entry(p).ok()).collect())).await
}

#[tauri::command]
pub(crate) async fn set_tag(paths: Vec<String>, name: String, on: bool) -> Result<()> {
    blocking(move || tags::set(&self::paths(paths), &name, on)).await
}

/// Empties the Trash through Finder, which handles every volume's Trash and locked items.
#[tauri::command]
pub(crate) async fn empty_trash() -> Result<()> {
    blocking(|| macos::finder("empty trash", &[])).await
}

/// Opens Finder's Get Info window for each item.
#[tauri::command]
pub(crate) async fn get_info(paths: Vec<String>) -> Result<()> {
    blocking(move || {
        macos::finder(
            "activate\nrepeat with p in argv\nopen information window of (POSIX file p as alias)\nend repeat",
            &paths,
        )
    })
    .await
}

#[tauri::command]
pub(crate) async fn git_info(dir: String) -> Result<Option<git::GitInfo>> {
    blocking(move || git::info(Path::new(&dir))).await
}

#[tauri::command]
pub(crate) async fn git_stage(paths: Vec<String>) -> Result<()> {
    blocking(move || git::stage(&self::paths(paths))).await
}

#[tauri::command]
pub(crate) async fn git_unstage(paths: Vec<String>) -> Result<()> {
    blocking(move || git::unstage(&self::paths(paths))).await
}

#[tauri::command]
pub(crate) async fn git_discard(paths: Vec<String>) -> Result<()> {
    blocking(move || git::discard(&self::paths(paths))).await
}

#[tauri::command]
pub(crate) async fn git_remote_url(path: String) -> Result<Option<String>> {
    blocking(move || git::remote_url(Path::new(&path))).await
}

/// Whether Ponder has Full Disk Access. The TCC database is readable only with it, and
/// trying registers Ponder in System Settings' Full Disk Access list.
#[tauri::command]
pub(crate) async fn full_disk_access() -> Result<bool> {
    blocking(|| {
        let home = dirs::home_dir().ok_or_else(|| Error::Msg("no home directory".into()))?;
        Ok(std::fs::File::open(home.join("Library/Application Support/com.apple.TCC/TCC.db")).is_ok())
    })
    .await
}

/// Native alert; resolves to whether `action` was chosen.
#[tauri::command]
pub(crate) async fn confirm(
    app: AppHandle,
    message: String,
    info: String,
    action: String,
    destructive: bool,
) -> Result<bool> {
    // The modal can stay up indefinitely; wait for it on the blocking pool, not an async worker.
    blocking(move || on_main(&app, move |mtm| macos::confirm(mtm, &message, &info, &action, destructive))).await
}

/// Streams ranked name hits, then content hits; a newer search cancels this one.
#[tauri::command]
pub(crate) fn search(
    app: AppHandle,
    root: String,
    query: String,
    filters: search::Filters,
    limit: usize,
    on_event: Channel<search::Event>,
) {
    // Claim the generation before returning, so a slow spawn can't let two searches start
    // out of order and have the older one win.
    let g = app.state::<search::Search>().next();
    tauri::async_runtime::spawn_blocking(move || {
        let search = app.state::<search::Search>();
        search::run(Path::new(&root), &query, &filters, limit, &search, g, |e| on_event.send(e).is_ok());
    });
}

/// The query was cleared: stop searching rather than finish an unwanted walk.
#[tauri::command]
pub(crate) fn cancel_search(search: State<search::Search>) {
    search.cancel();
}

/// Watches `path` for changes, off the main thread: a stalled volume must not freeze the UI.
#[tauri::command]
pub(crate) async fn watch(app: AppHandle, path: String) -> Result<()> {
    blocking(move || app.state::<watch::Watcher>().watch(&app, Path::new(&path))).await
}

#[tauri::command]
pub(crate) fn quick_look(
    app: AppHandle,
    paths: Vec<String>,
    frames: Vec<Option<macos::Anchor>>,
    index: usize,
    action: String,
) -> Result<bool> {
    use macos::QuickLook;
    let action = match action.as_str() {
        "toggle" => QuickLook::Toggle,
        "update" => QuickLook::Update,
        "close" => QuickLook::Close,
        other => return Err(Error::Msg(format!("unknown quick look action {other}"))),
    };
    // Without the window there are no zoom frames; Quick Look still opens, just fading in.
    let ptr = app.get_webview_window("main").and_then(|w| w.ns_window().ok()).map(|p| p as usize);
    on_main(&app, move |mtm| {
        // SAFETY: the live NSWindow of the main webview, used on the main thread.
        let ns_window = ptr.map(|p| unsafe { &*(p as *const objc2_app_kit::NSWindow) });
        macos::quick_look(mtm, ns_window, &paths, &frames, index, action);
        macos::quick_look_visible(mtm)
    })
}

#[tauri::command]
pub(crate) fn share(app: AppHandle, paths: Vec<String>, anchor: macos::Anchor) -> Result<()> {
    let window = app.get_webview_window("main").ok_or_else(|| Error::Msg("no main window".into()))?;
    let ptr = window.ns_window().map_err(|e| Error::Msg(e.to_string()))? as usize;
    on_main(&app, move |_| {
        // SAFETY: the live NSWindow of the main webview, used on the main thread.
        let ns_window = unsafe { &*(ptr as *const objc2_app_kit::NSWindow) };
        macos::share(ns_window, &paths, anchor);
    })
}

#[tauri::command]
pub(crate) async fn open_with_apps(path: String) -> Result<Vec<macos::App>> {
    blocking(move || Ok(macos::open_with_apps(&path))).await
}

#[tauri::command]
pub(crate) fn pasteboard_write(paths: Vec<String>) -> bool {
    macos::write_files(&paths)
}

#[tauri::command]
pub(crate) fn pasteboard_read() -> Vec<String> {
    macos::read_files()
}

#[tauri::command]
pub(crate) fn set_glass_blur(window: tauri::WebviewWindow, radius: u32) -> Result<()> {
    let ptr = window.ns_window().map_err(|e| Error::Msg(e.to_string()))? as usize;
    on_main(window.app_handle(), move |_| {
        // SAFETY: the NSWindow outlives this call; we're on the main thread.
        let ns_window = unsafe { &*(ptr as *const objc2_app_kit::NSWindow) };
        macos::set_blur(ns_window, radius.min(120) as std::ffi::c_int);
    })
}

/// Writes the item's icon to the cache dir so the drag plugin can show it.
#[tauri::command]
pub(crate) async fn drag_icon(app: AppHandle, path: String) -> Result<String> {
    let dir = app.path().app_cache_dir().map_err(|e| Error::Msg(e.to_string()))?;
    blocking(move || protocols::drag_icon(&dir, &path)).await
}
