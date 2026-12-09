use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

use crate::render_sessions::{RenderStore, RenderSummary};
use crate::transfers::{ReadBeginDto, ReadChunkDto, TransferStore};
use rp_domain::{DocumentMetadata, DocumentSnapshot, RecoveryEntry, SaveResult};
use rp_file_service::{
    atomic_write, delete_recovery as delete_recovery_file, document_metadata as read_metadata,
    list_recovery as read_recoveries, read_document as read_document_file,
    save_recovery as write_recovery, FileServiceError,
};
use tauri::{AppHandle, Manager};

static ALLOW_CLOSE: AtomicBool = AtomicBool::new(false);

fn recovery_directory(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|directory| directory.join("recovery"))
        .map_err(|error| format!("无法定位恢复数据目录：{error}"))
}

fn service_error(error: FileServiceError) -> String {
    error.to_string()
}

#[tauri::command]
pub fn read_document(path: String) -> Result<DocumentSnapshot, String> {
    read_document_file(path).map_err(service_error)
}

#[tauri::command]
pub fn write_document(path: String, content: String) -> Result<SaveResult, String> {
    atomic_write(path, &content).map_err(service_error)
}

#[tauri::command]
pub fn document_metadata(path: String) -> Result<DocumentMetadata, String> {
    read_metadata(path).map_err(service_error)
}

#[tauri::command]
pub fn list_recovery(app: AppHandle) -> Result<Vec<RecoveryEntry>, String> {
    let directory = recovery_directory(&app)?;
    read_recoveries(directory).map_err(service_error)
}

#[tauri::command]
pub fn save_recovery(app: AppHandle, snapshot: RecoveryEntry) -> Result<(), String> {
    let directory = recovery_directory(&app)?;
    write_recovery(directory, &snapshot.key, &snapshot.snapshot).map_err(service_error)
}

#[tauri::command]
pub fn delete_recovery(app: AppHandle, id: String) -> Result<(), String> {
    let directory = recovery_directory(&app)?;
    delete_recovery_file(directory, &id)
        .map(|_| ())
        .map_err(service_error)
}

#[tauri::command]
pub fn allow_close() {
    ALLOW_CLOSE.store(true, Ordering::SeqCst);
}

pub fn close_allowed() -> bool {
    ALLOW_CLOSE.load(Ordering::SeqCst)
}

#[tauri::command]
pub fn render_markdown(markdown: String) -> String {
    rp_markdown::render_markdown(&markdown)
}

/// Render a whole document once, returning HTML sections plus every heading.
///
/// Sections feed the virtualized reader: the full buffer stays in memory and the
/// frontend materializes only the sections near the viewport.
#[tauri::command]
pub fn render_markdown_document(markdown: String) -> rp_domain::RenderedDocument {
    rp_markdown::render_document(&markdown)
}

#[tauri::command]
pub fn render_document_path(
    state: tauri::State<'_, RenderStore>,
    path: String,
) -> Result<RenderSummary, String> {
    state.render_path(&path)
}

#[tauri::command]
pub fn begin_render_session(state: tauri::State<'_, RenderStore>) -> String {
    state.begin()
}

#[tauri::command]
pub fn append_render_chunk(
    state: tauri::State<'_, RenderStore>,
    token: String,
    content: String,
) -> Result<(), String> {
    state.append(&token, &content)
}

#[tauri::command]
pub fn finish_render_session(
    state: tauri::State<'_, RenderStore>,
    token: String,
) -> Result<RenderSummary, String> {
    state.finish(&token)
}

#[tauri::command]
pub fn read_render_sections(
    state: tauri::State<'_, RenderStore>,
    token: String,
    offset: usize,
    limit: usize,
) -> Result<Vec<rp_domain::DocumentSection>, String> {
    state.read_sections(&token, offset, limit)
}

#[tauri::command]
pub fn read_render_headings(
    state: tauri::State<'_, RenderStore>,
    token: String,
    offset: usize,
    limit: usize,
) -> Result<Vec<rp_domain::Heading>, String> {
    state.read_headings(&token, offset, limit)
}

#[tauri::command]
pub fn end_render_session(state: tauri::State<'_, RenderStore>, token: String) {
    state.end(&token);
}

#[tauri::command]
pub fn begin_document_read(
    state: tauri::State<'_, TransferStore>,
    path: String,
) -> Result<ReadBeginDto, String> {
    state.begin_read(path)
}

#[tauri::command]
pub fn read_document_chunk(
    state: tauri::State<'_, TransferStore>,
    token: String,
    offset: usize,
) -> Result<ReadChunkDto, String> {
    state.read_chunk(&token, offset)
}

#[tauri::command]
pub fn end_document_read(state: tauri::State<'_, TransferStore>, token: String) {
    state.end_read(&token);
}

#[tauri::command]
pub fn begin_document_write(
    state: tauri::State<'_, TransferStore>,
    path: String,
) -> Result<String, String> {
    state.begin_write(path)
}

#[tauri::command]
pub fn write_document_chunk(
    state: tauri::State<'_, TransferStore>,
    token: String,
    content: String,
) -> Result<(), String> {
    state.write_chunk(&token, &content)
}

#[tauri::command]
pub fn commit_document_write(
    state: tauri::State<'_, TransferStore>,
    token: String,
) -> Result<SaveResult, String> {
    state.commit_write(&token)
}

#[tauri::command]
pub fn abort_document_write(state: tauri::State<'_, TransferStore>, token: String) {
    state.abort_write(&token);
}

#[cfg(test)]
mod tests {
    use super::*;
    use rp_domain::NewlineStyle;

    fn snapshot() -> DocumentSnapshot {
        DocumentSnapshot {
            path: "/tmp/中文 文档.md".into(),
            content: "# 标题\n".into(),
            has_bom: false,
            newline_style: NewlineStyle::Lf,
            metadata: DocumentMetadata {
                path: "/tmp/中文 文档.md".into(),
                size: 9,
                modified_at_ms: Some(1234),
                read_only: false,
            },
        }
    }

    #[test]
    fn serializes_snapshot_with_the_fields_expected_by_native_client() {
        let value = serde_json::to_value(snapshot()).unwrap();
        assert_eq!(value["path"], "/tmp/中文 文档.md");
        assert_eq!(value["content"], "# 标题\n");
        assert_eq!(value["has_bom"], false);
        assert_eq!(value["newline_style"], "lf");
        assert_eq!(value["metadata"]["modified_at_ms"], 1234);
    }

    #[test]
    fn serializes_recovery_key_and_snapshot() {
        let entry = RecoveryEntry {
            key: "untitled:test".into(),
            snapshot: snapshot(),
        };
        let value = serde_json::to_value(entry).unwrap();
        assert_eq!(value["key"], "untitled:test");
        assert_eq!(value["snapshot"]["content"], "# 标题\n");
    }

    #[test]
    fn read_command_serializes_the_domain_snapshot_expected_by_native_client() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("文档.md");
        std::fs::write(&path, "# 标题\n").unwrap();
        let value =
            serde_json::to_value(read_document(path.to_string_lossy().into_owned()).unwrap())
                .unwrap();
        assert_eq!(value["content"], "# 标题\n");
        assert_eq!(value["has_bom"], false);
        assert!(value["metadata"].is_object());
    }

    #[test]
    fn write_command_serializes_the_save_result_expected_by_native_client() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("文档.md");
        let value = serde_json::to_value(
            write_document(path.to_string_lossy().into_owned(), "正文".into()).unwrap(),
        )
        .unwrap();
        assert_eq!(value["bytes_written"], 6);
        assert!(value["metadata"].is_object());
    }
}
