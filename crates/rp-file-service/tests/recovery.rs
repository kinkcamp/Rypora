use std::fs;
use std::path::{Path, PathBuf};

use rp_domain::DocumentSnapshot;
use rp_file_service::{delete_recovery, list_recovery, read_document, save_recovery};

fn snapshot(root: &Path, name: &str, content: &str) -> DocumentSnapshot {
    let path = root.join(name);
    fs::write(&path, content).unwrap();
    read_document(&path).unwrap()
}

fn manifest_for(directory: &Path, key: &str) -> PathBuf {
    fs::read_dir(directory)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|path| {
            path.extension()
                .is_some_and(|extension| extension == "json")
                && fs::read_to_string(path)
                    .ok()
                    .and_then(|json| serde_json::from_str::<serde_json::Value>(&json).ok())
                    .and_then(|value| value.get("key").cloned())
                    .and_then(|key| key.as_str().map(str::to_owned))
                    == Some(key.to_owned())
        })
        .unwrap_or_else(|| panic!("manifest not found for {key}"))
}

#[test]
fn recovery_saves_json_separately_from_body_and_hashes_unsafe_keys() {
    let temp = tempfile::tempdir().unwrap();
    let recovery = temp.path().join("recovery");
    let draft = snapshot(temp.path(), "草稿.md", "\u{feff}# 草稿\r\n内容\r\n");
    let key = "../../outside/笔记";

    save_recovery(&recovery, key, &draft).unwrap();

    assert!(!temp.path().join("outside").exists());
    let files: Vec<_> = fs::read_dir(&recovery)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .collect();
    assert_eq!(files.len(), 2);
    let json_path = files
        .iter()
        .find(|path| path.extension().is_some_and(|ext| ext == "json"))
        .unwrap();
    let body_path = files
        .iter()
        .find(|path| path.extension().is_some_and(|ext| ext == "md"))
        .unwrap();
    assert_eq!(json_path.file_stem(), body_path.file_stem());
    let stem = json_path.file_stem().unwrap().to_string_lossy();
    assert_eq!(stem.len(), 64);
    assert!(stem.chars().all(|character| character.is_ascii_hexdigit()));
    let json = fs::read_to_string(json_path).unwrap();
    assert!(!json.contains("内容"));
    assert_eq!(fs::read_to_string(body_path).unwrap(), draft.content);

    let listed = list_recovery(&recovery).unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].key, key);
    assert_eq!(listed[0].snapshot, draft);
}

#[test]
fn recovery_save_overwrites_the_same_key_without_leaving_old_versions() {
    let temp = tempfile::tempdir().unwrap();
    let recovery = temp.path().join("recovery");
    let first = snapshot(temp.path(), "a.md", "first");
    let second = snapshot(temp.path(), "b.md", "second");

    save_recovery(&recovery, "same", &first).unwrap();
    save_recovery(&recovery, "same", &second).unwrap();

    let listed = list_recovery(&recovery).unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].snapshot, second);
    assert_eq!(fs::read_dir(&recovery).unwrap().count(), 2);
}

#[test]
fn recovery_list_skips_corrupt_json_missing_bodies_and_invalid_utf8_bodies() {
    let temp = tempfile::tempdir().unwrap();
    let recovery = temp.path().join("recovery");
    for (key, name, content) in [
        ("good-b", "b.md", "B"),
        ("good-a", "a.md", "A"),
        ("broken-json", "broken.md", "broken"),
        ("missing-body", "missing.md", "missing"),
        ("invalid-body", "invalid.md", "invalid"),
    ] {
        save_recovery(&recovery, key, &snapshot(temp.path(), name, content)).unwrap();
    }

    let broken_manifest = manifest_for(&recovery, "broken-json");
    fs::write(&broken_manifest, "{not json").unwrap();
    let missing_manifest = manifest_for(&recovery, "missing-body");
    fs::remove_file(missing_manifest.with_extension("md")).unwrap();
    let invalid_manifest = manifest_for(&recovery, "invalid-body");
    fs::write(invalid_manifest.with_extension("md"), [0xff, 0xfe]).unwrap();

    let listed = list_recovery(&recovery).unwrap();

    assert_eq!(
        listed
            .iter()
            .map(|entry| entry.key.as_str())
            .collect::<Vec<_>>(),
        vec!["good-a", "good-b"]
    );
    assert_eq!(listed[0].snapshot.content, "A");
    assert_eq!(listed[1].snapshot.content, "B");
}

#[test]
fn recovery_delete_removes_both_files_and_is_idempotent() {
    let temp = tempfile::tempdir().unwrap();
    let recovery = temp.path().join("recovery");
    save_recovery(
        &recovery,
        "../delete-me",
        &snapshot(temp.path(), "draft.md", "draft"),
    )
    .unwrap();

    assert!(delete_recovery(&recovery, "../delete-me").unwrap());
    assert!(!delete_recovery(&recovery, "../delete-me").unwrap());
    assert!(list_recovery(&recovery).unwrap().is_empty());
    assert_eq!(fs::read_dir(&recovery).unwrap().count(), 0);
}

#[test]
fn recovery_list_skips_manifests_whose_body_hash_changed() {
    let temp = tempfile::tempdir().unwrap();
    let recovery = temp.path().join("recovery");
    save_recovery(
        &recovery,
        "hash-check",
        &snapshot(temp.path(), "note.md", "body"),
    )
    .unwrap();
    let body = fs::read_dir(&recovery)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|path| path.extension().is_some_and(|extension| extension == "md"))
        .unwrap();
    fs::write(&body, "tampered").unwrap();
    assert!(list_recovery(&recovery).unwrap().is_empty());
}

#[test]
fn recovery_list_of_a_missing_directory_is_empty() {
    let temp = tempfile::tempdir().unwrap();
    assert!(list_recovery(temp.path().join("missing"))
        .unwrap()
        .is_empty());
}
