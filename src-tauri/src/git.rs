use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};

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

pub fn info(dir: &Path) -> Result<Option<GitInfo>> {
    let Ok(repo) = Repository::discover(dir) else { return Ok(None) };
    let Some(workdir) = repo.workdir() else { return Ok(None) };
    let workdir = workdir.canonicalize()?;
    let dir = dir.canonicalize()?;
    let Ok(prefix) = dir.strip_prefix(&workdir) else { return Ok(None) };

    let branch = repo.head().ok().and_then(|h| {
        h.shorthand().ok().map(str::to_owned).or_else(|| h.target().map(|o| o.to_string()[..7].to_owned()))
    });

    let (ahead, behind) = upstream_counts(&repo).unzip();

    // Repo-wide so the branch chip can count every change, not just this folder's.
    let mut opts = StatusOptions::new();
    opts.include_untracked(true).recurse_untracked_dirs(false).include_ignored(false);

    let mut status = HashMap::new();
    let mut dirty = 0;
    for e in repo.statuses(Some(&mut opts))?.iter() {
        let (Some(path), Some(l)) = (e.path().ok(), letter(e.status())) else { continue };
        dirty += 1;
        let Ok(rest) = Path::new(path).strip_prefix(prefix) else { continue };
        let Some(Component::Normal(child)) = rest.components().next() else { continue };
        let slot = status.entry(child.to_string_lossy().into_owned()).or_insert(l);
        if rank(l) > rank(*slot) {
            *slot = l;
        }
    }

    Ok(Some(GitInfo { root: workdir.to_string_lossy().into_owned(), branch, status, dirty, ahead, behind }))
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
