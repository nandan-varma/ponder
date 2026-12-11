use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, PoisonError, mpsc};
use std::time::{Duration, Instant, SystemTime};

use grep_regex::RegexMatcherBuilder;
use grep_searcher::{BinaryDetection, SearcherBuilder, sinks::UTF8};
use ignore::{WalkBuilder, WalkParallel, WalkState};
use nucleo_matcher::pattern::{CaseMatching, Normalization, Pattern};
use nucleo_matcher::{Config, Matcher, Utf32Str};
use serde::{Deserialize, Serialize};

use crate::rank;

/// Upper bound on walked entries so a search from `/` stays responsive.
const MAX_WALK: usize = 300_000;
/// Partial name results are streamed every this many walked entries on a cold index.
const CHUNK: usize = 20_000;
/// Keystrokes within this window reuse the walked index instead of re-walking.
const INDEX_TTL: Duration = Duration::from_secs(30);
/// Directories skipped even when hidden entries are walked; VCS internals are never useful hits.
const SKIP_DIRS: &[&str] =
    &[".git", ".jj", ".hg", ".svn", "node_modules", "target", "__pycache__", "DerivedData", "Pods"];
const CONTENT_MIN_CHARS: usize = 3;
const CONTENT_MAX_FILES: usize = 20_000;
const CONTENT_MAX_SIZE: u64 = 2 * 1024 * 1024;
/// Total bytes a content search may read, so rare queries over big trees stay bounded.
const CONTENT_MAX_BYTES: u64 = 512 * 1024 * 1024;
const CONTENT_MAX_HITS: usize = 200;
const HITS_PER_FILE: usize = 3;
/// Content hits are batched over this interval to keep Channel messages few.
const FLUSH_EVERY: Duration = Duration::from_millis(60);

#[derive(Debug, Serialize, Clone)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub path: String,
    /// Path relative to the search root; `indices` point into its chars.
    pub rel: String,
    pub is_dir: bool,
    pub score: i32,
    pub indices: Vec<u32>,
}

#[derive(Debug, Serialize, Clone)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
#[serde(rename_all = "camelCase")]
pub struct LineHit {
    pub path: String,
    pub rel: String,
    pub line: u64,
    pub text: String,
}

/// Streamed to the UI: names first (each batch replaces the previous), then content hits (appended).
#[derive(Debug, Serialize, Clone)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Event {
    Names { hits: Vec<Hit>, done: bool },
    Content { hits: Vec<LineHit> },
    Done,
}

struct Item {
    rel: String,
    is_dir: bool,
    prior: i32,
    size: u64,
    /// Seconds since modification at walk time.
    age: u64,
}

/// Structured filters parsed by the UI (`ext:ts size:>1mb modified:<7d kind:folder`).
#[derive(Debug, Default, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Filters {
    #[cfg_attr(test, ts(optional))]
    pub exts: Option<Vec<String>>,
    /// Folders only (true) or files only (false).
    #[cfg_attr(test, ts(optional))]
    pub dir: Option<bool>,
    #[cfg_attr(test, ts(optional))]
    pub min_size: Option<u64>,
    #[cfg_attr(test, ts(optional))]
    pub max_size: Option<u64>,
    #[cfg_attr(test, ts(optional))]
    pub min_age: Option<u64>,
    #[cfg_attr(test, ts(optional))]
    pub max_age: Option<u64>,
    /// Walk dotfiles too, matching the folder listing's "show hidden".
    #[serde(default)]
    pub hidden: bool,
    /// Grep file contents after names; off when the user disables content search.
    #[cfg_attr(test, ts(optional))]
    pub contents: Option<bool>,
    /// Finder tag name or color name, case-insensitive.
    #[cfg_attr(test, ts(optional))]
    pub tag: Option<String>,
}

