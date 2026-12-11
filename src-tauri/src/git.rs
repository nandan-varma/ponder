use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Condvar, LazyLock, Mutex, PoisonError};
use std::time::{Duration, Instant};

use git2::build::CheckoutBuilder;
use git2::{IndexAddOption, Repository, Status, StatusOptions};
use serde::Serialize;

use crate::error::{Error, Result};

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
pub struct GitInfo {
    pub root: String,
    pub branch: Option<String>,
    /// Status per direct child of the listed directory. A folder takes the most
    /// significant status of anything beneath it.
    pub status: HashMap<String, GitStatus>,
    /// Changed files in the whole repository.
    pub dirty: usize,
    /// Commits ahead of / behind the upstream branch; absent without one.
    pub ahead: Option<usize>,
    pub behind: Option<usize>,
}

/// The most significant change to a path, as the letter its badge shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
pub enum GitStatus {
    #[serde(rename = "M")]
    Modified,
    #[serde(rename = "A")]
    Added,
    #[serde(rename = "D")]
    Deleted,
    #[serde(rename = "U")]
    Conflicted,
    #[serde(rename = "?")]
    Untracked,
}

fn letter(s: Status) -> Option<GitStatus> {
    Some(if s.is_conflicted() {
        GitStatus::Conflicted
    } else if s.intersects(Status::WT_DELETED | Status::INDEX_DELETED) {
        GitStatus::Deleted
    } else if s
        .intersects(Status::WT_MODIFIED | Status::INDEX_MODIFIED | Status::WT_TYPECHANGE | Status::INDEX_TYPECHANGE)
    {
        GitStatus::Modified
    } else if s.contains(Status::INDEX_NEW) {
        GitStatus::Added
    } else if s.contains(Status::WT_NEW) {
        GitStatus::Untracked
    } else {
        return None;
    })
}

fn rank(s: GitStatus) -> u8 {
    match s {
        GitStatus::Conflicted => 5,
        GitStatus::Modified | GitStatus::Deleted => 4,
        GitStatus::Added => 3,
        GitStatus::Untracked => 2,
    }
}

/// How long one repository's status is reused. Rapid navigation and `fs-change` bursts
/// ask for the same repository again and again; rescanning it per listing is the cost this
/// avoids.
const STATUS_TTL: Duration = Duration::from_secs(1);

/// A scan slower than this is logged: a huge repository or a stalled volume is making
/// navigation feel slow.
const SCAN_WARN: Duration = Duration::from_millis(250);

/// The whole repository's status, relative to its workdir, plus what the branch chip shows.
#[derive(Default)]
struct RepoStatus {
    root: String,
    branch: Option<String>,
    ahead: Option<usize>,
    behind: Option<usize>,
    /// The most significant status per changed path, relative to the workdir.
    changed: HashMap<PathBuf, GitStatus>,
}

enum Slot {
    /// A scan for this root is running; callers wait for it rather than start another.
    Loading,
    Ready(Arc<RepoStatus>, Instant),
}

/// One status scan per repository root, shared by every folder in it. Concurrent callers
/// coalesce: the first scans, the rest wait for that scan and read the same map, so a burst
/// of navigation or `fs-change` reloads costs one scan.
#[derive(Default)]
struct StatusCache {
    slots: Mutex<HashMap<PathBuf, Slot>>,
    ready: Condvar,
}

impl StatusCache {
    fn get(&self, root: &Path, ttl: Duration, load: impl Fn() -> Result<RepoStatus>) -> Result<Arc<RepoStatus>> {
        let slots = || self.slots.lock().unwrap_or_else(PoisonError::into_inner);
        let mut guard = slots();
        loop {
            match guard.get(root) {
                Some(Slot::Ready(status, at)) if at.elapsed() < ttl => return Ok(status.clone()),
                Some(Slot::Loading) => guard = self.ready.wait(guard).unwrap_or_else(PoisonError::into_inner),
                _ => break,
            }
        }
        guard.insert(root.to_path_buf(), Slot::Loading);
        // A panic in the scan must not leave later callers waiting on a `Loading` slot.
        let commit = Commit { cache: self, root, done: false };
        drop(guard);

        let status = load().map(Arc::new);

        let mut guard = slots();
        match &status {
            Ok(status) => {
                guard.insert(root.to_path_buf(), Slot::Ready(status.clone(), Instant::now()));
            }
            // Failures aren't cached: the next call retries.
            Err(_) => {
                guard.remove(root);
            }
        }
        commit.finish();
        drop(guard);
        self.ready.notify_all();
        status
    }
}

/// Clears a running scan's `Loading` slot if the scan panicked before it could.
struct Commit<'a> {
    cache: &'a StatusCache,
    root: &'a Path,
    done: bool,
}

