//! Serializable data exchanged by Rypora's Rust core.
//!
//! Filesystem-facing APIs accept paths, but DTOs intentionally store paths as
//! strings so they can cross process and persistence boundaries.

use serde::{Deserialize, Serialize};

/// The line endings found in a document, without changing the source text.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NewlineStyle {
    None,
    Lf,
    Crlf,
    Cr,
    Mixed,
}

/// Metadata read directly from the filesystem.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct DocumentMetadata {
    pub path: String,
    pub size: u64,
    /// Unix epoch milliseconds, when the platform exposes a modification time.
    pub modified_at_ms: Option<u64>,
    pub read_only: bool,
}

/// A lossless UTF-8 document view.
///
/// `content` includes a leading U+FEFF when the file has a BOM. It is never
/// newline-normalized, and no trailing newline is added or removed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct DocumentSnapshot {
    pub path: String,
    pub content: String,
    pub has_bom: bool,
    pub newline_style: NewlineStyle,
    pub metadata: DocumentMetadata,
}

/// The result of replacing a file through an atomic write.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct SaveResult {
    pub path: String,
    pub bytes_written: u64,
    pub metadata: DocumentMetadata,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkspaceEntryKind {
    File,
    Directory,
}

/// A Markdown file or a visible directory in a workspace listing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct WorkspaceEntry {
    pub path: String,
    pub name: String,
    pub kind: WorkspaceEntryKind,
}

/// A recovery record and the user-provided key used to address it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct RecoveryEntry {
    pub key: String,
    pub snapshot: DocumentSnapshot,
}

/// A Markdown heading with a one-based source line and document-local slug.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct Heading {
    pub level: u8,
    pub text: String,
    pub slug: String,
    pub line: usize,
}

/// A block-aligned slice of rendered HTML plus the number of headings it holds.
///
/// Sections are the unit of virtualization: the frontend keeps every section in
/// memory but only materializes the ones near the viewport. `headings` lets the
/// outline map a heading index to the section that owns it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct DocumentSection {
    pub html: String,
    pub headings: usize,
}

/// A fully rendered Markdown document kept as an ordered list of sections.
///
/// The complete buffer lives in memory on both sides. Nothing is truncated or
/// dropped because of document size; only the DOM is virtualized.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct RenderedDocument {
    pub sections: Vec<DocumentSection>,
    pub headings: Vec<Heading>,
    pub html_bytes: usize,
}
