//! Data for the preview pane beyond plain text: raw bytes for a hex view and archive listings.

use std::fs::File;
use std::io::{BufReader, Read};
use std::path::Path;

use serde::Serialize;

use crate::error::{Error, Result};

/// Archives list at most this many entries; `ArchiveListing::truncated` says when more exist.
const MAX_ENTRIES: usize = 1000;

#[derive(Debug, Serialize, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ArchiveEntry {
    pub name: String,
    pub size: u64,
    pub is_dir: bool,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ArchiveListing {
    pub entries: Vec<ArchiveEntry>,
    pub truncated: bool,
}

/// The first `max` bytes of a file.
pub fn read_bytes(path: &Path, max: usize) -> Result<Vec<u8>> {
    crate::fs::regular(path, &std::fs::metadata(path)?)?;
    let max = max.min(crate::fs::PREVIEW_MAX);
    let mut buf = Vec::with_capacity(max.min(64 * 1024));
    File::open(path)?.take(max as u64).read_to_end(&mut buf)?;
    Ok(buf)
}

/// Lists a zip (incl. jar/whl/…) or tar(.gz) archive without extracting it.
pub fn list_archive(path: &Path) -> Result<ArchiveListing> {
    let name = path.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
    crate::fs::regular(path, &std::fs::metadata(path)?)?;
    let file = BufReader::new(File::open(path)?);
    if name.ends_with(".tar") {
        list_tar(file)
    } else if name.ends_with(".tar.gz") || name.ends_with(".tgz") {
        list_tar(flate2::bufread::GzDecoder::new(file))
    } else {
        list_zip(file)
    }
}

fn list_zip(file: BufReader<File>) -> Result<ArchiveListing> {
    let mut zip = zip::ZipArchive::new(file).map_err(|e| Error::Msg(e.to_string()))?;
    let mut entries = Vec::new();
    for i in 0..zip.len().min(MAX_ENTRIES) {
        // Metadata only: the central directory is read without inflating anything.
        let f = zip.by_index_raw(i).map_err(|e| Error::Msg(e.to_string()))?;
        let name = f.name().map_err(|e| Error::Msg(e.to_string()))?.into_owned();
        entries.push(ArchiveEntry { name, size: f.size(), is_dir: f.is_dir() });
    }
    Ok(ArchiveListing { truncated: zip.len() > MAX_ENTRIES, entries })
}

fn list_tar(r: impl Read) -> Result<ArchiveListing> {
    let mut tar = tar::Archive::new(r);
    let mut entries = Vec::new();
    for e in tar.entries()? {
        if entries.len() == MAX_ENTRIES {
            return Ok(ArchiveListing { entries, truncated: true });
        }
        let e = e?;
        let h = e.header();
        entries.push(ArchiveEntry {
            name: e.path()?.to_string_lossy().into_owned(),
            size: h.size()?,
            is_dir: h.entry_type().is_dir(),
        });
    }
    Ok(ArchiveListing { entries, truncated: false })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn lists_zip_and_tgz() {
        let d = tempfile::tempdir().unwrap();
        let zp = d.path().join("a.zip");
        let mut z = zip::ZipWriter::new(File::create(&zp).unwrap());
        let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        z.add_directory("dir/", opts).unwrap();
        z.start_file("dir/x.txt", opts).unwrap();
        z.write_all(b"hello").unwrap();
        z.finish().unwrap();
        let l = list_archive(&zp).unwrap();
        assert_eq!(
            l.entries,
            [
                ArchiveEntry { name: "dir/".into(), size: 0, is_dir: true },
                ArchiveEntry { name: "dir/x.txt".into(), size: 5, is_dir: false }
            ]
        );

        let tp = d.path().join("a.tgz");
        let gz = flate2::write::GzEncoder::new(File::create(&tp).unwrap(), flate2::Compression::fast());
        let mut t = tar::Builder::new(gz);
        let mut h = tar::Header::new_gnu();
        h.set_size(3);
        h.set_cksum();
        t.append_data(&mut h, "y.txt", &b"abc"[..]).unwrap();
        t.into_inner().unwrap().finish().unwrap();
        let l = list_archive(&tp).unwrap();
        assert_eq!(l.entries, [ArchiveEntry { name: "y.txt".into(), size: 3, is_dir: false }]);
        assert!(!l.truncated);
    }

    #[test]
    fn reads_leading_bytes() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("b");
        std::fs::write(&p, [1u8, 2, 3, 4]).unwrap();
        assert_eq!(read_bytes(&p, 2).unwrap(), [1, 2]);
    }
}
