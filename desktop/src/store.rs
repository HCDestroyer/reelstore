//! Downloaded files, addressed by their sha256: the same file is never stored twice. A file is written to a temporary
//! name and renamed when complete, so a crash never leaves a partial file that looks valid (mirrors `MediaStore.kt`).
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

pub struct MediaStore {
    dir: PathBuf,
    tmp: PathBuf,
}

pub fn is_hash(name: &str) -> bool {
    name.len() == 64 && name.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub fn sha256_of(reader: &mut impl Read) -> io::Result<String> {
    let mut digest = Sha256::new();
    let mut buffer = vec![0u8; 64 * 1024];
    loop {
        let n = reader.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        digest.update(&buffer[..n]);
    }
    Ok(digest.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

impl MediaStore {
    pub fn open(root: &Path) -> io::Result<Self> {
        let dir = root.join("media");
        let tmp = root.join("tmp");
        fs::create_dir_all(&dir)?;
        fs::create_dir_all(&tmp)?;
        // Leftovers of an interrupted download.
        for entry in fs::read_dir(&tmp)?.flatten() {
            let _ = fs::remove_file(entry.path());
        }
        Ok(Self { dir, tmp })
    }

    pub fn file(&self, sha256: &str) -> PathBuf {
        self.dir.join(sha256)
    }

    /// The sha256 of every file stored on the device.
    pub fn stored(&self) -> HashSet<String> {
        fs::read_dir(&self.dir)
            .map(|rd| rd.flatten().filter(|e| e.path().is_file()).filter_map(|e| e.file_name().into_string().ok()).filter(|n| is_hash(n)).collect())
            .unwrap_or_default()
    }

    pub fn new_temp(&self) -> PathBuf {
        let n = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        self.tmp.join(format!("download-{}-{n}.part", std::process::id()))
    }

    /// Moves a finished temporary file into place.
    pub fn commit(&self, temp: &Path, sha256: &str) -> io::Result<()> {
        let target = self.file(sha256);
        // Windows cannot rename over an existing file; the content is identical anyway (same hash).
        if target.exists() {
            let _ = fs::remove_file(temp);
            return Ok(());
        }
        fs::rename(temp, &target).inspect_err(|_| {
            let _ = fs::remove_file(temp);
        })
    }

    /// Deletes everything not in `keep`. Called only after the new content is in place.
    pub fn prune(&self, keep: &HashSet<String>) -> usize {
        let mut removed = 0;
        if let Ok(rd) = fs::read_dir(&self.dir) {
            for entry in rd.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if !keep.contains(&name) && fs::remove_file(entry.path()).is_ok() {
                    removed += 1;
                }
            }
        }
        removed
    }

    pub fn clear(&self) -> usize {
        self.prune(&HashSet::new())
    }

    pub fn total_bytes(&self) -> u64 {
        fs::read_dir(&self.dir).map(|rd| rd.flatten().filter_map(|e| e.metadata().ok()).map(|m| m.len()).sum()).unwrap_or(0)
    }
}
