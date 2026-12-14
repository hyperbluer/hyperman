use tauri::{App, AppHandle, Manager};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

pub fn toggle_quick_capture(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("quick-capture") {
        let is_visible = win.is_visible().unwrap_or(false);
        if is_visible {
            let _ = win.hide();
        } else {
            let _ = win.center();
            let _ = win.show();
            let _ = win.set_focus();
        }
    }
}

pub fn register_global_shortcuts(app: &mut App) -> tauri::Result<()> {
    // macOS: Option+Space; Windows/Linux: Ctrl+Alt+Space (avoids Windows Alt+Space window menu)
    #[cfg(target_os = "macos")]
    let shortcut = Shortcut::new(Some(Modifiers::ALT), Code::Space);
    #[cfg(not(target_os = "macos"))]
    let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::Space);

    let handle = app.handle().clone();

    let _ = app
        .global_shortcut()
        .on_shortcut(shortcut, move |_app, _sc, event| {
            if event.state() == ShortcutState::Pressed {
                toggle_quick_capture(&handle);
            }
        });
    Ok(())
}
