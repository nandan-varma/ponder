use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

use notify_debouncer_full::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_full::{DebounceEventResult, Debouncer, RecommendedCache, new_debouncer};
use tauri::{AppHandle, Emitter};

use crate::error::Result;

/// One non-recursive watcher per pane, keyed by the pane id the UI chooses.
#[derive(Default)]
pub struct Watchers(Mutex<HashMap<String, Debouncer<RecommendedWatcher, RecommendedCache>>>);

impl Watchers {
    pub fn watch(&self, app: AppHandle, id: String, path: &Path) -> Result<()> {
        let event_id = id.clone();
        let mut debouncer = new_debouncer(Duration::from_millis(150), None, move |res: DebounceEventResult| {
            if res.is_ok_and(|events| !events.is_empty()) {
                let _ = app.emit("fs-change", &event_id);
            }
        })?;
        debouncer.watch(path, RecursiveMode::NonRecursive)?;
        // Replacing drops (and stops) the previous watcher for this pane.
        self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner).insert(id, debouncer);
        Ok(())
    }

    pub fn unwatch(&self, id: &str) {
        self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner).remove(id);
    }
}
