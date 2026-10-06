use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};

use ignore::WalkBuilder;
use nucleo_matcher::pattern::{CaseMatching, Normalization, Pattern};
use nucleo_matcher::{Config, Matcher, Utf32Str};
use serde::Serialize;

/// Upper bound on walked entries so a search from `/` stays responsive.
const MAX_WALK: usize = 300_000;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub path: String,
    /// Path relative to the search root; `indices` point into its chars.
    pub rel: String,
    pub is_dir: bool,
    pub score: u32,
    pub indices: Vec<u32>,
}

/// Bumped on every search so stale walks abort as soon as a newer query arrives.
#[derive(Default)]
pub struct Generation(AtomicU64);

impl Generation {
    pub fn next(&self) -> u64 {
        self.0.fetch_add(1, Ordering::SeqCst) + 1
    }
    fn is_current(&self, g: u64) -> bool {
        self.0.load(Ordering::SeqCst) == g
    }
}

/// Fuzzy-matches paths under `root`, honouring .gitignore. `None` means superseded.
pub fn fuzzy(root: &Path, query: &str, limit: usize, generation: &Generation, g: u64) -> Option<Vec<Hit>> {
    let pattern = Pattern::parse(query, CaseMatching::Smart, Normalization::Smart);
    let mut matcher = Matcher::new(Config::DEFAULT.match_paths());
    let mut buf = Vec::new();
    let mut hits = Vec::new();

    let walk = WalkBuilder::new(root).hidden(true).git_ignore(true).build();
    for (i, entry) in walk.filter_map(|e| e.ok()).skip(1).take(MAX_WALK).enumerate() {
        if i % 4096 == 0 && !generation.is_current(g) {
            return None;
        }
        let Ok(rel) = entry.path().strip_prefix(root) else { continue };
        let rel = rel.to_string_lossy().into_owned();
        let Some(score) = pattern.score(Utf32Str::new(&rel, &mut buf), &mut matcher) else { continue };
        hits.push((score, entry, rel));
    }
    if !generation.is_current(g) {
        return None;
    }

    // Shorter paths win ties: `src/app.ts` beats `src/deep/nested/app.ts`.
    hits.sort_by(|a, b| b.0.cmp(&a.0).then(a.2.len().cmp(&b.2.len())));
    hits.truncate(limit);
    Some(
        hits.into_iter()
            .map(|(score, entry, rel)| {
                let mut indices = Vec::new();
                pattern.indices(Utf32Str::new(&rel, &mut buf), &mut matcher, &mut indices);
                indices.sort_unstable();
                indices.dedup();
                Hit {
                    path: entry.path().to_string_lossy().into_owned(),
                    is_dir: entry.file_type().is_some_and(|t| t.is_dir()),
                    rel,
                    score,
                    indices,
                }
            })
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn ranks_matches_and_respects_gitignore() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::create_dir_all(root.join("src/deep")).unwrap();
        fs::create_dir_all(root.join("target")).unwrap();
        fs::write(root.join(".gitignore"), "target\n").unwrap();
        fs::write(root.join("src/app.ts"), "").unwrap();
        fs::write(root.join("src/deep/app.ts"), "").unwrap();
        fs::write(root.join("target/app.ts"), "").unwrap();

        let g = Generation::default();
        let n = g.next();
        let hits = fuzzy(root, "app", 10, &g, n).unwrap();
        let rels: Vec<_> = hits.iter().map(|h| h.rel.as_str()).collect();
        assert_eq!(rels, ["src/app.ts", "src/deep/app.ts"]);
    }

    #[test]
    fn superseded_search_returns_none() {
        let d = tempfile::tempdir().unwrap();
        let g = Generation::default();
        let stale = g.next();
        g.next();
        assert!(fuzzy(d.path(), "x", 10, &g, stale).is_none());
    }
}
