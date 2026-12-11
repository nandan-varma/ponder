//! Finder tags. Read from the `_kMDItemUserTags` extended attribute (a cheap miss for the many
//! untagged files), written through `NSURL` resource values so Finder and Spotlight see them at once.

use std::path::Path;

use objc2::rc::Retained;
use objc2_foundation::{NSArray, NSString, NSURL, NSURLTagNamesKey};
use serde::Serialize;

use crate::error::{Error, Result};

const XATTR: &std::ffi::CStr = c"com.apple.metadata:_kMDItemUserTags";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
pub struct Tag {
    pub name: String,
    /// Finder's label color: 0 none, 1 gray, 2 green, 3 purple, 4 blue, 5 yellow, 6 red, 7 orange.
    pub color: u8,
}

/// `"Name\nColor"` entries as Finder stores them; the color suffix is absent for colorless tags.
fn parse(entry: &str) -> Tag {
    match entry.rsplit_once('\n') {
        Some((name, c)) if c.len() == 1 => Tag { name: name.to_owned(), color: c.parse().unwrap_or(0) },
        _ => Tag { name: entry.to_owned(), color: 0 },
    }
}

/// The item's tags, without following a symlink.
pub fn read(path: &Path) -> Vec<Tag> {
    let Ok(cpath) = std::ffi::CString::new(path.as_os_str().as_encoded_bytes()) else { return vec![] };
    let get = |buf: *mut libc::c_void, len| unsafe {
        libc::getxattr(cpath.as_ptr(), XATTR.as_ptr(), buf, len, 0, libc::XATTR_NOFOLLOW)
    };
    let len = get(std::ptr::null_mut(), 0);
    if len <= 0 {
        return vec![];
    }
    let mut buf = vec![0u8; len as usize];
    if get(buf.as_mut_ptr().cast(), buf.len()) != len {
        return vec![];
    }
    let entries: Vec<String> = plist::from_bytes(&buf).unwrap_or_default();
    entries.iter().map(|e| parse(e)).collect()
}

/// Adds `name` to, or removes it from, each item's tags.
pub fn set(paths: &[std::path::PathBuf], name: &str, on: bool) -> Result<()> {
    for path in paths {
        let mut names: Vec<String> = read(path).into_iter().map(|t| t.name).filter(|n| n != name).collect();
        if on {
            names.push(name.to_owned());
        }
        let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
        let names: Vec<Retained<NSString>> = names.iter().map(|n| NSString::from_str(n)).collect();
        let value = NSArray::from_retained_slice(&names);
        unsafe { url.setResourceValue_forKey_error(Some(&value), NSURLTagNamesKey) }
            .map_err(|e| Error::Msg(e.localizedDescription().to_string()))?;
    }
    Ok(())
}

/// Every item carrying `name`, as Spotlight indexes them (what Finder's tag sidebar shows).
pub fn tagged(name: &str) -> Result<Vec<std::path::PathBuf>> {
    use std::os::unix::ffi::OsStrExt;
    // A quoted Spotlight string: escape the quote, backslash and wildcard.
    let quoted: String =
        name.chars().flat_map(|c| if matches!(c, '"' | '\\' | '*') { vec!['\\', c] } else { vec![c] }).collect();
    let out = std::process::Command::new("/usr/bin/mdfind")
        .arg("-0")
        .arg(format!("kMDItemUserTags == \"{quoted}\""))
        .output()?;
    if !out.status.success() {
        return Err(Error::Msg(String::from_utf8_lossy(&out.stderr).trim().to_owned()));
    }
    Ok(out
        .stdout
        .split(|&b| b == 0)
        .filter(|p| !p.is_empty())
        .map(|p| std::path::PathBuf::from(std::ffi::OsStr::from_bytes(p)))
        .collect())
}

/// Finder's standard tags (localized names), in label-color order Gray … Orange.
pub fn standard() -> Vec<Tag> {
    let labels = objc2_app_kit::NSWorkspace::sharedWorkspace().fileLabels();
    labels.iter().enumerate().skip(1).map(|(i, name)| Tag { name: name.to_string(), color: i as u8 }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_through_finder_metadata() {
        let d = tempfile::tempdir().unwrap();
        let f = d.path().join("a");
        std::fs::write(&f, "").unwrap();
        assert!(read(&f).is_empty());
        set(std::slice::from_ref(&f), "Ponder Test", true).unwrap();
        assert_eq!(read(&f), [Tag { name: "Ponder Test".into(), color: 0 }]);
        set(std::slice::from_ref(&f), "Ponder Test", false).unwrap();
        assert!(read(&f).is_empty());
    }

    #[test]
    fn parses_color_suffix() {
        assert_eq!(parse("Red\n6"), Tag { name: "Red".into(), color: 6 });
        assert_eq!(parse("Work"), Tag { name: "Work".into(), color: 0 });
    }
}
