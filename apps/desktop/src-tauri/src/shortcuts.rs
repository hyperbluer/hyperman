use serde::Serialize;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{App, AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use crate::tray;

#[derive(Clone, Serialize)]
pub struct QuickAskPayload {
    pub mode: String,
    pub text: Option<String>,
    pub image_base64: Option<String>,
    pub mime_type: Option<String>,
    pub hint: Option<String>,
}

#[cfg(target_os = "macos")]
mod mac_ax {
    use std::ffi::c_void;

    type CFTypeRef = *const c_void;
    type CFAllocatorRef = *const c_void;
    type CFDictionaryRef = *const c_void;
    type CFStringRef = *const c_void;
    type CGEventSourceRef = *const c_void;
    type CGEventRef = *mut c_void;

    const K_CG_HID_EVENT_TAP: u32 = 0;
    const K_CG_EVENT_FLAG_MASK_COMMAND: u64 = 0x0010_0000;
    const K_CG_KEY_C: u16 = 8;

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrusted() -> bool;
        fn AXIsProcessTrustedWithOptions(options: CFDictionaryRef) -> bool;
        static kAXTrustedCheckOptionPrompt: CFStringRef;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        static kCFBooleanTrue: CFTypeRef;
        fn CFDictionaryCreate(
            allocator: CFAllocatorRef,
            keys: *const CFTypeRef,
            values: *const CFTypeRef,
            num_values: isize,
            key_callbacks: *const c_void,
            value_callbacks: *const c_void,
        ) -> CFDictionaryRef;
        fn CFRelease(cf: CFTypeRef);
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventCreateKeyboardEvent(
            source: CGEventSourceRef,
            virtual_key: u16,
            key_down: bool,
        ) -> CGEventRef;
        fn CGEventSetFlags(event: CGEventRef, flags: u64);
        fn CGEventPost(tap: u32, event: CGEventRef);
    }

    pub fn is_accessibility_trusted(prompt: bool) -> bool {
        unsafe {
            if !prompt {
                return AXIsProcessTrusted();
            }
            let keys = [kAXTrustedCheckOptionPrompt as CFTypeRef];
            let vals = [kCFBooleanTrue];
            let dict = CFDictionaryCreate(
                std::ptr::null(),
                keys.as_ptr(),
                vals.as_ptr(),
                1,
                std::ptr::null(),
                std::ptr::null(),
            );
            let trusted = AXIsProcessTrustedWithOptions(dict);
            if !dict.is_null() {
                CFRelease(dict as CFTypeRef);
            }
            trusted
        }
    }

    pub fn send_cmd_c() {
        unsafe {
            let down = CGEventCreateKeyboardEvent(std::ptr::null(), K_CG_KEY_C, true);
            if !down.is_null() {
                CGEventSetFlags(down, K_CG_EVENT_FLAG_MASK_COMMAND);
                CGEventPost(K_CG_HID_EVENT_TAP, down);
                CFRelease(down as CFTypeRef);
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
            let up = CGEventCreateKeyboardEvent(std::ptr::null(), K_CG_KEY_C, false);
            if !up.is_null() {
                CGEventSetFlags(up, K_CG_EVENT_FLAG_MASK_COMMAND);
                CGEventPost(K_CG_HID_EVENT_TAP, up);
                CFRelease(up as CFTypeRef);
            }
        }
    }
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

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

fn read_clipboard_text() -> String {
    #[cfg(target_os = "macos")]
    {
        if let Ok(out) = std::process::Command::new("/usr/bin/pbpaste")
            .env("LANG", "en_US.UTF-8")
            .env("LC_ALL", "en_US.UTF-8")
            .env("LC_CTYPE", "UTF-8")
            .env("__CF_USER_TEXT_ENCODING", "0x1F5:0x08000100:0x08000100")
            .output()
        {
            return String::from_utf8_lossy(&out.stdout).to_string();
        }
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        if let Ok(out) = std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-Command",
                "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Clipboard -Raw",
            ])
            .creation_flags(0x08000000)
            .output()
        {
            return String::from_utf8_lossy(&out.stdout).to_string();
        }
    }
    String::new()
}

#[cfg(target_os = "macos")]
fn write_clipboard_text(text: &str) {
    use std::io::Write;
    if let Ok(mut child) = std::process::Command::new("/usr/bin/pbcopy")
        .env("LANG", "en_US.UTF-8")
        .env("LC_ALL", "en_US.UTF-8")
        .env("LC_CTYPE", "UTF-8")
        .env("__CF_USER_TEXT_ENCODING", "0x1F5:0x08000100:0x08000100")
        .stdin(std::process::Stdio::piped())
        .spawn()
    {
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(text.as_bytes());
        }
        let _ = child.wait();
    }
}

