//! UTF-8 document access, atomic saves, and recovery files.

mod document;
mod error;
mod recovery;

pub use document::{atomic_write, document_metadata, read_document};
pub use error::FileServiceError;
pub use recovery::{delete_recovery, list_recovery, save_recovery};