impl Commit<'_> {
    fn finish(mut self) {
        self.done = true;
    }
}

impl Drop for Commit<'_> {
    fn drop(&mut self) {
        if self.done {
            return;
        }
        self.cache.slots.lock().unwrap_or_else(PoisonError::into_inner).remove(self.root);
        self.cache.ready.notify_all();
    }
}

static STATUS: LazyLock<StatusCache> = LazyLock::new(StatusCache::default);

pub fn info(dir: &Path) -> Result<Option<GitInfo>> {
    let Ok(repo) = Repository::discover(dir) else { return Ok(None) };
    let Some(workdir) = repo.workdir() else { return Ok(None) };
    let workdir = workdir.canonicalize()?;
    let dir = dir.canonicalize()?;
    let Ok(prefix) = dir.strip_prefix(&workdir) else { return Ok(None) };
    drop(repo);

    let status = STATUS.get(&workdir, STATUS_TTL, || scan(&workdir))?;

    // Only this folder's direct children get badges; a folder takes the most significant
    // status of anything beneath it.
    let mut rollup = HashMap::new();
    for (path, &l) in &status.changed {
        let Ok(rest) = path.strip_prefix(prefix) else { continue };
        let Some(Component::Normal(child)) = rest.components().next() else { continue };
        let slot = rollup.entry(child.to_string_lossy().into_owned()).or_insert(l);
        if rank(l) > rank(*slot) {
            *slot = l;
        }
    }

    Ok(Some(GitInfo {
        root: status.root.clone(),
        branch: status.branch.clone(),
        status: rollup,
        dirty: status.changed.len(),
        ahead: status.ahead,
        behind: status.behind,
    }))
}

/// Reads the repository's branch and the status of every changed path. `statuses` is the
/// slow part; it runs once per repository per TTL, whatever the number of folders asked for.
fn scan(root: &Path) -> Result<RepoStatus> {
    let started = Instant::now();
    let repo = Repository::open(root)?;
    let branch = repo.head().ok().and_then(|h| {
        h.shorthand().ok().map(str::to_owned).or_else(|| h.target().map(|o| o.to_string()[..7].to_owned()))
    });

    let (ahead, behind) = upstream_counts(&repo).unzip();

    // Repo-wide so the branch chip can count every change, not just this folder's.
    let mut opts = StatusOptions::new();
    opts.include_untracked(true).recurse_untracked_dirs(false).include_ignored(false);

    let mut changed = HashMap::new();
    for e in repo.statuses(Some(&mut opts))?.iter() {
        let (Some(path), Some(l)) = (e.path().ok(), letter(e.status())) else { continue };
        changed.entry(PathBuf::from(path)).or_insert(l);
    }

    let elapsed = started.elapsed();
    if elapsed > SCAN_WARN {
        log::warn!("git status scan of {} took {}ms ({} changed)", root.display(), elapsed.as_millis(), changed.len());
    }
    Ok(RepoStatus { root: root.to_string_lossy().into_owned(), branch, ahead, behind, changed })
}

fn upstream_counts(repo: &Repository) -> Option<(usize, usize)> {
    let head = repo.head().ok()?;
    let name = head.name().ok()?;
    let upstream = repo.branch_upstream_name(name).ok()?;
    let upstream = repo.find_reference(upstream.as_str().ok()?).ok()?.target()?;
    repo.graph_ahead_behind(head.target()?, upstream).ok()
}

/// Opens the repository holding `paths` and returns them relative to its workdir.
fn repo_for(paths: &[PathBuf]) -> Result<(Repository, Vec<PathBuf>)> {
    let first = paths.first().ok_or_else(|| Error::Msg("No paths".into()))?;
    let repo = Repository::discover(first)?;
    let workdir = repo.workdir().ok_or_else(|| Error::Msg("Bare repository".into()))?.canonicalize()?;
    let rels = paths
        .iter()
        .map(|p| {
            // The item itself may be deleted: canonicalize its parent.
            let parent = p.parent().unwrap_or(p).canonicalize()?;
            let full = p.file_name().map_or(parent.clone(), |n| parent.join(n));
            full.strip_prefix(&workdir)
                .map(Path::to_path_buf)
                .map_err(|_| Error::Msg(format!("{} is outside the repository", p.display())))
        })
        .collect::<Result<_>>()?;
    Ok((repo, rels))
}

/// `git add -A -- paths`
pub fn stage(paths: &[PathBuf]) -> Result<()> {
    let (repo, rels) = repo_for(paths)?;
    let mut idx = repo.index()?;
    idx.add_all(&rels, IndexAddOption::DEFAULT, None)?;
    idx.update_all(&rels, None)?;
    idx.write()?;
    Ok(())
}

/// `git reset -- paths`
pub fn unstage(paths: &[PathBuf]) -> Result<()> {
    let (repo, rels) = repo_for(paths)?;
    unstage_rels(&repo, &rels)
}

