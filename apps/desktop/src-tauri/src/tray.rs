use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Manager,
};

use crate::{daemon_health, shortcuts};

pub fn setup_tray(app: &mut App) -> tauri::Result<()> {
    let open_main = MenuItem::with_id(app, "open_main", "打开主工作台", true, None::<&str>)?;
    #[cfg(target_os = "macos")]
    let quick_label = "快速记录 (Option+Space)";
    #[cfg(not(target_os = "macos"))]
    let quick_label = "快速记录 (Ctrl+Alt+Space)";
    let quick_capture = MenuItem::with_id(app, "quick_capture", quick_label, true, None::<&str>)?;
    #[cfg(target_os = "macos")]
    let select_label = "划词问 AI (Option+Shift+A)";
    #[cfg(not(target_os = "macos"))]
    let select_label = "划词问 AI (Ctrl+Alt+A)";
    let selection_ask = MenuItem::with_id(app, "selection_ask", select_label, true, None::<&str>)?;
    #[cfg(target_os = "macos")]
    let shot_label = "截屏问 AI (Option+Shift+S)";
    #[cfg(not(target_os = "macos"))]
    let shot_label = "截屏问 AI (Ctrl+Alt+S)";
    let screenshot_ask = MenuItem::with_id(app, "screenshot_ask", shot_label, true, None::<&str>)?;
    let view_logs = MenuItem::with_id(app, "view_logs", "查看守护进程日志", true, None::<&str>)?;
    let run_backup = MenuItem::with_id(app, "run_backup", "立即执行数据备份", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit_ui = MenuItem::with_id(app, "quit_ui", "退出界面（后台常驻）", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &open_main,
            &quick_capture,
            &selection_ask,
            &screenshot_ask,
            &sep,
            &view_logs,
            &run_backup,
            &quit_ui,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id("hyperman-tray")
        .menu(&menu)
        .tooltip("Hyperman · 后台常驻运行中")
        .on_menu_event(|app, event| handle_tray_menu(app, event.id().as_ref()))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

fn handle_tray_menu(app: &AppHandle, id: &str) {
    match id {
        "open_main" => show_main_window(app),
        "quick_capture" => shortcuts::toggle_quick_capture(app),
        "selection_ask" => shortcuts::trigger_selection_quick_ask(app),
        "screenshot_ask" => shortcuts::trigger_screenshot_quick_ask(app),
        "view_logs" => daemon_health::open_logs_folder(),
        "run_backup" => {
            tauri::async_runtime::spawn(async {
                let _ = daemon_health::trigger_backup().await;
            });
        }
        "quit_ui" => {
            app.exit(0);
        }
        _ => {}
    }
}
