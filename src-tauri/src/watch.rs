use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

use notify_debouncer_full::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_full::{DebounceEventResult, Debouncer, RecommendedCache, new_debouncer};
use tauri::{AppHandle, Emitter};

use crate::error::Result;

/// A non-recursive watcher on the listed folder; watching another replaces it.
#[derive(Default)]
pub struct Watcher(Mutex<Option<Debouncer<RecommendedWatcher, RecommendedCache>>>);

impl Watcher {
    pub fn watch(&self, app: AppHandle, path: &Path) -> Result<()> {
        let mut debouncer =
            new_debouncer(Duration::from_millis(150), None, move |res: DebounceEventResult| match res {
                Ok(events) if !events.is_empty() => {
                    let _ = app.emit("fs-change", ());
                }
                Ok(_) => {}
                Err(errors) => errors.iter().for_each(|e| log::warn!("watch: {e}")),
            })?;
        debouncer.watch(path, RecursiveMode::NonRecursive)?;
        // Replacing drops (and stops) the previous watcher.
        *self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = Some(debouncer);
        Ok(())
    }
}
