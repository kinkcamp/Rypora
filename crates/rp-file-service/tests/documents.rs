use std::fs;
use std::thread;
use std::time::Duration;

use rp_domain::NewlineStyle;
use rp_file_service::{atomic_write, document_metadata, read_document};

#[test]
fn read_document_preserves_utf8_bom_and_exact_newlines() {
    let cases = [
        ("plain.md", "plain", false, NewlineStyle::None),
        ("lf.md", "第一行\n第二行\n", false, NewlineStyle::Lf),
        (
            "crlf.md",
            "\u{feff}第一行\r\n第二行\r\n",
            true,
            NewlineStyle::Crlf,
        ),
        ("cr.md", "第一行\r第二行", false, NewlineStyle::Cr),
        (
            "mixed.md",
            "第一行\r\n第二行\n第三行\r第四行",
            false,
            NewlineStyle::Mixed,
        ),
        ("no-final.md", "# 标题\n正文", false, NewlineStyle::Lf),
    ];
    let temp = tempfile::tempdir().unwrap();

    for (name, content, has_bom, newline_style) in cases {
        let path = temp.path().join(name);
        fs::write(&path, content.as_bytes()).unwrap();
        let snapshot = read_document(&path).unwrap();
        assert_eq!(snapshot.content, content, "{name}");
        assert_eq!(snapshot.has_bom, has_bom, "{name}");
        assert_eq!(snapshot.newline_style, newline_style, "{name}");
        assert_eq!(snapshot.path, path.to_string_lossy());
        assert_eq!(snapshot.metadata.size, content.len() as u64);
    }
}

#[test]
fn read_document_rejects_invalid_utf8_without_replacement_characters() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("invalid.md");
    fs::write(&path, [0xff, 0xfe, b'a']).unwrap();

    let error = read_document(&path).unwrap_err();
    assert!(error.to_string().contains("UTF-8"));
    assert!(fs::read(&path).unwrap().eq(&[0xff, 0xfe, b'a']));
}

#[test]
fn read_document_reports_a_missing_file() {
    let temp = tempfile::tempdir().unwrap();
    let error = read_document(temp.path().join("missing.md")).unwrap_err();
    assert!(error.to_string().contains("missing.md"));
}

#[test]
fn document_metadata_reflects_external_file_changes() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("external.md");
    fs::write(&path, "a").unwrap();
    let before = document_metadata(&path).unwrap();
    thread::sleep(Duration::from_millis(25));
    fs::write(&path, "externally changed").unwrap();
    let after = document_metadata(&path).unwrap();

    assert_eq!(before.size, 1);
    assert_eq!(after.size, 18);
    assert_ne!(before.modified_at_ms, after.modified_at_ms);
    assert_eq!(after.path, path.to_string_lossy());
    assert!(!after.read_only);
}

#[test]
fn document_metadata_reports_a_missing_file() {
    let temp = tempfile::tempdir().unwrap();
    assert!(document_metadata(temp.path().join("absent.md")).is_err());
}

#[test]
fn atomic_write_replaces_content_exactly_and_returns_metadata() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("文档 with spaces.md");
    fs::write(&path, "old").unwrap();
    let content = "\u{feff}# 新标题\r\n正文\r\n";

    let result = atomic_write(&path, content).unwrap();

    assert_eq!(fs::read(&path).unwrap(), content.as_bytes());
    assert_eq!(result.bytes_written, content.len() as u64);
    assert_eq!(result.path, path.to_string_lossy());
    assert_eq!(result.metadata.size, content.len() as u64);
    assert_eq!(read_document(&path).unwrap().content, content);
    assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 1);
}

#[test]
fn atomic_write_creates_a_missing_file_in_an_existing_directory() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("new.md");

    atomic_write(&path, "new").unwrap();

    assert_eq!(fs::read_to_string(&path).unwrap(), "new");
    assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 1);
}

#[test]
fn atomic_write_reports_a_missing_parent_without_creating_files() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("missing").join("new.md");

    let error = atomic_write(&path, "new").unwrap_err();

    assert!(error.to_string().contains("missing"));
    assert!(!temp.path().join("missing").exists());
    assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 0);
}

#[test]
fn atomic_write_rename_failure_preserves_the_destination_and_removes_temp_file() {
    let temp = tempfile::tempdir().unwrap();
    let destination = temp.path().join("destination.md");
    fs::create_dir(&destination).unwrap();
    fs::write(destination.join("keep.txt"), "keep").unwrap();

    assert!(atomic_write(&destination, "replacement").is_err());

    assert!(destination.is_dir());
    assert_eq!(
        fs::read_to_string(destination.join("keep.txt")).unwrap(),
        "keep"
    );
    assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 1);
}

#[cfg(unix)]
#[test]
fn atomic_write_refuses_read_only_destinations() {
    use std::os::unix::fs::PermissionsExt;

    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("readonly.md");
    fs::write(&path, "original").unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o444)).unwrap();

    assert!(atomic_write(&path, "replacement").is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "original");
}

#[cfg(unix)]
#[test]
fn atomic_write_refuses_symlinked_destinations() {
    use std::os::unix::fs as unix_fs;

    let temp = tempfile::tempdir().unwrap();
    let target = temp.path().join("target.md");
    fs::write(&target, "target").unwrap();
    let link = temp.path().join("link.md");
    unix_fs::symlink(&target, &link).unwrap();

    assert!(atomic_write(&link, "replacement").is_err());
    assert_eq!(fs::read_to_string(&target).unwrap(), "target");
    assert!(fs::symlink_metadata(&link)
        .unwrap()
        .file_type()
        .is_symlink());
}

#[cfg(unix)]
#[test]
fn atomic_write_permission_failure_does_not_touch_the_original() {
    use std::os::unix::fs::PermissionsExt;

    struct RestorePermissions(std::path::PathBuf);

    impl Drop for RestorePermissions {
        fn drop(&mut self) {
            let _ = fs::set_permissions(&self.0, fs::Permissions::from_mode(0o755));
        }
    }

    let temp = tempfile::tempdir().unwrap();
    let directory = temp.path().join("locked");
    fs::create_dir(&directory).unwrap();
    let path = directory.join("original.md");
    fs::write(&path, "original").unwrap();
    let restore = RestorePermissions(directory.clone());
    fs::set_permissions(&directory, fs::Permissions::from_mode(0o555)).unwrap();

    assert!(atomic_write(&path, "replacement").is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "original");
    assert_eq!(fs::read_dir(&directory).unwrap().count(), 1);
    drop(restore);
}
