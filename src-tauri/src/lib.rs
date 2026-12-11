mod archive;
mod error;
mod fs;
mod git;
mod macos;
mod preview;
mod rank;
mod search;
mod tags;
mod watch;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use tauri::http::{Response, StatusCode};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use error::{Error, Result};

/// Runs filesystem work off the async runtime's worker threads.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| Error::Msg(e.to_string()))?
}

/// Runs `f` on the AppKit main thread and waits for its result.
fn on_main<T: Send + 'static>(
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

fn paths(v: Vec<String>) -> Vec<PathBuf> {
    v.into_iter().map(PathBuf::from).collect()
}

fn strings(v: Vec<PathBuf>) -> Vec<String> {
    v.into_iter().map(|p| p.to_string_lossy().into_owned()).collect()
}

/// Off the main thread: stat()ing a stalled network volume would freeze the UI.
#[tauri::command]
async fn places() -> Result<(Vec<fs::Place>, Vec<fs::Place>)> {
    blocking(|| Ok((fs::places(), fs::volumes()))).await
}

/// Unmounts and ejects a volume, as Finder's eject button does.
#[tauri::command]
async fn eject(path: String) -> Result<()> {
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
async fn list_dir(path: String) -> Result<Vec<fs::Entry>> {
    blocking(move || fs::list_dir(Path::new(&path))).await
}

#[tauri::command]
async fn stat(path: String) -> Result<fs::Entry> {
    blocking(move || fs::entry(Path::new(&path))).await
}

#[tauri::command]
async fn create_dir(parent: String, name: String) -> Result<String> {
    blocking(move || fs::create_dir(Path::new(&parent), &name).map(|p| p.to_string_lossy().into_owned())).await
}

#[tauri::command]
async fn create_file(parent: String, name: String) -> Result<String> {
    blocking(move || fs::create_file(Path::new(&parent), &name).map(|p| p.to_string_lossy().into_owned())).await
}

#[tauri::command]
async fn rename(path: String, name: String) -> Result<String> {
    blocking(move || fs::rename(Path::new(&path), &name).map(|p| p.to_string_lossy().into_owned())).await
}

#[tauri::command]
async fn trash(paths: Vec<String>) -> Result<fs::Trashed> {
    blocking(move || Ok(fs::trash_items(&self::paths(paths)))).await
}

#[tauri::command]
async fn relocate(pairs: Vec<(String, String)>) -> Result<fs::Relocated> {
    blocking(move || Ok(fs::relocate(&pairs.into_iter().map(|(a, b)| (a.into(), b.into())).collect::<Vec<_>>()))).await
}

#[tauri::command]
async fn conflicts(paths: Vec<String>, dest: String) -> Result<Vec<String>> {
    blocking(move || Ok(strings(fs::conflicts(&self::paths(paths), Path::new(&dest))))).await
}

/// Copies (or with `mv`, moves) into `dest`. `resolutions` settles taken names
/// per source path; unlisted collisions keep both.
#[tauri::command]
async fn transfer(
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
struct Transfers(Mutex<TransferState>);

#[derive(Default)]
struct TransferState {
    active: HashMap<String, Arc<AtomicBool>>,
    queued: HashSet<String>,
}

#[tauri::command]
fn cancel_transfer(id: String, transfers: State<'_, Transfers>) {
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
async fn read_text(path: String, max: usize) -> Result<Option<fs::TextPreview>> {
    blocking(move || fs::read_text(Path::new(&path), max)).await
}

#[tauri::command]
async fn read_bytes(path: String, max: usize) -> Result<Vec<u8>> {
    blocking(move || preview::read_bytes(Path::new(&path), max)).await
}

#[tauri::command]
async fn list_archive(path: String) -> Result<preview::ArchiveListing> {
    blocking(move || preview::list_archive(Path::new(&path))).await
}

#[tauri::command]
async fn compress(paths: Vec<String>, parent: String) -> Result<String> {
    blocking(move || {
        archive::compress(&self::paths(paths), Path::new(&parent)).map(|p| p.to_string_lossy().into_owned())
    })
    .await
}

#[tauri::command]
async fn extract(path: String) -> Result<String> {
    blocking(move || archive::extract(Path::new(&path)).map(|p| p.to_string_lossy().into_owned())).await
}

#[tauri::command]
fn tag_labels() -> Vec<tags::Tag> {
    tags::standard()
}

/// Items tagged `name`; ones that vanished since Spotlight indexed them are skipped.
#[tauri::command]
async fn tagged_files(name: String) -> Result<Vec<fs::Entry>> {
    blocking(move || Ok(tags::tagged(&name)?.iter().filter_map(|p| fs::entry(p).ok()).collect())).await
}

#[tauri::command]
async fn set_tag(paths: Vec<String>, name: String, on: bool) -> Result<()> {
    blocking(move || tags::set(&self::paths(paths), &name, on)).await
}

/// Empties the Trash through Finder, which handles every volume's Trash and locked items.
#[tauri::command]
async fn empty_trash() -> Result<()> {
    blocking(|| macos::finder("empty trash", &[])).await
}

/// Opens Finder's Get Info window for each item.
#[tauri::command]
async fn get_info(paths: Vec<String>) -> Result<()> {
    blocking(move || {
        macos::finder(
            "activate\nrepeat with p in argv\nopen information window of (POSIX file p as alias)\nend repeat",
            &paths,
        )
    })
    .await
}

#[tauri::command]
async fn git_info(dir: String) -> Result<Option<git::GitInfo>> {
    blocking(move || git::info(Path::new(&dir))).await
}

#[tauri::command]
async fn git_stage(paths: Vec<String>) -> Result<()> {
    blocking(move || git::stage(&self::paths(paths))).await
}

#[tauri::command]
async fn git_unstage(paths: Vec<String>) -> Result<()> {
    blocking(move || git::unstage(&self::paths(paths))).await
}

#[tauri::command]
async fn git_discard(paths: Vec<String>) -> Result<()> {
    blocking(move || git::discard(&self::paths(paths))).await
}

#[tauri::command]
async fn git_remote_url(path: String) -> Result<Option<String>> {
    blocking(move || git::remote_url(Path::new(&path))).await
}

/// Whether Ponder has Full Disk Access. The TCC database is readable only with it, and
/// trying registers Ponder in System Settings' Full Disk Access list.
#[tauri::command]
async fn full_disk_access() -> Result<bool> {
    blocking(|| {
        let home = dirs::home_dir().ok_or_else(|| Error::Msg("no home directory".into()))?;
        Ok(std::fs::File::open(home.join("Library/Application Support/com.apple.TCC/TCC.db")).is_ok())
    })
    .await
}

/// Native alert; resolves to whether `action` was chosen.
#[tauri::command]
async fn confirm(app: AppHandle, message: String, info: String, action: String, destructive: bool) -> Result<bool> {
    // The modal can stay up indefinitely; wait for it on the blocking pool, not an async worker.
    blocking(move || on_main(&app, move |mtm| macos::confirm(mtm, &message, &info, &action, destructive))).await
}

/// Streams ranked name hits, then content hits; a newer search cancels this one.
#[tauri::command]
fn search(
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
fn cancel_search(search: State<search::Search>) {
    search.cancel();
}

#[tauri::command]
fn watch(app: AppHandle, watcher: State<watch::Watcher>, path: String) -> Result<()> {
    watcher.watch(app, Path::new(&path))
}

#[tauri::command]
fn quick_look(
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
fn share(app: AppHandle, paths: Vec<String>, anchor: macos::Anchor) -> Result<()> {
    let window = app.get_webview_window("main").ok_or_else(|| Error::Msg("no main window".into()))?;
    let ptr = window.ns_window().map_err(|e| Error::Msg(e.to_string()))? as usize;
    on_main(&app, move |_| {
        // SAFETY: the live NSWindow of the main webview, used on the main thread.
        let ns_window = unsafe { &*(ptr as *const objc2_app_kit::NSWindow) };
        macos::share(ns_window, &paths, anchor);
    })
}

#[tauri::command]
async fn open_with_apps(path: String) -> Result<Vec<macos::App>> {
    blocking(move || Ok(macos::open_with_apps(&path))).await
}

#[tauri::command]
fn pasteboard_write(paths: Vec<String>) -> bool {
    macos::write_files(&paths)
}

#[tauri::command]
fn pasteboard_read() -> Vec<String> {
    macos::read_files()
}

#[tauri::command]
fn set_glass_blur(window: tauri::WebviewWindow, radius: u32) -> Result<()> {
    let ptr = window.ns_window().map_err(|e| Error::Msg(e.to_string()))? as usize;
    on_main(window.app_handle(), move |_| {
        // SAFETY: the NSWindow outlives this call; we're on the main thread.
        let ns_window = unsafe { &*(ptr as *const objc2_app_kit::NSWindow) };
        macos::set_blur(ns_window, radius.min(120) as std::ffi::c_int);
    })
}

/// Writes the item's icon to the cache dir so the drag plugin can show it.
#[tauri::command]
async fn drag_icon(app: AppHandle, path: String) -> Result<String> {
    let dir = app.path().app_cache_dir().map_err(|e| Error::Msg(e.to_string()))?;
    blocking(move || {
        std::fs::create_dir_all(&dir)?;
        let png = macos::icon_png(&path, 64.0).ok_or_else(|| Error::Msg("no icon".into()))?;
        // One file per icon (files share one per extension), so concurrent drags never
        // overwrite each other's image; written aside and renamed in so readers never see half a PNG.
        use std::hash::{Hash, Hasher};
        let mut h = std::collections::hash_map::DefaultHasher::new();
        icon_cache_key(Path::new(&path), 64).hash(&mut h);
        let out = dir.join(format!("drag-icon-{:016x}.png", h.finish()));
        static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let tmp = out.with_extension(format!("{}.tmp", N.fetch_add(1, Ordering::Relaxed)));
        std::fs::write(&tmp, png)?;
        std::fs::rename(&tmp, &out)?;
        Ok(out.to_string_lossy().into_owned())
    })
    .await
}

/// Drag icons are one PNG per item key, so older runs' files are dead weight: drop them at startup.
fn prune_drag_icons(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !(name.starts_with("drag-icon-") && name.ends_with(".png")) {
            continue;
        }
        if let Err(err) = std::fs::remove_file(entry.path()) {
            log::warn!("couldn't remove stale drag icon {}: {err}", entry.path().display());
        }
    }
}

/// Icons for regular files depend only on their extension unless the file has a custom
/// icon; folders and bundles can always carry one, so those are cached per path.
const ICON_CACHE_MAX: usize = 2_048;

fn icon_cache_key(path: &Path, size: u32) -> String {
    match path.extension() {
        Some(ext) if !path.is_dir() && !has_custom_icon(path) => {
            format!("{size}:.{}", ext.to_string_lossy().to_lowercase())
        }
        _ => format!("{size}:{}", path.display()),
    }
}

/// Finder's kHasCustomIcon flag, in the big-endian flags word at byte 8 of `com.apple.FinderInfo`.
fn has_custom_icon(path: &Path) -> bool {
    let Ok(cpath) = std::ffi::CString::new(path.as_os_str().as_encoded_bytes()) else { return false };
    let mut info = [0u8; 32];
    // SAFETY: valid C strings and a buffer of the stated length.
    let len = unsafe {
        libc::getxattr(cpath.as_ptr(), c"com.apple.FinderInfo".as_ptr(), info.as_mut_ptr().cast(), info.len(), 0, 0)
    };
    len >= 10 && u16::from_be_bytes([info[8], info[9]]) & 0x0400 != 0
}

const THUMB_CACHE_MAX: usize = 512;

/// Rendered PNGs, least recently used dropped first.
type PngCache = lru::LruCache<String, Arc<Vec<u8>>>;

fn png_cache(cap: usize) -> Arc<Mutex<PngCache>> {
    Arc::new(Mutex::new(PngCache::new(cap.try_into().expect("nonzero cache size"))))
}

/// Finder icons (`icon://`) or Quick Look thumbnails (`thumb://`) for `/<path>?s=<px>[&m=<mtime>]`.
fn image_response(req: &tauri::http::Request<Vec<u8>>, cache: &Mutex<PngCache>, thumb: bool) -> Response<Vec<u8>> {
    let uri = req.uri();
    // convertFileSrc encodes the whole path, so it arrives as `/%2FUsers%2F…`.
    let decoded = percent_encoding::percent_decode_str(uri.path()).decode_utf8_lossy();
    let path = format!("/{}", decoded.trim_start_matches('/'));
    let param =
        |name: &str| uri.query()?.split('&').find_map(|kv| kv.strip_prefix(name)?.strip_prefix('=')).map(str::to_owned);
    let size = param("s").and_then(|s| s.parse::<u32>().ok()).unwrap_or(32).clamp(16, 512);
    // Thumbnails show content, so they're keyed by modification time as well as path.
    let key = if thumb {
        format!("{size}:{}:{path}", param("m").unwrap_or_default())
    } else {
        icon_cache_key(Path::new(&path), size)
    };
    let lock = || cache.lock().unwrap_or_else(PoisonError::into_inner);
    let cached = lock().get(&key).cloned();
    let png = cached.or_else(|| {
        let png = Arc::new(if thumb {
            macos::thumbnail_png(&path, size as f64)?
        } else {
            macos::icon_png(&path, size as f64)?
        });
        lock().put(key, png.clone());
        Some(png)
    });
    match png {
        // The Open With menu fetch()es icons cross-origin from the app page, so CORS must allow it.
        Some(png) => Response::builder()
            .header("Content-Type", "image/png")
            .header("Access-Control-Allow-Origin", "*")
            .header("Cache-Control", "max-age=3600")
            .body(png.to_vec()),
        None => Response::builder().status(StatusCode::NOT_FOUND).body(vec![]),
    }
    .expect("static response parts are valid")
}

/// Panics also go to the log file, with a backtrace, before the default hook prints them.
fn log_panics() {
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        log::error!("panic: {info}\n{}", std::backtrace::Backtrace::force_capture());
        default(info);
    }));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        // One log for both sides: Rust `log` macros and the webview's `log.ts`.
        // Stdout in dev; `~/Library/Logs/com.nandanvarma.ponder/Ponder.log` always.
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(if cfg!(debug_assertions) { log::LevelFilter::Debug } else { log::LevelFilter::Info })
                .max_file_size(2_000_000)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepOne)
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_pty::init())
        .plugin(tauri_plugin_drag::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // Size, position and full screen survive relaunches. Not decorations or
        // visibility: the overlay title bar and glass are set up in code.
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::SIZE
                        | tauri_plugin_window_state::StateFlags::POSITION
                        | tauri_plugin_window_state::StateFlags::MAXIMIZED
                        | tauri_plugin_window_state::StateFlags::FULLSCREEN,
                )
                .build(),
        )
        .manage(watch::Watcher::default())
        .manage(search::Search::default());

    let builder = {
        let (icons, thumbs) = (png_cache(ICON_CACHE_MAX), png_cache(THUMB_CACHE_MAX));
        builder
            .register_asynchronous_uri_scheme_protocol("icon", move |_ctx, req, responder| {
                let cache = icons.clone();
                // The blocking pool reuses threads; a folder of icons would otherwise spawn one each.
                tauri::async_runtime::spawn_blocking(move || responder.respond(image_response(&req, &cache, false)));
            })
            .register_asynchronous_uri_scheme_protocol("thumb", move |_ctx, req, responder| {
                let cache = thumbs.clone();
                tauri::async_runtime::spawn_blocking(move || responder.respond(image_response(&req, &cache, true)));
            })
    };

    builder
        .manage(Transfers::default())
        .setup(|app| {
            log_panics();
            log::info!("Ponder {} starting", app.package_info().version);
            if let Ok(dir) = app.path().app_cache_dir() {
                prune_drag_icons(&dir);
            }
            macos::init(app.handle());
            if let Some(window) = app.get_webview_window("main")
                && let Ok(ptr) = window.ns_window()
            {
                // SAFETY: Tauri hands back the live NSWindow for this webview; setup runs on main.
                let ns_window = unsafe { &*ptr.cast::<objc2_app_kit::NSWindow>() };
                macos::enable_glass(ns_window);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            places,
            eject,
            list_dir,
            stat,
            create_dir,
            create_file,
            rename,
            trash,
            relocate,
            conflicts,
            transfer,
            cancel_transfer,
            read_text,
            read_bytes,
            list_archive,
            compress,
            extract,
            git_info,
            tag_labels,
            tagged_files,
            set_tag,
            empty_trash,
            get_info,
            git_stage,
            git_unstage,
            git_discard,
            git_remote_url,
            search,
            cancel_search,
            watch,
            quick_look,
            share,
            open_with_apps,
            pasteboard_write,
            pasteboard_read,
            drag_icon,
            set_glass_blur,
            confirm,
            full_disk_access,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn custom_file_icons_are_cached_per_path() {
        let d = tempfile::tempdir().unwrap();
        let (plain, custom) = (d.path().join("a.txt"), d.path().join("b.txt"));
        std::fs::write(&plain, "").unwrap();
        std::fs::write(&custom, "").unwrap();
        let mut info = [0u8; 32];
        info[8] = 0x04;
        let c = std::ffi::CString::new(custom.as_os_str().as_encoded_bytes()).unwrap();
        // SAFETY: valid C strings and a buffer of the stated length.
        let set = unsafe {
            libc::setxattr(c.as_ptr(), c"com.apple.FinderInfo".as_ptr(), info.as_ptr().cast(), info.len(), 0, 0)
        };
        assert_eq!(set, 0);
        assert_eq!(icon_cache_key(&plain, 32), "32:.txt");
        assert_eq!(icon_cache_key(&custom, 32), format!("32:{}", custom.display()));
    }
}
