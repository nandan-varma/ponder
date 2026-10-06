use std::collections::HashMap;
use std::path::{Component, Path};

use git2::{Repository, Status, StatusOptions};
use serde::Serialize;

use crate::error::Result;

#[derive(Debug, Serialize)]
pub struct GitInfo {
    pub root: String,
    pub branch: Option<String>,
    /// Status letter per direct child of the listed directory. A folder takes
    /// the most significant status of anything beneath it.
    pub status: HashMap<String, char>,
    /// Changed files in the whole repository.
    pub dirty: usize,
    /// Commits ahead of / behind the upstream branch; absent without one.
    pub ahead: Option<usize>,
    pub behind: Option<usize>,
}

fn letter(s: Status) -> Option<char> {
    Some(if s.is_conflicted() {
        'U'
    } else if s.intersects(Status::WT_DELETED | Status::INDEX_DELETED) {
        'D'
    } else if s
        .intersects(Status::WT_MODIFIED | Status::INDEX_MODIFIED | Status::WT_TYPECHANGE | Status::INDEX_TYPECHANGE)
    {
        'M'
    } else if s.intersects(Status::WT_RENAMED | Status::INDEX_RENAMED) {
        'R'
    } else if s.contains(Status::INDEX_NEW) {
        'A'
    } else if s.contains(Status::WT_NEW) {
        '?'
    } else {
        return None;
    })
}

fn rank(c: char) -> u8 {
    match c {
        'U' => 5,
        'M' | 'D' | 'R' => 4,
        'A' => 3,
        '?' => 2,
        _ => 1,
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
        assert_eq!(root.status["src"], 'A');
        assert_eq!(root.status["README"], '?');

        let sub = info(&d.path().join("src")).unwrap().unwrap();
        assert_eq!(sub.status["a.rs"], 'A');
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
}
