pub mod commands;
mod render_sessions;
mod transfers;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::Emitter;

fn build_menu(app: &tauri::App) -> tauri::Result<Menu<tauri::Wry>> {
    let file = Submenu::with_items(
        app,
        "文件",
        true,
        &[
            &MenuItem::with_id(app, "new", "新建文档", true, Some("CmdOrCtrl+N"))?,
            &MenuItem::with_id(app, "open", "打开文件…", true, Some("CmdOrCtrl+O"))?,
            &MenuItem::with_id(app, "save", "保存", true, Some("CmdOrCtrl+S"))?,
            &MenuItem::with_id(app, "save-as", "另存为…", true, Some("CmdOrCtrl+Shift+S"))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "quit", "退出 Rypora", true, Some("CmdOrCtrl+Q"))?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "编辑",
        true,
        &[
            &MenuItem::with_id(app, "undo", "撤销", true, Some("CmdOrCtrl+Z"))?,
            &MenuItem::with_id(app, "redo", "重做", true, Some("CmdOrCtrl+Shift+Z"))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "cut", "剪切", true, Some("CmdOrCtrl+X"))?,
            &MenuItem::with_id(app, "copy", "复制", true, Some("CmdOrCtrl+C"))?,
            &MenuItem::with_id(app, "paste", "粘贴", true, Some("CmdOrCtrl+V"))?,
            &MenuItem::with_id(app, "select-all", "全选", true, Some("CmdOrCtrl+A"))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "find", "查找…", true, Some("CmdOrCtrl+F"))?,
        ],
    )?;
    let view = Submenu::with_items(
        app,
        "视图",
        true,
        &[
            &MenuItem::with_id(app, "mode-source", "源码模式", true, None::<&str>)?,
            &MenuItem::with_id(app, "mode-read", "阅读模式", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "toggle-outline", "切换大纲", true, None::<&str>)?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "窗口",
        true,
        &[
            &PredefinedMenuItem::minimize(app, Some("最小化"))?,
            &PredefinedMenuItem::maximize(app, Some("缩放"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, Some("关闭窗口"))?,
        ],
    )?;
    let help = Submenu::with_items(
        app,
        "帮助",
        true,
        &[&MenuItem::with_id(
            app,
            "about",
            "关于 Rypora",
            true,
            None::<&str>,
        )?],
    )?;
    Menu::with_items(app, &[&file, &edit, &view, &window, &help])
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(transfers::TransferStore::default())
        .manage(render_sessions::RenderStore::default())
        .setup(|app| {
            let menu = build_menu(app)?;
            app.set_menu(menu)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if !commands::close_allowed() {
                    api.prevent_close();
                    let _ = window.emit("rypora:close-requested", ());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::read_document,
            commands::write_document,
            commands::document_metadata,
            commands::list_recovery,
            commands::save_recovery,
            commands::delete_recovery,
            commands::allow_close,
            commands::render_markdown,
            commands::render_markdown_document,
            commands::render_document_path,
            commands::begin_render_session,
            commands::append_render_chunk,
            commands::finish_render_session,
            commands::read_render_sections,
            commands::read_render_headings,
            commands::end_render_session,
            commands::begin_document_read,
            commands::read_document_chunk,
            commands::end_document_read,
            commands::begin_document_write,
            commands::write_document_chunk,
            commands::commit_document_write,
            commands::abort_document_write,
        ])
        .run(tauri::generate_context!())
        .expect("failed to run Rypora desktop application");
}