impl Filters {
    /// `has_tag` answers the tag filter, the only check that needs a syscall.
    fn accepts(&self, item: &Item, has_tag: impl FnOnce(&str) -> bool) -> bool {
        let ext = || {
            let name = item.rel.rsplit('/').next().unwrap_or(&item.rel);
            name.rsplit_once('.').filter(|(stem, _)| !stem.is_empty()).map(|(_, e)| e.to_ascii_lowercase())
        };
        self.dir.is_none_or(|d| d == item.is_dir)
            && self.exts.as_ref().is_none_or(|exts| !item.is_dir && ext().is_some_and(|e| exts.contains(&e)))
            && self.min_size.is_none_or(|n| !item.is_dir && item.size >= n)
            && self.max_size.is_none_or(|n| !item.is_dir && item.size <= n)
            && self.min_age.is_none_or(|n| item.age >= n)
            && self.max_age.is_none_or(|n| item.age <= n)
            // Last: the other checks are free.
            && self.tag.as_ref().is_none_or(|t| has_tag(t))
    }
}

fn tagged(path: &Path, tag: &str) -> bool {
    crate::tags::read(path).iter().any(|x| x.name.eq_ignore_ascii_case(tag))
}

/// One walk of a root, shared by every search of it: keystrokes during a cold walk
/// join it instead of restarting it, and once finished it serves as the index.
struct Walk {
    root: PathBuf,
    hidden: bool,
    progress: Mutex<Progress>,
    grew: Condvar,
    quit: AtomicBool,
    /// Paths (relative) carrying the last filtered-for tag, lowercased, once the walk is done.
    tagged: Mutex<Option<(String, Arc<HashSet<String>>)>>,
}

#[derive(Default)]
struct Progress {
    /// Entries so far; moved into `done` when the walk ends.
    items: Vec<Item>,
    /// When the walk ended, and all its entries.
    done: Option<(Instant, Arc<Vec<Item>>)>,
}

impl Walk {
    fn progress(&self) -> std::sync::MutexGuard<'_, Progress> {
        self.progress.lock().unwrap_or_else(PoisonError::into_inner)
    }
    /// Still walking, or finished within the TTL.
    fn fresh(&self) -> bool {
        self.progress().done.as_ref().is_none_or(|(at, _)| at.elapsed() < INDEX_TTL)
    }
    /// Entries of the finished walk tagged `tag`. Reading tags is a syscall per entry (~20µs),
    /// so it's done once per tag and index, on every core, not on each keystroke.
    fn tagged(&self, tag: &str, items: &[Item]) -> Arc<HashSet<String>> {
        let tag = tag.to_lowercase();
        let mut cache = self.tagged.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some((t, set)) = cache.as_ref()
            && *t == tag
        {
            return set.clone();
        }
        let threads = std::thread::available_parallelism().map_or(1, |n| n.get());
        let set: HashSet<String> = std::thread::scope(|s| {
            let handles: Vec<_> = items
                .chunks(items.len().div_ceil(threads).max(1))
                .map(|chunk| {
                    let tag = &tag;
                    s.spawn(move || {
                        chunk
                            .iter()
                            .filter(|i| tagged(&self.root.join(&i.rel), tag))
                            .map(|i| i.rel.clone())
                            .collect::<Vec<_>>()
                    })
                })
                .collect();
            handles.into_iter().flat_map(|h| h.join().expect("tag scanning thread panicked")).collect()
        });
        let set = Arc::new(set);
        *cache = Some((tag, set.clone()));
        set
    }
}

/// Search state: a generation counter so stale searches abort, and the current walk.
#[derive(Default)]
pub struct Search {
    generation: AtomicU64,
    /// The walk every current search shares, with the generation that started it.
    index: Mutex<Option<(u64, Arc<Walk>)>>,
}

