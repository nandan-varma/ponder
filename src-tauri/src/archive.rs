//! Compress and extract with macOS's bundled libarchive (`bsdtar`): ZIP out; ZIP, tar, gzip,
//! bzip2, xz, 7z and more in. It keeps permissions and links, and by default refuses entries
//! that would land outside the destination (`..`, absolute paths, writes through links).

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use crate::error::{Error, Result};
use crate::fs::unique_path;

/// Suffixes stripped from an archive's name to name the folder it extracts into.
const SUFFIXES: &[&str] = &[
    ".tar.gz", ".tar.bz2", ".tar.xz", ".tgz", ".tbz2", ".txz", ".tar", ".zip", ".7z", ".gz", ".bz2", ".xz", ".rar",
    ".jar",
];

fn bsdtar(args: impl IntoIterator<Item = impl AsRef<std::ffi::OsStr>>) -> Result<()> {
    let out = Command::new("/usr/bin/tar").args(args).output()?;
    if out.status.success() {
        Ok(())
    } else {
        Err(Error::Msg(String::from_utf8_lossy(&out.stderr).trim().trim_start_matches("tar: ").to_owned()))
    }
}

/// Zips `paths` into `parent`: `name.zip` for one item, else `Archive.zip`.
pub fn compress(paths: &[PathBuf], parent: &Path) -> Result<PathBuf> {
    let name = match paths {
        [] => return Err(Error::Msg("Select files to compress".into())),
        [one] => one.file_name().ok_or_else(|| Error::Msg("Invalid file name".into()))?.to_string_lossy().into_owned(),
        _ => "Archive".into(),
    };
    let out = unique_path(parent, &format!("{}.zip", name.strip_suffix(".zip").unwrap_or(&name)));
    let mut args = vec!["-c".into(), "--format".into(), "zip".into(), "-f".into(), out.clone().into_os_string()];
    for p in paths {
        let (Some(dir), Some(file)) = (p.parent(), p.file_name()) else { continue };
        args.extend(["-C".into(), dir.into(), file.into()]);
    }
    bsdtar(args).inspect_err(|_| {
        let _ = fs::remove_file(&out);
    })?;
    Ok(out)
}

/// Extracts beside the archive into a new folder named after it.
pub fn extract(path: &Path) -> Result<PathBuf> {
    let parent = path.parent().ok_or_else(|| Error::Msg("Archive has no parent folder".into()))?;
    let name = path.file_name().ok_or_else(|| Error::Msg("Invalid archive name".into()))?.to_string_lossy();
    let lower = name.to_lowercase();
    let stem = SUFFIXES.iter().find_map(|s| lower.ends_with(s).then(|| &name[..name.len() - s.len()])).unwrap_or(&name);
    let dest = unique_path(parent, stem);
    fs::create_dir(&dest)?;
    let args = ["-x".as_ref(), "-f".as_ref(), path.as_os_str(), "-C".as_ref(), dest.as_os_str()];
    bsdtar(args).inspect_err(|_| {
        let _ = fs::remove_dir_all(&dest);
    })?;
    Ok(dest)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn round_trip_keeps_permissions_and_existing_destination() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("notes");
        fs::create_dir(&src).unwrap();
        let tool = src.join("tool");
        fs::write(&tool, "#!/bin/sh").unwrap();
        fs::set_permissions(&tool, fs::Permissions::from_mode(0o755)).unwrap();
        let zip = compress(std::slice::from_ref(&src), d.path()).unwrap();
        assert_eq!(zip.file_name().unwrap(), "notes.zip");
        let out = extract(&zip).unwrap();
        assert_eq!(out.file_name().unwrap(), "notes 2");
        assert_eq!(fs::metadata(out.join("notes/tool")).unwrap().permissions().mode() & 0o777, 0o755);
    }

    #[test]
    fn rejects_parent_traversal_without_leaving_output() {
        let d = tempfile::tempdir().unwrap();
        let path = d.path().join("bad.zip");
        let mut writer = zip::ZipWriter::new(fs::File::create(&path).unwrap());
        let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        writer.start_file("../escape", opts).unwrap();
        writer.finish().unwrap();
        assert!(extract(&path).is_err());
        assert!(!d.path().join("bad").exists());
        assert!(!d.path().parent().unwrap().join("escape").exists());
    }
}