fn unstage_rels(repo: &Repository, rels: &[PathBuf]) -> Result<()> {
    match repo.head().and_then(|h| h.peel_to_commit()) {
        Ok(head) => repo.reset_default(Some(head.as_object()), rels)?,
        // No commits yet: unstaging means dropping from the index.
        Err(_) => {
            let mut idx = repo.index()?;
            idx.remove_all(rels, None)?;
            idx.write()?;
        }
    }
    Ok(())
}

/// Restores `paths` to HEAD, staged changes included. Files Git doesn't
/// track afterwards are moved to the Trash rather than deleted.
pub fn discard(paths: &[PathBuf]) -> Result<()> {
    let (repo, rels) = repo_for(paths)?;
    unstage_rels(&repo, &rels)?;
    if repo.head().is_ok() {
        let mut co = CheckoutBuilder::new();
        co.force();
        for r in &rels {
            co.path(r);
        }
        repo.checkout_head(Some(&mut co))?;
    }
    let mut opts = StatusOptions::new();
    opts.include_untracked(true).recurse_untracked_dirs(false);
    for r in &rels {
        opts.pathspec(r);
    }
    let workdir = repo.workdir().ok_or_else(|| Error::Msg("Bare repository".into()))?;
    let untracked: Vec<PathBuf> = repo
        .statuses(Some(&mut opts))?
        .iter()
        .filter(|e| e.status().contains(Status::WT_NEW))
        .filter_map(|e| e.path().ok().map(|p| workdir.join(p.trim_end_matches('/'))))
        .collect();
    if !untracked.is_empty()
        && let Some(err) = crate::fs::trash_items(&untracked).error
    {
        return Err(Error::Msg(err));
    }
    Ok(())
}

/// Browser URL for `path` on the repository's remote (origin, else the first).
pub fn remote_url(path: &Path) -> Result<Option<String>> {
    let (repo, rels) = repo_for(&[path.to_path_buf()])?;
    let remotes = repo.remotes()?;
    let names: Vec<&str> = remotes.iter().filter_map(|r| r.ok().flatten()).collect();
    let name = names.iter().find(|r| **r == "origin").or(names.first()).copied();
    let Some(name) = name else { return Ok(None) };
    let remote = repo.find_remote(name)?;
    let Some(base) = remote.url().ok().and_then(web_base) else { return Ok(None) };
    let rel = rels.first().map(|r| r.to_string_lossy().into_owned()).unwrap_or_default();
    if rel.is_empty() {
        return Ok(Some(base));
    }
    let branch = repo.head().ok().and_then(|h| h.shorthand().ok().map(str::to_owned)).unwrap_or_else(|| "HEAD".into());
    let kind = if path.is_dir() { "tree" } else { "blob" };
    Ok(Some(format!("{base}/{kind}/{}/{}", encode_path(&branch), encode_path(&rel))))
}

/// Percent-encodes a path for a URL, keeping `/` separators (`a b#1` → `a%20b%231`).
fn encode_path(p: &str) -> String {
    use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
    const SET: &percent_encoding::AsciiSet = &NON_ALPHANUMERIC.remove(b'/').remove(b'-').remove(b'_').remove(b'.');
    utf8_percent_encode(p, SET).to_string()
}