impl Search {
    pub fn next(&self) -> u64 {
        self.generation.fetch_add(1, Ordering::SeqCst) + 1
    }
    fn is_current(&self, g: u64) -> bool {
        self.generation.load(Ordering::SeqCst) == g
    }
    /// Stops running searches, and an unfinished walk nobody is waiting for any more.
    pub fn cancel(&self) {
        self.next();
        let mut guard = self.index.lock().unwrap_or_else(PoisonError::into_inner);
        if guard.as_ref().is_some_and(|(_, w)| w.progress().done.is_none())
            && let Some((_, w)) = guard.take()
        {
            w.quit.store(true, Ordering::Relaxed);
        }
    }
    /// The walk of `root` in progress or cached, else a new one replacing (and stopping) the last.
    /// The generation is stored with the walk: one older than the stored walk gets that walk and
    /// never evicts it, so a superseded search can't pull the index out from under a newer one.
    fn walk(&self, root: &Path, hidden: bool, g: u64) -> Arc<Walk> {
        let mut guard = self.index.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some((_, w)) = guard.as_ref()
            && w.root == root
            && w.hidden == hidden
            && w.fresh()
        {
            return w.clone();
        }
        if let Some((started, w)) = guard.as_ref()
            && *started > g
        {
            return w.clone();
        }
        if let Some((_, old)) = guard.take() {
            old.quit.store(true, Ordering::Relaxed);
        }
        let w = Arc::new(Walk {
            root: root.to_path_buf(),
            hidden,
            progress: Mutex::default(),
            grew: Condvar::new(),
            quit: AtomicBool::new(false),
            tagged: Mutex::default(),
        });
        let walk = w.clone();
        std::thread::spawn(move || collect(&walk));
        *guard = Some((g, w.clone()));
        w
    }
}

struct Scorer<'a> {
    root: &'a Path,
    filters: &'a Filters,
    pattern: Pattern,
    matcher: Matcher,
    buf: Vec<char>,
    /// The tag filter's answers, once the walk is done; read per entry before that.
    tagged: Option<Arc<HashSet<String>>>,
}

impl<'a> Scorer<'a> {
    fn new(root: &'a Path, query: &str, filters: &'a Filters) -> Self {
        let pattern = Pattern::parse(query, CaseMatching::Smart, Normalization::Smart);
        Self {
            root,
            filters,
            pattern,
            matcher: Matcher::new(Config::DEFAULT.match_paths()),
            buf: Vec::new(),
            tagged: None,
        }
    }
    /// `None` when filtered out or not a fuzzy match; an empty query matches everything with its prior.
    fn score(&mut self, item: &Item) -> Option<i32> {
        if !self.accepts(item) {
            return None;
        }
        let s = self.pattern.score(Utf32Str::new(&item.rel, &mut self.buf), &mut self.matcher)?;
        Some(s as i32 + item.prior)
    }
    fn accepts(&self, item: &Item) -> bool {
        self.filters.accepts(item, |tag| match &self.tagged {
            Some(set) => set.contains(&item.rel),
            None => tagged(&self.root.join(&item.rel), tag),
        })
    }
    /// Best `limit` matches, with highlight indices computed only for those.
    fn top(&mut self, root: &Path, items: &[Item], scored: &mut [(i32, usize)], limit: usize) -> Vec<Hit> {
        // Shorter paths win ties: `src/app.ts` beats `src/deep/nested/app.ts`. The walk is
        // parallel, so the final key makes the order independent of arrival order.
        let order = |a: &(i32, usize), b: &(i32, usize)| {
            let (x, y) = (&items[a.1].rel, &items[b.1].rel);
            b.0.cmp(&a.0).then(x.len().cmp(&y.len())).then_with(|| x.cmp(y))
        };
        // Called every CHUNK walked entries: select the best `limit` in linear time, sort only those.
        let top = if limit < scored.len() { scored.select_nth_unstable_by(limit, order).0 } else { &mut scored[..] };
        top.sort_unstable_by(order);
        top.iter()
            .map(|&(score, i)| {
                let item = &items[i];
                let mut indices = Vec::new();
                self.pattern.indices(Utf32Str::new(&item.rel, &mut self.buf), &mut self.matcher, &mut indices);
                indices.sort_unstable();
                indices.dedup();
                Hit {
                    path: root.join(&item.rel).to_string_lossy().into_owned(),
                    rel: item.rel.clone(),
                    is_dir: item.is_dir,
                    score,
                    indices,
                }
            })
            .collect()
    }
}

