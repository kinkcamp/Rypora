use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use rp_domain::{DocumentMetadata, SaveResult};
use rp_file_service::document_metadata;
use serde::Serialize;

pub const CHUNK_BYTES: usize = 256 * 1024;
static NEXT_TOKEN: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadBeginDto {
    pub token: String,
    pub path: String,
    pub size: u64,
    pub modified_at_ms: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadChunkDto {
    pub content: String,
    pub next_offset: usize,
    pub done: bool,
}

struct ReadSession {
    content: String,
}

struct WriteSession {
    file: File,
    temporary_path: PathBuf,
    target: PathBuf,
    permissions: Option<fs::Permissions>,
}

#[derive(Default)]
pub struct TransferStore {
    reads: Mutex<HashMap<String, ReadSession>>,
    writes: Mutex<HashMap<String, WriteSession>>,
}

fn token(prefix: &str) -> String {
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    format!(
        "{prefix}:{}:{timestamp}:{}",
        std::process::id(),
        NEXT_TOKEN.fetch_add(1, Ordering::Relaxed)
    )
}

fn metadata_dto(metadata: &DocumentMetadata) -> ReadBeginDto {
    ReadBeginDto {
        token: String::new(),
        path: metadata.path.clone(),
        size: metadata.size,
        modified_at_ms: metadata.modified_at_ms,
    }
}

impl TransferStore {
    pub fn begin_read(&self, path: impl AsRef<Path>) -> Result<ReadBeginDto, String> {
        let path = path.as_ref();
        let bytes = fs::read(path).map_err(|error| error.to_string())?;
        let content =
            String::from_utf8(bytes).map_err(|_| "document is not valid UTF-8".to_owned())?;
        let metadata = document_metadata(path).map_err(|error| error.to_string())?;
        let mut dto = metadata_dto(&metadata);
        let key = token("read");
        dto.token = key.clone();
        self.reads
            .lock()
            .unwrap()
            .insert(key, ReadSession { content });
        Ok(dto)
    }

    pub fn read_chunk(&self, token: &str, offset: usize) -> Result<ReadChunkDto, String> {
        let reads = self.reads.lock().unwrap();
        let session = reads
            .get(token)
            .ok_or_else(|| "read session not found".to_owned())?;
        let content = session.content.as_str();
        let mut start = offset.min(content.len());
        while !content.is_char_boundary(start) {
            start -= 1;
        }
        let mut end = (start + CHUNK_BYTES).min(content.len());
        while !content.is_char_boundary(end) {
            end -= 1;
        }
        if end == start && start < content.len() {
            end = content.len();
        }
        Ok(ReadChunkDto {
            content: content[start..end].to_owned(),
            next_offset: end,
            done: end >= content.len(),
        })
    }

    pub fn end_read(&self, token: &str) {
        self.reads.lock().unwrap().remove(token);
    }

    pub fn begin_write(&self, path: impl AsRef<Path>) -> Result<String, String> {
        let path = path.as_ref();
        let parent = path
            .parent()
            .filter(|parent| !parent.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        if path.file_name().is_none() {
            return Err("destination has no file name".to_owned());
        }
        let permissions = match fs::metadata(path) {
            Ok(metadata) => {
                if metadata.permissions().readonly() {
                    return Err("destination is read-only".to_owned());
                }
                Some(metadata.permissions())
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => return Err(error.to_string()),
        };
        if fs::symlink_metadata(path)
            .map(|metadata| metadata.file_type().is_symlink())
            .unwrap_or(false)
        {
            return Err("destination is a symbolic link".to_owned());
        }
        let key = token("write");
        let temporary_path = parent.join(format!(".rypora-{}.tmp", key.replace(':', "-")));
        let file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary_path)
            .map_err(|error| error.to_string())?;
        self.writes.lock().unwrap().insert(
            key.clone(),
            WriteSession {
                file,
                temporary_path,
                target: path.to_path_buf(),
                permissions,
            },
        );
        Ok(key)
    }

    pub fn write_chunk(&self, token: &str, content: &str) -> Result<(), String> {
        let mut writes = self.writes.lock().unwrap();
        let session = writes
            .get_mut(token)
            .ok_or_else(|| "write session not found".to_owned())?;
        session
            .file
            .write_all(content.as_bytes())
            .map_err(|error| error.to_string())
    }

    pub fn commit_write(&self, token: &str) -> Result<SaveResult, String> {
        let mut writes = self.writes.lock().unwrap();
        let session = writes
            .remove(token)
            .ok_or_else(|| "write session not found".to_owned())?;
        session.file.sync_all().map_err(|error| error.to_string())?;
        if let Some(permissions) = session.permissions {
            fs::set_permissions(&session.temporary_path, permissions)
                .map_err(|error| error.to_string())?;
        }
        drop(session.file);
        fs::rename(&session.temporary_path, &session.target).map_err(|error| error.to_string())?;
        if let Some(parent) = session.target.parent() {
            if let Ok(directory) = File::open(parent) {
                let _ = directory.sync_all();
            }
        }
        let metadata = document_metadata(&session.target).map_err(|error| error.to_string())?;
        Ok(SaveResult {
            path: metadata.path.clone(),
            bytes_written: metadata.size,
            metadata,
        })
    }

    pub fn abort_write(&self, token: &str) {
        if let Some(session) = self.writes.lock().unwrap().remove(token) {
            drop(session.file);
            let _ = fs::remove_file(session.temporary_path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chunked_read_write_round_trips_unicode_and_large_content() {
        let store = TransferStore::default();
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("源文件.md");
        let mut content = String::from("# 标题\n\n");
        while content.len() < CHUNK_BYTES * 2 {
            content.push_str("中文😀段落内容\n");
        }
        fs::write(&source, &content).unwrap();

        let read = store.begin_read(&source).unwrap();
        let mut loaded = String::new();
        let mut offset = 0;
        loop {
            let chunk = store.read_chunk(&read.token, offset).unwrap();
            loaded.push_str(&chunk.content);
            offset = chunk.next_offset;
            if chunk.done {
                break;
            }
        }
        store.end_read(&read.token);
        assert_eq!(loaded, content);

        let target = temp.path().join("目标文件.md");
        let write = store.begin_write(&target).unwrap();
        for chunk in content.chars().collect::<Vec<_>>().chunks(65_536) {
            let piece: String = chunk.iter().collect();
            store.write_chunk(&write, &piece).unwrap();
        }
        let saved = store.commit_write(&write).unwrap();
        assert_eq!(saved.bytes_written, content.len() as u64);
        assert_eq!(fs::read_to_string(&target).unwrap(), content);
    }

    #[test]
    fn abort_write_removes_temporary_file() {
        let store = TransferStore::default();
        let temp = tempfile::tempdir().unwrap();
        let target = temp.path().join("aborted.md");
        let write = store.begin_write(&target).unwrap();
        store.write_chunk(&write, "partial").unwrap();
        store.abort_write(&write);
        assert!(!target.exists());
        assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 0);
    }
}