pub fn trigger_selection_quick_ask(app: &AppHandle) {
    let handle = app.clone();
    std::thread::spawn(move || {
        #[cfg(target_os = "macos")]
        let (captured, hint): (String, Option<String>) = {
            if !mac_ax::is_accessibility_trusted(false) {
                // Trigger native macOS Accessibility permission prompt and open settings guide
                let _ = mac_ax::is_accessibility_trusted(true);
                (
                    String::new(),
                    Some(
                        "尚未授予 macOS「辅助功能」权限，无法自动抓取划词内容。请在系统设置 → 隐私与安全性 → 辅助功能 中开启 Hyperman（若更新 App 前开启过，请删除旧记录后重新勾选），然后重试 ⌥⇧A。"
                            .to_string(),
                    ),
                )
            } else {
                // Brief settle after hotkey release, then post native Cmd+C via CoreGraphics
                std::thread::sleep(std::time::Duration::from_millis(90));
                let prev = read_clipboard_text();
                let sentinel = format!(
                    "__HM_SEL_{}__",
                    SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map(|d| d.as_nanos())
                        .unwrap_or(0)
                );
                write_clipboard_text(&sentinel);
                std::thread::sleep(std::time::Duration::from_millis(20));
                mac_ax::send_cmd_c();

                let mut next = String::new();
                for _ in 0..7 {
                    std::thread::sleep(std::time::Duration::from_millis(45));
                    let cur = read_clipboard_text();
                    if cur != sentinel {
                        next = cur;
                        break;
                    }
                }
                // Always restore user's original clipboard cleanly
                write_clipboard_text(&prev);

                if next.trim().is_empty() {
                    (
                        String::new(),
                        Some(
                            "未检测到新选中的文字（请先在目标软件中用鼠标高亮选中文字，再按 ⌥⇧A）。"
                                .to_string(),
                        ),
                    )
                } else {
                    (next, None)
                }
            }
        };

        #[cfg(not(target_os = "macos"))]
        let (captured, hint): (String, Option<String>) = (read_clipboard_text(), None);

        let trimmed = captured.trim().to_string();
        tray::show_main_window(&handle);
        let payload = QuickAskPayload {
            mode: "selection".to_string(),
            text: if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            },
            image_base64: None,
            mime_type: None,
            hint,
        };
        let _ = handle.emit("hyperman://quick-ask", payload);
    });
}

pub fn trigger_screenshot_quick_ask(app: &AppHandle) {
    let handle = app.clone();
    if let Some(qc) = handle.get_webview_window("quick-capture") {
        let _ = qc.hide();
    }
    std::thread::spawn(move || {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let tmp_path = std::env::temp_dir().join(format!("hyperman_shot_{stamp}.png"));

        #[cfg(target_os = "macos")]
        let captured_ok = std::process::Command::new("/usr/sbin/screencapture")
            .args(["-i", "-x"])
            .arg(&tmp_path)
            .status()
            .map(|s| s.success() && tmp_path.exists())
            .unwrap_or(false);

        #[cfg(not(target_os = "macos"))]
        let captured_ok = false;

        if !captured_ok {
            let _ = std::fs::remove_file(&tmp_path);
            return;
        }

        let bytes = std::fs::read(&tmp_path).ok();
        let _ = std::fs::remove_file(&tmp_path);
        let Some(raw) = bytes else {
            return;
        };
        if raw.is_empty() {
            return;
        }

        let b64 = encode_base64(&raw);
        tray::show_main_window(&handle);
        let payload = QuickAskPayload {
            mode: "screenshot".to_string(),
            text: None,
            image_base64: Some(b64),
            mime_type: Some("image/png".to_string()),
            hint: None,
        };
        let _ = handle.emit("hyperman://quick-ask", payload);
    });
}

pub fn register_global_shortcuts(app: &mut App) -> tauri::Result<()> {
    // 1. Quick Capture: Option+Space (macOS) / Ctrl+Alt+Space (Windows/Linux)
    #[cfg(target_os = "macos")]
    let quick_sc = Shortcut::new(Some(Modifiers::ALT), Code::Space);
    #[cfg(not(target_os = "macos"))]
    let quick_sc = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::Space);

    // 2. Global Selection Q&A: Option+Shift+A (macOS) / Ctrl+Alt+A (Windows/Linux)
    #[cfg(target_os = "macos")]
    let select_sc = Shortcut::new(Some(Modifiers::ALT | Modifiers::SHIFT), Code::KeyA);
    #[cfg(not(target_os = "macos"))]
    let select_sc = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyA);

    // 3. Global Screenshot Q&A: Option+Shift+S (macOS) / Ctrl+Alt+S (Windows/Linux)
    #[cfg(target_os = "macos")]
    let shot_sc = Shortcut::new(Some(Modifiers::ALT | Modifiers::SHIFT), Code::KeyS);
    #[cfg(not(target_os = "macos"))]
    let shot_sc = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyS);

    let h1 = app.handle().clone();
    let _ = app
        .global_shortcut()
        .on_shortcut(quick_sc, move |_app, _sc, event| {
            if event.state() == ShortcutState::Pressed {
                toggle_quick_capture(&h1);
            }
        });

    let h2 = app.handle().clone();
    let _ = app
        .global_shortcut()
        .on_shortcut(select_sc, move |_app, _sc, event| {
            if event.state() == ShortcutState::Released {
                trigger_selection_quick_ask(&h2);
            }
        });

    let h3 = app.handle().clone();
    let _ = app
        .global_shortcut()
        .on_shortcut(shot_sc, move |_app, _sc, event| {
            if event.state() == ShortcutState::Pressed {
                trigger_screenshot_quick_ask(&h3);
            }
        });

    Ok(())
}