/// Runs a search, streaming events through `emit` (which returns false once the receiver is gone).
/// Returns early, without `Done`, when superseded by a newer generation.
pub fn run(
    root: &Path,
    query: &str,
    filters: &Filters,
    limit: usize,
    search: &Search,
    g: u64,
    mut emit: impl FnMut(Event) -> bool,
) {
    // A newer search owns the walk; a superseded run must not join or replace it.
    if !search.is_current(g) {
        return;
    }
    let mut scorer = Scorer::new(root, query, filters);
    let mut scored = Vec::new();
    let walk = search.walk(root, filters.hidden, g);
    // Score entries as the shared walk adds them; partial results every CHUNK on a cold walk.
    let (mut seen, mut next_emit) = (0, CHUNK);
    let items = loop {
        let guard = walk.progress();
        let (p, _) = walk
            .grew
            .wait_timeout_while(guard, Duration::from_millis(100), |p| p.done.is_none() && p.items.len() == seen)
            .unwrap_or_else(PoisonError::into_inner);
        if !search.is_current(g) {
            return;
        }
        // Finished: score the rest below, outside the lock.
        if let Some((_, all)) = &p.done {
            break all.clone();
        }
        let items = &p.items;
        scored.extend(items[seen..].iter().enumerate().filter_map(|(i, it)| Some((scorer.score(it)?, seen + i))));
        seen = items.len();
        // Build the batch under the progress lock, then release it: emitting must not stall the walk.
        let batch = if seen >= next_emit {
            if !search.is_current(g) {
                return;
            }
            next_emit = seen + CHUNK;
            Some(scorer.top(root, items, &mut scored, limit))
        } else {
            None
        };
        drop(p);
        if let Some(hits) = batch
            && !emit(Event::Names { hits, done: false })
        {
            return;
        }
    };
    if let Some(tag) = &filters.tag {
        scorer.tagged = Some(walk.tagged(tag, &items));
    }
    scored.extend(items[seen..].iter().enumerate().filter_map(|(i, it)| Some((scorer.score(it)?, seen + i))));
    if !search.is_current(g) || !emit(Event::Names { hits: scorer.top(root, &items, &mut scored, limit), done: true }) {
        return;
    }
    let grep = filters.contents != Some(false) && query.chars().count() >= CONTENT_MIN_CHARS;
    if grep && !content(root, query, &scorer, &items, search, g, &mut emit) {
        return;
    }
    emit(Event::Done);
}

/// Runs the walk for `w`, appending entries to its progress until done, MAX_WALK or `quit`.
fn collect(w: &Walk) {
    let started = Instant::now();
    // Directory reads are spread over cores; this thread batches entries into the shared progress.
    let walker = WalkBuilder::new(&w.root)
        .hidden(!w.hidden)
        .git_ignore(true)
        .filter_entry(|e| {
            // Directories only: a submodule's `.git` is a file and still findable.
            if !e.file_type().is_some_and(|t| t.is_dir()) {
                return true;
            }
            let name = e.file_name().to_string_lossy();
            !(SKIP_DIRS.contains(&name.as_ref()) || (e.depth() == 1 && name == "Library"))
        })
        .build_parallel();
    let (tx, rx) = mpsc::channel::<Item>();
    std::thread::scope(|s| {
        s.spawn(|| walk(walker, &w.root, tx, &w.quit));
        while let Ok(first) = rx.recv() {
            let mut p = w.progress();
            p.items.push(first);
            let room = MAX_WALK.saturating_sub(p.items.len());
            p.items.extend(rx.try_iter().take(room));
            let full = p.items.len() >= MAX_WALK;
            drop(p);
            w.grew.notify_all();
            if full {
                break;
            }
        }
        w.quit.store(true, Ordering::Relaxed);
    });
    let mut p = w.progress();
    let items = std::mem::take(&mut p.items);
    log::debug!(
        "search walk {} done: {} entries in {}ms",
        w.root.display(),
        items.len(),
        started.elapsed().as_millis()
    );
    p.done = Some((Instant::now(), Arc::new(items)));
    drop(p);
    w.grew.notify_all();
}

