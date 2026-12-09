use std::fs;
use std::io;
use std::path::Path;

use rp_domain::{DocumentSnapshot, RecoveryEntry};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::document::atomic_write;
use crate::error::FileServiceError;

const RECOVERY_VERSION: u32 = 1;

#[derive(Debug, Serialize, Deserialize)]
struct RecoveryManifest {
    version: u32,
    key: String,
    /// The source snapshot with `content` empty; the body is a separate file.
    snapshot: DocumentSnapshot,
    body_file: String,
    /// SHA-256 of the body file, used to reject mismatched crash remnants.
    content_hash: String,
}

/// Persist a recovery body and a JSON manifest under a SHA-256 key hash.
///
/// The key is data only and is never interpreted as a path. The manifest stores
/// snapshot metadata with an empty content field; exact UTF-8 source (including
/// any BOM and original newlines) lives in the companion body file.
pub fn save_recovery(
    directory: impl AsRef<Path>,
    key: &str,
    snapshot: &DocumentSnapshot,
) -> Result<(), FileServiceError> {
    let directory = directory.as_ref();
    fs::create_dir_all(directory).map_err(|error| FileServiceError::io(directory, error))?;
    let hash = key_hash(key);
    let body_file = format!("{hash}.md");
    let body_path = directory.join(&body_file);
    atomic_write(&body_path, &snapshot.content)?;

    let mut stored_snapshot = snapshot.clone();
    stored_snapshot.content.clear();
    let manifest = RecoveryManifest {
        version: RECOVERY_VERSION,
        key: key.to_owned(),
        snapshot: stored_snapshot,
        body_file,
        content_hash: content_hash(&snapshot.content),
    };
    let json = serde_json::to_string_pretty(&manifest)
        .map_err(|error| FileServiceError::json(directory, error))?;
    atomic_write(directory.join(format!("{hash}.json")), &json).map(|_| ())
}

/// List valid recovery records, skipping damaged or incomplete files.
pub fn list_recovery(directory: impl AsRef<Path>) -> Result<Vec<RecoveryEntry>, FileServiceError> {
    let directory = directory.as_ref();
    let iterator = match fs::read_dir(directory) {
        Ok(iterator) => iterator,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(FileServiceError::io(directory, error)),
    };
    let mut entries = Vec::new();

    for entry in iterator {
        let entry = match entry {
            Ok(entry) => entry,
            Err(_) => continue,
        };
        let path = entry.path();
        if path.extension().is_none_or(|extension| extension != "json") {
            continue;
        }
        let Some(record) = read_recovery(directory, &path) else {
            continue;
        };
        entries.push(record);
    }
    entries.sort_by(|left, right| {
        left.key
            .cmp(&right.key)
            .then_with(|| left.snapshot.path.cmp(&right.snapshot.path))
    });
    Ok(entries)
}

/// Delete both files for a key. Returns false when no manifest existed.
pub fn delete_recovery(directory: impl AsRef<Path>, key: &str) -> Result<bool, FileServiceError> {
    let directory = directory.as_ref();
    let hash = key_hash(key);
    let manifest_path = directory.join(format!("{hash}.json"));
    let body_path = directory.join(format!("{hash}.md"));
    let existed = match fs::remove_file(&manifest_path) {
        Ok(()) => true,
        Err(error) if error.kind() == io::ErrorKind::NotFound => false,
        Err(error) => return Err(FileServiceError::io(manifest_path, error)),
    };
    match fs::remove_file(&body_path) {
        Ok(()) => {}
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(FileServiceError::io(body_path, error)),
    }
    Ok(existed)
}

fn read_recovery(directory: &Path, manifest_path: &Path) -> Option<RecoveryEntry> {
    let json = fs::read_to_string(manifest_path).ok()?;
    let manifest: RecoveryManifest = serde_json::from_str(&json).ok()?;
    let expected_hash = key_hash(&manifest.key);
    let expected_body = format!("{expected_hash}.md");
    if manifest.version != RECOVERY_VERSION
        || manifest_path.file_stem().and_then(|stem| stem.to_str()) != Some(&expected_hash)
        || manifest.body_file != expected_body
        || !manifest.snapshot.content.is_empty()
    {
        return None;
    }

    let mut snapshot = manifest.snapshot;
    let body = fs::read_to_string(directory.join(manifest.body_file)).ok()?;
    if content_hash(&body) != manifest.content_hash {
        return None;
    }
    snapshot.content = body;
    Some(RecoveryEntry {
        key: manifest.key,
        snapshot,
    })
}

fn content_hash(content: &str) -> String {
    format!("{:x}", Sha256::digest(content.as_bytes()))
}

fn key_hash(key: &str) -> String {
    format!("{:x}", Sha256::digest(key.as_bytes()))
}
