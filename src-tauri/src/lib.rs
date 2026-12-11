//! The app: one short function that builds Tauri — plugins, window state, the icon and
//! thumbnail protocols, startup work and the command list. The IPC surface lives in
//! `commands`, the image caches behind `icon://` and `thumb://` in `protocols`, and every
//! `startup:` log line is measured from one process-start `Instant` kept here.

mod archive;
mod commands;
mod error;
mod fs;
mod git;
mod macos;
mod preview;
mod protocols;
mod rank;
mod search;
mod tags;
mod watch;

use std::sync::OnceLock;
use std::time::{Duration, Instant};

use tauri::Manager;

/// When the process started; every `startup:` line is measured from here.
static START: OnceLock<Instant> = OnceLock::new();

/// Milliseconds since [`START`], for the `startup: <phase> +Nms` log lines.
pub(crate) fn since_start() -> u128 {
    START.get().map_or(0, |t| t.elapsed().as_millis())
}

/// Panics also go to the log file, with a backtrace, before the default hook prints them.
fn log_panics() {
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        log::error!("panic: {info}\n{}", std::backtrace::Backtrace::force_capture());
        default(info);
    }));
}

/// The window starts hidden so the first frame is fully painted; the frontend shows it
/// once its chrome has rendered. If that never happens (a script error before paint, a
/// blocked dev server), show it anyway rather than leave a running app with no window.
fn show_if_still_hidden(window: &tauri::WebviewWindow) {
    const FALLBACK: Duration = Duration::from_millis(1_500);
    let window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(FALLBACK);
        match window.is_visible() {
            Ok(true) => {}
            Ok(false) => {
                log::warn!("startup: window still hidden after {}ms; showing it", FALLBACK.as_millis());
                if let Err(err) = window.show() {
                    log::warn!("startup: couldn't show the window: {err}");
                }
            }
            Err(err) => log::warn!("startup: couldn't read window visibility: {err}"),
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    START.get_or_init(Instant::now);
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
        let (icons, thumbs) =
            (protocols::png_cache(protocols::ICON_CACHE_MAX), protocols::png_cache(protocols::THUMB_CACHE_MAX));
        builder
            .register_asynchronous_uri_scheme_protocol("icon", move |_ctx, req, responder| {
                let cache = icons.clone();
                // The blocking pool reuses threads; a folder of icons would otherwise spawn one each.
                tauri::async_runtime::spawn_blocking(move || {
                    responder.respond(protocols::image_response(&req, &cache, false));
                });
            })
            .register_asynchronous_uri_scheme_protocol("thumb", move |_ctx, req, responder| {
                let cache = thumbs.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    responder.respond(protocols::image_response(&req, &cache, true));
                });
            })
    };

    builder
        .manage(commands::Transfers::default())
        .on_page_load(|_webview, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Finished {
                log::info!("startup: page loaded +{}ms", since_start());
            }
        })
        .setup(|app| {
            log_panics();
            log::info!("Ponder {} starting", app.package_info().version);
            log::info!("startup: setup +{}ms", since_start());
            if let Ok(dir) = app.path().app_cache_dir() {
                protocols::prune_drag_icons(&dir);
            }
            macos::init(app.handle());
            if let Some(window) = app.get_webview_window("main") {
                if let Ok(ptr) = window.ns_window() {
                    // SAFETY: Tauri hands back the live NSWindow for this webview; setup runs on main.
                    let ns_window = unsafe { &*ptr.cast::<objc2_app_kit::NSWindow>() };
                    macos::enable_glass(ns_window);
                }
                show_if_still_hidden(&window);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::places,
            commands::eject,
            commands::list_dir,
            commands::stat,
            commands::create_dir,
            commands::create_file,
            commands::rename,
            commands::trash,
            commands::relocate,
            commands::conflicts,
            commands::cross_volume,
            commands::transfer,
            commands::cancel_transfer,
            commands::read_text,
            commands::read_bytes,
            commands::list_archive,
            commands::compress,
            commands::extract,
            commands::git_info,
            commands::tag_labels,
            commands::tagged_files,
            commands::set_tag,
            commands::empty_trash,
            commands::get_info,
            commands::git_stage,
            commands::git_unstage,
            commands::git_discard,
            commands::git_remote_url,
            commands::search,
            commands::cancel_search,
            commands::watch,
            commands::quick_look,
            commands::share,
            commands::open_with_apps,
            commands::pasteboard_write,
            commands::pasteboard_read,
            commands::drag_icon,
            commands::set_glass_blur,
            commands::confirm,
            commands::full_disk_access,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