/// Sends every entry under `root` (excluding it) until the receiver hangs up or `quit` is set.
fn walk(walker: WalkParallel, root: &Path, tx: mpsc::Sender<Item>, quit: &AtomicBool) {
    let now = SystemTime::now();
    walker.run(|| {
        let tx = tx.clone();
        Box::new(move |entry| {
            if quit.load(Ordering::Relaxed) {
                return WalkState::Quit;
            }
            let Ok(entry) = entry else { return WalkState::Continue };
            let Ok(rel) = entry.path().strip_prefix(root) else { return WalkState::Continue };
            if entry.depth() == 0 {
                return WalkState::Continue;
            }
            let rel = rel.to_string_lossy().into_owned();
            let meta = entry.metadata().ok();
            let is_dir = entry.file_type().is_some_and(|t| t.is_dir());
            let age = meta
                .as_ref()
                .and_then(|m| m.modified().ok())
                .and_then(|t| now.duration_since(t).ok())
                .map_or(u64::MAX, |d| d.as_secs());
            let item = Item {
                prior: rank::prior(&rel, is_dir, entry.depth(), age),
                age,
                size: meta.map_or(0, |m| m.len()),
                rel,
                is_dir,
            };
            if tx.send(item).is_ok() { WalkState::Continue } else { WalkState::Quit }
        })
    });
}

/// Keeps files, in priority order, while their total size fits in `budget` bytes.
fn within_budget(files: &mut Vec<&Item>, mut budget: u64) {
    files.retain(|i| budget.checked_sub(i.size).map(|b| budget = b).is_some());
}

