use std::fs::{self, File, OpenOptions};
use std::io::{self, BufReader, BufWriter};
use std::path::{Component, Path, PathBuf};

use crate::error::{Error, Result};

fn unique_path(parent: &Path, name: &str, extension: &str) -> PathBuf {
    let candidate = parent.join(format!("{name}{extension}"));
    if !candidate.exists() {
        return candidate;
    }
    for n in 2.. {
        let candidate = parent.join(format!("{name} {n}{extension}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    unreachable!()
}

fn zip_error(e: zip::result::ZipError) -> Error {
    Error::Msg(e.to_string())
}

pub fn compress(paths: &[PathBuf], parent: &Path) -> Result<PathBuf> {
    if paths.is_empty() {
        return Err(Error::Msg("Select files to compress".into()));
    }
    let name = if paths.len() == 1 {
        paths[0].file_name().ok_or_else(|| Error::Msg("Invalid file name".into()))?.to_string_lossy().into_owned()
    } else {
        "Archive".into()
    };
    let name = name.strip_suffix(".zip").unwrap_or(&name);
    let out = unique_path(parent, name, ".zip");
    let file = OpenOptions::new().write(true).create_new(true).open(&out)?;
    let result = (|| {
        let mut writer = zip::ZipWriter::new(BufWriter::new(file));
        for path in paths {
            let root = path.file_name().ok_or_else(|| Error::Msg("Invalid file name".into()))?;
            add_path(&mut writer, path, Path::new(root))?;
        }
        writer.finish().map_err(zip_error)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&out);
    }
    result.map(|_| out)
}

fn add_path(writer: &mut zip::ZipWriter<BufWriter<File>>, path: &Path, relative: &Path) -> Result<()> {
    let meta = fs::symlink_metadata(path)?;
    if meta.file_type().is_symlink() {
        return Err(Error::Msg(format!("Cannot archive symbolic link: {}", path.display())));
    }
    let name = relative.to_string_lossy().replace('\\', "/");
    use std::os::unix::fs::PermissionsExt;
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .unix_permissions(meta.permissions().mode() & 0o777);
    if meta.is_dir() {
        writer.add_directory(format!("{name}/"), options).map_err(zip_error)?;
        for child in fs::read_dir(path)? {
            let child = child?;
            // Links and special files inside a folder are skipped (extraction refuses links
            // anyway); only a directly selected one is an error.
            let kind = child.file_type()?;
            if !(kind.is_dir() || kind.is_file()) {
                continue;
            }
            add_path(writer, &child.path(), &relative.join(child.file_name()))?;
        }
    } else if meta.is_file() {
        writer.start_file(name, options).map_err(zip_error)?;
        io::copy(&mut BufReader::new(File::open(path)?), writer)?;
    } else {
        return Err(Error::Msg(format!("Cannot archive special file: {}", path.display())));
    }
    Ok(())
}

pub fn extract(path: &Path) -> Result<PathBuf> {
    let file = File::open(path)?;
    let mut archive = zip::ZipArchive::new(BufReader::new(file)).map_err(zip_error)?;
    // Check the complete archive before creating output. In particular, ZIP names must
    // not escape the destination and Unix links must not be followed or recreated.
    for i in 0..archive.len() {
        let entry = archive.by_index(i).map_err(zip_error)?;
        let safe = entry.enclosed_name().ok_or_else(|| Error::Msg(format!("Unsafe archive path: {}", entry.name())))?;
        if safe.components().any(|c| !matches!(c, Component::Normal(_))) {
            return Err(Error::Msg(format!("Unsafe archive path: {}", entry.name())));
        }
        if entry.unix_mode().is_some_and(|mode| mode & 0o170000 == 0o120000) {
            return Err(Error::Msg(format!("Archive contains symbolic link: {}", entry.name())));
        }
    }
    let parent = path.parent().ok_or_else(|| Error::Msg("Archive has no parent folder".into()))?;
    let stem = path.file_stem().ok_or_else(|| Error::Msg("Invalid archive name".into()))?.to_string_lossy();
    let dest = unique_path(parent, &stem, "");
    fs::create_dir(&dest)?;
    let result = (|| {
        use std::os::unix::fs::PermissionsExt;
        // Folder modes are applied last: a read-only folder would refuse its own children.
        let mut dir_modes = Vec::new();
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).map_err(zip_error)?;
            let relative = entry.enclosed_name().ok_or_else(|| Error::Msg("Unsafe archive path".into()))?;
            let target = dest.join(relative);
            // Only rwx bits: setuid/setgid from an untrusted archive are dropped.
            let mode = entry.unix_mode().map(|m| m & 0o777);
            if entry.is_dir() {
                fs::create_dir_all(&target)?;
                dir_modes.extend(mode.map(|m| (target, m)));
            } else {
                if let Some(parent) = target.parent() {
                    fs::create_dir_all(parent)?;
                }
                let mut output = OpenOptions::new().write(true).create_new(true).open(&target)?;
                io::copy(&mut entry, &mut output)?;
                if let Some(m) = mode {
                    output.set_permissions(fs::Permissions::from_mode(m))?;
                }
            }
        }
        for (dir, m) in dir_modes.into_iter().rev() {
            fs::set_permissions(dir, fs::Permissions::from_mode(m))?;
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&dest);
    }
    result.map(|_| dest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_and_keep_existing_destination() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("notes");
        fs::create_dir(&source).unwrap();
        fs::write(source.join("a.txt"), "hello").unwrap();
        let archive = compress(&[source], dir.path()).unwrap();
        let extracted = extract(&archive).unwrap();
        assert_eq!(extracted.file_name().unwrap(), "notes 2");
        assert_eq!(fs::read_to_string(extracted.join("notes/a.txt")).unwrap(), "hello");
    }

    #[test]
    fn round_trip_keeps_unix_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("bin");
        fs::create_dir(&src).unwrap();
        let tool = src.join("tool");
        fs::write(&tool, "#!/bin/sh").unwrap();
        fs::set_permissions(&tool, fs::Permissions::from_mode(0o755)).unwrap();
        let zip = compress(std::slice::from_ref(&src), d.path()).unwrap();
        let out = extract(&zip).unwrap();
        let mode = fs::metadata(out.join("bin/tool")).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o755);
    }

    #[test]
    fn skips_links_inside_folders() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("src");
        fs::create_dir(&src).unwrap();
        fs::write(src.join("a"), "a").unwrap();
        std::os::unix::fs::symlink(src.join("a"), src.join("link")).unwrap();
        let zip = compress(std::slice::from_ref(&src), d.path()).unwrap();
        fs::remove_dir_all(&src).unwrap();
        let out = extract(&zip).unwrap();
        assert_eq!(fs::read_to_string(out.join("src/a")).unwrap(), "a");
        assert!(fs::symlink_metadata(out.join("src/link")).is_err());
    }

    #[test]
    fn rejects_parent_traversal_without_creating_output() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("bad.zip");
        let mut writer = zip::ZipWriter::new(File::create(&path).unwrap());
        writer.start_file("../escape", zip::write::SimpleFileOptions::default()).unwrap();
        writer.finish().unwrap();
        assert!(extract(&path).is_err());
        assert!(!dir.path().join("bad").exists());
    }
}
