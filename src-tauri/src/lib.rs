mod archive;
mod error;
mod fs;
mod git;
#[cfg(target_os = "macos")]
mod macos;
mod preview;
mod rank;
mod search;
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
#[cfg(target_os = "macos")]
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

/// Opens the macOS Full Disk Access pane. TCC grants access only through System Settings.
#[cfg(target_os = "macos")]
#[tauri::command]
async fn open_privacy_settings() -> Result<()> {
    blocking(|| {
        let status = std::process::Command::new("/usr/bin/open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles")
            .status()?;
        if status.success() { Ok(()) } else { Err(Error::Msg("Could not open System Settings".into())) }
    })
    .await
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
async fn trash(paths: Vec<String>) -> Result<Vec<String>> {
    blocking(move || fs::trash_items(&self::paths(paths)).map(strings)).await
}

#[tauri::command]
async fn relocate(pairs: Vec<(String, String)>) -> Result<()> {
    blocking(move || fs::relocate(&pairs.into_iter().map(|(a, b)| (a.into(), b.into())).collect::<Vec<_>>())).await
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
            !mv,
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

/// Native warning alert; resolves to whether `action` was chosen.
#[cfg(target_os = "macos")]
#[tauri::command]
async fn confirm(app: AppHandle, message: String, info: String, action: String) -> Result<bool> {
    // The modal can stay up indefinitely; wait for it on the blocking pool, not an async worker.
    blocking(move || on_main(&app, move |mtm| macos::confirm(mtm, &message, &info, &action))).await
}

/// Streams ranked name hits, then content hits; a newer search cancels this one.
#[tauri::command]
async fn search(
    app: AppHandle,
    root: String,
    query: String,
    filters: search::Filters,
    limit: usize,
    on_event: Channel<search::Event>,
) -> Result<()> {
    let g = app.state::<search::Search>().next();
    blocking(move || {
        search::run(Path::new(&root), &query, &filters, limit, &app.state::<search::Search>(), g, |e| {
            on_event.send(e).is_ok()
        });
        Ok(())
    })
    .await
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

#[cfg(target_os = "macos")]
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

#[cfg(target_os = "macos")]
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

#[cfg(target_os = "macos")]
#[tauri::command]
async fn open_with_apps(path: String) -> Result<Vec<macos::App>> {
    blocking(move || Ok(macos::open_with_apps(&path))).await
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn pasteboard_write(paths: Vec<String>) -> bool {
    macos::write_files(&paths)
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn pasteboard_read() -> Vec<String> {
    macos::read_files()
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn set_glass_blur(window: tauri::WebviewWindow, radius: u32) -> Result<()> {
    let ptr = window.ns_window().map_err(|e| Error::Msg(e.to_string()))? as usize;
    on_main(window.app_handle(), move |_| {
        // SAFETY: the NSWindow outlives this call; we're on the main thread.
        let ns_window = unsafe { &*(ptr as *const objc2_app_kit::NSWindow) };
        macos::set_blur(ns_window, radius.min(100) as std::ffi::c_int);
    })
}

/// Writes the item's icon to the cache dir so the drag plugin can show it.
#[cfg(target_os = "macos")]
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

/// Icons for regular files depend only on their extension; folders and bundles
/// can carry custom icons, so those are cached per path.
#[cfg(target_os = "macos")]
const ICON_CACHE_MAX: usize = 2_048;

#[cfg(target_os = "macos")]
fn icon_cache_key(path: &Path, size: u32) -> String {
    match path.extension() {
        Some(ext) if !path.is_dir() => format!("{size}:.{}", ext.to_string_lossy().to_lowercase()),
        _ => format!("{size}:{}", path.display()),
    }
}

#[cfg(target_os = "macos")]
const THUMB_CACHE_MAX: usize = 512;

/// Rendered PNGs; past the cap the oldest go first, so scrolling a big folder keeps recent ones.
#[cfg(target_os = "macos")]
#[derive(Default)]
struct PngCache {
    map: HashMap<String, Arc<Vec<u8>>>,
    order: std::collections::VecDeque<String>,
}

#[cfg(target_os = "macos")]
impl PngCache {
    fn insert(&mut self, key: String, png: Arc<Vec<u8>>, max: usize) {
        if self.map.insert(key.clone(), png).is_none() {
            self.order.push_back(key);
        }
        while self.order.len() > max {
            if let Some(old) = self.order.pop_front() {
                self.map.remove(&old);
            }
        }
    }
}

/// Finder icons (`icon://`) or Quick Look thumbnails (`thumb://`) for `/<path>?s=<px>[&m=<mtime>]`.
#[cfg(target_os = "macos")]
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
    let cached = lock().map.get(&key).cloned();
    let png = cached.or_else(|| {
        let png = Arc::new(if thumb {
            macos::thumbnail_png(&path, size as f64)?
        } else {
            macos::icon_png(&path, size as f64)?
        });
        lock().insert(key, png.clone(), if thumb { THUMB_CACHE_MAX } else { ICON_CACHE_MAX });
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_pty::init())
        .plugin(tauri_plugin_drag::init())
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

    #[cfg(target_os = "macos")]
    let builder = {
        let icons: Arc<Mutex<PngCache>> = Arc::default();
        let thumbs: Arc<Mutex<PngCache>> = Arc::default();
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
            #[cfg(target_os = "macos")]
            macos::init(app.handle());
            #[cfg(target_os = "macos")]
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
            #[cfg(target_os = "macos")]
            open_privacy_settings,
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
            git_stage,
            git_unstage,
            git_discard,
            git_remote_url,
            search,
            cancel_search,
            watch,
            #[cfg(target_os = "macos")]
            quick_look,
            #[cfg(target_os = "macos")]
            share,
            #[cfg(target_os = "macos")]
            open_with_apps,
            #[cfg(target_os = "macos")]
            pasteboard_write,
            #[cfg(target_os = "macos")]
            pasteboard_read,
            #[cfg(target_os = "macos")]
            drag_icon,
            #[cfg(target_os = "macos")]
            set_glass_blur,
            #[cfg(target_os = "macos")]
            confirm,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn png_cache_evicts_oldest_first() {
        let mut c = PngCache::default();
        for k in ["a", "b", "c"] {
            c.insert(k.into(), Arc::default(), 2);
        }
        c.insert("b".into(), Arc::default(), 2);
        assert!(!c.map.contains_key("a"));
        assert!(c.map.contains_key("b") && c.map.contains_key("c"));
    }
}
