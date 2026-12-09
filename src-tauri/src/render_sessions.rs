use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use rp_domain::{DocumentSection, Heading, RenderedDocument};
use serde::Serialize;

static NEXT_TOKEN: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderSummary {
    pub token: String,
    pub section_count: usize,
    pub heading_count: usize,
    pub html_bytes: usize,
}

#[derive(Default)]
pub struct RenderStore {
    buffers: Mutex<HashMap<String, String>>,
    documents: Mutex<HashMap<String, RenderedDocument>>,
}

fn token() -> String {
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    format!(
        "render:{}:{timestamp}:{}",
        std::process::id(),
        NEXT_TOKEN.fetch_add(1, Ordering::Relaxed)
    )
}

impl RenderStore {
    pub fn begin(&self) -> String {
        let key = token();
        self.buffers
            .lock()
            .unwrap()
            .insert(key.clone(), String::new());
        key
    }

    pub fn append(&self, token: &str, chunk: &str) -> Result<(), String> {
        let mut buffers = self.buffers.lock().unwrap();
        let buffer = buffers
            .get_mut(token)
            .ok_or_else(|| "render session not found".to_owned())?;
        buffer.push_str(chunk);
        Ok(())
    }

    pub fn finish(&self, token: &str) -> Result<RenderSummary, String> {
        let source = self
            .buffers
            .lock()
            .unwrap()
            .remove(token)
            .ok_or_else(|| "render session not found".to_owned())?;
        Ok(self.store(token, &source))
    }

    /// Render a file the app already saved, so the document never crosses IPC.
    pub fn render_path(&self, path: &str) -> Result<RenderSummary, String> {
        let snapshot = rp_file_service::read_document(path).map_err(|error| error.to_string())?;
        let key = token();
        Ok(self.store(&key, &snapshot.content))
    }

    fn store(&self, token: &str, source: &str) -> RenderSummary {
        let document = rp_markdown::render_document(source);
        let summary = RenderSummary {
            token: token.to_owned(),
            section_count: document.sections.len(),
            heading_count: document.headings.len(),
            html_bytes: document.html_bytes,
        };
        self.documents
            .lock()
            .unwrap()
            .insert(token.to_owned(), document);
        summary
    }

    pub fn read_sections(
        &self,
        token: &str,
        offset: usize,
        limit: usize,
    ) -> Result<Vec<DocumentSection>, String> {
        let documents = self.documents.lock().unwrap();
        let document = documents
            .get(token)
            .ok_or_else(|| "render session not found".to_owned())?;
        Ok(document
            .sections
            .iter()
            .skip(offset)
            .take(limit)
            .cloned()
            .collect())
    }

    pub fn read_headings(
        &self,
        token: &str,
        offset: usize,
        limit: usize,
    ) -> Result<Vec<Heading>, String> {
        let documents = self.documents.lock().unwrap();
        let document = documents
            .get(token)
            .ok_or_else(|| "render session not found".to_owned())?;
        Ok(document
            .headings
            .iter()
            .skip(offset)
            .take(limit)
            .cloned()
            .collect())
    }

    pub fn end(&self, token: &str) {
        self.buffers.lock().unwrap().remove(token);
        self.documents.lock().unwrap().remove(token);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chunked_render_round_trips_sections_and_headings() {
        let store = RenderStore::default();
        let mut source = String::from("# 标题\n\n");
        while source.len() < 40_000 {
            source.push_str("中文😀段落\n\n## 小节\n\n");
        }

        let token = store.begin();
        for chunk in source.as_bytes().chunks(7_777) {
            let piece = std::str::from_utf8(chunk).unwrap_or_default();
            store.append(&token, piece).unwrap();
        }
        let summary = store.finish(&token).unwrap();
        assert!(summary.section_count > 1);
        assert!(summary.heading_count > 1);

        let mut sections = Vec::new();
        while sections.len() < summary.section_count {
            let page = store.read_sections(&token, sections.len(), 3).unwrap();
            if page.is_empty() {
                break;
            }
            sections.extend(page);
        }
        assert_eq!(sections.len(), summary.section_count);

        let mut headings = Vec::new();
        while headings.len() < summary.heading_count {
            let page = store.read_headings(&token, headings.len(), 2).unwrap();
            if page.is_empty() {
                break;
            }
            headings.extend(page);
        }
        assert_eq!(headings.len(), summary.heading_count);
        assert_eq!(headings[0].text, "标题");
        store.end(&token);
        assert!(store.read_sections(&token, 0, 1).is_err());
    }
}

#[cfg(test)]
mod path_tests {
    use super::*;

    #[test]
    fn render_path_reads_the_saved_file_without_an_upload() {
        let store = RenderStore::default();
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("saved.md");
        std::fs::write(&path, "# 已保存\n\n正文\n\n## 小节\n").unwrap();

        let summary = store.render_path(path.to_str().unwrap()).unwrap();
        assert_eq!(summary.heading_count, 2);
        let sections = store.read_sections(&summary.token, 0, 10).unwrap();
        assert!(sections
            .iter()
            .any(|section| section.html.contains("已保存")));
        store.end(&summary.token);
    }
}
