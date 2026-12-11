//! The `icon://` and `thumb://` custom protocols: Finder icons and Quick Look thumbnails
//! rendered off the main thread and served from bounded LRU caches, so scrolling a folder
//! of images doesn't re-render them. Owns the cache-key rule (a plain file shares its
//! extension's icon; folders, bundles and custom icons are per path) and the drag-out PNGs
//! written into the cache directory.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex, PoisonError};

use lru::LruCache;
use tauri::http::{Response, StatusCode};

use crate::error::{Error, Result};

pub(crate) const ICON_CACHE_MAX: usize = 2_048;
pub(crate) const THUMB_CACHE_MAX: usize = 512;

/// Rendered PNGs, least recently used dropped first.
type PngCache = LruCache<String, Arc<Vec<u8>>>;

pub(crate) fn png_cache(cap: usize) -> Arc<Mutex<PngCache>> {
    Arc::new(Mutex::new(PngCache::new(cap.try_into().expect("nonzero cache size"))))
}

/// Finder icons (`icon://`) or Quick Look thumbnails (`thumb://`) for `/<path>?s=<px>[&m=<mtime>]`.
pub(crate) fn image_response(
    req: &tauri::http::Request<Vec<u8>>,
    cache: &Mutex<PngCache>,
    thumb: bool,
) -> Response<Vec<u8>> {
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
            crate::macos::thumbnail_png(&path, size as f64)?
        } else {
            crate::macos::icon_png(&path, size as f64)?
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

/// Which items share one Finder icon. A regular file without a custom icon shares its
/// extension's icon; folders, bundles and custom icons are drawn per path.
#[derive(Clone)]
enum IconGroup {
    Extension(String),
    Path,
}

/// Recently classified paths. Classifying costs a stat and a `getxattr` per icon request;
/// a file's custom icon almost never changes while the window is open (and the webview
/// caches the PNG itself for an hour anyway), so remembering the answer is safe here.
static ICON_GROUPS: LazyLock<Mutex<LruCache<PathBuf, IconGroup>>> =
    LazyLock::new(|| Mutex::new(LruCache::new(4_096.try_into().expect("nonzero icon group cache size"))));

fn classify(path: &Path) -> IconGroup {
    match path.extension() {
        Some(ext) if !path.is_dir() && !has_custom_icon(path) => {
            IconGroup::Extension(ext.to_string_lossy().to_lowercase())
        }
        _ => IconGroup::Path,
    }
}

pub(crate) fn icon_cache_key(path: &Path, size: u32) -> String {
    let mut cache = ICON_GROUPS.lock().unwrap_or_else(PoisonError::into_inner);
    let group = match cache.get(path) {
        Some(group) => group.clone(),
        None => {
            let group = classify(path);
            cache.put(path.to_path_buf(), group.clone());
            group
        }
    };
    match group {
        IconGroup::Extension(ext) => format!("{size}:.{ext}"),
        IconGroup::Path => format!("{size}:{}", path.display()),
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

/// Writes the item's icon to `dir` so the drag plugin can show it, one PNG per icon key.
/// An earlier drag's PNG is reused as is: the key covers everything the icon depends on
/// for this run, and startup drops last run's files.
pub(crate) fn drag_icon(dir: &Path, item: &str) -> Result<String> {
    std::fs::create_dir_all(dir)?;
    let mut h = DefaultHasher::new();
    icon_cache_key(Path::new(item), 64).hash(&mut h);
    let out = dir.join(format!("drag-icon-{:016x}.png", h.finish()));
    if out.is_file() {
        return Ok(out.to_string_lossy().into_owned());
    }
    let png = crate::macos::icon_png(item, 64.0).ok_or_else(|| Error::Msg("no icon".into()))?;
    // Files share one PNG per icon, so concurrent drags never overwrite each other's image;
    // written aside and renamed in so readers never see half a PNG.
    static N: AtomicU64 = AtomicU64::new(0);
    let tmp = out.with_extension(format!("{}.tmp", N.fetch_add(1, Ordering::Relaxed)));
    std::fs::write(&tmp, png)?;
    std::fs::rename(&tmp, &out)?;
    Ok(out.to_string_lossy().into_owned())
}

/// Drag icons are one PNG per item key, so older runs' files are dead weight: drop them at startup.
pub(crate) fn prune_drag_icons(dir: &Path) {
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