/// Greps file contents on every core, most likely files first. Returns false when cancelled.
fn content(
    root: &Path,
    query: &str,
    scorer: &Scorer,
    items: &[Item],
    search: &Search,
    g: u64,
    emit: &mut impl FnMut(Event) -> bool,
) -> bool {
    let Ok(matcher) = RegexMatcherBuilder::new().case_smart(true).fixed_strings(true).build(query) else {
        return true;
    };
    let mut files: Vec<&Item> =
        items.iter().filter(|i| !i.is_dir && i.size > 0 && i.size <= CONTENT_MAX_SIZE && scorer.accepts(i)).collect();
    files.sort_by_key(|i| -i.prior);
    files.truncate(CONTENT_MAX_FILES);
    within_budget(&mut files, CONTENT_MAX_BYTES);

    // Workers claim files in priority order and send each file's hits; this thread batches and emits.
    let (next, stop) = (AtomicUsize::new(0), AtomicBool::new(false));
    let (tx, rx) = mpsc::channel::<Vec<LineHit>>();
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get());
    std::thread::scope(|s| {
        for _ in 0..threads {
            let tx = tx.clone();
            let (files, matcher, next, stop) = (&files, &matcher, &next, &stop);
            s.spawn(move || {
                let mut searcher =
                    SearcherBuilder::new().binary_detection(BinaryDetection::quit(0)).line_number(true).build();
                while !stop.load(Ordering::Relaxed) && search.is_current(g) {
                    let Some(item) = files.get(next.fetch_add(1, Ordering::Relaxed)) else { break };
                    let path = root.join(&item.rel);
                    let mut hits = Vec::new();
                    let _ = searcher.search_path(
                        matcher,
                        &path,
                        UTF8(|line, text| {
                            hits.push(LineHit {
                                path: path.to_string_lossy().into_owned(),
                                rel: item.rel.clone(),
                                line,
                                text: text.trim().chars().take(200).collect(),
                            });
                            Ok(hits.len() < HITS_PER_FILE)
                        }),
                    );
                    if !hits.is_empty() && tx.send(hits).is_err() {
                        break;
                    }
                }
            });
        }
        drop(tx);

        let (mut batch, mut total, mut flushed) = (Vec::new(), 0, Instant::now());
        let mut ok = true;
        for hits in &rx {
            if !search.is_current(g) {
                break;
            }
            total += hits.len();
            batch.extend(hits);
            let full = total >= CONTENT_MAX_HITS;
            if full || flushed.elapsed() > FLUSH_EVERY {
                ok = emit(Event::Content { hits: std::mem::take(&mut batch) });
                flushed = Instant::now();
            }
            if full || !ok {
                break;
            }
        }
        stop.store(true, Ordering::Relaxed);
        ok && search.is_current(g) && (batch.is_empty() || emit(Event::Content { hits: batch }))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn collect(root: &Path, query: &str, s: &Search) -> Vec<Event> {
        collect_filtered(root, query, &Filters::default(), s)
    }

    fn collect_filtered(root: &Path, query: &str, filters: &Filters, s: &Search) -> Vec<Event> {
        let g = s.next();
        let mut out = Vec::new();
        run(root, query, filters, 10, s, g, |e| {
            out.push(e);
            true
        });
        out
    }

    #[test]
    fn skips_vcs_dirs_but_not_files_named_like_them() {
        let d = tempfile::tempdir().unwrap();
        fs::create_dir_all(d.path().join("repo/.git")).unwrap();
        fs::write(d.path().join("repo/.git/gitconfig"), "").unwrap();
        fs::create_dir(d.path().join("sub")).unwrap();
        fs::write(d.path().join("sub/.git"), "gitdir: ../.git/modules/sub").unwrap();
        let shown = Filters { hidden: true, ..Filters::default() };
        assert_eq!(names(&collect_filtered(d.path(), "git", &shown, &Search::default())), ["sub/.git"]);
    }

    #[test]
    fn content_budget_keeps_files_that_fit() {
        let item = |size| Item { rel: String::new(), is_dir: false, prior: 0, size, age: 0 };
        let items = [item(60), item(50), item(30), item(10)];
        let mut files: Vec<&Item> = items.iter().collect();
        within_budget(&mut files, 100);
        assert_eq!(files.iter().map(|i| i.size).collect::<Vec<_>>(), [60, 30, 10]);
    }

    #[test]
    fn hidden_entries_follow_the_filter() {
        let d = tempfile::tempdir().unwrap();
        fs::create_dir(d.path().join(".cfg")).unwrap();
        fs::write(d.path().join(".cfg/app.toml"), "").unwrap();
        fs::create_dir(d.path().join(".git")).unwrap();
        fs::write(d.path().join(".git/app.toml"), "").unwrap();
        let s = Search::default();
        assert!(names(&collect(d.path(), "app", &s)).is_empty());
        let shown = Filters { hidden: true, ..Filters::default() };
        assert_eq!(names(&collect_filtered(d.path(), "app", &shown, &s)), [".cfg/app.toml"]);
    }

    fn names(events: &[Event]) -> Vec<String> {
        events
            .iter()
            .rev()
            .find_map(|e| match e {
                Event::Names { hits, done: true } => Some(hits.iter().map(|h| h.rel.clone()).collect()),
                _ => None,
            })
            .unwrap()
    }

    #[test]
    fn ranks_matches_and_respects_gitignore() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::create_dir_all(root.join("src/deep")).unwrap();
        fs::create_dir_all(root.join("target")).unwrap();
        fs::create_dir_all(root.join("node_modules")).unwrap();
        fs::write(root.join(".gitignore"), "ignored\n").unwrap();
        fs::write(root.join("src/app.ts"), "").unwrap();
        fs::write(root.join("src/deep/app.ts"), "").unwrap();
        fs::write(root.join("target/app.ts"), "").unwrap();
        fs::write(root.join("node_modules/app.ts"), "").unwrap();
        fs::write(root.join("ignored"), "").unwrap();

        assert_eq!(names(&collect(root, "app", &Search::default())), ["src/app.ts", "src/deep/app.ts"]);
    }

    #[test]
    fn filters_narrow_names_and_allow_an_empty_query() {
        let d = tempfile::tempdir().unwrap();
        fs::create_dir(d.path().join("docs")).unwrap();
        fs::write(d.path().join("docs/a.ts"), "x").unwrap();
        fs::write(d.path().join("docs/big.ts"), vec![b'x'; 2000]).unwrap();
        fs::write(d.path().join("docs/a.md"), "x").unwrap();
        let s = Search::default();
        let ts = Filters { exts: Some(vec!["ts".into()]), ..Default::default() };
        assert_eq!(names(&collect_filtered(d.path(), "", &ts, &s)), ["docs/a.ts", "docs/big.ts"]);
        let small = Filters { max_size: Some(100), ..ts };
        assert_eq!(names(&collect_filtered(d.path(), "a", &small, &s)), ["docs/a.ts"]);
        let dirs = Filters { dir: Some(true), ..Default::default() };
        assert_eq!(names(&collect_filtered(d.path(), "", &dirs, &s)), ["docs"]);
        let old = Filters { min_age: Some(3600), ..Default::default() };
        assert!(names(&collect_filtered(d.path(), "", &old, &s)).is_empty());
    }

    #[test]
    fn tag_filter_matches_on_cold_and_cached_walks() {
        let d = tempfile::tempdir().unwrap();
        for n in ["a.txt", "b.txt"] {
            fs::write(d.path().join(n), "").unwrap();
        }
        crate::tags::set(&[d.path().join("b.txt")], "Ponder Test", true).unwrap();
        let s = Search::default();
        let f = Filters { tag: Some("ponder test".into()), ..Default::default() };
        assert_eq!(names(&collect_filtered(d.path(), "", &f, &s)), ["b.txt"]);
        // Again on the cached index, through the per-walk tag set.
        assert_eq!(names(&collect_filtered(d.path(), "txt", &f, &s)), ["b.txt"]);
    }

    #[test]
    fn priors_break_fuzzy_ties() {
        let d = tempfile::tempdir().unwrap();
        fs::write(d.path().join("notes.xml"), "").unwrap();
        fs::write(d.path().join("notes.pdf"), "").unwrap();
        assert_eq!(names(&collect(d.path(), "notes", &Search::default())), ["notes.pdf", "notes.xml"]);
    }

    #[test]
    fn streams_content_hits_after_names() {
        let d = tempfile::tempdir().unwrap();
        fs::write(d.path().join("a.txt"), "one\nneedle here\n").unwrap();
        fs::write(d.path().join("b.bin"), b"needle\0binary").unwrap();
        let events = collect(d.path(), "needle", &Search::default());
        let hits: Vec<_> = events
            .iter()
            .filter_map(|e| match e {
                Event::Content { hits } => Some(hits),
                _ => None,
            })
            .flatten()
            .map(|h| (h.rel.as_str(), h.line, h.text.as_str()))
            .collect();
        assert_eq!(hits, [("a.txt", 2, "needle here")]);
        assert!(matches!(events.last(), Some(Event::Done)));
    }

    #[test]
    fn parallel_content_search_stops_near_the_hit_cap() {
        let d = tempfile::tempdir().unwrap();
        for i in 0..CONTENT_MAX_HITS * 2 {
            fs::write(d.path().join(format!("{i}.txt")), "needle\n").unwrap();
        }
        let n: usize = collect(d.path(), "needle", &Search::default())
            .iter()
            .map(|e| if let Event::Content { hits } = e { hits.len() } else { 0 })
            .sum();
        let threads = std::thread::available_parallelism().unwrap().get();
        assert!((CONTENT_MAX_HITS..CONTENT_MAX_HITS + threads * HITS_PER_FILE).contains(&n), "{n}");
    }

    #[test]
    fn searches_of_one_root_share_the_walk() {
        let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let s = Search::default();
        let first = s.walk(a.path(), false, s.next());
        assert!(Arc::ptr_eq(&first, &s.walk(a.path(), false, s.next())));
        let other = s.walk(b.path(), false, s.next());
        assert!(!Arc::ptr_eq(&first, &other));
        assert!(first.quit.load(Ordering::Relaxed));
    }

    #[test]
    fn cancel_stops_an_unfinished_walk() {
        let s = Search::default();
        let w = Arc::new(Walk {
            root: PathBuf::new(),
            hidden: false,
            progress: Mutex::default(),
            grew: Condvar::new(),
            quit: AtomicBool::new(false),
            tagged: Mutex::default(),
        });
        *s.index.lock().unwrap() = Some((1, w.clone()));
        s.cancel();
        assert!(w.quit.load(Ordering::Relaxed));
        assert!(s.index.lock().unwrap().is_none());
    }

    #[test]
    fn a_superseded_search_never_evicts_the_live_walk() {
        let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let s = Search::default();
        let g = s.next();
        let live = s.walk(a.path(), false, g);
        // An older generation asking for another root gets the live walk, which keeps running.
        let stale = s.walk(b.path(), false, g - 1);
        assert!(Arc::ptr_eq(&live, &stale));
        assert!(!live.quit.load(Ordering::Relaxed));
    }

    #[test]
    fn superseded_search_stops() {
        let d = tempfile::tempdir().unwrap();
        let s = Search::default();
        let stale = s.next();
        s.next();
        let mut events = 0;
        run(d.path(), "x", &Filters::default(), 10, &s, stale, |_| {
            events += 1;
            true
        });
        assert_eq!(events, 0);
    }
}