/// `git@host:o/r.git`, `ssh://git@host:22/o/r`, `https://u@host/o/r.git` → `https://host/o/r`.
pub fn web_base(url: &str) -> Option<String> {
    let url = url.trim().trim_end_matches('/');
    let url = url.strip_suffix(".git").unwrap_or(url);
    let (host, path) = if let Some(rest) = url.split_once("://").map(|(_, r)| r) {
        let (auth, path) = rest.split_once('/')?;
        let host = auth.rsplit('@').next()?;
        // An ssh port isn't the web port.
        let host = if url.starts_with("http") { host } else { host.split(':').next()? };
        (host, path)
    } else {
        let (auth, path) = url.split_once(':')?;
        (auth.rsplit('@').next()?, path)
    };
    if host.is_empty() || path.is_empty() || host.contains('/') {
        return None;
    }
    let scheme = if url.starts_with("http://") { "http" } else { "https" };
    Some(format!("{scheme}://{host}/{}", path.trim_start_matches('/')))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn concurrent_status_scans_are_coalesced_and_cached() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let ttl = Duration::from_millis(100);
        let cache = StatusCache::default();
        let root = Path::new("/nonexistent/ponder-cache-test");
        let scans = AtomicUsize::new(0);
        let load = || {
            scans.fetch_add(1, Ordering::SeqCst);
            std::thread::sleep(Duration::from_millis(100));
            Ok(RepoStatus::default())
        };
        // Concurrent callers wait for the one scan instead of starting their own.
        std::thread::scope(|s| {
            for _ in 0..4 {
                s.spawn(|| cache.get(root, ttl, load).unwrap());
            }
        });
        assert_eq!(scans.load(Ordering::SeqCst), 1);
        // Within the TTL the cached map is reused.
        cache.get(root, ttl, load).unwrap();
        assert_eq!(scans.load(Ordering::SeqCst), 1);
        // After it, exactly one fresh scan.
        std::thread::sleep(ttl + Duration::from_millis(20));
        cache.get(root, ttl, load).unwrap();
        assert_eq!(scans.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn rolls_status_up_to_direct_children() {
        let d = tempfile::tempdir().unwrap();
        let repo = Repository::init(d.path()).unwrap();
        fs::create_dir_all(d.path().join("src")).unwrap();
        fs::write(d.path().join("src/a.rs"), "a").unwrap();
        fs::write(d.path().join("README"), "r").unwrap();
        let mut idx = repo.index().unwrap();
        idx.add_path(Path::new("src/a.rs")).unwrap();
        idx.write().unwrap();

        let root = info(d.path()).unwrap().unwrap();
        assert_eq!(root.status["src"], GitStatus::Added);
        assert_eq!(root.status["README"], GitStatus::Untracked);

        let sub = info(&d.path().join("src")).unwrap().unwrap();
        assert_eq!(sub.status["a.rs"], GitStatus::Added);
        assert_eq!(sub.status.len(), 1);
        assert_eq!(sub.dirty, 2);
        assert_eq!(sub.ahead, None);
    }

    fn commit(repo: &Repository, msg: &str) -> git2::Oid {
        let mut idx = repo.index().unwrap();
        idx.add_all(["*"], git2::IndexAddOption::DEFAULT, None).unwrap();
        idx.write().unwrap();
        let tree = repo.find_tree(idx.write_tree().unwrap()).unwrap();
        let sig = git2::Signature::now("t", "t@t").unwrap();
        let parent = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
        let parents: Vec<_> = parent.iter().collect();
        repo.commit(Some("HEAD"), &sig, &sig, msg, &tree, &parents).unwrap()
    }

    #[test]
    fn counts_ahead_of_upstream() {
        let d = tempfile::tempdir().unwrap();
        let repo = Repository::init(d.path()).unwrap();
        fs::write(d.path().join("a"), "1").unwrap();
        let base = commit(&repo, "one");
        repo.reference("refs/remotes/origin/main", base, true, "").unwrap();
        let branch = repo.head().unwrap().shorthand().unwrap().to_owned();
        let mut cfg = repo.config().unwrap();
        cfg.set_str(&format!("branch.{branch}.remote"), "origin").unwrap();
        cfg.set_str(&format!("branch.{branch}.merge"), "refs/heads/main").unwrap();
        cfg.set_str("remote.origin.url", "https://example.com/r.git").unwrap();
        cfg.set_str("remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*").unwrap();
        fs::write(d.path().join("a"), "2").unwrap();
        commit(&repo, "two");

        let i = info(d.path()).unwrap().unwrap();
        assert_eq!((i.ahead, i.behind, i.dirty), (Some(1), Some(0), 0));
    }

    #[test]
    fn web_urls() {
        for (i, o) in [
            ("git@github.com:o/r.git", "https://github.com/o/r"),
            ("ssh://git@github.com:22/o/r.git", "https://github.com/o/r"),
            ("https://tok@github.com/o/r.git", "https://github.com/o/r"),
            ("http://host:8080/o/r/", "http://host:8080/o/r"),
        ] {
            assert_eq!(web_base(i).as_deref(), Some(o));
        }
        assert_eq!(web_base("/local/path"), None);
        assert_eq!(encode_path("docs/a b#1é.md"), "docs/a%20b%231%C3%A9.md");
    }

    #[test]
    fn stage_unstage_discard() {
        let d = tempfile::tempdir().unwrap();
        let repo = Repository::init(d.path()).unwrap();
        let a = d.path().join("a");
        fs::write(&a, "one\n").unwrap();
        commit(&repo, "one");
        fs::write(&a, "two\n").unwrap();
        let new = d.path().join("new");
        fs::write(&new, "n\n").unwrap();

        stage(std::slice::from_ref(&a)).unwrap();
        assert!(repo.status_file(Path::new("a")).unwrap().contains(Status::INDEX_MODIFIED));
        unstage(std::slice::from_ref(&a)).unwrap();
        assert_eq!(repo.status_file(Path::new("a")).unwrap(), Status::WT_MODIFIED);

        stage(std::slice::from_ref(&a)).unwrap();
        discard(std::slice::from_ref(&a)).unwrap();
        assert_eq!(fs::read_to_string(&a).unwrap(), "one\n");
        assert!(new.exists());
    }
}
