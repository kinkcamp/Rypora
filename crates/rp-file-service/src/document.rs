use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::UNIX_EPOCH;

use rp_domain::{DocumentMetadata, DocumentSnapshot, NewlineStyle, SaveResult};

use crate::error::{path_string, FileServiceError};

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Read a document as strict UTF-8.
///
/// The BOM is retained as U+FEFF in `content` and reported by `has_bom`.
/// Original LF, CRLF, CR, mixed endings, and the presence or absence of a
/// trailing newline are preserved exactly.
pub fn read_document(path: impl AsRef<Path>) -> Result<DocumentSnapshot, FileServiceError> {
    let path = path.as_ref();
    let bytes = fs::read(path).map_err(|error| FileServiceError::io(path, error))?;
    let content = String::from_utf8(bytes).map_err(|_| FileServiceError::InvalidUtf8 {
        path: path.to_path_buf(),
    })?;
    let metadata = document_metadata(path)?;
    let has_bom = content.starts_with('\u{feff}');
    let newline_style = detect_newline_style(&content);

    Ok(DocumentSnapshot {
        path: path_string(path),
        content,
        has_bom,
        newline_style,
        metadata,
    })
}

/// Read metadata afresh; no metadata is cached between calls.
pub fn document_metadata(path: impl AsRef<Path>) -> Result<DocumentMetadata, FileServiceError> {
    let path = path.as_ref();
    let metadata = fs::metadata(path).map_err(|error| FileServiceError::io(path, error))?;
    Ok(metadata_from(path, &metadata))
}

/// Atomically replace `path` with the exact UTF-8 bytes of `content`.
///
/// A uniquely named temporary file is created in the destination directory,
/// written and synced, then renamed over the destination. Existing permissions
/// are retained. Before a successful rename, every error removes the temporary
/// file and leaves the destination untouched. BOMs and newlines are not altered.
pub fn atomic_write(path: impl AsRef<Path>, content: &str) -> Result<SaveResult, FileServiceError> {
    let path = path.as_ref();
    let parent = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    if path.file_name().is_none() {
        return Err(FileServiceError::io(
            path,
            io::Error::new(io::ErrorKind::InvalidInput, "destination has no file name"),
        ));
    }

    let original_permissions = match fs::metadata(path) {
        Ok(metadata) => Some(metadata.permissions()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => None,
        Err(error) => return Err(FileServiceError::io(path, error)),
    };
    if let Some(permissions) = original_permissions.as_ref() {
        if permissions.readonly() {
            return Err(FileServiceError::io(
                path,
                io::Error::new(io::ErrorKind::PermissionDenied, "destination is read-only"),
            ));
        }
    }
    if fs::symlink_metadata(path)
        .map(|metadata| metadata.file_type().is_symlink())
        .unwrap_or(false)
    {
        return Err(FileServiceError::io(
            path,
            io::Error::new(
                io::ErrorKind::InvalidInput,
                "destination is a symbolic link",
            ),
        ));
    }
    let (temporary_path, mut file) = create_temporary_file(parent, path)?;
    let mut temporary = TemporaryFile::new(temporary_path);

    file.write_all(content.as_bytes())
        .map_err(|error| FileServiceError::io(&temporary.path, error))?;
    if let Some(permissions) = original_permissions {
        fs::set_permissions(&temporary.path, permissions)
            .map_err(|error| FileServiceError::io(&temporary.path, error))?;
    }
    file.sync_all()
        .map_err(|error| FileServiceError::io(&temporary.path, error))?;

    let temporary_metadata = fs::metadata(&temporary.path)
        .map_err(|error| FileServiceError::io(&temporary.path, error))?;
    let metadata = metadata_from(path, &temporary_metadata);
    drop(file);
    fs::rename(&temporary.path, path).map_err(|error| FileServiceError::io(path, error))?;
    temporary.keep();
    if let Ok(directory) = File::open(parent) {
        let _ = directory.sync_all();
    }

    Ok(SaveResult {
        path: path_string(path),
        bytes_written: content.len() as u64,
        metadata,
    })
}

fn metadata_from(path: &Path, metadata: &fs::Metadata) -> DocumentMetadata {
    let modified_at_ms = metadata
        .modified()
        .ok()
        .and_then(|modified| modified.duration_since(UNIX_EPOCH).ok())
        .and_then(|duration| u64::try_from(duration.as_millis()).ok());
    DocumentMetadata {
        path: path_string(path),
        size: metadata.len(),
        modified_at_ms,
        read_only: metadata.permissions().readonly(),
    }
}

fn detect_newline_style(content: &str) -> NewlineStyle {
    let bytes = content.as_bytes();
    let mut index = 0;
    let mut has_lf = false;
    let mut has_crlf = false;
    let mut has_cr = false;
    while index < bytes.len() {
        match bytes[index] {
            b'\r' if bytes.get(index + 1) == Some(&b'\n') => {
                has_crlf = true;
                index += 2;
            }
            b'\r' => {
                has_cr = true;
                index += 1;
            }
            b'\n' => {
                has_lf = true;
                index += 1;
            }
            _ => index += 1,
        }
    }
    match (has_lf, has_crlf, has_cr) {
        (false, false, false) => NewlineStyle::None,
        (true, false, false) => NewlineStyle::Lf,
        (false, true, false) => NewlineStyle::Crlf,
        (false, false, true) => NewlineStyle::Cr,
        _ => NewlineStyle::Mixed,
    }
}

fn create_temporary_file(
    parent: &Path,
    destination: &Path,
) -> Result<(PathBuf, File), FileServiceError> {
    use sha2::{Digest, Sha256};

    let digest = Sha256::digest(destination.as_os_str().as_encoded_bytes());
    for _ in 0..128 {
        let counter = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let temporary_path = parent.join(format!(
            ".rypora-{:x}-{}-{counter}.tmp",
            digest,
            std::process::id()
        ));
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary_path)
        {
            Ok(file) => return Ok((temporary_path, file)),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(FileServiceError::io(temporary_path, error)),
        }
    }
    Err(FileServiceError::io(
        parent,
        io::Error::new(
            io::ErrorKind::AlreadyExists,
            "temporary file name collision",
        ),
    ))
}

struct TemporaryFile {
    path: PathBuf,
    keep: bool,
}

impl TemporaryFile {
    fn new(path: PathBuf) -> Self {
        Self { path, keep: false }
    }

    fn keep(&mut self) {
        self.keep = true;
    }
}

impl Drop for TemporaryFile {
    fn drop(&mut self) {
        if !self.keep {
            let _ = fs::remove_file(&self.path);
        }
    }
}
