mod daemon_health;
mod shortcuts;
mod tray;
mod updater;

use daemon_health::{DesktopConfig, DesktopConnectionStatus, ServerTestResult, SidecarState};
use tauri::{Manager, RunEvent, WindowEvent};
use tauri_plugin_notification::NotificationExt;

#[tauri::command]
fn read_local_auth_token() -> Result<String, String> {
    daemon_health::read_auth_token()
}

#[tauri::command]
fn hide_quick_capture(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("quick-capture") {
        win.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn trigger_selection_ask(app: tauri::AppHandle) -> Result<(), String> {
    shortcuts::trigger_selection_quick_ask(&app);
    Ok(())
}

#[tauri::command]
fn trigger_screenshot_ask(app: tauri::AppHandle) -> Result<(), String> {
    shortcuts::trigger_screenshot_quick_ask(&app);
    Ok(())
}

#[tauri::command]
async fn download_and_install_update(
    app: tauri::AppHandle,
    url: String,
    mirror_url: Option<String>,
    version: String,
) -> Result<String, String> {
    updater::run_download_and_install_update(app, url, mirror_url, version).await
}

#[tauri::command]
async fn check_daemon_health() -> Result<bool, String> {
    Ok(daemon_health::is_daemon_healthy().await)
}

#[tauri::command]
async fn ensure_local_daemon(app: tauri::AppHandle) -> Result<bool, String> {
    daemon_health::ensure_local_daemon(&app).await
}

#[tauri::command]
async fn get_desktop_connection_config() -> Result<DesktopConnectionStatus, String> {
    Ok(daemon_health::get_connection_status().await)
}

#[tauri::command]
async fn set_desktop_connection_config(
    app: tauri::AppHandle,
    mode: String,
    remote_url: String,
    remote_token: String,
    local_port: Option<u16>,
) -> Result<DesktopConnectionStatus, String> {
    let prev = daemon_health::load_desktop_config();
    let normalized_mode = if mode == "remote" { "remote" } else { "local" };
    let next_port = match local_port {
        Some(p) if p >= 1024 => p,
        Some(_) => return Err("端口号必须在 1024–65535 之间".to_string()),
        None => prev.local_port,
    };
    let port_changed = next_port != prev.local_port;
    let cfg = DesktopConfig {
        mode: normalized_mode.to_string(),
        local_port: next_port,
        remote_url: remote_url.trim().trim_end_matches('/').to_string(),
        remote_token: remote_token.trim().to_string(),
    };
    daemon_health::save_desktop_config(&cfg)?;

    if normalized_mode == "local" {
        if port_changed {
            daemon_health::stop_managed_sidecar(&app);
            if daemon_health::is_launchd_installed() {
                daemon_health::set_launchd_autostart(&app, true).await?;
            } else {
                daemon_health::ensure_local_daemon(&app).await?;
            }
        } else {
            let _ = daemon_health::ensure_local_daemon(&app).await;
        }
    } else {
        daemon_health::stop_managed_sidecar(&app);
    }

    let status = daemon_health::get_connection_status().await;
    let tip = if status.mode == "remote" {
        if status.daemon_running {
            format!("Hyperman · 已连接云端 ({})", status.active_base_url)
        } else {
            format!("Hyperman · 云端暂不可达 ({})", status.active_base_url)
        }
    } else if status.daemon_running {
        format!("Hyperman · 本机引擎在线 (127.0.0.1:{})", status.local_port)
    } else {
        "Hyperman · 本机引擎未就绪".to_string()
    };
    daemon_health::update_tray_tooltip(&app, &tip);
    Ok(status)
}

#[tauri::command]
async fn test_server_connection(
    server_url: String,
    token: String,
) -> Result<ServerTestResult, String> {
    Ok(daemon_health::test_server_connection(&server_url, &token).await)
}

#[tauri::command]
async fn set_launchd_autostart(app: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    daemon_health::set_launchd_autostart(&app, enabled).await
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    let is_http = trimmed.starts_with("https://") || trimmed.starts_with("http://");
    let is_mailto = trimmed.starts_with("mailto:") && trimmed.len() > 7;
    if !(is_http || is_mailto) {
        return Err("Only http/https/mailto URLs are allowed".to_string());
    }
    if trimmed.chars().any(|c| {
        c.is_control()
            || c.is_whitespace()
            || matches!(c, '"' | '\'' | '`' | '<' | '>' | '|' | '^')
    }) {
        return Err("URL contains invalid characters".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("/usr/bin/open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        // Use rundll32 FileProtocolHandler instead of `cmd /C start` to avoid cmd.exe metacharacter injection
        std::process::Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", trimmed])
            .creation_flags(0x08000000) // CREATE_NO_WINDOW
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        std::process::Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn send_native_notification(
    app: tauri::AppHandle,
    title: String,
    body: String,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        app.notification()
            .builder()
            .title(&title)
            .body(&body)
            .sound("Glass")
            .show()
            .map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        app.notification()
            .builder()
            .title(&title)
            .body(&body)
            .show()
            .map_err(|e| e.to_string())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(SidecarState::default())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            read_local_auth_token,
            hide_quick_capture,
            trigger_selection_ask,
            trigger_screenshot_ask,
            download_and_install_update,
            check_daemon_health,
            ensure_local_daemon,
            get_desktop_connection_config,
            set_desktop_connection_config,
            test_server_connection,
            set_launchd_autostart,
            open_external_url,
            send_native_notification
        ])
        .setup(|app| {
            let _ = app.notification().request_permission();
            tray::setup_tray(app)?;
            shortcuts::register_global_shortcuts(app)?;
            daemon_health::spawn_startup_daemon_bootstrap(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the main window (Cmd+W / red close button) hides to menubar tray
            // instead of terminating the UI or background daemon.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" || window.label() == "quick-capture" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Hyperman desktop shell");

    app.run(|app_handle, event| {
        match event {
            RunEvent::Exit => {
                // Cleanly stop app-spawned child sidecar on full exit;
                // if user enabled 7x24 autostart, background service keeps owning the daemon.
                daemon_health::stop_managed_sidecar(app_handle);
            }
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => {
                // Clicking Hyperman in Dock or Notification Center restores the main window.
                tray::show_main_window(app_handle);
            }
            _ => {}
        }
    });
}
