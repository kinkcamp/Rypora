//! UTF-8 document access, atomic saves, workspace traversal, and recovery files.

mod document;
mod error;
mod recovery;
mod workspace;

pub use document::{atomic_write, document_metadata, read_document};
pub use error::FileServiceError;
pub use recovery::{delete_recovery, list_recovery, save_recovery};
pub use workspace::list_workspace;
