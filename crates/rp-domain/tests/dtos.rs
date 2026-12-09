use rp_domain::{
    DocumentMetadata, DocumentSnapshot, Heading, NewlineStyle, RecoveryEntry, SaveResult,
    WorkspaceEntry, WorkspaceEntryKind,
};

fn metadata() -> DocumentMetadata {
    DocumentMetadata {
        path: "/tmp/笔记.md".to_owned(),
        size: 12,
        modified_at_ms: Some(1_700_000_000_123),
        read_only: false,
    }
}

#[test]
fn document_snapshot_round_trips_as_json_without_losing_source_details() {
    let snapshot = DocumentSnapshot {
        path: "/tmp/笔记.md".to_owned(),
        content: "\u{feff}# 标题\r\n正文\r\n".to_owned(),
        has_bom: true,
        newline_style: NewlineStyle::Crlf,
        metadata: metadata(),
    };

    let json = serde_json::to_string(&snapshot).unwrap();
    let restored: DocumentSnapshot = serde_json::from_str(&json).unwrap();

    assert_eq!(restored, snapshot);
    assert!(json.contains("crlf"));
}

#[test]
fn result_and_workspace_dtos_round_trip_as_json() {
    let save = SaveResult {
        path: "/tmp/a.md".to_owned(),
        bytes_written: 4,
        metadata: metadata(),
    };
    let entries = vec![
        WorkspaceEntry {
            path: "/tmp/a.md".to_owned(),
            name: "a.md".to_owned(),
            kind: WorkspaceEntryKind::File,
        },
        WorkspaceEntry {
            path: "/tmp/目录".to_owned(),
            name: "目录".to_owned(),
            kind: WorkspaceEntryKind::Directory,
        },
    ];
    let recovery = RecoveryEntry {
        key: "../../unsafe/key".to_owned(),
        snapshot: DocumentSnapshot {
            path: "/tmp/a.md".to_owned(),
            content: "draft".to_owned(),
            has_bom: false,
            newline_style: NewlineStyle::None,
            metadata: metadata(),
        },
    };
    let heading = Heading {
        level: 2,
        text: "中文 标题".to_owned(),
        slug: "中文-标题".to_owned(),
        line: 7,
    };

    let save_json = serde_json::to_string(&save).unwrap();
    let entries_json = serde_json::to_string(&entries).unwrap();
    let recovery_json = serde_json::to_string(&recovery).unwrap();
    let heading_json = serde_json::to_string(&heading).unwrap();

    assert_eq!(
        serde_json::from_str::<SaveResult>(&save_json).unwrap(),
        save
    );
    assert_eq!(
        serde_json::from_str::<Vec<WorkspaceEntry>>(&entries_json).unwrap(),
        entries
    );
    assert_eq!(
        serde_json::from_str::<RecoveryEntry>(&recovery_json).unwrap(),
        recovery
    );
    assert_eq!(
        serde_json::from_str::<Heading>(&heading_json).unwrap(),
        heading
    );
}
