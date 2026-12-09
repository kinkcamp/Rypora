use std::fs;
use std::path::Path;

use rp_domain::WorkspaceEntryKind;
use rp_file_service::list_workspace;

fn relative_entries(root: &Path, depth: usize) -> Vec<(String, WorkspaceEntryKind)> {
    list_workspace(root, depth)
        .unwrap()
        .into_iter()
        .map(|entry| {
            (
                Path::new(&entry.path)
                    .strip_prefix(root)
                    .unwrap()
                    .to_string_lossy()
                    .into_owned(),
                entry.kind,
            )
        })
        .collect()
}

fn fixture(root: &Path) {
    for (name, content) in [
        ("readme.md", "readme"),
        ("UPPER.MD", "upper"),
        ("guides.markdown", "guide"),
        ("notes.txt", "ignored"),
        ("目录/中文 文档.md", "中文"),
        ("目录/image.png", "ignored"),
        ("目录/子/deep.md", "deep"),
        (".git/config.md", "ignored"),
        (".hidden/secret.md", "ignored"),
    ] {
        let path = root.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, content).unwrap();
    }
    fs::create_dir_all(root.join("空目录")).unwrap();
}

#[test]
fn list_workspace_filters_markdown_and_hidden_directories_with_stable_unicode_order() {
    let temp = tempfile::tempdir().unwrap();
    fixture(temp.path());

    let entries = relative_entries(temp.path(), 3);

    assert_eq!(
        entries,
        vec![
            ("UPPER.MD".into(), WorkspaceEntryKind::File),
            ("guides.markdown".into(), WorkspaceEntryKind::File),
            ("readme.md".into(), WorkspaceEntryKind::File),
            ("目录".into(), WorkspaceEntryKind::Directory),
            ("目录/中文 文档.md".into(), WorkspaceEntryKind::File),
            ("目录/子".into(), WorkspaceEntryKind::Directory),
            ("目录/子/deep.md".into(), WorkspaceEntryKind::File),
            ("空目录".into(), WorkspaceEntryKind::Directory),
        ]
    );
    for entry in list_workspace(temp.path(), 3).unwrap() {
        assert_eq!(
            entry.name,
            Path::new(&entry.path)
                .file_name()
                .unwrap()
                .to_string_lossy()
        );
        assert!(Path::new(&entry.path).is_absolute());
    }
}

#[test]
fn list_workspace_limits_recursion_depth() {
    let temp = tempfile::tempdir().unwrap();
    fixture(temp.path());

    assert_eq!(
        relative_entries(temp.path(), 0),
        Vec::<(String, WorkspaceEntryKind)>::new()
    );
    assert_eq!(
        relative_entries(temp.path(), 1),
        vec![
            ("UPPER.MD".into(), WorkspaceEntryKind::File),
            ("guides.markdown".into(), WorkspaceEntryKind::File),
            ("readme.md".into(), WorkspaceEntryKind::File),
            ("目录".into(), WorkspaceEntryKind::Directory),
            ("空目录".into(), WorkspaceEntryKind::Directory),
        ]
    );
    let depth_two = relative_entries(temp.path(), 2);
    assert!(depth_two.contains(&("目录/中文 文档.md".into(), WorkspaceEntryKind::File)));
    assert!(depth_two.contains(&("目录/子".into(), WorkspaceEntryKind::Directory)));
    assert!(!depth_two.iter().any(|(path, _)| path == "目录/子/deep.md"));
}

#[test]
fn list_workspace_reports_a_missing_root() {
    let temp = tempfile::tempdir().unwrap();
    assert!(list_workspace(temp.path().join("missing"), 2).is_err());
}

#[cfg(unix)]
#[test]
fn list_workspace_skips_unreadable_subdirectories_without_failing_the_listing() {
    use std::os::unix::fs::PermissionsExt;

    struct RestorePermissions(std::path::PathBuf);

    impl Drop for RestorePermissions {
        fn drop(&mut self) {
            let _ = fs::set_permissions(&self.0, fs::Permissions::from_mode(0o755));
        }
    }

    let temp = tempfile::tempdir().unwrap();
    let locked = temp.path().join("locked");
    fs::create_dir(&locked).unwrap();
    fs::write(locked.join("secret.md"), "secret").unwrap();
    fs::write(temp.path().join("visible.md"), "visible").unwrap();
    let restore = RestorePermissions(locked.clone());
    fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();

    let entries = relative_entries(temp.path(), 3);

    assert_eq!(
        entries,
        vec![
            ("locked".into(), WorkspaceEntryKind::Directory),
            ("visible.md".into(), WorkspaceEntryKind::File),
        ]
    );
    drop(restore);
}

#[cfg(unix)]
#[test]
fn list_workspace_does_not_follow_symlinked_directories() {
    use std::os::unix::fs::symlink;

    let temp = tempfile::tempdir().unwrap();
    let outside = temp.path().join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("secret.md"), "secret").unwrap();
    let workspace = temp.path().join("workspace");
    fs::create_dir(&workspace).unwrap();
    symlink(&outside, workspace.join("linked")).unwrap();

    assert!(list_workspace(&workspace, 5).unwrap().is_empty());
}
