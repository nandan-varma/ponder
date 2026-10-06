//! Priors added to the fuzzy score so that what people actually look for floats up.
//! Each term is small and independent; the sum is on the same scale as nucleo scores
//! (~16 points per matched character), so a clearly better name match still wins.

/// Documents and media people search for by name.
const DOCS: &[&str] =
    &["pdf", "doc", "docx", "pages", "key", "numbers", "xlsx", "xls", "pptx", "csv", "md", "txt", "rtf", "epub"];
const MEDIA: &[&str] = &["png", "jpg", "jpeg", "heic", "gif", "webp", "svg", "mov", "mp4", "mp3", "wav", "zip", "dmg"];
const CODE: &[&str] = &[
    "rs", "ts", "tsx", "js", "jsx", "py", "go", "swift", "c", "h", "cpp", "java", "kt", "rb", "sh", "toml", "yaml",
    "yml", "json", "css", "html", "sql",
];
/// Machine-generated or rarely opened by hand.
const NOISE: &[&str] = &["xml", "plist", "log", "map", "lock", "o", "d", "class", "pyc", "tmp", "cache", "bin"];
const GENERATED_DIRS: &[&str] = &["dist", "build", "out", "vendor", "coverage", ".next"];

pub fn type_weight(name: &str, is_dir: bool) -> i32 {
    if is_dir {
        return 10;
    }
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".min.js") || lower.ends_with(".min.css") || lower == "package-lock.json" {
        return -40;
    }
    let ext = lower.rsplit_once('.').map_or("", |(_, e)| e);
    if DOCS.contains(&ext) {
        30
    } else if MEDIA.contains(&ext) {
        20
    } else if CODE.contains(&ext) {
        15
    } else if NOISE.contains(&ext) {
        -30
    } else {
        0
    }
}

/// Deeper is less likely; anything under a build-output folder is penalised.
pub fn location_weight(rel: &str, depth: usize) -> i32 {
    let generated = rel.split('/').rev().skip(1).any(|c| GENERATED_DIRS.contains(&c));
    -(depth.saturating_sub(1).min(8) as i32) * 4 - if generated { 25 } else { 0 }
}

pub fn recency_weight(age_secs: u64) -> i32 {
    const DAY: u64 = 86_400;
    match age_secs {
        a if a < DAY => 20,
        a if a < 7 * DAY => 12,
        a if a < 30 * DAY => 5,
        _ => 0,
    }
}

pub fn prior(rel: &str, is_dir: bool, depth: usize, age_secs: u64) -> i32 {
    let name = rel.rsplit('/').next().unwrap_or(rel);
    type_weight(name, is_dir) + location_weight(rel, depth) + recency_weight(age_secs)
}

#[cfg(test)]
mod tests {
    use super::*;

    const OLD: u64 = 365 * 86_400;

    #[test]
    fn documents_beat_generated_files() {
        assert!(prior("report.pdf", false, 1, OLD) > prior("report.xml", false, 1, OLD));
        assert!(prior("app.js", false, 1, OLD) > prior("app.min.js", false, 1, OLD));
        assert!(prior("src/app.ts", false, 2, OLD) > prior("dist/app.ts", false, 2, OLD));
        assert_eq!(type_weight("Cargo.lock", false), -30);
    }

    #[test]
    fn shallow_and_recent_win() {
        assert!(prior("a.md", false, 1, OLD) > prior("x/y/z/a.md", false, 4, OLD));
        assert!(prior("a.md", false, 1, 60) > prior("a.md", false, 1, OLD));
    }
}
