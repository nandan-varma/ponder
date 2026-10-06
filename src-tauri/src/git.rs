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

    let mut opts = StatusOptions::new();
    opts.include_untracked(true).recurse_untracked_dirs(false).include_ignored(false);
    if !prefix.as_os_str().is_empty() {
        opts.pathspec(prefix);
    }

    let mut status = HashMap::new();
    for e in repo.statuses(Some(&mut opts))?.iter() {
        let (Some(path), Some(l)) = (e.path().ok(), letter(e.status())) else { continue };
        let Ok(rest) = Path::new(path).strip_prefix(prefix) else { continue };
        let Some(Component::Normal(child)) = rest.components().next() else { continue };
        let slot = status.entry(child.to_string_lossy().into_owned()).or_insert(l);
        if rank(l) > rank(*slot) {
            *slot = l;
        }
    }

    Ok(Some(GitInfo { root: workdir.to_string_lossy().into_owned(), branch, status }))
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
    }
}
