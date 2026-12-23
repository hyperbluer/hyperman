//! Native in-place desktop auto-updater (macOS .dmg / Windows .exe).
//! Downloads verified official release packages with live progress events,
//! overwrites the existing installation without uninstalling or touching ~/.hyperman,
//! and automatically relaunches the updated application.

use serde::Serialize;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

use crate::daemon_health;

const ALLOWED_UPDATE_HOSTS: &[&str] = &[
    "hyperman.space",
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
];

#[derive(Clone, Serialize)]
pub struct UpdateProgressPayload {
    pub stage: String,
    pub percent: u8,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub message: String,
}

fn emit_progress(
    app: &AppHandle,
    stage: &str,
    percent: u8,
    downloaded_bytes: u64,
    total_bytes: u64,
    message: impl Into<String>,
) {
    let _ = app.emit(
        "hyperman://update-progress",
        UpdateProgressPayload {
            stage: stage.to_string(),
            percent,
            downloaded_bytes,
            total_bytes,
            message: message.into(),
        },
    );
}

fn validate_update_url(raw: &str) -> Result<reqwest::Url, String> {
    let trimmed = raw.trim();
    let parsed = reqwest::Url::parse(trimmed).map_err(|e| format!("无效的下载地址：{e}"))?;
    if parsed.scheme() != "https" {
        return Err("仅允许通过 HTTPS 官方源下载更新包".to_string());
    }
    let host = parsed
        .host_str()
        .map(|h| h.to_ascii_lowercase())
        .unwrap_or_default();
    let allowed = ALLOWED_UPDATE_HOSTS
        .iter()
        .any(|h| host == *h || host.ends_with(&format!(".{h}")));
    if !allowed {
        return Err(format!("拒绝从非官方域名下载更新：{host}"));
    }
    Ok(parsed)
}

fn sanitize_version_tag(version: &str) -> String {
    let cleaned: String = version
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-' || *c == '_')
        .take(32)
        .collect();
    if cleaned.is_empty() {
        "latest".to_string()
    } else {
        cleaned
    }
}

async fn download_package_with_progress(
    app: &AppHandle,
    url: &reqwest::Url,
    dest_path: &Path,
) -> Result<u64, String> {
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::limited(8))
        .connect_timeout(Duration::from_secs(20))
        .user_agent("Hyperman-Updater/0.3")
        .build()
        .map_err(|e| format!("创建下载客户端失败：{e}"))?;

    let mut resp = client
        .get(url.clone())
        .send()
        .await
        .map_err(|e| format!("连接更新服务器失败：{e}"))?;

    // Verify final redirected URL stays on allowed hosts + HTTPS
    let final_url = resp.url().clone();
    validate_update_url(final_url.as_str())?;

    if !resp.status().is_success() {
        return Err(format!("下载失败（HTTP {}）", resp.status().as_u16()));
    }

    let total_bytes = resp.content_length().unwrap_or(0);
    let mut file =
        std::fs::File::create(dest_path).map_err(|e| format!("创建临时安装包失败：{e}"))?;

    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();
    emit_progress(app, "downloading", 0, 0, total_bytes, "正在下载新版本安装包...");

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("下载中断：{e}"))?
    {
        file.write_all(&chunk)
            .map_err(|e| format!("写入安装包失败：{e}"))?;
        downloaded = downloaded.saturating_add(chunk.len() as u64);

        if last_emit.elapsed() >= Duration::from_millis(140) {
            let pct = if total_bytes > 0 {
                ((downloaded.saturating_mul(100)) / total_bytes).min(99) as u8
            } else {
                0
            };
            emit_progress(
                app,
                "downloading",
                pct,
                downloaded,
                total_bytes,
                "正在下载新版本安装包...",
            );
            last_emit = Instant::now();
        }
    }
    file.flush().map_err(|e| format!("刷新安装包缓存失败：{e}"))?;

    if downloaded < 1024 * 1024 {
        return Err("下载的安装包体积异常，已中止安装以保护现有版本".to_string());
    }

    emit_progress(
        app,
        "downloading",
        100,
        downloaded,
        total_bytes.max(downloaded),
        "下载完成，准备覆盖安装...",
    );
    Ok(downloaded)
}

#[cfg(target_os = "macos")]
fn detect_macos_target_app() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        for ancestor in exe.ancestors() {
            if ancestor
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("app"))
                .unwrap_or(false)
            {
                return ancestor.to_path_buf();
            }
        }
    }
    PathBuf::from("/Applications/Hyperman.app")
}

