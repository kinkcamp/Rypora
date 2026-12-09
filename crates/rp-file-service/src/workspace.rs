use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use rp_domain::{WorkspaceEntry, WorkspaceEntryKind};

use crate::error::{path_string, FileServiceError};

/// List visible directories and Markdown files below `root`.
///
/// `max_depth` counts directory levels below the root; zero returns no entries.
/// Traversal never follows symlinks, and skips hidden directories (including
/// `.git`) and `.md`/`.markdown` files in unreadable subdirectories. Entries are
/// sorted by their serialized paths for deterministic results.
pub fn list_workspace(
    root: impl AsRef<Path>,
    max_depth: usize,
) -> Result<Vec<WorkspaceEntry>, FileServiceError> {
    let root = root.as_ref();
    fs::read_dir(root).map_err(|error| FileServiceError::io(root, error))?;
    if max_depth == 0 {
        return Ok(Vec::new());
    }

    let mut entries = Vec::new();
    visit_directory(root, root, 1, max_depth, &mut entries)?;
    entries.sort_by(|left, right| {
        left.path
            .cmp(&right.path)
            .then_with(|| left.name.cmp(&right.name))
    });
    Ok(entries)
}

fn visit_directory(
    root: &Path,
    directory: &Path,
    depth: usize,
    max_depth: usize,
    entries: &mut Vec<WorkspaceEntry>,
) -> Result<(), FileServiceError> {
    let iterator = match fs::read_dir(directory) {
        Ok(iterator) => iterator,
        Err(error) if error.kind() == io::ErrorKind::PermissionDenied && directory != root => {
            return Ok(());
        }
        Err(error) => return Err(FileServiceError::io(directory, error)),
    };

    for entry in iterator {
        let entry = match entry {
            Ok(entry) => entry,
            Err(_) => continue,
        };
        let name = entry.file_name();
        if name.to_string_lossy().starts_with('.') {
            continue;
        }
        let file_type = match entry.file_type() {
            Ok(file_type) => file_type,
            Err(_) => continue,
        };
        let path: PathBuf = entry.path();
        if file_type.is_dir() {
            entries.push(WorkspaceEntry {
                path: path_string(&path),
                name: name.to_string_lossy().into_owned(),
                kind: WorkspaceEntryKind::Directory,
            });
            if depth < max_depth {
                visit_directory(root, &path, depth + 1, max_depth, entries)?;
            }
        } else if file_type.is_file() && is_markdown(&path) {
            entries.push(WorkspaceEntry {
                path: path_string(&path),
                name: name.to_string_lossy().into_owned(),
                kind: WorkspaceEntryKind::File,
            });
        }
    }
    Ok(())
}

fn is_markdown(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            extension.eq_ignore_ascii_case("md") || extension.eq_ignore_ascii_case("markdown")
        })
}
