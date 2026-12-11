use std::path::Path;
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use notify_debouncer_full::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_full::{DebounceEventResult, Debouncer, RecommendedCache, new_debouncer};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::error::Result;

/// The `fs-change` payload: which folder changed, so a listener still attached from a
/// folder it just left can ignore the event.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
pub struct FsChange {
    pub path: String,
}

/// A non-recursive watcher on the listed folder; watching another replaces it.
#[derive(Default)]
pub struct Watcher(Mutex<Option<Debouncer<RecommendedWatcher, RecommendedCache>>>);

impl Watcher {
    pub fn watch(&self, app: &AppHandle, path: &Path) -> Result<()> {
        // Drop the previous watcher before anything can fail: the folder the user left must
        // never keep streaming `fs-change` while the new one is being set up.
        drop(self.0.lock().unwrap_or_else(PoisonError::into_inner).take());
        // The debouncer's handler owns its own handle: it outlives this call.
        let app = app.clone();
        let watched = path.to_path_buf();
        let mut debouncer =
            new_debouncer(Duration::from_millis(150), None, move |res: DebounceEventResult| match res {
                Ok(events) if !events.is_empty() => {
                    let _ = app.emit("fs-change", FsChange { path: watched.to_string_lossy().into_owned() });
                }
                Ok(_) => {}
                Err(errors) => errors.iter().for_each(|e| log::warn!("watch: {e}")),
            })?;
        debouncer.watch(path, RecursiveMode::NonRecursive)?;
        // Replacing drops (and stops) the previous watcher.
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = Some(debouncer);
        Ok(())
    }
}