#[cfg(target_os = "macos")]
fn is_path_writable(target: &Path) -> bool {
    let probe_dir = if target.exists() {
        target.parent().unwrap_or_else(|| Path::new("/Applications"))
    } else {
        target.parent().unwrap_or_else(|| Path::new("/Applications"))
    };
    let test_file = probe_dir.join(format!(".hyperman_write_test_{}", std::process::id()));
    match std::fs::File::create(&test_file) {
        Ok(_) => {
            let _ = std::fs::remove_file(&test_file);
            true
        }
        Err(_) => false,
    }
}

#[cfg(target_os = "macos")]
fn install_macos_dmg_and_restart(app: &AppHandle, dmg_path: &Path) -> Result<String, String> {
    emit_progress(app, "installing", 100, 0, 0, "正在挂载并校验新版镜像...");

    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let mount_dir = std::env::temp_dir().join(format!("hyperman_upd_mnt_{stamp}"));
    std::fs::create_dir_all(&mount_dir).map_err(|e| format!("创建临时挂载目录失败：{e}"))?;

    let attach = std::process::Command::new("/usr/bin/hdiutil")
        .args(["attach", "-nobrowse", "-readonly", "-mountpoint"])
        .arg(&mount_dir)
        .arg(dmg_path)
        .output()
        .map_err(|e| format!("无法执行 hdiutil：{e}"))?;

    if !attach.status.success() {
        let _ = std::fs::remove_dir_all(&mount_dir);
        let stderr = String::from_utf8_lossy(&attach.stderr);
        return Err(format!("挂载安装包失败：{}", stderr.trim()));
    }

    let src_app = mount_dir.join("Hyperman.app");
    if !src_app.is_dir() {
        let _ = std::process::Command::new("/usr/bin/hdiutil")
            .args(["detach", "-force"])
            .arg(&mount_dir)
            .output();
        let _ = std::fs::remove_dir_all(&mount_dir);
        return Err("安装包中未找到 Hyperman.app，已取消覆盖安装".to_string());
    }

    let target_app = detect_macos_target_app();
    if !is_path_writable(&target_app) {
        // Fallback: open mounted DMG cleanly in Finder if /Applications requires root elevation
        let _ = std::process::Command::new("/usr/bin/open")
            .arg(&mount_dir)
            .spawn();
        return Err(format!(
            "当前账户对 {} 无直接写入权限，已在访达中打开新版本镜像，请直接拖入「应用程序」覆盖更新。",
            target_app.display()
        ));
    }

    emit_progress(
        app,
        "restarting",
        100,
        0,
        0,
        "校验通过，正在覆盖更新并自动重启 Hyperman...",
    );

    // Stop app-managed sidecar cleanly before swapping bundle
    daemon_health::stop_managed_sidecar(app);

    let pid = std::process::id();
    let plist_path = dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Library")
        .join("LaunchAgents")
        .join("com.hyperman.daemon.plist");
    let script_path = std::env::temp_dir().join(format!("hyperman_apply_update_{stamp}.sh"));
    let script_body = format!(
        r#"#!/bin/sh
PID="{pid}"
SRC="{src}"
DST="{dst}"
MNT="{mnt}"
DMG="{dmg}"
PLIST="{plist}"
UID_NUM="$(/usr/bin/id -u)"
SELF="$0"

i=0
while kill -0 "$PID" 2>/dev/null && [ "$i" -lt 80 ]; do
  sleep 0.15
  i=$((i + 1))
done

# Stop launchd 7x24 daemon & any lingering app-embedded daemon so the new binary is loaded after swap
HAS_PLIST=0
if [ -f "$PLIST" ]; then
  HAS_PLIST=1
  /bin/launchctl bootout "gui/$UID_NUM" "$PLIST" >/dev/null 2>&1 || true
fi
/usr/bin/pkill -f "Hyperman.app/Contents/MacOS/hyperman-daemon" >/dev/null 2>&1 || true
sleep 0.3

rm -rf "$DST"
/usr/bin/ditto "$SRC" "$DST"
/usr/bin/xattr -dr com.apple.quarantine "$DST" 2>/dev/null || true
/usr/bin/hdiutil detach "$MNT" -force >/dev/null 2>&1 || true
rm -rf "$MNT" "$DMG" "$SELF"

if [ "$HAS_PLIST" -eq 1 ] && [ -f "$PLIST" ]; then
  /bin/launchctl bootstrap "gui/$UID_NUM" "$PLIST" >/dev/null 2>&1 || true
  sleep 0.5
fi

/usr/bin/open -n "$DST"
"#,
        pid = pid,
        src = src_app.display(),
        dst = target_app.display(),
        mnt = mount_dir.display(),
        dmg = dmg_path.display(),
        plist = plist_path.display(),
    );

    std::fs::write(&script_path, script_body)
        .map_err(|e| format!("写入更新脚本失败：{e}"))?;

    std::process::Command::new("/bin/sh")
        .arg(&script_path)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| format!("启动覆盖安装进程失败：{e}"))?;

    let app_handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(350));
        app_handle.exit(0);
    });

    Ok("正在覆盖更新并自动重启...".to_string())
}

#[cfg(target_os = "windows")]
fn install_windows_exe_and_restart(app: &AppHandle, exe_path: &Path) -> Result<String, String> {
    use std::os::windows::process::CommandExt;

    emit_progress(
        app,
        "restarting",
        100,
        0,
        0,
        "下载完成，正在覆盖安装新版本并自动重启...",
    );

    daemon_health::stop_managed_sidecar(app);

    let current_exe = std::env::current_exe().unwrap_or_default();
    let pid = std::process::id();
    let ps_script = format!(
        "$p = {pid}; while (Get-Process -Id $p -ErrorAction SilentlyContinue) {{ Start-Sleep -Milliseconds 200 }}; \
         Get-Process -Name 'hyperman-daemon*' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; \
         Start-Sleep -Milliseconds 400; \
         Start-Process -FilePath '{installer}' -ArgumentList '/S' -Wait; \
         Remove-Item -Force '{installer}' -ErrorAction SilentlyContinue; \
         if (Test-Path '{app_exe}') {{ Start-Process -FilePath '{app_exe}' }}",
        pid = pid,
        installer = exe_path.display().to_string().replace('\'', "''"),
        app_exe = current_exe.display().to_string().replace('\'', "''"),
    );

    std::process::Command::new("powershell")
        .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &ps_script])
        .creation_flags(0x08000000)
        .spawn()
        .map_err(|e| format!("启动安装程序失败：{e}"))?;

    let app_handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(350));
        app_handle.exit(0);
    });

    Ok("正在后台覆盖安装并自动重启...".to_string())
}

pub async fn run_download_and_install_update(
    app: AppHandle,
    url: String,
    mirror_url: Option<String>,
    version: String,
) -> Result<String, String> {
    let primary = validate_update_url(&url)?;
    let fallback = match mirror_url.as_deref() {
        Some(m) if !m.trim().is_empty() => validate_update_url(m).ok(),
        _ => None,
    };

    let ver_tag = sanitize_version_tag(&version);
    #[cfg(target_os = "macos")]
    let ext = "dmg";
    #[cfg(target_os = "windows")]
    let ext = "exe";
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let ext = "bin";

    let dest_path = std::env::temp_dir().join(format!("hyperman-update-{ver_tag}.{ext}"));
    let _ = std::fs::remove_file(&dest_path);

    let download_res = match download_package_with_progress(&app, &primary, &dest_path).await {
        Ok(bytes) => Ok(bytes),
        Err(primary_err) => {
            if let Some(mirror) = fallback {
                emit_progress(
                    &app,
                    "downloading",
                    0,
                    0,
                    0,
                    "主源下载失败，正在切换备用镜像重试...",
                );
                let _ = std::fs::remove_file(&dest_path);
                download_package_with_progress(&app, &mirror, &dest_path)
                    .await
                    .map_err(|e| format!("{primary_err}；备用镜像亦失败：{e}"))
            } else {
                Err(primary_err)
            }
        }
    };

    if let Err(err) = download_res {
        let _ = std::fs::remove_file(&dest_path);
        emit_progress(&app, "error", 0, 0, 0, &err);
        return Err(err);
    }

    #[cfg(target_os = "macos")]
    let install_res = install_macos_dmg_and_restart(&app, &dest_path);

    #[cfg(target_os = "windows")]
    let install_res = install_windows_exe_and_restart(&app, &dest_path);

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let install_res: Result<String, String> =
        Err("当前平台暂不支持自动覆盖安装，请手动下载安装包更新".to_string());

    if let Err(err) = &install_res {
        emit_progress(&app, "error", 0, 0, 0, err);
    }
    install_res
}
